// Download the Movements list, with its filters, as Excel. Live: the backend's
// GET /inventory-transactions/export. Frontend-only mode builds the same sheet
// here from the mock history. The PDF copy is built here in both modes.
import { api, FRONTEND_ONLY, getToken } from './client';
import { errorMessage, filenameFromDisposition, triggerDownload } from './exportReport';
import type { MovementRow } from './types';
import { movementProject } from '../lib/heldFor';
import { downloadPdf, type PdfAbout, type PdfColumn } from '../lib/pdf';
import { formatNumber, formatSaDateTime } from '../lib/format';
import { movementReason, figureColumns } from '../lib/movementReason';
import { saWallClock, today } from '../lib/dates';
import { referenceText } from '../lib/movementReference';

/** Each report's name in a file name, so two reports never download under one name (F17-10). Kept in step with the backend's movements-export.ts. */
export const REPORT_FILE_NAME: Record<string, string> = { all: 'movements', transfers: 'transfers', writeoffs: 'write-offs', loans: 'tool-loans', returned: 'returned-stock' };

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const LIMIT = 10_000;

const TYPE_LABEL: Record<string, string> = {
  RECEIPT: 'Receipt', ISSUE: 'Issue', TRANSFER_OUT: 'Transfer out', TRANSFER_IN: 'Transfer in', ADJUSTMENT: 'Adjustment', RETURN: 'Return', LOAN: 'Check out', LOAN_RETURN: 'Check in',
  DUE_DATE_CHANGE: 'Due date moved',
  USED_UP: 'Used up',
  BROKEN: 'Broken',
  OUTCOME_WITHDRAWN: 'Withdrawn',
  ITEM_DEACTIVATED: 'Item deactivated',
  ITEM_REACTIVATED: 'Item reactivated',
};

/** When a tool loan is due, as its row tells it, in the backend download's words. */
export function dueText(m: MovementRow): string {
  if (!m.dueOn) return '';
  if (m.type === 'DUE_DATE_CHANGE') return m.previousDueOn ? `${m.previousDueOn} → ${m.dueOn}` : m.dueOn;
  if (m.type === 'LOAN') return m.currentDueOn && m.currentDueOn !== m.dueOn ? `${m.dueOn} (now ${m.currentDueOn})` : m.dueOn;
  if (m.type === 'LOAN_RETURN' && m.daysLate != null) return m.daysLate > 0 ? `${m.dueOn} (${m.daysLate} day${m.daysLate === 1 ? '' : 's'} late)` : `${m.dueOn} (on time)`;
  return m.dueOn;
}

/** The note, with why tools were lent to someone with an overdue one. */
const noteText = (m: MovementRow) => [m.reasonNote, m.overdueOverrideReason ? `Lent while overdue: ${m.overdueOverrideReason}` : null].filter(Boolean).join(' · ');
/** A quantity, or nothing for a due date change, which moves no stock. */
const quantityOf = (m: MovementRow, abs = false) => (m.quantity === null ? '' : formatNumber(abs ? Math.abs(Number(m.quantity)) : Number(m.quantity)));

/** The person column, named for the report, as the backend's download names it. */
const PERSON_HEADER: Partial<Record<string, string>> = { writeoffs: 'Responsible', loans: 'Checked out to', returned: 'Returned by' };
const RESPONSIBLE_REASONS = new Set(['DAMAGE', 'LOSS', 'SCRAP']);

export async function downloadMovements(query: string): Promise<void> {
  const params = new URLSearchParams(query);
  const from = params.get('from');
  const to = params.get('to');
  const fallback = `afrinov-${REPORT_FILE_NAME[params.get('report') ?? 'all'] ?? 'movements'}-${from || to ? `${from ?? 'start'}-to-${to ?? 'today'}` : today()}.xlsx`;
  if (FRONTEND_ONLY) {
    triggerDownload(new Blob([await buildInBrowser(query)], { type: XLSX }), fallback);
    return;
  }
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(`/api/v1/inventory-transactions/export?${query}`, {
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
  const rows: MovementRow[] = [];
  for (let before = ''; rows.length < LIMIT;) {
    const page = await api.get<MovementRow[]>(`/inventory-transactions?${query}&limit=1000${before ? `&before=${encodeURIComponent(before)}` : ''}`);
    rows.push(...page);
    if (page.length < 1000) break;
    before = page[page.length - 1]!.cursor;
  }
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Movements');
  ws.getCell('A1').value = 'Stock movements';
  ws.getCell('A2').value = `${rows.length} movement${rows.length === 1 ? '' : 's'}`;
  const report = new URLSearchParams(query).get('report') ?? '';
  const person = PERSON_HEADER[report] ?? 'Issued to';
  const notKnown = (m: MovementRow) => (report === 'writeoffs' && m.reasonCode && RESPONSIBLE_REASONS.has(m.reasonCode) ? 'Not known' : '');
  ws.getRow(4).values = ['When', 'Type', 'Code', 'Item', 'Location', 'Quantity', 'Unit', person, 'Project', 'Due back', 'Reason', 'Note', 'Reference', 'By', 'Used up', 'Broken', 'Still out'];
  ws.getRow(4).font = { bold: true };
  for (const m of rows) {
    const type = TYPE_LABEL[m.type] ?? m.type;
    ws.addRow([
      saWallClock(m.postedAt),
      m.reversesId ? `${type} (reversal)` : m.reversedById ? `${type} (reversed)` : type,
      m.materialSku, m.materialName, m.locationName, m.quantity === null ? null : Number(m.quantity), m.unitOfMeasure ?? '',
      m.recipientName ?? notKnown(m), movementProject(m) ?? '', dueText(m), movementReason(m), noteText(m),
      referenceText(m),
      m.actorName,
      ...figureColumns(m),
    ]);
  }
  ws.getColumn(1).numFmt = 'yyyy-mm-dd hh:mm';
  if (rows.length === 0) ws.addRow(['No movements match these filters.']);
  return wb.xlsx.writeBuffer();
}

/** The most movements one PDF holds; beyond it the page asks for a shorter range. */
const PDF_LIMIT = 5_000;

const reason = (m: MovementRow) => movementReason(m);
/** A reversal, or the line it reversed, says so in a report with no Type column, as the page's badge does (F17-1). */
const reversalMark = (m: MovementRow) => (m.reversesId ? ' (reversal)' : m.reversedById ? ' (reversed)' : '');
/** Times in South African time, wherever the PDF is made (F17-4). */
const when = (iso: string) => formatSaDateTime(new Date(iso));
const typeLabel = (m: MovementRow) => {
  const type = TYPE_LABEL[m.type] ?? m.type;
  return m.reversesId ? `${type} (reversal)` : m.reversedById ? `${type} (reversed)` : type;
};

/** Each ledger report's columns, as the page shows them. */
const condition = (m: MovementRow) => (m.type !== 'LOAN_RETURN' ? '' : m.reasonCode === 'DAMAGE' ? 'Damaged' : m.reasonCode === 'LOSS' ? 'Lost' : 'Good');

const LEDGER: Record<'all' | 'transfers' | 'writeoffs' | 'loans' | 'returned', Array<PdfColumn & { cell: (m: MovementRow) => string }>> = {
  all: [
    { header: 'When', cell: (m) => when(m.postedAt) },
    { header: 'Type', cell: typeLabel },
    { header: 'Code', cell: (m) => m.materialSku },
    { header: 'Item', wrap: true, cell: (m) => m.materialName },
    { header: 'Location', wrap: true, cell: (m) => m.locationName },
    { header: 'Quantity', align: 'right', cell: (m) => quantityOf(m) },
    { header: 'Unit', cell: (m) => m.unitOfMeasure ?? '' },
    { header: 'Reason', wrap: true, cell: (m) => [reason(m), m.type === 'DUE_DATE_CHANGE' ? dueText(m) : null, m.reasonNote].filter(Boolean).join(': ') },
    { header: 'Issued to', wrap: true, cell: (m) => m.recipientName ?? '' },
    { header: 'Project', cell: (m) => movementProject(m) ?? '' },
    { header: 'By', cell: (m) => m.actorName },
  ],
  transfers: [
    { header: 'When', cell: (m) => when(m.postedAt) },
    { header: 'Code', cell: (m) => m.materialSku },
    { header: 'Item', wrap: true, cell: (m) => m.materialName },
    { header: 'From', wrap: true, cell: (m) => m.locationName },
    { header: 'To', wrap: true, cell: (m) => m.otherLocationName ?? '' },
    { header: 'Quantity', align: 'right', cell: (m) => `${formatNumber(Math.abs(Number(m.quantity)))}${reversalMark(m)}` },
    { header: 'Unit', cell: (m) => m.unitOfMeasure ?? '' },
    { header: 'By', cell: (m) => m.actorName },
  ],
  writeoffs: [
    { header: 'When', cell: (m) => when(m.postedAt) },
    { header: 'Code', cell: (m) => m.materialSku },
    { header: 'Item', wrap: true, cell: (m) => m.materialName },
    { header: 'Location', wrap: true, cell: (m) => m.locationName },
    { header: 'Quantity', align: 'right', cell: (m) => `${formatNumber(Number(m.quantity))}${reversalMark(m)}` },
    { header: 'Unit', cell: (m) => m.unitOfMeasure ?? '' },
    { header: 'Reason', wrap: true, cell: reason },
    { header: 'Responsible', wrap: true, cell: (m) => m.recipientName ?? (m.reasonCode && RESPONSIBLE_REASONS.has(m.reasonCode) ? 'Not known' : '') },
    { header: 'Note', wrap: true, cell: (m) => m.reasonNote ?? '' },
    { header: 'By', cell: (m) => m.actorName },
  ],
  loans: [
    { header: 'When', cell: (m) => when(m.postedAt) },
    { header: 'Movement', cell: typeLabel },
    { header: 'Code', cell: (m) => m.materialSku },
    { header: 'Tool', wrap: true, cell: (m) => m.materialName },
    { header: 'Quantity', align: 'right', cell: (m) => quantityOf(m, true) },
    { header: 'Person', wrap: true, cell: (m) => m.recipientName ?? '' },
    { header: 'Project', cell: (m) => movementProject(m) ?? '' },
    { header: 'Location', wrap: true, cell: (m) => m.locationName },
    { header: 'Due back', wrap: true, cell: dueText },
    { header: 'Condition', cell: condition },
    { header: 'Note', wrap: true, cell: noteText },
    { header: 'By', cell: (m) => m.actorName },
  ],
  returned: [
    { header: 'When', cell: (m) => when(m.postedAt) },
    { header: 'Type', cell: typeLabel },
    { header: 'Code', cell: (m) => m.materialSku },
    { header: 'Item', wrap: true, cell: (m) => m.materialName },
    // A used up or broken mark, or its withdrawal, moves no stock: never shown as 0.
    { header: 'Back on the shelf', align: 'right', cell: (m) => (m.quantity === null ? 'No stock moved' : formatNumber(Math.abs(Number(m.quantity)))) },
    { header: 'Unit', cell: (m) => m.unitOfMeasure ?? '' },
    { header: 'Used up / broken', wrap: true, cell: (m) => movementReason({ ...m, quantity: null, type: m.type === 'RETURN' ? 'USED_UP' : m.type }) },
    { header: 'Returned by', wrap: true, cell: (m) => m.recipientName ?? '' },
    { header: 'Project', cell: (m) => movementProject(m) ?? '' },
    { header: 'Back into', wrap: true, cell: (m) => (m.quantity === null ? '' : m.locationName) },
    { header: 'From the issue of', wrap: true, cell: (m) => (m.returnOf ? `${when(m.returnOf.postedAt)}, ${m.returnOf.locationName}` : '') },
    { header: 'Note', wrap: true, cell: (m) => m.reasonNote ?? '' },
    { header: 'By', cell: (m) => m.actorName },
  ],
};

/**
 * A ledger report (all movements, transfers, write-offs and adjustments, tool
 * loans or returned stock) as
 * a PDF, with the page's columns, for the same day or range and filters.
 */
export async function downloadMovementsPdf(query: string, kind: 'all' | 'transfers' | 'writeoffs' | 'loans' | 'returned', about: PdfAbout): Promise<void> {
  const path = `/inventory-transactions?${query}${kind === 'all' ? '' : `&report=${kind}`}`;
  const rows: MovementRow[] = [];
  for (let before = ''; ;) {
    const page = await api.get<MovementRow[]>(`${path}&limit=1000${before ? `&before=${encodeURIComponent(before)}` : ''}`);
    rows.push(...page);
    if (page.length < 1000) break;
    if (rows.length >= PDF_LIMIT) throw new Error(`More than ${PDF_LIMIT} movements match. Choose a shorter date range.`);
    before = page[page.length - 1]!.cursor;
  }
  const columns = LEDGER[kind];
  const params = new URLSearchParams(query);
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? from;
  await downloadPdf({
    ...about,
    lines: [...about.lines, `${rows.length} movement${rows.length === 1 ? '' : 's'}`],
    sections: [{ columns, rows: rows.map((m) => columns.map((c) => c.cell(m))), empty: 'No movements match these filters.' }],
  }, `afrinov-${REPORT_FILE_NAME[kind] ?? kind}-${to && to !== from ? `${from}-to-${to}` : from}.pdf`);
}
