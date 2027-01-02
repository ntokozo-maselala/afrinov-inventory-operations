// The Project board's fixes (Feature 24): a job behind its dates says so and is
// counted late (F24-1), a project on hold says so (F24-3), a plan whose start
// has passed is out of date (F24-4), a project's figures show once (F24-5),
// planned hours show without an allowance (F24-6), and a bad link or a change
// of tab no longer loses or breaks the filters (F24-7).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const { mockGet } = vi.hoisted(() => ({ mockGet: vi.fn() }));
vi.mock('../api/client', () => ({
  api: { get: mockGet },
  FRONTEND_ONLY: false,
  isApiError: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e,
  isSafeServerMessage: () => true,
}));
vi.mock('../auth', () => ({ useAuth: () => ({ user: { id: 'u-tech', roles: ['TECHNICIAN'] } }) }));

const { ProjectBoard } = await import('./ProjectBoard');

const MGR = '0b6c3f0e-1a2b-4c3d-8e4f-5a6b7c8d9e01';
const NOBODY = '0b6c3f0e-1a2b-4c3d-8e4f-5a6b7c8d9eff';
const totals = (over: Record<string, unknown> = {}) => ({
  start: '2026-03-02', baselineEnd: '2026-03-20', forecastEnd: '2026-03-20', progress: 53, daysLate: 0, daysPastDue: null,
  currentStep: { id: 's2', name: 'Fabricate' }, lateStep: null, ...over,
});
const row = (over: Record<string, unknown>) => ({
  scheduleId: 'sch', name: 'Main', status: 'ACTIVE', projectNumber: 'SAMPLE-1', projectName: null, projectStatus: 'ACTIVE',
  manager: { id: MGR, name: 'Thandi M' }, dueDate: null, steps: 3, stepsDone: 1, totals: totals(), behind: null, ...over,
});
let BOARD: unknown[] = [];
let overview: unknown[] = [];

function Where() { const l = useLocation(); return <output data-testid="where">{l.search}</output>; }
function renderAt(path: string) {
  render(<MemoryRouter initialEntries={[path]}><Routes><Route path="/projects/board" element={<><ProjectBoard /><Where /></>} /></Routes></MemoryRouter>);
}
const rows = async () => within(await screen.findByRole('table', { name: 'Open jobs' })).getAllByRole('row').slice(1);

beforeEach(() => {
  BOARD = [];
  overview = [];
  mockGet.mockReset().mockImplementation(async (path: string) => {
    if (path.startsWith('/project-board')) return BOARD;
    if (path === '/project-control/overview') return overview;
    return [];
  });
});

describe('Project board findings', () => {
  it('says a job is behind when a step has run past its day, and counts it late (F24-1)', async () => {
    BOARD = [row({ projectNumber: 'SAMPLE-840', behind: { step: { id: 's2', name: 'Fabricate' }, end: '2026-03-13', days: 4 } })];
    renderAt('/projects/board');
    const [r] = await rows();
    expect(within(r!).getByText('4 working days late')).toBeInTheDocument();
    expect(within(r!).getByText('Fabricate was due to end 13 Mar 2026')).toBeInTheDocument();
    expect(within(r!).queryByText('On plan')).not.toBeInTheDocument();
    expect(screen.getByText('1 open · 1 late · 0 past the due date')).toBeInTheDocument();
  });

  it('says when the project is on hold (F24-3)', async () => {
    BOARD = [row({ projectStatus: 'ON_HOLD' })];
    renderAt('/projects/board');
    const [r] = await rows();
    expect(within(r!).getByText('Project on hold')).toBeInTheDocument();
  });

  it('calls a plan out of date once its planned start has gone by, and not before (F24-4)', async () => {
    BOARD = [
      row({ scheduleId: 'a', projectNumber: 'SAMPLE-842', status: 'PLANNING', totals: totals({ start: '2026-01-05', daysLate: null }) }),
      row({ scheduleId: 'b', projectNumber: 'SAMPLE-850', status: 'PLANNING', totals: totals({ start: '2099-01-05', daysLate: null }) }),
    ];
    renderAt('/projects/board');
    const [stale, later] = await rows();
    expect(within(stale!).getByText('Plan out of date')).toBeInTheDocument();
    expect(within(stale!).getByText('Planned to start 05 Jan 2026')).toBeInTheDocument();
    expect(within(later!).getByText('Being planned')).toBeInTheDocument();
  });

  it("shows a project's hours and cost once, on its first schedule, and points the others to it (F24-5)", async () => {
    BOARD = [
      row({ scheduleId: 'g', name: 'Guards', projectNumber: 'SAMPLE-840' }),
      row({ scheduleId: 's', name: 'Spares', projectNumber: 'SAMPLE-840', status: 'PLANNING', totals: totals({ start: '2099-02-01', daysLate: null }) }),
    ];
    overview = [{ projectNumber: 'SAMPLE-840', hours: { allowed: '0', planned: '64.00', booked: '0', forecast: '64.00' }, budgetCost: null, forecastCost: '51200.00', variance: null }];
    renderAt('/projects/board');
    const [guards, spares] = await rows();
    await within(guards!).findByText(/51/);
    expect(within(spares!).getAllByText('With Guards')).toHaveLength(2);
    expect(within(spares!).queryByText(/51/)).not.toBeInTheDocument();
  });

  it('shows the hours planned where none are allowed, and says when nothing is planned (F24-6)', async () => {
    BOARD = [row({ scheduleId: 'a', projectNumber: 'SAMPLE-840' }), row({ scheduleId: 'b', projectNumber: 'SAMPLE-843' })];
    // The forecast holds booked and waiting time too: the plan is what shows, never the forecast.
    overview = [
      { projectNumber: 'SAMPLE-840', hours: { allowed: '0', planned: '64.00', booked: '10.00', forecast: '80.00' }, budgetCost: null, forecastCost: '51200.00', variance: null },
      { projectNumber: 'SAMPLE-843', hours: { allowed: '0', planned: '0', booked: '0', forecast: '0' }, budgetCost: null, forecastCost: '0.00', variance: null },
    ];
    renderAt('/projects/board');
    const [planned, empty] = await rows();
    expect(await within(planned!).findByText('64 h planned, none allowed')).toBeInTheDocument();
    expect(within(planned!).queryByText(/80 h/)).not.toBeInTheDocument();
    expect(within(empty!).getAllByText('nothing planned')).toHaveLength(2);
    expect(within(empty!).queryByText(/R\s?0/)).not.toBeInTheDocument();
  });

  it('ignores a manager in the link that is no one’s id, saying so, rather than failing (F24-7)', async () => {
    BOARD = [row({})];
    renderAt('/projects/board?manager=not-a-uuid');
    expect(await screen.findByText(/This link’s manager isn’t one the board knows/)).toBeInTheDocument();
    await rows();
    expect(mockGet).not.toHaveBeenCalledWith(expect.stringContaining('not-a-uuid'));
    expect(screen.getByLabelText('Manager')).toHaveValue('');
  });

  it('names a manager in the link who has no open jobs, rather than showing All managers (F24-7)', async () => {
    BOARD = [row({})];
    renderAt(`/projects/board?manager=${NOBODY}`);
    const picker = await screen.findByLabelText('Manager');
    await within(picker).findByRole('option', { name: 'Someone with no open jobs' });
    expect(picker).toHaveValue(NOBODY);
  });

  it('keeps the filters when moving between the tabs (F24-7)', async () => {
    BOARD = [row({})];
    renderAt(`/projects/board?manager=${MGR}&assigned=me`);
    await rows();
    fireEvent.click(screen.getByRole('tab', { name: 'My steps' }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toContain('view=mine'));
    fireEvent.click(screen.getByRole('tab', { name: 'Open jobs' }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).not.toContain('view='));
    expect(screen.getByTestId('where').textContent).toContain(`manager=${MGR}`);
    expect(screen.getByTestId('where').textContent).toContain('assigned=me');
  });
});
