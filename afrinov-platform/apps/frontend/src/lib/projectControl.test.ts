import { describe, expect, it } from 'vitest';
import { addMinutes, clockOf, hoursText, localTimeFor, minutesText, monthLabel, nothingFlagged, shiftMonth, stretchesFromSuggestions, varianceText, varianceTone } from './projectControl';

describe('Project Control helpers', () => {
  it('shows hours and minutes plainly', () => {
    expect(hoursText('11.50')).toBe('11.5 h');
    expect(hoursText('40.00')).toBe('40 h');
    expect(hoursText(null)).toBe('—');
    expect(minutesText(450)).toBe('7 h 30');
    expect(minutesText(120)).toBe('2 h');
    expect(minutesText(-30)).toBe('−0 h 30');
  });

  it('reads a time before the clock-in as the next day, so a night shift is typed as read', () => {
    expect(localTimeFor('2026-11-27', '22:00', '23:30')).toBe('2026-11-27T23:30');
    expect(localTimeFor('2026-11-27', '22:00', '02:00')).toBe('2026-11-28T02:00');
    expect(localTimeFor('2026-12-31', '22:00', '01:00')).toBe('2027-01-01T01:00');
    expect(localTimeFor('2026-11-27', '07:00', '7:00')).toBeNull();
    expect(clockOf('2026-11-28T02:00', '2026-11-27')).toBe('02:00 (+1)');
    expect(clockOf('2026-11-27T19:00', '2026-11-27')).toBe('19:00');
  });

  it('lays the plan\'s suggestions end to end from the ordinary start, to the quarter hour', () => {
    expect(addMinutes('23:30', 60)).toBe('00:30');
    expect(stretchesFromSuggestions('07:00', [{ stepId: 'a', hours: '2.10' }, { stepId: 'b', hours: '0' }, { stepId: 'c', hours: '5.5' }])).toEqual([
      { start: '07:00', end: '09:00', stepId: 'a' },
      { start: '09:00', end: '14:30', stepId: 'c' },
    ]);
  });

  it('colours over budget red', () => {
    expect(varianceTone('1870.00')).toBe('danger');
    expect(varianceTone('-10.00')).toBe('success');
    expect(varianceTone(null)).toBe('neutral');
  });

  it('names and moves months', () => {
    expect(monthLabel('2026-12')).toBe('December 2026');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2027-01', -1)).toBe('2026-12');
  });

  it('says forecast cost against budget in words: no budget, on it, over or under', () => {
    expect(varianceText(null)).toBe('no budget yet');
    expect(varianceText(undefined)).toBe('no budget yet');
    // The server sends "0.00", which is truthy: it is on budget, not under by R 0.
    expect(varianceText('0.00')).toBe('on budget');
    expect(varianceText('1870.00')).toMatch(/^over budget by R/);
    expect(varianceText('-250.50')).toMatch(/^under budget by R/);
  });

  it('names the budget among what was checked only when the figures carry money', () => {
    expect(nothingFlagged({ spend: null })).toBe('Nothing: on plan and within the allowance.');
    expect(nothingFlagged({ spend: {} as never })).toMatch(/and the budget/);
  });
});
