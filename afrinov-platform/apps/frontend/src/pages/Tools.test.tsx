import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { today } from '../lib/dates';
import { addDays } from '../lib/toolLoans';

const { mockGet, mockPost, perms, settings } = vi.hoisted(() => ({
  mockGet: vi.fn(), mockPost: vi.fn(),
  perms: { lend: true, extend: false, adjust: true, reports: true },
  settings: {} as Record<string, unknown>,
}));
vi.mock('../api/client', () => ({
  api: { get: mockGet, post: mockPost },
  isApiError: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e,
}));
vi.mock('../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: (p: string) => (p === 'tools:lend' && perms.lend) || (p === 'tools:extend' && perms.extend) || (p === 'inventory:adjust' && perms.adjust) || (p === 'reports:view' && perms.reports) }),
  useIsAdmin: () => false,
}));
const signedIn = vi.hoisted(() => ({ roles: ['STORE_CONTROLLER'] as string[] }));
vi.mock('../auth', () => ({ useAuth: () => ({ user: { roles: signedIn.roles } }) }));

const { Tools } = await import('./Tools');
const { ToastProvider } = await import('../components/Toast');

/** A day `offset` days from today, so the loans stay as old as the tests say. */
const at = (offset: number) => addDays(today(), offset);
const loan = (loanId: string, recipientName: string, out: string, daysLate: number, state: string) => ({
  loanId, slipId: 's-1', recipientId: `r-${recipientName}`, recipientName, projectNumber: 'AFRI-1325', locationId: 'l-1', locationName: 'Stores',
  quantity: out, out, checkedOutAt: `${at(-10)}T08:00:00.000Z`, checkedOutBy: 'Vusi', note: null,
  daysOut: 10, dueOn: at(-daysLate), daysLate, state, overdue: daysLate > 0, extensions: [],
});
const TOOLS = [
  { materialId: 'm-drill', sku: 'TL-0002', name: 'Makita Hand Drill', serialNumber: '34322', unitOfMeasure: 'each', inStore: '0', onLoan: '1', owned: '1', locations: [],
    loans: [loan('t-1', 'Khodani', '1', 20, 'NEEDS_DECISION')] },
  { materialId: 'm-scraper', sku: 'TL-0004', name: 'Scraper', serialNumber: null, unitOfMeasure: 'each', inStore: '8', onLoan: '3', owned: '11',
    locations: [{ locationId: 'l-1', locationName: 'Stores', quantity: '8' }], loans: [loan('t-2', 'Bukho', '2', 5, 'OVERDUE'), loan('t-3', 'Sabelo', '1', -3, 'ON_LOAN')] },
  { materialId: 'm-saw', sku: 'TL-0007', name: 'Saw Cutter', serialNumber: null, unitOfMeasure: 'each', inStore: '1', onLoan: '0', owned: '1',
    locations: [{ locationId: 'l-1', locationName: 'Stores', quantity: '1' }], loans: [] },
];

function renderPage(url = '/tools') {
  render(<MemoryRouter initialEntries={[url]}><ToastProvider><Tools /></ToastProvider></MemoryRouter>);
}
const row = (name: string) => screen.getByText(name).closest('tr')!;
const rowNames = () => screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('link')[0]!.textContent);

async function openCheckOut(recipientId: string) {
  renderPage();
  await screen.findByText('Saw Cutter');
  fireEvent.click(within(row('Saw Cutter')).getByRole('button', { name: 'Check out' }));
  const drawer = await screen.findByRole('dialog');
  await waitFor(() => expect(within(drawer).getByRole('option', { name: 'Sabelo' })).toBeInTheDocument());
  fireEvent.change(within(drawer).getByLabelText('Checked out to', { exact: false }), { target: { value: recipientId } });
  return drawer;
}

describe('Tools page', () => {
  beforeEach(() => {
    perms.lend = true;
    perms.extend = false;
    perms.adjust = true;
    for (const k of Object.keys(settings)) delete settings[k];
    mockGet.mockReset().mockImplementation(async (path: string) => {
      if (path === '/tools') return TOOLS;
      if (path.startsWith('/settings/values')) return settings;
      if (path.startsWith('/recipients')) {
        return [{ id: 'r-Sabelo', name: 'Sabelo', type: 'WORKER' }, { id: 'r-Bukho', name: 'Bukho', type: 'CONTRACTOR' }, { id: 'r-Khodani', name: 'Khodani', type: 'WORKER' }];
      }
      if (path.startsWith('/projects')) return [{ projectNumber: 'AFRI-1325', name: 'Northam' }];
      return [];
    });
    mockPost.mockReset().mockResolvedValue({});
  });

  // System audit B2: a damaged tool is held until the store repairs or writes it off.
  it('shows a tool held for repair, offers no check-out of it, and lets the store mark it repaired', async () => {
    const held = { ...TOOLS[2]!, heldForRepair: '1', locations: [{ locationId: 'l-1', locationName: 'Stores', quantity: '1', heldForRepair: '1' }],
      repairs: [{ id: 'rep-1', locationId: 'l-1', locationName: 'Stores', quantity: '1', note: 'Blade cracked', reportedAt: `${at(-1)}T08:00:00.000Z`, reportedBy: 'Vusi', writeOffWaiting: false }] };
    mockGet.mockImplementation(async (path: string) => (path === '/tools' ? [TOOLS[0], TOOLS[1], held] : path.startsWith('/settings/values') ? settings : []));
    mockPost.mockResolvedValue({ id: 'rep-1', resolution: 'REPAIRED' });
    renderPage();
    await screen.findByText('Saw Cutter');
    expect(within(row('Saw Cutter')).getByText('1 each held for repair')).toBeInTheDocument();
    expect(within(row('Saw Cutter')).queryByRole('button', { name: 'Check out' })).not.toBeInTheDocument();
    fireEvent.click(within(row('Saw Cutter')).getByRole('button', { name: 'Mark Saw Cutter at Stores repaired' }));
    const drawer = await screen.findByRole('dialog');
    fireEvent.click(within(drawer).getByRole('button', { name: 'Mark repaired' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/tools/repairs/rep-1/repaired', { note: undefined }, { idempotencyKey: expect.any(String) }));
    expect(await screen.findByText('1 each of Saw Cutter repaired: it can be lent again')).toBeInTheDocument();
  });

  it('asks why before writing off a held tool, and says when the write-off waits for approval', async () => {
    const held = { ...TOOLS[2]!, heldForRepair: '1', locations: [{ locationId: 'l-1', locationName: 'Stores', quantity: '1', heldForRepair: '1' }],
      repairs: [{ id: 'rep-1', locationId: 'l-1', locationName: 'Stores', quantity: '1', note: null, reportedAt: `${at(-1)}T08:00:00.000Z`, reportedBy: 'Vusi', writeOffWaiting: false }] };
    mockGet.mockImplementation(async (path: string) => (path === '/tools' ? [held] : path.startsWith('/settings/values') ? settings : []));
    mockPost.mockResolvedValue({ id: 'rep-1', status: 'PENDING_APPROVAL', requestId: 'req-1' });
    renderPage();
    await screen.findByText('Saw Cutter');
    fireEvent.click(within(row('Saw Cutter')).getByRole('button', { name: 'Write off Saw Cutter at Stores' }));
    const drawer = await screen.findByRole('dialog');
    fireEvent.click(within(drawer).getByRole('button', { name: 'Write off' }));
    expect(await within(drawer).findByText('Say why it can’t be repaired.')).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
    fireEvent.change(within(drawer).getByLabelText(/Why it can/), { target: { value: 'Motor burnt out' } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Write off' }));
    expect(await screen.findByText(/waits for someone else to approve it under Write-offs to approve; until then it stays held/)).toBeInTheDocument();
  });

  // ADR-045: a tool's write-off shows where it stands, and nothing about the tool can be changed until it is decided.
  it('shows a held tool\'s write-off sent back for changes, linked to it, with no repair buttons', async () => {
    const held = { ...TOOLS[2]!, heldForRepair: '1', locations: [{ locationId: 'l-1', locationName: 'Stores', quantity: '1', heldForRepair: '1' }],
      repairs: [{ id: 'rep-1', locationId: 'l-1', locationName: 'Stores', quantity: '1', note: null, reportedAt: `${at(-1)}T08:00:00.000Z`, reportedBy: 'Vusi', writeOffWaiting: true, writeOffStatus: 'CHANGES_REQUESTED' }] };
    mockGet.mockImplementation(async (path: string) => (path === '/tools' ? [held] : path.startsWith('/settings/values') ? settings : []));
    renderPage();
    await screen.findByText('Saw Cutter');
    const link = within(row('Saw Cutter')).getByRole('link', { name: 'Write-off sent back for changes: Saw Cutter at Stores' });
    expect(link).toHaveAttribute('href', '/stock/write-offs?status=CHANGES_REQUESTED');
    expect(within(row('Saw Cutter')).queryByRole('button', { name: /repaired|Write off/ })).not.toBeInTheDocument();
  });

  it('shows a loan\'s lost tools waiting and sent back apart', async () => {
    const lost = { ...TOOLS[1]!, loans: [{ ...loan('t-2', 'Bukho', '3', 5, 'OVERDUE'), lostWaiting: '3', lostSentBack: '1' }] };
    mockGet.mockImplementation(async (path: string) => (path === '/tools' ? [lost] : path.startsWith('/settings/values') ? settings : []));
    renderPage();
    await screen.findByText('Scraper');
    expect(within(row('Scraper')).getByRole('link', { name: '2 each lost: write-off waiting for approval: Scraper with Bukho' })).toHaveAttribute('href', '/stock/write-offs?status=PENDING');
    expect(within(row('Scraper')).getByRole('link', { name: '1 each lost: write-off sent back for changes: Scraper with Bukho' })).toHaveAttribute('href', '/stock/write-offs?status=CHANGES_REQUESTED');
  });

  it('shows what is in store, who has the rest, until when, and the serial numbers', async () => {
    renderPage();
    await screen.findByText('Scraper');
    expect(within(row('Scraper')).getByText('Bukho')).toBeInTheDocument();
    expect(within(row('Scraper')).getByText(/2 each since/)).toBeInTheDocument();
    expect(within(row('Makita Hand Drill')).getByText('TL-0002 · S/N 34322')).toBeInTheDocument();
    expect(screen.getByText('3 of 3 tools · 4 each out · 3 each overdue · 1 each to decide on')).toBeInTheDocument();
    expect(within(row('Scraper')).getByText('Overdue')).toBeInTheDocument();
    expect(within(row('Scraper')).getByText(/5 days late/)).toBeInTheDocument();
    expect(within(row('Scraper')).getByText('On loan')).toBeInTheDocument();
    expect(within(row('Scraper')).getByText(/due in 3 days/)).toBeInTheDocument();
    expect(within(row('Makita Hand Drill')).getByText('Needs a decision')).toBeInTheDocument();
  });

  it('opens on the overdue tools when the Dashboard links there, the most overdue first', async () => {
    renderPage('/tools?view=overdue');
    await screen.findByText('Scraper');
    expect(screen.getByLabelText('Show')).toHaveValue('overdue');
    expect(rowNames()).toEqual(['Makita Hand Drill', 'Scraper']);
  });

  it('lists only the loans that need a decision', async () => {
    renderPage('/tools?view=decide');
    await screen.findByText('Makita Hand Drill');
    expect(screen.queryByText('Scraper')).not.toBeInTheDocument();
  });

  it('filters to the tools out now, and finds a tool by who has it or its project', async () => {
    renderPage();
    await screen.findByText('Scraper');
    expect(screen.getByRole('option', { name: 'Checked out' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'out' } });
    expect(screen.queryByText('Saw Cutter')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'all' } });
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'bukho' } });
    expect(screen.getByText('Scraper')).toBeInTheDocument();
    expect(screen.queryByText('Makita Hand Drill')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'afri-1325' } });
    expect(screen.getByText('Makita Hand Drill')).toBeInTheDocument();
    expect(screen.queryByText('Saw Cutter')).not.toBeInTheDocument();
  });

  it('checks a tool out from its row to a person, one by default, due back after the loan period', async () => {
    const drawer = await openCheckOut('r-Sabelo');
    expect(within(drawer).getByLabelText('Due back', { exact: false })).toHaveValue(at(7));
    expect(within(drawer).getByText(/From the 7-day loan period/)).toBeInTheDocument();
    fireEvent.click(within(drawer).getByRole('button', { name: 'Check out' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/tools/check-out', {
      recipientId: 'r-Sabelo', projectNumber: undefined, note: undefined, dueOn: at(7), overrideReason: undefined,
      lines: [{ materialId: 'm-saw', locationId: 'l-1', quantity: 1 }],
    }, { idempotencyKey: expect.any(String) }));
    expect(await screen.findByText(/^Checked out 1 each of Saw Cutter to Sabelo, due back /)).toBeInTheDocument();
  });

  it('refuses a due date past the longest loan', async () => {
    const drawer = await openCheckOut('r-Sabelo');
    fireEvent.change(within(drawer).getByLabelText('Due back', { exact: false }), { target: { value: at(31) } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Check out' }));
    expect(await within(drawer).findByText('Cannot check out')).toBeInTheDocument();
    expect(within(drawer).getAllByText(/^The latest due date is /).length).toBeGreaterThan(0);
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('names the overdue tools of the person taking more, and lends only with a reason', async () => {
    const drawer = await openCheckOut('r-Bukho');
    expect(within(drawer).getByText('Bukho has an overdue tool')).toBeInTheDocument();
    expect(within(drawer).getByText(/Scraper \(TL-0004\), 2 each: due .*, 5 days late/)).toBeInTheDocument();
    fireEvent.click(within(drawer).getByRole('button', { name: 'Check out' }));
    expect(await within(drawer).findByText('Say why tools are lent to Bukho while they have an overdue tool.')).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
    fireEvent.change(within(drawer).getByLabelText('Reason to lend anyway', { exact: false }), { target: { value: 'Second crew' } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Check out' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/tools/check-out', expect.objectContaining({ recipientId: 'r-Bukho', overrideReason: 'Second crew' }), { idempotencyKey: expect.any(String) }));
  });

  it('will not lend to a contractor with an overdue tool when the store blocks it', async () => {
    settings['inventory.toolOverdueCheckout'] = 'block-contractors';
    const drawer = await openCheckOut('r-Bukho');
    expect(await within(drawer).findByText(/before lending more/)).toBeInTheDocument();
    expect(within(drawer).getByRole('button', { name: 'Check out' })).toBeDisabled();
    expect(within(drawer).queryByLabelText('Reason to lend anyway', { exact: false })).not.toBeInTheDocument();
  });

  it('changes a due date to a later one with a reason, retry-safe', async () => {
    perms.extend = true;
    renderPage();
    await screen.findByText('Scraper');
    fireEvent.click(within(row('Scraper')).getByRole('button', { name: 'Change the due date of Scraper for Bukho' }));
    const drawer = await screen.findByRole('dialog');
    expect(within(drawer).getByLabelText('New due date', { exact: false })).toHaveValue(at(7));
    fireEvent.click(within(drawer).getByRole('button', { name: 'Change due date' }));
    expect(await within(drawer).findByText('Say why the due date is changing.')).toBeInTheDocument();
    fireEvent.change(within(drawer).getByLabelText('Why the date is changing', { exact: false }), { target: { value: 'Shutdown over-ran' } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Change due date' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith(
      '/tools/loans/t-2/due-date', { dueOn: at(7), reason: 'Shutdown over-ran' }, { idempotencyKey: expect.any(String) },
    ));
    expect(await screen.findByText(/^Scraper with Bukho is now due back /)).toBeInTheDocument();
  });

  it('moves a due date earlier too, but not to the same day or before today', async () => {
    perms.extend = true;
    renderPage();
    await screen.findByText('Scraper');
    fireEvent.click(within(row('Scraper')).getByRole('button', { name: 'Change the due date of Scraper for Sabelo' }));
    const drawer = await screen.findByRole('dialog');
    const date = within(drawer).getByLabelText('New due date', { exact: false });
    expect(date).toHaveAttribute('min', today());
    fireEvent.change(within(drawer).getByLabelText('Why the date is changing', { exact: false }), { target: { value: 'Wrong day picked' } });
    fireEvent.change(date, { target: { value: at(3) } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Change due date' }));
    expect(await within(drawer).findByText(/already due back on/)).toBeInTheDocument();
    fireEvent.change(date, { target: { value: at(-1) } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Change due date' }));
    expect(await within(drawer).findByText('The due date cannot be before today.')).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
    fireEvent.change(date, { target: { value: at(1) } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Change due date' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith(
      '/tools/loans/t-3/due-date', { dueOn: at(1), reason: 'Wrong day picked' }, { idempotencyKey: expect.any(String) },
    ));
  });

  it('checks a tool in, asking what happened when it was lost', async () => {
    renderPage();
    await screen.findByText('Makita Hand Drill');
    fireEvent.click(within(row('Makita Hand Drill')).getByRole('button', { name: 'Check in' }));
    const drawer = await screen.findByRole('dialog');
    expect(within(drawer).getByLabelText('Back now')).toHaveValue('1');
    fireEvent.change(within(drawer).getByLabelText('Back now'), { target: { value: '2' } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Check in' }));
    expect(await within(drawer).findByText('Some check-outs get back more than is out.')).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
    fireEvent.change(within(drawer).getByLabelText('Back now'), { target: { value: '1' } });
    fireEvent.change(within(drawer).getByLabelText('Condition'), { target: { value: 'LOST' } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Check in' }));
    expect(await within(drawer).findByText('Say what happened to a lost tool.')).toBeInTheDocument();
    fireEvent.change(within(drawer).getByLabelText('What happened', { exact: false }), { target: { value: 'Left on site' } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Check in' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/tools/check-in', { lines: [{ loanId: 't-1', quantity: 1, condition: 'LOST', note: 'Left on site' }] }, { idempotencyKey: expect.any(String) }));
  });

  // ADR-028: a lost tool over the write-off limit waits for someone else's approval.
  it('says when writing off a lost tool waits for approval', async () => {
    mockPost.mockResolvedValue({ returnIds: [], writeOffIds: [], writeOffRequestIds: ['req-1'], heldLoanIds: ['t-1'] });
    renderPage();
    await screen.findByText('Makita Hand Drill');
    fireEvent.click(within(row('Makita Hand Drill')).getByRole('button', { name: 'Check in' }));
    const drawer = await screen.findByRole('dialog');
    fireEvent.change(within(drawer).getByLabelText('Condition'), { target: { value: 'LOST' } });
    fireEvent.change(within(drawer).getByLabelText('What happened', { exact: false }), { target: { value: 'Left on site' } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Check in' }));
    // It stays on loan, so it is not reported as checked in (Qodo, PR #151).
    expect(await screen.findByText('Nothing checked in yet: writing off 1 each of Makita Hand Drill, lost, waits for someone else to approve it under Write-offs to approve; until then it stays on loan.')).toBeInTheDocument();
  });

  // Lost writes the tool off: the store's to do, not a borrower's (adjust:inventory).
  it('offers Lost only to those who may write stock off', async () => {
    perms.adjust = false;
    renderPage();
    await screen.findByText('Makita Hand Drill');
    fireEvent.click(within(row('Makita Hand Drill')).getByRole('button', { name: 'Check in' }));
    const condition = within(await screen.findByRole('dialog')).getByLabelText('Condition');
    expect(within(condition).getAllByRole('option').map((o) => o.textContent)).toEqual(['Good', 'Damaged']);
  });

  it('offers no check-out, check-in or extension without permission', async () => {
    perms.lend = false;
    renderPage();
    await screen.findByText('Scraper');
    expect(screen.queryByRole('button', { name: /Check (out|in)/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Extend/ })).not.toBeInTheDocument();
  });

  // Tools lists active tools, in the Tools category only (ADR-031).
  it('says what it counts, and links to every tool on Materials', async () => {
    renderPage();
    expect(await screen.findByRole('link', { name: 'Every tool is on Materials' })).toHaveAttribute('href', '/materials?section=TOOLS');
    expect(screen.getByText(/Tooling, PPE & Electrical category/)).toBeInTheDocument();
  });
});

// cubic, PR #259: Tools reads GET /tools, behind view:reports, so a role without it is told so first.
describe('Tools: roles that do not read the stock reports', () => {
  it('tells HR it is not for their role, and reads nothing', async () => {
    perms.reports = false;
    mockGet.mockReset().mockResolvedValue([]);
    try {
      renderPage();
      expect(await screen.findByText("Your role cannot see the store's tools")).toBeInTheDocument();
      expect(mockGet).not.toHaveBeenCalled();
    } finally {
      perms.reports = true;
    }
  });
});

describe('Tools: a client’s person', () => {
  // cubic, PR #259: a client's person can't reach Job cards, so the notice sends them to Quality Control.
  it('points a client to Quality Control, not Job cards', async () => {
    perms.reports = false;
    signedIn.roles = ['CLIENT'];
    mockGet.mockReset().mockResolvedValue([]);
    try {
      renderPage();
      expect(await screen.findByRole('link', { name: 'Quality Control' })).toHaveAttribute('href', '/quality');
      expect(screen.queryByRole('link', { name: 'Job cards' })).not.toBeInTheDocument();
    } finally {
      perms.reports = true;
      signedIn.roles = ['STORE_CONTROLLER'];
    }
  });
});
