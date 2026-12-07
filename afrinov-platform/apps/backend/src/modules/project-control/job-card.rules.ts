// The rules of job cards that need no database (ADR-073): a card's cut-off,
// what a timesheet line needs, how much of a step is done, and where the hours
// fall in the day.
import { addWorkingDays, dayKey, isWorkingDay, parseDay, type ClosedDays } from '../../shared/working-days.js';
import { localInstant } from './time-rules.js';

/** Taken off every day at work: lunch. */
export const LUNCH_MINUTES = 60;
const LUNCH_FROM = 12 * 60;
/** Days in a row with nothing booked before the Director is shown it. */
export const IDLE_DAYS_FLAG = 7;

export type Outcome = 'FINISHED' | 'MORE_NEEDED' | 'NOT_STARTED';

/** Midnight at the end of the next working day: Monday's card closes on Tuesday night, Friday's on Monday night. */
export function cutOff(workDate: string, closed: ClosedDays): Date {
  const next = addWorkingDays(parseDay(workDate)!, 1, closed);
  return localInstant(dayKey(new Date(next.getTime() + 86_400_000)));
}

/** "2.5 h", for messages. */
export const hoursText = (minutes: number) => `${Number((minutes / 60).toFixed(2))} h`;

/** Minutes at work: clocked, less lunch; none without a clock-out. */
export function atWorkMinutes(clock: { clockIn: Date; clockOut: Date | null }): number {
  if (!clock.clockOut) return 0;
  return Math.max(0, Math.round((clock.clockOut.getTime() - clock.clockIn.getTime()) / 60_000) - LUNCH_MINUTES);
}

export interface LineFacts {
  name: string;
  plannedMinutes: number;
  workedMinutes: number | null;
  outcome: Outcome | null;
  leftMinutes: number | null;
  reason: string | null;
  /** What was still needed from this person before this card. */
  neededBefore: number;
}

/** What a line still needs before the timesheet is sent, or null. */
export function lineProblem(l: LineFacts): string | null {
  if (l.workedMinutes === null) return `${l.name}: put in the hours worked, or 0.`;
  if (!l.outcome) return `${l.name}: say whether it is finished.`;
  if (l.outcome === 'MORE_NEEDED' && !l.leftMinutes) return `${l.name}: how many hours are still needed?`;
  if (l.outcome === 'NOT_STARTED' && l.workedMinutes > 0) return `${l.name}: not started, but it has hours.`;
  if (l.outcome === 'FINISHED' && l.workedMinutes === 0) return `${l.name}: finished, but no hours worked.`;
  const slower = l.outcome === 'MORE_NEEDED' && l.leftMinutes! > Math.max(0, l.neededBefore - l.workedMinutes);
  if ((l.workedMinutes !== l.plannedMinutes || l.outcome === 'NOT_STARTED' || slower) && !l.reason?.trim()) {
    return `${l.name}: it didn't go as planned. Say why.`;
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
export function layOut<T>(clockIn: Date, clockOut: Date, workDate: string, ordinaryStart: number, lines: ReadonlyArray<{ minutes: number; what: T }>): Array<{ start: Date; end: Date; what: T }> {
  const MIN = 60_000;
  const lunchStart = localInstant(workDate, LUNCH_FROM).getTime();
  const lunchEnd = lunchStart + LUNCH_MINUTES * MIN;
  const total = lines.reduce((s, l) => s + l.minutes, 0) * MIN;
  const fits = clockOut.getTime() - total - (clockIn.getTime() < lunchEnd && clockOut.getTime() > lunchStart ? LUNCH_MINUTES * MIN : 0);
  let at = Math.max(clockIn.getTime(), Math.min(localInstant(workDate, ordinaryStart).getTime(), fits));
  const out: Array<{ start: Date; end: Date; what: T }> = [];
  for (const l of lines) {
    let left = l.minutes * MIN;
    while (left > 0) {
      if (at >= lunchStart && at < lunchEnd) at = lunchEnd;
      const until = at < lunchStart ? Math.min(at + left, lunchStart) : at + left;
      out.push({ start: new Date(at), end: new Date(until), what: l.what });
      left -= until - at;
      at = until;
    }
  }
  return out;
}

