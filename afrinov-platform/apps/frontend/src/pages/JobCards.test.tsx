// Job cards (ADR-073): what each person sees, filling one in, agreeing one,
// and loading clock times. Figures come from the server.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const { get, post, put, auth } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), auth: { roles: ['VIEWER'] as string[] } }));
vi.mock('../api/client', () => ({
  api: { get, post, put }, FRONTEND_ONLY: false, getToken: () => null, REQUEST_TIMEOUT_MS: 1, MUTATION_TIMEOUT_MS: 1, networkError: vi.fn(), parseErrorBody: vi.fn(),
  isApiError: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e, isSafeServerMessage: () => true,
}));
vi.mock('../auth', () => ({ useAuth: () => ({ user: { id: 'u', roles: auth.roles } }) }));
vi.mock('../lib/dates', async (orig) => ({ ...(await orig<typeof import('../lib/dates')>()), today: () => '2026-12-07' }));

const { JobCards } = await import('./JobCards');
const { ToastProvider } = await import('../components/Toast');

const sipho = { id: 'r1', name: 'Sipho', trade: 'Boilermaker' };
const card = (over: Record<string, unknown> = {}) => ({
  id: 'c1', recipient: sipho, workDate: '2026-12-07', status: 'OPEN', dueAt: '2026-12-08T22:00:00Z', dayMinutes: 480, clock: null, lunch: { from: '12:00', to: '13:00' }, plannedMinutes: 360,
  overbookedMinutes: 0, atWorkMinutes: 480, bookedMinutes: 0, varianceMinutes: null, unallocatedMinutes: 120, provisional: true, captured: false, submittedAt: null, returnReason: null, holdUp: null, canFill: true, canDecide: false, canReopen: false,
  lines: [{ id: 'l1', stepId: 's1', stepName: 'Cutting', projectNumber: 'AFRI-1', projectName: null, plannedMinutes: 360, workedMinutes: null, outcome: null, leftMinutes: null, reason: null, varianceMinutes: null, workedBeforeMinutes: 0, neededMinutes: 360, partDone: null }],
  ...over,
});
const none = { ordinary: '0', weekdayOvertime: '0', saturday: '0', sunday: '0', holiday: '0', overtime: '0' };
const sheet = (id: string, name: string, status: string, over = {}) => ({ kind: 'CARD', id, workDate: '2026-12-07', recipient: { id: name, name, trade: null }, status, work: [], minutes: 0, unallocatedMinutes: 120, provisional: true, absence: null, clock: null, paidMinutes: null, overtimeMinutes: null, decidedBy: null, decidedOn: null, decidedStandIn: null, note: null, ...over });
const timesheets = [
  sheet('c2', 'Lerato', 'APPROVED', { minutes: 540, clock: { in: '07:00', out: '18:00' }, paidMinutes: 600, overtimeMinutes: 60, decidedBy: 'Thabo', decidedOn: '2026-12-07', decidedStandIn: false }),
  sheet('c3', 'Anele', 'RETURNED', { note: 'Hours too high', decidedBy: 'Mandla', decidedStandIn: true }),
  sheet('c1', 'Sipho', 'SUBMITTED'),
  { ...sheet('a1', 'Zola', ''), kind: 'ABSENCE', status: null, absence: 'SICK' },
];
/** The timesheets as the server lists them: one page of those asked for, counted over all of the person's. */
const listed = (path: string) => {
  const q = new URLSearchParams(path.split('?')[1]);
  const theirs = timesheets.filter((t) => !q.get('recipientId') || t.recipient.id === q.get('recipientId'));
  const of = (s: string) => theirs.filter((t) => t.status === s).length;
  return {
    from: q.get('from'), to: q.get('to'), rows: q.get('page') ? [sheet('c9', 'Thandi', 'APPROVED')] : theirs.filter((t) => !q.get('status') || t.status === q.get('status')), nextPage: q.get('page') ? null : 2,
    counts: { all: theirs.length, APPROVED: of('APPROVED'), SUBMITTED: of('SUBMITTED'), RETURNED: of('RETURNED'), OPEN: of('OPEN'), CLOSED: of('CLOSED') },
    people: timesheets.map((t) => t.recipient),
  };
};
let mine: unknown;
let settled = 180;
/** Who is busy, for the range asked for: one person's day, with clock times where `time` says they are seen. */
let time = true;
const workload = (path: string) => {
  const q = new URLSearchParams(path.split('?')[1]);
  // Their one day: today, or the first of a range without it.
  const day = q.get('from')! <= '2026-12-07' && q.get('to')! >= '2026-12-07' ? '2026-12-07' : q.get('from')!;
  const figures = { days: 1, plannedMinutes: 360, workedMinutes: 300, unallocatedMinutes: 180, provisional: false, varianceMinutes: -60, overbookedMinutes: 0, ...(time ? { overtimeMinutes: 60, noClockOut: false } : {}) };
  return {
    from: q.get('from'), to: q.get('to'), scope: 'all', by: 'day', hidesWeekends: false, hidden: null, nextPage: q.get('page') ? null : 2,
    people: [{ recipient: sipho, totals: figures, unallocatedDays: 7, unallocatedFlag: true, periods: [{ ...figures, from: day, to: day, status: 'SUBMITTED', cardId: time ? `on-${day}` : null, projected: false }] }],
    totals: { ...figures, people: 1, settledUnallocatedMinutes: settled, provisionalPeople: settled ? 0 : 1, projectedMinutes: 0 },
  };
};
let waiting: unknown[];

beforeEach(() => {
  auth.roles = ['VIEWER'];
  settled = 180;
  time = true;
  mine = { person: sipho, startsOn: '2026-12-01', cards: [card()] };
  waiting = [];
  get.mockReset().mockImplementation(async (path: string) => {
    if (path === '/job-cards/mine') return mine;
    if (path === '/job-cards/waiting') return waiting;
    if (path === '/timesheets/waiting') return [];
    if (path.startsWith('/overtime')) return { total: none, daysNotApproved: 0, byPerson: [], byProject: [] };
    if (path.startsWith('/job-cards/timesheets?')) return { ...listed(path), pay: [{ recipient: { id: 'Lerato', name: 'Lerato', trade: null }, days: 1, minutes: 600, split: { ordinary: 540, weekdayOvertime: 60, saturday: 0, sunday: 0, holiday: 0 }, noClockOut: 1, leave: 0, sick: 0, absent: 0 }] };
    if (path.startsWith('/job-cards/on-')) return card({ workDate: path.slice('/job-cards/on-'.length), status: 'SUBMITTED', canFill: false });
    if (path === '/job-cards/c1') return card({ status: 'SUBMITTED', canFill: false, canDecide: true });
    if (path.startsWith('/clock-times/')) return { workDate: '2026-12-07', people: [{ recipient: sipho, clockIn: null, clockOut: null, atWorkMinutes: null, locked: false }] };
    if (path.startsWith('/job-cards/workload?')) return workload(path);
    if (path !== '/job-cards/day/2026-12-07') throw new Error(`Unexpected GET ${path}`);
    return { workDate: '2026-12-07', startsOn: '2026-12-01', workingDay: true, dayMinutes: 480, cards: [card({ overbookedMinutes: 120 })], preview: null, clocksMissing: 1 };
  });
  put.mockReset().mockResolvedValue({});
  post.mockReset().mockResolvedValue({});
});
const show = () => render(<MemoryRouter><ToastProvider><JobCards /></ToastProvider></MemoryRouter>);
const cell = (what: string) => screen.findByLabelText(`${what}, AFRI-1 Cutting`);

describe('Job cards', () => {
  const tabs = () => screen.getAllByRole('tab').map((t) => t.textContent);

  it('shows a worker only their own card and their own week', async () => {
    show();
    expect(await screen.findByText('Cutting')).toBeInTheDocument();
    expect(tabs()).toEqual(['My job card', 'My week']);
    fireEvent.click(screen.getByRole('tab', { name: 'My week' }));
    const table = await screen.findByRole('table', { name: 'My week' });
    expect(get).toHaveBeenCalledWith('/job-cards/workload?from=2026-12-07&to=2026-12-13');
    expect(table).toHaveTextContent('Waiting for approval');
    expect(table).toHaveTextContent('−1 h');
    expect(table).not.toHaveTextContent(/overtime/i);
    fireEvent.click(screen.getByRole('button', { name: 'Week before' }));
    await waitFor(() => expect(get).toHaveBeenCalledWith('/job-cards/workload?from=2026-11-30&to=2026-12-06'));
  });

  it.each([
    ['SUPERVISOR', 'Everyone', ['My job card', 'Everyone', 'Timesheets', 'Who is busy', 'Days without a card']],
    ['WORKSHOP_MANAGER', 'Everyone', ['My job card', 'Everyone', 'To approve', 'Timesheets', 'Who is busy', 'Days without a card']],
    ['HR', 'Clock times', ['My job card', 'Timesheets', 'Clock times', 'My week']],
  ])('gives %s their tabs, opening on %s', async (role, first, expected) => {
    auth.roles = [role];
    show();
    expect(tabs()).toEqual(expected);
    expect(screen.getByRole('tab', { selected: true })).toHaveTextContent(first);
    await screen.findAllByText(/Sipho/);
  });

  it("shows a project's manager who is busy, with nothing of clock times", async () => {
    mine = { person: null, startsOn: '2026-12-01', cards: [], seesWorkload: true };
    time = false;
    show();
    fireEvent.click(await screen.findByRole('tab', { name: 'Who is busy' }));
    expect(tabs()).toEqual(['My job card', 'Who is busy']);
    expect(await screen.findByText(/5 h worked, 3 h unallocated$/)).toBeInTheDocument();
    expect(screen.queryByText(/overtime/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'More people' }));
    await waitFor(() => expect(get).toHaveBeenCalledWith('/job-cards/workload?from=2026-12-07&to=2026-12-07&page=2'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'More people' })).toBeDisabled());
  });

  it('shows what is worked as it is typed, with unallocated by the plan until it is sent, and sends it', async () => {
    show();
    fireEvent.change(await cell('Hours worked'), { target: { value: '2' } });
    fireEvent.change(await cell('Is it finished?'), { target: { value: 'MORE_NEEDED' } });
    fireEvent.change(await cell('Hours still needed'), { target: { value: '6' } });
    fireEvent.change(await cell('Note, optional'), { target: { value: 'Saw broke' } });
    const figure = (name: string) => screen.getAllByText(name).find((x) => x.tagName === 'DT')!.nextSibling;
    expect(figure('Worked')).toHaveTextContent('2 h');
    expect(figure('Over or under plan')).toHaveTextContent('−4 h');
    expect(figure('Unallocated')).toHaveTextContent('2 hProvisional');
    expect(screen.getByText('25%', { exact: false })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/job-cards/c1', { send: true, lines: [{ id: 'l1', workedHours: 2, outcome: 'MORE_NEEDED', leftHours: 6, reason: 'Saw broke' }], lateReason: null }, { idempotencyKey: expect.any(String) }));
  });

  it('takes on work planned since it was opened, keeping what was typed', async () => {
    show();
    fireEvent.change(await cell('Hours worked'), { target: { value: '2' } });
    fireEvent.change(await cell('Is it finished?'), { target: { value: 'FINISHED' } });
    const opened = card();
    mine = { person: sipho, startsOn: '2026-12-01', cards: [card({ lines: [...opened.lines, { ...opened.lines[0]!, id: 'l2', stepId: 's2', stepName: 'Welding' }] })] };
    put.mockRejectedValueOnce({ code: 'VALIDATION_ERROR', message: 'Welding: put in the hours worked, or 0.' });
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    expect(await screen.findByLabelText('Hours worked, AFRI-1 Welding')).toHaveValue('');
    expect(await cell('Hours worked')).toHaveValue('2');
    expect(screen.getByText('Welding: put in the hours worked, or 0.')).toBeInTheDocument();
  });

  it('shows hours typed as planned as neither over nor under', async () => {
    // 1.1 × 60 isn't exactly 66 to a computer.
    mine = { person: sipho, startsOn: '2026-12-01', cards: [card({ plannedMinutes: 66 })] };
    show();
    fireEvent.change(await cell('Hours worked'), { target: { value: '1.1' } });
    expect(screen.getByText('Over or under plan').nextSibling).toHaveTextContent(/^0 h$/);
  });

  it('offers no way to give yourself work, or take any off', async () => {
    const line = card().lines[0]!;
    mine = { person: sipho, startsOn: '2026-12-01', cards: [card({ lines: [line, { ...line, id: 'l0', stepName: 'Painting', added: true }] })] };
    show();
    expect(await screen.findByText(/Ask your manager for work/)).toBeInTheDocument();
    expect(screen.getByText('Painting')).toBeInTheDocument();
    for (const name of [/add work/i, /take off/i, /start the card/i]) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    expect(screen.queryByText(/weekend or public holiday/)).not.toBeInTheDocument();
  });

  it('keeps what was typed when the server refuses it', async () => {
    put.mockRejectedValue({ code: 'VALIDATION_ERROR', message: 'Cutting: say whether it is finished.' });
    show();
    fireEvent.change(await cell('Hours worked'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Cutting: say whether it is finished.');
    expect(await cell('Hours worked')).toHaveValue('5');
  });

  it('asks for a reason only on a line over plan, and says so', async () => {
    show();
    fireEvent.change(await cell('Is it finished?'), { target: { value: 'FINISHED' } });
    for (const under of ['6', '1']) {
      fireEvent.change(await cell('Hours worked'), { target: { value: under } });
      expect(await cell('Note, optional')).not.toBeRequired();
    }
    fireEvent.change(await cell('Hours worked'), { target: { value: '7' } });
    const reason = await cell('Reason, required');
    expect(reason).toBeRequired();
    expect(reason).toBeInvalid();
    expect(reason).toHaveAccessibleDescription('1 h over plan: a reason is required');
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Cutting: it took 1 h longer than planned. Say why.');
    expect(put).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Why the day ran late')).not.toBeInTheDocument();
  });

  it('asks once why a day ran late when the clock times say so, and shows it to the approver', async () => {
    mine = { person: sipho, startsOn: '2026-12-01', cards: [card({ lines: [], plannedMinutes: 0, mayRunLate: true, clock: { in: '2026-12-07T16:00', out: '2026-12-08T01:00' } })] };
    show();
    fireEvent.change(await screen.findByLabelText('Why the day ran late'), { target: { value: ' Night pour ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/job-cards/c1', { send: true, lines: [], lateReason: 'Night pour' }, { idempotencyKey: expect.any(String) }));
    auth.roles = ['WORKSHOP_MANAGER'];
    waiting = [card({ status: 'SUBMITTED', canFill: false, canDecide: true, lateReason: 'Night pour' })];
    cleanup();
    show();
    fireEvent.click(await screen.findByRole('tab', { name: 'To approve' }));
    expect(await screen.findByText('Why the day ran late: Night pour')).toBeInTheDocument();
  });

  it('sends a card nothing was allocated to', async () => {
    mine = { person: sipho, startsOn: '2026-12-01', cards: [card({ lines: [], plannedMinutes: 0 })] };
    show();
    expect(await screen.findByText(/Nothing was allocated to you/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/job-cards/c1', { send: true, lines: [], lateReason: null }, { idempotencyKey: expect.any(String) }));
  });

  it('asks before sending more hours than the day while the clock times are not in', async () => {
    show();
    fireEvent.change(await cell('Hours worked'), { target: { value: '10' } });
    fireEvent.change(await cell('Is it finished?'), { target: { value: 'FINISHED' } });
    fireEvent.change(await cell('Reason, required'), { target: { value: 'Stayed late' } });
    fireEvent.change(screen.getByLabelText('Why the day ran late'), { target: { value: 'Crane came late' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    expect(screen.getByText(/10 h is more than the 8 h day/)).toBeInTheDocument();
    expect(put).not.toHaveBeenCalled();
    // Changed after the warning, it is checked again.
    fireEvent.change(await cell('Hours worked'), { target: { value: '11' } });
    expect(screen.queryByRole('button', { name: 'They are right, send it' })).not.toBeInTheDocument();
    fireEvent.change(await cell('Hours worked'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    fireEvent.click(screen.getByRole('button', { name: 'They are right, send it' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/job-cards/c1', { send: true, lines: [{ id: 'l1', workedHours: 10, outcome: 'FINISHED', leftHours: null, reason: 'Stayed late' }], lateReason: 'Crane came late' }, { idempotencyKey: expect.any(String) }));
  });

  it('takes a sent timesheet back', async () => {
    mine = { person: sipho, startsOn: '2026-12-01', cards: [card({ status: 'SUBMITTED', canFill: false, canTakeBack: true })] };
    show();
    fireEvent.click(await screen.findByRole('button', { name: /Take back/ }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/job-cards/c1/take-back', undefined, { idempotencyKey: expect.any(String) }));
  });

  it('saves only the clock times changed, asks about a long shift, and marks leave', async () => {
    auth.roles = ['HR'];
    get.mockImplementation(async () => ({ workDate: '2026-12-07', people: [
      { recipient: sipho, clockIn: null, clockOut: null, atWorkMinutes: null, locked: false },
      { recipient: { id: 'r2', name: 'Lerato', trade: null }, clockIn: '07:00', clockOut: '16:00', atWorkMinutes: 480, locked: false },
    ] }));
    put.mockResolvedValue({ days: ['2026-12-07'] });
    show();
    const save = await screen.findByRole('button', { name: 'Save clock times' });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Time in, Sipho'), { target: { value: '16:00' } });
    const night = () => fireEvent.click(screen.getByRole('button', { name: 'Night shift, Sipho, ends 07:00 on 08 Dec 2026' }));
    fireEvent.change(screen.getByLabelText('Time out, Sipho'), { target: { value: '07:00' } });
    // Out before in is a question, not the next morning: nothing is saved until it is answered.
    fireEvent.click(save);
    expect(screen.getByText('Nothing is saved yet')).toBeInTheDocument();
    const out = screen.getByLabelText<HTMLInputElement>('Time out, Sipho');
    expect(out).toHaveFocus();
    expect([out.selectionStart, out.selectionEnd], 'selected, so typing again replaces it').toEqual([0, 5]);
    night();
    expect(screen.queryByText('Nothing is saved yet')).not.toBeInTheDocument();
    fireEvent.click(save);
    expect(screen.getByText(/Sipho, 15 h/)).toBeInTheDocument();
    // Changed after the warning, they are checked again.
    fireEvent.change(screen.getByLabelText('Time out, Sipho'), { target: { value: '07:30' } });
    expect(screen.queryByRole('button', { name: 'They are right, save' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Time out, Sipho'), { target: { value: '07:00' } });
    night();
    fireEvent.click(save);
    expect(put).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'They are right, save' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/clock-times/2026-12-07', { people: [{ recipientId: 'r1', clockIn: '16:00', clockOut: '07:00', night: true, long: true }] }));
    fireEvent.change(await screen.findByLabelText('Person away'), { target: { value: 'r2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save', hidden: true }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/absences', { recipientId: 'r2', kind: 'LEAVE', from: '2026-12-07', to: '2026-12-07' }));
  });

  describe('typing the clock times', () => {
    const at = (id: string, name: string, more = {}) => ({ recipient: { id, name, trade: null }, clockIn: null, clockOut: null, night: false, atWorkMinutes: null, locked: false, ...more });
    const open = async (people: unknown[]) => {
      auth.roles = ['HR'];
      get.mockImplementation(async () => ({ workDate: '2026-12-07', people }));
      put.mockResolvedValue({});
      show();
      await screen.findByRole('button', { name: 'Save clock times' });
    };
    const box = (which: string, name: string) => screen.getByLabelText(`Time ${which}, ${name}`);
    const type = (which: string, name: string, value: string) => { box(which, name).focus(); fireEvent.input(box(which, name), { target: { value } }); };
    const tab = (shiftKey = false) => fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey });

    it('goes down the times in, then the times out, then to Save, past whoever is approved', async () => {
      await open([at('a', 'Ann'), at('b', 'Ben', { clockIn: '07:00', clockOut: '16:00', atWorkMinutes: 480, locked: true }), at('c', 'Cam')]);
      type('in', 'Ann', '0700'); tab();
      expect(box('in', 'Ann')).toHaveValue('07:00');
      expect(box('in', 'Cam')).toHaveFocus();
      type('in', 'Cam', '700'); tab();
      expect(box('out', 'Ann')).toHaveFocus();
      tab(true);
      expect(box('in', 'Cam')).toHaveFocus();
      tab(); type('out', 'Ann', '1600'); tab();
      type('out', 'Cam', '200'); tab();
      // The question his time raised comes before Save.
      const night = screen.getByRole('button', { name: 'Night shift, Cam, ends 02:00 on 08 Dec 2026' });
      expect(night).toHaveFocus();
      tab();
      const save = screen.getByRole('button', { name: 'Save clock times' });
      expect(save).toHaveFocus();
      fireEvent.click(save);
      expect(put).not.toHaveBeenCalled();
      fireEvent.click(night);
      expect(screen.getByText(/Night shift, ends 02:00 on 08 Dec 2026/)).toBeInTheDocument();
      fireEvent.click(save);
      fireEvent.click(await screen.findByRole('button', { name: 'They are right, save' }));
      await waitFor(() => expect(put).toHaveBeenCalledWith('/clock-times/2026-12-07', { people: [
        { recipientId: 'a', clockIn: '07:00', clockOut: '16:00' },
        { recipientId: 'c', clockIn: '07:00', clockOut: '02:00', night: true, long: true },
      ] }));
    });

    it('keeps what isn’t a time in its box, and says so once it is left', async () => {
      await open([at('a', 'Ann')]);
      type('in', 'Ann', '2515');
      expect(screen.queryByText(/isn’t a time/)).not.toBeInTheDocument();
      fireEvent.blur(box('in', 'Ann'));
      expect(screen.getByText(/Time in isn’t a time from 00:00 to 23:59/)).toBeInTheDocument();
      expect(box('in', 'Ann')).toHaveValue('2515');
      expect(box('in', 'Ann')).toHaveAttribute('aria-invalid', 'true');
      fireEvent.click(screen.getByRole('button', { name: 'Save clock times' }));
      expect(put).not.toHaveBeenCalled();
    });

    it('doesn’t ask again about a night shift already saved, until its times change', async () => {
      await open([at('a', 'Ann', { clockIn: '18:00', clockOut: '02:00', night: true, atWorkMinutes: 480 })]);
      expect(screen.getByText(/Night shift, ends 02:00 on 08 Dec 2026/)).toBeInTheDocument();
      type('out', 'Ann', '0200'); fireEvent.blur(box('out', 'Ann'));
      expect(screen.getByRole('button', { name: 'Save clock times' })).toBeDisabled();
      type('out', 'Ann', '0300'); fireEvent.blur(box('out', 'Ann'));
      expect(screen.getByRole('button', { name: /^Night shift, Ann/ })).toBeInTheDocument();
    });
  });

  it('says so when the account is nobody on Recipients', async () => {
    mine = { person: null, startsOn: '2026-12-01', cards: [] };
    show();
    expect(await screen.findByText('No job card for this sign-in')).toBeInTheDocument();
  });

  it('lets the Workshop Manager agree', async () => {
    auth.roles = ['WORKSHOP_MANAGER'];
    waiting = [card({ status: 'SUBMITTED', canFill: false, canDecide: true })];
    show();
    fireEvent.click(await screen.findByRole('tab', { name: 'To approve' }));
    fireEvent.click(await screen.findByRole('button', { name: /I agree/ }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/job-cards/c1/approve', undefined, { idempotencyKey: expect.any(String) }));
  });

  it('lets the Workshop Manager send one back with a reason', async () => {
    auth.roles = ['WORKSHOP_MANAGER'];
    waiting = [card({ status: 'SUBMITTED', canFill: false, canDecide: true })];
    show();
    expect(await screen.findByText('Overbooked 2 h')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'To approve' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Send back' }));
    expect(screen.getByRole('button', { name: 'Send back' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/What should be put right/), { target: { value: 'Hours too high' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send back' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/job-cards/c1/return', { reason: 'Hours too high' }, { idempotencyKey: expect.any(String) }));
  });

  it('holds approval until HR has loaded the clock times', async () => {
    auth.roles = ['WORKSHOP_MANAGER'];
    waiting = [card({ status: 'SUBMITTED', canFill: false, canDecide: true, holdUp: 'HR has not loaded the clock times.' })];
    show();
    fireEvent.click(await screen.findByRole('tab', { name: 'To approve' }));
    expect(await screen.findByRole('button', { name: /I agree/ })).toBeDisabled();
  });

  it('opens on clock times for HR, who types and saves them', async () => {
    auth.roles = ['HR'];
    show();
    expect(await screen.findByLabelText('Upload the clocking file')).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'To approve' })).not.toBeInTheDocument();
    fireEvent.change(await screen.findByLabelText('Time in, Sipho'), { target: { value: '07:00' } });
    expect(screen.getByText('No clock-out: counts as zero')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save clock times' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/clock-times/2026-12-07', { people: [{ recipientId: 'r1', clockIn: '07:00', clockOut: null }] }));
  });

  it('lists every timesheet, approved or not, and narrows to one status or person', async () => {
    auth.roles = ['WORKSHOP_MANAGER'];
    show();
    fireEvent.click(screen.getByRole('tab', { name: 'Timesheets' }));
    const table = await screen.findByRole('table', { name: 'Timesheets' });
    expect(get).toHaveBeenCalledWith('/job-cards/timesheets?from=2026-12-01&to=2026-12-31');
    expect(table).toHaveTextContent('Lerato');
    expect(table).toHaveTextContent('Hours too high');
    // The Director sent Anele's back in the Workshop Manager's place; Thabo decided Lerato's as the Workshop Manager (ADR-090).
    expect(within(table).getByRole('row', { name: /Anele/ })).toHaveTextContent('Mandla (standing in)');
    expect(within(table).getByRole('row', { name: /Lerato/ })).not.toHaveTextContent('standing in');
    expect(table).toHaveTextContent('07:00–18:00');
    expect(table).toHaveTextContent('Sick');
    const pay = screen.getByRole('table', { name: 'Hours for pay' });
    expect(pay).toHaveTextContent('10 h');
    expect(pay).toHaveTextContent('1 day with no clock-out');
    fireEvent.click(screen.getByRole('button', { name: 'More timesheets' }));
    await waitFor(() => expect(get).toHaveBeenCalledWith('/job-cards/timesheets?from=2026-12-01&to=2026-12-31&page=2'));
    await waitFor(() => expect([...screen.getByRole('table', { name: 'Timesheets' }).querySelectorAll('tbody tr')].map((r) => r.children[1]!.textContent)).toEqual(['Thandi']));
    // Another choice starts from the first page; the counts stay those of the whole range.
    fireEvent.click(screen.getByRole('button', { name: 'Sent back (1)' }));
    await waitFor(() => expect(get).toHaveBeenLastCalledWith('/job-cards/timesheets?from=2026-12-01&to=2026-12-31&status=RETURNED'));
    await waitFor(() => expect(screen.getByRole('table', { name: 'Timesheets' })).not.toHaveTextContent('Lerato'));
    fireEvent.click(screen.getByRole('button', { name: 'Closed at zero (0)' }));
    expect(await screen.findByText('No timesheets')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Person'), { target: { value: 'Sipho' } });
    fireEvent.click(await screen.findByRole('button', { name: 'All (1)' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Open Sipho's timesheet/ }));
    fireEvent.click(await screen.findByRole('button', { name: /I agree/ }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/job-cards/c1/approve', undefined, { idempotencyKey: expect.any(String) }));
  });

  it('goes from three months of everyone to a person, the week before, and a card of it', async () => {
    auth.roles = ['SUPERVISOR'];
    show();
    await screen.findByRole('table', { name: 'Job cards for 2026-12-07' });
    fireEvent.click(screen.getByRole('button', { name: 'Last 3 months' }));
    const table = await screen.findByRole('table', { name: 'Job cards, 2026-09-08 to 2026-12-07' });
    expect([...table.querySelectorAll('tbody td')].map((td) => td.textContent)).toEqual(['Sipho Boilermaker', '1', '6 h', '5 h', '−1 h', '3 h']);
    fireEvent.click(screen.getByRole('button', { name: "Open Sipho's week" }));
    expect(await screen.findByRole('table', { name: "Sipho's week" })).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith('/job-cards/workload?from=2026-12-07&to=2026-12-13&recipientId=r1');
    fireEvent.click(screen.getByRole('button', { name: 'Week before' }));
    await waitFor(() => expect(get).toHaveBeenCalledWith('/job-cards/workload?from=2026-11-30&to=2026-12-06&recipientId=r1'));
    fireEvent.click(await screen.findByRole('button', { name: /^Open the job card of/ }));
    expect(await screen.findByRole('dialog', { name: 'Sipho, 30 Nov 2026' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to the week' }));
    expect(await screen.findByRole('dialog', { name: 'Sipho’s week' })).toBeInTheDocument();
    expect(get, 'back on the week it was opened from').toHaveBeenLastCalledWith('/job-cards/workload?from=2026-11-30&to=2026-12-06&recipientId=r1');
  });

  it("a project's manager opens a person's week, and no card from it", async () => {
    mine = { person: null, startsOn: '2026-12-01', cards: [], seesWorkload: true };
    time = false;
    show();
    fireEvent.click(await screen.findByRole('tab', { name: 'Who is busy' }));
    fireEvent.click(await screen.findByRole('button', { name: "Open Sipho's week" }));
    expect(await screen.findByRole('table', { name: "Sipho's week" })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Open the job card/ })).not.toBeInTheDocument();
  });

  it('asks for dates of one\'s own only when the server would take them', async () => {
    auth.roles = ['SUPERVISOR'];
    show();
    await screen.findByRole('table', { name: 'Job cards for 2026-12-07' });
    get.mockClear();
    // Typing the year gives dates far away on the way.
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '0202-12-01' } });
    expect(screen.getByText(/Give dates from the year 2000/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '' } });
    expect(screen.getByText(/Give a date\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-01-01' } });
    expect(screen.getByLabelText('From')).toBeInvalid();
    const refusal = () => screen.queryByText(/Choose at most 184 days/);
    expect(refusal()).toBeInTheDocument();
    expect(get).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-01' } });
    expect(refusal()).not.toBeInTheDocument();
    await waitFor(() => expect(get).toHaveBeenCalledWith('/job-cards/workload?from=2026-12-01&to=2026-12-07'));
    fireEvent.click(screen.getByRole('button', { name: 'Dates after' }));
    await waitFor(() => expect(get).toHaveBeenCalledWith('/job-cards/workload?from=2026-12-08&to=2026-12-14'));
    fireEvent.click(screen.getByRole('button', { name: 'Month' }));
    await waitFor(() => expect(get).toHaveBeenCalledWith('/job-cards/workload?from=2026-12-01&to=2026-12-31'));
  });

  it('leaves Saturday and Sunday out where Settings says so, and says what was on them', async () => {
    const normal = get.getMockImplementation()!;
    get.mockImplementation(async (path: string) => {
      if (!path.startsWith('/job-cards/workload?')) return normal(path);
      const w = workload(path);
      const p = w.people[0]!;
      return { ...w, hidesWeekends: true, hidden: { ...p.totals, plannedMinutes: 240, workedMinutes: 180, unallocatedMinutes: 60 }, people: [{ ...p, periods: [...p.periods, { ...p.periods[0]!, from: '2026-12-12', to: '2026-12-12' }] }] };
    });
    auth.roles = ['SUPERVISOR'];
    show();
    fireEvent.click(screen.getByRole('tab', { name: 'Who is busy' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Week' }));
    const table = await screen.findByRole('table', { name: 'Who is busy, 2026-12-07 to 2026-12-13' });
    expect([...table.querySelectorAll('th')].slice(4).map((th) => th.textContent)).toEqual(['Mon 7 Dec', 'Tue 8 Dec', 'Wed 9 Dec', 'Thu 10 Dec', 'Fri 11 Dec']);
    expect(screen.getByText(/The totals count what was on them: 4 h planned, 3 h worked, 1 h unallocated/)).toBeInTheDocument();
  });

  it('heads a longer range by week, then by month, as the server splits it', async () => {
    const normal = get.getMockImplementation()!;
    let by = 'week';
    get.mockImplementation(async (path: string) => {
      if (!path.startsWith('/job-cards/workload?')) return normal(path);
      const w = workload(path);
      return { ...w, by, people: w.people.map((p) => ({ ...p, periods: [{ ...p.periods[0]!, from: by === 'week' ? '2026-11-30' : '2026-12-01' }] })) };
    });
    auth.roles = ['SUPERVISOR'];
    show();
    fireEvent.click(screen.getByRole('tab', { name: 'Who is busy' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Custom' }));
    const heads = async (name: string) => [...(await screen.findByRole('table', { name })).querySelectorAll('th')].slice(4).map((th) => th.textContent);
    const cells = () => [...screen.getByRole('table').querySelectorAll('tbody td')].slice(4).map((td) => td.textContent);
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-11-18' } });
    expect(await heads('Who is busy, 2026-11-18 to 2026-12-07')).toEqual(['From Wed 18 Nov', 'From Mon 23 Nov', 'From Mon 30 Nov', 'From Mon 7 Dec']);
    expect(cells()).toEqual(['—', '—', '5 h of 6 h3 h unallocated', '—']);
    by = 'month';
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-10-15' } });
    expect(await heads('Who is busy, 2026-10-15 to 2026-12-07')).toEqual(['Oct 2026', 'Nov 2026', 'Dec 2026']);
    expect(cells()).toEqual(['—', '—', '5 h of 6 h3 h unallocated']);
  });

  it("shows the month's overtime, and days without a card, to those who see working days", async () => {
    auth.roles = ['TIMEKEEPER'];
    show();
    expect(screen.getByRole('tab', { name: 'Days without a card' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Timesheets' }));
    expect(await screen.findByRole('table', { name: 'Overtime by person' })).toBeInTheDocument();
  });

  it('shows the Director who is busy, with overtime beside unallocated hours', async () => {
    auth.roles = ['DIRECTOR'];
    show();
    // The Director stands in for HR too (ADR-092).
    expect(await screen.findByRole('tab', { name: 'Clock times' })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Day' }));
    expect(await screen.findByText('Overtime on a day with unallocated hours')).toBeInTheDocument();
    expect(screen.getByText('7 days unallocated')).toBeInTheDocument();
  });

  it('opens for the Director on the week ahead: this one on a Monday', async () => {
    const [day, to] = [{ workedMinutes: 0, varianceMinutes: null, overbookedMinutes: 0, provisional: true, projected: true, status: null }, '2026-12-13'];
    const normal = get.getMockImplementation()!;
    get.mockImplementation(async (path: string) => (path !== `/job-cards/workload?from=2026-12-07&to=${to}` ? normal(path) : {
      ...workload(path), nextPage: null,
      people: [{ recipient: sipho, totals: { ...day, plannedMinutes: 720, unallocatedMinutes: 240 }, unallocatedDays: 0, unallocatedFlag: false, periods: [
        { ...day, from: '2026-12-08', to: '2026-12-08', plannedMinutes: 480, unallocatedMinutes: 0 }, { ...day, from: '2026-12-09', to: '2026-12-09', plannedMinutes: 240, unallocatedMinutes: 240 },
      ] }],
      totals: { ...day, plannedMinutes: 720, unallocatedMinutes: 240, people: 1, settledUnallocatedMinutes: 0, provisionalPeople: 1, projectedMinutes: 720 },
    }));
    auth.roles = ['DIRECTOR'];
    show();
    expect(screen.getByRole('tab', { name: 'Who is busy' })).toHaveAttribute('aria-selected', 'true');
    const row = (await screen.findByRole('table', { name: 'Who is busy, 2026-12-07 to 2026-12-13' })).querySelector('tbody tr')!;
    expect([...row.querySelectorAll('td')].map((td) => td.textContent)).toEqual(['Sipho Boilermaker', '12 h', '0 h', '4 hProvisional', '—', '8 h to come0 h unallocated', '4 h to come4 h unallocated', '—', '—', '—', '—']);
    expect(screen.getByText('Planned, still to come').nextSibling).toHaveTextContent('12 h');
    expect(screen.getByText(/nothing is given out until the morning/)).toBeInTheDocument();
  });

  it('says nothing of overtime while unallocated time is only provisional', async () => {
    settled = 0;
    auth.roles = ['DIRECTOR'];
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Day' }));
    expect(await screen.findByText('Provisional')).toBeInTheDocument();
    expect(screen.queryByText('Overtime on a day with unallocated hours')).not.toBeInTheDocument();
  });
});
