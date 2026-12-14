// The dates Job cards are shown for (ADR-074, C-6).
import { describe, expect, it } from 'vitest';
import { dayOf, lastThreeMonths, moveRange, rangeOf, rangeProblem } from './range';

const span = (r: { from: string; to: string }): [string, string] => [r.from, r.to];

describe('Date ranges', () => {
  it('takes in the day, the week from Monday, or the month of a day', () => {
    expect(span(rangeOf('day', '2026-12-16'))).toEqual(['2026-12-16', '2026-12-16']);
    expect(span(rangeOf('week', '2026-12-20'))).toEqual(['2026-12-14', '2026-12-20']);
    expect(span(rangeOf('week', '2027-01-01')), 'across a year end').toEqual(['2026-12-28', '2027-01-03']);
    expect(span(rangeOf('month', '2028-02-10')), 'a leap year').toEqual(['2028-02-01', '2028-02-29']);
    expect(span(rangeOf('month', '2026-12-31'))).toEqual(['2026-12-01', '2026-12-31']);
  });

  it('goes back and on by its own length', () => {
    expect(span(moveRange(rangeOf('day', '2026-03-01'), -1))).toEqual(['2026-02-28', '2026-02-28']);
    expect(span(moveRange(rangeOf('week', '2026-12-28'), 1))).toEqual(['2027-01-04', '2027-01-10']);
    expect(span(moveRange(rangeOf('month', '2027-01-15'), -1))).toEqual(['2026-12-01', '2026-12-31']);
    expect(span(moveRange(rangeOf('month', '2027-01-31'), 1))).toEqual(['2027-02-01', '2027-02-28']);
    expect(span(moveRange({ by: 'custom', from: '2026-12-01', to: '2026-12-10' }, 1))).toEqual(['2026-12-11', '2026-12-20']);
  });

  it('counts the last three months to today, never more than the server takes', () => {
    expect(span(lastThreeMonths('2026-12-14'))).toEqual(['2026-09-15', '2026-12-14']);
    // 30 May has no 30 February behind it.
    expect(span(lastThreeMonths('2026-05-30'))).toEqual(['2026-03-01', '2026-05-30']);
    expect(rangeProblem(...span(lastThreeMonths('2026-12-14')))).toBeNull();
  });

  it('refuses dates the server would', () => {
    expect(rangeProblem('2026-07-01', '2026-12-31')).toBeNull();
    expect(rangeProblem('2026-07-01', '2027-01-01')).toBe('Choose at most 184 days.');
    expect(rangeProblem('2026-07-02', '2026-07-01')).toBe('The last day is before the first.');
    expect(rangeProblem('', '2026-07-01')).toBe('Give both dates.');
    expect(rangeProblem('0002-07-01', '0002-07-01'), 'a year still being typed').toBe('Give dates from the year 2000.');
  });

  it('opens on today where the range has it, else on the nearest day', () => {
    const week = rangeOf('week', '2026-12-16');
    expect(dayOf(week, '2026-12-16')).toBe('2026-12-16');
    expect(dayOf(week, '2026-12-10')).toBe('2026-12-14');
    expect(dayOf(week, '2027-02-01')).toBe('2026-12-20');
  });
});
