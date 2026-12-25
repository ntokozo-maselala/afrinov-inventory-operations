// Tool check-out and check-in, on a small in-memory ledger: a loan takes the
// tool off the shelf, a check-in brings it back, and a lost tool is written off.
// Each loan is due back on a date that can be changed, later or earlier, and
// someone with an overdue tool is lent more only with a reason.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Prisma } from '@prisma/client';
import { dayText } from '../../shared/dates.js';

type Row = {
  id: string; materialId: string; locationId: string; type: string; quantity: Prisma.Decimal;
  issueId?: string | null; recipientId?: string | null; projectNumber?: string | null; reasonCode?: string | null;
  reasonNote?: string | null; referenceType?: string | null; referenceId?: string | null; actorId: string; postedAt: Date;
  dueOn?: Date | null; overdueOverrideReason?: string | null;
};
type Extension = { id: string; loanId: string; dueOn: Date; reason: string; actorId: string; createdAt: Date };

const db = vi.hoisted(() => ({
  ledger: [] as Row[],
  extensions: [] as Extension[],
  locks: [] as string[],
  audit: [] as Array<{ action: string; before?: unknown; after?: unknown }>,
  settings: {} as Record<string, unknown>,
  requests: [] as Array<Record<string, unknown>>,
  // Tools checked in damaged, held for repair (system audit B2).
  repairs: [] as Array<{ id: string; materialId: string; locationId: string; quantity: Prisma.Decimal; resolvedAt: Date | null; reportedAt: Date; note: string | null }>,
  projectEnd: null as string | null,
  projectStatus: 'ACTIVE',
  /** Locations closed since (system audit A2). */
  closed: new Set<string>(),
  materials: [
    { id: 'm-drill', sku: 'TL-0001', name: 'Makita Hand Drill', category: 'TOOLS', unitOfMeasure: 'each', serialNumber: '34322', active: true, unitCost: 1800 },
    { id: 'm-scraper', sku: 'TL-0002', name: 'Scraper', category: 'TOOLS', unitOfMeasure: 'each', serialNumber: null, active: true },
    { id: 'm-disc', sku: 'CON-0001', name: 'Grinding disc', category: 'CONSUMABLES', unitOfMeasure: 'each', serialNumber: null, active: true },
  ],
}));
let seq = 0;
const D = (n: number | string) => new Prisma.Decimal(n);
const DAY = 86_400_000;
const day = (d: Date) => d.toISOString().slice(0, 10);
const daysFromNow = (n: number) => new Date(Date.now() + n * DAY);
const balance = (materialId: string, locationId: string) =>
  db.ledger.filter((r) => r.materialId === materialId && r.locationId === locationId).reduce((a, r) => a.plus(r.quantity), D(0));

const names: Record<string, string> = { 'l-store': 'Main Storeroom', 'l-bay': 'Bay 2', 'r-sabelo': 'Sabelo', 'r-bukho': 'Bukho', 'u-1': 'Vusi' };
const types: Record<string, string> = { 'r-sabelo': 'WORKER', 'r-bukho': 'CONTRACTOR' };
const matches = (r: Row, where: Record<string, unknown>) => Object.entries(where).every(([k, v]) => {
  const value = (r as unknown as Record<string, unknown>)[k];
  if (v && typeof v === 'object' && 'in' in (v as object)) return (v as { in: unknown[] }).in.includes(value);
  return value === v;
});
const project = () => ({ projectNumber: 'AFRI-1325', active: true, status: db.projectStatus, endDate: db.projectEnd ? new Date(`${db.projectEnd}T00:00:00Z`) : null });
const withRelations = (r: Row) => ({
  ...r,
  dueOn: r.dueOn ?? null,
  overdueOverrideReason: r.overdueOverrideReason ?? null,
  recipient: r.recipientId ? { name: names[r.recipientId] } : null,
  location: { name: names[r.locationId] },
  actor: { name: names[r.actorId] },
  material: { unitOfMeasure: 'each', unit: { kind: 'COUNTED' as const }, sku: db.materials.find((m) => m.id === r.materialId)!.sku, name: db.materials.find((m) => m.id === r.materialId)!.name, unitCost: ((c) => (c === undefined ? null : D(c)))((db.materials.find((m) => m.id === r.materialId) as { unitCost?: number }).unitCost) },
  project: r.projectNumber ? project() : null,
  loanExtensions: db.extensions.filter((e) => e.loanId === r.id).map((e) => ({ ...e, actor: { name: names[e.actorId] } })),
});

const client = {
  // No slip has been confirmed (ADR-034).
  receiptConfirmation: { findMany: async () => [] },
  // The hold on the items' units (holdUnits) is left out: these are the tool locks.
  $executeRaw: vi.fn(async (strings: TemplateStringsArray, key: string) => { if (!strings.join('').includes('FOR SHARE')) db.locks.push(key); return 0; }),
  material: {
    findUnique: async ({ where }: { where: { id: string } }) => db.materials.find((m) => m.id === where.id) ?? null,
    findMany: async ({ where }: { where: { category?: string; id?: { in: string[] } } }) => (where.id
      ? db.materials.filter((m) => where.id!.in.includes(m.id)).map((m) => ({ ...m, unit: { kind: 'COUNTED' as const } }))
      : db.materials.filter((m) => m.category === where.category)),
  },
  location: { findUnique: async ({ where }: { where: { id: string } }) => (names[where.id] && where.id.startsWith('l-') ? { id: where.id, name: names[where.id], active: !db.closed.has(where.id) } : null) },
  recipient: {
    findUnique: async ({ where }: { where: { id: string } }) => (names[where.id] ? { id: where.id, active: true, name: names[where.id], type: types[where.id] } : null),
  },
  project: { findUnique: async () => project() },
  inventoryBalance: {
    findMany: async ({ where }: { where: { materialId: { in: string[] } } }) => where.materialId.in.flatMap((materialId) =>
      [{ materialId, locationId: 'l-store', quantity: balance(materialId, 'l-store'), location: { name: 'Main Storeroom' } }]),
  },
  inventoryTransaction: {
    create: async ({ data }: { data: Omit<Row, 'id' | 'postedAt'> & { postedAt?: Date } }) => {
      const row = { ...data, id: `tx-${++seq}`, postedAt: data.postedAt ?? new Date() } as Row;
      db.ledger.push(row);
      return row;
    },
    findUnique: async ({ where }: { where: { id: string } }) => {
      const row = db.ledger.find((r) => r.id === where.id);
      return row ? withRelations(row) : null;
    },
    findMany: async ({ where }: { where: Record<string, unknown> }) => db.ledger.filter((r) => matches(r, where)).map(withRelations),
    groupBy: async ({ where }: { where: Record<string, unknown> }) => {
      const sums = new Map<string, Prisma.Decimal>();
      for (const r of db.ledger.filter((x) => matches(x, where))) sums.set(r.referenceId!, (sums.get(r.referenceId!) ?? D(0)).plus(r.quantity));
      return [...sums].map(([referenceId, quantity]) => ({ referenceId, _sum: { quantity } }));
    },
    // What the same person wrote off of the item in 7 days (system audit C2): nothing here.
    aggregate: async () => ({ _sum: { quantity: null } }),
  },
  toolLoanExtension: {
    create: async ({ data }: { data: Omit<Extension, 'id' | 'createdAt'> }) => {
      const row = { ...data, id: `ext-${++seq}`, createdAt: new Date(Date.now() + seq) };
      db.extensions.push(row);
      return row;
    },
  },
  toolRepair: {
    create: async ({ data }: { data: { materialId: string; locationId: string; quantity: Prisma.Decimal; note: string | null; reportedAt?: Date } }) => {
      const row = { id: `rep-${db.repairs.length + 1}`, resolvedAt: null, reportedAt: data.reportedAt ?? new Date(), ...data, quantity: D(data.quantity.toString()) };
      db.repairs.push(row);
      return row;
    },
    groupBy: async ({ where }: { where: { materialId: { in: string[] } } }) => {
      const sums = new Map<string, { materialId: string; locationId: string; _sum: { quantity: Prisma.Decimal } }>();
      for (const r of db.repairs.filter((x) => !x.resolvedAt && where.materialId.in.includes(x.materialId))) {
        const k = `${r.materialId}|${r.locationId}`;
        const s = sums.get(k) ?? { materialId: r.materialId, locationId: r.locationId, _sum: { quantity: D(0) } };
        s._sum.quantity = s._sum.quantity.plus(r.quantity);
        sums.set(k, s);
      }
      return [...sums.values()];
    },
    findMany: async ({ where }: { where: { materialId: { in: string[] } } }) => db.repairs
      .filter((r) => !r.resolvedAt && where.materialId.in.includes(r.materialId))
      .map((r) => ({ ...r, location: { name: names[r.locationId] }, reportedBy: { name: 'Store' } })),
  },
  auditLogEntry: { create: async ({ data }: { data: { action: string } }) => { db.audit.push(data); return data; } },
  adjustmentRequestEvent: { create: async () => ({}) },
  adjustmentRequest: {
    create: async ({ data }: { data: Record<string, unknown> }) => { const row = { id: `req-${db.requests.length + 1}`, status: 'PENDING', ...data }; db.requests.push(row); return row; },
    // Lost tools waiting for their write-off, by loan.
    findMany: async ({ where }: { where: { referenceId?: { in: string[] } } }) => !where.referenceId ? [] : db.requests
      .filter((r) => r.status === 'PENDING' && r.referenceType === 'ToolLoan' && where.referenceId!.in.includes(r.referenceId as string))
      .map((r) => ({ referenceId: r.referenceId, quantity: r.quantity })),
  },
};

vi.mock('../../shared/db.js', () => ({ prisma: { ...client, $transaction: async (fn: (t: typeof client) => unknown) => fn(client) } }));
vi.mock('../settings/settings.service.js', () => ({
  SettingsService: { getValues: async (keys: string[]) => Object.fromEntries(keys.map((k) => [k, db.settings[k]])) },
}));
vi.mock('../../shared/inventory/balances.js', () => ({
  getCurrentBalance: async ({ materialId, locationId }: { materialId: string; locationId: string }) => balance(materialId, locationId),
  recomputeBalance: async () => undefined,
  lockInventoryBalances: async () => undefined,
  storesStock: (materialId: string, locationId: string) => ({ materialId, locationId, heldForProject: null }),
}));

const { ToolLoanService } = await import('./tool-loan.service.js');

const receive = (materialId: string, quantity: number) =>
  db.ledger.push({ id: `tx-${++seq}`, materialId, locationId: 'l-store', type: 'RECEIPT', quantity: D(quantity), actorId: 'u-1', postedAt: new Date() });
const tool = async (materialId: string, now?: Date) => (await ToolLoanService.list(now)).find((t) => t.materialId === materialId)!;
/** A loan already on the books, out since `outDaysAgo` and due on `dueOn` (null: from before due dates). */
const pastLoan = (recipientId: string, outDaysAgo: number, dueOn: Date | null, materialId = 'm-scraper') => {
  const row: Row = {
    id: `tx-${++seq}`, materialId, locationId: 'l-store', type: 'LOAN', quantity: D(-1), actorId: 'u-1',
    recipientId, postedAt: daysFromNow(-outDaysAgo), dueOn: dueOn ? new Date(`${day(dueOn)}T00:00:00Z`) : null,
  };
  db.ledger.push(row);
  return row.id;
};
const lendScraper = (recipientId: string, extra: Record<string, unknown> = {}) => ToolLoanService.checkOut({
  recipientId, actorId: 'u-1', lines: [{ materialId: 'm-scraper', locationId: 'l-store', quantity: 1 }], ...extra,
});

beforeEach(() => {
  db.ledger.length = 0;
  db.extensions.length = 0;
  db.locks.length = 0;
  db.audit.length = 0;
  // A lost tool posts its write-off at once unless a test switches write-off approval on.
  db.settings = { 'inventory.requireWriteOffApproval': false };
  db.requests.length = 0;
  db.repairs.length = 0;
  db.projectEnd = null;
  db.projectStatus = 'ACTIVE';
  db.closed.clear();
  seq = 0;
  receive('m-drill', 1);
  receive('m-scraper', 11);
});

describe('ToolLoanService', () => {
  it('checks tools out to one person as one slip, off the shelf but still owned', async () => {
    const { slipId, loanIds } = await ToolLoanService.checkOut({
      recipientId: 'r-sabelo', projectNumber: 'AFRI-1325', note: 'Site job', actorId: 'u-1',
      lines: [{ materialId: 'm-drill', locationId: 'l-store', quantity: 1 }, { materialId: 'm-scraper', locationId: 'l-store', quantity: 3 }],
    });
    expect(loanIds).toHaveLength(2);
    const loans = db.ledger.filter((r) => r.type === 'LOAN');
    expect(loans.map((r) => [r.materialId, r.quantity.toString(), r.issueId, r.recipientId, r.projectNumber, r.reasonNote])).toEqual([
      ['m-drill', '-1', slipId, 'r-sabelo', 'AFRI-1325', 'Site job'],
      ['m-scraper', '-3', slipId, 'r-sabelo', 'AFRI-1325', 'Site job'],
    ]);
    const scraper = await tool('m-scraper');
    expect([scraper.inStore, scraper.onLoan, scraper.owned]).toEqual(['8', '3', '11']);
    expect(scraper.loans).toEqual([expect.objectContaining({ recipientName: 'Sabelo', projectNumber: 'AFRI-1325', quantity: '3', out: '3', locationName: 'Main Storeroom', checkedOutBy: 'Vusi' })]);
    expect((await tool('m-drill')).serialNumber).toBe('34322');
    expect(db.locks).toEqual(['afrinov:tool:m-drill:l-store', 'afrinov:tool:m-scraper:l-store']);
    expect(db.audit).toEqual([expect.objectContaining({ action: 'TOOL_CHECK_OUT' })]);
  });

  it('refuses more than is in store, and anything that is not a tool', async () => {
    await expect(ToolLoanService.checkOut({ recipientId: 'r-sabelo', actorId: 'u-1', lines: [{ materialId: 'm-drill', locationId: 'l-store', quantity: 2 }] }))
      .rejects.toMatchObject({ code: 'INSUFFICIENT_BALANCE' });
    await expect(ToolLoanService.checkOut({ recipientId: 'r-sabelo', actorId: 'u-1', lines: [{ materialId: 'm-disc', locationId: 'l-store', quantity: 1 }] }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringContaining('not a tool') });
    // Two lines of one tool are checked as one total.
    await expect(ToolLoanService.checkOut({
      recipientId: 'r-sabelo', actorId: 'u-1',
      lines: [{ materialId: 'm-scraper', locationId: 'l-store', quantity: 6 }, { materialId: 'm-scraper', locationId: 'l-store', quantity: 6 }],
    })).rejects.toMatchObject({ code: 'INSUFFICIENT_BALANCE' });
    expect(db.ledger.filter((r) => r.type === 'LOAN')).toEqual([]);
  });

  it('takes part of a set back in good order and part damaged, then the rest, closing the loan', async () => {
    const { loanIds: [loanId] } = await ToolLoanService.checkOut({ recipientId: 'r-bukho', actorId: 'u-1', lines: [{ materialId: 'm-scraper', locationId: 'l-store', quantity: 3 }] });
    await ToolLoanService.checkIn({ actorId: 'u-1', lines: [{ loanId: loanId!, quantity: 1, condition: 'GOOD' }, { loanId: loanId!, quantity: 1, condition: 'DAMAGED', note: 'Blade bent' }] });
    let scraper = await tool('m-scraper');
    expect([scraper.inStore, scraper.onLoan, scraper.loans[0]?.out]).toEqual(['10', '1', '1']);
    const back = db.ledger.filter((r) => r.type === 'LOAN_RETURN');
    expect(back.map((r) => [r.quantity.toString(), r.reasonCode, r.reasonNote, r.referenceType, r.referenceId, r.recipientId])).toEqual([
      ['1', null, null, 'ToolLoan', loanId, 'r-bukho'],
      ['1', 'DAMAGE', 'Blade bent', 'ToolLoan', loanId, 'r-bukho'],
    ]);
    await expect(ToolLoanService.checkIn({ actorId: 'u-1', lines: [{ loanId: loanId!, quantity: 2, condition: 'GOOD' }] }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringContaining('only 1 still checked out') });
    await ToolLoanService.checkIn({ actorId: 'u-1', lines: [{ loanId: loanId!, quantity: 1, condition: 'GOOD' }] });
    scraper = await tool('m-scraper');
    expect([scraper.inStore, scraper.onLoan, scraper.loans]).toEqual(['11', '0', []]);
  });

  // System audit B2: a damaged tool is held for repair, not lent again.
  it('holds a tool checked in damaged for repair, so it is not lent until dealt with', async () => {
    const { loanIds: [loanId] } = await ToolLoanService.checkOut({ recipientId: 'r-bukho', actorId: 'u-1', lines: [{ materialId: 'm-drill', locationId: 'l-store', quantity: 1 }] });
    await ToolLoanService.checkIn({ actorId: 'u-1', lines: [{ loanId: loanId!, quantity: 1, condition: 'DAMAGED', note: 'Chuck slips' }] });
    expect(db.repairs.map((r) => [r.materialId, r.locationId, r.quantity.toString(), r.note])).toEqual([['m-drill', 'l-store', '1', 'Chuck slips']]);
    const drill = await tool('m-drill');
    expect([drill.inStore, drill.heldForRepair, drill.onLoan]).toEqual(['1', '1', '0']);
    expect(drill.repairs).toMatchObject([{ locationId: 'l-store', quantity: '1', note: 'Chuck slips', writeOffWaiting: false }]);
    await expect(ToolLoanService.checkOut({ recipientId: 'r-sabelo', actorId: 'u-1', lines: [{ materialId: 'm-drill', locationId: 'l-store', quantity: 1 }] }))
      .rejects.toMatchObject({ code: 'INSUFFICIENT_BALANCE', message: expect.stringContaining('only 0 can be lent there; 1 is held for repair') });
    // Repaired, it can be lent again.
    db.repairs[0]!.resolvedAt = new Date();
    expect((await ToolLoanService.checkOut({ recipientId: 'r-sabelo', actorId: 'u-1', lines: [{ materialId: 'm-drill', locationId: 'l-store', quantity: 1 }] })).loanIds).toHaveLength(1);
  });

  it('writes off a tool lost on loan, so it is neither out nor owned, and asks what happened', async () => {
    const { loanIds: [loanId] } = await ToolLoanService.checkOut({ recipientId: 'r-sabelo', actorId: 'u-1', lines: [{ materialId: 'm-drill', locationId: 'l-store', quantity: 1 }] });
    await expect(ToolLoanService.checkIn({ actorId: 'u-1', lines: [{ loanId: loanId!, quantity: 1, condition: 'LOST' }] }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    const { writeOffIds } = await ToolLoanService.checkIn({ actorId: 'u-1', lines: [{ loanId: loanId!, quantity: 1, condition: 'LOST', note: 'Left on site' }] });
    expect(writeOffIds).toHaveLength(1);
    const writeOff = db.ledger.find((r) => r.id === writeOffIds[0])!;
    expect([writeOff.type, writeOff.quantity.toString(), writeOff.reasonCode, writeOff.reasonNote]).toEqual(['ADJUSTMENT', '-1', 'LOSS', 'Lost while checked out to Sabelo: Left on site']);
    const drill = await tool('m-drill');
    expect([drill.inStore, drill.onLoan, drill.owned]).toEqual(['0', '0', '0']);
  });

  // ADR-028; Qodo, PR #151: a lost tool over the write-off limit is written
  // off only once someone else approves it. It stays on loan meanwhile, so it
  // can't be lent again, and approval posts its return and write-off together.
  it('holds the write-off of a lost tool over the limit for approval, keeping it on loan', async () => {
    db.settings = { 'inventory.requireWriteOffApproval': true, 'inventory.writeOffApprovalAbove': 1000 };
    const { loanIds: [loanId] } = await ToolLoanService.checkOut({ recipientId: 'r-sabelo', actorId: 'u-1', lines: [{ materialId: 'm-drill', locationId: 'l-store', quantity: 1 }] });
    const { writeOffIds, writeOffRequestIds } = await ToolLoanService.checkIn({ actorId: 'u-1', lines: [{ loanId: loanId!, quantity: 1, condition: 'LOST', note: 'Left on site' }] });
    expect(writeOffIds).toEqual([]);
    expect(writeOffRequestIds).toHaveLength(1);
    expect(db.requests[0]).toMatchObject({
      materialId: 'm-drill', reasonCode: 'LOSS', reasonNote: 'Lost while checked out to Sabelo: Left on site', requestedById: 'u-1',
      referenceType: 'ToolLoan', referenceId: loanId,
    });
    expect(String(db.requests[0]!.quantity)).toBe('-1');
    expect(String(db.requests[0]!.value)).toBe('1800');
    expect(db.ledger.some((r) => r.type === 'ADJUSTMENT' || r.type === 'LOAN_RETURN')).toBe(false);
    // Still on loan, and not for lending again.
    const drill = await tool('m-drill');
    expect([drill.inStore, drill.onLoan, drill.loans[0]!.lostWaiting]).toEqual(['0', '1', '1']);
    await expect(ToolLoanService.checkIn({ actorId: 'u-1', lines: [{ loanId: loanId!, quantity: 1, condition: 'GOOD' }] }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringContaining('only 0 still checked out (1 more is waiting to be written off as lost)') });

    // Approved: its return and its LOSS, against the loan and its project, as a direct write-off.
    const { transactionId } = await ToolLoanService.writeOffLost({ loanId: loanId!, quantity: D(1), reasonNote: 'Lost while checked out to Sabelo: Left on site', actorId: 'u-1' });
    const writeOff = db.ledger.find((r) => r.id === transactionId)!;
    expect([writeOff.type, writeOff.quantity.toString(), writeOff.reasonCode, writeOff.referenceType, writeOff.referenceId]).toEqual(['ADJUSTMENT', '-1', 'LOSS', 'ToolLoan', loanId]);
    expect(db.ledger.filter((r) => r.type === 'LOAN_RETURN' && r.referenceId === loanId).map((r) => r.quantity.toString())).toEqual(['1']);
    const after = await tool('m-drill');
    expect([after.inStore, after.onLoan, after.owned]).toEqual(['0', '0', '0']);
    // Not twice: it is no longer out.
    await expect(ToolLoanService.writeOffLost({ loanId: loanId!, quantity: D(1), reasonNote: 'again', actorId: 'u-1' })).rejects.toMatchObject({ code: 'INVALID_STATE' });
  });

  it('says how long each loan has been out, and that it is overdue after the days set (7)', async () => {
    await ToolLoanService.checkOut({ recipientId: 'r-sabelo', actorId: 'u-1', lines: [{ materialId: 'm-drill', locationId: 'l-store', quantity: 1 }] });
    const after = async (days: number) => (await tool('m-drill', daysFromNow(days))).loans[0]!;
    expect(await after(7)).toMatchObject({ daysOut: 7, overdue: false });
    expect(await after(9)).toMatchObject({ daysOut: 9, overdue: true });
  });

  it('checks in only a check-out', async () => {
    await expect(ToolLoanService.checkIn({ actorId: 'u-1', lines: [{ loanId: db.ledger[0]!.id, quantity: 1, condition: 'GOOD' }] }))
      .rejects.toMatchObject({ code: 'INVALID_STATE' });
    await expect(ToolLoanService.checkIn({ actorId: 'u-1', lines: [{ loanId: 'nope', quantity: 1, condition: 'GOOD' }] }))
      .rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('ToolLoanService due dates', () => {
  it('makes a loan due the default period after check-out, and moves it through its states as the days pass', async () => {
    const { dueOn } = await lendScraper('r-sabelo');
    expect(dueOn).toBe(day(daysFromNow(7)));
    expect(db.ledger.find((r) => r.type === 'LOAN')!.dueOn!.toISOString().slice(0, 10)).toBe(dueOn);
    expect(db.audit[0]).toMatchObject({ after: expect.objectContaining({ dueOn }) });

    const on = async (days: number) => (await tool('m-scraper', daysFromNow(days))).loans[0]!;
    expect(await on(0)).toMatchObject({ dueOn, daysLate: -7, state: 'ON_LOAN', overdue: false, extensions: [] });
    expect(await on(6)).toMatchObject({ daysLate: -1, state: 'DUE_SOON', overdue: false });
    expect(await on(7)).toMatchObject({ daysLate: 0, state: 'DUE_SOON', overdue: false });
    expect(await on(8)).toMatchObject({ daysLate: 1, state: 'OVERDUE', overdue: true });
    expect(await on(21)).toMatchObject({ daysLate: 14, state: 'NEEDS_DECISION', overdue: true });
  });

  it('follows the settings for the loan period and when a loan needs a decision', async () => {
    db.settings = { 'inventory.toolOverdueDays': 2, 'inventory.toolEscalateDays': 3 };
    const { dueOn } = await lendScraper('r-sabelo');
    expect(dueOn).toBe(day(daysFromNow(2)));
    expect(await tool('m-scraper', daysFromNow(5))).toMatchObject({ loans: [expect.objectContaining({ daysLate: 3, state: 'NEEDS_DECISION' })] });
  });

  // System audit B1: as issuing stock, no lending to a closed project.
  it('lends to no completed or cancelled project', async () => {
    db.projectStatus = 'COMPLETED';
    await expect(lendScraper('r-sabelo', { projectNumber: 'AFRI-1325' }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: 'Project AFRI-1325 is completed, so no more tools are lent to it.' });
    db.projectStatus = 'CANCELLED';
    await expect(lendScraper('r-sabelo', { projectNumber: 'AFRI-1325' })).rejects.toMatchObject({ message: expect.stringMatching(/is cancelled/) });
  });

  // System audit A2: a tool lent from a location closed since can still come back.
  it('checks a tool in to another location when the one it came from has closed', async () => {
    const { loanIds: [loanId] } = await lendScraper('r-sabelo');
    db.closed.add('l-store');
    await expect(ToolLoanService.checkIn({ actorId: 'u-1', lines: [{ loanId: loanId!, quantity: 1, condition: 'GOOD' }] }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: 'Main Storeroom, where TL-0002 was lent from, is closed: choose where it goes back.' });
    db.closed.add('l-bay');
    await expect(ToolLoanService.checkIn({ actorId: 'u-1', lines: [{ loanId: loanId!, quantity: 1, condition: 'GOOD', locationId: 'l-bay' }] }))
      .rejects.toMatchObject({ message: 'Bay 2 is inactive: choose another location to check TL-0002 in to.' });
    db.closed.delete('l-bay');
    await ToolLoanService.checkIn({ actorId: 'u-1', lines: [{ loanId: loanId!, quantity: 1, condition: 'GOOD', locationId: 'l-bay' }] });
    const back = db.ledger.find((r) => r.type === 'LOAN_RETURN')!;
    expect([back.locationId, back.referenceId]).toEqual(['l-bay', loanId]);
    expect(balance('m-scraper', 'l-bay').toString()).toBe('1');
    expect((await tool('m-scraper')).loans).toEqual([]);
  });

  it('writes off a lost tool even when the location it was lent from has closed', async () => {
    const { loanIds: [loanId] } = await ToolLoanService.checkOut({ recipientId: 'r-sabelo', actorId: 'u-1', lines: [{ materialId: 'm-drill', locationId: 'l-store', quantity: 1 }] });
    db.closed.add('l-store');
    const { writeOffIds } = await ToolLoanService.checkIn({ actorId: 'u-1', lines: [{ loanId: loanId!, quantity: 1, condition: 'LOST', note: 'Fell off the truck' }] });
    expect(writeOffIds).toHaveLength(1);
    expect(balance('m-drill', 'l-store').toString()).toBe('0');
  });

  it('holds the due date to the project end date, and refuses one past it', async () => {
    db.projectEnd = day(daysFromNow(3));
    expect((await lendScraper('r-sabelo', { projectNumber: 'AFRI-1325' })).dueOn).toBe(db.projectEnd);
    await expect(lendScraper('r-sabelo', { projectNumber: 'AFRI-1325', dueOn: day(daysFromNow(5)) }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringContaining(`Project AFRI-1325 ends on ${dayText(db.projectEnd!)}`) });
  });

  it('takes a chosen due date from today up to the longest loan, and only an administrator past it', async () => {
    expect((await lendScraper('r-sabelo', { dueOn: day(daysFromNow(30)) })).dueOn).toBe(day(daysFromNow(30)));
    await expect(lendScraper('r-sabelo', { dueOn: day(daysFromNow(-1)) })).rejects.toMatchObject({ message: 'The due date cannot be before today.' });
    await expect(lendScraper('r-sabelo', { dueOn: day(daysFromNow(31)) })).rejects.toMatchObject({ message: expect.stringContaining('at most 30 days') });
    expect((await lendScraper('r-sabelo', { dueOn: day(daysFromNow(31)), canExceedMaxLoan: true })).dueOn).toBe(day(daysFromNow(31)));
  });

  it('gives a loan from before due dates the default period from when it went out', async () => {
    pastLoan('r-sabelo', 10, null);
    expect(await tool('m-scraper')).toMatchObject({ loans: [expect.objectContaining({ dueOn: day(daysFromNow(-3)), daysLate: 3, state: 'OVERDUE', overdue: true })] });
  });
});

describe('ToolLoanService lending to someone with an overdue tool', () => {
  it('asks for a reason, names the overdue tools, and records the reason with the check-out', async () => {
    const late = pastLoan('r-sabelo', 12, daysFromNow(-5));
    await expect(lendScraper('r-sabelo')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'Sabelo has 1 overdue tool: TL-0002 Scraper, 5 days late. Give a reason to lend more anyway.',
      details: { overrideReasonRequired: true, overdueLoans: [expect.objectContaining({ loanId: late, daysLate: 5 })] },
    });
    expect(db.ledger.filter((r) => r.type === 'LOAN')).toHaveLength(1);

    await lendScraper('r-sabelo', { overrideReason: '  Shutdown crew short of scrapers ' });
    expect(db.audit.at(-1)).toMatchObject({ after: expect.objectContaining({ overdueOverride: { reason: 'Shutdown crew short of scrapers', loanIds: [late] } }) });
    // On the check-out itself, so Movements can show it; not on loans lent with nothing overdue.
    expect(db.ledger.filter((r) => r.type === 'LOAN').map((r) => r.overdueOverrideReason ?? null)).toEqual([null, 'Shutdown crew short of scrapers']);
  });

  it('lends freely to someone whose tools are due today or are all back', async () => {
    pastLoan('r-sabelo', 7, daysFromNow(0));
    const back = pastLoan('r-sabelo', 20, daysFromNow(-13));
    db.ledger.push({ id: 'ret', materialId: 'm-scraper', locationId: 'l-store', type: 'LOAN_RETURN', quantity: D(1), actorId: 'u-1', postedAt: new Date(), referenceType: 'ToolLoan', referenceId: back });
    await expect(lendScraper('r-sabelo')).resolves.toMatchObject({ loanIds: [expect.any(String)] });
  });

  it('refuses outright when the policy blocks it: everyone, or contractors only', async () => {
    pastLoan('r-sabelo', 12, daysFromNow(-5));
    pastLoan('r-bukho', 12, daysFromNow(-2));
    db.settings = { 'inventory.toolOverdueCheckout': 'block-contractors' };
    await expect(lendScraper('r-bukho', { overrideReason: 'Please' })).rejects.toMatchObject({
      code: 'INVALID_STATE', message: 'Bukho has 1 overdue tool: TL-0002 Scraper, 2 days late. Check it in or extend the loan before lending more.',
    });
    await expect(lendScraper('r-sabelo', { overrideReason: 'Short-handed' })).resolves.toBeDefined();
    db.settings = { 'inventory.toolOverdueCheckout': 'block' };
    await expect(lendScraper('r-sabelo', { overrideReason: 'Short-handed' })).rejects.toMatchObject({ code: 'INVALID_STATE' });
  });
});

describe('ToolLoanService.changeDueDate', () => {
  it('gives a later due date with a reason, keeps the history, and clears the overdue flag', async () => {
    const loanId = pastLoan('r-sabelo', 10, daysFromNow(-3));
    const newDue = day(daysFromNow(4));
    const res = await ToolLoanService.changeDueDate({ loanId, dueOn: newDue, reason: ' Shutdown over-ran ', actorId: 'u-1' });
    expect(res).toEqual({ loanId, dueOn: newDue, previousDueOn: day(daysFromNow(-3)), extensionId: expect.any(String) });
    expect(db.locks).toContain(`afrinov:tool:loan:${loanId}`);
    expect(db.audit).toEqual([expect.objectContaining({
      action: 'TOOL_LOAN_EXTEND', before: { dueOn: day(daysFromNow(-3)) }, after: { dueOn: newDue, reason: 'Shutdown over-ran', extensionId: res.extensionId },
    })]);
    expect((await tool('m-scraper')).loans[0]).toMatchObject({
      dueOn: newDue, state: 'ON_LOAN', overdue: false,
      extensions: [{ dueOn: newDue, previousDueOn: day(daysFromNow(-3)), reason: 'Shutdown over-ran', extendedBy: 'Vusi', extendedAt: expect.any(String) }],
    });
    // The loan row keeps the date agreed at check-out.
    expect(day(db.ledger.find((r) => r.id === loanId)!.dueOn!)).toBe(day(daysFromNow(-3)));
  });

  it('moves a date earlier too, and the most recent change wins over a later date', async () => {
    const loanId = pastLoan('r-sabelo', 2, daysFromNow(5));
    // A slip of the finger: a month out instead of a week.
    await ToolLoanService.changeDueDate({ loanId, dueOn: day(daysFromNow(26)), reason: 'Shutdown over-ran', actorId: 'u-1' });
    const fixed = await ToolLoanService.changeDueDate({ loanId, dueOn: day(daysFromNow(12)), reason: 'Wrong month picked', actorId: 'u-1' });
    expect(fixed).toMatchObject({ dueOn: day(daysFromNow(12)), previousDueOn: day(daysFromNow(26)) });
    expect((await tool('m-scraper')).loans[0]).toMatchObject({
      dueOn: day(daysFromNow(12)),
      extensions: [
        expect.objectContaining({ dueOn: day(daysFromNow(26)), previousDueOn: day(daysFromNow(5)) }),
        expect.objectContaining({ dueOn: day(daysFromNow(12)), previousDueOn: day(daysFromNow(26)), reason: 'Wrong month picked' }),
      ],
    });
    // Earlier than it was first agreed is fine too, down to today.
    await expect(ToolLoanService.changeDueDate({ loanId, dueOn: day(daysFromNow(0)), reason: 'Job finished early', actorId: 'u-1' })).resolves.toBeDefined();
    expect((await tool('m-scraper')).loans[0]).toMatchObject({ dueOn: day(daysFromNow(0)), state: 'DUE_SOON' });
  });

  it('refuses the same date, a date before today, or one past the longest loan', async () => {
    const loanId = pastLoan('r-sabelo', 10, daysFromNow(-3));
    const extend = (dueOn: string, canExceedMaxLoan = false) => ToolLoanService.changeDueDate({ loanId, dueOn, reason: 'Still needed', actorId: 'u-1', canExceedMaxLoan });
    await expect(extend(day(daysFromNow(-3)))).rejects.toMatchObject({ message: `The tool is already due back on ${dayText(day(daysFromNow(-3)))}.` });
    await expect(extend(day(daysFromNow(-1)))).rejects.toMatchObject({ message: 'The due date cannot be before today.' });
    // 30 days from when it went out, ten days ago.
    await expect(extend(day(daysFromNow(21)))).rejects.toMatchObject({ message: expect.stringContaining('at most 30 days') });
    await expect(extend(day(daysFromNow(21)), true)).resolves.toBeDefined();
    expect(db.extensions).toHaveLength(1);
  });

  it('refuses without a reason, and for anything but an open check-out', async () => {
    const loanId = pastLoan('r-sabelo', 2, daysFromNow(5));
    await expect(ToolLoanService.changeDueDate({ loanId, dueOn: day(daysFromNow(9)), reason: '  ', actorId: 'u-1' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(ToolLoanService.changeDueDate({ loanId: 'nope', dueOn: day(daysFromNow(9)), reason: 'x', actorId: 'u-1' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(ToolLoanService.changeDueDate({ loanId: db.ledger[0]!.id, dueOn: day(daysFromNow(9)), reason: 'x', actorId: 'u-1' })).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await ToolLoanService.checkIn({ actorId: 'u-1', lines: [{ loanId, quantity: 1, condition: 'GOOD' }] });
    await expect(ToolLoanService.changeDueDate({ loanId, dueOn: day(daysFromNow(9)), reason: 'x', actorId: 'u-1' }))
      .rejects.toMatchObject({ code: 'INVALID_STATE', message: expect.stringContaining('all back') });
  });
});

describe('ToolLoanService.history', () => {
  it('tells one loan in order: out, overdue, a new date, back late, with nothing stored for going overdue', async () => {
    const loanId = pastLoan('r-sabelo', 10, daysFromNow(-6));
    // It went overdue five days ago; the date was moved three days ago, to yesterday; it came back today.
    db.extensions.push({ id: 'ext-a', loanId, dueOn: new Date(`${day(daysFromNow(-1))}T00:00:00Z`), reason: 'Pour delayed', actorId: 'u-1', createdAt: daysFromNow(-3) });
    db.ledger.push({
      id: 'ret-a', materialId: 'm-scraper', locationId: 'l-store', type: 'LOAN_RETURN', quantity: D(1), actorId: 'u-1', postedAt: new Date(),
      reasonCode: 'DAMAGE', reasonNote: 'Bent blade', referenceType: 'ToolLoan', referenceId: loanId,
    });

    const h = await ToolLoanService.history(loanId);
    expect(h).toMatchObject({ loanId, sku: 'TL-0002', recipientName: 'Sabelo', quantity: '1', out: '0', dueOn: day(daysFromNow(-1)), state: null });
    expect(h.events.map((e) => e.kind)).toEqual(['CHECKED_OUT', 'BECAME_OVERDUE', 'DUE_DATE_CHANGED', 'BECAME_OVERDUE', 'CHECKED_IN']);
    expect(h.events[0]).toMatchObject({ dueOn: day(daysFromNow(-6)), by: 'Vusi' });
    expect(h.events[1]).toMatchObject({ at: `${day(daysFromNow(-5))}T00:00:00.000Z`, dueOn: day(daysFromNow(-6)) });
    expect(h.events[2]).toMatchObject({ dueOn: day(daysFromNow(-1)), previousDueOn: day(daysFromNow(-6)), reason: 'Pour delayed' });
    expect(h.events[4]).toMatchObject({ condition: 'DAMAGED', note: 'Bent blade', dueOn: day(daysFromNow(-1)), daysLate: 1 });
  });

  it('says how a loan still out stands today, and is only for check-outs', async () => {
    const loanId = pastLoan('r-sabelo', 1, daysFromNow(4));
    const h = await ToolLoanService.history(loanId);
    expect(h).toMatchObject({ out: '1', state: 'ON_LOAN', daysLate: -4 });
    expect(h.events.map((e) => e.kind)).toEqual(['CHECKED_OUT']);
    await expect(ToolLoanService.history(db.ledger[0]!.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

// Tools are counted in whole units; a loan from before the rule can still be closed off.
describe('ToolLoanService and whole units', () => {
  const loanOf = (quantity: number) => {
    const row: Row = { id: `tx-${++seq}`, materialId: 'm-scraper', locationId: 'l-store', type: 'LOAN', quantity: D(-quantity), actorId: 'u-1', recipientId: 'r-bukho', issueId: 'slip-old', postedAt: new Date() };
    db.ledger.push(row);
    return row.id;
  };

  // Qodo, PR #153: two lines of 0.5 are two loans of half a scraper, though they total 1.
  it('refuses part of a tool on any line of a check-out, whatever the lines total', async () => {
    await expect(ToolLoanService.checkOut({
      recipientId: 'r-sabelo', actorId: 'u-1',
      lines: [{ materialId: 'm-scraper', locationId: 'l-store', quantity: 0.5 }, { materialId: 'm-scraper', locationId: 'l-store', quantity: 0.5 }],
    })).rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: 'Scraper is counted in whole numbers (each). Enter 1, 2, 3 …' });
    expect(db.ledger.filter((r) => r.type === 'LOAN')).toEqual([]);
  });

  // Qodo, PR #153: a loan of 1.5 from before the rule could never be checked in in full.
  it('takes back the part-unit of a loan made in part-units, but no other part of one', async () => {
    const loanId = loanOf(1.5);
    await expect(ToolLoanService.checkIn({ actorId: 'u-1', lines: [{ loanId, quantity: 0.25, condition: 'GOOD' }] }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: 'Scraper is counted in whole numbers (each). Enter 1, 2, 3 …' });
    await ToolLoanService.checkIn({ actorId: 'u-1', lines: [{ loanId, quantity: 0.5, condition: 'DAMAGED', note: 'Half a set' }] });
    // What is left is whole now, so it comes back whole.
    await expect(ToolLoanService.checkIn({ actorId: 'u-1', lines: [{ loanId, quantity: 0.5, condition: 'GOOD' }] }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await ToolLoanService.checkIn({ actorId: 'u-1', lines: [{ loanId, quantity: 1, condition: 'GOOD' }] });
    expect(db.ledger.filter((r) => r.type === 'LOAN_RETURN').map((r) => r.quantity.toString())).toEqual(['0.5', '1']);
  });

  // Qodo, PR #153: lines adding up to a whole loan could still split it into part-tools.
  it('refuses to split a whole loan into part-tools, however the lines add up', async () => {
    const { loanIds: [loanId] } = await ToolLoanService.checkOut({ recipientId: 'r-bukho', actorId: 'u-1', lines: [{ materialId: 'm-scraper', locationId: 'l-store', quantity: 2 }] });
    await expect(ToolLoanService.checkIn({ actorId: 'u-1', lines: [
      { loanId: loanId!, quantity: 1.5, condition: 'GOOD' }, { loanId: loanId!, quantity: 0.5, condition: 'LOST', note: 'Half went missing' },
    ] })).rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: 'Scraper is counted in whole numbers (each). Enter 1, 2, 3 …' });
    expect(db.ledger.filter((r) => r.type === 'LOAN_RETURN' || r.type === 'ADJUSTMENT')).toEqual([]);
  });

  it('takes the whole of a part-unit loan in one go, split over lines', async () => {
    const loanId = loanOf(2.5);
    await ToolLoanService.checkIn({ actorId: 'u-1', lines: [{ loanId, quantity: 2, condition: 'GOOD' }, { loanId, quantity: 0.5, condition: 'DAMAGED', note: 'Snapped' }] });
    expect(db.ledger.filter((r) => r.type === 'LOAN_RETURN').map((r) => r.quantity.toString())).toEqual(['2', '0.5']);
  });
});
