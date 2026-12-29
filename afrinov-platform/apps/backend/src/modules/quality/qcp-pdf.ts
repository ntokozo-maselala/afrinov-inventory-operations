// The Quality Control Plan as printed (ADR-061), laid out as Afrinov's paper
// plan (AFRI-02A-1404-06-05-02-QCP): the header with the logo, the job, the
// item and the code key; each step with its check activity in columns A, B and
// C; the Operation/Event Clearance Signature columns with the initials of
// whoever cleared each step in the system; the report number and remarks; and
// at the foot each party's name, "Signed off in system" (was "Approved"), the
// date of their last clearance and their telephone, and a line that it was
// signed off in the system. The same page is the plan in the data pack. Printed
// with its clearances from the system, its heading says so ("System generated ·
// signed in the Afrinov OMS"), so it is never taken for the plan signed by hand;
// the blank print to sign by hand (ADR-085) carries the plain heading.
import PDFDocument from 'pdfkit';
import { logo } from './forms-pdf.js';
import { qcpNo } from './qcp-template.js';
import { saDayOf } from '../../shared/dates.js';

const W = 841.89;
const H = 595.28;
const M = 24;
const FULL = W - 2 * M;
const INK = '#0f172a';
const LINE = '#334155';
const ROW = 12;

export interface QcpPrintStep {
  number: string; description: string; verificationDocument: string | null; dataBook: boolean;
  workshopCheck: string | null; qualityCheck: string | null; clientCheck: string | null; remarks: string | null;
  /** The initials of whoever cleared each column in the system (ADR-061). */
  initials?: Partial<Record<'A' | 'B' | 'C', string>>;
  /** Each signer's own remark (ADR-066), printed under the step's remarks. */
  signOffRemarks?: Array<{ party: 'A' | 'B' | 'C'; initials: string; remark: string }>;
}

/** Who signed for a party: their names, telephones, and when they last cleared a step. */
export interface QcpSigners { names: string[]; phones: string[]; lastAt: Date | null }

export interface QcpPrint {
  number: string; revision: number; projectNumber: string; client: string | null; clientOrderNumber: string | null;
  item: string; quantity: string | null; drawingNumber: string | null; drawingRevision: string | null;
  stages: Array<{ stageNo: number; name: string; steps: QcpPrintStep[] }>;
  signers?: Partial<Record<'A' | 'B' | 'C', QcpSigners>>;
  /** Printed with its clearances from the system: marked as such under the heading. Not on the blank print to sign by hand (ADR-085). */
  systemGenerated?: boolean;
}

/** The line under the heading of a plan printed with its clearances from the system, once anything is signed there. */
export const SYSTEM_GENERATED = 'System generated · signed in the Afrinov OMS';
/** The same line before any step is signed: it is signed in the system, not yet. */
export const SYSTEM_GENERATED_UNSIGNED = 'System generated · to be signed in the Afrinov OMS';

/** Whether any party has cleared a step in the system. */
const signedAny = (p: Pick<QcpPrint, 'signers'>) => (['A', 'B', 'C'] as const).some((k) => p.signers?.[k]?.names.length);

/** 2026-11-28 as the paper writes it, 28/11/2026, in South African time. */
const paperDate = (d: Date) => { const day = saDayOf(d); return `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`; };

// The step table's columns, as the paper plan has them.
const COLS = [
  { k: 'no', w: 26 }, { k: 'description', w: 190 }, { k: 'verification', w: 120 }, { k: 'dataBook', w: 34 },
  { k: 'checkA', w: 26 }, { k: 'checkB', w: 26 }, { k: 'checkC', w: 26 },
  { k: 'signA', w: 46 }, { k: 'signB', w: 46 }, { k: 'signC', w: 46 },
  { k: 'report', w: 70 }, { k: 'remarks', w: FULL - 656 },
] as const;
const X = COLS.reduce<number[]>((xs, c, i) => [...xs, i === 0 ? M : xs[i - 1]! + COLS[i - 1]!.w], []);

/** The Remarks cell: the step's own remarks, then each signer's, as "A (PM): …" (ADR-066). */
export const remarksOf = (s: Pick<QcpPrintStep, 'remarks' | 'signOffRemarks'>) =>
  [s.remarks ?? '', ...(s.signOffRemarks ?? []).map((r) => `${r.party} (${r.initials}): ${r.remark}`)].filter(Boolean).join('\n');

export function printQcp(p: QcpPrint): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: M, bufferPages: true, info: { Title: `${p.number} Rev ${p.revision}`, Author: 'Afrinov (Pty) Ltd' } });
      const chunks: Buffer[] = [];
      doc.on('data', (c) => chunks.push(c as Buffer));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      /** A boxed cell, its text from the top left (or centred), `size` points. */
      const cell = (x: number, y: number, w: number, h: number, text: string, o: { bold?: boolean; size?: number; align?: 'left' | 'center' } = {}) => {
        doc.lineWidth(0.6).rect(x, y, w, h).stroke(LINE);
        if (!text) return;
        const size = o.size ?? 7;
        doc.font(o.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(INK);
        const th = doc.heightOfString(text, { width: w - 6 });
        // Kept inside its box: a header line too long for it is cut short.
        doc.text(text, x + 3, y + Math.max((h - th) / 2, 2), { width: w - 6, height: h - 2, ellipsis: true, align: o.align ?? 'left' });
      };
      const pageCells: Array<{ page: number; x: number; y: number; w: number }> = [];

      /** The header block on every page: the logo, the plan's title and job, and the code key. */
      const header = () => {
        const y = M;
        const lw = 170;
        const mw = 330;
        const rw = FULL - lw - mw;
        doc.lineWidth(0.6).rect(M, y, lw, ROW * 7).stroke(LINE);
        logo(doc, M + 34, y + 12, 60);
        const mx = M + lw;
        if (p.systemGenerated) {
          // The heading, and under it, in a darker shade of the logo's green so the small italic stays legible, that the
          // plan was generated and is signed in the system ("to be signed" while no step is).
          doc.lineWidth(0.6).rect(mx, y, mw, ROW * 3).stroke(LINE);
          doc.font('Helvetica-Bold').fontSize(11).fillColor(INK).text('QUALITY CONTROL PLAN', mx + 3, y + 7, { width: mw - 6, align: 'center', lineBreak: false });
          doc.font('Helvetica-Oblique').fontSize(7.5).fillColor('#178a00').text(signedAny(p) ? SYSTEM_GENERATED : SYSTEM_GENERATED_UNSIGNED, mx + 3, y + 22, { width: mw - 6, align: 'center', lineBreak: false });
          doc.fillColor(INK);
        } else {
          cell(mx, y, mw, ROW * 3, 'QUALITY CONTROL PLAN', { bold: true, size: 11, align: 'center' });
        }
        cell(mx, y + ROW * 3, mw, ROW, 'SUPPLIER: AFRINOV (PTY) LTD', { bold: true });
        cell(mx, y + ROW * 4, 110, ROW, 'ITEM/EQUIPMENT/SERVICE:', { bold: true });
        cell(mx + 110, y + ROW * 4, mw - 170, ROW, p.item);
        cell(mx + mw - 60, y + ROW * 4, 60, ROW, `QTY: ${p.quantity ?? ''}`, { bold: true });
        cell(mx, y + ROW * 5, mw / 2, ROW, 'A – Afrinov Workshop', { bold: true });
        cell(mx + mw / 2, y + ROW * 5, mw / 2, ROW, `Drawing No. ${p.drawingNumber ?? ''}${p.drawingRevision ? ` Rev ${p.drawingRevision}` : ''}`);
        cell(mx, y + ROW * 6, mw / 2, ROW, 'B – Afrinov Quality Engineer', { bold: true });
        cell(mx + mw / 2, y + ROW * 6, mw / 2, ROW, 'C – Client', { bold: true });
        const rx = mx + mw;
        const half = rw / 2;
        cell(rx, y, half, ROW, `${p.number}-QCP Rev ${p.revision}`, { bold: true });
        cell(rx + half, y, half, ROW, `JOB NUMBER - ${p.projectNumber}`, { bold: true });
        cell(rx, y + ROW, half, ROW, 'QCP No:', { bold: true });
        cell(rx + half, y + ROW, half, ROW, qcpNo(p.projectNumber), { align: 'center' });
        cell(rx, y + ROW * 2, rw, ROW, `Client Order no. PR no: ${p.clientOrderNumber ?? ''}`, { bold: true });
        cell(rx, y + ROW * 3, rw, ROW, '');
        pageCells.push({ page: doc.bufferedPageRange().start + doc.bufferedPageRange().count - 1, x: rx, y: y + ROW * 3, w: rw });
        const key: Array<[string, string]> = [['C = Certificate', 'R = Review'], ['H = Hold', 'V = Verify'], ['W = Witness', 'S = Surveillance']];
        key.forEach(([a, b], i) => {
          cell(rx, y + ROW * (4 + i), half, ROW, a, { bold: true });
          cell(rx + half, y + ROW * (4 + i), half, ROW, b, { bold: true });
        });
        return y + ROW * 7 + 6;
      };

      /** The table's two heading rows. */
      const tableHead = (y: number) => {
        // The top row is tall enough for the clearance heading on two lines.
        const top = 18;
        const h2 = top + ROW;
        cell(X[0]!, y, COLS[0].w, h2, 'No', { bold: true, align: 'center' });
        cell(X[1]!, y, COLS[1].w, h2, 'DESCRIPTION', { bold: true, align: 'center' });
        cell(X[2]!, y, COLS[2].w, h2, 'VERIFICATION DOCUMENT', { bold: true, align: 'center' });
        cell(X[3]!, y, COLS[3].w, h2, 'DATA BOOK', { bold: true, align: 'center', size: 6.5 });
        cell(X[4]!, y, 78, top, 'CHECK ACTIVITY', { bold: true, align: 'center', size: 6.5 });
        cell(X[7]!, y, 138, top, 'OPERATION / EVENT CLEARANCE SIGNATURE', { bold: true, align: 'center', size: 6.5 });
        ['A', 'B', 'C', 'A', 'B', 'C'].forEach((l, i) => cell(X[4 + i]!, y + top, COLS[4 + i]!.w, ROW, l, { bold: true, align: 'center' }));
        cell(X[10]!, y, COLS[10].w, h2, 'REPORT NUMBER', { bold: true, align: 'center' });
        cell(X[11]!, y, COLS[11].w, h2, 'REMARKS', { bold: true, align: 'center' });
        return y + h2;
      };

      const bottom = H - M - 4;
      const newPage = () => { doc.addPage({ size: 'A4', layout: 'landscape', margin: M }); return tableHead(header()); };
      let y = tableHead(header());

      const row = (cells: string[], o: { bold?: boolean } = {}) => {
        doc.font(o.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(6.5);
        // As tall as the paper plan's rows, so a plan of about thirty steps fits on one page.
        const h = Math.max(11, ...cells.map((c, i) => (c ? doc.heightOfString(c, { width: COLS[i]!.w - 6 }) + 3 : 0)));
        if (y + h > bottom) y = newPage();
        cells.forEach((c, i) => cell(X[i]!, y, COLS[i]!.w, h, c, { size: 6.5, bold: o.bold && i < 2, align: i === 1 || i === 2 || i === 11 ? 'left' : 'center' }));
        y += h;
      };

      for (const stage of p.stages) {
        row([String(stage.stageNo), stage.name, '', '', '', '', '', '', '', '', '', ''], { bold: true });
        for (const s of stage.steps) {
          const i = s.initials ?? {};
          row([s.number, s.description, s.verificationDocument ?? '', s.dataBook ? 'X' : '', s.workshopCheck ?? '', s.qualityCheck ?? '', s.clientCheck ?? '', i.A ?? '', i.B ?? '', i.C ?? '', '', remarksOf(s)]);
        }
      }

      // Who signed for each party, from the system: their names, "Signed off in system", the date of their last clearance and telephones.
      const sw = [26, 190, 160, 170, 110, FULL - 656];
      const sx = sw.reduce<number[]>((xs, _w, i) => [...xs, i === 0 ? M : xs[i - 1]! + sw[i - 1]!], []);
      const signed = (party: 'A' | 'B' | 'C', name: string): string[] => {
        const who = p.signers?.[party];
        const names = who?.names.join(', ') ?? '';
        const shown = party === 'C' && p.client ? (names ? `${names}, ${p.client}` : p.client) : names;
        return [party, name, shown, who?.names.length ? 'Signed off in system' : '', who?.lastAt ? paperDate(who.lastAt) : '', who?.phones.join(', ') ?? ''];
      };
      const signRows: string[][] = [
        ['', '', 'NAME', 'SIGNATURE', 'DATE', 'TELEPHONE'],
        signed('A', 'AFRINOV WORKSHOP'),
        signed('B', 'AFRINOV QUALITY ENGINEER'),
        signed('C', 'CLIENT'),
      ];
      const anySigned = signedAny(p);
      // A row grows to show every signer and telephone, never cutting a name short.
      doc.font('Helvetica').fontSize(7);
      const heights = signRows.map((r) => Math.max(15, ...r.map((c, j) => (c ? doc.heightOfString(c, { width: sw[j]! - 6 }) + 6 : 0))));
      if (y + 6 + heights.reduce((a, b) => a + b, 0) > bottom) { doc.addPage({ size: 'A4', layout: 'landscape', margin: M }); y = header(); }
      y += 6;
      signRows.forEach((r, i) => {
        r.forEach((c, j) => cell(sx[j]!, y, sw[j]!, heights[i]!, c, { bold: i === 0 || j < 2, align: i === 0 || j === 0 ? 'center' : 'left' }));
        y += heights[i]!;
      });
      // As on the data pack index (ADR-071): it was signed off in the system, in place of signatures and a stamp.
      // Only where it fits: it never takes the signatures onto a page of their own.
      if (anySigned && y + 4 + 8 <= H - M) {
        doc.font('Helvetica').fontSize(7).fillColor('#475569')
          .text('Signed off in the Afrinov Operations Management System: each step cleared by the party of its column. This print stands in for the signed and stamped paper.', M, y + 4, { lineBreak: false });
      }

      // "Page x of y" in each header, once the pages are known.
      const total = doc.bufferedPageRange().count;
      for (const c of pageCells) {
        doc.switchToPage(c.page);
        doc.font('Helvetica-Bold').fontSize(7).fillColor(INK).text(`Page ${c.page + 1} of ${total}`, c.x + 3, c.y + 4, { width: c.w - 6, lineBreak: false });
      }
      doc.end();
    } catch (err) {
      reject(err as Error);
    }
  });
}
