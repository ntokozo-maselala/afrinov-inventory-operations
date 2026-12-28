import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma, type Material } from '@prisma/client';
import { MonthEndService } from './month-end.service.js';

const mocks = vi.hoisted(() => ({
  balances: vi.fn(), materials: vi.fn(), locations: vi.fn(), projects: vi.fn(), setting: vi.fn(), consumption: vi.fn(),
}));
// Closed months and projects' audit records: none unless a test adds some.
const records = vi.hoisted(() => ({ closes: [] as Array<{ month: string; closedAt: Date; closedBy: { name: string } }>, audit: [] as Array<{ entityId: string; createdAt: Date; before: unknown; after: unknown }> }));
// Tools out on loan, per item (see tool-loans.ts); none unless a test lends some.
const loans = vi.hoisted(() => ({ out: new Map<string, number>() }));
vi.mock('../../shared/inventory/tool-loans.js', async () => {
  const { Prisma } = await import('@prisma/client');
  return { onLoanByMaterial: async () => new Map([...loans.out].map(([k, v]) => [k, new Prisma.Decimal(v)])) };
});
vi.mock('../../shared/db.js', () => ({ prisma: {
  inventoryTransaction: { groupBy: mocks.balances },
  material: { findMany: mocks.materials }, location: { findMany: mocks.locations }, project: { findMany: mocks.projects },
  // No month is closed here (system audit G1).
  monthClose: { findUnique: async () => null, findMany: async () => records.closes },
  auditLogEntry: { findMany: async () => records.audit },
} }));
vi.mock('../settings/settings.service.js', () => ({ SettingsService: { getValue: mocks.setting } }));
vi.mock('./consumption.service.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('./consumption.service.js')>(), ConsumptionService: { report: mocks.consumption },
}));

type ReportMaterial = Pick<Material, 'id' | 'sku' | 'name' | 'category' | 'requiredStock' | 'unitCost' | 'unitOfMeasure' | 'active'> & { projectNumber?: string | null };
const material = (id: string, overrides: Partial<ReportMaterial> = {}): ReportMaterial => ({
  id, sku: `CON-${id}`, name: `Item ${id}`, category: 'CONSUMABLES',
  requiredStock: new Prisma.Decimal(10), unitCost: new Prisma.Decimal(2), unitOfMeasure: 'each', active: true, ...overrides,
});
const balance = (materialId: string, quantity: number | null, locationId = 'a', heldForProject: string | null = null) => ({
  materialId, locationId, heldForProject, _sum: { quantity: quantity === null ? null : new Prisma.Decimal(quantity) },
});
const used = (sku: string, value: number | null, category = 'CONSUMABLES') => ({ sku, name: sku, category, unitOfMeasure: 'kg', used: 3, value });

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-09T10:00:00Z'));
  mocks.balances.mockResolvedValue([]);
  mocks.materials.mockResolvedValue([]);
  mocks.locations.mockResolvedValue([{ id: 'a', name: 'A-1' }, { id: 'b', name: 'B-2' }]);
  mocks.setting.mockImplementation(async (key: string) => ({
    'general.defaultCurrency': 'USD', 'inventory.urgentBelowPercent': 20, 'inventory.warningBelowPercent': 40,
  })[key]);
  mocks.consumption.mockResolvedValue({ items: [] });
});
afterEach(() => vi.useRealTimers());

describe('MonthEndService.report', () => {
  it('requests all ledger history strictly before next month and usage within the chosen month', async () => {
    const report = await MonthEndService.report({ month: '2026-09' });
    expect(mocks.balances).toHaveBeenCalledExactlyOnceWith({
      by: ['materialId', 'locationId', 'heldForProject'], where: { postedAt: { lt: new Date('2026-10-01T00:00:00+02:00') } }, _sum: { quantity: true },
    });
    expect(mocks.consumption).toHaveBeenCalledExactlyOnceWith({ from: '2026-09-01', to: '2026-09-30' });
    expect(report).toEqual({
      month: '2026-09', from: '2026-09-01', to: '2026-09-30', generatedAt: '2026-10-09T10:00:00.000Z',
      currency: 'USD', bands: { urgentBelowPercent: 20, warningBelowPercent: 40 }, categories: [], projects: [],
      total: { items: 0, itemsInStock: 0, value: 0, urgent: 0, warning: 0, usedValue: 0, unpriced: 0, usedUnpriced: 0, onLoan: 0 },
      // An open month, worked out now at today's prices (system audit G1).
      valuedAt: 'TODAY', closed: null, keptMonths: [],
    });
  });

  it.each([
    { month: '2026-00' }, { month: '2026-11' }, { month: '2026-9' },
    { from: '2026-10-10', to: '2026-10-16' }, { from: '2026-09-08', to: '2026-09-01' }, { from: '2026-09-01' },
  ])('rejects %j before reading any dependencies', async (q) => {
    await expect(MonthEndService.report(q)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    for (const mock of Object.values(mocks)) expect(mock).not.toHaveBeenCalled();
  });

  it('reports a range of days: stock as at midnight after the last day, usage within it', async () => {
    const report = await MonthEndService.report({ from: '2026-09-07', to: '2026-09-13', month: '2026-01' });
    expect(mocks.balances).toHaveBeenCalledExactlyOnceWith({
      by: ['materialId', 'locationId', 'heldForProject'], where: { postedAt: { lt: new Date('2026-09-14T00:00:00+02:00') } }, _sum: { quantity: true },
    });
    expect(mocks.consumption).toHaveBeenCalledExactlyOnceWith({ from: '2026-09-07', to: '2026-09-13' });
    expect(report).toMatchObject({ month: null, from: '2026-09-07', to: '2026-09-13' });
  });

  it('combines locations, ignores zero and null balances, and rounds fractional stock and money', async () => {
    mocks.materials.mockResolvedValue([material('1', { requiredStock: new Prisma.Decimal(3), unitCost: new Prisma.Decimal(1.23) })]);
    mocks.balances.mockResolvedValue([balance('1', 0.23456, 'b'), balance('1', 1, 'a'), balance('1', 0, 'empty'), balance('1', null, 'null')]);
    mocks.consumption.mockResolvedValue({ items: [used('CON-1', 3.69)] });
    const category = (await MonthEndService.report({ month: '2026-09' })).categories[0]!;
    expect(category.items).toEqual([{
      sku: 'CON-1', name: 'Item 1', location: 'A-1 (1), B-2 (0.2346)', requiredStock: 3, currentStock: 1.2346,
      unitCost: 1.23, value: 1.52, percentOfRequired: 0.4115, reorderQuantity: 1.7654, status: 'OK', project: undefined, unit: 'each', onLoan: 0,
    }]);
    expect(category.used).toEqual([{ sku: 'CON-1', name: 'CON-1', location: 'A-1 (1), B-2 (0.2346)', used: 3, value: 3.69, unit: 'kg' }]);
  });

  it('retains inactive stock and deficits, omits inactive empty items, and sorts SKUs numerically', async () => {
    mocks.materials.mockResolvedValue([
      material('10', { active: false }), material('2', { active: false }), material('3', { active: false }), material('1'),
    ]);
    mocks.balances.mockResolvedValue([balance('10', -2, 'missing'), balance('2', 12), balance('3', 0)]);
    const category = (await MonthEndService.report({ month: '2026-09' })).categories[0]!;
    expect(category.items.map((i) => i.sku)).toEqual(['CON-1', 'CON-2', 'CON-10']);
    expect(category.items[0]).toMatchObject({ location: '', currentStock: 0, status: 'URGENT' });
    expect(category.items[1]).toMatchObject({ location: 'A-1', currentStock: 12, reorderQuantity: -2, status: 'OK' });
    expect(category.items[2]).toMatchObject({ location: '—', currentStock: -2, value: -4, reorderQuantity: 12, status: 'URGENT' });
    expect(category).toMatchObject({ itemsInStock: 1, urgent: 2, warning: 0, value: 20 });
  });

  it('keeps missing prices distinct from zero prices and unset required stock distinct from shortages', async () => {
    mocks.materials.mockResolvedValue([
      material('1', { unitCost: null, requiredStock: new Prisma.Decimal(0) }),
      material('2', { unitCost: new Prisma.Decimal(0) }),
    ]);
    mocks.balances.mockResolvedValue([balance('1', 5), balance('2', 2)]);
    const report = await MonthEndService.report({ month: '2026-09' });
    expect(report.categories[0]!.items[0]).toMatchObject({ unitCost: null, value: null, percentOfRequired: null, reorderQuantity: null, status: 'NOT_SET' });
    expect(report.categories[0]!.items[1]).toMatchObject({ unitCost: 0, value: 0, percentOfRequired: 0.2, status: 'WARNING' });
    // The unpriced item in stock is counted, not valued (F15-3).
    expect(report.total).toEqual({ items: 2, itemsInStock: 2, value: 0, urgent: 0, warning: 1, usedValue: 0, unpriced: 1, usedUnpriced: 0, onLoan: 0 });
  });

  it.each([[2.4999, 'URGENT'], [2.5, 'WARNING'], [5.9999, 'WARNING'], [6, 'OK']] as const)(
    'uses configured status boundaries at stock %s', async (quantity, status) => {
      mocks.setting.mockImplementation(async (key: string) => ({
        'general.defaultCurrency': 'EUR', 'inventory.urgentBelowPercent': 25, 'inventory.warningBelowPercent': 60,
      })[key]);
      mocks.materials.mockResolvedValue([material('1')]);
      mocks.balances.mockResolvedValue([balance('1', quantity)]);
      const report = await MonthEndService.report({ month: '2026-09' });
      expect(report.categories[0]!.items[0]!.status).toBe(status);
      expect(report.currency).toBe('EUR');
      expect(report.bands).toEqual({ urgentBelowPercent: 25, warningBelowPercent: 60 });
    },
  );

  it('keeps usage-only categories, sorts usage, and totals categories without counting unpriced usage', async () => {
    mocks.materials.mockResolvedValue([material('tool', { category: 'TOOLS' }), material('1')]);
    mocks.balances.mockResolvedValue([balance('tool', 4), balance('1', 1)]);
    mocks.consumption.mockResolvedValue({ items: [used('OLD-10', null, 'PROJECT_MATERIAL'), used('CON-1', 2.35), used('OLD-2', 3.45, 'PROJECT_MATERIAL')] });
    const report = await MonthEndService.report({ month: '2026-09' });
    expect(report.categories.map((c) => c.category)).toEqual(['CONSUMABLES', 'PROJECT_MATERIAL', 'TOOLS']);
    expect(report.categories[1]).toMatchObject({ items: [], itemsInStock: 0, value: 0, usedValue: 3.45 });
    expect(report.categories[1]!.used).toEqual([
      { sku: 'OLD-2', name: 'OLD-2', location: '', used: 3, value: 3.45, unit: 'kg' },
      { sku: 'OLD-10', name: 'OLD-10', location: '', used: 3, value: null, unit: 'kg' },
    ]);
    expect(report.total).toEqual({ items: 2, itemsInStock: 2, value: 10, urgent: 1, warning: 0, usedValue: 5.8, unpriced: 0, usedUnpriced: 1, onLoan: 0 });
  });

  // Project Material Through the Store Roadmap, Phase 2: stock received
  // against a project order is that project's, not the store's.
  // F15-2: a live range names the closed months whose stock used is at kept costs.
  it('names the closed months inside a live range', async () => {
    records.closes = [
      { month: '2026-09', closedAt: new Date('2026-10-01T06:00:00Z'), closedBy: { name: 'Admin' } },
      { month: '2026-08', closedAt: new Date('2026-09-01T06:00:00Z'), closedBy: { name: 'Admin' } },
      { month: '2026-06', closedAt: new Date('2026-07-01T06:00:00Z'), closedBy: { name: 'Admin' } },
    ];
    try {
      expect((await MonthEndService.report({ from: '2026-08-15', to: '2026-10-05' })).keptMonths).toEqual(['2026-08', '2026-09']);
    } finally { records.closes = []; }
  });

  // F15-3 and F15-4: unpriced items and tools on loan are counted where they leave the value.
  it('counts unpriced stock and tools on loan per category and in total', async () => {
    mocks.materials.mockResolvedValue([
      material('1', { unitCost: null }),
      { ...material('T', { category: 'TOOLS', requiredStock: new Prisma.Decimal(3), unitCost: new Prisma.Decimal(2100) }), sku: 'TL-1' },
    ]);
    mocks.balances.mockResolvedValue([balance('1', 4), balance('T', 1)]);
    loans.out.set('T', 2);
    const report = await MonthEndService.report({ month: '2026-09' }).finally(() => loans.out.clear());
    expect(report.categories[0]).toMatchObject({ unpriced: 1, value: 0 });
    expect(report.categories[1]).toMatchObject({ onLoan: 2, value: 2100 });
    expect(report.categories[1]!.items[0]).toMatchObject({ currentStock: 1, onLoan: 2, percentOfRequired: 1, unit: 'each' });
    expect(report.total).toMatchObject({ unpriced: 1, onLoan: 2 });
  });

  // F15-11: a past period gives each project's status then, from its audit records.
  it('gives a project its status at the end of a past period, and today\'s beside it', async () => {
    mocks.materials.mockResolvedValue([
      { ...material('F', { category: 'PROJECT_MATERIAL', requiredStock: new Prisma.Decimal(0) }), sku: 'PM-F', projectNumber: 'SAMPLE-730', project: { name: 'Chute repair', status: 'COMPLETED' } },
      { ...material('G', { category: 'PROJECT_MATERIAL', requiredStock: new Prisma.Decimal(0) }), sku: 'PM-G', projectNumber: 'SAMPLE-740', project: { name: 'Hopper', status: 'ACTIVE' } },
    ]);
    mocks.balances.mockResolvedValue([balance('F', 1), balance('G', 2)]);
    records.audit = [
      { entityId: 'SAMPLE-730', createdAt: new Date('2026-08-01T08:00:00Z'), before: null, after: { status: 'PLANNING' } },
      { entityId: 'SAMPLE-730', createdAt: new Date('2026-09-10T08:00:00Z'), before: { status: 'PLANNING' }, after: { status: 'ACTIVE' } },
      { entityId: 'SAMPLE-730', createdAt: new Date('2026-10-05T08:00:00Z'), before: { status: 'ACTIVE' }, after: { status: 'COMPLETED' } },
    ];
    try {
      const report = await MonthEndService.report({ month: '2026-09' });
      expect(report.projects).toEqual([
        expect.objectContaining({ projectNumber: 'SAMPLE-730', status: 'ACTIVE', statusNow: 'COMPLETED' }),
        expect.objectContaining({ projectNumber: 'SAMPLE-740', status: 'ACTIVE' }),
      ]);
      expect(report.projects[1]).not.toHaveProperty('statusNow');
    } finally { records.audit = []; }
  });

  it('keeps stock held for a project out of Stores figures and puts it under the project that holds it', async () => {
    mocks.materials.mockResolvedValue([
      material('1'),
      { ...material('BEAM', { category: 'PROJECT_MATERIAL', requiredStock: new Prisma.Decimal(0) }), sku: 'PRJ-BEAM', projectNumber: 'AFRI-1325', project: { name: 'Plant upgrade', status: 'ACTIVE' } },
    ]);
    mocks.balances.mockResolvedValue([
      balance('1', 2), balance('1', 2, 'b', 'AFRI-1402'),
      balance('BEAM', 3), balance('BEAM', 4, 'a', 'AFRI-1325'), balance('BEAM', 6, 'b', 'AFRI-1402'),
    ]);
    mocks.projects.mockResolvedValue([{ projectNumber: 'AFRI-1402', name: 'Door rails', status: 'ACTIVE' }]);
    const report = await MonthEndService.report({ month: '2026-09' });

    // A Stores item counts its Stores stock only: 2 of 10 still wants re-ordering.
    expect(report.categories[0]!.items).toEqual([expect.objectContaining({ sku: 'CON-1', location: 'A-1', currentStock: 2, value: 4, reorderQuantity: 8, status: 'WARNING' })]);
    // Project stock: a line per project holding it. The leftover keeps the item's project;
    // the Stores item bought for AFRI-1402 is that project's material.
    expect(report.categories[1]!.items.map((i) => [i.sku, i.project, i.location, i.currentStock])).toEqual([
      ['PRJ-BEAM', 'AFRI-1325', 'A-1', 7],
      ['CON-1', 'AFRI-1402', 'B-2', 2],
      ['PRJ-BEAM', 'AFRI-1402', 'B-2', 6],
    ]);
    expect(report.projects).toEqual([
      { projectNumber: 'AFRI-1325', name: 'Plant upgrade', status: 'ACTIVE', items: 1, itemsInStock: 1, value: 14 },
      { projectNumber: 'AFRI-1402', name: 'Door rails', status: 'ACTIVE', items: 2, itemsInStock: 2, value: 16 },
    ]);
    // Required Stock is the store's measure: 2 of the Stores item's 10, held for a
    // project, raises no status or re-order (Qodo, PR #143).
    expect(report.categories[1]!.items.find((i) => i.sku === 'CON-1')).toMatchObject({ requiredStock: 0, status: 'NOT_SET', percentOfRequired: null, reorderQuantity: null });
    expect(report.categories[1]).toMatchObject({ urgent: 0, warning: 0 });
    expect(mocks.projects).toHaveBeenCalledWith(expect.objectContaining({ where: { projectNumber: { in: ['AFRI-1402'] } } }));
  });

  it('propagates dependency failures instead of returning a partial report', async () => {
    const failure = new Error('Ledger unavailable');
    mocks.balances.mockRejectedValue(failure);
    await expect(MonthEndService.report({ month: '2026-09' })).rejects.toBe(failure);
  });
});
