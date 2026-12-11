// The overtime rules (ADR-060), as the owner set them on 2 Dec 2026, with every
// figure read from Settings (projects.*):
//
//   weekday   before projects.ordinaryDayStart (07:00) or from
//             projects.overtimeFrom (17:00): overtime at weekdayOvertimeRate (1.5)
//             in between: ordinary time
//   Saturday  every minute overtime, at saturdayRate (1.5)
//   Sunday    every minute overtime, at sundayRate (2)
//   holiday   a day on projects.publicHolidays: every minute overtime, at
//             publicHolidayRate (2), whatever weekday it falls on
//   lunch     projects.lunchMinutes (60) from projects.lunchFrom (12:00), taken
//             off clocked time only as far as it covers it (job-card.rules.ts)
//
// Each minute is judged by the South African day and time it falls in (UTC+2
// all year, ADR-041), so a shift that crosses midnight is split there: Friday
// 22:00 to Saturday 02:00 is two hours of weekday overtime and two Saturday
// hours. Times are kept to the minute and never rounded; hours are minutes / 60.
// Money is rounded half up to cents once, on the stretch's total.
//
// A day is flagged, never refused, for: overtime past projects.overtimeUntil
// or past midnight (it then needs a note before it is submitted), and overtime
// above projects.dailyOvertimeLimit in the day or weeklyOvertimeLimit in its
// week, Monday to Sunday (the Basic Conditions of Employment Act's 3 and 10).
//
// Overtime here prices the time against the project at the trade's quoted rate
// (D5): it is not payroll, which stays outside the platform.
import { Prisma } from '@prisma/client';
import { parseClosedDays } from '../../shared/working-days.js';

const D = (v: Prisma.Decimal | number | string) => new Prisma.Decimal(v);
const MINUTE_MS = 60_000;
const DAY_MINUTES = 24 * 60;
/** South African time is UTC+2 all year. */
const OFFSET_MS = 2 * 60 * MINUTE_MS;

export interface TimeRules {
  /** Minutes after midnight: when ordinary weekday time starts. */
  ordinaryStart: number;
  /** Minutes after midnight: when weekday overtime starts. */
  overtimeFrom: number;
  /** Minutes after midnight, up to 1440 (24:00): the latest weekday overtime runs to. */
  overtimeUntil: number;
  /** Minutes after midnight: when lunch starts. */
  lunchFrom: number;
  /** How long lunch is, in minutes; 0 takes none off. */
  lunchMinutes: number;
  /** Multipliers of the hourly rate, as decimal text. */
  rates: { weekdayOvertime: string; saturday: string; sunday: string; holiday: string };
  /** Public holidays, YYYY-MM-DD. */
  holidays: ReadonlySet<string>;
  dailyLimitMinutes: number;
  weeklyLimitMinutes: number;
}

/** How a stretch of time divides, in minutes. */
export interface TimeSplit {
  ordinary: number;
  weekdayOvertime: number;
  saturday: number;
  sunday: number;
  holiday: number;
}

export const EMPTY_SPLIT: TimeSplit = { ordinary: 0, weekdayOvertime: 0, saturday: 0, sunday: 0, holiday: 0 };

/** The settings the rules read, in the order Settings shows them. */
export const TIME_RULE_KEYS = [
  'projects.ordinaryDayStart', 'projects.lunchFrom', 'projects.lunchMinutes', 'projects.overtimeFrom', 'projects.overtimeUntil',
  'projects.weekdayOvertimeRate', 'projects.saturdayRate', 'projects.sundayRate', 'projects.publicHolidayRate',
  'projects.publicHolidays', 'projects.dailyOvertimeLimit', 'projects.weeklyOvertimeLimit',
] as const;

const CLOCK = /^(\d{2}):(\d{2})$/;

/** "07:00" as minutes after midnight; "24:00" is 1440. Null for anything else. */
export function parseClock(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const m = CLOCK.exec(value.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (min > 59 || h > 24 || (h === 24 && min !== 0)) return null;
  return h * 60 + min;
}

/** Minutes after midnight as "07:00". */
export function clockText(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** The rules as Settings hold them now; a value missing or malformed falls back to the owner's default. */
export function readTimeRules(values: Record<string, unknown>): TimeRules {
  const holidaysText = values['projects.publicHolidays'];
  return {
    ordinaryStart: parseClock(values['projects.ordinaryDayStart']) ?? 7 * 60,
    overtimeFrom: parseClock(values['projects.overtimeFrom']) ?? 17 * 60,
    overtimeUntil: parseClock(values['projects.overtimeUntil']) ?? DAY_MINUTES,
    lunchFrom: parseClock(values['projects.lunchFrom']) ?? 12 * 60,
    lunchMinutes: Math.max(0, Math.round(num(values['projects.lunchMinutes'], 60))),
    rates: {
      weekdayOvertime: String(num(values['projects.weekdayOvertimeRate'], 1.5)),
      saturday: String(num(values['projects.saturdayRate'], 1.5)),
      sunday: String(num(values['projects.sundayRate'], 2)),
      holiday: String(num(values['projects.publicHolidayRate'], 2)),
    },
    holidays: parseClosedDays(typeof holidaysText === 'string' ? holidaysText : '').days,
    dailyLimitMinutes: Math.round(num(values['projects.dailyOvertimeLimit'], 3) * 60),
    weeklyLimitMinutes: Math.round(num(values['projects.weeklyOvertimeLimit'], 10) * 60),
  };
}

/** What a day's approval keeps of the rules it was judged by. */
export function rulesRecord(rules: TimeRules) {
  return {
    ordinaryDayStart: clockText(rules.ordinaryStart),
    overtimeFrom: clockText(rules.overtimeFrom),
    overtimeUntil: clockText(rules.overtimeUntil),
    lunchFrom: clockText(rules.lunchFrom),
    lunchMinutes: rules.lunchMinutes,
    rates: rules.rates,
    publicHolidays: [...rules.holidays].sort(),
    dailyOvertimeLimitHours: rules.dailyLimitMinutes / 60,
    weeklyOvertimeLimitHours: rules.weeklyLimitMinutes / 60,
  };
}

/**
 * The rules a day was approved under, which it keeps (`rulesRecord`), else
 * those in force now. A day approved before lunch settings were introduced
 * uses 12:00 for one hour.
 */
export function keptRules(kept: unknown, now: TimeRules): TimeRules {
  if (!kept || typeof kept !== 'object') return now;
  const k = kept as { ordinaryDayStart?: unknown; overtimeFrom?: unknown; overtimeUntil?: unknown; lunchFrom?: unknown; lunchMinutes?: unknown; publicHolidays?: unknown };
  const values: Partial<Record<(typeof TIME_RULE_KEYS)[number], unknown>> = {
    'projects.ordinaryDayStart': k.ordinaryDayStart, 'projects.overtimeFrom': k.overtimeFrom, 'projects.overtimeUntil': k.overtimeUntil,
    'projects.lunchFrom': k.lunchFrom, 'projects.lunchMinutes': k.lunchMinutes,
    'projects.publicHolidays': Array.isArray(k.publicHolidays) ? k.publicHolidays.join('\n') : '',
  };
  return readTimeRules(values);
}

/** The South African day (YYYY-MM-DD), weekday (0 Sunday) and minute of the day an instant falls in. */
export function localParts(at: Date): { day: string; weekday: number; minute: number } {
  const local = new Date(at.getTime() + OFFSET_MS);
  return {
    day: local.toISOString().slice(0, 10),
    weekday: local.getUTCDay(),
    minute: local.getUTCHours() * 60 + local.getUTCMinutes(),
  };
}

/** The instant a South African day starts, plus some minutes (may run into the next day). */
export function localInstant(day: string, minute = 0): Date {
  return new Date(Date.parse(`${day}T00:00:00.000+02:00`) + minute * MINUTE_MS);
}

const LOCAL_TIME = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/;

/** "2026-12-01T07:30", South African time, as an instant; null if it isn't a real time to the minute. */
export function parseLocalTime(value: string): Date | null {
  const m = LOCAL_TIME.exec(value.trim());
  if (!m) return null;
  const at = new Date(`${m[1]}T${m[2]}:${m[3]}:00.000+02:00`);
  if (Number.isNaN(at.getTime())) return null;
  const back = localParts(at);
  return back.day === m[1] && back.minute === Number(m[2]) * 60 + Number(m[3]) ? at : null;
}

/** An instant as "2026-12-01T07:30" in South African time. */
export function localTimeText(at: Date): string {
  const { day, minute } = localParts(at);
  return `${day}T${clockText(minute)}`;
}

/** Whether an instant falls exactly on a minute. */
export const onTheMinute = (at: Date) => at.getTime() % MINUTE_MS === 0;

type Category = keyof TimeSplit;

/** What a minute at this South African day and time is. */
function categoryOf(day: string, weekday: number, minute: number, rules: TimeRules): Category {
  if (rules.holidays.has(day)) return 'holiday';
  if (weekday === 0) return 'sunday';
  if (weekday === 6) return 'saturday';
  return minute >= rules.ordinaryStart && minute < rules.overtimeFrom ? 'ordinary' : 'weekdayOvertime';
}

/**
 * How the minutes from `start` to `end` divide under the rules. Walks the
 * stretch in pieces that end at midnight, the ordinary start or the overtime
 * start, whichever comes first, so no piece changes category part way.
 */
export function splitTime(start: Date, end: Date, rules: TimeRules): TimeSplit {
  const split: TimeSplit = { ...EMPTY_SPLIT };
  let t = start.getTime();
  const stop = end.getTime();
  while (t < stop) {
    const { day, weekday, minute } = localParts(new Date(t));
    const edges = [DAY_MINUTES, rules.ordinaryStart, rules.overtimeFrom].filter((e) => e > minute);
    const next = Math.min(stop, t + (Math.min(...edges) - minute) * MINUTE_MS);
    split[categoryOf(day, weekday, minute, rules)] += Math.round((next - t) / MINUTE_MS);
    t = next;
  }
  return split;
}

export const totalMinutes = (s: TimeSplit) => s.ordinary + s.weekdayOvertime + s.saturday + s.sunday + s.holiday;
export const overtimeMinutesOf = (s: TimeSplit) => totalMinutes(s) - s.ordinary;

export function addSplits(a: TimeSplit, b: TimeSplit): TimeSplit {
  return {
    ordinary: a.ordinary + b.ordinary,
    weekdayOvertime: a.weekdayOvertime + b.weekdayOvertime,
    saturday: a.saturday + b.saturday,
    sunday: a.sunday + b.sunday,
    holiday: a.holiday + b.holiday,
  };
}

/** Rand for the minutes at the hourly rate, each category at its multiplier, to the cent. */
export function splitCost(split: TimeSplit, hourlyRate: Prisma.Decimal | number | string, rules: Pick<TimeRules, 'rates'>): Prisma.Decimal {
  const weighted = D(split.ordinary)
    .plus(D(split.weekdayOvertime).times(rules.rates.weekdayOvertime))
    .plus(D(split.saturday).times(rules.rates.saturday))
    .plus(D(split.sunday).times(rules.rates.sunday))
    .plus(D(split.holiday).times(rules.rates.holiday));
  return weighted.times(D(hourlyRate)).dividedBy(60).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

/** Monday of the week (Monday to Sunday) a YYYY-MM-DD day is in. */
export function weekStart(day: string): string {
  const d = new Date(`${day}T00:00:00.000Z`);
  const back = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - back * DAY_MINUTES * MINUTE_MS).toISOString().slice(0, 10);
}

export interface DayFlags {
  /** Overtime minutes in this day. */
  overtimeMinutes: number;
  /** Overtime in the week (Monday to Sunday) this day is in, the other days counted as they are recorded. */
  weekOvertimeMinutes: number;
  /** Some time falls after the end of the work day: past midnight. */
  pastMidnight: boolean;
  /** Some weekday overtime on the work day runs after projects.overtimeUntil. */
  pastOvertimeWindow: boolean;
  overDailyLimit: boolean;
  overWeeklyLimit: boolean;
  /** A note is needed before it is submitted. */
  noteNeeded: boolean;
}

/**
 * What to flag on a day: its stretches (start, end), and the overtime minutes
 * of the other days of its week as recorded so far.
 */
export function dayFlags(
  workDate: string,
  stretches: Array<{ start: Date; end: Date }>,
  rules: TimeRules,
  otherDaysOvertimeMinutes: number,
  clockOut: Date | null = null,
): DayFlags {
  const split = stretches.reduce((s, x) => addSplits(s, splitTime(x.start, x.end, rules)), EMPTY_SPLIT);
  const overtime = overtimeMinutesOf(split);
  const nextDay = localInstant(workDate, DAY_MINUTES).getTime();
  const pastMidnight = stretches.some((x) => x.end.getTime() > nextDay) || (clockOut !== null && clockOut.getTime() > nextDay);
  // Weekday overtime after the window, on the work day itself (past midnight is its own flag).
  let pastOvertimeWindow = false;
  if (rules.overtimeUntil < DAY_MINUTES) {
    const windowEnd = localInstant(workDate, rules.overtimeUntil).getTime();
    const weekday = localParts(localInstant(workDate)).weekday;
    const isWeekday = weekday >= 1 && weekday <= 5 && !rules.holidays.has(workDate);
    pastOvertimeWindow = isWeekday && stretches.some((x) => x.end.getTime() > windowEnd && x.start.getTime() < nextDay);
  }
  const week = overtime + otherDaysOvertimeMinutes;
  return {
    overtimeMinutes: overtime,
    weekOvertimeMinutes: week,
    pastMidnight,
    pastOvertimeWindow,
    overDailyLimit: overtime > rules.dailyLimitMinutes,
    overWeeklyLimit: week > rules.weeklyLimitMinutes,
    noteNeeded: pastMidnight || pastOvertimeWindow,
  };
}
