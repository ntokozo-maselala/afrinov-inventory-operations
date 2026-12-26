// The stock report workbook, in the stock workbook's own layout so management
// reads it the way it always has: an Overview, then per category a Summary
// sheet (S.N # … URGENCY, total above the table) and a Used sheet ("Used
// Stock Inventory": Product ID, Item Name, Rack, Stock Used In QTY, Stock In
// Value Ex VAT).
import ExcelJS from 'exceljs';
import type { MonthEndCategory, MonthEndProject, MonthEndReport } from './month-end.service.js';
import { saDayOf } from '../../shared/dates.js';
import { monthLabel } from './month-close.service.js';

/** Sheet names as the workbook shortens them (Excel allows 31 characters). */
const SHEET: Record<string, { summary: string; used: string; label: string; title: string }> = {
  CONSUMABLES: { summary: 'Stock Summary', used: 'Consumables Used', label: 'Consumables', title: 'STOCK INVENTORY' },
  FASTENERS_SLUGS_INSULATION: { summary: 'FS&I Stock Summary', used: 'FS&I Used', label: 'Fasteners, Slugs & Insulation', title: 'STOCK INVENTORY' },
  TOOLING_PPE_ELECTRICAL: { summary: 'TP&E Stock Summary', used: 'TP&E Used', label: 'Tooling, PPE & Electrical', title: 'STOCK INVENTORY' },
  PROJECT_MATERIAL: { summary: 'Project Stock Summary', used: 'Project Used', label: 'Project Material', title: 'PROJECT INVENTORY' },
  TOOLS: { summary: 'Tools Summary', used: 'Tools Used', label: 'Tools', title: 'STOCK INVENTORY' },
};

const QTY = '#,##0.####';
const MONEY = '#,##0.00';
const FILL: Record<string, string> = { URGENT: 'FFF8D7DA', WARNING: 'FFFFF3CD', OK: 'FFD4EDDA' };
const URGENCY: Record<string, string> = { URGENT: 'URGENT', WARNING: 'WARNING', OK: 'OK', NOT_SET: 'NOT SET' };

/** Build the XLSX download name: the month when the report covers one, otherwise both dates. */
export function monthEndFilename(r: Pick<MonthEndReport, 'month' | 'from' | 'to'>): string {
  return `afrinov-stock-report-${r.month ?? `${r.from}-to-${r.to}`}.xlsx`;
}

/** Format a YYYY-MM-DD day in UTC using the en-ZA long date format. */
function dayLabel(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-ZA', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** The report's period for titles: "September 2026" for a whole month, otherwise its first and last days. */
export function periodLabel(r: Pick<MonthEndReport, 'month' | 'from' | 'to'>): string {
  if (r.month) return new Date(`${r.month}-01T00:00:00Z`).toLocaleDateString('en-ZA', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return r.from === r.to ? dayLabel(r.from) : `${dayLabel(r.from)} to ${dayLabel(r.to)}`;
}

/** How the figures are valued: kept, live, or live with some months' use at kept costs (F15-2, F15-7). */
export function valuationNote(r: Pick<MonthEndReport, 'closed' | 'keptMonths'>): string {
  // The close date is the South African day it was closed on, as the page shows it.
  if (r.closed) return `as kept when the month was closed on ${saDayOf(new Date(r.closed.closedAt))} by ${r.closed.closedBy}`;
  const kept = r.keptMonths ?? [];
  if (kept.length > 0) return `stock at unit prices now; stock used in ${kept.map(monthLabel).join(', ')} at the unit prices kept when ${kept.length === 1 ? 'it was' : 'they were'} closed`;
  return 'at unit prices now';
}

const STATUS_WORD: Record<string, string> = { PLANNING: 'planning', ACTIVE: 'active', ON_HOLD: 'on hold', COMPLETED: 'completed', CANCELLED: 'cancelled' };

/** "1369 · Plant upgrade (completed)": its status at the end of the period, and today's when that differs (F15-11). */
export function projectLabel(p: MonthEndProject): string {
  if (!p.projectNumber) return 'No project yet';
  const word = (s: string | null | undefined) => (s ? STATUS_WORD[s] ?? s.toLowerCase() : '');
  const then = p.status === 'COMPLETED' || p.status === 'CANCELLED' || p.statusNow ? word(p.status) : '';
  const status = p.statusNow ? `${then} then; ${word(p.statusNow)} now` : then;
  return `${p.projectNumber}${p.name ? ` · ${p.name}` : ''}${status ? ` (${status})` : ''}`;
}

/** "2 each on loan at the end: counted towards Required Stock, not in Current Stock or value." (F15-4) */
// Written as the page and the browser's workbook write a quantity: up to four decimals, grouped (en-ZA).
const loanQty = new Intl.NumberFormat('en-ZA', { minimumFractionDigits: 0, maximumFractionDigits: 4 });
export const onLoanNote = (n: number, unit?: string) => `${loanQty.format(n)}${unit ? ` ${unit}` : ''} on loan at the end: counted towards Required Stock, not in Current Stock or value.`;

/** The unit of a category's tools on loan, when they all share one; else none, as the total then mixes units. */
export function loanUnit(c: MonthEndCategory): string | undefined {
  const units = new Set(c.items.filter((i) => (i.onLoan ?? 0) > 0).map((i) => i.unit ?? ''));
  const [only] = [...units];
  return units.size === 1 && only ? only : undefined;
}

/** Apply bold, wrapped header styling and gray cell fills to the supplied row. */
function headerRow(row: ExcelJS.Row) {
  row.font = { bold: true };
  row.alignment = { wrapText: true, vertical: 'middle' };
  row.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFEFEF' } }; });
}

/**
 * Serialize the supplied report to XLSX bytes: Overview, then Summary and Used
 * sheets for each category. Uses the supplied values and totals without fetching
 * or recalculating stock; null item values become blank cells.
 * @throws Propagates workbook construction and serialization errors.
 */
export async function buildMonthEndXlsx(r: MonthEndReport): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Afrinov IMS';
  const asAt = dayLabel(r.to);

  // ── Overview ──────────────────────────────────────────────────────────
  const ov = wb.addWorksheet('Overview');
  ov.columns = [{ width: 32 }, { width: 10 }, { width: 10 }, { width: 18 }, { width: 10 }, { width: 10 }, { width: 18 }, { width: 16 }, { width: 16 }];
  ov.getCell('A1').value = `Stock report, ${periodLabel(r)}`;
  ov.getCell('A1').font = { bold: true, size: 16, color: { argb: 'FFE3001B' } };
  ov.getCell('A2').value = `Stock as at the end of ${asAt}; stock used from ${r.from} to ${r.to}. `
    // A closed month says its figures were kept; any other period, that it is valued at today's prices (system audit G1).
    + `Values excl. VAT, ${r.currency}, ${valuationNote(r)}. Items without a unit price add nothing to a value. URGENT below ${r.bands.urgentBelowPercent}% of Required Stock, `
    + `WARNING below ${r.bands.warningBelowPercent}%.`;
  ov.getCell('A2').font = { italic: true, color: { argb: 'FF555555' } };
  const oh = ov.getRow(4);
  oh.values = ['Category', 'Items', 'In stock', `Stock value (${r.currency})`, 'Urgent', 'Warning', `Used in period (${r.currency})`, 'Stock without a price', 'Used without a price'];
  headerRow(oh);
  for (const c of r.categories) {
    // Items without a price add R 0: each value's count sits beside it (F15-3). A month kept before this has no count.
    const row = ov.addRow([SHEET[c.category]?.label ?? c.category, c.items.length, c.itemsInStock, c.value, c.urgent, c.warning, c.usedValue, c.unpriced || null, c.usedUnpriced || null]);
    row.getCell(4).numFmt = MONEY;
    row.getCell(7).numFmt = MONEY;
  }
  const ot = ov.addRow(['Total', r.total.items, r.total.itemsInStock, r.total.value, r.total.urgent, r.total.warning, r.total.usedValue, r.total.unpriced || null, r.total.usedUnpriced || null]);
  ot.font = { bold: true };
  ot.getCell(4).numFmt = MONEY;
  // Project material still in the store at the end of the period, held for a
  // project or left from before: as the report page lists it (Qodo, PR #126).
  const held = r.projects.filter((p) => p.itemsInStock > 0);
  if (held.length > 0) {
    ov.addRow([]);
    const ph = ov.addRow(['Project material still in the store', 'Items', 'In stock', `Stock value (${r.currency})`]);
    headerRow(ph);
    for (const p of held) {
      ov.addRow([projectLabel(p), p.items, p.itemsInStock, p.value]).getCell(4).numFmt = MONEY;
    }
  }
  ot.getCell(7).numFmt = MONEY;

  for (const c of r.categories) {
    const names = SHEET[c.category] ?? { summary: c.category.slice(0, 31), used: `${c.category.slice(0, 26)} Used`, label: c.category, title: 'STOCK INVENTORY' };

    // ── Summary: as the workbook's Stock Summary sheets ──────────────────
    const ws = wb.addWorksheet(names.summary, { views: [{ state: 'frozen', ySplit: 4 }] });
    ws.columns = [
      { width: 7 }, { width: 14 }, { width: 44 }, { width: 18 }, { width: 10 }, { width: 10 },
      { width: 14 }, { width: 10 }, { width: 12 }, { width: 11 }, { width: 11 }, { width: 8 },
    ];
    ws.getCell('B2').value = c.value;
    ws.getCell('B2').numFmt = MONEY;
    ws.getCell('B2').font = { bold: true, size: 14 };
    ws.getCell('B3').value = `${names.title} — as at ${asAt}${c.onLoan ? `. ${onLoanNote(c.onLoan, loanUnit(c))}` : ''}`;
    ws.getCell('B3').font = { bold: true };
    const sh = ws.getRow(4);
    sh.values = ['S.N #:', 'Product ID', 'Item Name', 'Location', 'Required Stock', 'Current Stock', 'Stock Value VAT Exl',
      '% In Stock Re-Up', 'Unit Price Ex VAT', 'Re Order IN QTY', 'URGENCY', 'Unit'];
    headerRow(sh);
    c.items.forEach((i, n) => {
      // Projects material names its project: "[1369] Pipe", or "[no project] Plate".
      const name = c.category === 'PROJECT_MATERIAL' ? `[${i.project ?? 'no project'}] ${i.name}` : i.name;
      const row = ws.addRow([n + 1, i.sku, name, i.location, i.requiredStock, i.currentStock, i.value, i.percentOfRequired, i.unitCost, i.reorderQuantity, URGENCY[i.status], i.unit ?? '']);
      for (const k of [5, 6, 10]) row.getCell(k).numFmt = QTY;
      row.getCell(7).numFmt = MONEY;
      row.getCell(8).numFmt = '0%';
      row.getCell(9).numFmt = MONEY;
      const fill = FILL[i.status];
      if (fill) row.getCell(11).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } };
    });

    // ── Used: as the workbook's Stock Report sheets ──────────────────────
    const wu = wb.addWorksheet(names.used, { views: [{ state: 'frozen', ySplit: 5 }] });
    wu.columns = [{ width: 14 }, { width: 44 }, { width: 18 }, { width: 14 }, { width: 16 }, { width: 8 }];
    wu.getCell('A3').value = c.usedValue;
    wu.getCell('A3').numFmt = MONEY;
    wu.getCell('A3').font = { bold: true, size: 14 };
    wu.getCell('A4').value = `Used Stock Inventory — ${r.from} to ${r.to}`;
    wu.getCell('A4').font = { bold: true };
    const uh = wu.getRow(5);
    uh.values = ['Product ID', 'Item Name', 'Rack', 'Stock Used In QTY', 'Stock In Value Ex VAT', 'Unit'];
    headerRow(uh);
    if (c.used.length === 0) wu.addRow(['', 'Nothing was used in this period.']);
    for (const u of c.used) {
      const row = wu.addRow([u.sku, u.name, u.location, u.used, u.value, u.unit ?? '']);
      row.getCell(4).numFmt = QTY;
      row.getCell(5).numFmt = MONEY;
    }
  }

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}
