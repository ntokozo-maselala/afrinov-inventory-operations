import { describe, it, expect } from 'vitest';
import PDFDocument from 'pdfkit';
import { pdfText } from './pdf-text.js';

const render = (draw: (doc: PDFKit.PDFDocument) => void) => new Promise<Buffer>((resolve) => {
  const doc = new PDFDocument({ size: 'A4' });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  doc.on('end', () => resolve(Buffer.concat(chunks)));
  draw(doc);
  doc.end();
});

describe('the text of a print', () => {
  it('reads what pdfkit wrote, across pages and fonts', async () => {
    const pdf = await render((doc) => {
      doc.font('Helvetica').text('Requested by M. Khoza, Quality Engineer');
      doc.addPage().font('Helvetica-Bold').text('AVAWAY kerning');
    });
    const text = pdfText(pdf);
    expect(text).toContain('Requested by M. Khoza, Quality Engineer');
    expect(text).toContain('AVAWAY kerning');
  });

  it('reads the dashes, quotes and accents the forms print', async () => {
    const pdf = await render((doc) => { doc.font('Helvetica').text('QCP – Quality Control Plan, the client’s “final” café'); });
    expect(pdfText(pdf)).toContain('QCP – Quality Control Plan, the client’s “final” café');
  });
});
