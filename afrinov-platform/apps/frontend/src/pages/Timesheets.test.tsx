// Days without a job card (ADR-060, ADR-073): who is listed, recording a day
// from the plan's suggestion, a night shift typed as read off the board, and
// the Workshop Manager's decision. Figures come from the server.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const { mockGet, mockPost, mockPut, mockPatch, mockDel, auth } = vi.hoisted(() => ({
  mockGet: vi.fn(), mockPost: vi.fn(), mockPut: vi.fn(), mockPatch: vi.fn(), mockDel: vi.fn(),
  auth: { user: { id: 'u-tk', roles: ['TIMEKEEPER'] as string[] } },
}));
vi.mock('../api/client', () => ({
  api: { get: mockGet, post: mockPost, put: mockPut, patch: mockPatch, del: mockDel },
  FRONTEND_ONLY: false,
  isApiError: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e,
  isSafeServerMessage: () => true,
}));
vi.mock('../auth', () => ({ useAuth: () => ({ user: auth.user }) }));
vi.mock('../lib/dates', async (orig) => ({ ...(await orig<typeof import('../lib/dates')>()), today: () => '2026-11-27' }));

const { DaysWaiting, NoCardTab } = await import('./Timesheets');
const { ToastProvider } = await import('../components/Toast');

const split = { ordinary: 0, weekdayOvertime: 0, saturday: 0, sunday: 0, holiday: 0 };
const SIPHO = { id: 'r-1', name: 'Sipho', type: 'WORKER', trade: { id: 'ga', role: 'General Assistants' } };
const day = (over: Record<string, unknown> = {}) => ({
  id: 't-1', recipient: SIPHO, workDate: '2026-11-27', status: 'SUBMITTED', clockIn: '2026-11-27T07:00', clockOut: '2026-11-27T16:00', note: null,
  recordedBy: { id: 'u-tk', name: 'Timekeeper' }, recordedAt: '', submittedBy: null, submittedAt: null, decidedBy: null, decidedAt: null, returnReason: null,
  entries: [{ id: 'e1', start: '2026-11-27T07:00', end: '2026-11-27T15:00', minutes: 480, step: { id: 's-cut', name: 'Cutting', scheduleId: 'sch', scheduleName: 'Main', projectNumber: 'AFRI-1325', projectName: 'HPU' }, activity: null, offCrew: false, note: null, split: { ...split, ordinary: 480 }, hourlyRate: null, cost: null }],
  totals: { attendanceMinutes: 540, workedMinutes: 480, projectMinutes: 480, otherWorkMinutes: 0, unbookedMinutes: 60, overtimeMinutes: 0, split: { ...split, ordinary: 480 }, projectCost: null },
  flags: { overtimeMinutes: 0, weekOvertimeMinutes: 0, pastMidnight: false, pastOvertimeWindow: false, overDailyLimit: false, overWeeklyLimit: false, noteNeeded: false, missingClockOut: false },
  rules: null,
  ...over,
});
let sheetDay: unknown = null;
let canRecord = true;
let cardDay: Record<string, unknown>;

function renderPage(waiting = false, mayRecord = true) {
  const manager = auth.user.roles.includes('WORKSHOP_MANAGER');
  const may = { canRecord: mayRecord, canApprove: manager };
  render(<MemoryRouter><ToastProvider>{waiting ? <DaysWaiting {...may} /> : <NoCardTab {...may} />}</ToastProvider></MemoryRouter>);
}

beforeEach(() => {
  auth.user = { id: 'u-tk', roles: ['TIMEKEEPER'] };
  sheetDay = null;
  canRecord = true;
  cardDay = { workDate: '2026-11-27', startsOn: null, workingDay: true, cards: [] };
  mockGet.mockReset().mockImplementation(async (path: string) => {
    if (path.startsWith('/job-cards/day/')) return cardDay;
    if (path.startsWith('/timesheets/day/')) {
      return {
        workDate: '2026-11-27', workingDay: true, ordinaryDayStart: '2026-11-27T07:00', overtimeFrom: '2026-11-27T17:00', others: [],
        people: [{ recipient: SIPHO, timesheet: sheetDay, suggestions: [{ stepId: 's-cut', stepName: 'Cutting', scheduleName: 'Main', projectNumber: 'AFRI-1325', hours: '6.00', leftHours: '30.00' }], canRecord }],
      };
    }
    if (path === '/timesheets/bookable-steps') return [{ stepId: 's-cut', stepName: 'Cutting', scheduleName: 'Main', projectNumber: 'AFRI-1325', projectName: 'HPU' }];
    if (path.startsWith('/work-activities')) return [{ id: 'a-maint', name: 'Maintenance', active: true }];
    if (path === '/timesheets/waiting') return [{ ...day(), canDecide: true }];
    if (path.endsWith('/history')) return [];
    return [];
  });
  mockPost.mockReset().mockImplementation(async (path: string) => (path === '/timesheets' ? day({ status: 'DRAFT' }) : day({ status: 'APPROVED' })));
  mockPut.mockReset().mockResolvedValue(day({ status: 'DRAFT' }));
});

describe('Days without a job card', () => {
  it("leaves out anyone whose day is on a job card", async () => {
    cardDay = { ...cardDay, startsOn: '2026-11-01', cards: [{ recipient: { id: 'r-1' } }] };
    renderPage();
    expect(await screen.findByText('Job cards cover this day')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record' })).not.toBeInTheDocument();
  });

  it("records nobody from the job card start date on (ADR-074)", async () => {
    cardDay = { ...cardDay, startsOn: '2026-11-01' };
    renderPage();
    expect(await screen.findByText('Job cards cover this day')).toBeInTheDocument();
  });

  it("records nobody else's day before the start date to someone who may not", async () => {
    canRecord = false;
    cardDay = { ...cardDay, startsOn: '2026-12-01', workingDay: false };
    renderPage();
    expect(await screen.findByText('No day recorded without a card')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record' })).not.toBeInTheDocument();
  });

  it('offers no recording to someone who only sees time', async () => {
    renderPage(false, false);
    expect(await screen.findByText('Sipho')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record' })).not.toBeInTheDocument();
  });

  it('only deletes a draft left from before job cards started', async () => {
    canRecord = false;
    sheetDay = day({ status: 'DRAFT' });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Open' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Delete draft' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Save draft' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Submit for approval' })).not.toBeInTheDocument();
  });

  it('shows nothing waiting when there is nothing', async () => {
    let answer: (v: unknown) => void = () => {};
    mockGet.mockImplementation(() => new Promise((done) => { answer = done; }));
    renderPage(true);
    await act(async () => answer([]));
    expect(screen.queryByText('Days without a job card')).not.toBeInTheDocument();
  });

  it("records a day from the plan's suggestion, laid out from the ordinary start, retry-safe", async () => {
    renderPage();
    const sheet = await screen.findByRole('table', { name: 'Day sheet for 2026-11-27' });
    expect(within(sheet).getByText(/Plan suggests: Cutting 6 h \(AFRI-1325\)/)).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Record' }));
    const dialog = await screen.findByRole('dialog');
    // The suggestion becomes a stretch from 07:00, for six hours.
    expect(within(dialog).getByLabelText('From')).toHaveValue('07:00');
    expect(within(dialog).getByLabelText('To')).toHaveValue('13:00');
    await waitFor(() => expect(within(dialog).getByLabelText('On')).toHaveValue('step:s-cut'));
    fireEvent.change(within(dialog).getByLabelText('Clock-out'), { target: { value: '15:30' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/timesheets', {
      recipientId: 'r-1', workDate: '2026-11-27', clockIn: '2026-11-27T07:00', clockOut: '2026-11-27T15:30', note: null,
      entries: [{ start: '2026-11-27T07:00', end: '2026-11-27T13:00', stepId: 's-cut', note: null }],
    }, { idempotencyKey: expect.any(String) }));
  });

  it('reads a time before the clock-in as the next morning, for a night shift', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Record' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Clock-in'), { target: { value: '22:00' } });
    fireEvent.change(within(dialog).getByLabelText('Clock-out'), { target: { value: '02:00' } });
    fireEvent.change(within(dialog).getByLabelText('From'), { target: { value: '22:00' } });
    fireEvent.change(within(dialog).getByLabelText('To'), { target: { value: '02:00' } });
    fireEvent.change(within(dialog).getByLabelText(/^Note/), { target: { value: 'Night shift' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Submit for approval' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/timesheets', expect.objectContaining({
      clockIn: '2026-11-27T22:00', clockOut: '2026-11-28T02:00', note: 'Night shift',
      entries: [{ start: '2026-11-27T22:00', end: '2026-11-28T02:00', stepId: 's-cut', note: null }],
    }), expect.anything()));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/timesheets/t-1/submit'));
  });

  it('lets the Workshop Manager approve a day waiting, and asks why before sending one back', async () => {
    auth.user = { id: 'u-wm', roles: ['WORKSHOP_MANAGER'] };
    renderPage(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Decide' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send back' }));
    expect(await within(dialog).findByText('Say what to put right.')).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/timesheets/t-1/approve', undefined, { idempotencyKey: expect.any(String) }));
  });

  it("holds approval for HR's clock times and says why, and shows them once they are in", async () => {
    auth.user = { id: 'u-wm', roles: ['WORKSHOP_MANAGER'] };
    const answer = mockGet.getMockImplementation()!;
    let more: Record<string, unknown> = { holdUp: "HR hasn't loaded the clock times yet.", hrClock: null };
    mockGet.mockImplementation(async (path: string) => (path === '/timesheets/waiting' ? [{ ...day(more), canDecide: true }] : answer(path)));
    renderPage(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Decide' }));
    let dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText("HR hasn't loaded the clock times yet.")).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Approve' })).toBeDisabled();
    expect(dialog.getByRole('button', { name: 'Send back' })).toBeEnabled();
    cleanup();
    more = { holdUp: null, hrClock: { in: '2026-11-27T06:55', out: '2026-11-27T16:04' } };
    renderPage(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Decide' }));
    dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/HR’s clock times: 06:55 to 16:04/)).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Approve' })).toBeEnabled();
  });

  it("doesn't offer a timekeeper the Workshop Manager's decision", async () => {
    sheetDay = day();
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Open' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Save draft' })).not.toBeInTheDocument();
    expect(within(dialog).getByText('Waiting for approval')).toBeInTheDocument();
  });

  it('says in its history who stood in for the Workshop Manager (ADR-090)', async () => {
    sheetDay = day();
    const answer = mockGet.getMockImplementation()!;
    mockGet.mockImplementation(async (path: string) => (path.endsWith('/history') ? [
      { seq: 1, kind: 'SUBMITTED', at: '2026-11-27T15:00:00Z', actor: { name: 'Nomsa' }, reason: null, standIn: null },
      { seq: 2, kind: 'RETURNED', at: '2026-11-27T16:00:00Z', actor: { name: 'Mandla' }, reason: 'Say which press', standIn: true },
      { seq: 3, kind: 'APPROVED', at: '2026-11-28T09:00:00Z', actor: { name: 'Thabo' }, reason: null, standIn: false },
    ] : answer(path)));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Open' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(await dialog.findByText(/returned by Mandla \(standing in\): Say which press/)).toBeInTheDocument();
    expect(dialog.getByText(/approved by Thabo$/)).toBeInTheDocument();
    expect(dialog.getByText(/submitted by Nomsa$/)).toBeInTheDocument();
  });
});
