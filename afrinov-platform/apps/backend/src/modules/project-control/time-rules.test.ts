// The overtime rules (ADR-060), the owner's answer of 2 Dec 2026: weekday time
// before 07:00 or from 17:00 at 1.5×, Saturday 1.5×, Sunday and public holidays
// 2×, judged minute by minute in South African time.
import { describe, expect, it } from 'vitest';
import {
  dayFlags,
  localParts,
  localTimeText,
  parseClock,
  parseLocalTime,
  readTimeRules,
  splitCost,
  splitTime,
  weekStart,
  type TimeRules,
} from './time-rules.js';

const rules: TimeRules = readTimeRules({ 'projects.publicHolidays': '2026-12-16 Day of Reconciliation' });
const at = (local: string) => parseLocalTime(local)!;
const split = (from: string, to: string, r: TimeRules = rules) => splitTime(at(from), at(to), r);

describe('reading the settings', () => {
  it('takes the owner\'s figures when nothing is set', () => {
    const r = readTimeRules({});
    expect(r.ordinaryStart).toBe(7 * 60);
    expect(r.overtimeFrom).toBe(17 * 60);
    expect(r.overtimeUntil).toBe(24 * 60);
    expect(r.rates).toEqual({ weekdayOvertime: '1.5', saturday: '1.5', sunday: '2', holiday: '2' });
    expect(r.dailyLimitMinutes).toBe(180);
    expect(r.weeklyLimitMinutes).toBe(600);
    expect(r.holidays.size).toBe(0);
  });

  it('reads clock times, 24:00 included, and nothing else', () => {
    expect(parseClock('07:30')).toBe(450);
    expect(parseClock('24:00')).toBe(1440);
    for (const bad of ['7:30', '24:01', '12:60', '25:00', 'noon', 730]) expect(parseClock(bad)).toBeNull();
  });

  it('reads a local time to the minute, and refuses a day that does not exist', () => {
    expect(at('2026-12-01T07:00').toISOString()).toBe('2026-12-01T05:00:00.000Z');
    expect(localTimeText(at('2026-12-01T23:59'))).toBe('2026-12-01T23:59');
    expect(parseLocalTime('2026-02-30T08:00')).toBeNull();
    expect(parseLocalTime('2026-12-01T25:00')).toBeNull();
    expect(parseLocalTime('2026-12-01 08:00')).toBeNull();
  });

  it('knows the South African day of an instant late in the UTC day', () => {
    // 23:30 UTC on 30 November is 01:30 on Tuesday 1 December in South Africa.
    expect(localParts(new Date('2026-11-30T23:30:00Z'))).toEqual({ day: '2026-12-01', weekday: 2, minute: 90 });
  });
});

describe('splitting time', () => {
  it('counts an ordinary weekday as ordinary time', () => {
    expect(split('2026-12-01T07:00', '2026-12-01T16:00')).toEqual({ ordinary: 540, weekdayOvertime: 0, saturday: 0, sunday: 0, holiday: 0 });
  });

  it('counts weekday time from 17:00 as overtime, and before 07:00 too', () => {
    expect(split('2026-12-01T16:00', '2026-12-01T19:30')).toMatchObject({ ordinary: 60, weekdayOvertime: 150 });
    expect(split('2026-12-01T05:30', '2026-12-01T08:00')).toMatchObject({ ordinary: 60, weekdayOvertime: 90 });
  });

  it('makes every Saturday and Sunday minute overtime, whatever the time', () => {
    expect(split('2026-12-05T08:00', '2026-12-05T12:00')).toMatchObject({ saturday: 240, ordinary: 0 });
    expect(split('2026-12-06T08:00', '2026-12-06T10:15')).toMatchObject({ sunday: 135, ordinary: 0 });
  });

  it('splits a shift at midnight into the day each part falls in', () => {
    // Friday 22:00 to Saturday 02:00: two hours of weekday overtime, two Saturday hours.
    expect(split('2026-12-04T22:00', '2026-12-05T02:00')).toEqual({ ordinary: 0, weekdayOvertime: 120, saturday: 120, sunday: 0, holiday: 0 });
    // Saturday 23:00 to Sunday 01:00.
    expect(split('2026-12-05T23:00', '2026-12-06T01:00')).toMatchObject({ saturday: 60, sunday: 60 });
    // Monday night into Tuesday morning: all before 07:00 or after 17:00, so all overtime.
    expect(split('2026-11-30T20:00', '2026-12-01T03:00')).toMatchObject({ weekdayOvertime: 420, ordinary: 0 });
  });

  it('makes a public holiday overtime at its own rate, though it falls on a weekday', () => {
    expect(split('2026-12-16T08:00', '2026-12-16T12:00')).toMatchObject({ holiday: 240, ordinary: 0, weekdayOvertime: 0 });
  });

  it('follows the settings when the business changes its hours', () => {
    const r = readTimeRules({ 'projects.ordinaryDayStart': '08:00', 'projects.overtimeFrom': '16:30' });
    expect(split('2026-12-01T07:00', '2026-12-01T17:00', r)).toMatchObject({ ordinary: 510, weekdayOvertime: 90 });
  });

  it('adds up to the whole stretch, minute for minute, across a whole week', () => {
    const s = split('2026-11-30T00:00', '2026-12-07T00:00');
    expect(s.ordinary + s.weekdayOvertime + s.saturday + s.sunday + s.holiday).toBe(7 * 24 * 60);
    // Four ordinary weekdays (16 Dec isn't in this week) and Friday: five days of 07:00 to 17:00.
    expect(s.ordinary).toBe(5 * 600);
    expect(s.saturday).toBe(1440);
    expect(s.sunday).toBe(1440);
  });
});

describe('pricing time', () => {
  it('prices each category at its multiple of the trade rate, rounded once to the cent', () => {
    // 1 h ordinary + 2.5 h weekday overtime at R 333.33: 333.33 × (1 + 3.75) = 1583.3175.
    const s = split('2026-12-01T16:00', '2026-12-01T19:30');
    expect(splitCost(s, '333.33', rules).toFixed(2)).toBe('1583.32');
    // Two Sunday hours at R 200 at 2×.
    expect(splitCost(split('2026-12-06T08:00', '2026-12-06T10:00'), 200, rules).toFixed(2)).toBe('800.00');
  });

  it('uses the multipliers in force', () => {
    const r = readTimeRules({ 'projects.saturdayRate': 1 });
    expect(splitCost(split('2026-12-05T08:00', '2026-12-05T10:00', r), 100, r).toFixed(2)).toBe('200.00');
  });
});

describe('flagging a day', () => {
  it('flags nothing on an ordinary day', () => {
    const f = dayFlags('2026-12-01', [{ start: at('2026-12-01T07:00'), end: at('2026-12-01T16:00') }], rules, 0);
    expect(f).toEqual({ overtimeMinutes: 0, weekOvertimeMinutes: 0, pastMidnight: false, pastOvertimeWindow: false, overDailyLimit: false, overWeeklyLimit: false, noteNeeded: false });
  });

  it('asks for a note when the day runs past midnight', () => {
    const f = dayFlags('2026-12-01', [{ start: at('2026-12-01T18:00'), end: at('2026-12-02T01:00') }], rules, 0);
    expect(f.pastMidnight).toBe(true);
    expect(f.noteNeeded).toBe(true);
    expect(f.overtimeMinutes).toBe(420);
    expect(f.overDailyLimit).toBe(true);
  });

  it('asks for a note when the clock-out is past midnight, though every stretch ends before it', () => {
    const f = dayFlags('2026-12-01', [{ start: at('2026-12-01T07:00'), end: at('2026-12-01T16:00') }], rules, 0, at('2026-12-02T00:30'));
    expect(f.pastMidnight).toBe(true);
    expect(f.noteNeeded).toBe(true);
    expect(f.overtimeMinutes).toBe(0);
    // Clocking out at midnight itself is not past it.
    expect(dayFlags('2026-12-01', [{ start: at('2026-12-01T07:00'), end: at('2026-12-01T16:00') }], rules, 0, at('2026-12-02T00:00')).pastMidnight).toBe(false);
  });

  it('asks for a note when weekday overtime runs past the window the business set', () => {
    const r = readTimeRules({ 'projects.overtimeUntil': '20:00' });
    expect(dayFlags('2026-12-01', [{ start: at('2026-12-01T17:00'), end: at('2026-12-01T20:00') }], r, 0).pastOvertimeWindow).toBe(false);
    expect(dayFlags('2026-12-01', [{ start: at('2026-12-01T17:00'), end: at('2026-12-01T20:30') }], r, 0).noteNeeded).toBe(true);
  });

  it('flags a day that takes the week over its overtime limit, counting the other days', () => {
    const f = dayFlags('2026-12-04', [{ start: at('2026-12-04T17:00'), end: at('2026-12-04T19:00') }], rules, 9 * 60);
    expect(f.overDailyLimit).toBe(false);
    expect(f.weekOvertimeMinutes).toBe(660);
    expect(f.overWeeklyLimit).toBe(true);
  });

  it('starts the week on Monday', () => {
    expect(weekStart('2026-12-06')).toBe('2026-11-30');
    expect(weekStart('2026-11-30')).toBe('2026-11-30');
    expect(weekStart('2026-12-02')).toBe('2026-11-30');
  });
});
