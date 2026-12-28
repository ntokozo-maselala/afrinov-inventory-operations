// The heading line of a plan printed from the system (ADR-085): it says the plan is signed in the
// Afrinov OMS only once someone has cleared a step there; before that, that it is to be signed there.
// The blank print to sign by hand carries neither.
import { describe, it, expect } from 'vitest';
import { printQcp, SYSTEM_GENERATED, SYSTEM_GENERATED_UNSIGNED, type QcpPrint } from './qcp-pdf.js';
import { pdfText } from '../../test-support/pdf-text.js';

const plan = (over: Partial<QcpPrint> = {}): QcpPrint => ({
  number: 'AFRI-02A-1404-06-05-02-QCP', revision: 0, projectNumber: 'AFRI-1404', client: 'Northam Platinum', clientOrderNumber: null,
  item: 'Hydraulic cylinder', quantity: '1', drawingNumber: null, drawingRevision: null,
  stages: [{ stageNo: 1, name: 'Receiving', steps: [{ number: '1.1', description: 'Check the drawings', verificationDocument: null, dataBook: false, workshopCheck: 'H', qualityCheck: 'R', clientCheck: null, remarks: null }] }],
  ...over,
});

describe('the QCP heading line', () => {
  it('says "to be signed" while no step is signed in the system', async () => {
    const text = pdfText(await printQcp(plan({ systemGenerated: true })));
    expect(text).toContain(SYSTEM_GENERATED_UNSIGNED);
    expect(text).not.toContain(SYSTEM_GENERATED);
  });

  it('says "signed" once a party has cleared a step', async () => {
    const signers = { A: { names: ['T. Mokoena'], phones: [], lastAt: new Date('2026-12-10T08:00:00Z') } };
    const text = pdfText(await printQcp(plan({ systemGenerated: true, signers })));
    expect(text).toContain(SYSTEM_GENERATED);
    expect(text).not.toContain(SYSTEM_GENERATED_UNSIGNED);
  });

  it('is left off the blank print to sign by hand', async () => {
    const text = pdfText(await printQcp(plan()));
    expect(text).not.toContain('System generated');
  });
});
