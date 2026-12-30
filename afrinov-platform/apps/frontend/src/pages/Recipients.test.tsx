// Counter PINs on Recipients (ADR-034): the person types their own PIN twice;
// the store controller resets or unlocks it.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

const { mockGet, mockPost, mockPut, mockPatch, auth } = vi.hoisted(() => ({
  mockGet: vi.fn(), mockPost: vi.fn(), mockPut: vi.fn(), mockPatch: vi.fn(), auth: { roles: ['STORE_CONTROLLER'] },
}));
vi.mock('../api/client', () => ({
  api: { get: mockGet, post: mockPost, put: mockPut, patch: mockPatch },
  isApiError: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e,
}));
vi.mock('../auth', () => ({ useAuth: () => ({ user: { roles: auth.roles } }) }));

const { Recipients } = await import('./Recipients');
const { formatNumber } = await import('../lib/format');
const { ToastProvider } = await import('../components/Toast');

const LIST = [
  { id: 'r-1', name: 'Lerato Dube', type: 'WORKER', active: true, pinSet: false, pinLocked: false, pinFailedTries: 0 },
  { id: 'r-2', name: 'Sabelo Mkhize', type: 'WORKER', active: true, pinSet: true, pinLocked: true, pinFailedTries: 5, pinUnlocks30d: 4 },
  { id: 'r-3', name: 'Forklift 3', type: 'MACHINE', active: true },
];

/** The address as the page leaves it, so a test can see what a reload would keep. */
function Address() {
  const { search } = useLocation();
  return <output aria-label="address">{search}</output>;
}

function renderPage(path = '/recipients', first = 'Lerato Dube') {
  render(<MemoryRouter initialEntries={[path]}><ToastProvider><Recipients /><Address /></ToastProvider></MemoryRouter>);
  return screen.findByText(first);
}
const rowOf = (name: string) => screen.getByText(name).closest('tr')!;
const type = (digits: string) => { for (const d of digits) fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: d })); };

describe('Recipients counter PINs', () => {
  beforeEach(() => {
    auth.roles = ['STORE_CONTROLLER'];
    mockGet.mockReset().mockImplementation(async (path: string) => (path.startsWith('/recipients') ? LIST : []));
    mockPost.mockReset().mockResolvedValue({});
    mockPut.mockReset().mockResolvedValue({});
    mockPatch.mockReset().mockResolvedValue({});
  });

  it('shows each person’s PIN state, and none for a machine', async () => {
    await renderPage();
    expect(within(rowOf('Lerato Dube')).getByText('Not set')).toBeInTheDocument();
    expect(within(rowOf('Sabelo Mkhize')).getByText('Locked')).toBeInTheDocument();
    expect(within(rowOf('Forklift 3')).queryByRole('button', { name: 'Set PIN' })).not.toBeInTheDocument();
    // Repeated unlocks are shown (E6).
    expect(within(rowOf('Sabelo Mkhize')).getByText('Unlocked 4× in 30 days')).toBeInTheDocument();
    expect(within(rowOf('Lerato Dube')).queryByText(/Unlocked/)).not.toBeInTheDocument();
  });

  it('tells the store how to set up a contractor’s staff, so nobody shares a PIN (E9)', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Add recipient' }));
    fireEvent.change(within(screen.getByRole('dialog')).getByLabelText(/^Type/), { target: { value: 'CONTRACTOR' } });
    expect(screen.getByText(/Add each person who collects as their own contractor/)).toBeInTheDocument();
  });

  it('sets a PIN typed twice by the person, refusing an easy one first', async () => {
    await renderPage();
    fireEvent.click(within(rowOf('Lerato Dube')).getByRole('button', { name: 'Set PIN' }));
    expect(screen.getByRole('dialog', { name: 'Lerato, choose a PIN' })).toBeInTheDocument();
    // Every kind refused, a run, one digit repeated and a pair repeated, with one message naming all three (F20-10).
    for (const easy of ['1234', '0000', '1212']) {
      type(easy);
      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
      expect(screen.getByText('That PIN is too easy to guess. Choose one that is not a run like 1234, the same digit repeated, or a pair repeated like 1212.')).toBeInTheDocument();
      expect(screen.getByRole('dialog', { name: 'Lerato, choose a PIN' })).toBeInTheDocument();
    }
    type('4719');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('dialog', { name: 'Enter it again' })).toBeInTheDocument();
    type('4791');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Set PIN' }));
    expect(screen.getByText('The two PINs don’t match. Start again.')).toBeInTheDocument();
    expect(mockPut).not.toHaveBeenCalled();
    type('4719');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    type('4719');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Set PIN' }));
    await screen.findByRole('dialog', { name: 'PIN set for Lerato Dube' });
    expect(mockPut).toHaveBeenCalledWith('/recipients/r-1/pin', { pin: '4719' });
  });

  it('unlocks a locked PIN, and resets one only with a reason', async () => {
    await renderPage();
    fireEvent.click(within(rowOf('Sabelo Mkhize')).getByRole('button', { name: 'Unlock' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/recipients/r-2/pin/unlock'));

    fireEvent.click(within(rowOf('Sabelo Mkhize')).getByRole('button', { name: 'Reset' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Reset PIN' }));
    expect(screen.getByText('Say why the PIN is reset.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Why\?/), { target: { value: 'Forgot it' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Reset PIN' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/recipients/r-2/pin/reset', { reason: 'Forgot it' }));
  });
});

// The Feature 20 review: F20-1 to F20-9 on the page (F20-10 above).
describe('Recipients, as reviewed in Feature 20', () => {
  const PEOPLE = [
    { id: 'p-1', name: 'Thandiwe Mabaso', type: 'WORKER', active: true, notes: 'Employee 1057', pinSet: true, pinLocked: false, userId: 'u-thandiwe',
      toolsOut: [{ unit: 'each', out: 1, overdue: 1 }], labourRateId: 'lr-w', labourRate: { id: 'lr-w', role: 'Welder', active: true } },
    { id: 'p-2', name: 'Sipho Mokoena', type: 'WORKER', active: true, notes: 'Employee 1042', pinSet: true, pinLocked: false, toolsOut: [], userId: 'u-sipho' },
    { id: 'p-3', name: 'Musa Ngcobo (KTS Rigging)', type: 'CONTRACTOR', active: true, pinSet: true, pinLocked: false,
      toolsOut: [{ unit: 'each', out: 2, overdue: 0 }, { unit: 'm', out: 12.5, overdue: 0 }],
      labourRateId: 'lr-r', labourRate: { id: 'lr-r', role: 'Rigger', active: false } },
    { id: 'p-4', name: 'Pieter van Wyk', type: 'WORKER', active: false, notes: 'Left in November 2026', pinSet: false, pinLocked: false, toolsOut: [] },
    { id: 'p-5', name: 'Forklift FL-2', type: 'MACHINE', active: true, toolsOut: [] },
  ];
  const TRADES = [{ id: 'lr-w', role: 'Welder' }, { id: 'lr-f', role: 'Fitter' }];

  beforeEach(() => {
    auth.roles = ['STORE_CONTROLLER'];
    mockGet.mockReset().mockImplementation(async (path: string) => (path.startsWith('/recipients') ? PEOPLE : path === '/trades' ? TRADES : []));
    mockPost.mockReset().mockResolvedValue({});
    mockPut.mockReset().mockResolvedValue({});
    mockPatch.mockReset().mockResolvedValue({});
  });
  const open = (path?: string) => renderPage(path, 'Thandiwe Mabaso');

  it('asks before deactivating someone with tools out, and says what happens to them (F20-1)', async () => {
    await open();
    fireEvent.click(within(rowOf('Thandiwe Mabaso')).getByRole('button', { name: 'Deactivate' }));
    const dialog = screen.getByRole('dialog', { name: 'Deactivate Thandiwe Mabaso?' });
    expect(within(dialog).getByText(/still has 1 tool out, 1 overdue/)).toBeInTheDocument();
    expect(mockPatch).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Deactivate anyway' }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalledWith('/recipients/p-1', { active: false, confirmToolsOut: true }));
  });

  it('deactivates someone with nothing out at once, and asks when the server counts a tool the page had not (F20-1)', async () => {
    await open();
    mockPatch.mockRejectedValueOnce({ code: 'CONFLICT', message: 'Sipho Mokoena still has 1 tool out: DR-02 Drill. Check them in first, or confirm to deactivate anyway.', details: { confirm: 'TOOLS_OUT' } });
    fireEvent.click(within(rowOf('Sipho Mokoena')).getByRole('button', { name: 'Deactivate' }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalledWith('/recipients/p-2', { active: false }));
    expect(await screen.findByRole('dialog', { name: 'Deactivate Sipho Mokoena?' })).toHaveTextContent('DR-02 Drill');
  });

  it('keeps an inactive recipient with tools out in view (F20-1)', async () => {
    mockGet.mockImplementation(async (path: string) => (path.startsWith('/recipients')
      ? PEOPLE.map((p) => (p.id === 'p-1' ? { ...p, active: false } : p)) : []));
    await open();
    expect(within(rowOf('Thandiwe Mabaso')).getByText('Inactive')).toBeInTheDocument();
    expect(screen.queryByText('Pieter van Wyk')).not.toBeInTheDocument();
  });

  it('warns that a person made a machine loses their PIN, trade and account, and confirms it on save (F20-2)', async () => {
    await open();
    fireEvent.click(within(rowOf('Thandiwe Mabaso')).getByRole('button', { name: 'Edit' }));
    const drawer = screen.getByRole('dialog');
    fireEvent.change(within(drawer).getByLabelText(/^Type/), { target: { value: 'MACHINE' } });
    expect(within(drawer).getByText('This takes away Thandiwe’s counter PIN, trade (Welder) and user account')).toBeInTheDocument();
    expect(within(drawer).getByText(/won’t bring them back/)).toBeInTheDocument();
    fireEvent.click(within(drawer).getByRole('button', { name: 'Save as a machine' }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalledWith('/recipients/p-1', expect.objectContaining({ type: 'MACHINE', confirmDropPerson: true })));
  });

  it('shows what the server says goes when it saw more than the form, and confirms on the next save (F20-2)', async () => {
    await open();
    mockPatch.mockRejectedValueOnce({ code: 'CONFLICT', message: 'Saving Pieter…', details: { confirm: 'DROP_PERSON', drops: ['counter PIN'] } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show inactive' }));
    fireEvent.click(within(rowOf('Pieter van Wyk')).getByRole('button', { name: 'Edit' }));
    const drawer = screen.getByRole('dialog');
    fireEvent.change(within(drawer).getByLabelText(/^Type/), { target: { value: 'SITE' } });
    // Nothing to lose as far as the form knew.
    fireEvent.click(within(drawer).getByRole('button', { name: 'Save changes' }));
    expect(await within(drawer).findByText('This takes away Pieter’s counter PIN')).toBeInTheDocument();
    expect(mockPatch).toHaveBeenLastCalledWith('/recipients/p-4', expect.not.objectContaining({ confirmDropPerson: true }));
    fireEvent.click(within(drawer).getByRole('button', { name: 'Save as a site' }));
    await waitFor(() => expect(mockPatch).toHaveBeenLastCalledWith('/recipients/p-4', expect.objectContaining({ type: 'SITE', confirmDropPerson: true })));
  });

  it('never adds tools in metres to tools counted each (F20-3)', async () => {
    await open();
    expect(within(rowOf('Musa Ngcobo (KTS Rigging)')).getByText(`2 + ${formatNumber(12.5)} m`)).toBeInTheDocument();
  });

  it('shows HR the tools out with no dead links, and no PIN column (F20-3, F20-5)', async () => {
    auth.roles = ['HR'];
    await open();
    expect(screen.queryByRole('columnheader', { name: 'Counter PIN' })).not.toBeInTheDocument();
    expect(within(rowOf('Thandiwe Mabaso')).getByText('1')).toBeInTheDocument();
    expect(within(rowOf('Thandiwe Mabaso')).getByText('1 overdue')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '1' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Used this month' })).not.toBeInTheDocument();
  });

  it('links the tools and stock used for those who can open them (F20-3)', async () => {
    auth.roles = ['VIEWER'];
    await open();
    expect(within(rowOf('Thandiwe Mabaso')).getByRole('link', { name: '1' })).toHaveAttribute('href', '/tools?q=Thandiwe%20Mabaso');
    expect(within(rowOf('Thandiwe Mabaso')).getByRole('link', { name: 'Used this month' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Return stock' })).not.toBeInTheDocument();
  });

  it('lets the Workshop Manager set a person’s trade, and nothing else (F20-4)', async () => {
    auth.roles = ['WORKSHOP_MANAGER'];
    await open();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(within(rowOf('Forklift FL-2')).queryByRole('button', { name: /trade/ })).not.toBeInTheDocument();
    fireEvent.click(within(rowOf('Sipho Mokoena')).getByRole('button', { name: 'Set Sipho Mokoena’s trade' }));
    const dialog = screen.getByRole('dialog', { name: 'Sipho Mokoena’s trade' });
    await within(dialog).findByRole('option', { name: 'Fitter' });
    fireEvent.change(within(dialog).getByLabelText('Trade'), { target: { value: 'lr-f' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save trade' }));
    await waitFor(() => expect(mockPut).toHaveBeenCalledWith('/recipients/p-2/trade', { labourRateId: 'lr-f' }));
  });

  it('finds a recipient by the notes, and keeps the filters in the link (F20-6)', async () => {
    await renderPage('/recipients?q=1042&inactive=1', 'Sipho Mokoena');
    expect(screen.getByLabelText(/Search/i)).toHaveValue('1042');
    expect(screen.getByText('Sipho Mokoena')).toBeInTheDocument();
    expect(screen.queryByText('Musa Ngcobo (KTS Rigging)')).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Show inactive' })).toBeChecked();
    // A change goes back into the address, beside what was there.
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'WORKER' } });
    const kept = () => [...new URLSearchParams(screen.getByRole('status', { name: 'address' }).textContent ?? '')].sort();
    expect(kept()).toEqual([['inactive', '1'], ['q', '1042'], ['type', 'WORKER']]);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show inactive' }));
    expect(kept()).toEqual([['q', '1042'], ['type', 'WORKER']]);
  }, 10_000);

  it('ignores a type in the address that is not one, such as toString', async () => {
    await renderPage('/recipients?type=toString', 'Sipho Mokoena');
    expect(screen.getByLabelText('Type')).toHaveValue('');
  });

  it('asks only for the accounts this recipient may be linked to (F20-7)', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Add recipient' }));
    await waitFor(() => expect(mockGet.mock.calls.map((c) => c[0])).toContain('/users/lookup?forRecipient=new'));
  });

  it('marks a retired trade in the list (F20-9)', async () => {
    await open();
    expect(within(rowOf('Musa Ngcobo (KTS Rigging)')).getByText('No longer in use')).toBeInTheDocument();
    expect(within(rowOf('Thandiwe Mabaso')).queryByText('No longer in use')).not.toBeInTheDocument();
  });

  it('puts the notes under the name, with no Status or Notes column (F20-8)', async () => {
    await open();
    expect(within(rowOf('Thandiwe Mabaso')).getByText('Employee 1057')).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Notes' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Status' })).not.toBeInTheDocument();
  });
});
