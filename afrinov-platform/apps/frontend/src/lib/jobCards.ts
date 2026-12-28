// Job cards (ADR-073) on the frontend: the shapes the API answers with, and
// the small rules a person filling one in needs. The server checks everything.
export type CardStatus = 'OPEN' | 'SUBMITTED' | 'RETURNED' | 'APPROVED' | 'CLOSED';
export type Outcome = 'FINISHED' | 'MORE_NEEDED' | 'NOT_STARTED';

export const CARD_STATUS_LABEL: Record<CardStatus, string> = {
  OPEN: 'Not sent yet', SUBMITTED: 'Waiting for approval', RETURNED: 'Sent back', APPROVED: 'Approved', CLOSED: 'Closed at zero',
};
export const CARD_STATUS_TONE: Record<CardStatus, 'neutral' | 'info' | 'warning' | 'success' | 'danger'> = {
  OPEN: 'neutral', SUBMITTED: 'info', RETURNED: 'warning', APPROVED: 'success', CLOSED: 'danger',
};
export const OUTCOME_LABEL: Record<Outcome, string> = { FINISHED: 'Yes', MORE_NEEDED: 'No', NOT_STARTED: 'Not started' };

export type AbsenceKind = 'LEAVE' | 'SICK' | 'ABSENT';
export const ABSENCE_LABEL: Record<AbsenceKind, string> = { LEAVE: 'On leave', SICK: 'Sick', ABSENT: 'Absent' };

/** Hours at work a shift is checked above. */
export const LONG_SHIFT_HOURS = 14;

/** Minutes from one time to another, "07:00" to "16:00"; a night shift ends the next morning. Below 0 when it isn't one and the times are the wrong way round. */
export function shiftMinutes(clockIn: string, clockOut: string, night: boolean): number {
  const at = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  return at(clockOut) - at(clockIn) + (night ? 1440 : 0);
}

interface Person { id: string; name: string; trade: string | null }

export interface JobCardLine {
  id: string;
  stepId: string | null;
  /** A workshop activity, not a job. */
  activityId?: string | null;
  /** Put on the card by whoever filled it in, before only a manager gave out work (ADR-074). */
  added?: boolean;
  /** Only its hours are asked for. */
  hoursOnly?: boolean;
  stepName: string;
  projectNumber: string;
  projectName: string | null;
  plannedMinutes: number;
  workedMinutes: number | null;
  /** Worked less planned; null until it is sent. */
  varianceMinutes: number | null;
  outcome: Outcome | null;
  leftMinutes: number | null;
  reason: string | null;
  /** This person's approved time on the job before this card. */
  workedBeforeMinutes: number;
  /** Still needed from this person by the plan, before this card says otherwise. */
  neededMinutes: number;
  /** How much of this person's own part is done, 0 to 100. */
  partDone: number | null;
}

export interface JobCard {
  id: string;
  recipient: Person;
  workDate: string;
  status: CardStatus;
  dueAt: string;
  dayMinutes: number;
  /** For work given out on a weekend or other closed day. */
  extra?: boolean;
  /** South African times, "2026-12-07T07:00". */
  clock: { in: string; out: string | null } | null;
  /** Lunch as Settings hold it, "12:00" to "13:00"; null when none is taken off. */
  lunch: { from: string; to: string } | null;
  plannedMinutes: number;
  /** Planned beyond the standard day. */
  overbookedMinutes: number;
  atWorkMinutes: number;
  bookedMinutes: number;
  /** Worked less planned; null until it is sent. */
  varianceMinutes: number | null;
  /** Clocked less lunch, less worked: the server's figure, never worked out here. The standard day stands in until HR loads the clock times, and the plan until the card is sent. */
  unallocatedMinutes: number;
  /** Until the card is sent and HR's clock times are in. */
  provisional: boolean;
  lines: JobCardLine[];
  captured: boolean;
  submittedAt: string | null;
  returnReason: string | null;
  /** Why it can't be approved yet. */
  holdUp: string | null;
  canFill: boolean;
  canTakeBack?: boolean;
  /** Why the day ran past midnight or the overtime window, apart from its jobs' reasons. */
  lateReason?: string | null;
  /** The clock times run that late, so a reason may be needed; the server decides when it is sent. */
  mayRunLate?: boolean;
  /** Sent without it: the approver is told. */
  lateWithNoReason?: boolean;
  canDecide: boolean;
  canReopen: boolean;
}

export interface MyJobCards {
  person: { id: string; name: string } | null;
  startsOn: string | null;
  cards: JobCard[];
  /** Who is busy shows them everyone, not only themselves (ADR-074). */
  seesWorkload?: boolean;
}

export interface JobCardDay {
  workDate: string;
  startsOn: string | null;
  workingDay: boolean;
  dayMinutes: number;
  cards: JobCard[];
  preview: Array<{ recipient: Person; plannedMinutes: number; unallocatedMinutes: number; overbookedMinutes: number; lines: Array<{ stepId: string; stepName: string; projectNumber: string; plannedMinutes: number }> }> | null;
  clocksMissing: number;
  absent?: Array<{ name: string; kind: AbsenceKind }>;
  /** Who can't fill in their own card. */
  noSignIn?: string[];
}

export interface ClockDay {
  workDate: string;
  people: Array<{ recipient: Person; clockIn: string | null; clockOut: string | null; /** It ends the next morning. */ night?: boolean; atWorkMinutes: number | null; locked: boolean; absence?: AbsenceKind | null }>;
}

/** Days added up: one person's, or everyone's. Overtime and clock-outs only for those who see time. */
export interface WorkloadFigures {
  /** With a card, or to come. */
  days: number;
  plannedMinutes: number; workedMinutes: number; varianceMinutes: number | null; unallocatedMinutes: number; overbookedMinutes: number; provisional: boolean;
  overtimeMinutes?: number; noClockOut?: boolean;
}

/** Who is busy over a range (ADR-074): whose rows these are is the server's answer, in `scope`. */
export interface Workload {
  from: string;
  to: string;
  scope: 'all' | 'own';
  by: 'day' | 'week' | 'month';
  /** Show Monday to Friday only: every figure still counts all seven days. */
  hidesWeekends: boolean;
  /** What that leaves out, for everyone; null with nothing on those days. */
  hidden: WorkloadFigures | null;
  people: Array<{
    recipient: Person; totals: WorkloadFigures; unallocatedDays: number; unallocatedFlag: boolean;
    /** `status` and `cardId` only by day, each then one card; `cardId` only for those who may open it. `projected`: some of it is to come, as the plan gives it. */
    periods: Array<WorkloadFigures & { from: string; to: string; status: CardStatus | null; cardId: string | null; projected: boolean }>;
  }>;
  totals: WorkloadFigures & { people: number; settledUnallocatedMinutes: number; provisionalPeople: number; /** Planned on the days to come. */ projectedMinutes: number };
  nextPage: number | null;
}

/** Whether a day is shown: Settings can keep a week to Monday to Friday. */
export const showsDay = (d: Pick<Workload, 'hidesWeekends'>, day: string) => !d.hidesWeekends || ![0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay());

/** A timesheet of a period, wherever it stands: a job card, or a day recorded without one. */
export interface TimesheetRow {
  kind: 'CARD' | 'DAY' | 'CLOCK' | 'ABSENCE';
  id: string;
  workDate: string;
  recipient: Person;
  status: CardStatus | null;
  absence: AbsenceKind | null;
  work: Array<{ what: string; minutes: number }>;
  /** Given to jobs. */
  minutes: number;
  /** Null for a day away. */
  unallocatedMinutes: number | null;
  provisional: boolean;
  clock: { in: string; out: string | null } | null;
  /** For pay, from the clock times. */
  paidMinutes: number | null;
  overtimeMinutes: number | null;
  decidedBy: string | null;
  decidedOn: string | null;
  /** They stood in for the Workshop Manager (ADR-090); null when not known. */
  decidedStandIn: boolean | null;
  note: string | null;
}

interface PaySplit { ordinary: number; weekdayOvertime: number; saturday: number; sunday: number; holiday: number }
export interface TimesheetReport {
  from: string; to: string;
  /** 100 at a time, newest first. */
  rows: TimesheetRow[];
  nextPage: number | null;
  /** Of the whole period and the person chosen, as `pay` is. */
  counts: Record<CardStatus, number> & { all: number };
  /** Everyone with something in the period, whoever is chosen. */
  people: Array<{ id: string; name: string }>;
  pay: Array<{ recipient: Person; days: number; minutes: number; split: PaySplit; noClockOut: number; leave: number; sick: number; absent: number }>;
}

/** "2.5 h". */
export const hours = (minutes: number) => `${Number((minutes / 60).toFixed(2))} h`;

/** Over the plan "+1 h", under it "−2 h"; a dash when nothing is known yet. */
export const overUnder = (minutes: number | null) => (minutes === null ? '—' : minutes === 0 ? '0 h' : `${minutes > 0 ? '+' : '−'}${hours(Math.abs(minutes))}`);

/** When a card closes, in South African time: "12:00 on Tue 8 Dec", or "midnight on Tue 8 Dec" for the start of the day after. */
export function dueText(dueAt: string): string {
  const timeZone = 'Africa/Johannesburg';
  const time = new Date(dueAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone });
  const day = new Date(Date.parse(dueAt) - 60_000).toLocaleDateString('en-ZA', { weekday: 'short', day: 'numeric', month: 'short', timeZone });
  return `${time === '00:00' ? 'midnight' : time} on ${day}`;
}

/** A line as it is being typed. */
export interface LineDraft { worked: string; outcome: Outcome | ''; left: string; reason: string }

/** Hours typed, with a comma or a point: null when blank, undefined when it isn't hours. */
export function readHours(text: string): number | null | undefined {
  const t = text.trim().replace(',', '.');
  if (!t) return null;
  return /^\d{1,4}(\.\d{1,2})?$/.test(t) ? Number(t) : undefined;
}

/** Minutes a line is over plan as it is typed, 0 when it isn't: above 0 it needs a reason, as the server asks (C-3). */
export function minutesOver(line: Pick<JobCardLine, 'plannedMinutes'>, d: LineDraft): number {
  return Math.max(0, Math.round((readHours(d.worked) ?? 0) * 60) - line.plannedMinutes);
}

/** What is typed, as the server takes it, or what to put right. A missing reason stops only `send`. */
export function linesBody(on: ReadonlyArray<Pick<JobCardLine, 'id' | 'stepName' | 'plannedMinutes'>>, drafts: LineDraft[], send: boolean):
  | { lines: Array<{ id: string; workedHours: number | null; outcome: Outcome | null; leftHours: number | null; reason: string | null }> }
  | { problem: string } {
  const lines = [];
  for (const [i, d] of drafts.entries()) {
    const worked = readHours(d.worked);
    const left = d.outcome === 'MORE_NEEDED' ? readHours(d.left) : null;
    if (worked === undefined || left === undefined) return { problem: `${on[i]!.stepName}: give hours as a number, such as 2.5.` };
    if (worked !== null && worked > 24) return { problem: `${on[i]!.stepName}: a day has 24 hours.` };
    if (left !== null && left > 9999) return { problem: `${on[i]!.stepName}: at most 9999 hours still needed.` };
    const over = minutesOver(on[i]!, d);
    if (send && over > 0 && !d.reason.trim()) return { problem: `${on[i]!.stepName}: it took ${hours(over)} longer than planned. Say why.` };
    lines.push({ id: on[i]!.id, workedHours: worked, outcome: d.outcome || null, leftHours: left, reason: d.reason.trim() || null });
  }
  return { lines };
}

/** How much of the person's own part would be done, as they type; the server's figure once saved. */
export function ownPart(line: JobCardLine, d: LineDraft): number | null {
  if (!d.outcome) return null;
  if (d.outcome === 'FINISHED') return 100;
  const part = (done: number, left: number) => (done <= 0 ? 0 : left <= 0 ? 100 : Math.min(99, Math.round((100 * done) / (done + left))));
  const done = line.workedBeforeMinutes + (readHours(d.worked) ?? 0) * 60;
  if (d.outcome === 'NOT_STARTED') return part(done, line.neededMinutes);
  const left = (readHours(d.left) ?? 0) * 60;
  return left > 0 ? part(done, left) : null;
}

