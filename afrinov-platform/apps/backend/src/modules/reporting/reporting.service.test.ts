// Unit tests for the ReportingService — the read-only reporting layer.
//
// ReportingService is distinct from ReportService (report.service.ts).
// It exposes: currentStock, lowStock, movementHistory, projectConsumption.
// All reads are computed from the ledger (ADR-002).
//
// Settings are resolved via SettingsService.getValue, which in test mode
// reads from the mocked `setting` table and falls back to catalog defaults
// when no row exists — so tests don't need to seed settings unless they
// want to override a toggle (e.g. enableStockAlerts).
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Prisma } from '@prisma/client';

interface Mat {
  id: string; sku: string; name: string; category: string; unitOfMeasure: string; requiredStock: Prisma.Decimal; unitCost: Prisma.Decimal | null; active: boolean;
  projectNumber?: string | null; project?: { name: string | null; status: string } | null;
}
interface Loc { id: string; name: string; type: string; active: boolean }
// heldForProject: '' (Stores) unless held for a project, as the table keys it.
interface Bal { materialId: string; locationId: string; quantity: Prisma.Decimal; updatedAt: Date; heldForProject?: string }
interface Tx {
  id: string; postedAt: Date; type: string; materialId: string; locationId: string;
  quantity: Prisma.Decimal; actorId: string; recipientId: string | null; reasonCode: string | null;
  reasonNote: string | null; projectNumber: string | null; referenceType: string | null; referenceId: string | null;
  heldForProject?: string | null;
  material?: { sku: string; name: string; category: string; unitOfMeasure: string };
  location?: { name: string };
  actor?: { id: string; name: string; email: string };
}

const db = {
  balances: [] as Bal[],
  materials: [] as Mat[],
  locations: [] as Loc[],
  transactions: [] as Tx[],
  receipts: [] as Array<{ materialId: string; receivedAt: Date; supplier: string; status: string }>,
  // Purchase order lines, each with its order's id, number, status, project and expected delivery.
  orderLines: [] as Array<{
    materialId: string; orderedQty: number; receivedQty: number; deliveryDate: Date | null;
    order: { id: string; number: string; status: string; projectNumber: string | null; expectedDeliveryDate: Date | null };
  }>,
  settings: new Map<string, { value: unknown }>(),
  projects: [] as Array<{ projectNumber: string; name: string | null; status: string }>,
};

const DEC = (n: number) => new Prisma.Decimal(n);

// Tools out on loan, per item (see tool-loans.ts); none unless a test lends some.
const loans = vi.hoisted(() => ({ out: new Map<string, number>() }));
vi.mock('../../shared/inventory/tool-loans.js', async () => {
  const { Prisma } = await import('@prisma/client');
  return { onLoanByMaterial: async () => new Map([...loans.out].map(([k, v]) => [k, new Prisma.Decimal(v)])) };
});
vi.mock('../../shared/db.js', () => ({
  get prisma() { return makePrisma(); },
}));

function makePrisma(): unknown {
  return {
    project: {
      findMany: async ({ where }: { where: { projectNumber: { in: string[] } } }) => db.projects.filter((p) => where.projectNumber.in.includes(p.projectNumber)),
    },
    inventoryBalance: {
      findMany: async ({ where, include }: { where?: { locationId?: string; materialId?: string | { in: string[] } }; include?: unknown } = {}) => {
        let list = db.balances.map((b) => ({ heldForProject: '', ...b }));
        if (where?.locationId) list = list.filter((b) => b.locationId === where.locationId);
        const mid = where?.materialId;
        if (typeof mid === 'string') list = list.filter((b) => b.materialId === mid);
        else if (mid?.in) list = list.filter((b) => mid.in.includes(b.materialId));
        return include ? list.map((b) => ({ ...b, location: { name: db.locations.find((l) => l.id === b.locationId)?.name ?? 'Loc' } })) : list;
      },
      groupBy: async ({ where }: { where?: { materialId?: { in: string[] }; heldForProject?: string } } = {}) => {
        const sums = new Map<string, Prisma.Decimal>();
        for (const b of db.balances) {
          if (where?.materialId?.in && !where.materialId.in.includes(b.materialId)) continue;
          if (where?.heldForProject !== undefined && (b.heldForProject ?? '') !== where.heldForProject) continue;
          sums.set(b.materialId, (sums.get(b.materialId) ?? DEC(0)).add(b.quantity));
        }
        return [...sums].map(([materialId, quantity]) => ({ materialId, _sum: { quantity } }));
      },
    },
    material: {
      findMany: async ({ where }: { where?: { id?: { in: string[] }; active?: boolean; category?: string | { not: string } } } = {}) => {
        let list = db.materials.slice();
        if (where?.id?.in) list = list.filter((m) => where.id!.in.includes(m.id));
        if (where?.active !== undefined) list = list.filter((m) => m.active === where.active);
        const category = where?.category;
        if (typeof category === 'string') list = list.filter((m) => m.category === category);
        else if (category) list = list.filter((m) => m.category !== category.not);
        return list;
      },
    },
    location: {
      findMany: async ({ where }: { where?: { id: { in: string[] } } } = {}) => {
        let list = db.locations.slice();
        if (where?.id?.in) list = list.filter((l) => where.id.in.includes(l.id));
        return list;
      },
    },
    inventoryTransaction: {
      findMany: async ({ where, take }: { where?: Record<string, unknown>; take?: number } = {}) => {
        let list = db.transactions.slice();
        const w = where as { materialId?: string; type?: string | { in: string[] }; projectNumber?: string; OR?: Array<{ projectNumber?: string; heldForProject?: string }>; postedAt?: { gte?: Date; lt?: Date; lte?: Date } } | undefined;
        if (w?.materialId) list = list.filter((t) => t.materialId === w.materialId);
        if (w?.type) {
          const types = typeof w.type === 'string' ? [w.type] : w.type.in;
          list = list.filter((t) => types.includes(t.type));
        }
        if (w?.projectNumber) list = list.filter((t) => t.projectNumber === w.projectNumber);
        if (w?.OR) list = list.filter((t) => w.OR!.some((c) => (c.projectNumber !== undefined && t.projectNumber === c.projectNumber) || (c.heldForProject !== undefined && t.heldForProject === c.heldForProject)));
        if (w?.postedAt) {
          if (w.postedAt.gte) list = list.filter((t) => t.postedAt >= w.postedAt!.gte!);
          if (w.postedAt.lte) list = list.filter((t) => t.postedAt <= w.postedAt!.lte!);
          if (w.postedAt.lt) list = list.filter((t) => t.postedAt < w.postedAt!.lt!);
        }
        list.sort((a, b) => b.postedAt.getTime() - a.postedAt.getTime());
        if (take) list = list.slice(0, take);
        return list.map((t) => {
          const m = db.materials.find((x) => x.id === t.materialId);
          const l = db.locations.find((x) => x.id === t.locationId);
          return {
            ...t,
            material: { sku: m?.sku ?? 'SKU', name: m?.name ?? 'Mat', category: m?.category ?? 'C', unitOfMeasure: m?.unitOfMeasure ?? 'each' },
            location: { name: l?.name ?? 'Loc' },
            actor: { id: t.actorId, name: 'Actor', email: 'actor@test' },
          };
        });
      },
    },
    setting: {
      findUnique: async ({ where }: { where: { key: string } }) => db.settings.get(where.key) ?? null,
    },
    purchaseOrderLine: {
      findMany: async ({ where }: { where: { materialId: { in: string[] }; purchaseOrder: { status: { in: string[] }; projectNumber: null } } }) => db.orderLines
        .filter((l) => where.materialId.in.includes(l.materialId) && where.purchaseOrder.status.in.includes(l.order.status)
          && l.order.projectNumber === where.purchaseOrder.projectNumber)
        .map((l) => ({
          materialId: l.materialId, orderedQty: DEC(l.orderedQty), receivedQty: DEC(l.receivedQty), deliveryDate: l.deliveryDate,
          purchaseOrder: { id: l.order.id, number: l.order.number, expectedDeliveryDate: l.order.expectedDeliveryDate, status: l.order.status },
        })),
    },
    goodsReceiptLine: {
      findMany: async ({ where }: { where: { materialId: { in: string[] }; goodsReceipt: { status: string } } }) => db.receipts
        .filter((r) => where.materialId.in.includes(r.materialId) && r.status === where.goodsReceipt.status)
        .sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime())
        .map((r) => ({ materialId: r.materialId, goodsReceipt: { receivedAt: r.receivedAt, supplier: { id: `sup-${r.supplier}`, name: r.supplier } } })),
    },
  };
}

beforeEach(() => {
  db.balances = [];
  db.materials = [];
  db.locations = [];
  db.transactions = [];
  db.receipts = [];
  db.orderLines = [];
  db.settings.clear();
});

describe('ReportingService', () => {
  function seedMaterials() {
    db.materials = [
      { id: 'm-1', sku: 'SKU-001', name: 'Bolt M8', category: 'FASTENERS', unitOfMeasure: 'PCS', requiredStock: DEC(10), unitCost: DEC(5), active: true },
      { id: 'm-2', sku: 'SKU-002', name: 'Cable 1mm', category: 'ELECTRICAL', unitOfMeasure: 'MTR', requiredStock: DEC(50), unitCost: DEC(10), active: true },
      { id: 'm-3', sku: 'SKU-003', name: 'Paint Red', category: 'CONSUMABLES', unitOfMeasure: 'LTR', requiredStock: DEC(25), unitCost: DEC(20), active: true },
    ];
    db.locations = [
      { id: 'l-1', name: 'Main Storeroom', type: 'STOREROOM', active: true },
      { id: 'l-2', name: 'Boiler Shop', type: 'SHOP_FLOOR_AREA', active: true },
    ];
  }

  describe('currentStock', () => {
    it('returns an empty array when there are no balances', async () => {
      seedMaterials();
      const { ReportingService } = await import('./reporting.service.js');
      const result = await ReportingService.currentStock();
      expect(result).toEqual([]);
    });

    it('returns enriched rows with the correct shape', async () => {
      seedMaterials();
      db.balances = [
        { materialId: 'm-1', locationId: 'l-1', quantity: DEC(20), updatedAt: new Date() },
        { materialId: 'm-2', locationId: 'l-2', quantity: DEC(30), updatedAt: new Date() },
      ];
      const { ReportingService } = await import('./reporting.service.js');
      const result = await ReportingService.currentStock();
      expect(result).toHaveLength(2);
      const first = result[0]!;
      expect(first.materialSku).toBe('SKU-001');
      expect(first.materialName).toBe('Bolt M8');
      expect(first.locationName).toBe('Main Storeroom');
      expect(first.quantity).toBe('20');
      expect(first.requiredStock).toBe('10');
    });

    it('marks items needing re-order (URGENT or WARNING) when alerts are enabled (default)', async () => {
      seedMaterials();
      db.balances = [
        { materialId: 'm-1', locationId: 'l-1', quantity: DEC(5), updatedAt: new Date() },
        { materialId: 'm-2', locationId: 'l-1', quantity: DEC(100), updatedAt: new Date() },
      ];
      const { ReportingService } = await import('./reporting.service.js');
      const result = await ReportingService.currentStock();
      const below = result.find((r) => r.materialId === 'm-1');
      expect(below).toMatchObject({ belowThreshold: false, stockStatus: 'OK', percentOfRequired: 50 });
      const above = result.find((r) => r.materialId === 'm-2');
      expect(above).toMatchObject({ belowThreshold: false, stockStatus: 'OK', percentOfRequired: 200 });
      db.balances = [{ materialId: 'm-1', locationId: 'l-1', quantity: DEC(1), updatedAt: new Date() }];
      expect((await ReportingService.currentStock())[0]).toMatchObject({ belowThreshold: true, stockStatus: 'URGENT', percentOfRequired: 10 });
    });

    it('never marks anything below threshold when enableStockAlerts is off', async () => {
      seedMaterials();
      db.settings.set('inventory.enableStockAlerts', { value: false });
      db.balances = [
        { materialId: 'm-1', locationId: 'l-1', quantity: DEC(0), updatedAt: new Date() },
        { materialId: 'm-3', locationId: 'l-2', quantity: DEC(1), updatedAt: new Date() },
      ];
      const { ReportingService } = await import('./reporting.service.js');
      const result = await ReportingService.currentStock();
      expect(result.every((r) => r.belowThreshold === false && r.stockStatus === null)).toBe(true);
    });

    it('judges each row by the item\'s total across locations', async () => {
      seedMaterials();
      // Bolt: required 10; 1 + 3 = 4 on hand in all = 40% → OK, though each row alone is below 40%.
      db.balances = [
        { materialId: 'm-1', locationId: 'l-1', quantity: DEC(1), updatedAt: new Date() },
        { materialId: 'm-1', locationId: 'l-2', quantity: DEC(3), updatedAt: new Date() },
      ];
      const { ReportingService } = await import('./reporting.service.js');
      const result = await ReportingService.currentStock();
      expect(result.map((r) => [r.locationId, r.stockStatus, r.requiredStock])).toEqual([['l-1', 'OK', '10'], ['l-2', 'OK', '10']]);
    });

    it('filters by locationId', async () => {
      seedMaterials();
      db.balances = [
        { materialId: 'm-1', locationId: 'l-1', quantity: DEC(20), updatedAt: new Date() },
        { materialId: 'm-1', locationId: 'l-2', quantity: DEC(20), updatedAt: new Date() },
      ];
      const { ReportingService } = await import('./reporting.service.js');
      const result = await ReportingService.currentStock({ locationId: 'l-2' });
      expect(result).toHaveLength(1);
      expect(result[0]!.locationId).toBe('l-2');
    });

    it('filters by materialId', async () => {
      seedMaterials();
      db.balances = [
        { materialId: 'm-1', locationId: 'l-1', quantity: DEC(20), updatedAt: new Date() },
        { materialId: 'm-2', locationId: 'l-1', quantity: DEC(30), updatedAt: new Date() },
      ];
      const { ReportingService } = await import('./reporting.service.js');
      const result = await ReportingService.currentStock({ materialId: 'm-1' });
      expect(result).toHaveLength(1);
      expect(result[0]!.materialId).toBe('m-1');
    });
  });

  describe('stockStatus', () => {
    // Qodo, PR #142: Stores can't issue stock held for a project, so it can't make a Stores item look healthy.
    it('grades a Stores item by its Stores stock, not stock held for a project', async () => {
      seedMaterials();
      db.balances = [{ materialId: 'm-1', locationId: 'l-1', quantity: DEC(1), updatedAt: new Date() }];
      const { ReportingService } = await import('./reporting.service.js');
      const storesOnly = (await ReportingService.stockStatus()).find((r) => r.materialId === 'm-1')!;
      const storesRow = (await ReportingService.currentStock()).find((r) => r.materialId === 'm-1')!;
      db.balances.push({ materialId: 'm-1', locationId: 'l-1', quantity: DEC(100), updatedAt: new Date(), heldForProject: '1369' });
      const withHeld = (await ReportingService.stockStatus()).find((r) => r.materialId === 'm-1')!;
      expect(withHeld).toMatchObject({ onHand: '1', status: storesOnly.status, reorderQuantity: storesOnly.reorderQuantity });
      const rows = (await ReportingService.currentStock()).filter((r) => r.materialId === 'm-1');
      expect(rows.map((r) => r.heldForProject)).toEqual([null, '1369']);
      for (const r of rows) expect(r.stockStatus).toBe(storesRow.stockStatus);
    });

    it('is for Stores: Projects material is left out unless asked for', async () => {
      seedMaterials();
      db.materials.push({ id: 'p-1', sku: '1369-PIPE', name: 'Pipe', category: 'PROJECT_MATERIAL', unitOfMeasure: 'm', requiredStock: DEC(0), unitCost: null, active: true, projectNumber: '1369', project: { name: 'Plant upgrade', status: 'ACTIVE' } });
      db.balances = [];
      const { ReportingService } = await import('./reporting.service.js');
      expect((await ReportingService.stockStatus()).map((r) => r.sku)).not.toContain('1369-PIPE');
      // Asking for the Project Material category in Stores gives nothing: both filters apply.
      expect(await ReportingService.stockStatus({ category: 'PROJECT_MATERIAL' })).toEqual([]);
      expect((await ReportingService.stockStatus({ category: 'PROJECT_MATERIAL', section: 'PROJECTS' })).map((r) => r.sku)).toEqual(['1369-PIPE']);
      const all = await ReportingService.stockStatus({ section: 'ALL' });
      expect(all.find((r) => r.sku === '1369-PIPE')).toMatchObject({ projectNumber: '1369', project: { name: 'Plant upgrade', status: 'ACTIVE' } });
    });

    // ADR-031: Materials lists inactive items, so it asks for them; everyone else keeps to active ones.
    it('adds inactive items only when asked, with the stock they still hold', async () => {
      seedMaterials();
      db.materials.push({ id: 'm-9', sku: 'SKU-009', name: 'Old part', category: 'CONSUMABLES', unitOfMeasure: 'each', requiredStock: DEC(0), unitCost: null, active: false });
      db.balances = [{ materialId: 'm-9', locationId: 'l-1', quantity: DEC(4), updatedAt: new Date() }];
      const { ReportingService } = await import('./reporting.service.js');
      expect((await ReportingService.stockStatus()).map((r) => r.sku)).not.toContain('SKU-009');
      const row = (await ReportingService.stockStatus({ includeInactive: true })).find((r) => r.sku === 'SKU-009');
      expect(row).toMatchObject({ onHand: '4', active: false, stockState: 'IN_STOCK' });
    });

    it('says where each item stands, and keeps what is held for a project apart from on hand', async () => {
      seedMaterials();
      db.balances = [
        { materialId: 'm-1', locationId: 'l-1', quantity: DEC(0), updatedAt: new Date() },
        { materialId: 'm-2', locationId: 'l-1', quantity: DEC(6), updatedAt: new Date(), heldForProject: '1369' },
      ];
      const { ReportingService } = await import('./reporting.service.js');
      const rows = await ReportingService.stockStatus();
      expect(rows.find((r) => r.materialId === 'm-1')).toMatchObject({ onHand: '0', heldForProjects: '0', stockState: 'OUT_OF_STOCK' });
      expect(rows.find((r) => r.materialId === 'm-2')).toMatchObject({ onHand: '0', heldForProjects: '6', stockState: 'HELD_FOR_PROJECT' });
      expect(rows.find((r) => r.materialId === 'm-3')).toMatchObject({ stockState: 'NEVER_RECEIVED' });
    });

    it('grades every active item by on hand as a share of Required Stock, most urgent first', async () => {
      seedMaterials();
      db.materials.push(
        { id: 'm-4', sku: 'SKU-004', name: 'Tape', category: 'CONSUMABLES', unitOfMeasure: 'roll', requiredStock: DEC(0), unitCost: null, active: true },
        { id: 'm-5', sku: 'SKU-005', name: 'Old part', category: 'CONSUMABLES', unitOfMeasure: 'each', requiredStock: DEC(10), unitCost: null, active: false },
      );
      db.balances = [
        { materialId: 'm-1', locationId: 'l-1', quantity: DEC(1), updatedAt: new Date() }, // 10% of 10
        { materialId: 'm-1', locationId: 'l-2', quantity: DEC(0.9), updatedAt: new Date() }, // 19% in all → URGENT
        { materialId: 'm-2', locationId: 'l-1', quantity: DEC(10), updatedAt: new Date() }, // 20% of 50 → WARNING
        { materialId: 'm-3', locationId: 'l-1', quantity: DEC(10), updatedAt: new Date() }, // 40% of 25 → OK
        { materialId: 'm-4', locationId: 'l-1', quantity: DEC(7), updatedAt: new Date() }, // no Required Stock
      ];
      const { ReportingService } = await import('./reporting.service.js');
      const rows = await ReportingService.stockStatus();
      expect(rows.map((r) => [r.sku, r.status, r.percentOfRequired, r.onHand, r.reorderQuantity])).toEqual([
        ['SKU-001', 'URGENT', 19, '1.9', '8.1'],
        ['SKU-002', 'WARNING', 20, '10', '40'],
        ['SKU-003', 'OK', 40, '10', '15'],
        ['SKU-004', 'NOT_SET', null, '7', '0'],
      ]);
      expect(rows[0]!.locations).toEqual([
        { locationId: 'l-2', locationName: 'Boiler Shop', quantity: '0.9' },
        { locationId: 'l-1', locationName: 'Main Storeroom', quantity: '1' },
      ]);
    });

    it('counts a tool out on loan as still owned', async () => {
      seedMaterials();
      db.balances = [{ materialId: 'm-2', locationId: 'l-1', quantity: DEC(10), updatedAt: new Date() }];
      loans.out.set('m-2', 15); // 10 in store + 15 lent = 25 of 50 owned
      try {
        const { ReportingService } = await import('./reporting.service.js');
        const row = (await ReportingService.stockStatus()).find((r) => r.sku === 'SKU-002')!;
        expect([row.onHand, row.onLoan, row.percentOfRequired, row.status, row.reorderQuantity]).toEqual(['10', '15', 50, 'OK', '25']);
      } finally {
        loans.out.clear();
      }
    });

    // What is on approved Stores orders is still to come: it lowers what is left to order, not the status.
    it('counts what is still to come on approved Stores orders, soonest due first', async () => {
      seedMaterials();
      db.balances = [{ materialId: 'm-2', locationId: 'l-1', quantity: DEC(10), updatedAt: new Date() }]; // 10 of 50: WARNING, 40 short
      const order = (id: string, status: string, over: Partial<(typeof db.orderLines)[number]['order']> = {}) => ({
        id, number: `AFRI-${id}`, status, projectNumber: null, expectedDeliveryDate: new Date('2026-11-20'), ...over,
      });
      db.orderLines = [
        // Partly received: 15 of 25 still to come, due on the order's date.
        { materialId: 'm-2', orderedQty: 25, receivedQty: 10, deliveryDate: null, order: order('2', 'PARTIALLY_RECEIVED') },
        // Its own, earlier date.
        { materialId: 'm-2', orderedQty: 10, receivedQty: 0, deliveryDate: new Date('2026-11-05'), order: order('3', 'APPROVED') },
        // Not counted: a draft, one awaiting approval (shown apart, F13-4), a cancelled one, a received line, and a project order.
        { materialId: 'm-2', orderedQty: 100, receivedQty: 0, deliveryDate: null, order: order('4', 'DRAFT') },
        { materialId: 'm-2', orderedQty: 100, receivedQty: 0, deliveryDate: null, order: order('5', 'PENDING_APPROVAL') },
        { materialId: 'm-2', orderedQty: 100, receivedQty: 0, deliveryDate: null, order: order('6', 'CANCELLED') },
        { materialId: 'm-2', orderedQty: 5, receivedQty: 5, deliveryDate: null, order: order('7', 'PARTIALLY_RECEIVED') },
        { materialId: 'm-2', orderedQty: 100, receivedQty: 0, deliveryDate: null, order: order('8', 'APPROVED', { projectNumber: '1369' }) },
        // More than is short: nothing left to order.
        { materialId: 'm-3', orderedQty: 40, receivedQty: 0, deliveryDate: null, order: order('9', 'APPROVED', { expectedDeliveryDate: null }) },
      ];
      const { ReportingService } = await import('./reporting.service.js');
      // Not counted unless asked for: with procurement off, those orders can't be received.
      expect((await ReportingService.stockStatus()).find((r) => r.sku === 'SKU-002')).toMatchObject({ onOrder: '0', orders: [], reorderQuantity: '40' });
      const rows = await ReportingService.stockStatus({ orders: true });
      const cable = rows.find((r) => r.sku === 'SKU-002')!;
      expect([cable.status, cable.onHand, cable.onOrder, cable.reorderQuantity]).toEqual(['WARNING', '10', '25', '15']);
      expect(cable.orders).toEqual([
        { purchaseOrderId: '3', number: 'AFRI-3', outstanding: '10', dueDate: '2026-11-05' },
        { purchaseOrderId: '2', number: 'AFRI-2', outstanding: '15', dueDate: '2026-11-20' },
      ]);
      // Waiting for approval: shown beside it, not taken off the re-order quantity (F13-4).
      expect([cable.awaitingApproval, cable.awaitingOrders]).toEqual(['100', [{ purchaseOrderId: '5', number: 'AFRI-5', outstanding: '100', dueDate: '2026-11-20' }]]);
      const paint = rows.find((r) => r.sku === 'SKU-003')!;
      expect([paint.status, paint.onOrder, paint.reorderQuantity, paint.orders[0]!.dueDate]).toEqual(['URGENT', '40', '0', null]);
      const bolt = rows.find((r) => r.sku === 'SKU-001')!;
      expect([bolt.onOrder, bolt.orders, bolt.reorderQuantity, bolt.awaitingApproval, bolt.awaitingOrders]).toEqual(['0', [], '10', '0', []]);
    });

    it('lists an item with no stock anywhere as URGENT', async () => {
      seedMaterials();
      const { ReportingService } = await import('./reporting.service.js');
      const rows = await ReportingService.stockStatus({ status: ['URGENT'] });
      expect(rows.map((r) => [r.sku, r.onHand, r.percentOfRequired])).toEqual([['SKU-001', '0', 0], ['SKU-002', '0', 0], ['SKU-003', '0', 0]]);
    });

    it('uses the bands from settings', async () => {
      seedMaterials();
      db.settings.set('inventory.urgentBelowPercent', { value: 10 });
      db.settings.set('inventory.warningBelowPercent', { value: 60 });
      db.balances = [{ materialId: 'm-1', locationId: 'l-1', quantity: DEC(5), updatedAt: new Date() }];
      const { ReportingService } = await import('./reporting.service.js');
      const rows = await ReportingService.stockStatus({ status: ['WARNING'] });
      expect(rows.map((r) => r.sku)).toContain('SKU-001');
    });

    it('names the supplier of the latest posted goods receipt', async () => {
      seedMaterials();
      db.receipts = [
        { materialId: 'm-1', receivedAt: new Date('2026-08-01'), supplier: 'Old Supplier', status: 'POSTED' },
        { materialId: 'm-1', receivedAt: new Date('2026-09-18'), supplier: 'Hydroscand', status: 'POSTED' },
        { materialId: 'm-1', receivedAt: new Date('2026-10-01'), supplier: 'Draft Only', status: 'DRAFT' },
      ];
      const { ReportingService } = await import('./reporting.service.js');
      const rows = await ReportingService.stockStatus();
      expect(rows.find((r) => r.sku === 'SKU-001')?.lastSupplier).toEqual({ id: 'sup-Hydroscand', name: 'Hydroscand', receivedAt: '2026-09-18T00:00:00.000Z' });
      expect(rows.find((r) => r.sku === 'SKU-002')?.lastSupplier).toBeNull();
    });

    it('filters by category', async () => {
      seedMaterials();
      const { ReportingService } = await import('./reporting.service.js');
      // A category the schema has. This asked for 'ELECTRICAL', which the in-memory
      // fake accepted but PostgreSQL refuses: on a real database the same call was
      // a 500 (TD-029), and is now a 400.
      expect((await ReportingService.stockStatus({ category: 'CONSUMABLES' })).map((r) => r.sku)).toEqual(['SKU-003']);
      await expect(ReportingService.stockStatus({ category: 'ELECTRICAL' })).rejects.toMatchObject({ statusCode: 400, code: 'VALIDATION_ERROR' });
    });
  });

  describe('stockValue', () => {
    it('keeps Projects material in the totals, splits it by project, and counts statuses for Stores only', async () => {
      seedMaterials();
      db.materials.push(
        { id: 'p-1', sku: '1369-PIPE', name: 'Pipe', category: 'PROJECT_MATERIAL', unitOfMeasure: 'm', requiredStock: DEC(0), unitCost: DEC(100), active: true, projectNumber: '1369', project: { name: 'Plant upgrade', status: 'COMPLETED' } },
        { id: 'p-2', sku: '1369-FLANGE', name: 'Flange', category: 'PROJECT_MATERIAL', unitOfMeasure: 'each', requiredStock: DEC(0), unitCost: null, active: true, projectNumber: '1369', project: { name: 'Plant upgrade', status: 'COMPLETED' } },
        { id: 'p-3', sku: 'OLD-PLATE', name: 'Plate', category: 'PROJECT_MATERIAL', unitOfMeasure: 'each', requiredStock: DEC(0), unitCost: DEC(10), active: true, projectNumber: null, project: null },
      );
      db.balances = [
        { materialId: 'm-1', locationId: 'l-1', quantity: DEC(4), updatedAt: new Date() },
        { materialId: 'p-1', locationId: 'l-1', quantity: DEC(3), updatedAt: new Date() },  // 3 x 100 = 300
        { materialId: 'p-2', locationId: 'l-1', quantity: DEC(2), updatedAt: new Date() },  // no price
      ];
      const { ReportingService } = await import('./reporting.service.js');
      const v = await ReportingService.stockValue();
      expect(v.total).toEqual({ items: 6, itemsInStock: 3, value: 320, unpriced: 1 });
      expect(v.sections).toEqual({
        STORES: { items: 3, itemsInStock: 1, value: 20, unpriced: 0 },
        PROJECTS: { items: 3, itemsInStock: 2, value: 300, unpriced: 1 },
      });
      // A completed project's leftovers stay with it; items with no project come last.
      expect(v.projects).toEqual([
        { projectNumber: '1369', name: 'Plant upgrade', status: 'COMPLETED', items: 2, itemsInStock: 2, value: 300, unpriced: 1, leftovers: 2 },
        { projectNumber: null, name: null, status: null, items: 1, itemsInStock: 0, value: 0, unpriced: 0, leftovers: 0 },
      ]);
      // Projects material is never urgent or "out of stock": the three Stores items only.
      expect(v.status).toEqual({ URGENT: 2, WARNING: 0, OK: 1, NOT_SET: 0, outOfStock: 2 });
    });

    // Project Material Through the Store Roadmap, Phase 2: stock received for a
    // project is that project's; its value counts under it (Qodo, PR #143).
    it('counts the value of stock held for a project under that project, and no status for it', async () => {
      seedMaterials();
      db.materials.push({ id: 'p-1', sku: '1369-PIPE', name: 'Pipe', category: 'PROJECT_MATERIAL', unitOfMeasure: 'm', requiredStock: DEC(0), unitCost: DEC(100), active: true, projectNumber: '1369', project: { name: 'Plant upgrade', status: 'ACTIVE' } });
      db.projects = [{ projectNumber: '1402', name: 'Door rails', status: 'ACTIVE' }];
      db.balances = [
        { materialId: 'm-1', locationId: 'l-1', quantity: DEC(4), updatedAt: new Date() },                            // Stores: 4 × 5 = 20
        { materialId: 'm-2', locationId: 'l-1', quantity: DEC(3), updatedAt: new Date(), heldForProject: '1402' },   // a Stores item bought for 1402: 30
        { materialId: 'p-1', locationId: 'l-1', quantity: DEC(1), updatedAt: new Date() },                            // leftover of 1369: 100
        { materialId: 'p-1', locationId: 'l-1', quantity: DEC(2), updatedAt: new Date(), heldForProject: '1369' },   // 200
        { materialId: 'p-1', locationId: 'l-2', quantity: DEC(4), updatedAt: new Date(), heldForProject: '1402' },   // 400
      ];
      const { ReportingService } = await import('./reporting.service.js');
      const v = await ReportingService.stockValue();
      // Every item in the store is in the total, held stock included, as the Inventory report counts it.
      expect(v.total).toEqual({ items: 4, itemsInStock: 3, value: 750, unpriced: 0 });
      expect(v.sections).toEqual({
        STORES: { items: 3, itemsInStock: 2, value: 50, unpriced: 0 },
        PROJECTS: { items: 1, itemsInStock: 1, value: 700, unpriced: 0 },
      });
      expect(v.projects).toEqual([
        // The pipe is held for both projects, so Move to Stores takes it for neither
        // (Qodo, PR #149); 1402's cable is its alone (Phase 5).
        { projectNumber: '1369', name: 'Plant upgrade', status: 'ACTIVE', items: 1, itemsInStock: 1, value: 300, unpriced: 0, leftovers: 0 },
        { projectNumber: '1402', name: 'Door rails', status: 'ACTIVE', items: 2, itemsInStock: 2, value: 430, unpriced: 0, leftovers: 1 },
      ]);
      // The cable's 3 are held for 1402, not the store's: still urgent and out of stock.
      expect(v.status).toEqual({ URGENT: 2, WARNING: 0, OK: 1, NOT_SET: 0, outOfStock: 2 });
    });

    it('adds up on hand × unit price per category, as the Summary sheets do, with status counts', async () => {
      seedMaterials();
      db.materials.push({ id: 'm-4', sku: 'SKU-004', name: 'Tape', category: 'CONSUMABLES', unitOfMeasure: 'roll', requiredStock: DEC(0), unitCost: null, active: true });
      db.balances = [
        { materialId: 'm-1', locationId: 'l-1', quantity: DEC(4), updatedAt: new Date() },   // FASTENERS 4 × 5 = 20, 40% → OK
        { materialId: 'm-1', locationId: 'l-2', quantity: DEC(0), updatedAt: new Date() },
        { materialId: 'm-3', locationId: 'l-1', quantity: DEC(2.5), updatedAt: new Date() }, // CONSUMABLES 2.5 × 20 = 50, 10% → URGENT
        { materialId: 'm-4', locationId: 'l-1', quantity: DEC(3), updatedAt: new Date() },   // CONSUMABLES, no price, NOT_SET
      ];
      const { ReportingService } = await import('./reporting.service.js');
      const v = await ReportingService.stockValue();
      expect(v.currency).toBe('ZAR');
      expect(v.categories).toEqual([
        { category: 'CONSUMABLES', items: 2, itemsInStock: 2, value: 50, unpriced: 1, share: 0.714 },
        { category: 'ELECTRICAL', items: 1, itemsInStock: 0, value: 0, unpriced: 0, share: 0 },
        { category: 'FASTENERS', items: 1, itemsInStock: 1, value: 20, unpriced: 0, share: 0.286 },
      ]);
      expect(v.total).toEqual({ items: 4, itemsInStock: 3, value: 70, unpriced: 1 });
      // Cable (m-2) has nothing anywhere: URGENT and out of stock.
      expect(v.status).toEqual({ URGENT: 2, WARNING: 0, OK: 1, NOT_SET: 1, outOfStock: 1 });
    });
  });

  describe('lowStock', () => {
    it('returns an empty array when enableStockAlerts is off', async () => {
      seedMaterials();
      db.settings.set('inventory.enableStockAlerts', { value: false });
      const { ReportingService } = await import('./reporting.service.js');
      expect(await ReportingService.lowStock()).toEqual([]);
    });

    it('returns the items that are URGENT or WARNING', async () => {
      seedMaterials();
      db.balances = [
        { materialId: 'm-1', locationId: 'l-1', quantity: DEC(3), updatedAt: new Date() }, // 30% → WARNING
        { materialId: 'm-2', locationId: 'l-1', quantity: DEC(100), updatedAt: new Date() }, // 200% → OK
        { materialId: 'm-3', locationId: 'l-1', quantity: DEC(0), updatedAt: new Date() }, // 0% → URGENT
      ];
      const { ReportingService } = await import('./reporting.service.js');
      const result = await ReportingService.lowStock();
      expect(result.map((r) => [r.sku, r.status, r.onHand, r.requiredStock])).toEqual([
        ['SKU-003', 'URGENT', '0', '25'], ['SKU-001', 'WARNING', '3', '10'],
      ]);
    });
  });

  describe('movementHistory', () => {
    it('returns enriched movement rows ordered by postedAt descending', async () => {
      seedMaterials();
      db.transactions = [
        { id: 't-1', postedAt: new Date('2026-09-01'), type: 'RECEIPT', materialId: 'm-1', locationId: 'l-1', quantity: DEC(100), actorId: 'u-1', recipientId: null, reasonCode: null, reasonNote: null, projectNumber: null, referenceType: null, referenceId: null },
        { id: 't-2', postedAt: new Date('2026-09-05'), type: 'ISSUE', materialId: 'm-1', locationId: 'l-1', quantity: DEC(-30), actorId: 'u-2', recipientId: null, reasonCode: null, reasonNote: null, projectNumber: 'AFRI-1325', referenceType: 'Project', referenceId: 'AFRI-1325' },
      ];
      const { ReportingService } = await import('./reporting.service.js');
      const result = await ReportingService.movementHistory();
      expect(result).toHaveLength(2);
      expect(result[0]!.postedAt).toBe('2026-09-05T00:00:00.000Z');
      expect(result[0]!.type).toBe('ISSUE');
      expect(result[0]!.quantity).toBe('-30');
      expect(result[0]!.materialSku).toBe('SKU-001');
      expect(result[0]!.locationName).toBe('Main Storeroom');
      expect(result[0]!.projectNumber).toBe('AFRI-1325');
    });

    // As on the other reports, a `to` day is the whole day, not its first instant.
    it('includes the whole of the last day, and ignores a limit that is not a number', async () => {
      seedMaterials();
      const at = (id: string, postedAt: string) => ({ id, postedAt: new Date(postedAt), type: 'ISSUE', materialId: 'm-1', locationId: 'l-1', quantity: DEC(-1), actorId: 'u-1', recipientId: null, reasonCode: null, reasonNote: null, projectNumber: null, referenceType: null, referenceId: null });
      // Whole South African days (system audit G2).
      db.transactions = [at('before', '2026-08-31T23:59:59+02:00'), at('first', '2026-09-01T00:00:00+02:00'), at('late', '2026-09-05T15:30:00+02:00'), at('after', '2026-09-06T00:00:00+02:00')];
      const { ReportingService } = await import('./reporting.service.js');
      const result = await ReportingService.movementHistory({ from: '2026-09-01', to: '2026-09-05', limit: Number('abc') });
      expect(result.map((r) => r.id)).toEqual(['late', 'first']);
    });

    it('filters by type', async () => {
      seedMaterials();
      db.transactions = [
        { id: 't-1', postedAt: new Date(), type: 'RECEIPT', materialId: 'm-1', locationId: 'l-1', quantity: DEC(100), actorId: 'u-1', recipientId: null, reasonCode: null, reasonNote: null, projectNumber: null, referenceType: null, referenceId: null },
        { id: 't-2', postedAt: new Date(), type: 'ISSUE', materialId: 'm-1', locationId: 'l-1', quantity: DEC(-30), actorId: 'u-2', recipientId: null, reasonCode: null, reasonNote: null, projectNumber: null, referenceType: null, referenceId: null },
      ];
      const { ReportingService } = await import('./reporting.service.js');
      const result = await ReportingService.movementHistory({ type: 'ISSUE' });
      expect(result).toHaveLength(1);
      expect(result[0]!.type).toBe('ISSUE');
    });

    it('filters by projectNumber', async () => {
      seedMaterials();
      db.transactions = [
        { id: 't-1', postedAt: new Date(), type: 'ISSUE', materialId: 'm-1', locationId: 'l-1', quantity: DEC(-10), actorId: 'u-1', recipientId: null, reasonCode: null, reasonNote: null, projectNumber: 'P-A', referenceType: null, referenceId: null },
        { id: 't-2', postedAt: new Date(), type: 'ISSUE', materialId: 'm-2', locationId: 'l-1', quantity: DEC(-20), actorId: 'u-1', recipientId: null, reasonCode: null, reasonNote: null, projectNumber: 'P-B', referenceType: null, referenceId: null },
      ];
      const { ReportingService } = await import('./reporting.service.js');
      const result = await ReportingService.movementHistory({ projectNumber: 'P-A' });
      expect(result).toHaveLength(1);
      expect(result[0]!.projectNumber).toBe('P-A');
    });

    // Qodo, PR #145: as the movement history, a project's own stock moving
    // (held for it, used for nobody yet) is in its history.
    it('filters by project: stock used for it, and its own stock', async () => {
      seedMaterials();
      const row = (id: string, projectNumber: string | null, heldForProject: string | null) => ({
        id, postedAt: new Date(), type: 'TRANSFER_OUT', materialId: 'm-1', locationId: 'l-1', quantity: DEC(-1), actorId: 'u-1',
        recipientId: null, reasonCode: null, reasonNote: null, projectNumber, referenceType: null, referenceId: null, heldForProject,
      });
      db.transactions = [row('used', 'P-A', null), row('held', null, 'P-A'), row('other', null, 'P-B'), row('stores', null, null)];
      const { ReportingService } = await import('./reporting.service.js');
      expect((await ReportingService.movementHistory({ projectNumber: 'P-A' })).map((r) => r.id).sort()).toEqual(['held', 'used']);
    });

    it('caps the page size at 1000', async () => {
      seedMaterials();
      for (let i = 0; i < 1200; i++) {
        db.transactions.push({
          id: `t-${i}`, postedAt: new Date(`2026-01-${String(i % 28 + 1).padStart(2, '0')}`),
          type: 'RECEIPT', materialId: 'm-1', locationId: 'l-1', quantity: DEC(1), actorId: 'u-1',
          recipientId: null, reasonCode: null, reasonNote: null, projectNumber: null, referenceType: null, referenceId: null,
        });
      }
      const { ReportingService } = await import('./reporting.service.js');
      const result = await ReportingService.movementHistory({ limit: 2000 });
      expect(result).toHaveLength(1000);
    });
  });

  describe('projectConsumption', () => {
    it('nets fractional reversals only within the requested project', async () => {
      seedMaterials();
      const base: Tx = {
        id: 'original', postedAt: new Date('2026-09-01'), type: 'ISSUE', materialId: 'm-1',
        locationId: 'l-1', quantity: DEC(-0.375), actorId: 'u-1', recipientId: null,
        reasonCode: null, reasonNote: null, projectNumber: 'P-1', referenceType: null, referenceId: null,
      };
      db.transactions = [
        base,
        { ...base, id: 'reversal', quantity: DEC(0.375) },
        { ...base, id: 'remaining', quantity: DEC(-0.125) },
        { ...base, id: 'other-project', quantity: DEC(-10), projectNumber: 'P-2' },
        { ...base, id: 'receipt', quantity: DEC(100), type: 'RECEIPT' },
      ];
      const { ReportingService } = await import('./reporting.service.js');
      expect(await ReportingService.projectConsumption('P-1')).toEqual([
        expect.objectContaining({ materialId: 'm-1', total: 0.125 }),
      ]);
      expect(await ReportingService.projectConsumption('P-2')).toEqual([
        expect.objectContaining({ materialId: 'm-1', total: 10 }),
      ]);
    });

    it('aggregates issued quantities per material', async () => {
      seedMaterials();
      db.transactions = [
        { id: 't-1', postedAt: new Date(), type: 'ISSUE', materialId: 'm-1', locationId: 'l-1', quantity: DEC(-10), actorId: 'u-1', recipientId: null, reasonCode: null, reasonNote: null, projectNumber: 'P-1', referenceType: null, referenceId: null },
        { id: 't-2', postedAt: new Date(), type: 'ISSUE', materialId: 'm-1', locationId: 'l-1', quantity: DEC(-5), actorId: 'u-1', recipientId: null, reasonCode: null, reasonNote: null, projectNumber: 'P-1', referenceType: null, referenceId: null },
        { id: 't-3', postedAt: new Date(), type: 'RECEIPT', materialId: 'm-1', locationId: 'l-1', quantity: DEC(100), actorId: 'u-1', recipientId: null, reasonCode: null, reasonNote: null, projectNumber: 'P-1', referenceType: null, referenceId: null },
      ];
      const { ReportingService } = await import('./reporting.service.js');
      const result = await ReportingService.projectConsumption('P-1');
      expect(result).toHaveLength(1);
      expect(result[0]!.materialId).toBe('m-1');
      expect(result[0]!.materialSku).toBe('SKU-001');
      expect(result[0]!.total).toBe(15);
    });

    it('nets reversed issues out of the total, dropping fully reversed materials', async () => {
      seedMaterials();
      db.transactions = [
        { id: 't-1', postedAt: new Date(), type: 'ISSUE', materialId: 'm-1', locationId: 'l-1', quantity: DEC(-10), actorId: 'u-1', recipientId: null, reasonCode: null, reasonNote: null, projectNumber: 'P-1', referenceType: null, referenceId: null },
        { id: 't-2', postedAt: new Date(), type: 'ISSUE', materialId: 'm-1', locationId: 'l-1', quantity: DEC(-5), actorId: 'u-1', recipientId: null, reasonCode: null, reasonNote: null, projectNumber: 'P-1', referenceType: null, referenceId: null },
        { id: 't-3', postedAt: new Date(), type: 'ISSUE', materialId: 'm-1', locationId: 'l-1', quantity: DEC(5), actorId: 'u-1', recipientId: null, reasonCode: null, reasonNote: 'Wrong item', projectNumber: 'P-1', referenceType: null, referenceId: null },
        { id: 't-4', postedAt: new Date(), type: 'ISSUE', materialId: 'm-2', locationId: 'l-1', quantity: DEC(-3), actorId: 'u-1', recipientId: null, reasonCode: null, reasonNote: null, projectNumber: 'P-1', referenceType: null, referenceId: null },
        { id: 't-5', postedAt: new Date(), type: 'ISSUE', materialId: 'm-2', locationId: 'l-1', quantity: DEC(3), actorId: 'u-1', recipientId: null, reasonCode: null, reasonNote: 'Wrong project', projectNumber: 'P-1', referenceType: null, referenceId: null },
      ];
      const { ReportingService } = await import('./reporting.service.js');
      const result = await ReportingService.projectConsumption('P-1');
      expect(result).toHaveLength(1);
      expect(result[0]!.materialId).toBe('m-1');
      expect(result[0]!.total).toBe(10);
    });

    it('nets returned stock out of the project total', async () => {
      seedMaterials();
      db.transactions = [
        { id: 't-1', postedAt: new Date(), type: 'ISSUE', materialId: 'm-1', locationId: 'l-1', quantity: DEC(-10), actorId: 'u-1', recipientId: null, reasonCode: null, reasonNote: null, projectNumber: 'P-1', referenceType: 'Project', referenceId: 'P-1' },
        { id: 't-2', postedAt: new Date(), type: 'RETURN', materialId: 'm-1', locationId: 'l-1', quantity: DEC(4), actorId: 'u-1', recipientId: null, reasonNote: 'Unused', reasonCode: null, projectNumber: 'P-1', referenceType: 'Return', referenceId: 't-1' },
      ];
      const { ReportingService } = await import('./reporting.service.js');
      const result = await ReportingService.projectConsumption('P-1');
      expect(result).toHaveLength(1);
      expect(result[0]!.total).toBe(6);
    });

    it('returns an empty array when no issues exist for the project', async () => {
      seedMaterials();
      db.transactions = [
        { id: 't-1', postedAt: new Date(), type: 'RECEIPT', materialId: 'm-1', locationId: 'l-1', quantity: DEC(100), actorId: 'u-1', recipientId: null, reasonCode: null, reasonNote: null, projectNumber: 'P-1', referenceType: null, referenceId: null },
      ];
      const { ReportingService } = await import('./reporting.service.js');
      const result = await ReportingService.projectConsumption('P-1');
      expect(result).toEqual([]);
    });

    it('includes materials with zero consumption when they only have receipts', async () => {
      seedMaterials();
      const { ReportingService } = await import('./reporting.service.js');
      const result = await ReportingService.projectConsumption('NONEXISTENT');
      expect(result).toEqual([]);
    });
  });
});
