// The plan walked forward a day at a time (ADR-074, C-5), as if everything goes
// to plan. Pure: plan-ahead.ts reads what it starts from. Each day's work is
// `dayWork`, the rule the morning's cards go by, so the two can't drift apart.
import { addWorkingDays, dayKey, isWorkingDay, type ClosedDays } from '../../shared/working-days.js';
import { expectedDates, type PlanStep } from '../operations/schedule-plan.rules.js';
import { dayWork, openOn, type WorkStep } from './job-card.rules.js';

const DAY_MS = 86_400_000;

/** A schedule's steps, and the same steps as their dates are worked out from; null keeps the dates it has. */
export interface AheadSchedule { work: WorkStep[]; plan: PlanStep[] | null }
export interface DayOffGiven { day: string; stepId: string; recipientId: string; minutes: number }
export interface PlannedLine { day: string; recipientId: string; stepId: string; minutes: number }

export interface WalkOptions {
  from: Date;
  to: Date;
  closed: ClosedDays;
  dayMinutes: number;
  /** Whether the plan gives them a card that day: not someone away, or with one already. */
  takes: (recipientId: string, day: string) => boolean;
  /** Work their manager gave out for a weekend or other closed day. */
  dayOff: readonly DayOffGiven[];
}

/**
 * What each person is given on each day, using up the hours left as it goes. A
 * step with nothing left for anyone counts as done, and opens the steps after
 * it from the next day. One with nobody on it, such as a delivery, is done on
 * the day it is expected. The steps passed in are left as they were.
 */
export function walkPlan(schedules: readonly AheadSchedule[], { from, to, closed, dayMinutes, takes, dayOff }: WalkOptions): PlannedLine[] {
  const state = schedules.map(({ work, plan }) => ({
    work: work.map((s) => ({ ...s, crew: s.crew.map((c) => ({ ...c })) })),
    plan: plan && plan.map((s) => ({ ...s, crew: s.crew.map((c) => ({ ...c })) })),
  }));
  const out: PlannedLine[] = [];
  for (let day = from; day <= to; day = new Date(day.getTime() + DAY_MS)) {
    const key = dayKey(day);
    const working = isWorkingDay(day, closed);
    const given = working ? [] : dayOff.filter((w) => w.day === key);
    if (!working && !given.length) continue;
    const next = addWorkingDays(day, 1, closed);
    for (const { work, plan } of state) {
      if (working && plan) {
        // As the morning brings the dates up to date before the cards are taken from them.
        const dates = expectedDates(plan, { today: day, closed, cards: true });
        for (const s of work) {
          const d = dates.get(s.id);
          if (d && !s.finished) [s.forecastStart, s.forecastEnd] = [d.start, d.end];
        }
      }
      const open = working ? openOn(work, day) : work.filter((s) => !s.finished && given.some((w) => w.stepId === s.id));
      const todays = working ? dayWork(work, day, dayMinutes, closed) : given;
      for (const s of open) {
        const i = work.indexOf(s);
        for (const w of todays) {
          const n = w.stepId === s.id ? s.crew.findIndex((c) => c.recipientId === w.recipientId) : -1;
          if (n < 0 || !takes(w.recipientId, key)) continue;
          out.push({ day: key, recipientId: w.recipientId, stepId: s.id, minutes: w.minutes });
          const c = s.crew[n]!;
          c.left = Math.max(0, c.left - w.minutes);
          c.unsaid = false;
          s.actualStart ??= day;
          const p = plan?.[i];
          if (p) {
            p.actualStart ??= day;
            p.crew[n] = { ...p.crew[n]!, left: Math.max(0, p.crew[n]!.left - w.minutes), from: next };
          }
        }
        if (s.crew.length ? s.crew.some((c) => c.left > 0) : (s.forecastEnd ?? s.baselineEnd)! > day) continue;
        s.finished = s.done = true;
        s.actualStart ??= day;
        const p = plan?.[i];
        if (p) Object.assign(p, { done: true, actualStart: p.actualStart ?? day, actualEnd: day });
      }
    }
  }
  return out;
}
