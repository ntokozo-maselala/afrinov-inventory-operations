// Keeping the mapping file in step with a workbook that keeps changing: rows
// inserted so Product IDs move, lengths and tins counted in "each", a row with
// no location. Made-up rows only: the real workbook holds business data and
// never enters the repo.
import { describe, it, expect } from 'vitest';
import ExcelJS from 'exceljs';
import type { MaterialCategory } from '@prisma/client';
import { analyseWorkbook, PROBLEM_TEXT, type Analysis, type Problem, type ProblemCode } from './workbook-analysis.js';
import type { MainRow, NumberCell, WorkbookRead } from './workbook-reader.js';
import { applyMapping, readMappingSheets, suggestMapping, TO_BE_PLACED, type ItemMapping, type Mapping } from './mapping.js';
import { packFromName, refreshBlockedBy, refreshMapping, unitFromName } from './mapping-refresh.js';
import { renderReport } from './workbook-report.js';
import { kindsFrom, partUnitProblems } from './unit-check.js';

const n = (value: number | null): NumberCell => ({ value });
const kindOf = kindsFrom(null);
const codes = (problems: Problem[], code: ProblemCode) => problems.filter((p) => p.code === code);

function main(category: MaterialCategory, row: number, productId: string | null, name: string, location: string | null, qty: number): MainRow {
  return { category, sheet: `${category} Main`, row, productId, name, location, broughtForward: n(qty), currentStock: n(qty), in: n(0), out: n(0), requiredStock: n(5) };
}

function analyse(rows: MainRow[]): Analysis {
  const read: WorkbookRead = { mainRows: rows, summaryRows: [], summaryTotals: {}, summaryRowTotals: {}, missingSheets: [] };
  return analyseWorkbook(read);
}

const item = (oldProductId: string | null, itemName: string, locationAsWritten: string | null, sku: string, unitOfMeasure = 'each', extra: Partial<ItemMapping> = {}): ItemMapping =>
  ({ category: 'CONSUMABLES', oldProductId, itemName, locationAsWritten, sku, unitOfMeasure, serialNumber: null, ...extra });

const stores = { asWritten: 'Stores', platformName: 'Stores', type: 'STOREROOM', locatedIn: null };
const a2 = { asWritten: 'A-2', platformName: 'A-2', type: 'RACK', locatedIn: 'Stores' };

describe('the unit an item\'s name points to', () => {
  it('reads lengths, volumes and weights, and nothing from a plain name', () => {
    expect(unitFromName('Flat bar 50 X 6 6000MM')).toBe('m');
    expect(unitFromName('Pipe 50NB 2 X 300 LNG')).toBe('m');
    expect(unitFromName('Enamel paint white-5L')).toBe('l');
    expect(unitFromName('Cutting fluid 20 litre')).toBe('l');
    expect(unitFromName('Welding flux 25Kg')).toBe('kg');
    expect(unitFromName('Bolt M12')).toBeNull();
    expect(unitFromName('Dustpan set')).toBeNull();
  });

  it('needs a number with the measure: a word alone stays with a person', () => {
    expect(unitFromName('Cable length')).toBeNull();
    expect(unitFromName('Extension lead LNG')).toBeNull();
    expect(unitFromName('Tape measure metres')).toBeNull();
    expect(unitFromName('Tape 30 metres')).toBe('m');
  });
});

describe('when the mapping must not be refreshed', () => {
  it('waits while the mapping can\'t be read, or the workbook is missing a sheet or an item name', () => {
    const fine = analyse([main('CONSUMABLES', 2, 'P-001', 'Grinding disc', 'Stores', 1)]);
    expect(refreshBlockedBy(fine, [])).toBeNull();
    expect(refreshBlockedBy(fine, [{ code: 'MAPPING_ROW_INVALID', detail: 'Unknown category' }])).toMatch(/can't read/);
    expect(refreshBlockedBy({ ...fine, problems: [{ code: 'MISSING_SHEET', detail: 'gone' }] }, [])).toMatch(/missing a sheet/);
    expect(refreshBlockedBy({ ...fine, problems: [{ code: 'MISSING_NAME', detail: 'Current Stock 3' }] }, [])).toMatch(/item name/);
    // Problems that leave every row in place don't stop it.
    expect(refreshBlockedBy(fine, [{ code: 'MAPPING_COLUMN_MISSING', detail: 'old file' }])).toBeNull();
  });

  it('waits when a column header was renamed, rather than replace every reviewed row', async () => {
    const a = analyse([main('CONSUMABLES', 2, 'P-001', 'Grinding disc', 'Stores', 1)]);
    const wb = new ExcelJS.Workbook();
    const items = wb.addWorksheet('Items');
    items.addRow(['Category', 'Old Product ID', 'Item description', 'Location as written', 'New SKU', 'Unit of measure']);
    items.addRow(['Consumables', 'P-001', 'Grinding disc', 'Stores', 'DISC-1', 'box']);
    const locations = wb.addWorksheet('Locations');
    locations.addRow(['Location as written', 'Rows', 'Platform location', 'Type', 'Located in']);
    locations.addRow(['Stores', 1, 'Stores', 'STOREROOM', null]);
    const read = readMappingSheets(wb);
    expect(read.problems).toContainEqual(expect.objectContaining({ code: 'MAPPING_HEADER_MISSING', sheet: 'Items', detail: 'No "Item name" column' }));
    expect(PROBLEM_TEXT.MAPPING_HEADER_MISSING.severity).toBe('error');
    expect(read.mapping.items).toEqual([]);
    expect(refreshBlockedBy(a, read.problems, read.mapping)).toMatch(/column/);
  });

  it('waits when a required column appears twice, as a blank copy would pass for the reviewed one', () => {
    const wb = new ExcelJS.Workbook();
    const items = wb.addWorksheet('Items');
    items.addRow(['Category', 'Old Product ID', 'Item name', 'Location as written', 'New SKU', 'Unit of measure', 'New SKU']);
    items.addRow(['Consumables', 'P-001', 'Grinding disc', 'Stores', 'DISC-1', 'box', null]);
    const locations = wb.addWorksheet('Locations');
    locations.addRow(['Location as written', 'Rows', 'Platform location', 'Type', 'Located in']);
    const read = readMappingSheets(wb);
    expect(read.problems).toContainEqual(expect.objectContaining({ code: 'MAPPING_HEADER_MISSING', sheet: 'Items', detail: 'Two or more "New SKU" columns' }));
    const a = analyse([main('CONSUMABLES', 2, 'P-001', 'Grinding disc', 'Stores', 1)]);
    expect(refreshBlockedBy(a, read.problems, read.mapping)).toMatch(/column/);
  });

  it('waits when the mapping has no item rows at all', () => {
    const a = analyse([main('CONSUMABLES', 2, 'P-001', 'Grinding disc', 'Stores', 1)]);
    expect(refreshBlockedBy(a, [], { items: [], locations: [stores] })).toMatch(/no item rows/);
  });
});

describe('the dry-run report after a refresh', () => {
  it('lists each row left out, with its SKU, not only how many', () => {
    const before: Mapping = { items: [item('P-020', 'Welding rods 3.2mm', 'A-2', 'CON-0010', 'pack'), item('P-021', 'Welding torch 4m', 'Stores', 'CON-0011')], locations: [stores, a2] };
    const a = analyse([main('CONSUMABLES', 30, 'P-021', 'Welding torch 4m', 'Stores', 2)]);
    const r = refreshMapping(a, before, kindOf)!;
    const report = renderReport(a, {
      file: 'workbook.xlsm', generatedAt: new Date('2026-12-01T08:00:00Z'),
      mapping: { file: 'mapping.xlsx', created: false, result: applyMapping(a, r.mapping), refreshed: { backup: 'mapping-before-refresh.xlsx', summary: r.summary, removedRows: r.removedRows } },
    });
    expect(report).toContain('- Left out, as the workbook no longer has them: 1');
    expect(report).toContain('| Consumables | P-020 | Welding rods 3.2mm | A-2 | CON-0010 | pack |');
  });
});

describe('a place spelt another way', () => {
  it('keeps the SKU of a row whose place is now spelt differently, and maps the new spelling like the old', () => {
    // "A-2" became "A2" on every row: the rack and its room are kept.
    const before: Mapping = { items: [item('P-010', 'Grinding disc', 'A-2', 'DISC-1', 'box')], locations: [stores, a2] };
    const a = analyse([main('CONSUMABLES', 2, 'P-010', 'Grinding disc', 'A2', 4)]);
    const r = refreshMapping(a, before, kindOf)!;
    expect(r.summary).toEqual({ carried: 1, added: 0, unitsChanged: 0, removed: 0, locationsAdded: 1 });
    expect(r.mapping.items).toEqual([expect.objectContaining({ sku: 'DISC-1', unitOfMeasure: 'box', locationAsWritten: 'A2', check: 'Location now written "A2" (was "A-2"): SKU kept' })]);
    expect(r.mapping.locations).toContainEqual(expect.objectContaining({ asWritten: 'A2', platformName: 'A-2', type: 'RACK', locatedIn: 'Stores' }));
    const applied = applyMapping(a, r.mapping);
    expect(applied.problems.filter((p) => PROBLEM_TEXT[p.code].severity === 'error')).toEqual([]);
    expect(applied.locations).toContainEqual({ name: 'A-2', type: 'RACK', parent: 'Stores' });
  });
});

describe('what the refresh never drops or leaves half done', () => {
  it('keeps a row repeated in the mapping itself, so the dry run still blocks on it', () => {
    const a = analyse([main('CONSUMABLES', 2, 'P-001', 'Grinding disc', 'Stores', 1), main('CONSUMABLES', 3, 'P-002', 'New flap disc', 'Stores', 1)]);
    const twice = item('P-001', 'Grinding disc', 'Stores', 'CON-0001');
    const r = refreshMapping(a, { items: [twice, { ...twice, sku: 'CON-0009' }], locations: [stores] }, kindOf)!;
    expect(r.summary.removed).toBe(0);
    expect(r.mapping.items.filter((m) => m.itemName === 'Grinding disc')).toHaveLength(2);
    expect(codes(applyMapping(a, r.mapping).problems, 'MAPPING_ROW_INVALID')).toEqual([expect.objectContaining({ detail: expect.stringMatching(/^Same row as mapping row/) })]);
  });

  it('gives "To be placed" its type when the row names it but has none', () => {
    const a = analyse([main('CONSUMABLES', 5, 'P-040', 'Cable ties 100mm', null, 0)]);
    const r = refreshMapping(a, {
      items: [item('P-040', 'Cable ties 100mm', null, 'CON-0001')],
      locations: [{ asWritten: null, platformName: TO_BE_PLACED, type: null, locatedIn: null }],
    }, kindOf)!;
    expect(r.mapping.locations).toEqual([expect.objectContaining({ asWritten: null, platformName: TO_BE_PLACED, type: 'STOREROOM' })]);
    expect(codes(applyMapping(a, r.mapping).problems, 'MAPPING_LOCATION_INVALID')).toEqual([]);
  });
});

describe('refreshing the mapping file', () => {
  it('changes nothing when the mapping still matches the workbook', () => {
    const a = analyse([main('CONSUMABLES', 2, 'P-001', 'Grinding disc', 'Stores', 10)]);
    expect(refreshMapping(a, { items: [item('P-001', 'Grinding disc', 'Stores', 'CON-0001')], locations: [stores] }, kindOf)).toBeNull();
  });

  it('keeps an item\'s SKU and unit when rows were inserted and its Product ID moved', () => {
    // At first P-020 was welding rods and P-021 a torch; then a row went in
    // above, so the torch is P-020 and new solder wire took P-021.
    const before: Mapping = {
      items: [item('P-020', 'Welding rods 3.2mm', 'A-2', 'CON-0010', 'pack'), item('P-021', 'Welding torch 4m', 'Stores', 'CON-0011')],
      locations: [stores, a2],
    };
    const a = analyse([
      main('CONSUMABLES', 30, 'P-020', 'Welding torch 4m', 'Stores', 2),
      main('CONSUMABLES', 31, 'P-021', 'Solder wire 1mm', 'Stores', 4),
    ]);
    // Today this blocks, row by row.
    expect(codes(applyMapping(a, before).problems, 'UNMAPPED_ITEM')).toHaveLength(2);

    const r = refreshMapping(a, before, kindOf)!;
    expect(r.summary).toEqual({ carried: 1, added: 1, unitsChanged: 0, removed: 1, locationsAdded: 0 });
    expect(r.mapping.items).toEqual([
      expect.objectContaining({ oldProductId: 'P-020', itemName: 'Welding torch 4m', sku: 'CON-0011', unitOfMeasure: 'each', check: 'Product ID changed from P-021 to P-020: SKU kept' }),
      expect.objectContaining({ oldProductId: 'P-021', itemName: 'Solder wire 1mm', sku: 'CON-0012', unitOfMeasure: 'each', check: 'New row in the workbook: check the SKU and unit' }),
    ]);
    expect(r.removedRows.map((m) => m.itemName)).toEqual(['Welding rods 3.2mm']);

    const applied = applyMapping(a, r.mapping);
    expect(applied.problems.filter((p) => p.code === 'UNMAPPED_ITEM' || p.code === 'UNUSED_MAPPING_ROW')).toEqual([]);
    expect(codes(applied.problems, 'MAPPING_ROW_SUGGESTED')).toHaveLength(2);
    expect(applied.materials.map((m) => m.sku)).toEqual(['CON-0011', 'CON-0012']);
  });

  it('keeps every choice made on a row that still matches, including its note until it is cleared', () => {
    const a = analyse([main('CONSUMABLES', 2, 'P-001', 'Grinding disc', 'Stores', 10), main('CONSUMABLES', 3, 'P-002', 'New flap disc', 'Stores', 1)]);
    const r = refreshMapping(a, { items: [item('P-001', 'Grinding disc', 'Stores', 'DISC-115', 'box', { check: 'Asked the buyer' })], locations: [stores] }, kindOf)!;
    expect(r.mapping.items[0]).toEqual(expect.objectContaining({ sku: 'DISC-115', unitOfMeasure: 'box', check: 'Asked the buyer' }));
    expect(r.mapping.items[1]!.sku).toBe('CON-0001');
  });

  it('gives a length or a tin held in part a measured unit, but leaves a plain name to a person', () => {
    const a = analyse([
      main('PROJECT_MATERIAL', 2, 'P-300', 'Flat bar 50 X 6 6000MM', 'Machine shop', 2.5),
      main('CONSUMABLES', 3, 'P-150', 'Enamel paint white-5L', 'Paint shop', 1.5),
      main('CONSUMABLES', 4, 'P-900', 'Bolt M12', 'Stores', 2.5),
    ]);
    const shops = [
      { asWritten: 'Machine shop', platformName: 'Machine shop', type: 'SHOP_FLOOR_AREA', locatedIn: null },
      { asWritten: 'Paint shop', platformName: 'Paint shop', type: 'SHOP_FLOOR_AREA', locatedIn: null },
      stores,
    ];
    const before = { ...suggestMapping(a), locations: shops };
    // Today: three part units on counted items, all blocking.
    expect(codes(partUnitProblems(applyMapping(a, before).materials, kindOf), 'PART_UNIT')).toHaveLength(3);

    const r = refreshMapping(a, before, kindOf)!;
    expect(r.summary.unitsChanged).toBe(2);
    expect(r.mapping.items.map((m) => m.unitOfMeasure)).toEqual(['m', 'l', 'each']);
    // The length is taken as metres; the tin is a pack of 5 l, so 1.5 tins are 7.5 l (ADR-048).
    expect(r.mapping.items[0]).not.toHaveProperty('packSize');
    expect(r.mapping.items[1]).toEqual(expect.objectContaining({
      packSize: 5, packLabel: 'pack', check: 'Unit set to l, one pack being 5 l: 1.5 packs become 7.5 l',
    }));
    const applied = applyMapping(a, r.mapping);
    expect(applied.materials.find((m) => m.name === 'Enamel paint white-5L')).toEqual(expect.objectContaining({
      unitOfMeasure: 'l', packSize: 5, packLabel: 'pack', balances: [{ location: 'Paint shop', quantity: 7.5 }],
    }));
    const left = partUnitProblems(applied.materials, kindOf);
    expect(left).toEqual([expect.objectContaining({ code: 'PART_UNIT', name: 'Bolt M12' })]);
  });

  it('reads the pack and its container from the name, and finds none in a length or a plain name', () => {
    expect(packFromName('Enamel paint white-5L', 'l')).toEqual({ size: 5, label: 'pack' });
    expect(packFromName('Thinners 25 litre drum', 'l')).toEqual({ size: 25, label: 'drum' });
    expect(packFromName('Cement 50kg bags', 'kg')).toEqual({ size: 50, label: 'bag' });
    expect(packFromName('Welding flux 2,5Kg tin', 'kg')).toEqual({ size: 2.5, label: 'tin' });
    expect(packFromName('Paint white', 'l')).toBeNull();
  });

  it('changes the unit on an item\'s other row with it, so the item keeps one unit', () => {
    const a = analyse([
      main('PROJECT_MATERIAL', 2, 'P-300', 'Flat bar 6000MM', 'Machine shop', 2.5),
      main('PROJECT_MATERIAL', 3, 'P-300', 'Flat bar 6000MM', 'Stores', 2),
    ]);
    const before: Mapping = {
      items: [
        item('P-300', 'Flat bar 6000MM', 'Machine shop', 'PRJ-0003', 'each', { category: 'PROJECT_MATERIAL' }),
        item('P-300', 'Flat bar 6000MM', 'Stores', 'PRJ-0003', 'each', { category: 'PROJECT_MATERIAL' }),
      ],
      locations: [{ asWritten: 'Machine shop', platformName: 'Machine shop', type: 'SHOP_FLOOR_AREA', locatedIn: null }, stores],
    };
    const r = refreshMapping(a, before, kindOf)!;
    expect(r.mapping.items.map((m) => m.unitOfMeasure)).toEqual(['m', 'm']);
    expect(codes(applyMapping(a, r.mapping).problems, 'SKU_CONFLICT')).toEqual([]);
  });

  it('sends items with no location to "To be placed", unless the mapping already says where', () => {
    const a = analyse([main('CONSUMABLES', 5, 'P-040', 'Cable ties 100mm', null, 0), main('CONSUMABLES', 6, 'P-041', 'Grinding disc', 'Stores', 1)]);
    const items = [item('P-040', 'Cable ties 100mm', null, 'CON-0001'), item('P-041', 'Grinding disc', 'Stores', 'CON-0002')];

    const fresh = refreshMapping(a, { items, locations: [stores] }, kindOf)!;
    expect(fresh.mapping.locations).toContainEqual(expect.objectContaining({ asWritten: null, platformName: TO_BE_PLACED, type: 'STOREROOM' }));
    const applied = applyMapping(a, fresh.mapping);
    expect(codes(applied.problems, 'UNMAPPED_LOCATION')).toEqual([]);
    expect(codes(applied.problems, 'ITEM_TO_BE_PLACED')).toEqual([expect.objectContaining({ productId: 'P-040' })]);

    // Decided earlier: with no location means Stores. That stands.
    const decided = { items, locations: [stores, { asWritten: null, platformName: 'Stores', type: 'STOREROOM', locatedIn: null }] };
    expect(refreshMapping(a, decided, kindOf)).toBeNull();
  });

  it('maps a new spelling of a known place the same way, and asks about a place never seen', () => {
    const a = analyse([
      main('CONSUMABLES', 2, 'P-001', 'Grinding disc', 'Stores', 1),
      main('CONSUMABLES', 3, 'P-002', 'Cutting disc', 'STORES', 1),
      main('CONSUMABLES', 4, 'P-003', 'Paint brush', 'Back shelf', 1),
    ]);
    const items = [item('P-001', 'Grinding disc', 'Stores', 'CON-0001'), item('P-002', 'Cutting disc', 'STORES', 'CON-0002'), item('P-003', 'Paint brush', 'Back shelf', 'CON-0003')];
    const r = refreshMapping(a, { items, locations: [stores] }, kindOf)!;
    expect(r.summary.locationsAdded).toBe(2);
    expect(r.mapping.locations).toEqual(expect.arrayContaining([
      expect.objectContaining({ asWritten: 'STORES', platformName: 'Stores', type: 'STOREROOM', check: 'New spelling of "Stores": mapped the same way' }),
      expect.objectContaining({ asWritten: 'Back shelf', platformName: 'Back shelf', type: 'STOREROOM', check: 'New location in the workbook: check its name, type and room' }),
    ]));
    expect(codes(applyMapping(a, r.mapping).problems, 'UNMAPPED_LOCATION')).toEqual([]);
  });
});
