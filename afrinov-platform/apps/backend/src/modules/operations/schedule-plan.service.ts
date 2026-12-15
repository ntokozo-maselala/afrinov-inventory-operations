// Keeping a schedule's dates and progress right (ADR-073): the steps that
// follow others, the hours people still need, and the work approved so far.
// Callers hold the schedule's row FOR UPDATE.
import { Prisma } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { saDayOf, saToday } from '../../shared/dates.js';
import { addWorkingDays, dayKey, parseClosedDays, parseDay, type ClosedDays } from '../../shared/working-days.js';
import { SettingsService } from '../settings/settings.service.js';
import { percentDone } from '../project-control/job-card.rules.js';
import { parseClock } from '../project-control/time-rules.js';
import { expectedDates, plannedDates, type PlanStep } from './schedule-plan.rules.js';

type Tx = Prisma.TransactionClient;

/** The day job cards start; null while they are off. */
export async function jobCardsFrom(tx?: Tx): Promise<string | null> {
  const v = await SettingsService.getValue<string>('projects.jobCardsFrom', tx);
  return typeof v === 'string' && parseDay(v) ? v : null;
}

/** Whether job cards have started. */
export async function jobCardsOn(tx?: Tx, today = saToday()): Promise<boolean> {
  const from = await jobCardsFrom(tx);
  return from !== null && from <= today;
}

/** `cutOffAt`: when an unsent job card closes on the next working day, in minutes after midnight. */
export async function planSettings(tx?: Tx): Promise<{ closed: ClosedDays; dayMinutes: number; cutOffAt: number }> {
  const [closed, hours, cutOff] = await Promise.all([
    SettingsService.getValue<string>('projects.closedDays', tx), SettingsService.getValue<number>('projects.hoursPerDay', tx),
    SettingsService.getValue<string>('projects.jobCardCutOff', tx),
  ]);
  return { closed: parseClosedDays(typeof closed === 'string' ? closed : '').days, dayMinutes: Math.round((typeof hours === 'number' ? hours : 8) * 60), cutOffAt: parseClock(cutOff) ?? 1440 };
}

/** Approved minutes on steps, keyed "stepId:recipientId". */
export async function approvedMinutes(db: Tx | typeof prisma, stepIds: string[]): Promise<Map<string, number>> {
  const rows = await db.timeEntry.findMany({
    where: { stepId: { in: stepIds }, timesheet: { status: 'APPROVED' } },
    select: { stepId: true, minutes: true, timesheet: { select: { recipientId: true } } },
  });
  const out = new Map<string, number>();
  for (const r of rows) {
    const key = `${r.stepId}:${r.timesheet.recipientId}`;
    out.set(key, (out.get(key) ?? 0) + r.minutes);
  }
  return out;
}

/** What someone on a crew still has to do: what they last said, else planned less booked. */
export function leftOf(c: { leftMinutes: number | null; plannedHours: Prisma.Decimal }, booked: number): number {
  return c.leftMinutes ?? Math.max(0, Math.round(c.plannedHours.toNumber() * 60) - booked);
}

/** Steps as their dates are worked out from: with `cards`, the hours each person still needs, a card not decided yet counting as done to plan. */
export async function planSteps(
  db: Tx | typeof prisma,
  steps: ReadonlyArray<Prisma.ProjectStepGetPayload<{ include: { after: { select: { afterId: true } }; crew: true } }>>,
  { today, closed, dayMinutes, cards, approved }: { today: Date; closed: ClosedDays; dayMinutes: number; cards: boolean; /** Where the caller has read them: `approvedMinutes` of these steps. */ approved?: Map<string, number> },
): Promise<PlanStep[]> {
  const ids = steps.map((s) => s.id);
  const [booked, cardLines] = cards ? await Promise.all([
    approved ?? approvedMinutes(db, ids),
    db.jobCardLine.findMany({
      where: { stepId: { in: ids }, card: { status: { not: 'CLOSED' } } },
      select: { stepId: true, plannedMinutes: true, card: { select: { recipientId: true, workDate: true, status: true } } },
    }),
  ]) : [new Map<string, number>(), []];

  return steps.map((s) => ({
    id: s.id, baselineStart: s.baselineStart, baselineEnd: s.baselineEnd, forecastStart: s.forecastStart, forecastEnd: s.forecastEnd,
    actualStart: s.actualStart, actualEnd: s.actualEnd, done: s.progress >= 100, after: s.after.map((a) => a.afterId),
    crew: s.crew.map((c) => {
      const mine = cardLines.filter((l) => l.stepId === s.id && l.card.recipientId === c.recipientId);
      const waiting = mine.filter((l) => l.card.status !== 'APPROVED');
      const last = mine.reduce<Date | null>((m, l) => (!m || l.card.workDate > m ? l.card.workDate : m), null);
      const next = last ? addWorkingDays(last, 1, closed) : today;
      return {
        left: Math.max(0, leftOf(c, booked.get(`${s.id}:${c.recipientId}`) ?? 0) - waiting.reduce((n, l) => n + l.plannedMinutes, 0)),
        perDay: c.hoursPerDay ? Math.round(c.hoursPerDay.toNumber() * 60) : dayMinutes,
        from: next > today ? next : today,
      };
    }),
  }));
}

/**
 * Sets a schedule's dates from its links and, once job cards have started, from
 * the hours still needed. While planning it moves the plan; under way, only the
 * expected dates: the baseline changes by a re-plan. A card not decided yet
 * counts as done to plan, so nothing is late until it is known to be.
 */
export async function settlePlan(tx: Tx, scheduleId: string, now = new Date()): Promise<void> {
  const schedule = await tx.projectSchedule.findUniqueOrThrow({
    where: { id: scheduleId },
    select: {
      status: true,
      steps: { orderBy: { position: 'asc' }, include: { after: { select: { afterId: true } }, crew: true } },
    },
  });
  const linked = schedule.steps.some((s) => s.after.length > 0);
  const day = saDayOf(now);
  const cards = schedule.status === 'ACTIVE' && await jobCardsOn(tx, day);
  if (!linked && !cards) return;
  const { closed, dayMinutes } = await planSettings(tx);
  const today = parseDay(day)!;
  const steps = await planSteps(tx, schedule.steps, { today, closed, dayMinutes, cards });

  if (schedule.status === 'PLANNING') {
    for (const [id, d] of plannedDates(steps, closed)) {
      const s = schedule.steps.find((x) => x.id === id)!;
      if (s.baselineStart?.getTime() !== d.start.getTime() || s.baselineEnd?.getTime() !== d.end.getTime()) {
        await tx.projectStep.update({ where: { id }, data: { baselineStart: d.start, baselineEnd: d.end } });
      }
    }
  } else if (schedule.status === 'ACTIVE') {
    for (const [id, d] of expectedDates(steps, { today, closed, cards })) {
      const s = schedule.steps.find((x) => x.id === id)!;
      if (s.progress >= 100) continue;
      if (s.forecastStart?.getTime() !== d.start.getTime() || s.forecastEnd?.getTime() !== d.end.getTime()) {
        await tx.projectStep.update({ where: { id }, data: { forecastStart: d.start, forecastEnd: d.end } });
      }
    }
  }
}

/** Brings the plan up to date after time on these steps was approved or taken back, or who is on them changed. Nothing while job cards are off. */
export async function settleSteps(tx: Tx, stepIds: string[], now = new Date()): Promise<void> {
  if (!stepIds.length || !(await jobCardsOn(tx))) return;
  const schedules = await tx.projectSchedule.findMany({ where: { status: 'ACTIVE', steps: { some: { id: { in: stepIds } } } }, select: { id: true }, orderBy: { id: 'asc' } });
  for (const s of schedules) await tx.$queryRaw`SELECT 1 FROM "project_schedules" WHERE "id" = ${s.id} FOR UPDATE`;
  await settleProgress(tx, stepIds);
  for (const s of schedules) await settlePlan(tx, s.id, now);
}

/** Works out each step's progress, and the days it began and finished, from the time approved and what its people still need. */
export async function settleProgress(tx: Tx, stepIds: string[]): Promise<void> {
  const steps = await tx.projectStep.findMany({ where: { id: { in: stepIds }, schedule: { status: 'ACTIVE' } }, include: { crew: true, order: { select: { status: true } } } });
  const entries = await tx.timeEntry.findMany({
    where: { stepId: { in: stepIds }, timesheet: { status: 'APPROVED' } },
    select: { stepId: true, minutes: true, timesheet: { select: { recipientId: true, workDate: true } } },
  });
  // Work said to be finished with no hours on it is on no working day.
  const saidDone = await tx.jobCardLine.findMany({
    where: { stepId: { in: stepIds }, outcome: 'FINISHED', card: { status: 'APPROVED' } },
    select: { stepId: true, card: { select: { workDate: true } } },
    orderBy: { card: { workDate: 'desc' } },
  });
  for (const s of steps) {
    // Stores has received its order: it is done, whatever time goes on it (job-card.job.ts).
    if (s.order?.status === 'RECEIVED') continue;
    // Nobody is on it: its progress is typed.
    if (!s.crew.length) continue;
    const mine = entries.filter((e) => e.stepId === s.id);
    const worked = mine.reduce((n, e) => n + e.minutes, 0);
    const left = s.crew.reduce((n, c) => n + leftOf(c, mine.filter((e) => e.timesheet.recipientId === c.recipientId).reduce((m, e) => m + e.minutes, 0)), 0);
    const days = mine.map((e) => dayKey(e.timesheet.workDate)).sort();
    // Done once everyone on it has said so, never by its hours running out.
    const finished = s.crew.every((c) => c.leftMinutes === 0);
    const progress = finished ? 100 : Math.min(99, percentDone(worked, left));
    const said = saidDone.find((l) => l.stepId === s.id);
    const end = finished ? parseDay(days.at(-1) ?? (said ? dayKey(said.card.workDate) : saToday()))! : null;
    const first = days[0] ? parseDay(days[0])! : end;
    const actualStart = first && s.actualStart && s.actualStart < first ? s.actualStart : first;
    await tx.projectStep.update({
      where: { id: s.id },
      data: { progress, actualStart, actualEnd: end },
    });
  }
}
