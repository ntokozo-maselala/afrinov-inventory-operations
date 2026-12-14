// What job cards do by themselves (ADR-073): close at their cut-off, take
// deliveries Stores has received as done, go out each working morning and on a
// weekend or other closed day someone was given work for (ADR-074), and take on
// work planned after that until they are sent.
import { prisma } from '../../shared/db.js';
import { saDayOf } from '../../shared/dates.js';
import { dayKey, isWorkingDay, parseDay } from '../../shared/working-days.js';
import { jobCardsFrom, planSettings, settlePlan } from '../operations/schedule-plan.service.js';
import { cutOff } from './job-card.rules.js';
import { cardKey } from './job-card.service.js';
import { CARD_PEOPLE, OPEN_STEP, workFor } from './plan-ahead.js';
import { localParts } from './time-rules.js';
import { timeRules } from './timesheet.service.js';

export interface JobCardTick { closed: number; delivered: number; issued: number; added: number }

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

/** The furthest back cards are made good. */
const MISSED_DAYS = 7;

/** Working days before today with no cards at all, since the last that had some, or since job cards were switched on: the backend was off. */
async function missedDays(today: string): Promise<string[]> {
  const end = parseDay(today)!;
  const last = await prisma.jobCard.findFirst({ where: { dayOff: false, workDate: { lt: end } }, orderBy: { workDate: 'desc' }, select: { workDate: true } });
  const { closed } = await planSettings();
  // With no card yet, a start date typed in the past makes none for the days before it was typed.
  const switchedOn = last ? null : await prisma.setting.findUnique({ where: { key: 'projects.jobCardsFrom' }, select: { updatedAt: true } });
  const since = last ? last.workDate.getTime() + 86_400_000 : switchedOn ? parseDay(saDayOf(switchedOn.updatedAt))!.getTime() : end.getTime();
  const out: string[] = [];
  const first = Math.max(since, end.getTime() - MISSED_DAYS * 86_400_000);
  for (let t = first; t < end.getTime(); t += 86_400_000) if (isWorkingDay(new Date(t), closed)) out.push(dayKey(new Date(t)));
  return out;
}

/** Gives everyone without one their card for a day, today's or one missed. One backend at a time, so nobody gets two. */
async function issue(date: string, now: Date): Promise<number> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('afrinov:job-cards'))::text`;
    const workDate = parseDay(date)!;
    const { closed, dayMinutes, cutOffAt } = await planSettings(tx);
    const due = [cutOff(date, closed, cutOffAt), cutOff(saDayOf(now), closed, cutOffAt)].sort((a, b) => b.getTime() - a.getTime())[0]!;
    // Nobody gets a card for a day they were away, or one before they were here.
    const here = date < saDayOf(now) ? { createdAt: { lt: new Date(workDate.getTime() + 86_400_000) } } : {};
    const people = await tx.recipient.findMany({ where: { ...CARD_PEOPLE, ...here, absences: { none: { workDate } } }, select: { id: true } });
    const cards = await tx.jobCard.findMany({ where: { workDate }, select: { recipientId: true } });
    // A day already recorded on Timesheets stays there.
    const days = await tx.timesheet.findMany({ where: { workDate }, select: { recipientId: true } });
    const has = new Set([...cards, ...days].map((x) => x.recipientId));
    const wanted = people.filter((p) => !has.has(p.id));
    const work = wanted.length ? await workFor(tx, date, closed, dayMinutes) : [];
    for (const p of wanted) {
      await tx.jobCard.create({
        data: {
          recipientId: p.id, workDate, dayMinutes, issuedAt: now, dueAt: due,
          lines: { create: work.filter((w) => w.recipientId === p.id).map((w, i) => ({ position: i + 1, stepId: w.stepId, plannedMinutes: w.minutes })) },
        },
      });
    }
    return wanted.length;
  }, { timeout: 60_000 });
}

/**
 * Puts work the plan has gained since the morning on today's cards that aren't
 * sent yet. Only adds: what is on a card already stays as it was issued. Never
 * called inside a plan's transaction, which holds the schedule: approving holds
 * the card first, then the schedule.
 */
export async function addNewWork(now = new Date()): Promise<number> {
  const today = saDayOf(now);
  const from = await jobCardsFrom();
  if (!from || from > today) return 0;
  const open = { workDate: parseDay(today)!, status: 'OPEN' as const, dayOff: false, dueAt: { gt: now } };
  const cards = await prisma.jobCard.findMany({ where: open, select: { id: true, recipientId: true, lines: { select: { stepId: true } } } });
  if (!cards.length) return 0;
  const { closed, dayMinutes } = await planSettings();
  const work = await workFor(prisma, today, closed, dayMinutes);
  let added = 0;
  for (const c of cards) {
    const planned = work.filter((w) => w.recipientId === c.recipientId);
    if (planned.every((w) => c.lines.some((l) => l.stepId === w.stepId))) continue;
    added += await prisma.$transaction(async (tx) => {
      // Held, so its person can't send it, or add the same work, meanwhile.
      await tx.$queryRaw`SELECT 1 FROM "job_cards" WHERE "id" = ${c.id} FOR UPDATE`;
      const held = await tx.jobCard.findFirst({ where: { id: c.id, ...open }, select: { dayMinutes: true, lines: { select: { stepId: true, position: true } } } });
      if (!held) return 0;
      // Held, so a project isn't closed meanwhile, and the plan read again: it may have changed since.
      const projects = [...new Set(planned.map((w) => w.projectNumber))].sort();
      for (const p of projects) await tx.$queryRaw`SELECT 1 FROM "projects" WHERE "project_number" = ${p} FOR SHARE`;
      // By the day the card was issued with, as its other figures are.
      const extra = (await workFor(tx, today, closed, held.dayMinutes))
        .filter((w) => w.recipientId === c.recipientId && projects.includes(w.projectNumber) && !held.lines.some((l) => l.stepId === w.stepId));
      if (!extra.length) return 0;
      const last = Math.max(0, ...held.lines.map((l) => l.position));
      await tx.jobCardLine.createMany({ data: extra.map((w, i) => ({ cardId: c.id, position: last + i + 1, stepId: w.stepId, plannedMinutes: w.minutes })) });
      await tx.auditLogEntry.create({ data: { action: 'JOB_CARD_WORK_PLANNED', entityType: 'JobCard', entityId: c.id, after: { stepIds: extra.map((w) => w.stepId) } } });
      return extra.length;
    }, { timeout: 20_000 });
  }
  return added;
}

/**
 * Gives out the work the project's managers put on a weekend or other closed
 * day, once that day has begun: a card for whoever has none, and the lines an
 * unsent one lacks. A card out already never changes otherwise.
 */
export async function giveOutDayOffWork(now = new Date()): Promise<{ issued: number; added: number }> {
  const did = { issued: 0, added: 0 };
  const today = saDayOf(now);
  const from = await jobCardsFrom();
  if (!from || from > today) return did;
  const begun = localParts(now).minute >= (await timeRules()).ordinaryStart;
  const first = new Date(Math.max(parseDay(from)!.getTime(), parseDay(today)!.getTime() - MISSED_DAYS * 86_400_000));
  const workDate = { gte: first, ...(begun ? { lte: parseDay(today)! } : { lt: parseDay(today)! }) };
  if (!(await prisma.dayOffWork.count({ where: { workDate } }))) return did;
  return prisma.$transaction(async (tx) => {
    // As the morning's cards, and as the work is set, so nobody gets two cards and none is given out twice.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('afrinov:job-cards'))::text`;
    const { closed, dayMinutes, cutOffAt } = await planSettings(tx);
    const open = { workDate, dayOff: true, status: 'OPEN' as const, dueAt: { gt: now } };
    for (const c of await tx.jobCard.findMany({ where: open, select: { id: true }, orderBy: { id: 'asc' } })) {
      await tx.$queryRaw`SELECT 1 FROM "job_cards" WHERE "id" = ${c.id} FOR UPDATE`;
    }
    const projects = await tx.dayOffWork.findMany({ where: { workDate }, select: { step: { select: { schedule: { select: { projectNumber: true } } } } } });
    // Held, so a project isn't closed meanwhile.
    for (const p of [...new Set(projects.map((w) => w.step.schedule.projectNumber))].sort()) {
      await tx.$queryRaw`SELECT 1 FROM "projects" WHERE "project_number" = ${p} FOR SHARE`;
    }
    const work = (await tx.dayOffWork.findMany({
      // Someone added to Recipients after the day still gets it: their manager says they worked.
      where: { workDate, step: OPEN_STEP, recipient: CARD_PEOPLE },
      include: { step: { select: { crew: { select: { recipientId: true } } } } },
      orderBy: [{ workDate: 'asc' }, { step: { schedule: { projectNumber: 'asc' } } }, { step: { position: 'asc' } }],
    })).filter((w) => !isWorkingDay(w.workDate, closed) && w.step.crew.some((c) => c.recipientId === w.recipientId));
    const [cards, days, away] = await Promise.all([
      tx.jobCard.findMany({ where: { workDate }, select: { id: true, recipientId: true, workDate: true, dayOff: true, status: true, dueAt: true, lines: { select: { stepId: true, position: true } } } }),
      tx.timesheet.findMany({ where: { workDate }, select: { recipientId: true, workDate: true } }),
      tx.absence.findMany({ where: { workDate }, select: { recipientId: true, workDate: true } }),
    ]);
    const key = (x: { recipientId: string; workDate: Date }) => cardKey(x.recipientId, x.workDate);
    const taken = new Set([...days, ...away].map(key));
    const byPerson = new Map<string, typeof work>();
    for (const w of work) byPerson.set(key(w), [...(byPerson.get(key(w)) ?? []), w]);
    for (const [k, theirs] of byPerson) {
      const card = cards.find((c) => key(c) === k);
      if (card) {
        const extra = theirs.filter((w) => !card.lines.some((l) => l.stepId === w.stepId));
        if (!extra.length || !card.dayOff || card.status !== 'OPEN' || card.dueAt <= now) continue;
        const last = Math.max(0, ...card.lines.map((l) => l.position));
        await tx.jobCardLine.createMany({ data: extra.map((w, i) => ({ cardId: card.id, position: last + i + 1, stepId: w.stepId, plannedMinutes: w.minutes })) });
        await tx.auditLogEntry.create({ data: { action: 'JOB_CARD_WORK_PLANNED', entityType: 'JobCard', entityId: card.id, after: { stepIds: extra.map((w) => w.stepId) } } });
        did.added += extra.length;
      } else if (!taken.has(k)) {
        const { recipientId, workDate: on } = theirs[0]!;
        const due = cutOff(dayKey(on), closed, cutOffAt);
        await tx.jobCard.create({
          data: {
            recipientId, workDate: on, dayMinutes, dayOff: true, issuedAt: now,
            // Past its own deadline only when the backend was off: time to fill it in, from now.
            dueAt: due > now ? due : cutOff(today, closed, cutOffAt),
            lines: { create: theirs.map((w, i) => ({ position: i + 1, stepId: w.stepId, plannedMinutes: w.minutes })) },
          },
        });
        did.issued++;
      }
    }
    return did;
  }, { timeout: 60_000 });
}

/** Brings job cards up to date. Safe to run at any time, as often as wanted. */
export async function tickJobCards(now = new Date()): Promise<JobCardTick> {
  const today = saDayOf(now);
  const past = await prisma.jobCard.updateMany({ where: { status: { in: ['OPEN', 'RETURNED'] }, dueAt: { lte: now } }, data: { status: 'CLOSED' } });
  const did: JobCardTick = { closed: past.count, delivered: 0, issued: 0, added: 0 };
  const from = await jobCardsFrom();
  if (!from || from > today) return did;
  did.delivered = await finishDeliveries(today);

  const day = parseDay(today)!;
  const begun = localParts(now).minute >= (await timeRules()).ordinaryStart && isWorkingDay(day, (await planSettings()).closed);
  const missing = begun && (await prisma.recipient.count({
    where: { ...CARD_PEOPLE, jobCards: { none: { workDate: day } }, absences: { none: { workDate: day } }, timesheets: { none: { workDate: day } } },
  })) > 0;
  // First, as the plan stood then.
  for (const missed of await missedDays(today)) if (missed >= from) did.issued += await issue(missed, now);
  // The plan is brought up to date before the cards are taken from it.
  if (did.closed || did.delivered || missing) {
    for (const s of await prisma.projectSchedule.findMany({ where: { status: 'ACTIVE' }, select: { id: true } })) {
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "project_schedules" WHERE "id" = ${s.id} FOR UPDATE`;
        await settlePlan(tx, s.id, now);
      });
    }
  }
  if (missing) did.issued += await issue(today, now);
  // Each on its own: weekend work goes out even if the other failed. Every failure is told.
  const failed: unknown[] = [];
  try {
    did.added = await addNewWork(now);
  } catch (err) {
    failed.push(err);
  }
  try {
    const off = await giveOutDayOffWork(now);
    did.issued += off.issued;
    did.added += off.added;
  } catch (err) {
    failed.push(err);
  }
  if (failed.length) throw failed.length > 1 ? new AggregateError(failed, 'New work and weekend work both failed') : failed[0];
  return did;
}

interface Log { info(fields: Record<string, unknown>, message: string): void; error(fields: Record<string, unknown>, message: string): void }

/** Ticks now and every five minutes. Never stops the server: a tick that fails is logged and the next tries again. */
export function startJobCards(log: Log, everyMs = 5 * 60 * 1000): NodeJS.Timeout {
  const tick = async () => {
    try {
      const did = await tickJobCards();
      if (did.closed || did.delivered || did.issued || did.added) log.info({ event: 'job-cards', ...did }, 'Job cards brought up to date');
    } catch (err) {
      log.error({ event: 'job-cards-failed', err }, 'Job cards could not be brought up to date');
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), everyMs);
  timer.unref();
  return timer;
}
