// Real-HTTP + real-database tests for who may sign an order they changed
// (ADR-096): someone who buys and signs can't set what a colleague's order says
// and then sign for it.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';

const FILE = '20260101000128_purchase_order_changed_by';
const ROLLBACK = resolve(process.cwd(), `prisma/rollbacks/${FILE}.sql`);
const MIGRATION = resolve(process.cwd(), `prisma/migrations/${FILE}/migration.sql`);
const statements = (path: string) => readFileSync(path, 'utf8').replace(/^--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
const APPROVAL = '/settings/purchaseOrders.requireApprovalBeforeProcessing';

interface Order { id: string; status: string; revision: number; lines: Array<{ id: string }> }
type Refused = { error: { message: string } };
type Client = ReturnType<typeof client>;

describe('signing an order someone changed, over real HTTP', () => {
  const run = runId();
  const projectNumber = `IT-CS-${run}`;
  let server: TestServer;
  let api: Client;
  let buyer: Client;
  let both: Client;
  let manager: Client;
  let director: Client;
  let supplierId: string;
  let beamId: string;
  let approvalWas: boolean;
  const ids: Record<string, string> = {};

  async function as(name: string, ...roleNames: string[]): Promise<Client> {
    const email = `it-cs-${name}-${run}@afrinov.local`;
    const password = `It-${run}-changed`;
    const made = await api<{ id: string }>('POST', '/users', { email, name: `CS ${name} ${run}`, password, roleNames, mustChangePassword: false });
    expect(made.status).toBe(201);
    ids[name] = made.body.id;
    return client(server.port, await login(server.port, email, password));
  }

  /** The buyer's project order at `price`, still a draft. */
  async function draft(price?: number): Promise<{ id: string; lineId: string }> {
    const made = await buyer<Order>('POST', '/purchase-orders', { supplierId, projectNumber, lines: [{ materialId: beamId, orderedQty: 1, ...(price === undefined ? {} : { unitPrice: price }) }] });
    expect(made.status).toBe(201);
    return { id: made.body.id, lineId: made.body.lines[0]!.id };
  }
  const submit = async (id: string) => expect((await buyer<Order>('POST', `/purchase-orders/${id}/submit`)).body.status).toBe('PENDING_APPROVAL');
  const price = async (who: Client, o: { id: string; lineId: string }, unitPrice: number) =>
    expect((await who('PATCH', `/purchase-orders/${o.id}`, { linePrices: [{ lineId: o.lineId, unitPrice }] })).status).toBe(200);
  const sign = (who: Client, id: string) => who<Order & Refused>('POST', `/purchase-orders/${id}/approve`);
  const refusedAsChanged = async (who: Client, id: string) => {
    const res = await sign(who, id);
    expect([res.status, res.body.error?.message]).toEqual([403, expect.stringMatching(/^You changed what this order is signed for, so someone else must sign it\. Ask /)]);
  };

  beforeAll(async () => {
    server = await startServer();
    api = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    approvalWas = (await api<{ value: boolean }>('GET', APPROVAL)).body.value;
    expect((await api('PUT', APPROVAL, { value: true })).status).toBe(200);
    buyer = await as('buyer', 'PROCUREMENT');
    both = await as('both', 'PROCUREMENT', 'PROCUREMENT_MANAGER');
    manager = await as('manager', 'PROCUREMENT_MANAGER');
    director = await as('director', 'DIRECTOR');
    supplierId = (await api<{ id: string }>('POST', '/suppliers', { name: `IT Changed signer ${run}` })).body.id;
    expect((await api('POST', '/projects', { projectNumber, name: 'Changed signer' })).status).toBe(201);
    const beam = await api<{ id: string }>('POST', '/materials', { sku: `CS-BEAM-${run}`, name: 'Beam', unitOfMeasure: 'each', category: 'PROJECT_MATERIAL', projectNumber });
    expect(beam.status).toBe(201);
    beamId = beam.body.id;
  });

  afterAll(async () => {
    if (approvalWas !== undefined) await api('PUT', APPROVAL, { value: approvalWas, reason: 'Put back as the test found it' });
    await server?.close();
    await prisma.$disconnect();
  });

  it("refuses someone who changed a colleague's waiting order, and lets another signer sign it", async () => {
    const o = await draft(1000);
    await submit(o.id);
    await price(both, o, 9000);
    await refusedAsChanged(both, o.id);
    const view = (await both<{ canApprove: boolean; canSendBack: boolean; reason: string; approvers: Array<{ id: string }> }>('GET', `/purchase-orders/${o.id}/approval`)).body;
    expect(view).toMatchObject({ canApprove: false, canSendBack: false, reason: 'You changed what this order is signed for, so someone else must sign it.' });
    expect(view.approvers.map((a) => a.id)).not.toContain(ids['both']);
    expect(view.approvers.map((a) => a.id)).toContain(ids['manager']);
    const mine = (await both<Order[]>('GET', '/purchase-orders?awaitingMyApproval=true&kind=projects')).body;
    expect(mine.map((x) => x.id)).not.toContain(o.id);
    expect((await sign(manager, o.id)).body.status).toBe('APPROVED');
  });

  it('refuses them too when they changed the draft and a colleague submitted it', async () => {
    const o = await draft(1000);
    await price(both, o, 9000);
    await submit(o.id);
    await refusedAsChanged(both, o.id);
  });

  it('remembers through being sent back, and through signatures being cleared', async () => {
    const o = await draft(250000);
    await submit(o.id);
    await price(both, o, 260000);
    expect((await sign(manager, o.id)).status).toBe(200);
    expect((await director('POST', `/purchase-orders/${o.id}/send-back`, { reason: 'Check the terms' })).status).toBe(200);
    await submit(o.id);
    await refusedAsChanged(both, o.id);
  });

  it('counts the signed terms, but not remarks, contact names or dates', async () => {
    const o = await draft(1000);
    await submit(o.id);
    expect((await both('PATCH', `/purchase-orders/${o.id}`, { notes: 'Call before delivery', supplierContactName: 'Someone Else', expectedDeliveryDate: '2027-02-01' })).status).toBe(200);
    expect((await both<{ canApprove: boolean }>('GET', `/purchase-orders/${o.id}/approval`)).body.canApprove).toBe(true);
    expect((await both('PATCH', `/purchase-orders/${o.id}`, { shippingTerms: 'Ex works' })).status).toBe(200);
    await refusedAsChanged(both, o.id);
  });

  it('starts again once others have approved it: only a change since then counts', async () => {
    const o = await draft(1000);
    await submit(o.id);
    await price(both, o, 9000);
    expect((await sign(manager, o.id)).body.status).toBe('APPROVED');
    await price(buyer, o, 9500);
    expect((await sign(both, o.id)).body).toMatchObject({ status: 'APPROVED', revision: 1 });
    // Lowering it keeps the approval, but it is still a change nobody has signed for.
    await price(both, o, 9400);
    await price(buyer, o, 9900);
    await refusedAsChanged(both, o.id);
  });

  it('does not start again when approval is switched off: nobody signed that', async () => {
    const o = await draft(1000);
    await price(both, o, 9000);
    expect((await api('PUT', APPROVAL, { value: false, reason: 'Testing with it off' })).status).toBe(200);
    try {
      expect((await buyer<Order>('POST', `/purchase-orders/${o.id}/submit`)).body.status).toBe('APPROVED');
    } finally {
      expect((await api('PUT', APPROVAL, { value: true })).status).toBe(200);
    }
    await price(buyer, o, 9500);
    await refusedAsChanged(both, o.id);
    expect((await sign(manager, o.id)).body.status).toBe('APPROVED');
  });

  it('leaves the change log as it was: who changed it is not a change of the order', async () => {
    const o = await draft(1000);
    await price(both, o, 1100);
    const history = (await buyer<Array<{ action: string; after: Record<string, unknown> }>>('GET', `/purchase-orders/${o.id}/history`)).body;
    expect(Object.keys(history.find((h) => h.action === 'UPDATE')!.after)).toEqual(['unitPrices']);
  });

  it('fills in who changed the open orders from their history, and rolls back', async () => {
    const changedDraft = await draft(1000);
    await price(both, changedDraft, 1100);
    const approved = await draft(1000);
    await submit(approved.id);
    await price(both, approved, 1200);
    await sign(manager, approved.id);
    const remarked = await draft(1000);
    await both('PATCH', `/purchase-orders/${remarked.id}`, { notes: 'Only a remark' });
    const undone = new Error('undone');
    const changedBy = async (tx: Pick<typeof prisma, 'purchaseOrder'>, id: string) => (await tx.purchaseOrder.findUniqueOrThrow({ where: { id } })).changedByIds;
    await expect(prisma.$transaction(async (tx) => {
      for (let i = 0; i < 2; i += 1) for (const s of statements(ROLLBACK)) await tx.$executeRawUnsafe(s);
      for (const s of statements(MIGRATION)) await tx.$executeRawUnsafe(s);
      expect(await changedBy(tx, changedDraft.id)).toEqual([ids['both']]);
      expect(await changedBy(tx, approved.id)).toEqual([]);
      expect(await changedBy(tx, remarked.id)).toEqual([]);
      throw undone;
    })).rejects.toBe(undone);
    expect(await changedBy(prisma, changedDraft.id)).toEqual([ids['both']]);
  });
});
