// Real-HTTP + real-database tests for sending a purchase order back to be
// changed (ADR-095): who may, what it clears, and that it takes turns with a
// signature on the same order.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';

const FILE = '20260101000127_purchase_order_send_back';
const ROLLBACK = resolve(process.cwd(), `prisma/rollbacks/${FILE}.sql`);
const MIGRATION = resolve(process.cwd(), `prisma/migrations/${FILE}/migration.sql`);
const statements = (path: string) => readFileSync(path, 'utf8').replace(/^--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
const APPROVAL = '/settings/purchaseOrders.requireApprovalBeforeProcessing';
const CANCELLING = '/settings/purchaseOrders.allowCancellation';

interface Order {
  id: string; status: string; revision: number; returnReason: string | null; exchangeRate: string | null; canCancel: boolean; returnedAt: string | null;
  returnedBy: Record<string, unknown> | null; signatures: unknown[]; lines: Array<{ id: string }>;
}
type Refused = { error: { message: string } };

describe('sending a purchase order back over real HTTP', () => {
  const run = runId();
  const projectNumber = `IT-SB-${run}`;
  let server: TestServer;
  let api: ReturnType<typeof client>;
  let buyer: ReturnType<typeof client>;
  let manager: ReturnType<typeof client>;
  let director: ReturnType<typeof client>;
  let storeman: ReturnType<typeof client>;
  let supplierId: string;
  let beamId: string;
  let discId: string;
  let approvalWas: boolean;

  async function as(role: string): Promise<ReturnType<typeof client>> {
    const email = `it-sb-${role.toLowerCase()}-${run}@afrinov.local`;
    const password = `It-${run}-sendback`;
    expect((await api('POST', '/users', { email, name: `SB ${role} ${run}`, password, roleNames: [role], mustChangePassword: false })).status).toBe(201);
    return client(server.port, await login(server.port, email, password));
  }
  const order = async (id: string) => (await api<Order>('GET', `/purchase-orders/${id}`)).body;

  /** A project order of `price` excluding VAT, or a Stores order, waiting for approval. */
  async function waiting(price: number | undefined, stores = false): Promise<string> {
    const who = stores ? storeman : buyer;
    const made = await who<{ id: string }>('POST', '/purchase-orders', {
      supplierId, ...(stores ? {} : { projectNumber }), lines: [{ materialId: stores ? discId : beamId, orderedQty: 1, ...(price === undefined ? {} : { unitPrice: price }) }],
    });
    expect(made.status).toBe(201);
    expect((await who<Order>('POST', `/purchase-orders/${made.body.id}/submit`)).body.status).toBe('PENDING_APPROVAL');
    return made.body.id;
  }

  beforeAll(async () => {
    server = await startServer();
    api = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    approvalWas = (await api<{ value: boolean }>('GET', APPROVAL)).body.value;
    expect((await api('PUT', APPROVAL, { value: true })).status).toBe(200);
    [buyer, manager, director, storeman] = [await as('PROCUREMENT'), await as('PROCUREMENT_MANAGER'), await as('DIRECTOR'), await as('STORE_CONTROLLER')];
    supplierId = (await api<{ id: string }>('POST', '/suppliers', { name: `IT Send back ${run}` })).body.id;
    expect((await api('POST', '/projects', { projectNumber, name: 'Send back' })).status).toBe(201);
    const item = async (sku: string, body: object) => {
      const res = await api<{ id: string }>('POST', '/materials', { sku: `${sku}-${run}`, name: sku, unitOfMeasure: 'each', ...body });
      expect([res.status, res.body]).toEqual([201, expect.objectContaining({ id: expect.any(String) })]);
      return res.body.id;
    };
    beamId = await item('SB-BEAM', { category: 'PROJECT_MATERIAL', projectNumber });
    discId = await item('SB-DISC', { category: 'CONSUMABLES' });
  });

  afterAll(async () => {
    if (approvalWas !== undefined) await api('PUT', APPROVAL, { value: approvalWas, reason: 'Put back as the test found it' });
    await server?.close();
    await prisma.$disconnect();
  });

  it('goes back to a draft with the reason, and no longer shows it once submitted again', async () => {
    const id = await waiting(1000);
    const sent = await manager<Order>('POST', `/purchase-orders/${id}/send-back`, { reason: '  Ask for a second quote  ' });
    expect([sent.status, sent.body.status]).toEqual([200, 'DRAFT']);
    const draft = await order(id);
    expect(draft).toMatchObject({ status: 'DRAFT', returnReason: 'Ask for a second quote', returnedBy: { name: `SB PROCUREMENT_MANAGER ${run}` }, signatures: [] });
    expect(draft.returnedBy).not.toHaveProperty('passwordHash');

    expect((await buyer<Order>('POST', `/purchase-orders/${id}/submit`)).body.status).toBe('PENDING_APPROVAL');
    expect(await order(id)).toMatchObject({ returnReason: null, returnedAt: null, returnedBy: null });
    const history = (await buyer<Array<{ action: string; after: Record<string, unknown> }>>('GET', `/purchase-orders/${id}/history`)).body;
    expect(history.find((h) => h.action === 'PO_SEND_BACK')).toMatchObject({ after: { status: 'DRAFT', reason: 'Ask for a second quote' } });
    expect((await manager<Order>('POST', `/purchase-orders/${id}/approve`)).body.status).toBe('APPROVED');
  });

  it("clears the Manager's signature when the Director sends it back", async () => {
    const id = await waiting(250000);
    expect((await director('POST', `/purchase-orders/${id}/send-back`, { reason: 'x' })).status).toBe(403);
    expect((await manager<Order>('POST', `/purchase-orders/${id}/approve`)).body.status).toBe('PENDING_APPROVAL');
    // Signed already, it is waiting on the Director, not on them.
    expect((await manager('POST', `/purchase-orders/${id}/send-back`, { reason: 'x' })).status).toBe(403);
    expect((await director<Order>('POST', `/purchase-orders/${id}/send-back`, { reason: 'Split the order' })).body.status).toBe('DRAFT');
    expect((await order(id)).signatures).toEqual([]);
    await buyer('POST', `/purchase-orders/${id}/submit`);
    expect((await director('POST', `/purchase-orders/${id}/approve`)).status).toBe(403);
  });

  it('lets go of the exchange rate it was submitted with, and locks the one in force next time', async () => {
    const key = '/settings/purchaseOrders.exchangeRateUSD';
    const was = (await api<{ value: number }>('GET', key)).body.value;
    try {
      expect((await api('PUT', key, { value: 18.5 })).status).toBe(200);
      const usd = await api<{ id: string }>('POST', '/suppliers', { name: `IT Send back USD ${run}`, currency: 'USD' });
      const made = await buyer<{ id: string }>('POST', '/purchase-orders', { supplierId: usd.body.id, projectNumber, lines: [{ materialId: beamId, orderedQty: 1, unitPrice: 20000 }] });
      const id = made.body.id;
      expect((await buyer('POST', `/purchase-orders/${id}/submit`)).status).toBe(200);
      // R370 000, so the Manager signs and the Director sends it back.
      expect((await manager<Order>('POST', `/purchase-orders/${id}/approve`)).body.status).toBe('PENDING_APPROVAL');
      expect(Number((await order(id)).exchangeRate)).toBe(18.5);
      expect((await director('POST', `/purchase-orders/${id}/send-back`, { reason: 'Ask for rand prices' })).status).toBe(200);
      expect(await order(id)).toMatchObject({ status: 'DRAFT', exchangeRate: null, signatures: [] });
      expect((await api('PUT', key, { value: 9 })).status).toBe(200);
      expect((await buyer('POST', `/purchase-orders/${id}/submit`)).status).toBe(200);
      expect(Number((await order(id)).exchangeRate)).toBe(9);
    } finally {
      await api('PUT', key, { value: was });
    }
  });

  it('keeps a time and a reason together in the database, and never a blank reason', async () => {
    const id = await waiting(1000);
    const set = (data: { returnedAt?: Date; returnReason?: string }) => prisma.purchaseOrder.update({ where: { id }, data });
    for (const bad of [{ returnedAt: new Date() }, { returnReason: 'x' }, { returnedAt: new Date(), returnReason: ' \n\t' }]) {
      await expect(set(bad)).rejects.toThrow(/purchase_orders_returned_check/);
    }
  });

  it('is for those who sign that kind of order, with a reason, while it waits', async () => {
    const id = await waiting(1000);
    const store = await waiting(1000, true);
    expect((await manager('POST', `/purchase-orders/${id}/send-back`, { reason: '  ' })).status).toBe(400);
    expect((await manager('POST', `/purchase-orders/${id}/send-back`)).status).toBe(400);
    expect((await buyer('POST', `/purchase-orders/${id}/send-back`, { reason: 'x' })).status).toBe(403);
    expect((await storeman('POST', `/purchase-orders/${store}/send-back`, { reason: 'x' })).status).toBe(403);
    // A Stores order isn't found by the Director, as everywhere else.
    expect((await director('POST', `/purchase-orders/${store}/send-back`, { reason: 'x' })).status).toBe(404);
    expect((await manager<Order>('POST', `/purchase-orders/${store}/send-back`, { reason: 'Enough on the shelf' })).body.status).toBe('DRAFT');
    // A draft isn't waiting for anyone.
    expect((await manager('POST', `/purchase-orders/${store}/send-back`, { reason: 'x' })).status).toBe(409);
  });

  it('lets a signer send back an order still missing a price, which nobody can sign', async () => {
    const id = await waiting(undefined);
    expect((await manager<{ canApprove: boolean; canSendBack: boolean }>('GET', `/purchase-orders/${id}/approval`)).body).toMatchObject({ canApprove: false, canSendBack: true });
    expect((await buyer<{ canSendBack: boolean }>('GET', `/purchase-orders/${id}/approval`)).body.canSendBack).toBe(false);
    expect((await manager<Order>('POST', `/purchase-orders/${id}/send-back`, { reason: 'Add the price' })).body.status).toBe('DRAFT');
  });

  it('keeps an order approved before from being cancelled as a draft while cancelling is switched off', async () => {
    const id = await waiting(1000);
    await manager('POST', `/purchase-orders/${id}/approve`);
    const lineId = (await order(id)).lines[0]!.id;
    expect((await buyer('PATCH', `/purchase-orders/${id}`, { linePrices: [{ lineId, unitPrice: 1200 }] })).status).toBe(200);
    expect((await manager<Order>('POST', `/purchase-orders/${id}/send-back`, { reason: 'Why the rise?' })).body).toMatchObject({ status: 'DRAFT', revision: 1 });
    const was = (await api<{ value: boolean }>('GET', CANCELLING)).body.value;
    try {
      expect((await api('PUT', CANCELLING, { value: false })).status).toBe(200);
      expect(await order(id)).toMatchObject({ canCancel: false });
      const refused = await buyer<Refused>('POST', `/purchase-orders/${id}/cancel`, { reason: 'x' });
      expect([refused.status, refused.body.error.message]).toEqual([403, expect.stringMatching(/approved before it was sent back/)]);
    } finally {
      await api('PUT', CANCELLING, { value: was });
    }
  });

  it('takes turns with a signature: one of them wins, never both', async () => {
    for (let i = 0; i < 5; i += 1) {
      const id = await waiting(1000);
      const [signed, sent] = await Promise.all([
        manager('POST', `/purchase-orders/${id}/approve`),
        manager('POST', `/purchase-orders/${id}/send-back`, { reason: 'Race' }),
      ]);
      expect([signed.status, sent.status].sort()).toEqual([200, 409]);
      const after = await order(id);
      expect([after.status, after.signatures.length]).toEqual(signed.status === 200 ? ['APPROVED', 1] : ['DRAFT', 0]);
    }
  });

  it('rolls migration 127 back and forward again, inside a transaction it then undoes', async () => {
    const undone = new Error('undone');
    const columns = (tx: Pick<typeof prisma, '$queryRaw'>) => tx.$queryRaw<unknown[]>`
      SELECT column_name FROM information_schema.columns WHERE table_name = 'purchase_orders' AND column_name IN ('returned_at', 'returned_by_id', 'return_reason')`;
    const described = async (tx: Pick<typeof prisma, 'setting'>) =>
      (await tx.setting.findUniqueOrThrow({ where: { key: 'purchaseOrders.allowCancellation' } })).description;
    await expect(prisma.$transaction(async (tx) => {
      for (let i = 0; i < 2; i += 1) for (const s of statements(ROLLBACK)) await tx.$executeRawUnsafe(s);
      expect(await columns(tx)).toHaveLength(0);
      expect(await described(tx)).toMatch(/A draft can always be cancelled\.$/);
      for (const s of statements(MIGRATION)) await tx.$executeRawUnsafe(s);
      expect(await columns(tx)).toHaveLength(3);
      expect(await described(tx)).toMatch(/only a draft that was never approved can be cancelled\.$/);
      throw undone;
    })).rejects.toBe(undone);
    expect(await columns(prisma)).toHaveLength(3);
  });
});
