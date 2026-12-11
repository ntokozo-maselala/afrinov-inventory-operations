// Job cards sent and waiting for approval (ADR-073), as Project Control counts
// them: their hours are not approved yet, and what they say is still needed is
// the newest word on it. A card posts no time until it is approved, so a card
// is counted here or as time recorded, never both.
import type { Prisma } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { dayKey } from '../../shared/working-days.js';
import { atWorkMinutes, layOut } from './job-card.rules.js';
import { cardKey, clocksFor, type Clock } from './job-card.service.js';
import { EMPTY_SPLIT, addSplits, localInstant, splitCost, splitTime, type TimeRules } from './time-rules.js';
import { timeRules } from './timesheet.service.js';

export interface SentTime {
  /** Null on a workshop activity. */
  stepId: string | null;
  projectNumber: string | null;
  recipientId: string;
  labourRateId: string;
  workDate: string;
  minutes: number;
  cost: Prisma.Decimal;
}

/** "stepId:recipientId". */
export const workKey = (stepId: string, recipientId: string) => `${stepId}:${recipientId}`;

/** When the work was done: as approving it would lay it out, or from the ordinary start until HR's clock times fit it. */
function layOutSent<T>(workDate: string, clock: Clock | undefined, rules: TimeRules, worked: Array<{ minutes: number; what: T }>) {
  const total = worked.reduce((n, w) => n + w.minutes, 0);
  if (clock?.clockOut && total <= atWorkMinutes(clock, rules)) return layOut(clock.clockIn, clock.clockOut, workDate, rules, worked);
  const start = localInstant(workDate, rules.ordinaryStart);
  return layOut(start, new Date(start.getTime() + (total + rules.lunchMinutes) * 60_000), workDate, rules, worked);
}

/** The hours on sent cards, priced as approving them now would. */
export async function sentTime(where: Prisma.JobCardWhereInput): Promise<SentTime[]> {
  const cards = await prisma.jobCard.findMany({
    where: { ...where, status: 'SUBMITTED' },
    select: {
      recipientId: true, workDate: true, recipient: { select: { labourRate: { select: { id: true, hourlyRate: true } } } },
      lines: { orderBy: { position: 'asc' }, select: { id: true, stepId: true, workedMinutes: true, step: { select: { schedule: { select: { projectNumber: true } } } } } },
    },
  });
  if (!cards.length) return [];
  const [clocks, rules] = await Promise.all([clocksFor(prisma, cards), timeRules()]);
  return cards.flatMap((c) => {
    // With no trade it can't be approved, and has no price.
    const rate = c.recipient.labourRate;
    if (!rate) return [];
    const workDate = dayKey(c.workDate);
    const worked = c.lines.filter((l) => l.workedMinutes).map((l) => ({ minutes: l.workedMinutes!, what: l.id }));
    const stretches = layOutSent(workDate, clocks.get(cardKey(c.recipientId, c.workDate)), rules, worked);
    return c.lines.filter((l) => l.workedMinutes).map((l) => ({
      stepId: l.stepId, projectNumber: l.step?.schedule.projectNumber ?? null, recipientId: c.recipientId, labourRateId: rate.id, workDate, minutes: l.workedMinutes!,
      cost: splitCost(stretches.filter((s) => s.what === l.id).reduce((x, s) => addSplits(x, splitTime(s.start, s.end, rules)), EMPTY_SPLIT), rate.hourlyRate, rules),
    }));
  });
}

/**
 * What people said is still needed on these steps, on cards sent and not
 * decided, in minutes by `workKey`. A card approved for a later day has the
 * newer word.
 */
export async function sentLeft(stepIds: string[]): Promise<Map<string, number>> {
  const words = await prisma.jobCardLine.findMany({
    where: { stepId: { in: stepIds }, outcome: { in: ['FINISHED', 'MORE_NEEDED'] }, card: { status: { in: ['SUBMITTED', 'APPROVED'] } } },
    select: { stepId: true, outcome: true, leftMinutes: true, card: { select: { recipientId: true, status: true } } },
    orderBy: { card: { workDate: 'asc' } },
  });
  const newest = new Map(words.map((w) => [workKey(w.stepId!, w.card.recipientId), w]));
  const out = new Map<string, number>();
  for (const [key, w] of newest) {
    if (w.card.status === 'SUBMITTED') out.set(key, w.outcome === 'FINISHED' ? 0 : w.leftMinutes ?? 0);
  }
  return out;
}
