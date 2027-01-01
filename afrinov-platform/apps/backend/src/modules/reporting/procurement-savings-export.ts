// The Procurement savings report as Excel: one row for each RFQ line, each
// supplier's price in its cell, and a total row.
import ExcelJS from 'exceljs';
import type { SavingsPrice, SavingsReport } from './procurement-savings.service.js';

const QTY = '#,##0.####';
const MONEY = '#,##0.00;[Red]-#,##0.00';
/** A cell in another currency says so, so it isn't read as rand (F16-7). */
const moneyIn = (currency: string) => (currency === 'ZAR' ? MONEY : `"${currency} "#,##0.00;[Red]"${currency} "-#,##0.00`);

/** "R 6 500,00" as the page shows rand; another currency by its code, "USD 1 240,00" (F16-7). */
export function moneyText(value: string | number, currency = 'ZAR'): string {
  const n = Number(value);
  const digits = Math.abs(n).toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/\s/g, ' ');
  return `${n < 0 ? '-' : ''}${currency === 'ZAR' ? 'R' : currency} ${digits}`;
}

/** "1 October 2026", not 2026-10-01 (F16-8). */
export function dayText(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-ZA', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** "6 lines, 2 compared": the totals add up the compared ones only (F16-1). */
export function totalLabel(t: SavingsReport['total']): string {
  return `Total (${t.lines} line${t.lines === 1 ? '' : 's'}, ${t.compared} compared)`;
}

const priceList = (prices: SavingsPrice[] | undefined) =>
  (prices ?? []).map((p) => `${p.supplier}: ${moneyText(p.lineTotal, p.currency)}`).join('\n');
const amount = (value: string | null | undefined) => (value === null || value === undefined ? null : Number(value));

export function savingsFilename(r: Pick<SavingsReport, 'from' | 'to'>, projectNumber?: string, extension: 'xlsx' | 'pdf' = 'xlsx'): string {
  const project = projectNumber ? `-${projectNumber.replace(/[^A-Za-z0-9-]+/g, '-')}` : '';
  return `afrinov-procurement-savings${project}-${r.from}-to-${r.to}.${extension}`;
}

export async function buildSavingsXlsx(r: SavingsReport, meta: { scope: string }): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Afrinov IMS';
  const ws = wb.addWorksheet('Procurement savings', { views: [{ state: 'frozen', ySplit: 5 }] });
  ws.columns = [
    { key: 'project', width: 14 }, { key: 'rfq', width: 22 }, { key: 'material', width: 36 }, { key: 'unit', width: 8 }, { key: 'qty', width: 10 },
    { key: 'procurementPrices', width: 34 }, { key: 'procurementLowest', width: 14 },
    { key: 'orderNo', width: 18 }, { key: 'order', width: 14 }, { key: 'discount', width: 12 },
    { key: 'procurementVsOrder', width: 14 }, { key: 'notes', width: 50 },
  ];
  ws.getCell('A1').value = `Procurement savings, ${dayText(r.from)} to ${dayText(r.to)}`;
  ws.getCell('A1').font = { bold: true, size: 16, color: { argb: 'FFE3001B' } };
  ws.getCell('A2').value = `${meta.scope}. Line totals excl. VAT, ${r.currency}. Quotes are compared at their lowest; quotes and orders are before line discounts.`;
  ws.getCell('A2').font = { italic: true, color: { argb: 'FF555555' } };
  ws.getCell('A3').value = 'A difference is positive where the order is lower. One that can\'t be compared is blank and out of the totals, with the reason under Notes; each total adds up the compared lines only.';
  ws.getCell('A3').font = { italic: true, color: { argb: 'FF555555' } };
  const header = ws.getRow(5);
  header.values = [
    'Project', 'Procurement RFQ', 'Material', 'Unit', 'Qty', 'Procurement prices', 'Procurement lowest',
    'Order', 'Order price', 'Line discount', 'Procurement vs order', 'Notes',
  ];
  header.font = { bold: true };
  header.alignment = { wrapText: true, vertical: 'top' };
  header.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFEFEF' } }; });

  const moneyKeys = ['procurementLowest', 'order', 'discount', 'procurementVsOrder'];
  for (const row of r.rows) {
    const added = ws.addRow({
      project: row.projectNumber ?? '', rfq: row.rfqNumber,
      material: `${row.sku} ${row.material}`, unit: row.unitOfMeasure, qty: Number(row.quantity),
      procurementPrices: priceList(row.procurement.prices), procurementLowest: amount(row.procurement.lowest),
      orderNo: row.order?.number ?? '', order: amount(row.order?.lineTotal), discount: amount(row.order?.discount),
      procurementVsOrder: amount(row.procurementVsOrder),
      notes: row.notes.join('\n'),
    });
    added.alignment = { wrapText: true, vertical: 'top' };
    added.getCell('qty').numFmt = QTY;
    for (const k of moneyKeys) added.getCell(k).numFmt = MONEY;
    // The order's own figures in its own currency, marked, so a dollar amount isn't read as rand.
    if (row.order) for (const k of ['order', 'discount']) added.getCell(k).numFmt = moneyIn(row.order.currency);
  }
  if (r.rows.length === 0) {
    ws.addRow(['No Procurement RFQ was sent for this selection in this period.']);
  } else {
    const t = r.total;
    const total = ws.addRow({
      material: totalLabel(t),
      procurementLowest: Number(t.procurement), order: Number(t.order), discount: Number(t.discount),
      procurementVsOrder: Number(t.procurementVsOrder),
    });
    total.font = { bold: true, size: 12 };
    for (const k of moneyKeys) total.getCell(k).numFmt = MONEY;
  }

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}
