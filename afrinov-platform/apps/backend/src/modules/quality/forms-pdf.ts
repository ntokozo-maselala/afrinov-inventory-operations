// Forms printed from the system to be signed and stamped on paper (ADR-054): the
// Certificate of Conformance (the fields of AFRI-02A-0000-06-05-11-COC.docx, set as a
// certificate), Afrinov's own forms such as the Dimensional Inspection Report
// (internal: detail drawing; external: GA drawing), pre-filled with what the
// system knows and the measured sizes, disposition and signatures left blank.
import PDFDocument from 'pdfkit';
import { AFRINOV_LOGO_PNG, AFRINOV_LOGO_RATIO } from './afrinov-logo.js';
import { saDayOf } from '../../shared/dates.js';
import { MAX_CYCLES, NOT_APPLICABLE, checksOf, dropNotApplicable, leakageText, testTypeOf, usedCycle, type CylinderPage, type TestSheet, type TestType } from './cylinder-test.js';

/** A pressure drop as the sheet writes it: "0 Bar", or N/A (ADR-084); blank until entered. */
const dropText = (v: string | undefined) => (!v ? '' : dropNotApplicable(v) ? NOT_APPLICABLE : `${v} Bar`);

/** A time as the paper writes the day, 02/12/2026, in South African time. */
const dayOf = (iso: string) => { const d = saDayOf(new Date(iso)); return `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`; };

const W = 595.28;
const H = 841.89;
const M = 48;
const INK = '#0f172a';
const LINE = '#94a3b8';
const FULL = W - 2 * M;

function draw(body: (doc: PDFKit.PDFDocument) => void, title: string): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    try {
      // Pages are kept until the end, so a footer can say "Page 1 of 2".
      const doc = new PDFDocument({ size: 'A4', margin: M, bufferPages: true, info: { Title: title, Author: 'Afrinov (Pty) Ltd' } });
      const chunks: Buffer[] = [];
      doc.on('data', (c) => chunks.push(c as Buffer));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      body(doc);
      doc.end();
    } catch (err) {
      reject(err as Error);
    }
  });
}

/** The logo, `height` points tall, its top-left at (x, y). */
export function logo(doc: PDFKit.PDFDocument, x: number, y: number, height: number) {
  doc.image(AFRINOV_LOGO_PNG, x, y, { height, width: height * AFRINOV_LOGO_RATIO });
}

/**
 * The Afrinov mark, large and faint behind a page: the pack's cover, its dividers, the index, the COC and the
 * certificate. It is the leaf of the logo in the header itself, cut from the same image above the word "Afrinov",
 * so the two always match; `height` is the leaf's height and (cx, cy) its centre.
 */
export function watermark(doc: PDFKit.PDFDocument, cx: number, cy: number, height: number, opacity = 0.32) {
  const k = height / LEAF.h;
  const left = cx - (LEAF.x + LEAF.w / 2) * k;
  const top = cy - (LEAF.y + LEAF.h / 2) * k;
  doc.save();
  doc.rect(left + LEAF.x * k, top + LEAF.y * k, LEAF.w * k, LEAF.h * k).clip();
  doc.opacity(opacity);
  doc.image(AFRINOV_LOGO_PNG, left, top, { width: 468 * k, height: 421 * k });
  doc.restore();
}

/** Where the leaf sits in the 468 x 421 logo, in its pixels: the word "Afrinov" starts below it. */
const LEAF = { x: 141, y: 2, w: 185, h: 296 };

/** A table of label and value rows, boxed. Returns the y below it. */
function pairs(doc: PDFKit.PDFDocument, x: number, y: number, widths: [number, number], rows: Array<[string, string]>, size = 10): number {
  let yy = y;
  for (const [a, b] of rows) {
    doc.font('Helvetica').fontSize(size);
    const h = Math.max(doc.heightOfString(b || ' ', { width: widths[1] - 10 }), doc.heightOfString(a, { width: widths[0] - 10 })) + 10;
    doc.lineWidth(0.6).rect(x, yy, widths[0], h).stroke(LINE).rect(x + widths[0], yy, widths[1], h).stroke(LINE);
    doc.font('Helvetica-Bold').fillColor(INK).text(a, x + 5, yy + 5, { width: widths[0] - 10 });
    doc.font('Helvetica').text(b, x + widths[0] + 5, yy + 5, { width: widths[1] - 10 });
    yy += h;
  }
  return yy;
}

export interface CocForm {
  certificateNumber: string; orderNumber: string | null; itemDescription: string | null; deliveryAddress: string | null;
  drawingNumber: string | null; quantity: string | null; qualityRepresentative: string | null; statement: string;
  /** ADR-068: the date it is issued, the part and its revision, and what it certifies (its scope). Older certificates have none. */
  issueDate?: string | null; partNumber?: string | null; remarks?: string | null;
}

/** Afrinov's colours, as the logo has them, and the navy of the pack's rules. */
const GREEN = '#21BB00';
const CRIMSON = '#B60012';
const NAVY = '#1e3a8a';

/**
 * Where the COC's signature block starts, from the top of the page (ADR-054). Fixed, so the representative signs,
 * dates and stamps in the same place on every certificate, whatever the table holds above it.
 */
export const COC_SIGN_Y = 600;

/** A certificate's text block: inside the frame, a little in from the margin. */
const CX = M + 12;
const CWIDTH = FULL - 24;

/**
 * A certificate's page, as the COC set it: a navy frame with the corners in the logo's colours and the mark faint
 * behind, on every page it reaches. Returns what stops it framing the pages added after.
 */
function certificateFrame(doc: PDFKit.PDFDocument): () => void {
  const frame = () => {
    doc.lineWidth(1.4).rect(24, 24, W - 48, H - 48).stroke(NAVY);
    doc.lineWidth(0.5).rect(29, 29, W - 58, H - 58).stroke('#cbd5e1');
    // The corners in the logo's colours: green at the top left and bottom right, crimson at the others.
    const corner = (x: number, y: number, dx: number, dy: number, colour: string) => {
      doc.lineWidth(2.4).moveTo(x, y + dy * 26).lineTo(x, y).lineTo(x + dx * 26, y).stroke(colour);
    };
    corner(24, 24, 1, 1, GREEN); corner(W - 24, 24, -1, 1, CRIMSON); corner(24, H - 24, 1, -1, CRIMSON); corner(W - 24, H - 24, -1, -1, GREEN);
    watermark(doc, W / 2, 470, 470, 0.1);
  };
  frame();
  doc.on('pageAdded', frame);
  return () => { doc.off('pageAdded', frame); };
}

/** A certificate's head: the logo, what it is and its number, the date it was issued, and the title over the logo's colours. */
function certificateHead(doc: PDFKit.PDFDocument, number: string, issued: string | null, title: string) {
  logo(doc, CX, 50, 62);
  doc.font('Helvetica').fontSize(8).fillColor('#64748b').text('QUALITY MANAGEMENT SYSTEM', CX, 60, { width: CWIDTH, align: 'right', characterSpacing: 1.2 });
  doc.font('Helvetica-Bold').fontSize(12).fillColor(INK).text(number, CX, 74, { width: CWIDTH, align: 'right' });
  if (issued) doc.font('Helvetica').fontSize(9).fillColor('#475569').text(`Issued ${issued}`, CX, 90, { width: CWIDTH, align: 'right' });
  doc.font('Helvetica-Bold').fontSize(25).fillColor(NAVY).text(title, CX, 142, { width: CWIDTH, align: 'center', characterSpacing: 1.4 });
  const ruleW = 150;
  doc.lineWidth(2.6).moveTo(W / 2 - ruleW / 2, 178).lineTo(W / 2, 178).stroke(GREEN).moveTo(W / 2, 178).lineTo(W / 2 + ruleW / 2, 178).stroke(CRIMSON);
  doc.font('Helvetica-Oblique').fontSize(10).fillColor('#475569').text('Afrinov (Pty) Ltd', CX, 188, { width: CWIDTH, align: 'center' });
}

/** The statement, in a panel with a green bar; on a new page if it doesn't fit. Returns the y below it. */
function certificateStatement(doc: PDFKit.PDFDocument, statement: string, y: number): number {
  doc.font('Helvetica').fontSize(11);
  const sh = doc.heightOfString(statement || ' ', { width: CWIDTH - 40, lineGap: 2 }) + 24;
  let top = y;
  if (top + sh > H - 90) { doc.addPage(); top = 70; }
  doc.rect(CX, top, CWIDTH, sh).fill('#f6fbf4');
  doc.rect(CX, top, 3.5, sh).fill(GREEN);
  doc.font('Helvetica').fontSize(11).fillColor(INK).text(statement, CX + 20, top + 12, { width: CWIDTH - 40, lineGap: 2 });
  return top + sh;
}

/** A certificate's foot on every page: Afrinov's address, and the number with the page or what it is. */
function certificateFeet(doc: PDFKit.PDFDocument, number: string, what: string) {
  const pages = doc.bufferedPageRange();
  for (let i = 0; i < pages.count; i++) {
    doc.switchToPage(pages.start + i);
    doc.page.margins.bottom = 0;
    const fy = H - 74;
    doc.lineWidth(0.8).moveTo(CX, fy).lineTo(CX + CWIDTH, fy).stroke(NAVY);
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(INK).text('Afrinov (Pty) Ltd', CX, fy + 6, { lineBreak: false });
    doc.font('Helvetica').fontSize(7.5).fillColor('#64748b').text('Unit 9 & 11, 546 Constantia Office Park, 16th Road, Randjespark, Midrand, 1685 · www.afrinov.co.za · Tel 011 077 8670', CX, fy + 18, { lineBreak: false });
    const right = pages.count > 1 ? `${number} · Page ${i + 1} of ${pages.count}` : `${number} · ${what}`;
    doc.font('Helvetica').fontSize(7.5).fillColor('#64748b').text(right, CX + CWIDTH - doc.widthOfString(right), fy + 6, { lineBreak: false });
  }
}

/**
 * The Certificate of Conformance, to be signed by Afrinov's Quality Representative and stamped (ADR-054, ADR-068).
 * Afrinov's paper certificate, set as a certificate: a framed page with the mark faint behind it, the logo and the
 * certificate number at the top, the title over a rule in the logo's green and crimson, the details in a shaded
 * table, the statement in a panel, and at the foot the lines to sign and date by hand beside a circle for the stamp.
 */
export function printCoc(c: CocForm): Promise<Buffer> {
  return draw((doc) => {
    const X = CX;
    const WIDTH = CWIDTH;
    const unframe = certificateFrame(doc);
    // Head: the logo on the left; on the right what the document is and its number; the title over the logo's colours.
    certificateHead(doc, c.certificateNumber, c.issueDate ? paperDate(c.issueDate) : null, 'CERTIFICATE OF CONFORMANCE');

    // The details, label and value, the label column shaded.
    const rows: Array<[string, string]> = [
      ['Order Number', c.orderNumber ?? ''],
      ['Certificate Number', c.certificateNumber],
      ...(c.issueDate ? [['Date', paperDate(c.issueDate)] as [string, string]] : []),
      ['Item Description', (c.itemDescription ?? '').toUpperCase()],
      ...(c.partNumber ? [['Part Number', c.partNumber] as [string, string]] : []),
      ['Delivery Address', c.deliveryAddress ?? ''],
      ['Drawing Number', c.drawingNumber ?? ''],
      ['Quantity', c.quantity ?? ''],
      ...(c.remarks ? [['Remarks', c.remarks] as [string, string]] : []),
      ['Afrinov (Pty) Ltd Quality Representative', c.qualityRepresentative ?? ''],
    ];
    const LW = 190;
    const VW = WIDTH - LW;
    let y = 220;
    // The table's top on the page it is on: closed with its divider and frame on each page it reaches.
    let top = y;
    const closeTable = () => {
      doc.lineWidth(0.5).moveTo(X + LW, top).lineTo(X + LW, y).stroke('#cbd5e1');
      doc.lineWidth(0.9).rect(X, top, WIDTH, y - top).stroke(NAVY);
    };
    for (const [label, value] of rows) {
      doc.font('Helvetica').fontSize(10.5);
      const h = Math.max(doc.heightOfString(value || ' ', { width: VW - 20 }), doc.font('Helvetica-Bold').fontSize(9).heightOfString(label, { width: LW - 20 })) + 14;
      if (y + h > H - 90 && y > top) { closeTable(); doc.addPage(); y = 70; top = y; }
      doc.rect(X, y, LW, h).fill('#f1f5f9');
      doc.lineWidth(0.5).moveTo(X, y + h).lineTo(X + WIDTH, y + h).stroke('#cbd5e1');
      doc.font('Helvetica-Bold').fontSize(9).fillColor('#334155').text(label, X + 10, y + 8, { width: LW - 20 });
      doc.font('Helvetica').fontSize(10.5).fillColor(INK).text(value, X + LW + 10, y + 7, { width: VW - 20 });
      y += h;
    }
    closeTable();

    // The statement, in a panel with a green bar.
    y = certificateStatement(doc, c.statement, y + 24);

    // The signature block, always in the same place at the foot; on a page of its own if the text reaches it.
    if (y + 20 > COC_SIGN_Y) {
      doc.addPage();
      doc.font('Helvetica-Bold').fontSize(11).fillColor(INK).text(`${c.certificateNumber} Certificate of Conformance (continued)`, X, 70, { width: WIDTH });
    }
    const sy = COC_SIGN_Y;
    doc.font('Helvetica-Bold').fontSize(8).fillColor('#64748b').text('SIGNED FOR AFRINOV (PTY) LTD', X, sy, { width: WIDTH, characterSpacing: 1.1 });
    const line = sy + 62;
    doc.lineWidth(0.8).moveTo(X, line).lineTo(X + 220, line).stroke(INK).moveTo(X + 250, line).lineTo(X + 350, line).stroke(INK);
    doc.font('Helvetica-Bold').fontSize(10).fillColor(INK).text(c.qualityRepresentative ?? '', X, line + 7, { width: 220 });
    doc.font('Helvetica').fontSize(9).fillColor('#475569').text('Afrinov (Pty) Ltd Quality Representative', X, line + 21, { width: 220 });
    doc.font('Helvetica').fontSize(9).fillColor('#475569').text('Date', X + 250, line + 7, { width: 100 });
    // A circle for the company stamp.
    const cx = X + WIDTH - 58;
    doc.lineWidth(0.8).dash(2.5, { space: 2.5 }).circle(cx, sy + 52, 46).stroke('#94a3b8').undash();
    doc.font('Helvetica').fontSize(8).fillColor('#94a3b8').text('Company stamp', cx - 40, sy + 48, { width: 80, align: 'center' });

    unframe();
    certificateFeet(doc, c.certificateNumber, 'Certificate of Conformance');
  }, `${c.certificateNumber} Certificate of Conformance`);
}

export interface InspectionFeature {
  feature: string; nominal: string; tolerance: string; instrument: string; instrumentId: string;
  /** ADR-064: the reading entered on screen; the Quality Engineer's PASS or FAIL where the limits can't be read; the result once submitted; a row added while measuring. */
  measured?: string; judged?: 'PASS' | 'FAIL'; result?: 'IN' | 'OUT' | 'PASS' | 'FAIL'; addedOnFloor?: boolean;
}
/** A part, and once the report is submitted its disposition and NCR (ADR-059, ADR-064). */
export interface InspectionPart { partNo: string; name: string; features: InspectionFeature[]; disposition?: 'ACCEPTED' | 'REJECTED'; ncrRef?: string | null }
export interface InspectionForm {
  documentNumber: string; revision: string; projectNumber: string; date: string; variant: 'INTERNAL' | 'EXTERNAL';
  drawingNumber: string; description: string; qualityEngineer: string; parts: InspectionPart[];
  /** ADR-064: signed on screen. Created by (the Quality Engineer who measured), Reviewed by, Approved by; and once done, the date for the mark. */
  signatures?: Partial<Record<'CREATED' | 'REVIEWED' | 'APPROVED', { by: string; at: string }>>;
  closedOn?: string | null;
}

const letter = (n: number) => String.fromCharCode(65 + n);
/** 2026-09-29 as the paper writes it, 29/09/2026. */
const paperDate = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : d);

/**
 * The Dimensional Inspection Report sheet, as the paper: what to measure on each part, and (ADR-064) the readings
 * entered on screen, an OUT or FAIL in red; each part's disposition, NCR, Quality Engineer and date; the internal
 * sheet's Created, Reviewed and Approved rows with names, "Signed off in system" and dates; and, done, "Inspected in Afrinov OMS"
 * where the stamp was. Rows not yet measured print blank; the footer carries the number and "Page 1 of 1".
 */
export function printInspectionReport(r: InspectionForm): Promise<Buffer> {
  return draw((doc) => {
    // Drawn on every page at the end, once the number of pages is known.
    const footer = () => undefined;
    logo(doc, M, M, 52);
    let y = M + 70;
    doc.lineWidth(1.2).rect(M, y, FULL, 46).stroke(INK);
    doc.font('Helvetica-Bold').fontSize(18).fillColor(INK).text('DIMENSIONAL INSPECTION REPORT', M, y + 8, { width: FULL, align: 'center' });
    doc.font('Helvetica').fontSize(9).text(r.variant === 'EXTERNAL' ? 'EXTERNAL | GA DRAWING REFERENCE' : 'INTERNAL USE ONLY | DETAILED DRAWING REFERENCE', M, y + 30, { width: FULL, align: 'center' });
    y += 58;
    const half = FULL / 2;
    const quad: [number, number] = [90, half - 90];
    const left: Array<[string, string]> = [['Document No.', r.documentNumber], ['Project No.', r.projectNumber], [r.variant === 'EXTERNAL' ? 'Drawing No.' : 'Drawing', r.drawingNumber], ['Description', r.description.toUpperCase()]];
    const right: Array<[string, string]> = [['Revision', r.revision], ['Date', paperDate(r.date)], ['Drawing Type', r.variant === 'EXTERNAL' ? 'General Arrangement (GA)' : 'Detailed Drawing'], ['Quality Engineer', r.qualityEngineer]];
    let yl = y;
    let yr = y;
    for (let i = 0; i < 4; i++) {
      const top = Math.max(yl, yr);
      yl = pairs(doc, M, top, quad, [left[i]!], 9);
      yr = pairs(doc, M + half, top, quad, [right[i]!], 9);
    }
    y = pairs(doc, M, Math.max(yl, yr), quad, [['Units', 'All dimensions in millimeters (mm) unless otherwise stated']], 9) + 16;

    // As the paper: Feature narrower, Instrument Used and Measured Size wider, each heading on one line.
    const cols = [30, 112, 52, 52, 100, 62, FULL - 408];
    const heads = ['Item', 'Feature / Description', 'Nominal', 'Tolerance', 'Instrument Used', 'Instrument ID', 'Measured Size'];
    const ROW = 24;
    const row = (cells: string[], bold: boolean, h = ROW) => {
      let x = M;
      cells.forEach((c, i) => {
        doc.lineWidth(0.6).rect(x, y, cols[i]!, h).stroke(LINE);
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 8 : 8.5).fillColor(INK)
          .text(c, x + 3, y + (h - 9) / 2, { width: cols[i]! - 6, height: h - 4, ellipsis: true, align: i === 1 ? 'left' : 'center', lineBreak: false });
        x += cols[i]!;
      });
      y += h;
    };
    for (const part of r.parts) {
      // The heading is as tall as the part's number and name need; the tail is the disposition rows and the space after.
      const heading = `${part.partNo}  |  ${part.name}`;
      doc.font('Helvetica-Bold').fontSize(11);
      const headH = Math.max(22, doc.heightOfString(heading, { width: FULL - 12 }) + 10);
      // The part starts on a fresh page if it doesn't fit; one longer than a page starts where there's room for its first rows.
      const needed = Math.min(headH + 20 + ROW * part.features.length + 56, headH + 20 + ROW * 3);
      const whole = headH + 20 + ROW * part.features.length + 56;
      if (y + (whole <= H - 2 * M - 20 ? whole : needed) > H - M - 20) { footer(); doc.addPage(); y = M; }
      doc.lineWidth(1).rect(M, y, FULL, headH).stroke(INK);
      doc.font('Helvetica-Bold').fontSize(11).fillColor(INK).text(`${part.partNo}`, M + 6, y + 6, { width: FULL - 12, continued: true }).font('Helvetica').text(`  |  ${part.name}`);
      y += headH;
      row(heads, true, 20);
      // A part longer than a page runs on to the next, with the column headings again.
      part.features.forEach((f, n) => {
        if (y + ROW > H - M - 20) { footer(); doc.addPage(); y = M; row(heads, true, 20); }
        row([letter(n), f.feature, f.nominal, f.tolerance, f.instrument, f.instrumentId, ''], false);
        if (f.measured) {
          // The reading, in the Measured Size cell: blue as written in, red when out of tolerance or failed.
          // The result worked out on submitting, else the Quality Engineer's PASS or FAIL where the limits can't be read.
          const res = f.result ?? f.judged;
          const bad = res === 'OUT' || res === 'FAIL';
          const x = M + cols.slice(0, 6).reduce((a, b) => a + b, 0);
          const mark = res === 'PASS' || res === 'FAIL' ? `${f.measured}  (${res === 'PASS' ? 'pass' : 'fail'})` : bad ? `${f.measured}  (out)` : f.measured;
          doc.font(bad ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).fillColor(bad ? '#b91c1c' : '#1d4ed8').text(mark, x + 3, y - ROW + (ROW - 9) / 2, { width: cols[6]! - 6, align: 'center', lineBreak: false, ellipsis: true });
          doc.fillColor(INK);
        }
      });
      if (y + 56 > H - M - 20) { footer(); doc.addPage(); y = M; }
      y += 6;
      const dcols = [130, 90, 110, 110, FULL - 440];
      const drow = (cells: string[], bold: boolean) => {
        let x = M;
        cells.forEach((c, i) => {
          doc.lineWidth(0.6).rect(x, y, dcols[i]!, 18).stroke(LINE);
          doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5).fillColor(INK).text(c, x + 4, y + 5, { width: dcols[i]! - 8, align: 'center', lineBreak: false });
          x += dcols[i]!;
        });
        y += 18;
      };
      drow(['Part No.', 'Disposition', 'If rejected - NCR No.', 'Quality Engineer', 'Date'], true);
      const qe = r.signatures?.CREATED;
      drow([part.partNo, part.disposition === 'ACCEPTED' ? 'ACCEPTED' : part.disposition === 'REJECTED' ? 'REJECTED' : 'ACCEPT / REJECT', part.ncrRef ? `NCR Ref: ${part.ncrRef}` : 'NCR Ref:', part.disposition && qe ? qe.by : '', part.disposition && qe ? dayOf(qe.at) : ''], false);
      y += 14;
    }
    if (r.variant === 'INTERNAL') {
      if (y + 90 > H - M - 20) { footer(); doc.addPage(); y = M; }
      const scols = [110, 140, 140, FULL - 390];
      const srow = (cells: string[], bold: boolean) => {
        let x = M;
        cells.forEach((c, i) => {
          doc.lineWidth(0.6).rect(x, y, scols[i]!, 20).stroke(LINE);
          doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).fillColor(INK).text(c, x + 4, y + 6, { width: scols[i]! - 8, lineBreak: false });
          x += scols[i]!;
        });
        y += 20;
      };
      srow(['', 'Name', 'Signature', 'Date'], true);
      for (const [key, who] of [['CREATED', 'Created by'], ['REVIEWED', 'Reviewed by'], ['APPROVED', 'Approved by']] as const) {
        const s = r.signatures?.[key];
        srow([who, s ? s.by : '', s ? 'Signed off in system' : '', s ? dayOf(s.at) : ''], false);
      }
    }
    // Where the stamp was: the system's mark that the inspection is done (ADR-064).
    if (r.closedOn && r.signatures?.CREATED) {
      if (y + 40 > H - M - 20) { footer(); doc.addPage(); y = M; }
      const mark = `Inspected in Afrinov OMS, ${paperDate(r.closedOn)}`;
      doc.font('Helvetica-Bold').fontSize(10);
      const w = doc.widthOfString(mark) + 16;
      y += 14;
      doc.lineWidth(1.2).roundedRect(M + FULL - w, y, w, 20, 3).stroke('#15803d');
      doc.fillColor('#15803d').text(mark, M + FULL - w + 8, y + 6, { lineBreak: false });
      doc.fillColor(INK);
    }
    footer();
    // The paper's footer on every page: a rule, the number on the left and "Page 1 of 1" on the right.
    const pages = doc.bufferedPageRange();
    for (let i = 0; i < pages.count; i++) {
      doc.switchToPage(pages.start + i);
      const fy = H - M - 12;
      doc.lineWidth(0.6).moveTo(M, fy).lineTo(M + FULL, fy).stroke(INK);
      doc.font('Helvetica').fontSize(8).fillColor(INK).text(r.documentNumber, M, fy + 4, { lineBreak: false });
      const label = `Page ${i + 1} of ${pages.count}`;
      doc.text(label, M + FULL - doc.widthOfString(label), fy + 4, { lineBreak: false });
    }
  }, `${r.documentNumber} Dimensional Inspection Report`);
}

export interface CylinderTestForm {
  number: string;
  /** A page per item per attempt (ADR-072), each with its attempt's approval: verified by Quality on screen (ADR-065); the release is signed on the printed sheet. */
  pages: CylinderPage[];
}

/**
 * The pressure test (ADR-065, ADR-067), one page per item, each laid out as Afrinov's sheet for the test picked for it.
 * A cylinder test is the Hydraulic Cylinder Test Report Sheet: the cylinder's details, the stroke test (a Retracted
 * column for a double acting cylinder), the static pressure test with its result, and the final checks. A mechanical
 * seal test is the Mechanical Seal Test Report Sheet: the seal's details, the water pressure test and its final
 * checks. Each ends with the approval: the technician's name as typed, Quality's verification as given on screen, and
 * the Workshop supervisor's release left to sign on paper. A test tested more than once prints every attempt (ADR-072),
 * each page marked with its attempt; a failed attempt's page is marked not released.
 */
export function printCylinderTest(t: CylinderTestForm): Promise<Buffer> {
  return draw((doc) => {
    const X = M;
    const BLUE = '#1d4ed8';
    const cell = (x: number, y: number, w: number, h: number) => doc.lineWidth(0.6).rect(x, y, w, h).stroke(INK);
    const fit = (s: string, x: number, y: number, w: number, font: string, colour: string, size: number) => {
      doc.font(font).fillColor(colour);
      let pt = size;
      while (pt > 6.5 && doc.fontSize(pt).widthOfString(s) > w) pt -= 0.5;
      doc.fontSize(pt).text(s, x, y + (size - pt) / 2, { width: w, height: pt + 2, lineBreak: false, ellipsis: true });
    };
    const label = (s: string, x: number, y: number, w: number, bold = false) => fit(s, x, y, w, bold ? 'Helvetica-Bold' : 'Helvetica', INK, 9);
    const value = (s: string, x: number, y: number, w: number, bad = false) => fit(s, x, y, w, bad ? 'Helvetica-Bold' : 'Helvetica', bad ? '#b91c1c' : BLUE, 9);
    const yesNo = (v: boolean | null | undefined, yes = 'YES', no = 'NO') => (v === true ? yes : v === false ? no : '');
    const RH = 15;
    t.pages.forEach((pg, page) => {
      const s = pg.sheet;
      if (page > 0) doc.addPage();
      const type = testTypeOf(s);
      const seal = type === 'MECHANICAL_SEAL';
      const double = type === 'DOUBLE_ACTING';
      const kind = double ? 'DOUBLE ACTING CYLINDER' : 'SINGLE ACTING CYLINDER';
      // The heading: logo, title, and the line under it.
      cell(X, M, 120, 62); cell(X + 120, M, FULL - 120, 62);
      logo(doc, X + 34, M + 6, 50);
      doc.font('Helvetica-Bold').fontSize(15).fillColor(INK).text(seal ? 'MECHANICAL SEAL TEST REPORT SHEET' : 'HYDRAULIC CYLINDER TEST REPORT SHEET', X + 130, M + 24, { width: FULL - 140 });
      doc.font('Helvetica').fontSize(8).text(seal ? 'Water Leak Test Recording Sheet (Low Pressure)' : 'Stroke Test & Static Pressure Test Recording Sheet', X, M + 66, { lineBreak: false });
      if (pg.attempt !== null && pg.attempts > 1) {
        const a = `Attempt ${pg.attempt} of ${pg.attempts}`;
        doc.font('Helvetica-Bold').fontSize(9).text(a, X + FULL - doc.widthOfString(a), M + 66, { lineBreak: false });
      }
      let y = M + 86;
      const section = (title: string) => { doc.font('Helvetica-Bold').fontSize(10).fillColor(INK).text(title, X, y, { lineBreak: false }); y += 14; };
      /** A table row of cells, the heading row in bold; a cell marked bad in red. */
      const tableRow = (widths: number[], cells: string[], bold: boolean, bad: boolean[] = []) => {
        let x = X;
        cells.forEach((c, i) => { cell(x, y, widths[i]!, RH); if (bold) label(c, x + 4, y + 3, widths[i]! - 8, true); else value(c, x + 4, y + 3, widths[i]! - 8, bad[i]); x += widths[i]!; });
        y += RH;
      };
      const half = FULL * 0.6;
      const details = (rows: Array<[string, string]>) => {
        for (const [k, v] of rows) {
          cell(X, y, half, RH); cell(X + half, y, FULL - half, RH);
          label(k, X + 4, y + 3, half - 8); value(v, X + half + 4, y + 3, FULL - half - 8);
          y += RH;
        }
        y += 10;
      };
      const bar = (v: string | undefined) => (v ? `${v} Bar` : '');
      if (seal) {
        section('1. SEAL DETAILS');
        details([['Seal Type', s.sealType ?? ''], ['Seal Serial No.', s.serialNo], ['Test Pressure', bar(s.testPressure)], ['Test Medium', s.testMedium ?? '']]);
        section('2. WATER PRESSURE TEST – MECHANICAL SEAL');
        const w = s.waterTest ?? { testPressure: '', holdTime: '', leakage: null, remarks: '' };
        const ww = [125, 110, 110, FULL - 345];
        tableRow(ww, ['Test Pressure (Bar)', 'Hold Time (min)', 'Leakage', 'Remarks'], true);
        const done = !!w.testPressure || !!w.holdTime || w.leakage !== null;
        tableRow(ww, [w.testPressure, w.holdTime, yesNo(w.leakage, 'Yes', 'No'), w.remarks || (done ? 'N/A' : '')], false, [false, false, w.leakage === true, false]);
        y += 10;
      } else {
        section('1. CYLINDER DETAILS');
        details([
          ['Cylinder Type', double ? 'Double Acting Cylinder' : 'Single Acting Cylinder'], ['Cylinder Serial No.', s.serialNo], ['Bore Diameter', s.bore ? `${s.bore} mm` : ''],
          ['Rod Diameter', s.rod ? `${s.rod} mm` : ''], ['Stroke Length', s.stroke ? `${s.stroke} mm` : ''], ['Operating Pressure', bar(s.operatingPressure)],
          ['Test Pressure', bar(s.testPressure)], ['Hydraulic Fluid', s.hydraulicFluid ?? ''],
        ]);
        section(`2. STROKE TEST – ${kind}`);
        // ADR-084: no Retracted column; a leakage reads Yes, No or N/A as written.
        const heads = ['Cycle', 'Extend Pressure (Bar)', 'Stroke Achieved (mm)', 'Leakage', 'Remarks'];
        const widths = [45, 120, 120, 75, FULL - 360];
        tableRow(widths, heads, true);
        const stroke = Number(String(s.stroke ?? '').replace(',', '.'));
        for (let i = 0; i < MAX_CYCLES; i++) {
          const c = s.cycles?.[i];
          if (!c || !usedCycle(c)) { tableRow(widths, heads.map(() => ''), false); continue; }
          const short = Number(String(c.strokeAchieved).replace(',', '.')) < stroke;
          const cells = [String(i + 1), c.extendPressure, c.strokeAchieved, leakageText(c.leakage), c.remarks || 'N/A'];
          tableRow(widths, cells, false, [false, false, short, c.leakage === true, false]);
        }
        y += 10;
        section(`3. STATIC PRESSURE TEST - ${kind}`);
        const st = s.staticTest ?? { testPressure: '', holdTime: '', pressureDrop: '', leakage: null, rodMovement: null };
        const sw = [95, 75, 90, 65, 95, FULL - 420];
        tableRow(sw, ['Test Pressure (Bar)', 'Hold Time', 'Pressure Drop', 'Leakage', 'Rod Movement', 'Result'], true);
        const dropNa = dropNotApplicable(st.pressureDrop);
        const dropped = !dropNa && st.pressureDrop !== '' && Number(String(st.pressureDrop).replace(',', '.')) !== 0;
        const staticFail = dropped || st.leakage === true || st.rodMovement === 'NOT_SMOOTH';
        const staticDone = !!st.testPressure && !!st.holdTime?.trim() && st.pressureDrop !== '' && st.leakage !== null && !!st.rodMovement;
        tableRow(sw, [st.testPressure, st.holdTime, dropText(st.pressureDrop), leakageText(st.leakage), st.rodMovement === 'SMOOTH' ? 'Smooth' : st.rodMovement === 'NOT_SMOOTH' ? 'Not smooth' : '', staticDone ? (staticFail ? 'FAIL' : 'PASS') : ''],
          false, [false, false, dropped, st.leakage === true, st.rodMovement === 'NOT_SMOOTH', staticFail]);
        y += 10;
      }
      section(`${seal ? 3 : 4}. FINAL TEST INSPECTION`);
      const fw = [190, 120, FULL - 310];
      const frow = (cells: string[], bold: boolean, bad = false) => {
        let x = X;
        cells.forEach((c, i) => { cell(x, y, fw[i]!, RH); if (bold || i === 0) label(c, x + 4, y + 3, fw[i]! - 8, bold); else value(c, x + 4, y + 3, fw[i]! - 8, bad && i === 1); x += fw[i]!; });
        y += RH;
      };
      frow(['Final Check', 'Result (YES/NO)', 'Remarks'], true);
      for (const [key, text] of checksOf(type)) { const c = s.checks[key]; frow([text, yesNo(c?.ok), c ? c.remarks || (c.ok !== null ? 'N/A' : '') : ''], false, c?.ok === false); }
      if (s.result) {
        y += 6;
        const ok = s.result === 'PASS';
        const mark = ok ? 'PASS' : `FAIL${s.ncrRef ? ` · ${s.ncrRef}` : ''}`;
        doc.font('Helvetica-Bold').fontSize(10).fillColor(ok ? '#15803d' : '#b91c1c').text(`Result: ${mark}`, X, y, { lineBreak: false });
        if (!ok && s.failures?.length) { y += 13; doc.font('Helvetica').fontSize(8).text(s.failures.join('; '), X, y, { width: FULL, height: 20, ellipsis: true }); }
        doc.fillColor(INK);
        y += 16;
      }
      y += 8;
      section(`${seal ? 4 : 5}. TEST APPROVAL`);
      const aw = [220, 120, 100, FULL - 440];
      const arow = (cells: string[], bold: boolean, h = RH + 3) => {
        let x = X;
        cells.forEach((c, i) => { cell(x, y, aw[i]!, h); if (bold || i === 0) label(c, x + 4, y + (h - 9) / 2, aw[i]! - 8, bold); else value(c, x + 4, y + (h - 9) / 2, aw[i]! - 8); x += aw[i]!; });
        y += h;
      };
      arow(['', 'Name', 'Signature', 'Date'], true);
      const day = (d: string | null) => (d ? paperDate(d) : '');
      arow([seal ? 'Tested by _ Technician' : 'Tested by _Hydraulic Technician', pg.technician ?? '', pg.technician && pg.verified ? 'Recorded in Afrinov OMS' : '', day(pg.verified ? pg.testDate : null)], false);
      arow(['Verified by _Quality', pg.verified?.by ?? '', pg.verified ? 'Signed off in system' : '', pg.verified ? dayOf(pg.verified.at) : ''], false);
      // The Workshop supervisor has no account: the release is signed here, on paper, and the scan uploaded. A failed
      // attempt is not released: the item is tested again (ADR-072).
      arow(['Approved for release _ Workshop supervisor', pg.releasable ? '' : 'Not released: retested', '', ''], false, 30);
      const fy = H - M - 12;
      doc.lineWidth(0.6).moveTo(X, fy).lineTo(X + FULL, fy).stroke(INK);
      doc.font('Helvetica').fontSize(8).fillColor(INK).text(`${t.number} · ${s.serialNo}${pg.attempt !== null && pg.attempts > 1 ? ` · attempt ${pg.attempt}` : ''}`, X, fy + 4, { lineBreak: false });
      const p = `Page ${page + 1} of ${t.pages.length}`;
      doc.text(p, X + FULL - doc.widthOfString(p), fy + 4, { lineBreak: false });
    });
  }, `${t.number} Pressure Test Report`);
}

export interface InspectionRequestForm {
  number: string; to: string; attention: string; company: string; from: string; date: string; poNumber: string;
  /** The step of the plan, and its Quality check point: HOLD, WITNESS, VERIFY or REVIEW. */
  operation: string; point: string | null;
  items: Array<{ itemNo: string; description: string }>;
  inspectionTypes: string[]; otherType: string | null; additionalParties: string; partiesPoint: string | null;
  inspectionRequired: string; proposedDate: string; contactPerson: string; contactNumber: string; physicalAddress: string;
  requestedBy: string;
}

/**
 * The Request for Inspection, FORM-AFRI-QAS-008 (ADR-063), laid out as Afrinov's paper form and filled in from the
 * record: the operation as per the plan with its check point ticked, the items, the kinds of inspection ticked, and
 * "Requested in Afrinov OMS" with the date where it was signed.
 */
export function printInspectionRequest(q: InspectionRequestForm): Promise<Buffer> {
  return draw((doc) => {
    const X = M;
    const Wd = FULL;
    const BLUE = '#1d4ed8';
    /** One line in its cell: smaller type until it fits (down to 6.5 pt), else cut short. */
    const fit = (t: string, x: number, y: number, w: number, font: string, colour: string, size: number) => {
      doc.font(font).fillColor(colour);
      let pt = size;
      while (pt > 6.5 && doc.fontSize(pt).widthOfString(t) > w) pt -= 0.5;
      doc.fontSize(pt).text(t, x, y + (size - pt) / 2, { width: w, height: pt + 2, lineBreak: false, ellipsis: true });
    };
    const label = (t: string, x: number, y: number, w: number, bold = false, size = 9.5) => fit(t, x, y, w, bold ? 'Helvetica-Bold' : 'Helvetica', INK, size);
    const value = (t: string, x: number, y: number, w: number) => fit(t, x, y, w, 'Helvetica', BLUE, 9.5);
    const cell = (x: number, y: number, w: number, h: number) => doc.lineWidth(0.6).rect(x, y, w, h).stroke(INK);
    const tick = (cx: number, cy: number, size = 10) =>
      doc.lineWidth(1.6).moveTo(cx - size / 2, cy).lineTo(cx - size / 6, cy + size / 2.5).lineTo(cx + size / 2, cy - size / 2.5).stroke(BLUE);

    logo(doc, X + Wd - 90, M - 14, 76);
    doc.font('Helvetica-Bold').fontSize(15).fillColor(INK).text('REQUEST FOR INSPECTION: FORM-AFRI-QAS-008', X, M + 82, { width: Wd, align: 'center' });
    let y = M + 112;
    const RH = 22;
    // To / From, Attention / Date, Company / PO number.
    const c1 = 70; const c2 = 200; const c3 = 80;
    for (const [a, av, b, bv] of [['To', q.to, 'From', q.from], ['Attention', q.attention, 'Date', dayOf(q.date)], ['Company', q.company, 'PO number', q.poNumber]] as const) {
      cell(X, y, c1, RH); cell(X + c1, y, c2, RH); cell(X + c1 + c2, y, c3, RH); cell(X + c1 + c2 + c3, y, Wd - c1 - c2 - c3, RH);
      label(a, X + 5, y + 7, c1 - 10); value(av, X + c1 + 5, y + 7, c2 - 10);
      label(b, X + c1 + c2 + 5, y + 7, c3 - 10); value(bv, X + c1 + c2 + c3 + 5, y + 7, Wd - c1 - c2 - c3 - 10);
      y += RH;
    }
    // A row with Hold / Witness / Verify / Review boxes on the right, the one given ticked.
    const points = ['HOLD', 'WITNESS', 'VERIFY', 'REVIEW'];
    const pw = 54;
    const left = Wd - 4 * pw;
    const pointRow = (title: string, text: string, given: string | null, h = RH) => {
      cell(X, y, left, h);
      label(title, X + 5, y + 7, 140);
      if (text) value(text, X + 145, y + 7, left - 150);
      points.forEach((p, i) => {
        const x = X + left + i * pw;
        cell(x, y, pw, h);
        label(p.charAt(0) + p.slice(1).toLowerCase(), x + 4, y + 7, pw - 22);
        if (given === p) tick(x + pw - 10, y + h / 2, 9);
      });
      y += h;
    };
    pointRow('Operation (as per QCP):', q.operation, q.point);
    // The items, at least the paper's four rows.
    const iw = 140;
    cell(X, y, iw, RH + 4); cell(X + iw, y, Wd - iw, RH + 4);
    label('Item no', X + 5, y + 4, iw - 10, true); doc.font('Helvetica-Bold').fontSize(6.5).text('(as per order)', X + 5, y + 15, { width: iw - 10, lineBreak: false });
    label('Item(s) description', X + iw + 5, y + 8, Wd - iw - 10, true);
    y += RH + 4;
    const rows = Math.max(4, q.items.length);
    // What follows the items: the types, parties, dates, contact, signature and notes (10 rows and the notes), kept clear
    // of the footer's addresses.
    const REST = RH * 10 + 6 + 54;
    const limit = H - M - 46;
    for (let i = 0; i < rows; i++) {
      if (y + RH > limit - REST && i < rows - 1 && i >= 4) { doc.addPage(); y = M; }
      cell(X, y, iw, RH); cell(X + iw, y, Wd - iw, RH);
      const it = q.items[i];
      if (it) { value(it.itemNo, X + 5, y + 7, iw - 10); value(it.description, X + iw + 5, y + 7, Wd - iw - 10); }
      y += RH;
    }
    if (y + REST > limit) { doc.addPage(); y = M; }
    cell(X, y, Wd, RH); label('Type of inspection: (tick where applicable)', X + 5, y + 7, Wd - 10, true); y += RH;
    const types: Array<[string, string]> = [
      ['MATERIAL_IDENTIFICATION', 'Material identification'], ['VISUAL', 'Visual inspection'], ['DIMENSIONAL', 'Dimensional inspection'],
      ['PRESSURE_TEST', 'Pressure test'], ['CORROSION_PROTECTION', 'Corrosion Protection Inspection'], ['DATA_PACKAGE_REVIEW', 'Review of data package'],
      ['FINAL_RELEASE', 'Final release'], ['PARTIAL_RELEASE', 'Partial Release'], ['OTHER', q.otherType ? `Other: ${q.otherType}` : 'Other (specify)'],
    ];
    const tw = Wd / 3;
    const box = 24;
    for (let r0 = 0; r0 < 3; r0++) {
      for (let c = 0; c < 3; c++) {
        const [key, text] = types[r0 * 3 + c]!;
        const x = X + c * tw;
        cell(x, y, tw - box, RH); cell(x + tw - box, y, box, RH);
        label(text, x + 5, y + 7, tw - box - 10);
        if (q.inspectionTypes.includes(key)) tick(x + tw - box / 2, y + RH / 2, 10);
      }
      y += RH;
    }
    pointRow('Additional parties involved:', '', q.partiesPoint);
    cell(X, y, Wd, RH + 6); value(q.additionalParties, X + 5, y + 9, Wd - 10); y += RH + 6;
    cell(X, y, Wd, RH); label('Inspection required:', X + 5, y + 7, 120, true);
    if (q.inspectionRequired) value(q.inspectionRequired, X + 125, y + 7, Wd - 130);
    y += RH;
    const lw = 130;
    const pair = (a: string, av: string, b?: string, bv?: string) => {
      if (b === undefined) { cell(X, y, lw, RH); cell(X + lw, y, Wd - lw, RH); label(a, X + 5, y + 7, lw - 10); value(av, X + lw + 5, y + 7, Wd - lw - 10); }
      else {
        const half = (Wd - lw) / 2;
        cell(X, y, lw, RH); cell(X + lw, y, half, RH); cell(X + lw + half, y, 95, RH); cell(X + lw + half + 95, y, half - 95, RH);
        label(a, X + 5, y + 7, lw - 10); value(av, X + lw + 5, y + 7, half - 10);
        label(b, X + lw + half + 5, y + 7, 85); value(bv ?? '', X + lw + half + 100, y + 7, half - 105);
      }
      y += RH;
    };
    pair('Proposed date:', paperDate(q.proposedDate));
    pair('Contact person:', q.contactPerson, 'Contact number:', q.contactNumber);
    pair('Physical Address:', q.physicalAddress);
    // Where it was signed: the system's mark (ADR-063).
    {
      const nw = 190; const sl = 60;
      cell(X, y, lw, RH); cell(X + lw, y, nw, RH); cell(X + lw + nw, y, sl, RH); cell(X + lw + nw + sl, y, Wd - lw - nw - sl, RH);
      label('Requested by:', X + 5, y + 7, lw - 10); value(q.requestedBy, X + lw + 5, y + 7, nw - 10);
      label('Signature:', X + lw + nw + 5, y + 7, sl - 10); value(`Requested in Afrinov OMS, ${dayOf(q.date)}`, X + lw + nw + sl + 5, y + 7, Wd - lw - nw - sl - 10);
      y += RH;
    }
    y += 18;
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor(INK).text('Please note – that all inspection request must be accompanied by the suppliers 1st line inspection report.', X + 15, y, { width: Wd - 30 });
    doc.font('Helvetica-BoldOblique').fillColor('#dc2626').text('Inspection Request 48 Hours’ Notice - Required', X + 15, doc.y + 6, { width: Wd - 30 });

    const fy = H - M - 40;
    const lines = (texts: string[], x: number) => texts.forEach((t, i) => doc.font('Helvetica-Bold').fontSize(6.5).fillColor(INK).text(t, x, fy + i * 7.5, { lineBreak: false }));
    const pages = doc.bufferedPageRange();
    for (let i = 0; i < pages.count; i++) {
      doc.switchToPage(pages.start + i);
      doc.page.margins.bottom = 0;
      lines(['Afrinov (Pty) Ltd', 'Unit 9 & 11,', '546 Constantia Office Park,', '16th Road, Randjespark,', 'Midrand 1685, South Africa', 'T +27 11 077 8670'], X);
      lines(['Postal address:', 'Unit 9 & 11,', '546 Constantia Office Park,', '16th Road, Randjespark,', 'Midrand, 1685, South Africa', 'Registration no: 2017/009478/07', 'VAT Registration No: 4010288142'], X + 200);
      const p = pages.count > 1 ? `Page ${i + 1} of ${pages.count}` : 'Page 1';
      doc.text(p, X + Wd - doc.widthOfString(p), fy + 22, { lineBreak: false });
      doc.font('Helvetica').fontSize(7).text(q.number, X + Wd - doc.widthOfString(q.number), fy + 32, { lineBreak: false });
    }
  }, `${q.number} Request for Inspection`);
}

export interface ConcessionForm {
  number: string; customer: string; supplier: string; orderNumber: string | null; drawingNumber: string | null; description: string;
  changes: string[]; deviation: string; reason: string; effect: string; affects: string[]; requester: string | null;
  /** Given on screen (ADR-062): each row's name and when. */
  approvals?: Partial<Record<'QUALITY' | 'ENGINEERING' | 'REQUESTER' | 'RELEASE', { by: string; at: string }>>;
  rejection?: { as: string; by: string; at: string; reasons: string } | null;
  status?: string;
}

/**
 * The Concession Request, FORM-AFRI-QAS-003 Rev 0 (ADR-062), filled in from the record: the kinds of change and what it
 * affects ticked, the deviation and its reason written in; each approval given on screen as the name, "Signed off in system" and
 * the date (Afrinov (Quality) and (Engineering) by two Quality Engineers, the requester, and the Workshop Manager's
 * release in the "Afrinov" row); a rejection's reasons; and, approved, "Approved in Afrinov OMS" where the stamp was.
 */
export function printConcession(c: ConcessionForm): Promise<Buffer> {
  return draw((doc) => {
    const X = M;
    const W = FULL;
    const box = (x: number, y: number, w: number, h: number, weight = 0.6) => doc.lineWidth(weight).rect(x, y, w, h).stroke(INK);
    const label = (t: string, x: number, y: number, w: number, bold = false, size = 9) =>
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(INK).text(t, x, y, { width: w, lineBreak: true });
    /** What didn't fit its box: written in full on a continuation page. */
    const over: Array<[string, string]> = [];
    /** A value in its box: smaller type until it fits (down to 7 pt); else the start of it, and the whole on the next page. */
    const value = (t: string, x: number, y: number, w: number, h: number, what: string) => {
      doc.font('Helvetica').fillColor('#1d4ed8');
      for (let size = 9.5; size >= 7; size -= 0.5) {
        if (doc.fontSize(size).heightOfString(t || ' ', { width: w }) <= h) { doc.text(t, x, y, { width: w, height: h }); return; }
      }
      over.push([what, t]);
      const note = '(continued on the following pages)';
      doc.font('Helvetica-Bold').fontSize(7);
      const noteW = doc.widthOfString(note);
      if (h < 20) {
        // A one-line box: the start of the text, then the note at the end of the line.
        doc.font('Helvetica').text(t, x, y, { width: w - noteW - 6, height: h, ellipsis: true, lineBreak: false });
        doc.font('Helvetica-Bold').text(note, x + w - noteW, y, { lineBreak: false });
      } else {
        doc.font('Helvetica').text(t, x, y, { width: w, height: h - 9, ellipsis: true });
        doc.font('Helvetica-Bold').text(note, x, y + h - 8, { width: w, lineBreak: false });
      }
    };

    // The heading block: logo, title, form number and revision.
    const top = M - 10;
    box(X, top, 165, 84); box(X + 165, top, 150, 84); box(X + 315, top, W - 315, 42); box(X + 315, top + 42, W - 315, 42);
    logo(doc, X + 40, top + 8, 66);
    doc.font('Helvetica-Bold').fontSize(14).fillColor(INK).text('CONCESSION\nREQUEST', X + 165, top + 26, { width: 150, align: 'center' });
    label('FORM-AFRI-QAS-003', X + 322, top + 14, W - 330, false, 10);
    label('Rev 0', X + 322, top + 58, W - 330, false, 10);

    let y = top + 100;
    const start = y;
    /** A tick drawn as two strokes: the standard fonts have no tick character. */
    const tick = (cx: number, cy: number, size: number) =>
      doc.lineWidth(1.6).moveTo(cx - size / 2, cy).lineTo(cx - size / 6, cy + size / 2.5).lineTo(cx + size / 2, cy - size / 2.5).stroke('#1d4ed8');
    const line = (h: number, draw: (yy: number) => void) => { box(X, y, W, h); draw(y); y += h; };
    const half = W * 0.6;
    line(18, (yy) => { label('Customer:', X + 4, yy + 5, 70); value(c.customer, X + 74, yy + 4, W - 80, 12, 'Customer'); });
    line(18, (yy) => { label('Manufacturer / Supplier:', X + 4, yy + 5, 120); value(c.supplier, X + 124, yy + 4, W - 130, 12, 'Manufacturer / Supplier'); });
    line(18, (yy) => { label('Concession no:', X + 4, yy + 5, 90, true); value(c.number, X + 94, yy + 4, W - 100, 12, 'Concession no'); });
    line(18, (yy) => {
      label('Order No.', X + 4, yy + 5, 60); value(c.orderNumber ?? '', X + 64, yy + 4, half - 70, 12, 'Order No.');
      doc.lineWidth(0.6).moveTo(X + half, yy).lineTo(X + half, yy + 18).stroke(INK);
      label('Drawing No:', X + half + 4, yy + 5, 60); value(c.drawingNumber ?? '', X + half + 64, yy + 4, W - half - 70, 12, 'Drawing No');
    });
    line(30, (yy) => { label('Description:', X + 4, yy + 5, 70); value(c.description, X + 74, yy + 4, W - 80, 24, 'Description'); });

    // The four kinds of change, each with its box ticked or not.
    const changes: Array<[string, string]> = [['MATERIAL', 'Material\nChange'], ['DESIGN', 'Design\nChange'], ['SPECIFICATION', 'Specification\nChange'], ['MANUFACTURING_PROCESS', 'Change in\nManufacturing\nProcess']];
    line(40, (yy) => {
      const cw = W / 4;
      changes.forEach(([key, text], i) => {
        const x = X + i * cw;
        doc.lineWidth(0.6).moveTo(x + cw * 0.55, yy).lineTo(x + cw * 0.55, yy + 40).stroke(INK);
        if (i > 0) doc.moveTo(x, yy).lineTo(x, yy + 40).stroke(INK);
        label(text, x + 4, yy + 4, cw * 0.55 - 6);
        if (c.changes.includes(key)) tick(x + cw * 0.775, yy + 20, 14);
      });
    });
    line(16, (yy) => label('The following deviation is submitted for approval:', X + 4, yy + 4, W - 8));
    line(70, (yy) => value(c.deviation, X + 6, yy + 5, W - 12, 60, 'The following deviation is submitted for approval'));
    line(16, (yy) => label('Reason for Deviation:', X + 4, yy + 4, W - 8));
    line(40, (yy) => value(c.reason, X + 6, yy + 5, W - 12, 30, 'Reason for Deviation'));
    line(16, (yy) => {
      label('Effect on delivery/completion/cost :', X + 4, yy + 4, 175);
      value(c.effect || 'None', X + 182, yy + 3, W - 188, 11, 'Effect on delivery/completion/cost');
    });
    line(16, (yy) => label('Will this deviation affect', X + 4, yy + 4, W - 8));
    // What it affects, two rows of three, each with its box ticked or not.
    const affects: Array<[string, string]> = [['SAFETY', 'Safety'], ['INTERCHANGEABILITY', 'Inter-changeability'], ['STRENGTH', 'Strength'], ['LIFE', 'Life of item'], ['MAINTENANCE', 'Maintenance'], ['FUNCTION', 'Function']];
    for (const rowOf of [affects.slice(0, 3), affects.slice(3)]) {
      line(18, (yy) => {
        const cw = W / 3;
        rowOf.forEach(([key, text], i) => {
          const x = X + i * cw;
          if (i > 0) doc.lineWidth(0.6).moveTo(x, yy).lineTo(x, yy + 18).stroke(INK);
          doc.moveTo(x + cw * 0.55, yy).lineTo(x + cw * 0.55, yy + 18).stroke(INK);
          label(text, x + 4, yy + 5, cw * 0.55 - 6);
          if (c.affects.includes(key)) tick(x + cw * 0.775, yy + 9, 10);
        });
      });
    }
    // The approvals, signed by hand: Quality and Engineering (two Quality Engineers), and the requester if any.
    const approval = (title: string, given?: { by: string; at: string }, name?: string | null) => {
      const c1 = 130;
      const cw = (W - c1) / 3;
      line(30, (yy) => {
        label(title, X + 4, yy + 4, c1 - 8);
        for (let i = 0; i < 3; i++) doc.lineWidth(0.6).moveTo(X + c1 + i * cw, yy).lineTo(X + c1 + i * cw, yy + 30).stroke(INK);
        const who = given?.by ?? name ?? '';
        if (who) value(who, X + c1 + 6, yy + 10, cw - 12, 14, title.replace(/\s+/g, ' '));
        if (given) {
          value('Signed off in system', X + c1 + cw + 6, yy + 10, cw - 12, 14, 'Signature');
          value(dayOf(given.at), X + c1 + 2 * cw + 6, yy + 10, cw - 12, 14, 'Date');
        }
      });
      line(16, (yy) => {
        for (let i = 0; i < 3; i++) doc.lineWidth(0.6).moveTo(X + c1 + i * cw, yy).lineTo(X + c1 + i * cw, yy + 16).stroke(INK);
        ['Name (Print)', 'Signature', 'Date'].forEach((t, i) => label(t, X + c1 + i * cw + 6, yy + 4, cw - 10));
      });
    };
    const a = c.approvals ?? {};
    approval('Approved by Afrinov\n(Quality)', a.QUALITY);
    approval('Approved by Afrinov\n(Engineering)', a.ENGINEERING);
    approval('Approved by REQUESTER (if\napplicable)', a.REQUESTER, c.requester);
    const rej = c.rejection;
    line(16, (yy) => {
      label('Rejected', X + 4, yy + 4, 60);
      if (rej) value(`by ${rej.by}, ${dayOf(rej.at)}`, X + 70, yy + 3, W - 76, 11, 'Rejected by');
    });
    line(16, (yy) => {
      label('(Give Reasons)', X + 4, yy + 4, 70);
      if (rej) value(rej.reasons, X + 80, yy + 3, W - 86, 11, 'Reasons for rejecting');
    });
    // Where the stamp was: the system's mark of the outcome (ADR-062).
    line(22, (yy) => {
      const mark = c.status === 'APPROVED' && a.RELEASE ? `Approved in Afrinov OMS, ${dayOf(a.RELEASE.at)}` : rej ? `Rejected in Afrinov OMS, ${dayOf(rej.at)}` : '';
      if (!mark) return;
      doc.font('Helvetica-Bold').fontSize(9);
      const w = doc.widthOfString(mark) + 14;
      const colour = rej ? '#b91c1c' : '#15803d';
      doc.lineWidth(1.2).roundedRect(X + W - w - 6, yy + 3, w, 16, 3).stroke(colour);
      doc.fillColor(colour).text(mark, X + W - w + 1, yy + 7, { lineBreak: false });
    });
    approval('Afrinov', a.RELEASE);
    doc.lineWidth(1.4).rect(X, start, W, y - start).stroke(INK);

    // The company footer, as the form has it: line by line and without wrapping, so nothing starts a new page.
    const fy = y + 10;
    const lines = (texts: string[], x: number) => texts.forEach((t, i) => doc.font('Helvetica-Bold').fontSize(6.5).fillColor(INK).text(t, x, fy + i * 7.5, { lineBreak: false }));
    lines(['Afrinov (Pty) Ltd', 'Unit 9 & 11,', '546 Constantia Office Park,', '16th Road, Randjespark,', 'Midrand 1685, South Africa', 'T +27 11 077 8670'], X);
    lines(['Postal address:', 'Unit 9 & 11,', '546 Constantia Office Park,', '16th Road, Randjespark,', 'Midrand, 1685, South Africa', 'Registration no: 2017/009478/07', 'VAT Registration No: 4010288142'], X + 200);

    if (over.length) {
      doc.addPage();
      doc.font('Helvetica-Bold').fontSize(12).fillColor(INK).text(`Concession Request ${c.number} (continued)`, M, M, { width: FULL });
      doc.moveDown();
      for (const [what, t] of over) {
        doc.font('Helvetica-Bold').fontSize(9).fillColor(INK).text(what, { width: FULL });
        doc.font('Helvetica').fontSize(9.5).fillColor('#1d4ed8').text(t, { width: FULL });
        doc.moveDown();
      }
    }
    // Page numbers once the pages are known: the continuation may run to more than one.
    const pages = doc.bufferedPageRange();
    for (let i = 0; i < pages.count; i++) {
      doc.switchToPage(pages.start + i);
      const label = pages.count > 1 ? `Page ${i + 1} of ${pages.count}` : 'Page 1';
      doc.font('Helvetica-Bold').fontSize(6.5).fillColor(INK);
      // Below the continuation's text, in the bottom margin, without starting a page.
      doc.page.margins.bottom = 0;
      doc.text(label, X + W - doc.widthOfString(label), i === 0 ? fy + 22 : H - M + 16, { lineBreak: false });
    }
  }, `${c.number} Concession Request`);
}

/**
 * Draws one item's results as the Hydraulic Cylinder or Mechanical Seal Test Report Sheet lays them out: its details,
 * the test's sections and the final checks, with no Retracted column and N/A where written (ADR-084). A blank sheet
 * (`filled` false) prints the rows empty and tall, to be written in by hand on the floor. Returns the y below it.
 */
function testSections(doc: PDFKit.PDFDocument, s: TestSheet, type: TestType, y0: number, filled: boolean, RH: number): number {
  const X = M;
  const BLUE = '#1d4ed8';
  let y = y0;
  const seal = type === 'MECHANICAL_SEAL';
  const kind = type === 'DOUBLE_ACTING' ? 'DOUBLE ACTING CYLINDER' : 'SINGLE ACTING CYLINDER';
  const cell = (x: number, yy: number, w: number, h: number) => doc.lineWidth(0.6).rect(x, yy, w, h).stroke(INK);
  const fit = (t: string, x: number, yy: number, w: number, font: string, colour: string, size: number) => {
    doc.font(font).fillColor(colour);
    let pt = size;
    while (pt > 6.5 && doc.fontSize(pt).widthOfString(t) > w) pt -= 0.5;
    doc.fontSize(pt).text(t, x, yy + (RH - pt) / 2 - 1, { width: w, height: pt + 2, lineBreak: false, ellipsis: true });
  };
  const label = (t: string, x: number, yy: number, w: number, bold = false) => fit(t, x, yy, w, bold ? 'Helvetica-Bold' : 'Helvetica', INK, 9);
  const value = (t: string, x: number, yy: number, w: number) => fit(filled ? t : '', x, yy, w, 'Helvetica', BLUE, 9);
  const section = (title: string) => { doc.font('Helvetica-Bold').fontSize(10).fillColor(INK).text(title, X, y, { lineBreak: false }); y += 14; };
  const row = (widths: number[], cells: string[], head: boolean) => {
    let x = X;
    cells.forEach((c, i) => { cell(x, y, widths[i]!, RH); if (head) label(c, x + 4, y, widths[i]! - 8, true); else value(c, x + 4, y, widths[i]! - 8); x += widths[i]!; });
    y += RH;
  };
  const half = FULL * 0.6;
  /** A detail of the item: on a blank sheet, the serial and type are printed in (ADR-084), the rest left to write. */
  const details = (rows: Array<[string, string, boolean?]>) => {
    for (const [k, v, always] of rows) {
      cell(X, y, half, RH); cell(X + half, y, FULL - half, RH);
      label(k, X + 4, y, half - 8);
      fit(filled || always ? v : '', X + half + 4, y, FULL - half - 8, 'Helvetica', BLUE, 9);
      y += RH;
    }
    y += 8;
  };
  const bar = (v: string | undefined) => (v ? `${v} Bar` : '');
  const yesNo = (v: boolean | null | undefined, yes = 'YES', no = 'NO') => (v === true ? yes : v === false ? no : '');
  if (seal) {
    section('1. SEAL DETAILS');
    details([['Seal Type', s.sealType ?? ''], ['Seal Serial No.', s.serialNo, true], ['Test Pressure', bar(s.testPressure)], ['Test Medium', s.testMedium ?? '']]);
    section('2. WATER PRESSURE TEST – MECHANICAL SEAL');
    const w = s.waterTest ?? { testPressure: '', holdTime: '', leakage: null, remarks: '' };
    const ww = [125, 110, 110, FULL - 345];
    row(ww, ['Test Pressure (Bar)', 'Hold Time (min)', 'Leakage', 'Remarks'], true);
    row(ww, [w.testPressure, w.holdTime, yesNo(w.leakage, 'Yes', 'No'), w.remarks || 'N/A'], false);
    y += 8;
  } else {
    section('1. CYLINDER DETAILS');
    details([
      ['Cylinder Type', type === 'DOUBLE_ACTING' ? 'Double Acting Cylinder' : 'Single Acting Cylinder', true], ['Cylinder Serial No.', s.serialNo, true], ['Bore Diameter', s.bore ? `${s.bore} mm` : ''],
      ['Rod Diameter', s.rod ? `${s.rod} mm` : ''], ['Stroke Length', s.stroke ? `${s.stroke} mm` : ''], ['Operating Pressure', bar(s.operatingPressure)],
      ['Test Pressure', bar(s.testPressure)], ['Hydraulic Fluid', s.hydraulicFluid ?? ''],
    ]);
    section(`2. STROKE TEST – ${kind}`);
    const widths = [45, 120, 120, 75, FULL - 360];
    row(widths, ['Cycle', 'Extend Pressure (Bar)', 'Stroke Achieved (mm)', 'Leakage', 'Remarks'], true);
    for (let i = 0; i < MAX_CYCLES; i++) {
      const c = s.cycles?.[i];
      // The cycle numbers are printed on a blank sheet too, as on Afrinov's paper.
      if (!filled) { let x = X; widths.forEach((w, j) => { cell(x, y, w, RH); if (j === 0) label(String(i + 1), x + 4, y, w - 8); x += w; }); y += RH; continue; }
      row(widths, c && usedCycle(c) ? [String(i + 1), c.extendPressure, c.strokeAchieved, leakageText(c.leakage), c.remarks || 'N/A'] : ['', '', '', '', ''], false);
    }
    y += 8;
    section(`3. STATIC PRESSURE TEST - ${kind}`);
    const st = s.staticTest ?? { testPressure: '', holdTime: '', pressureDrop: '', leakage: null, rodMovement: null };
    const sw = [95, 75, 90, 65, 95, FULL - 420];
    row(sw, ['Test Pressure (Bar)', 'Hold Time', 'Pressure Drop', 'Leakage', 'Rod Movement', 'Result'], true);
    const staticFail = (!dropNotApplicable(st.pressureDrop) && st.pressureDrop !== '' && Number(String(st.pressureDrop).replace(',', '.')) !== 0) || st.leakage === true || st.rodMovement === 'NOT_SMOOTH';
    row(sw, [st.testPressure, st.holdTime, dropText(st.pressureDrop), leakageText(st.leakage), st.rodMovement === 'SMOOTH' ? 'Smooth' : st.rodMovement === 'NOT_SMOOTH' ? 'Not smooth' : '', staticFail ? 'FAIL' : 'PASS'], false);
    y += 8;
  }
  section(`${seal ? 3 : 4}. FINAL TEST INSPECTION`);
  const fw = [190, 120, FULL - 310];
  row(fw, ['Final Check', 'Result (YES/NO)', 'Remarks'], true);
  for (const [key, text] of checksOf(type)) {
    const c = s.checks[key];
    let x = X;
    cell(x, y, fw[0]!, RH); label(text, x + 4, y, fw[0]! - 8); x += fw[0]!;
    cell(x, y, fw[1]!, RH); value(yesNo(c?.ok), x + 4, y, fw[1]! - 8); x += fw[1]!;
    cell(x, y, fw[2]!, RH); value(c ? c.remarks || 'N/A' : '', x + 4, y, fw[2]! - 8);
    y += RH;
  }
  return y + 8;
}

/** The heading of Afrinov's test sheet: logo, title, and the line under it. Returns the y below it. */
function sheetHeading(doc: PDFKit.PDFDocument, type: TestType, right: string | null): number {
  const seal = type === 'MECHANICAL_SEAL';
  doc.lineWidth(0.6).rect(M, M, 120, 62).stroke(INK).rect(M + 120, M, FULL - 120, 62).stroke(INK);
  logo(doc, M + 34, M + 6, 50);
  doc.font('Helvetica-Bold').fontSize(15).fillColor(INK).text(seal ? 'MECHANICAL SEAL TEST REPORT SHEET' : 'HYDRAULIC CYLINDER TEST REPORT SHEET', M + 130, M + 24, { width: FULL - 140 });
  doc.font('Helvetica').fontSize(8).text(seal ? 'Water Leak Test Recording Sheet (Low Pressure)' : 'Stroke Test & Static Pressure Test Recording Sheet', M, M + 66, { lineBreak: false });
  if (right) { doc.font('Helvetica-Bold').fontSize(9); doc.text(right, M + FULL - doc.widthOfString(right), M + 66, { lineBreak: false }); }
  return M + 84;
}

/** A rule at the foot of every page, the reference on the left and "Page 1 of 2" on the right. */
function footers(doc: PDFKit.PDFDocument, refOf: (page: number) => string) {
  const pages = doc.bufferedPageRange();
  for (let i = 0; i < pages.count; i++) {
    doc.switchToPage(pages.start + i);
    doc.page.margins.bottom = 0;
    const fy = H - M - 12;
    doc.lineWidth(0.6).moveTo(M, fy).lineTo(M + FULL, fy).stroke(INK);
    doc.font('Helvetica').fontSize(8).fillColor(INK).text(refOf(i), M, fy + 4, { lineBreak: false });
    const p = `Page ${i + 1} of ${pages.count}`;
    doc.text(p, M + FULL - doc.widthOfString(p), fy + 4, { lineBreak: false });
  }
}

export interface BlankTestSheetForm {
  number: string; projectNumber: string;
  /** The attempt the sheets are printed for (ADR-072). */
  attempt: number;
  items: Array<{ serialNo: string; description: string; testType: TestType }>;
}

/**
 * The sheet taken to the floor (ADR-084): one page per item still to test, on Afrinov's sheet for its test, with the
 * project, the test, the serial number and the type printed in and everything else left to write by hand, the
 * approval signed in ink. Its scan is the attempt's handwritten sheet.
 */
export function printBlankTestSheets(f: BlankTestSheetForm): Promise<Buffer> {
  return draw((doc) => {
    const RH = 17;
    f.items.forEach((it, page) => {
      if (page > 0) doc.addPage();
      let y = sheetHeading(doc, it.testType, `${f.projectNumber} · ${f.number}${f.attempt > 1 ? ` · attempt ${f.attempt}` : ''}`);
      y = testSections(doc, { serialNo: it.serialNo, description: it.description, testType: it.testType, testPressure: '', checks: {} }, it.testType, y, false, RH);
      doc.font('Helvetica-Bold').fontSize(10).fillColor(INK).text(`${it.testType === 'MECHANICAL_SEAL' ? 4 : 5}. TEST APPROVAL`, M, y, { lineBreak: false });
      y += 14;
      const aw = [220, 120, 100, FULL - 440];
      const arow = (cells: string[], bold: boolean, h: number) => {
        let x = M;
        cells.forEach((c, i) => {
          doc.lineWidth(0.6).rect(x, y, aw[i]!, h).stroke(INK);
          doc.font(bold || i === 0 ? (bold ? 'Helvetica-Bold' : 'Helvetica') : 'Helvetica').fontSize(9).fillColor(INK).text(c, x + 4, y + (h - 9) / 2, { width: aw[i]! - 8, lineBreak: false });
          x += aw[i]!;
        });
        y += h;
      };
      arow(['', 'Name', 'Signature', 'Date'], true, RH);
      arow([it.testType === 'MECHANICAL_SEAL' ? 'Tested by _ Technician' : 'Tested by _Hydraulic Technician', '', '', ''], false, 22);
      arow(['Verified by _Quality', '', '', ''], false, 22);
      arow(['Approved for release _ Workshop supervisor', '', '', ''], false, 22);
      const how = it.testType === 'MECHANICAL_SEAL' ? 'Leakage: Yes or No.' : 'Leakage: Yes, No or N/A. Pressure drop in bar, 0 if none, or N/A.';
      doc.font('Helvetica').fontSize(7.5).fillColor('#475569').text(`${how} Upload the scan of this sheet to the test in Afrinov OMS.`, M, y + 6, { width: FULL });
    });
    footers(doc, (i) => `${f.number} · ${f.items[i]?.serialNo ?? ''} · to be written up by hand`);
  }, `${f.number} Pressure Test Sheet`);
}

/** An item on the Pressure Test Certificate: what it is, the test it passed and at what pressure, and when. */
export interface CertifiedItem {
  serialNo: string; description: string; testType: TestType;
  /** The test pressure in bar, as entered from the handwritten sheet. */
  testPressure: string;
  testDate: string | null;
  /** The attempt it passed in (ADR-072); null for a test kept before attempts were. */
  attempt: number | null;
}

export interface PressureCertificateForm {
  certificateNumber: string; issuedAt: string;
  testNumber: string; requestNumber: string | null;
  project: { number: string; name: string | null; client: string | null };
  orderNumber: string | null; item: string | null; drawingNumber: string | null;
  items: CertifiedItem[];
  /** How many attempts the test took. */
  attempts: number;
  /** Who issued it (ADR-094): the Quality Engineer, or the Workshop Manager or the Director for Quality. Missing reads as the Quality Engineer. */
  certifiedAs?: 'QUALITY_ENGINEER' | 'WORKSHOP_MANAGER' | 'DIRECTOR';
}

/**
 * The certificate's two signing lines (ADR-094): certified by whoever issued it, named as a stand-in when they stood
 * in for Quality; released by the Workshop Manager, or the Director when the Workshop Manager certified, so the two
 * lines are never one person's.
 */
export function certificateSigners(as: PressureCertificateForm['certifiedAs']): { release: string; certify: string } {
  if (as === 'WORKSHOP_MANAGER') return { release: 'Director, for the Workshop Manager', certify: 'Workshop Manager, for Quality' };
  if (as === 'DIRECTOR') return { release: 'Workshop Manager', certify: 'Director, for Quality' };
  return { release: 'Workshop Manager', certify: 'Quality Engineer' };
}

/** Where the certificate's signature block starts: fixed, so it is signed in the same place on every certificate. */
export const PTC_SIGN_Y = 646;

const TEST_NAME: Record<TestType, string> = { SINGLE_ACTING: 'Single acting cylinder', DOUBLE_ACTING: 'Double acting cylinder', MECHANICAL_SEAL: 'Mechanical seal water test' };

/**
 * The Pressure Test Certificate (ADR-084): one for the whole test, set as the COC is. It certifies that the test was run
 * and passed: the job, each item with its test, test pressure, date and result, and the statement. The readings stay
 * on the handwritten sheets filed behind it. Printed to be signed by hand: approved for release by the Workshop
 * Manager and certified by the Quality Engineer; its signed scan is what goes in the data pack.
 */
export function printPressureCertificate(c: PressureCertificateForm): Promise<Buffer> {
  return draw((doc) => {
    const X = CX;
    const WIDTH = CWIDTH;
    const unframe = certificateFrame(doc);
    certificateHead(doc, c.certificateNumber, dayOf(c.issuedAt), 'PRESSURE TEST CERTIFICATE');

    // The job, label and value, the label column shaded.
    const rows: Array<[string, string]> = [
      ['Certificate Number', c.certificateNumber],
      ['Project', c.project.number],
      ['Client', c.project.client ?? ''],
      ['Order Number', c.orderNumber ?? ''],
      ['Item Description', (c.item ?? c.project.name ?? '').toUpperCase()],
      ['Drawing Number', c.drawingNumber ?? ''],
      ['Test Record', c.requestNumber ? `${c.testNumber}, from ${c.requestNumber}` : c.testNumber],
    ];
    const LW = 150;
    const VW = WIDTH - LW;
    let y = 218;
    const top = y;
    for (const [label, value] of rows) {
      doc.font('Helvetica').fontSize(10);
      const h = doc.heightOfString(value || ' ', { width: VW - 20 }) + 9;
      doc.rect(X, y, LW, h).fill('#f1f5f9');
      doc.lineWidth(0.5).moveTo(X, y + h).lineTo(X + WIDTH, y + h).stroke('#cbd5e1');
      doc.font('Helvetica-Bold').fontSize(9).fillColor('#334155').text(label, X + 10, y + 5.5, { width: LW - 20, lineBreak: false });
      doc.font('Helvetica').fontSize(10).fillColor(INK).text(value, X + LW + 10, y + 4.5, { width: VW - 20 });
      y += h;
    }
    doc.lineWidth(0.5).moveTo(X + LW, top).lineTo(X + LW, y).stroke('#cbd5e1');
    doc.lineWidth(0.9).rect(X, top, WIDTH, y - top).stroke(NAVY);

    // The items tested: one row each, with the test pressure; the readings are on the handwritten sheets.
    y += 18;
    doc.font('Helvetica-Bold').fontSize(8).fillColor('#64748b').text('ITEMS TESTED', X, y, { characterSpacing: 1.1, lineBreak: false });
    y += 13;
    const retested = c.attempts > 1;
    const cols: Array<[string, number]> = [['Serial No.', 74], ['Description', 130], ['Test', 104], ['Test Pressure', 56], ['Date Tested', 58], ['Result', WIDTH - 422]];
    const header = () => {
      let x = X;
      doc.rect(X, y, WIDTH, 26).fill(NAVY);
      for (const [h, w] of cols) { doc.font('Helvetica-Bold').fontSize(8).fillColor('#ffffff').text(h, x + 5, y + 4, { width: w - 10 }); x += w; }
      y += 26;
    };
    header();
    for (const [i, it] of c.items.entries()) {
      const cells = [it.serialNo, it.description, TEST_NAME[it.testType], it.testPressure ? `${it.testPressure} bar` : '', it.testDate ? paperDate(it.testDate) : '', retested && it.attempt ? `PASS\nattempt ${it.attempt}` : 'PASS'];
      doc.font('Helvetica').fontSize(8.5);
      const h = Math.max(...cells.map((t, j) => doc.heightOfString(t || ' ', { width: cols[j]![1] - 10 }))) + 8;
      if (y + h > H - 100) { doc.addPage(); y = 70; header(); }
      if (i % 2 === 1) doc.rect(X, y, WIDTH, h).fill('#f8fafc');
      let x = X;
      cells.forEach((t, j) => {
        doc.font(j === 5 ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5).fillColor(j === 5 ? '#15803d' : INK).text(t, x + 5, y + 5, { width: cols[j]![1] - 10 });
        x += cols[j]![1];
      });
      doc.lineWidth(0.5).moveTo(X, y + h).lineTo(X + WIDTH, y + h).stroke('#cbd5e1');
      y += h;
    }

    // The statement: what the certificate certifies, and where the readings are.
    const many = c.items.length > 1;
    y = certificateStatement(doc,
      `This is to certify that the ${many ? 'items' : 'item'} listed above ${many ? 'were' : 'was'} pressure tested by Afrinov (Pty) Ltd at the test pressure shown and passed, as recorded on the handwritten test ${c.attempts > 1 ? 'sheets' : 'sheet'} filed with this certificate.`,
      y + 18);

    // The signatures, by hand, always in the same place at the foot; on a page of its own if the text reaches it.
    if (y + 16 > PTC_SIGN_Y) {
      doc.addPage();
      doc.font('Helvetica-Bold').fontSize(11).fillColor(INK).text(`${c.certificateNumber} Pressure Test Certificate (continued)`, X, 70, { width: WIDTH });
    }
    const sy = PTC_SIGN_Y;
    doc.font('Helvetica-Bold').fontSize(8).fillColor('#64748b').text('SIGNED FOR AFRINOV (PTY) LTD', X, sy, { width: WIDTH, characterSpacing: 1.1 });
    const colW = (WIDTH - 30) / 2;
    const signer = (x: number, title: string, role: string) => {
      doc.font('Helvetica-Bold').fontSize(10).fillColor(INK).text(title, x, sy + 15, { width: colW, lineBreak: false });
      doc.font('Helvetica').fontSize(9).fillColor('#475569').text(role, x, sy + 27, { width: colW, lineBreak: false });
      ['Name', 'Signature', 'Date'].forEach((label, k) => {
        const ly = sy + 56 + k * 22;
        doc.font('Helvetica').fontSize(8.5).fillColor('#475569').text(label, x, ly - 9, { width: 58, lineBreak: false });
        doc.lineWidth(0.8).moveTo(x + 60, ly).lineTo(x + colW, ly).stroke(INK);
      });
    };
    const roles = certificateSigners(c.certifiedAs);
    signer(X, 'Approved for release', roles.release);
    signer(X + colW + 30, 'Certified by', roles.certify);

    unframe();
    certificateFeet(doc, c.certificateNumber, 'Pressure Test Certificate');
  }, `${c.certificateNumber} Pressure Test Certificate`);
}
