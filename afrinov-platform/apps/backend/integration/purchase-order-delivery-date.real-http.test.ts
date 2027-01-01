// Real-HTTP + real-database tests that a purchase order has one delivery date
// (ADR-099): every date moves together, and an order from before the rule,
// whose lines had dates of their own, settles on the latest when next edited.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';

interface Order { id: string; revision: number; expectedDeliveryDate: string | null; lines: Array<{ id: string; deliveryDate: string | null }> }

describe("a purchase order's one delivery date over real HTTP", () => {
  const run = runId();
  let server: TestServer;
  let api: ReturnType<typeof client>;
  let supplierId: string;
  let projectNumber: string;
  let items: string[];

  beforeAll(async () => {
    server = await startServer();
    api = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    projectNumber = `IT-DD-${run}`;
    supplierId = (await api<{ id: string }>('POST', '/suppliers', { name: `IT Delivery date ${run}` })).body.id;
    expect((await api('POST', '/projects', { projectNumber, name: 'Delivery date' })).status).toBe(201);
    items = [];
    for (const sku of ['DD-A', 'DD-B']) {
      const made = await api<{ id: string }>('POST', '/materials', { sku: `${sku}-${run}`, name: sku, unitOfMeasure: 'each', category: 'PROJECT_MATERIAL', projectNumber });
      expect(made.status).toBe(201);
      items.push(made.body.id);
    }
  });

  afterAll(async () => {
    await server?.close();
    await prisma.$disconnect();
  });

  async function raise(dates: [string?, string?], expected?: string): Promise<Order> {
    const made = await api<Order>('POST', '/purchase-orders', {
      supplierId, projectNumber, ...(expected ? { expectedDeliveryDate: expected } : {}),
      lines: items.map((materialId, i) => ({ materialId, orderedQty: 1, unitPrice: 10, ...(dates[i] ? { deliveryDate: dates[i] } : {}) })),
    });
    expect(made.status).toBe(201);
    return made.body;
  }
  /** The order's date, its lines having none of their own. */
  async function dateOf(id: string): Promise<string | null> {
    const o = (await api<Order>('GET', `/purchase-orders/${id}`)).body;
    expect(o.lines.map((l) => l.deliveryDate)).toEqual([null, null]);
    return o.expectedDeliveryDate?.slice(0, 10) ?? null;
  }
  const edit = async (id: string, body: Record<string, unknown>) => expect((await api('PATCH', `/purchase-orders/${id}`, body)).status).toBe(200);

  it('takes the latest of the dates a new order is raised with', async () => {
    expect(await dateOf((await raise(['2030-01-22', '2030-01-29'])).id)).toBe('2030-01-29');
    expect(await dateOf((await raise(['2030-01-22'], '2030-02-05')).id)).toBe('2030-02-05');
    expect(await dateOf((await raise([])).id)).toBeNull();
  });

  it('moves with the order’s date or a line’s, later or earlier, and can be cleared', async () => {
    const o = await raise([], '2030-01-29');
    await edit(o.id, { expectedDeliveryDate: '2030-02-05' });
    expect(await dateOf(o.id)).toBe('2030-02-05');
    await edit(o.id, { lineDeliveryDates: [{ lineId: o.lines[1]!.id, deliveryDate: '2030-01-22' }] });
    expect(await dateOf(o.id)).toBe('2030-01-22');
    await edit(o.id, { expectedDeliveryDate: null });
    expect(await dateOf(o.id)).toBeNull();
  });

  it('leaves an order from before the rule alone until it is edited, then settles it on the latest date', async () => {
    const o = await raise([], '2030-01-29');
    await prisma.purchaseOrderLine.update({ where: { id: o.lines[0]!.id }, data: { deliveryDate: new Date('2030-01-22T00:00:00Z') } });
    const before = (await api<Order>('GET', `/purchase-orders/${o.id}`)).body;
    expect(before.lines.map((l) => l.deliveryDate?.slice(0, 10) ?? null)).toEqual(['2030-01-22', null]);

    await edit(o.id, { notes: 'Call before delivery' });
    expect(await dateOf(o.id)).toBe('2030-01-29');
    // Its Activity says which line moved, from and to.
    const entry = await prisma.auditLogEntry.findFirstOrThrow({ where: { entityType: 'PurchaseOrder', entityId: o.id, action: 'UPDATE' }, orderBy: { createdAt: 'desc' } });
    const moved = (date: string) => ({ deliveryDates: [{ lineId: o.lines[0]!.id, deliveryDate: date }] });
    expect(entry.before).toMatchObject(moved('2030-01-22'));
    expect(entry.after).toMatchObject(moved('2030-01-29'));
    // Settled once: saving it again with the same date is no change.
    const log = () => prisma.auditLogEntry.count({ where: { entityType: 'PurchaseOrder', entityId: o.id } });
    const entries = await log();
    await edit(o.id, { expectedDeliveryDate: '2030-01-29' });
    expect(await log()).toBe(entries);
  });

  it('refuses a date for a line that is not on the order, changing nothing', async () => {
    const o = await raise([], '2030-01-29');
    const other = await raise([]);
    const res = await api('PATCH', `/purchase-orders/${o.id}`, { lineDeliveryDates: [{ lineId: other.lines[0]!.id, deliveryDate: '2030-03-01' }] });
    expect(res.status).toBe(400);
    expect(await dateOf(o.id)).toBe('2030-01-29');
  });
});
