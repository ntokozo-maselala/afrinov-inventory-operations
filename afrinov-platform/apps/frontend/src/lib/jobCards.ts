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

/** What can be added to a card. */
export interface WorkToAdd { steps: Array<{ stepId: string; stepName: string; projectNumber: string; crew: string[] }>; activities: Array<{ id: string; name: string }> }

/** Hours at work a shift is checked above. */
export const LONG_SHIFT_HOURS = 14;

/** Minutes from one time to another, "07:00" to "16:00"; a time out no later than the time in is the next morning's. */
export function shiftMinutes(clockIn: string, clockOut: string): number {
  const at = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  const m = at(clockOut) - at(clockIn);
  return m > 0 ? m : m + 1440;
}

interface Person { id: string; name: string; trade: string | null }

export interface JobCardLine {
  id: string;
  stepId: string | null;
  /** A workshop activity, not a job. */
  activityId?: string | null;
  /** Put on the card by whoever filled it in. */
  added?: boolean;
  /** Only its hours are asked for. */
  hoursOnly?: boolean;
  stepName: string;
  projectNumber: string;
  projectName: string | null;
  plannedMinutes: number;
  workedMinutes: number | null;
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
  /** Started by its own person, for a day off. */
  extra?: boolean;
  /** South African times, "2026-12-07T07:00". */
  clock: { in: string; out: string | null } | null;
  plannedMinutes: number;
  /** Below 0: overbooked. */
  plannedUnallocatedMinutes: number;
  atWorkMinutes: number;
  bookedMinutes: number;
  unallocatedMinutes: number;
  lines: JobCardLine[];
  captured: boolean;
  submittedAt: string | null;
  returnReason: string | null;
  /** Why it can't be approved yet. */
  holdUp: string | null;
  canFill: boolean;
  canTakeBack?: boolean;
  lateWithNoReason?: boolean;
  canDecide: boolean;
  canReopen: boolean;
}

export interface MyJobCards { person: { id: string; name: string } | null; startsOn: string | null; cards: JobCard[]; daysOff?: DaysOff }

/** Days off a person can still record work on, and the jobs to choose from. */
export interface DaysOff { days: string[]; work: Array<{ stepId: string; stepName: string; projectNumber: string }> }

export interface JobCardDay {
  workDate: string;
  startsOn: string | null;
  workingDay: boolean;
  dayMinutes: number;
  cards: JobCard[];
  preview: Array<{ recipient: Person; plannedMinutes: number; lines: Array<{ stepId: string; stepName: string; projectNumber: string; plannedMinutes: number }> }> | null;
  clocksMissing: number;
  absent?: Array<{ name: string; kind: AbsenceKind }>;
  /** Who can't fill in their own card. */
  noSignIn?: string[];
}

export interface ClockDay {
  workDate: string;
  people: Array<{ recipient: Person; clockIn: string | null; clockOut: string | null; atWorkMinutes: number | null; locked: boolean; absence?: AbsenceKind | null }>;
}

export interface JobCardBusy {
  workDate: string;
  people: Array<{
    recipient: Person; status: CardStatus; sent: boolean; plannedMinutes: number; bookedMinutes: number; unallocatedMinutes: number;
    overtimeMinutes: number; noClockOut: boolean; idleDays: number; idleFlag: boolean;
  }>;
  totals: { notPlannedMinutes: number; bookedMinutes: number; unallocatedMinutes: number; overtimeMinutes: number };
}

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
  clock: { in: string; out: string | null } | null;
  /** For pay, from the clock times. */
  paidMinutes: number | null;
  overtimeMinutes: number | null;
  decidedBy: string | null;
  decidedOn: string | null;
  note: string | null;
}

interface PaySplit { ordinary: number; weekdayOvertime: number; saturday: number; sunday: number; holiday: number }
export interface TimesheetReport {
  from: string; to: string; rows: TimesheetRow[];
  pay: Array<{ recipient: Person; days: number; minutes: number; split: PaySplit; noClockOut: number; leave: number; sick: number; absent: number }>;
}

/** "2.5 h". */
export const hours = (minutes: number) => `${Number((minutes / 60).toFixed(2))} h`;

/** When a card closes: "midnight on Tue 8 Dec". The instant is the start of the day after, in South Africa. */
export function dueText(dueAt: string): string {
  const lastDay = new Date(Date.parse(dueAt) - 60_000);
  return `midnight on ${lastDay.toLocaleDateString('en-ZA', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Africa/Johannesburg' })}`;
}

/** A line as it is being typed. */
export interface LineDraft { worked: string; outcome: Outcome | ''; left: string; reason: string }

/** Hours typed, with a comma or a point: null when blank, undefined when it isn't hours. */
export function readHours(text: string): number | null | undefined {
  const t = text.trim().replace(',', '.');
  if (!t) return null;
  return /^\d{1,4}(\.\d{1,2})?$/.test(t) ? Number(t) : undefined;
}

export function linesBody(on: ReadonlyArray<Pick<JobCardLine, 'id' | 'stepName'>>, drafts: LineDraft[]):
  | { lines: Array<{ id: string; workedHours: number | null; outcome: Outcome | null; leftHours: number | null; reason: string | null }> }
  | { problem: string } {
  const lines = [];
  for (const [i, d] of drafts.entries()) {
    const worked = readHours(d.worked);
    const left = d.outcome === 'MORE_NEEDED' ? readHours(d.left) : null;
    if (worked === undefined || left === undefined) return { problem: `${on[i]!.stepName}: give hours as a number, such as 2.5.` };
    if (worked !== null && worked > 24) return { problem: `${on[i]!.stepName}: a day has 24 hours.` };
    if (left !== null && left > 9999) return { problem: `${on[i]!.stepName}: at most 9999 hours still needed.` };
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

/** Clock times pasted from the clocking system, matched to people by name. Lines that match nobody come back as they were. */
export function readClockLines(text: string, people: ReadonlyArray<{ id: string; name: string }>): { found: Record<string, { in: string; out: string }>; unknown: string[] } {
  const found: Record<string, { in: string; out: string }> = {};
  const unknown: string[] = [];
  const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const times = [...line.matchAll(/(?<!\d)(\d{1,2}):(\d{2})(?::\d{2})?(?!\d)/g)];
    // Something meant as a time that isn't one (16:5, 25:00): the line is left for a person, not read as a missing clock-out.
    const rest = times.length ? times.reduce((s, t) => s.replace(t[0], ' '), line.slice(times[0]!.index)) : '';
    const wrong = /\d\s*[:.]|[:.]\s*\d/.test(rest) || times.some((t) => Number(t[1]) > 23 || Number(t[2]) > 59);
    const name = plain(times.length ? line.slice(0, times[0]!.index) : line);
    // Two people with one name can't be told apart, so neither is guessed.
    const matches = people.filter((p) => plain(p.name) === name);
    const at = (i: number) => (times[i] ? `${times[i]![1]!.padStart(2, '0')}:${times[i]![2]}` : '');
    if (!wrong && matches.length === 1 && times.length >= 1 && times.length <= 2) found[matches[0]!.id] = { in: at(0), out: at(1) };
    else unknown.push(line.trim());
  }
  return { found, unknown };
}
