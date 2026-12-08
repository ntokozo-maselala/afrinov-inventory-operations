// What job cards do by themselves (ADR-073): close at their cut-off, take
// deliveries Stores has received as done, and go out each working morning.
import { prisma } from '../../shared/db.js';
import { saDayOf } from '../../shared/dates.js';
import { isWorkingDay, parseDay } from '../../shared/working-days.js';
import { jobCardsFrom, planSettings, settlePlan } from '../operations/schedule-plan.service.js';
import { cutOff } from './job-card.rules.js';
import { CARD_PEOPLE, workFor } from './job-card.service.js';
import { localParts } from './time-rules.js';
import { timeRules } from './timesheet.service.js';

export interface JobCardTick { closed: number; delivered: number; issued: number }

/** Steps waiting for an order Stores has received in full are done, on the day the last of it came. */
async function finishDeliveries(today: string): Promise<number> {
  const steps = await prisma.projectStep.findMany({
    where: { progress: { lt: 100 }, schedule: { status: 'ACTIVE' }, order: { status: 'RECEIVED' } },
    select: { id: true, scheduleId: true, actualStart: true, order: { select: { deliveredAt: true, goodsReceipts: { where: { status: 'POSTED' }, select: { receivedAt: true, postedAt: true } } } } },
  });
  for (const s of steps) {
    const { goodsReceipts: receipts, deliveredAt } = s.order!;
    // An order once received in one go has no receipt for it: its own date, when after every receipt was booked.
    const whole = deliveredAt && receipts.every((r) => deliveredAt.getTime() > (r.postedAt ?? r.receivedAt).getTime() + 60_000) ? [deliveredAt] : [];
    const last = [...receipts.map((r) => r.receivedAt), ...whole].map((at) => saDayOf(at)).sort().at(-1);
    const end = parseDay(last && last < today ? last : today)!;
    const actualStart = s.actualStart && s.actualStart < end ? s.actualStart : end;
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "project_schedules" WHERE "id" = ${s.scheduleId} FOR UPDATE`;
      await tx.projectStep.updateMany({ where: { id: s.id, progress: { lt: 100 } }, data: { progress: 100, actualStart, actualEnd: end } });
    });
  }
  return steps.length;
}

/** Gives everyone without one their card for today. One backend at a time, so nobody gets two. */
async function issue(today: string, now: Date): Promise<number> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('afrinov:job-cards'))::text`;
    const workDate = parseDay(today)!;
    const { closed, dayMinutes } = await planSettings(tx);
    const people = await tx.recipient.findMany({ where: CARD_PEOPLE, select: { id: true } });
    const cards = await tx.jobCard.findMany({ where: { workDate }, select: { recipientId: true } });
    // A day already recorded on Timesheets stays there.
    const days = await tx.timesheet.findMany({ where: { workDate }, select: { recipientId: true } });
    const has = new Set([...cards, ...days].map((x) => x.recipientId));
    const wanted = people.filter((p) => !has.has(p.id));
    const work = wanted.length ? await workFor(tx, today, closed, dayMinutes) : [];
    for (const p of wanted) {
      await tx.jobCard.create({
        data: {
          recipientId: p.id, workDate, dayMinutes, issuedAt: now, dueAt: cutOff(today, closed),
          lines: { create: work.filter((w) => w.recipientId === p.id).map((w, i) => ({ position: i + 1, stepId: w.stepId, plannedMinutes: w.minutes })) },
        },
      });
    }
    return wanted.length;
  }, { timeout: 60_000 });
}

/** Brings job cards up to date. Safe to run at any time, as often as wanted. */
export async function tickJobCards(now = new Date()): Promise<JobCardTick> {
  const today = saDayOf(now);
  const past = await prisma.jobCard.updateMany({ where: { status: { in: ['OPEN', 'RETURNED'] }, dueAt: { lte: now } }, data: { status: 'CLOSED' } });
  const did: JobCardTick = { closed: past.count, delivered: 0, issued: 0 };
  const from = await jobCardsFrom();
  if (!from || from > today) return did;
  did.delivered = await finishDeliveries(today);

  const day = parseDay(today)!;
  const begun = localParts(now).minute >= (await timeRules()).ordinaryStart && isWorkingDay(day, (await planSettings()).closed);
  const missing = begun && (await prisma.recipient.count({
    where: { ...CARD_PEOPLE, jobCards: { none: { workDate: day } }, timesheets: { none: { workDate: day } } },
  })) > 0;
  // The plan is brought up to date before the cards are taken from it.
  if (did.closed || did.delivered || missing) {
    for (const s of await prisma.projectSchedule.findMany({ where: { status: 'ACTIVE' }, select: { id: true } })) {
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "project_schedules" WHERE "id" = ${s.id} FOR UPDATE`;
        await settlePlan(tx, s.id, now);
      });
    }
  }
  if (missing) did.issued = await issue(today, now);
  return did;
}

interface Log { info(fields: Record<string, unknown>, message: string): void; error(fields: Record<string, unknown>, message: string): void }

/** Ticks now and every five minutes. Never stops the server: a tick that fails is logged and the next tries again. */
export function startJobCards(log: Log, everyMs = 5 * 60 * 1000): NodeJS.Timeout {
  const tick = async () => {
    try {
      const did = await tickJobCards();
      if (did.closed || did.delivered || did.issued) log.info({ event: 'job-cards', ...did }, 'Job cards brought up to date');
    } catch (err) {
      log.error({ event: 'job-cards-failed', err }, 'Job cards could not be brought up to date');
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), everyMs);
  timer.unref();
  return timer;
}
