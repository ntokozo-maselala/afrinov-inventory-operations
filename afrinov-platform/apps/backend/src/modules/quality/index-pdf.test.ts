import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { pdfText } from '../../test-support/pdf-text.js';
import { buildDataPackPdf, type PackFile, type PackInput } from './data-pack-pdf.js';
import { printIndexPdf } from './index-pdf.js';
import { watermark } from './forms-pdf.js';

// The mark is drawn as it always is; the spy only counts where it goes.
vi.mock('./forms-pdf.js', async (original) => {
  const real = await original<typeof import('./forms-pdf.js')>();
  return { ...real, watermark: vi.fn(real.watermark) };
});
beforeEach(() => { vi.mocked(watermark).mockClear(); });

async function blank(pages: number) {
  const d = await PDFDocument.create();
  for (let i = 0; i < pages; i++) d.addPage([595.28, 841.89]);
  return Buffer.from(await d.save());
}
const doc = async (number: string, pages: number) => ({
  number, kind: 'DOCUMENT', title: number, status: 'FILED', section: null, documentRevision: null, fields: {}, raisedBy: 'QE', raisedAt: '2026-12-01T08:00:00Z',
  approvals: [], files: [{ fileName: `${number}.pdf`, contentType: 'application/pdf', data: await blank(pages) }],
});

/** A PDF of the given pages, each saying what it is, so its place in the pack can be read. */
async function labelled(...labels: string[]) {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  for (const l of labels) d.addPage([595.28, 841.89]).drawText(l, { x: 60, y: 760, size: 14, font });
  return Buffer.from(await d.save());
}

async function pack(approvals?: PackInput['index']['approvals'], plan: { page?: PackFile; signedByHand?: PackFile | null } = {}) {
  return buildDataPackPdf({
    packNumber: 'AFRI-02A-1402-06-05-14', version: 1, generatedAt: new Date('2026-12-08T09:00:00Z'), generatedBy: 'S. Dlamini',
    project: { number: 'AFRI-1402', name: 'Manifold', client: 'Northam Platinum' },
    plan: {
      number: 'AFRI-02A-1402-06-05-02', revision: 0, item: 'Hot Air Distribution Outlet Manifold', quantity: '1', clientOrderNumber: '5000850857',
      drawingNumber: null, drawingRevision: null, page: plan.page ?? { fileName: 'qcp.pdf', contentType: 'application/pdf', data: await blank(3) }, signed: true,
      signedByHand: plan.signedByHand ?? null,
    },
    index: { number: 'AFRI-02A-1402-06-05-01', revision: 0, signedCopy: null, approvals },
    sections: [
      { key: 'i', label: 'Index', fixed: 'INDEX', applicable: true, records: [] },
      { key: 'q', label: 'QCP – Quality Control Plan', fixed: 'QCP', applicable: true, records: [] },
      { key: 'd', label: 'Drawings', applicable: true, records: [await doc('DRG-1', 2), await doc('DRG-2', 1)] },
      { key: 'p', label: 'Dye Penetrant Test', applicable: true, records: [] },
      { key: 'c', label: 'Concession Report', applicable: false, records: [] },
      { key: 'f', label: 'Final Assembly', applicable: true, records: [await doc('FA-1', 1)] },
    ],
  });
}

// The row of the index as drawn, cell by cell: number, description, applicable, filed, page.
const row = (text: string, n: number, label: string) => {
  const lines = text.split('\n');
  const at = lines.findIndex((l, i) => l === `${n}.` && lines[i + 1] === label);
  return at < 0 ? null : lines.slice(at, at + 5);
};

describe('the index in the data pack', () => {
  it('gives what is filed under each item and the page it starts on', async () => {
    const built = await pack({ QUALITY: { name: 'S. Dlamini', date: '05/12/2026' } });
    // Cover 1, the index's divider 2, the index 3, the plan's divider 4 and its 3 pages, Drawings' divider 8 and its
    // 3 pages, Final Assembly's divider 12 and its page: 13 in all.
    expect(built.pageCount).toBe(13);
    const text = pdfText(built.pdf);
    expect(row(text, 1, 'Index')).toEqual(['1.', 'Index', 'Applicable', '1', '2']);
    expect(row(text, 2, 'QCP – Quality Control Plan')).toEqual(['2.', 'QCP – Quality Control Plan', 'Applicable', '1', '4']);
    expect(row(text, 3, 'Drawings')).toEqual(['3.', 'Drawings', 'Applicable', '2', '8']);
    // Applicable, nothing filed: 0, and no page.
    expect(row(text, 4, 'Dye Penetrant Test')).toEqual(['4.', 'Dye Penetrant Test', 'Applicable', '0', '—']);
    expect(row(text, 5, 'Concession Report')).toEqual(['5.', 'Concession Report', 'Not applicable', '—', '—']);
    expect(row(text, 6, 'Final Assembly')).toEqual(['6.', 'Final Assembly', 'Applicable', '1', '12']);
  });

  it('has the Afrinov mark behind it, centred, as the paper form has it', async () => {
    await pack({ QUALITY: { name: 'S. Dlamini', date: '05/12/2026' } });
    // The cover and each divider have theirs; the index page's is the faint one centred across the page (drawn on
    // each of the pack's two passes: one to count the pages, one with them).
    const index = vi.mocked(watermark).mock.calls.filter(([, cx, , h, o]) => cx === 595.28 / 2 && h === 560 && o === 0.2);
    expect(index).toHaveLength(2);
  });

  it('says it awaits Afrinov Quality while not signed off, and no longer that a scan replaces it', async () => {
    const text = pdfText((await pack({})).pdf);
    expect(text).toContain('Awaiting sign-off');
    expect(text).toContain('awaiting Afrinov Quality');
    expect(text).not.toContain('Afrinov Workshop');
    expect(text).not.toContain('once it is uploaded');
  });

  it('prints Afrinov Quality\'s sign-off once signed, with nothing awaited (ADR-077)', async () => {
    const text = pdfText((await pack({ QUALITY: { name: 'S. Dlamini', date: '05/12/2026' } })).pdf);
    for (const s of ['S. Dlamini', '05/12/2026', 'Signed off in system']) expect(text).toContain(s);
    expect(text).not.toContain('Awaiting sign-off');
    expect(text).not.toContain('Afrinov Workshop');
  });
});

describe('a plan signed by hand in the data pack (ADR-085)', () => {
  const systemPlan = async () => ({ fileName: 'qcp.pdf', contentType: 'application/pdf', data: await labelled('SYSTEM PLAN 1', 'SYSTEM PLAN 2', 'SYSTEM PLAN 3') });

  it('puts the scan straight after the system\'s plan, and the items after both', async () => {
    const built = await pack(undefined, { page: await systemPlan(), signedByHand: { fileName: 'scan.pdf', contentType: 'application/pdf', data: await labelled('HAND SCAN 1', 'HAND SCAN 2') } });
    // As without the scan, with its 2 pages after the plan's 3: Drawings' divider moves from 8 to 10.
    expect(built.pageCount).toBe(15);
    expect(built.problems).toEqual([]);
    const text = pdfText(built.pdf);
    for (const page of ['SYSTEM PLAN 3', 'HAND SCAN 1', 'HAND SCAN 2']) expect(text).toContain(page);
    expect(text.indexOf('SYSTEM PLAN 3')).toBeLessThan(text.indexOf('HAND SCAN 1'));
    expect(text.indexOf('HAND SCAN 1')).toBeLessThan(text.indexOf('HAND SCAN 2'));
    expect(row(text, 3, 'Drawings')).toEqual(['3.', 'Drawings', 'Applicable', '2', '10']);
  });

  it('says so, in the pack and in its problems, when the scan can\'t be read', async () => {
    const built = await pack(undefined, { page: await systemPlan(), signedByHand: { fileName: 'scan.pdf', contentType: 'application/pdf', data: Buffer.from('not a pdf') } });
    expect(built.problems).toEqual(['AFRI-02A-1402-06-05-02: the hand-signed plan could not be read']);
    expect(pdfText(built.pdf)).toMatch(/The hand-signed plan could not be read:\s+upload it again/);
  });
});

describe('the index printed on its own', () => {
  it('keeps the form to sign: no Filed or Page, the approval block empty', async () => {
    const pdf = await printIndexPdf({
      number: 'AFRI-02A-1402-06-05-01', revision: 0, projectNumber: 'AFRI-1402', description: 'Manifold', orderNumber: null,
      rows: [{ name: 'Index', applicable: true }, { name: 'Concession Report', applicable: false }],
    });
    const text = pdfText(pdf);
    expect(text).toContain('APPLICABLE');
    expect(text).toContain('Not applicable');
    expect(text).not.toContain('FILED');
    expect(text).not.toContain('Awaiting sign-off');
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(1);
    expect(watermark).toHaveBeenCalledTimes(1);
  });

  it('numbers its pages when the items run onto a second', async () => {
    const pdf = await printIndexPdf({
      number: 'AFRI-02A-1402-06-05-01', revision: 0, projectNumber: 'AFRI-1402', description: 'Manifold', orderNumber: null,
      rows: Array.from({ length: 30 }, (_, i) => ({ name: `Item ${i + 1}`, applicable: true })),
    });
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(2);
    const text = pdfText(pdf);
    expect(text).toContain('Page 1 of 2');
    expect(text).toContain('Page 2 of 2');
    // The column heads again at the top of the second page.
    expect(text.split('\n').filter((l) => l === 'DESCRIPTION')).toHaveLength(2);
  });
});
