// Excel downloads for the grouped Movements reports (received stock, issued
// stock, stock counts), built in the browser from the same API the page shows, so live and
// frontend-only mode give the same file. One row per line, with the delivery or
// issue or count it belongs to repeated, so the sheet can be sorted and filtered.
// The PDF copies keep each delivery, issue slip or count together instead.
import { api } from './client';
import { triggerDownload } from './exportReport';
import type { ActivityRow, CountRecord, IssueSlip, ReceiptRecord } from './types';
import { downloadPdf, type PdfAbout } from '../lib/pdf';
import { formatDate, formatDateTime, formatNumber } from '../lib/format';
import { issueStillOut, tracksUseOn } from '../lib/movementReason';
import { describeReceipt, isConfirmed } from '../lib/receipts';
import { saWallClock } from '../lib/dates';
import { allReversed } from '../lib/slips';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** The most records one download fetches; the page asks for a shorter range beyond it. */
const LIMIT = 2_000;

async function fetchAll<T extends { cursor: string }>(path: string): Promise<T[]> {
  const rows: T[] = [];
  for (let before = ''; ;) {
    const page = await api.get<T[]>(`${path}&limit=200${before ? `&before=${encodeURIComponent(before)}` : ''}`);
    rows.push(...page);
    if (page.length < 200) return rows;
    if (rows.length >= LIMIT) throw new Error(`More than ${LIMIT} records match. Choose a shorter date range.`);
    before = page[page.length - 1]!.cursor;
  }
}

function fileRange(query: string): string {
  const p = new URLSearchParams(query);
  const from = p.get('from') ?? '';
  const to = p.get('to') ?? from;
  return to && to !== from ? `${from}-to-${to}` : from;
}

/** Times as South African time (F17-4); the columns listed in days are dates only. */
async function download(title: string, file: string, header: string[], rows: Array<Array<string | number | Date | null>>, empty: string, dayColumns: number[] = []) {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(title, { views: [{ state: 'frozen', ySplit: 3 }] });
  ws.getCell('A1').value = title;
  ws.getCell('A1').font = { bold: true, size: 14 };
  ws.getRow(3).values = header;
  ws.getRow(3).font = { bold: true };
  for (const r of rows) {
    const row = ws.addRow(r);
    r.forEach((v, i) => { if (v instanceof Date) row.getCell(i + 1).numFmt = dayColumns.includes(i) ? 'yyyy-mm-dd' : 'yyyy-mm-dd hh:mm'; });
  }
  if (rows.length === 0) ws.addRow([empty]);
  ws.columns.forEach((c) => { c.width = 18; });
  triggerDownload(new Blob([await wb.xlsx.writeBuffer()], { type: XLSX }), file);
}

export async function downloadReceivedStock(query: string): Promise<void> {
  const receipts = await fetchAll<ReceiptRecord>(`/stock-receipts?${query}`);
  await download(
    'Received stock',
    `afrinov-received-stock-${fileRange(query)}.xlsx`,
    ['Booked', 'Delivery note date', 'Supplier', 'Delivery note / invoice no.', 'Receipt no.', 'Received by', 'Code', 'Item', 'Into location', 'Quantity', 'Unit'],
    receipts.flatMap((r) => r.lines.map((l) => [
      saWallClock(r.postedAt), saWallClock(r.receivedAt), r.supplierName, r.deliveryRef ?? '', r.number, r.receivedByName, l.sku, l.name, l.locationName, Number(l.quantity), l.unitOfMeasure,
    ])),
    'No stock was received on these dates.',
    [1],
  );
}

export async function downloadIssuedStock(query: string): Promise<void> {
  const slips = await fetchAll<IssueSlip>(`/inventory-issues?${query}`);
  // As the page: used up, broken and still out when an item tracks use, or once did.
  const tracked = tracksUseOn(slips.flatMap((s) => s.lines));
  await download(
    'Issued stock',
    `afrinov-issued-stock-${fileRange(query)}.xlsx`,
    ['Issued', 'Issued to', 'Project', 'Issued by', 'Code', 'Item', 'From location', 'Issued qty', 'Returned',
      ...(tracked ? ['Used up', 'Broken', 'Still out'] : []), 'Unit', 'Reversed', 'Receipt'],
    slips.flatMap((s) => s.lines.map((l) => [
      saWallClock(s.issuedAt), s.recipientName ?? 'Not recorded', s.projectNumber ?? '', s.issuedByName, l.materialSku, l.materialName, l.locationName,
      Math.abs(Number(l.quantity)), Number(l.returnedQuantity ?? 0),
      ...(tracked ? [Number(l.usedUpQuantity ?? 0), Number(l.brokenQuantity ?? 0), issueStillOut(l)] : []),
      // Whether the person collecting confirmed the slip, as the page's Receipt column (F17-9).
      l.unitOfMeasure ?? '', l.reversedById ? 'Yes' : '', describeReceipt(s.receipt, s.recipientName, allReversed(s)).badge,
    ])),
    'No stock was issued on these dates.',
  );
}

export async function downloadStockCounts(query: string): Promise<void> {
  const counts = await fetchAll<CountRecord>(`/stock-counts?${query}`);
  await download(
    'Stock counts',
    `afrinov-stock-counts-${fileRange(query)}.xlsx`,
    ['Counted', 'Location', 'Counted by', 'Items counted', 'Differences', 'Note', 'Code', 'Item', 'System', 'Counted qty', 'Difference', 'Unit', 'Item note'],
    counts.flatMap((c) => {
      const head = [saWallClock(c.at), c.locationName, c.countedByName, c.counted, c.adjusted, c.note ?? ''];
      // A full sheet where one was kept; older counts give their differences only.
      if (c.lines.length > 0) {
        return c.lines.map((l) => [...head, l.sku, l.name, Number(l.expected), Number(l.counted), Math.round((Number(l.counted) - Number(l.expected)) * 10000) / 10000, l.unitOfMeasure, l.note ?? '']);
      }
      return c.differences.length === 0
        ? [[...head, '', 'No differences', null, null, null, '']]
        : c.differences.map((d) => [...head, d.sku, d.name, null, null, Number(d.quantity), d.unitOfMeasure]);
    }),
    'No counts were posted on these dates.',
  );
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Received stock as a PDF: each delivery with its supplier, delivery note and lines. */
export async function downloadReceivedStockPdf(query: string, about: PdfAbout): Promise<void> {
  const receipts = await fetchAll<ReceiptRecord>(`/stock-receipts?${query}`);
  await downloadPdf({
    ...about,
    lines: [...about.lines, `${plural(receipts.length, 'delivery', 'deliveries')}, ${plural(receipts.reduce((n, r) => n + r.lines.length, 0), 'line')}`],
    sections: receipts.length === 0
      ? [{ columns: [], rows: [], empty: 'No stock was received on these dates.' }]
      : receipts.map((r) => ({
        heading: `${formatDate(r.postedAt)}  ·  ${r.supplierName}  ·  ${r.deliveryRef ?? 'No delivery note'}`,
        note: `Receipt ${r.number}, received by ${r.receivedByName}; delivery note dated ${formatDate(r.receivedAt)}`,
        columns: [{ header: 'Code' }, { header: 'Item', wrap: true }, { header: 'Into location', wrap: true }, { header: 'Quantity', align: 'right' as const }, { header: 'Unit' }],
        rows: r.lines.map((l) => [l.sku, l.name, l.locationName, formatNumber(Number(l.quantity)), l.unitOfMeasure]),
      })),
  }, `afrinov-received-stock-${fileRange(query)}.pdf`);
}

/** Issued stock as a PDF: each issue slip with who it went to, the project and its lines. */
export async function downloadIssuedStockPdf(query: string, about: PdfAbout): Promise<void> {
  const slips = await fetchAll<IssueSlip>(`/inventory-issues?${query}`);
  const tracked = tracksUseOn(slips.flatMap((s) => s.lines));
  const figure = (q: number | null) => (q === null ? '' : q ? formatNumber(q) : '-');
  await downloadPdf({
    ...about,
    lines: [...about.lines, `${plural(slips.length, 'issue')}, ${plural(slips.reduce((n, s) => n + s.lines.length, 0), 'line')}`],
    sections: slips.length === 0
      ? [{ columns: [], rows: [], empty: 'No stock was issued on these dates.' }]
      : slips.map((s) => ({
        heading: `${formatDateTime(s.issuedAt)}  ·  Issued to ${s.recipientName ?? 'not recorded'}${s.projectNumber ? `  ·  Project ${s.projectNumber}` : ''}`,
        // Who confirmed it and how, or a line to sign on paper (ADR-034).
        note: `Issued by ${s.issuedByName}  ·  Receipt: ${isConfirmed(s.receipt) || allReversed(s) ? describeReceipt(s.receipt, s.recipientName, allReversed(s)).text : 'not confirmed. Received by ____________  Signature ____________  Date ________'}`,
        columns: [
          { header: 'Code' }, { header: 'Item', wrap: true }, { header: 'From location', wrap: true },
          { header: 'Issued', align: 'right' as const }, { header: 'Returned', align: 'right' as const },
          ...(tracked ? [{ header: 'Used up', align: 'right' as const }, { header: 'Broken', align: 'right' as const }, { header: 'Still out', align: 'right' as const }] : []),
          { header: 'Unit' }, { header: 'Reversed' },
        ],
        rows: s.lines.map((l) => [
          l.materialSku, l.materialName, l.locationName, formatNumber(Math.abs(Number(l.quantity))),
          Number(l.returnedQuantity ?? 0) ? formatNumber(Number(l.returnedQuantity)) : '-',
          ...(tracked ? [figure(Number(l.usedUpQuantity ?? 0)), figure(Number(l.brokenQuantity ?? 0)), issueStillOut(l) === null ? '' : formatNumber(issueStillOut(l)!)] : []),
          l.unitOfMeasure ?? '', l.reversedById ? 'Yes' : '',
        ]),
      })),
  }, `afrinov-issued-stock-${fileRange(query)}.pdf`);
}

/** Stock counts as a PDF: each count with its sheet (or, for older counts, its differences) and notes. */
export async function downloadStockCountsPdf(query: string, about: PdfAbout): Promise<void> {
  const counts = await fetchAll<CountRecord>(`/stock-counts?${query}`);
  const columns = [
    { header: 'Code' }, { header: 'Item', wrap: true }, { header: 'System', align: 'right' as const },
    { header: 'Counted', align: 'right' as const }, { header: 'Difference', align: 'right' as const },
    { header: 'Unit' }, { header: 'Note', wrap: true },
  ];
  await downloadPdf({
    ...about,
    lines: [...about.lines, plural(counts.length, 'count')],
    sections: counts.length === 0
      ? [{ columns: [], rows: [], empty: 'No counts were posted on these dates.' }]
      : counts.map((c) => ({
        heading: `${formatDateTime(c.at)}  ·  ${c.locationName}  ·  ${plural(c.counted, 'item')} counted, ${plural(c.adjusted, 'difference')}`,
        note: [`Counted by ${c.countedByName}`, c.note, c.lines.length === 0 && c.differences.length > 0 ? 'Posted before full sheets were kept: differences only.' : null].filter(Boolean).join('. '),
        columns,
        rows: c.lines.length > 0
          ? c.lines.map((l) => {
            const diff = Math.round((Number(l.counted) - Number(l.expected)) * 10000) / 10000;
            return [l.sku, l.name, formatNumber(Number(l.expected)), formatNumber(Number(l.counted)), diff === 0 ? '-' : `${diff > 0 ? '+' : ''}${formatNumber(diff)}`, l.unitOfMeasure, l.note ?? ''];
          })
          : c.differences.map((d) => [d.sku, d.name, '', '', `${Number(d.quantity) > 0 ? '+' : ''}${formatNumber(Number(d.quantity))}`, d.unitOfMeasure, '']),
        empty: 'No differences.',
      })),
  }, `afrinov-stock-counts-${fileRange(query)}.pdf`);
}

/** What kind of record a change was to, in the page's words. Kept here so the downloads don't load the page. */
const CHANGE_KIND: Record<string, string> = {
  Material: 'Item', Location: 'Location', Rack: 'Rack', Project: 'Project', Recipient: 'Recipient', Supplier: 'Supplier', User: 'User', WorkbookImport: 'Import',
};

/** Other changes (GET /activity) as Excel: one row per change, as the page lists them (F17-11). */
export async function downloadOtherChanges(query: string): Promise<void> {
  const rows = await fetchAll<ActivityRow>(`/activity?${query}`);
  await download(
    'Other changes',
    `afrinov-other-changes-${fileRange(query)}.xlsx`,
    ['When', 'Kind', 'What happened', 'By'],
    rows.map((r) => [saWallClock(r.at), CHANGE_KIND[r.entityType] ?? r.entityType, r.summary, r.actorName]),
    'Nothing was changed on these dates.',
  );
}

/** Other changes as a PDF. */
export async function downloadOtherChangesPdf(query: string, about: PdfAbout): Promise<void> {
  const rows = await fetchAll<ActivityRow>(`/activity?${query}`);
  await downloadPdf({
    ...about,
    lines: [...about.lines, plural(rows.length, 'change')],
    sections: [{
      columns: [{ header: 'When' }, { header: 'Kind' }, { header: 'What happened', wrap: true }, { header: 'By' }],
      rows: rows.map((r) => [formatDateTime(r.at), CHANGE_KIND[r.entityType] ?? r.entityType, r.summary, r.actorName]),
      empty: 'Nothing was changed on these dates.',
    }],
  }, `afrinov-other-changes-${fileRange(query)}.pdf`);
}
