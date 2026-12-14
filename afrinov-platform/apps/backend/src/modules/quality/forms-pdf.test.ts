import { describe, it, expect } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { pdfText } from '../../test-support/pdf-text.js';
import { printCoc, type CocForm } from './forms-pdf.js';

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
