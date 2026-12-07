import { describe, it, expect } from 'vitest';
import { parseDay } from '../../shared/working-days.js';
import { atWorkMinutes, cutOff, dayShare, layOut, lineProblem, percentDone, type LineFacts } from './job-card.rules.js';
import { localInstant, localTimeText } from './time-rules.js';

const none = new Set<string>();
const at = (hhmm: string, day = '2026-12-07') => localInstant(day, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)));

describe('the cut-off', () => {
  it('is midnight at the end of the next working day', () => {
    expect(localTimeText(cutOff('2026-12-07', none))).toBe('2026-12-09T00:00');
    expect(localTimeText(cutOff('2026-12-11', none))).toBe('2026-12-15T00:00');
    expect(localTimeText(cutOff('2026-12-11', new Set(['2026-12-14'])))).toBe('2026-12-16T00:00');
  });
});

describe('a timesheet line', () => {
  const line = (o: Partial<LineFacts>): LineFacts => ({ name: 'Cut', plannedMinutes: 120, workedMinutes: 120, outcome: 'FINISHED', leftMinutes: null, reason: null, neededBefore: 120, ...o });
  it('done as planned needs no reason', () => expect(lineProblem(line({}))).toBeNull());
  it.each([
    [{ workedMinutes: null }, /put in the hours/],
    [{ outcome: null }, /say whether it is finished/],
    [{ outcome: 'MORE_NEEDED' as const }, /how many hours/],
    [{ outcome: 'NOT_STARTED' as const }, /it has hours/],
    [{ workedMinutes: 0 }, /no hours worked/],
    [{ workedMinutes: 60 }, /Say why/],
    [{ workedMinutes: 0, outcome: 'NOT_STARTED' as const }, /Say why/],
    [{ outcome: 'MORE_NEEDED' as const, leftMinutes: 60 }, /Say why/],
  ])('%j', (o, problem) => expect(lineProblem(line(o))).toMatch(problem));
  it('part of a longer job, going to plan, needs no reason', () => {
    expect(lineProblem(line({ outcome: 'MORE_NEEDED', leftMinutes: 60, neededBefore: 180 }))).toBeNull();
  });
});

describe('hours', () => {
  it('part done is worked over worked and left, 100 only with none left', () => {
    expect([percentDone(180, 60), percentDone(0, 60), percentDone(1000, 1), percentDone(60, 0), percentDone(0, 0)]).toEqual([75, 0, 99, 100, 0]);
  });
  it('at work is clocked less lunch, and nothing without a clock-out', () => {
    expect(atWorkMinutes({ clockIn: at('07:00'), clockOut: at('16:00') })).toBe(480);
    expect(atWorkMinutes({ clockIn: at('07:00'), clockOut: null })).toBe(0);
  });
  it("a day's share is the hours a day, or what is left over the days remaining", () => {
    const [mon, fri] = [parseDay('2026-12-07')!, parseDay('2026-12-11')!];
    expect(dayShare(600, 180, mon, fri, 480, none)).toBe(180);
    expect(dayShare(60, 180, mon, fri, 480, none)).toBe(60);
    expect(dayShare(600, null, mon, fri, 480, none)).toBe(120);
    expect(dayShare(6000, null, mon, fri, 480, none)).toBe(480);
  });
});

describe('where the hours fall', () => {
  const show = (xs: Array<{ start: Date; end: Date; what: string }>) => xs.map((x) => `${x.what} ${localTimeText(x.start).slice(11)}-${localTimeText(x.end).slice(11)}`);
  it('one after another from the ordinary start, around lunch', () => {
    expect(show(layOut(at('06:40'), at('16:00'), '2026-12-07', 420, [{ minutes: 360, what: 'a' }, { minutes: 120, what: 'b' }])))
      .toEqual(['a 07:00-12:00', 'a 13:00-14:00', 'b 14:00-16:00']);
  });
  it('from the clock-in when they would not fit otherwise', () => {
    expect(show(layOut(at('06:00'), at('16:00'), '2026-12-07', 420, [{ minutes: 540, what: 'a' }]))).toEqual(['a 06:00-12:00', 'a 13:00-16:00']);
  });
});
