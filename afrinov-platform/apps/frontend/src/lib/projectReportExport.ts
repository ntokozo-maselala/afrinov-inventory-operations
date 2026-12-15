// The project report as a file (ADR-060, P5): Excel or PDF, built from the same
// figures the report page shows (GET /projects/:n/control). The server has
// already cut them to what the person may see, so a section it left out (spend,
// margin, quality) is left out of the file too. One table definition feeds both
// files, so they can't disagree.
import { nothingFlagged, type ControlFigures } from './projectControl';
import { crewText } from './projectSchedule';

export type CellKind = 'text' | 'hours' | 'money' | 'qty';

export interface ReportSection {
  /** The sheet's name in Excel and the heading in the PDF. */
  heading: string;
  note?: string;
  columns: Array<{ header: string; kind: CellKind }>;
  rows: Array<Array<string | number | null>>;
  totals?: Array<Array<string | number | null>>;
  empty: string;
}

export interface ReportFile {
  title: string;
  lines: string[];
  sections: ReportSection[];
  notes: string[];
}

const num = (v: string | null | undefined): number | null => (v === null || v === undefined || v === '' ? null : Number(v));

/** The report's tables, from the figures, in the order the page shows them. */
export function reportFile(f: ControlFigures): ReportFile {
  const asOf = new Date(f.asOf).toLocaleString('en-ZA', { timeZone: 'Africa/Johannesburg' });
  const lines = [
    `${f.project.projectNumber}${f.project.name ? ` · ${f.project.name}` : ''}${f.project.client ? `, for ${f.project.client}` : ''}`,
    `Manager: ${f.project.manager?.name ?? 'not set'}. Status: ${f.project.status.toLowerCase().replace('_', ' ')}.`,
    `Worked out ${asOf}, South African time.`,
    f.budget
      ? `Budget from Sales RFQ ${f.budget.salesRfq.number}${f.budget.salesRfq.quoteReference ? ` (quotation ${f.budget.salesRfq.quoteReference})` : ''}${f.budget.clientOrderRef ? `, client order ${f.budget.clientOrderRef}` : ''}.`
      : 'No budget yet: it is set when Sales accepts the quotation the client ordered.',
    ...(f.spend ? [] : ['Rand figures are left out of this copy: they are for management and the project\'s own manager.']),
  ];
  const sections: ReportSection[] = [
    {
      heading: 'Schedules',
      columns: [{ header: 'Schedule', kind: 'text' }, { header: 'Status', kind: 'text' }, { header: 'Done %', kind: 'qty' }, { header: 'Working days behind', kind: 'qty' }, { header: 'Due', kind: 'text' }, { header: 'At risk', kind: 'text' }],
      rows: f.schedules.map((s) => [s.name, s.status.toLowerCase(), s.totals.progress, s.totals.daysLate, s.dueDate, s.atRisk?.reason ?? '']),
      empty: 'No schedules yet.',
    },
    {
      heading: 'What needs attention',
      columns: [{ header: 'Level', kind: 'text' }, { header: 'Signal', kind: 'text' }],
      rows: f.signals.map((s) => [s.severity === 'danger' ? 'Act' : s.severity === 'warning' ? 'Watch' : 'Note', s.text]),
      empty: nothingFlagged(f),
    },
    {
      heading: 'Hours by trade',
      note: 'Allowed is from the budget (hours × each line\'s quantity). Booked is approved time only. Not approved is time recorded, or on a job card sent, and still waiting. Forecast is booked plus not approved, plus the hours left on steps not done: what each person last said is still needed, or what is left of their plan.',
      columns: [{ header: 'Trade', kind: 'text' }, { header: 'Allowed', kind: 'hours' }, { header: 'Planned', kind: 'hours' }, { header: 'Booked', kind: 'hours' }, { header: 'Not approved', kind: 'hours' }, { header: 'Forecast', kind: 'hours' }, { header: 'Left of allowance', kind: 'hours' }],
      rows: f.hours.byTrade.map((t) => [t.role + (t.overAllowance ? ' (over allowance)' : ''), num(t.allowed), num(t.planned), num(t.booked), num(t.pending), num(t.forecast), num(t.remaining)]),
      totals: f.hours.byTrade.length ? [['Total', num(f.hours.allowed), num(f.hours.planned), num(f.hours.booked), num(f.hours.pending), num(f.hours.forecast), null]] : undefined,
      empty: 'No hours allowed, planned or recorded yet.',
    },
    {
      heading: 'Hours by step and person',
      columns: [{ header: 'Step', kind: 'text' }, { header: 'Person', kind: 'text' }, { header: 'Trade', kind: 'text' }, { header: 'Planned', kind: 'hours' }, { header: 'Booked', kind: 'hours' }, { header: 'Not approved', kind: 'hours' }, { header: 'Forecast', kind: 'hours' }],
      // People the server didn't name are one row, with the rest of the step's hours (ADR-074).
      rows: f.steps.flatMap((s) => {
        const step = `${s.name} (${s.scheduleName})`;
        const named = s.crew.map((c) => [step, c.name + (c.onCrew ? '' : ' (not on crew)'), c.trade ?? '', num(c.planned), num(c.booked), num(c.pending), num(c.forecast)]);
        const unnamed = s.crewCount - s.crew.length;
        if (unnamed <= 0) return named;
        const rest = (k: 'planned' | 'booked' | 'pending' | 'forecast') => Math.round((Number(s[k]) - s.crew.reduce((n, c) => n + Number(c[k]), 0)) * 100) / 100;
        return [...named, [step, named.length ? `and ${crewText([], unnamed)} more` : crewText([], unnamed), '', rest('planned'), rest('booked'), rest('pending'), rest('forecast')]];
      }),
      empty: 'No crew planned and no time recorded yet.',
    },
  ];
  if (f.spend) {
    const b = f.spend.budget;
    const m = f.spend.material;
    // What the material figure leaves out, as the page says it: a file must not look more complete than the screen.
    const leftOut = [
      ...(m.notPlaced.length ? [`Not counted, as not placed yet: ${m.notPlaced.map((o) => `${o.number} (${o.status === 'DRAFT' ? 'draft' : 'waiting to be signed'}${o.value ? `, ${cellText(Number(o.value), 'money')}` : ''})`).join('; ')}.`] : []),
      ...(m.unpricedLines > 0 ? [`${m.unpricedLines} order line${m.unpricedLines === 1 ? ' has' : 's have'} no price, so ${m.unpricedLines === 1 ? 'is' : 'are'} not in the material figure.`] : []),
      ...(m.unconvertedLines > 0 ? [`${m.unconvertedLines} line${m.unconvertedLines === 1 ? '' : 's'} in another currency ${m.unconvertedLines === 1 ? 'has' : 'have'} no exchange rate yet, so ${m.unconvertedLines === 1 ? 'is' : 'are'} not in the material figure.`] : []),
    ];
    sections.push({
      heading: 'Budget against spend',
      note: ['Rand, excl. VAT, at cost. Labour is booked hours at the trade\'s rate, overtime at its multiplier. Material is received, and still owed on placed orders. Other costs are at budget: they are not tracked.', ...leftOut].join(' '),
      columns: [{ header: 'Line', kind: 'text' }, { header: 'Budget', kind: 'money' }, { header: 'Spent so far', kind: 'money' }, { header: 'Forecast', kind: 'money' }],
      rows: [
        ['Labour', num(b?.labourCost), num(f.spend.labour.booked), num(f.spend.labour.forecast)],
        ['Material', num(b?.materialCost), num(f.spend.material.received), num(f.spend.material.spent)],
        ['Other costs and delivery', b ? Number(b.otherCost) + Number(b.deliveryCost) : null, null, num(f.spend.other.atBudget)],
      ],
      totals: [['Total', num(b?.cost), null, num(f.spend.forecastCost)]],
      empty: '',
    });
    if (f.margin) {
      sections.push({
        heading: 'Margin at quoted rates',
        columns: [{ header: 'Figure', kind: 'text' }, { header: 'Rand', kind: 'money' }, { header: '% of revenue', kind: 'qty' }],
        rows: [
          ['Quotation total excl. VAT', num(f.margin.revenueExVat), null],
          ['Quoted margin', num(f.margin.quoted), num(f.margin.quotedPercent)],
          ['Forecast margin', num(f.margin.forecast), num(f.margin.forecastPercent)],
        ],
        empty: '',
      });
    }
  }
  sections.push({
    heading: 'Material for this project',
    note: 'Quantities. Issues and returns are the same material already received, so they are never added to its cost.',
    columns: [{ header: 'Item', kind: 'text' }, { header: 'Code', kind: 'text' }, { header: 'Unit', kind: 'text' }, { header: 'Received', kind: 'qty' }, { header: 'Issued', kind: 'qty' }, { header: 'Returned', kind: 'qty' }, { header: 'Used', kind: 'qty' }, { header: 'Held now', kind: 'qty' }],
    rows: f.materials.items.map((m) => [m.name, m.sku, m.unit, num(m.received), num(m.issued), num(m.returned), num(m.used), num(m.heldNow)]),
    empty: 'Nothing received for, issued to or returned from this project yet.',
  });
  if (f.quality) {
    const q = f.quality;
    sections.push({
      heading: 'Quality',
      columns: [{ header: 'Item', kind: 'text' }, { header: 'State', kind: 'text' }],
      rows: [
        ['Plan in force', q.planInForce ? `Rev ${q.planInForce.revision}, ${q.planInForce.cleared} of ${q.planInForce.required} clearances signed off` : 'none approved yet'],
        ['Open NCRs', String(q.openNcrs)],
        ['Data pack', q.latestDataPack ? `version ${q.latestDataPack.version}, ${q.latestDataPack.status.toLowerCase().replace('_', ' ')}` : 'not generated yet'],
        ...(q.completionBlocker ? [['Before it can be completed', q.completionBlocker]] : []),
      ],
      empty: '',
    });
  }
  return { title: `Project report: ${f.project.projectNumber}`, lines, sections, notes: f.gaps };
}

const pad = (n: number) => String(n).padStart(2, '0');
/** "afrinov-project-AFRI-1325-2026-12-03" */
export function reportFileName(f: ControlFigures): string {
  const d = new Date(f.asOf);
  const day = new Date(d.getTime() + 2 * 3_600_000);
  return `afrinov-project-${f.project.projectNumber}-${day.getUTCFullYear()}-${pad(day.getUTCMonth() + 1)}-${pad(day.getUTCDate())}`;
}

/** A cell as the PDF prints it. */
export function cellText(v: string | number | null, kind: CellKind): string {
  if (v === null || v === '') return '';
  if (typeof v === 'string') return v;
  if (kind === 'money') return `R ${v.toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (kind === 'hours') return `${v.toLocaleString('en-ZA', { maximumFractionDigits: 2 })} h`;
  return v.toLocaleString('en-ZA', { maximumFractionDigits: 4 });
}

/** Downloads the report as Excel (a sheet per table) or PDF (the house report layout). */
export async function downloadProjectReport(f: ControlFigures, format: 'xlsx' | 'pdf'): Promise<void> {
  const file = reportFile(f);
  const name = reportFileName(f);
  const { triggerDownload } = await import('../api/exportReport');
  if (format === 'pdf') {
    const { downloadPdf } = await import('./pdf');
    await downloadPdf({
      title: file.title,
      lines: file.lines,
      sections: file.sections.map((s) => ({
        heading: s.heading, note: s.note, empty: s.empty || undefined,
        columns: s.columns.map((c) => ({ header: c.header, align: c.kind === 'text' ? 'left' as const : 'right' as const, wrap: c.kind === 'text' })),
        rows: s.rows.map((r) => r.map((v, i) => cellText(v, s.columns[i]!.kind))),
        totals: s.totals?.map((r) => r.map((v, i) => cellText(v, s.columns[i]!.kind))),
      })),
      notes: file.notes,
    }, `${name}.pdf`);
    return;
  }
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  const about = wb.addWorksheet('About');
  about.getCell('A1').value = file.title;
  about.getCell('A1').font = { bold: true, size: 14 };
  file.lines.forEach((l, i) => { about.getCell(`A${i + 3}`).value = l; });
  about.getCell(`A${file.lines.length + 4}`).value = 'What these figures can\'t show';
  about.getCell(`A${file.lines.length + 4}`).font = { bold: true };
  file.notes.forEach((n, i) => { about.getCell(`A${file.lines.length + 5 + i}`).value = n; });
  about.getColumn(1).width = 110;
  for (const s of file.sections) {
    const ws = wb.addWorksheet(s.heading.slice(0, 31));
    ws.getCell('A1').value = s.heading;
    ws.getCell('A1').font = { bold: true, size: 13 };
    if (s.note) ws.getCell('A2').value = s.note;
    const head = ws.getRow(4);
    head.values = s.columns.map((c) => c.header);
    head.font = { bold: true };
    if (!s.rows.length) ws.getCell('A5').value = s.empty;
    for (const r of s.rows) ws.addRow(r);
    for (const r of s.totals ?? []) ws.addRow(r).font = { bold: true };
    s.columns.forEach((c, i) => {
      const col = ws.getColumn(i + 1);
      col.width = c.kind === 'text' ? 34 : 14;
      if (c.kind === 'money') col.numFmt = '"R" #,##0.00';
      if (c.kind === 'hours') col.numFmt = '0.00';
    });
  }
  const buf = await wb.xlsx.writeBuffer();
  triggerDownload(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${name}.xlsx`);
}
