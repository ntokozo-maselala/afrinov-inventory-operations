// Who is busy (ADR-074, C-5): each person's hours planned, worked and
// unallocated over a range, by day, week or month. Days to come are what the
// plan gives (`planAhead`), marked `projected`. Whose rows come back is
// `workloadScope`'s answer, never the request's. A card's own hours are worked
// out in `cardTotals`; this only adds them up, from the small rows of
// `day-figures.ts`.
import { prisma } from '../../shared/db.js';
import { isWorkingDay, parseDay } from '../../shared/working-days.js';
import { SettingsService } from '../settings/settings.service.js';
import { cardDays, type CardDay, type DayPerson } from './day-figures.js';
import { UNALLOCATED_DAYS_FLAG, cardTotals, isTold, paidSplit, periodOf, periodSize } from './job-card.rules.js';
import { NOTHING_AHEAD, planAhead } from './plan-ahead.js';
import { overtimeMinutesOf } from './time-rules.js';
import { timeRules } from './timesheet.service.js';
import { inScope, type WorkloadScope } from './workload-scope.js';

const PEOPLE_A_PAGE = 50;
/** Days back to look for days in a row with nothing worked. */
const LOOK_BACK_DAYS = 90;

export interface WorkloadQuery { from: string; to: string; recipientId?: string | undefined; page?: number | undefined }

interface DayFigures {
  planned: number; worked: number; variance: number | null; unallocated: number; overbooked: number; provisional: boolean;
  overtime: number; noClockOut: boolean;
  /** From the plan: no card has gone out. */
  projected: boolean;
}

/** Some days of one person, or of everyone, added up. Clock times and overtime only for those who see time. */
function addUp(days: readonly DayFigures[], seesTime: boolean) {
  const sum = (f: (d: DayFigures) => number) => days.reduce((n, d) => n + f(d), 0);
  return {
    /** Days with a card, or to come. */
    days: days.length,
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
  // Someone who sees only their own gets their own, whoever they ask for.
  const only = scope.all ? q.recipientId : scope.recipientId;
  const by = periodSize(q.from, q.to);
  const rules = await timeRules();
  const [cards, ahead, weekDays] = await Promise.all([
    only === null ? [] : cardDays(q.from, q.to, rules, only),
    only === null ? NOTHING_AHEAD : planAhead(q.from, q.to),
    SettingsService.getValue<string>('projects.weekDays'),
  ]);
  const figuresOf = (c: CardDay): DayFigures => {
    const { clock } = c;
    // An approved card goes by the rules it was approved under, for its hours and its overtime.
    const t = cardTotals(c, clock, c.rules);
    return {
      planned: t.plannedMinutes, worked: isTold(c.status) ? t.bookedMinutes : 0, variance: t.varianceMinutes,
      unallocated: t.unallocatedMinutes, overbooked: t.overbookedMinutes, provisional: t.provisional,
      // As Timesheets has it: the overtime that is paid.
      overtime: clock ? overtimeMinutesOf(paidSplit(clock, c.rules, c.approvedFrom)) : 0,
      noClockOut: !!clock && !clock.clockOut,
      projected: false,
    };
  };

  type Day = { day: string; cardId: string | null; status: CardDay['status'] | null; figures: DayFigures };
  const people = new Map<string, { recipient: DayPerson; days: Day[] }>();
  const add = (recipient: DayPerson, day: Day) => {
    if (!inScope(scope, recipient.id)) return;
    const p = people.get(recipient.id) ?? { recipient, days: [] };
    p.days.push(day);
    people.set(recipient.id, p);
  };
  for (const c of cards) add(c.recipient, { day: c.day, cardId: c.id, status: c.status, figures: figuresOf(c) });
  const byId = new Map(ahead.people.map((p): [string, DayPerson] => [p.id, { id: p.id, name: p.name, trade: p.labourRate?.role ?? null }]));
  for (const d of ahead.days) {
    if (only && d.recipientId !== only) continue;
    // As its card will read when it goes out.
    const t = cardTotals({ status: 'OPEN', dayMinutes: ahead.dayMinutes, dayOff: d.dayOff, lines: d.lines.map((l) => ({ ...l, workedMinutes: null })) }, undefined, rules);
    add(byId.get(d.recipientId)!, { day: d.workDate, cardId: null, status: null, figures: {
      planned: t.plannedMinutes, worked: 0, variance: null, unallocated: t.unallocatedMinutes, overbooked: t.overbookedMinutes, provisional: true, overtime: 0, noClockOut: false, projected: true,
    } });
  }
  const everyone = [...people.values()].sort((a, b) => a.recipient.name.localeCompare(b.recipient.name, 'en') || (a.recipient.id < b.recipient.id ? -1 : 1));
  for (const p of everyone) p.days.sort((a, b) => (a.day < b.day ? -1 : 1));
  const page = q.page ?? 1;
  const shown = everyone.slice((page - 1) * PEOPLE_A_PAGE, page * PEOPLE_A_PAGE);
  const unallocatedDays = await daysUnallocated(shown.map((p) => p.recipient.id), parseDay(q.to)!);
  const all = everyone.flatMap((p) => p.days.map((d) => d.figures));
  // Saturday and Sunday are left out of a week's days only where there are others to show.
  const hidesWeekends = weekDays === 'working' && by === 'day' && daysOf(q.from, q.to).some(isWeekday);
  const hidden = hidesWeekends ? everyone.flatMap((p) => p.days.filter((d) => !isWeekday(d.day)).map((d) => d.figures)) : [];
  return {
    from: q.from, to: q.to, scope: scope.all ? 'all' as const : 'own' as const, by,
    /** Show Monday to Friday only (`projects.weekDays`). Every figure still counts all seven days. */
    hidesWeekends,
    /** What was left out, for everyone; null with nothing on those days. */
    hidden: hidden.length ? addUp(hidden, seesTime) : null,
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
        recipient: r,
        totals: addUp(days.map((d) => d.figures), seesTime),
        /** Days in a row, to the end of the range, with nothing worked on a job. */
        unallocatedDays: inARow,
        unallocatedFlag: inARow >= UNALLOCATED_DAYS_FLAG,
        periods: [...periods].map(([start, p]) => ({
          from: start, to: p.to, status: by === 'day' ? p.days[0]!.status : null,
          /** Its card, for those who may open it. */
          cardId: by === 'day' && seesTime ? p.days[0]!.cardId : null,
          ...addUp(p.days.map((d) => d.figures), seesTime),
          /** Some of it is a day to come, as the plan gives it. */
          projected: p.days.some((d) => d.figures.projected),
        })),
      };
    }),
    totals: {
      people: everyone.length,
      /** Planned on the days to come. */
      projectedMinutes: all.reduce((n, d) => n + (d.projected ? d.planned : 0), 0),
      ...addUp(all, seesTime),
      /** The part of it that is no longer provisional. */
      settledUnallocatedMinutes: all.reduce((n, d) => n + (d.provisional ? 0 : d.unallocated), 0),
      provisionalPeople: everyone.filter((p) => p.days.some((d) => d.figures.provisional)).length,
    },
    nextPage: everyone.length > page * PEOPLE_A_PAGE ? page + 1 : null,
  };
}

const isWeekday = (day: string) => isWorkingDay(parseDay(day)!, new Set());
const daysOf = (from: string, to: string) => {
  const days: string[] = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86_400_000) days.push(new Date(t).toISOString().slice(0, 10));
  return days;
};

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
