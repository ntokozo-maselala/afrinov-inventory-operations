import { describe, it, expect } from 'vitest';
import { parseDay } from '../../shared/working-days.js';
import { atWorkMinutes, cutOff, dayShare, layOut, lineProblem, paidSplit, percentDone, type LineFacts } from './job-card.rules.js';
import { localInstant, localTimeText, readTimeRules } from './time-rules.js';

const none = new Set<string>();
/** The settings as they come: lunch 12:00 for an hour. */
const std = readTimeRules({});
/** Half an hour from 12:30, as the clocking scans show. */
const half = readTimeRules({ 'projects.lunchFrom': '12:30', 'projects.lunchMinutes': 30 });
const noLunch = readTimeRules({ 'projects.lunchMinutes': 0 });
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
    [{ hoursOnly: true, outcome: null, extra: true }, /on a day off/],
  ])('%j', (o, problem) => expect(lineProblem(line(o))).toMatch(problem));
  it('work added before only a manager gave it out can be sent with no hours, as it can no longer be taken off', () => {
    expect(lineProblem(line({ hoursOnly: true, outcome: null, workedMinutes: 0 }))).toBeNull();
  });
  it('part of a longer job, going to plan, needs no reason', () => {
    expect(lineProblem(line({ outcome: 'MORE_NEEDED', leftMinutes: 60, neededBefore: 180 }))).toBeNull();
  });
});

describe('hours', () => {
  it('part done is worked over worked and left, 100 only with none left', () => {
    expect([percentDone(180, 60), percentDone(0, 60), percentDone(1000, 1), percentDone(60, 0), percentDone(0, 0)]).toEqual([75, 0, 99, 100, 0]);
  });
  it('at work is clocked less lunch, and nothing without a clock-out', () => {
    expect(atWorkMinutes({ clockIn: at('07:00'), clockOut: at('16:00') }, std)).toBe(480);
    expect(atWorkMinutes({ clockIn: at('07:00'), clockOut: null }, std)).toBe(0);
  });
  it.each([
    ['07:00', '11:00', 240],
    ['07:00', '12:00', 300],
    ['07:00', '12:30', 300],
    ['12:30', '16:00', 180],
    ['13:00', '17:00', 240],
  ])('%s to %s loses only the lunch it covers', (from, to, minutes) => {
    expect(atWorkMinutes({ clockIn: at(from), clockOut: at(to) }, std)).toBe(minutes);
  });
  it('lunch is what Settings say', () => {
    expect(atWorkMinutes({ clockIn: at('07:00'), clockOut: at('16:00') }, half)).toBe(510);
    expect(atWorkMinutes({ clockIn: at('07:00'), clockOut: at('12:45') }, half)).toBe(330);
    expect(atWorkMinutes({ clockIn: at('07:00'), clockOut: at('16:00') }, noLunch)).toBe(540);
  });
  it('a night shift loses no lunch', () => {
    expect(atWorkMinutes({ clockIn: at('22:00'), clockOut: at('06:00', '2026-12-08') }, std)).toBe(480);
  });
  it("a day's share is the hours a day, or what is left over the days remaining", () => {
    const [mon, fri] = [parseDay('2026-12-07')!, parseDay('2026-12-11')!];
    expect(dayShare(600, 180, mon, fri, 480, none)).toBe(180);
    expect(dayShare(60, 180, mon, fri, 480, none)).toBe(60);
    expect(dayShare(600, null, mon, fri, 480, none)).toBe(120);
    expect(dayShare(6000, null, mon, fri, 480, none)).toBe(480);
  });
});

describe('hours for pay', () => {
  const rules = readTimeRules({ 'projects.publicHolidays': '2026-12-16 Reconciliation' });
  const paid = (from: string, to: string | null, day = '2026-12-07', approvedFrom: Date | null = null, outDay = day) =>
    paidSplit({ clockIn: at(from, day), clockOut: to ? at(to, outDay) : null }, rules, approvedFrom);
  const none = { ordinary: 0, weekdayOvertime: 0, saturday: 0, sunday: 0, holiday: 0 };
  it('are what was clocked, less lunch, with overtime', () => {
    expect(paid('07:00', '16:00')).toEqual({ ...none, ordinary: 480 });
    expect(paid('07:00', '20:00')).toEqual({ ...none, ordinary: 540, weekdayOvertime: 180 });
    expect(paid('13:30', '15:30')).toEqual({ ...none, ordinary: 120 });
    expect(paid('12:10', '12:50')).toEqual(none);
    expect(paid('07:00', null)).toEqual(none);
  });
  it('leave out coming in early, unless the work from then was approved', () => {
    expect(paid('06:00', '16:00')).toEqual({ ...none, ordinary: 480 });
    expect(paid('06:00', '16:00', '2026-12-07', at('06:30'))).toEqual({ ...none, ordinary: 480, weekdayOvertime: 30 });
    expect(paid('04:00', '06:30')).toEqual({ ...none, weekdayOvertime: 150 });
  });
  it('take off the lunch Settings say', () => {
    expect(paid('07:00', '18:00')).toEqual({ ...none, ordinary: 540, weekdayOvertime: 60 });
    const at17 = (r: typeof rules) => paidSplit({ clockIn: at('07:00'), clockOut: at('18:00') }, r, null);
    expect(at17(half)).toEqual({ ...none, ordinary: 570, weekdayOvertime: 60 });
    expect(at17(noLunch)).toEqual({ ...none, ordinary: 600, weekdayOvertime: 60 });
  });
  it('count all of a weekend, a holiday and a night', () => {
    expect(paid('06:00', '12:00', '2026-12-05')).toEqual({ ...none, saturday: 360 });
    expect(paid('06:00', '12:00', '2026-12-16')).toEqual({ ...none, holiday: 360 });
    expect(paid('22:00', '06:00', '2026-12-07', null, '2026-12-08')).toEqual({ ...none, weekdayOvertime: 480 });
  });
});

describe('where the hours fall', () => {
  const show = (xs: Array<{ start: Date; end: Date; what: string }>) => xs.map((x) => `${x.what} ${localTimeText(x.start).slice(11)}-${localTimeText(x.end).slice(11)}`);
  it('one after another from the ordinary start, around lunch', () => {
    expect(show(layOut(at('06:40'), at('16:00'), '2026-12-07', std, [{ minutes: 360, what: 'a' }, { minutes: 120, what: 'b' }])))
      .toEqual(['a 07:00-12:00', 'a 13:00-14:00', 'b 14:00-16:00']);
  });
  it('a morning that ends in lunch is laid out before it', () => {
    expect(show(layOut(at('07:00'), at('12:30'), '2026-12-07', std, [{ minutes: 300, what: 'a' }]))).toEqual(['a 07:00-12:00']);
  });
  it('from the clock-in when they would not fit otherwise', () => {
    expect(show(layOut(at('06:00'), at('16:00'), '2026-12-07', std, [{ minutes: 540, what: 'a' }]))).toEqual(['a 06:00-12:00', 'a 13:00-16:00']);
  });
  it('around the lunch Settings say, and unbroken with none', () => {
    expect(show(layOut(at('07:00'), at('16:00'), '2026-12-07', half, [{ minutes: 510, what: 'a' }]))).toEqual(['a 07:00-12:30', 'a 13:00-16:00']);
    expect(show(layOut(at('07:00'), at('16:00'), '2026-12-07', noLunch, [{ minutes: 540, what: 'a' }]))).toEqual(['a 07:00-16:00']);
  });
});
