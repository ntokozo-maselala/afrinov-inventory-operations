// Download the stock-used (consumption) report as Excel. Live: the backend's
// GET /reports/consumption/export. Frontend-only mode builds the same two
// sheets here from the mock report. The PDF copy is built here in both modes.
import { api, FRONTEND_ONLY, getToken } from './client';
import { errorMessage, filenameFromDisposition, triggerDownload } from './exportReport';
import { showsTrackedUse, type ConsumptionReport } from './reportTypes';
import { CATEGORIES, categoryLabel } from '../lib/categories';
import { downloadPdf, type PdfTable } from '../lib/pdf';
import { formatDate, formatDayOnly, formatNumber } from '../lib/format';
import { saDay } from '../lib/dates';
import { formatCurrency } from '../lib/currency';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const VALUE_RULE = 'Used = issued − returned; reversed issues and returns are left out. Value = used × unit cost, excl. VAT; a closed month at the cost kept when it was closed.';
const NEGATIVE_RULE = 'A negative Used means more came back than went out in the period: returned from issues before it.';
const kindText = (t: string) => (t === 'ISSUE' ? 'Issue' : t === 'RETURN' ? 'Return' : 'Correction');
/** A time as a Date whose UTC fields read South African time: ExcelJS writes a Date's UTC fields (F14-7). */
const saWallClock = (iso: string) => new Date(Date.parse(iso) + 2 * 3600e3);
/**
 * A name made safe for a file name. Split, not trimmed with a regex: an end anchor
 * on a run of hyphens is slow on long input. Accents are dropped (Zoë is zoe), and
 * letters with no plain spelling are kept as their code points, so two names in
 * another script don't come out the same.
 */
const slug = (s: string) => {
  const plain = s.normalize('NFKD').replace(/\p{M}/gu, '');
  const ascii = plain.split(/[^A-Za-z0-9]+/).filter(Boolean).join('-');
  const other = [...plain].filter((c) => c > '\x7f' && /[\p{L}\p{N}]/u.test(c)).map((c) => c.codePointAt(0)!.toString(16)).join('').slice(0, 32);
  return [ascii, other && `u${other}`].filter(Boolean).join('-');
};

/** The file's name says the selection: project, who it was issued to and category, then the period (F14-6), as the server names it. */
export function consumptionFileName(query: string, recipientName: string | undefined, ext: 'xlsx' | 'pdf'): string {
  const params = new URLSearchParams(query);
  const project = params.get('projectNumber');
  const category = params.get('category');
  const parts = [
    project ? slug(project === '__none__' ? 'no-project' : project) : '',
    recipientName ? slug(recipientName).toLowerCase() : '',
    category ? slug(categoryLabel(category)).toLowerCase() : '',
  ].filter(Boolean).map((p) => `-${p}`).join('');
  return `afrinov-consumption${parts}-${params.get('from') ?? ''}-to-${params.get('to') ?? ''}.${ext}`;
}
/** Several costs as "lowest–highest" when a closed month kept another (F14-1). */
const priceOf = (i: ConsumptionReport['items'][number], money: (n: number) => string) =>
  (i.unitCostMin !== undefined && i.unitCostMax !== undefined ? `${money(i.unitCostMin)}–${money(i.unitCostMax)}` : i.unitCost === null ? '-' : money(i.unitCost));
const withUnpriced = (value: string, n?: number) => (n ? `${value} (+${n} without a price)` : value);

export async function downloadConsumption(query: string, recipientName?: string): Promise<void> {
  const fallback = consumptionFileName(query, recipientName, 'xlsx');
  if (FRONTEND_ONLY) {
    triggerDownload(new Blob([await buildInBrowser(query)], { type: XLSX }), fallback);
    return;
  }
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(`/api/v1/reports/consumption/export?${query}`, {
      headers: { Accept: XLSX, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
  } catch {
    throw new Error('Unable to reach the server. Check your connection and try again.');
  }
  if (!res.ok) throw new Error(await errorMessage(res));
  const blob = await res.blob();
  if (blob.size === 0) throw new Error('Download failed: the file was empty.');
  triggerDownload(blob, filenameFromDisposition(res.headers.get('content-disposition'), fallback));
}

async function buildInBrowser(query: string): Promise<ArrayBuffer> {
  const r = await api.get<ConsumptionReport>(`/reports/consumption?${query}`);
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('By item');
  ws.getCell('A1').value = `Stock used, ${r.from} to ${r.to}`;
  ws.getCell('A2').value = VALUE_RULE + (r.total.negative ? ` ${NEGATIVE_RULE}` : '');
  ws.getRow(4).values = ['Code', 'Item', 'Unit', 'Issued', 'Returned', 'Used', 'Unit price', 'Value'];
  ws.getRow(4).font = { bold: true };
  const order = CATEGORIES.map((c) => c.value);
  const categories = [...new Set(r.items.map((i) => i.category))].sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
  for (const category of categories) {
    const group = r.items.filter((i) => i.category === category);
    ws.addRow([`${categoryLabel(category)} (${group.length})`]).font = { bold: true };
    for (const i of group) ws.addRow([i.sku, i.name, i.unitOfMeasure, i.issued, i.returned, i.used, i.unitCostMin !== undefined && i.unitCostMax !== undefined ? `${i.unitCostMin.toFixed(2)}–${i.unitCostMax.toFixed(2)}` : i.unitCost, i.value]);
    const cat = r.byCategory.find((c) => c.category === category);
    ws.addRow([null, `Subtotal ${categoryLabel(category)}${cat?.unpriced ? ` (+${cat.unpriced} without a price)` : ''}`, null, null, null, null, null, cat?.value ?? 0]).font = { bold: true };
    ws.addRow([]);
  }
  if (r.items.length === 0) ws.addRow(['Nothing was issued in this period.']);
  else {
    ws.addRow([null, `Total stock used (${r.total.items} item${r.total.items === 1 ? '' : 's'} with use)`, null, null, null, null, null, r.total.value]).font = { bold: true };
    if (r.total.unpriced > 0) ws.addRow([null, `${r.total.unpriced} item${r.total.unpriced === 1 ? ' has' : 's have'} no unit price and ${r.total.unpriced === 1 ? 'is' : 'are'} not in the total.`]);
  }

  const wp = wb.addWorksheet('By project');
  wp.getCell('A1').value = `Stock used by project, ${r.from} to ${r.to}`;
  wp.getRow(3).values = ['Project', 'Name', 'Items', 'Value', 'Without a price'];
  wp.getRow(3).font = { bold: true };
  for (const p of r.byProject) wp.addRow([p.projectNumber ?? 'No project', p.projectName ?? '', p.items, p.value, p.unpriced || null]);
  wp.addRow([null, 'Total', null, r.total.value, r.total.unpriced || null]).font = { bold: true };

  const wr = wb.addWorksheet('By recipient');
  wr.getCell('A1').value = `Stock issued by recipient, ${r.from} to ${r.to}`;
  wr.getRow(3).values = ['Issued to', 'Type', 'Issues', 'Items', 'Value', 'Used up', 'Broken', 'Still out', 'Without a price'];
  wr.getRow(3).font = { bold: true };
  for (const x of r.byRecipient) {
    wr.addRow([x.name ?? 'Not recorded', x.type ? x.type.charAt(0) + x.type.slice(1).toLowerCase() : '', x.issues, x.items, x.value, x.usedUp ?? 0, x.broken ?? 0, x.stillOut ?? 0, x.unpriced || null]);
  }
  wr.addRow(['Total', null, null, null, r.total.value, null, null, null, r.total.unpriced || null]).font = { bold: true };
  wr.addRow([]);
  wr.addRow(['Used up, broken and still out count items that track use after issue, as of when this was downloaded.']);

  if (r.lines) {
    const wl = wb.addWorksheet('Issues');
    wl.getCell('A1').value = `Issued to ${r.byRecipient[0]?.name ?? 'the recipient'}, ${r.from} to ${r.to}`;
    wl.getRow(3).values = ['Date', 'Issue/Return', 'Code', 'Item', 'Quantity', 'Unit', 'Project', 'Issued by', 'Used up', 'Broken', 'Still out'];
    wl.getRow(3).font = { bold: true };
    for (const l of r.lines) {
      wl.addRow([
        saWallClock(l.postedAt), kindText(l.type), l.sku, l.name, l.quantity, l.unitOfMeasure, l.projectNumber ?? '', l.issuedBy,
        l.usedUp ?? null, l.broken ?? null, l.stillOut ?? null,
      ]);
    }
  }
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}

/**
 * Stock used as a PDF, for the same selection as the page: the totals by
 * category, by project and by who it was issued to, then each item used.
 * `filters` says in words what the selection is, e.g. "Project: P-104 · Mall".
 */
export async function downloadConsumptionPdf(query: string, filters: string[], recipientName?: string): Promise<void> {
  const r = await api.get<ConsumptionReport>(`/reports/consumption?${query}`);
  const params = new URLSearchParams(query);
  const money = (n: number) => formatCurrency(n, r.currency);
  const period = `${formatDate(r.from)} to ${formatDate(r.to)}`;
  const order = CATEGORIES.map((c) => c.value);
  const categories = [...new Set(r.items.map((i) => i.category))].sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
  const nothing = 'Nothing was issued for this selection in this period.';
  // Used up, broken and still out, only when someone was issued an item that tracks use.
  const tracked = showsTrackedUse(r);
  const qty = (n: number | null | undefined) => (n ? formatNumber(n) : '-');

  const sections: PdfTable[] = [{
    heading: 'By category',
    columns: [{ header: 'Category', wrap: true }, { header: 'Items', align: 'right' }, { header: `Value (${r.currency})`, align: 'right' }],
    rows: r.byCategory.map((c) => [categoryLabel(c.category), formatNumber(c.items), withUnpriced(money(c.value), c.unpriced)]),
    totals: [['Total', formatNumber(r.total.items), withUnpriced(money(r.total.value), r.total.unpriced)]],
    empty: nothing,
  }];
  if (!params.get('projectNumber')) {
    sections.push({
      heading: 'By project',
      columns: [{ header: 'Project' }, { header: 'Name', wrap: true }, { header: 'Items', align: 'right' }, { header: `Value (${r.currency})`, align: 'right' }],
      rows: r.byProject.map((p) => [p.projectNumber ?? 'No project', p.projectName ?? '', formatNumber(p.items), withUnpriced(money(p.value), p.unpriced)]),
      totals: [['Total', '', formatNumber(r.total.items), withUnpriced(money(r.total.value), r.total.unpriced)]],
      empty: nothing,
    });
  }
  sections.push({
    heading: 'By who it was issued to',
    columns: [
      { header: 'Issued to', wrap: true }, { header: 'Type' }, { header: 'Issues', align: 'right' }, { header: 'Items', align: 'right' }, { header: `Value (${r.currency})`, align: 'right' },
      ...(tracked ? [{ header: 'Used up', align: 'right' as const }, { header: 'Broken', align: 'right' as const }, { header: 'Still out', align: 'right' as const }] : []),
    ],
    rows: r.byRecipient.map((x) => [
      x.name ?? 'Not recorded', x.type ? x.type.charAt(0) + x.type.slice(1).toLowerCase() : '', formatNumber(x.issues), formatNumber(x.items), withUnpriced(money(x.value), x.unpriced),
      ...(tracked ? [qty(x.usedUp), qty(x.broken), qty(x.stillOut)] : []),
    ]),
    totals: [['Total', '', '', formatNumber(r.total.items), withUnpriced(money(r.total.value), r.total.unpriced), ...(tracked ? ['', '', ''] : [])]],
    empty: nothing,
  });
  for (const category of categories) {
    const group = r.items.filter((i) => i.category === category);
    const cat = r.byCategory.find((c) => c.category === category);
    sections.push({
      heading: `${categoryLabel(category)}: by item (${group.length})`,
      columns: [
        { header: 'Code' }, { header: 'Item', wrap: true }, { header: 'Unit' },
        { header: 'Issued', align: 'right' }, { header: 'Returned', align: 'right' }, { header: 'Used', align: 'right' },
        { header: 'Unit price', align: 'right' }, { header: 'Value', align: 'right' },
      ],
      rows: group.map((i) => [
        i.sku, i.name, i.unitOfMeasure, formatNumber(i.issued), i.returned ? formatNumber(i.returned) : '-', formatNumber(i.used),
        priceOf(i, money), i.value === null ? '-' : money(i.value),
      ]),
      totals: [['', `Subtotal ${categoryLabel(category)}`, '', '', '', '', '', withUnpriced(money(cat?.value ?? 0), cat?.unpriced)]],
    });
  }
  if (r.lines) {
    sections.push({
      heading: `Issued to ${r.byRecipient[0]?.name ?? 'the recipient'}, issue by issue`,
      columns: [
        { header: 'Date' }, { header: 'Issue/Return' }, { header: 'Code' }, { header: 'Item', wrap: true },
        { header: 'Quantity', align: 'right' }, { header: 'Unit' }, { header: 'Project' }, { header: 'Issued by' },
        ...(tracked ? [{ header: 'Used up', align: 'right' as const }, { header: 'Broken', align: 'right' as const }, { header: 'Still out', align: 'right' as const }] : []),
      ],
      rows: r.lines.map((l) => [
        // The South African day, wherever the person downloading is.
        formatDayOnly(saDay(new Date(l.postedAt))), kindText(l.type), l.sku, l.name, formatNumber(l.quantity), l.unitOfMeasure, l.projectNumber ?? '', l.issuedBy,
        ...(tracked ? [qty(l.usedUp), qty(l.broken), l.stillOut == null ? '-' : formatNumber(l.stillOut)] : []),
      ]),
    });
  }

  await downloadPdf({
    title: `Stock used, ${period}`,
    lines: [
      ...(filters.length ? [filters.join('  ·  ')] : ['All projects, everyone, all categories']),
      VALUE_RULE.replace('−', '-').replace('×', 'x'),
      ...(r.total.negative ? [NEGATIVE_RULE] : []),
      ...(tracked ? ['Used up, broken and still out count items that track use after issue, as of now.'] : []),
    ],
    sections,
    notes: r.total.unpriced > 0 ? [`${r.total.unpriced} item${r.total.unpriced === 1 ? ' has' : 's have'} no unit price and ${r.total.unpriced === 1 ? 'is' : 'are'} not in the values.`] : [],
  }, consumptionFileName(query, recipientName, 'pdf'));
}
