// Every timesheet of a period and where it stands (ADR-073): approved, waiting,
// sent back, not sent yet or closed at zero. A timesheet is a job card, or a
// working day recorded without one; a day posted from a card is the card's.
// Hours for pay come from the clock times, whatever was worked on jobs; job
// hours are for costing.
import ExcelJS from 'exceljs';
import type { AbsenceKind, JobCardStatus } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { saDayOf } from '../../shared/dates.js';
import { dayKey, parseDay } from '../../shared/working-days.js';
import { cardKey, holdUp } from './job-card.service.js';
import { atWorkMinutes, cardTotals, dayHoldUp, paidSplit } from './job-card.rules.js';
import { EMPTY_SPLIT, addSplits, keptRules, localTimeText, overtimeMinutesOf, totalMinutes, type TimeRules, type TimeSplit } from './time-rules.js';
import { timeRules } from './timesheet.service.js';

const PERSON = { select: { id: true, name: true, labourRate: { select: { role: true } } } } as const;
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
  recipient: { id: string; name: string; trade: string | null };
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
  /** Why it was sent back, or why it can't be approved yet. */
  note: string | null;
}
/** One person's hours for pay over the period, and their days away. */
export interface PersonPay { recipient: TimesheetRow['recipient']; days: number; minutes: number; split: TimeSplit; noClockOut: number; leave: number; sick: number; absent: number }
export interface TimesheetReport { from: string; to: string; rows: TimesheetRow[]; pay: PersonPay[] }
export interface TimesheetFilter { from: string; to: string; status?: JobCardStatus; recipientId?: string }

type Clock = { clockIn: Date; clockOut: Date | null };
/** What a day's clock times pay; `posted` is its approved working day. */
function payOf(clock: Clock | undefined, posted: { rules: unknown; entries: ReadonlyArray<{ startsAt: Date }> } | null, now: TimeRules): Pick<TimesheetRow, 'clock' | 'paid' | 'paidMinutes' | 'overtimeMinutes'> {
  if (!clock) return { clock: null, paid: null, paidMinutes: null, overtimeMinutes: null };
  const starts = posted?.entries.map((e) => e.startsAt.getTime()) ?? [];
  const paid = paidSplit(clock, keptRules(posted?.rules, now), starts.length ? new Date(Math.min(...starts)) : null);
  return {
    clock: { in: localTimeText(clock.clockIn).slice(11), out: clock.clockOut ? localTimeText(clock.clockOut).slice(11) : null },
    paid, paidMinutes: totalMinutes(paid), overtimeMinutes: overtimeMinutesOf(paid),
  };
}

const personOf = (r: { id: string; name: string; labourRate: { role: string } | null }) => ({ id: r.id, name: r.name, trade: r.labourRate?.role ?? null });
const stepText = (s: { name: string; schedule: { projectNumber: string } }) => `${s.schedule.projectNumber} ${s.name}`;

/** Who decided, on those where a decision stands: a timesheet sent again waits for a new one. */
function decisionOf(status: JobCardStatus, r: { decidedBy: { name: string } | null; decidedAt: Date | null }) {
  const stands = status === 'APPROVED' || status === 'RETURNED';
  return { decidedBy: stands ? r.decidedBy?.name ?? null : null, decidedOn: stands && r.decidedAt ? saDayOf(r.decidedAt) : null };
}

export async function timesheetReport(filter: TimesheetFilter): Promise<TimesheetReport> {
  const workDate = { gte: parseDay(filter.from)!, lte: parseDay(filter.to)! };
  const recipientId = filter.recipientId;
  const now = await timeRules();
  const [cards, days, times, absences] = await Promise.all([
    prisma.jobCard.findMany({
      where: { workDate, recipientId },
      include: { recipient: PERSON, decidedBy: { select: { name: true } }, lines: { orderBy: { position: 'asc' }, include: { step: STEP, activity: { select: { name: true } } } }, timesheet: { select: { rules: true, entries: { select: { startsAt: true } } } } },
    }),
    prisma.timesheet.findMany({
      where: { workDate, recipientId, jobCard: null },
      include: { recipient: PERSON, decidedBy: { select: { name: true } }, entries: { orderBy: { startsAt: 'asc' }, ...ENTRIES } },
    }),
    prisma.clockTime.findMany({ where: { workDate, recipientId }, include: { recipient: PERSON } }),
    prisma.absence.findMany({ where: { workDate, recipientId }, include: { recipient: PERSON } }),
  ]);
  const clocks = new Map<string, Clock>(times.map((t) => [cardKey(t.recipientId, t.workDate), t]));
  const shown = new Set([...cards, ...days].map((x) => cardKey(x.recipientId, x.workDate)));
  const nothing = { status: null, work: [], minutes: 0, unallocatedMinutes: null, provisional: false, decidedBy: null, decidedOn: null } as const;
  const rows: TimesheetRow[] = [
    ...cards.map((c): TimesheetRow => {
      const clock = clocks.get(cardKey(c.recipientId, c.workDate));
      const closed = c.status === 'CLOSED';
      // An approved card by the rules it was approved under.
      const t = cardTotals(c, clock, c.status === 'APPROVED' ? keptRules(c.timesheet?.rules, now) : now);
      return {
        kind: 'CARD', id: c.id, workDate: dayKey(c.workDate), recipient: personOf(c.recipient), status: c.status, absence: null,
        work: closed ? [] : c.lines.map((l) => ({ what: l.step ? stepText(l.step) : l.activity!.name, minutes: l.workedMinutes ?? 0 })),
        minutes: t.bookedMinutes, unallocatedMinutes: t.unallocatedMinutes, provisional: t.provisional,
        ...payOf(clock, c.status === 'APPROVED' ? c.timesheet : null, now),
        ...decisionOf(c.status, c),
        note: c.status === 'RETURNED' ? c.returnReason : closed ? 'Not sent in time' : holdUp(c, clock, now),
      };
    }),
    ...days.map((t): TimesheetRow => {
      const status: JobCardStatus = t.status === 'DRAFT' ? 'OPEN' : t.status;
      const work = new Map<string, number>();
      for (const e of t.entries) {
        const what = e.step ? stepText(e.step) : e.activity?.name ?? 'Other work';
        work.set(what, (work.get(what) ?? 0) + e.minutes);
      }
      const minutes = t.entries.reduce((n, e) => n + e.minutes, 0);
      // HR's times, else those recorded with the day.
      const hr = clocks.get(cardKey(t.recipientId, t.workDate));
      const approved = status === 'APPROVED';
      const atWork = hr || t.clockIn ? atWorkMinutes(hr ?? t, approved ? keptRules(t.rules, now) : now) : 0;
      return {
        kind: 'DAY', id: t.id, workDate: dayKey(t.workDate), recipient: personOf(t.recipient), status, absence: null,
        work: [...work].map(([what, minutes]) => ({ what, minutes })),
        minutes, unallocatedMinutes: Math.max(0, atWork - minutes), provisional: !approved && (!hr || status !== 'SUBMITTED'),
        // Those recorded with the day pay it only once it is approved.
        ...payOf(hr ?? (approved ? t : undefined), approved ? t : null, now),
        ...decisionOf(status, t),
        note: status === 'RETURNED' ? t.returnReason : status === 'SUBMITTED' ? dayHoldUp(hr, t.entries, now) : null,
      };
    }),
    ...times.filter((t) => !shown.has(cardKey(t.recipientId, t.workDate))).map((t): TimesheetRow => ({
      ...nothing, work: [], kind: 'CLOCK', id: t.id, workDate: dayKey(t.workDate), recipient: personOf(t.recipient), absence: null,
      unallocatedMinutes: atWorkMinutes(t, now), ...payOf(t, null, now), note: 'Clocked in, with no job card',
    })),
    ...absences.map((a): TimesheetRow => ({
      ...nothing, work: [], kind: 'ABSENCE', id: a.id, workDate: dayKey(a.workDate), recipient: personOf(a.recipient), absence: a.kind,
      ...payOf(undefined, null, now), note: null,
    })),
  ];
  const pay = new Map<string, PersonPay>();
  for (const r of rows) {
    const p = pay.get(r.recipient.id) ?? { recipient: r.recipient, days: 0, minutes: 0, split: EMPTY_SPLIT, noClockOut: 0, leave: 0, sick: 0, absent: 0 };
    if (r.paid && r.clock?.out) { p.days += 1; p.minutes += r.paidMinutes!; p.split = addSplits(p.split, r.paid); }
    if (r.clock && !r.clock.out) p.noClockOut += 1;
    if (r.absence === 'LEAVE') p.leave += 1;
    if (r.absence === 'SICK') p.sick += 1;
    if (r.absence === 'ABSENT') p.absent += 1;
    pay.set(r.recipient.id, p);
  }
  return {
    from: filter.from,
    to: filter.to,
    // Everyone's whole period, whichever timesheets are listed.
    pay: [...pay.values()].sort((a, b) => a.recipient.name.localeCompare(b.recipient.name)),
    rows: rows
      .filter((r) => !filter.status || r.status === filter.status)
      .sort((a, b) => b.workDate.localeCompare(a.workDate) || a.recipient.name.localeCompare(b.recipient.name)),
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
      r.minutes / 60, r.unallocatedMinutes === null ? null : r.unallocatedMinutes / 60, r.provisional ? 'Provisional' : '', r.clock?.in ?? '', r.clock ? r.clock.out ?? 'None' : '', r.paidMinutes === null ? null : r.paidMinutes / 60, ...splitCells(r.paid), r.decidedBy ?? '', r.decidedOn ?? '', r.note ?? '',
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
