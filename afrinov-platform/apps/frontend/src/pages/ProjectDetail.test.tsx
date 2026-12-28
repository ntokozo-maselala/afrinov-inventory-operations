// A project's page and its schedules (Project Tracking Roadmap, Phase 2): what
// anyone sees, what only the project's manager and Admin can do, and that each
// change goes to the server as it expects.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const { mockGet, mockPost, mockPatch, mockDel, mockPut, auth } = vi.hoisted(() => ({
  mockGet: vi.fn(), mockPost: vi.fn(), mockPatch: vi.fn(), mockDel: vi.fn(), mockPut: vi.fn(),
  auth: { user: { id: 'u-mgr', roles: ['VIEWER'] as string[] } },
}));
vi.mock('../api/client', () => ({
  api: { get: mockGet, post: mockPost, patch: mockPatch, del: mockDel, put: mockPut },
  FRONTEND_ONLY: false,
  isApiError: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e,
  isSafeServerMessage: () => true,
}));
vi.mock('../auth', () => ({ useAuth: () => ({ user: auth.user }) }));
vi.mock('../config/features', () => ({ PROCUREMENT_ENABLED: true }));

const { ProjectDetail } = await import('./ProjectDetail');
const { ToastProvider } = await import('../components/Toast');

const PROJECT = { projectNumber: 'AFRI-1086', name: 'Bellows and dampers', status: 'ACTIVE', managerId: 'u-mgr', manager: { id: 'u-mgr', name: 'Thandi M' }, client: 'Precept', active: true };

const step = (id: string, position: number, name: string, start: string | null, end: string | null, over: Record<string, unknown> = {}) => ({
  id, position, name, baselineStart: start, baselineEnd: end, forecastStart: null, forecastEnd: null,
  actualStart: null, actualEnd: null, progress: 0, done: false, assignee: null, notes: null, ...over,
});
const totals = (over: Record<string, unknown> = {}) => ({
  start: '2026-03-02', baselineEnd: '2026-03-20', forecastEnd: '2026-03-20', progress: 0, daysLate: 0, daysPastDue: null, currentStep: null, lateStep: null, ...over,
});
const active = (id = 'sch-1') => ({
  id, projectNumber: 'AFRI-1086', name: 'Main', status: 'ACTIVE', dueDate: '2026-03-23', alsoCovers: [], createdAt: '', updatedAt: '',
  steps: [
    step('s1', 1, 'Engineering', '2026-03-02', '2026-03-06', { forecastStart: '2026-03-02', forecastEnd: '2026-03-06' }),
    step('s2', 2, 'Manufacturing', '2026-03-09', '2026-03-13', { forecastStart: '2026-03-09', forecastEnd: '2026-03-13' }),
    step('s3', 3, 'FAT', '2026-03-16', '2026-03-20', { forecastStart: '2026-03-16', forecastEnd: '2026-03-20' }),
  ],
  totals: totals(),
});
const planning = (steps = [step('p1', 1, 'Kick-off', '2026-04-01', '2026-04-01'), step('p2', 2, 'Engineering', null, null)]) => ({
  id: 'sch-2', projectNumber: 'AFRI-1086', name: 'Frame modification', status: 'PLANNING', dueDate: null, alsoCovers: ['AFRI-1087'], createdAt: '', updatedAt: '',
  steps, totals: totals({ forecastEnd: null, daysLate: null }),
});

let scheduleList: unknown[] = [];
let jobCardsFrom = '';

/** GET /projects/:n/control as the server cuts it for someone who may not see rand (ADR-060). */
const CONTROL = {
  project: { projectNumber: 'AFRI-1086', name: 'Bellows and dampers', client: 'Precept', status: 'ACTIVE', manager: { id: 'u-mgr', name: 'Thandi M' }, closed: false },
  asOf: '2026-12-02T08:00:00.000Z',
  schedule: { openSchedules: 1, progress: 60, forecastEnd: '2026-03-20', daysLate: 4, daysPastDue: null },
  schedules: [{ id: 'sch-1', name: 'Main', status: 'ACTIVE', dueDate: '2026-03-23', atRisk: null, totals: { progress: 60, daysLate: 4 } }],
  budget: { salesRfq: { id: 'q1', number: 'AFRI-02A-1086-02-01', quoteReference: 'AFRI-02A-1086-04-1' }, clientOrderRef: 'PO 77', acceptedAt: '2026-11-20T08:00:00.000Z', acceptedBy: { name: 'Sales person' }, labour: [] },
  hours: {
    allowed: '96.00', planned: '102.00', booked: '40.00', pending: '0.00', forecast: '102.00',
    byTrade: [{ labourRateId: 'ga', role: 'General Assistants', allowed: '96.00', planned: '102.00', booked: '40.00', pending: '0.00', forecast: '102.00', remaining: '56.00', overAllowance: true, allowanceUsed: false }],
  },
  steps: [{ stepId: 's2', scheduleId: 'sch-1', scheduleName: 'Main', name: 'Manufacturing', done: false, planned: '102.00', booked: '40.00', pending: '0.00', forecast: '102.00',
    crewCount: 1, crew: [{ recipientId: 'r-1', name: 'Sipho', onCrew: true, trade: 'General Assistants', planned: '102.00', booked: '40.00', pending: '0.00', forecast: '102.00', left: '62.00' }] }],
  spend: null,
  margin: null,
  materials: { items: [], byRecipient: [] },
  quality: null,
  signals: [{ kind: 'OVER_ALLOWANCE', severity: 'warning', text: 'General Assistants is forecast at 102.00 h against 96.00 h allowed.' }],
  gaps: ['Other costs are shown at budget: supplier invoices are not recorded.'],
};
let control: Record<string, unknown> = CONTROL;

function renderPage() {
  render(
    <MemoryRouter initialEntries={['/projects/AFRI-1086']}>
      <ToastProvider><Routes><Route path="/projects/:projectNumber" element={<ProjectDetail />} /></Routes></ToastProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  auth.user = { id: 'u-mgr', roles: ['VIEWER'] };
  scheduleList = [active()];
  jobCardsFrom = '2026-01-01';
  mockGet.mockReset().mockImplementation(async (path: string) => {
    if (path === '/projects/AFRI-1086') return PROJECT;
    if (path === '/projects/AFRI-1086/schedules') return { schedules: scheduleList, totals: { openSchedules: scheduleList.length, progress: 0, forecastEnd: '2026-03-20', daysLate: 0, daysPastDue: null } };
    if (path === '/project-step-templates') return [{ name: 'Workshop job', steps: ['Kick-off', 'Engineering'] }, { name: 'Buy and deliver', steps: ['Procurement', 'Delivery'] }];
    if (path === '/projects/AFRI-1086/assignees') return [{ id: 'u-tech', name: 'Sizwe K' }];
    if (path === '/settings/projects.jobCardsFrom') return { value: jobCardsFrom };
    if (path === '/settings/projects.closedDays') return { value: '' };
    if (path.startsWith('/projects/AFRI-1086/control')) return control;
    if (path === '/projects/AFRI-1086/crew-candidates') return [{ id: 'r-1', name: 'Sipho', type: 'WORKER', trade: { id: 'ga', role: 'General Assistants' } }, { id: 'r-2', name: 'Lerato', type: 'WORKER', trade: null }];
    return [];
  });
  mockPost.mockReset().mockResolvedValue(active());
  mockPatch.mockReset().mockResolvedValue(active());
  mockDel.mockReset().mockResolvedValue(active());
  mockPut.mockReset().mockResolvedValue(active());
  control = CONTROL;
});

describe('ProjectDetail', () => {
  it('reworks a finished step, pointing at what is missing', async () => {
    scheduleList = [{ ...active(), steps: [{ ...active().steps[0]!, done: true, progress: 100 }] }];
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Rework Engineering' }));
    const dialog = within(await screen.findByRole('dialog'));
    const go = () => fireEvent.click(dialog.getByRole('button', { name: 'Open for rework' }));
    go();
    expect(dialog.getByLabelText(/Who does it/)).toBeInvalid();
    await dialog.findByRole('option', { name: /Sipho/ });
    fireEvent.change(dialog.getByLabelText(/Who does it/), { target: { value: 'r-1' } });
    fireEvent.change(dialog.getByLabelText(/Hours needed/), { target: { value: '1000' } });
    go();
    expect(dialog.getByLabelText(/Hours needed/)).toBeInvalid();
    fireEvent.change(dialog.getByLabelText(/Hours needed/), { target: { value: '4' } });
    fireEvent.change(dialog.getByLabelText(/Why/), { target: { value: 'Weld failed' } });
    go();
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/project-steps/s1/rework', { recipientId: 'r-1', hours: 4, reason: 'Weld failed' }, { idempotencyKey: expect.any(String) }));
  });

  it('offers no rework while job cards are off', async () => {
    jobCardsFrom = '';
    scheduleList = [{ ...active(), steps: [{ ...active().steps[0]!, done: true, progress: 100 }] }];
    renderPage();
    expect(await screen.findByRole('button', { name: 'Crew for Engineering' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Rework Engineering' })).not.toBeInTheDocument();
  });

  it('shows the schedule, its steps and how it stands, to anyone', async () => {
    auth.user = { id: 'u-other', roles: ['TECHNICIAN'] };
    renderPage();
    const card = await screen.findByRole('region', { name: 'Schedule Main' });
    expect(within(card).getByText('Under way')).toBeInTheDocument();
    expect(within(card).getByText(/finish 20 Mar 2026/)).toBeInTheDocument();
    expect(within(card).getByText('On plan')).toBeInTheDocument();
    // Two header rows (Plan and Actual over their columns), then a row per step.
    expect(within(card).getAllByRole('row')).toHaveLength(5);
    // Not the project's manager: nothing to change, and who can.
    expect(within(card).queryByRole('button', { name: 'Re-plan' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Update Engineering/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Only Thandi M, the project's manager, someone standing in for them or an administrator/)).toBeInTheDocument();
    expect(mockGet).not.toHaveBeenCalledWith('/projects/AFRI-1086/assignees');
  });

  // As the workbook: the plan (grey columns) beside the actual (blue ones), and the variance, late as negative.
  it('shows each step’s plan beside its actual, with what is not final yet in light italics, and the variance', async () => {
    const s = active();
    s.steps = [
      // Finished two working days after its planned end.
      step('s1', 1, 'Engineering', '2026-03-02', '2026-03-06', { actualStart: '2026-03-02', actualEnd: '2026-03-10', progress: 100, done: true }),
      // Begun, and now due to finish on the 17th, two working days after the 13th.
      step('s2', 2, 'Manufacturing', '2026-03-09', '2026-03-13', { actualStart: '2026-03-11', forecastStart: '2026-03-11', forecastEnd: '2026-03-17', progress: 40 }),
      step('s3', 3, 'FAT', '2026-03-16', '2026-03-20', { forecastStart: '2026-03-16', forecastEnd: '2026-03-20' }),
    ];
    scheduleList = [s, planning()];
    renderPage();
    const table = within(await screen.findByRole('table', { name: 'Steps of Main' }));
    expect(table.getByRole('columnheader', { name: 'Plan' })).toBeInTheDocument();
    expect(table.getByRole('columnheader', { name: 'Actual' })).toBeInTheDocument();
    expect(table.getByRole('columnheader', { name: 'Variance' })).toBeInTheDocument();
    const [engineering, manufacturing, fat] = table.getAllByRole('row').slice(2);

    const finished = within(engineering!);
    expect(finished.getByText('10 Mar 2026')).not.toHaveClass('italic');
    expect(finished.getByLabelText('Variance -2 working days, late')).toHaveClass('bg-danger-100');

    const begun = within(manufacturing!);
    expect(begun.getByText('11 Mar 2026')).not.toHaveClass('italic');
    expect(begun.getByText('17 Mar 2026')).toHaveClass('italic');
    expect(begun.getByLabelText('Variance -2 working days, late')).toBeInTheDocument();

    const notBegun = within(fat!);
    expect(notBegun.getAllByText('16 Mar 2026')[1]).toHaveClass('italic');
    expect(notBegun.getByLabelText('Variance 0 working days')).toHaveClass('bg-success-100');
    expect(screen.getByText(/are not final: the step hasn’t begun or finished yet/)).toBeInTheDocument();

    // Still being planned: only the plan, with nothing to track against it yet.
    const planned = within(screen.getByRole('table', { name: 'Steps of Frame modification' }));
    expect(planned.getByRole('columnheader', { name: 'Plan' })).toBeInTheDocument();
    expect(planned.queryByRole('columnheader', { name: 'Actual' })).not.toBeInTheDocument();
    expect(planned.queryByRole('columnheader', { name: 'Variance' })).not.toBeInTheDocument();
  });

  it('lets the manager start a schedule only once every step is planned', async () => {
    scheduleList = [planning()];
    renderPage();
    const card = await screen.findByRole('region', { name: 'Schedule Frame modification' });
    expect(within(card).getByText('also covers AFRI-1087', { exact: false })).toBeInTheDocument();
    expect(within(card).getByText('1 step still needs its planned start and end.')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Start' })).toBeDisabled();
  });

  it('starts a planned schedule after saying the plan is then locked', async () => {
    scheduleList = [planning([step('p1', 1, 'Kick-off', '2026-04-01', '2026-04-01')])];
    renderPage();
    const card = await screen.findByRole('region', { name: 'Schedule Frame modification' });
    fireEvent.click(within(card).getByRole('button', { name: 'Start' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/The plan is locked from now on/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalledWith('/project-schedules/sch-2', { status: 'ACTIVE' }));
  });

  it('finishes a step late and moves the later steps when asked, retry-safe', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Update Engineering' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByLabelText('This step is finished'));
    expect(within(dialog).getByLabelText('Actual start')).toHaveValue('2026-03-02');
    fireEvent.change(within(dialog).getByLabelText('Actual end'), { target: { value: '2026-03-10' } });
    // Two working days after it was expected to end, with two unfinished steps after it.
    const move = within(dialog).getByLabelText(/Move the 2 unfinished steps after this one 2 working days later/);
    expect(move).not.toBeChecked();
    fireEvent.click(move);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save step' }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalledWith(
      '/project-steps/s1',
      expect.objectContaining({ progress: 100, actualStart: '2026-03-02', actualEnd: '2026-03-10', shiftLaterBy: 2 }),
      { idempotencyKey: expect.any(String) },
    ));
  });

  it('re-plans only the steps changed, and only with a reason', async () => {
    renderPage();
    const card = await screen.findByRole('region', { name: 'Schedule Main' });
    fireEvent.click(within(card).getByRole('button', { name: 'Re-plan' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Planned end of FAT'), { target: { value: '2026-03-24' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Re-plan 1 step' }));
    expect(await within(dialog).findByText('Say why the plan is changing.')).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText(/Why is the plan changing/), { target: { value: 'Client moved the FAT' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Re-plan 1 step' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/project-schedules/sch-1/replan', {
      reason: 'Client moved the FAT', steps: [{ id: 's3', baselineStart: '2026-03-16', baselineEnd: '2026-03-24' }],
    }));
  });

  it('adds a schedule from a template, retry-safe', async () => {
    auth.user = { id: 'u-admin', roles: ['ADMIN'] };
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Add schedule' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByLabelText('Start from')).toHaveValue('Workshop job'));
    fireEvent.change(within(dialog).getByLabelText('Start from'), { target: { value: 'Buy and deliver' } });
    fireEvent.change(within(dialog).getByLabelText(/Also covers/), { target: { value: 'AFRI-1087, AFRI-1088' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add schedule' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith(
      '/projects/AFRI-1086/schedules',
      { name: 'Main', dueDate: null, alsoCovers: ['AFRI-1087', 'AFRI-1088'], template: 'Buy and deliver' },
      { idempotencyKey: expect.any(String) },
    ));
  });

  it('switches a schedule between its steps and its chart, for anyone', async () => {
    auth.user = { id: 'u-other', roles: ['TECHNICIAN'] };
    renderPage();
    const card = await screen.findByRole('region', { name: 'Schedule Main' });
    expect(within(card).getByRole('table', { name: 'Steps of Main' })).toBeInTheDocument();
    fireEvent.click(within(card).getByRole('button', { name: 'Chart' }));
    expect(within(card).getByRole('button', { name: 'Chart' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(card).queryByRole('table')).not.toBeInTheDocument();
    expect(within(card).getByRole('img', { name: 'FAT: planned 16 Mar 2026 – 20 Mar 2026' })).toBeInTheDocument();
    expect(mockGet).toHaveBeenCalledWith('/settings/projects.closedDays');
  });

  it("shows the Procurement step its orders, and offers to mark it done once everything has arrived", async () => {
    const withProcurement = active();
    withProcurement.steps[1] = step('s2', 2, 'Procurement', '2026-03-09', '2026-03-13', { forecastStart: '2026-03-09', forecastEnd: '2026-03-13' });
    scheduleList = [withProcurement];
    const base = mockGet.getMockImplementation()!;
    mockGet.mockImplementation(async (path: string) => (path === '/projects/AFRI-1086/procurement?scheduleId=sch-1'
      ? {
        projects: ['AFRI-1086'],
        orders: [{ id: 'po-1', number: 'AFRI-0101', status: 'RECEIVED', projectNumber: 'AFRI-1086', supplierName: 'Steel Co', lines: 2, linesOwed: 0, expectedDelivery: '2026-03-06', lastReceivedOn: '2026-03-11', overdue: false, closedShort: false }],
        summary: { orders: 1, owing: 0, overdue: 0, notPlaced: 0, allReceived: true, closedShort: 0, lastReceivedOn: '2026-03-11', latestExpected: null },
      }
      : base(path)));
    renderPage();
    expect(await screen.findByText('All delivered, last 11 Mar 2026')).toBeInTheDocument();
    // No Orders link on the step: the project's own Orders button lists them.
    expect(within(screen.getByRole('region', { name: 'Schedule Main' })).queryByRole('button', { name: 'Orders' })).not.toBeInTheDocument();

    // Offered, not done: it opens the step finished on the last delivery, to be saved.
    fireEvent.click(screen.getByRole('button', { name: 'Mark this step done' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('This step is finished')).toBeChecked();
    expect(within(dialog).getByLabelText('Actual end')).toHaveValue('2026-03-11');
    expect(within(dialog).getByLabelText('Actual start')).toHaveValue('2026-03-09');
    expect(mockPatch).not.toHaveBeenCalled();
  });

  it('marks the Procurement step done no later than it started, when the orders came in before its planned start', async () => {
    const withProcurement = active();
    withProcurement.steps[1] = step('s2', 2, 'Procurement', '2026-03-09', '2026-03-13', { forecastStart: '2026-03-09', forecastEnd: '2026-03-13' });
    scheduleList = [withProcurement];
    const base = mockGet.getMockImplementation()!;
    mockGet.mockImplementation(async (path: string) => (path.endsWith('/procurement?scheduleId=sch-1')
      ? { projects: ['AFRI-1086'], orders: [], summary: { orders: 1, owing: 0, overdue: 0, notPlaced: 0, allReceived: true, closedShort: 0, lastReceivedOn: '2026-03-05', latestExpected: null } }
      : base(path)));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Mark this step done' }));
    const dialog = await screen.findByRole('dialog');
    // Planned to start the 9th, but everything arrived the 5th: it started by then.
    expect(within(dialog).getByLabelText('Actual start')).toHaveValue('2026-03-05');
    expect(within(dialog).getByLabelText('Actual end')).toHaveValue('2026-03-05');
  });

  it("doesn't ask a done schedule's Procurement step for today's orders", async () => {
    const done = { ...active(), status: 'DONE' };
    done.steps = done.steps.map((s) => ({ ...s, progress: 100, done: true }));
    done.steps[1] = { ...done.steps[1]!, name: 'Procurement' };
    scheduleList = [done];
    renderPage();
    await screen.findByRole('region', { name: 'Schedule Main' });
    expect(mockGet).not.toHaveBeenCalledWith(expect.stringContaining('/procurement'));
  });

  it("doesn't ask for the Procurement step's orders for someone who may not see them", async () => {
    auth.user = { id: 'u-other', roles: ['TECHNICIAN'] };
    const withProcurement = active();
    withProcurement.steps[1] = step('s2', 2, 'Procurement', '2026-03-09', '2026-03-13');
    scheduleList = [withProcurement];
    renderPage();
    await screen.findByRole('region', { name: 'Schedule Main' });
    expect(mockGet).not.toHaveBeenCalledWith(expect.stringContaining('/procurement'));
  });

  it('asks to tick finished rather than quietly saving 100% as 99%', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Update Engineering' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Progress/), { target: { value: '100' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save step' }));
    expect(await within(dialog).findByText(/To set 100%, tick/)).toBeInTheDocument();
    expect(mockPatch).not.toHaveBeenCalled();
  });

  it('never offers Next month on a cancelled schedule', async () => {
    const cancelled = { ...planning(), id: 'sch-9', name: 'Called off', status: 'CANCELLED' };
    scheduleList = [active(), cancelled];
    renderPage();
    const off = await screen.findByRole('region', { name: 'Schedule Called off' });
    expect(within(off).queryByRole('button', { name: 'Next month' })).not.toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Schedule Main' })).getByRole('button', { name: 'Next month' })).toBeInTheDocument();
  });

  it('offers only Cancel on the schedules of a closed project', async () => {
    const base = mockGet.getMockImplementation()!;
    mockGet.mockImplementation(async (path: string) => (path === '/projects/AFRI-1086' ? { ...PROJECT, status: 'COMPLETED' } : base(path)));
    renderPage();
    const card = await screen.findByRole('region', { name: 'Schedule Main' });
    expect(within(card).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    for (const name of ['Re-plan', 'Add step', 'Edit', 'Next month']) expect(within(card).queryByRole('button', { name })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Update Engineering/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add schedule' })).not.toBeInTheDocument();
  });

  it('asks why a step is removed from a schedule under way', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove FAT' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove step' }));
    expect(await within(dialog).findByText(/Say why the step is being removed/)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/Why is it being removed/), { target: { value: 'Not needed' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove step' }));
    await waitFor(() => expect(mockDel).toHaveBeenCalledWith('/project-steps/s3?reason=Not%20needed'));
  });

  // Project Control (ADR-060).
  it('shows hours against the allowance and what needs attention, and no rand to someone who may not see it', async () => {
    auth.user = { id: 'u-other', roles: ['TECHNICIAN'] };
    renderPage();
    const panel = await screen.findByRole('region', { name: 'Project control' });
    const trades = await within(panel).findByRole('table', { name: 'Hours by trade' });
    expect(within(trades).getByText('General Assistants')).toBeInTheDocument();
    expect(within(trades).getByText('Over allowance')).toBeInTheDocument();
    expect(within(panel).getByText(/forecast at 102.00 h against 96.00 h allowed/)).toBeInTheDocument();
    expect(within(panel).queryByRole('table', { name: 'Budget against spend' })).not.toBeInTheDocument();
    expect(within(panel).getByText(/Other costs are shown at budget/)).toBeInTheDocument();
  });

  it('shows the project\'s manager the spend against the budget', async () => {
    control = {
      ...CONTROL,
      spend: {
        budget: { labourCost: '100000.00', materialCost: '120000.00', otherCost: '20000.00', deliveryCost: '1500.00', cost: '241500.00' },
        labour: { booked: '30000.00', pending: '0.00', forecast: '101870.00' },
        material: { received: '90000.00', committed: '30000.00', spent: '120000.00', notPlaced: [{ id: 'po', number: 'AFRI-0999', status: 'DRAFT', supplier: 'Steel', value: '5000.00' }], notPlacedValue: '5000.00', unpricedLines: 0, unconvertedLines: 0 },
        other: { atBudget: '21500.00', tracked: false },
        forecastCost: '243370.00',
        variance: '1870.00',
      },
    };
    renderPage();
    const spend = await screen.findByRole('table', { name: 'Budget against spend' });
    expect(within(spend).getByText('Not tracked')).toBeInTheDocument();
    expect(screen.getByText(/AFRI-0999 \(draft/)).toBeInTheDocument();
    expect(screen.getByText(/over budget by/)).toBeInTheDocument();
  });

  it("lets the project's manager set a step's crew with planned hours, retry-safe", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Crew for Engineering' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add a person' }));
    const person = within(dialog).getByLabelText('Person');
    await waitFor(() => expect(within(person).getByRole('option', { name: /Sipho · General Assistants/ })).toBeInTheDocument());
    // Someone with no trade can't be chosen: their hours couldn't be priced.
    expect(within(person).getByRole('option', { name: /Lerato · no trade yet/ })).toBeDisabled();
    fireEvent.change(person, { target: { value: 'r-1' } });
    fireEvent.change(within(dialog).getByLabelText('Planned hours for Sipho'), { target: { value: '12.5' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save crew' }));
    await waitFor(() => expect(mockPut).toHaveBeenCalledWith('/project-steps/s1/crew', { crew: [{ recipientId: 'r-1', plannedHours: 12.5 }] }, { idempotencyKey: expect.any(String) }));
  });

  it('says how many people are on a step to someone who may not see their names', async () => {
    auth.user = { id: 'u-other', roles: ['TECHNICIAN'] };
    scheduleList = [{ ...active(), steps: [{ ...active().steps[0]!, crew: [], crewCount: 3, plannedHours: '24.00' }] }];
    renderPage();
    expect((await screen.findAllByLabelText(/^Crew of /))[0]).toHaveTextContent('3 people · 24 h planned');
  });

  it('gives out weekend work to the crew, on a closed day only, retry-safe', async () => {
    const crew = [{ recipientId: 'r-1', name: 'Sipho', active: true, trade: { id: 'ga', role: 'General Assistants' }, plannedHours: '20.00' }];
    scheduleList = [{ ...active(), steps: [{ ...active().steps[0]!, crew }] }];
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Weekend work for Engineering' }));
    const dialog = await screen.findByRole('dialog');
    const give = () => fireEvent.click(within(dialog).getByRole('button', { name: 'Give out the work' }));
    expect(new Date(within(dialog).getByLabelText<HTMLInputElement>(/^Day/).value).getUTCDay() % 6).toBe(0);
    fireEvent.change(within(dialog).getByLabelText(/^Day/), { target: { value: '2030-01-07' } });
    fireEvent.change(within(dialog).getByLabelText('Hours for Sipho'), { target: { value: '5' } });
    give();
    expect(await within(dialog).findByText(/is a working day/)).toBeInTheDocument();
    expect(mockPut).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText(/^Day/), { target: { value: '2030-01-05' } });
    fireEvent.change(within(dialog).getByLabelText('Hours for Sipho'), { target: { value: '4.5' } });
    give();
    await waitFor(() => expect(mockPut).toHaveBeenCalledWith('/project-steps/s1/day-off-work', { workDate: '2030-01-05', people: [{ recipientId: 'r-1', hours: 4.5 }] }, { idempotencyKey: expect.any(String) }));
  });

  it('marks a schedule at risk only with the reason', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Mark at risk' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark at risk' }));
    expect(await within(dialog).findByText(/Say what puts the job at risk/)).toBeInTheDocument();
    expect(mockPut).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText(/Why/), { target: { value: 'Cylinders late' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark at risk' }));
    await waitFor(() => expect(mockPut).toHaveBeenCalledWith('/project-schedules/sch-1/at-risk', { reason: 'Cylinders late' }));
  });
});
