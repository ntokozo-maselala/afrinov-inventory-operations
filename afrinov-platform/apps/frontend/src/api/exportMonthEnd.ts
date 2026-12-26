// Download the stock report. Live: the backend's
// GET /reports/month-end/export. Frontend-only mode builds the same workbook
// here, in the stock workbook's layout, from the mock stock report.
import { api, FRONTEND_ONLY, getToken } from './client';
import { errorMessage, filenameFromDisposition, triggerDownload } from './exportReport';
import { heldProjects, type MonthEndReport } from './reportTypes';
import { downloadPdf, type PdfTable } from '../lib/pdf';
import { formatDayOnly, formatNumber, formatSaDay } from '../lib/format';
import { formatCurrency } from '../lib/currency';
import { today } from '../lib/dates';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** The download name: the month when the report covers one, otherwise both dates (as the server names it). */
/** A project item's name with its project, as the server's export writes it: "[1369] Pipe". */
function itemName(category: string, i: { name: string; project?: string | null }): string {
  return category === 'PROJECT_MATERIAL' ? `[${i.project ?? 'no project'}] ${i.name}` : i.name;
}

const STATUS_WORD: Record<string, string> = { PLANNING: 'planning', ACTIVE: 'active', ON_HOLD: 'on hold', COMPLETED: 'completed', CANCELLED: 'cancelled' };

/**
 * "1369 · Plant upgrade (completed)", or "No project yet", as the server's export writes it:
 * the status at the end of the period, and today's when that differs (F15-11).
 */
function projectLabel(p: { projectNumber: string | null; name: string | null; status: string | null; statusNow?: string | null }): string {
  if (!p.projectNumber) return 'No project yet';
  const word = (s: string | null | undefined) => (s ? STATUS_WORD[s] ?? s.toLowerCase() : '');
  const then = p.status === 'COMPLETED' || p.status === 'CANCELLED' || p.statusNow ? word(p.status) : '';
  const status = p.statusNow ? `${then} then; ${word(p.statusNow)} now` : then;
  return `${p.projectNumber}${p.name ? ` · ${p.name}` : ''}${status ? ` (${status})` : ''}`;
}

/** "September 2026" for 2026-09. */
const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-ZA', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** A quantity with its unit, when the report has one (F15-10). */
const qty = (n: number, unit?: string) => (unit ? `${formatNumber(n)} ${unit}` : formatNumber(n));

/** The unit of a category's tools on loan, when they all share one (as the server's export says it). */
function loanUnit(c: MonthEndReport['categories'][number]): string | undefined {
  const units = new Set(c.items.filter((i) => (i.onLoan ?? 0) > 0).map((i) => i.unit ?? ''));
  const [only] = [...units];
  return units.size === 1 && only ? only : undefined;
}

/** "2 each on loan at the end: …" (F15-4). */
const onLoanNote = (c: MonthEndReport['categories'][number]) =>
  `${qty(c.onLoan ?? 0, loanUnit(c))} on loan at the end: counted towards Required Stock, not in Current Stock or value.`;

const MONEY = '#,##0.00';
const QTY = '#,##0.####';

/** How the figures are valued, as the Excel file says it (F15-2, F15-8). */
function valuation(r: MonthEndReport): string {
  if (r.closed) return `Figures as kept when ${r.month ? monthName(r.month) : 'the month'} was closed on ${formatSaDay(r.closed.closedAt)} by ${r.closed.closedBy}: later price changes don't move them.`;
  const kept = r.keptMonths ?? [];
  if (kept.length > 0) return `Stock at today's unit prices; stock used in ${kept.map(monthName).join(', ')} at the prices kept when ${kept.length === 1 ? 'it was' : 'they were'} closed.`;
  return "Valued at today's unit prices.";
}

/** "R 0,00" and "+ 1 without a price": what a value leaves out (F15-3). */
const unpricedNote = (n?: number) => (n ? ` (+ ${n} without a price)` : '');

export function stockReportFilename(r: Pick<MonthEndReport, 'month' | 'from' | 'to'>, extension: 'xlsx' | 'pdf' = 'xlsx'): string {
  return `afrinov-stock-report-${r.month ?? `${r.from}-to-${r.to}`}.${extension}`;
}

/**
 * Start an XLSX download for a YYYY-MM-DD from/to period (both days included),
 * fetching the live export or building it locally in frontend-only mode. Resolves after triggering the
 * browser download, without waiting for the file to be saved.
 * @throws {Error} For live network failures, non-success responses, or empty files.
 * Network failures get a connection message; unreadable error responses use the
 * HTTP status. Report, workbook, response-body, and browser errors propagate.
 */
export async function downloadMonthEnd(range: { from: string; to: string }): Promise<void> {
  const query = new URLSearchParams(range).toString();
  if (FRONTEND_ONLY) {
    const r = await api.get<MonthEndReport>(`/reports/month-end?${query}`);
    triggerDownload(new Blob([await buildInBrowser(r)], { type: XLSX }), stockReportFilename(r));
    return;
  }
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(`/api/v1/reports/month-end/export?${query}`, {
      headers: { Accept: XLSX, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
  } catch {
    throw new Error('Unable to reach the server. Check your connection and try again.');
  }
  if (!res.ok) throw new Error(await errorMessage(res));
  const blob = await res.blob();
  if (blob.size === 0) throw new Error('Download failed: the file was empty.');
  triggerDownload(blob, filenameFromDisposition(res.headers.get('content-disposition'), stockReportFilename({ month: null, ...range })));
}

const SHEET: Record<string, { summary: string; used: string; label: string; title: string }> = {
  CONSUMABLES: { summary: 'Stock Summary', used: 'Consumables Used', label: 'Consumables', title: 'STOCK INVENTORY' },
  FASTENERS_SLUGS_INSULATION: { summary: 'FS&I Stock Summary', used: 'FS&I Used', label: 'Fasteners, Slugs & Insulation', title: 'STOCK INVENTORY' },
  TOOLING_PPE_ELECTRICAL: { summary: 'TP&E Stock Summary', used: 'TP&E Used', label: 'Tooling, PPE & Electrical', title: 'STOCK INVENTORY' },
  PROJECT_MATERIAL: { summary: 'Project Stock Summary', used: 'Project Used', label: 'Project Material', title: 'PROJECT INVENTORY' },
  TOOLS: { summary: 'Tools Summary', used: 'Tools Used', label: 'Tools', title: 'STOCK INVENTORY' },
};
const URGENCY: Record<string, string> = { URGENT: 'URGENT', WARNING: 'WARNING', OK: 'OK', NOT_SET: 'NOT SET' };

/**
 * Return XLSX bytes with an Overview and per-category Summary and Used sheets,
 * using the report's values and totals.
 * @throws Propagates ExcelJS loading and workbook generation errors.
 */
async function buildInBrowser(r: MonthEndReport): Promise<ArrayBuffer> {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  const ov = wb.addWorksheet('Overview');
  ov.getCell('A1').value = `Stock report, ${r.month ?? `${r.from} to ${r.to}`}`;
  ov.getCell('A2').value = `Stock as at the end of ${r.to}; stock used from ${r.from} to ${r.to}. Values excl. VAT, ${r.currency}. ${valuation(r)}`;
  ov.getRow(4).values = ['Category', 'Items', 'In stock', `Stock value (${r.currency})`, 'Urgent', 'Warning', `Used in period (${r.currency})`, 'Stock without a price', 'Used without a price'];
  ov.getRow(4).font = { bold: true };
  // Each value's count of items without a price beside it (F15-3).
  for (const c of r.categories) {
    const row = ov.addRow([SHEET[c.category]?.label ?? c.category, c.items.length, c.itemsInStock, c.value, c.urgent, c.warning, c.usedValue, c.unpriced || null, c.usedUnpriced || null]);
    row.getCell(4).numFmt = MONEY;
    row.getCell(7).numFmt = MONEY;
  }
  const ot = ov.addRow(['Total', r.total.items, r.total.itemsInStock, r.total.value, r.total.urgent, r.total.warning, r.total.usedValue, r.total.unpriced || null, r.total.usedUnpriced || null]);
  ot.font = { bold: true };
  ot.getCell(4).numFmt = MONEY;
  ot.getCell(7).numFmt = MONEY;
  if (heldProjects(r).length > 0) {
    ov.addRow([]);
    ov.addRow(['Project material still in the store', 'Items', 'In stock', `Stock value (${r.currency})`]).font = { bold: true };
    for (const p of heldProjects(r)) ov.addRow([projectLabel(p), p.items, p.itemsInStock, p.value]);
  }

  for (const c of r.categories) {
    const names = SHEET[c.category] ?? { summary: c.category.slice(0, 31), used: `${c.category.slice(0, 26)} Used`, label: c.category, title: 'STOCK INVENTORY' };
    const ws = wb.addWorksheet(names.summary);
    ws.getCell('B2').value = c.value;
    ws.getCell('B3').value = `${names.title} — as at ${r.to}${c.onLoan ? `. ${onLoanNote(c)}` : ''}`;
    ws.getRow(4).values = ['S.N #:', 'Product ID', 'Item Name', 'Location', 'Required Stock', 'Current Stock', 'Stock Value VAT Exl',
      '% In Stock Re-Up', 'Unit Price Ex VAT', 'Re Order IN QTY', 'URGENCY', 'Unit'];
    ws.getRow(4).font = { bold: true };
    c.items.forEach((i, n) => {
      const row = ws.addRow([n + 1, i.sku, itemName(c.category, i), i.location, i.requiredStock, i.currentStock, i.value, i.percentOfRequired, i.unitCost, i.reorderQuantity, URGENCY[i.status], i.unit ?? '']);
      // percentOfRequired is a fraction: 0.28 reads 28%, as in the server's export.
      for (const k of [5, 6, 10]) row.getCell(k).numFmt = QTY;
      row.getCell(8).numFmt = '0%';
      row.getCell(7).numFmt = MONEY;
      row.getCell(9).numFmt = MONEY;
    });

    const wu = wb.addWorksheet(names.used);
    wu.getCell('A3').value = c.usedValue;
    wu.getCell('A4').value = `Used Stock Inventory — ${r.from} to ${r.to}`;
    wu.getRow(5).values = ['Product ID', 'Item Name', 'Rack', 'Stock Used In QTY', 'Stock In Value Ex VAT', 'Unit'];
    wu.getRow(5).font = { bold: true };
    if (c.used.length === 0) wu.addRow(['', 'Nothing was used in this period.']);
    for (const u of c.used) {
      const row = wu.addRow([u.sku, u.name, u.location, u.used, u.value, u.unit ?? '']);
      row.getCell(4).numFmt = QTY;
      row.getCell(5).numFmt = MONEY;
    }
  }
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}

/**
 * The stock report as a PDF, laid out as the workbook is: the overview per
 * category, then each category on its own page with its stock summary (the
 * Summary sheet's columns) and the stock used in the period (its Used sheet).
 */
export async function downloadMonthEndPdf(range: { from: string; to: string }): Promise<void> {
  const r = await api.get<MonthEndReport>(`/reports/month-end?${new URLSearchParams(range).toString()}`);
  const money = (n: number | null) => (n === null ? '-' : formatCurrency(n, r.currency));
  const label = (c: string) => SHEET[c]?.label ?? c;
  const period = r.month
    ? new Date(`${r.month}-01T00:00:00Z`).toLocaleDateString('en-ZA', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    : `${formatDayOnly(r.from)} to ${formatDayOnly(r.to)}`;
  const asAt = r.to >= today() ? 'as it stands now' : `as at the end of ${formatDayOnly(r.to)}`;

  const sections: PdfTable[] = [{
    heading: 'Overview',
    columns: [
      { header: 'Category', wrap: true }, { header: 'Items', align: 'right' }, { header: 'In stock', align: 'right' },
      { header: `Stock value (${r.currency})`, align: 'right' }, { header: 'Urgent', align: 'right' },
      { header: 'Warning', align: 'right' }, { header: `Used in period (${r.currency})`, align: 'right' },
    ],
    rows: r.categories.map((c) => [label(c.category), formatNumber(c.items.length), formatNumber(c.itemsInStock), money(c.value) + unpricedNote(c.unpriced), formatNumber(c.urgent), formatNumber(c.warning), money(c.usedValue) + unpricedNote(c.usedUnpriced)]),
    totals: [['Total', formatNumber(r.total.items), formatNumber(r.total.itemsInStock), money(r.total.value) + unpricedNote(r.total.unpriced), formatNumber(r.total.urgent), formatNumber(r.total.warning), money(r.total.usedValue) + unpricedNote(r.total.usedUnpriced)]],
    empty: 'No items in stock or used in this period.',
  }];
  if (heldProjects(r).length > 0) {
    sections.push({
      heading: 'Project material still in the store',
      columns: [
        { header: 'Project', wrap: true }, { header: 'Items', align: 'right' }, { header: 'In stock', align: 'right' },
        { header: `Stock value (${r.currency})`, align: 'right' },
      ],
      rows: heldProjects(r).map((p) => [projectLabel(p), formatNumber(p.items), formatNumber(p.itemsInStock), money(p.value)]),
      empty: 'No project material.',
    });
  }
  for (const c of r.categories) {
    const title = SHEET[c.category]?.title ?? 'STOCK INVENTORY';
    sections.push({
      newPage: true,
      heading: `${label(c.category)}: ${title.toLowerCase().replace(/^\w/, (x) => x.toUpperCase())} ${asAt}`,
      columns: [
        { header: 'S.N', align: 'right' }, { header: 'Product ID' }, { header: 'Item Name', wrap: true }, { header: 'Location', wrap: true },
        { header: 'Required Stock', align: 'right' }, { header: 'Current Stock', align: 'right' },
        { header: 'Stock Value Ex VAT', align: 'right' }, { header: '% In Stock', align: 'right' },
        { header: 'Unit Price Ex VAT', align: 'right' }, { header: 'Re-order Qty', align: 'right' }, { header: 'Urgency' },
      ],
      rows: c.items.map((i, n) => [
        String(n + 1), i.sku, itemName(c.category, i), i.location, qty(i.requiredStock, i.unit), qty(i.currentStock, i.unit), money(i.value),
        // percentOfRequired is a fraction (0.28 = 28%), as the Excel file's 0% format reads it (F15-1).
        i.percentOfRequired === null ? '' : `${formatNumber(Math.round(i.percentOfRequired * 1000) / 10)}%`, money(i.unitCost),
        i.reorderQuantity === null ? '' : qty(i.reorderQuantity, i.unit), URGENCY[i.status] ?? i.status,
      ]),
      totals: [['', '', `Total ${label(c.category)}`, '', '', '', money(c.value), '', '', '', '']],
      empty: 'No items in this category.',
      // Owned but not on the shelf (F15-4).
      ...(c.onLoan ? { note: onLoanNote(c) } : {}),
    });
    sections.push({
      heading: `${label(c.category)}: stock used, ${formatDayOnly(r.from)} to ${formatDayOnly(r.to)}`,
      columns: [
        { header: 'Product ID' }, { header: 'Item Name', wrap: true }, { header: 'Rack', wrap: true },
        { header: 'Stock Used In QTY', align: 'right' }, { header: 'Stock In Value Ex VAT', align: 'right' },
      ],
      rows: c.used.map((u) => [u.sku, u.name, u.location, qty(u.used, u.unit), money(u.value)]),
      totals: [['', `Total used ${label(c.category)}`, '', '', money(c.usedValue)]],
      empty: 'Nothing was used in this period.',
    });
  }

  await downloadPdf({
    title: `Stock report, ${period}`,
    lines: [
      `Stock ${asAt}; stock used from ${formatDayOnly(r.from)} to ${formatDayOnly(r.to)}. Values excl. VAT, ${r.currency}.`,
      valuation(r),
      `URGENCY against Required Stock: urgent below ${r.bands.urgentBelowPercent}%, warning below ${r.bands.warningBelowPercent}%.`,
    ],
    sections,
  }, stockReportFilename(r, 'pdf'));
}
