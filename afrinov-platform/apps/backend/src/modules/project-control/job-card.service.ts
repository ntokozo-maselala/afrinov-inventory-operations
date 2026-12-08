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
import { Prisma, type JobCardStatus } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { Errors } from '../../shared/errors.js';
import { saDayOf, saToday } from '../../shared/dates.js';
import { dayKey, isWorkingDay, parseDay, type ClosedDays } from '../../shared/working-days.js';
import { approvedMinutes, jobCardsFrom, leftOf, planSettings, settlePlan, settleProgress } from '../operations/schedule-plan.service.js';
import { atWorkMinutes, cutOff, dayShare, hoursText, layOut, lineProblem, percentDone, type Outcome } from './job-card.rules.js';
import { PEOPLE_TYPES, TIME_APPROVER_ROLES, postJobCardDay, reopenJobCardDay, rolesOf, timeRules } from './timesheet.service.js';
import { localInstant, localTimeText, parseClock } from './time-rules.js';

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;

/** Who is asking, and whether they fill in other people's cards (from paper) and see everyone's. */
export interface CardActor { id: string; records: boolean; sees: boolean }
export interface LineInput { id: string; workedHours: number | null; outcome: Outcome | null; leftHours: number | null; reason: string | null }
export interface ClockInput { recipientId: string; clockIn: string | null; clockOut: string | null }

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
export function cardTotals(c: { status: JobCardStatus; dayMinutes: number; lines: ReadonlyArray<{ plannedMinutes: number; workedMinutes: number | null }> }, clock: Clock | undefined) {
  const planned = c.lines.reduce((n, l) => n + l.plannedMinutes, 0);
  const closed = c.status === 'CLOSED';
  const booked = closed ? 0 : c.lines.reduce((n, l) => n + (l.workedMinutes ?? 0), 0);
  // Until HR has loaded the day, the ordinary day stands in for it.
  const atWork = closed || !clock ? c.dayMinutes : atWorkMinutes(clock);
  return {
    plannedMinutes: planned,
    /** Below 0: overbooked. */
    plannedUnallocatedMinutes: c.dayMinutes - planned,
    atWorkMinutes: atWork,
    bookedMinutes: booked,
    unallocatedMinutes: Math.max(0, atWork - booked),
  };
}

/** Why a sent card can't be approved yet, or null. */
function holdUp(c: CardRow, clock: Clock | undefined): string | null {
  if (c.status !== 'SUBMITTED') return null;
  if (!clock) return "HR hasn't loaded the clock times yet.";
  if (!clock.clockOut) return 'No clock-out: the day counts as zero until HR puts it right.';
  const t = cardTotals(c, clock);
  return t.bookedMinutes > t.atWorkMinutes ? `${hoursText(t.bookedMinutes)} booked, but only ${hoursText(t.atWorkMinutes)} clocked less lunch. Send it back.` : null;
}

/** Of these cards, the ones this person ever filled in or sent, whoever changed them since: they never decide on those. */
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
  const stepId = { in: [...new Set(agreed.flatMap((c) => c.lines.map((l) => l.stepId)))] };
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
  return new Map(agreed.flatMap((c) => c.lines.map((l) => {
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
  const approved = await approvedMinutes(db, [...new Set(cards.flatMap((c) => c.lines.map((l) => l.stepId)))]);
  const agreed = await beforeAgreed(db, cards);
  const roles = await rolesOf(db, actor.id);
  const approver = TIME_APPROVER_ROLES.some((r) => roles.includes(r));
  const touched = approver ? await touchedBy(db, cards.map((c) => c.id), actor.id) : new Set<string>();
  return cards.map((c) => {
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
      clock: clock ? { in: localTimeText(clock.clockIn), out: clock.clockOut ? localTimeText(clock.clockOut) : null } : null,
      ...cardTotals(c, clock),
      lines: c.lines.map((l) => {
        // This person's part only; the plan puts everyone's together.
        const booked = approved.get(`${l.stepId}:${c.recipientId}`) ?? 0;
        const then = agreed.get(l.id);
        const before = then?.worked ?? booked;
        const crew = l.step.crew.find((x) => x.recipientId === c.recipientId);
        const needed = then?.needed ?? (crew ? leftOf(crew, booked) : l.plannedMinutes);
        return {
          id: l.id,
          stepId: l.stepId,
          stepName: l.step.name,
          projectNumber: l.step.schedule.projectNumber,
          projectName: l.step.schedule.project.name,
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
      holdUp: holdUp(c, clock),
      canFill: (c.status === 'OPEN' || c.status === 'RETURNED') && c.dueAt > now && (own || actor.records),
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

const said = (lines: ReadonlyArray<{ stepId: string; workedMinutes: number | null; outcome: string | null; leftMinutes: number | null; reason: string | null }>) =>
  lines.map((l) => ({ stepId: l.stepId, workedMinutes: l.workedMinutes, outcome: l.outcome, leftMinutes: l.leftMinutes, reason: l.reason }));

async function audit(tx: Tx, actorId: string, action: string, c: CardRow, after: Prisma.InputJsonValue): Promise<void> {
  await tx.auditLogEntry.create({
    data: { actorId, action, entityType: 'JobCard', entityId: c.id, before: { status: c.status, lines: said(c.lines) }, after },
  });
}

/** The plan once a card's work is approved or taken back: what this person has left on each step, its progress, then its dates. */
async function movePlan(tx: Tx, c: CardRow, now: Date): Promise<void> {
  const stepIds = c.lines.map((l) => l.stepId);
  if (!stepIds.length) return;
  const scheduleIds = [...new Set(c.lines.map((l) => l.step.schedule.id))].sort();
  for (const id of scheduleIds) await tx.$queryRaw`SELECT 1 FROM "project_schedules" WHERE "id" = ${id} FOR UPDATE`;
  // The newest approved word on each step; "not started" leaves it as it was.
  const words = await tx.jobCardLine.findMany({
    where: { stepId: { in: stepIds }, outcome: { in: ['FINISHED', 'MORE_NEEDED'] }, card: { recipientId: c.recipientId, status: 'APPROVED' } },
    select: { stepId: true, outcome: true, leftMinutes: true },
    orderBy: { card: { workDate: 'asc' } },
  });
  for (const l of c.lines) {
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
 * What the plan gives each person on a day: their steps begun by then, with
 * every step before them done, and work of theirs left. A sent timesheet counts
 * here before it is approved, so the next morning's card doesn't repeat it.
 */
export async function workFor(db: Db, workDate: string, closed: ClosedDays, dayMinutes: number): Promise<Work[]> {
  const day = parseDay(workDate)!;
  const steps = await db.projectStep.findMany({
    where: { schedule: { status: 'ACTIVE', project: { active: true, status: { notIn: [...CLOSED_PROJECT] } } } },
    include: { crew: true, after: { select: { afterId: true } }, schedule: { select: { projectNumber: true } } },
    orderBy: [{ schedule: { projectNumber: 'asc' } }, { scheduleId: 'asc' }, { position: 'asc' }],
  });
  const ids = steps.map((s) => s.id);
  const booked = await approvedMinutes(db, ids);
  const sent = await db.jobCardLine.findMany({
    where: { stepId: { in: ids }, outcome: { in: ['FINISHED', 'MORE_NEEDED'] }, card: { status: 'SUBMITTED', workDate: { lt: day } } },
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
  const out: Work[] = [];
  for (const s of steps) {
    if (s.progress >= 100 || s.after.some((a) => !done.has(a.afterId))) continue;
    const start = s.actualStart ?? s.forecastStart ?? s.baselineStart;
    // Everything before it done lets it begin, but not ahead of its plan.
    const begins = s.after.length ? s.baselineStart ?? start : start;
    const end = s.forecastEnd ?? s.baselineEnd;
    if (!begins || !end || begins > day) continue;
    for (const c of s.crew) {
      const minutes = dayShare(left(s, c), c.hoursPerDay ? Math.round(c.hoursPerDay.toNumber() * 60) : null, day, end, dayMinutes, closed);
      if (minutes > 0) out.push({ recipientId: c.recipientId, stepId: s.id, stepName: s.name, projectNumber: s.schedule.projectNumber, minutes });
    }
  }
  return out;
}

export const JobCardService = {
  /** The signed-in person's own cards, newest first; `person` is null when no recipient is linked to their account. */
  async mine(actor: CardActor) {
    const me = await prisma.recipient.findUnique({ where: { userId: actor.id }, select: { id: true, name: true } });
    const cards = me ? await prisma.jobCard.findMany({ where: { recipientId: me.id }, include: CARD_INCLUDE, orderBy: { workDate: 'desc' }, take: 10 }) : [];
    return { person: me, startsOn: await jobCardsFrom(), cards: await viewsOf(prisma, cards, actor) };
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
      const people = await prisma.recipient.findMany({ where: CARD_PEOPLE, select: { id: true, name: true, labourRate: { select: { role: true } } }, orderBy: { name: 'asc' } });
      const work = await workFor(prisma, workDate, closed, dayMinutes);
      preview = people.map((p) => {
        const lines = work.filter((w) => w.recipientId === p.id).map((w) => ({ stepId: w.stepId, stepName: w.stepName, projectNumber: w.projectNumber, plannedMinutes: w.minutes }));
        return { recipient: { id: p.id, name: p.name, trade: p.labourRate?.role ?? null }, plannedMinutes: lines.reduce((n, l) => n + l.plannedMinutes, 0), lines };
      });
    }
    return {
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

  /** Saves the timesheet beside a card, and sends it for approval when `send`. */
  async save(id: string, lines: LineInput[], send: boolean, actor: CardActor, tx: Tx, now = new Date()): Promise<JobCardView> {
    const c = await held(tx, id);
    if (c.recipient.userId !== actor.id && !actor.records) throw Errors.notFound('Job card');
    needStatus(c, ['OPEN', 'RETURNED'], 'filled in');
    if (c.dueAt <= now) throw Errors.invalidState('The cut-off has passed, so this timesheet is closed at zero. Ask whoever approves it to reopen it.');
    const given = new Map(lines.map((l) => [l.id, l]));
    if (given.size !== lines.length || lines.some((l) => !c.lines.some((x) => x.id === l.id))) throw Errors.validation('A line is not on this job card.');
    const minutes = (hours: number | null) => (hours === null ? null : Math.round(hours * 60));
    const next = c.lines.map((l) => {
      const g = given.get(l.id);
      return g
        ? { ...l, workedMinutes: minutes(g.workedHours), outcome: g.outcome, leftMinutes: g.outcome === 'MORE_NEEDED' ? minutes(g.leftHours) : null, reason: g.reason?.trim() || null }
        : l;
    });
    if (send) {
      const booked = await approvedMinutes(tx, next.map((l) => l.stepId));
      for (const l of next) {
        const crew = l.step.crew.find((x) => x.recipientId === c.recipientId);
        const problem = lineProblem({
          ...l,
          name: `${l.step.schedule.projectNumber} ${l.step.name}`,
          neededBefore: crew ? leftOf(crew, booked.get(`${l.stepId}:${c.recipientId}`) ?? 0) : l.plannedMinutes,
        });
        if (problem) throw Errors.validation(problem);
      }
      const clock = (await clocksFor(tx, [c])).get(cardKey(c.recipientId, c.workDate));
      const total = next.reduce((n, l) => n + (l.workedMinutes ?? 0), 0);
      if (clock && !clock.clockOut) throw Errors.validation('There is no clock-out, so the day counts as zero until HR puts it right.');
      if (clock && total > atWorkMinutes(clock)) throw Errors.validation(`${hoursText(total)} is more than the ${hoursText(atWorkMinutes(clock))} clocked, less lunch.`);
    }
    for (const l of next) {
      await tx.jobCardLine.update({ where: { id: l.id }, data: { workedMinutes: l.workedMinutes, outcome: l.outcome, leftMinutes: l.leftMinutes, reason: l.reason } });
    }
    await tx.jobCard.update({
      where: { id },
      data: { filledById: actor.id, ...(send ? { status: 'SUBMITTED' as const, submittedById: actor.id, submittedAt: now } : {}) },
    });
    await audit(tx, actor.id, send ? 'JOB_CARD_SENT' : 'JOB_CARD_SAVED', c, { lines: said(next) });
    return viewOne(tx, id, actor);
  },

  /** Agrees a timesheet: posts its hours and moves the plan. */
  async approve(id: string, actor: CardActor, tx: Tx, now = new Date()): Promise<JobCardView> {
    const c = await held(tx, id);
    needStatus(c, ['SUBMITTED'], 'approved');
    await checkDecider(tx, c, actor.id);
    const clock = (await clocksFor(tx, [c])).get(cardKey(c.recipientId, c.workDate));
    const problem = holdUp(c, clock);
    if (problem) throw Errors.invalidState(problem);
    const workDate = dayKey(c.workDate);
    const rules = await timeRules(tx);
    const worked = c.lines.filter((l) => l.workedMinutes).map((l) => ({ minutes: l.workedMinutes!, what: l }));
    const timesheetId = await postJobCardDay(tx, {
      timesheetId: c.timesheetId, recipientId: c.recipientId, workDate, clockIn: clock!.clockIn, clockOut: clock!.clockOut!,
      stretches: layOut(clock!.clockIn, clock!.clockOut!, workDate, rules.ordinaryStart, worked)
        .map((s) => ({ stepId: s.what.stepId, start: s.start, end: s.end, note: s.what.reason })),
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
        where: { id: { in: c.lines.map((l) => l.step.schedule.id) }, status: { not: 'ACTIVE' } }, select: { name: true, status: true },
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
    const [people, rows, approved] = await Promise.all([
      prisma.recipient.findMany({ where: CARD_PEOPLE, ...person, orderBy: { name: 'asc' } }),
      prisma.clockTime.findMany({ where: { workDate: day }, include: { recipient: person } }),
      prisma.jobCard.findMany({ where: { workDate: day, status: 'APPROVED' }, select: { recipientId: true } }),
    ]);
    const all = [...people, ...rows.map((r) => r.recipient).filter((p) => !people.some((x) => x.id === p.id))];
    return {
      workDate,
      people: all.map((p) => {
        const r = rows.find((x) => x.recipientId === p.id);
        return {
          recipient: { id: p.id, name: p.name, trade: p.labourRate?.role ?? null },
          clockIn: r ? localTimeText(r.clockIn).slice(11) : null,
          clockOut: r?.clockOut ? localTimeText(r.clockOut).slice(11) : null,
          atWorkMinutes: r ? atWorkMinutes(r) : null,
          /** Their timesheet is approved, so the times stay. */
          locked: approved.some((c) => c.recipientId === p.id),
        };
      }),
    };
  },

  /** HR's clock times for a day. A clock-out at or before the clock-in is the next morning's. */
  async setClockTimes(workDate: string, rows: ClockInput[], actorId: string) {
    if (workDate > saToday()) throw Errors.validation('Clock times are loaded once the day has begun, not ahead.');
    if (new Set(rows.map((r) => r.recipientId)).size !== rows.length) throw Errors.validation('Each person is listed once.');
    const day = parseDay(workDate)!;
    const show = (x: Date | null | undefined) => (x ? localTimeText(x) : null);
    await prisma.$transaction(async (tx) => {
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
        if (clockIn && clockOut && clockOut <= clockIn) clockOut = new Date(clockOut.getTime() + 86_400_000);

        const where = { recipientId_workDate: { recipientId: r.recipientId, workDate: day } };
        await tx.$queryRaw`SELECT 1 FROM "job_cards" WHERE "recipient_id" = ${r.recipientId} AND "work_date" = ${workDate}::date FOR UPDATE`;
        const card = await tx.jobCard.findUnique({ where, select: { status: true } });
        const old = await tx.clockTime.findUnique({ where });
        if (show(old?.clockIn) === show(clockIn) && show(old?.clockOut) === show(clockOut)) continue;
        if (card?.status === 'APPROVED') throw Errors.invalidState(`${person.name}'s timesheet of ${workDate} is approved, so the clock times stay. Have it reopened first.`);
        if (!clockIn) await tx.clockTime.delete({ where });
        else await tx.clockTime.upsert({ where, create: { recipientId: r.recipientId, workDate: day, clockIn, clockOut, loadedById: actorId }, update: { clockIn, clockOut, loadedById: actorId } });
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
};
