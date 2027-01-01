// Unit tests for the Purchase Order lifecycle service.
//
// Covers:
//   - canonical state-machine transitions (DRAFT → PENDING_APPROVAL → APPROVED → SHIPPED → DELIVERED)
//   - cancellation rules
//   - reject invalid transitions
//   - audit-log entries for every transition
//   - deliver() creates one RECEIPT inventory transaction per line and updates the balance
//   - duplicate-transition rejection via optimistic guard
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import type { OrderDetailsInput } from './procurement.service.js';

type POStatus = 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'PARTIALLY_RECEIVED' | 'RECEIVED' | 'CLOSED' | 'CANCELLED';
type TxType = 'RECEIPT' | 'ISSUE' | 'TRANSFER_OUT' | 'TRANSFER_IN' | 'ADJUSTMENT';

interface PO {
  id: string; number: string; revision?: number; changedByIds?: string[]; supplierId: string; status: POStatus;
  notes: string | null; createdById: string; createdAt: Date; updatedAt: Date; projectNumber?: string | null;
  expectedDeliveryDate: Date | null;
  approvedAt: Date | null; approvedById: string | null;
  printedTerms?: unknown;
  shippedAt: Date | null; shippedById: string | null;
  trackingNumber: string | null; carrier: string | null; shipmentNotes: string | null;
  deliveredAt: Date | null; deliveredById: string | null; deliveryNotes: string | null;
  cancelledAt: Date | null; cancelledById: string | null; cancellationReason: string | null;
  closedAt?: Date | null; closedById?: string | null; closeReason?: string | null;
  lines: POL[];
}
interface POL { id: string; purchaseOrderId: string; materialId: string; orderedQty: Prisma.Decimal; receivedQty: Prisma.Decimal; unitPrice?: number | null; discountPercent?: number; deliveryDate?: Date | null }
interface Loc { id: string; name: string; active: boolean }
interface Sup {
  id: string; name: string; active: boolean; currency?: string; paymentTerms?: string | null;
  contactName?: string | null; contactPhone?: string | null; contactEmail?: string | null; address?: string | null;
}
interface Mat { id: string; sku: string; name: string; active: boolean; category?: string; projectNumber?: string | null; unitOfMeasure?: string; unit?: { kind: 'COUNTED' | 'MEASURED' } }
interface TxRow { id: string; materialId: string; locationId: string; type: TxType; quantity: Prisma.Decimal; referenceType: string | null; referenceId: string | null; actorId: string; postedAt: Date }
interface BalRow { materialId: string; locationId: string; quantity: Prisma.Decimal }
interface AuditRow { id: string; actorId: string | null; action: string; entityType: string; entityId: string; before: unknown; after: unknown; createdAt: Date }

const db = {
  pos: new Map<string, PO>(),
  lines: new Map<string, POL>(),
  locations: new Map<string, Loc>(),
  suppliers: new Map<string, Sup>(),
  materials: new Map<string, Mat>(),
  transactions: [] as TxRow[],
  balances: new Map<string, BalRow>(),
  audit: [] as AuditRow[],
  settings: new Map<string, SettingRow>(),
  projects: new Map<string, { projectNumber: string; active: boolean; status?: string }>(),
  users: new Map<string, { id: string; name: string; roles: Array<{ role: { name: string } }> }>(),
  signatures: [] as Array<{ purchaseOrderId: string; step: string; signedById: string; signedAt: Date; standIn: boolean }>,
};
const person = (id: string, name: string, ...roles: string[]) => ({ id, name, roles: roles.map((r) => ({ role: { name: r } })) });
const signaturesOf = (id: string) => db.signatures.filter((s) => s.purchaseOrderId === id)
  .map((s) => ({ ...s, signedBy: db.users.get(s.signedById) ?? null }));
let poCounter = 0;
let lineCounter = 0;
let txCounter = 0;
let auditCounter = 0;
function nextPOId(): string { poCounter += 1; return `po-${poCounter}`; }
function nextLineId(): string { lineCounter += 1; return `pol-${lineCounter}`; }
function nextTxId(): string { txCounter += 1; return `tx-${txCounter}`; }
function balKey(m: string, l: string): string { return `${m}::${l}`; }

vi.mock('../../shared/db.js', () => ({
  get prisma() { return makePrisma(); },
}));

function makePrisma(): unknown {
  return {
    supplier: {
      findUnique: async ({ where }: { where: { id: string } }) => db.suppliers.get(where.id) ?? null,
    },
    project: {
      findUnique: async ({ where }: { where: { projectNumber: string } }) => db.projects.get(where.projectNumber) ?? null,
    },
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => db.users.get(where.id) ?? null,
      // By id (names on the order's Activity), or active users holding one of the roles, less any left out.
      findMany: async ({ where }: { where?: { id?: { in?: string[]; notIn?: string[] }; roles?: { some: { role: { name: { in: string[] } } } } } } = {}) => {
        if (where?.id?.in) return where.id.in.map((id) => db.users.get(id)).filter((u) => !!u);
        const wanted = where?.roles?.some.role.name.in ?? [];
        const leftOut = where?.id?.notIn ?? [];
        return [...db.users.values()].filter((u) => !leftOut.includes(u.id) && u.roles.some((r) => wanted.includes(r.role.name)));
      },
    },
    material: {
      findUnique: async ({ where }: { where: { id: string } }) => db.materials.get(where.id) ?? null,
      // Measured unless a test says otherwise, so a fraction goes through.
      findMany: async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => db.materials.get(id)).filter((m): m is Mat => !!m).map((m) => ({ unitOfMeasure: 'm', unit: { kind: 'MEASURED' as const }, ...m })),
    },
    location: {
      findUnique: async ({ where }: { where: { id: string } }) => db.locations.get(where.id) ?? null,
    },
    purchaseOrder: {
      findUnique: async ({ where, include }: { where: { id: string }; include?: { lines?: boolean } }) => {
        const po = db.pos.get(where.id);
        if (!po) return null;
        if (include?.lines) {
          const lines = [...db.lines.values()].filter((l) => l.purchaseOrderId === po.id);
          return { ...po, signatures: signaturesOf(po.id), lines: lines.map((l) => ({ ...l, material: db.materials.get(l.materialId) })) };
        }
        return po;
      },
      count: async () => db.pos.size,
      findMany: async ({ where, include, orderBy }: { where?: { number?: { startsWith?: string }; status?: POStatus; projectNumber?: null | { not: null }; supplierId?: string }; include?: { lines?: unknown }; orderBy?: { createdAt?: 'asc' | 'desc' } } = {}) => {
        const rows = [...db.pos.values()]
          .filter((p) => !where?.number?.startsWith || p.number.startsWith(where.number.startsWith))
          .filter((p) => !where?.status || p.status === where.status)
          .filter((p) => !where?.supplierId || p.supplierId === where.supplierId)
          // A Stores order (no project), or a project order.
          .filter((p) => where?.projectNumber === undefined || (where.projectNumber === null ? !p.projectNumber : !!p.projectNumber))
          .map((p) => (include?.lines ? { ...p, signatures: signaturesOf(p.id), lines: [...db.lines.values()].filter((l) => l.purchaseOrderId === p.id) } : p));
        if (orderBy?.createdAt) rows.sort((a, b) => (a.createdAt.getTime() - b.createdAt.getTime()) * (orderBy.createdAt === 'asc' ? 1 : -1));
        return rows;
      },
      create: async ({ data, include }: { data: Record<string, unknown>; include?: { lines?: boolean } }) => {
        const id = nextPOId();
        const createLines = (data.lines as { create?: Array<{ materialId: string; orderedQty: Prisma.Decimal | number; unitPrice?: number | null; discountPercent?: number; deliveryDate?: Date | null }> } | undefined)?.create ?? [];
        const lines: POL[] = createLines.map((c) => {
          const lid = nextLineId();
          const pol: POL = { id: lid, purchaseOrderId: id, materialId: c.materialId, orderedQty: c.orderedQty instanceof Prisma.Decimal ? c.orderedQty : new Prisma.Decimal(c.orderedQty), receivedQty: new Prisma.Decimal(0), unitPrice: c.unitPrice ?? null, discountPercent: c.discountPercent ?? 0, deliveryDate: c.deliveryDate ?? null };
          db.lines.set(lid, pol);
          return pol;
        });
        const { lines: _ignored, ...rest } = data;
        void _ignored;
        // Column defaults Postgres would fill.
        const po: PO = { revision: 0, ...(rest as Omit<PO, 'id' | 'createdAt' | 'updatedAt'>), id, lines, createdAt: new Date(), updatedAt: new Date() };
        db.pos.set(id, po);
        return include?.lines ? { ...po, lines } : po;
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<PO> }) => {
        const existing = db.pos.get(where.id);
        if (!existing) throw new Error('not found');
        const updated = { ...existing, ...data, updatedAt: new Date() };
        db.pos.set(where.id, updated);
        return updated;
      },
      updateMany: async ({ where, data }: { where: { id: string; status?: POStatus | { in: POStatus[] } }; data: Partial<PO> }) => {
        const po = db.pos.get(where.id);
        if (!po) return { count: 0 };
        if (where.status !== undefined) {
          const allowed = Array.isArray((where.status as { in?: POStatus[] }).in)
            ? (where.status as { in: POStatus[] }).in
            : [where.status as POStatus];
          if (!allowed.includes(po.status)) return { count: 0 };
        }
        const updated = { ...po, ...data, updatedAt: new Date() };
        db.pos.set(where.id, updated);
        return { count: 1 };
      },
    },
    purchaseOrderSignature: {
      // As the unique key on order and step.
      createMany: async ({ data }: { data: typeof db.signatures }) => {
        let count = 0;
        for (const s of data) {
          if (db.signatures.some((x) => x.purchaseOrderId === s.purchaseOrderId && x.step === s.step)) continue;
          db.signatures.push(s);
          count += 1;
        }
        return { count };
      },
      deleteMany: async ({ where }: { where: { purchaseOrderId: string } }) => {
        const kept = db.signatures.filter((s) => s.purchaseOrderId !== where.purchaseOrderId);
        db.signatures.length = 0;
        db.signatures.push(...kept);
      },
    },
    purchaseOrderLine: {
      findMany: async ({ where }: { where: { purchaseOrderId: string } }) => [...db.lines.values()].filter((l) => l.purchaseOrderId === where.purchaseOrderId),
      update: async ({ where, data }: { where: { id: string }; data: Partial<POL> }) => {
        const existing = db.lines.get(where.id);
        if (!existing) throw new Error('not found');
        const updated = { ...existing, ...data };
        db.lines.set(where.id, updated);
        return updated;
      },
    },
    inventoryTransaction: {
      create: async ({ data }: { data: Omit<TxRow, 'id' | 'postedAt'> }) => {
        const t: TxRow = { ...data, id: nextTxId(), postedAt: new Date() };
        db.transactions.push(t);
        return t;
      },
      aggregate: async ({ where }: { where: { materialId: string; locationId: string } }) => {
        let sum = new Prisma.Decimal(0);
        for (const t of db.transactions) {
          if (t.materialId === where.materialId && t.locationId === where.locationId) sum = sum.add(t.quantity);
        }
        return { _sum: { quantity: sum } };
      },
    },
    inventoryBalance: {
      upsert: async ({ where, create, update }: { where: { materialId_locationId_heldForProject: { materialId: string; locationId: string; heldForProject: string } }; create: { materialId: string; locationId: string; quantity: Prisma.Decimal }; update: { quantity: Prisma.Decimal } }) => {
        const { materialId, locationId } = where.materialId_locationId_heldForProject;
        const k = balKey(materialId, locationId);
        const existing = db.balances.get(k);
        const row: BalRow = existing ? { ...existing, quantity: update.quantity } : { ...create };
        db.balances.set(k, row);
        return row;
      },
    },
    auditLogEntry: {
      create: async ({ data }: { data: Omit<AuditRow, 'id' | 'createdAt'> }) => {
        const row: AuditRow = { ...data, id: `audit-${++auditCounter}`, createdAt: new Date() };
        db.audit.push(row);
        return row;
      },
      findMany: async ({ where }: { where: { entityType: string; entityId: string } }) => {
        return db.audit.filter((a) => a.entityType === where.entityType && a.entityId === where.entityId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      },
    },
    // Settings fake. Only `findUnique` and `upsert`/`update` are exercised
    // by the production service. Backed by a Map so tests that toggle
    // a setting persist across operations within the test.
    setting: {
      findUnique: async ({ where }: { where: { key: string } }) => db.settings.get(where.key) ?? null,
      findMany: async ({ where }: { where?: { key?: { in?: string[] } } } = {}) =>
        [...db.settings.values()].filter((r) => !where?.key?.in || where.key.in.includes(r.key)),
      deleteMany: async ({ where }: { where: { key: { notIn: string[] } } }) => {
        for (const key of Array.from(db.settings.keys())) {
          if (!where.key.notIn.includes(key)) db.settings.delete(key);
        }
      },
      upsert: async ({ where, create }: { where: { key: string }; create: { value: unknown; type: string; category: string; description: string; isEditable: boolean; enumOptions: unknown }; update: unknown }) => {
        const existing = db.settings.get(where.key);
        if (existing) return existing;
        const row = { ...create, updatedAt: new Date(), updatedById: null };
        db.settings.set(where.key, row as SettingRow);
        return row;
      },
      update: async ({ where, data }: { where: { key: string }; data: { value?: unknown; updatedById?: string | null } }) => {
        const existing = db.settings.get(where.key);
        if (!existing) throw new Error('not found');
        const next = { ...existing, ...data, updatedAt: new Date() };
        db.settings.set(where.key, next);
        return next;
      },
    },
  // Raw SQL is only locks here. Taking the order's row lock runs whatever
  // another user committed while this one waited for it (see onOrderLock).
  $executeRaw: async (sql: TemplateStringsArray) => {
    if (sql.join('?').includes('FROM purchase_orders') && onOrderLock) {
      const committedMeanwhile = onOrderLock;
      onOrderLock = null;
      committedMeanwhile();
    }
  },
  $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(makePrisma()),
  };
}

interface SettingRow { key: string; value: unknown; type: string; category: string; description: string; isEditable: boolean; enumOptions: unknown; updatedAt: Date; updatedById: string | null }

/** What another user commits while this request waits for the order's row lock. */
let onOrderLock: (() => void) | null = null;

beforeEach(() => {
  onOrderLock = null;
  db.pos.clear();
  db.lines.clear();
  db.suppliers.clear();
  db.materials.clear();
  db.locations.clear();
  db.transactions.length = 0;
  db.balances.clear();
  db.audit.length = 0;
  db.settings.clear();
  db.projects.clear();
  db.users.clear();
  db.signatures.length = 0;
  db.users.set('user-1', person('user-1', 'Thandi Buyer', 'PROCUREMENT'));
  db.users.set('user-2', person('user-2', 'Second Manager', 'PROCUREMENT_MANAGER'));
  db.users.set('u-ona', person('u-ona', 'Ona Moloane', 'PROCUREMENT_MANAGER'));
  db.users.set('u-sb', person('u-sb', 'Simbongile Bantubani', 'DIRECTOR'));
  db.users.set('u-ceo', person('u-ceo', 'Chief Executive', 'CEO'));
  db.users.set('u-ws', person('u-ws', 'Workshop Boss', 'WORKSHOP_MANAGER'));
  db.users.set('u-admin', person('u-admin', 'An Admin', 'ADMIN'));
  poCounter = 0; lineCounter = 0; txCounter = 0; auditCounter = 0;
  db.suppliers.set('sup-1', { id: 'sup-1', name: 'Acme', active: true });
  db.materials.set('mat-1', { id: 'mat-1', sku: 'A-1', name: 'Widget', active: true });
  db.materials.set('mat-p', { id: 'mat-p', sku: 'P-1', name: 'Project steel', active: true, category: 'PROJECT_MATERIAL', projectNumber: 'AFRI-1325' } as Mat);
  db.locations.set('loc-1', { id: 'loc-1', name: 'Main', active: true });
});

describe('PurchaseOrderService lifecycle', () => {
  it('create then submit transitions DRAFT → PENDING_APPROVAL', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const created = await PurchaseOrderService.create({
      supplierId: 'sup-1',
      lines: [{ materialId: 'mat-1', orderedQty: 5, unitPrice: 10 }],
    }, 'user-1');
    expect(created.status).toBe('DRAFT');
    const submitted = await PurchaseOrderService.submit(created.id, 'user-1');
    expect(submitted?.status).toBe('PENDING_APPROVAL');
    expect(db.audit.find((a) => a.action === 'PO_SUBMIT')).toBeDefined();
  });

  it('refuses a new order for an inactive supplier', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    db.suppliers.set('sup-1', { id: 'sup-1', name: 'Acme', active: false });
    await expect(PurchaseOrderService.create({ supplierId: 'sup-1', lines: [{ materialId: 'mat-1', orderedQty: 1, unitPrice: 10 }] }, 'user-1'))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: 'Acme is inactive. Reactivate the supplier to order from them.' });
  });

  it('approve records approver and timestamp', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const po = await PurchaseOrderService.create({ supplierId: 'sup-1', lines: [{ materialId: 'mat-1', orderedQty: 1, unitPrice: 10 }] }, 'user-1');
    await PurchaseOrderService.submit(po.id, 'user-1');
    const approved = await PurchaseOrderService.approve(po.id, 'user-2');
    expect(approved?.status).toBe('APPROVED');
    expect(approved?.approvedById).toBe('user-2');
    expect(approved?.approvedAt).toBeTruthy();
  });

  // The supplier accepts the order's terms: a later change to the settings
  // must not change what an approved order prints.
  it('approve keeps the small print on the order, and a later change to the settings leaves it as approved', async () => {
    const { SettingsService } = await import('../settings/settings.service.js');
    await SettingsService.ensureSeeded();
    await SettingsService.set('purchaseOrders.terms', 'Deliver by the date on the order.', 'user-1');
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const po = await PurchaseOrderService.create({ supplierId: 'sup-1', lines: [{ materialId: 'mat-1', orderedQty: 1, unitPrice: 10 }] }, 'user-1');
    // None before approval (null in the database; this fake leaves it out).
    expect((await PurchaseOrderService.getById(po.id)).printedTerms ?? null).toBeNull();
    await PurchaseOrderService.submit(po.id, 'user-1');
    const approved = await PurchaseOrderService.approve(po.id, 'user-2');
    expect(approved?.printedTerms).toEqual({
      terms: 'Deliver by the date on the order.',
      latePenalty: expect.stringContaining('2% of the contract price per week'),
      documentation: 'Provide Material Certificates and Material Data Sheets where applicable.',
      invoicing: expect.stringContaining('withhold payment'),
      invoiceEmail: 'accounts@afrinov.co.za',
      codeOfConduct: '',
    });

    await SettingsService.set('purchaseOrders.terms', 'New wording.', 'user-1');
    expect((await PurchaseOrderService.getById(po.id)).printedTerms).toMatchObject({ terms: 'Deliver by the date on the order.' });
  });

  it('rejects approve from DRAFT', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const po = await PurchaseOrderService.create({ supplierId: 'sup-1', lines: [{ materialId: 'mat-1', orderedQty: 1, unitPrice: 10 }] }, 'user-1');
    await expect(PurchaseOrderService.approve(po.id, 'user-2')).rejects.toThrow(/approve/i);
  });

  async function approvedPO(orderedQty = 7) {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const po = await PurchaseOrderService.create({ supplierId: 'sup-1', lines: [{ materialId: 'mat-1', orderedQty, unitPrice: 10 }] }, 'user-1');
    await PurchaseOrderService.submit(po.id, 'user-1');
    await PurchaseOrderService.approve(po.id, 'user-2');
    return po;
  }

  /** An order whose every line arrived, as Receive stock leaves it once the last delivery posts. */
  async function receivedPO(orderedQty = 7) {
    const po = await approvedPO(orderedQty);
    for (const line of [...db.lines.values()].filter((l) => l.purchaseOrderId === po.id)) {
      db.lines.set(line.id, { ...line, receivedQty: new Prisma.Decimal(orderedQty) });
    }
    db.pos.set(po.id, { ...db.pos.get(po.id)!, status: 'RECEIVED' });
    return po;
  }

  it('has no shipping stage', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    expect('ship' in PurchaseOrderService).toBe(false);
    expect('deliver' in PurchaseOrderService).toBe(false);
  });

  it('refuses to receive the whole order in one call: deliveries go through Receive stock (system audit D3)', async () => {
    const { PurchaseOrderService, RECEIVE_ON_RECEIVE_STOCK } = await import('./procurement.service.js');
    const po = await approvedPO(7);
    await expect(PurchaseOrderService.receive({ id: po.id }, 'user-4')).rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: RECEIVE_ON_RECEIVE_STOCK });
    await expect(PurchaseOrderService.receive({ id: 'po-none' }, 'user-4')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(db.pos.get(po.id)?.status).toBe('APPROVED');
    expect(db.transactions.length).toBe(0);
  });

  it('cancel records reason and canceller', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const po = await PurchaseOrderService.create({ supplierId: 'sup-1', lines: [{ materialId: 'mat-1', orderedQty: 1, unitPrice: 10 }] }, 'user-1');
    const cancelled = await PurchaseOrderService.cancel({ id: po.id, reason: 'Supplier out of stock' }, 'user-1');
    expect(cancelled?.status).toBe('CANCELLED');
    expect(cancelled?.cancellationReason).toBe('Supplier out of stock');
    expect(cancelled?.cancelledById).toBe('user-1');
  });

  it('rejects cancel once anything has been received', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const po = await receivedPO(1);
    await expect(PurchaseOrderService.cancel({ id: po.id, reason: 'x' }, 'user-1')).rejects.toThrow(/cancel/i);
  });

  it('update is blocked once RECEIVED', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const po = await receivedPO(1);
    await expect(PurchaseOrderService.update({ id: po.id, notes: 'late edit' }, 'user-1')).rejects.toThrow(/editable/i);
  });

  it('closes a fully received order without a reason', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const po = await receivedPO(2);
    const closed = await PurchaseOrderService.close({ id: po.id }, 'user-1');
    expect(closed?.status).toBe('CLOSED');
    expect(closed?.closedById).toBe('user-1');
    expect(closed?.closeReason).toBeNull();
    expect(db.audit.find((a) => a.action === 'PO_CLOSE')).toBeDefined();
  });

  it('closing short needs a reason', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const po = await approvedPO(5);
    const line = [...db.lines.values()].find((l) => l.purchaseOrderId === po.id)!;
    db.lines.set(line.id, { ...line, receivedQty: new Prisma.Decimal(3) });
    db.pos.set(po.id, { ...db.pos.get(po.id)!, status: 'PARTIALLY_RECEIVED' });
    await expect(PurchaseOrderService.close({ id: po.id, reason: '  ' }, 'user-1')).rejects.toThrow(/reason is required/i);
    const closed = await PurchaseOrderService.close({ id: po.id, reason: 'Supplier discontinued the last 2' }, 'user-1');
    expect(closed?.status).toBe('CLOSED');
    expect(closed?.closeReason).toBe('Supplier discontinued the last 2');
  });

  it('refuses to close an order before anything is received', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const po = await approvedPO(1);
    await expect(PurchaseOrderService.close({ id: po.id, reason: 'x' }, 'user-1')).rejects.toThrow(/cannot be closed/i);
  });

  it('history returns lifecycle events in order', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const po = await PurchaseOrderService.create({ supplierId: 'sup-1', lines: [{ materialId: 'mat-1', orderedQty: 1, unitPrice: 10 }] }, 'user-1');
    await PurchaseOrderService.submit(po.id, 'user-1');
    await PurchaseOrderService.approve(po.id, 'user-2');
    const hist = await PurchaseOrderService.history(po.id);
    expect(hist.length).toBeGreaterThanOrEqual(2);
    const actions = hist.map((h) => h.action);
    expect(actions).toContain('PO_SUBMIT');
    expect(actions).toContain('PO_APPROVE');
  });

  it('history starts with the order being created, and names who did each step', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const po = await PurchaseOrderService.create({ supplierId: 'sup-1', lines: [{ materialId: 'mat-1', orderedQty: 1, unitPrice: 10 }] }, 'user-1');
    await PurchaseOrderService.submit(po.id, 'user-1');
    const hist = await PurchaseOrderService.history(po.id);
    expect(hist.find((h) => h.action === 'CREATE')).toMatchObject({ actorId: 'user-1', actorName: 'Thandi Buyer', after: { number: po.number, status: 'DRAFT' } });
    expect(hist.every((h) => h.actorName === 'Thandi Buyer')).toBe(true);
    // Their roles too, so the status bar names a step by its role where they don't hold it.
    expect(hist.every((h) => h.actorRoles.join() === 'PROCUREMENT')).toBe(true);
  });

  it('with requireApprovalBeforeProcessing off, submit auto-approves', async () => {
    // The setting lives in the SettingsService catalog; ensureSeeded seeds
    // a default row of `true`. We override it for this test by replacing
    // the value on the underlying prisma.setting.update path.
    const { SettingsService } = await import('../settings/settings.service.js');
    await SettingsService.ensureSeeded();
    await SettingsService.set('purchaseOrders.requireApprovalBeforeProcessing', false, 'user-1', 'Testing with it off');
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const po = await PurchaseOrderService.create({ supplierId: 'sup-1', lines: [{ materialId: 'mat-1', orderedQty: 1, unitPrice: 10 }] }, 'user-1');
    const submitted = await PurchaseOrderService.submit(po.id, 'user-1');
    expect(submitted?.status).toBe('APPROVED');
    expect(submitted?.approvedById).toBe('user-1');
    // Approved on submission, it keeps its small print as well.
    expect(submitted?.printedTerms).toMatchObject({ invoiceEmail: 'accounts@afrinov.co.za' });
    // Cleanup so other tests are unaffected
    await SettingsService.set('purchaseOrders.requireApprovalBeforeProcessing', true, 'user-1');
  });

  it('with allowCancellation off, a submitted order is not cancelled but a draft still is (system audit D6)', async () => {
    const { SettingsService } = await import('../settings/settings.service.js');
    await SettingsService.ensureSeeded();
    await SettingsService.set('purchaseOrders.allowCancellation', false, 'user-1');
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const line = { supplierId: 'sup-1', lines: [{ materialId: 'mat-1', orderedQty: 1, unitPrice: 10 }] };
    const submitted = await PurchaseOrderService.create(line, 'user-1');
    await PurchaseOrderService.submit(submitted.id, 'user-1');
    await expect(PurchaseOrderService.cancel({ id: submitted.id, reason: 'no' }, 'user-1')).rejects.toThrow(/switched off/i);
    expect((await PurchaseOrderService.getById(submitted.id)).canCancel).toBe(false);
    const draft = await PurchaseOrderService.create(line, 'user-1');
    expect((await PurchaseOrderService.getById(draft.id)).canCancel).toBe(true);
    expect((await PurchaseOrderService.cancel({ id: draft.id, reason: 'Started by mistake' }, 'user-1'))?.status).toBe('CANCELLED');
    await SettingsService.set('purchaseOrders.allowCancellation', true, 'user-1');
    expect((await PurchaseOrderService.getById(submitted.id)).canCancel).toBe(true);
    expect((await PurchaseOrderService.getById(draft.id)).canCancel).toBe(false);
  });
});

// Project on the Order Roadmap, Phase 1: the order says which project its
// material is for, so an item's own project (or none) doesn't matter.
describe('PurchaseOrderService and project material with no project', () => {
  it('orders it for any project', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    db.materials.set('mat-old', { id: 'mat-old', sku: 'OLD-PLATE', name: 'Plate', active: true, category: 'PROJECT_MATERIAL', projectNumber: null });
    db.projects.set('1369', { projectNumber: '1369', active: true });
    const po = await PurchaseOrderService.create({ supplierId: 'sup-1', projectNumber: '1369', lines: [{ materialId: 'mat-old', orderedQty: 2 }] }, 'user-1');
    expect(po).toMatchObject({ status: 'DRAFT', projectNumber: '1369' });
    expect(await PurchaseOrderService.submit(po.id, 'user-1')).not.toMatchObject({ status: 'DRAFT' });
  });

  it("keeps it off a Stores order, which holds Stores items only", async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    db.materials.set('mat-old', { id: 'mat-old', sku: 'OLD-PLATE', name: 'Plate', active: true, category: 'PROJECT_MATERIAL', projectNumber: null });
    await expect(PurchaseOrderService.create({ supplierId: 'sup-1', lines: [{ materialId: 'mat-old', orderedQty: 2 }] }, 'user-1'))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringMatching(/OLD-PLATE is project material, so it isn't bought on a Stores order/) });
    expect(db.pos.size).toBe(0);
  });
});

describe('PurchaseOrderService and project material (materials sections Phase 6)', () => {
  beforeEach(() => {
    db.projects.set('1369', { projectNumber: '1369', active: true, status: 'ACTIVE' });
    db.projects.set('1402', { projectNumber: '1402', active: true, status: 'PLANNING' });
    db.projects.set('1200', { projectNumber: '1200', active: true, status: 'COMPLETED' });
    db.materials.set('pipe-1369', { id: 'pipe-1369', sku: '1369-PIPE', name: 'Pipe', active: true, category: 'PROJECT_MATERIAL', projectNumber: '1369' });
    db.materials.set('pipe-1402', { id: 'pipe-1402', sku: '1402-PIPE', name: 'Pipe', active: true, category: 'PROJECT_MATERIAL', projectNumber: '1402' });
  });
  const order = (projectNumber: string | undefined, ...materialIds: string[]) => import('./procurement.service.js').then(({ PurchaseOrderService }) =>
    PurchaseOrderService.create({ supplierId: 'sup-1', projectNumber, lines: materialIds.map((materialId) => ({ materialId, orderedQty: 1 })) }, 'user-1'));

  it('orders it for its own project', async () => {
    expect(await order('1369', 'pipe-1369')).toMatchObject({ status: 'DRAFT', projectNumber: '1369' });
  });

  it('keeps Stores items off a project order (Stores ordering roadmap), unless an RFQ sent before the rule holds them', async () => {
    db.materials.set('mat-1', { ...db.materials.get('mat-1')!, sku: 'A-1', category: 'CONSUMABLES' });
    await expect(order('1369', 'pipe-1369', 'mat-1')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR', message: expect.stringMatching(/A-1 is a Stores item, so it isn't bought for project 1369/),
    });
    expect(db.pos.size).toBe(0);
    // On a Stores order it is what is bought.
    expect(await order(undefined, 'mat-1')).toMatchObject({ status: 'DRAFT' });
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const awarded = await PurchaseOrderService.create(
      { supplierId: 'sup-1', projectNumber: '1369', lines: [{ materialId: 'pipe-1369', orderedQty: 1 }, { materialId: 'mat-1', orderedQty: 1 }] },
      'user-1', { fromRfq: { id: 'rfq-1', number: 'AFRI-02A-1369-02-01' } },
    );
    expect(awarded).toMatchObject({ projectNumber: '1369' });
  });

  // Project on the Order Roadmap, Phase 1: the item's project no longer limits the order.
  it('orders an item tagged with another project, or items of two projects, for the order\'s project', async () => {
    expect(await order('1402', 'pipe-1369')).toMatchObject({ status: 'DRAFT', projectNumber: '1402' });
    expect(await order('1369', 'pipe-1369', 'pipe-1402')).toMatchObject({ status: 'DRAFT', projectNumber: '1369' });
  });

  it('keeps it off an order with no project, a Stores order', async () => {
    await expect(order(undefined, 'pipe-1369')).rejects.toMatchObject({ message: expect.stringMatching(/1369-PIPE is project material, so it isn't bought on a Stores order/) });
    expect(db.pos.size).toBe(0);
  });

  it('refuses an order for a completed project', async () => {
    db.materials.set('pipe-1200', { id: 'pipe-1200', sku: '1200-PIPE', name: 'Pipe', active: true, category: 'PROJECT_MATERIAL', projectNumber: '1200' });
    await expect(order('1200', 'pipe-1200')).rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: 'Project 1200 is completed, so nothing more is ordered for it.' });
  });

  it('moves an order with project material to another project', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const po = await order('1369', 'pipe-1369');
    expect(await PurchaseOrderService.update({ id: po.id, projectNumber: '1402' }, 'user-1')).toMatchObject({ projectNumber: '1402' });
  });

  it('keeps a project order on a project and a Stores order off one, as each team raises its own', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const project = await order('1369', 'pipe-1369');
    await expect(PurchaseOrderService.update({ id: project.id, projectNumber: null }, 'user-1'))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringMatching(/A project order stays on a project/) });
    const stores = await order(undefined, 'mat-1');
    await expect(PurchaseOrderService.update({ id: stores.id, projectNumber: '1369' }, 'user-1'))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringMatching(/A Stores order has no project/) });
    // Sent as the form sends it, with the project it already has, it saves.
    expect(await PurchaseOrderService.update({ id: stores.id, projectNumber: '', notes: 'Shelf B' }, 'user-1')).toMatchObject({ notes: 'Shelf B' });
  });

  it('still edits an order whose project has closed, if the project is left alone', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const po = await order('1369', 'pipe-1369');
    db.projects.set('1369', { projectNumber: '1369', active: true, status: 'COMPLETED' });
    expect(await PurchaseOrderService.update({ id: po.id, projectNumber: '1369', notes: 'Call before delivery' }, 'user-1')).toMatchObject({ notes: 'Call before delivery' });
  });

  it('refuses to submit a draft whose project has closed, or that breaks the rule from before it', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const closed = await order('1369', 'pipe-1369');
    db.projects.set('1369', { projectNumber: '1369', active: true, status: 'CANCELLED' });
    await expect(PurchaseOrderService.submit(closed.id, 'user-1')).rejects.toMatchObject({ message: 'Project 1369 is cancelled, so nothing more is ordered for it.' });

    // As a draft from before Phase 6 could be: a project item on an order with no project.
    const old = await order(undefined, 'mat-1');
    const line = [...db.lines.values()].find((l) => l.purchaseOrderId === old.id)!;
    line.materialId = 'pipe-1402';
    await expect(PurchaseOrderService.submit(old.id, 'user-1')).rejects.toMatchObject({ message: expect.stringMatching(/1402-PIPE is project material, so it isn't bought on a Stores order/) });
    expect(db.pos.get(old.id)!.status).toBe('DRAFT');
  });
});

describe('PurchaseOrderService prices and VAT (procurement roadmap Phase 2)', () => {
  it('keeps the unit prices, the supplier currency and the VAT setting on a rand order', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const { SettingsService } = await import('../settings/settings.service.js');
    await SettingsService.ensureSeeded();
    await SettingsService.set('purchaseOrders.vatRate', 15, 'user-1');
    const po = await PurchaseOrderService.create({ supplierId: 'sup-1', lines: [{ materialId: 'mat-1', orderedQty: 3, unitPrice: 12.5 }] }, 'user-1');
    expect(po).toMatchObject({ currency: 'ZAR', vatRate: 15 });
    const read = await PurchaseOrderService.getById(po.id);
    expect(read.lines[0]).toMatchObject({ subtotal: '37.50', vat: '5.63', net: '43.13' });
    expect(read.totals).toEqual({ subtotal: '37.50', vat: '5.63', net: '43.13', unpricedLines: 0, discount: '0.00' });
  });

  it('starts a foreign-currency order at 0% VAT', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    db.suppliers.set('sup-eu', { id: 'sup-eu', name: 'HS SRL', active: true, currency: 'EUR' });
    const po = await PurchaseOrderService.create({ supplierId: 'sup-eu', lines: [{ materialId: 'mat-1', orderedQty: 1, unitPrice: 100 }] }, 'user-1');
    expect(po).toMatchObject({ currency: 'EUR', vatRate: 0 });
  });

  it('takes a VAT rate given on the order over the default', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    db.suppliers.set('sup-eu', { id: 'sup-eu', name: 'HS SRL', active: true, currency: 'EUR' });
    const po = await PurchaseOrderService.create({ supplierId: 'sup-eu', vatRate: 15, lines: [{ materialId: 'mat-1', orderedQty: 1 }] }, 'user-1');
    expect(po.vatRate).toBe(15);
  });

  it('leaves lines without a price out of the totals, and counts them', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    db.materials.set('mat-2', { id: 'mat-2', sku: 'B-1', name: 'Bolt', active: true });
    const po = await PurchaseOrderService.create({
      supplierId: 'sup-1', vatRate: 15, lines: [{ materialId: 'mat-1', orderedQty: 2, unitPrice: 10 }, { materialId: 'mat-2', orderedQty: 5 }],
    }, 'user-1');
    const read = await PurchaseOrderService.getById(po.id);
    expect(read.lines[1]).toMatchObject({ subtotal: null, vat: null, net: null });
    expect(read.totals).toEqual({ subtotal: '20.00', vat: '3.00', net: '23.00', unpricedLines: 1, discount: '0.00' });
  });

  it('changes line prices and the VAT rate while the order is editable, and logs both', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const po = await PurchaseOrderService.create({ supplierId: 'sup-1', vatRate: 15, lines: [{ materialId: 'mat-1', orderedQty: 4 }] }, 'user-1');
    const lineId = (await PurchaseOrderService.getById(po.id)).lines[0]!.id;
    await PurchaseOrderService.update({ id: po.id, vatRate: 0, linePrices: [{ lineId, unitPrice: 2.5 }] }, 'user-2');
    const read = await PurchaseOrderService.getById(po.id);
    expect(read.totals).toEqual({ subtotal: '10.00', vat: '0.00', net: '10.00', unpricedLines: 0, discount: '0.00' });
    const entry = db.audit.filter((a) => a.action === 'UPDATE' && a.entityId === po.id).pop()!;
    // The mock keeps the rate as a number; Postgres returns a Decimal, logged as text.
    expect(entry.before).toMatchObject({ unitPrices: [{ lineId, unitPrice: null }] });
    expect(String((entry.before as { vatRate: unknown }).vatRate)).toBe('15');
    expect(entry.after).toMatchObject({ unitPrices: [{ lineId, unitPrice: '2.5' }] });
    expect(String((entry.after as { vatRate: unknown }).vatRate)).toBe('0');
  });

  // Discounts count toward Procurement's KPIs: kept on the line, not folded into the price.
  it('keeps a line\'s discount, takes it off the totals, and logs a change to it', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const po = await PurchaseOrderService.create({ supplierId: 'sup-1', vatRate: 15, lines: [{ materialId: 'mat-1', orderedQty: 60, unitPrice: 95, discountPercent: 10 }] }, 'user-1');
    const read = await PurchaseOrderService.getById(po.id);
    expect(read.lines[0]).toMatchObject({ subtotal: '5130.00', discount: '570.00' });
    expect(read.totals).toEqual({ subtotal: '5130.00', vat: '769.50', net: '5899.50', unpricedLines: 0, discount: '570.00' });

    const lineId = read.lines[0]!.id;
    await PurchaseOrderService.update({ id: po.id, lineDiscounts: [{ lineId, discountPercent: 15 }] }, 'user-2');
    expect((await PurchaseOrderService.getById(po.id)).totals).toMatchObject({ subtotal: '4845.00', discount: '855.00' });
    const entry = db.audit.filter((a) => a.action === 'UPDATE' && a.entityId === po.id).pop()!;
    expect(entry.before).toMatchObject({ discounts: [{ lineId, discountPercent: '10' }] });
    expect(entry.after).toMatchObject({ discounts: [{ lineId, discountPercent: '15' }] });

    // An unchanged discount isn't a change.
    const entries = db.audit.length;
    await PurchaseOrderService.update({ id: po.id, lineDiscounts: [{ lineId, discountPercent: 15 }] }, 'user-2');
    expect(db.audit.length).toBe(entries);
  });

  it('refuses a price for a line on another order', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const a = await PurchaseOrderService.create({ supplierId: 'sup-1', lines: [{ materialId: 'mat-1', orderedQty: 1 }] }, 'user-1');
    const b = await PurchaseOrderService.create({ supplierId: 'sup-1', lines: [{ materialId: 'mat-1', orderedQty: 1 }] }, 'user-1');
    const otherLine = (await PurchaseOrderService.getById(b.id)).lines[0]!.id;
    await expect(PurchaseOrderService.update({ id: a.id, linePrices: [{ lineId: otherLine, unitPrice: 1 }] }, 'user-1'))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});

describe('PurchaseOrderService order details (procurement roadmap Phase 3)', () => {
  async function seededSettings() {
    const { SettingsService } = await import('../settings/settings.service.js');
    await SettingsService.ensureSeeded();
    return SettingsService;
  }

  it('fills what was left out as the template does: supplier terms, the delivery block from Settings, the buyer as contact', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const settings = await seededSettings();
    await settings.set('purchaseOrders.deliveryContactName', 'Site storeman', 'user-1');
    db.suppliers.set('sup-1', { id: 'sup-1', name: 'Acme', active: true, paymentTerms: '30 DAYS NETT' });
    const po = await PurchaseOrderService.create({ supplierId: 'sup-1', lines: [{ materialId: 'mat-1', orderedQty: 1 }] }, 'user-1');
    expect(po).toMatchObject({
      paymentTerms: '30 DAYS NETT', deliveryMethod: 'DELIVERY', deliveryTo: 'Afrinov (PTY) Ltd',
      deliveryAddress: '10 Lime Street, Icon Industrial Park\nSunderland Ridge, Centurion 0157', deliveryCountry: 'South Africa',
      deliveryContactName: 'Site storeman', afrinovContact: 'Thandi Buyer',
    });
    expect((po as { projectNumber?: string | null }).projectNumber ?? null).toBeNull();
  });

  it('keeps what the buyer typed, tidied, over the defaults', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    await seededSettings();
    db.projects.set('M-1325', { projectNumber: 'M-1325', active: true });
    db.materials.set('beam-1325', { id: 'beam-1325', sku: 'M-1325-BEAM', name: 'Beam', active: true, category: 'PROJECT_MATERIAL', projectNumber: 'M-1325' });
    const po = await PurchaseOrderService.create({
      supplierId: 'sup-1', projectNumber: 'M-1325', paymentTerms: 'cod', settlementDiscount: 2.5, shippingTerms: 'DAP Centurion',
      penaltiesApply: true, deliveryAddress: '  Plant 3 \n\n  Rustenburg  ', afrinovContact: 'Procurement desk',
      lines: [{ materialId: 'beam-1325', orderedQty: 1, deliveryDate: '2026-11-02' }],
    }, 'user-1');
    expect(po).toMatchObject({
      projectNumber: 'M-1325', paymentTerms: 'C.O.D', settlementDiscount: 2.5, shippingTerms: 'DAP Centurion',
      penaltiesApply: true, deliveryAddress: 'Plant 3\nRustenburg', afrinovContact: 'Procurement desk',
    });
    // The line's date is the order's (ADR-099).
    expect(po.expectedDeliveryDate).toEqual(new Date('2026-11-02T00:00:00Z'));
    expect([...db.lines.values()][0]!.deliveryDate ?? null).toBeNull();
  });

  it('leaves the delivery block empty when the goods are collected', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    await seededSettings();
    const po = await PurchaseOrderService.create({ supplierId: 'sup-1', deliveryMethod: 'COLLECTION', lines: [{ materialId: 'mat-1', orderedQty: 1 }] }, 'user-1');
    expect(po).toMatchObject({ deliveryMethod: 'COLLECTION' });
    expect((po as { deliveryTo?: string | null }).deliveryTo ?? null).toBeNull();
  });

  it('refuses an unknown or inactive project', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    db.projects.set('M-OLD', { projectNumber: 'M-OLD', active: false });
    await expect(PurchaseOrderService.create({ supplierId: 'sup-1', projectNumber: 'M-NOPE', lines: [{ materialId: 'mat-1', orderedQty: 1 }] }, 'user-1'))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: 'No project M-NOPE' });
    await expect(PurchaseOrderService.create({ supplierId: 'sup-1', projectNumber: 'M-OLD', lines: [{ materialId: 'mat-1', orderedQty: 1 }] }, 'user-1'))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: 'Project M-OLD is inactive' });
  });

  it('edits details and the delivery date, logging only what changed', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    await seededSettings();
    // penaltiesApply given: the mock does not fill column defaults the way Postgres does.
    const po = await PurchaseOrderService.create({ supplierId: 'sup-1', penaltiesApply: false, lines: [{ materialId: 'mat-1', orderedQty: 1 }] }, 'user-1');
    const lineId = [...db.lines.values()][0]!.id;
    await PurchaseOrderService.update({ id: po.id, shippingTerms: 'Ex works', penaltiesApply: true, lineDeliveryDates: [{ lineId, deliveryDate: '2026-12-01' }] }, 'user-2');
    expect(db.pos.get(po.id)).toMatchObject({ shippingTerms: 'Ex works', penaltiesApply: true });
    const entry = db.audit.filter((a) => a.action === 'UPDATE' && a.entityId === po.id).pop()!;
    expect(entry.before).toEqual({ shippingTerms: null, penaltiesApply: false, expectedDeliveryDate: null });
    expect(entry.after).toEqual({ shippingTerms: 'Ex works', penaltiesApply: true, expectedDeliveryDate: expect.stringContaining('2026-12-01') });
  });

  // An order has one delivery date (ADR-099).
  it('moves an order from before the rule onto its latest date when it is next edited, and logs the line that moved', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    await seededSettings();
    const po = await PurchaseOrderService.create({ supplierId: 'sup-1', expectedDeliveryDate: '2027-01-29', lines: [{ materialId: 'mat-1', orderedQty: 1 }] }, 'user-1');
    const line = [...db.lines.values()].find((l) => l.purchaseOrderId === po.id)!;
    line.deliveryDate = new Date('2027-01-22T00:00:00Z');
    await PurchaseOrderService.update({ id: po.id, notes: 'Call first' }, 'user-2');
    expect(db.pos.get(po.id)!.expectedDeliveryDate).toEqual(new Date('2027-01-29T00:00:00Z'));
    expect(db.lines.get(line.id)!.deliveryDate).toBeNull();
    const entry = db.audit.filter((a) => a.action === 'UPDATE' && a.entityId === po.id).pop()!;
    expect(entry.before).toMatchObject({ deliveryDates: [{ lineId: line.id, deliveryDate: '2027-01-22' }] });
    expect(entry.after).toMatchObject({ deliveryDates: [{ lineId: line.id, deliveryDate: '2027-01-29' }] });
  });

  it('raises no revision when an approved order is saved with the date it had', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    await seededSettings();
    const po = await PurchaseOrderService.create({ supplierId: 'sup-1', expectedDeliveryDate: '2027-01-29', lines: [{ materialId: 'mat-1', orderedQty: 1 }] }, 'user-1');
    const stored = db.pos.get(po.id)!;
    stored.status = 'APPROVED';
    const before = (stored as { revision?: number }).revision;
    await PurchaseOrderService.update({ id: po.id, expectedDeliveryDate: '2027-01-29' }, 'user-2');
    expect((db.pos.get(po.id) as { revision?: number }).revision).toBe(before);
  });

  it('copies the contact and address of the supplier onto a new order, as the template looks them up', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    await seededSettings();
    db.suppliers.set('sup-1', {
      id: 'sup-1', name: 'Acme', active: true,
      contactName: 'Nicole', contactPhone: '011 452 8413', contactEmail: 'nicole@acme.co.za', address: '23 Grader Road\nSpartan',
    });
    const po = await PurchaseOrderService.create({ supplierId: 'sup-1', lines: [{ materialId: 'mat-1', orderedQty: 1 }] }, 'user-1');
    expect(po).toMatchObject({
      supplierContactName: 'Nicole', supplierContactPhone: '011 452 8413', supplierContactEmail: 'nicole@acme.co.za', supplierAddress: '23 Grader Road\nSpartan',
    });
  });

  it('keeps the supplier details typed on the order, and a cleared one stays cleared', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    await seededSettings();
    db.suppliers.set('sup-1', { id: 'sup-1', name: 'Acme', active: true, contactName: 'Nicole', contactEmail: 'nicole@acme.co.za', address: '23 Grader Road' });
    const po = await PurchaseOrderService.create({
      supplierId: 'sup-1', supplierContactName: '  Sean  ', supplierContactEmail: null, supplierAddress: '  Branch 2 \n\n Roodekop ',
      lines: [{ materialId: 'mat-1', orderedQty: 1 }],
    }, 'user-1');
    expect(po).toMatchObject({ supplierContactName: 'Sean', supplierContactEmail: null, supplierAddress: 'Branch 2\nRoodekop' });

    // Edited on the order later: the supplier's own record is left alone.
    await PurchaseOrderService.update({ id: po.id, supplierContactPhone: '060 970 5820', supplierContactName: null }, 'user-1');
    expect(db.pos.get(po.id)).toMatchObject({ supplierContactPhone: '060 970 5820', supplierContactName: null });
    expect(db.suppliers.get('sup-1')!.contactName).toBe('Nicole');
    expect(db.suppliers.get('sup-1')!.contactPhone).toBeUndefined();
  });

  it('clears a detail with null', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    await seededSettings();
    const po = await PurchaseOrderService.create({ supplierId: 'sup-1', shippingTerms: 'FOB', lines: [{ materialId: 'mat-1', orderedQty: 1 }] }, 'user-1');
    await PurchaseOrderService.update({ id: po.id, shippingTerms: null }, 'user-1');
    expect(db.pos.get(po.id)!).toMatchObject({ shippingTerms: null });
  });
});

describe('PurchaseOrderService supplier details', () => {
  const supplier = {
    id: 'sup-1', name: 'Acme', active: true, contactName: 'Nicole', contactPhone: '011 452 8413',
    contactEmail: 'nicole@acme.co.za', address: '23 Grader Road\nSpartan',
  };
  const copied = {
    supplierContactName: 'Nicole', supplierContactPhone: '011 452 8413', supplierContactEmail: 'nicole@acme.co.za', supplierAddress: '23 Grader Road\nSpartan',
  };
  const cleared = { supplierContactName: null, supplierContactPhone: null, supplierContactEmail: null, supplierAddress: null };

  beforeEach(() => { db.suppliers.set(supplier.id, { ...supplier }); });

  async function createOrder(details: OrderDetailsInput = {}) {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    return PurchaseOrderService.create({ supplierId: supplier.id, ...details, lines: [{ materialId: 'mat-1', orderedQty: 1, unitPrice: 10 }] }, 'user-1');
  }

  it.each([null, '', ' \t\r\n '])('keeps every explicitly cleared field empty on creation (%j)', async (value) => {
    expect(await createOrder({ supplierContactName: value, supplierContactPhone: value, supplierContactEmail: value, supplierAddress: value }))
      .toMatchObject(cleared);
    expect(db.suppliers.get(supplier.id)).toEqual(supplier);
  });

  it('defaults only the fields omitted from a partially specified supplier block', async () => {
    expect(await createOrder({ supplierContactName: null, supplierContactEmail: '  branch@example.com  ' }))
      .toMatchObject({ ...copied, supplierContactName: null, supplierContactEmail: 'branch@example.com' });
  });

  it('cleans supplier defaults while preserving meaningful address lines', async () => {
    db.suppliers.set(supplier.id, {
      ...supplier, contactName: '  Nicole   Buyer ', contactPhone: '  011  452 8413 ', contactEmail: ' nicole@acme.co.za ',
      address: '  23   Grader Road \r\n\r\n Spartan  Ext 3 \n ',
    });
    expect(await createOrder()).toMatchObject({
      supplierContactName: 'Nicole Buyer', supplierContactPhone: '011 452 8413', supplierContactEmail: 'nicole@acme.co.za', supplierAddress: '23 Grader Road\nSpartan Ext 3',
    });
  });

  it('uses null when a supplier has no contact or address', async () => {
    db.suppliers.set(supplier.id, { id: supplier.id, name: 'Acme', active: true });
    expect(await createOrder()).toMatchObject(cleared);
  });

  it('keeps the saved details after the supplier changes and an unrelated order field is edited', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const po = await createOrder();
    db.suppliers.set(supplier.id, { ...supplier, contactName: 'Sean', contactPhone: null, contactEmail: 'sean@example.com', address: 'Branch 2' });
    await PurchaseOrderService.update({ id: po.id, notes: 'Deliver before noon' }, 'user-1');
    expect(await PurchaseOrderService.getById(po.id)).toMatchObject(copied);
    expect(await createOrder()).toMatchObject({ supplierContactName: 'Sean', supplierContactPhone: null, supplierContactEmail: 'sean@example.com', supplierAddress: 'Branch 2' });
  });

  it.each([null, '', ' \t\r\n '])('clears every supplier detail on update without repopulating it (%j)', async (value) => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const po = await createOrder();
    await PurchaseOrderService.update({ id: po.id, supplierContactName: value, supplierContactPhone: value, supplierContactEmail: value, supplierAddress: value }, 'user-1');
    await PurchaseOrderService.update({ id: po.id, notes: 'Keep contact details empty' }, 'user-1');
    expect(await PurchaseOrderService.getById(po.id)).toMatchObject(cleared);
    expect(db.suppliers.get(supplier.id)).toEqual(supplier);
  });

  it('normalizes an address edit, preserves other supplier fields and logs only the changed address', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const po = await createOrder({ deliveryAddress: '10 Lime Street' });
    await PurchaseOrderService.update({ id: po.id, supplierAddress: '  Branch   2 \r\n\r\n Roodekop ' }, 'user-2');
    expect(await PurchaseOrderService.getById(po.id)).toMatchObject({ ...copied, supplierAddress: 'Branch 2\nRoodekop', deliveryAddress: '10 Lime Street' });
    expect(db.audit.filter((a) => a.action === 'UPDATE' && a.entityId === po.id)).toEqual([
      expect.objectContaining({ actorId: 'user-2', before: { supplierAddress: copied.supplierAddress }, after: { supplierAddress: 'Branch 2\nRoodekop' } }),
    ]);
    expect(db.suppliers.get(supplier.id)).toEqual(supplier);
  });

  it.each([
    { key: 'supplierContactName', value: 'Sean' },
    { key: 'supplierContactPhone', value: '060 970 5820' },
    { key: 'supplierContactEmail', value: 'sean@example.com' },
    { key: 'supplierAddress', value: 'Branch 2' },
  ] as const)('revises an approved order when $key changes, but not for an unchanged save', async ({ key, value }) => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const po = await createOrder();
    await PurchaseOrderService.submit(po.id, 'user-1');
    await PurchaseOrderService.approve(po.id, 'u-ona');
    await PurchaseOrderService.update({ id: po.id, [key]: value }, 'user-1');
    await PurchaseOrderService.update({ id: po.id, [key]: `  ${value}  ` }, 'user-1');
    expect(await PurchaseOrderService.getById(po.id)).toMatchObject({ ...copied, [key]: value, revision: 1, status: 'APPROVED' });
    expect(db.audit.filter((a) => a.action === 'UPDATE' && a.entityId === po.id)).toEqual([
      expect.objectContaining({ before: { [key]: copied[key], revision: 0 }, after: { [key]: value, revision: 1 } }),
    ]);
  });
});

describe('PurchaseOrderService signing an order', () => {
  /** A submitted rand project order of `price` excluding VAT, or a Stores order. */
  async function submitted(price: number, opts: { stores?: boolean; extra?: Record<string, unknown> } = {}) {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    db.projects.set('AFRI-1325', { projectNumber: 'AFRI-1325', active: true, status: 'OPEN' });
    const po = await PurchaseOrderService.create({
      supplierId: 'sup-1', vatRate: 15, lines: [{ materialId: opts.stores ? 'mat-1' : 'mat-p', orderedQty: 1, unitPrice: price }],
      ...(opts.stores ? {} : { projectNumber: 'AFRI-1325' }), ...opts.extra,
    }, 'user-1');
    await PurchaseOrderService.submit(po.id, 'user-1');
    return po.id;
  }

  it('approves a project order under R200 000 excluding VAT with the Procurement Manager alone', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const id = await submitted(199999.99); // R229 999.99 with VAT
    expect(await PurchaseOrderService.approve(id, 'u-ona')).toMatchObject({ status: 'APPROVED', approvedById: 'u-ona' });
    expect(db.signatures).toMatchObject([{ step: 'MANAGER', signedById: 'u-ona', standIn: false }]);
  });

  it('needs the Manager, then the Director, from exactly R200 000', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const id = await submitted(200000);
    await expect(PurchaseOrderService.approve(id, 'u-sb')).rejects.toMatchObject({
      statusCode: 403, message: 'The Procurement Manager signs this order first. Ask Ona Moloane, Second Manager, Chief Executive or Workshop Boss to sign it.',
    });
    expect(await PurchaseOrderService.approve(id, 'u-ona')).toMatchObject({ status: 'PENDING_APPROVAL' });
    expect(db.audit.filter((a) => a.action === 'PO_SIGN')).toMatchObject([{ actorId: 'u-ona', after: { status: 'PENDING_APPROVAL', step: 'MANAGER', standIn: false } }]);
    // Only now does it take the small print, once the last signature is in.
    expect(db.pos.get(id)!.printedTerms).toBeFalsy();
    expect(await PurchaseOrderService.approve(id, 'u-sb')).toMatchObject({ status: 'APPROVED', approvedById: 'u-sb' });
    expect(db.pos.get(id)!.printedTerms).toBeTruthy();
    expect(db.signatures.map((s) => s.step)).toEqual(['MANAGER', 'DIRECTOR']);
  });

  it('refuses one person signing both steps, whatever roles they hold', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    db.users.set('u-both', person('u-both', 'Both Hats', 'PROCUREMENT_MANAGER', 'DIRECTOR'));
    const id = await submitted(300000);
    await PurchaseOrderService.approve(id, 'u-both');
    await expect(PurchaseOrderService.approve(id, 'u-both')).rejects.toMatchObject({ statusCode: 403, message: expect.stringMatching(/^You have already signed this order/) });
    expect(db.pos.get(id)!.status).toBe('PENDING_APPROVAL');
  });

  it('takes the CEO and Workshop Manager as stand-ins for either step, and records it', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const id = await submitted(300000);
    await PurchaseOrderService.approve(id, 'u-ws');
    expect(await PurchaseOrderService.approve(id, 'u-ceo')).toMatchObject({ status: 'APPROVED' });
    expect(db.signatures).toMatchObject([{ step: 'MANAGER', signedById: 'u-ws', standIn: true }, { step: 'DIRECTOR', signedById: 'u-ceo', standIn: true }]);
    expect(db.audit.find((a) => a.action === 'PO_APPROVE')).toMatchObject({ after: { step: 'DIRECTOR', standIn: true } });
  });

  it('keeps Admin from signing unless they hold a signing role', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const id = await submitted(1000);
    await expect(PurchaseOrderService.approve(id, 'u-admin')).rejects.toMatchObject({ statusCode: 403 });
    expect(await PurchaseOrderService.approval(id, 'u-admin')).toMatchObject({ canApprove: false, reason: null });
    expect(await PurchaseOrderService.awaitingApproval('u-admin')).toEqual([]);
  });

  it('signs a Stores order with the Procurement Manager or Workshop Manager alone, at any value', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const big = await submitted(5000000, { stores: true });
    await expect(PurchaseOrderService.approve(big, 'u-ceo')).rejects.toMatchObject({ statusCode: 403, message: expect.stringMatching(/Ask Ona Moloane, Second Manager or Workshop Boss to sign it\.$/) });
    expect(await PurchaseOrderService.approve(big, 'u-ona')).toMatchObject({ status: 'APPROVED' });
    const other = await submitted(1000, { stores: true });
    expect(await PurchaseOrderService.approve(other, 'u-ws')).toMatchObject({ status: 'APPROVED' });
    expect(db.signatures.find((s) => s.purchaseOrderId === other)).toMatchObject({ standIn: true });
  });

  it('refuses an order with unpriced lines, for everyone', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const po = await PurchaseOrderService.create({ supplierId: 'sup-1', lines: [{ materialId: 'mat-1', orderedQty: 1 }] }, 'user-1');
    await PurchaseOrderService.submit(po.id, 'user-1');
    await expect(PurchaseOrderService.approve(po.id, 'u-ona')).rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringMatching(/^1 line has no price/) });
  });

  describe('in another currency', () => {
    async function euroOrder(price: number) {
      const { PurchaseOrderService } = await import('./procurement.service.js');
      db.suppliers.set('sup-eu', { id: 'sup-eu', name: 'HS SRL', active: true, currency: 'EUR' });
      db.projects.set('AFRI-1325', { projectNumber: 'AFRI-1325', active: true, status: 'OPEN' });
      return PurchaseOrderService.create({ supplierId: 'sup-eu', projectNumber: 'AFRI-1325', lines: [{ materialId: 'mat-p', orderedQty: 1, unitPrice: price }] }, 'user-1');
    }

    it('refuses to submit without a rate', async () => {
      const { PurchaseOrderService } = await import('./procurement.service.js');
      const { SettingsService } = await import('../settings/settings.service.js');
      await SettingsService.ensureSeeded();
      await SettingsService.set('purchaseOrders.exchangeRateEUR', 0, 'user-1');
      const po = await euroOrder(10);
      await expect(PurchaseOrderService.submit(po.id, 'user-1')).rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringMatching(/no exchange rate for EUR yet/) });
      expect(db.pos.get(po.id)!.status).toBe('DRAFT');
    });

    it('needs a rate and locks it with approval turned off too', async () => {
      const { PurchaseOrderService } = await import('./procurement.service.js');
      const { SettingsService } = await import('../settings/settings.service.js');
      await SettingsService.ensureSeeded();
      await SettingsService.set('purchaseOrders.requireApprovalBeforeProcessing', false, 'user-1', 'Testing with it off');
      await SettingsService.set('purchaseOrders.exchangeRateEUR', 0, 'user-1');
      try {
        const po = await euroOrder(10);
        await expect(PurchaseOrderService.submit(po.id, 'user-1')).rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringMatching(/no exchange rate for EUR yet/) });
        await SettingsService.set('purchaseOrders.exchangeRateEUR', 20, 'user-1');
        expect(await PurchaseOrderService.submit(po.id, 'user-1')).toMatchObject({ status: 'APPROVED' });
        expect(String((db.pos.get(po.id) as unknown as { exchangeRate: unknown }).exchangeRate)).toBe('20');
      } finally {
        await SettingsService.set('purchaseOrders.requireApprovalBeforeProcessing', true, 'user-1');
        await SettingsService.set('purchaseOrders.exchangeRateEUR', 0, 'user-1');
      }
    });

    it('locks the rate at submission, so a later change does not move who signs', async () => {
      const { PurchaseOrderService } = await import('./procurement.service.js');
      const { SettingsService } = await import('../settings/settings.service.js');
      await SettingsService.ensureSeeded();
      await SettingsService.set('purchaseOrders.exchangeRateEUR', 20, 'user-1');
      const po = await euroOrder(9000); // R180 000 at 20
      await PurchaseOrderService.submit(po.id, 'user-1');
      await SettingsService.set('purchaseOrders.exchangeRateEUR', 30, 'user-1'); // would be R270 000
      expect(await PurchaseOrderService.approval(po.id, 'u-ona')).toMatchObject({ randValue: '180000.00', exchangeRate: '20', steps: [{ step: 'MANAGER' }] });
      expect(await PurchaseOrderService.approve(po.id, 'u-ona')).toMatchObject({ status: 'APPROVED' });
      await SettingsService.set('purchaseOrders.exchangeRateEUR', 0, 'user-1');
    });

    it('needs both once the converted value reaches the threshold', async () => {
      const { PurchaseOrderService } = await import('./procurement.service.js');
      const { SettingsService } = await import('../settings/settings.service.js');
      await SettingsService.ensureSeeded();
      await SettingsService.set('purchaseOrders.exchangeRateEUR', 20, 'user-1');
      const po = await euroOrder(10000); // R200 000 at 20
      await PurchaseOrderService.submit(po.id, 'user-1');
      expect(await PurchaseOrderService.approve(po.id, 'u-ona')).toMatchObject({ status: 'PENDING_APPROVAL' });
      await SettingsService.set('purchaseOrders.exchangeRateEUR', 0, 'user-1');
    });
  });

  it('tells the reader where the order stands, and who can sign next', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const id = await submitted(300000);
    expect(await PurchaseOrderService.approval(id, 'u-ona')).toMatchObject({
      canApprove: true, reason: null, randValue: '300000.00', net: '345000.00',
      steps: [{ step: 'MANAGER', signature: null }, { step: 'DIRECTOR', signature: null }],
      next: { step: 'MANAGER', label: 'Procurement Manager' },
      approvers: [{ name: 'Ona Moloane', standIn: false }, { name: 'Second Manager', standIn: false }, { name: 'Chief Executive', standIn: true }, { name: 'Workshop Boss', standIn: true }],
    });
    expect(await PurchaseOrderService.approval(id, 'u-sb')).toMatchObject({ canApprove: false, reason: 'The Procurement Manager signs this order first.' });
    expect(await PurchaseOrderService.approval(id, 'user-1')).toMatchObject({ canApprove: false, reason: null });
    await PurchaseOrderService.approve(id, 'u-ona');
    expect(await PurchaseOrderService.approval(id, 'u-ona')).toMatchObject({ canApprove: false, reason: expect.stringMatching(/^You have already signed/) });
    const asDirector = await PurchaseOrderService.approval(id, 'u-sb');
    expect(asDirector).toMatchObject({ canApprove: true, next: { step: 'DIRECTOR' }, steps: [{ step: 'MANAGER', signature: { name: 'Ona Moloane', standIn: false } }, { step: 'DIRECTOR', signature: null }] });
    expect(asDirector.approvers.map((a) => a.name)).toEqual(['Simbongile Bantubani', 'Chief Executive', 'Workshop Boss']);
  });

  it('lists only what is waiting on this person: the Director sees an order once the Manager has signed', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const newer = await submitted(1000);
    const older = await submitted(2000);
    const big = await submitted(600000);
    db.pos.get(older)!.createdAt = new Date('2026-01-01');
    db.pos.get(newer)!.createdAt = new Date('2026-02-01');
    db.pos.get(big)!.createdAt = new Date('2026-03-01');
    const unpriced = await PurchaseOrderService.create({ supplierId: 'sup-1', lines: [{ materialId: 'mat-1', orderedQty: 1 }] }, 'user-1');
    await PurchaseOrderService.submit(unpriced.id, 'user-1');

    expect((await PurchaseOrderService.awaitingApproval('u-ona')).map((p) => p.id)).toEqual([older, newer, big]);
    expect(await PurchaseOrderService.awaitingApproval('u-sb')).toEqual([]);
    expect(await PurchaseOrderService.awaitingApproval('user-1')).toEqual([]);
    // One supplier's page asks for that supplier's only.
    expect((await PurchaseOrderService.awaitingApproval('u-ona', undefined, 'sup-1')).map((p) => p.id)).toEqual([older, newer, big]);
    expect(await PurchaseOrderService.awaitingApproval('u-ona', undefined, 'sup-other')).toEqual([]);
    await PurchaseOrderService.approve(big, 'u-ona');
    expect((await PurchaseOrderService.awaitingApproval('u-ona')).map((p) => p.id)).toEqual([older, newer]);
    expect((await PurchaseOrderService.awaitingApproval('u-sb')).map((p) => p.id)).toEqual([big]);
  });

  it("gives each signer only their own kind's orders", async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const stores = await submitted(1000, { stores: true });
    expect(await PurchaseOrderService.awaitingApproval('u-ceo')).toEqual([]);
    expect((await PurchaseOrderService.awaitingApproval('u-ws')).map((p) => p.id)).toEqual([stores]);
    expect(await PurchaseOrderService.awaitingApproval('u-ws', 'projects')).toEqual([]);
    const panel = await PurchaseOrderService.approval(stores, 'u-ona');
    expect(panel.approvers.map((a) => a.id)).toEqual(['u-ona', 'user-2', 'u-ws']);
  });

  it('starts the signing again when the money changes on an order part-signed', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const id = await submitted(300000);
    await PurchaseOrderService.approve(id, 'u-ona');
    const lineId = [...db.lines.values()].find((l) => l.purchaseOrderId === id)!.id;
    await PurchaseOrderService.update({ id, notes: 'Gate 2' }, 'user-1');
    expect(db.signatures).toHaveLength(1);
    await PurchaseOrderService.update({ id, linePrices: [{ lineId, unitPrice: 310000 }] }, 'user-1');
    expect(db.signatures).toEqual([]);
    expect(db.audit.at(-1)).toMatchObject({ action: 'UPDATE', after: { signaturesCleared: true } });
    expect(await PurchaseOrderService.approval(id, 'u-sb')).toMatchObject({ canApprove: false, next: { step: 'MANAGER' } });
  });

  it('keeps who changed the money or signed terms until it is approved, and names no one to ask when they alone hold the role (ADR-096)', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const id = await submitted(1000);
    const lineId = [...db.lines.values()].find((l) => l.purchaseOrderId === id)!.id;
    await PurchaseOrderService.update({ id, notes: 'Only a remark' }, 'u-ona');
    expect(db.pos.get(id)!.changedByIds ?? []).toEqual([]);
    await PurchaseOrderService.update({ id, linePrices: [{ lineId, unitPrice: 1100 }] }, 'u-ona');
    await PurchaseOrderService.update({ id, linePrices: [{ lineId, unitPrice: 1100 }] }, 'user-2');
    expect(db.pos.get(id)!.changedByIds).toEqual(['u-ona']);
    expect(Object.keys(db.audit.at(-1)!.after as object)).not.toContain('changedByIds');
    await expect(PurchaseOrderService.approve(id, 'u-ona')).rejects.toMatchObject({ statusCode: 403, message: expect.stringMatching(/^You changed what this order is signed for, so someone else must sign it\. Ask Second Manager/) });
    for (const other of ['user-2', 'u-ceo', 'u-ws']) db.users.delete(other);
    await expect(PurchaseOrderService.approve(id, 'u-ona')).rejects.toMatchObject({ message: expect.stringMatching(/Nobody else holds that role yet/) });
    db.users.set('user-2', person('user-2', 'Second Manager', 'PROCUREMENT_MANAGER'));
    await PurchaseOrderService.approve(id, 'user-2');
    expect(db.pos.get(id)).toMatchObject({ status: 'APPROVED', changedByIds: [] });
  });

  it('keeps who changed the signed terms as it does the money (ADR-096)', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const id = await submitted(1000);
    await PurchaseOrderService.update({ id, shippingTerms: 'Ex works' }, 'u-ona');
    expect(db.pos.get(id)!.changedByIds).toEqual(['u-ona']);
    await expect(PurchaseOrderService.approve(id, 'u-ona')).rejects.toMatchObject({ statusCode: 403, message: expect.stringMatching(/^You changed what this order is signed for/) });
  });

  describe('sent back to be changed (ADR-095)', () => {
    it('goes back to a draft with the reason, its signatures cleared, and submitting clears the reason', async () => {
      const { PurchaseOrderService } = await import('./procurement.service.js');
      const id = await submitted(300000);
      await PurchaseOrderService.approve(id, 'u-ona');
      expect(await PurchaseOrderService.approval(id, 'u-sb')).toMatchObject({ canSendBack: true });
      await PurchaseOrderService.sendBack({ id, reason: ' Split it ' }, 'u-sb');
      expect(db.pos.get(id)).toMatchObject({ status: 'DRAFT', exchangeRate: null, returnedById: 'u-sb', returnReason: 'Split it' });
      expect(db.signatures).toEqual([]);
      expect(db.audit.at(-1)).toMatchObject({ action: 'PO_SEND_BACK', actorId: 'u-sb', before: { status: 'PENDING_APPROVAL' }, after: { status: 'DRAFT', reason: 'Split it', signaturesCleared: true } });
      await PurchaseOrderService.submit(id, 'user-1');
      expect(db.pos.get(id)).toMatchObject({ status: 'PENDING_APPROVAL', returnedAt: null, returnedById: null, returnReason: null });
      expect(await PurchaseOrderService.approval(id, 'u-sb')).toMatchObject({ next: { step: 'MANAGER' } });
    });

    it('refuses whoever it is not waiting on, whoever raised it, and an order without a reason or not waiting', async () => {
      const { PurchaseOrderService } = await import('./procurement.service.js');
      const id = await submitted(300000);
      const send = (who: string, reason = 'x') => PurchaseOrderService.sendBack({ id, reason }, who);
      await expect(send('u-sb')).rejects.toMatchObject({ statusCode: 403, message: 'The Procurement Manager signs this order first.' });
      await expect(send('u-admin')).rejects.toMatchObject({ statusCode: 403 });
      await expect(send('u-ona', '  ')).rejects.toMatchObject({ statusCode: 400 });
      db.pos.get(id)!.createdById = 'u-ona';
      await expect(send('u-ona')).rejects.toMatchObject({ statusCode: 403, message: expect.stringMatching(/^You raised this order/) });
      db.pos.get(id)!.createdById = 'user-1';
      await PurchaseOrderService.approve(id, 'u-ona');
      await expect(send('u-ona')).rejects.toMatchObject({ statusCode: 403, message: expect.stringMatching(/^You have already signed/) });
      await PurchaseOrderService.approve(id, 'u-sb');
      await expect(send('u-sb')).rejects.toMatchObject({ code: 'INVALID_STATE' });
    });
  });

  it('sends an approved order back for both signatures when an edit takes it to R200 000', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const id = await submitted(150000);
    await PurchaseOrderService.approve(id, 'u-ona');
    const lineId = [...db.lines.values()].find((l) => l.purchaseOrderId === id)!.id;
    await PurchaseOrderService.update({ id, linePrices: [{ lineId, unitPrice: 250000 }] }, 'user-1');
    expect(db.pos.get(id)).toMatchObject({ status: 'PENDING_APPROVAL', approvedById: null, approvedAt: null });
    expect(db.signatures).toEqual([]);
    // Back for approval, it drops it: its draft prints today's wording, and approving it again takes that.
    expect(db.pos.get(id)!.printedTerms).toBe(Prisma.DbNull);
    await PurchaseOrderService.approve(id, 'u-ona');
    await PurchaseOrderService.approve(id, 'u-sb');
    expect(db.pos.get(id)!.printedTerms).toMatchObject({ invoiceEmail: 'accounts@afrinov.co.za' });
  });

  it('sends an approved order back when its value rises by any amount, even needing no more signatures', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const small = await submitted(150000);
    await PurchaseOrderService.approve(small, 'u-ona');
    const smallLine = [...db.lines.values()].find((l) => l.purchaseOrderId === small)!.id;
    await PurchaseOrderService.update({ id: small, linePrices: [{ lineId: smallLine, unitPrice: 150000.01 }] }, 'user-1');
    expect(db.pos.get(small)).toMatchObject({ status: 'PENDING_APPROVAL', approvedById: null });
    expect(db.signatures.filter((s) => s.purchaseOrderId === small)).toEqual([]);

    const big = await submitted(300000);
    await PurchaseOrderService.approve(big, 'u-ona');
    await PurchaseOrderService.approve(big, 'u-sb');
    const bigLine = [...db.lines.values()].find((l) => l.purchaseOrderId === big)!.id;
    await PurchaseOrderService.update({ id: big, linePrices: [{ lineId: bigLine, unitPrice: 5000000 }] }, 'user-1');
    expect(db.pos.get(big)).toMatchObject({ status: 'PENDING_APPROVAL' });
    expect(db.signatures.filter((s) => s.purchaseOrderId === big)).toEqual([]);
    expect(db.audit.at(-1)).toMatchObject({ action: 'UPDATE', after: { signaturesCleared: true } });
  });

  it('counts a smaller discount as a rise, as more is paid', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const id = await submitted(1000, { extra: { lines: [{ materialId: 'mat-p', orderedQty: 1, unitPrice: 1000, discountPercent: 10 }] } });
    await PurchaseOrderService.approve(id, 'u-ona');
    const lineId = [...db.lines.values()].find((l) => l.purchaseOrderId === id)!.id;
    await PurchaseOrderService.update({ id, lineDiscounts: [{ lineId, discountPercent: 5 }] }, 'user-1');
    expect(db.pos.get(id)).toMatchObject({ status: 'PENDING_APPROVAL' });
  });

  it('keeps an approved order approved, with its signatures, when its value falls', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const id = await submitted(300000);
    await PurchaseOrderService.approve(id, 'u-ona');
    await PurchaseOrderService.approve(id, 'u-sb');
    const lineId = [...db.lines.values()].find((l) => l.purchaseOrderId === id)!.id;
    await PurchaseOrderService.update({ id, linePrices: [{ lineId, unitPrice: 280000 }] }, 'user-1');
    expect(db.pos.get(id)).toMatchObject({ status: 'APPROVED', revision: 1 });
    expect(db.signatures).toHaveLength(2);
  });

  it('sends an approved order back when its VAT rate changes, either way, and still asks by the value excluding VAT', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    for (const vatRate of [20, 0]) {
      const id = await submitted(1000);
      await PurchaseOrderService.approve(id, 'u-ona');
      await PurchaseOrderService.update({ id, vatRate }, 'user-1');
      expect(db.pos.get(id)).toMatchObject({ status: 'PENDING_APPROVAL', approvedById: null });
      expect(db.signatures.filter((s) => s.purchaseOrderId === id)).toEqual([]);
      expect(await PurchaseOrderService.approval(id, 'u-ona')).toMatchObject({ randValue: '1000.00', steps: [{ step: 'MANAGER' }] });
    }
  });

  it('leaves an approved order approved when the VAT rate is sent unchanged', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const id = await submitted(1000);
    await PurchaseOrderService.approve(id, 'u-ona');
    await PurchaseOrderService.update({ id, vatRate: 15, notes: 'Gate 2' }, 'user-1');
    expect(db.pos.get(id)).toMatchObject({ status: 'APPROVED' });
  });
});

describe('PurchaseOrderService numbers and revisions (procurement roadmap Phase 6)', () => {
  const line = [{ materialId: 'mat-1', orderedQty: 1, unitPrice: 10 }];

  it('numbers new orders AFRI-0001, AFRI-0002, …, past older PO-YYYY numbers', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    db.pos.set('old', { id: 'old', number: 'PO-2026-0009' } as never);
    const a = await PurchaseOrderService.create({ supplierId: 'sup-1', lines: line }, 'user-1');
    const b = await PurchaseOrderService.create({ supplierId: 'sup-1', lines: line }, 'user-1');
    expect([a.number, b.number]).toEqual(['AFRI-0001', 'AFRI-0002']);
  });

  it('starts at the number in Settings, then carries on from the highest issued', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const { SettingsService } = await import('../settings/settings.service.js');
    await SettingsService.ensureSeeded();
    await SettingsService.set('purchaseOrders.firstNumber', 412, 'user-1');
    expect((await PurchaseOrderService.create({ supplierId: 'sup-1', lines: line }, 'user-1')).number).toBe('AFRI-0412');
    expect((await PurchaseOrderService.create({ supplierId: 'sup-1', lines: line }, 'user-1')).number).toBe('AFRI-0413');
    // A lower setting never reuses a number.
    await SettingsService.set('purchaseOrders.firstNumber', 5, 'user-1');
    expect((await PurchaseOrderService.create({ supplierId: 'sup-1', lines: line }, 'user-1')).number).toBe('AFRI-0414');
    await SettingsService.set('purchaseOrders.firstNumber', 1, 'user-1');
  });

  it('keeps revision 0 while the order is a draft, whatever is edited', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const po = await PurchaseOrderService.create({ supplierId: 'sup-1', lines: line }, 'user-1');
    await PurchaseOrderService.update({ id: po.id, shippingTerms: 'Ex works' }, 'user-1');
    expect(db.pos.get(po.id)!.revision).toBe(0);
  });

  it('raises the revision each time an approved order is changed, and logs it', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const po = await PurchaseOrderService.create({ supplierId: 'sup-1', lines: line }, 'user-1');
    await PurchaseOrderService.submit(po.id, 'user-1');
    await PurchaseOrderService.approve(po.id, 'u-ona');
    await PurchaseOrderService.update({ id: po.id, supplierContactName: 'Thabo' }, 'user-1');
    expect(db.pos.get(po.id)!.revision).toBe(1);
    await PurchaseOrderService.update({ id: po.id, supplierContactName: 'Lerato' }, 'user-1');
    expect(db.pos.get(po.id)!.revision).toBe(2);
    expect(db.pos.get(po.id)!.status).toBe('APPROVED');
    const entry = db.audit.filter((a) => a.action === 'UPDATE' && a.entityId === po.id).pop()!;
    expect(entry.before).toEqual({ supplierContactName: 'Thabo', revision: 1 });
    expect(entry.after).toEqual({ supplierContactName: 'Lerato', revision: 2 });
  });

  it('sends an approved order back for signing when its signed terms change (system audit D1)', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    for (const change of [{ paymentTerms: '60 days' }, { settlementDiscount: 2 }, { penaltiesApply: true }, { shippingTerms: 'Ex works' }, { deliveryAddress: '1 New Road' }]) {
      const po = await PurchaseOrderService.create({ supplierId: 'sup-1', lines: line }, 'user-1');
      await PurchaseOrderService.submit(po.id, 'user-1');
      await PurchaseOrderService.approve(po.id, 'u-ona');
      await PurchaseOrderService.update({ id: po.id, ...change }, 'user-1');
      expect(db.pos.get(po.id)).toMatchObject({ status: 'PENDING_APPROVAL', approvedById: null });
    }
  });

  it('raises no revision and writes no log for a save that changes nothing', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const po = await PurchaseOrderService.create({ supplierId: 'sup-1', shippingTerms: 'FOB', lines: line }, 'user-1');
    await PurchaseOrderService.submit(po.id, 'user-1');
    await PurchaseOrderService.approve(po.id, 'u-ona');
    const lineId = [...db.lines.values()].find((l) => l.purchaseOrderId === po.id)!.id;
    const logged = db.audit.length;
    await PurchaseOrderService.update({ id: po.id, shippingTerms: 'FOB', vatRate: 15, linePrices: [{ lineId, unitPrice: 10 }] }, 'user-1');
    expect(db.pos.get(po.id)!.revision).toBe(0);
    expect(db.audit.length).toBe(logged);
  });
});

// Posting a goods receipt locks the order's row. Each change to the order takes
// the same lock before reading it, so what another user committed meanwhile is
// what it works from.
describe('PurchaseOrderService and the order row lock', () => {
  const lineOf = (poId: string, materialId: string) => [...db.lines.values()].find((l) => l.purchaseOrderId === poId && l.materialId === materialId)!;

  it('signing counts a price saved while it waited for the order', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    db.projects.set('AFRI-1325', { projectNumber: 'AFRI-1325', active: true, status: 'OPEN' });
    const po = await PurchaseOrderService.create({ supplierId: 'sup-1', vatRate: 15, projectNumber: 'AFRI-1325', lines: [{ materialId: 'mat-p', orderedQty: 1, unitPrice: 1000 }] }, 'user-1');
    await PurchaseOrderService.submit(po.id, 'user-1');
    // Someone saves a price that takes it to R600 000: the Director must sign too.
    onOrderLock = () => { const l = lineOf(po.id, 'mat-p'); db.lines.set(l.id, { ...l, unitPrice: 600000 }); };

    expect(await PurchaseOrderService.approve(po.id, 'u-ona')).toMatchObject({ status: 'PENDING_APPROVAL' });
    expect(db.signatures.map((x) => x.step)).toEqual(['MANAGER']);
  });

  it('an edit that waited for a goods receipt finds the order partly received, and leaves it so', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const po = await PurchaseOrderService.create({ supplierId: 'sup-1', vatRate: 15, lines: [{ materialId: 'mat-1', orderedQty: 10, unitPrice: 1000 }] }, 'user-1');
    await PurchaseOrderService.submit(po.id, 'user-1');
    await PurchaseOrderService.approve(po.id, 'u-ona');
    onOrderLock = () => { db.pos.set(po.id, { ...db.pos.get(po.id)!, status: 'PARTIALLY_RECEIVED' }); };

    const lineId = lineOf(po.id, 'mat-1').id;
    await expect(PurchaseOrderService.update({ id: po.id, linePrices: [{ lineId, unitPrice: 60000 }] }, 'user-1'))
      .rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect(db.pos.get(po.id)!.status).toBe('PARTIALLY_RECEIVED');
  });
});

// Segregation of duties: nobody signs an order they raised, whatever their
// role, so raising, approving and receiving are never one person (ADR-028).
describe('PurchaseOrderService and signing your own order', () => {
  /** A submitted Stores order, raised by this user: the Procurement Manager signs it. */
  async function raisedBy(userId: string) {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const po = await PurchaseOrderService.create({ supplierId: 'sup-1', vatRate: 15, lines: [{ materialId: 'mat-1', orderedQty: 1, unitPrice: 1000 }] }, userId);
    await PurchaseOrderService.submit(po.id, userId);
    return po.id;
  }

  it('refuses to let whoever raised an order sign it, and names who else can', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const id = await raisedBy('u-ona');
    await expect(PurchaseOrderService.approve(id, 'u-ona')).rejects.toMatchObject({
      statusCode: 403, message: 'You raised this order, so someone else must sign it. Ask Second Manager or Workshop Boss to sign it.',
    });
    expect(db.pos.get(id)!.status).toBe('PENDING_APPROVAL');
    expect(db.signatures).toEqual([]);
    expect(await PurchaseOrderService.approve(id, 'user-2')).toMatchObject({ status: 'APPROVED', approvedById: 'user-2' });
  });

  it('says so when nobody else holds a role that signs it', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    db.users.delete('user-2');
    db.users.delete('u-ws');
    const id = await raisedBy('u-ona');
    await expect(PurchaseOrderService.approve(id, 'u-ona')).rejects.toMatchObject({
      statusCode: 403, message: 'You raised this order, so someone else must sign it. Nobody else holds that role yet: an admin can assign it to another user under Settings → Users.',
    });
  });

  it('tells the one who raised it they cannot sign it, and leaves it off their list and the signers named', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    const own = await raisedBy('u-ona');
    const other = await raisedBy('user-1');
    const panel = await PurchaseOrderService.approval(own, 'u-ona');
    expect(panel).toMatchObject({ canApprove: false, reason: 'You raised this order, so someone else must sign it.' });
    expect(panel.approvers.map((a) => a.id)).toEqual(['user-2', 'u-ws']);
    expect((await PurchaseOrderService.awaitingApproval('u-ona')).map((x) => x.id)).toEqual([other]);
  });
});

// Qodo, PR #153: an RFQ saved before the rule could order half a washer when awarded.
describe('PurchaseOrderService and whole units', () => {
  it('refuses part of a counted item, on an award too, saying how to go on', async () => {
    const { PurchaseOrderService } = await import('./procurement.service.js');
    db.materials.set('mat-washer', { id: 'mat-washer', sku: 'WSH-1', name: 'M16 flat washer', active: true, unitOfMeasure: 'each', unit: { kind: 'COUNTED' } });
    const line = { materialId: 'mat-washer', orderedQty: 1.5, unitPrice: 1 };
    await expect(PurchaseOrderService.create({ supplierId: 'sup-1', lines: [line] }, 'user-1'))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: 'M16 flat washer is counted in whole numbers (each). Enter 1, 2, 3 …' });
    await expect(PurchaseOrderService.create({ supplierId: 'sup-1', lines: [line] }, 'user-1', { fromRfq: { id: 'rfq-1', number: 'AFRI-02A-1325-02-01' } }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: 'M16 flat washer is counted in whole numbers (each). Enter 1, 2, 3 … AFRI-02A-1325-02-01 asks for part of one, so it can\'t be awarded: cancel it and raise the request for quotation again.' });
    expect(await PurchaseOrderService.create({ supplierId: 'sup-1', lines: [{ ...line, orderedQty: 2 }] }, 'user-1')).toMatchObject({ status: 'DRAFT' });
  });
});
