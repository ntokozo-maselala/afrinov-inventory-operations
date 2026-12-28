// The Feature 12 findings (F12-1 to F12-7) on the Tools page, each held by a test. F12-6
// (readable dates in the server's refusals) is the server's: its wording is held by
// tool-loan-terms.test.ts and tool-loans.real-http.test.ts; here, that the page shows it as sent.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { today } from '../lib/dates';
import { addDays, anyToCheckIn, canComeBack, outDayOf, unitsText, withUnit } from '../lib/toolLoans';

const { mockGet, mockPost } = vi.hoisted(() => ({ mockGet: vi.fn(), mockPost: vi.fn() }));
vi.mock('../api/client', () => ({
  api: { get: mockGet, post: mockPost },
  isApiError: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e,
}));
vi.mock('../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true }),
  useIsAdmin: () => false,
}));
vi.mock('../auth', () => ({ useAuth: () => ({ user: { roles: ['STORE_CONTROLLER'] } }) }));

const { Tools } = await import('./Tools');
const { lentText } = await import('../components/ToolLoanForms');
const { ToastProvider } = await import('../components/Toast');

const at = (offset: number) => addDays(today(), offset);
const loan = (loanId: string, recipientName: string, out: string, extra: Record<string, unknown> = {}) => ({
  loanId, slipId: 's-1', recipientId: `r-${recipientName}`, recipientName, projectNumber: null, locationId: 'l-1', locationName: 'Tool cage',
  quantity: out, out, checkedOutAt: `${at(-10)}T08:00:00.000Z`, checkedOutBy: 'Naledi', note: null,
  daysOut: 10, dueOn: at(-3), daysLate: 3, state: 'OVERDUE', overdue: true, extensions: [], ...extra,
});
const tool = (materialId: string, name: string, inStore: string, loans: unknown[], unitOfMeasure = 'each') => ({
  materialId, sku: `TL-${materialId}`, name, serialNumber: null, unitOfMeasure, inStore, onLoan: '1', owned: '3',
  locations: Number(inStore) > 0 ? [{ locationId: 'l-1', locationName: 'Tool cage', quantity: inStore }] : [], loans,
});

let tools: unknown[] = [];
function renderPage() {
  render(<MemoryRouter initialEntries={['/tools']}><ToastProvider><Tools /></ToastProvider></MemoryRouter>);
}
const row = (name: string) => screen.getByText(name).closest('tr')!;

describe('Tools: the Feature 12 findings', () => {
  beforeEach(() => {
    tools = [
      tool('101', 'Angle grinder', '2', [loan('g-1', 'Sipho', '1')]),
      tool('106', 'Bearing puller set', '3', []),
      tool('107', 'Spirit level', '2', []),
      tool('105', 'Inverter welder', '0', [loan('w-1', 'Thabo', '1')]),
    ];
    mockGet.mockReset().mockImplementation(async (path: string) => {
      if (path === '/tools') return tools;
      if (path.startsWith('/recipients')) return [{ id: 'r-Lerato', name: 'Lerato', type: 'WORKER' }];
      if (path.startsWith('/projects')) return [];
      return {};
    });
    mockPost.mockReset().mockResolvedValue({});
  });

  it('F12-1: takes the red box away once anything changes, in every drawer', async () => {
    renderPage();
    await screen.findByText('Spirit level');
    // Check out: nobody chosen, then someone is.
    fireEvent.click(within(row('Spirit level')).getByRole('button', { name: 'Check out' }));
    let drawer = await screen.findByRole('dialog');
    await waitFor(() => expect(within(drawer).getByRole('option', { name: 'Lerato' })).toBeInTheDocument());
    fireEvent.click(within(drawer).getByRole('button', { name: 'Check out' }));
    expect(await within(drawer).findByText('Choose who the tools are checked out to.')).toBeInTheDocument();
    fireEvent.change(within(drawer).getByLabelText('Checked out to', { exact: false }), { target: { value: 'r-Lerato' } });
    expect(within(drawer).queryByText('Choose who the tools are checked out to.')).not.toBeInTheDocument();
    fireEvent.click(within(drawer).getByRole('button', { name: 'Cancel' }));

    // Check in: lost with no note, then the note.
    fireEvent.click(within(row('Inverter welder')).getByRole('button', { name: 'Check in' }));
    drawer = await screen.findByRole('dialog');
    fireEvent.change(within(drawer).getByLabelText('Condition'), { target: { value: 'LOST' } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Check in' }));
    expect(await within(drawer).findByText('Say what happened to a lost tool.')).toBeInTheDocument();
    fireEvent.change(within(drawer).getByLabelText('What happened', { exact: false }), { target: { value: 'Left on site' } });
    expect(within(drawer).queryByText('Say what happened to a lost tool.')).not.toBeInTheDocument();
    fireEvent.click(within(drawer).getByRole('button', { name: 'Cancel' }));

    // Change due date: no reason, then a reason.
    fireEvent.click(within(row('Angle grinder')).getByRole('button', { name: 'Change the due date of Angle grinder for Sipho' }));
    drawer = await screen.findByRole('dialog');
    fireEvent.click(within(drawer).getByRole('button', { name: 'Change due date' }));
    expect(await within(drawer).findByText('Say why the due date is changing.')).toBeInTheDocument();
    fireEvent.change(within(drawer).getByLabelText('Why the date is changing', { exact: false }), { target: { value: 'Shutdown over-ran' } });
    expect(within(drawer).queryByText('Say why the due date is changing.')).not.toBeInTheDocument();
  });

  it('F12-1: takes the red box away on a write-off once the reason is typed', async () => {
    tools = [{ ...tool('105', 'Inverter welder', '1', []), heldForRepair: '1',
      locations: [{ locationId: 'l-1', locationName: 'Tool cage', quantity: '1', heldForRepair: '1' }],
      repairs: [{ id: 'rep-1', locationId: 'l-1', locationName: 'Tool cage', quantity: '1', note: 'Earth clamp broken', reportedAt: `${at(-1)}T08:00:00.000Z`, reportedBy: 'Naledi', writeOffWaiting: false }] }];
    renderPage();
    await screen.findByText('Inverter welder');
    fireEvent.click(screen.getByRole('button', { name: 'Write off Inverter welder at Tool cage' }));
    const drawer = await screen.findByRole('dialog');
    expect(within(drawer).getByText(/^1 each of Inverter welder at Tool cage/)).toBeInTheDocument();
    fireEvent.click(within(drawer).getByRole('button', { name: 'Write off' }));
    expect(await within(drawer).findByText('Say why it can\u2019t be repaired.')).toBeInTheDocument();
    fireEvent.change(within(drawer).getByLabelText('Why it can\u2019t be repaired', { exact: false }), { target: { value: 'Board burnt out' } });
    expect(within(drawer).queryByText('Say why it can\u2019t be repaired.')).not.toBeInTheDocument();
  });

  it('F12-2: names the tools a check-out lent, each once, however many lines', () => {
    const puller = { materialId: '106', name: 'Bearing puller set', unitOfMeasure: 'each' };
    const level = { materialId: '107', name: 'Spirit level', unitOfMeasure: 'each' };
    expect(lentText([{ tool: puller, quantity: 1 }, { tool: level, quantity: 1 }, { tool: puller, quantity: 1 }])).toBe('2 each of Bearing puller set and 1 each of Spirit level');
    expect(lentText([{ tool: puller, quantity: 1 }])).toBe('1 each of Bearing puller set');
    // Past three tools, how many, never adding each to metres.
    const four = ['a', 'b', 'c'].map((id) => ({ tool: { materialId: id, name: id, unitOfMeasure: 'each' }, quantity: 2 }));
    expect(lentText([...four, { tool: { materialId: 'd', name: 'd', unitOfMeasure: 'm' }, quantity: 3 }])).toBe('4 kinds of tool (6 each · 3 m)');
  });

  it('F12-2: the check-out message counts tools, not lines', async () => {
    renderPage();
    await screen.findByText('Spirit level');
    fireEvent.click(within(row('Bearing puller set')).getByRole('button', { name: 'Check out' }));
    const drawer = await screen.findByRole('dialog');
    await waitFor(() => expect(within(drawer).getByRole('option', { name: 'Lerato' })).toBeInTheDocument());
    fireEvent.change(within(drawer).getByLabelText('Checked out to', { exact: false }), { target: { value: 'r-Lerato' } });
    fireEvent.change(within(drawer).getByLabelText('Quantity'), { target: { value: '2' } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Check out' }));
    expect(await screen.findByText(/^Checked out 2 each of Bearing puller set to Lerato, due back /)).toBeInTheDocument();
  });

  it('F12-3: says a tool checked in damaged is held for repair', async () => {
    renderPage();
    await screen.findByText('Inverter welder');
    fireEvent.click(within(row('Inverter welder')).getByRole('button', { name: 'Check in' }));
    const drawer = await screen.findByRole('dialog');
    fireEvent.change(within(drawer).getByLabelText('Condition'), { target: { value: 'DAMAGED' } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Check in' }));
    expect(await screen.findByText('Checked in 1 each of Inverter welder. Held for repair: not lent until marked repaired or written off')).toBeInTheDocument();
  });

  it('F12-3: says a measured figure waits as one amount, never "they"', async () => {
    mockPost.mockResolvedValue({ heldLoanIds: ['e-1'] });
    tools = [tool('201', 'Extension lead', '0', [loan('e-1', 'Sipho', '1.5')], 'm')];
    renderPage();
    await screen.findByText('Extension lead');
    fireEvent.click(within(row('Extension lead')).getByRole('button', { name: 'Check in' }));
    const drawer = await screen.findByRole('dialog');
    fireEvent.change(within(drawer).getByLabelText('Condition'), { target: { value: 'LOST' } });
    fireEvent.change(within(drawer).getByLabelText('What happened', { exact: false }), { target: { value: 'Cut on site' } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Check in' }));
    expect(await screen.findByText(/until then it stays on loan\.$/)).toBeInTheDocument();
    expect(screen.queryByText(/they stay/)).not.toBeInTheDocument();
  });

  it('F12-4: offers no check-in while all that is out is a lost tool waiting for its write-off', async () => {
    tools = [
      tool('104', 'Insulation tester', '0', [loan('m-1', 'Rigging', '1', { lostWaiting: '1' })]),
      tool('102', 'Cordless drill', '0', [loan('d-1', 'Lerato', '2', { lostWaiting: '1' })]),
    ];
    renderPage();
    await screen.findByText('Insulation tester');
    expect(within(row('Insulation tester')).queryByRole('button', { name: 'Check in' })).not.toBeInTheDocument();
    // Part of a loan waiting: the rest can come back, and only that is filled in.
    fireEvent.click(within(row('Cordless drill')).getByRole('button', { name: 'Check in' }));
    const drawer = await screen.findByRole('dialog');
    expect(within(drawer).getByLabelText('Back now')).toHaveValue('1');
    expect(anyToCheckIn([{ out: '1', lostWaiting: '1' }])).toBe(false);
    expect(canComeBack({ out: '2', lostWaiting: '1' })).toBe(1);
  });

  it('F12-5: counts the longest loan from the South African day it went out', async () => {
    // 22:30 UTC is 00:30 the next day in South Africa.
    expect(outDayOf('2026-12-24T22:30:00.000Z')).toBe('2026-12-25');
    tools = [tool('106', 'Bearing puller set', '0', [loan('p-1', 'Lerato', '1', { checkedOutAt: `${at(-10)}T22:30:00.000Z` })])];
    renderPage();
    await screen.findByText('Bearing puller set');
    fireEvent.click(screen.getByRole('button', { name: 'Change the due date of Bearing puller set for Lerato' }));
    const drawer = await screen.findByRole('dialog');
    // Out on the SA day nine days ago, so 30 days from then.
    expect(within(drawer).getByLabelText('New due date', { exact: false })).toHaveAttribute('max', at(21));
  });

  it('F12-6: shows the server\u2019s refusal as it reads, its date a day', async () => {
    mockPost.mockRejectedValue({ code: 'VALIDATION_ERROR', status: 400, message: 'A tool can be lent for at most 30 days, so it is due back by 24 Jan 2027. Only an administrator can set a later date.' });
    renderPage();
    await screen.findByText('Angle grinder');
    fireEvent.click(within(row('Angle grinder')).getByRole('button', { name: 'Change the due date of Angle grinder for Sipho' }));
    const drawer = await screen.findByRole('dialog');
    fireEvent.change(within(drawer).getByLabelText('Why the date is changing', { exact: false }), { target: { value: 'Still needed' } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Change due date' }));
    const refusal = await within(drawer).findByText(/due back by 24 Jan 2027/);
    expect(refusal.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it('F12-7: shows every figure with its unit', async () => {
    expect(withUnit('1.5', 'm')).toBe(`${(1.5).toLocaleString('en-ZA')} m`);
    // A quantity as the API sends it keeps every digit.
    expect(withUnit('99999999999999.9999', 'm')).toBe('99\u00a0999\u00a0999\u00a0999\u00a0999,9999 m');
    // Several tools are never added across units.
    expect(unitsText([{ quantity: '2', unit: 'each' }, { quantity: '1.5', unit: 'm' }, { quantity: '1', unit: 'each' }])).toBe(`3 each · ${(1.5).toLocaleString('en-ZA')} m`);
    tools = [tool('201', 'Extension lead', '2', [loan('e-1', 'Sipho', '1.5')], 'm')];
    renderPage();
    await screen.findByText('Extension lead');
    const r = row('Extension lead');
    expect(within(r).getByText('m')).toBeInTheDocument();
    expect(within(r).getByText(new RegExp(`${withUnit('1.5', 'm')} since`))).toBeInTheDocument();
    fireEvent.click(within(r).getByRole('button', { name: 'Check in' }));
    expect(within(await screen.findByRole('dialog')).getByText(new RegExp(`${withUnit('1.5', 'm')} out since`))).toBeInTheDocument();
  });
});
