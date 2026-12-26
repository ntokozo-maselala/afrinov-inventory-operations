// Download the re-order list (every URGENT and WARNING item, or those in one
// category) as Excel, or as a PDF copy to send or file.
//
// Live: GET /reports/reorder-list/export, built by the backend's
// reorder-export.ts. Frontend-only mode has no server, so the same sheet is
// built here from the mock's stock status, with the same columns and order.
import { api, FRONTEND_ONLY, getToken } from './client';
import { errorMessage, filenameFromDisposition, triggerDownload } from './exportReport';
import type { StockStatusItem } from '../pages/StockStatus';
import { CATEGORIES, categoryLabel } from '../lib/categories';
import { downloadPdf, type PdfTable } from '../lib/pdf';
import { formatQuantityText, formatSaDateTime } from '../lib/format';
import { formatCurrency } from '../lib/currency';
import { saDay, today } from '../lib/dates';
import { percentText } from '../lib/stockStatus';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const QTY = '#,##0.####';
const MONEY = '#,##0.00';
const fallbackName = (category?: string, extension: 'xlsx' | 'pdf' = 'xlsx') =>
  `afrinov-reorder-list${category ? `-${category.toLowerCase().replace(/_/g, '-')}` : ''}-${today()}.${extension}`;
const categoryQuery = (category?: string) => (category ? `&category=${encodeURIComponent(category)}` : '');

/** `category` limits the list to that category; leave it out for all of them. */
export async function downloadReorderList(category?: string): Promise<void> {
  if (FRONTEND_ONLY) {
    triggerDownload(new Blob([await buildInBrowser(category)], { type: XLSX }), fallbackName(category));
    return;
  }
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(`/api/v1/reports/reorder-list/export${category ? `?category=${encodeURIComponent(category)}` : ''}`, {
      headers: { Accept: XLSX, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
  } catch {
    throw new Error('Unable to reach the server. Check your connection and try again.');
  }
  if (!res.ok) throw new Error(await errorMessage(res));
  const blob = await res.blob();
  if (blob.size === 0) throw new Error('Download failed: the file was empty.');
  triggerDownload(blob, filenameFromDisposition(res.headers.get('content-disposition'), fallbackName(category)));
}

/** What to order: an item whose shortfall is all on order is left out, as on the page and the server's file (Qodo, PR #134). */
const toOrder = (rows: StockStatusItem[]) => rows.filter((r) => Number(r.reorderQuantity) > 0);

async function buildInBrowser(category?: string): Promise<ArrayBuffer> {
  const [graded, settings] = await Promise.all([
    api.get<StockStatusItem[]>(`/reports/stock-status?status=URGENT,WARNING${categoryQuery(category)}`),
    api.get<Array<{ key: string; value: unknown }>>('/settings'),
  ]);
  const rows = toOrder(graded);
  const setting = (key: string, fallback: unknown) => settings.find((s) => s.key === key)?.value ?? fallback;
  const urgent = setting('inventory.urgentBelowPercent', 20);
  const warning = setting('inventory.warningBelowPercent', 40);
  const currency = String(setting('general.defaultCurrency', 'ZAR'));

  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Re-order list', { views: [{ state: 'frozen', ySplit: 4 }] });
  ws.getCell('A1').value = category ? `Re-order list: ${categoryLabel(category)}` : 'Re-order list';
  ws.getCell('A2').value = `Generated ${formatSaDateTime(new Date())}. `
    + `Items below ${warning}% of their Required Stock (urgent below ${urgent}%). `
    + `On order = still to come on approved Stores orders. Re-order quantity = Required Stock − on hand − on order. Prices excl. VAT, ${currency}.`;
  ws.getRow(4).values = ['Code', 'Item', 'Unit', 'Status', 'On hand', 'On order', 'Required', '% of required', 'Re-order qty',
    `Unit price (${currency})`, `Re-order value (${currency})`, 'Last supplier', 'Last delivered', 'Where it is kept'];
  ws.getRow(4).font = { bold: true };
  ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: 14 } };

  const order = CATEGORIES.map((c) => c.value);
  const categories = [...new Set(rows.map((r) => r.category))].sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
  let total = 0;
  let unpriced = 0;
  for (const category of categories) {
    const group = rows.filter((r) => r.category === category);
    ws.addRow([`${categoryLabel(category)} (${group.length})`]).font = { bold: true };
    let subtotal = 0;
    for (const r of group) {
      const reorder = Number(r.reorderQuantity);
      const price = r.unitCost === null ? null : Number(r.unitCost);
      const value = price === null ? null : Math.round(reorder * price * 100) / 100;
      if (value === null) unpriced++;
      else subtotal += value;
      const row = ws.addRow([
        r.sku, r.name, r.unitOfMeasure, r.status === 'URGENT' ? 'Urgent' : 'Warning',
        Number(r.onHand), Number(r.onOrder ?? 0), Number(r.requiredStock), r.percentOfRequired === null ? null : r.percentOfRequired / 100,
        reorder, price, value, r.lastSupplier?.name ?? '',
        // The South African day it came in, as a date (F13-9).
        r.lastSupplier ? new Date(`${saDay(new Date(r.lastSupplier.receivedAt))}T00:00:00.000Z`) : null,
        r.locations.map((l) => `${l.locationName} (${Number(l.quantity)})`).join(', ') || 'None on hand',
      ]);
      for (const col of [5, 6, 7, 9]) row.getCell(col).numFmt = QTY;
      row.getCell(8).numFmt = '0.0%';
      row.getCell(10).numFmt = MONEY;
      row.getCell(11).numFmt = MONEY;
      row.getCell(13).numFmt = 'dd mmm yyyy';
    }
    ws.addRow([null, `Subtotal ${categoryLabel(category)}`, null, null, null, null, null, null, null, null, Math.round(subtotal * 100) / 100]).font = { bold: true };
    ws.addRow([]);
    total += subtotal;
  }
  if (rows.length === 0) {
    ws.addRow([`Nothing ${category ? `in ${categoryLabel(category)} ` : ''}needs re-ordering: every item with a Required Stock is at or above the warning level, or enough is on order.`]);
  } else {
    ws.addRow([null, `Total re-order value (${rows.length} items)`, null, null, null, null, null, null, null, null, Math.round(total * 100) / 100]).font = { bold: true };
    if (unpriced > 0) ws.addRow([null, `${unpriced} item${unpriced === 1 ? ' has' : 's have'} no unit price and ${unpriced === 1 ? 'is' : 'are'} not in the total.`]);
  }
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}

/**
 * The re-order list as a PDF: what to order per category, then each category's
 * items with the quantity, price and value. The same items as the Excel file;
 * where the stock is kept is left out to fit the page.
 */
export async function downloadReorderListPdf(category?: string): Promise<void> {
  const [graded, values] = await Promise.all([
    api.get<StockStatusItem[]>(`/reports/stock-status?status=URGENT,WARNING${categoryQuery(category)}`),
    api.get<Record<string, unknown>>('/settings/values?keys=inventory.urgentBelowPercent,inventory.warningBelowPercent,general.defaultCurrency'),
  ]);
  const rows = toOrder(graded);
  const urgent = Number(values['inventory.urgentBelowPercent'] ?? 20);
  const warning = Number(values['inventory.warningBelowPercent'] ?? 40);
  const currency = String(values['general.defaultCurrency'] ?? 'ZAR');
  const money = (n: number) => formatCurrency(n, currency);
  const value = (r: StockStatusItem) => (r.unitCost === null ? null : Math.round(Number(r.reorderQuantity) * Number(r.unitCost) * 100) / 100);

  const order = CATEGORIES.map((c) => c.value);
  const categories = [...new Set(rows.map((r) => r.category))].sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
  const subtotal = (c: string) => rows.filter((r) => r.category === c).reduce((sum, r) => sum + (value(r) ?? 0), 0);
  const total = categories.reduce((sum, c) => sum + subtotal(c), 0);
  const unpriced = rows.filter((r) => r.unitCost === null).length;

  const summary: PdfTable = {
    heading: 'Summary',
    columns: [{ header: 'Category', wrap: true }, { header: 'Urgent', align: 'right' }, { header: 'Warning', align: 'right' }, { header: `Re-order value (${currency})`, align: 'right' }],
    rows: categories.map((c) => {
      const group = rows.filter((r) => r.category === c);
      return [categoryLabel(c), String(group.filter((r) => r.status === 'URGENT').length), String(group.filter((r) => r.status === 'WARNING').length), money(subtotal(c))];
    }),
    totals: [[`Total (${rows.length} items)`, String(rows.filter((r) => r.status === 'URGENT').length), String(rows.filter((r) => r.status === 'WARNING').length), money(total)]],
    empty: `Nothing ${category ? `in ${categoryLabel(category)} ` : ''}needs re-ordering: every item with a Required Stock is at or above the warning level, or enough is on order.`,
  };
  const detail: PdfTable[] = categories.map((c) => {
    const group = rows.filter((r) => r.category === c);
    return {
      heading: `${categoryLabel(c)} (${group.length})`,
      columns: [
        { header: 'Code' }, { header: 'Item', wrap: true }, { header: 'Status' },
        { header: 'On hand', align: 'right' }, { header: 'On order', align: 'right' }, { header: 'Required', align: 'right' },
        { header: '% of req.', align: 'right' }, { header: 'Re-order qty', align: 'right' },
        { header: 'Unit' }, { header: 'Unit price', align: 'right' },
        { header: 'Re-order value', align: 'right' }, { header: 'Last supplier', wrap: true },
      ],
      rows: group.map((r) => {
        const v = value(r);
        return [
          r.sku, r.name, r.status === 'URGENT' ? 'Urgent' : 'Warning',
          formatQuantityText(r.onHand), formatQuantityText(r.onOrder ?? '0'), formatQuantityText(r.requiredStock),
          r.percentOfRequired === null ? '' : percentText(r.percentOfRequired), formatQuantityText(r.reorderQuantity),
          r.unitOfMeasure, r.unitCost === null ? '-' : money(Number(r.unitCost)), v === null ? '-' : money(v), r.lastSupplier?.name ?? '',
        ];
      }),
      totals: [['', `Subtotal ${categoryLabel(c)}`, '', '', '', '', '', '', '', '', money(subtotal(c)), '']],
    };
  });

  await downloadPdf({
    title: category ? `Re-order list: ${categoryLabel(category)}` : 'Re-order list',
    lines: [
      category ? `Category: ${categoryLabel(category)}` : 'All categories',
      `Generated ${formatSaDateTime(new Date())}`,
      `Items below ${warning}% of their Required Stock (urgent below ${urgent}%). On order = still to come on approved Stores orders. Re-order quantity = Required Stock - on hand - on order. Prices excl. VAT, ${currency}.`,
    ],
    sections: [summary, ...detail],
    notes: unpriced > 0 ? [`${unpriced} item${unpriced === 1 ? ' has' : 's have'} no unit price and ${unpriced === 1 ? 'is' : 'are'} not in the totals.`] : [],
  }, fallbackName(category, 'pdf'));
}
