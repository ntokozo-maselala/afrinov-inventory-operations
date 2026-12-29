// Project Control (ADR-060) on the frontend: the shapes the API answers with,
// and the small rules a screen needs to show them. Every figure is worked out
// on the server (control.service.ts, time-rules.ts); nothing here adds money
// up, it only formats it and helps a person type a day.
import { formatMoney } from './poMoney';

export type TimesheetStatus = 'DRAFT' | 'SUBMITTED' | 'RETURNED' | 'APPROVED';

export const TIMESHEET_STATUS_LABEL: Record<TimesheetStatus, string> = {
  DRAFT: 'Draft', SUBMITTED: 'Waiting for approval', RETURNED: 'Sent back', APPROVED: 'Approved',
};
export const TIMESHEET_STATUS_TONE: Record<TimesheetStatus, 'neutral' | 'info' | 'warning' | 'success'> = {
  DRAFT: 'neutral', SUBMITTED: 'info', RETURNED: 'warning', APPROVED: 'success',
};

/** How a stretch of time divides under the overtime rules, in minutes. */
export interface TimeSplit { ordinary: number; weekdayOvertime: number; saturday: number; sunday: number; holiday: number }

export interface DayEntry {
  id: string;
  start: string;
  end: string;
  minutes: number;
  step: { id: string; name: string; scheduleId: string; scheduleName: string; projectNumber: string; projectName: string | null } | null;
  activity: { id: string; name: string } | null;
  offCrew: boolean;
  note: string | null;
  split: TimeSplit;
  hourlyRate: string | null;
  cost: string | null;
}

export interface Day {
  id: string;
  recipient: { id: string; name: string; type: string; trade: { id: string; role: string } | null };
  workDate: string;
  status: TimesheetStatus;
  clockIn: string;
  clockOut: string | null;
  note: string | null;
  recordedBy: { id: string; name: string };
  recordedAt: string;
  submittedBy: { id: string; name: string } | null;
  submittedAt: string | null;
  decidedBy: { id: string; name: string } | null;
  decidedAt: string | null;
  /** The decider stood in for the Workshop Manager (ADR-090); null when not known. */
  decidedStandIn: boolean | null;
  returnReason: string | null;
  /** While it waits for approval: HR's clock times, and why it can't be approved yet. */
  hrClock?: { in: string; out: string | null } | null;
  holdUp?: string | null;
  entries: DayEntry[];
  totals: {
    attendanceMinutes: number | null; workedMinutes: number; projectMinutes: number; otherWorkMinutes: number;
    unbookedMinutes: number | null; overtimeMinutes: number; split: TimeSplit; projectCost: string | null;
  };
  flags: {
    overtimeMinutes: number; weekOvertimeMinutes: number; pastMidnight: boolean; pastOvertimeWindow: boolean;
    overDailyLimit: boolean; overWeeklyLimit: boolean; noteNeeded: boolean; missingClockOut: boolean;
  };
  rules: unknown;
  /** On the waiting list: whether the signed-in user may decide on it. */
  canDecide?: boolean;
}

export interface Suggestion { stepId: string; stepName: string; scheduleName: string; projectNumber: string; hours: string; leftHours: string }

export interface DaySheet {
  workDate: string;
  workingDay: boolean;
  ordinaryDayStart: string;
  overtimeFrom: string;
  people: Array<{ recipient: Day['recipient']; timesheet: Day | null; suggestions: Suggestion[]; canRecord: boolean }>;
  others: Day[];
}

export interface Signal { kind: string; severity: 'danger' | 'warning' | 'info'; text: string }

export interface TradeHours {
  labourRateId: string; role: string; allowed: string; planned: string; booked: string; pending: string; forecast: string; remaining: string;
  overAllowance: boolean; allowanceUsed: boolean;
}

export interface ControlFigures {
  project: { projectNumber: string; name: string | null; client: string | null; status: string; manager: { id: string; name: string } | null; closed: boolean };
  asOf: string;
  schedule: { openSchedules: number; progress: number | null; forecastEnd: string | null; daysLate: number | null; daysPastDue: number | null };
  schedules: Array<{ id: string; name: string; status: string; dueDate: string | null; atRisk: { reason: string; since: string } | null; totals: { progress: number; daysLate: number | null } }>;
  budget: { salesRfq: { id: string; number: string; quoteReference: string | null }; clientOrderRef: string | null; acceptedAt: string; acceptedBy: { name: string }; labour: Array<{ role: string; hours: string }> } | null;
  hours: { allowed: string; planned: string; booked: string; pending: string; forecast: string; byTrade: TradeHours[] };
  steps: Array<{
    stepId: string; scheduleId: string; scheduleName: string; name: string; done: boolean;
    planned: string; booked: string; pending: string; forecast: string;
    /** Everyone behind the hours above; `crew` has those the reader may see (ADR-074). */
    crewCount: number;
    crew: Array<{ recipientId: string; name: string; onCrew: boolean; trade: string | null; planned: string; booked: string; pending: string; forecast: string; left: string }>;
  }>;
  spend: {
    budget: { labourCost: string; materialCost: string; otherCost: string; deliveryCost: string; cost: string } | null;
    labour: { booked: string; pending: string; forecast: string };
    material: { received: string; committed: string; spent: string; notPlaced: Array<{ id: string; number: string; status: string; supplier: string; value: string | null }>; notPlacedValue: string; unpricedLines: number; unconvertedLines: number };
    other: { atBudget: string; tracked: boolean };
    forecastCost: string;
    variance: string | null;
  } | null;
  margin: { revenueExVat: string; quoted: string; quotedPercent: string | null; forecast: string; forecastPercent: string | null } | null;
  materials: {
    items: Array<{ materialId: string; sku: string; name: string; unit: string; received: string; issued: string; returned: string; used: string; adjusted: string; heldNow: string }>;
    byRecipient: Array<{ recipientId: string | null; name: string; issued: string; returned: string; used: string }>;
  };
  quality: { planInForce: { id: string; revision: number; cleared: number; required: number } | null; openNcrs: number; completionBlocker: string | null; latestDataPack: { version: number; status: string } | null } | null;
  signals: Signal[];
  gaps: string[];
}

/** Hours to show: "11.5 h"; whole hours without decimals. */
export function hoursText(h: string | number | null | undefined): string {
  if (h === null || h === undefined || h === '') return '—';
  const n = Number(h);
  if (!Number.isFinite(n)) return '—';
  return `${Number.isInteger(n) ? n : n.toFixed(2).replace(/0$/, '')} h`;
}

/** Minutes as "7 h 30"; "0 h" for none. */
export function minutesText(m: number | null | undefined): string {
  if (m === null || m === undefined) return '—';
  const sign = m < 0 ? '−' : '';
  const a = Math.abs(m);
  const h = Math.floor(a / 60);
  const r = a % 60;
  return `${sign}${h} h${r ? ` ${String(r).padStart(2, '0')}` : ''}`;
}

/** "2026-12-01T07:30" → "07:30", with "+1" when it is after the work date. */
export function clockOf(local: string, workDate: string): string {
  const [day, time] = local.split('T');
  return day === workDate ? time! : `${time} (+1)`;
}

/**
 * A time typed as HH:MM, for a day that began on `workDate` with its clock-in
 * at `clockIn` (HH:MM): a time before the clock-in is on the next day, so a
 * night shift is typed as it is read off the board.
 */
export function localTimeFor(workDate: string, clockIn: string, hhmm: string): string | null {
  if (!/^\d{2}:\d{2}$/.test(hhmm)) return null;
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  if (h > 23 || m > 59) return null;
  if (hhmm >= clockIn) return `${workDate}T${hhmm}`;
  const next = new Date(Date.parse(`${workDate}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  return `${next}T${hhmm}`;
}

/** Adds minutes to HH:MM, wrapping past midnight. */
export function addMinutes(hhmm: string, minutes: number): string {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  const t = ((h * 60 + m + minutes) % 1440 + 1440) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

/**
 * The plan's suggestions as stretches laid end to end from the ordinary start,
 * each rounded to the quarter hour. A suggestion is only a starting point: the
 * day counts only once it is recorded, submitted and approved.
 */
export function stretchesFromSuggestions(start: string, suggestions: Array<{ stepId: string; hours: string }>): Array<{ start: string; end: string; stepId: string }> {
  let at = start;
  const out: Array<{ start: string; end: string; stepId: string }> = [];
  for (const s of suggestions) {
    const minutes = Math.round((Number(s.hours) * 60) / 15) * 15;
    if (minutes <= 0) continue;
    const end = addMinutes(at, minutes);
    out.push({ start: at, end, stepId: s.stepId });
    at = end;
  }
  return out;
}

/** Positive variance is over budget: red; zero or under: green. */
export function varianceTone(v: string | null | undefined): 'danger' | 'success' | 'neutral' {
  if (v === null || v === undefined) return 'neutral';
  return Number(v) > 0 ? 'danger' : 'success';
}

/** Forecast cost against budget in words: null is no budget, zero is on it (the server sends "0.00", which is truthy). */
export function varianceText(v: string | null | undefined): string {
  if (v === null || v === undefined) return 'no budget yet';
  const n = Number(v);
  if (n === 0) return 'on budget';
  return `${n > 0 ? 'over' : 'under'} budget by ${formatMoney(String(Math.abs(n)))}`;
}

/** "Nothing flagged", naming only what was checked: budget signals go only to those who see money. */
export function nothingFlagged(f: Pick<ControlFigures, 'spend'>): string {
  return f.spend ? 'Nothing: on plan, within the allowance and the budget.' : 'Nothing: on plan and within the allowance.';
}

/** A month as "December 2026". */
export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-ZA', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** The month before or after YYYY-MM. */
export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return d.toISOString().slice(0, 7);
}
