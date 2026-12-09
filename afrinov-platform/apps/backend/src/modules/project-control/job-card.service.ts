// Job cards (ADR-073): each person's work for the day, taken from the plan that
// morning and locked, with their timesheet beside it.
//
//   OPEN ──send──▶ SUBMITTED ──approve──▶ APPROVED
//    │ ▲               │                     │
//    │ └── RETURNED ◀──┴── send back ────────┘ reopen (reason)
//    └─cut-off─▶ CLOSED (zero hours; an approver can reopen it)
//
// The person says how long each job took and whether it is finished; the
// system works out the rest. Time not booked to a job is unallocated, never
// typed: clocked by HR, less lunch, less booked. Approving a card posts its day
// as a timesheet (ADR-060), so hours and cost count as they always have, and
// moves the plan. The card's row is held FOR UPDATE for every change to it or
// to the clock times it is judged by. What happens by itself (issuing, the
// cut-off) is in job-card.job.ts; Who is busy and the delays in
// job-card.reports.ts.
import { Prisma, type AbsenceKind, type JobCardStatus } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { Errors } from '../../shared/errors.js';
import { saDayOf, saToday } from '../../shared/dates.js';
import { dayKey, isWorkingDay, parseDay, type ClosedDays } from '../../shared/working-days.js';
import { approvedMinutes, jobCardsFrom, leftOf, planSettings, settlePlan, settleProgress } from '../operations/schedule-plan.service.js';
import { LONG_SHIFT_MINUTES, atWorkMinutes, cutOff, dayShare, hoursText, layOut, lineProblem, percentDone, type Lunch, type Outcome } from './job-card.rules.js';
import { PEOPLE_TYPES, TIME_APPROVER_ROLES, postJobCardDay, reopenJobCardDay, rolesOf, timeRules } from './timesheet.service.js';
import { clockText, dayFlags, keptRules, localInstant, localTimeText, parseClock, type TimeRules } from './time-rules.js';

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;

/** Who is asking, and whether they see everyone's cards. Only its own person fills one in. */
export interface CardActor { id: string; sees: boolean }
export interface LineInput { id: string; workedHours: number | null; outcome: Outcome | null; leftHours: number | null; reason: string | null }
/** Work not on the card: a step, or a workshop activity. */
export interface AddedInput extends Omit<LineInput, 'id'> { stepId: string | null; activityId: string | null }
/** `long`: whoever loads it has checked a shift of over 14 hours. */
export interface ClockingPersonInput { personNo: string; name: string; recipientId: string | null }
export interface ClockInput { recipientId: string; clockIn: string | null; clockOut: string | null; long?: boolean }
export interface AbsenceInput { recipientId: string; kind: AbsenceKind | null; from: string; to: string }

const STATUS_WORDS: Record<JobCardStatus, string> = { OPEN: 'still to be sent', SUBMITTED: 'waiting for approval', RETURNED: 'sent back', APPROVED: 'approved', CLOSED: 'closed at zero' };
const CLOSED_PROJECT = ['COMPLETED', 'CANCELLED'] as const;
/** Who gets a job card: active workers and contractors with a trade. */
export const CARD_PEOPLE = { active: true, type: { in: [...PEOPLE_TYPES] }, labourRateId: { not: null } } satisfies Prisma.RecipientWhereInput;

export const CARD_INCLUDE = {
  recipient: { select: { id: true, name: true, userId: true, labourRate: { select: { role: true } } } },
  filledBy: { select: { id: true, name: true } },
  submittedBy: { select: { id: true, name: true } },
  decidedBy: { select: { id: true, name: true } },
  lines: {
    orderBy: { position: 'asc' },
    include: {
      activity: { select: { id: true, name: true } },
      step: {
        select: {
          id: true, name: true,
          schedule: { select: { id: true, projectNumber: true, project: { select: { name: true } } } },
          crew: { select: { recipientId: true, plannedHours: true, leftMinutes: true } },
        },
      },
    },
  },
} as const;
type CardRow = Prisma.JobCardGetPayload<{ include: typeof CARD_INCLUDE }>;
type Line = CardRow['lines'][number];
type StepLine = Line & { stepId: string; step: NonNullable<Line['step']> };
/** The lines that are work of a plan; the rest are workshop activities. */
const stepLines = (lines: readonly Line[]) => lines.filter((l): l is StepLine => l.step !== null);
const lineName = (l: Line) => (l.step ? `${l.step.schedule.projectNumber} ${l.step.name}` : l.activity!.name);
const onCrew = (l: Line, recipientId: string) => l.step?.crew.find((x) => x.recipientId === recipientId);
/** Only its hours are asked for: an activity, or a job they helped on without being on its crew. */
const hoursOnly = (l: Line, recipientId: string) => !l.step || (l.added && !onCrew(l, recipientId));

export interface Clock { clockIn: Date; clockOut: Date | null }

export const cardKey = (recipientId: string, day: Date) => `${recipientId}:${dayKey(day)}`;

/** The clock times of the days of these cards, by `cardKey`. */
export async function clocksFor(db: Db, cards: ReadonlyArray<{ recipientId: string; workDate: Date }>): Promise<Map<string, Clock>> {
  if (!cards.length) return new Map();
  const rows = await db.clockTime.findMany({
    where: {
      recipientId: { in: [...new Set(cards.map((c) => c.recipientId))] },
      workDate: { in: [...new Set(cards.map((c) => c.workDate.getTime()))].map((t) => new Date(t)) },
    },
  });
  return new Map(rows.map((r) => [cardKey(r.recipientId, r.workDate), r]));
}

/** A card's hours: the one definition, read by the card, the approval and Who is busy. */
export function cardTotals(c: { status: JobCardStatus; dayMinutes: number; dayOff: boolean; lines: ReadonlyArray<{ plannedMinutes: number; workedMinutes: number | null }> }, clock: Clock | undefined, lunch: Lunch) {
  const planned = c.lines.reduce((n, l) => n + l.plannedMinutes, 0);
  const closed = c.status === 'CLOSED';
  const booked = closed ? 0 : c.lines.reduce((n, l) => n + (l.workedMinutes ?? 0), 0);
  // A day off asks for no hours.
  const day = c.dayOff ? 0 : c.dayMinutes;
  // Until HR has loaded the day, the ordinary day stands in for it.
  const atWork = closed || !clock ? day : atWorkMinutes(clock, lunch);
  return {
    plannedMinutes: planned,
    /** Below 0: overbooked. */
    plannedUnallocatedMinutes: day - planned,
    atWorkMinutes: atWork,
    bookedMinutes: booked,
    unallocatedMinutes: Math.max(0, atWork - booked),
  };
}

/** The rules each card's hours are judged by: an approved card's are those it was approved under, kept with its day. */
export async function rulesOfCards(db: Db, cards: ReadonlyArray<{ status: JobCardStatus; timesheetId: string | null }>, now: TimeRules) {
  const ids = cards.flatMap((c) => (c.status === 'APPROVED' && c.timesheetId ? [c.timesheetId] : []));
  const kept = ids.length ? await db.timesheet.findMany({ where: { id: { in: ids } }, select: { id: true, rules: true } }) : [];
  const byId = new Map(kept.map((t) => [t.id, keptRules(t.rules, now)]));
  return (c: { status: JobCardStatus; timesheetId: string | null }): TimeRules => (c.status === 'APPROVED' && c.timesheetId && byId.get(c.timesheetId)) || now;
}

/** Why a sent card can't be approved yet, or null. */
export function holdUp(c: Parameters<typeof cardTotals>[0], clock: Clock | undefined, lunch: Lunch): string | null {
  if (c.status !== 'SUBMITTED') return null;
  if (!clock) return "HR hasn't loaded the clock times yet.";
  if (!clock.clockOut) return 'No clock-out: the day counts as zero until HR puts it right.';
  const t = cardTotals(c, clock, lunch);
  return t.bookedMinutes > t.atWorkMinutes ? `${hoursText(t.bookedMinutes)} booked, but only ${hoursText(t.atWorkMinutes)} clocked less lunch. Send it back.` : null;
}

/** Whether the day runs past midnight, or the overtime window, with no reason given on any job. */
function lateWithNoReason(workDate: string, lines: ReadonlyArray<{ workedMinutes: number | null; reason: string | null }>, clock: Clock | undefined, rules: TimeRules): boolean {
  if (!clock?.clockOut || lines.some((l) => l.reason)) return false;
  const worked = lines.filter((l) => l.workedMinutes).map((l) => ({ minutes: l.workedMinutes!, what: null }));
  return worked.length > 0 && dayFlags(workDate, layOut(clock.clockIn, clock.clockOut, workDate, rules, worked), rules, 0, clock.clockOut).noteNeeded;
}

/** Of these cards, the ones this person ever filled in or sent, whoever changed them since: they never decide on those. */
/** Refuses anyone else: those who may see it are told why, others that there is no such card. */
function needOwn(c: { recipient: { userId: string | null } }, actor: CardActor, why: string): void {
  if (c.recipient.userId === actor.id) return;
  throw actor.sees ? Errors.forbidden(why) : Errors.notFound('Job card');
}

async function touchedBy(db: Db, cardIds: string[], actorId: string): Promise<Set<string>> {
  if (!cardIds.length) return new Set();
  const rows = await db.auditLogEntry.findMany({
    where: { entityType: 'JobCard', entityId: { in: cardIds }, actorId, action: { in: ['JOB_CARD_SAVED', 'JOB_CARD_SENT'] } },
    select: { entityId: true },
  });
  return new Set(rows.map((r) => r.entityId));
}

/**
 * For agreed cards, by line: this person's approved time on the step before that
 * day, and what they still needed then. The plan holds only what is left now.
 */
async function beforeAgreed(db: Db, cards: CardRow[]): Promise<Map<string, { worked: number; needed: number }>> {
  const agreed = cards.filter((c) => c.status === 'APPROVED');
  if (!agreed.length) return new Map();
  const stepId = { in: [...new Set(agreed.flatMap((c) => stepLines(c.lines).map((l) => l.stepId)))] };
  const recipientId = { in: [...new Set(agreed.map((c) => c.recipientId))] };
  const [entries, words] = await Promise.all([
    db.timeEntry.findMany({
      where: { stepId, timesheet: { status: 'APPROVED', recipientId } },
      select: { stepId: true, minutes: true, timesheet: { select: { recipientId: true, workDate: true } } },
    }),
    db.jobCardLine.findMany({
      where: { stepId, outcome: { in: ['FINISHED', 'MORE_NEEDED'] }, card: { status: 'APPROVED', recipientId } },
      select: { stepId: true, outcome: true, leftMinutes: true, card: { select: { recipientId: true, workDate: true } } },
      orderBy: { card: { workDate: 'asc' } },
    }),
  ]);
  return new Map(agreed.flatMap((c) => stepLines(c.lines).map((l) => {
    const worked = entries
      .filter((e) => e.stepId === l.stepId && e.timesheet.recipientId === c.recipientId && e.timesheet.workDate < c.workDate)
      .reduce((n, e) => n + e.minutes, 0);
    const word = words.filter((w) => w.stepId === l.stepId && w.card.recipientId === c.recipientId && w.card.workDate < c.workDate).at(-1);
    const crew = l.step.crew.find((x) => x.recipientId === c.recipientId);
    const leftMinutes = !word ? null : word.outcome === 'FINISHED' ? 0 : word.leftMinutes;
    return [l.id, { worked, needed: crew ? leftOf({ ...crew, leftMinutes }, worked) : l.plannedMinutes }] as const;
  })));
}

async function viewsOf(db: Db, cards: CardRow[], actor: CardActor, now = new Date()) {
  const clocks = await clocksFor(db, cards);
  const approved = await approvedMinutes(db, [...new Set(cards.flatMap((c) => stepLines(c.lines).map((l) => l.stepId)))]);
  const agreed = await beforeAgreed(db, cards);
  const roles = await rolesOf(db, actor.id);
  const approver = TIME_APPROVER_ROLES.some((r) => roles.includes(r));
  const rules = await timeRules(db === prisma ? undefined : db as Tx);
  const touched = approver ? await touchedBy(db, cards.map((c) => c.id), actor.id) : new Set<string>();
  const judgedBy = await rulesOfCards(db, cards, rules);
  return cards.map((c) => {
    const kept = judgedBy(c);
    const clock = clocks.get(cardKey(c.recipientId, c.workDate));
    const own = c.recipient.userId === actor.id;
    const hands = own || touched.has(c.id);
    return {
      id: c.id,
      recipient: { id: c.recipient.id, name: c.recipient.name, trade: c.recipient.labourRate?.role ?? null },
      workDate: dayKey(c.workDate),
      status: c.status,
      dueAt: c.dueAt.toISOString(),
      dayMinutes: c.dayMinutes,
      /** Started by its own person, for a day off. */
      extra: c.dayOff,
      clock: clock ? { in: localTimeText(clock.clockIn), out: clock.clockOut ? localTimeText(clock.clockOut) : null } : null,
      /** Lunch as Settings hold it, or as they did when the card was approved, HH:MM; null when none is taken off. */
      lunch: kept.lunchMinutes > 0 ? { from: clockText(kept.lunchFrom), to: clockText(kept.lunchFrom + kept.lunchMinutes) } : null,
      ...cardTotals(c, clock, kept),
      lines: c.lines.map((l) => {
        // This person's part only; the plan puts everyone's together.
        const booked = approved.get(`${l.stepId}:${c.recipientId}`) ?? 0;
        const then = agreed.get(l.id);
        const before = then?.worked ?? booked;
        const crew = onCrew(l, c.recipientId);
        const needed = then?.needed ?? (crew ? leftOf(crew, booked) : l.plannedMinutes);
        return {
          id: l.id,
          stepId: l.stepId,
          activityId: l.activityId,
          /** Put on the card by whoever filled it in. */
          added: l.added,
          hoursOnly: hoursOnly(l, c.recipientId),
          stepName: l.step?.name ?? l.activity!.name,
          projectNumber: l.step?.schedule.projectNumber ?? '',
          projectName: l.step ? l.step.schedule.project.name : 'Not a project',
          plannedMinutes: l.plannedMinutes,
          workedMinutes: l.workedMinutes,
          outcome: l.outcome,
          leftMinutes: l.leftMinutes,
          reason: l.reason,
          workedBeforeMinutes: before,
          /** Still needed from this person by the plan, before this card says otherwise. */
          neededMinutes: needed,
          /** 0 to 100 of this person's own part; null until they say. */
          partDone: !l.outcome ? null : l.outcome === 'FINISHED' ? 100 : percentDone(before + (l.workedMinutes ?? 0), l.outcome === 'MORE_NEEDED' ? l.leftMinutes ?? 0 : needed),
        };
      }),
      filledBy: c.filledBy,
      /** Filled in by someone else, from paper. */
      captured: c.filledById !== null && c.filledById !== c.recipient.userId,
      submittedBy: c.submittedBy,
      submittedAt: c.submittedAt?.toISOString() ?? null,
      decidedBy: c.decidedBy,
      returnReason: c.returnReason,
      holdUp: holdUp(c, clock, rules),
      canFill: (c.status === 'OPEN' || c.status === 'RETURNED') && c.dueAt > now && own,
      /** Runs past midnight with no reason given. */
      lateWithNoReason: c.status === 'SUBMITTED' && lateWithNoReason(dayKey(c.workDate), c.lines, clock, rules),
      canTakeBack: c.status === 'SUBMITTED' && own,
      canDecide: approver && !hands && c.status === 'SUBMITTED',
      canReopen: approver && !hands && (c.status === 'APPROVED' || c.status === 'CLOSED'),
    };
  });
}
export type JobCardView = Awaited<ReturnType<typeof viewsOf>>[number];

const viewOne = async (tx: Tx, id: string, actor: CardActor) =>
  (await viewsOf(tx, [await tx.jobCard.findUniqueOrThrow({ where: { id }, include: CARD_INCLUDE })], actor))[0]!;

async function held(tx: Tx, id: string): Promise<CardRow> {
  await tx.$queryRaw`SELECT 1 FROM "job_cards" WHERE "id" = ${id} FOR UPDATE`;
  const c = await tx.jobCard.findUnique({ where: { id }, include: CARD_INCLUDE });
  if (!c) throw Errors.notFound('Job card');
  return c;
}

function needStatus(c: CardRow, states: JobCardStatus[], doing: string): void {
  if (!states.includes(c.status)) {
    throw Errors.invalidState(`${c.recipient.name}'s job card of ${dayKey(c.workDate)} is ${STATUS_WORDS[c.status]}, so it can't be ${doing}.`, { status: c.status });
  }
}

async function checkDecider(tx: Tx, c: CardRow, actorId: string): Promise<void> {
  const roles = await rolesOf(tx, actorId);
  if (!TIME_APPROVER_ROLES.some((r) => roles.includes(r))) throw Errors.forbidden('Only the Workshop Manager, or the Director standing in, approves a timesheet.');
  if (c.recipient.userId === actorId) throw Errors.forbidden('This is your own timesheet, so someone else decides on it.');
  if ((await touchedBy(tx, [c.id], actorId)).has(c.id)) throw Errors.forbidden('You filled this timesheet in, so someone else decides on it.');
}

const said = (lines: ReadonlyArray<{ stepId: string | null; activityId: string | null; workedMinutes: number | null; outcome: string | null; leftMinutes: number | null; reason: string | null }>) =>
  lines.map((l) => ({ stepId: l.stepId, activityId: l.activityId, workedMinutes: l.workedMinutes, outcome: l.outcome, leftMinutes: l.leftMinutes, reason: l.reason }));

async function audit(tx: Tx, actorId: string, action: string, c: CardRow, after: Prisma.InputJsonValue): Promise<void> {
  await tx.auditLogEntry.create({
    data: { actorId, action, entityType: 'JobCard', entityId: c.id, before: { status: c.status, lines: said(c.lines) }, after },
  });
}

/** The plan once a card's work is approved or taken back: what this person has left on each step, its progress, then its dates. */
async function movePlan(tx: Tx, c: CardRow, now: Date): Promise<void> {
  const lines = stepLines(c.lines);
  const stepIds = lines.map((l) => l.stepId);
  if (!stepIds.length) return;
  const scheduleIds = [...new Set(lines.map((l) => l.step.schedule.id))].sort();
  for (const id of scheduleIds) await tx.$queryRaw`SELECT 1 FROM "project_schedules" WHERE "id" = ${id} FOR UPDATE`;
  // The newest approved word on each step; "not started" leaves it as it was.
  const words = await tx.jobCardLine.findMany({
    where: { stepId: { in: stepIds }, outcome: { in: ['FINISHED', 'MORE_NEEDED'] }, card: { recipientId: c.recipientId, status: 'APPROVED' } },
    select: { stepId: true, outcome: true, leftMinutes: true },
    orderBy: { card: { workDate: 'asc' } },
  });
  for (const l of lines) {
    // A line that said nothing new changes nothing: a plan changed since stands.
    if (l.outcome !== 'FINISHED' && l.outcome !== 'MORE_NEEDED') continue;
    const last = words.filter((w) => w.stepId === l.stepId).at(-1);
    await tx.projectStepCrew.updateMany({
      where: { stepId: l.stepId, recipientId: c.recipientId },
      data: { leftMinutes: !last ? null : last.outcome === 'FINISHED' ? 0 : last.leftMinutes },
    });
  }
  await settleProgress(tx, stepIds);
  for (const id of scheduleIds) await settlePlan(tx, id, now);
}

export interface Work { recipientId: string; stepId: string; stepName: string; projectNumber: string; minutes: number }

/**
 * The steps that can be worked on, with every step before them done, and what
 * each person has left on them. A sent timesheet counts here before it is
 * approved; `before` leaves out those of that day and later.
 */
async function openSteps(db: Db, before?: Date) {
  const steps = await db.projectStep.findMany({
    where: { schedule: { status: 'ACTIVE', project: { active: true, status: { notIn: [...CLOSED_PROJECT] } } } },
    include: { crew: true, after: { select: { afterId: true } }, schedule: { select: { projectNumber: true } } },
    orderBy: [{ schedule: { projectNumber: 'asc' } }, { scheduleId: 'asc' }, { position: 'asc' }],
  });
  const ids = steps.map((s) => s.id);
  const booked = await approvedMinutes(db, ids);
  const sent = await db.jobCardLine.findMany({
    where: { stepId: { in: ids }, outcome: { in: ['FINISHED', 'MORE_NEEDED'] }, card: { status: 'SUBMITTED', ...(before ? { workDate: { lt: before } } : {}) } },
    select: { stepId: true, outcome: true, leftMinutes: true, card: { select: { recipientId: true } } },
    orderBy: { card: { workDate: 'asc' } },
  });
  type Step = (typeof steps)[number];
  const left = (s: Step, c: Step['crew'][number]) => {
    const last = sent.filter((l) => l.stepId === s.id && l.card.recipientId === c.recipientId).at(-1);
    return last ? (last.outcome === 'FINISHED' ? 0 : last.leftMinutes ?? 0) : leftOf(c, booked.get(`${s.id}:${c.recipientId}`) ?? 0);
  };
  const done = new Set(steps.filter((s) => s.progress >= 100
    || (sent.some((l) => l.stepId === s.id) && s.crew.every((c) => left(s, c) === 0))).map((s) => s.id));
  return {
    // One begun goes on, though a step before it was opened again for rework.
    steps: steps.filter((s) => s.progress < 100 && (s.actualStart || s.after.every((a) => done.has(a.afterId)))),
    left,
    /** Its hours are used up, but they haven't said it is finished. */
    unsaid: (s: Step, c: Step['crew'][number]) => left(s, c) === 0 && c.leftMinutes === null && !sent.some((l) => l.stepId === s.id && l.card.recipientId === c.recipientId),
  };
}

/**
 * What the plan gives each person on a day: their steps begun by then, and work
 * of theirs left. A timesheet sent for an earlier day counts, so the next
 * morning's card doesn't repeat it.
 */
export async function workFor(db: Db, workDate: string, closed: ClosedDays, dayMinutes: number): Promise<Work[]> {
  const day = parseDay(workDate)!;
  const { steps, left, unsaid } = await openSteps(db, day);
  const out: Work[] = [];
  for (const s of steps) {
    const start = s.actualStart ?? s.forecastStart ?? s.baselineStart;
    // Everything before it done lets it begin, but not ahead of its plan.
    const begins = s.after.length ? s.baselineStart ?? start : start;
    const end = s.forecastEnd ?? s.baselineEnd;
    if (!begins || !end || begins > day) continue;
    for (const c of s.crew) {
      const minutes = dayShare(left(s, c), c.hoursPerDay ? Math.round(c.hoursPerDay.toNumber() * 60) : null, day, end, dayMinutes, closed);
      if (minutes > 0 || unsaid(s, c)) out.push({ recipientId: c.recipientId, stepId: s.id, stepName: s.name, projectNumber: s.schedule.projectNumber, minutes });
    }
  }
  return out;
}

/** Days off someone can still start a card for, newest first: from when job cards began, until the cut-off. */
async function daysOff(db: Db, recipientId: string, now: Date, tx?: Tx): Promise<string[]> {
  const from = await jobCardsFrom(tx);
  if (!from) return [];
  const { closed } = await planSettings(tx);
  const out: string[] = [];
  for (let d = parseDay(saDayOf(now))!; dayKey(d) >= from && cutOff(dayKey(d), closed) > now; d = new Date(d.getTime() - 86_400_000)) {
    if (!isWorkingDay(d, closed)) out.push(dayKey(d));
  }
  if (!out.length) return [];
  const where = { recipientId, workDate: { in: out.map((d) => parseDay(d)!) } };
  const [cards, days] = await Promise.all([db.jobCard.findMany({ where, select: { workDate: true } }), db.timesheet.findMany({ where, select: { workDate: true } })]);
  const taken = new Set([...cards, ...days].map((x) => dayKey(x.workDate)));
  return out.filter((d) => !taken.has(d));
}

/** The jobs someone can work on now: on their crew, with work of theirs left and everything before it done. */
async function openWork(db: Db, recipientId: string) {
  const { steps, left, unsaid } = await openSteps(db);
  return steps
    .filter((s) => s.crew.some((c) => c.recipientId === recipientId && (left(s, c) > 0 || unsaid(s, c))))
    .map((s) => ({ stepId: s.id, stepName: s.name, projectNumber: s.schedule.projectNumber }));
}

/** A step that takes hours: not finished, on a schedule under way of an open project. */
const OPEN_STEP = { progress: { lt: 100 }, schedule: { status: 'ACTIVE', project: { active: true, status: { notIn: [...CLOSED_PROJECT] } } } } satisfies Prisma.ProjectStepWhereInput;

/** What was typed on a line, as it is kept. */
function lineData(g: Omit<LineInput, 'id'>) {
  const minutes = (hours: number | null) => (hours === null ? null : Math.round(hours * 60));
  return { workedMinutes: minutes(g.workedHours), outcome: g.outcome, leftMinutes: g.outcome === 'MORE_NEEDED' ? minutes(g.leftHours) : null, reason: g.reason?.trim() || null };
}

export const JobCardService = {
  /** The signed-in person's own cards, newest first; `person` is null when no recipient is linked to their account. */
  async mine(actor: CardActor) {
    const me = await prisma.recipient.findFirst({ where: { userId: actor.id }, select: { id: true, name: true, active: true, labourRateId: true } });
    const newest = me ? await prisma.jobCard.findMany({ where: { recipientId: me.id }, select: { id: true }, orderBy: { workDate: 'desc' }, take: 10 }) : [];
    // However old, one they still have to fill in is there.
    const cards = me ? await prisma.jobCard.findMany({
      where: { recipientId: me.id, OR: [{ id: { in: newest.map((c) => c.id) } }, { status: { in: ['OPEN', 'RETURNED'] } }] }, include: CARD_INCLUDE, orderBy: { workDate: 'desc' },
    }) : [];
    const days = me?.active && me.labourRateId ? await daysOff(prisma, me.id, new Date()) : [];
    return {
      person: me && { id: me.id, name: me.name }, startsOn: await jobCardsFrom(), cards: await viewsOf(prisma, cards, actor),
      /** Days off they can record work on, and the work. */
      daysOff: { days, work: days.length ? await openWork(prisma, me!.id) : [] },
    };
  },

  /** The signed-in person's own card for work on a weekend or other closed day: they choose the jobs, then fill it in as any other. */
  async startDayOff(workDate: string, stepIds: string[], actor: CardActor, tx: Tx, now = new Date()): Promise<JobCardView> {
    const me = await tx.recipient.findFirst({ where: { userId: actor.id, ...CARD_PEOPLE }, select: { id: true } });
    if (!me) throw Errors.validation('Your account is not linked to a worker or contractor with a trade. Ask the store to link it on Recipients.');
    // As the morning's cards (job-card.job.ts), so nobody gets two, or a card and a day both.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('afrinov:job-cards'))::text`;
    if (!(await daysOff(tx, me.id, now, tx)).includes(workDate)) {
      throw Errors.conflict("A card can't be started for that day: it is a working day, too long ago, still to come, or already recorded.");
    }
    const open = await openWork(tx, me.id);
    const chosen = open.filter((w) => stepIds.includes(w.stepId));
    // None chosen: they add the work as they fill it in.
    if (chosen.length !== new Set(stepIds).size) throw Errors.validation('Choose from the jobs you are on that can be worked on now.');
    const { closed, dayMinutes } = await planSettings(tx);
    const c = await tx.jobCard.create({
      data: {
        recipientId: me.id, workDate: parseDay(workDate)!, dayMinutes, dayOff: true, issuedAt: now, dueAt: cutOff(workDate, closed),
        lines: { create: chosen.map((w, i) => ({ position: i + 1, stepId: w.stepId, plannedMinutes: 0 })) },
      },
      select: { id: true },
    });
    await tx.auditLogEntry.create({ data: { actorId: actor.id, action: 'JOB_CARD_STARTED', entityType: 'JobCard', entityId: c.id, after: { workDate, stepIds: chosen.map((w) => w.stepId) } } });
    return viewOne(tx, c.id, actor);
  },

  async get(id: string, actor: CardActor): Promise<JobCardView> {
    const c = await prisma.jobCard.findUnique({ where: { id }, include: CARD_INCLUDE });
    if (!c || (!actor.sees && c.recipient.userId !== actor.id)) throw Errors.notFound('Job card');
    return (await viewsOf(prisma, [c], actor))[0]!;
  },

  /** Everyone's cards for a day; before they are issued, what the plan would put on them. */
  async day(workDate: string, actor: CardActor) {
    const { closed, dayMinutes } = await planSettings();
    const day = parseDay(workDate)!;
    const rows = await prisma.jobCard.findMany({ where: { workDate: day }, include: CARD_INCLUDE, orderBy: { recipient: { name: 'asc' } } });
    const cards = await viewsOf(prisma, rows, actor);
    const workingDay = isWorkingDay(day, closed);
    let preview: Array<{ recipient: { id: string; name: string; trade: string | null }; plannedMinutes: number; lines: Array<{ stepId: string; stepName: string; projectNumber: string; plannedMinutes: number }> }> | null = null;
    if (workDate >= saToday() && rows.length === 0 && workingDay) {
      const people = await prisma.recipient.findMany({ where: { ...CARD_PEOPLE, absences: { none: { workDate: day } } }, select: { id: true, name: true, labourRate: { select: { role: true } } }, orderBy: { name: 'asc' } });
      const work = await workFor(prisma, workDate, closed, dayMinutes);
      preview = people.map((p) => {
        const lines = work.filter((w) => w.recipientId === p.id).map((w) => ({ stepId: w.stepId, stepName: w.stepName, projectNumber: w.projectNumber, plannedMinutes: w.minutes }));
        return { recipient: { id: p.id, name: p.name, trade: p.labourRate?.role ?? null }, plannedMinutes: lines.reduce((n, l) => n + l.plannedMinutes, 0), lines };
      });
    }
    const absent = await prisma.absence.findMany({ where: { workDate: day }, select: { kind: true, recipient: { select: { name: true } } }, orderBy: { recipient: { name: 'asc' } } });
    const noSignIn = await prisma.recipient.findMany({
      where: { ...CARD_PEOPLE, OR: [{ userId: null }, { user: { active: false } }] }, select: { name: true }, orderBy: { name: 'asc' },
    });
    return {
      /** Who can't fill in their own card: no active account is linked to them. */
      noSignIn: noSignIn.map((p) => p.name),
      absent: absent.map((a) => ({ name: a.recipient.name, kind: a.kind })),
      workDate, startsOn: await jobCardsFrom(), workingDay, dayMinutes, cards, preview,
      /** Days gone by that HR hasn't loaded: nobody on them can be approved. */
      clocksMissing: workDate < saToday() ? cards.filter((c) => !c.clock).length : 0,
    };
  },

  /** Timesheets waiting for approval, oldest first. */
  async waiting(actor: CardActor) {
    const rows = await prisma.jobCard.findMany({ where: { status: 'SUBMITTED' }, include: CARD_INCLUDE, orderBy: [{ workDate: 'asc' }, { recipient: { name: 'asc' } }], take: 500 });
    return viewsOf(prisma, rows, actor);
  },

  /** What can be added to a card: every job under way, and the workshop's activities. */
  async workToAdd() {
    const [steps, activities] = await Promise.all([
      prisma.projectStep.findMany({
        where: OPEN_STEP, select: { id: true, name: true, crew: { select: { recipientId: true } }, schedule: { select: { projectNumber: true } } },
        orderBy: [{ schedule: { projectNumber: 'asc' } }, { scheduleId: 'asc' }, { position: 'asc' }],
      }),
      prisma.workActivity.findMany({ where: { active: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    ]);
    return {
      steps: steps.map((s) => ({ stepId: s.id, stepName: s.name, projectNumber: s.schedule.projectNumber, crew: s.crew.map((c) => c.recipientId) })),
      activities,
    };
  },

  /** Puts work on a card that the plan didn't, and takes such work off again. */
  async changeWork(tx: Tx, c: CardRow, added: AddedInput[], removed: string[]): Promise<void> {
    if (removed.some((r) => !c.lines.some((l) => l.id === r && l.added))) throw Errors.validation('Only work added to the card can be taken off it.');
    await tx.jobCardLine.deleteMany({ where: { cardId: c.id, id: { in: removed } } });
    let position = Math.max(0, ...c.lines.map((l) => l.position));
    const there = new Set(c.lines.filter((l) => !removed.includes(l.id)).map((l) => l.stepId ?? l.activityId));
    for (const a of added) {
      const target = a.stepId ?? a.activityId;
      if (!target || (a.stepId && a.activityId)) throw Errors.validation('Work added is a job or a workshop activity: choose one.');
      if (there.has(target)) throw Errors.validation('That work is already on the card.');
      there.add(target);
      // Held, so the project isn't closed meanwhile.
      const step = a.stepId ? await tx.projectStep.findFirst({ where: { id: a.stepId, ...OPEN_STEP }, select: { schedule: { select: { projectNumber: true } } } }) : null;
      if (step) await tx.$queryRaw`SELECT 1 FROM "projects" WHERE "project_number" = ${step.schedule.projectNumber} FOR SHARE`;
      const open = a.stepId
        ? await tx.projectStep.findFirst({ where: { id: a.stepId, ...OPEN_STEP }, select: { id: true } })
        : await tx.workActivity.findFirst({ where: { id: a.activityId!, active: true }, select: { id: true } });
      if (!open) throw Errors.validation('Work added is no longer under way: choose another.');
      await tx.jobCardLine.create({ data: { cardId: c.id, position: ++position, stepId: a.stepId, activityId: a.activityId, added: true, plannedMinutes: 0, ...lineData(a) } });
    }
  },

  /** Saves the timesheet beside a card, and sends it for approval when `send`. */
  async save(id: string, lines: LineInput[], send: boolean, actor: CardActor, tx: Tx, now = new Date(), work: { added: AddedInput[]; removed: string[] } = { added: [], removed: [] }): Promise<JobCardView> {
    let c = await held(tx, id);
    const before = c;
    needOwn(c, actor, 'Only the person whose timesheet it is fills it in and sends it.');
    needStatus(c, ['OPEN', 'RETURNED'], 'filled in');
    if (c.dueAt <= now) throw Errors.invalidState('The cut-off has passed, so this timesheet is closed at zero. Ask whoever approves it to reopen it.');
    if (work.added.length || work.removed.length) {
      await this.changeWork(tx, c, work.added, work.removed);
      c = await tx.jobCard.findUniqueOrThrow({ where: { id }, include: CARD_INCLUDE });
    }
    const given = new Map(lines.map((l) => [l.id, l]));
    if (given.size !== lines.length || lines.some((l) => !c.lines.some((x) => x.id === l.id))) throw Errors.validation('A line is not on this job card.');
    const next = c.lines.map((l) => {
      const g = given.get(l.id);
      return g
        ? { ...l, ...lineData(g) }
        : l;
    });
    if (send) {
      if (!next.length) throw Errors.validation('Nothing is on this card yet: add what you worked on first.');
      const booked = await approvedMinutes(tx, stepLines(next).map((l) => l.stepId));
      for (const l of next) {
        const crew = onCrew(l, c.recipientId);
        const problem = lineProblem({
          ...l,
          name: lineName(l),
          extra: c.dayOff,
          hoursOnly: hoursOnly(l, c.recipientId),
          neededBefore: crew ? leftOf(crew, booked.get(`${l.stepId}:${c.recipientId}`) ?? 0) : l.plannedMinutes,
        });
        if (problem) throw Errors.validation(problem);
      }
      const clock = (await clocksFor(tx, [c])).get(cardKey(c.recipientId, c.workDate));
      const total = next.reduce((n, l) => n + (l.workedMinutes ?? 0), 0);
      // A missing clock-out is HR's to put right: it holds the approval, not the sending.
      const rules = await timeRules(tx);
      if (clock?.clockOut && total > atWorkMinutes(clock, rules)) throw Errors.validation(`${hoursText(total)} is more than the ${hoursText(atWorkMinutes(clock, rules))} clocked, less lunch.`);
      if (lateWithNoReason(dayKey(c.workDate), next, clock, rules)) throw Errors.validation('The day runs late: give the reason beside one of its jobs.');
    }
    for (const l of next) {
      await tx.jobCardLine.update({ where: { id: l.id }, data: { workedMinutes: l.workedMinutes, outcome: l.outcome, leftMinutes: l.leftMinutes, reason: l.reason } });
    }
    await tx.jobCard.update({
      where: { id },
      data: { filledById: actor.id, ...(send ? { status: 'SUBMITTED' as const, submittedById: actor.id, submittedAt: now } : {}) },
    });
    await audit(tx, actor.id, send ? 'JOB_CARD_SENT' : 'JOB_CARD_SAVED', before, { lines: said(next) });
    return viewOne(tx, id, actor);
  },

  /** Takes a sent timesheet back to put it right, before anyone decides on it. */
  async takeBack(id: string, actor: CardActor, tx: Tx, now = new Date()): Promise<JobCardView> {
    const c = await held(tx, id);
    needOwn(c, actor, 'Only the person whose timesheet it is takes it back.');
    needStatus(c, ['SUBMITTED'], 'taken back');
    const due = cutOff(saDayOf(now), (await planSettings(tx)).closed);
    await tx.jobCard.update({ where: { id }, data: { status: 'OPEN', submittedAt: null, dueAt: due > c.dueAt ? due : c.dueAt } });
    await audit(tx, actor.id, 'JOB_CARD_TAKEN_BACK', c, { status: 'OPEN' });
    return viewOne(tx, id, actor);
  },

  /** Agrees a timesheet: posts its hours and moves the plan. */
  async approve(id: string, actor: CardActor, tx: Tx, now = new Date()): Promise<JobCardView> {
    const c = await held(tx, id);
    needStatus(c, ['SUBMITTED'], 'approved');
    await checkDecider(tx, c, actor.id);
    const clock = (await clocksFor(tx, [c])).get(cardKey(c.recipientId, c.workDate));
    const rules = await timeRules(tx);
    const problem = holdUp(c, clock, rules);
    if (problem) throw Errors.invalidState(problem);
    const workDate = dayKey(c.workDate);
    const worked = c.lines.filter((l) => l.workedMinutes).map((l) => ({ minutes: l.workedMinutes!, what: l }));
    const timesheetId = await postJobCardDay(tx, {
      timesheetId: c.timesheetId, recipientId: c.recipientId, workDate, clockIn: clock!.clockIn, clockOut: clock!.clockOut!,
      stretches: layOut(clock!.clockIn, clock!.clockOut!, workDate, rules, worked)
        .map((s) => ({ stepId: s.what.stepId, activityId: s.what.activityId, start: s.start, end: s.end, note: s.what.reason })),
      reasons: c.lines.flatMap((l) => (l.reason ? [l.reason] : [])), filledById: c.submittedById!, deciderId: actor.id,
    });
    await tx.jobCard.update({ where: { id }, data: { status: 'APPROVED', timesheetId, decidedById: actor.id, decidedAt: now, returnReason: null } });
    await audit(tx, actor.id, 'JOB_CARD_APPROVED', c, { status: 'APPROVED', timesheetId });
    await movePlan(tx, c, now);
    return viewOne(tx, id, actor);
  },

  /** Sends a timesheet back, or reopens one approved or closed. It can be sent again until the next cut-off from today. */
  async sendBack(id: string, reason: string, reopening: boolean, actor: CardActor, tx: Tx, now = new Date()): Promise<JobCardView> {
    const why = reason.trim();
    if (!why) throw Errors.validation('Say what to put right.');
    const c = await held(tx, id);
    needStatus(c, reopening ? ['APPROVED', 'CLOSED'] : ['SUBMITTED'], reopening ? 'reopened' : 'sent back');
    await checkDecider(tx, c, actor.id);
    if (c.status === 'APPROVED') {
      const stopped = await tx.projectSchedule.findFirst({
        where: { id: { in: stepLines(c.lines).map((l) => l.step.schedule.id) }, status: { not: 'ACTIVE' } }, select: { name: true, status: true },
      });
      if (stopped) throw Errors.invalidState(`${stopped.name} is ${stopped.status.toLowerCase()}, so its approved time stays as it is.`);
      await reopenJobCardDay(tx, c.timesheetId!, why, actor.id);
    }
    const { closed } = await planSettings(tx);
    await tx.jobCard.update({
      where: { id },
      data: { status: 'RETURNED', returnReason: why, decidedById: actor.id, decidedAt: now, dueAt: cutOff(saDayOf(now), closed) },
    });
    await audit(tx, actor.id, reopening ? 'JOB_CARD_REOPENED' : 'JOB_CARD_RETURNED', c, { status: 'RETURNED', reason: why });
    if (c.status === 'APPROVED') await movePlan(tx, c, now);
    return viewOne(tx, id, actor);
  },

  // ── Clock times ────────────────────────────────────────────────────────
  async clockTimes(workDate: string) {
    const day = parseDay(workDate)!;
    const person = { select: { id: true, name: true, labourRate: { select: { role: true } } } } as const;
    const [rules, people, rows, approved, absences, gone] = await Promise.all([
      timeRules(),
      prisma.recipient.findMany({ where: CARD_PEOPLE, ...person, orderBy: { name: 'asc' } }),
      prisma.clockTime.findMany({ where: { workDate: day }, include: { recipient: person } }),
      prisma.jobCard.findMany({ where: { workDate: day, status: 'APPROVED' }, select: { recipientId: true } }),
      prisma.absence.findMany({ where: { workDate: day } }),
      // Someone who has left since is there while they have a card that day.
      prisma.recipient.findMany({ where: { NOT: CARD_PEOPLE, jobCards: { some: { workDate: day } } }, ...person, orderBy: { name: 'asc' } }),
    ]);
    const all = [...people, ...gone];
    for (const r of rows) if (!all.some((p) => p.id === r.recipientId)) all.push(r.recipient);
    return {
      workDate,
      people: all.map((p) => {
        const r = rows.find((x) => x.recipientId === p.id);
        return {
          recipient: { id: p.id, name: p.name, trade: p.labourRate?.role ?? null },
          clockIn: r ? localTimeText(r.clockIn).slice(11) : null,
          clockOut: r?.clockOut ? localTimeText(r.clockOut).slice(11) : null,
          atWorkMinutes: r ? atWorkMinutes(r, rules) : null,
          absence: absences.find((x) => x.recipientId === p.id)?.kind ?? null,
          /** Their timesheet is approved, so the times stay. */
          locked: approved.some((c) => c.recipientId === p.id),
        };
      }),
    };
  },

  /** Who the people in the clocking system's file are here, as HR has said. */
  async clockingPeople() {
    return { people: await prisma.clockingPerson.findMany({ select: { personNo: true, name: true, recipientId: true }, orderBy: [{ name: 'asc' }, { personNo: 'asc' }] }) };
  },

  async setClockingPeople(rows: ClockingPersonInput[], actorId: string) {
    // As the clocking system spells them, less case and spacing: it gives "Ab01" and "AB01" for one person.
    const people = rows.map((r) => ({ ...r, personNo: r.personNo.trim().toUpperCase(), name: r.name.trim().replace(/\s+/g, ' ').toLowerCase() }));
    if (people.some((p) => !p.name)) throw Errors.validation('Someone in the list has no name.');
    const keyOf = (p: { personNo: string; name: string }) => `${p.personNo}|${p.name}`;
    if (new Set(people.map(keyOf)).size !== people.length) throw Errors.validation('Each person is listed once.');
    await prisma.$transaction(async (tx) => {
      const ids = [...new Set(people.flatMap((p) => p.recipientId ?? []))];
      const found = await tx.recipient.count({ where: { id: { in: ids }, type: { in: [...PEOPLE_TYPES] } } });
      if (found !== ids.length) throw Errors.validation('Someone listed is not a worker or contractor.');
      for (const p of [...people].sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : 1))) {
        const where = { personNo_name: { personNo: p.personNo, name: p.name } };
        const old = await tx.clockingPerson.findUnique({ where });
        if (old && old.recipientId === p.recipientId) continue;
        const row = await tx.clockingPerson.upsert({ where, create: { ...p, setById: actorId }, update: { recipientId: p.recipientId, setById: actorId } });
        await tx.auditLogEntry.create({
          data: {
            actorId, action: 'CLOCKING_PERSON', entityType: 'ClockingPerson', entityId: row.id,
            before: { recipientId: old?.recipientId ?? null }, after: { personNo: p.personNo, name: p.name, recipientId: p.recipientId },
          },
        });
      }
    }, { timeout: 20_000 });
    return this.clockingPeople();
  },

  /** HR's clock times for a day. A clock-out at or before the clock-in is the next morning's. */
  async setClockTimes(workDate: string, rows: ClockInput[], actorId: string, now = new Date()) {
    if (workDate > saToday()) throw Errors.validation('Clock times are loaded once the day has begun, not ahead.');
    if (new Set(rows.map((r) => r.recipientId)).size !== rows.length) throw Errors.validation('Each person is listed once.');
    const day = parseDay(workDate)!;
    const show = (x: Date | null | undefined) => (x ? localTimeText(x) : null);
    await prisma.$transaction(async (tx) => {
      // As absences and the morning's cards, so nobody is both at work and away.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('afrinov:job-cards'))::text`;
      const rules = await timeRules(tx);
      // In one order everywhere, so two loads of the same day wait for one another.
      for (const r of [...rows].sort((a, b) => (a.recipientId < b.recipientId ? -1 : 1))) {
        const person = await tx.recipient.findUnique({ where: { id: r.recipientId }, select: { name: true, type: true } });
        if (!person || !(PEOPLE_TYPES as readonly string[]).includes(person.type)) throw Errors.validation('Someone listed is not a worker or contractor.');
        if (!r.clockIn && r.clockOut) throw Errors.validation(`${person.name} has a clock-out but no clock-in.`);
        const at = (t: string) => {
          const m = parseClock(t);
          if (m === null || m >= 1440) throw Errors.validation(`${person.name}: give times as HH:MM.`);
          return localInstant(workDate, m);
        };
        const clockIn = r.clockIn ? at(r.clockIn) : null;
        let clockOut = r.clockOut ? at(r.clockOut) : null;
        if (r.clockIn && r.clockIn === r.clockOut) throw Errors.validation(`${person.name}: the time out is the same as the time in.`);
        if (clockIn && clockOut && clockOut <= clockIn) clockOut = new Date(clockOut.getTime() + 86_400_000);

        const early = clockIn && clockIn > now ? r.clockIn : clockOut && clockOut > now ? r.clockOut : null;
        if (early) throw Errors.validation(`${person.name}: ${early} hasn't come yet. Load times once they have happened.`);

        const where = { recipientId_workDate: { recipientId: r.recipientId, workDate: day } };
        await tx.$queryRaw`SELECT 1 FROM "job_cards" WHERE "recipient_id" = ${r.recipientId} AND "work_date" = ${workDate}::date FOR UPDATE`;
        const card = await tx.jobCard.findUnique({ where, select: { id: true, status: true, lines: { select: { workedMinutes: true } } } });
        const old = await tx.clockTime.findUnique({ where });
        if (show(old?.clockIn) === show(clockIn) && show(old?.clockOut) === show(clockOut)) continue;
        if (clockIn && clockOut && !r.long && clockOut.getTime() - clockIn.getTime() > LONG_SHIFT_MINUTES * 60_000) {
          throw Errors.validation(`${person.name}: ${r.clockIn} to ${r.clockOut} is ${hoursText((clockOut.getTime() - clockIn.getTime()) / 60_000)}. Check the times, then confirm it.`);
        }
        if (card?.status === 'APPROVED') throw Errors.invalidState(`${person.name}'s timesheet of ${workDate} is approved, so the clock times stay. Have it reopened first.`);
        // They were at work, so it was no absence.
        if (clockIn) await tx.absence.deleteMany({ where: { recipientId: r.recipientId, workDate: day } });
        if (!clockIn) await tx.clockTime.delete({ where });
        else await tx.clockTime.upsert({ where, create: { recipientId: r.recipientId, workDate: day, clockIn, clockOut, loadedById: actorId }, update: { clockIn, clockOut, loadedById: actorId } });
        // A timesheet sent before the clock times came, with more hours than they hold, goes back to its person at once.
        const booked = card?.lines.reduce((n, l) => n + (l.workedMinutes ?? 0), 0) ?? 0;
        if (card?.status === 'SUBMITTED' && clockIn && clockOut && booked > atWorkMinutes({ clockIn, clockOut }, rules)) {
          const why = `${hoursText(booked)} booked, but only ${hoursText(atWorkMinutes({ clockIn, clockOut }, rules))} clocked less lunch. Put the hours right and send it again.`;
          const { closed } = await planSettings(tx);
          await tx.jobCard.update({ where: { id: card.id }, data: { status: 'RETURNED', returnReason: why, decidedById: actorId, decidedAt: now, dueAt: cutOff(saDayOf(now), closed) } });
          await tx.auditLogEntry.create({ data: { actorId, action: 'JOB_CARD_RETURNED', entityType: 'JobCard', entityId: card.id, before: { status: 'SUBMITTED' }, after: { status: 'RETURNED', reason: why, byClockTimes: true } } });
        }
        await tx.auditLogEntry.create({
          data: {
            actorId, action: 'CLOCK_TIMES', entityType: 'Recipient', entityId: r.recipientId,
            before: { workDate, clockIn: show(old?.clockIn), clockOut: show(old?.clockOut) }, after: { workDate, clockIn: show(clockIn), clockOut: show(clockOut) },
          },
        });
      }
    }, { timeout: 20_000 });
    return this.clockTimes(workDate);
  },

  /**
   * Marks someone on leave, sick or absent on the working days of a period, or
   * clears it (`kind` null). They get no card for those days, and one already
   * issued goes, unless it has been filled in.
   */
  async setAbsence(input: AbsenceInput, actorId: string): Promise<{ days: string[] }> {
    const [from, to] = [parseDay(input.from)!, parseDay(input.to)!];
    if (to < from) throw Errors.validation('The last day is on or after the first.');
    if (to.getTime() - from.getTime() >= 92 * 86_400_000) throw Errors.validation('Mark at most 92 days at a time.');
    return prisma.$transaction(async (tx) => {
      // As the morning's cards (job-card.job.ts), so none is issued meanwhile.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('afrinov:job-cards'))::text`;
      const { recipientId, kind } = input;
      const person = await tx.recipient.findUnique({ where: { id: recipientId }, select: { name: true, type: true } });
      if (!person || !(PEOPLE_TYPES as readonly string[]).includes(person.type)) throw Errors.validation('Choose a worker or contractor.');
      const { closed } = await planSettings(tx);
      const days: string[] = [];
      for (let d = from; d <= to; d = new Date(d.getTime() + 86_400_000)) if (isWorkingDay(d, closed)) days.push(dayKey(d));
      if (!days.length) throw Errors.validation('There is no working day in that period.');
      for (const day of days) {
        const where = { recipientId, workDate: parseDay(day)! };
        if (kind === null) { await tx.absence.deleteMany({ where }); continue; }
        await tx.$queryRaw`SELECT 1 FROM "job_cards" WHERE "recipient_id" = ${recipientId} AND "work_date" = ${day}::date FOR UPDATE`;
        const card = await tx.jobCard.findFirst({ where, select: { id: true, status: true, filledById: true } });
        if (card && (card.filledById || card.status === 'SUBMITTED' || card.status === 'APPROVED')) throw Errors.invalidState(`${person.name} has filled in a timesheet for ${day}, so wasn't absent.`);
        if (await tx.timesheet.count({ where })) throw Errors.invalidState(`${person.name}'s day of ${day} is recorded, so they weren't absent.`);
        if (await tx.clockTime.count({ where })) throw Errors.invalidState(`${person.name} clocked in on ${day}. Clear the clock times first.`);
        if (card) await tx.jobCard.delete({ where: { id: card.id } });
        await tx.absence.upsert({ where: { recipientId_workDate: where }, create: { ...where, kind, markedById: actorId }, update: { kind, markedById: actorId } });
      }
      await tx.auditLogEntry.create({ data: { actorId, action: kind ? 'ABSENCE' : 'ABSENCE_CLEARED', entityType: 'Recipient', entityId: recipientId, after: { kind, days } } });
      return { days };
    }, { timeout: 20_000 });
  },
};
