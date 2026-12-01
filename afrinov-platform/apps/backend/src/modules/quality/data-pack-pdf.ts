// The data pack as one PDF (ADR-052), in the order the paper pack was put
// together: a cover, the index behind its divider, the Quality Control Plan as
// signed on paper (ADR-056), then each section that applies behind its divider
// page (the faded Afrinov mark behind the title, as the paper pack), with the forms
// filled in the system drawn from their fields and the documents' files as
// they were filed. pdfkit draws the pages the system makes; pdf-lib copies in
// the uploaded PDFs and images and numbers every page. A file that can't be
// read is replaced by a page saying so, and named in `problems`.
import PDFDocument from 'pdfkit';
import { PDFDocument as PdfLibDocument, StandardFonts, rgb } from 'pdf-lib';
import { logo } from './forms-pdf.js';

const A4 = { w: 595.28, h: 841.89 };
const M = 48;
const INK = '#0f172a';
const MUTED = '#64748b';
const RULE = '#cbd5e1';

export interface PackFile { fileName: string; contentType: string; data: Buffer; signedCopy?: boolean }
export interface PackRecord {
  number: string; kind: string; title: string; status: string; section: string | null; documentRevision: string | null;
  fields: Record<string, unknown>; raisedBy: string; raisedAt: string;
  approvals: Array<{ label: string; name: string; at: string }>; files: PackFile[];
  /** Its files are the form itself (a COC or inspection report, printed or signed): no page of fields is drawn. */
  replaceForm?: boolean;
}
export interface PackInput {
  packNumber: string; version: number; generatedAt: Date; generatedBy: string;
  project: { number: string; name: string | null; client: string | null };
  plan: {
    number: string; revision: number; item: string; quantity: string | null; clientOrderNumber: string | null;
    drawingNumber: string | null; drawingRevision: string | null;
    /** The plan's page: its signed scan (signed), else the plan as printed for signing. */
    page: PackFile; signed: boolean;
  };
  /** The index the pack follows: its signed scan, or none yet (a page saying so is drawn instead). */
  index: { number: string; revision: number; signedCopy: PackFile | null };
  /** The index's items, in order; INDEX and QCP are drawn by the system. */
  sections: Array<{ key: string; label: string; fixed?: string | null; applicable: boolean; records: PackRecord[] }>;
}

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-ZA', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Africa/Johannesburg' }) : '');

/** Draws pages with pdfkit and returns them as a PDF. */
function draw(body: (doc: PDFKit.PDFDocument) => void, layout: 'portrait' | 'landscape' = 'portrait'): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', layout, margin: M, autoFirstPage: true });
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

/**
 * The Afrinov mark, faded, as the paper pack's cover and dividers carry it: the green
 * leaf and the crimson flame split by the midrib, with the flame's light stripes.
 * Drawn from apps/frontend/src/assets/icon/afrinov-mark.svg (a 64-unit box, the mark
 * centred on (32, 30.5)), `height` points tall, centred on (cx, cy).
 */
function watermark(doc: PDFKit.PDFDocument, cx: number, cy: number, height: number) {
  const k = height / 55;
  doc.save();
  doc.translate(cx - 32 * k, cy - 30.5 * k).scale(k);
  doc.fillOpacity(0.32);
  doc.path('M32 24A17 17 0 0 0 32 58Z').fill('#21BB00');
  doc.path('M32 3C34 14 49 25 49 41A17 17 0 0 1 32 58Z').fill('#B60012');
  doc.fillOpacity(1).strokeOpacity(1).strokeColor('#FFFFFF');
  for (let y = 8; y < 58; y += 1.6) doc.moveTo(32.5, y).lineTo(50, y).lineWidth(0.22).stroke();
  doc.lineCap('round');
  doc.moveTo(32, 0).lineTo(32, 61).lineWidth(2).stroke();
  doc.path('M24.6 31.5C21.4 40 23.6 50 31 57').lineWidth(2.2).stroke();
  doc.path('M32 49L40.5 40.5M32 41.5L38.2 35.3').lineWidth(2).stroke();
  doc.restore();
}

/** The paper pack's foot of page: "Afrinov (Pty) Ltd" on a rule, the small logo at its end. */
function foot(doc: PDFKit.PDFDocument) {
  doc.page.margins.bottom = 0; // drawn below the margin without starting a page
  const y = A4.h - 60;
  doc.moveTo(M, y).lineTo(A4.w - M - 34, y).lineWidth(0.8).strokeColor('#1e3a8a').stroke();
  doc.fillColor(INK).font('Helvetica').fontSize(8).text('Afrinov (Pty) Ltd', M, y - 11, { lineBreak: false });
  logo(doc, A4.w - M - 26, y - 18, 22);
}

function cover(doc: PDFKit.PDFDocument, p: PackInput) {
  doc.page.margins.bottom = 0;
  watermark(doc, A4.w / 2, 470, 420);
  logo(doc, A4.w / 2 - 66, 90, 120);
  const w = A4.w - 2 * M;
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(15).text('QUALITY MANAGEMENT SYSTEM', M, 250, { align: 'center', width: w, underline: true });
  doc.font('Times-Bold').fontSize(30).text('DATA PACK', M, 330, { align: 'center', width: w });
  doc.font('Times-Bold').fontSize(11).text('ITEM DESCRIPTION', M, 450, { align: 'center', width: w });
  doc.font('Times-Roman').fontSize(p.plan.item.length > 60 ? (p.plan.item.length > 140 ? 14 : 20) : 30).text(p.plan.item.toUpperCase(), M + 20, 468, { align: 'center', width: w - 40 });
  doc.fontSize(20).text(`(${p.project.number})`, { align: 'center', width: w - 40 });
  const address = ['Afrinov (Pty) Ltd', 'Unit 9 & 11,', '546 Constantia Office Park,', '16th Road, Randjespark,', 'Midrand, 1685, South Africa', 'www.afrinov.co.za', 'Tel 011 077 8670'];
  address.forEach((l, i) => doc.fillColor(INK).font('Helvetica').fontSize(7.5).text(l, M + 10, 700 + i * 10, { lineBreak: false }));
  // What the paper cover leaves out, kept small: which pack and version this is.
  const ref = [`${p.packNumber} | version ${p.version}`, `Generated ${day(p.generatedAt.toISOString())} by ${p.generatedBy}`];
  ref.forEach((l, i) => {
    doc.fillColor(MUTED).font('Helvetica').fontSize(7.5);
    doc.text(l, A4.w - M - 10 - doc.widthOfString(l), 760 + i * 10, { lineBreak: false });
  });
}

/** The index page when no signed copy is uploaded yet: the items with Applicable, marked as not signed. */
function index(doc: PDFKit.PDFDocument, p: PackInput) {
  doc.fillColor(MUTED).font('Helvetica').fontSize(9).text('QUALITY MANAGEMENT SYSTEM | Project Data Pack Index (Manufacturing)', M, M);
  doc.moveDown(0.5).fillColor(INK).font('Helvetica-Bold').fontSize(16).text('Index');
  doc.font('Helvetica-Bold').fontSize(10).fillColor('#b91c1c').text(`${p.index.number} Rev ${p.index.revision}: not yet signed. This page is replaced by the signed index once it is uploaded.`);
  const head: Array<[string, string]> = [['Project', p.project.number], ['Project description', p.plan.item], ['Purchase order number', p.plan.clientOrderNumber ?? ''], ['Supplier', 'Afrinov (Pty) Ltd']];
  doc.moveDown(0.5);
  for (const [k, v] of head) doc.font('Helvetica').fontSize(10).fillColor(MUTED).text(`${k}: `, { continued: true }).fillColor(INK).text(v || '—');
  doc.moveDown();
  const x = [M, M + 40, M + 380];
  let y = doc.y;
  doc.font('Helvetica-Bold').fontSize(10).fillColor(INK);
  doc.text('Item no', x[0]!, y).text('Description', x[1]!, y).text('Applicable', x[2]!, y);
  y += 16;
  doc.moveTo(M, y - 4).lineTo(A4.w - M, y - 4).strokeColor(RULE).stroke();
  p.sections.forEach((s, i) => {
    // A long item name wraps: the row is as tall as it needs.
    doc.font('Helvetica').fontSize(10).fillColor(INK);
    const rowHeight = Math.max(18, doc.heightOfString(s.label, { width: 330 }) + 4);
    if (y + rowHeight > A4.h - M) { doc.addPage(); y = M; }
    doc.text(`${i + 1}.`, x[0]!, y).text(s.label, x[1]!, y, { width: 330 }).text(s.applicable ? 'Applicable' : 'Not applicable', x[2]!, y);
    y += rowHeight;
  });
}

/** A section's divider: its title over the faded mark, as the paper pack. */
function divider(doc: PDFKit.PDFDocument, title: string) {
  watermark(doc, A4.w / 2, 430, 440);
  doc.font('Helvetica-Bold').fontSize(20);
  const h = doc.heightOfString(title, { width: A4.w - 2 * M - 80 });
  doc.fillColor('#334155').text(title, M + 40, 420 - h / 2, { align: 'center', width: A4.w - 2 * M - 80 });
  foot(doc);
}

const KIND_TITLE: Record<string, string> = {
  NCR: 'NON-CONFORMANCE REPORT | FORM-NCR-001', CONCESSION: 'CONCESSION REQUEST | FORM-AFRI-QAS-003',
  TECHNICAL_QUERY: 'FABRICATION TECHNICAL QUERY | FORM-AFRI-PRJ-009', COC: 'CERTIFICATE OF CONFORMANCE',
};
const LABEL: Record<string, string> = {
  reportType: 'Type of report', sources: 'Source', description: 'Description of non-conformity', orderNumber: 'Order number', responsiblePerson: 'Responsible person',
  estimatedCost: 'Estimated cost', documentReference: 'Document reference', changes: 'Change', deviation: 'Deviation submitted for approval', reason: 'Reason for deviation',
  effect: 'Effect on delivery, completion, cost', affects: 'Will the deviation affect', drawingNumber: 'Drawing number', requester: 'Requester', query: 'Query from fabricator',
  proposedSolution: 'Proposed solution', addressedTo: 'Addressed to', areaAffected: 'Area affected', documentsAffected: 'Documents / drawings affected',
  actionRequired: 'Action required', responseRequestedBy: 'Response requested by', response: 'Technical query response', closedOn: 'Close-out date',
  itemDescription: 'Item description', deliveryAddress: 'Delivery address', quantity: 'Quantity', statement: 'Statement',
};

function valueText(v: unknown): string {
  if (v === null || v === undefined || v === '') return '';
  if (Array.isArray(v)) return v.map((x) => String(x).charAt(0) + String(x).slice(1).toLowerCase().replace(/_/g, ' ')).join(', ');
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if ('action' in o) return [`Action: ${o.action ?? ''}`, o.byWho ? `By: ${o.byWho}` : '', o.byWhen ? `By when: ${o.byWhen}` : '', o.completedOn ? `Completed: ${o.completedOn}` : ''].filter(Boolean).join('\n');
    if ('effective' in o) return `Action effective: ${o.effective ? 'Yes' : 'No'}\nOriginator satisfied: ${o.satisfied ? 'Yes' : 'No'}${o.comments ? `\n${o.comments}` : ''}`;
    return JSON.stringify(o);
  }
  if (v === 'NON_CONFORMANCE') return 'Non-conformance';
  if (v === 'CUSTOMER_COMPLAINT') return 'Customer complaint';
  return String(v);
}

/** A form filled in the system, drawn from its fields. */
function form(doc: PDFKit.PDFDocument, r: PackRecord, p: PackInput) {
  doc.fillColor(MUTED).font('Helvetica').fontSize(9).text('Afrinov (Pty) Ltd', M, M);
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(14).text(KIND_TITLE[r.kind] ?? r.kind, M, M + 14);
  doc.font('Helvetica').fontSize(10).fillColor(INK).text(`${r.number} | ${r.title}`, M, M + 34);
  doc.fillColor(MUTED).fontSize(9).text(`Customer: ${p.project.client ?? '—'} | Project ${p.project.number} | Status: ${r.status.toLowerCase()}`, M, M + 50);
  let y = M + 76;
  const rows = Object.entries(r.fields).map(([k, v]) => [LABEL[k] ?? (k === 'correction' ? 'Corrective / preventive action' : k === 'closing' ? 'Closing' : k), valueText(v)] as const).filter(([, v]) => v);
  rows.push(['Raised', `${r.raisedBy}, ${day(r.raisedAt)}`]);
  for (const a of r.approvals) rows.push([a.label, `${a.name}, ${day(a.at)}`]);
  for (const [k, v] of rows) {
    const h = Math.max(doc.heightOfString(v, { width: A4.w - 2 * M - 170 }), 12) + 8;
    if (y + h > A4.h - M) { doc.addPage(); y = M; }
    doc.fillColor(MUTED).font('Helvetica').fontSize(9).text(k, M, y, { width: 160 });
    doc.fillColor(INK).text(v, M + 170, y, { width: A4.w - 2 * M - 170 });
    doc.moveTo(M, y + h - 4).lineTo(A4.w - M, y + h - 4).strokeColor(RULE).lineWidth(0.5).stroke();
    y += h;
  }
}

function missing(doc: PDFKit.PDFDocument, r: PackRecord, why: string) {
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(14).text(`${r.number} | ${r.title}`, M, A4.h / 2 - 40, { align: 'center', width: A4.w - 2 * M });
  doc.font('Helvetica').fontSize(11).fillColor(MUTED).text(why, { align: 'center', width: A4.w - 2 * M });
}

/** Builds the pack. */
export async function buildDataPackPdf(p: PackInput): Promise<{ pdf: Buffer; pageCount: number; problems: string[] }> {
  const out = await PdfLibDocument.create();
  out.setTitle(`${p.packNumber} Data Pack, version ${p.version}`);
  out.setAuthor('Afrinov (Pty) Ltd');
  out.setCreationDate(p.generatedAt);
  const problems: string[] = [];

  const append = async (bytes: Buffer | Uint8Array) => {
    const src = await PdfLibDocument.load(bytes, { ignoreEncryption: true });
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach((pg) => out.addPage(pg));
  };

  /** A filed PDF's pages, or an image on a page of its own. */
  const appendFile = async (f: PackFile) => {
    if (f.contentType === 'application/pdf') { await append(f.data); return; }
    const img = f.contentType === 'image/png' ? await out.embedPng(f.data) : await out.embedJpg(f.data);
    const page = out.addPage([A4.w, A4.h]);
    const scale = Math.min((A4.w - 2 * M) / img.width, (A4.h - 2 * M - 20) / img.height, 1);
    const w = img.width * scale;
    const h = img.height * scale;
    page.drawImage(img, { x: (A4.w - w) / 2, y: (A4.h - h) / 2, width: w, height: h });
  };

  await append(await draw((doc) => cover(doc, p)));
  // The index page: the signed, stamped scan, as the paper pack has it.
  await append(await draw((doc) => divider(doc, 'Index')));
  let indexDone = false;
  if (p.index.signedCopy) {
    try { await appendFile(p.index.signedCopy); indexDone = true; } catch { problems.push(`${p.index.number}: the signed index could not be read`); }
  }
  if (!indexDone) await append(await draw((doc) => index(doc, p)));
  await append(await draw((doc) => divider(doc, 'Quality Control Plan')));
  // The plan as signed on paper and stamped; until it is uploaded, as printed for signing (a gap).
  try {
    await appendFile(p.plan.page);
  } catch {
    problems.push(`${p.plan.number}: the signed plan could not be read`);
    await append(await draw((doc) => divider(doc, 'The signed plan could not be read: open it from the plan')));
  }

  for (const s of p.sections) {
    if (s.fixed || !s.applicable || s.records.length === 0) continue;
    await append(await draw((doc) => divider(doc, s.label)));
    for (const r of s.records) {
      if (r.kind !== 'DOCUMENT' && !r.replaceForm) await append(await draw((doc) => form(doc, r, p)));
      if (r.kind === 'DOCUMENT' && r.files.length === 0) {
        await append(await draw((doc) => missing(doc, r, 'No file was filed for this document.')));
        problems.push(`${r.number}: no file`);
      }
      for (const f of r.files) {
        try {
          await appendFile(f);
        } catch {
          problems.push(`${r.number}: ${f.fileName} could not be read`);
          await append(await draw((doc) => missing(doc, r, `${f.fileName} could not be read and is not included. Open it from the record.`)));
        }
      }
    }
  }

  // Every page numbered, as the paper pack's footer.
  const font = await out.embedFont(StandardFonts.Helvetica);
  const pages = out.getPages();
  pages.forEach((page, i) => {
    const { width } = page.getSize();
    const label = `${p.packNumber} Data Pack v${p.version} | Page ${i + 1} of ${pages.length}`;
    page.drawText(label, { x: width - M - font.widthOfTextAtSize(label, 7), y: 16, size: 7, font, color: rgb(0.58, 0.64, 0.72) });
  });
  const pdf = Buffer.from(await out.save());
  return { pdf, pageCount: pages.length, problems };
}
