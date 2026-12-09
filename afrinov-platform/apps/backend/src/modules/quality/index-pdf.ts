// The data pack index on Afrinov's form (AFRI-02A-0000-06-05-01 Index), drawn one way for both its uses:
// - printed on its own (`printIndexPdf`): the form to sign, the approval block empty, or with the sign-offs given in
//   the system (ADR-071; Afrinov Quality alone since ADR-075);
// - inside the data pack (`drawIndexPage`, ADR-052/053): the same form, with how many records are filed under each
//   item and the page each starts on, and who is still to sign off while the index isn't signed.
// Both carry the Afrinov mark faint behind each page, centred, as the paper form has it.
import PDFDocument from 'pdfkit';
import { logo, watermark } from './forms-pdf.js';

export type IndexSigner = 'QUALITY' | 'WORKSHOP';
export interface IndexRow {
  name: string; applicable: boolean;
  /** In the pack: the records filed under it (null when it doesn't apply). */
  filed?: number | null;
  /** In the pack: the page its section starts on (null when nothing of it is in the pack). */
  page?: number | null;
}
export interface IndexPageInput {
  number: string; revision: number; projectNumber: string; description: string; orderNumber: string | null;
  rows: IndexRow[];
  /** Each sign-off given in the system, as printed: initial and surname, dd/mm/yyyy. */
  approvals?: Partial<Record<IndexSigner, { name: string; date: string } | undefined>>;
  /** Drawn inside a data pack: its number and version, and the Filed and Page columns. */
  pack?: { number: string; version: number };
}

const W = 595.28;
const M = 56;
const FULL = W - 2 * M;
const INK = '#0f172a';
const LINE = '#334155';
const SHADE = '#f1f5f9';
const HEAD = '#e2e8f0';
const FADED = '#94a3b8';
const AMBER = '#b45309';
const RED = '#E3001B';
const BOTTOM = 712; // the table and the approval block stay above the foot of the page
// ADR-075: the Quality Engineer alone approves the index.
const SIGNERS: Array<[IndexSigner, string]> = [['QUALITY', 'Afrinov Quality']];

type Align = 'left' | 'center';
function cell(doc: PDFKit.PDFDocument, x: number, y: number, w: number, h: number, text: string, o: { bold?: boolean; align?: Align; fill?: string; color?: string; italic?: boolean; size?: number } = {}) {
  if (o.fill) doc.rect(x, y, w, h).fill(o.fill);
  doc.rect(x, y, w, h).lineWidth(0.6).strokeColor(LINE).stroke();
  const font = o.bold ? 'Helvetica-Bold' : o.italic ? 'Helvetica-Oblique' : 'Helvetica';
  const size = o.size ?? 10;
  doc.font(font).fontSize(size).fillColor(o.color ?? INK);
  const th = doc.heightOfString(text || ' ', { width: w - 10 });
  doc.text(text, x + 5, y + Math.max(4, (h - th) / 2), { width: w - 10, align: o.align ?? 'left' });
}

/** The Afrinov mark behind the page, centred between the margins, drawn first so the form lies over it. */
function indexWatermark(doc: PDFKit.PDFDocument) {
  watermark(doc, W / 2, 470, 560, 0.2);
}

/** Draws the index from the top of the current page; adds pages as the items need. */
export function drawIndexPage(doc: PDFKit.PDFDocument, p: IndexPageInput): void {
  doc.page.margins.bottom = 0; // the foot is drawn below the margin without starting a page
  indexWatermark(doc);
  const inPack = !!p.pack;
  const signedBy = (s: IndexSigner) => p.approvals?.[s];
  const allSigned = SIGNERS.every(([s]) => signedBy(s));

  // Smaller than the paper form's, so the title keeps clear of it.
  logo(doc, W - M - 80, M - 12, 72);
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(15).text('QUALITY MANAGEMENT SYSTEM', M, 130, { align: 'center', width: FULL });
  doc.font('Helvetica').fontSize(13).text('Project Data Pack Index', { align: 'center', width: FULL });
  doc.fontSize(11).fillColor('#475569').text('(Manufacturing)', { align: 'center', width: FULL });
  doc.rect(W / 2 - 24, doc.y + 6, 48, 2.5).fill(RED);

  // The job: label cells shaded, as Afrinov's other forms.
  let y = 214;
  const head: Array<[string, string]> = [
    ['Project', p.projectNumber],
    ['Project Description', p.description.toUpperCase()],
    ['Purchase Order Number', p.orderNumber ?? ''],
    ['Supplier', 'Afrinov (Pty) Ltd'],
    ...(p.pack ? [['Data Pack', `${p.pack.number} · version ${p.pack.version}`] as [string, string]] : []),
  ];
  for (const [k, v] of head) {
    doc.font('Helvetica').fontSize(10);
    const h = Math.max(doc.heightOfString(v || ' ', { width: FULL - 150 - 10 }) + 10, 20);
    cell(doc, M, y, 150, h, k, { bold: true, fill: SHADE });
    cell(doc, M + 150, y, FULL - 150, h, v);
    y += h;
  }

  // The items: in the pack, what is filed under each and the page it starts on.
  y += 20;
  const cols = inPack ? [46, FULL - 46 - 96 - 48 - 48, 96, 48, 48] : [60, FULL - 60 - 110, 110];
  const titles = inPack ? ['NO', 'DESCRIPTION', 'APPLICABLE', 'FILED', 'PAGE'] : ['ITEM NO', 'DESCRIPTION', 'APPLICABLE'];
  const header = () => {
    let x = M;
    titles.forEach((t, i) => { cell(doc, x, y, cols[i]!, 22, t, { bold: true, align: 'center', fill: HEAD, size: 9.5 }); x += cols[i]!; });
    y += 22;
  };
  header();
  p.rows.forEach((r, n) => {
    doc.font('Helvetica').fontSize(10);
    const h = Math.max(doc.heightOfString(r.name, { width: cols[1]! - 10 }) + 10, 20);
    if (y + h > BOTTOM) { foot(doc, p); doc.addPage(); doc.page.margins.bottom = 0; indexWatermark(doc); y = M; header(); }
    // An item that doesn't apply is greyed, so the eye passes over it.
    const color = r.applicable ? INK : FADED;
    const values = [`${n + 1}.`, r.name, r.applicable ? 'Applicable' : 'Not applicable'];
    if (inPack) {
      values.push(r.applicable && r.filed !== null && r.filed !== undefined ? String(r.filed) : '—');
      values.push(r.page ? String(r.page) : '—');
    }
    let x = M;
    values.forEach((v, i) => {
      // Applicable with nothing filed: a gap, in amber.
      const gap = inPack && i === 3 && r.applicable && r.filed === 0;
      cell(doc, x, y, cols[i]!, h, v, { align: i === 1 ? 'left' : 'center', color: gap ? AMBER : color, bold: gap });
      x += cols[i]!;
    });
    y += h;
  });

  // The approval block, and, in the pack while not signed, who it waits for.
  const band = inPack && !allSigned;
  const blockH = 18 + 24 * (1 + SIGNERS.length) + (band || (p.approvals && allSigned) ? 44 : 0);
  if (y + 24 + blockH > 772) { foot(doc, p); doc.addPage(); doc.page.margins.bottom = 0; indexWatermark(doc); y = M; }
  y += 24;
  doc.font('Helvetica-Bold').fontSize(11).fillColor(INK).text('APPROVAL', M, y);
  y += 18;
  const a = [130, 125, 140, FULL - 395];
  let x = M;
  ['', 'INITIAL & SURNAME', 'SIGNATURE', 'DATE'].forEach((t, i) => { cell(doc, x, y, a[i]!, 22, t, { bold: true, align: 'center', fill: HEAD, size: 9.5 }); x += a[i]!; });
  y += 22;
  for (const [s, label] of SIGNERS) {
    const o = signedBy(s);
    x = M;
    const cells: Array<[string, Parameters<typeof cell>[6]]> = [
      [label, { bold: true, fill: SHADE }],
      [o?.name ?? '', { align: 'center' }],
      // Not signed yet: blank on the form to sign; in the pack, said plainly.
      [o ? 'Signed off in system' : inPack ? 'Awaiting sign-off' : '', { align: 'center', italic: !o && inPack, color: !o && inPack ? AMBER : INK }],
      [o?.date ?? '', { align: 'center' }],
    ];
    cells.forEach(([t, opt], i) => { cell(doc, x, y, a[i]!, 26, t, opt); x += a[i]!; });
    y += 26;
  }
  y += 12;
  if (band) {
    const waiting = SIGNERS.filter(([s]) => !signedBy(s)).map(([, l]) => l);
    const msg = `Rev ${p.revision} is not signed off yet: awaiting ${waiting.join(' and ')}. The pack is approved only from the signed index.`;
    doc.font('Helvetica').fontSize(9);
    const h = doc.heightOfString(msg, { width: FULL - 24 }) + 14;
    doc.rect(M, y, FULL, h).fill('#fffbeb');
    doc.rect(M, y, 4, h).fill('#f59e0b');
    doc.fillColor('#92400e').text(msg, M + 14, y + 7, { width: FULL - 24 });
  } else if (p.approvals && allSigned) {
    doc.font('Helvetica').fontSize(8).fillColor('#475569')
      .text('Signed off in the Afrinov Operations Management System by Afrinov Quality. This print stands in for the signed and stamped paper.', M, y, { width: FULL });
  }
  foot(doc, p);
}

/** The foot of each page: a rule, "Afrinov (Pty) Ltd", the document and its revision. */
function foot(doc: PDFKit.PDFDocument, p: IndexPageInput) {
  const y = 782;
  doc.moveTo(M, y).lineTo(W - M, y).lineWidth(0.6).strokeColor('#cbd5e1').stroke();
  doc.font('Helvetica-Bold').fontSize(9).fillColor(INK).text('Afrinov (Pty) Ltd', M, y + 8, { lineBreak: false });
  // Placed by its width, not aligned in a box: a boxed line below the margin starts a new page.
  const ref = `${p.number} Rev ${p.revision}`;
  doc.font('Helvetica').fontSize(8).fillColor('#64748b');
  doc.text(ref, W - M - doc.widthOfString(ref), y + 9, { lineBreak: false });
}

/** The index printed on its own: one page as the paper form, numbered when the items run onto a second. */
export function printIndexPdf(p: Omit<IndexPageInput, 'pack'>): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: M, bufferPages: true, info: { Title: `${p.number} Index Rev ${p.revision}`, Author: 'Afrinov (Pty) Ltd' } });
      const chunks: Buffer[] = [];
      doc.on('data', (c) => chunks.push(c as Buffer));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      drawIndexPage(doc, p);
      const range = doc.bufferedPageRange();
      if (range.count > 1) {
        for (let i = 0; i < range.count; i++) {
          doc.switchToPage(range.start + i);
          doc.page.margins.bottom = 0;
          const label = `Page ${i + 1} of ${range.count}`;
          doc.font('Helvetica').fontSize(8).fillColor('#64748b').text(label, W / 2 - doc.widthOfString(label) / 2, 791, { lineBreak: false });
        }
      }
      doc.end();
    } catch (err) {
      reject(err as Error);
    }
  });
}
