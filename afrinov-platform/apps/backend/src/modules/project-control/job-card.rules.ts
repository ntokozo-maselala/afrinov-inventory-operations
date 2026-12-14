// The rules of job cards that need no database (ADR-073): a card's cut-off,
// what a timesheet line needs, its hours and what is unallocated, how much of a
// step is done, and where the hours fall in the day.
import type { JobCardStatus } from '@prisma/client';
import { addWorkingDays, dayKey, isWorkingDay, parseDay, type ClosedDays } from '../../shared/working-days.js';
import { EMPTY_SPLIT, addSplits, localInstant, localParts, splitTime, type TimeRules, type TimeSplit } from './time-rules.js';

/** Lunch, from Settings (projects.lunchFrom, projects.lunchMinutes): taken off only as far as someone was at work through it. */
export type Lunch = Pick<TimeRules, 'lunchFrom' | 'lunchMinutes'>;
/** How far hours may be from the plan before they need a reason. */
export const REASON_TOLERANCE = 15;
/** A shift longer than this is checked with whoever loads it. */
export const LONG_SHIFT_MINUTES = 14 * 60;
/** Days in a row with nothing worked on a job before the Director is shown it. */
export const UNALLOCATED_DAYS_FLAG = 7;

export type Outcome = 'FINISHED' | 'MORE_NEEDED' | 'NOT_STARTED';

/** Midnight at the end of the next working day: Monday's card closes on Tuesday night, Friday's on Monday night. */
export function cutOff(workDate: string, closed: ClosedDays): Date {
  const next = addWorkingDays(parseDay(workDate)!, 1, closed);
  return localInstant(dayKey(new Date(next.getTime() + 86_400_000)));
}

/** "2.5 h", for messages. */
export const hoursText = (minutes: number) => `${Number((minutes / 60).toFixed(2))} h`;

/** Milliseconds of that day's lunch falling between two times. */
function lunchWithin(from: Date, to: Date, day: string, lunch: Lunch): number {
  const start = localInstant(day, lunch.lunchFrom).getTime();
  return Math.max(0, Math.min(to.getTime(), start + lunch.lunchMinutes * 60_000) - Math.max(from.getTime(), start));
}

/** Minutes at work: clocked, less the part of lunch it covers; none without a clock-out. */
export function atWorkMinutes(clock: { clockIn: Date; clockOut: Date | null }, lunch: Lunch): number {
  if (!clock.clockOut) return 0;
  const { clockIn, clockOut } = clock;
  const off = lunchWithin(clockIn, clockOut, localParts(clockIn).day, lunch);
  return Math.max(0, Math.round((clockOut.getTime() - clockIn.getTime() - off) / 60_000));
}

/** Sent, or closed at zero: what was worked is told, so the plan no longer stands in for it. */
export const isTold = (status: JobCardStatus): boolean => status === 'SUBMITTED' || status === 'APPROVED' || status === 'CLOSED';

/** Worked against planned, above 0 when over: null until it is sent, and for a card closed at zero. */
export const varianceOf = (status: JobCardStatus, planned: number, worked: number): number | null =>
  (status === 'SUBMITTED' || status === 'APPROVED' ? worked - planned : null);

/**
 * A card's hours: the one definition of each, Unallocated above all (ADR-074).
 * Unallocated is the time clocked, less lunch, less the hours worked on the
 * card; until it is sent, less the hours planned. Until HR loads the clock
 * times the standard day stands in for them. It is provisional until both are
 * in. Nothing of pay reads it.
 */
export function cardTotals(c: { status: JobCardStatus; dayMinutes: number; dayOff: boolean; lines: ReadonlyArray<{ plannedMinutes: number; workedMinutes: number | null }> }, clock: { clockIn: Date; clockOut: Date | null } | undefined, lunch: Lunch) {
  const planned = c.lines.reduce((n, l) => n + l.plannedMinutes, 0);
  const worked = c.status === 'CLOSED' ? 0 : c.lines.reduce((n, l) => n + (l.workedMinutes ?? 0), 0);
  const told = isTold(c.status);
  // A day off asks for no hours.
  const atWork = clock ? atWorkMinutes(clock, lunch) : c.dayOff ? 0 : c.dayMinutes;
  return {
    plannedMinutes: planned,
    /** Planned beyond the standard day; never on a day off, which has none. */
    overbookedMinutes: c.dayOff ? 0 : Math.max(0, planned - c.dayMinutes),
    atWorkMinutes: atWork,
    bookedMinutes: worked,
    varianceMinutes: varianceOf(c.status, planned, worked),
    unallocatedMinutes: Math.max(0, atWork - (told ? worked : planned)),
    provisional: !clock || !told,
  };
}

/**
 * Paid time: what was clocked, less lunch, split by the overtime rules, whether
 * or not it was booked to a job. Clocking in before an ordinary day starts
 * isn't paid, unless work from then was approved (`approvedFrom`).
 */
export function paidSplit(clock: { clockIn: Date; clockOut: Date | null }, rules: TimeRules, approvedFrom: Date | null): TimeSplit {
  const { clockIn, clockOut } = clock;
  if (!clockOut) return EMPTY_SPLIT;
  const { day, weekday } = localParts(clockIn);
  const starts = localInstant(day, rules.ordinaryStart);
  let from = clockIn;
  if (weekday >= 1 && weekday <= 5 && !rules.holidays.has(day) && clockIn < starts && clockOut > starts) {
    from = approvedFrom && approvedFrom < starts ? new Date(Math.max(clockIn.getTime(), approvedFrom.getTime())) : starts;
  }
  const lunch = localInstant(day, rules.lunchFrom);
  const back = new Date(lunch.getTime() + rules.lunchMinutes * 60_000);
  return addSplits(splitTime(from, clockOut < lunch ? clockOut : lunch, rules), splitTime(from > back ? from : back, clockOut, rules));
}

export interface LineFacts {
  name: string;
  plannedMinutes: number;
  workedMinutes: number | null;
  outcome: Outcome | null;
  leftMinutes: number | null;
  reason: string | null;
  /** On a weekend or other closed day. */
  extra?: boolean;
  /** Only its hours are asked for: an activity, or a job of someone else's they helped on. */
  hoursOnly?: boolean;
  /** What was still needed from this person before this card. */
  neededBefore: number;
}

/** What a line still needs before the timesheet is sent, or null. */
export function lineProblem(l: LineFacts): string | null {
  if (l.workedMinutes === null) return `${l.name}: put in the hours worked, or 0.`;
  if (l.hoursOnly) {
    return l.extra && !l.reason?.trim() ? `${l.name}: say why it was done on a day off.` : null;
  }
  if (!l.outcome) return `${l.name}: say whether it is finished.`;
  if (l.outcome === 'MORE_NEEDED' && !l.leftMinutes) return `${l.name}: how many hours are still needed?`;
  if (l.outcome === 'NOT_STARTED' && l.workedMinutes > 0) return `${l.name}: not started, but it has hours.`;
  if (l.outcome === 'FINISHED' && l.workedMinutes === 0 && !l.reason?.trim()) return `${l.name}: finished, but no hours worked. Say why.`;
  const slower = l.outcome === 'MORE_NEEDED' && l.leftMinutes! > Math.max(0, l.neededBefore - l.workedMinutes) + REASON_TOLERANCE;
  const off = l.extra || Math.abs(l.workedMinutes - l.plannedMinutes) > REASON_TOLERANCE;
  if ((off || l.outcome === 'NOT_STARTED' || slower) && !l.reason?.trim()) {
    return l.extra ? `${l.name}: say why it was done on a day off.` : `${l.name}: it didn't go as planned. Say why.`;
  }
  return null;
}

/** Part done, 0 to 100: worked over worked and still needed. 100 only with nothing left. */
export function percentDone(worked: number, left: number): number {
  if (worked <= 0) return 0;
  return left <= 0 ? 100 : Math.min(99, Math.round((100 * worked) / (worked + left)));
}

/** What a person has planned on a step for one day: their hours a day, or what is left over the days remaining. */
export function dayShare(left: number, perDay: number | null, day: Date, end: Date, dayMinutes: number, closed: ClosedDays): number {
  if (left <= 0) return 0;
  if (perDay !== null) return Math.min(left, perDay);
  let days = 0;
  for (let t = day.getTime(); t <= end.getTime(); t += 86_400_000) if (isWorkingDay(new Date(t), closed)) days++;
  // To the quarter hour, so nobody is planned 1.33 hours.
  return Math.min(left, dayMinutes, Math.ceil(left / Math.max(days, 1) / 15) * 15);
}

/**
 * Where the hours booked fall between the clock times, one step after another
 * in the card's order, around lunch. They start with ordinary time when they
 * fit before the clock-out, so clocking in early isn't charged as overtime.
 * The hours must already fit (`atWorkMinutes`).
 */
export function layOut<T>(clockIn: Date, clockOut: Date, workDate: string, rules: Lunch & Pick<TimeRules, 'ordinaryStart'>, lines: ReadonlyArray<{ minutes: number; what: T }>): Array<{ start: Date; end: Date; what: T }> {
  const MIN = 60_000;
  const lunchStart = localInstant(workDate, rules.lunchFrom).getTime();
  const lunchEnd = lunchStart + rules.lunchMinutes * MIN;
  const total = lines.reduce((s, l) => s + l.minutes, 0) * MIN;
  const fits = clockOut.getTime() - total - lunchWithin(clockIn, clockOut, workDate, rules);
  let at = Math.max(clockIn.getTime(), Math.min(localInstant(workDate, rules.ordinaryStart).getTime(), fits));
  const out: Array<{ start: Date; end: Date; what: T }> = [];
  for (const l of lines) {
    let left = l.minutes * MIN;
    while (left > 0) {
      if (at >= lunchStart && at < lunchEnd) at = lunchEnd;
      // With no lunch, nothing breaks the day.
      const until = at < lunchStart && lunchEnd > lunchStart ? Math.min(at + left, lunchStart) : at + left;
      out.push({ start: new Date(at), end: new Date(until), what: l.what });
      left -= until - at;
      at = until;
    }
  }
  return out;
}

