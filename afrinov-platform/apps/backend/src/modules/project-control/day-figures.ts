// The small rows behind Who is busy and Timesheets (ADR-074, C-6): one for each
// person and day, with a card's lines added up and the day's clock times beside
// them, in one query, so a long range doesn't load every line of every card.
// What the hours come to is worked out in `cardTotals` and `paidSplit`, never
// here: the lunch rule and the rules kept with an approved day have one
// definition.
import { Prisma, type AbsenceKind, type JobCardStatus } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import type { Clock } from './job-card.service.js';
import { keptRules, type TimeRules } from './time-rules.js';

export interface DayPerson { id: string; name: string; trade: string | null }
interface Facts {
  id: string;
  recipient: DayPerson;
  /** YYYY-MM-DD. */
  day: string;
  /** HR's clock times; on an approved day recorded by hand, else those recorded with it. */
  clock: Clock | undefined;
  /** Those an approved day was approved under, else those in force now. */
  rules: TimeRules;
  /** When the work approved for the day began; null until it is approved. */
  approvedFrom: Date | null;
}
export interface CardDay extends Facts {
  status: JobCardStatus;
  dayMinutes: number;
  dayOff: boolean;
  /** Its lines added up into one, as `cardTotals` takes them. */
  lines: [{ plannedMinutes: number; workedMinutes: number }];
}
/** A day recorded without a card, clock times with neither, or a day away. */
export interface OtherDay extends Facts { kind: 'DAY' | 'CLOCK' | 'ABSENCE'; status: JobCardStatus | null; absence: AbsenceKind | null; fromHr: boolean }

interface Raw {
  id: string; recipientId: string; name: string; trade: string | null; day: string;
  clockIn: Date | null; clockOut: Date | null; rules: string | null; approvedFrom: Date | null;
}
const PERSON = Prisma.sql`p.id AS "recipientId", p.name, lr.role AS trade`;
const TRADE = Prisma.sql`LEFT JOIN labour_rates lr ON lr.id = p.labour_rate_id`;
const FIRST_ENTRY = Prisma.sql`(SELECT min(e.starts_at) FROM time_entries e WHERE e.timesheet_id = t.id)`;

/** The days asked for of one table, for everyone or one person. */
const within = (table: string, from: string, to: string, recipientId: string | undefined) => {
  const t = Prisma.raw(table);
  return Prisma.sql`${t}.work_date BETWEEN ${from}::date AND ${to}::date ${recipientId ? Prisma.sql`AND ${t}.recipient_id = ${recipientId}` : Prisma.empty}`;
};

/** Reads what each row shares; days approved under the same rules share one reading of them. */
function factsOf(now: TimeRules): (r: Raw) => Facts {
  const read = new Map<string, TimeRules>();
  const rulesOf = (text: string | null) => {
    if (text === null) return now;
    const rules = read.get(text) ?? keptRules(JSON.parse(text), now);
    read.set(text, rules);
    return rules;
  };
  return (r) => ({
    id: r.id, recipient: { id: r.recipientId, name: r.name, trade: r.trade }, day: r.day,
    clock: r.clockIn ? { clockIn: r.clockIn, clockOut: r.clockOut } : undefined, rules: rulesOf(r.rules), approvedFrom: r.approvedFrom,
  });
}

/** Every card of these days, from the first to the last. */
export async function cardDays(from: string, to: string, now: TimeRules, recipientId?: string): Promise<CardDay[]> {
  const rows = await prisma.$queryRaw<Array<Raw & { status: JobCardStatus; dayMinutes: number; dayOff: boolean; planned: number; worked: number }>>`
    SELECT c.id, ${PERSON}, c.work_date::text AS day, c.status::text AS status, c.day_minutes AS "dayMinutes", c.day_off AS "dayOff",
           l.planned, l.worked, k.clock_in AS "clockIn", k.clock_out AS "clockOut", t.rules::text AS rules, ${FIRST_ENTRY} AS "approvedFrom"
    FROM job_cards c
    JOIN recipients p ON p.id = c.recipient_id
    ${TRADE}
    CROSS JOIN LATERAL (
      SELECT coalesce(sum(planned_minutes), 0)::int AS planned, coalesce(sum(worked_minutes), 0)::int AS worked FROM job_card_lines WHERE card_id = c.id
    ) l
    LEFT JOIN clock_times k ON k.recipient_id = c.recipient_id AND k.work_date = c.work_date
    LEFT JOIN timesheets t ON t.id = c.timesheet_id AND c.status = 'APPROVED'
    WHERE ${within('c', from, to, recipientId)}`;
  const facts = factsOf(now);
  return rows.map((r) => ({ ...facts(r), status: r.status, dayMinutes: r.dayMinutes, dayOff: r.dayOff, lines: [{ plannedMinutes: r.planned, workedMinutes: r.worked }] }));
}

/** The days of these with no card: recorded by hand, only clocked, or away. */
export async function otherDays(from: string, to: string, now: TimeRules): Promise<OtherDay[]> {
  const [recorded, clocked, away] = await Promise.all([
    // The times recorded with a day stand in for HR's only once it is approved.
    prisma.$queryRaw<Array<Raw & { fromHr: boolean; status: 'DRAFT' | Exclude<JobCardStatus, 'OPEN' | 'CLOSED'> }>>`
      SELECT t.id, ${PERSON}, t.work_date::text AS day, t.status::text AS status, k.id IS NOT NULL AS "fromHr",
             CASE WHEN k.id IS NOT NULL THEN k.clock_in WHEN t.status = 'APPROVED' THEN t.clock_in END AS "clockIn",
             CASE WHEN k.id IS NOT NULL THEN k.clock_out WHEN t.status = 'APPROVED' THEN t.clock_out END AS "clockOut",
             CASE WHEN t.status = 'APPROVED' THEN t.rules::text END AS rules, CASE WHEN t.status = 'APPROVED' THEN ${FIRST_ENTRY} END AS "approvedFrom"
      FROM timesheets t
      JOIN recipients p ON p.id = t.recipient_id
      ${TRADE}
      LEFT JOIN clock_times k ON k.recipient_id = t.recipient_id AND k.work_date = t.work_date
      WHERE ${within('t', from, to, undefined)} AND NOT EXISTS (SELECT 1 FROM job_cards c WHERE c.timesheet_id = t.id)`,
    prisma.$queryRaw<Raw[]>`
      SELECT k.id, ${PERSON}, k.work_date::text AS day, k.clock_in AS "clockIn", k.clock_out AS "clockOut", NULL AS rules, NULL::timestamp AS "approvedFrom"
      FROM clock_times k
      JOIN recipients p ON p.id = k.recipient_id
      ${TRADE}
      WHERE ${within('k', from, to, undefined)} 
        AND NOT EXISTS (SELECT 1 FROM job_cards c WHERE c.recipient_id = k.recipient_id AND c.work_date = k.work_date)
        AND NOT EXISTS (SELECT 1 FROM timesheets t WHERE t.recipient_id = k.recipient_id AND t.work_date = k.work_date)`,
    prisma.$queryRaw<Array<Raw & { absence: AbsenceKind }>>`
      SELECT a.id, ${PERSON}, a.work_date::text AS day, a.kind::text AS absence, NULL::timestamp AS "clockIn", NULL::timestamp AS "clockOut", NULL AS rules, NULL::timestamp AS "approvedFrom"
      FROM absences a
      JOIN recipients p ON p.id = a.recipient_id
      ${TRADE}
      WHERE ${within('a', from, to, undefined)}`,
  ]);
  const facts = factsOf(now);
  return [
    ...recorded.map((r): OtherDay => ({ ...facts(r), kind: 'DAY', status: r.status === 'DRAFT' ? 'OPEN' : r.status, absence: null, fromHr: r.fromHr })),
    ...clocked.map((r): OtherDay => ({ ...facts(r), kind: 'CLOCK', status: null, absence: null, fromHr: true })),
    ...away.map((r): OtherDay => ({ ...facts(r), kind: 'ABSENCE', status: null, absence: r.absence, fromHr: false })),
  ];
}
