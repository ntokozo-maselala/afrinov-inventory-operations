// Forms printed from the system to be signed and stamped on paper (ADR-054),
// laid out as Afrinov's own: the Certificate of Conformance
// (AFRI-02A-0000-06-05-11-COC.docx) and the Dimensional Inspection Report
// (internal: detail drawing; external: GA drawing), pre-filled with what the
// system knows and the measured sizes, disposition and signatures left blank.
import PDFDocument from 'pdfkit';
import { AFRINOV_LOGO_PNG, AFRINOV_LOGO_RATIO } from './afrinov-logo.js';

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
}

/** The Certificate of Conformance, to be signed by Afrinov's Quality Representative and stamped. */
export function printCoc(c: CocForm): Promise<Buffer> {
  return draw((doc) => {
    // Text that runs on keeps clear of the footer, on this page and any after it.
    const clearFooter = () => { doc.page.margins.bottom = M + 36; };
    clearFooter();
    doc.on('pageAdded', clearFooter);
    logo(doc, M, M, 70);
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(20).text('CERTIFICATE OF CONFORMANCE', M, 170, { width: FULL, align: 'center' });
    let y = pairs(doc, M, 220, [190, FULL - 190], [
      ['Order Number', c.orderNumber ?? ''],
      ['Certificate Number', c.certificateNumber],
      ['Item Description', (c.itemDescription ?? '').toUpperCase()],
      ['Delivery Address', c.deliveryAddress ?? ''],
      ['Drawing Number', c.drawingNumber ?? ''],
      ['Quantity', c.quantity ?? ''],
      ['Afrinov Pty Ltd Quality Representative', c.qualityRepresentative ?? ''],
    ], 11);
    y += 36;
    doc.font('Helvetica').fontSize(11).fillColor(INK).text(c.statement, M, y, { width: FULL });
    y = doc.y + 90;
    // Long fields push the signature down: it goes over to a page of its own rather than off the foot of this one.
    if (y + 40 > H - M - 30) {
      doc.addPage();
      doc.font('Helvetica-Bold').fontSize(11).fillColor(INK).text(`${c.certificateNumber} Certificate of Conformance (continued)`, M, M, { width: FULL });
      y = M + 110;
    }
    doc.lineWidth(0.6).moveTo(M, y).lineTo(M + 260, y).stroke(INK).moveTo(M + 330, y).lineTo(M + FULL, y).stroke(INK);
    doc.fontSize(10).text('Afrinov (Pty) Ltd Quality Representative', M, y + 6, { width: 260 }).text('Date', M + 330, y + 6, { width: FULL - 330 });
    doc.off('pageAdded', clearFooter);
    const pages = doc.bufferedPageRange();
    for (let i = 0; i < pages.count; i++) {
      doc.switchToPage(pages.start + i);
      doc.page.margins.bottom = 0;
      doc.font('Helvetica-Bold').fontSize(9).fillColor(INK).text('Afrinov (Pty) Ltd', M, H - M - 24, { lineBreak: false });
      doc.font('Helvetica').text('Certificate of Conformance', M, H - M - 12, { lineBreak: false });
      if (pages.count > 1) { const p = `Page ${i + 1} of ${pages.count}`; doc.text(p, M + FULL - doc.widthOfString(p), H - M - 12, { lineBreak: false }); }
    }
  }, `${c.certificateNumber} Certificate of Conformance`);
}

export interface InspectionFeature { feature: string; nominal: string; tolerance: string; instrument: string; instrumentId: string }
/** A part, and once the report is closed its disposition as written on the signed sheet (ADR-059). */
export interface InspectionPart { partNo: string; name: string; features: InspectionFeature[]; disposition?: 'ACCEPTED' | 'REJECTED'; ncrRef?: string | null }
export interface InspectionForm {
  documentNumber: string; revision: string; projectNumber: string; date: string; variant: 'INTERNAL' | 'EXTERNAL';
  drawingNumber: string; description: string; qualityEngineer: string; parts: InspectionPart[];
}

const letter = (n: number) => String.fromCharCode(65 + n);
/** 2026-09-29 as the paper writes it, 29/09/2026. */
const paperDate = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : d);

/**
 * The Dimensional Inspection Report sheet: what to measure on each part, the measured size, disposition and signatures
 * left to fill in. Rows left blank in the system print blank, for the floor to add a dimension by hand (ADR-059); the
 * rows are as tall as the paper's, to write in, and the footer carries the number and "Page 1 of 1".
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
      drow([part.partNo, 'ACCEPT / REJECT', 'NCR Ref:', '', ''], false);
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
      for (const who of ['Created by', 'Reviewed by', 'Approved by']) srow([who, '', '', ''], false);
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

export interface ConcessionForm {
  number: string; customer: string; supplier: string; orderNumber: string | null; drawingNumber: string | null; description: string;
  changes: string[]; deviation: string; reason: string; effect: string; affects: string[]; requester: string | null;
}

/**
 * The Concession Request, FORM-AFRI-QAS-003 Rev 0 (ADR-058), filled in from the record: the kinds of change and what it
 * affects ticked, the deviation and its reason written in; the approvals by Afrinov (Quality) and (Engineering), two
 * Quality Engineers, the requester's if any, and a rejection's reasons, left to sign by hand.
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
    const approval = (title: string, name: string) => {
      const c1 = 130;
      const cw = (W - c1) / 3;
      line(30, (yy) => {
        label(title, X + 4, yy + 4, c1 - 8);
        for (let i = 0; i < 3; i++) doc.lineWidth(0.6).moveTo(X + c1 + i * cw, yy).lineTo(X + c1 + i * cw, yy + 30).stroke(INK);
        if (name) value(name, X + c1 + 6, yy + 10, cw - 12, 14, title.replace(/\s+/g, ' '));
      });
      line(16, (yy) => {
        for (let i = 0; i < 3; i++) doc.lineWidth(0.6).moveTo(X + c1 + i * cw, yy).lineTo(X + c1 + i * cw, yy + 16).stroke(INK);
        ['Name (Print)', 'Signature', 'Date'].forEach((t, i) => label(t, X + c1 + i * cw + 6, yy + 4, cw - 10));
      });
    };
    approval('Approved by Afrinov\n(Quality)', '');
    approval('Approved by Afrinov\n(Engineering)', '');
    approval('Approved by REQUESTER (if\napplicable)', c.requester ?? '');
    line(16, (yy) => label('Rejected', X + 4, yy + 4, W - 8));
    line(16, (yy) => label('(Give Reasons)', X + 4, yy + 4, W - 8));
    line(22, () => undefined);
    approval('Afrinov', '');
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
