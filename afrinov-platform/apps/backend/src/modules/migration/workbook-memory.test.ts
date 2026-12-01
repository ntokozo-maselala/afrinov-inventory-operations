// What the import keeps of the workbook (ADR-048), short of the database:
// packs read from the mapping file and turned into the item's unit, the codes,
// rows and spellings planned for each item, which review problems are kept as
// data exceptions, and places the platform already knows. Made-up rows only.
import { describe, it, expect } from 'vitest';
import ExcelJS from 'exceljs';
import type { MaterialCategory } from '@prisma/client';
import { analyseWorkbook, PROBLEM_TEXT, type Analysis, type Problem } from './workbook-analysis.js';
import type { MainRow, NumberCell, SummaryRow, WorkbookRead } from './workbook-reader.js';
import { applyMapping, isStorablePackSize, readMappingSheets, suggestMapping, writeMappingFile, type ItemMapping, type KnownPlace, type Mapping } from './mapping.js';
import { refreshMapping } from './mapping-refresh.js';
import { kindsFrom, partUnitProblems } from './unit-check.js';
import { DATA_EXCEPTION_KINDS, exceptionsFrom, locationOf, materialOf } from './data-exceptions.js';

const n = (value: number | null): NumberCell => ({ value });
const kindOf = kindsFrom(null);

function main(category: MaterialCategory, row: number, productId: string | null, name: string, location: string | null, qty: number, required = 4): MainRow {
  return { category, sheet: `${category} Main`, row, productId, name, location, broughtForward: n(qty), currentStock: n(qty), in: n(0), out: n(0), requiredStock: n(required) };
}
const price = (productId: string, name: string, location: string, unitPrice: number): SummaryRow =>
  ({ category: 'CONSUMABLES', sheet: 'Stock Summary', row: 1, productId, name, location, unitPrice: n(unitPrice), stockValue: n(null) });
function analyse(rows: MainRow[], summaryRows: SummaryRow[] = []): Analysis {
  const read: WorkbookRead = { mainRows: rows, summaryRows, summaryTotals: {}, summaryRowTotals: {}, missingSheets: [] };
  return analyseWorkbook(read);
}
const item = (oldProductId: string, itemName: string, locationAsWritten: string, sku: string, unitOfMeasure: string, extra: Partial<ItemMapping> = {}): ItemMapping =>
  ({ category: 'CONSUMABLES', oldProductId, itemName, locationAsWritten, sku, unitOfMeasure, serialNumber: null, ...extra });
const paintShop = { asWritten: 'Paint shop', platformName: 'Paint shop', type: 'SHOP_FLOOR_AREA', locatedIn: null };

describe('packs (ADR-048)', () => {
  it('turns a count of packs into the unit, and a price per pack into a price per unit', () => {
    const a = analyse([main('CONSUMABLES', 3, 'P-150', 'Enamel paint white-5L', 'Paint shop', 1.5, 2)], [price('P-150', 'Enamel paint white-5L', 'Paint shop', 92)]);
    const r = applyMapping(a, { items: [item('P-150', 'Enamel paint white-5L', 'Paint shop', 'CON-0150', 'l', { packSize: 5, packLabel: 'tin' })], locations: [paintShop] });
    expect(r.problems.filter((p) => PROBLEM_TEXT[p.code].severity === 'error')).toEqual([]);
    expect(r.materials).toEqual([expect.objectContaining({
      unitOfMeasure: 'l', packSize: 5, packLabel: 'tin', requiredStock: 10, unitCost: 18.4,
      balances: [{ location: 'Paint shop', quantity: 7.5 }],
    })]);
    // The value is the workbook's: 1.5 tins at R92 is 7.5 l at R18.40.
    expect(r.materials[0]!.balances[0]!.quantity * r.materials[0]!.unitCost!).toBeCloseTo(1.5 * 92, 6);
    expect(partUnitProblems(r.materials, kindOf)).toEqual([]);
  });

  it('takes only a pack size the database keeps as it is', () => {
    expect(isStorablePackSize(5)).toBe(true);
    expect(isStorablePackSize(2.5)).toBe(true);
    expect(isStorablePackSize(0.0001)).toBe(true);
    expect(isStorablePackSize(0.00001)).toBe(false);
    expect(isStorablePackSize(0)).toBe(false);
    expect(isStorablePackSize(1e14)).toBe(false);
    expect(isStorablePackSize(null)).toBe(false);
  });

  it('says what a pack makes of Required Stock when that is the figure holding the part', () => {
    const a = analyse([main('CONSUMABLES', 3, 'P-150', 'Enamel paint white-5L', 'Paint shop', 2, 1.5)]);
    const r = refreshMapping(a, { items: [item('P-150', 'Enamel paint white-5L', 'Paint shop', 'CON-0150', 'each')], locations: [paintShop] }, kindOf)!;
    expect(r.mapping.items[0]!.check).toBe('Unit set to l, one pack being 5 l: required stock 1.5 packs become 7.5 l');
  });

  it('refuses a pack on an item counted in whole units, and an item whose rows disagree on its pack', () => {
    const a = analyse([main('CONSUMABLES', 2, 'P-1', 'Bolts', 'Paint shop', 3), main('CONSUMABLES', 3, 'P-2', 'Thinners 5L', 'Paint shop', 1), main('CONSUMABLES', 4, 'P-2', 'Thinners 5L', 'Stores', 1)]);
    const r = applyMapping(a, {
      items: [
        item('P-1', 'Bolts', 'Paint shop', 'CON-1', 'each', { packSize: 10, packLabel: 'box' }),
        item('P-2', 'Thinners 5L', 'Paint shop', 'CON-2', 'l', { packSize: 5, packLabel: 'tin' }),
        item('P-2', 'Thinners 5L', 'Stores', 'CON-2', 'l', { packSize: 25, packLabel: 'drum' }),
      ],
      locations: [paintShop, { asWritten: 'Stores', platformName: 'Stores', type: 'STOREROOM', locatedIn: null }],
    });
    expect(r.problems).toContainEqual(expect.objectContaining({ code: 'SKU_CONFLICT', detail: expect.stringMatching(/^CON-2 has different packs on its rows/) }));
    expect(partUnitProblems(r.materials, kindOf)).toEqual([expect.objectContaining({ code: 'PACK_ON_COUNTED_UNIT', detail: 'CON-1 has a pack of 10 but is counted in each' })]);
    expect(PROBLEM_TEXT.PACK_ON_COUNTED_UNIT.severity).toBe('error');
  });

  it('keeps a pack through the mapping file, and refuses one that is not a number or lacks its label', async () => {
    const a = analyse([main('CONSUMABLES', 3, 'P-150', 'Enamel paint white-5L', 'Paint shop', 1.5)]);
    const mapping: Mapping = { items: [item('P-150', 'Enamel paint white-5L', 'Paint shop', 'CON-0150', 'l', { packSize: 5, packLabel: 'tin' })], locations: [paintShop] };
    const { mkdtemp, rm } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const dir = await mkdtemp(join(tmpdir(), 'pack-'));
    try {
      await writeMappingFile(join(dir, 'mapping.xlsx'), mapping, a);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.readFile(join(dir, 'mapping.xlsx'));
      expect(readMappingSheets(wb).mapping.items[0]).toEqual(expect.objectContaining({ packSize: 5, packLabel: 'tin' }));

      const sheet = wb.getWorksheet('Items')!;
      const header = sheet.getRow(1);
      let sizeCol = 0; let labelCol = 0;
      header.eachCell((c, i) => { if (c.value === 'Pack size') sizeCol = i; if (c.value === 'Pack label') labelCol = i; });
      sheet.getRow(2).getCell(sizeCol).value = 'five';
      expect(readMappingSheets(wb).problems).toEqual([expect.objectContaining({ code: 'MAPPING_ROW_INVALID', detail: expect.stringMatching(/^Pack size "five"/) })]);
      sheet.getRow(2).getCell(sizeCol).value = 5;
      sheet.getRow(2).getCell(labelCol).value = null;
      expect(readMappingSheets(wb).problems).toEqual([expect.objectContaining({ code: 'MAPPING_ROW_INVALID', detail: 'Give a pack both a size and a label (5 and tin), or neither' })]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('codes, rows and spellings planned for each item', () => {
  it('keeps each code with the name its row had, every row it came from, and spellings that differ from the place\'s name', () => {
    const a = analyse([
      main('CONSUMABLES', 10, 'P-101', 'Flap wheel 40 grit', 'STORES', 6),
      main('CONSUMABLES', 11, 'P-102', 'Flap wheel 40 grit', 'STORES', 6),
      main('CONSUMABLES', 12, 'P-103', 'Grinding disc', 'Stores', 2),
    ]);
    const r = applyMapping(a, {
      items: [item('P-101', 'Flap wheel 40 grit', 'STORES', 'CON-1', 'each'), item('P-103', 'Grinding disc', 'Stores', 'CON-2', 'each')],
      locations: [{ asWritten: 'Stores', platformName: 'Stores', type: 'STOREROOM', locatedIn: null }, { asWritten: 'STORES', platformName: 'Stores', type: 'STOREROOM', locatedIn: null }],
    });
    const wheel = r.materials.find((m) => m.sku === 'CON-1')!;
    expect(wheel.codes).toEqual([{ code: 'P-101', nameAsWritten: 'Flap wheel 40 grit' }, { code: 'P-102', nameAsWritten: 'Flap wheel 40 grit' }]);
    expect(wheel.sources).toEqual([{ sheet: 'CONSUMABLES Main', row: 10 }, { sheet: 'CONSUMABLES Main', row: 11 }]);
    expect(r.aliases).toEqual([{ alias: 'STORES', location: 'Stores' }]);
  });
});

describe('data exceptions', () => {
  const problems: Problem[] = [
    { code: 'NEGATIVE_STOCK', sheet: 'S', row: 4, productId: 'P-4', name: 'Bucket', detail: 'Current Stock -2' },
    { code: 'NEGATIVE_STOCK', sheet: 'S', row: 4, productId: 'P-4', name: 'Bucket', detail: 'Current Stock -2' },
    { code: 'REQUIRED_STOCK_BLANK', sheet: 'S', row: 5, detail: 'Imported as 0' },
    { code: 'UNUSED_MAPPING_ROW', sheet: 'Items (mapping)', row: 9, detail: 'Not in the stock workbook any more' },
    { code: 'DUPLICATE_ROW', sheet: 'S', row: 6, detail: 'Also on row 5' },
    { code: 'TOOL_CHECKED_OUT', sheet: 'Tools Main', row: 7, name: 'Drill', detail: '1 checked out' },
  ];

  it('keeps each default the import applied, once, and none of the notes that change nothing', () => {
    expect(exceptionsFrom(problems).map((e) => e.kind)).toEqual(['NEGATIVE_STOCK', 'TOOL_CHECKED_OUT']);
    expect([...DATA_EXCEPTION_KINDS].every((k) => PROBLEM_TEXT[k].severity === 'review')).toBe(true);
    expect(DATA_EXCEPTION_KINDS.has('REQUIRED_STOCK_BLANK')).toBe(false);
  });

  it('finds the item by its workbook row, or by the code and name on a mapping row, and the place by its name or spelling', () => {
    const materials = [
      { sku: 'CON-1', name: 'Bucket', category: 'CONSUMABLES' as const, unitOfMeasure: 'each', requiredStock: 0, unitCost: null, serialNumber: null, oldProductIds: ['P-4'], balances: [], sources: [{ sheet: 'S', row: 4 }] },
      { sku: 'CON-2', name: 'Mop', category: 'CONSUMABLES' as const, unitOfMeasure: 'each', requiredStock: 0, unitCost: null, serialNumber: null, oldProductIds: ['P-9'], balances: [], codes: [{ code: 'P-9', nameAsWritten: 'MOP  head' }] },
    ];
    const [negative] = exceptionsFrom(problems);
    expect(materialOf(negative!, materials)).toBe('CON-1');
    expect(materialOf({ kind: 'MAPPING_ROW_SUGGESTED', sheet: 'Items (mapping)', row: 3, productId: 'P-9', itemName: 'mop head', detail: '' }, materials)).toBe('CON-2');
    expect(materialOf({ kind: 'MISSING_UNIT_PRICE', sheet: 'Tools Main', row: null, productId: null, itemName: null, detail: '' }, materials)).toBeNull();
    // A note about an SKU the mapping gave names the SKU itself.
    expect(materialOf({ kind: 'SKU_JOINS_DIFFERENT_NAMES', sheet: null, row: null, productId: 'con-2', itemName: 'Mop', detail: '' }, materials)).toBe('CON-2');
    const rack = { kind: 'RACK_WITHOUT_ROOM' as const, sheet: 'Locations (mapping)', row: null, productId: null, itemName: 'D-1', detail: '' };
    expect(locationOf(rack, new Set(['D-1']), [])).toBe('D-1');
    expect(locationOf({ ...rack, itemName: 'd1' }, new Set(['D-1']), [{ alias: 'd1', location: 'D-1' }])).toBe('D-1');
    expect(locationOf({ ...rack, sheet: 'S' }, new Set(['D-1']), [])).toBeNull();
  });
});

describe('places the platform already knows', () => {
  const known = new Map<string, KnownPlace>([['STORES', { platformName: 'Main store', type: 'STOREROOM', locatedIn: null }]]);

  it('suggests a known spelling as its place, and the rest of its group with it', () => {
    const a = analyse([main('CONSUMABLES', 2, 'P-1', 'Disc', 'STORES', 1), main('CONSUMABLES', 3, 'P-2', 'Brush', 'Stores', 1)]);
    expect(suggestMapping(a, known).locations).toEqual([
      { asWritten: 'STORES', platformName: 'Main store', type: 'STOREROOM', locatedIn: null },
      { asWritten: 'Stores', platformName: 'Main store', type: 'STOREROOM', locatedIn: null },
    ]);
    // Without the platform, the workbook's own spelling.
    expect(suggestMapping(a).locations.every((l) => l.platformName !== 'Main store')).toBe(true);
  });

  it('maps every new spelling of a group like the one the platform knows, whichever comes first', () => {
    // "Stores" comes before "STORES" in the group; only "STORES" is known.
    const a = analyse([main('CONSUMABLES', 2, 'P-1', 'Disc', 'Stores', 3), main('CONSUMABLES', 3, 'P-2', 'Brush', 'STORES', 1)]);
    const r = refreshMapping(a, { items: [item('P-1', 'Disc', 'Stores', 'CON-1', 'each'), item('P-2', 'Brush', 'STORES', 'CON-2', 'each')], locations: [] }, kindOf, known)!;
    expect(r.mapping.locations.map((l) => [l.asWritten, l.platformName])).toEqual([['Stores', 'Main store'], ['STORES', 'Main store']]);
  });

  it('maps a new spelling the platform knows when the mapping is brought up to date', () => {
    const a = analyse([main('CONSUMABLES', 2, 'P-1', 'Disc', 'STORES', 1)]);
    const r = refreshMapping(a, { items: [item('P-1', 'Disc', 'STORES', 'CON-1', 'each')], locations: [] }, kindOf, known)!;
    expect(r.mapping.locations).toEqual([expect.objectContaining({ asWritten: 'STORES', platformName: 'Main store', check: 'A spelling the platform knows: it means "Main store"' })]);
  });
});
