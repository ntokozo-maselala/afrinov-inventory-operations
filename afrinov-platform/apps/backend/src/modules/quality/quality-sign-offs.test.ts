import { describe, it, expect } from 'vitest';
import { initialsOf, partiesOf, progressOf } from './quality-sign-offs.js';
import { remarksOf } from './qcp-pdf.js';

const step = (a: 'H' | 'S' | null, b: 'H' | 'V' | null, c: 'W' | null, signed: Array<'A' | 'B' | 'C'> = []) =>
  ({ workshopCheck: a, qualityCheck: b, clientCheck: c, signOffs: signed.map((party) => ({ party })) });

describe('signing the plan in the system (ADR-061)', () => {
  it('asks for a clearance only in a column with a check', () => {
    expect(partiesOf(step('H', 'H', null))).toEqual(['A', 'B']);
    expect(partiesOf(step(null, 'V', 'W'))).toEqual(['B', 'C']);
    expect(partiesOf(step(null, null, null))).toEqual([]);
  });

  it('counts the clearances given against those asked for, ignoring one given where none is asked', () => {
    expect(progressOf([step('H', 'H', 'W', ['A']), step('S', 'V', null, ['A', 'B', 'C'])])).toEqual({ cleared: 3, required: 5 });
    expect(progressOf([])).toEqual({ cleared: 0, required: 0 });
    // A and B asked, A and C given: C counts for nothing, so one of two, not two.
    expect(progressOf([step('H', 'H', null, ['A', 'C'])])).toEqual({ cleared: 1, required: 2 });
  });

  it('initials a name as the paper plan is initialled', () => {
    expect(initialsOf('Precious Mahlangu')).toBe('PM');
    expect(initialsOf('M. Khoza')).toBe('MK');
    expect(initialsOf('  sipho   dlamini ')).toBe('SD');
    expect(initialsOf('Mary-Jane Smith')).toBe('MJS');
    expect(initialsOf('')).toBe('');
  });
});

describe("a signer's remark on the printed plan (ADR-066)", () => {
  it("prints the step's own remarks, then each signer's under them with their column and initials", () => {
    expect(remarksOf({ remarks: 'Per drawing rev 0', signOffRemarks: [{ party: 'A', initials: 'PM', remark: 'Two welds re-tested' }, { party: 'C', initials: 'JB', remark: 'Witnessed' }] }))
      .toBe('Per drawing rev 0\nA (PM): Two welds re-tested\nC (JB): Witnessed');
    expect(remarksOf({ remarks: null, signOffRemarks: [{ party: 'B', initials: 'SD', remark: 'See DIR-1450-003' }] })).toBe('B (SD): See DIR-1450-003');
    expect(remarksOf({ remarks: null })).toBe('');
  });
});
