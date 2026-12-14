// The work the plan gives (ADR-073, ADR-074): to a morning's cards, and for the
// days to come as if everything goes to plan. Only reads: a look ahead gives
// nobody a card or a line.
import type { Prisma } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { saToday } from '../../shared/dates.js';
import { dayKey, isWorkingDay, parseDay, type ClosedDays } from '../../shared/working-days.js';
import { approvedMinutes, jobCardsFrom, leftOf, planSettings, planSteps } from '../operations/schedule-plan.service.js';
import { dayWork, type WorkStep } from './job-card.rules.js';
import { walkPlan } from './plan-ahead.rules.js';
import { PEOPLE_TYPES } from './timesheet.service.js';

type Db = Prisma.TransactionClient | typeof prisma;

const DAY_MS = 86_400_000;
/** As far ahead as the plan is walked, from today; nothing is given for days after that. */
export const MAX_AHEAD_DAYS = 184;

const CLOSED_PROJECT = ['COMPLETED', 'CANCELLED'] as const;
const UNDER_WAY = { status: 'ACTIVE', project: { active: true, status: { notIn: [...CLOSED_PROJECT] } } } satisfies Prisma.ProjectScheduleWhereInput;
/** A step that takes hours: not finished, on a schedule under way of an open project. */
export const OPEN_STEP = { progress: { lt: 100 }, schedule: UNDER_WAY } satisfies Prisma.ProjectStepWhereInput;
/** Who gets a job card: active workers and contractors with a trade. */
export const CARD_PEOPLE = { active: true, type: { in: [...PEOPLE_TYPES] }, labourRateId: { not: null } } satisfies Prisma.RecipientWhereInput;

export interface Work { recipientId: string; stepId: string; stepName: string; projectNumber: string; minutes: number }

/**
 * Every step of the schedules under way, as a day's work is taken from it, with
 * what each person has left. A sent timesheet counts here before it is
 * approved; `before` leaves out those of that day and later. For those `unsent`
 * says, a card still out counts as done to plan.
 */
async function workSteps(db: Db, { before, unsent }: { before?: Date; unsent?: (recipientId: string) => boolean } = {}) {
  const rows = await db.projectStep.findMany({
    where: { schedule: UNDER_WAY },
    include: { crew: true, after: { select: { afterId: true } }, schedule: { select: { projectNumber: true } } },
    orderBy: [{ schedule: { projectNumber: 'asc' } }, { scheduleId: 'asc' }, { position: 'asc' }],
  });
  const ids = rows.map((s) => s.id);
  const booked = await approvedMinutes(db, ids);
  const sent = await db.jobCardLine.findMany({
    where: { stepId: { in: ids }, outcome: { in: ['FINISHED', 'MORE_NEEDED'] }, card: { status: 'SUBMITTED', ...(before ? { workDate: { lt: before } } : {}) } },
    select: { stepId: true, outcome: true, leftMinutes: true, card: { select: { recipientId: true, workDate: true } } },
    orderBy: { card: { workDate: 'asc' } },
  });
  const out = unsent ? (await db.jobCardLine.findMany({
    where: { stepId: { in: ids }, card: { status: { in: ['OPEN', 'RETURNED'] } } },
    select: { stepId: true, plannedMinutes: true, card: { select: { recipientId: true, workDate: true } } },
  })).filter((l) => unsent(l.card.recipientId)) : [];
  const steps = rows.map((s): WorkStep => {
    const [said, still] = [sent.filter((l) => l.stepId === s.id), out.filter((l) => l.stepId === s.id)];
    const crew = s.crew.map((c) => {
      const last = said.filter((l) => l.card.recipientId === c.recipientId).at(-1);
      const left = last ? (last.outcome === 'FINISHED' ? 0 : last.leftMinutes ?? 0) : leftOf(c, booked.get(`${s.id}:${c.recipientId}`) ?? 0);
      // What they last said is left already counts a card of an earlier day.
      const toDo = still.filter((l) => l.card.recipientId === c.recipientId && (!last || l.card.workDate > last.card.workDate)).reduce((n, l) => n + l.plannedMinutes, 0);
      return { recipientId: c.recipientId, left: Math.max(0, left - toDo), perDay: c.hoursPerDay ? Math.round(c.hoursPerDay.toNumber() * 60) : null, unsaid: left === 0 && c.leftMinutes === null && !last };
    });
    return {
      id: s.id, baselineStart: s.baselineStart, baselineEnd: s.baselineEnd, forecastStart: s.forecastStart, forecastEnd: s.forecastEnd, actualStart: s.actualStart,
      finished: s.progress >= 100,
      done: s.progress >= 100 || ((said.length > 0 || still.length > 0) && crew.every((c) => c.left === 0)),
      after: s.after.map((a) => a.afterId), crew,
    };
  });
  return { rows, steps, booked };
}

/**
 * What the plan gives each person on a day: their steps begun by then, and work
 * of theirs left. A timesheet sent for an earlier day counts, so the next
 * morning's card doesn't repeat it. For a day after the next cards, ask
 * `planAhead`: this gives the same hours again.
 */
export async function workFor(db: Db, workDate: string, closed: ClosedDays, dayMinutes: number): Promise<Work[]> {
  const day = parseDay(workDate)!;
  const { rows, steps } = await workSteps(db, { before: day });
  const byId = new Map(rows.map((s) => [s.id, s]));
  return dayWork(steps, day, dayMinutes, closed).map((w) => ({ ...w, stepName: byId.get(w.stepId)!.name, projectNumber: byId.get(w.stepId)!.schedule.projectNumber }));
}

/** One person's card for a day to come, as the plan stands now. */
export interface AheadDay { recipientId: string; workDate: string; dayOff: boolean; lines: Array<{ stepId: string; stepName: string; projectNumber: string; plannedMinutes: number }> }

export interface AheadPlan { people: Array<{ id: string; name: string; labourRate: { role: string } | null }>; days: AheadDay[]; dayMinutes: number }
export const NOTHING_AHEAD: AheadPlan = { people: [], days: [], dayMinutes: 0 };

/**
 * The cards the plan would give out from `from` to `to`, today's too for
 * whoever has none yet: each day's work taken off what is left, a card still
 * out as done to plan, and someone away given none. Nothing is written.
 */
export async function planAhead(from: string, to: string, now = new Date()): Promise<AheadPlan> {
  const today = parseDay(saToday(now))!;
  const [first, last] = [parseDay(from)!, new Date(Math.min(parseDay(to)!.getTime(), today.getTime() + MAX_AHEAD_DAYS * DAY_MS))];
  if (last < today || first > last) return NOTHING_AHEAD;
  const workDate = { gte: today, lte: last };
  const [{ closed, dayMinutes }, startsOn, people, away, cards, recorded, weekends] = await Promise.all([
    planSettings(), jobCardsFrom(),
    prisma.recipient.findMany({ where: CARD_PEOPLE, select: { id: true, name: true, labourRate: { select: { role: true } } }, orderBy: [{ name: 'asc' }, { id: 'asc' }] }),
    prisma.absence.findMany({ where: { workDate }, select: { recipientId: true, workDate: true } }),
    prisma.jobCard.findMany({ where: { workDate }, select: { recipientId: true, workDate: true } }),
    prisma.timesheet.findMany({ where: { workDate }, select: { recipientId: true, workDate: true } }),
    prisma.dayOffWork.findMany({ where: { workDate, step: OPEN_STEP }, select: { recipientId: true, workDate: true, stepId: true, minutes: true } }),
  ]);
  const key = (recipientId: string, day: string) => `${recipientId} ${day}`;
  const none = new Set([...away, ...cards, ...recorded].map((x) => key(x.recipientId, dayKey(x.workDate))));
  const known = new Set(people.map((p) => p.id));
  const takes = (recipientId: string, day: string) => known.has(recipientId) && !none.has(key(recipientId, day));
  // Whoever's card is still to go out this morning gets the hours of an earlier one not sent again, as `workFor` gives them.
  const unsent = (recipientId: string) => !isWorkingDay(today, closed) || !takes(recipientId, dayKey(today));
  const { rows, steps, booked } = await workSteps(prisma, { unsent });

  // The dates are brought up to date only once job cards have started, as `settlePlan` does.
  let working = today;
  while (!isWorkingDay(working, closed) && working < last) working = new Date(working.getTime() + DAY_MS);
  const plan = startsOn && startsOn <= dayKey(working) ? await planSteps(prisma, rows, { today, closed, dayMinutes, cards: true, approved: booked }) : null;
  const schedules = [...new Set(rows.map((s) => s.scheduleId))].map((id) => {
    const mine = (_: unknown, i: number) => rows[i]!.scheduleId === id;
    return { work: steps.filter(mine), plan: plan && plan.filter(mine) };
  });
  const lines = walkPlan(schedules, {
    from: today, to: last, closed, dayMinutes, takes,
    dayOff: weekends.map((w) => ({ day: dayKey(w.workDate), stepId: w.stepId, recipientId: w.recipientId, minutes: w.minutes })),
  });

  const byId = new Map(rows.map((s) => [s.id, s]));
  const given = new Map<string, AheadDay['lines']>();
  for (const l of lines) {
    const s = byId.get(l.stepId)!;
    const k = key(l.recipientId, l.day);
    given.set(k, [...(given.get(k) ?? []), { stepId: s.id, stepName: s.name, projectNumber: s.schedule.projectNumber, plannedMinutes: l.minutes }]);
  }
  const days: AheadDay[] = [];
  for (let d = first > today ? first : today; d <= last; d = new Date(d.getTime() + DAY_MS)) {
    const [day, dayOff] = [dayKey(d), !isWorkingDay(d, closed)];
    for (const p of people) {
      const theirs = given.get(key(p.id, day));
      // A working day gives everyone a card, with or without work on it; a day off only whoever was given some.
      if (takes(p.id, day) && (theirs || !dayOff)) days.push({ recipientId: p.id, workDate: day, dayOff, lines: theirs ?? [] });
    }
  }
  return { people, days, dayMinutes };
}
