// The dates Job cards are shown for (ADR-074, C-6): a day, a week (Monday to
// Sunday), a month or dates of one's own. Days are South African calendar days
// (YYYY-MM-DD), as the server counts them.
import { addDays, endOfWeek, startOfWeek } from './dates';

export type RangeBy = 'day' | 'week' | 'month' | 'custom';
export interface DateRange { by: RangeBy; from: string; to: string }

/** The longest range the server answers for. */
const MAX_RANGE_DAYS = 184;

/** How many days a range takes in, both ends with it. */
const daysIn = (from: string, to: string) => (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;

/** The same date `n` months on, or the last of that month where it has no such date. */
function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}

/** The day, week or month a day falls in; its own day for dates of one's own, until others are given. */
export function rangeOf(by: RangeBy, day: string): DateRange {
  if (by === 'week') return { by, from: startOfWeek(day), to: endOfWeek(day) };
  if (by === 'month') {
    const from = `${day.slice(0, 7)}-01`;
    return { by, from, to: addDays(addMonths(from, 1), -1) };
  }
  return { by, from: day, to: day };
}

/** The range after this one (`n` 1) or before it (-1): as many days on, for dates of one's own. */
export function moveRange(r: DateRange, n: 1 | -1): DateRange {
  if (r.by === 'month') return rangeOf('month', addMonths(r.from, n));
  const by = n * daysIn(r.from, r.to);
  return { ...r, from: addDays(r.from, by), to: addDays(r.to, by) };
}

/** The three months that end today. */
export const lastThreeMonths = (today: string): DateRange => ({ by: 'custom', from: addDays(addMonths(today, -3), 1), to: today });

/** Why these dates can't be asked for, or null: the server's own checks. */
export function rangeProblem(from: string, to: string): string | null {
  if (!from || !to) return 'Give both dates.';
  // A year still being typed: "0002" on the way to 2026.
  if (from < '2000' || to < '2000') return 'Give dates from the year 2000.';
  if (to < from) return 'The last day is before the first.';
  return daysIn(from, to) > MAX_RANGE_DAYS ? `Choose at most ${MAX_RANGE_DAYS} days.` : null;
}

/** The day of a range to look at first: today if it is in it, else the nearest. */
export const dayOf = (r: { from: string; to: string }, today: string): string => (today < r.from ? r.from : today > r.to ? r.to : today);
