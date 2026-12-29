// ADR-049: each project's Quality Control Plan. The Quality Engineer drafts
// it from the template, edits stage 3 and revises it; the Workshop Manager
// approves it (ADR-055); the plan in force is signed in the system (ADR-061) or
// by hand, its scan uploaded (ADR-085); the workshop, management and the
// project's manager read it.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const { mockGet, mockPost, mockPatch, mockPut, mockDel, mockDownloadFrom, mockUploadPlan, mockFetchFrom, auth } = vi.hoisted(() => ({
  mockGet: vi.fn(), mockPost: vi.fn(), mockPatch: vi.fn(), mockPut: vi.fn(), mockDel: vi.fn(), mockDownloadFrom: vi.fn(), mockUploadPlan: vi.fn(), mockFetchFrom: vi.fn(),
  auth: { id: 'u-qe', roles: ['QUALITY_ENGINEER'] as string[] },
}));
vi.mock('../api/client', () => ({
  api: { get: mockGet, post: mockPost, patch: mockPatch, put: mockPut, del: mockDel },
  isApiError: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e,
}));
vi.mock('../auth', () => ({ useAuth: () => ({ user: { id: auth.id, roles: auth.roles } }) }));
vi.mock('../api/qualityFile', async (original) => ({ ...(await original<typeof import('../api/qualityFile')>()), downloadFrom: mockDownloadFrom, uploadPlanSignedCopy: mockUploadPlan, fetchFrom: mockFetchFrom }));

const { QualityPlans, ProjectQuality, QualityWaiting } = await import('./Quality');
const { ToastProvider } = await import('../components/Toast');
const { canSeeQualityPlan, canApproveQualityPlan, silentSteps } = await import('../lib/quality');

const step = (id: string, number: string, description: string, a: string | null, b: string | null, extra: Record<string, unknown> = {}) => ({
  id, number, description, verificationDocument: null, dataBook: false, workshopCheck: a, qualityCheck: b, clientCheck: null, remarks: null, ...extra,
});
const plan = (extra: Record<string, unknown> = {}) => ({
  id: 'qp-0', number: 'AFRI-02A-1404-06-05-02', qcpNo: 'AFRI-001', projectNumber: 'AFRI-1404', projectName: 'Hot air manifold', client: 'Northam Platinum',
  revision: 0, status: 'DRAFT', clientOrderNumber: '4500606170', item: 'Hot Air Distribution Outlet Manifold', quantity: '90',
  drawingNumber: 'AFRI-05CB-032-D002', drawingRevision: '0', revisionNote: null,
  createdBy: { id: 'u-qe', name: 'M. Khoza' }, createdAt: '2026-11-26T08:00:00.000Z', updatedAt: '2026-11-26T08:00:00.000Z',
  approvedBy: null, approvedAt: null,
  stages: [
    { stageNo: 1, name: 'Document Review', steps: [step('s-1', '1.1', 'Acknowledgement of Order', 'S', 'R')] },
    { stageNo: 2, name: 'Material Control', steps: [step('s-2', '2.1', 'Traceability', 'S', 'H', { verificationDocument: 'Material Certificates', dataBook: true })] },
    { stageNo: 3, name: 'Workshop Fabrication', steps: [step('s-3', '3.1', 'Dye Pen Test', 'H', 'H', { clientCheck: 'W' })] },
  ],
  ...extra,
});
const project = { projectNumber: 'AFRI-1404', name: 'Hot air manifold', status: 'ACTIVE', client: 'Northam Platinum', managerId: 'u-pm', active: true };
let plans: { approved: unknown; draft: unknown; revisions: unknown[] };

function renderProject(path = '/quality/AFRI-1404') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <ToastProvider>
        <Routes><Route path="/quality/:projectNumber" element={<ProjectQuality />} /></Routes>
      </ToastProvider>
    </MemoryRouter>,
  );
}

let waitingPlans: unknown[] = [];
let clientInvites: unknown[] = [];

beforeEach(() => {
  waitingPlans = [];
  clientInvites = [];
  auth.id = 'u-qe';
  auth.roles = ['QUALITY_ENGINEER'];
  plans = { approved: null, draft: plan(), revisions: [{ id: 'qp-0', revision: 0, status: 'DRAFT', revisionNote: null, approvedBy: null, approvedAt: null, createdAt: '2026-11-26T08:00:00.000Z' }] };
  mockGet.mockReset().mockImplementation(async (path: string) => {
    if (path === '/projects/AFRI-1404') return project;
    if (path === '/projects/AFRI-1404/quality-plans') return { projectNumber: 'AFRI-1404', number: 'AFRI-02A-1404-06-05-02', ...plans };
    if (path === '/quality-plans/waiting') return waitingPlans;
    if (path.endsWith('/client-invites')) return clientInvites;
    if (path.startsWith('/quality-plans')) return [{ id: 'qp-0', number: 'AFRI-02A-1404-06-05-02', projectNumber: 'AFRI-1404', projectName: 'Hot air manifold', projectStatus: 'ACTIVE', client: 'Northam Platinum', revision: 0, status: 'DRAFT', item: 'Hot Air Distribution Outlet Manifold', steps: 3, approvedBy: null, approvedAt: null, updatedAt: '2026-11-26T08:00:00.000Z' }];
    if (path.startsWith('/projects?')) return [project];
    return [];
  });
  mockPost.mockReset().mockResolvedValue(plan({ status: 'APPROVED' }));
  mockPatch.mockReset().mockResolvedValue(plan());
  mockDel.mockReset().mockResolvedValue({ id: 'qp-0', discarded: true });
  mockDownloadFrom.mockReset().mockResolvedValue(undefined);
  mockPut.mockReset().mockResolvedValue(plan());
  mockUploadPlan.mockReset().mockResolvedValue(plan());
  mockFetchFrom.mockReset().mockResolvedValue(new Blob(['%PDF-1.4'], { type: 'application/pdf' }));
});

describe('who may see and approve a plan', () => {
  it('lets view:quality and the project’s own manager see it, and the Workshop Manager or the Director approve (ADR-055)', () => {
    expect(canSeeQualityPlan({ id: 'u-x', roles: ['STORE_CONTROLLER'] }, 'u-pm', false)).toBe(false);
    expect(canSeeQualityPlan({ id: 'u-pm', roles: ['VIEWER'] }, 'u-pm', false)).toBe(true);
    expect(canSeeQualityPlan({ id: 'u-wm', roles: ['WORKSHOP_MANAGER'] }, null, true)).toBe(true);
    expect(canApproveQualityPlan({ roles: ['ADMIN'] })).toBe(false);
    expect(canApproveQualityPlan({ roles: ['QUALITY_ENGINEER'] })).toBe(false);
    expect(canApproveQualityPlan({ roles: ['workshop_manager'] })).toBe(true);
    expect(canApproveQualityPlan({ roles: ['DIRECTOR'] })).toBe(true);
  });

  it('names the steps nobody from Afrinov takes part in', () => {
    const stages = plan().stages.map((s) => ({ ...s, steps: s.steps.map((st) => (st.id === 's-3' ? { ...st, workshopCheck: null, qualityCheck: null } : st)) }));
    expect(silentSteps(stages as never)).toEqual(['3.1 Dye Pen Test']);
  });
});

describe('Quality page', () => {
  it('lists each project’s current plan', async () => {
    render(<MemoryRouter><ToastProvider><QualityPlans /></ToastProvider></MemoryRouter>);
    expect(await screen.findByText('Hot Air Distribution Outlet Manifold')).toBeInTheDocument();
    expect(screen.getByText('AFRI-02A-1404-06-05-02 · Rev 0 draft')).toBeInTheDocument();
    expect(mockGet).toHaveBeenCalledWith('/quality-plans');
  });

  it('drafts a new plan for a project, sending a retry-safe key', async () => {
    render(<MemoryRouter><ToastProvider><QualityPlans /></ToastProvider></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'New plan' }));
    const dialog = await screen.findByRole('dialog', { name: 'New quality plan' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Draft plan' }));
    expect(await within(dialog).findByText('Choose the project.')).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('combobox'));
    fireEvent.mouseDown(await within(dialog).findByRole('option', { name: /AFRI-1404/ }));
    // The job, supplier and client come from the project, to check rather than type.
    expect(within(dialog).getByLabelText('Job number')).toHaveValue('AFRI-1404');
    expect(within(dialog).getByLabelText('Supplier')).toHaveValue('Afrinov (Pty) Ltd');
    expect(within(dialog).getByLabelText('Client')).toHaveValue('Northam Platinum');
    for (const label of ['Job number', 'Supplier', 'Client']) expect(within(dialog).getByLabelText(label)).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(/Item, equipment or service/), { target: { value: 'Hot Air Distribution Outlet Manifold' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Draft plan' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/projects/AFRI-1404/quality-plans', {
      item: 'Hot Air Distribution Outlet Manifold', quantity: null, clientOrderNumber: null, drawingNumber: null, drawingRevision: null,
    }, { idempotencyKey: expect.any(String) }));
  });

  it('shows how far each plan in force is signed (ADR-061)', async () => {
    const row = (id: string, progress: unknown) => ({ id, number: 'AFRI-02A-1404-06-05-02', projectNumber: id === 'a' ? 'AFRI-1404' : 'AFRI-1402', projectName: null, projectStatus: 'ACTIVE', client: null, revision: 0, status: 'APPROVED', item: `Item ${id}`, steps: 3, approvedBy: null, approvedAt: '2026-11-26T08:00:00.000Z', updatedAt: '2026-11-26T08:00:00.000Z', progress });
    mockGet.mockImplementation(async () => [row('a', { cleared: 3, required: 7 }), row('b', { cleared: 7, required: 7 })]);
    render(<MemoryRouter><ToastProvider><QualityPlans /></ToastProvider></MemoryRouter>);
    const table = await screen.findByRole('table', { name: 'Quality plans' });
    expect(within(within(table).getByText('Item a').closest('tr')!).getByText('3 of 7 signed (43%)')).toBeInTheDocument();
    expect(within(within(table).getByText('Item b').closest('tr')!).getByText('All 7 signed (100%)')).toBeInTheDocument();
    expect(screen.queryByText(/Hold at/)).not.toBeInTheDocument();
  });

  it('is closed to a role without view:quality', () => {
    auth.roles = ['STORE_CONTROLLER'];
    render(<MemoryRouter><ToastProvider><QualityPlans /></ToastProvider></MemoryRouter>);
    expect(screen.getByText(/Your role cannot see quality plans/)).toBeInTheDocument();
    expect(mockGet).not.toHaveBeenCalled();
  });
});

describe("A project's quality plan", () => {
  it('shows the plan as the QCP prints it, with who takes part in each step', async () => {
    renderProject();
    const table = await screen.findByRole('table', { name: 'Quality Control Plan steps' });
    // The paper header: job and QCP numbers, Afrinov as the supplier, and the client.
    const header = (term: string) => screen.getByText(term, { selector: 'dt' }).nextElementSibling;
    expect(header('Job number')).toHaveTextContent('AFRI-1404');
    expect(header('QCP No')).toHaveTextContent('AFRI-001');
    expect(header('Supplier')).toHaveTextContent('Afrinov (Pty) Ltd');
    expect(header('Client')).toHaveTextContent('Northam Platinum');
    const row = within(table).getByText('Dye Pen Test').closest('tr')!;
    expect(within(row).getAllByText('H')).toHaveLength(2);
    expect(within(row).getByText('W')).toHaveAttribute('title', 'Client: Witness');
    expect(within(table).getByText('Material Certificates')).toBeInTheDocument();
    // The Quality Engineer drafts and edits; approving is the Workshop Manager's.
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send back' })).not.toBeInTheDocument();
  });

  it('lets the Workshop Manager edit, send back or approve the draft, approving after confirming', async () => {
    auth.id = 'u-wm';
    auth.roles = ['WORKSHOP_MANAGER'];
    renderProject();
    expect(await screen.findByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send back' })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    const dialog = await screen.findByRole('dialog', { name: 'Approve AFRI-02A-1404-06-05-02 Rev 0?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/quality-plans/qp-0/approve', {}));
  });

  it('lets the Director standing in approve, send back and edit (ADR-094)', async () => {
    auth.roles = ['DIRECTOR'];
    renderProject();
    expect(await screen.findByRole('button', { name: 'Approve' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send back' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
  });

  it('lets the CEO, who holds no Quality role, neither approve nor edit', async () => {
    auth.roles = ['CEO'];
    renderProject();
    await screen.findByRole('table', { name: 'Quality Control Plan steps' });
    for (const name of ['Approve', 'Send back', 'Edit']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  });

  it('sends the draft back only with what should change', async () => {
    auth.roles = ['WORKSHOP_MANAGER'];
    renderProject();
    fireEvent.click(await screen.findByRole('button', { name: 'Send back' }));
    const dialog = await screen.findByRole('dialog', { name: /Send back/ });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send back' }));
    expect(await within(dialog).findByText('Say what should change before it is approved.')).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText(/What should change/), { target: { value: 'Add a hydro test after welding' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send back' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/quality-plans/qp-0/send-back', { note: 'Add a hydro test after welding' }));
  });

  it('shows on the draft what it was sent back for, and when it has changed since', async () => {
    plans = { ...plans, draft: plan({ sentBack: { note: 'Add a hydro test after welding', by: { id: 'u-wm', name: 'D. Mokoena' }, at: '2026-11-27T08:00:00.000Z', changedSince: false } }) };
    renderProject();
    expect(await screen.findByText('Add a hydro test after welding')).toBeInTheDocument();
    expect(screen.getByText(/Sent back by D\. Mokoena/)).toBeInTheDocument();
    expect(screen.queryByText(/changed since/)).not.toBeInTheDocument();
  });

  it('hides Approve from an Admin, who approves only by holding the Workshop Manager role', async () => {
    auth.roles = ['ADMIN'];
    renderProject();
    expect(await screen.findByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
  });

  it('edits stage 3 and saves every stage in order', async () => {
    renderProject();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Step 3.1 description'), { target: { value: 'Dye Penetrant Test' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add step' })[2]!);
    fireEvent.change(screen.getByLabelText('Step 3.2 description'), { target: { value: 'Pickle and Passivate' } });
    fireEvent.change(screen.getByLabelText('Step 3.2 Afrinov Workshop'), { target: { value: 'H' } });
    fireEvent.change(screen.getByLabelText('Step 3.2 Afrinov Quality Engineer'), { target: { value: 'H' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalled());
    const [path, body] = mockPatch.mock.calls[0]!;
    expect(path).toBe('/quality-plans/qp-0');
    expect(body.stages.map((s: { name: string }) => s.name)).toEqual(['Document Review', 'Material Control', 'Workshop Fabrication']);
    expect(body.stages[2].steps).toEqual([
      { description: 'Dye Penetrant Test', verificationDocument: null, dataBook: false, workshopCheck: 'H', qualityCheck: 'H', clientCheck: 'W', remarks: null },
      { description: 'Pickle and Passivate', verificationDocument: null, dataBook: false, workshopCheck: 'H', qualityCheck: 'H', clientCheck: null, remarks: null },
    ]);
  });

  it('starts a revision of the approved plan only with a reason', async () => {
    plans = { approved: plan({ status: 'APPROVED', approvedAt: '2026-11-26T09:00:00.000Z', approvedBy: { id: 'u-qe', name: 'M. Khoza' } }), draft: null, revisions: [] };
    mockPost.mockResolvedValue(plan({ id: 'qp-1', revision: 1, revisionNote: 'Concession' }));
    renderProject();
    fireEvent.click(await screen.findByRole('button', { name: 'New revision' }));
    const dialog = await screen.findByRole('dialog', { name: 'New revision of AFRI-02A-1404-06-05-02' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Start revision' }));
    expect(await within(dialog).findByText('Say why the plan is being revised.')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/Why it is being revised/), { target: { value: 'Hole distance changed by concession' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Start revision' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/quality-plans/qp-0/revisions', { note: 'Hole distance changed by concession' }, { idempotencyKey: expect.any(String) }));
  });

  it('lets the project’s own manager read the plan but not change it', async () => {
    auth.id = 'u-pm';
    auth.roles = ['VIEWER'];
    renderProject();
    expect(await screen.findByRole('table', { name: 'Quality Control Plan steps' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
  });

  it('says plainly when the project no longer exists, and leads back to Quality Control', async () => {
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/projects/AFRI-1404') throw { code: 'NOT_FOUND', message: 'Project not found' };
      return [];
    });
    renderProject();
    expect(await screen.findByText('There is no project AFRI-1404')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Quality Control' })).toHaveAttribute('href', '/quality');
    expect(screen.queryByText("We couldn't find that record")).not.toBeInTheDocument();
  });

  it('opens a plan just drafted straight in Edit, but never an approved one', async () => {
    renderProject('/quality/AFRI-1404?edit=1');
    expect(await screen.findByRole('button', { name: 'Save plan' })).toBeInTheDocument();
    // The paper header's job, plan number, supplier and client show in Edit too, not to be changed there.
    for (const [label, value] of [['Job number', 'AFRI-1404'], ['QCP No', 'AFRI-001'], ['Supplier', 'Afrinov (Pty) Ltd'], ['Client', 'Northam Platinum']] as const) {
      expect(screen.getByLabelText(label)).toHaveValue(value);
      expect(screen.getByLabelText(label)).toBeDisabled();
    }
    cleanup();
    plans = { approved: plan({ status: 'APPROVED', approvedAt: '2026-11-26T09:00:00.000Z' }), draft: null, revisions: [] };
    renderProject('/quality/AFRI-1404?edit=1');
    expect(await screen.findByRole('button', { name: 'Print' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save plan' })).not.toBeInTheDocument();
  });

  it('offers a project with no plan a draft from the template', async () => {
    plans = { approved: null, draft: null, revisions: [] };
    renderProject();
    expect(await screen.findByText('No quality plan yet')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Draft from template' }));
    expect(await screen.findByRole('dialog', { name: 'New quality plan' })).toBeInTheDocument();
  });
});

// ADR-061: the plan in force is signed in the system, column by column, and printed with the signers' initials.
describe('The plan in force, signed in the system', () => {
  // As the server counts it: 1.1 and 2.1 ask A and B, 3.1 A, B and C, seven in all; 1.1's A is given.
  const signedA = { A: { by: { id: 'u-wm', name: 'D. Mokoena' }, initials: 'DM', at: '2026-11-27T08:00:00.000Z', remark: null } };
  const approved = (extra: Record<string, unknown> = {}) => plan({
    status: 'APPROVED', approvedAt: '2026-11-26T09:00:00.000Z', approvedBy: { id: 'u-wm', name: 'D. Mokoena' }, progress: { cleared: 1, required: 7 },
    stages: [
      { stageNo: 1, name: 'Document Review', steps: [step('s-1', '1.1', 'Acknowledgement of Order', 'S', 'R', { signOffs: signedA })] },
      { stageNo: 2, name: 'Material Control', steps: [step('s-2', '2.1', 'Traceability', 'S', 'H', { verificationDocument: 'Material Certificates', dataBook: true })] },
      { stageNo: 3, name: 'Workshop Fabrication', steps: [step('s-3', '3.1', 'Dye Pen Test', 'H', 'H', { clientCheck: 'W' })] },
    ],
    ...extra,
  });

  beforeEach(() => {
    plans = { approved: approved(), draft: null, revisions: [] };
  });

  it('prints the plan in force, and shows how far it is signed', async () => {
    renderProject();
    fireEvent.click(await screen.findByRole('button', { name: 'Print' }));
    expect(mockDownloadFrom).toHaveBeenCalledWith('/quality-plans/qp-0/print', 'AFRI-02A-1404-06-05-02 QCP Rev 0.pdf');
    // No banner on how the plan is signed, on any tab.
    expect(screen.queryByText('Signed here, step by step')).not.toBeInTheDocument();
    expect(screen.getByText('1 of 7 signed (14%)')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Upload signed copy/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Records' }));
    expect(screen.queryByText('Signed here, step by step')).not.toBeInTheDocument();
  });

  it('lets each person sign only their own column, where the step asks for it, and take back their own', async () => {
    auth.id = 'u-wm';
    auth.roles = ['WORKSHOP_MANAGER'];
    plans = { approved: approved({ stages: [
      { stageNo: 1, name: 'Document Review', steps: [step('s-1', '1.1', 'Acknowledgement of Order', 'S', 'R', { signOffs: { A: { by: { id: 'u-wm', name: 'D. Mokoena' }, initials: 'DM', at: '2026-11-27T08:00:00.000Z', remark: 'Order acknowledged on 26 Nov' } } })] },
      { stageNo: 3, name: 'Workshop Fabrication', steps: [step('s-3', '3.1', 'Dye Pen Test', 'H', 'H', { clientCheck: 'W' })] },
    ], progress: { cleared: 1, required: 5 } }), draft: null, revisions: [] };
    renderProject();
    const table = await screen.findByRole('table', { name: 'Quality Control Plan steps' });
    expect(within(table).getByText('DM')).toBeInTheDocument();
    // ADR-066: their remark, with their initials, in the Remarks column.
    expect(within(table).getByText('A (DM):')).toBeInTheDocument();
    expect(within(table).getByText('Order acknowledged on 26 Nov')).toBeInTheDocument();
    // Column A only: not B, nor the client's C.
    expect(within(table).queryByRole('button', { name: 'Sign-off 3.1 column B' })).not.toBeInTheDocument();
    expect(within(table).queryByRole('button', { name: 'Sign-off 3.1 column C' })).not.toBeInTheDocument();
    fireEvent.click(within(table).getByRole('button', { name: 'Sign-off 3.1 column A' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sign-off 3.1 Dye Pen Test, column A?' });
    fireEvent.change(within(dialog).getByLabelText('Remark (optional)'), { target: { value: '  Two welds re-tested  ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign-off' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/quality-plan-steps/s-3/sign-offs', { party: 'A', remark: 'Two welds re-tested' }));
    fireEvent.click(within(table).getByRole('button', { name: 'Take back 1.1 column A' }));
    await waitFor(() => expect(mockDel).toHaveBeenCalledWith('/quality-plan-steps/s-1/sign-offs/A'));
  });

  it("shows a client's person the plan alone, to sign column C", async () => {
    auth.id = 'u-client';
    auth.roles = ['CLIENT'];
    renderProject();
    const table = await screen.findByRole('table', { name: 'Quality Control Plan steps' });
    expect(screen.queryByRole('tab', { name: 'Records' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Data pack' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New revision' })).not.toBeInTheDocument();
    fireEvent.click(within(table).getByRole('button', { name: 'Sign-off 3.1 column C' }));
    // The remark is optional: signed without one.
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Sign-off' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/quality-plan-steps/s-3/sign-offs', { party: 'C', remark: null }));
    expect(within(table).queryByRole('button', { name: 'Sign-off 1.1 column A' })).not.toBeInTheDocument();
  });

  // ADR-075: a step naming its verification document is signed with a record of it, B after A, B not over an open NCR.
  describe('with the records that show each step was done', () => {
    const drawing = (extra: Record<string, unknown> = {}) => step('s-2', '1.2', 'Approval of Drawings', 'R', 'H', {
      verificationDocument: 'Drawing', dataBook: true, needsEvidence: true, records: [], openNcrs: [],
      waiting: { A: 'Step 1.2 names its verification document (Drawing): it is signed once a record of it, with its file, is on the step.', B: 'Step 1.2 names its verification document (Drawing): it is signed once a record of it, with its file, is on the step.' },
      ...extra,
    });
    const withStep = (s: ReturnType<typeof step>) => approved({ stages: [{ stageNo: 1, name: 'Document Review', steps: [s] }], progress: { cleared: 0, required: 2 } });

    it('holds the sign-off until a record is filed, and sends the workshop to the Records tab to file it', async () => {
      auth.id = 'u-wm';
      auth.roles = ['WORKSHOP_MANAGER'];
      plans = { approved: withStep(drawing()), draft: null, revisions: [] };
      renderProject();
      const table = await screen.findByRole('table', { name: 'Quality Control Plan steps' });
      const button = within(table).getByRole('button', { name: 'Sign-off 1.2 column A' });
      expect(button).toBeDisabled();
      expect(button).toHaveAttribute('title', expect.stringContaining('names its verification document (Drawing)'));
      expect(within(table).getByText('No record yet: the step is signed once a record of it is filed on the step.')).toBeInTheDocument();
      // Records are added on the Records tab, never from a step of the plan.
      expect(within(table).queryByRole('link', { name: '+ Add record' })).not.toBeInTheDocument();
      expect(within(table).getByRole('link', { name: 'Raise NCR' })).toHaveAttribute('href', '/quality/AFRI-1404/records/new?kind=NCR&step=s-2');
    });

    it('lists the records on the step as links to them, an open NCR in red, and opens one over the plan, staying on it', async () => {
      plans = { approved: withStep(drawing({
        records: [
          { id: 'r-1', kind: 'DOCUMENT', number: 'DOC-1404-001', status: 'FILED', title: 'GA drawing', files: 1, evidence: true },
          { id: 'r-2', kind: 'NCR', number: 'NCR-1404-001', status: 'OPEN', title: 'Wrong revision', files: 0, evidence: false },
          { id: 'r-3', kind: 'NCR', number: 'NCR-1404-002', status: 'CLOSED', title: 'Old', files: 0, evidence: false },
        ],
        openNcrs: ['NCR-1404-001'],
        signOffs: signedA,
        waiting: { B: 'Step 1.2 has NCR-1404-001 open: column B is signed once it is closed.' },
      })), draft: null, revisions: [] };
      renderProject();
      const table = await screen.findByRole('table', { name: 'Quality Control Plan steps' });
      expect(within(table).queryByText('No record yet: the step is signed once a record of it is filed on the step.')).not.toBeInTheDocument();
      expect(within(table).getByRole('button', { name: 'NCR-1404-001 open' }).className).toContain('text-danger-700');
      expect(within(table).getByRole('button', { name: 'NCR-1404-002' }).className).toContain('text-surface-500');
      expect(within(table).getByRole('button', { name: 'Sign-off 1.2 column B' })).toBeDisabled();
      // Why column B waits, on the step itself.
      expect(within(table).getByText('Step 1.2 has NCR-1404-001 open: column B is signed once it is closed.')).toBeInTheDocument();
      // The record opens over the plan (left loading here), not on the Records tab.
      const base = mockGet.getMockImplementation()!;
      mockGet.mockImplementation((path: string) => (path === '/quality-records/r-1' ? new Promise(() => {}) : base(path)));
      fireEvent.click(within(table).getByRole('button', { name: '✓ DOC-1404-001' }));
      await waitFor(() => expect(mockGet).toHaveBeenCalledWith('/quality-records/r-1'));
      expect(await screen.findByRole('dialog')).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Plan', hidden: true })).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByRole('tab', { name: 'Records', hidden: true })).toHaveAttribute('aria-selected', 'false');
    });

    it('lets the Quality Engineer send a step back to the workshop, only with what to put right', async () => {
      plans = { approved: withStep(drawing({
        records: [{ id: 'r-1', kind: 'DOCUMENT', number: 'DOC-1404-001', status: 'FILED', title: 'GA drawing', files: 1, evidence: true }],
        signOffs: signedA, waiting: {},
      })), draft: null, revisions: [] };
      renderProject();
      const table = await screen.findByRole('table', { name: 'Quality Control Plan steps' });
      expect(within(table).getByRole('button', { name: 'Sign-off 1.2 column B' })).toBeEnabled();
      fireEvent.click(within(table).getByRole('button', { name: 'Send 1.2 back to the workshop' }));
      const dialog = await screen.findByRole('dialog', { name: 'Send step 1.2 back to the workshop?' });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Send back' }));
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('Say what the workshop is to put right.');
      fireEvent.change(within(dialog).getByLabelText(/What to put right/), { target: { value: ' File the Rev 1 drawing ' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Send back' }));
      await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/quality-plan-steps/s-2/send-back', { note: 'File the Rev 1 drawing' }));
    });

    it('lets the Quality Engineer send back a step signed in A that asks nothing of column B', async () => {
      plans = { approved: withStep(drawing({
        qualityCheck: null,
        records: [{ id: 'r-1', kind: 'DOCUMENT', number: 'DOC-1404-001', status: 'FILED', title: 'GA drawing', files: 1, evidence: true }],
        signOffs: signedA, waiting: {},
      })), draft: null, revisions: [] };
      renderProject();
      const table = await screen.findByRole('table', { name: 'Quality Control Plan steps' });
      expect(within(table).queryByRole('button', { name: 'Sign-off 1.2 column B' })).not.toBeInTheDocument();
      // The step opened by its number offers it too, though it has no B row.
      fireEvent.click(within(table).getByRole('button', { name: 'Open step 1.2' }));
      const panel = await screen.findByRole('dialog', { name: /1\.2/ });
      expect(within(panel).getByRole('button', { name: 'Send back to the workshop' })).toBeInTheDocument();
      fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
      fireEvent.click(within(table).getByRole('button', { name: 'Send 1.2 back to the workshop' }));
      expect(await screen.findByRole('dialog', { name: 'Send step 1.2 back to the workshop?' })).toBeInTheDocument();
    });

    it('shows on the step what it was sent back for, and keeps A from being taken back while B stands', async () => {
      auth.id = 'u-wm';
      auth.roles = ['WORKSHOP_MANAGER'];
      plans = { approved: approved({ stages: [{ stageNo: 1, name: 'Document Review', steps: [
        drawing({ records: [{ id: 'r-1', kind: 'DOCUMENT', number: 'DOC-1404-001', status: 'FILED', title: 'GA drawing', files: 1, evidence: true }], waiting: {},
          sentBack: { note: 'The drawing filed is Rev 0', by: { id: 'u-qe', name: 'M. Khoza' }, at: '2026-11-28T08:00:00.000Z' } }),
        step('s-9', '1.3', 'Approval of Specifications', 'R', 'H', { signOffs: { ...signedA, B: { by: { id: 'u-qe', name: 'M. Khoza' }, initials: 'MK', at: '2026-11-28T09:00:00.000Z', remark: null } } }),
      ] }], progress: { cleared: 2, required: 4 } }), draft: null, revisions: [] };
      renderProject();
      const table = await screen.findByRole('table', { name: 'Quality Control Plan steps' });
      expect(within(table).getByRole('note')).toHaveTextContent('Sent back by M. Khoza');
      expect(within(table).getByRole('note')).toHaveTextContent('The drawing filed is Rev 0');
      expect(within(table).queryByRole('button', { name: 'Take back 1.3 column A' })).not.toBeInTheDocument();
    });
  });

  // ADR-076: several steps signed at once, a step opened beside the table, a hold point not released warned of.
  describe('several steps at once, and hold points', () => {
    beforeEach(() => {
      auth.id = 'u-wm';
      auth.roles = ['WORKSHOP_MANAGER'];
    });

    it('lists the steps ready to sign in their column, and signs the ones ticked together', async () => {
      plans = { approved: approved({ stages: [
        { stageNo: 1, name: 'Document Review', steps: [step('s-1', '1.1', 'Acknowledgement of Order', 'S', 'R', { signOffs: signedA })] },
        { stageNo: 2, name: 'Material Control', steps: [
          step('s-2', '2.1', 'Traceability', 'S', 'H', { verificationDocument: 'Material Certificates', records: [{ id: 'r-1', kind: 'DOCUMENT', number: 'DOC-1404-001', status: 'FILED', title: 'Mill certs', files: 1, evidence: true }] }),
          step('s-4', '2.2', 'Material Inspection', 'S', 'H', { verificationDocument: 'Delivery note', waiting: { A: 'Step 2.2 names its verification document (Delivery note): it is signed once a record of it, with its file, is on the step.' } }),
        ] },
        { stageNo: 3, name: 'Workshop Fabrication', steps: [step('s-3', '3.1', 'Dye Pen Test', 'H', 'H', { clientCheck: 'W' })] },
      ] }), draft: null, revisions: [] };
      renderProject();
      // 1.1 is signed and 2.2 waits on its record: 2.1 and 3.1 are ready.
      fireEvent.click(await screen.findByRole('button', { name: 'Ready to sign (2)' }));
      const drawer = await screen.findByRole('dialog', { name: 'Ready to sign' });
      expect(within(drawer).getByText(/column A \(Afrinov Workshop\)/)).toBeInTheDocument();
      expect(within(drawer).queryByLabelText('Sign 2.2 Material Inspection')).not.toBeInTheDocument();
      expect(within(drawer).getByText('Record on file: DOC-1404-001')).toBeInTheDocument();
      const signSelected = (n: number) => within(drawer).getByRole('button', { name: `Sign selected (${n})` });
      expect(signSelected(0)).toBeDisabled();
      fireEvent.click(within(drawer).getByLabelText('Select all (2)'));
      expect(signSelected(2)).toBeEnabled();
      fireEvent.click(within(drawer).getByLabelText('Sign 2.1 Traceability'));
      fireEvent.change(within(drawer).getByLabelText(/Remark \(optional\)/), { target: { value: ' Dye pen done on all welds ' } });
      fireEvent.click(signSelected(1));
      await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/quality-plans/qp-0/sign-offs', { party: 'A', stepIds: ['s-3'], remark: 'Dye pen done on all welds' }));
    });

    it('offers nothing to sign to a reader who signs no column', async () => {
      auth.id = 'u-pm';
      auth.roles = ['PROJECT_MANAGER'];
      renderProject();
      await screen.findByRole('table', { name: 'Quality Control Plan steps' });
      expect(screen.queryByRole('button', { name: /Ready to sign/ })).not.toBeInTheDocument();
    });

    it('moves Ready to sign on to the next column once the one shown is all signed, never a second column of a step they signed (ADR-094)', async () => {
      auth.id = 'u-both';
      auth.roles = ['WORKSHOP_MANAGER', 'QUALITY_ENGINEER'];
      const mineA = { A: { ...signedA.A, by: { id: 'u-both', name: 'B. Both' } } };
      const plan = (aSigned: boolean) => approved({ stages: [{ stageNo: 1, name: 'Document Review', steps: [
        step('s-1', '1.1', 'Acknowledgement of Order', 'S', 'R', aSigned ? { signOffs: mineA } : {}),
        step('s-2', '1.2', 'Approval of Drawings', 'S', 'R', { signOffs: signedA }),
      ] }] });
      plans = { approved: plan(false), draft: null, revisions: [] };
      renderProject();
      fireEvent.click(await screen.findByRole('button', { name: /Ready to sign/ }));
      const drawer = await screen.findByRole('dialog', { name: 'Ready to sign' });
      expect(within(drawer).getByText(/column A \(Afrinov Workshop\)/)).toBeInTheDocument();
      fireEvent.click(within(drawer).getByLabelText('Sign 1.1 Acknowledgement of Order'));
      // Signed: the plan comes back with nothing left in column A.
      plans = { approved: plan(true), draft: null, revisions: [] };
      fireEvent.click(within(drawer).getByRole('button', { name: 'Sign selected (1)' }));
      expect(await within(drawer).findByText(/column B \(Afrinov Quality Engineer\)/)).toBeInTheDocument();
      // Column B of 1.1 is someone else's: they signed its column A.
      expect(within(drawer).getByLabelText('Select all (1)')).toBeInTheDocument();
      expect(within(drawer).queryByLabelText('Sign 1.1 Acknowledgement of Order')).not.toBeInTheDocument();
    });

    it('signs a step after a hold point not yet released, with no warning of it (ADR-081)', async () => {
      plans = { approved: approved({ stages: [
        { stageNo: 2, name: 'Material Control', steps: [step('s-2', '2.1', 'Traceability', 'S', 'H', { signOffs: signedA })] },
        { stageNo: 3, name: 'Workshop Fabrication', steps: [step('s-3', '3.1', 'Dye Pen Test', 'H', 'H', { clientCheck: 'W' })] },
      ], progress: { cleared: 1, required: 5 } }), draft: null, revisions: [] };
      renderProject();
      const table = await screen.findByRole('table', { name: 'Quality Control Plan steps' });
      fireEvent.click(within(table).getByRole('button', { name: 'Sign-off 3.1 column A' }));
      const dialog = await screen.findByRole('dialog', { name: 'Sign-off 3.1 Dye Pen Test, column A?' });
      expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Sign-off' }));
      await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/quality-plan-steps/s-3/sign-offs', { party: 'A', remark: null }));
      // Nor in Ready to sign.
      fireEvent.click(screen.getByRole('button', { name: 'Ready to sign (1)' }));
      const drawer = await screen.findByRole('dialog', { name: 'Ready to sign' });
      expect(within(drawer).queryByText(/Hold point/)).not.toBeInTheDocument();
    });

    it('opens a step by its number beside the table, with its records and who signed, and signs from there', async () => {
      plans = { approved: approved({ stages: [
        { stageNo: 1, name: 'Document Review', steps: [step('s-1', '1.1', 'Acknowledgement of Order', 'S', 'R', { signOffs: { A: { ...signedA.A, remark: 'Order acknowledged' } } })] },
        { stageNo: 2, name: 'Material Control', steps: [step('s-2', '2.1', 'Traceability', 'S', 'H', {
          verificationDocument: 'Material Certificates', records: [{ id: 'r-1', kind: 'DOCUMENT', number: 'DOC-1404-001', status: 'FILED', title: 'Mill certs', files: 1, evidence: true }],
        })] },
      ], progress: { cleared: 1, required: 4 } }), draft: null, revisions: [] };
      renderProject();
      const table = await screen.findByRole('table', { name: 'Quality Control Plan steps' });
      fireEvent.click(within(table).getByRole('button', { name: 'Open step 1.1' }));
      let panel = await screen.findByRole('dialog', { name: 'Step 1.1' });
      expect(within(panel).getByText(/D\. Mokoena, .*: Order acknowledged/)).toBeInTheDocument();
      expect(within(panel).getByText('Not signed yet')).toBeInTheDocument();
      expect(within(panel).getByText('None named.')).toBeInTheDocument();
      fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
      fireEvent.click(within(table).getByRole('button', { name: 'Open step 2.1' }));
      panel = await screen.findByRole('dialog', { name: 'Step 2.1' });
      expect(within(panel).getByRole('button', { name: '✓ DOC-1404-001' })).toBeInTheDocument();
      fireEvent.click(within(panel).getByRole('button', { name: 'Sign-off 2.1 column A from the panel' }));
      const dialog = await screen.findByRole('dialog', { name: 'Sign-off 2.1 Traceability, column A?' });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Sign-off' }));
      await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/quality-plan-steps/s-2/sign-offs', { party: 'A', remark: null }));
    });
  });

  // ADR-085: the plan signed by hand, its scan clearing it; the plan here stays the roadmap.
  describe('signed by hand', () => {
    const scan = { id: 'c-1', fileName: 'QCP Rev 0 signed.pdf', contentType: 'application/pdf', size: 2048, uploadedAt: '2026-12-10T08:00:00.000Z', uploadedBy: { id: 'u-wm', name: 'D. Mokoena' } };
    const byHand = (extra: Record<string, unknown> = {}) => approved({
      signing: 'HAND', signedCopies: [], signedByHand: false,
      stages: [{ stageNo: 1, name: 'Document Review', steps: [
        step('s-1', '1.1', 'Acknowledgement of Order', 'S', 'R', { signOffs: signedA }),
        step('s-2', '1.2', 'Approval of Drawings', 'R', 'H', { verificationDocument: 'Drawing', needsEvidence: true, records: [], openNcrs: [] }),
        step('s-3', '1.3', 'Dye Pen Test', 'H', 'H', { openNcrs: ['NCR-1404-001'] }),
      ] }],
      ...extra,
    });

    it('lets the Quality Engineer choose to sign the plan in force by hand', async () => {
      renderProject();
      const method = await screen.findByRole('group', { name: 'Signing method' });
      expect(within(method).getByRole('button', { name: 'In the system' })).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(within(method).getByRole('button', { name: 'By hand' }));
      await waitFor(() => expect(mockPut).toHaveBeenCalledWith('/quality-plans/qp-0/signing', { signing: 'HAND' }));
      expect(screen.queryByRole('button', { name: 'Print to sign by hand' })).not.toBeInTheDocument();
    });

    it('prints it blank to sign by hand, warns of what is missing, and uploads the scan', async () => {
      auth.id = 'u-wm';
      auth.roles = ['WORKSHOP_MANAGER'];
      plans = { approved: byHand(), draft: null, revisions: [] };
      renderProject();
      fireEvent.click(await screen.findByRole('button', { name: 'Print to sign by hand' }));
      expect(mockDownloadFrom).toHaveBeenCalledWith('/quality-plans/qp-0/print?blank=true', 'AFRI-02A-1404-06-05-02 QCP Rev 0 to sign by hand.pdf');
      // The plan as signed in the system prints too.
      expect(screen.getByRole('button', { name: 'Print' })).toBeInTheDocument();
      const warning = screen.getByText('Before you upload the signed plan').closest('[role="alert"]')!;
      expect(warning).toHaveTextContent('No record filed yet on step 1.2.');
      expect(warning).toHaveTextContent('An NCR is still open on step 1.3.');
      const file = new File(['%PDF-1.4'], 'QCP signed.pdf', { type: 'application/pdf' });
      fireEvent.change(screen.getByLabelText('Upload signed plan'), { target: { files: [file] } });
      await waitFor(() => expect(mockUploadPlan).toHaveBeenCalledWith('qp-0', file));
    });

    it('shows the plan signed by hand once its scan is uploaded, and opens the scan', async () => {
      Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:shown'), revokeObjectURL: vi.fn() });
      plans = { approved: byHand({ signedCopies: [scan], signedByHand: true }), draft: null, revisions: [] };
      renderProject();
      const scans = await screen.findByRole('region', { name: 'Hand-signed scans' });
      expect(scans).toHaveTextContent('Signed by hand: uploaded');
      expect(scans).toHaveTextContent('D. Mokoena');
      // A scan keeps it signed by hand: no switch back, and no warning once it is uploaded.
      expect(screen.queryByRole('group', { name: 'Signing method' })).not.toBeInTheDocument();
      expect(screen.queryByText('Before you upload the signed plan')).not.toBeInTheDocument();
      expect(screen.getByLabelText('Upload signed plan')).toBeInTheDocument();
      fireEvent.click(within(scans).getByRole('button', { name: 'QCP Rev 0 signed.pdf' }));
      await waitFor(() => expect(mockFetchFrom).toHaveBeenCalledWith('/quality-plan-signed-copies/c-1'));
    });

    it('shows a reader how it is signed, without the choice or the upload', async () => {
      auth.id = 'u-pm';
      auth.roles = ['VIEWER'];
      plans = { approved: byHand({ signedCopies: [scan], signedByHand: true }), draft: null, revisions: [] };
      renderProject();
      expect(await screen.findByRole('region', { name: 'Hand-signed scans' })).toBeInTheDocument();
      expect(screen.queryByRole('group', { name: 'Signing method' })).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Upload signed plan')).not.toBeInTheDocument();
    });

    it('shows nothing of signing by hand to a reader of a plan signed in the system', async () => {
      auth.id = 'u-pm';
      auth.roles = ['VIEWER'];
      renderProject();
      await screen.findByRole('table', { name: 'Quality Control Plan steps' });
      expect(screen.queryByRole('region', { name: 'How the plan is signed' })).not.toBeInTheDocument();
    });

    it('lets the Workshop Manager send a step back too (ADR-085)', async () => {
      auth.id = 'u-wm';
      auth.roles = ['WORKSHOP_MANAGER'];
      renderProject();
      const table = await screen.findByRole('table', { name: 'Quality Control Plan steps' });
      fireEvent.click(within(table).getByRole('button', { name: 'Send 1.1 back to the workshop' }));
      expect(await screen.findByRole('dialog', { name: 'Send step 1.1 back to the workshop?' })).toBeInTheDocument();
    });

    it('lists a plan signed by hand as such', async () => {
      mockGet.mockImplementation(async (path: string) => (path.startsWith('/quality-plans') ? [{
        id: 'qp-0', number: 'AFRI-02A-1404-06-05-02', projectNumber: 'AFRI-1404', projectName: 'Hot air manifold', projectStatus: 'ACTIVE', client: 'Northam Platinum',
        revision: 0, status: 'APPROVED', item: 'Manifold', steps: 3, progress: { cleared: 1, required: 7 }, signing: 'HAND', signedByHand: true,
        approvedBy: { id: 'u-wm', name: 'D. Mokoena' }, approvedAt: '2026-11-26T09:00:00.000Z', updatedAt: '2026-11-26T09:00:00.000Z',
      }] : []));
      render(<MemoryRouter><ToastProvider><QualityPlans /></ToastProvider></MemoryRouter>);
      const table = await screen.findByRole('table', { name: 'Quality plans' });
      expect(await within(table).findByText('Signed by hand')).toBeInTheDocument();
      expect(within(table).queryByText('1 of 7 signed (14%)')).not.toBeInTheDocument();
    });
  });

  // ADR-086: a client's person invited to sign chosen steps in column C.
  describe('inviting the client', () => {
    const withC = () => approved({
      stages: [{ stageNo: 1, name: 'Document Review', steps: [
        step('s-1', '1.1', 'Acknowledgement of Order', 'S', 'R', { signOffs: signedA }),
        step('s-2', '1.2', 'Approval of Drawings', 'R', 'H', { clientCheck: 'R', signOffs: signedA }),
        step('s-3', '1.3', 'Dye Pen Test', 'H', 'H', { clientCheck: 'W', signOffs: signedA }),
      ] }],
    });
    const sent = { id: 'i-1', planId: 'qp-0', email: 'inspector@northam.test', state: 'WAITING', createdAt: '2026-12-12T08:00:00.000Z', sentAt: '2026-12-12T08:00:00.000Z', expiresAt: '2026-12-19T08:00:00.000Z', acceptedAt: null, revokedAt: null, invitedBy: { id: 'u-qe', name: 'M. Khoza' }, acceptedBy: null, revokedBy: null, steps: [{ id: 's-3', number: '1.3', description: 'Dye Pen Test', clientCheck: 'W' }] };
    const writeText = vi.fn();
    beforeEach(() => {
      plans = { approved: withC(), draft: null, revisions: [] };
      writeText.mockReset().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    });

    it('lets the Quality Engineer pick column-C steps and an address, and gives the link to copy', async () => {
      mockPost.mockResolvedValue({ invite: sent, token: 'tok-abc' });
      renderProject();
      fireEvent.click(await screen.findByRole('button', { name: 'Invite client' }));
      const dialog = await screen.findByRole('dialog', { name: 'Invite client to sign' });
      // Only the steps asking something of the client.
      expect(within(dialog).queryByLabelText(/Step 1\.1/)).not.toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Create invite' }));
      expect(await within(dialog).findByRole('alert')).toHaveTextContent("Enter the client's email address.");
      fireEvent.change(within(dialog).getByLabelText(/Client's email address/), { target: { value: 'inspector@northam.test' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Create invite' }));
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('Tick the steps the client is to sign.');
      fireEvent.click(within(dialog).getByLabelText('Step 1.3 Dye Pen Test'));
      fireEvent.click(within(dialog).getByRole('button', { name: 'Create invite' }));
      await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/quality-plans/qp-0/client-invites', { email: 'inspector@northam.test', stepIds: ['s-3'] }));
      const link = await screen.findByRole('region', { name: 'Invite link' });
      expect(within(link).getByLabelText('Link')).toHaveValue(`${window.location.origin}/client-invite#tok-abc`);
      const message = within(link).getByLabelText('Message') as HTMLTextAreaElement;
      expect(message.value).toContain('1.3  Dye Pen Test');
      expect(message.value).toContain('/client-invite#tok-abc');
      fireEvent.click(within(link).getByRole('button', { name: 'Copy message' }));
      await waitFor(() => expect(writeText).toHaveBeenCalledWith(message.value));
    });

    it('offers the Workshop Manager the button too, and nobody else', async () => {
      auth.id = 'u-wm';
      auth.roles = ['WORKSHOP_MANAGER'];
      renderProject();
      expect(await screen.findByRole('button', { name: 'Invite client' })).toBeInTheDocument();
      cleanup();
      // ADR-094: the Director, standing in.
      auth.roles = ['DIRECTOR'];
      renderProject();
      expect(await screen.findByRole('button', { name: 'Invite client' })).toBeInTheDocument();
      cleanup();
      auth.roles = ['CEO'];
      renderProject();
      await screen.findByRole('table', { name: 'Quality Control Plan steps' });
      expect(screen.queryByRole('button', { name: 'Invite client' })).not.toBeInTheDocument();
    });

    it('lists the invites, sends one again with a new link and revokes one', async () => {
      clientInvites = [sent, { ...sent, id: 'i-2', email: 'qa@northam.test', state: 'ACCEPTED', acceptedAt: '2026-12-12T09:00:00.000Z', acceptedBy: { id: 'u-c', name: 'T. Nkosi' } }];
      mockPost.mockResolvedValue({ invite: sent, token: 'tok-new' });
      renderProject();
      const panel = await screen.findByRole('region', { name: 'Client invites' });
      expect(panel).toHaveTextContent('inspector@northam.test');
      expect(panel).toHaveTextContent('T. Nkosi · qa@northam.test');
      expect(within(panel).queryByRole('button', { name: 'Send the invite to qa@northam.test again' })).not.toBeInTheDocument();
      fireEvent.click(within(panel).getByRole('button', { name: 'Send the invite to inspector@northam.test again' }));
      await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/client-invites/i-1/resend', {}));
      expect((await screen.findByLabelText('Link'))).toHaveValue(`${window.location.origin}/client-invite#tok-new`);
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      fireEvent.click(within(panel).getByRole('button', { name: 'Revoke the invite to qa@northam.test' }));
      const confirm = await screen.findByRole('dialog', { name: 'Revoke the invite to qa@northam.test?' });
      expect(confirm).toHaveTextContent('They will no longer sign steps 1.3');
      fireEvent.click(within(confirm).getByRole('button', { name: 'Revoke' }));
      await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/client-invites/i-2/revoke', {}));
    });

    it("doesn't ask for the invites for someone who sends none: the addresses are the client's people's", async () => {
      clientInvites = [sent];
      auth.id = 'u-d';
      auth.roles = ['CEO'];
      renderProject();
      await screen.findByRole('table', { name: 'Quality Control Plan steps' });
      expect(screen.queryByRole('region', { name: 'Client invites' })).not.toBeInTheDocument();
      expect(mockGet.mock.calls.some(([path]) => String(path).endsWith('/client-invites'))).toBe(false);
    });

    it('lets an invited client sign only the steps of their invites', async () => {
      auth.id = 'u-c';
      auth.roles = ['CLIENT'];
      plans = { approved: { ...withC(), invitedSteps: ['s-3'] }, draft: null, revisions: [] };
      renderProject();
      const table = await screen.findByRole('table', { name: 'Quality Control Plan steps' });
      expect(within(table).getByRole('button', { name: 'Sign-off 1.3 column C' })).toBeInTheDocument();
      expect(within(table).queryByRole('button', { name: 'Sign-off 1.2 column C' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Ready to sign (1)' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Invite client' })).not.toBeInTheDocument();
    });

    it("leaves a client given the project by an Admin signing every column-C step", async () => {
      auth.id = 'u-c';
      auth.roles = ['CLIENT'];
      plans = { approved: { ...withC(), invitedSteps: null }, draft: null, revisions: [] };
      renderProject();
      const table = await screen.findByRole('table', { name: 'Quality Control Plan steps' });
      expect(within(table).getByRole('button', { name: 'Sign-off 1.2 column C' })).toBeInTheDocument();
      expect(within(table).getByRole('button', { name: 'Sign-off 1.3 column C' })).toBeInTheDocument();
    });
  });

  it('prints only the plan in force, not a draft', async () => {
    plans = { approved: null, draft: plan(), revisions: [] };
    renderProject();
    await screen.findByRole('table', { name: 'Quality Control Plan steps' });
    expect(screen.queryByRole('button', { name: 'Print' })).not.toBeInTheDocument();
  });
});

describe('Plans on Approvals (ADR-055)', () => {
  const waiting = (waitingFor: 'APPROVAL' | 'CHANGES') => ({
    id: 'qp-0', projectNumber: 'AFRI-1404', projectName: 'Hot air manifold', client: 'Northam Platinum', number: 'AFRI-02A-1404-06-05-02', revision: 0,
    item: 'Hot Air Distribution Outlet Manifold', waitingFor, createdBy: { id: 'u-qe', name: 'M. Khoza' }, updatedAt: '2026-11-27T08:00:00.000Z',
    sentBack: waitingFor === 'CHANGES' ? { note: 'Add a hydro test after welding', by: { id: 'u-wm', name: 'D. Mokoena' }, at: '2026-11-27T09:00:00.000Z' } : null,
  });

  it('lists the drafts to approve for the Director standing in', async () => {
    auth.roles = ['DIRECTOR'];
    waitingPlans = [waiting('APPROVAL')];
    render(<MemoryRouter><ToastProvider><QualityWaiting /></ToastProvider></MemoryRouter>);
    const table = await screen.findByRole('table', { name: 'Plans to approve' });
    expect(await within(table).findByText(/Drafted by M\. Khoza/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Approvals' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Steps to sign' })).not.toBeInTheDocument();
  });

  it('lists the drafts sent back, with what to change, for the Quality Engineer', async () => {
    waitingPlans = [waiting('CHANGES')];
    render(<MemoryRouter><ToastProvider><QualityWaiting /></ToastProvider></MemoryRouter>);
    const table = await screen.findByRole('table', { name: 'Plans sent back' });
    expect(within(table).getByText('Add a hydro test after welding')).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Plans to approve' })).not.toBeInTheDocument();
  });
});
