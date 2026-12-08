// Job cards (ADR-073): what each person sees, filling one in, agreeing one,
// and loading clock times. Figures come from the server.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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
  id: 'c1', recipient: sipho, workDate: '2026-12-07', status: 'OPEN', dueAt: '2026-12-08T22:00:00Z', dayMinutes: 480, clock: null, plannedMinutes: 360,
  plannedUnallocatedMinutes: 120, atWorkMinutes: 480, bookedMinutes: 0, unallocatedMinutes: 480, captured: false, submittedAt: null, returnReason: null, holdUp: null, canFill: true, canDecide: false, canReopen: false,
  lines: [{ id: 'l1', stepId: 's1', stepName: 'Cutting', projectNumber: 'AFRI-1', projectName: null, plannedMinutes: 360, workedMinutes: null, outcome: null, leftMinutes: null, reason: null, workedBeforeMinutes: 0, neededMinutes: 360, partDone: null }],
  ...over,
});
let mine: unknown;
let waiting: unknown[];

beforeEach(() => {
  auth.roles = ['VIEWER'];
  mine = { person: sipho, startsOn: '2026-12-01', cards: [card()] };
  waiting = [];
  get.mockReset().mockImplementation(async (path: string) => {
    if (path === '/job-cards/mine') return mine;
    if (path === '/job-cards/waiting') return waiting;
    if (path.startsWith('/clock-times/')) return { workDate: '2026-12-07', people: [{ recipient: sipho, clockIn: null, clockOut: null, atWorkMinutes: null, locked: false }] };
    if (path.startsWith('/job-cards/busy/')) return { workDate: '2026-12-07', people: [{ recipient: sipho, status: 'SUBMITTED', sent: true, plannedMinutes: 360, bookedMinutes: 300, unallocatedMinutes: 180, overtimeMinutes: 60, noClockOut: false, idleDays: 7, idleFlag: true }], totals: { notPlannedMinutes: 120, bookedMinutes: 300, unallocatedMinutes: 180, overtimeMinutes: 60 } };
    if (path !== '/job-cards/day/2026-12-07') throw new Error(`Unexpected GET ${path}`);
    return { workDate: '2026-12-07', startsOn: '2026-12-01', workingDay: true, dayMinutes: 480, cards: [card({ plannedUnallocatedMinutes: -120 })], preview: null, clocksMissing: 1 };
  });
  put.mockReset().mockResolvedValue({});
  post.mockReset().mockResolvedValue({});
});
const show = () => render(<MemoryRouter><ToastProvider><JobCards /></ToastProvider></MemoryRouter>);
const cell = (what: string) => screen.findByLabelText(`${what}, AFRI-1 Cutting`);

describe('Job cards', () => {
  it('shows a worker only their own card', async () => {
    show();
    expect(await screen.findByText('Cutting')).toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
  });

  it('fills unallocated time and the percentage in, and sends what was typed', async () => {
    show();
    fireEvent.change(await cell('Hours worked'), { target: { value: '2' } });
    fireEvent.change(await cell('Is it finished?'), { target: { value: 'MORE_NEEDED' } });
    fireEvent.change(await cell('Hours still needed'), { target: { value: '6' } });
    fireEvent.change(await cell('Reason, if different'), { target: { value: 'Saw broke' } });
    expect(screen.getByText('Unallocated: 6 h.')).toBeInTheDocument();
    expect(screen.getByText('25%', { exact: false })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/job-cards/c1', { send: true, lines: [{ id: 'l1', workedHours: 2, outcome: 'MORE_NEEDED', leftHours: 6, reason: 'Saw broke' }] }, { idempotencyKey: expect.any(String) }));
  });

  it('keeps what was typed when the server refuses it', async () => {
    put.mockRejectedValue({ code: 'VALIDATION_ERROR', message: 'Say why Cutting took longer.' });
    show();
    fireEvent.change(await cell('Hours worked'), { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Say why Cutting took longer.');
    expect(await cell('Hours worked')).toHaveValue('7');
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

  it('opens on clock times for HR, who pastes and saves them', async () => {
    auth.roles = ['HR'];
    show();
    expect(screen.queryByRole('tab', { name: 'To approve' })).not.toBeInTheDocument();
    fireEvent.change(await screen.findByLabelText(/One person to a line/), { target: { value: 'Sipho, 07:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Fill in the times' }));
    expect(screen.getByText('No clock-out: counts as zero')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save clock times' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/clock-times/2026-12-07', { people: [{ recipientId: 'r1', clockIn: '07:00', clockOut: null }] }));
  });

  it('shows the Director who is busy, with overtime beside idle hours', async () => {
    auth.roles = ['DIRECTOR'];
    show();
    expect(screen.queryByRole('tab', { name: 'Clock times' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Who is busy' }));
    expect(await screen.findByText('Overtime on a day with idle hours')).toBeInTheDocument();
    expect(screen.getByText('7 days unallocated')).toBeInTheDocument();
  });
});
