// Real-HTTP + real-database tests that a purchase order's lines stay in the
// order they were entered (migration 130). PostgreSQL returns unsorted rows as
// they are stored, and a changed row is stored again further on, so an edited
// line used to move, and took another No. on the printed order.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';

const FILE = '20260101000130_purchase_order_line_no';
const statements = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8').replace(/\r/g, '').replace(/^--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);

interface Line { id: string; materialId: string }
interface Order { id: string; lines: Line[] }

describe("a purchase order's lines over real HTTP", () => {
  const run = runId();
  const projectNumber = `IT-LO-${run}`;
  let server: TestServer;
  let api: ReturnType<typeof client>;
  let supplierId: string;
  let items: string[];

  beforeAll(async () => {
    server = await startServer();
    api = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    supplierId = (await api<{ id: string }>('POST', '/suppliers', { name: `IT Line order ${run}` })).body.id;
    expect((await api('POST', '/projects', { projectNumber, name: 'Line order' })).status).toBe(201);
    items = [];
    for (const sku of ['LO-C', 'LO-A', 'LO-B']) {
      const made = await api<{ id: string }>('POST', '/materials', { sku: `${sku}-${run}`, name: sku, unitOfMeasure: 'each', category: 'PROJECT_MATERIAL', projectNumber });
      expect(made.status).toBe(201);
      items.push(made.body.id);
    }
  });

  afterAll(async () => {
    await server?.close();
    await prisma.$disconnect();
  });

  async function raise(): Promise<Order> {
    const made = await api<Order>('POST', '/purchase-orders', { supplierId, projectNumber, lines: items.map((materialId) => ({ materialId, orderedQty: 2, unitPrice: 10 })) });
    expect(made.status).toBe(201);
    return made.body;
  }
  const shown = (lines: Line[]) => lines.map((l) => l.materialId);

  it('stay as entered on the order, the lists and Receive stock, after the first is changed', async () => {
    const made = await raise();
    expect(shown(made.lines)).toEqual(items);
    const first = made.lines[0]!.id;
    expect((await api('PATCH', `/purchase-orders/${made.id}`, { linePrices: [{ lineId: first, unitPrice: 12 }], lineDiscounts: [{ lineId: first, discountPercent: 5 }], lineDeliveryDates: [{ lineId: first, deliveryDate: '2030-01-31' }] })).status).toBe(200);

    expect(shown((await api<Order>('GET', `/purchase-orders/${made.id}`)).body.lines)).toEqual(items);
    const listed = (await api<Order[]>('GET', '/purchase-orders')).body.find((o) => o.id === made.id)!;
    expect(shown(listed.lines)).toEqual(items);

    await prisma.purchaseOrder.update({ where: { id: made.id }, data: { status: 'APPROVED' } });
    const receivable = (await api<Order[]>('GET', '/purchase-orders/receivable')).body.find((o) => o.id === made.id)!;
    expect(shown(receivable.lines)).toEqual(items);
  });

  it('numbers the lines of orders raised before: as the RFQ has them, else as stored', async () => {
    const plain = await raise();
    const awarded = await raise();
    const request = async (lines: Array<{ materialId: string; quantity: number }>) => {
      const rfq = await api<{ id: string }>('POST', '/rfqs', { projectNumber, supplierIds: [supplierId], lines });
      expect(rfq.status).toBe(201);
      return rfq.body.id;
    };
    const rfqId = await request([...items].reverse().map((materialId) => ({ materialId, quantity: 2 })));
    // The same item asked for twice, in different quantities, with another between.
    const asked = [{ materialId: items[0]!, quantity: 2 }, { materialId: items[1]!, quantity: 1 }, { materialId: items[0]!, quantity: 5 }];
    const repeatedRfqId = await request(asked);
    const repeated = (await api<Order>('POST', '/purchase-orders', { supplierId, projectNumber, lines: asked.map((l) => ({ materialId: l.materialId, orderedQty: l.quantity })) })).body;
    const undo = new Error('undo');
    const seen: Record<string, string[]> = {};
    await expect(prisma.$transaction(async (tx) => {
      // Its first line is stored again, last, as an edit before the migration left it.
      await tx.$executeRaw`UPDATE purchase_order_lines SET unit_price = 11 WHERE id = ${plain.lines[0]!.id}`;
      await tx.$executeRaw`UPDATE rfqs SET purchase_order_id = ${awarded.id} WHERE id = ${rfqId}`;
      await tx.$executeRaw`UPDATE rfqs SET purchase_order_id = ${repeated.id} WHERE id = ${repeatedRfqId}`;
      await tx.$executeRaw`UPDATE purchase_order_lines SET unit_price = 11 WHERE id = ${repeated.lines[0]!.id}`;
      // Twice is safe.
      for (let i = 0; i < 2; i += 1) for (const s of statements(`prisma/rollbacks/${FILE}.sql`)) await tx.$executeRawUnsafe(s);
      for (const s of statements(`prisma/migrations/${FILE}/migration.sql`)) await tx.$executeRawUnsafe(s);
      for (const id of [plain.id, awarded.id, repeated.id]) {
        const lines = await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: id }, orderBy: { lineNo: 'asc' } });
        expect(lines.map((l) => l.lineNo)).toEqual([1, 2, 3]);
        seen[id] = shown(lines);
        if (id === repeated.id) expect(lines.map((l) => l.orderedQty.toNumber())).toEqual([2, 1, 5]);
      }
      throw undo;
    }, { timeout: 30_000 })).rejects.toBe(undo);
    expect(seen[repeated.id]).toEqual(asked.map((l) => l.materialId));
    expect(seen[awarded.id]).toEqual([...items].reverse());
    expect(seen[plain.id]).toEqual([items[1], items[2], items[0]]);
  });
});
