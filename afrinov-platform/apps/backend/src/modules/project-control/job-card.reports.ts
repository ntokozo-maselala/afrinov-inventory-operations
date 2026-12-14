// What job cards tell management (ADR-073): who is busy on a day, and why a
// schedule is late.
import { prisma } from '../../shared/db.js';
import { Errors } from '../../shared/errors.js';
import { dayKey, parseDay, workingDaysBetween } from '../../shared/working-days.js';
import { planSettings } from '../operations/schedule-plan.service.js';
import { UNALLOCATED_DAYS_FLAG, cardTotals, isTold } from './job-card.rules.js';
import { CARD_INCLUDE, cardKey, clocksFor, rulesOfCards } from './job-card.service.js';
import { localInstant, overtimeMinutesOf, splitTime } from './time-rules.js';
import { timeRules } from './timesheet.service.js';

/** Days back to look for days in a row with nothing worked. */
const LOOK_BACK_DAYS = 90;

export const JobCardReports = {
  /** Who is busy on a day: hours worked against unallocated, and how many days in a row nothing was worked on a job. */
  async busy(workDate: string) {
    const day = parseDay(workDate)!;
    const [rules, cards, earlier] = await Promise.all([
      timeRules(),
      prisma.jobCard.findMany({ where: { workDate: day }, include: CARD_INCLUDE, orderBy: { recipient: { name: 'asc' } } }),
      prisma.jobCard.findMany({
        where: { workDate: { lte: day, gte: new Date(day.getTime() - LOOK_BACK_DAYS * 86_400_000) }, status: { in: ['SUBMITTED', 'APPROVED', 'CLOSED'] } },
        select: { recipientId: true, status: true, dayOff: true, lines: { select: { workedMinutes: true } } },
        orderBy: { workDate: 'desc' },
      }),
    ]);
    const clocks = await clocksFor(prisma, cards);
    const judgedBy = await rulesOfCards(prisma, cards, rules);
    const people = cards.map((c) => {
      const clock = clocks.get(cardKey(c.recipientId, c.workDate));
      // An approved card goes by the rules it was approved under, for its hours and its overtime.
      const kept = judgedBy(c);
      const ordinaryStart = localInstant(workDate, kept.ordinaryStart).getTime();
      const t = cardTotals(c, clock, kept);
      // Nothing is known of the hours on a timesheet still to come; until then the plan stands in (`cardTotals`).
      const sent = isTold(c.status);
      const days = earlier.filter((x) => x.recipientId === c.recipientId
        // A day off doesn't count as one; work sent in for one breaks a run of them.
        && !(x.dayOff && (x.status === 'CLOSED' || x.lines.every((l) => !l.workedMinutes))));
      const lastBusy = days.findIndex((x) => x.status !== 'CLOSED' && x.lines.some((l) => (l.workedMinutes ?? 0) > 0));
      const unallocatedDays = lastBusy < 0 ? days.length : lastBusy;
      // Clocking in early isn't overtime: it counts from the ordinary start.
      const from = clock ? new Date(Math.max(clock.clockIn.getTime(), ordinaryStart)) : null;
      return {
        recipient: { id: c.recipient.id, name: c.recipient.name, trade: c.recipient.labourRate?.role ?? null },
        status: c.status,
        sent,
        plannedMinutes: t.plannedMinutes,
        overbookedMinutes: t.overbookedMinutes,
        bookedMinutes: sent ? t.bookedMinutes : 0,
        varianceMinutes: t.varianceMinutes,
        unallocatedMinutes: t.unallocatedMinutes,
        provisional: t.provisional,
        overtimeMinutes: clock?.clockOut && from && clock.clockOut > from ? overtimeMinutesOf(splitTime(from, clock.clockOut, kept)) : 0,
        noClockOut: !!clock && !clock.clockOut,
        unallocatedDays,
        unallocatedFlag: unallocatedDays >= UNALLOCATED_DAYS_FLAG,
      };
    });
    const sum = (f: (p: (typeof people)[number]) => number) => people.reduce((n, p) => n + f(p), 0);
    return {
      workDate,
      people,
      totals: {
        bookedMinutes: sum((p) => p.bookedMinutes),
        unallocatedMinutes: sum((p) => p.unallocatedMinutes),
        /** The part of it that is no longer provisional. */
        settledUnallocatedMinutes: sum((p) => (p.provisional ? 0 : p.unallocatedMinutes)),
        provisionalPeople: people.filter((p) => p.provisional).length,
        overtimeMinutes: sum((p) => p.overtimeMinutes),
      },
    };
  },

  /** Why a schedule under way is late: each step late of its own accord, the reasons given, and the steps it pushes. What people wrote, and their names, only for those who see time or manage the project. */
  async delays(scheduleId: string, viewer: { id: string; seesTime: boolean }) {
    const schedule = await prisma.projectSchedule.findUnique({
      where: { id: scheduleId },
      select: { status: true, project: { select: { managerId: true } }, steps: { orderBy: { position: 'asc' }, include: { after: { select: { afterId: true } }, order: { select: { status: true } } } } },
    });
    if (!schedule) throw Errors.notFound('Schedule');
    if (schedule.status !== 'ACTIVE') return [];
    const { closed } = await planSettings();
    const { steps } = schedule;
    const late = new Map(steps.map((s) => {
      const end = s.progress >= 100 ? s.actualEnd : s.forecastEnd;
      return [s.id, s.baselineEnd && end ? Math.max(0, workingDaysBetween(s.baselineEnd, end, closed)) : 0];
    }));
    const causes = steps.filter((s) => late.get(s.id)! > Math.max(0, ...s.after.map((a) => late.get(a.afterId) ?? 0)));
    const seesReasons = viewer.seesTime || schedule.project.managerId === viewer.id;
    const lines = !seesReasons ? [] : await prisma.jobCardLine.findMany({
      where: {
        stepId: { in: causes.map((s) => s.id) },
        OR: [{ card: { status: 'CLOSED', dayOff: false } }, { card: { status: 'APPROVED' }, reason: { not: null }, outcome: { not: 'FINISHED' } }],
      },
      select: { stepId: true, reason: true, card: { select: { status: true, workDate: true, recipient: { select: { name: true } } } } },
      orderBy: { card: { workDate: 'desc' } },
    });
    const following = (id: string, seen = new Set<string>()): Set<string> => {
      for (const s of steps) {
        if (!seen.has(s.id) && s.after.some((a) => a.afterId === id)) { seen.add(s.id); following(s.id, seen); }
      }
      return seen;
    };
    return causes.map((s) => {
      const pushed = following(s.id);
      const reasons = lines.filter((l) => l.stepId === s.id).slice(0, 3).map((l) => {
        const when = dayKey(l.card.workDate);
        return l.card.status === 'CLOSED' ? `${l.card.recipient.name} sent no timesheet for ${when}` : `"${l.reason}" (${l.card.recipient.name}, ${when})`;
      });
      if (s.order && s.order.status !== 'RECEIVED' && s.progress < 100) reasons.unshift('Not received by Stores');
      return {
        stepId: s.id, stepName: s.name, daysLate: late.get(s.id)!, reasons,
        delays: steps.filter((x) => pushed.has(x.id) && late.get(x.id)! > 0).map((x) => x.name),
      };
    });
  },
};
