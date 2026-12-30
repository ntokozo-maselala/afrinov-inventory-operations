// Feature 23 findings on the Projects page (F23-1 to F23-12): emptied fields
// clear, a refusal names its own field once, a project's manager closes it,
// reopening asks why, only active people are offered as manager, statuses read
// as words, and the filters live in the address.
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';

const { mockGet, mockPatch, mockPost, auth } = vi.hoisted(() => ({
  mockGet: vi.fn(), mockPatch: vi.fn(), mockPost: vi.fn(),
  auth: { id: 'u-me', roles: ['STORE_CONTROLLER'] as string[], permissions: [] as string[] },
}));
vi.mock('../api/client', () => ({
  api: { get: mockGet, post: mockPost, patch: mockPatch, del: vi.fn() },
  isApiError: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e,
}));
vi.mock('../auth', () => ({ useAuth: () => ({ user: { id: auth.id, roles: auth.roles, permissions: auth.permissions } }) }));

const { Projects } = await import('./Projects');
const { ToastProvider } = await import('../components/Toast');

const base = { createdAt: '2026-11-13T08:00:00Z', updatedAt: '2026-11-13T08:00:00Z' };
const P831 = { ...base, projectNumber: 'SAMPLE-831', name: 'Chute liner replacement', code: 'CLR', client: 'Sample Quarries', status: 'PLANNING', active: true, managerId: 'u-pm', manager: { id: 'u-pm', name: 'Thabo Molefe' }, startDate: '2027-01-11T00:00:00.000Z' };
const P832 = { ...base, projectNumber: 'SAMPLE-832', name: 'Pump skid fabrication', status: 'ON_HOLD', active: true, managerId: null, manager: null };
const P825 = { ...base, projectNumber: 'SAMPLE-825', name: 'Storage tank repair', status: 'COMPLETED', active: false, managerId: 'u-pm', manager: { id: 'u-pm', name: 'Thabo Molefe' } };
const USERS = [
  { id: 'u-pm', name: 'Thabo Molefe', active: true, roles: [{ role: { name: 'PROCUREMENT_MANAGER' } }] },
  { id: 'u-gone', name: 'Sipho Ntuli', active: false, roles: [{ role: { name: 'VIEWER' } }] },
  { id: 'u-client', name: 'Client Person', active: true, roles: [{ role: { name: 'CLIENT' } }] },
];

function serve(projects: unknown[]) {
  mockGet.mockReset().mockImplementation(async (path: string) => {
    if (path.startsWith('/users')) return USERS;
    if (path.startsWith('/projects')) return projects;
    return [];
  });
}
function Where() { const l = useLocation(); return <output data-testid="where">{l.search}</output>; }
const page = (at = '/projects') => render(<MemoryRouter initialEntries={[at]}><ToastProvider><Projects /><Where /></ToastProvider></MemoryRouter>);
const row = async (num: string) => (await screen.findByText(num)).closest('tr')!;

beforeEach(() => {
  auth.id = 'u-me'; auth.roles = ['STORE_CONTROLLER']; auth.permissions = [];
  mockPatch.mockReset().mockResolvedValue({}); mockPost.mockReset().mockResolvedValue({});
});

describe('Projects: Feature 23 findings', () => {
  it('F23-1: an emptied field is sent as null, so it clears', async () => {
    serve([P831]);
    page();
    await userEvent.click(within(await row('SAMPLE-831')).getByRole('button', { name: 'Edit' }));
    await userEvent.clear(screen.getByLabelText('Client'));
    await userEvent.clear(screen.getByLabelText('Project code'));
    await userEvent.clear(screen.getByLabelText('Start date'));
    await userEvent.click(screen.getByRole('button', { name: 'Save project' }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalled());
    const [path, body] = mockPatch.mock.calls[0]!;
    expect(path).toBe('/projects/SAMPLE-831');
    expect(body).toMatchObject({ client: null, code: null, startDate: null, description: null, notes: null, name: 'Chute liner replacement' });
    // Only an Admin chooses the manager; the store controller leaves it as it is.
    expect(body).not.toHaveProperty('managerId');
  });

  it('F23-2, F23-12: a duplicate number is shown once, on the number', async () => {
    serve([P831]);
    mockPost.mockRejectedValue({ code: 'CONFLICT', message: 'A project numbered SAMPLE-831 already exists.', details: { field: 'projectNumber' } });
    page();
    await userEvent.click((await screen.findAllByRole('button', { name: 'Add project' }))[0]!);
    await userEvent.type(screen.getByLabelText(/Project number/), 'SAMPLE-831');
    await userEvent.type(screen.getByLabelText(/Project name/), 'Second job');
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add project' }));
    // On the field alone: no summary or toast repeating it.
    expect(await screen.findAllByText('A project numbered SAMPLE-831 already exists.')).toHaveLength(1);
    expect(screen.getByLabelText(/Project number/)).toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByText('Cannot save')).not.toBeInTheDocument();
    expect(screen.queryByText('Could not save project')).not.toBeInTheDocument();
    expect(screen.queryByText('A project with this code already exists.')).not.toBeInTheDocument();
  });

  it('F23-12: a validation refusal naming a field highlights it', async () => {
    serve([]);
    mockPost.mockRejectedValue({ code: 'VALIDATION_ERROR', message: "Choose an active person as the project's manager.", details: { field: 'managerId' } });
    auth.roles = ['ADMIN'];
    page();
    await userEvent.click((await screen.findAllByRole('button', { name: /Add (your first )?project/ }))[0]!);
    await userEvent.type(screen.getByLabelText(/Project number/), 'SAMPLE-840');
    await userEvent.type(screen.getByLabelText(/Project name/), 'New job');
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add project' }));
    expect(await screen.findAllByText("Choose an active person as the project's manager.")).toHaveLength(1);
    expect(screen.getByLabelText('Project manager')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByText('Cannot save')).not.toBeInTheDocument();
  });

  it('F23-3: a manager without manage:projects edits only the status of their own project', async () => {
    auth.id = 'u-pm'; auth.roles = ['PROCUREMENT_MANAGER'];
    serve([P831, P832]);
    page();
    expect(within(await row('SAMPLE-832')).queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(within(await row('SAMPLE-831')).getByRole('button', { name: 'Archive' })).toBeEnabled();
    // The screen no longer promises a handover it can't offer.
    expect(screen.queryByText(/hand it on/)).toBeNull();
    await userEvent.click(within(await row('SAMPLE-831')).getByRole('button', { name: 'Edit' }));
    expect(screen.getByText('You manage this project')).toBeInTheDocument();
    expect(screen.getByLabelText('Client')).toBeDisabled();
    await userEvent.selectOptions(within(screen.getByRole('dialog')).getByLabelText('Status'), 'CANCELLED');
    await userEvent.click(screen.getByRole('button', { name: 'Save project' }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalledWith('/projects/SAMPLE-831', { status: 'CANCELLED' }));
  });

  it('F23-5: reopening asks why and sends it', async () => {
    auth.roles = ['ADMIN'];
    serve([P825]);
    page('/projects?active=false');
    await userEvent.click(within(await row('SAMPLE-825')).getByRole('button', { name: 'Edit' }));
    await userEvent.selectOptions(within(screen.getByRole('dialog')).getByLabelText('Status'), 'ACTIVE');
    await userEvent.click(screen.getByRole('button', { name: 'Save project' }));
    expect(await screen.findByText('Say why the project is being reopened.')).toBeInTheDocument();
    expect(mockPatch).not.toHaveBeenCalled();
    await userEvent.type(screen.getByLabelText(/Why reopen it/), 'Client added a phase');
    await userEvent.click(screen.getByRole('button', { name: 'Save project' }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalledWith('/projects/SAMPLE-825', expect.objectContaining({ status: 'ACTIVE', reason: 'Client added a phase' })));
  });

  it('F23-5: someone who may not close a project may not reopen one', async () => {
    serve([P825]);
    page('/projects?active=false');
    await userEvent.click(within(await row('SAMPLE-825')).getByRole('button', { name: 'Edit' }));
    expect(within(screen.getByRole('dialog')).getByRole('option', { name: 'Active' })).toBeDisabled();
    expect(screen.getByText('Only an Admin or the project’s manager reopens it.')).toBeInTheDocument();
  });

  it('F23-6: the picker offers active people only, and keeps the manager it has', async () => {
    auth.roles = ['ADMIN'];
    serve([{ ...P832, managerId: 'u-gone', manager: { id: 'u-gone', name: 'Sipho Ntuli' } }]);
    page();
    await userEvent.click(within(await row('SAMPLE-832')).getByRole('button', { name: 'Edit' }));
    const picker = await screen.findByLabelText('Project manager');
    await within(picker).findByRole('option', { name: 'Thabo Molefe' });
    expect(within(picker).getByRole('option', { name: 'Sipho Ntuli (inactive)' })).toBeInTheDocument();
    expect(within(picker).queryByRole('option', { name: 'Client Person' })).toBeNull();
    // And the manager it has stays chosen.
    expect(picker).toHaveValue('u-gone');
  });

  it('F23-9: statuses read as words', async () => {
    serve([P832]);
    page();
    expect(within(await row('SAMPLE-832')).getByText('On hold')).toBeInTheDocument();
    expect(screen.queryByText('ON_HOLD')).not.toBeInTheDocument();
  });

  it('F23-11: filters live in the address, and a closed status clears Active only', async () => {
    serve([P831, P825]);
    page('/projects?q=tank&active=false');
    expect(screen.getByLabelText('Search')).toHaveValue('tank');
    expect(await row('SAMPLE-825')).toBeInTheDocument();
    expect(screen.queryByText('SAMPLE-831')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Clear/ }));
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'COMPLETED');
    expect(screen.getByTestId('where').textContent).toBe('?status=COMPLETED&active=false');
    expect(await row('SAMPLE-825')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Active only' })).not.toBeChecked();
  });

  it('F23-11: a link to a closed status shows those projects', async () => {
    serve([P831, P825]);
    page('/projects?status=COMPLETED');
    expect(await row('SAMPLE-825')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Active only' })).not.toBeChecked();
    // Ticking Active only again lets go of the closed status.
    await userEvent.click(screen.getByRole('checkbox', { name: 'Active only' }));
    expect(screen.getByTestId('where').textContent).toBe('');
    expect(await row('SAMPLE-831')).toBeInTheDocument();
  });

  it('F23-3: close:project without manage:projects closes a project it does not manage', async () => {
    auth.roles = ['VIEWER']; auth.permissions = ['close:project'];
    serve([P832]);
    page();
    await userEvent.click(within(await row('SAMPLE-832')).getByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText('Client')).toBeDisabled();
    // Not its manager, so not called one.
    expect(screen.getByText('You may close this project')).toBeInTheDocument();
    expect(screen.queryByText('You manage this project')).toBeNull();
    await userEvent.selectOptions(within(screen.getByRole('dialog')).getByLabelText('Status'), 'CANCELLED');
    await userEvent.click(screen.getByRole('button', { name: 'Save project' }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalledWith('/projects/SAMPLE-832', { status: 'CANCELLED' }));
  });

  it('F23-12: a status the page does not know is ignored, and said so', async () => {
    serve([P831]);
    page('/projects?status=bogus');
    expect(await screen.findByText("That link's status isn't one of the five")).toBeInTheDocument();
    expect(await row('SAMPLE-831')).toBeInTheDocument();
  });
});
