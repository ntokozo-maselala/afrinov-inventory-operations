// The re-order list file: built, then read back as the buyer would open it.
import { describe, it, expect } from 'vitest';
import ExcelJS from 'exceljs';
import { buildReorderXlsx, reorderFilename } from './reorder-export.js';
import type { StockStatusRow } from './reporting.service.js';

const row = (sku: string, category: string, status: 'URGENT' | 'WARNING', onHand: number, required: number, unitCost: string | null, extra: Partial<StockStatusRow> = {}): StockStatusRow => ({
  materialId: `m-${sku}`, sku, name: `Item ${sku}`, category, unitOfMeasure: 'each',
  requiredStock: String(required), onHand: String(onHand), onLoan: '0', heldForProjects: '0', stockState: 'IN_STOCK', active: true, onOrder: '0', orders: [], awaitingApproval: '0', awaitingOrders: [], percentOfRequired: Math.round((onHand / required) * 1000) / 10,
  status, reorderQuantity: String(required - onHand), unitCost,
  locations: onHand > 0 ? [{ locationId: 'l-1', locationName: 'A-1', quantity: String(onHand) }] : [],
  lastSupplier: null, projectNumber: null, project: null, ...extra,
});

const meta = { generatedAt: new Date('2026-10-09T08:30:00Z'), bands: { urgentBelowPercent: 20, warningBelowPercent: 40 }, currency: 'ZAR' };

async function read(rows: StockStatusRow[]): Promise<ExcelJS.Worksheet> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await buildReorderXlsx(rows, meta)) as unknown as ExcelJS.Buffer);
  return wb.getWorksheet('Re-order list')!;
}

/** Every row as an array of shown values, from the header down. */
function table(ws: ExcelJS.Worksheet): unknown[][] {
  const out: unknown[][] = [];
  ws.eachRow((r, n) => { if (n >= 4) out.push((r.values as unknown[]).slice(1)); });
  return out;
}

describe('re-order list export', () => {
  it('groups items by category, with quantities, values, subtotals and a total', async () => {
    const ws = await read([
      row('TPE-1', 'TOOLING_PPE_ELECTRICAL', 'WARNING', 30, 100, '4.2'),
      row('CON-1', 'CONSUMABLES', 'URGENT', 11, 100, '42.05', {
        lastSupplier: { id: 'sup-1', name: 'Hydroscand', receivedAt: '2026-09-18T00:00:00.000Z' },
      }),
      // 25 of its 40 short is on order: 15 left to order.
      row('CON-2', 'CONSUMABLES', 'WARNING', 10, 50, null, { onOrder: '25', reorderQuantity: '15' }),
    ]);
    expect(ws.getCell('A1').value).toBe('Re-order list');
    expect(String(ws.getCell('A2').value)).toContain('below 40% of their Required Stock (urgent below 20%)');

    const t = table(ws);
    expect(t[0]!.slice(0, 11)).toEqual(['Code', 'Item', 'Unit', 'Status', 'On hand', 'On order', 'Required', '% of required', 'Re-order qty', 'Unit price (ZAR)', 'Re-order value (ZAR)']);
    // Consumables first (the workbook's order), then Tooling.
    expect(t[1]![0]).toBe('Consumables (2)');
    expect(t[2]!.slice(0, 12)).toEqual(['CON-1', 'Item CON-1', 'each', 'Urgent', 11, 0, 100, 0.11, 89, 42.05, 3742.45, 'Hydroscand']);
    expect(t[2]![12]).toEqual(new Date('2026-09-18T00:00:00.000Z'));
    expect(t[3]!.slice(0, 12)).toEqual(['CON-2', 'Item CON-2', 'each', 'Warning', 10, 25, 50, 0.2, 15, undefined, undefined, '']);
    expect(t[4]!.slice(1, 11)).toEqual(['Subtotal Consumables', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 3742.45]);
    // Blank spacer rows are skipped when reading back.
    expect(t[5]![0]).toBe('Tooling, PPE & Electrical (1)');
    expect(t[6]!.slice(8, 11)).toEqual([70, 4.2, 294]);

    const totalRow = t.find((r) => String(r[1] ?? '').startsWith('Total re-order value'))!;
    expect(totalRow[1]).toBe('Total re-order value (3 items)');
    expect(totalRow[10]).toBe(4036.45);
    expect(t.some((r) => r[1] === '1 item has no unit price and is not in the total.')).toBe(true);
  });

  it('keeps numbers as numbers, with formats for Excel', async () => {
    const ws = await read([row('CON-1', 'CONSUMABLES', 'URGENT', 11, 100, '42.05')]);
    const r = ws.getRow(6);
    expect(typeof r.getCell(9).value).toBe('number');
    expect(r.getCell(8).numFmt).toBe('0.0%');
    expect(r.getCell(11).numFmt).toBe('#,##0.00');
  });

  it('says so when nothing needs re-ordering', async () => {
    const t = table(await read([]));
    expect(String(t[1]![0])).toMatch(/^Nothing needs re-ordering/);
  });

  it('dates the file, its note and each delivery by the South African day (F13-9)', async () => {
    // 01:30 on 25 December in South Africa is still 24 December in UTC.
    const late = new Date('2026-12-24T23:30:00Z');
    expect(reorderFilename(late)).toBe('afrinov-reorder-list-2026-12-25.xlsx');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildReorderXlsx([row('CON-1', 'CONSUMABLES', 'URGENT', 11, 100, '42.05', {
      lastSupplier: { id: 'sup-1', name: 'Hydroscand', receivedAt: late.toISOString() },
    })], { ...meta, generatedAt: late })) as unknown as ExcelJS.Buffer);
    const ws = wb.getWorksheet('Re-order list')!;
    expect(String(ws.getCell('A2').value)).toMatch(/^Generated 25 Dec 2026, 01:30\. /);
    expect(String(ws.getCell('A2').value)).not.toContain('UTC');
    expect(ws.getRow(6).getCell(13).value).toEqual(new Date('2026-12-25T00:00:00.000Z'));
    expect(ws.getRow(6).getCell(13).numFmt).toBe('dd mmm yyyy');
  });

  it('names the file by date, and by category when it is for one', () => {
    expect(reorderFilename(meta.generatedAt)).toBe('afrinov-reorder-list-2026-10-09.xlsx');
    expect(reorderFilename(meta.generatedAt, 'TOOLING_PPE_ELECTRICAL')).toBe('afrinov-reorder-list-tooling-ppe-electrical-2026-10-09.xlsx');
  });

  it('names the category in the title of a one-category list', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildReorderXlsx([], { ...meta, category: 'CONSUMABLES' })) as unknown as ExcelJS.Buffer);
    const ws = wb.getWorksheet('Re-order list')!;
    expect(ws.getCell('A1').value).toBe('Re-order list: Consumables');
    expect(String(table(ws)[1]![0])).toMatch(/^Nothing in Consumables needs re-ordering/);
  });
});
