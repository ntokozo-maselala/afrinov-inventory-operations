// The job cards of a day on paper (ADR-073), one person to a page: the plan on
// the left, and blanks on the right to fill in by hand and have captured.
import PDFDocument from 'pdfkit';
import { logo } from '../quality/forms-pdf.js';
import type { JobCardView } from './job-card.service.js';

const W = 841.89;
const M = 36;
const INK = '#0f172a';
const LINE = '#94a3b8';
const PLAN = '#f1f5f9';
const COLUMNS: Array<[string, number]> = [['Code', 72], ['Project and task', 228], ['Planned', 54], ['Hours worked', 62], ['Finished? (Yes / No / Not started)', 112], ['Hours still needed', 72], ['Reason, if different', W - 2 * M - 600]];

const h = (minutes: number) => `${Number((minutes / 60).toFixed(2))} h`;

export function jobCardsPdf(cards: readonly JobCardView[]): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: M, autoFirstPage: false, info: { Title: 'Job cards', Author: 'Afrinov (Pty) Ltd' } });
      const chunks: Buffer[] = [];
      doc.on('data', (c) => chunks.push(c as Buffer));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      for (const c of cards) page(doc, c);
      doc.end();
    } catch (err) {
      reject(err as Error);
    }
  });
}

function page(doc: PDFKit.PDFDocument, c: JobCardView): void {
  const row = (y: number, height: number, cells: string[], bold = false) => {
    let x = M;
    COLUMNS.forEach(([, w], i) => {
      doc.lineWidth(0.6).rect(x, y, w, height);
      if (i < 3) doc.fillAndStroke(PLAN, LINE); else doc.stroke(LINE);
      doc.fillColor(INK).font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).text(cells[i] ?? '', x + 4, y + 5, { width: w - 8, height: height - 6, ellipsis: true });
      x += w;
    });
    return y + height;
  };
  const head = () => {
    doc.addPage();
    logo(doc, M, M, 34);
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(16).text('Job card and timesheet', M, M + 8, { width: W - 2 * M, align: 'right' });
    doc.font('Helvetica').fontSize(11).text(`${c.recipient.name}${c.recipient.trade ? `, ${c.recipient.trade}` : ''}     ${c.workDate}`, M, M + 46, { width: W - 2 * M });
    return row(M + 68, 32, COLUMNS.map(([t]) => t), true);
  };
  let y = head();
  for (const l of c.lines) {
    if (y > 470) y = head();
    y = row(y, 34, [l.projectNumber, `${l.projectName ? `${l.projectName}: ` : ''}${l.stepName}`, h(l.plannedMinutes)]);
  }
  if (c.overbookedMinutes > 0) y = row(y, 26, ['', 'Overbooked', h(c.overbookedMinutes)], true);
  y = row(y, 26, ['', `Unallocated${c.provisional ? ' (provisional)' : ''}`, h(c.unallocatedMinutes)], true);
  doc.font('Helvetica').fontSize(9).text('Fill in the hours on each job and whether it is finished. Unallocated is the time you clocked, less lunch, less the hours worked; while it is provisional, the standard day and the hours planned are used where those are not in yet.', M, y + 8, { width: W - 2 * M });
  doc.text('Signed: ______________________________', M, y + 34);
}
