// Unit tests for InventoryService — the heart of the system.
// We exercise the service by mocking @prisma/client with an in-memory fake
// that implements only the methods the service uses. This verifies ADR-002
// invariants end-to-end without needing a real database:
//   - receipts add to balance,
//   - issues check & decrement,
//   - transfers are atomic (both legs land, balance moves between locations),
//   - adjustments post signed quantities,
//   - balances are NEVER mutated directly by the service — only via the
//     recompute-balance helper inside the transaction.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Prisma } from '@prisma/client';

// ─── In-memory fake ────────────────────────────────────────────────────────

type TxRow = {
  id: string;
  materialId: string;
  locationId: string;
  type: string;
  quantity: Prisma.Decimal;
  actorId: string;
  postedAt: Date;
  pairedWithId?: string | null;
  reversesId?: string | null;
  reasonCode?: string | null;
  reasonNote?: string | null;
  projectNumber?: string | null;
  heldForProject?: string | null;
  recipientId?: string | null;
  referenceType?: string | null;
  referenceId?: string | null;
  actor?: { id: string; name: string };
  material?: { sku: string; name: string };
  location?: { name: string };
};

let trxRows: TxRow[] = [];
let balances = new Map<string, { materialId: string; locationId: string; quantity: Prisma.Decimal }>();
let idSeq = 0;
const users = new Map<string, { id: string; name: string; active: boolean }>([
  ['user-1', { id: 'user-1', name: 'Alice', active: true }],
  ['user-2', { id: 'user-2', name: 'Bob', active: true }],
  ['user-3', { id: 'user-3', name: 'Charlie', active: false }],
]);
// Recipients ("Issued To"); 'user-3' is the id older tests already used.
const recipients = new Map<string, { id: string; name: string; active: boolean }>([
  ['user-3', { id: 'user-3', name: 'Sabelo', active: true }],
  ['rcp-inactive', { id: 'rcp-inactive', name: 'Old forklift', active: false }],
]);
const projects = new Map<string, { projectNumber: string; active: boolean; status?: string }>([
  ['AFRI-1325', { projectNumber: 'AFRI-1325', active: true }],
  ['P-42', { projectNumber: 'P-42', active: true }],
  ['OLD-1', { projectNumber: 'OLD-1', active: false }],
  ['DONE-1', { projectNumber: 'DONE-1', active: true, status: 'COMPLETED' }],
  ['CXL-1', { projectNumber: 'CXL-1', active: true, status: 'CANCELLED' }],
]);
// Project material that belongs to a project, by material id.
const materialProjects: Record<string, string> = { 'pipe-1325': 'AFRI-1325', 'pipe-42': 'P-42' };
// An id starting "washer" is counted in whole units (each); anything else is
// measured (m), so a fraction goes through.
const unitFor = (id: string) => id.startsWith('washer')
  ? { unitOfMeasure: 'each', unit: { kind: 'COUNTED' as const } }
  : { unitOfMeasure: 'm', unit: { kind: 'MEASURED' as const } };
const fakeMaterial = (id: string) => ({
  id, sku: id.toUpperCase(), name: `Item ${id}`,
  category: id.startsWith('tool') ? 'TOOLS' : /^(prj|pipe)/.test(id) ? 'PROJECT_MATERIAL' : 'CONSUMABLES',
  projectNumber: materialProjects[id] ?? null, requiredStock: new Prisma.Decimal(5), active: true, ...unitFor(id),
});
const auditLog: Array<{ actorId: string; action: string; entityType: string; entityId: string; before: unknown; after: unknown }> = [];
const rowLocks: Array<{ sql: string; values: unknown[]; auditEntriesBefore: number }> = [];

// A balance row: Stores stock ('') unless held for a project, as the table keys it.
function balKey(materialId: string, locationId: string, heldForProject = '') { return `${materialId}|${locationId}|${heldForProject}`; }
type BalWhere = { materialId_locationId_heldForProject: { materialId: string; locationId: string; heldForProject: string } };
const balKeyOf = ({ materialId_locationId_heldForProject: k }: BalWhere) => balKey(k.materialId, k.locationId, k.heldForProject);

type GRStatus = 'DRAFT' | 'SUBMITTED' | 'POSTED';

interface GREntry {
  id: string;
  status: GRStatus;
  purchaseOrderId: string | null;
  lines: { materialId: string; locationId: string; quantity: Prisma.Decimal; purchaseOrderLineId: string | null }[];
}

interface POLineEntry {
  id: string;
  purchaseOrderId: string;
  materialId: string;
  orderedQty: Prisma.Decimal;
  receivedQty: Prisma.Decimal;
  /** The item's unit kind; measured when left out. */
  kind?: 'COUNTED' | 'MEASURED';
}

interface POEntry {
  id: string;
  status: string;
}

// Used up or broken against issue lines (consumable_outcomes); withdrawsId marks a withdrawal.
let outcomes: Array<{ id: string; issueTransactionId: string; outcome: 'USED_UP' | 'BROKEN'; quantity: Prisma.Decimal; withdrawsId: string | null }> = [];

const goodsReceipts = new Map<string, GREntry>();
const purchaseOrderLines = new Map<string, POLineEntry>();
const purchaseOrders = new Map<string, POEntry>();

const fakeTx = {
  inventoryTransaction: {
    create: async ({ data }: { data: Omit<TxRow, 'id'> }) => {
      // Stores stock unless held for a project, as the column defaults in the table.
      const row: TxRow = { id: `trx-${++idSeq}`, heldForProject: null, ...data, postedAt: data.postedAt ?? new Date() };
      trxRows.push(row);
      return row;
    },
    update: async ({ where, data, include }: { where: { id: string }; data: Partial<TxRow>; include?: { actor: { select: { id: boolean; name: boolean } }; material?: boolean; location?: boolean } }) => {
      const row = trxRows.find((r) => r.id === where.id);
      if (!row) throw new Error('not found');
      Object.assign(row, data);
      if (include?.actor && data.actorId) {
        const u = users.get(data.actorId);
        row.actor = u ? { id: u.id, name: u.name } : undefined;
      }
      if (include?.material) {
        row.material = { sku: 'SKU', name: 'Material' } as TxRow['material'];
      }
      if (include?.location) {
        row.location = { name: 'Location' } as TxRow['location'];
      }
      return row;
    },
    // The first row matching every field in `where` (a reversal of an issue, say).
    findFirst: async ({ where }: { where: Record<string, unknown> }) =>
      trxRows.find((r) => Object.entries(where).every(([k, v]) => (r as unknown as Record<string, unknown>)[k] === v)) ?? null,
    findUnique: async ({ where, include }: { 
      where: { id: string }; 
      include?: {
        actor?: { select: { id: boolean; name: boolean } };
        material?: boolean;
        location?: boolean;
        reversedBy?: { select: { id: boolean } };
      }
    }): Promise<TxRow | null> => {
      const row = trxRows.find((r) => r.id === where.id) ?? null;
      if (!row) return null;
      const out: TxRow & { actor?: { id: string; name: string }; material?: { sku: string; name: string }; location?: { name: string }; reversedBy?: { id: string } | null } = { ...row };
      if (include?.reversedBy) {
        const rev = trxRows.find((r) => r.reversesId === row.id);
        out.reversedBy = rev ? { id: rev.id } : null;
      }
      if (include?.actor) {
        const u = users.get(row.actorId);
        out.actor = u ? { id: u.id, name: u.name } : undefined;
      }
      if (include?.material) {
        // An item whose id starts "disc" tracks use after issue.
        out.material = { sku: 'SKU', name: 'Material', trackUse: row.materialId.startsWith('disc'), ...unitFor(row.materialId) } as unknown as { sku: string; name: string };
      }
      if (include?.location) {
        out.location = { name: 'Location' };
      }
      return out as TxRow;
    },
    // Sums rows matching every field in `where` (materialId + locationId +
    // heldForProject for balances; type + referenceType + referenceId for
    // returns). A field a row was created without reads as null, as in the table.
    aggregate: async ({ where }: { where: Record<string, unknown> }) => {
      const total = trxRows
        .filter((r) => Object.entries(where).every(([k, v]) => ((r as Record<string, unknown>)[k] ?? null) === v))
        .reduce((acc, r) => acc.plus(r.quantity), new Prisma.Decimal(0));
      return { _sum: { quantity: trxRows.length === 0 ? null : total } };
    },
  },
  inventoryBalance: {
    findUnique: async ({ where }: { where: BalWhere }) => {
      return balances.get(balKeyOf(where)) ?? null;
    },
    upsert: async ({ where, update, create }: { where: BalWhere; update: { quantity: Prisma.Decimal }; create: { materialId: string; locationId: string; quantity: Prisma.Decimal } }) => {
      const key = balKeyOf(where);
      const existing = balances.get(key);
      if (existing) existing.quantity = update.quantity;
      else balances.set(key, { materialId: create.materialId, locationId: create.locationId, quantity: create.quantity });
      return existing ?? balances.get(key);
    },
    aggregate: async ({ where }: { where: { materialId: string } }) => {
      let sum = new Prisma.Decimal(0);
      for (const b of balances.values()) if (b.materialId === where.materialId) sum = sum.add(b.quantity);
      return { _sum: { quantity: sum } };
    },
  },
  material: {
    // An id starting "tool" is a tool; "prj" is project material with no project
    // yet; "pipe" is project material for its project in materialProjects.
    findUnique: async ({ where }: { where: { id: string } }) => fakeMaterial(where.id),
    findMany: async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map(fakeMaterial),
  },
  location: {
    findUnique: async () => ({ id: 'loc-1', active: true }),
  },
  recipient: {
    findUnique: async ({ where }: { where: { id: string } }) => recipients.get(where.id) ?? null,
  },
  project: {
    findUnique: async ({ where }: { where: { projectNumber: string } }) => projects.get(where.projectNumber) ?? null,
  },
  user: {
    findUnique: async ({ where }: { where: { id: string } }) => {
      const u = users.get(where.id);
      if (!u) return null;
      return { id: u.id, name: u.name, active: u.active };
    },
  },
  // No tool is held for repair here (system audit B2).
  toolRepair: { groupBy: async () => [], findMany: async () => [] },
  auditLogEntry: {
    create: async ({ data }: { data: { actorId: string; action: string; entityType: string; entityId: string; before: unknown; after: unknown } }) => {
      auditLog.push(data);
      return data;
    },
  },
  // Raw SQL is only locks here (the order row, inventory balances); records
  // what it locked and when.
  $executeRaw: async (sql: TemplateStringsArray, ...values: unknown[]) => {
    rowLocks.push({ sql: sql.join('?'), values, auditEntriesBefore: auditLog.length });
    return 1;
  },
  setting: {
    findUnique: async ({ where }: { where: { key: string } }) => mockSettings.get(where.key) ?? null,
    findMany: async ({ where }: { where: { key: { in: string[] } } }) =>
      where.key.in.filter((key) => mockSettings.has(key)).map((key) => ({ key, value: mockSettings.get(key)!.value })),
  },
  // Each posted line records its movement (system audit A6, A7).
  goodsReceiptLine: {
    findFirst: async () => null,
    findMany: async () => [],
    update: async ({ where, data }: { where: { id: string }; data: { transactionId: string } }) => {
      for (const gr of goodsReceipts.values()) for (const l of gr.lines as Array<{ id?: string; transactionId?: string }>) if (l.id === where.id) l.transactionId = data.transactionId;
      return data;
    },
  },
  goodsReceipt: {
    findUnique: async ({ where, include }: { where: { id: string }; include?: { lines?: boolean } }) => {
      const gr = goodsReceipts.get(where.id);
      if (!gr) return null;
      if (include?.lines) return gr;
      return { id: gr.id, status: gr.status, purchaseOrderId: gr.purchaseOrderId } as GREntry;
    },
    update: async ({ where, data }: { where: { id: string }; data: Partial<GREntry> }) => {
      const gr = goodsReceipts.get(where.id);
      if (!gr) throw new Error('not found');
      Object.assign(gr, data);
      return gr;
    },
    updateMany: async ({ where, data }: { where: { id: string; status: string }; data: Partial<GREntry> }) => {
      const gr = goodsReceipts.get(where.id);
      if (!gr || gr.status !== where.status) return { count: 0 };
      Object.assign(gr, data);
      return { count: 1 };
    },
  },
  purchaseOrderLine: {
    findUnique: async ({ where }: { where: { id: string } }) => {
      const line = purchaseOrderLines.get(where.id);
      return line ? { ...line, material: { unit: { kind: line.kind ?? 'MEASURED' } } } : null;
    },
    update: async ({ where, data }: { where: { id: string }; data: { receivedQty: { increment: Prisma.Decimal } } }) => {
      const existing = purchaseOrderLines.get(where.id);
      if (!existing) throw new Error('not found');
      existing.receivedQty = existing.receivedQty.plus(data.receivedQty.increment);
      return existing;
    },
    findMany: async ({ where }: { where: { purchaseOrderId: string } }) => {
      return [...purchaseOrderLines.values()].filter((l) => l.purchaseOrderId === where.purchaseOrderId);
    },
  },
  consumableOutcome: {
    // Live outcomes only (neither a withdrawal nor withdrawn), summed per issue line and outcome.
    groupBy: async ({ where }: { where: { issueTransactionId: { in: string[] } } }) => {
      const live = outcomes.filter((o) => where.issueTransactionId.in.includes(o.issueTransactionId)
        && !o.withdrawsId && !outcomes.some((w) => w.withdrawsId === o.id));
      const groups = new Map<string, { issueTransactionId: string; outcome: string; _sum: { quantity: Prisma.Decimal } }>();
      for (const o of live) {
        const key = `${o.issueTransactionId}|${o.outcome}`;
        const g = groups.get(key) ?? { issueTransactionId: o.issueTransactionId, outcome: o.outcome, _sum: { quantity: new Prisma.Decimal(0) } };
        g._sum.quantity = g._sum.quantity.plus(o.quantity);
        groups.set(key, g);
      }
      return [...groups.values()];
    },
    // Live marks booked with a return (reversing that return asks).
    count: async ({ where }: { where: { returnTransactionId?: string } }) =>
      outcomes.filter((o) => (o as { returnTransactionId?: string }).returnTransactionId === where.returnTransactionId && !o.withdrawsId && !outcomes.some((w) => w.withdrawsId === o.id)).length,
    create: async ({ data }: { data: { issueTransactionId: string; outcome: 'USED_UP' | 'BROKEN'; quantity: Prisma.Decimal } }) => {
      const row = { id: `o-${outcomes.length + 1}`, issueTransactionId: data.issueTransactionId, outcome: data.outcome, quantity: data.quantity, withdrawsId: null };
      outcomes.push(row);
      return row;
    },
  },
  purchaseOrder: {
    findUnique: async ({ where }: { where: { id: string } }) => purchaseOrders.get(where.id) ?? null,
    update: async ({ where, data }: { where: { id: string }; data: Partial<POEntry> }) => {
      const po = purchaseOrders.get(where.id);
      if (!po) throw new Error('not found');
      Object.assign(po, data);
      return po;
    },
  },
};

// Mutable per-test settings override. Production code reads from the
// settings table; tests set values here to assert that toggles flow through.
const mockSettings = new Map<string, { value: unknown }>();
function setMockSetting(key: string, value: unknown) {
  mockSettings.set(key, { value });
}
function clearMockSettings() { mockSettings.clear(); }

vi.mock('../../shared/db.js', () => ({
  prisma: {
    $transaction: async (fn: (tx: typeof fakeTx) => Promise<unknown>) => fn(fakeTx),
    setting: fakeTx.setting,
    user: fakeTx.user,
    inventoryTransaction: fakeTx.inventoryTransaction,
    auditLogEntry: fakeTx.auditLogEntry,
    consumableOutcome: fakeTx.consumableOutcome,
  },
}));

vi.mock('../../shared/events.js', () => ({
  dispatchDomainEvents: async () => undefined,
}));

const { InventoryService, checkRequestedAdjustment } = await import('./inventory.service.js');

// Most tests issue one line; this keeps them short. 'user-3' is an active recipient.
async function issueOne(input: {
  materialId: string; locationId: string; quantity: number | string; actorId: string; recipientId?: string; projectNumber?: string;
}): Promise<{ transactionId: string }> {
  const { transactionIds } = await InventoryService.issue({
    recipientId: input.recipientId ?? 'user-3',
    projectNumber: input.projectNumber,
    actorId: input.actorId,
    // ADR-043: a project issue takes the project's own stock, on an approval.
    lines: [{ materialId: input.materialId, locationId: input.locationId, quantity: input.quantity, heldForProject: input.projectNumber ?? null }],
    approvedRequestId: input.projectNumber ? 'req-test' : undefined,
  });
  return { transactionId: transactionIds[0]! };
}

/** Stores stock unless a project is given. */
function getBalance(materialId: string, locationId: string, heldForProject = ''): Prisma.Decimal {
  return balances.get(balKey(materialId, locationId, heldForProject))?.quantity ?? new Prisma.Decimal(0);
}

describe('InventoryService — ADR-002 invariants', () => {
  beforeEach(() => {
    trxRows = [];
    balances = new Map();
    clearMockSettings();
    // These items have no unit cost; reversing an adjustment of one waits for
    // approval when approval is on, which its own test below switches on.
    setMockSetting('inventory.requireWriteOffApproval', false);
    idSeq = 0;
    auditLog.length = 0;
    rowLocks.length = 0;
    goodsReceipts.clear();
    purchaseOrderLines.clear();
    purchaseOrders.clear();
    outcomes = [];
  });

  it('a positive adjustment increases the balance', async () => {
    await InventoryService.adjust({
      materialId: 'mat-1',
      locationId: 'loc-1',
      quantity: 10,
      reasonCode: 'COUNT_VARIANCE',
      actorId: 'user-1',
    });
    expect(getBalance('mat-1', 'loc-1').toString()).toBe('10');
    expect(trxRows).toHaveLength(1);
    expect(trxRows[0]?.type).toBe('ADJUSTMENT');
  });

  it('a negative adjustment decreases the balance', async () => {
    await InventoryService.adjust({
      materialId: 'mat-1', locationId: 'loc-1', quantity: 12, reasonCode: 'COUNT_VARIANCE', actorId: 'u',
    });
    await InventoryService.adjust({
      materialId: 'mat-1', locationId: 'loc-1', quantity: -3, reasonCode: 'COUNT_VARIANCE', actorId: 'u',
    });
    expect(getBalance('mat-1', 'loc-1').toString()).toBe('9');
  });

  it('issue reduces balance and refuses to over-issue', async () => {
    await InventoryService.adjust({
      materialId: 'mat-1', locationId: 'loc-1', quantity: 5, reasonCode: 'COUNT_VARIANCE', actorId: 'u',
    });
    await issueOne({
      materialId: 'mat-1', locationId: 'loc-1', quantity: 3, actorId: 'u',
    });
    expect(getBalance('mat-1', 'loc-1').toString()).toBe('2');
    await expect(
      issueOne({ materialId: 'mat-1', locationId: 'loc-1', quantity: 100, actorId: 'u' }),
    ).rejects.toThrow(/available/);
  });

  it('refuses to issue a tool: tools are checked out', async () => {
    await InventoryService.adjust({ materialId: 'tool-1', locationId: 'loc-1', quantity: 2, reasonCode: 'COUNT_VARIANCE', actorId: 'u' });
    await expect(issueOne({ materialId: 'tool-1', locationId: 'loc-1', quantity: 1, actorId: 'u' })).rejects.toThrow(/is a tool: check it out on the Tools page/);
  });

  it('transfer moves stock atomically: out & in both land, paired together', async () => {
    await InventoryService.adjust({
      materialId: 'mat-1', locationId: 'loc-1', quantity: 10, reasonCode: 'COUNT_VARIANCE', actorId: 'u',
    });
    await InventoryService.transfer({
      materialId: 'mat-1',
      fromLocationId: 'loc-1',
      toLocationId: 'loc-2',
      quantity: 4,
      actorId: 'u',
    });
    expect(getBalance('mat-1', 'loc-1').toString()).toBe('6');
    expect(getBalance('mat-1', 'loc-2').toString()).toBe('4');

    const out = trxRows.find((r) => r.type === 'TRANSFER_OUT');
    const inn = trxRows.find((r) => r.type === 'TRANSFER_IN');
    expect(out).toBeDefined();
    expect(inn).toBeDefined();
    expect(out!.pairedWithId).toBe(inn!.id);
    expect(inn!.pairedWithId).toBe(out!.id);
  });

  it('transfer refuses to over-transfer', async () => {
    await InventoryService.adjust({
      materialId: 'mat-1', locationId: 'loc-1', quantity: 3, reasonCode: 'COUNT_VARIANCE', actorId: 'u',
    });
    await expect(
      InventoryService.transfer({
        materialId: 'mat-1', fromLocationId: 'loc-1', toLocationId: 'loc-2', quantity: 10, actorId: 'u',
      }),
    ).rejects.toThrow(/available/);
  });

  it('transfer refuses same source and destination', async () => {
    await expect(
      InventoryService.transfer({
        materialId: 'mat-1', fromLocationId: 'loc-1', toLocationId: 'loc-1', quantity: 1, actorId: 'u',
      }),
    ).rejects.toThrow(/differ/);
  });

  it('rejects zero-quantity issues and adjustments', async () => {
    await expect(
      issueOne({ materialId: 'mat-1', locationId: 'loc-1', quantity: 0, actorId: 'u' }),
    ).rejects.toThrow();
    await expect(
      InventoryService.adjust({ materialId: 'mat-1', locationId: 'loc-1', quantity: 0, reasonCode: 'OTHER', actorId: 'u' }),
    ).rejects.toThrow();
  });

  describe('who was responsible for a write-off', () => {
    const writeOff = (extra: Partial<Parameters<typeof InventoryService.adjust>[0]>) => InventoryService.adjust({
      materialId: 'mat-1', locationId: 'loc-1', quantity: -1, reasonCode: 'DAMAGE', actorId: 'u', ...extra,
    });

    beforeEach(async () => {
      await InventoryService.adjust({ materialId: 'mat-1', locationId: 'loc-1', quantity: 10, reasonCode: 'COUNT_VARIANCE', actorId: 'u' });
    });

    it('records who was responsible on damage, loss and scrap', async () => {
      for (const reasonCode of ['DAMAGE', 'LOSS', 'SCRAP'] as const) {
        await writeOff({ reasonCode, reasonNote: 'Dropped off the bench', recipientId: 'user-3' });
      }
      expect(trxRows.slice(1).map((r) => r.recipientId)).toEqual(['user-3', 'user-3', 'user-3']);
      expect(getBalance('mat-1', 'loc-1').toString()).toBe('7');
    });

    it('records nobody when nobody is known, with or without a note', async () => {
      await writeOff({ reasonCode: 'LOSS', recipientId: null });
      await writeOff({ reasonCode: 'SCRAP' });
      expect(trxRows.slice(1).map((r) => r.recipientId)).toEqual([null, null]);
    });

    it('needs a note saying what happened when someone is named', async () => {
      await expect(writeOff({ recipientId: 'user-3' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      await expect(writeOff({ recipientId: 'user-3', reasonNote: '   ' })).rejects.toThrow(/Say what happened/);
      expect(trxRows).toHaveLength(1);
    });

    it.each(['COUNT_VARIANCE', 'OTHER'] as const)('refuses a responsible person on %s', async (reasonCode) => {
      await expect(writeOff({ reasonCode, reasonNote: 'x', recipientId: 'user-3' })).rejects.toThrow(/Only damage, loss or scrap/);
      expect(trxRows).toHaveLength(1);
    });

    it('refuses an inactive or unknown recipient', async () => {
      await expect(writeOff({ reasonNote: 'x', recipientId: 'rcp-inactive' })).rejects.toThrow(/inactive/);
      await expect(writeOff({ reasonNote: 'x', recipientId: 'rcp-missing' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(trxRows).toHaveLength(1);
    });
  });

  // ── No negative stock ────────────────────────────────────────────────
  // A fixed rule, not a setting. A leftover row from the retired
  // inventory.enableNegativeStockPrevention setting must not switch it off.
  describe('no negative stock', () => {
    beforeEach(() => {
      setMockSetting('inventory.enableNegativeStockPrevention', false);
    });

    it('refuses an issue larger than the balance', async () => {
      await InventoryService.adjust({
        materialId: 'mat-1', locationId: 'loc-1', quantity: 2, reasonCode: 'COUNT_VARIANCE', actorId: 'u',
      });
      await expect(
        issueOne({ materialId: 'mat-1', locationId: 'loc-1', quantity: 5, actorId: 'u' }),
      ).rejects.toThrow(/only 2 available/);
      expect(getBalance('mat-1', 'loc-1').toString()).toBe('2');
    });

    it('refuses a negative adjustment larger than the balance', async () => {
      await InventoryService.adjust({
        materialId: 'mat-1', locationId: 'loc-1', quantity: 2, reasonCode: 'COUNT_VARIANCE', actorId: 'u',
      });
      await expect(
        InventoryService.adjust({ materialId: 'mat-1', locationId: 'loc-1', quantity: -3, reasonCode: 'LOSS', actorId: 'u' }),
      ).rejects.toThrow(/only 2 available/);
      expect(trxRows).toHaveLength(1);
    });

    it.each(['issue', 'adjust'] as const)('%s enforces fractional stock boundaries with the retired toggle disabled', async (operation) => {
      await InventoryService.adjust({
        materialId: 'mat-1', locationId: 'loc-1', quantity: '0.125', reasonCode: 'COUNT_VARIANCE', actorId: 'u',
      });
      const take = (quantity: string) => operation === 'issue'
        ? issueOne({ materialId: 'mat-1', locationId: 'loc-1', quantity, actorId: 'u' })
        : InventoryService.adjust({ materialId: 'mat-1', locationId: 'loc-1', quantity: `-${quantity}`, reasonCode: 'LOSS', actorId: 'u' });
      await expect(take('0.126')).rejects.toMatchObject({ code: 'INSUFFICIENT_BALANCE' });
      expect(trxRows).toHaveLength(1);
      expect(getBalance('mat-1', 'loc-1').toString()).toBe('0.125');
      await take('0.125');
      expect(getBalance('mat-1', 'loc-1').toString()).toBe('0');
      await expect(take('0.001')).rejects.toMatchObject({ code: 'INSUFFICIENT_BALANCE' });
      expect(trxRows).toHaveLength(2);
    });

    it('allows taking the balance to exactly zero', async () => {
      await InventoryService.adjust({
        materialId: 'mat-1', locationId: 'loc-1', quantity: 2, reasonCode: 'COUNT_VARIANCE', actorId: 'u',
      });
      await issueOne({ materialId: 'mat-1', locationId: 'loc-1', quantity: 2, actorId: 'u' });
      expect(getBalance('mat-1', 'loc-1').toString()).toBe('0');
    });
  });

  // ── Issued To ─────────────────────────────────────────────────────────
  describe('issue recipient', () => {
    it('records who received the stock', async () => {
      await InventoryService.adjust({ materialId: 'mat-1', locationId: 'loc-1', quantity: 5, reasonCode: 'COUNT_VARIANCE', actorId: 'u' });
      await issueOne({ materialId: 'mat-1', locationId: 'loc-1', quantity: 2, actorId: 'u', recipientId: 'user-3' });
      expect(trxRows.at(-1)).toMatchObject({ type: 'ISSUE', recipientId: 'user-3' });
    });

    it('refuses an unknown recipient', async () => {
      await InventoryService.adjust({ materialId: 'mat-1', locationId: 'loc-1', quantity: 5, reasonCode: 'COUNT_VARIANCE', actorId: 'u' });
      await expect(
        issueOne({ materialId: 'mat-1', locationId: 'loc-1', quantity: 2, actorId: 'u', recipientId: 'nobody' }),
      ).rejects.toThrow(/Recipient not found/);
      expect(trxRows).toHaveLength(1);
    });

    it('refuses an inactive recipient', async () => {
      await InventoryService.adjust({ materialId: 'mat-1', locationId: 'loc-1', quantity: 5, reasonCode: 'COUNT_VARIANCE', actorId: 'u' });
      await expect(
        issueOne({ materialId: 'mat-1', locationId: 'loc-1', quantity: 2, actorId: 'u', recipientId: 'rcp-inactive' }),
      ).rejects.toThrow(/inactive/);
    });
  });

  // ── Issuing several items at once ─────────────────────────────────────
  describe('issue with several lines', () => {
    async function stock(qty: number, locationId = 'loc-1', heldForProject?: string) {
      await InventoryService.adjust({ materialId: 'mat-1', locationId, quantity: qty, reasonCode: 'COUNT_VARIANCE', actorId: 'u', heldForProject });
    }

    it('books every line for one recipient and project', async () => {
      await stock(10, 'loc-1', 'AFRI-1325');
      await stock(4, 'loc-2', 'AFRI-1325');
      const { transactionIds } = await InventoryService.issue({
        recipientId: 'user-3', projectNumber: 'AFRI-1325', actorId: 'u', approvedRequestId: 'req-test',
        lines: [
          { materialId: 'mat-1', locationId: 'loc-1', quantity: 3, heldForProject: 'AFRI-1325' },
          { materialId: 'mat-1', locationId: 'loc-2', quantity: 4, heldForProject: 'AFRI-1325' },
        ],
      });
      expect(transactionIds).toHaveLength(2);
      expect(getBalance('mat-1', 'loc-1', 'AFRI-1325').toString()).toBe('7');
      expect(getBalance('mat-1', 'loc-2', 'AFRI-1325').toString()).toBe('0');
      for (const id of transactionIds) {
        expect(trxRows.find((r) => r.id === id)).toMatchObject({ type: 'ISSUE', recipientId: 'user-3', projectNumber: 'AFRI-1325' });
      }
    });

    it('gives every line of one issue the same slip id and time, and the next issue its own', async () => {
      await stock(10);
      await stock(4, 'loc-2');
      const first = await InventoryService.issue({
        recipientId: 'user-3', actorId: 'u',
        lines: [{ materialId: 'mat-1', locationId: 'loc-1', quantity: 1 }, { materialId: 'mat-1', locationId: 'loc-2', quantity: 1 }],
      });
      const second = await InventoryService.issue({ recipientId: 'user-3', actorId: 'u', lines: [{ materialId: 'mat-1', locationId: 'loc-1', quantity: 1 }] });
      const [a, b] = first.transactionIds.map((id) => trxRows.find((r) => r.id === id) as TxRow & { issueId?: string });
      expect(a!.issueId).toBeTruthy();
      expect(b!.issueId).toBe(a!.issueId);
      expect(b!.postedAt).toEqual(a!.postedAt);
      expect((trxRows.find((r) => r.id === second.transactionIds[0]) as TxRow & { issueId?: string }).issueId).not.toBe(a!.issueId);
    });

    it('checks two lines for the same item as one total, and books nothing if it is short', async () => {
      await stock(5);
      await expect(InventoryService.issue({
        recipientId: 'user-3', actorId: 'u',
        lines: [
          { materialId: 'mat-1', locationId: 'loc-1', quantity: 3 },
          { materialId: 'mat-1', locationId: 'loc-1', quantity: 3 },
        ],
      })).rejects.toThrow(/Cannot issue 6 .*only 5 available/);
      expect(trxRows).toHaveLength(1);
      expect(getBalance('mat-1', 'loc-1').toString()).toBe('5');
    });

    it('refuses project material that has no project yet, booking nothing', async () => {
      await InventoryService.adjust({ materialId: 'prj-1', locationId: 'loc-1', quantity: 4, reasonCode: 'COUNT_VARIANCE', actorId: 'u' });
      const before = trxRows.length;
      await expect(InventoryService.issue({ recipientId: 'user-3', actorId: 'u', lines: [{ materialId: 'prj-1', locationId: 'loc-1', quantity: 1 }] }))
        .rejects.toThrow(/PRJ-1 has no project, so it isn't issued. Move it to Stores/);
      expect(trxRows).toHaveLength(before);
    });

    it('requires a recipient and at least one line', async () => {
      await expect(InventoryService.issue({ recipientId: '', actorId: 'u', lines: [{ materialId: 'mat-1', locationId: 'loc-1', quantity: 1 }] }))
        .rejects.toThrow(/Choose who the stock is issued to/);
      await expect(InventoryService.issue({ recipientId: 'user-3', actorId: 'u', lines: [] }))
        .rejects.toThrow(/at least one item/);
    });

    it('refuses an unknown or inactive project', async () => {
      await stock(5);
      await expect(issueOne({ materialId: 'mat-1', locationId: 'loc-1', quantity: 1, actorId: 'u', projectNumber: 'NOPE' }))
        .rejects.toThrow(/Project not found/);
      await expect(issueOne({ materialId: 'mat-1', locationId: 'loc-1', quantity: 1, actorId: 'u', projectNumber: 'OLD-1' }))
        .rejects.toThrow(/Project is inactive/);
      expect(trxRows).toHaveLength(1);
    });

    it('refuses a completed or cancelled project', async () => {
      await stock(5);
      await expect(issueOne({ materialId: 'mat-1', locationId: 'loc-1', quantity: 1, actorId: 'u', projectNumber: 'DONE-1' }))
        .rejects.toThrow(/Project DONE-1 is completed, so no more stock is issued to it/);
      await expect(issueOne({ materialId: 'mat-1', locationId: 'loc-1', quantity: 1, actorId: 'u', projectNumber: 'CXL-1' }))
        .rejects.toThrow(/Project CXL-1 is cancelled/);
      expect(trxRows).toHaveLength(1);
    });
  });

  // ── Project material goes only to its own project, on approval (ADR-043) ──
  describe('issuing project material', () => {
    beforeEach(async () => {
      for (const materialId of ['pipe-1325', 'mat-1']) {
        await InventoryService.adjust({ materialId, locationId: 'loc-1', quantity: 5, reasonCode: 'COUNT_VARIANCE', actorId: 'u', heldForProject: 'AFRI-1325' });
      }
      await InventoryService.adjust({ materialId: 'mat-1', locationId: 'loc-1', quantity: 5, reasonCode: 'COUNT_VARIANCE', actorId: 'u' });
    });

    it('issues the stock held for the project, a Stores item\'s too, to that project', async () => {
      const { transactionIds } = await InventoryService.issue({
        recipientId: 'user-3', projectNumber: 'AFRI-1325', actorId: 'u', approvedRequestId: 'req-test',
        lines: [{ materialId: 'pipe-1325', locationId: 'loc-1', quantity: 2, heldForProject: 'AFRI-1325' }, { materialId: 'mat-1', locationId: 'loc-1', quantity: 1, heldForProject: 'AFRI-1325' }],
      });
      expect(transactionIds).toHaveLength(2);
      expect(getBalance('pipe-1325', 'loc-1', 'AFRI-1325').toString()).toBe('3');
      expect(getBalance('mat-1', 'loc-1', 'AFRI-1325').toString()).toBe('4');
      expect(getBalance('mat-1', 'loc-1').toString()).toBe('5');
    });

    it('refuses a project issue that comes to the counter instead of through approval, booking nothing', async () => {
      const before = trxRows.length;
      await expect(InventoryService.issue({
        recipientId: 'user-3', projectNumber: 'AFRI-1325', actorId: 'u',
        lines: [{ materialId: 'pipe-1325', locationId: 'loc-1', quantity: 1, heldForProject: 'AFRI-1325' }],
      })).rejects.toThrow(/Project material is issued on the Workshop Manager's approval/);
      expect(trxRows).toHaveLength(before);
    });

    it('refuses Stores stock on a project issue, and a project\'s stock on another project\'s or on none', async () => {
      const before = trxRows.length;
      await expect(InventoryService.issue({
        recipientId: 'user-3', projectNumber: 'AFRI-1325', actorId: 'u', approvedRequestId: 'req-test',
        lines: [{ materialId: 'mat-1', locationId: 'loc-1', quantity: 1 }],
      })).rejects.toThrow(/MAT-1 here is Stores stock, which isn't issued to a project/);
      await expect(InventoryService.issue({
        recipientId: 'user-3', projectNumber: 'P-42', actorId: 'u', approvedRequestId: 'req-test',
        lines: [{ materialId: 'pipe-1325', locationId: 'loc-1', quantity: 1, heldForProject: 'AFRI-1325' }],
      })).rejects.toThrow(/PIPE-1325 at this location is held for project AFRI-1325, so it can't be issued to project P-42/);
      await expect(InventoryService.issue({
        recipientId: 'user-3', actorId: 'u',
        lines: [{ materialId: 'pipe-1325', locationId: 'loc-1', quantity: 1, heldForProject: 'AFRI-1325' }],
      })).rejects.toThrow(/held for project AFRI-1325: it is issued to that project, on the Workshop Manager's approval/);
      expect(trxRows).toHaveLength(before);
    });

    it('refuses a project\'s leftover from Stores stock, with its project or without', async () => {
      await InventoryService.adjust({ materialId: 'pipe-42', locationId: 'loc-1', quantity: 5, reasonCode: 'COUNT_VARIANCE', actorId: 'u' });
      await expect(issueOne({ materialId: 'pipe-42', locationId: 'loc-1', quantity: 1, actorId: 'u' }))
        .rejects.toThrow(/PIPE-42 is a leftover of project P-42 .* Move it to Stores from Project leftovers/);
      await expect(InventoryService.issue({
        recipientId: 'user-3', projectNumber: 'P-42', actorId: 'u', approvedRequestId: 'req-test',
        lines: [{ materialId: 'pipe-42', locationId: 'loc-1', quantity: 1 }],
      })).rejects.toThrow(/PIPE-42 here is Stores stock, which isn't issued to a project/);
    });

    it('still takes a return once the project is completed', async () => {
      const { transactionId } = await issueOne({ materialId: 'pipe-1325', locationId: 'loc-1', quantity: 2, actorId: 'u', projectNumber: 'AFRI-1325' });
      const project = projects.get('AFRI-1325')!;
      project.status = 'COMPLETED';
      try {
        await InventoryService.returnToStock({ issueTransactionId: transactionId, quantity: 1, actorId: 'u' });
        expect(getBalance('pipe-1325', 'loc-1', 'AFRI-1325').toString()).toBe('4');
      } finally {
        delete project.status;
      }
    });
  });

  // ── Returns ───────────────────────────────────────────────────────────
  describe('return to stock', () => {
    async function issued(qty = 10) {
      await InventoryService.adjust({ materialId: 'mat-1', locationId: 'loc-1', quantity: 20, reasonCode: 'COUNT_VARIANCE', actorId: 'u', heldForProject: 'AFRI-1325' });
      return (await issueOne({ materialId: 'mat-1', locationId: 'loc-1', quantity: qty, actorId: 'u', recipientId: 'user-3', projectNumber: 'AFRI-1325' })).transactionId;
    }

    it('posts a RETURN that points at the issue and keeps its recipient and project', async () => {
      const issueId = await issued(10);
      const result = await InventoryService.returnToStock({ issueTransactionId: issueId, quantity: 3, reason: 'Job finished early', actorId: 'storeman' });
      expect(result).toEqual({ transactionId: expect.any(String), returnedQuantity: '3', returnableQuantity: '7' });
      expect(trxRows.find((r) => r.id === result.transactionId)).toMatchObject({
        type: 'RETURN', referenceType: 'Return', referenceId: issueId, recipientId: 'user-3', projectNumber: 'AFRI-1325',
        locationId: 'loc-1', reasonNote: 'Job finished early', actorId: 'storeman',
      });
      expect(getBalance('mat-1', 'loc-1', 'AFRI-1325').toString()).toBe('13');
      expect(auditLog.at(-1)).toMatchObject({ action: 'RETURN', entityId: issueId });
    });

    it('never returns more than was issued, across several returns', async () => {
      const issueId = await issued(10);
      await InventoryService.returnToStock({ issueTransactionId: issueId, quantity: 6, actorId: 'u' });
      await expect(InventoryService.returnToStock({ issueTransactionId: issueId, quantity: 5, actorId: 'u' }))
        .rejects.toThrow(/only 4 of the 10 issued is still out/);
      const last = await InventoryService.returnToStock({ issueTransactionId: issueId, quantity: 4, actorId: 'u' });
      expect(last.returnableQuantity).toBe('0');
    });

    it('can put the stock back into a different location', async () => {
      const issueId = await issued(5);
      await InventoryService.returnToStock({ issueTransactionId: issueId, quantity: 2, locationId: 'loc-2', actorId: 'u' });
      expect(getBalance('mat-1', 'loc-2', 'AFRI-1325').toString()).toBe('2');
    });

    // Project Material Through the Store Roadmap, Phase 1: nothing issues a
    // project's own stock yet, so the issue is written as Phase 3 will post it.
    it('puts stock back as the project\'s when it was issued from stock held for the project', async () => {
      trxRows.push({
        id: 'held-issue', materialId: 'mat-1', locationId: 'loc-1', type: 'ISSUE', quantity: new Prisma.Decimal(-6),
        actorId: 'u', postedAt: new Date(), recipientId: 'user-3', projectNumber: 'AFRI-1325', heldForProject: 'AFRI-1325',
      });
      const { transactionId } = await InventoryService.returnToStock({ issueTransactionId: 'held-issue', quantity: 2, actorId: 'u' });
      expect(trxRows.find((r) => r.id === transactionId)).toMatchObject({ type: 'RETURN', heldForProject: 'AFRI-1325' });
      expect(getBalance('mat-1', 'loc-1', 'AFRI-1325').toString()).toBe('-4');
      expect(getBalance('mat-1', 'loc-1').toString()).toBe('0');
    });

    // Before ADR-043 Stores stock went on a project's issue; such an issue can still come back.
    it('puts Stores stock back as Stores stock, though it was used for a project', async () => {
      trxRows.push({
        id: 'stores-issue', materialId: 'mat-1', locationId: 'loc-1', type: 'ISSUE', quantity: new Prisma.Decimal(-10),
        actorId: 'u', postedAt: new Date(), recipientId: 'user-3', projectNumber: 'AFRI-1325', heldForProject: null,
      });
      const { transactionId } = await InventoryService.returnToStock({ issueTransactionId: 'stores-issue', quantity: 3, actorId: 'u' });
      expect(trxRows.find((r) => r.id === transactionId)).toMatchObject({ projectNumber: 'AFRI-1325', heldForProject: null });
      expect(getBalance('mat-1', 'loc-1', 'AFRI-1325').toString()).toBe('0');
    });

    it('only accepts an unreversed issue', async () => {
      const { transactionId: adjustment } = await InventoryService.adjust({ materialId: 'mat-1', locationId: 'loc-1', quantity: 5, reasonCode: 'COUNT_VARIANCE', actorId: 'u' });
      await expect(InventoryService.returnToStock({ issueTransactionId: adjustment, quantity: 1, actorId: 'u' })).rejects.toThrow(/Only an issue/);
      const issueId = (await issueOne({ materialId: 'mat-1', locationId: 'loc-1', quantity: 2, actorId: 'u' })).transactionId;
      await InventoryService.reverse({ transactionId: issueId, reason: 'Wrong item', actorId: 'u' });
      await expect(InventoryService.returnToStock({ issueTransactionId: issueId, quantity: 1, actorId: 'u' })).rejects.toThrow(/has been reversed/);
      await expect(InventoryService.returnToStock({ issueTransactionId: 'missing', quantity: 1, actorId: 'u' })).rejects.toThrow(/not found/);
    });

    it('refuses to reverse an issue with returns until the returns are reversed', async () => {
      const issueId = await issued(10);
      const { transactionId: returnId } = await InventoryService.returnToStock({ issueTransactionId: issueId, quantity: 4, actorId: 'u' });
      await expect(InventoryService.reverse({ transactionId: issueId, reason: 'Wrong recipient', actorId: 'u' }))
        .rejects.toThrow(/Reverse the returns first/);

      await InventoryService.reverse({ transactionId: returnId, reason: 'Return booked twice', actorId: 'u' });
      await InventoryService.reverse({ transactionId: issueId, reason: 'Wrong recipient', actorId: 'u' });
      expect(getBalance('mat-1', 'loc-1', 'AFRI-1325').toString()).toBe('20');
    });

    it('leaves out what was marked used up or broken, which is no longer out', async () => {
      const issueId = await issued(10);
      outcomes.push(
        { id: 'o-1', issueTransactionId: issueId, outcome: 'USED_UP', quantity: new Prisma.Decimal(5), withdrawsId: null },
        { id: 'o-2', issueTransactionId: issueId, outcome: 'BROKEN', quantity: new Prisma.Decimal(2), withdrawsId: null },
        // Withdrawn, so it counts for nothing.
        { id: 'o-3', issueTransactionId: issueId, outcome: 'USED_UP', quantity: new Prisma.Decimal(3), withdrawsId: null },
        { id: 'o-4', issueTransactionId: issueId, outcome: 'USED_UP', quantity: new Prisma.Decimal(3), withdrawsId: 'o-3' },
      );
      await expect(InventoryService.returnToStock({ issueTransactionId: issueId, quantity: 4, actorId: 'u' }))
        .rejects.toThrow(/only 3 of the 10 issued is still out/);
      const result = await InventoryService.returnToStock({ issueTransactionId: issueId, quantity: 2, actorId: 'u' });
      expect(result).toMatchObject({ returnedQuantity: '2', returnableQuantity: '1' });
    });

    it('refuses to reverse an issue marked used up or broken until those are withdrawn', async () => {
      const issueId = await issued(10);
      outcomes.push({ id: 'o-1', issueTransactionId: issueId, outcome: 'BROKEN', quantity: new Prisma.Decimal(1), withdrawsId: null });
      await expect(InventoryService.reverse({ transactionId: issueId, reason: 'Wrong recipient', actorId: 'u' }))
        .rejects.toThrow(/marked used up or broken. Withdraw those first/);

      outcomes.push({ id: 'o-2', issueTransactionId: issueId, outcome: 'BROKEN', quantity: new Prisma.Decimal(1), withdrawsId: 'o-1' });
      await InventoryService.reverse({ transactionId: issueId, reason: 'Wrong recipient', actorId: 'u' });
      expect(getBalance('mat-1', 'loc-1', 'AFRI-1325').toString()).toBe('20');
    });
  });

  // ── Several returns at once ───────────────────────────────────────────
  // All-or-nothing is the database transaction's job; this fake does not roll
  // back, so integration/returns.real-http.test.ts covers it.
  describe('return many', () => {
    async function twoIssues() {
      await InventoryService.adjust({ materialId: 'mat-1', locationId: 'loc-1', quantity: 10, reasonCode: 'COUNT_VARIANCE', actorId: 'u' });
      await InventoryService.adjust({ materialId: 'mat-1', locationId: 'loc-1', quantity: 10, reasonCode: 'COUNT_VARIANCE', actorId: 'u', heldForProject: 'AFRI-1325' });
      const a = (await issueOne({ materialId: 'mat-1', locationId: 'loc-1', quantity: 10, actorId: 'u', projectNumber: 'AFRI-1325' })).transactionId;
      const b = (await issueOne({ materialId: 'mat-1', locationId: 'loc-1', quantity: 4, actorId: 'u' })).transactionId;
      return { a, b };
    }

    it('books a RETURN against each line\'s own issue, with one note and one time', async () => {
      const { a, b } = await twoIssues();
      const { transactionIds } = await InventoryService.returnMany({
        lines: [{ issueTransactionId: a, quantity: 3 }, { issueTransactionId: b, quantity: 1, locationId: 'loc-2' }],
        reason: ' Job finished early ', actorId: 'storeman',
      });
      expect(transactionIds).toHaveLength(2);
      const [ra, rb] = transactionIds.map((id) => trxRows.find((r) => r.id === id)!);
      expect(ra).toMatchObject({ type: 'RETURN', referenceId: a, projectNumber: 'AFRI-1325', locationId: 'loc-1', reasonNote: 'Job finished early' });
      expect(rb).toMatchObject({ type: 'RETURN', referenceId: b, projectNumber: null, locationId: 'loc-2', reasonNote: 'Job finished early' });
      expect(ra!.postedAt).toEqual(rb!.postedAt);
      expect(getBalance('mat-1', 'loc-1').toString()).toBe('6');
      expect(getBalance('mat-1', 'loc-1', 'AFRI-1325').toString()).toBe('3');
      expect(getBalance('mat-1', 'loc-2').toString()).toBe('1');
    });

    it('counts two lines for the same issue together', async () => {
      const { b } = await twoIssues();
      await expect(InventoryService.returnMany({
        lines: [{ issueTransactionId: b, quantity: 3 }, { issueTransactionId: b, quantity: 2 }], actorId: 'u',
      })).rejects.toThrow(/Cannot return 2 × SKU: only 1 of the 4 issued is still out/);
    });

    // Two slips over the same items in opposite order would each hold one lock
    // and wait for the other's; locking every line's stock first, sorted, as an
    // issue does, means they queue instead.
    it('locks every line\'s stock before booking any, in sorted order', async () => {
      for (const m of ['mat-1', 'mat-2']) await InventoryService.adjust({ materialId: m, locationId: 'loc-1', quantity: 5, reasonCode: 'COUNT_VARIANCE', actorId: 'u' });
      const one = (await issueOne({ materialId: 'mat-1', locationId: 'loc-1', quantity: 2, actorId: 'u' })).transactionId;
      const two = (await issueOne({ materialId: 'mat-2', locationId: 'loc-1', quantity: 2, actorId: 'u' })).transactionId;
      rowLocks.length = 0;
      await InventoryService.returnMany({ lines: [{ issueTransactionId: two, quantity: 1 }, { issueTransactionId: one, quantity: 1 }], actorId: 'u' });
      const balanceLocks = rowLocks.filter((l) => String(l.values[0]).startsWith('afrinov:inventory-balance:')).map((l) => l.values[0]);
      expect(balanceLocks.slice(0, 2)).toEqual(['afrinov:inventory-balance:mat-1:loc-1:', 'afrinov:inventory-balance:mat-2:loc-1:']);
    });

    it('refuses an empty return or a line with nothing coming back before booking anything', async () => {
      const { a } = await twoIssues();
      const before = trxRows.length;
      await expect(InventoryService.returnMany({ lines: [], actorId: 'u' })).rejects.toThrow(/at least one item/);
      await expect(InventoryService.returnMany({ lines: [{ issueTransactionId: a, quantity: 1 }, { issueTransactionId: a, quantity: 0 }], actorId: 'u' }))
        .rejects.toThrow(/needs something coming back/);
      await expect(InventoryService.returnMany({ lines: [{ issueTransactionId: a, quantity: 2, usedUp: -1 }], actorId: 'u' }))
        .rejects.toThrow(/cannot be negative/);
      expect(trxRows).toHaveLength(before);
    });

    // ADR-026: the counter takes everything that comes back in one booking.
    describe('used up and broken at the counter', () => {
      async function discIssue(quantity = 10) {
        await InventoryService.adjust({ materialId: 'disc-1', locationId: 'loc-1', quantity: 30, reasonCode: 'COUNT_VARIANCE', actorId: 'u' });
        return (await issueOne({ materialId: 'disc-1', locationId: 'loc-1', quantity, actorId: 'u' })).transactionId;
      }

      it('puts some back on the shelf and marks the rest used up and broken, moving stock only for the return', async () => {
        const id = await discIssue();
        const { transactionIds, outcomeIds } = await InventoryService.returnMany({
          lines: [{ issueTransactionId: id, quantity: 2, usedUp: 6, broken: 1 }], reason: 'Disc shattered on the grinder', actorId: 'storeman',
        });
        expect(transactionIds).toHaveLength(1);
        expect(trxRows.find((r) => r.id === transactionIds[0])).toMatchObject({ type: 'RETURN', quantity: new Prisma.Decimal(2), referenceId: id });
        expect(outcomeIds).toHaveLength(2);
        expect(outcomes.map((o) => [o.outcome, o.quantity.toString()])).toEqual([['USED_UP', '6'], ['BROKEN', '1']]);
        // 30 − 10 issued + 2 back; used up and broken left the shelf at the issue.
        expect(getBalance('disc-1', 'loc-1').toString()).toBe('22');
        expect(auditLog.filter((a) => a.action === 'CONSUMABLE_OUTCOME')).toHaveLength(2);
        expect(auditLog.filter((a) => a.action === 'CONSUMABLE_OUTCOME').map((a) => (a.after as { note: string }).note)).toEqual(['Disc shattered on the grinder', 'Disc shattered on the grinder']);
      });

      it('books a line that is only used up, with no RETURN and no stock change', async () => {
        const id = await discIssue();
        const { transactionIds, outcomeIds } = await InventoryService.returnMany({ lines: [{ issueTransactionId: id, usedUp: 10 }], actorId: 'u' });
        expect(transactionIds).toEqual([]);
        expect(outcomeIds).toHaveLength(1);
        expect(trxRows.filter((r) => r.type === 'RETURN')).toHaveLength(0);
        expect(getBalance('disc-1', 'loc-1').toString()).toBe('20');
      });

      it('checks the three together against what is still out', async () => {
        const id = await discIssue();
        await expect(InventoryService.returnMany({ lines: [{ issueTransactionId: id, quantity: 4, usedUp: 6, broken: 1 }], actorId: 'u' }))
          .rejects.toThrow(/Cannot take back 11 × SKU: only 10 of the 10 issued is still out/);
        // What was marked before counts too.
        await InventoryService.returnMany({ lines: [{ issueTransactionId: id, usedUp: 7 }], actorId: 'u' });
        await expect(InventoryService.returnMany({ lines: [{ issueTransactionId: id, quantity: 4 }], actorId: 'u' }))
          .rejects.toThrow(/Cannot return 4 × SKU: only 3 of the 10 issued is still out/);
      });

      it('refuses a quantity finer than the four decimal places it is stored with, on any of the three', async () => {
        const id = await discIssue();
        for (const line of [{ quantity: 0.00001 }, { usedUp: 0.00001 }, { quantity: 1, broken: 0.00005 }]) {
          await expect(InventoryService.returnMany({ lines: [{ issueTransactionId: id, ...line }], actorId: 'u' }))
            .rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: 'Quantities can have at most 4 decimal places' });
        }
        expect(outcomes).toHaveLength(0);
        expect(trxRows.filter((r) => r.type === 'RETURN')).toHaveLength(0);
      });

      it('refuses used up or broken on an item that does not track use', async () => {
        const { a } = await twoIssues();
        await expect(InventoryService.returnMany({ lines: [{ issueTransactionId: a, quantity: 1, broken: 1 }], actorId: 'u' }))
          .rejects.toMatchObject({ code: 'INVALID_STATE', message: expect.stringMatching(/does not track use after issue/) });
        expect(outcomes).toHaveLength(0);
      });
    });
  });

  // ── Reversal ──────────────────────────────────────────────────────────
  describe('reverse', () => {
    afterEach(() => vi.restoreAllMocks());

    it.each(['outTransactionId', 'inTransactionId'] as const)(
      'checks destination stock before writing either leg when reversing %s', async (selectedLeg) => {
        await InventoryService.adjust({
          materialId: 'mat-1', locationId: 'loc-1', quantity: 10, reasonCode: 'COUNT_VARIANCE', actorId: 'u',
        });
        const transfer = await InventoryService.transfer({
          materialId: 'mat-1', fromLocationId: 'loc-1', toLocationId: 'loc-2', quantity: 6, actorId: 'u',
        });
        await issueOne({ materialId: 'mat-1', locationId: 'loc-2', quantity: 1, actorId: 'u' });
        const rowsBefore = trxRows.map((row) => ({ ...row }));
        const auditBefore = [...auditLog];

        await expect(InventoryService.reverse({
          transactionId: transfer[selectedLeg], reason: 'Wrong destination', actorId: 'user-2',
        })).rejects.toMatchObject({
          code: 'INSUFFICIENT_BALANCE',
          details: { materialId: 'mat-1', locationId: 'loc-2', requested: '6', available: '5' },
        });

        expect(trxRows).toEqual(rowsBefore);
        expect(auditLog).toEqual(auditBefore);
        expect(getBalance('mat-1', 'loc-1').toString()).toBe('4');
        expect(getBalance('mat-1', 'loc-2').toString()).toBe('5');
      },
    );

    it('rejects a transfer with a missing partner before recording a reversal', async () => {
      trxRows.push({
        id: 'out', materialId: 'mat-1', locationId: 'loc-1', type: 'TRANSFER_OUT',
        quantity: new Prisma.Decimal(-2), actorId: 'u', postedAt: new Date(), pairedWithId: 'missing',
      });
      await expect(InventoryService.reverse({
        transactionId: 'out', reason: 'Wrong destination', actorId: 'user-2',
      })).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(trxRows).toHaveLength(1);
      expect(auditLog).toEqual([]);
    });

    it('rejects a transfer when only its partner has already been reversed', async () => {
      await InventoryService.adjust({
        materialId: 'mat-1', locationId: 'loc-1', quantity: 10, reasonCode: 'COUNT_VARIANCE', actorId: 'u',
      });
      const { outTransactionId, inTransactionId } = await InventoryService.transfer({
        materialId: 'mat-1', fromLocationId: 'loc-1', toLocationId: 'loc-2', quantity: 6, actorId: 'u',
      });
      trxRows.push({
        ...trxRows.find((row) => row.id === inTransactionId)!,
        id: 'existing-reversal', reversesId: inTransactionId, quantity: new Prisma.Decimal(-6),
      });
      const rowsBefore = trxRows.map((row) => ({ ...row }));
      const auditBefore = [...auditLog];
      await expect(InventoryService.reverse({
        transactionId: outTransactionId, reason: 'Wrong destination', actorId: 'user-2',
      })).rejects.toMatchObject({ code: 'CONFLICT' });
      expect(trxRows).toEqual(rowsBefore);
      expect(auditLog).toEqual(auditBefore);
    });

    it('preserves issue metadata and records a trimmed reason in the ledger and audit', async () => {
      await InventoryService.adjust({
        materialId: 'mat-1', locationId: 'loc-1', quantity: '0.125', reasonCode: 'COUNT_VARIANCE', actorId: 'user-1', heldForProject: 'P-42',
      });
      const { transactionId } = await issueOne({
        materialId: 'mat-1', locationId: 'loc-1', quantity: '0.125', actorId: 'user-1',
        recipientId: 'user-3', projectNumber: 'P-42',
      });
      const original = { ...trxRows.find((row) => row.id === transactionId)! };
      const { reversalIds } = await InventoryService.reverse({
        transactionId, reason: '  Wrong project  ', actorId: 'user-2',
      });
      expect(reversalIds).toHaveLength(1);
      expect(trxRows.find((row) => row.id === reversalIds[0])).toMatchObject({
        type: 'ISSUE', materialId: 'mat-1', locationId: 'loc-1', actorId: 'user-2',
        recipientId: 'user-3', projectNumber: 'P-42', reasonNote: 'Wrong project', reversesId: transactionId,
      });
      expect(getBalance('mat-1', 'loc-1', 'P-42').toString()).toBe('0.125');
      expect(trxRows.find((row) => row.id === transactionId)).toEqual(original);
      expect(auditLog.at(-1)).toMatchObject({
        action: 'REVERSE', entityType: 'InventoryTransaction', entityId: transactionId,
        actorId: 'user-2', after: { reversalIds, reason: 'Wrong project' },
      });
    });

    it.each(['P2002', 'P2028'])( 'handles database error %s without writing a reversal', async (code) => {
      const { transactionId } = await InventoryService.adjust({
        materialId: 'mat-1', locationId: 'loc-1', quantity: 2, reasonCode: 'COUNT_VARIANCE', actorId: 'u',
      });
      const failure = new Prisma.PrismaClientKnownRequestError('Database failure', { code, clientVersion: '5.22.0' });
      vi.spyOn(fakeTx.inventoryTransaction, 'create').mockRejectedValueOnce(failure);
      const auditBefore = [...auditLog];
      const result = InventoryService.reverse({ transactionId, reason: 'Duplicate count', actorId: 'user-2' });
      if (code === 'P2002') {
        await expect(result).rejects.toMatchObject({ code: 'CONFLICT', statusCode: 409 });
      } else {
        await expect(result).rejects.toBe(failure);
      }
      expect(trxRows).toHaveLength(1);
      expect(getBalance('mat-1', 'loc-1').toString()).toBe('2');
      expect(auditLog).toEqual(auditBefore);
    });

    it('posts an opposite entry of the same type and restores the balance', async () => {
      await InventoryService.adjust({
        materialId: 'mat-1', locationId: 'loc-1', quantity: 10, reasonCode: 'COUNT_VARIANCE', actorId: 'user-1', heldForProject: 'AFRI-1325',
      });
      const { transactionId } = await issueOne({
        materialId: 'mat-1', locationId: 'loc-1', quantity: 4, actorId: 'user-1', projectNumber: 'AFRI-1325',
      });

      const { reversalIds } = await InventoryService.reverse({ transactionId, reason: 'Wrong item scanned', actorId: 'user-2' });

      expect(getBalance('mat-1', 'loc-1', 'AFRI-1325').toString()).toBe('10');
      const reversal = trxRows.find((r) => r.id === reversalIds[0])!;
      expect(reversal).toMatchObject({
        type: 'ISSUE',
        reversesId: transactionId,
        actorId: 'user-2',
        reasonNote: 'Wrong item scanned',
        projectNumber: 'AFRI-1325',
      });
      expect(reversal.quantity.toString()).toBe('4');
      expect(auditLog.at(-1)).toMatchObject({ action: 'REVERSE', entityId: transactionId, actorId: 'user-2' });
    });

    it('never changes the original transaction', async () => {
      const { transactionId } = await InventoryService.adjust({
        materialId: 'mat-1', locationId: 'loc-1', quantity: 10, reasonCode: 'COUNT_VARIANCE', actorId: 'user-1',
      });
      const before = { ...trxRows.find((r) => r.id === transactionId)! };
      await InventoryService.reverse({ transactionId, reason: 'Counted twice', actorId: 'user-2' });
      expect(trxRows.find((r) => r.id === transactionId)).toEqual(before);
    });

    it.each(['outTransactionId', 'inTransactionId'] as const)('reverses both transfer legs starting from %s', async (selectedLeg) => {
      await InventoryService.adjust({
        materialId: 'mat-1', locationId: 'loc-1', quantity: 10, reasonCode: 'COUNT_VARIANCE', actorId: 'u',
      });
      const transfer = await InventoryService.transfer({
        materialId: 'mat-1', fromLocationId: 'loc-1', toLocationId: 'loc-2', quantity: 6, actorId: 'u',
      });

      const { reversalIds } = await InventoryService.reverse({ transactionId: transfer[selectedLeg], reason: 'Wrong rack', actorId: 'u' });

      expect(reversalIds).toHaveLength(2);
      expect(getBalance('mat-1', 'loc-1').toString()).toBe('10');
      expect(getBalance('mat-1', 'loc-2').toString()).toBe('0');
      const [out, inn] = reversalIds.map((id) => trxRows.find((r) => r.id === id)!);
      expect(out!.type).toBe('TRANSFER_OUT');
      expect(inn!.type).toBe('TRANSFER_IN');
      expect(out!.pairedWithId).toBe(inn!.id);
      expect(inn!.pairedWithId).toBe(out!.id);
      expect(out!.reversesId).toBe(transfer.outTransactionId);
      expect(inn!.reversesId).toBe(transfer.inTransactionId);
      expect(out!.quantity.toString()).toBe('6');
      expect(inn!.quantity.toString()).toBe('-6');
    });

    it('refuses to reverse a movement twice', async () => {
      const { transactionId } = await InventoryService.adjust({
        materialId: 'mat-1', locationId: 'loc-1', quantity: 10, reasonCode: 'COUNT_VARIANCE', actorId: 'u',
      });
      await InventoryService.reverse({ transactionId, reason: 'Counted twice', actorId: 'u' });
      await expect(
        InventoryService.reverse({ transactionId, reason: 'Again', actorId: 'u' }),
      ).rejects.toThrow(/already been reversed/);
    });

    it('refuses to reverse a reversal', async () => {
      const { transactionId } = await InventoryService.adjust({
        materialId: 'mat-1', locationId: 'loc-1', quantity: 10, reasonCode: 'COUNT_VARIANCE', actorId: 'u',
      });
      const { reversalIds } = await InventoryService.reverse({ transactionId, reason: 'Counted twice', actorId: 'u' });
      await expect(
        InventoryService.reverse({ transactionId: reversalIds[0]!, reason: 'Undo', actorId: 'u' }),
      ).rejects.toThrow(/cannot itself be reversed/);
    });

    it('refuses to reverse a tool check-out, a check-in or a tool written off as lost on loan', async () => {
      for (const [id, type, referenceType] of [['loan', 'LOAN', null], ['back', 'LOAN_RETURN', 'ToolLoan'], ['lost', 'ADJUSTMENT', 'ToolLoan']] as const) {
        trxRows.push({ id, materialId: 'tool-1', locationId: 'loc-1', type, quantity: new Prisma.Decimal(1), actorId: 'u', postedAt: new Date(), referenceType, referenceId: 'loan' });
        await expect(InventoryService.reverse({ transactionId: id, reason: 'Wrong person', actorId: 'u' })).rejects.toThrow(/check the tool in, or out, again/);
      }
    });

    // System audit A7: a receipt line against an order is reversed with its order, once it can be told which line it was.
    it('refuses to reverse stock received against a purchase order when its line cannot be told, or the whole order was received at once', async () => {
      goodsReceipts.set('gr-1', { id: 'gr-1', status: 'POSTED', purchaseOrderId: 'po-1', lines: [] });
      trxRows.push({
        id: 'gr-trx', materialId: 'mat-1', locationId: 'loc-1', type: 'RECEIPT', quantity: new Prisma.Decimal(5),
        actorId: 'u', postedAt: new Date(), referenceType: 'GoodsReceipt', referenceId: 'gr-1',
      });
      await expect(
        InventoryService.reverse({ transactionId: 'gr-trx', reason: 'Wrong supplier', actorId: 'u' }),
      ).rejects.toMatchObject({ code: 'INVALID_STATE', message: expect.stringMatching(/Which line of .* this was can't be told/) });
      trxRows.push({
        id: 'po-trx', materialId: 'mat-1', locationId: 'loc-1', type: 'RECEIPT', quantity: new Prisma.Decimal(5),
        actorId: 'u', postedAt: new Date(), referenceType: 'PurchaseOrder', referenceId: 'po-1',
      });
      await expect(InventoryService.reverse({ transactionId: 'po-trx', reason: 'Wrong supplier', actorId: 'u' })).rejects.toThrow(/purchase order/);
    });

    // Receiving a whole order at once books against the order itself; reversing
    // it would leave the order RECEIVED with the stock gone.
    // ADR-028; Qodo, PR #151: undoing a write-off over the limit would take
    // stock back, or away, on one person's say-so.
    it('refuses to reverse an adjustment over the write-off limit, or with no unit cost', async () => {
      setMockSetting('inventory.requireWriteOffApproval', true);
      trxRows.push({
        id: 'big-loss', materialId: 'mat-1', locationId: 'loc-1', type: 'ADJUSTMENT', quantity: new Prisma.Decimal(-8),
        actorId: 'u', postedAt: new Date(), reasonCode: 'LOSS',
      });
      await expect(InventoryService.reverse({ transactionId: 'big-loss', reason: 'Found it', actorId: 'u' }))
        .rejects.toMatchObject({ code: 'INVALID_STATE', message: expect.stringMatching(/over the write-off limit, or its item has no unit cost/) });
      expect(trxRows.some((r) => r.reversesId === 'big-loss')).toBe(false);
    });

    it('refuses to reverse stock received by receiving the whole order at once', async () => {
      trxRows.push({
        id: 'po-trx', materialId: 'mat-1', locationId: 'loc-1', type: 'RECEIPT', quantity: new Prisma.Decimal(10),
        actorId: 'u', postedAt: new Date(), referenceType: 'PurchaseOrder', referenceId: 'po-1',
      });
      balances.set(balKey('mat-1', 'loc-1'), { materialId: 'mat-1', locationId: 'loc-1', quantity: new Prisma.Decimal(10) });
      await expect(
        InventoryService.reverse({ transactionId: 'po-trx', reason: 'Wrong supplier', actorId: 'u' }),
      ).rejects.toThrow(/purchase order cannot be reversed/);
      expect(getBalance('mat-1', 'loc-1').toString()).toBe('10');
    });

    it('takes a reversal from the stock the movement went into: a project\'s, not Stores', async () => {
      goodsReceipts.set('gr-3', { id: 'gr-3', status: 'POSTED', purchaseOrderId: null, lines: [] });
      trxRows.push({
        id: 'held-receipt', materialId: 'mat-1', locationId: 'loc-1', type: 'RECEIPT', quantity: new Prisma.Decimal(5),
        actorId: 'u', postedAt: new Date(), referenceType: 'GoodsReceipt', referenceId: 'gr-3', heldForProject: 'AFRI-1325',
      });
      balances.set(balKey('mat-1', 'loc-1', 'AFRI-1325'), { materialId: 'mat-1', locationId: 'loc-1', quantity: new Prisma.Decimal(5) });
      // Stores stock of the same item at the same place doesn't count towards it.
      await InventoryService.adjust({ materialId: 'mat-1', locationId: 'loc-1', quantity: 9, reasonCode: 'COUNT_VARIANCE', actorId: 'u' });

      const { reversalIds } = await InventoryService.reverse({ transactionId: 'held-receipt', reason: 'Booked twice', actorId: 'u' });
      expect(trxRows.find((r) => r.id === reversalIds[0])).toMatchObject({ reversesId: 'held-receipt', heldForProject: 'AFRI-1325' });
      expect(getBalance('mat-1', 'loc-1', 'AFRI-1325').toString()).toBe('0');
      expect(getBalance('mat-1', 'loc-1').toString()).toBe('9');
    });

    it('reverses stock received at the counter (no purchase order)', async () => {
      goodsReceipts.set('gr-2', { id: 'gr-2', status: 'POSTED', purchaseOrderId: null, lines: [] });
      trxRows.push({
        id: 'counter-trx', materialId: 'mat-1', locationId: 'loc-1', type: 'RECEIPT', quantity: new Prisma.Decimal(5),
        actorId: 'u', postedAt: new Date(), referenceType: 'GoodsReceipt', referenceId: 'gr-2', heldForProject: null,
      });
      balances.set(balKey('mat-1', 'loc-1'), { materialId: 'mat-1', locationId: 'loc-1', quantity: new Prisma.Decimal(5) });
      const { reversalIds } = await InventoryService.reverse({ transactionId: 'counter-trx', reason: 'Booked twice', actorId: 'u' });
      expect(trxRows.find((r) => r.id === reversalIds[0])).toMatchObject({ type: 'RECEIPT', referenceId: 'gr-2', reversesId: 'counter-trx' });
      expect(getBalance('mat-1', 'loc-1').toString()).toBe('0');
    });

    it('refuses when the stock has already been used', async () => {
      const { transactionId } = await InventoryService.adjust({
        materialId: 'mat-1', locationId: 'loc-1', quantity: 10, reasonCode: 'COUNT_VARIANCE', actorId: 'u',
      });
      await issueOne({ materialId: 'mat-1', locationId: 'loc-1', quantity: 8, actorId: 'u' });
      await expect(
        InventoryService.reverse({ transactionId, reason: 'Counted twice', actorId: 'u' }),
      ).rejects.toThrow(/still in stock/);
      expect(getBalance('mat-1', 'loc-1').toString()).toBe('2');
    });

    it('requires a reason', async () => {
      const { transactionId } = await InventoryService.adjust({
        materialId: 'mat-1', locationId: 'loc-1', quantity: 10, reasonCode: 'COUNT_VARIANCE', actorId: 'u',
      });
      await expect(
        InventoryService.reverse({ transactionId, reason: '   ', actorId: 'u' }),
      ).rejects.toThrow(/reason is required/);
    });

    it('rejects a transaction that does not exist', async () => {
      await expect(
        InventoryService.reverse({ transactionId: 'missing', reason: 'Typo', actorId: 'u' }),
      ).rejects.toThrow(/InventoryTransaction not found/);
    });
  });

  // ── postGoodsReceipt ───────────────────────────────────────────────────
  describe('postGoodsReceipt', () => {
    beforeEach(() => {
      goodsReceipts.clear();
      purchaseOrderLines.clear();
      purchaseOrders.clear();
    });

    it('posts a SUBMITTED receipt, creates RECEIPT transactions, and sets status to POSTED', async () => {
      goodsReceipts.set('gr-1', {
        id: 'gr-1',
        status: 'SUBMITTED',
        purchaseOrderId: null,
        lines: [{ materialId: 'm-1', locationId: 'l-1', quantity: new Prisma.Decimal(10), purchaseOrderLineId: null }],
      });

      await InventoryService.postGoodsReceipt({ goodsReceiptId: 'gr-1', actorId: 'user-1' });

      const receipt = trxRows.find((r) => r.type === 'RECEIPT');
      expect(receipt).toBeDefined();
      expect(receipt!.materialId).toBe('m-1');
      expect(receipt!.locationId).toBe('l-1');
      expect(receipt!.quantity.toString()).toBe('10');
      expect(receipt!.referenceType).toBe('GoodsReceipt');
      expect(receipt!.referenceId).toBe('gr-1');
      expect(receipt!.actorId).toBe('user-1');

      const gr = goodsReceipts.get('gr-1');
      expect(gr?.status).toBe('POSTED');
    });

    it('throws when goods receipt is not found', async () => {
      await expect(
        InventoryService.postGoodsReceipt({ goodsReceiptId: 'missing', actorId: 'user-1' }),
      ).rejects.toThrow(/GoodsReceipt not found/);
    });

    it('throws when status is DRAFT', async () => {
      goodsReceipts.set('gr-1', {
        id: 'gr-1', status: 'DRAFT', purchaseOrderId: null, lines: [],
      });
      await expect(
        InventoryService.postGoodsReceipt({ goodsReceiptId: 'gr-1', actorId: 'user-1' }),
      ).rejects.toThrow(/SUBMITTED before posting/);
    });

    it('throws when status is already POSTED', async () => {
      goodsReceipts.set('gr-1', {
        id: 'gr-1', status: 'POSTED', purchaseOrderId: null, lines: [],
      });
      await expect(
        InventoryService.postGoodsReceipt({ goodsReceiptId: 'gr-1', actorId: 'user-1' }),
      ).rejects.toThrow(/already posted/);
    });

    it('updates linked PO line receivedQty when PO line is referenced', async () => {
      purchaseOrderLines.set('pol-1', {
        id: 'pol-1', purchaseOrderId: 'po-1', materialId: 'm-1',
        orderedQty: new Prisma.Decimal(10), receivedQty: new Prisma.Decimal(2),
      });
      goodsReceipts.set('gr-1', {
        id: 'gr-1', status: 'SUBMITTED', purchaseOrderId: 'po-1',
        lines: [{ materialId: 'm-1', locationId: 'l-1', quantity: new Prisma.Decimal(3), purchaseOrderLineId: 'pol-1' }],
      });
      purchaseOrders.set('po-1', { id: 'po-1', status: 'APPROVED' });

      await InventoryService.postGoodsReceipt({ goodsReceiptId: 'gr-1', actorId: 'user-1' });

      const poLine = purchaseOrderLines.get('pol-1');
      expect(poLine?.receivedQty.toString()).toBe('5');
    });

    it('throws when receiving more than the ordered quantity on a PO line', async () => {
      purchaseOrderLines.set('pol-1', {
        id: 'pol-1', purchaseOrderId: 'po-1', materialId: 'm-1',
        orderedQty: new Prisma.Decimal(3), receivedQty: new Prisma.Decimal(2),
      });
      goodsReceipts.set('gr-1', {
        id: 'gr-1', status: 'SUBMITTED', purchaseOrderId: 'po-1',
        lines: [{ materialId: 'm-1', locationId: 'l-1', quantity: new Prisma.Decimal(5), purchaseOrderLineId: 'pol-1' }],
      });

      await expect(
        InventoryService.postGoodsReceipt({ goodsReceiptId: 'gr-1', actorId: 'user-1' }),
      ).rejects.toThrow(/exceed the ordered quantity/);
    });

    it('skips PO line check when purchaseOrderLineId is null but line is valid', async () => {
      goodsReceipts.set('gr-1', {
        id: 'gr-1', status: 'SUBMITTED', purchaseOrderId: null,
        lines: [{ materialId: 'm-1', locationId: 'l-1', quantity: new Prisma.Decimal(10), purchaseOrderLineId: null }],
      });

      await InventoryService.postGoodsReceipt({ goodsReceiptId: 'gr-1', actorId: 'user-1' });

      expect(trxRows.filter((r) => r.type === 'RECEIPT')).toHaveLength(1);
      expect(goodsReceipts.get('gr-1')?.status).toBe('POSTED');
    });

    // Booking the stock without crediting the order left the goods showing as
    // owed, so they could be received again (procurement workflow Phase 1).
    it('refuses to post a line whose order line is missing, rather than booking it uncredited', async () => {
      goodsReceipts.set('gr-1', {
        id: 'gr-1', status: 'SUBMITTED', purchaseOrderId: 'po-1',
        lines: [{ materialId: 'm-1', locationId: 'l-1', quantity: new Prisma.Decimal(3), purchaseOrderLineId: 'pol-missing' }],
      });
      purchaseOrders.set('po-1', { id: 'po-1', status: 'APPROVED' });

      await expect(InventoryService.postGoodsReceipt({ goodsReceiptId: 'gr-1', actorId: 'user-1' }))
        .rejects.toThrow(/not on its purchase order/);
      expect(trxRows).toHaveLength(0);
    });

    it('refuses to post a line against an order that names no order line', async () => {
      goodsReceipts.set('gr-1', {
        id: 'gr-1', status: 'SUBMITTED', purchaseOrderId: 'po-1',
        lines: [{ materialId: 'm-1', locationId: 'l-1', quantity: new Prisma.Decimal(3), purchaseOrderLineId: null }],
      });
      purchaseOrders.set('po-1', { id: 'po-1', status: 'APPROVED' });

      await expect(InventoryService.postGoodsReceipt({ goodsReceiptId: 'gr-1', actorId: 'user-1' }))
        .rejects.toThrow(/must name the order line/);
      expect(trxRows).toHaveLength(0);
    });

    it('refuses a line naming another order\'s line', async () => {
      purchaseOrderLines.set('pol-9', {
        id: 'pol-9', purchaseOrderId: 'po-other', materialId: 'm-1',
        orderedQty: new Prisma.Decimal(9), receivedQty: new Prisma.Decimal(0),
      });
      goodsReceipts.set('gr-1', {
        id: 'gr-1', status: 'SUBMITTED', purchaseOrderId: 'po-1',
        lines: [{ materialId: 'm-1', locationId: 'l-1', quantity: new Prisma.Decimal(3), purchaseOrderLineId: 'pol-9' }],
      });
      purchaseOrders.set('po-1', { id: 'po-1', status: 'APPROVED' });

      await expect(InventoryService.postGoodsReceipt({ goodsReceiptId: 'gr-1', actorId: 'user-1' }))
        .rejects.toThrow(/not on its purchase order/);
    });

    it.each(['CANCELLED', 'CLOSED', 'DRAFT'])('refuses to post against a purchase order that is now %s', async (status) => {
      purchaseOrderLines.set('pol-1', {
        id: 'pol-1', purchaseOrderId: 'po-1', materialId: 'm-1',
        orderedQty: new Prisma.Decimal(3), receivedQty: new Prisma.Decimal(0),
      });
      goodsReceipts.set('gr-1', {
        id: 'gr-1', status: 'SUBMITTED', purchaseOrderId: 'po-1',
        lines: [{ materialId: 'm-1', locationId: 'l-1', quantity: new Prisma.Decimal(3), purchaseOrderLineId: 'pol-1' }],
      });
      purchaseOrders.set('po-1', { id: 'po-1', status });

      await expect(
        InventoryService.postGoodsReceipt({ goodsReceiptId: 'gr-1', actorId: 'user-1' }),
      ).rejects.toThrow(new RegExp(`status ${status}`));
      expect(trxRows).toHaveLength(0);
      expect(goodsReceipts.get('gr-1')?.status).toBe('SUBMITTED');
    });

    it('transitions PO to RECEIVED when all lines are fully received', async () => {
      purchaseOrderLines.set('pol-1', {
        id: 'pol-1', purchaseOrderId: 'po-1', materialId: 'm-1',
        orderedQty: new Prisma.Decimal(3), receivedQty: new Prisma.Decimal(0),
      });
      goodsReceipts.set('gr-1', {
        id: 'gr-1', status: 'SUBMITTED', purchaseOrderId: 'po-1',
        lines: [{ materialId: 'm-1', locationId: 'l-1', quantity: new Prisma.Decimal(3), purchaseOrderLineId: 'pol-1' }],
      });
      purchaseOrders.set('po-1', { id: 'po-1', status: 'APPROVED' });

      await InventoryService.postGoodsReceipt({ goodsReceiptId: 'gr-1', actorId: 'user-1' });

      expect(purchaseOrders.get('po-1')?.status).toBe('RECEIVED');
    });

    it('transitions PO to PARTIALLY_RECEIVED when not all lines are fully received', async () => {
      purchaseOrderLines.set('pol-1', {
        id: 'pol-1', purchaseOrderId: 'po-1', materialId: 'm-1',
        orderedQty: new Prisma.Decimal(10), receivedQty: new Prisma.Decimal(0),
      });
      goodsReceipts.set('gr-1', {
        id: 'gr-1', status: 'SUBMITTED', purchaseOrderId: 'po-1',
        lines: [{ materialId: 'm-1', locationId: 'l-1', quantity: new Prisma.Decimal(5), purchaseOrderLineId: 'pol-1' }],
      });
      purchaseOrders.set('po-1', { id: 'po-1', status: 'APPROVED' });

      await InventoryService.postGoodsReceipt({ goodsReceiptId: 'gr-1', actorId: 'user-1' });

      const poLine = purchaseOrderLines.get('pol-1');
      expect(poLine?.receivedQty.toString()).toBe('5');
      expect(purchaseOrders.get('po-1')?.status).toBe('PARTIALLY_RECEIVED');
    });

    // The order's Activity once had no entry for a delivery, though its status changed.
    it('records on the order which receipt it was received on, and the status it moved to', async () => {
      purchaseOrderLines.set('pol-1', {
        id: 'pol-1', purchaseOrderId: 'po-1', materialId: 'm-1',
        orderedQty: new Prisma.Decimal(10), receivedQty: new Prisma.Decimal(0),
      });
      goodsReceipts.set('gr-1', {
        id: 'gr-1', number: 'GR-2026-0007', status: 'SUBMITTED', purchaseOrderId: 'po-1',
        lines: [{ materialId: 'm-1', locationId: 'l-1', quantity: new Prisma.Decimal(5), purchaseOrderLineId: 'pol-1' }],
      } as never);
      purchaseOrders.set('po-1', { id: 'po-1', status: 'APPROVED' });

      await InventoryService.postGoodsReceipt({ goodsReceiptId: 'gr-1', actorId: 'user-1' });

      expect(auditLog.filter((e) => e.entityType === 'PurchaseOrder')).toEqual([expect.objectContaining({
        actorId: 'user-1', action: 'PO_GOODS_RECEIVED', entityId: 'po-1',
        before: { status: 'APPROVED' },
        after: { status: 'PARTIALLY_RECEIVED', goodsReceiptId: 'gr-1', goodsReceiptNumber: 'GR-2026-0007' },
      })]);
      // The order row is locked first, before any stock balance, so two postings
      // against it cannot both read the same status and record the same transition.
      expect(rowLocks[0]).toMatchObject({ values: ['po-1'], auditEntriesBefore: 0 });
      expect(rowLocks[0]!.sql).toMatch(/FROM purchase_orders WHERE id = \? FOR UPDATE/);
      expect(rowLocks.filter((l) => /purchase_orders/.test(l.sql))).toHaveLength(1);
    });

    it('does not transition PO status when purchaseOrderId is null', async () => {
      goodsReceipts.set('gr-1', {
        id: 'gr-1', status: 'SUBMITTED', purchaseOrderId: null,
        lines: [{ materialId: 'm-1', locationId: 'l-1', quantity: new Prisma.Decimal(5), purchaseOrderLineId: null }],
      });

      await InventoryService.postGoodsReceipt({ goodsReceiptId: 'gr-1', actorId: 'user-1' });

      expect(goodsReceipts.get('gr-1')?.status).toBe('POSTED');
    });

    it('posts multiple lines in a single receipt', async () => {
      goodsReceipts.set('gr-1', {
        id: 'gr-1', status: 'SUBMITTED', purchaseOrderId: null,
        lines: [
          { materialId: 'm-1', locationId: 'l-1', quantity: new Prisma.Decimal(10), purchaseOrderLineId: null },
          { materialId: 'm-2', locationId: 'l-2', quantity: new Prisma.Decimal(20), purchaseOrderLineId: null },
        ],
      });

      await InventoryService.postGoodsReceipt({ goodsReceiptId: 'gr-1', actorId: 'user-1' });

      expect(trxRows.filter((r) => r.type === 'RECEIPT')).toHaveLength(2);
    });
  });
});
// An item counted in each moves in whole units; the reason sets which way an
// adjustment goes (Whole-unit quantities and reason-driven adjustments).
describe('whole units and the direction of an adjustment', () => {
  const asked = (reasonCode: 'DAMAGE' | 'LOSS' | 'SCRAP' | 'FOUND' | 'OTHER', quantity: number, reasonNote?: string) =>
    checkRequestedAdjustment({ materialId: 'washer-1', locationId: 'loc-1', quantity, reasonCode, reasonNote, actorId: 'u' }, fakeTx as unknown as Prisma.TransactionClient);

  beforeEach(() => {
    trxRows = [];
    balances = new Map();
    clearMockSettings();
  });

  it('refuses a fraction of a counted item on issue, transfer and return, and moves nothing', async () => {
    await InventoryService.adjust({ materialId: 'washer-1', locationId: 'loc-1', quantity: 750, reasonCode: 'COUNT_VARIANCE', actorId: 'u' });
    const message = 'Item washer-1 is counted in whole numbers (each). Enter 1, 2, 3 …';
    await expect(issueOne({ materialId: 'washer-1', locationId: 'loc-1', quantity: '0.0001', actorId: 'u' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR', message });
    await expect(InventoryService.transfer({ materialId: 'washer-1', fromLocationId: 'loc-1', toLocationId: 'loc-2', quantity: 2.5, actorId: 'u' }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', message });
    const { transactionId } = await issueOne({ materialId: 'washer-1', locationId: 'loc-1', quantity: 80, actorId: 'u' });
    await expect(InventoryService.returnToStock({ issueTransactionId: transactionId, quantity: 0.5, actorId: 'u' }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', message });
    expect(getBalance('washer-1', 'loc-1').toString()).toBe('670');
    expect(trxRows.filter((r) => r.type === 'RETURN' || r.type === 'TRANSFER_OUT')).toHaveLength(0);
  });

  // Qodo, PR #153: half an issued washer from before the rule could never come back.
  it('takes back the part-unit of an issue made in part-units, but no other part of one', async () => {
    const message = 'Item washer-1 is counted in whole numbers (each). Enter 1, 2, 3 …';
    await InventoryService.adjust({ materialId: 'washer-1', locationId: 'loc-1', quantity: 10, reasonCode: 'COUNT_VARIANCE', actorId: 'u' });
    trxRows.push({ id: 'iss-old', materialId: 'washer-1', locationId: 'loc-1', type: 'ISSUE', quantity: new Prisma.Decimal(-2.5), actorId: 'u', recipientId: 'user-3', postedAt: new Date() });
    await expect(InventoryService.returnToStock({ issueTransactionId: 'iss-old', quantity: 0.25, actorId: 'u' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR', message });
    await InventoryService.returnToStock({ issueTransactionId: 'iss-old', quantity: 0.5, actorId: 'u' });
    // What is left is whole now, so it comes back whole.
    await expect(InventoryService.returnToStock({ issueTransactionId: 'iss-old', quantity: 0.5, actorId: 'u' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR', message });
    const last = await InventoryService.returnToStock({ issueTransactionId: 'iss-old', quantity: 2, actorId: 'u' });
    expect(last).toMatchObject({ returnedQuantity: '2.5', returnableQuantity: '0' });
  });

  // Qodo, PR #153: parts adding up to a whole issue could still split it into part-units.
  it('refuses to split a whole issue into part-units, however the parts add up', async () => {
    await InventoryService.adjust({ materialId: 'washer-1', locationId: 'loc-1', quantity: 10, reasonCode: 'COUNT_VARIANCE', actorId: 'u' });
    const { transactionId } = await issueOne({ materialId: 'washer-1', locationId: 'loc-1', quantity: 1, actorId: 'u' });
    await expect(InventoryService.returnMany({ actorId: 'u', lines: [{ issueTransactionId: transactionId, quantity: 0.5 }, { issueTransactionId: transactionId, quantity: 0.5 }] }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: 'Item washer-1 is counted in whole numbers (each). Enter 1, 2, 3 …' });
    expect(trxRows.filter((r) => r.type === 'RETURN')).toHaveLength(0);
  });

  it('still takes a fraction of a measured item', async () => {
    await InventoryService.adjust({ materialId: 'cable-1', locationId: 'loc-1', quantity: 10, reasonCode: 'COUNT_VARIANCE', actorId: 'u' });
    await issueOne({ materialId: 'cable-1', locationId: 'loc-1', quantity: '2.5', actorId: 'u' });
    expect(getBalance('cable-1', 'loc-1').toString()).toBe('7.5');
  });

  it('lets damage, loss and scrap only remove stock', async () => {
    for (const reason of ['DAMAGE', 'LOSS', 'SCRAP'] as const) {
      await expect(asked(reason, 80)).rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: 'Damage, loss and scrap remove stock. To add stock, choose Found or Other.' });
      await expect(asked(reason, -80)).resolves.toBeUndefined();
    }
  });

  it('lets found stock only add, and says where it was found', async () => {
    await expect(asked('FOUND', -5, 'Behind rack B')).rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: 'Found adds stock. To remove stock, choose Damage, Loss, Scrap or Other.' });
    await expect(asked('FOUND', 5)).rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: 'Say where the stock was found.' });
    await expect(asked('FOUND', 5, '  ')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(asked('FOUND', 5, 'Behind rack B')).resolves.toBeUndefined();
  });

  it('lets other go either way, with a note', async () => {
    await expect(asked('OTHER', 5)).rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: 'Say why the stock is adjusted.' });
    await expect(asked('OTHER', 5, 'Booked to the wrong bin')).resolves.toBeUndefined();
    await expect(asked('OTHER', -5, 'Booked to the wrong bin')).resolves.toBeUndefined();
  });

  it('refuses part of a counted item on an adjustment', async () => {
    await expect(asked('DAMAGE', -0.0001)).rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: 'Item washer-1 is counted in whole numbers (each). Enter 1, 2, 3 …' });
  });
});
