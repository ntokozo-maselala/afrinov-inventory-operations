import { describe, it, expect } from 'vitest';
import { evidenceHoldRefusal, isEvidence, needsEvidence, signRefusal, takeBackRefusal, type StepForSigning, type StepRecord } from './step-evidence.js';

const rec = (over: Partial<StepRecord> = {}): StepRecord => ({ id: 'r1', kind: 'DOCUMENT', status: 'FILED', number: 'DOC-1404-001', files: 1, ...over });
const step = (over: Partial<StepForSigning> = {}): StepForSigning => ({
  number: '1.2', verificationDocument: 'Drawing', workshopCheck: 'H', qualityCheck: 'R', clientCheck: 'R', records: [], signed: [], ...over,
});

describe('what counts as evidence of a step', () => {
  it('is a document with a file, a COC, an inspection report or a pressure test', () => {
    expect(isEvidence(rec())).toBe(true);
    expect(isEvidence(rec({ files: 0 }))).toBe(false);
    for (const kind of ['COC', 'INSPECTION_REPORT', 'CYLINDER_TEST'] as const) expect(isEvidence(rec({ kind, status: 'OPEN', files: 0 }))).toBe(true);
  });

  it('is never an NCR, a query, a concession or a request, nor anything withdrawn or rejected', () => {
    for (const kind of ['NCR', 'TECHNICAL_QUERY', 'CONCESSION', 'INSPECTION_REQUEST'] as const) expect(isEvidence(rec({ kind, files: 3 }))).toBe(false);
    expect(isEvidence(rec({ status: 'WITHDRAWN' }))).toBe(false);
    expect(isEvidence(rec({ kind: 'INSPECTION_REPORT', status: 'REJECTED' }))).toBe(false);
  });

  it('is asked for only where the step names its verification document', () => {
    expect(needsEvidence({ verificationDocument: 'Drawing' })).toBe(true);
    expect(needsEvidence({ verificationDocument: '  ' })).toBe(false);
    expect(needsEvidence({ verificationDocument: null })).toBe(false);
  });
});

describe('signing a step', () => {
  it('waits for a record of the verification document, for every column', () => {
    for (const p of ['A', 'B', 'C'] as const) expect(signRefusal(step({ signed: ['A'] }), p)).toMatch(/names its verification document \(Drawing\)/);
    expect(signRefusal(step({ records: [rec({ files: 0 })] }), 'A')).toMatch(/verification document/);
    expect(signRefusal(step({ records: [rec()] }), 'A')).toBeNull();
  });

  it('asks nothing of a step that names no document', () => {
    expect(signRefusal(step({ verificationDocument: null }), 'A')).toBeNull();
  });

  it('signs B and C after A, where the step asks A for anything', () => {
    const s = step({ records: [rec()] });
    expect(signRefusal(s, 'B')).toMatch(/once the Afrinov Workshop has signed column A/);
    expect(signRefusal(s, 'C')).toMatch(/column A/);
    expect(signRefusal({ ...s, signed: ['A'] }, 'B')).toBeNull();
    // No check in column A: B doesn't wait for it.
    expect(signRefusal({ ...s, workshopCheck: null }, 'B')).toBeNull();
  });

  it('holds B, not A or C, while an NCR on the step is open or corrected', () => {
    for (const status of ['OPEN', 'CORRECTED'] as const) {
      const s = step({ records: [rec(), rec({ id: 'n', kind: 'NCR', status, number: 'NCR-1404-001' })], signed: ['A'] });
      expect(signRefusal(s, 'B')).toMatch(/NCR-1404-001 open/);
      expect(signRefusal(s, 'C')).toBeNull();
    }
    const closed = step({ records: [rec(), rec({ id: 'n', kind: 'NCR', status: 'CLOSED' })], signed: ['A'] });
    expect(signRefusal(closed, 'B')).toBeNull();
  });

  it('holds B and C while a request for inspection is open (ADR-063)', () => {
    const s = step({ records: [rec(), rec({ id: 'q', kind: 'INSPECTION_REQUEST', status: 'OPEN', number: 'RFI-1404-001' })], signed: ['A'] });
    expect(signRefusal(s, 'B')).toMatch(/waits on RFI-1404-001/);
    expect(signRefusal(s, 'C')).toMatch(/waits on RFI-1404-001/);
    expect(signRefusal(s, 'A')).toBeNull();
  });
});

describe('taking a clearance back', () => {
  it('keeps A while B or C stands on it', () => {
    expect(takeBackRefusal({ number: '1.2', signed: ['A', 'B'] }, 'A')).toMatch(/column B/);
    expect(takeBackRefusal({ number: '1.2', signed: ['A', 'B', 'C'] }, 'A')).toMatch(/B and C/);
    expect(takeBackRefusal({ number: '1.2', signed: ['A'] }, 'A')).toBeNull();
    expect(takeBackRefusal({ number: '1.2', signed: ['A', 'B'] }, 'B')).toBeNull();
  });
});

describe('the only evidence of a signed step', () => {
  const r = rec();
  it('stays while the step is signed', () => {
    expect(evidenceHoldRefusal(r, step({ records: [r], signed: ['A'] }), 'withdrawn')).toMatch(/only record of step 1.2's Drawing/);
  });

  it('goes when another record shows the step, or the step is not signed, or names no document', () => {
    expect(evidenceHoldRefusal(r, step({ records: [r, rec({ id: 'r2', kind: 'COC' })], signed: ['A'] }), 'withdrawn')).toBeNull();
    expect(evidenceHoldRefusal(r, step({ records: [r] }), 'withdrawn')).toBeNull();
    expect(evidenceHoldRefusal(r, step({ records: [r], signed: ['A'], verificationDocument: null }), 'withdrawn')).toBeNull();
    expect(evidenceHoldRefusal(r, null, 'withdrawn')).toBeNull();
  });

  it('holds nothing that isn\'t evidence, such as an NCR', () => {
    const ncr = rec({ id: 'n', kind: 'NCR', status: 'OPEN' });
    expect(evidenceHoldRefusal(ncr, step({ records: [ncr], signed: ['A'] }), 'withdrawn')).toBeNull();
  });
});

describe('one column of a step a person (ADR-094)', () => {
  const signed = step({ verificationDocument: null, signed: ['A'], signers: { A: 'u-director' } });

  it('refuses whoever signed column A from signing column B of the same step', () => {
    expect(signRefusal(signed, 'B', 'u-director')).toBe('You signed step 1.2 in column A: column B is signed by someone else.');
  });

  it('lets someone else sign column B', () => {
    expect(signRefusal(signed, 'B', 'u-qe')).toBeNull();
  });

  it('reads the step alone when no signer is named, as the plan shows what waits', () => {
    expect(signRefusal(signed, 'B')).toBeNull();
  });
});
