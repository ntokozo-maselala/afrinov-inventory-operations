// Who is busy (ADR-074, C-5): each person's hours planned, worked and
// unallocated over a range, by day, week or month. Whose rows come back is
// `workloadScope`'s answer, never the request's. A card's own hours are worked
// out in `cardTotals`; this only adds them up.
import { prisma } from '../../shared/db.js';
import { dayKey, parseDay } from '../../shared/working-days.js';
import { UNALLOCATED_DAYS_FLAG, cardTotals, isTold, periodOf, periodSize } from './job-card.rules.js';
import { cardKey, clocksFor, rulesOfCards } from './job-card.service.js';
import { localInstant, overtimeMinutesOf, splitTime } from './time-rules.js';
import { timeRules } from './timesheet.service.js';
import { inScope, type WorkloadScope } from './workload-scope.js';

/** The longest range asked for at once. */
export const MAX_WORKLOAD_DAYS = 184;
const PEOPLE_A_PAGE = 50;
/** Days back to look for days in a row with nothing worked. */
const LOOK_BACK_DAYS = 90;

export interface WorkloadQuery { from: string; to: string; recipientId?: string | undefined; page?: number | undefined }

interface DayFigures {
  planned: number; worked: number; variance: number | null; unallocated: number; overbooked: number; provisional: boolean;
  overtime: number; noClockOut: boolean;
}

/** Some days of one person, or of everyone, added up. Clock times and overtime only for those who see time. */
function addUp(days: readonly DayFigures[], seesTime: boolean) {
  const sum = (f: (d: DayFigures) => number) => days.reduce((n, d) => n + f(d), 0);
  return {
    plannedMinutes: sum((d) => d.planned),
    /** Nothing is known of the hours on a timesheet still to come: the plan stands in for them in what is unallocated. */
    workedMinutes: sum((d) => d.worked),
    /** Over the days sent; null until one is. */
    varianceMinutes: days.some((d) => d.variance !== null) ? sum((d) => d.variance ?? 0) : null,
    unallocatedMinutes: sum((d) => d.unallocated),
    overbookedMinutes: sum((d) => d.overbooked),
    provisional: days.some((d) => d.provisional),
    ...(seesTime ? { overtimeMinutes: sum((d) => d.overtime), noClockOut: days.some((d) => d.noClockOut) } : {}),
  };
}

export async function workload(q: WorkloadQuery, scope: WorkloadScope, seesTime: boolean) {
  const [from, to] = [parseDay(q.from)!, parseDay(q.to)!];
  // Someone who sees only their own gets their own, whoever they ask for.
  const only = scope.all ? q.recipientId : scope.recipientId;
  const by = periodSize(q.from, q.to);
  const cards = only === null ? [] : await prisma.jobCard.findMany({
    where: { workDate: { gte: from, lte: to }, ...(only ? { recipientId: only } : {}) },
    select: {
      recipientId: true, workDate: true, status: true, dayMinutes: true, dayOff: true, timesheetId: true,
      recipient: { select: { id: true, name: true, labourRate: { select: { role: true } } } },
      lines: { select: { plannedMinutes: true, workedMinutes: true } },
    },
    orderBy: [{ recipient: { name: 'asc' } }, { recipientId: 'asc' }, { workDate: 'asc' }],
  });
  const rules = await timeRules();
  const [clocks, judgedBy] = await Promise.all([clocksFor(prisma, cards), rulesOfCards(prisma, cards, rules)]);
  const figuresOf = (c: (typeof cards)[number]): DayFigures => {
    const clock = clocks.get(cardKey(c.recipientId, c.workDate));
    // An approved card goes by the rules it was approved under, for its hours and its overtime.
    const kept = judgedBy(c);
    const t = cardTotals(c, clock, kept);
    // Clocking in early isn't overtime: it counts from the ordinary start.
    const start = clock && new Date(Math.max(clock.clockIn.getTime(), localInstant(dayKey(c.workDate), kept.ordinaryStart).getTime()));
    return {
      planned: t.plannedMinutes, worked: isTold(c.status) ? t.bookedMinutes : 0, variance: t.varianceMinutes,
      unallocated: t.unallocatedMinutes, overbooked: t.overbookedMinutes, provisional: t.provisional,
      overtime: clock?.clockOut && start && clock.clockOut > start ? overtimeMinutesOf(splitTime(start, clock.clockOut, kept)) : 0,
      noClockOut: !!clock && !clock.clockOut,
    };
  };

  const people = new Map<string, { recipient: (typeof cards)[number]['recipient']; days: Array<{ day: string; status: (typeof cards)[number]['status']; figures: DayFigures }> }>();
  for (const c of cards) {
    if (!inScope(scope, c.recipientId)) continue;
    const p = people.get(c.recipientId) ?? { recipient: c.recipient, days: [] };
    p.days.push({ day: dayKey(c.workDate), status: c.status, figures: figuresOf(c) });
    people.set(c.recipientId, p);
  }
  const everyone = [...people.values()];
  const page = q.page ?? 1;
  const shown = everyone.slice((page - 1) * PEOPLE_A_PAGE, page * PEOPLE_A_PAGE);
  const unallocatedDays = await daysUnallocated(shown.map((p) => p.recipient.id), to);
  const all = everyone.flatMap((p) => p.days.map((d) => d.figures));
  return {
    from: q.from, to: q.to, scope: scope.all ? 'all' as const : 'own' as const, by,
    people: shown.map(({ recipient: r, days }) => {
      const periods = new Map<string, { to: string; days: typeof days }>();
      for (const d of days) {
        const p = periodOf(d.day, by, q.from, q.to);
        const held = periods.get(p.from) ?? { to: p.to, days: [] };
        held.days.push(d);
        periods.set(p.from, held);
      }
      const inARow = unallocatedDays.get(r.id) ?? 0;
      return {
        recipient: { id: r.id, name: r.name, trade: r.labourRate?.role ?? null },
        totals: addUp(days.map((d) => d.figures), seesTime),
        /** Days in a row, to the end of the range, with nothing worked on a job. */
        unallocatedDays: inARow,
        unallocatedFlag: inARow >= UNALLOCATED_DAYS_FLAG,
        periods: [...periods].map(([start, p]) => ({
          from: start, to: p.to, status: by === 'day' ? p.days[0]!.status : null, ...addUp(p.days.map((d) => d.figures), seesTime), projected: false,
        })),
      };
    }),
    totals: {
      people: everyone.length,
      ...addUp(all, seesTime),
      /** The part of it that is no longer provisional. */
      settledUnallocatedMinutes: all.reduce((n, d) => n + (d.provisional ? 0 : d.unallocated), 0),
      provisionalPeople: everyone.filter((p) => p.days.some((d) => d.figures.provisional)).length,
    },
    nextPage: everyone.length > page * PEOPLE_A_PAGE ? page + 1 : null,
  };
}

/** For each person, the days in a row up to a day with nothing worked on a job. */
async function daysUnallocated(ids: string[], to: Date): Promise<Map<string, number>> {
  const cards = ids.length ? await prisma.jobCard.findMany({
    where: { recipientId: { in: ids }, workDate: { lte: to, gte: new Date(to.getTime() - LOOK_BACK_DAYS * 86_400_000) }, status: { in: ['SUBMITTED', 'APPROVED', 'CLOSED'] } },
    select: { recipientId: true, status: true, dayOff: true, lines: { select: { workedMinutes: true } } },
    orderBy: { workDate: 'desc' },
  }) : [];
  const busy = (c: (typeof cards)[number]) => c.status !== 'CLOSED' && c.lines.some((l) => (l.workedMinutes ?? 0) > 0);
  return new Map(ids.map((id) => {
    // A day off doesn't count as one; work sent in for one breaks a run of them.
    const days = cards.filter((c) => c.recipientId === id && !(c.dayOff && !busy(c)));
    const last = days.findIndex(busy);
    return [id, last < 0 ? days.length : last];
  }));
}
