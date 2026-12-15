import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import type { JobCardStatus } from '@prisma/client';
import { parseDay } from '../../shared/working-days.js';
import { atWorkMinutes, cardTotals, cutOff, dayHoldUp, dayShare, layOut, lineProblem, paidSplit, percentDone, periodOf, periodSize, type LineFacts } from './job-card.rules.js';
import { localInstant, localTimeText, readTimeRules } from './time-rules.js';

const none = new Set<string>();
/** The settings as they come: lunch 12:00 for an hour. */
const std = readTimeRules({});
/** Half an hour from 12:30, as the clocking scans show. */
const half = readTimeRules({ 'projects.lunchFrom': '12:30', 'projects.lunchMinutes': 30 });
const noLunch = readTimeRules({ 'projects.lunchMinutes': 0 });
const at = (hhmm: string, day = '2026-12-07') => localInstant(day, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)));

describe('splitting a range for Who is busy', () => {
  it.each([['2026-12-01', '2026-12-14', 'day'], ['2026-12-01', '2026-12-15', 'week'], ['2026-01-01', '2026-04-10', 'week'], ['2026-01-01', '2026-04-11', 'month']])('%s to %s goes by %s', (from, to, by) => {
    expect(periodSize(from, to)).toBe(by);
  });
  it.each([
    // A Monday and a Sunday of one week, across a year's end; then weeks and months cut to the range.
    ['2026-12-28', 'week', '2026-12-28', '2027-01-03'],
    ['2027-01-03', 'week', '2026-12-28', '2027-01-03'],
    ['2026-12-02', 'week', '2026-12-01', '2026-12-06'],
    ['2028-02-10', 'month', '2028-02-01', '2028-02-29'],
    ['2028-06-01', 'month', '2028-06-01', '2028-06-15'],
    ['2026-12-28', 'day', '2026-12-28', '2026-12-28'],
  ] as const)('%s by %s is %s to %s', (day, by, from, to) => {
    expect(periodOf(day, by, '2026-12-01', '2028-06-15')).toEqual({ from, to });
  });
});

describe('the cut-off', () => {
  it.each([
    // A Monday, a Friday, and a Friday before a closed Monday; by the South African clock.
    ['2026-12-07', none, 1440, '2026-12-09T00:00'],
    ['2026-12-11', none, 1440, '2026-12-15T00:00'],
    ['2026-12-11', new Set(['2026-12-14']), 1440, '2026-12-16T00:00'],
    ['2026-12-07', none, 720, '2026-12-08T12:00'],
    ['2026-12-11', none, 720, '2026-12-14T12:00'],
    ['2026-12-11', new Set(['2026-12-14']), 720, '2026-12-15T12:00'],
  ])('of %s is at its time on the next working day', (day, closed, at, due) => {
    expect(localTimeText(cutOff(day, closed, at))).toBe(due);
  });
});

describe('a timesheet line', () => {
  const line = (o: Partial<LineFacts>): LineFacts => ({ name: 'Cut', plannedMinutes: 120, workedMinutes: 120, outcome: 'FINISHED', leftMinutes: null, reason: null, ...o });
  it.each([
    ['at plan', {}],
    ['a minute under', { workedMinutes: 119 }],
    ['far under', { workedMinutes: 15 }],
    ['not started', { workedMinutes: 0, outcome: 'NOT_STARTED' as const }],
    ['finished with no hours', { workedMinutes: 0 }],
    ['more needed than was planned', { outcome: 'MORE_NEEDED' as const, leftMinutes: 600 }],
    ['over, with the reason given', { workedMinutes: 180, reason: 'Plate arrived bent' }],
  ])('%s needs no reason', (_, o) => expect(lineProblem(line(o))).toBeNull());
  it.each([
    ['a minute over', { workedMinutes: 121 }, /Cut: it took .* longer than planned\. Say why\./],
    ['an hour over', { workedMinutes: 180 }, /^Cut: it took 1 h longer than planned\. Say why\.$/],
    ['only spaces as the reason', { workedMinutes: 180, reason: '   ' }, /1 h longer/],
    ['over, with more still needed', { workedMinutes: 180, outcome: 'MORE_NEEDED' as const, leftMinutes: 60 }, /1 h longer/],
    ['nothing planned, with hours', { plannedMinutes: 0, workedMinutes: 60, hoursOnly: true, outcome: null }, /1 h longer/],
  ])('%s needs a reason', (_, o, problem) => expect(lineProblem(line(o))).toMatch(problem));
  it.each([
    [{ workedMinutes: null }, /put in the hours/],
    [{ outcome: null }, /say whether it is finished/],
    [{ outcome: 'MORE_NEEDED' as const }, /how many hours/],
    [{ outcome: 'NOT_STARTED' as const }, /it has hours/],
  ])('%j', (o, problem) => expect(lineProblem(line(o))).toMatch(problem));
  it('work added before only a manager gave it out can be sent with no hours, as it can no longer be taken off', () => {
    expect(lineProblem(line({ hoursOnly: true, outcome: null, workedMinutes: 0 }))).toBeNull();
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
  it('a day recorded without a card waits for HR\'s times, and fits inside them', () => {
    const work = (from: string, to: string, minutes: number) => [{ startsAt: at(from), endsAt: at(to), minutes }];
    const hr = (from: string, to: string | null) => ({ clockIn: at(from), clockOut: to ? at(to) : null });
    const day = work('07:00', '15:00', 480);
    expect(dayHoldUp(undefined, day, std)).toMatch(/hasn't loaded/);
    expect(dayHoldUp(hr('07:00', null), day, std)).toMatch(/No clock-out/);
    expect(dayHoldUp(hr('07:00', '15:59'), day, std)).toMatch(/8 h worked, but only 7.98 h clocked less lunch/);
    expect(dayHoldUp(hr('07:00', '16:00'), day, std)).toBeNull();
    expect(dayHoldUp(hr('07:01', '17:00'), day, std)).toBe("Work from 07:00 to 15:00 falls outside HR's clock times, 07:01 to 17:00. Send it back.");
    expect(dayHoldUp(hr('06:00', '14:59'), work('08:00', '15:00', 420), std)).toMatch(/outside HR's clock times/);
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

describe('Unallocated, the one definition (ADR-074)', () => {
  const card = (status: JobCardStatus, planned: number, worked: number | null, dayOff = false) =>
    ({ status, dayMinutes: 480, dayOff, lines: [{ plannedMinutes: planned * 60, workedMinutes: worked === null ? null : worked * 60 }] });
  const nineHours = { clockIn: at('07:00'), clockOut: at('16:00') };
  it.each([
    // Clocked 8 h less lunch, planned 5 h, worked 6 h unless said.
    ['sent, with the times in', card('SUBMITTED', 5, 6), nineHours, 2, false],
    ['approved', card('APPROVED', 5, 6), nineHours, 2, false],
    ['closed at zero: all that was clocked', card('CLOSED', 5, 6), { clockIn: at('07:00'), clockOut: at('17:00') }, 9, false],
    ['not sent, with the times in: by the plan', card('OPEN', 5, 6), nineHours, 3, true],
    ['sent back: not sent yet', card('RETURNED', 5, 6), nineHours, 3, true],
    ['not sent, no times: the standard day less the plan', card('OPEN', 5, null), undefined, 3, true],
    ['sent, no times: the standard day less the hours worked', card('SUBMITTED', 5, 6), undefined, 2, true],
    ['closed, no times: the standard day', card('CLOSED', 5, 6), undefined, 8, true],
    ['nothing allocated', card('SUBMITTED', 0, 0), { clockIn: at('07:29'), clockOut: at('16:00') }, 451 / 60, false],
    ['no clock-out counts as zero', card('SUBMITTED', 5, 5), { clockIn: at('07:00'), clockOut: null }, 0, false],
    ['a day off before the times: no standard day', card('OPEN', 4, null, true), undefined, 0, true],
    ['a day off once the times are in', card('SUBMITTED', 4, 4, true), { clockIn: at('07:00'), clockOut: at('12:00') }, 1, false],
    ['more worked than clocked is never below zero', card('SUBMITTED', 5, 10), nineHours, 0, false],
  ] as const)('%s', (_, c, clock, hours, provisional) => {
    const t = cardTotals(c, clock, std);
    expect([t.unallocatedMinutes, t.provisional]).toEqual([Math.round(hours * 60), provisional]);
  });

  it('over or under plan is told apart from it, and only once sent', () => {
    const variance = (status: JobCardStatus, worked: number) => cardTotals(card(status, 5, worked), nineHours, std).varianceMinutes;
    expect([variance('SUBMITTED', 6), variance('APPROVED', 3), variance('OPEN', 6), variance('RETURNED', 6), variance('CLOSED', 6)]).toEqual([60, -120, null, null, null]);
  });

  it('overbooked is planned beyond the standard day, never on a day off', () => {
    expect([card('OPEN', 9, null), card('OPEN', 8, null), card('OPEN', 9, null, true)].map((c) => cardTotals(c, undefined, std).overbookedMinutes)).toEqual([60, 0, 0]);
  });

  it('every clocked hour is worked or unallocated, whatever the plan (I-1)', () => {
    for (const status of ['SUBMITTED', 'APPROVED', 'CLOSED'] as const) for (const rules of [std, half, noLunch]) {
      for (const [from, to] of [['07:00', '16:00'], ['07:29', '16:00'], ['06:40', '20:00'], ['07:00', '12:20'], ['12:10', '12:50']] as const) {
        const clock = { clockIn: at(from), clockOut: at(to) };
        const atWork = atWorkMinutes(clock, rules);
        for (const worked of [0, 15, 200, atWork]) for (const planned of [0, 300, 700]) {
          if (worked > atWork) continue;
          const t = cardTotals({ status, dayMinutes: 480, dayOff: false, lines: [{ plannedMinutes: planned, workedMinutes: worked }] }, clock, rules);
          expect(t.bookedMinutes + t.unallocatedMinutes).toBe(atWork);
          expect(t.provisional).toBe(false);
        }
      }
    }
  });

  it('has no other name on the printed card, the reports or in the API', () => {
    for (const file of ['job-card-pdf.ts', 'job-card.reports.ts', 'job-card.service.ts', 'job-card.rules.ts', 'timesheet-report.ts']) {
      expect(readFileSync(new URL(file, import.meta.url), 'utf8'), file).not.toMatch(/not ?planned|plannedUnallocated|unplanned|no planned work|nothing planned|\bidle/i);
    }
  });
});
