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
import { logo, watermark } from './forms-pdf.js';
import { drawIndexPage, type IndexPageInput } from './index-pdf.js';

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
  /** Its first file is the form itself (its signed copy, or as printed when signed on screen), any others follow: no page of fields is drawn. */
  replaceForm?: boolean;
}
export interface PackInput {
  packNumber: string; version: number; generatedAt: Date; generatedBy: string;
  project: { number: string; name: string | null; client: string | null };
  plan: {
    number: string; revision: number; item: string; quantity: string | null; clientOrderNumber: string | null;
    drawingNumber: string | null; drawingRevision: string | null;
    /** The plan's page: the system's plan as printed, with its clearances (`signed` once every one is given, or once a scan of it signed by hand is uploaded, clearances still to give or not). */
    page: PackFile; signed: boolean;
    /** ADR-084: the scan of the plan signed by hand, after the system's plan. */
    signedByHand?: PackFile | null;
  };
  /**
   * The index the pack follows: its scan when signed on paper; otherwise drawn as the form, with the sign-offs given in
   * the system so far (ADR-071), what is filed under each item and the page it starts on.
   */
  index: { number: string; revision: number; signedCopy: PackFile | null; approvals?: IndexPageInput['approvals'] };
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

/** The index page: the form, as printed on its own, with Filed and Page (index-pdf.ts). */
function index(doc: PDFKit.PDFDocument, p: PackInput, pages: Map<string, number> | null) {
  drawIndexPage(doc, {
    number: p.index.number, revision: p.index.revision, projectNumber: p.project.number, description: p.plan.item, orderNumber: p.plan.clientOrderNumber,
    approvals: p.index.approvals, pack: { number: p.packNumber, version: p.version },
    rows: p.sections.map((s) => ({
      name: s.label, applicable: s.applicable,
      // The index and the plan are a document each; an item that doesn't apply has nothing filed.
      filed: s.fixed ? 1 : s.applicable ? s.records.length : null,
      page: pages?.get(s.key) ?? null,
    })),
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
  // The Afrinov logo at the top right, as on Afrinov's other forms; the heading keeps clear of it.
  const LOGO_H = 46;
  logo(doc, A4.w - M - LOGO_H * 1.12, M - 8, LOGO_H);
  const headW = A4.w - 2 * M - LOGO_H * 1.12 - 14;
  doc.fillColor(MUTED).font('Helvetica').fontSize(9).text('Afrinov (Pty) Ltd', M, M, { width: headW });
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(14).text(KIND_TITLE[r.kind] ?? r.kind, M, M + 14, { width: headW });
  doc.font('Helvetica').fontSize(10).fillColor(INK).text(`${r.number} | ${r.title}`, M, M + 34, { width: headW, height: 14, ellipsis: true });
  doc.fillColor(MUTED).fontSize(9).text(`Customer: ${p.project.client ?? '—'} | Project ${p.project.number} | Status: ${r.status.toLowerCase()}`, M, M + 50, { width: headW, height: 12, ellipsis: true });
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

  const appendTo = async (doc: PdfLibDocument, bytes: Buffer | Uint8Array) => {
    const src = await PdfLibDocument.load(bytes, { ignoreEncryption: true });
    const pages = await doc.copyPages(src, src.getPageIndices());
    pages.forEach((pg) => doc.addPage(pg));
  };

  /** A filed PDF's pages, or an image on a page of its own. */
  const appendFileTo = async (doc: PdfLibDocument, f: PackFile) => {
    if (f.contentType === 'application/pdf') { await appendTo(doc, f.data); return; }
    const img = f.contentType === 'image/png' ? await doc.embedPng(f.data) : await doc.embedJpg(f.data);
    const page = doc.addPage([A4.w, A4.h]);
    const scale = Math.min((A4.w - 2 * M) / img.width, (A4.h - 2 * M - 20) / img.height, 1);
    const w = img.width * scale;
    const h = img.height * scale;
    page.drawImage(img, { x: (A4.w - w) / 2, y: (A4.h - h) / 2, width: w, height: h });
  };

  // The pages after the index are put together first, so the index can give the page each item starts on.
  const rest = await PdfLibDocument.create();
  const starts = new Map<string, number>(); // item key -> its first page in rest, from 0
  const qcpKey = p.sections.find((s) => s.fixed === 'QCP')?.key;
  if (qcpKey) starts.set(qcpKey, rest.getPageCount());
  await appendTo(rest, await draw((doc) => divider(doc, 'Quality Control Plan')));
  // The plan as printed with its clearances (ADR-061).
  try {
    await appendFileTo(rest, p.plan.page);
  } catch {
    problems.push(`${p.plan.number}: the signed plan could not be read`);
    await appendTo(rest, await draw((doc) => divider(doc, 'The signed plan could not be read: open it from the plan')));
  }
  if (p.plan.signedByHand) {
    try {
      await appendFileTo(rest, p.plan.signedByHand);
    } catch {
      problems.push(`${p.plan.number}: the hand-signed plan could not be read`);
      await appendTo(rest, await draw((doc) => divider(doc, 'The hand-signed plan could not be read: upload it again')));
    }
  }

  for (const s of p.sections) {
    if (s.fixed || !s.applicable || s.records.length === 0) continue;
    starts.set(s.key, rest.getPageCount());
    await appendTo(rest, await draw((doc) => divider(doc, s.label)));
    for (const r of s.records) {
      if (r.kind !== 'DOCUMENT' && !r.replaceForm) await appendTo(rest, await draw((doc) => form(doc, r, p)));
      if (r.kind === 'DOCUMENT' && r.files.length === 0) {
        await appendTo(rest, await draw((doc) => missing(doc, r, 'No file was filed for this document.')));
        problems.push(`${r.number}: no file`);
      }
      for (const f of r.files) {
        try {
          await appendFileTo(rest, f);
        } catch {
          problems.push(`${r.number}: ${f.fileName} could not be read`);
          await appendTo(rest, await draw((doc) => missing(doc, r, `${f.fileName} could not be read and is not included. Open it from the record.`)));
        }
      }
    }
  }

  await appendTo(out, await draw((doc) => cover(doc, p)));
  await appendTo(out, await draw((doc) => divider(doc, 'Index')));
  // Signed on paper: the stamped scan, as the paper pack has it. Otherwise the form, drawn twice: once to count its
  // pages, then with the page each item starts on (the numbers don't change its length).
  let indexDone = false;
  if (p.index.signedCopy) {
    try { await appendFileTo(out, p.index.signedCopy); indexDone = true; } catch { problems.push(`${p.index.number}: the signed index could not be read`); }
  }
  if (!indexDone) {
    // The cover and the index's divider, as many pages as they came to; the divider is the last of them.
    const before = out.getPageCount();
    const indexKey = p.sections.find((s) => s.fixed === 'INDEX')?.key;
    const counted = await PdfLibDocument.load(await draw((doc) => index(doc, p, null)));
    const first = before + counted.getPageCount() + 1; // rest's first page, counted from 1
    const pages = new Map([...starts].map(([k, i]) => [k, first + i] as const));
    if (indexKey) pages.set(indexKey, before);
    await appendTo(out, await draw((doc) => index(doc, p, pages)));
  }
  const copied = await out.copyPages(rest, rest.getPageIndices());
  copied.forEach((pg) => out.addPage(pg));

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
