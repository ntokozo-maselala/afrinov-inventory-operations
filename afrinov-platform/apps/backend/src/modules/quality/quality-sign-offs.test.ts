import { describe, it, expect } from 'vitest';
import { initialsOf, partiesOf, progressOf } from './quality-sign-offs.js';

const step = (a: 'H' | 'S' | null, b: 'H' | 'V' | null, c: 'W' | null, signed: Array<'A' | 'B' | 'C'> = []) =>
  ({ workshopCheck: a, qualityCheck: b, clientCheck: c, signOffs: signed.map((party) => ({ party })) });

describe('signing the plan in the system (ADR-060)', () => {
  it('asks for a clearance only in a column with a check', () => {
    expect(partiesOf(step('H', 'H', null))).toEqual(['A', 'B']);
    expect(partiesOf(step(null, 'V', 'W'))).toEqual(['B', 'C']);
    expect(partiesOf(step(null, null, null))).toEqual([]);
  });

  it('counts the clearances given against those asked for, ignoring one given where none is asked', () => {
    expect(progressOf([step('H', 'H', 'W', ['A']), step('S', 'V', null, ['A', 'B', 'C'])])).toEqual({ cleared: 3, required: 5 });
    expect(progressOf([])).toEqual({ cleared: 0, required: 0 });
  });

  it('initials a name as the paper plan is initialled', () => {
    expect(initialsOf('Precious Mahlangu')).toBe('PM');
    expect(initialsOf('M. Khoza')).toBe('MK');
    expect(initialsOf('  sipho   dlamini ')).toBe('SD');
    expect(initialsOf('')).toBe('');
  });
});
