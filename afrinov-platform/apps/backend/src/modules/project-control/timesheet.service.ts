// Timesheets (ADR-060): each person's working day, recorded by a timekeeper or
// the Workshop Manager and approved by someone who neither recorded nor
// changed it (the owner's answer of 2 Dec 2026).
//
// A day holds when the person clocked in and out (attendance) and the
// stretches of it spent on schedule steps (project time) or workshop
// activities (other work). What is between the clock times and not on a
// stretch is unbooked: breaks, or time not accounted for. Each stretch is
// split by the overtime rules (time-rules.ts) and priced at the person's trade
// every time the day is saved; approving it fixes the split, the rate and the
// rules it was judged by. Only an approved day counts as hours worked.
//
//   DRAFT ──submit──▶ SUBMITTED ──approve──▶ APPROVED
//     ▲                   │                     │
//     └──edit── RETURNED ◀┘ return (reason)     │ reopen (reason)
//                   ▲───────────────────────────┘
//
// Every step is a row of timesheet_events with the day as it stood after it;
// those rows are only added. The day's row is held FOR UPDATE for each change,
// and the row of every project it books time to FOR SHARE, so a project can't
// be completed between the check and the commit (project.service.ts holds it
// FOR UPDATE and refuses while any of its time waits for approval).
import { Prisma, type TimesheetEventKind, type TimesheetStatus } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { jobCardsFrom, jobCardsOn, settleSteps } from '../operations/schedule-plan.service.js';
import { Errors } from '../../shared/errors.js';
import { saToday } from '../../shared/dates.js';
import { DUTIES, actingAs, holdersOf, mayDo } from '../../shared/stand-ins.js';
import { isWorkingDay, parseClosedDays, parseDay, dayKey } from '../../shared/working-days.js';
import { SettingsService } from '../settings/settings.service.js';
import { dayHoldUp } from './job-card.rules.js';
import {
  EMPTY_SPLIT,
  TIME_RULE_KEYS,
  addSplits,
  dayFlags,
  localInstant,
  localParts,
  localTimeText,
  overtimeMinutesOf,
  parseLocalTime,
  readTimeRules,
  rulesRecord,
  splitCost,
  splitTime,
  weekStart,
  type TimeRules,
  type TimeSplit,
} from './time-rules.js';

type Tx = Prisma.TransactionClient;
const D = (v: Prisma.Decimal | number | string) => new Prisma.Decimal(v);

export interface EntryInput {
  /** South African time, "2026-12-01T07:00". */
  start: string;
  end: string;
  stepId?: string | null;
  activityId?: string | null;
  note?: string | null;
}

export interface DayInput {
  /** South African time, "2026-12-01T07:00": on the work date. */
  clockIn: string;
  /** Null while it is missing; needed to submit. */
  clockOut?: string | null;
  note?: string | null;
  entries: EntryInput[];
}

export interface CreateDayInput extends DayInput {
  recipientId: string;
  /** The day the shift began, YYYY-MM-DD. */
  workDate: string;
}

/** Who is asking, and what they may see. */
export interface TimeActor {
  id: string;
  /** view:project_budget: rand figures. */
  seesMoney: boolean;
}

/** People whose days are recorded: those who work with their hands, not machines or sites. */
export const PEOPLE_TYPES = ['WORKER', 'CONTRACTOR'] as const;
export const MAX_ENTRIES = 30;
/** Who approves a day: the Workshop Manager, and the Director standing in (as for project issues, ADR-043; ADR-090). */
export const TIME_APPROVER_ROLES = holdersOf(DUTIES.approveTime);
/** The note of a day approved as running late, with nothing said about it. */
const NO_LATE_REASON = 'Approved with no reason given for running late.';
const CLOSED_PROJECT = ['COMPLETED', 'CANCELLED'];
/** Steps on these schedules take time: started, or done since (a late entry for a finished step). */
const SCHEDULES_TAKING_TIME = ['ACTIVE', 'DONE'];

export async function timeRules(tx?: Tx): Promise<TimeRules> {
  return readTimeRules(await SettingsService.getValues([...TIME_RULE_KEYS], tx));
}

async function closedDays(tx?: Tx): Promise<ReadonlySet<string>> {
  const text = await SettingsService.getValue<string>('projects.closedDays', tx);
  return parseClosedDays(typeof text === 'string' ? text : '').days;
}

const DAY_INCLUDE = {
  recipient: { select: { id: true, name: true, type: true, userId: true, labourRate: { select: { id: true, role: true } } } },
  recordedBy: { select: { id: true, name: true } },
  submittedBy: { select: { id: true, name: true } },
  decidedBy: { select: { id: true, name: true } },
  jobCard: { select: { id: true } },
  entries: {
    orderBy: { startsAt: 'asc' },
    include: {
      step: {
        select: {
          id: true, name: true,
          schedule: { select: { id: true, name: true, projectNumber: true, project: { select: { name: true } } } },
          crew: { select: { recipientId: true } },
        },
      },
      activity: { select: { id: true, name: true } },
    },
  },
} as const;
type DayRow = Prisma.TimesheetGetPayload<{ include: typeof DAY_INCLUDE }>;
type EntryRow = DayRow['entries'][number];

const splitOf = (e: Pick<EntryRow, 'ordinaryMinutes' | 'weekdayOvertimeMinutes' | 'saturdayMinutes' | 'sundayMinutes' | 'holidayMinutes'>): TimeSplit => ({
  ordinary: e.ordinaryMinutes, weekdayOvertime: e.weekdayOvertimeMinutes, saturday: e.saturdayMinutes, sunday: e.sundayMinutes, holiday: e.holidayMinutes,
});

function entryView(e: EntryRow, recipientId: string, seesMoney: boolean) {
  return {
    id: e.id,
    start: localTimeText(e.startsAt),
    end: localTimeText(e.endsAt),
    minutes: e.minutes,
    step: e.step ? {
      id: e.step.id, name: e.step.name, scheduleId: e.step.schedule.id, scheduleName: e.step.schedule.name,
      projectNumber: e.step.schedule.projectNumber, projectName: e.step.schedule.project.name,
    } : null,
    activity: e.activity,
    /** Booked on a step this person isn't planned on: allowed, and shown. */
    offCrew: e.step ? !e.step.crew.some((c) => c.recipientId === recipientId) : false,
    note: e.note,
    split: splitOf(e),
    hourlyRate: seesMoney ? e.hourlyRate.toFixed(2) : null,
    cost: seesMoney ? e.cost.toFixed(2) : null,
  };
}

/** Minutes of attendance, work, project time and the rest; the day's split and cost. */
function dayTotals(t: Pick<DayRow, 'clockIn' | 'clockOut' | 'entries'>) {
  const worked = t.entries.reduce((s, e) => s + e.minutes, 0);
  const project = t.entries.filter((e) => e.stepId).reduce((s, e) => s + e.minutes, 0);
  const attendance = t.clockOut ? Math.round((t.clockOut.getTime() - t.clockIn.getTime()) / 60_000) : null;
  const split = t.entries.reduce((s, e) => addSplits(s, splitOf(e)), EMPTY_SPLIT);
  return {
    attendanceMinutes: attendance,
    workedMinutes: worked,
    projectMinutes: project,
    otherWorkMinutes: worked - project,
    /** Between the clock times and on no stretch: breaks, or time not accounted for. */
    unbookedMinutes: attendance === null ? null : attendance - worked,
    overtimeMinutes: overtimeMinutesOf(split),
    split,
    projectCost: t.entries.filter((e) => e.stepId).reduce((s, e) => s.plus(e.cost), D(0)),
  };
}

/**
 * Overtime minutes each day's person has on the other days of its week, as
 * recorded, keyed by timesheet id: one query for a whole list, so a list of
 * days doesn't ask once per row (cubic, PR #234).
 */
async function weekOvertimeOf(db: Tx | typeof prisma, days: ReadonlyArray<{ id: string; recipientId: string; workDate: Date }>): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!days.length) return out;
  const keys = days.map((t) => dayKey(t.workDate)).sort();
  const monday = weekStart(keys[0]!);
  const sunday = new Date(Date.parse(`${weekStart(keys[keys.length - 1]!)}T00:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10);
  const rows = await db.timeEntry.findMany({
    where: { timesheet: { recipientId: { in: [...new Set(days.map((t) => t.recipientId))] }, workDate: { gte: parseDay(monday)!, lte: parseDay(sunday)! } } },
    select: { ordinaryMinutes: true, weekdayOvertimeMinutes: true, saturdayMinutes: true, sundayMinutes: true, holidayMinutes: true, timesheet: { select: { recipientId: true, workDate: true } } },
  });
  // Overtime per person per day, then each day's week less the day itself.
  const perDay = new Map<string, number>();
  for (const r of rows) {
    const key = `${r.timesheet.recipientId}|${dayKey(r.timesheet.workDate)}`;
    perDay.set(key, (perDay.get(key) ?? 0) + overtimeMinutesOf(splitOf(r)));
  }
  for (const t of days) {
    const date = dayKey(t.workDate);
    const week = weekStart(date);
    let sum = 0;
    for (const [key, minutes] of perDay) {
      const [who, other] = key.split('|') as [string, string];
      if (who === t.recipientId && other !== date && weekStart(other) === week) sum += minutes;
    }
    out.set(t.id, sum);
  }
  return out;
}

/** Overtime minutes the person has on the other days of the week the day is in, as recorded. */
async function otherDaysOvertime(db: Tx | typeof prisma, recipientId: string, workDate: string, exceptId: string | null): Promise<number> {
  const monday = weekStart(workDate);
  const sunday = new Date(Date.parse(`${monday}T00:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10);
  const rows = await db.timeEntry.findMany({
    where: {
      timesheet: {
        recipientId,
        workDate: { gte: parseDay(monday)!, lte: parseDay(sunday)! },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
    },
    select: { ordinaryMinutes: true, weekdayOvertimeMinutes: true, saturdayMinutes: true, sundayMinutes: true, holidayMinutes: true, timesheet: { select: { workDate: true } } },
  });
  return rows.filter((r) => dayKey(r.timesheet.workDate) !== workDate).reduce((s, r) => s + overtimeMinutesOf(splitOf(r)), 0);
}

/** HR's clock times for the days waiting for approval, by timesheet id: the others don't need them. */
async function hrClocks(db: Tx | typeof prisma, days: ReadonlyArray<{ id: string; status: TimesheetStatus; recipientId: string; workDate: Date }>): Promise<Map<string, HrClock>> {
  const waiting = days.filter((t) => t.status === 'SUBMITTED');
  if (!waiting.length) return new Map();
  const rows = await db.clockTime.findMany({ where: { recipientId: { in: [...new Set(waiting.map((t) => t.recipientId))] }, workDate: { in: [...new Set(waiting.map((t) => t.workDate.getTime()))].map((t) => new Date(t)) } } });
  return new Map(waiting.flatMap((t) => { const r = rows.find((x) => x.recipientId === t.recipientId && x.workDate.getTime() === t.workDate.getTime()); return r ? [[t.id, r] as const] : []; }));
}
interface HrClock { clockIn: Date; clockOut: Date | null }

/** A day as the screens show it. `hr` and `weekOvertime`: HR's clock times, and the rest of its week's overtime, when a list has loaded them already. */
async function dayView(db: Tx | typeof prisma, t: DayRow, rules: TimeRules, actor: TimeActor, weekOvertime?: number, clocks?: Map<string, HrClock>) {
  const workDate = dayKey(t.workDate);
  const hr = (clocks ?? await hrClocks(db, [t])).get(t.id);
  const totals = dayTotals(t);
  const flags = dayFlags(workDate, t.entries.map((e) => ({ start: e.startsAt, end: e.endsAt })), rules,
    weekOvertime ?? await otherDaysOvertime(db, t.recipientId, workDate, t.id), t.clockOut);
  return {
    id: t.id,
    recipient: { id: t.recipient.id, name: t.recipient.name, type: t.recipient.type, trade: t.recipient.labourRate },
    workDate,
    status: t.status,
    clockIn: localTimeText(t.clockIn),
    clockOut: t.clockOut ? localTimeText(t.clockOut) : null,
    note: t.note,
    recordedBy: t.recordedBy,
    recordedAt: t.recordedAt.toISOString(),
    submittedBy: t.submittedBy,
    submittedAt: t.submittedAt?.toISOString() ?? null,
    decidedBy: t.decidedBy,
    decidedAt: t.decidedAt?.toISOString() ?? null,
    /** The decider stood in for the Workshop Manager (ADR-090); null when not known. */
    decidedStandIn: t.decidedStandIn,
    returnReason: t.returnReason,
    /** While it waits for approval: HR's clock times, kept as the day's once it is approved, and why it can't be yet. */
    hrClock: hr ? { in: localTimeText(hr.clockIn), out: hr.clockOut ? localTimeText(hr.clockOut) : null } : null,
    holdUp: t.status === 'SUBMITTED' ? dayHoldUp(hr, t.entries, rules) : null,
    entries: t.entries.map((e) => entryView(e, t.recipientId, actor.seesMoney)),
    totals: {
      attendanceMinutes: totals.attendanceMinutes,
      workedMinutes: totals.workedMinutes,
      projectMinutes: totals.projectMinutes,
      otherWorkMinutes: totals.otherWorkMinutes,
      unbookedMinutes: totals.unbookedMinutes,
      overtimeMinutes: totals.overtimeMinutes,
      split: totals.split,
      projectCost: actor.seesMoney ? totals.projectCost.toFixed(2) : null,
    },
    flags: { ...flags, missingClockOut: t.clockOut === null },
    /** The rules it was approved under; null until approved. */
    rules: t.rules,
  };
}
export type DayView = Awaited<ReturnType<typeof dayView>>;

/**
 * The day as it stands, for its events. `withMoney` false leaves out each
 * entry's rate and cost: the audit log is read by people who may not see them.
 */
function snapshot(t: Pick<DayRow, 'status' | 'clockIn' | 'clockOut' | 'note' | 'entries'>, withMoney = true) {
  return {
    status: t.status,
    clockIn: localTimeText(t.clockIn),
    clockOut: t.clockOut ? localTimeText(t.clockOut) : null,
    note: t.note,
    entries: t.entries.map((e) => ({
      start: localTimeText(e.startsAt), end: localTimeText(e.endsAt), minutes: e.minutes,
      stepId: e.stepId, activityId: e.activityId, note: e.note, split: splitOf(e),
      ...(withMoney ? { hourlyRate: e.hourlyRate.toFixed(2), cost: e.cost.toFixed(2) } : {}),
    })),
  };
}

/** An event's snapshot, its rates and costs blanked for someone who may not see money (as `entryView` does). */
function snapshotFor(raw: Prisma.JsonValue, seesMoney: boolean): Prisma.JsonValue {
  if (seesMoney || !raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const s = raw as { entries?: unknown };
  if (!Array.isArray(s.entries)) return raw;
  return { ...s, entries: s.entries.map((e) => (e && typeof e === 'object' ? { ...(e as object), hourlyRate: null, cost: null } : e)) } as Prisma.JsonValue;
}

/** `standIn` only on a decision (approved, returned, reopened): whether the actor stood in for the Workshop Manager (ADR-090). */
async function recordEvent(tx: Tx, timesheetId: string, kind: TimesheetEventKind, actorId: string, from: TimesheetStatus | null, reason: string | null, standIn: boolean | null = null): Promise<void> {
  const row = await tx.timesheet.findUniqueOrThrow({ where: { id: timesheetId }, include: DAY_INCLUDE });
  const last = await tx.timesheetEvent.findFirst({ where: { timesheetId }, orderBy: { seq: 'desc' }, select: { seq: true } });
  await tx.timesheetEvent.create({
    data: {
      timesheetId, seq: (last?.seq ?? 0) + 1, kind, actorId, fromStatus: from, toStatus: row.status, reason, standIn,
      snapshot: snapshot(row) as unknown as Prisma.InputJsonValue,
    },
  });
}

function cleanText(v: string | null | undefined, max: number, what: string): string | null {
  const t = v?.trim() ?? '';
  if (!t) return null;
  if (t.length > max) throw Errors.validation(`${what} can be at most ${max} characters.`);
  return t;
}

function time(value: string, what: string): Date {
  const at = parseLocalTime(value);
  if (!at) throw Errors.validation(`The ${what} must be a time as YYYY-MM-DDTHH:MM, South African time.`);
  return at;
}

/** Once job cards have started, hours are recorded and sent only by the person themselves (ADR-073). */
async function needOwnDay(tx: Tx, person: { name: string; userId: string | null }, actor: TimeActor): Promise<void> {
  if (person.userId === actor.id || !(await jobCardsOn(tx))) return;
  throw Errors.forbidden(`Job cards have started, so only ${person.name} records and sends their hours, on My job card.`);
}

/** The person, refused unless their days can be recorded: an active worker or contractor with a trade. */
async function personFor(tx: Tx, recipientId: string) {
  const p = await tx.recipient.findUnique({
    where: { id: recipientId },
    select: { id: true, name: true, type: true, active: true, userId: true, labourRateId: true, labourRate: { select: { hourlyRate: true } } },
  });
  if (!p) throw Errors.notFound('Recipient');
  if (!(PEOPLE_TYPES as readonly string[]).includes(p.type)) throw Errors.validation(`${p.name} isn't a person, so has no working day to record.`);
  if (!p.labourRateId || !p.labourRate) throw Errors.validation(`Give ${p.name} a trade on Recipients first: it prices their hours.`);
  return p as typeof p & { labourRateId: string; labourRate: { hourlyRate: Prisma.Decimal } };
}

interface CheckedEntry {
  startsAt: Date;
  endsAt: Date;
  minutes: number;
  stepId: string | null;
  activityId: string | null;
  note: string | null;
}

/**
 * The clock times and stretches checked: on the work date, whole minutes, a
 * shift under a day, stretches inside the clock times and not overlapping,
 * each on a step of a started schedule of an open project (held FOR SHARE) or
 * on an activity in use. The person's other days mustn't overlap this one.
 */
async function checkDay(
  tx: Tx, recipientId: string, workDate: string, input: DayInput, exceptId: string | null, keptActivities: ReadonlySet<string>,
  /** From a job card, issued while its schedules ran: one cancelled since still takes the hours. */
  fromCard = false,
): Promise<{ clockIn: Date; clockOut: Date | null; note: string | null; entries: CheckedEntry[] }> {
  const clockIn = time(input.clockIn, 'clock-in');
  if (localParts(clockIn).day !== workDate) throw Errors.validation('The clock-in is on the day being recorded.');
  const clockOut = input.clockOut ? time(input.clockOut, 'clock-out') : null;
  if (clockOut && clockOut <= clockIn) throw Errors.validation('The clock-out comes after the clock-in.');
  if (clockOut && clockOut.getTime() - clockIn.getTime() > 24 * 3_600_000) throw Errors.validation('A shift lasts at most 24 hours.');
  const latest = clockOut ?? new Date(clockIn.getTime() + 24 * 3_600_000);
  if (input.entries.length > MAX_ENTRIES) throw Errors.validation(`A day has at most ${MAX_ENTRIES} stretches.`);

  const entries: CheckedEntry[] = input.entries.map((e, i) => {
    const startsAt = time(e.start, `start of stretch ${i + 1}`);
    const endsAt = time(e.end, `end of stretch ${i + 1}`);
    if (endsAt <= startsAt) throw Errors.validation(`Stretch ${i + 1} ends after it starts.`);
    if (startsAt < clockIn || endsAt > latest) throw Errors.validation(`Stretch ${i + 1} falls outside the clock-in and clock-out.`);
    if (!e.stepId === !e.activityId) throw Errors.validation(`Stretch ${i + 1} is on a project step or a workshop activity: choose one.`);
    return {
      startsAt, endsAt, minutes: Math.round((endsAt.getTime() - startsAt.getTime()) / 60_000),
      stepId: e.stepId ?? null, activityId: e.activityId ?? null, note: cleanText(e.note, 500, `The note on stretch ${i + 1}`),
    };
  }).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  for (let i = 1; i < entries.length; i++) {
    if (entries[i]!.startsAt < entries[i - 1]!.endsAt) throw Errors.validation('Two stretches overlap: a person does one thing at a time.');
  }

  // Steps: started schedules of open projects, each project held until commit.
  const stepIds = [...new Set(entries.map((e) => e.stepId).filter((s): s is string => s !== null))];
  if (stepIds.length) {
    const steps = await tx.projectStep.findMany({
      where: { id: { in: stepIds } },
      select: { id: true, name: true, schedule: { select: { status: true, name: true, projectNumber: true } } },
    });
    if (steps.length !== stepIds.length) throw Errors.validation('A stretch is on a step that no longer exists.');
    for (const projectNumber of [...new Set(steps.map((s) => s.schedule.projectNumber))].sort()) {
      await tx.$queryRaw`SELECT 1 FROM "projects" WHERE "project_number" = ${projectNumber} FOR SHARE`;
      const p = await tx.project.findUniqueOrThrow({ where: { projectNumber }, select: { status: true, active: true } });
      if (!p.active || CLOSED_PROJECT.includes(p.status)) throw Errors.validation(`Project ${projectNumber} is closed, so no more time is booked to it.`);
    }
    for (const s of steps) {
      if (!SCHEDULES_TAKING_TIME.includes(s.schedule.status) && !(fromCard && s.schedule.status === 'CANCELLED')) {
        throw Errors.validation(`${s.name} is on ${s.schedule.name}, which ${s.schedule.status === 'PLANNING' ? "hasn't started: start it first" : 'is cancelled'}.`);
      }
    }
  }
  const activityIds = [...new Set(entries.map((e) => e.activityId).filter((a): a is string => a !== null))];
  if (activityIds.length) {
    const activities = await tx.workActivity.findMany({ where: { id: { in: activityIds } }, select: { id: true, name: true, active: true } });
    if (activities.length !== activityIds.length) throw Errors.validation('A stretch is on an activity that no longer exists.');
    const retired = activities.find((a) => !a.active && !keptActivities.has(a.id));
    if (retired) throw Errors.validation(`${retired.name} is no longer in use.`);
  }

  // Another day of the same person mustn't overlap this one (a night shift into the next day).
  const near = await tx.timesheet.findMany({
    where: {
      recipientId,
      workDate: { gte: parseDay(dayKey(new Date(Date.parse(`${workDate}T00:00:00Z`) - 86_400_000)))!, lte: parseDay(dayKey(new Date(Date.parse(`${workDate}T00:00:00Z`) + 86_400_000)))! },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { workDate: true, clockIn: true, clockOut: true, entries: { select: { endsAt: true } } },
  });
  for (const other of near) {
    const otherEnd = other.clockOut ?? other.entries.reduce((m, e) => (e.endsAt > m ? e.endsAt : m), other.clockIn);
    const thisEnd = clockOut ?? entries.reduce((m, e) => (e.endsAt > m ? e.endsAt : m), clockIn);
    if (clockIn < otherEnd && other.clockIn < thisEnd) {
      throw Errors.validation(`This overlaps the day recorded for ${dayKey(other.workDate)}.`);
    }
  }
  return { clockIn, clockOut, note: cleanText(input.note, 1000, 'The note'), entries };
}

/** Writes the stretches, each split and priced at the person's trade now. */
async function writeEntries(tx: Tx, timesheetId: string, entries: CheckedEntry[], person: { labourRateId: string; labourRate: { hourlyRate: Prisma.Decimal } }, rules: TimeRules): Promise<void> {
  await tx.timeEntry.deleteMany({ where: { timesheetId } });
  if (!entries.length) return;
  await tx.timeEntry.createMany({
    data: entries.map((e) => {
      const split = splitTime(e.startsAt, e.endsAt, rules);
      return {
        timesheetId, startsAt: e.startsAt, endsAt: e.endsAt, minutes: e.minutes, stepId: e.stepId, activityId: e.activityId, note: e.note,
        ordinaryMinutes: split.ordinary, weekdayOvertimeMinutes: split.weekdayOvertime, saturdayMinutes: split.saturday,
        sundayMinutes: split.sunday, holidayMinutes: split.holiday,
        labourRateId: person.labourRateId, hourlyRate: person.labourRate.hourlyRate,
        cost: splitCost(split, person.labourRate.hourlyRate, rules),
      };
    }),
  });
}

/** The day's row held for the change, refused unless it is in one of `states`. */
async function heldDay(tx: Tx, id: string, states: TimesheetStatus[], doing: string): Promise<DayRow> {
  await tx.$queryRaw`SELECT 1 FROM "timesheets" WHERE "id" = ${id} FOR UPDATE`;
  const t = await tx.timesheet.findUnique({ where: { id }, include: DAY_INCLUDE });
  if (!t) throw Errors.notFound('Timesheet');
  if (t.jobCard) throw Errors.invalidState(`${t.recipient.name}'s day of ${dayKey(t.workDate)} comes from their job card: change it there.`);
  if (!states.includes(t.status)) {
    throw Errors.invalidState(`${t.recipient.name}'s day of ${dayKey(t.workDate)} is ${STATUS_WORDS[t.status]}, so it can't be ${doing}.`, { status: t.status });
  }
  return t;
}

const STATUS_WORDS: Record<TimesheetStatus, string> = { DRAFT: 'a draft', SUBMITTED: 'waiting for approval', RETURNED: 'sent back', APPROVED: 'approved' };

/** Holds the rows of the projects a day books time to, so none is completed while its time is decided. */
async function holdProjectsOf(tx: Tx, t: DayRow): Promise<void> {
  for (const projectNumber of [...new Set(t.entries.flatMap((e) => (e.step ? [e.step.schedule.projectNumber] : [])))].sort()) {
    await tx.$queryRaw`SELECT 1 FROM "projects" WHERE "project_number" = ${projectNumber} FOR SHARE`;
  }
}

export async function rolesOf(tx: Tx | typeof prisma, userId: string): Promise<string[]> {
  const user = await tx.user.findUnique({ where: { id: userId }, select: { roles: { select: { role: { select: { name: true } } } } } });
  return (user?.roles ?? []).map((r) => r.role.name);
}

/**
 * Refused unless the actor may decide on this day: the Workshop Manager or the
 * Director, who neither recorded, changed nor submitted it, and isn't the
 * person whose day it is. Says whether they stand in (ADR-090).
 */
async function checkDecider(tx: Tx, t: DayRow, actorId: string): Promise<{ standIn: boolean }> {
  const acting = actingAs(DUTIES.approveTime, await rolesOf(tx, actorId));
  if (!acting) throw Errors.forbidden('Only the Workshop Manager, or the Director standing in, approves a working day.');
  if (t.recipient.userId === actorId) throw Errors.forbidden('This is your own working day, so someone else decides on it.');
  const hands = await tx.timesheetEvent.findFirst({ where: { timesheetId: t.id, actorId, kind: { in: ['RECORDED', 'CHANGED', 'SUBMITTED'] } }, select: { id: true } });
  if (hands) throw Errors.forbidden('You recorded or changed this day, so someone else decides on it.');
  return acting;
}

/**
 * The days of a list this actor may decide on, by id: the rule checkDecider
 * enforces, read for many days in one query, so a screen offers Approve, Send
 * back and Reopen only where they would be accepted.
 */
async function decidableIds(db: Tx | typeof prisma, days: ReadonlyArray<{ id: string; recipient: { userId: string | null } }>, actorId: string): Promise<Set<string>> {
  if (!days.length) return new Set();
  if (!mayDo(DUTIES.approveTime, await rolesOf(db, actorId))) return new Set();
  const hands = new Set((await db.timesheetEvent.findMany({
    where: { timesheetId: { in: days.map((d) => d.id) }, actorId, kind: { in: ['RECORDED', 'CHANGED', 'SUBMITTED'] } },
    select: { timesheetId: true },
  })).map((e) => e.timesheetId));
  return new Set(days.filter((d) => !hands.has(d.id) && d.recipient.userId !== actorId).map((d) => d.id));
}

export const TimesheetService = {
  async get(id: string, actor: TimeActor): Promise<DayView> {
    const t = await prisma.timesheet.findUnique({ where: { id }, include: DAY_INCLUDE });
    if (!t) throw Errors.notFound('Timesheet');
    return dayView(prisma, t, await timeRules(), actor);
  },

  /** Every step of a day, oldest first; rates and costs only for someone who may see money. */
  async history(id: string, actor: Pick<TimeActor, 'seesMoney'>) {
    if (!(await prisma.timesheet.findUnique({ where: { id }, select: { id: true } }))) throw Errors.notFound('Timesheet');
    const rows = await prisma.timesheetEvent.findMany({ where: { timesheetId: id }, orderBy: { seq: 'asc' }, include: { actor: { select: { id: true, name: true } } } });
    return rows.map((r) => ({ seq: r.seq, kind: r.kind, at: r.at.toISOString(), actor: r.actor, fromStatus: r.fromStatus, toStatus: r.toStatus, reason: r.reason, standIn: r.standIn, snapshot: snapshotFor(r.snapshot, actor.seesMoney) }));
  },

  /** Days in a range, filtered, newest first; at most 500. */
  async list(filter: { from: string; to: string; status?: TimesheetStatus; recipientId?: string }, actor: TimeActor) {
    const rows = await prisma.timesheet.findMany({
      where: {
        workDate: { gte: parseDay(filter.from)!, lte: parseDay(filter.to)! },
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.recipientId ? { recipientId: filter.recipientId } : {}),
      },
      include: DAY_INCLUDE,
      orderBy: [{ workDate: 'desc' }, { recipient: { name: 'asc' } }],
      take: 500,
    });
    const rules = await timeRules();
    const [week, clocks] = await Promise.all([weekOvertimeOf(prisma, rows), hrClocks(prisma, rows)]);
    return Promise.all(rows.map((t) => dayView(prisma, t, rules, actor, week.get(t.id), clocks)));
  },

  async create(input: CreateDayInput, actor: TimeActor, tx: Tx): Promise<DayView> {
    const workDate = input.workDate.trim();
    if (!parseDay(workDate)) throw Errors.validation('The day is a date as YYYY-MM-DD.');
    if (workDate > saToday()) throw Errors.validation("A day is recorded once it has begun, not ahead.");
    const person = await personFor(tx, input.recipientId);
    await needOwnDay(tx, person, actor);
    // An inactive person isn't on the day sheet, so no new day is recorded for them;
    // a day recorded before they were made inactive can still be corrected.
    if (!person.active) throw Errors.validation(`${person.name} is inactive, so no new working day is recorded for them.`);
    const existing = await tx.timesheet.findUnique({ where: { recipientId_workDate: { recipientId: input.recipientId, workDate: parseDay(workDate)! } }, select: { id: true } });
    if (existing) throw Errors.conflict(`${person.name}'s day of ${workDate} is already recorded: open it instead.`, { timesheetId: existing.id });
    // From then on, work is only what a manager gave out (ADR-074): weekends too.
    const cardsFrom = await jobCardsFrom(tx);
    if (cardsFrom && workDate >= cardsFrom) throw Errors.conflict(`Job cards cover this day, so no hours are recorded without one. The project's manager gives out the work.`);
    // Shared with the morning's cards (job-card.job.ts), so nobody gets a card and a day both.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock_shared(hashtext('afrinov:job-cards'))::text`;
    if (await tx.jobCard.findUnique({ where: { recipientId_workDate: { recipientId: input.recipientId, workDate: parseDay(workDate)! } }, select: { id: true } })) {
      throw Errors.conflict(`${person.name} has a job card for ${workDate}: fill in the timesheet beside it.`);
    }
    if (await tx.absence.count({ where: { recipientId: input.recipientId, workDate: parseDay(workDate)! } })) {
      throw Errors.conflict(`${person.name} is marked on leave, sick or absent on ${workDate}. HR clears that first.`);
    }
    const rules = await timeRules(tx);
    const day = await checkDay(tx, input.recipientId, workDate, input, null, new Set());
    let created;
    try {
      created = await tx.timesheet.create({
        data: { recipientId: input.recipientId, workDate: parseDay(workDate)!, clockIn: day.clockIn, clockOut: day.clockOut, note: day.note, recordedById: actor.id },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw Errors.conflict(`${person.name}'s day of ${workDate} has just been recorded by someone else: open it instead.`);
      }
      throw err;
    }
    await writeEntries(tx, created.id, day.entries, person, rules);
    await recordEvent(tx, created.id, 'RECORDED', actor.id, null, null);
    const row = await tx.timesheet.findUniqueOrThrow({ where: { id: created.id }, include: DAY_INCLUDE });
    return dayView(tx, row, rules, actor);
  },

  /** Changes a draft, or a day sent back, as a whole. */
  async update(id: string, input: DayInput, actor: TimeActor): Promise<DayView> {
    return prisma.$transaction(async (tx) => {
      const t = await heldDay(tx, id, ['DRAFT', 'RETURNED'], 'changed');
      await needOwnDay(tx, t.recipient, actor);
      const person = await personFor(tx, t.recipientId);
      const rules = await timeRules(tx);
      const kept = new Set(t.entries.map((e) => e.activityId).filter((a): a is string => a !== null));
      const day = await checkDay(tx, t.recipientId, dayKey(t.workDate), input, t.id, kept);
      await tx.timesheet.update({ where: { id }, data: { clockIn: day.clockIn, clockOut: day.clockOut, note: day.note } });
      await writeEntries(tx, id, day.entries, person, rules);
      await recordEvent(tx, id, 'CHANGED', actor.id, t.status, null);
      return dayView(tx, await tx.timesheet.findUniqueOrThrow({ where: { id }, include: DAY_INCLUDE }), rules, actor);
    });
  },

  /** Sends a day on for approval: its clock-out is in, it has a stretch, and a note if it runs late. */
  async submit(id: string, actor: TimeActor, tx: Tx): Promise<DayView> {
    const t = await heldDay(tx, id, ['DRAFT', 'RETURNED'], 'submitted');
    await needOwnDay(tx, t.recipient, actor);
    await holdProjectsOf(tx, t);
    if (!t.clockOut) throw Errors.validation('Add the clock-out before submitting the day.');
    if (t.entries.length === 0) throw Errors.validation('Say what the time went on: add at least one stretch.');
    const rules = await timeRules(tx);
    const view = await dayView(tx, t, rules, actor);
    if (view.flags.noteNeeded && !t.note) {
      throw Errors.validation(view.flags.pastMidnight ? 'The day runs past midnight: add a note saying why.' : 'The day runs past the overtime window: add a note saying why.');
    }
    // Recomputed with the rules in force now, so what is approved is what is shown.
    await writeEntries(tx, id, t.entries.map((e) => ({ startsAt: e.startsAt, endsAt: e.endsAt, minutes: e.minutes, stepId: e.stepId, activityId: e.activityId, note: e.note })), await personFor(tx, t.recipientId), rules);
    await tx.timesheet.update({ where: { id }, data: { status: 'SUBMITTED', submittedById: actor.id, submittedAt: new Date() } });
    await recordEvent(tx, id, 'SUBMITTED', actor.id, t.status, null);
    return dayView(tx, await tx.timesheet.findUniqueOrThrow({ where: { id }, include: DAY_INCLUDE }), rules, actor);
  },

  /**
   * Approves a submitted day: its split, rate and rules are fixed from here. It
   * waits for HR's clock times as a job card does (ADR-074), and keeps those,
   * not the ones typed with the day.
   */
  async approve(id: string, actor: TimeActor, tx: Tx): Promise<DayView> {
    const t = await heldDay(tx, id, ['SUBMITTED'], 'approved');
    const { standIn } = await checkDecider(tx, t, actor.id);
    await holdProjectsOf(tx, t);
    for (const e of t.entries) {
      if (e.step) {
        const p = await tx.project.findUniqueOrThrow({ where: { projectNumber: e.step.schedule.projectNumber }, select: { status: true, active: true } });
        if (!p.active || CLOSED_PROJECT.includes(p.status)) throw Errors.invalidState(`Project ${e.step.schedule.projectNumber} is closed, so its time can't be approved now.`);
      }
    }
    const rules = await timeRules(tx);
    const hr = (await hrClocks(tx, [t])).get(id);
    const problem = dayHoldUp(hr, t.entries, rules);
    if (problem) throw Errors.invalidState(problem);
    // HR's times may reach into the day before or after.
    const day = await checkDay(tx, t.recipientId, dayKey(t.workDate), {
      clockIn: localTimeText(hr!.clockIn), clockOut: localTimeText(hr!.clockOut!), note: t.note,
      entries: t.entries.map((e) => ({ start: localTimeText(e.startsAt), end: localTimeText(e.endsAt), stepId: e.stepId, activityId: e.activityId, note: e.note })),
    }, id, new Set(t.entries.flatMap((e) => e.activityId ?? [])), true);
    const flags = dayFlags(dayKey(t.workDate), t.entries.map((e) => ({ start: e.startsAt, end: e.endsAt })), rules, 0, day.clockOut);
    const person = await tx.recipient.findUniqueOrThrow({ where: { id: t.recipientId }, select: { labourRateId: true, labourRate: { select: { hourlyRate: true } } } });
    if (!person.labourRateId || !person.labourRate) throw Errors.validation(`${t.recipient.name} has no trade now: give them one on Recipients first.`);
    // The trade's rate and the rules on the day it is approved (D5): booked hours are priced when booked.
    await writeEntries(tx, id, t.entries.map((e) => ({ startsAt: e.startsAt, endsAt: e.endsAt, minutes: e.minutes, stepId: e.stepId, activityId: e.activityId, note: e.note })),
      { labourRateId: person.labourRateId, labourRate: person.labourRate }, rules);
    await tx.timesheet.update({
      where: { id },
      data: {
        status: 'APPROVED', clockIn: day.clockIn, clockOut: day.clockOut, note: t.note ?? (flags.noteNeeded ? NO_LATE_REASON : null),
        decidedById: actor.id, decidedAt: new Date(), decidedStandIn: standIn, returnReason: null, rules: rulesRecord(rules) as unknown as Prisma.InputJsonValue,
      },
    });
    await recordEvent(tx, id, 'APPROVED', actor.id, t.status, null, standIn);
    await settleSteps(tx, t.entries.flatMap((e) => e.stepId ?? []));
    return dayView(tx, await tx.timesheet.findUniqueOrThrow({ where: { id }, include: DAY_INCLUDE }), rules, actor);
  },

  /**
   * Sends a submitted day back to be put right, or reopens an approved one,
   * with the reason. Either way it is open again: it no longer counts until it
   * is approved again, and its history keeps what was approved.
   */
  async sendBack(id: string, reason: string, actor: TimeActor, tx: Tx, reopening: boolean): Promise<DayView> {
    const why = cleanText(reason, 500, 'The reason');
    if (!why) throw Errors.validation(reopening ? 'Say what needs correcting.' : 'Say what to put right.');
    const t = await heldDay(tx, id, reopening ? ['APPROVED'] : ['SUBMITTED'], reopening ? 'reopened' : 'sent back');
    const { standIn } = await checkDecider(tx, t, actor.id);
    await holdProjectsOf(tx, t);
    if (reopening) {
      for (const e of t.entries) {
        if (!e.step) continue;
        const p = await tx.project.findUniqueOrThrow({ where: { projectNumber: e.step.schedule.projectNumber }, select: { status: true } });
        if (CLOSED_PROJECT.includes(p.status)) throw Errors.invalidState(`Project ${e.step.schedule.projectNumber} is closed, so its approved time stays as it is.`);
      }
    }
    await tx.timesheet.update({ where: { id }, data: { status: 'RETURNED', decidedById: actor.id, decidedAt: new Date(), decidedStandIn: standIn, returnReason: why, rules: Prisma.DbNull } });
    await recordEvent(tx, id, reopening ? 'REOPENED' : 'RETURNED', actor.id, t.status, why, standIn);
    if (reopening) await settleSteps(tx, t.entries.flatMap((e) => e.stepId ?? []));
    return dayView(tx, await tx.timesheet.findUniqueOrThrow({ where: { id }, include: DAY_INCLUDE }), await timeRules(tx), actor);
  },

  /** Deletes a draft never sent on: recorded for the wrong person or day. */
  async discard(id: string, actorId: string): Promise<void> {
    await prisma.$transaction(async (tx) => {
      const t = await heldDay(tx, id, ['DRAFT'], 'deleted');
      if (await tx.timesheetEvent.findFirst({ where: { timesheetId: id, kind: 'SUBMITTED' }, select: { id: true } })) {
        throw Errors.invalidState('This day has been submitted before, so it is kept: change it instead.');
      }
      await tx.auditLogEntry.create({
        data: { actorId, action: 'TIMESHEET_DISCARD', entityType: 'Timesheet', entityId: id, before: snapshot(t, false) as unknown as Prisma.InputJsonValue, after: Prisma.JsonNull },
      });
      await tx.timesheet.delete({ where: { id } });
    });
  },

  /**
   * The day sheet: everyone whose day is recorded (active workers and
   * contractors with a trade), each with their day if it is recorded, and what
   * the plan suggests for them: the steps under way today they are on, with
   * what is left of their hours spread over the step's remaining working days.
   * A suggestion is never counted until a day is recorded and approved.
   */
  async daySheet(workDate: string, actor: TimeActor) {
    if (!parseDay(workDate)) throw Errors.validation('The day is a date as YYYY-MM-DD.');
    const [people, rules, closed, hoursPerDay] = await Promise.all([
      prisma.recipient.findMany({
        where: { active: true, type: { in: [...PEOPLE_TYPES] }, labourRateId: { not: null } },
        select: { id: true, name: true, type: true, userId: true, labourRate: { select: { id: true, role: true } } },
        orderBy: { name: 'asc' },
      }),
      timeRules(), closedDays(), SettingsService.getValue<number>('projects.hoursPerDay'),
    ]);
    const day = parseDay(workDate)!;
    const recorded = await prisma.timesheet.findMany({ where: { workDate: day }, include: DAY_INCLUDE });
    const byPerson = new Map(recorded.map((t) => [t.recipientId, t]));
    // Crew on steps under way on the day: schedule started, step not done, the day within its expected dates.
    const crew = await prisma.projectStepCrew.findMany({
      where: {
        recipient: { active: true },
        step: {
          progress: { lt: 100 },
          schedule: { status: 'ACTIVE', project: { active: true, status: { notIn: CLOSED_PROJECT } } },
        },
      },
      select: {
        recipientId: true, plannedHours: true,
        step: {
          select: {
            id: true, name: true, baselineStart: true, baselineEnd: true, forecastStart: true, forecastEnd: true,
            schedule: { select: { id: true, name: true, projectNumber: true } },
          },
        },
      },
    });
    const under = crew.filter((c) => {
      const start = c.step.forecastStart ?? c.step.baselineStart;
      const end = c.step.forecastEnd ?? c.step.baselineEnd;
      return start && end && start <= day && day <= end;
    });
    const booked = await bookedMinutes(under.map((c) => ({ stepId: c.step.id, recipientId: c.recipientId })), null);
    const cap = typeof hoursPerDay === 'number' ? hoursPerDay : 8;
    const suggestions = new Map<string, Array<{ stepId: string; stepName: string; scheduleName: string; projectNumber: string; hours: string; leftHours: string }>>();
    for (const c of under) {
      const end = (c.step.forecastEnd ?? c.step.baselineEnd)!;
      const left = D(c.plannedHours).minus(D(booked.get(`${c.step.id}:${c.recipientId}`) ?? 0).dividedBy(60));
      if (left.lte(0)) continue;
      // Working days from this day to the step's end, this day included.
      let days = 0;
      for (let d = day.getTime(); d <= end.getTime(); d += 86_400_000) if (isWorkingDay(new Date(d), closed)) days++;
      const per = Prisma.Decimal.min(left.dividedBy(Math.max(days, 1)), D(cap)).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      const list = suggestions.get(c.recipientId) ?? [];
      list.push({ stepId: c.step.id, stepName: c.step.name, scheduleName: c.step.schedule.name, projectNumber: c.step.schedule.projectNumber, hours: per.toFixed(2), leftHours: left.toFixed(2) });
      suggestions.set(c.recipientId, list);
    }
    const [week, clocks] = await Promise.all([weekOvertimeOf(prisma, recorded), hrClocks(prisma, recorded)]);
    const decides = await decidableIds(prisma, recorded, actor.id);
    const view = async (t: DayRow) => ({ ...(await dayView(prisma, t, rules, actor, week.get(t.id), clocks)), canDecide: decides.has(t.id) });
    const cardsOn = await jobCardsOn();
    const rows = [];
    for (const p of people) {
      const t = byPerson.get(p.id);
      rows.push({
        recipient: { id: p.id, name: p.name, type: p.type, trade: p.labourRate },
        timesheet: t ? await view(t) : null,
        suggestions: suggestions.get(p.id) ?? [],
        /** Whether the one asking may record it: once job cards have started, only their own. */
        canRecord: !cardsOn || p.userId === actor.id,
      });
    }
    return {
      workDate,
      workingDay: isWorkingDay(day, closed),
      ordinaryDayStart: localTimeText(localInstant(workDate, rules.ordinaryStart)),
      overtimeFrom: localTimeText(localInstant(workDate, rules.overtimeFrom)),
      people: rows,
      // Days recorded for people no longer on the list (made inactive since, or their trade removed).
      others: await Promise.all(recorded.filter((t) => !people.some((p) => p.id === t.recipientId)).map(view)),
    };
  },

  /**
   * Working days in a range with someone's day not recorded: each active
   * worker or contractor with a trade, for each working day from the later of
   * `from` and the day they were added, up to today. A prompt, not a rule:
   * leave isn't recorded in the platform.
   */
  async missing(from: string, to: string) {
    const today = saToday();
    const last = to < today ? to : today;
    const [people, closed] = await Promise.all([
      prisma.recipient.findMany({
        where: { active: true, type: { in: [...PEOPLE_TYPES] }, labourRateId: { not: null } },
        select: { id: true, name: true, createdAt: true, labourRate: { select: { role: true } } },
        orderBy: { name: 'asc' },
      }),
      closedDays(),
    ]);
    const recorded = await prisma.timesheet.findMany({
      where: { workDate: { gte: parseDay(from)!, lte: parseDay(last)! } },
      select: { recipientId: true, workDate: true },
    });
    // A day on a job card is followed up there (ADR-073).
    recorded.push(...await prisma.jobCard.findMany({
      where: { workDate: { gte: parseDay(from)!, lte: parseDay(last)! } },
      select: { recipientId: true, workDate: true },
    }));
    const has = new Set(recorded.map((r) => `${r.recipientId}:${dayKey(r.workDate)}`));
    const days: string[] = [];
    for (let d = parseDay(from)!.getTime(); d <= parseDay(last)!.getTime(); d += 86_400_000) {
      if (isWorkingDay(new Date(d), closed)) days.push(dayKey(new Date(d)));
    }
    const out = [];
    for (const day of days) {
      const missingPeople = people.filter((p) => localParts(p.createdAt).day <= day && !has.has(`${p.id}:${day}`));
      if (missingPeople.length) out.push({ workDate: day, people: missingPeople.map((p) => ({ id: p.id, name: p.name, trade: p.labourRate?.role ?? null })) });
    }
    return { from, to: last, workingDays: days.length, people: people.length, missing: out };
  },

  /**
   * The steps time can be booked to: those of started schedules of open
   * projects, by project, then schedule, then position. A step of a schedule
   * since marked done still takes a late entry, but isn't offered.
   */
  async bookableSteps() {
    const steps = await prisma.projectStep.findMany({
      where: { schedule: { status: 'ACTIVE', project: { active: true, status: { notIn: CLOSED_PROJECT } } } },
      select: { id: true, name: true, position: true, progress: true, schedule: { select: { id: true, name: true, projectNumber: true, project: { select: { name: true } } } } },
      orderBy: [{ schedule: { projectNumber: 'asc' } }, { schedule: { name: 'asc' } }, { position: 'asc' }],
    });
    return steps.map((s) => ({
      stepId: s.id, stepName: s.name, done: s.progress >= 100,
      scheduleId: s.schedule.id, scheduleName: s.schedule.name, projectNumber: s.schedule.projectNumber, projectName: s.schedule.project.name,
    }));
  },

  /** Days waiting for a decision, oldest first, each saying whether this person may decide on it. */
  async waiting(actor: TimeActor) {
    const rows = await prisma.timesheet.findMany({ where: { status: 'SUBMITTED' }, include: DAY_INCLUDE, orderBy: [{ workDate: 'asc' }, { submittedAt: 'asc' }], take: 500 });
    const decides = await decidableIds(prisma, rows, actor.id);
    const rules = await timeRules();
    const [week, clocks] = await Promise.all([weekOvertimeOf(prisma, rows), hrClocks(prisma, rows)]);
    return Promise.all(rows.map(async (t) => ({
      ...(await dayView(prisma, t, rules, actor, week.get(t.id), clocks)),
      canDecide: decides.has(t.id),
    })));
  },
};

/**
 * The working day of an approved job card (ADR-073): posted, or posted again
 * after a correction, already approved, so it counts as any other. The same
 * checks apply: projects open and held, no overlap with another day.
 */
export async function postJobCardDay(tx: Tx, card: {
  timesheetId: string | null; recipientId: string; workDate: string; clockIn: Date; clockOut: Date;
  stretches: Array<{ stepId: string | null; activityId: string | null; start: Date; end: Date; note: string | null }>;
  /** Why the day ran late, as its person said; kept as the note of a day that does. */
  lateReason: string | null;
  /** The reasons on its jobs. With no late reason they are added to the note that says so: before migration 106 a late day's reason was given there. */
  reasons: string[]; filledById: string; deciderId: string;
  /** The approver stood in for the Workshop Manager (ADR-090). */
  standIn: boolean;
}): Promise<string> {
  const person = await personFor(tx, card.recipientId);
  const rules = await timeRules(tx);
  const day = await checkDay(tx, card.recipientId, card.workDate, {
    clockIn: localTimeText(card.clockIn), clockOut: localTimeText(card.clockOut),
    entries: card.stretches.map((s) => ({ start: localTimeText(s.start), end: localTimeText(s.end), stepId: s.stepId, activityId: s.activityId, note: s.note })),
  }, card.timesheetId, new Set(card.stretches.flatMap((s) => s.activityId ?? [])), true);
  // A day that runs late keeps its reason. It is asked for when the card is sent, if HR has loaded the times by then; otherwise the approver sees there is none.
  const flags = dayFlags(card.workDate, card.stretches, rules, 0, card.clockOut);
  const onJobs = card.reasons.length ? ` On its jobs: ${card.reasons.join('; ')}` : '';
  const note = flags.noteNeeded ? card.lateReason ?? `${NO_LATE_REASON}${onJobs}`.slice(0, 1000) : null;
  const data = { clockIn: day.clockIn, clockOut: day.clockOut, note, submittedById: card.filledById, submittedAt: new Date() };
  const id = card.timesheetId ?? (await tx.timesheet.create({ data: { ...data, recipientId: card.recipientId, workDate: parseDay(card.workDate)!, recordedById: card.filledById } })).id;
  const from = card.timesheetId ? 'RETURNED' as const : null;
  await writeEntries(tx, id, day.entries, person, rules);
  await tx.timesheet.update({
    where: { id },
    data: { ...data, status: 'APPROVED', decidedById: card.deciderId, decidedAt: new Date(), decidedStandIn: card.standIn, returnReason: null, rules: rulesRecord(rules) as unknown as Prisma.InputJsonValue },
  });
  await recordEvent(tx, id, 'APPROVED', card.deciderId, from, null, card.standIn);
  return id;
}

/** Takes an approved job card's day back, so it counts nowhere until it is approved again. */
export async function reopenJobCardDay(tx: Tx, timesheetId: string, reason: string, actorId: string, standIn: boolean): Promise<void> {
  const t = await tx.timesheet.findUniqueOrThrow({ where: { id: timesheetId }, include: DAY_INCLUDE });
  await holdProjectsOf(tx, t);
  for (const e of t.entries) {
    if (!e.step) continue;
    const p = await tx.project.findUniqueOrThrow({ where: { projectNumber: e.step.schedule.projectNumber }, select: { status: true } });
    if (CLOSED_PROJECT.includes(p.status)) throw Errors.invalidState(`Project ${e.step.schedule.projectNumber} is closed, so its approved time stays as it is.`);
  }
  await tx.timesheet.update({ where: { id: timesheetId }, data: { status: 'RETURNED', decidedById: actorId, decidedAt: new Date(), decidedStandIn: standIn, returnReason: reason, rules: Prisma.DbNull } });
  await recordEvent(tx, timesheetId, 'REOPENED', actorId, t.status, reason, standIn);
}

/** Minutes recorded so far (any status but sent back) per step and person, keyed "stepId:recipientId". */
export async function bookedMinutes(pairs: Array<{ stepId: string; recipientId: string }>, statuses: TimesheetStatus[] | null): Promise<Map<string, number>> {
  if (!pairs.length) return new Map();
  const rows = await prisma.timeEntry.groupBy({
    by: ['stepId', 'timesheetId'],
    where: {
      stepId: { in: [...new Set(pairs.map((p) => p.stepId))] },
      timesheet: { recipientId: { in: [...new Set(pairs.map((p) => p.recipientId))] }, status: statuses ? { in: statuses } : { not: 'RETURNED' } },
    },
    _sum: { minutes: true },
  });
  const sheets = await prisma.timesheet.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.timesheetId))] } }, select: { id: true, recipientId: true } });
  const who = new Map(sheets.map((s) => [s.id, s.recipientId]));
  const out = new Map<string, number>();
  for (const r of rows) {
    const key = `${r.stepId}:${who.get(r.timesheetId)}`;
    out.set(key, (out.get(key) ?? 0) + (r._sum.minutes ?? 0));
  }
  return out;
}

