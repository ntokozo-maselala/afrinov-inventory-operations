// Steps that follow one another (ADR-073): a step begins the working day after
// the last of those before it finishes. Pure: schedule-plan.service.ts applies it.
import { addWorkingDays, isWorkingDay, workingDaysBetween, type ClosedDays } from '../../shared/working-days.js';

const DAY = 86_400_000;

export interface PlanStep {
  id: string;
  baselineStart: Date | null;
  baselineEnd: Date | null;
  forecastStart: Date | null;
  forecastEnd: Date | null;
  actualStart: Date | null;
  actualEnd: Date | null;
  done: boolean;
  /** The steps that finish first. */
  after: string[];
  /** Who still has work on it: the minutes left, how many a day, and the first day they can do it. */
  crew: Array<{ left: number; perDay: number; from: Date }>;
}

/** The day itself if it is worked, else the next that is. */
export function workingFrom(day: Date, closed: ClosedDays): Date {
  let d = day;
  while (!isWorkingDay(d, closed)) d = new Date(d.getTime() + DAY);
  return d;
}

/** The steps with each after those it waits for; null when they wait for one another in a circle. */
export function inOrder<T extends { id: string; after: string[] }>(steps: readonly T[]): T[] | null {
  const left = new Map(steps.map((s) => [s.id, s]));
  const out: T[] = [];
  while (left.size) {
    const ready = [...left.values()].filter((s) => s.after.every((a) => !left.has(a)));
    if (!ready.length) return null;
    for (const s of ready) { out.push(s); left.delete(s.id); }
  }
  return out;
}

const max = (a: Date, b: Date) => (a > b ? a : b);
const latestOf = (days: Array<Date | null | undefined>) => days.reduce<Date | null>((m, d) => (d && (!m || d > m) ? d : m), null);

/** While planning: a step's planned dates follow those before it, keeping its length. */
export function plannedDates(steps: readonly PlanStep[], closed: ClosedDays): Map<string, { start: Date; end: Date }> {
  const out = new Map<string, { start: Date; end: Date }>();
  for (const s of inOrder(steps) ?? []) {
    const last = latestOf(s.after.map((a) => out.get(a)?.end));
    if (last) {
      const length = s.baselineStart && s.baselineEnd ? Math.max(0, workingDaysBetween(s.baselineStart, s.baselineEnd, closed)) : 0;
      const start = addWorkingDays(last, 1, closed);
      out.set(s.id, { start, end: addWorkingDays(start, length, closed) });
    } else if (s.baselineStart && s.baselineEnd) out.set(s.id, { start: s.baselineStart, end: s.baselineEnd });
  }
  return out;
}

/**
 * Once under way: when each step is now expected. A step follows those before
 * it, never sooner than planned. With `cards`, the hours people still need set
 * its end, and a step past its end moves on with today. Without them, only
 * steps that follow others move.
 */
export function expectedDates(steps: readonly PlanStep[], opts: { today: Date; closed: ClosedDays; cards: boolean }): Map<string, { start: Date; end: Date }> {
  const { closed, cards } = opts;
  const today = workingFrom(opts.today, closed);
  const out = new Map<string, { start: Date; end: Date }>();
  for (const s of inOrder(steps) ?? []) {
    if (s.done && s.actualStart && s.actualEnd) { out.set(s.id, { start: s.actualStart, end: s.actualEnd }); continue; }
    if (!s.baselineStart || !s.baselineEnd) continue;
    const length = Math.max(0, workingDaysBetween(s.baselineStart, s.baselineEnd, closed));
    const last = latestOf(s.after.map((a) => out.get(a)?.end));
    let start = s.actualStart ?? (last ? max(s.baselineStart, addWorkingDays(last, 1, closed)) : s.forecastStart ?? s.baselineStart);
    const working = cards ? s.crew.filter((c) => c.left > 0) : [];
    if (working.length && !s.actualStart) {
      const first = working.map((c) => c.from).reduce((a, b) => (a < b ? a : b));
      start = max(start, workingFrom(first, closed));
    }
    let end = last || working.length ? addWorkingDays(start, length, closed) : s.forecastEnd ?? addWorkingDays(start, length, closed);
    if (end < start) end = start;
    for (const c of working) {
      const from = workingFrom(max(start, c.from), closed);
      end = max(end, addWorkingDays(from, Math.ceil(c.left / c.perDay) - 1, closed));
    }
    if (cards && !working.length) end = max(end, today);
    out.set(s.id, { start, end });
  }
  return out;
}
