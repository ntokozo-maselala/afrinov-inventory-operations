import { describe, it, expect } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { pdfText } from '../../test-support/pdf-text.js';
import { printCoc, printPressureCertificate, type CocForm, type PressureCertificateForm } from './forms-pdf.js';

const coc = (over: Partial<CocForm> = {}): CocForm => ({
  certificateNumber: 'AFRI-COC-1421-001', orderNumber: '4500618738', itemDescription: 'SQ Cylinder for UHRA', deliveryAddress: 'Northam Platinum',
  drawingNumber: 'AFRI-05CB-074-G001', quantity: '1', qualityRepresentative: 'M. Khoza', statement: 'We certify that the item conforms.',
  issueDate: '2026-12-10', ...over,
});

describe('the COC printed', () => {
  it('fits one page with its usual details', async () => {
    const pdf = await printCoc(coc());
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(1);
  });

  it('carries its table onto the next page when the details run long, every row printed once', async () => {
    // Within the form's limits (300 characters a field), each of three fields 25 lines.
    const lines = (what: string) => Array.from({ length: 25 }, (_, i) => `${what} ${i + 1}`).join('\n');
    const pdf = await printCoc(coc({ itemDescription: lines('Item'), deliveryAddress: lines('Address'), remarks: lines('Line') }));
    expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThan(1);
    const text = pdfText(pdf);
    expect(text.match(/Afrinov \(Pty\) Ltd Quality Representative/g)).toHaveLength(1);
    // Each long field's every line, once (the item and address print in capitals).
    for (const what of ['Item', 'Address', 'Line']) {
      for (let i = 1; i <= 25; i++) expect(text.match(new RegExp(`\\b${what} ${i}\\b`, 'gi')), `${what} ${i}`).toHaveLength(1);
    }
  });
});

describe('the Pressure Test Certificate printed (ADR-087)', () => {
  const item = (n: number, over: Partial<PressureCertificateForm['items'][number]> = {}) => ({ serialNo: `AFRI-1421 ${n}`, description: 'SQ cylinder', testType: 'DOUBLE_ACTING' as const, testPressure: '210', testDate: '2026-10-28', attempt: 1, ...over });
  const ptc = (over: Partial<PressureCertificateForm> = {}): PressureCertificateForm => ({
    certificateNumber: 'AFRI-PTC-1421-001', issuedAt: '2026-10-29T08:00:00.000Z', testNumber: 'HCT-1421-001', requestNumber: 'RFI-1421-002',
    project: { number: 'AFRI-1421', name: 'SQ cylinder', client: 'Northam Platinum' }, orderNumber: '4500618738', item: 'SQ cylinder for UHRA', drawingNumber: 'AFRI-05CB-074-G001',
    items: [item(1), item(2, { attempt: 2, testDate: '2026-10-29' }), item(3, { testType: 'MECHANICAL_SEAL', testPressure: '10' })], attempts: 2, ...over,
  });

  it('certifies the whole test on one page: each item, its test pressure and result, and no readings', async () => {
    const pdf = await printPressureCertificate(ptc());
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(1);
    const text = pdfText(pdf);
    for (const n of [1, 2, 3]) expect(text).toContain(`AFRI-1421 ${n}`);
    expect(text).toMatch(/^210 bar$/m);
    expect(text).toMatch(/^10 bar$/m);
    expect(text).toContain('attempt 2');
    expect(text).not.toMatch(/Stroke|Pressure Drop|Final Inspection/i);
  });

  it('is signed by hand: approved for release by the Workshop Manager, certified by the Quality Engineer', async () => {
    const text = pdfText(await printPressureCertificate(ptc()));
    for (const t of ['Approved for release', 'Workshop Manager', 'Certified by', 'Quality Engineer']) expect(text).toContain(t);
    expect(text).not.toContain('Signed off in system');
    expect(text).not.toContain('Certified in Afrinov OMS');
  });

  it('names a stand-in who issued it, and keeps its two signatures for two people (ADR-094)', async () => {
    for (const [as, release, certify] of [
      ['QUALITY_ENGINEER', 'Workshop Manager', 'Quality Engineer'],
      ['WORKSHOP_MANAGER', 'Director, for the Workshop Manager', 'Workshop Manager, for Quality'],
      ['DIRECTOR', 'Workshop Manager', 'Director, for Quality'],
    ] as const) {
      const text = pdfText(await printPressureCertificate(ptc({ certifiedAs: as })));
      expect(text.match(/^Signature$/gm)).toHaveLength(2);
      expect(text.match(/^Certified by$/gm)).toHaveLength(1);
      expect(text).toContain(release);
      expect(text).toContain(certify);
      if (as === 'QUALITY_ENGINEER') expect(text).not.toMatch(/for Quality/);
    }
    // One issued before ADR-094 kept no stand-in: certified by the Quality Engineer.
    expect(pdfText(await printPressureCertificate(ptc()))).not.toMatch(/for Quality/);
  });
});
