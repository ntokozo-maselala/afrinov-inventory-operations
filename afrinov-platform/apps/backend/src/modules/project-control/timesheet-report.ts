// Every timesheet of a period and where it stands (ADR-073): approved, waiting,
// sent back, not sent yet or closed at zero. A timesheet is a job card, or a
// working day recorded without one; a day posted from a card is the card's.
// Hours for pay come from the clock times, whatever was worked on jobs; job
// hours are for costing. What is counted and paid comes from the small rows of
// the whole period (`day-figures.ts`); only the rows asked for are read in full.
import ExcelJS from 'exceljs';
import type { AbsenceKind, JobCardStatus } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { saDayOf } from '../../shared/dates.js';
import { cardDays, otherDays, type CardDay, type DayPerson, type OtherDay } from './day-figures.js';
import { holdUp } from './job-card.service.js';
import { atWorkMinutes, cardTotals, dayHoldUp, paidSplit } from './job-card.rules.js';
import { EMPTY_SPLIT, addSplits, localTimeText, overtimeMinutesOf, totalMinutes, type TimeRules, type TimeSplit } from './time-rules.js';
import { timeRules } from './timesheet.service.js';

/** Timesheets listed at a time. */
export const ROWS_A_PAGE = 100;
/** Rows read in full at once, for the Excel of a long period. */
const ROWS_A_READ = 1_000;
const STEP = { select: { name: true, schedule: { select: { projectNumber: true } } } } as const;
const ENTRIES = {
  select: {
    minutes: true, startsAt: true, endsAt: true,
    step: STEP, activity: { select: { name: true } },
  },
} as const;

export interface TimesheetRow {
  /** A job card, a day recorded without one, clock times with neither, or a day away. */
  kind: 'CARD' | 'DAY' | 'CLOCK' | 'ABSENCE';
  id: string;
  workDate: string;
  recipient: DayPerson;
  status: JobCardStatus | null;
  absence: AbsenceKind | null;
  work: Array<{ what: string; minutes: number }>;
  /** Hours given to jobs so far: they count there once approved. */
  minutes: number;
  /** At work and not given to a job; null for a day away. Provisional until the timesheet is sent and HR's times are in. */
  unallocatedMinutes: number | null;
  provisional: boolean;
  /** When they were at work, "07:00", and the hours that pays; null with no clock times. */
  clock: { in: string; out: string | null } | null;
  paid: TimeSplit | null;
  paidMinutes: number | null;
  overtimeMinutes: number | null;
  /** Who approved it or sent it back, and the day. */
  decidedBy: string | null;
  decidedOn: string | null;
  /** They stood in for the Workshop Manager (ADR-090); null when not known. */
  decidedStandIn: boolean | null;
  /** Why it was sent back, or why it can't be approved yet. */
  note: string | null;
}
/** One person's hours for pay over the period, and their days away. */
export interface PersonPay { recipient: TimesheetRow['recipient']; days: number; minutes: number; split: TimeSplit; noClockOut: number; leave: number; sick: number; absent: number }
export interface TimesheetReport {
  from: string; to: string;
  /** Newest first: a page of them, or all. */
  rows: TimesheetRow[];
  nextPage: number | null;
  /** Of the whole period and the person chosen, whatever status is listed. */
  counts: Record<JobCardStatus, number> & { all: number };
  pay: PersonPay[];
  /** Everyone with something in the period, whoever is chosen. */
  people: Array<{ id: string; name: string }>;
}
/** With no page, every row: the Excel. */
export interface TimesheetFilter { from: string; to: string; status?: JobCardStatus; recipientId?: string; page?: number | undefined }

type Small = CardDay | OtherDay;
const kindOf = (s: Small): TimesheetRow['kind'] => ('kind' in s ? s.kind : 'CARD');
/** What a day pays, from its clock times; null with none. */
const paidOf = (s: Small): TimeSplit | null => (s.clock ? paidSplit(s.clock, s.rules, s.approvedFrom) : null);

const stepText = (s: { name: string; schedule: { projectNumber: string } }) => `${s.schedule.projectNumber} ${s.name}`;

/** Who decided, on those where a decision stands: a timesheet sent again waits for a new one. */
function decisionOf(status: JobCardStatus, r: { decidedBy: { name: string } | null; decidedAt: Date | null; decidedStandIn: boolean | null }) {
  const stands = status === 'APPROVED' || status === 'RETURNED';
  return {
    decidedBy: stands ? r.decidedBy?.name ?? null : null,
    decidedOn: stands && r.decidedAt ? saDayOf(r.decidedAt) : null,
    decidedStandIn: stands ? r.decidedStandIn : null,
  };
}

/** The decider as the Excel names them. */
const deciderText = (r: Pick<TimesheetRow, 'decidedBy' | 'decidedStandIn'>) => (r.decidedBy ? `${r.decidedBy}${r.decidedStandIn ? ' (standing in)' : ''}` : '');

/** These days in full: what was worked on, who decided and why. */
async function rowsOf(small: readonly Small[], now: TimeRules): Promise<TimesheetRow[]> {
  const ids = (kind: TimesheetRow['kind']) => small.filter((s) => kindOf(s) === kind).map((s) => s.id);
  const [cards, days] = await Promise.all([
    prisma.jobCard.findMany({
      where: { id: { in: ids('CARD') } },
      include: { decidedBy: { select: { name: true } }, lines: { orderBy: { position: 'asc' }, include: { step: STEP, activity: { select: { name: true } } } } },
    }),
    prisma.timesheet.findMany({
      where: { id: { in: ids('DAY') } },
      include: { decidedBy: { select: { name: true } }, entries: { orderBy: { startsAt: 'asc' }, ...ENTRIES } },
    }),
  ]);
  const card = new Map(cards.map((c) => [c.id, c]));
  const day = new Map(days.map((d) => [d.id, d]));
  return small.flatMap((s): TimesheetRow[] => {
    const paid = paidOf(s);
    const shared = {
      kind: kindOf(s), id: s.id, workDate: s.day, recipient: s.recipient, status: s.status, absence: 'absence' in s ? s.absence : null,
      clock: s.clock ? { in: localTimeText(s.clock.clockIn).slice(11), out: s.clock.clockOut ? localTimeText(s.clock.clockOut).slice(11) : null } : null,
      paid, paidMinutes: paid && totalMinutes(paid), overtimeMinutes: paid && overtimeMinutesOf(paid),
    };
    if (!('kind' in s)) {
      const c = card.get(s.id);
      // Gone since the period was read.
      if (!c) return [];
      const closed = s.status === 'CLOSED';
      const t = cardTotals(s, s.clock, s.rules);
      return [{
        ...shared, ...decisionOf(s.status, c),
        work: closed ? [] : c.lines.map((l) => ({ what: l.step ? stepText(l.step) : l.activity!.name, minutes: l.workedMinutes ?? 0 })),
        minutes: t.bookedMinutes, unallocatedMinutes: t.unallocatedMinutes, provisional: t.provisional,
        note: s.status === 'RETURNED' ? c.returnReason : closed ? 'Not sent in time' : holdUp(s, s.clock, s.rules),
      }];
    }
    if (s.kind !== 'DAY') {
      const clocked = s.kind === 'CLOCK' && s.clock;
      return [{
        ...shared, work: [], minutes: 0, provisional: false, decidedBy: null, decidedOn: null, decidedStandIn: null,
        unallocatedMinutes: clocked ? atWorkMinutes(clocked, now) : null, note: clocked ? 'Clocked in, with no job card' : null,
      }];
    }
    const t = day.get(s.id);
    if (!t) return [];
    const status = s.status!;
    const work = new Map<string, number>();
    for (const e of t.entries) {
      const what = e.step ? stepText(e.step) : e.activity?.name ?? 'Other work';
      work.set(what, (work.get(what) ?? 0) + e.minutes);
    }
    const minutes = t.entries.reduce((n, e) => n + e.minutes, 0);
    // HR's times, else those recorded with the day.
    const hr = s.fromHr ? s.clock : undefined;
    return [{
      ...shared, ...decisionOf(status, t),
      work: [...work].map(([what, m]) => ({ what, minutes: m })),
      minutes, unallocatedMinutes: Math.max(0, atWorkMinutes(hr ?? t, s.rules) - minutes), provisional: status !== 'APPROVED' && (!hr || status !== 'SUBMITTED'),
      note: status === 'RETURNED' ? t.returnReason : status === 'SUBMITTED' ? dayHoldUp(hr, t.entries, now) : null,
    }];
  });
}

/** Each person's hours for pay and days away, by name. */
function payOf(small: readonly Small[]): PersonPay[] {
  const pay = new Map<string, PersonPay>();
  for (const s of small) {
    const p = pay.get(s.recipient.id) ?? { recipient: s.recipient, days: 0, minutes: 0, split: EMPTY_SPLIT, noClockOut: 0, leave: 0, sick: 0, absent: 0 };
    const paid = paidOf(s);
    if (paid && s.clock?.clockOut) { p.days += 1; p.minutes += totalMinutes(paid); p.split = addSplits(p.split, paid); }
    if (s.clock && !s.clock.clockOut) p.noClockOut += 1;
    const absence = 'absence' in s ? s.absence : null;
    if (absence === 'LEAVE') p.leave += 1;
    if (absence === 'SICK') p.sick += 1;
    if (absence === 'ABSENT') p.absent += 1;
    pay.set(s.recipient.id, p);
  }
  return [...pay.values()].sort((a, b) => a.recipient.name.localeCompare(b.recipient.name));
}

export async function timesheetReport(filter: TimesheetFilter): Promise<TimesheetReport> {
  const now = await timeRules();
  const [cards, others] = await Promise.all([cardDays(filter.from, filter.to, now), otherDays(filter.from, filter.to, now)]);
  const everyone: Small[] = [...cards, ...others];
  const theirs = filter.recipientId ? everyone.filter((s) => s.recipient.id === filter.recipientId) : everyone;
  const counts = { all: theirs.length, OPEN: 0, SUBMITTED: 0, RETURNED: 0, APPROVED: 0, CLOSED: 0 };
  for (const s of theirs) if (s.status) counts[s.status] += 1;
  const listed = theirs
    .filter((s) => !filter.status || s.status === filter.status)
    // The last settles one person's two rows of a day, so a page always holds the same ones.
    .sort((a, b) => b.day.localeCompare(a.day) || a.recipient.name.localeCompare(b.recipient.name) || a.id.localeCompare(b.id));
  const { page } = filter;
  const wanted = page ? listed.slice((page - 1) * ROWS_A_PAGE, page * ROWS_A_PAGE) : listed;
  const rows: TimesheetRow[] = [];
  for (let i = 0; i < wanted.length; i += ROWS_A_READ) rows.push(...await rowsOf(wanted.slice(i, i + ROWS_A_READ), now));
  return {
    from: filter.from, to: filter.to, rows, counts, pay: payOf(theirs),
    nextPage: page && listed.length > page * ROWS_A_PAGE ? page + 1 : null,
    people: [...new Map(everyone.map((s) => [s.recipient.id, s.recipient.name]))].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

const STATUS_TEXT: Record<JobCardStatus, string> = { OPEN: 'Not sent yet', SUBMITTED: 'Waiting for approval', RETURNED: 'Sent back', APPROVED: 'Approved', CLOSED: 'Closed at zero' };

const ABSENCE_TEXT: Record<AbsenceKind, string> = { LEAVE: 'On leave', SICK: 'Sick', ABSENT: 'Absent' };

/** The same list as Excel, with each person's hours for pay on a second sheet. */
export async function timesheetXlsx(report: TimesheetReport): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Afrinov IMS';
  const HOURS = '0.00';
  const splitHeads = ['Ordinary h', 'Weekday overtime h', 'Saturday h', 'Sunday h', 'Holiday h', 'Overtime h'];
  const splitCells = (s: TimeSplit | null) => (s ? [s.ordinary, s.weekdayOvertime, s.saturday, s.sunday, s.holiday, overtimeMinutesOf(s)].map((m) => m / 60) : Array<null>(6).fill(null));
  const sheet = (name: string, title: string, heads: string[], widths: number[]) => {
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 3 }] });
    ws.columns = widths.map((width) => ({ width }));
    ws.getCell('A1').value = `${title}, ${report.from} to ${report.to}`;
    ws.getCell('A1').font = { bold: true, size: 16, color: { argb: 'FFE3001B' } };
    const header = ws.getRow(3);
    header.values = heads;
    header.font = { bold: true };
    header.alignment = { wrapText: true, vertical: 'top' };
    header.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFEFEF' } }; });
    return ws;
  };
  const list = sheet('Timesheets', 'Timesheets', ['Day', 'Person', 'Trade', 'Status', 'Work', 'Job hours', 'Unallocated h', 'Provisional', 'In', 'Out', 'Hours for pay', ...splitHeads, 'Approved or sent back by', 'On', 'Note'],
    [12, 20, 18, 22, 44, 9, 12, 12, 8, 8, 9, 11, 11, 11, 11, 11, 11, 22, 12, 44]);
  for (const r of report.rows) {
    const row = list.addRow([
      r.workDate, r.recipient.name, r.recipient.trade ?? '', r.status ? STATUS_TEXT[r.status] : r.absence ? ABSENCE_TEXT[r.absence] : 'No job card', r.work.map((w) => `${w.what}: ${Number((w.minutes / 60).toFixed(2))} h`).join('\n'),
      r.minutes / 60, r.unallocatedMinutes === null ? null : r.unallocatedMinutes / 60, r.provisional ? 'Provisional' : '', r.clock?.in ?? '', r.clock ? r.clock.out ?? 'None' : '', r.paidMinutes === null ? null : r.paidMinutes / 60, ...splitCells(r.paid), deciderText(r), r.decidedOn ?? '', r.note ?? '',
    ]);
    row.alignment = { wrapText: true, vertical: 'top' };
    for (const c of [6, 7, 11, 12, 13, 14, 15, 16, 17]) row.getCell(c).numFmt = HOURS;
  }
  if (!report.rows.length) list.addRow(['No timesheets.']);

  const pay = sheet('Hours for pay', 'Hours for pay, from clock times', ['Person', 'Trade', 'Days', 'Hours', ...splitHeads, 'Days with no clock-out', 'Leave', 'Sick', 'Absent'], [20, 18, 8, 9, 11, 11, 11, 11, 11, 11, 12, 8, 8, 8]);
  for (const p of report.pay) {
    const row = pay.addRow([p.recipient.name, p.recipient.trade ?? '', p.days, p.minutes / 60, ...splitCells(p.split), p.noClockOut, p.leave, p.sick, p.absent]);
    for (let c = 4; c <= 10; c++) row.getCell(c).numFmt = HOURS;
  }
  if (!report.pay.length) pay.addRow(['No clock times.']);
  return Buffer.from(await wb.xlsx.writeBuffer() as ArrayBuffer);
}
