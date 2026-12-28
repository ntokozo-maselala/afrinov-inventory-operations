import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const { mockGet, perms, exports } = vi.hoisted(() => ({
  mockGet: vi.fn(), perms: { activity: false, reports: true },
  exports: { excel: vi.fn(), received: vi.fn(), issued: vi.fn(), counts: vi.fn(), ledger: vi.fn(), other: vi.fn(), otherPdf: vi.fn() },
}));
vi.mock('../auth', () => ({ useAuth: () => ({ user: { roles: ['STORE_CONTROLLER'] } }) }));
vi.mock('../api/client', () => ({
  api: { get: mockGet },
  isApiError: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e,
}));
vi.mock('../api/exportMovements', () => ({ downloadMovements: exports.excel, downloadMovementsPdf: exports.ledger }));
vi.mock('../api/exportReports', () => ({
  downloadReceivedStock: exports.excel, downloadIssuedStock: exports.excel, downloadStockCounts: exports.excel,
  downloadReceivedStockPdf: exports.received, downloadIssuedStockPdf: exports.issued, downloadStockCountsPdf: exports.counts,
  downloadOtherChanges: exports.other, downloadOtherChangesPdf: exports.otherPdf,
}));
vi.mock('../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: (p: string) => p !== 'reports:view' || perms.reports }),
  useCanViewActivity: () => perms.activity,
}));

const { Movements } = await import('./Movements');
const { formatDay } = await import('../lib/toolLoans');
const { ToastProvider } = await import('../components/Toast');

const row = (n: number) => ({
  id: `tx-${n}`, cursor: `2026-10-05T08:00:00.000Z_tx-${String(n).padStart(4, '0')}`, postedAt: '2026-10-05T08:00:00.000Z', type: 'ISSUE',
  materialId: 'm-1', materialSku: `SKU-${n}`, materialName: 'Cutting disc', unitOfMeasure: 'each', locationId: 'l-1', locationName: 'Boiler Shop',
  quantity: '-1', actorId: 'u-1', actorName: 'Vusi',
});

const RECEIPT = {
  id: 'gr-1', cursor: 'c', number: 'GR-2026-0007', receivedAt: '2026-09-25T10:00:00.000Z', postedAt: '2026-09-25T10:00:00.000Z', supplierName: 'Hydroscand', deliveryRef: 'INV-2041', receivedByName: 'Vusi',
  lines: [{ materialId: 'm-1', sku: 'DISC-115', name: 'Cutting disc', unitOfMeasure: 'each', locationName: 'Main Storeroom', quantity: '20' }],
};
const SLIP = {
  id: 'iss-1', cursor: 's', issuedAt: '2026-09-25T08:00:00.000Z', recipientName: 'Sabelo', recipientType: 'WORKER', projectNumber: 'AFRI-1325', issuedByName: 'Vusi',
  lines: [
    { ...row(1), materialSku: 'DISC-115', quantity: '-3', returnedQuantity: '1', issueId: 'iss-1' },
    { ...row(2), materialSku: 'GLOVE-L', materialName: 'Welding gloves', quantity: '-2', returnedQuantity: '0', issueId: 'iss-1', reversedById: 'tx-r' },
  ],
};
// The slips Issued stock lists; a test that needs items that track use replaces them.
let issueSlips: unknown[] = [SLIP];
const COUNTS = [
  { id: 'c-3', cursor: 'c3', at: '2026-09-25T10:00:00.000Z', locationId: 'l-1', locationName: 'Boiler Shop', countedByName: 'Vusi', counted: 3, adjusted: 2, note: null,
    differences: [
      { materialId: 'm-1', sku: 'DISC-115', name: 'Cutting disc', unitOfMeasure: 'each', quantity: '-2' },
      { materialId: 'm-4', sku: 'ROD', name: 'Welding rod', unitOfMeasure: 'kg', quantity: '-0.2500' },
    ],
    lines: [
      { materialId: 'm-1', sku: 'DISC-115', name: 'Cutting disc', unitOfMeasure: 'each', expected: '9', counted: '7', note: '2 cracked' },
      { materialId: 'm-2', sku: 'GLOVE-L', name: 'Welding gloves', unitOfMeasure: 'pair', expected: '4', counted: '4' },
      { materialId: 'm-4', sku: 'ROD', name: 'Welding rod', unitOfMeasure: 'kg', expected: '12.5000', counted: '12.2500' },
    ] },
  { id: 'c-2', cursor: 'c2', at: '2026-09-25T09:00:00.000Z', locationId: 'l-1', locationName: 'Boiler Shop', countedByName: 'Vusi', counted: 4, adjusted: 1, note: null,
    differences: [{ materialId: 'm-1', sku: 'DISC-115', name: 'Cutting disc', unitOfMeasure: 'each', quantity: '-2' }], lines: [] },
  { id: 'c-1', cursor: 'c1', at: '2026-09-25T08:00:00.000Z', locationId: 'l-1', locationName: 'Boiler Shop', countedByName: 'Vusi', counted: 3, adjusted: 0, note: null, differences: [], lines: [] },
];

const WRITEOFF_TOTALS = {
  currency: 'ZAR',
  totals: [
    { recipientId: 'r-1', recipientName: 'Sabelo', recipientType: 'WORKER', count: 2, value: '96.00' },
    { recipientId: null, recipientName: null, recipientType: null, count: 1, value: '64.00' },
  ],
};

const LOAN_HISTORY = {
  loanId: 'loan-1', materialId: 'm-1', sku: 'TW-200', name: 'Torque wrench', recipientName: 'Khodani', projectNumber: 'AFRI-1325', locationName: 'Main store',
  quantity: '1', out: '1', dueOn: '2026-11-06', state: 'ON_LOAN', daysLate: -4,
  events: [
    { kind: 'CHECKED_OUT', at: '2026-10-23T07:50:00.000Z', by: 'Thabo', quantity: '1', dueOn: '2026-10-30', note: null, overdueOverrideReason: null },
    { kind: 'BECAME_OVERDUE', at: '2026-10-31T00:00:00.000Z', dueOn: '2026-10-30' },
    { kind: 'DUE_DATE_CHANGED', at: '2026-11-02T09:14:00.000Z', by: 'Lerato', dueOn: '2026-11-06', previousDueOn: '2026-10-30', reason: 'Pour delayed.' },
  ],
};

function renderAt(url: string, pages: Array<Array<Omit<ReturnType<typeof row>, 'quantity'> & Record<string, unknown>>> = [[row(1)]]) {
  let page = 0;
  mockGet.mockImplementation(async (path: string) => {
    if (path.startsWith('/inventory-transactions/summary')) return { total: 205, byType: {} };
    if (path.startsWith('/inventory-transactions/actors') || path.startsWith('/activity/actors')) return [{ id: 'u-1', name: 'Vusi' }];
    if (path.startsWith('/activity')) return [{ id: 'a-1', cursor: 'c', at: '2026-10-12T08:00:00.000Z', action: 'CREATE', entityType: 'Material', entityId: 'm-1',
      actorId: 'u-1', actorName: 'Vusi', summary: 'Added item WSHR-16 Flat washer', link: '/materials/m-1' }];
    if (path.startsWith('/stock-receipts')) return [RECEIPT];
    if (path.startsWith('/inventory-issues')) return issueSlips;
    if (path.startsWith('/stock-counts')) return COUNTS;
    if (path.startsWith('/inventory-transactions/writeoffs-by-responsible')) return WRITEOFF_TOTALS;
    if (path.startsWith('/inventory-transactions')) return pages[page++] ?? [];
    if (path.startsWith('/tools/loans/')) return LOAN_HISTORY;
    if (path.startsWith('/locations')) return [{ id: 'l-1', name: 'Boiler Shop' }];
    if (path.startsWith('/suppliers')) return [{ id: 's-1', name: 'Hydroscand' }];
    if (path.startsWith('/recipients')) return [{ id: 'r-1', name: 'Sabelo' }];
    return [];
  });
  render(<MemoryRouter initialEntries={[url]}><ToastProvider><Movements /></ToastProvider></MemoryRouter>);
}

const calls = (prefix: string) => mockGet.mock.calls.map((c) => c[0] as string).filter((p) => p.startsWith(prefix));
const listCalls = () => calls('/inventory-transactions?');
const todayIso = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

describe('Movements page', () => {
  beforeEach(() => { mockGet.mockReset(); perms.activity = false; perms.reports = true; issueSlips = [SLIP]; });

  it('opens on All movements for today, a single day, with no type filter', async () => {
    renderAt('/movements');
    await screen.findByText('SKU-1');
    const day = todayIso();
    expect(listCalls()[0]).toBe(`/inventory-transactions?from=${day}&to=${day}&limit=100`);
    expect(screen.getByLabelText('Report')).toHaveValue('all');
    expect(screen.getByLabelText('Date')).toHaveValue(day);
    expect(screen.queryByLabelText('To')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Filter by type')).not.toBeInTheDocument();
    expect(screen.getByText('1 of 205 shown')).toBeInTheDocument();
  });

  // F06-2: a delivery's row names its receipt and delivery note, not the record's type.
  it('shows a receipt by its number and delivery note in the Reference column', async () => {
    renderAt('/movements', [[
      { ...row(1), type: 'RECEIPT', quantity: '20', referenceType: 'GoodsReceipt', referenceId: 'gr-1', receiptNumber: 'GR-2026-0007', deliveryRef: 'INV-2041' },
      { ...row(2), type: 'ADJUSTMENT', quantity: '-1', referenceType: 'StockCount', referenceId: 'sc-1' },
    ]]);
    expect(await screen.findByText('GR-2026-0007 · INV-2041')).toBeInTheDocument();
    expect(screen.queryByText('GoodsReceipt')).not.toBeInTheDocument();
    expect(screen.getByText('Stock count')).toBeInTheDocument();
  });

  it('adds an end date for a range, and goes back to a single day', async () => {
    renderAt('/movements?from=2026-09-01');
    await screen.findByText('SKU-1');
    fireEvent.click(screen.getByRole('button', { name: 'Add end date' }));
    expect(screen.getByLabelText('To')).toHaveValue('2026-09-01');
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-09-30' } });
    await waitFor(() => expect(listCalls().at(-1)).toBe('/inventory-transactions?from=2026-09-01&to=2026-09-30&limit=100'));
    fireEvent.click(screen.getByRole('button', { name: 'Single day' }));
    await waitFor(() => expect(listCalls().at(-1)).toBe('/inventory-transactions?from=2026-09-01&to=2026-09-01&limit=100'));
  });

  // Nothing has moved after today, so neither date goes past it.
  it('stops both dates at today, and takes a later date typed in as today', async () => {
    const day = todayIso();
    renderAt('/movements?from=2026-09-01&to=2026-09-30');
    await screen.findByText('SKU-1');
    expect(screen.getByLabelText('To')).toHaveAttribute('max', day);
    expect(screen.getByLabelText('To')).toHaveAttribute('min', '2026-09-01');
    // From stops at To while To is before today.
    expect(screen.getByLabelText('From')).toHaveAttribute('max', '2026-09-30');
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2999-01-01' } });
    await waitFor(() => expect(listCalls().at(-1)).toBe(`/inventory-transactions?from=2026-09-01&to=${day}&limit=100`));
    expect(screen.getByLabelText('From')).toHaveAttribute('max', day);
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2999-01-01' } });
    await waitFor(() => expect(listCalls().at(-1)).toBe(`/inventory-transactions?from=${day}&to=${day}&limit=100`));
  });

  it('stops a single day at today', async () => {
    renderAt('/movements');
    await screen.findByText('SKU-1');
    expect(screen.getByLabelText('Date')).toHaveAttribute('max', todayIso());
  });

  it('sends only the filters the chosen report has', async () => {
    renderAt('/movements?report=writeoffs&from=2026-09-01&to=2026-09-30&locationId=l-1&actorId=u-1&q=disc&supplierId=s-1');
    await screen.findByText('SKU-1');
    const expected = 'from=2026-09-01&to=2026-09-30&locationId=l-1&actorId=u-1&report=writeoffs';
    expect(listCalls()[0]).toBe(`/inventory-transactions?${expected}&limit=100`);
    expect(mockGet).toHaveBeenCalledWith(`/inventory-transactions/summary?${expected}`);
    expect(screen.queryByLabelText('Supplier')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Search')).not.toBeInTheDocument();
  });

  it('shows issued stock as issue slips when cards are chosen, laid out like the Issue stock form, with what came back', async () => {
    renderAt('/movements?report=issued&view=cards&from=2026-09-25&recipientId=r-1&locationId=l-1&q=disc');
    const slip = await screen.findByRole('region', { name: 'Issue to Sabelo' });
    expect(within(slip).getByText('AFRI-1325')).toBeInTheDocument();
    const disc = within(slip).getByText('DISC-115').closest('tr')!;
    expect(within(disc).getByText('3')).toBeInTheDocument();
    expect(within(disc).getByText('1')).toBeInTheDocument();
    expect(within(within(slip).getByText('GLOVE-L').closest('tr')!).getByText('Reversed')).toBeInTheDocument();
    expect(mockGet).toHaveBeenCalledWith('/inventory-issues?from=2026-09-25&to=2026-09-25&recipientId=r-1&locationId=l-1&q=disc&limit=50');
    expect(screen.getByLabelText('Issued to')).toHaveValue('r-1');
    expect(listCalls()).toHaveLength(0);
  });

  it('loads the next page after the last row shown, and stops when a page is short', async () => {
    const full = Array.from({ length: 100 }, (_, i) => row(i + 1));
    renderAt('/movements?from=2026-10-05', [full, [row(101)]]);
    await screen.findByText('SKU-100');
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await screen.findByText('SKU-101');
    expect(listCalls()[1]).toBe(`/inventory-transactions?from=2026-10-05&to=2026-10-05&limit=100&before=${encodeURIComponent(full[99]!.cursor)}`);
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('says so when the start date is after the end date, and asks for no records', async () => {
    renderAt('/movements?from=2026-10-31&to=2026-10-01');
    expect(await screen.findByText('The start date is after the end date.')).toBeInTheDocument();
    expect(listCalls()).toHaveLength(0);
  });

  it('shows received stock as deliveries when cards are chosen, laid out like the Receive stock form', async () => {
    renderAt('/movements?report=received&view=cards&from=2026-09-25&supplierId=s-1');
    const delivery = await screen.findByRole('region', { name: 'Delivery INV-2041' });
    expect(within(delivery).getByText('Hydroscand')).toBeInTheDocument();
    expect(within(delivery).getByText('Main Storeroom')).toBeInTheDocument();
    expect(within(delivery).getByText(/GR-2026-0007/)).toBeInTheDocument();
    expect(mockGet).toHaveBeenCalledWith('/stock-receipts?from=2026-09-25&to=2026-09-25&supplierId=s-1&limit=50');
    expect(listCalls()).toHaveLength(0);
  });

  it('shows each count as its full sheet when cards are chosen, and older counts by their differences', async () => {
    renderAt('/movements?report=counts&view=cards&from=2026-09-25');
    const [sheet, older, clean] = await screen.findAllByRole('region', { name: 'Count at Boiler Shop' });
    const disc = within(sheet!).getByText('DISC-115').closest('tr')!;
    expect([...disc.querySelectorAll('td')].slice(1).map((td) => td.textContent)).toEqual(['9 each', '7 each', '-2', '2 cracked']);
    // The unit sits in the ordinary font beside the figure, so 2 l is never read as 2 1.
    expect([...disc.querySelectorAll('td')].slice(1, 3).map((td) => td.querySelector('span.font-sans')?.textContent)).toEqual(['each', 'each']);
    expect(within(within(sheet!).getByText('GLOVE-L').closest('tr')!).getByText('✓')).toBeInTheDocument();
    // Feature 08, F08-2: part-units with a decimal comma, as the rest of the app shows them.
    expect([...within(sheet!).getByText('ROD').closest('tr')!.querySelectorAll('td')].slice(1, 4).map((td) => td.textContent)).toEqual(['12,5 kg', '12,25 kg', '-0,25']);
    expect(within(older!).getByText('Counted before full count sheets were kept: only the differences are shown.')).toBeInTheDocument();
    expect(within(older!).getByText('-2')).toBeInTheDocument();
    expect(within(clean!).getByText('No differences: everything counted matched the system.')).toBeInTheDocument();
  });

  const cells = (tr: HTMLElement) => [...tr.querySelectorAll('td')].map((td) => td.textContent);

  it('shows received stock as a flat table by default, one row per item received', async () => {
    renderAt('/movements?report=received&from=2026-09-25&supplierId=s-1');
    const table = await screen.findByRole('table', { name: 'Received stock' });
    const disc = within(table).getByText('DISC-115').closest('tr')!;
    expect(cells(disc).slice(2)).toEqual(['Hydroscand', 'INV-2041', 'DISC-115 Cutting disc', 'Main Storeroom', '20 each', 'GR-2026-0007', 'Vusi']);
    expect(screen.getByText('1 delivery, 1 line')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Table' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('region', { name: 'Delivery INV-2041' })).not.toBeInTheDocument();
  });

  it('shows issued stock as a flat table by default, each line with its slip, and opens a line to return or reverse it', async () => {
    renderAt('/movements?report=issued&from=2026-09-25');
    const table = await screen.findByRole('table', { name: 'Issued stock' });
    const disc = within(table).getByText('DISC-115').closest('tr')!;
    expect(cells(disc).slice(1)).toEqual(['Sabelo (Worker)', 'AFRI-1325', 'DISC-115 Cutting disc', 'Boiler Shop', '3 each', '1', 'Vusi', 'Not confirmed']);
    const gloves = within(table).getByText('GLOVE-L').closest('tr')!;
    expect(within(gloves).getByText('Reversed')).toBeInTheDocument();
    expect(cells(gloves)[2]).toBe('AFRI-1325');
    expect(screen.getByText(/1 issue, 2 lines/)).toBeInTheDocument();
    fireEvent.click(within(disc).getAllByRole('button')[0]!);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('shows on each slip card who confirmed it, or a way to confirm it now (ADR-034)', async () => {
    issueSlips = [
      { ...SLIP, id: 'iss-2', recipientName: 'Thabo', receipt: {
        method: 'PIN', signerId: 'r-2', signerName: 'Thabo', collectedFor: false, reason: null, note: null,
        confirmedAt: '2026-09-25T08:01:00.000Z', capturedByName: 'Vusi', hasImage: false, imageRemoved: false, changed: false,
      } },
      { ...SLIP, receipt: {
        method: 'NONE', signerId: null, signerName: null, collectedFor: false, reason: 'LEFT', note: null,
        confirmedAt: '2026-09-25T08:01:00.000Z', capturedByName: 'Vusi', hasImage: false, imageRemoved: false, changed: false,
      } },
    ];
    renderAt('/movements?report=issued&view=cards&from=2026-09-25');
    const confirmed = await screen.findByRole('region', { name: 'Issue to Thabo' });
    expect(within(confirmed).getByText('Confirmed')).toBeInTheDocument();
    expect(within(confirmed).getByText(/Thabo, with their PIN/)).toBeInTheDocument();
    expect(within(confirmed).queryByRole('button', { name: 'Confirm now' })).not.toBeInTheDocument();
    const waiting = screen.getByRole('region', { name: 'Issue to Sabelo' });
    expect(within(waiting).getByText('Not confirmed')).toBeInTheDocument();
    expect(within(waiting).getByText(/Left before confirming/)).toBeInTheDocument();
    fireEvent.click(within(waiting).getByRole('button', { name: 'Confirm now' }));
    expect(await screen.findByRole('dialog', { name: 'Confirm receipt: Sabelo' })).toBeInTheDocument();
  });

  it('opens on the slips not confirmed from the Dashboard link, with a line to sign each when printed', async () => {
    renderAt('/movements?report=issued&view=cards&from=2026-09-25&receipt=unconfirmed');
    const card = await screen.findByRole('region', { name: 'Issue to Sabelo' });
    expect(calls('/inventory-issues')[0]).toMatch(/receipt=unconfirmed/);
    expect(screen.getByRole('button', { name: 'Not confirmed' })).toHaveAttribute('aria-pressed', 'true');
    // Hidden on screen, printed for signing on paper.
    expect(within(card).getByText('Received by (name)').parentElement).toHaveClass('hidden', 'print:grid');
  });

  it('lists only the disputed slips on request (E2)', async () => {
    renderAt('/movements?report=issued&from=2026-09-25');
    await screen.findByRole('table', { name: 'Issued stock' });
    fireEvent.click(screen.getByRole('button', { name: 'Disputed' }));
    await waitFor(() => expect(calls('/inventory-issues').at(-1)).toMatch(/receipt=disputed/));
  });

  it('lists only the slips not confirmed on request', async () => {
    renderAt('/movements?report=issued&from=2026-09-25');
    await screen.findByRole('table', { name: 'Issued stock' });
    fireEvent.click(screen.getByRole('button', { name: 'Not confirmed' }));
    await waitFor(() => expect(calls('/inventory-issues').at(-1)).toMatch(/receipt=unconfirmed/));
  });

  it('downloads only the slips the receipt filter shows, and the PDF says which', async () => {
    for (const f of Object.values(exports)) f.mockReset().mockResolvedValue(undefined);
    renderAt('/movements?report=issued&from=2026-09-25&receipt=disputed');
    await screen.findByRole('table', { name: 'Issued stock' });
    expect(calls('/inventory-issues').at(-1)).toBe('/inventory-issues?from=2026-09-25&to=2026-09-25&receipt=disputed&limit=50');
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Excel (.xlsx)' }));
    await waitFor(() => expect(exports.excel).toHaveBeenCalledWith('from=2026-09-25&to=2026-09-25&receipt=disputed'));
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'PDF (.pdf)' }));
    await waitFor(() => expect(exports.issued).toHaveBeenCalledWith('from=2026-09-25&to=2026-09-25&receipt=disputed', expect.objectContaining({ lines: ['Receipt: Disputed'] })));
  });

  it('leaves out a receipt filter the report does not offer', async () => {
    renderAt('/movements?report=issued&from=2026-09-25&receipt=nonsense');
    await screen.findByRole('table', { name: 'Issued stock' });
    expect(calls('/inventory-issues').at(-1)).toBe('/inventory-issues?from=2026-09-25&to=2026-09-25&limit=50');
    // Nor does the PDF name it: the slips in it aren't filtered by it.
    for (const f of Object.values(exports)) f.mockReset().mockResolvedValue(undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'PDF (.pdf)' }));
    await waitFor(() => expect(exports.issued).toHaveBeenCalledWith('from=2026-09-25&to=2026-09-25', expect.objectContaining({ lines: [] })));
  });

  it('shows what each person still has for items that track use, in the table and on the slip cards', async () => {
    issueSlips = [{
      ...SLIP,
      lines: [
        // 10 issued, 2 back, 6 used up, 1 broken: 1 still out.
        { ...row(1), materialSku: 'DISC-115', quantity: '-10', returnedQuantity: '2', usedUpQuantity: '6', brokenQuantity: '1', trackUse: true, issueId: 'iss-1' },
        { ...row(2), materialSku: 'BLADE-9', quantity: '-4', returnedQuantity: '0', usedUpQuantity: '4', brokenQuantity: '0', trackUse: true, issueId: 'iss-1' },
        { ...row(3), materialSku: 'GLOVE-L', materialName: 'Welding gloves', quantity: '-2', returnedQuantity: '0', usedUpQuantity: '0', brokenQuantity: '0', trackUse: false, issueId: 'iss-1' },
      ],
    }];
    renderAt('/movements?report=issued&from=2026-09-25');
    const table = await screen.findByRole('table', { name: 'Issued stock' });
    expect(within(table).getByRole('columnheader', { name: 'Still out' })).toBeInTheDocument();
    // Before Issued by and Receipt.
    const out = (sku: string) => cells(within(table).getByText(sku).closest('tr')!).at(-3);
    expect(out('DISC-115')).toBe('1');
    expect(out('BLADE-9')).toBe('0');
    // Gloves do not track use: nothing to say.
    expect(out('GLOVE-L')).toBe('—');

    cleanup();
    renderAt('/movements?report=issued&view=cards&from=2026-09-25');
    const card = await screen.findByRole('region', { name: 'Issue to Sabelo' });
    expect(within(card).getByRole('columnheader', { name: 'Still out' })).toBeInTheDocument();
    expect(cells(within(card).getByText('DISC-115').closest('tr')!).at(-2)).toBe('1');
  });

  it('shows stock counts as a flat table by default: sheet lines, older differences, and counts with none', async () => {
    renderAt('/movements?report=counts&from=2026-09-25');
    const table = await screen.findByRole('table', { name: 'Stock counts' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(5);
    expect(cells(rows[0]!).slice(1)).toEqual(['Boiler Shop', 'DISC-115 Cutting disc', '9 each', '7 each', '-2', '2 cracked', 'Vusi']);
    expect(rows[0]!.querySelectorAll('td')[3]!.querySelector('span.font-sans')?.textContent).toBe('each');
    expect(cells(rows[1]!)[5]).toBe('✓');
    expect(cells(rows[2]!).slice(3, 6)).toEqual(['12,5 kg', '12,25 kg', '-0,25']);
    expect(cells(rows[3]!).slice(2, 6)).toEqual(['DISC-115 Cutting disc', '—', '—', '-2 each']);
    expect(cells(rows[3]!)[6]).toBe('Counted before full sheets were kept');
    expect(cells(rows[4]!)[2]).toBe('No differences: everything counted matched the system');
    expect(screen.getByText('3 counts, 5 lines')).toBeInTheDocument();
  });

  it('switches between table and cards, and keeps the choice when the report changes', async () => {
    renderAt('/movements?report=received&from=2026-09-25');
    await screen.findByRole('table', { name: 'Received stock' });
    fireEvent.click(screen.getByRole('button', { name: 'Cards' }));
    expect(await screen.findByRole('region', { name: 'Delivery INV-2041' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cards' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(screen.getByLabelText('Report'), { target: { value: 'issued' } });
    expect(await screen.findByRole('region', { name: 'Issue to Sabelo' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Table' }));
    expect(await screen.findByRole('table', { name: 'Issued stock' })).toBeInTheDocument();
  });

  it('offers Other changes only to those who may see it', async () => {
    renderAt('/movements?report=other');
    await screen.findByText('SKU-1');
    expect(screen.queryByRole('option', { name: 'Other changes' })).not.toBeInTheDocument();
    expect(calls('/activity')).toHaveLength(0);
    // The link named a report this role can't see: it says so, rather than quietly showing All (F17-8).
    expect(screen.getByText("Other changes isn't open to your role")).toBeInTheDocument();
  });

  it('says when a link names a report there is none of, and shows All movements instead (F17-8)', async () => {
    renderAt('/movements?report=nonsense');
    await screen.findByText('SKU-1');
    expect(screen.getByText('There is no report called “nonsense”')).toBeInTheDocument();
  });

  it('says a link names a location the system does not have in place of an empty report, and offers no download (F17-8)', async () => {
    renderAt('/movements?report=received&locationId=gone');
    expect(await screen.findByText('No such location')).toBeInTheDocument();
    expect(screen.queryByText('GR-2026-0007', { exact: false })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download' })).toBeDisabled();
  });

  it('tells someone without the reports permission so, and asks the server for nothing (F17-3)', () => {
    perms.reports = false;
    renderAt('/movements');
    expect(screen.getByText(/see the movement reports/)).toBeInTheDocument();
    expect(mockGet).not.toHaveBeenCalled();
  });

  it('switches report keeping the day and dropping filters that do not apply', async () => {
    perms.activity = true;
    renderAt('/movements?from=2026-10-12&locationId=l-1');
    await screen.findByText('SKU-1');
    fireEvent.change(screen.getByLabelText('Report'), { target: { value: 'other' } });
    expect(await screen.findByRole('link', { name: 'Added item WSHR-16 Flat washer' })).toHaveAttribute('href', '/materials/m-1');
    expect(mockGet).toHaveBeenCalledWith('/activity?from=2026-10-12&to=2026-10-12&limit=50');
    // Other changes downloads like every other report (F17-11).
    for (const f of Object.values(exports)) f.mockReset().mockResolvedValue(undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Excel (.xlsx)' }));
    await waitFor(() => expect(exports.other).toHaveBeenCalledWith('from=2026-10-12&to=2026-10-12'));
  });

  it('downloads Other changes as a PDF that names its day and the kind of change chosen (F17-11)', async () => {
    perms.activity = true;
    for (const f of Object.values(exports)) f.mockReset().mockResolvedValue(undefined);
    renderAt('/movements?report=other&from=2026-10-12&entityType=Material');
    await screen.findByRole('link', { name: 'Added item WSHR-16 Flat washer' });
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'PDF (.pdf)' }));
    await waitFor(() => expect(exports.otherPdf).toHaveBeenCalledWith(
      'from=2026-10-12&to=2026-10-12&entityType=Material',
      { title: 'Other changes, 12 Oct 2026', lines: ['Kind of change: Item'] },
    ));
  });

  it('says a link names a supplier the system does not have, even one spelt as the no-recipient choice', async () => {
    renderAt('/movements?report=received&supplierId=__none__');
    expect(await screen.findByText('No such supplier')).toBeInTheDocument();
  });

  it('downloads the chosen report as a PDF that names its dates and filters', async () => {
    for (const f of Object.values(exports)) f.mockReset().mockResolvedValue(undefined);
    renderAt('/movements?report=received&from=2026-09-25&to=2026-09-30&supplierId=s-1');
    await screen.findByText('GR-2026-0007', { exact: false });
    await waitFor(() => expect(screen.getByRole('option', { name: 'Hydroscand' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'PDF (.pdf)' }));
    await waitFor(() => expect(exports.received).toHaveBeenCalledWith(
      'from=2026-09-25&to=2026-09-30&supplierId=s-1',
      { title: 'Received stock, 25 Sept 2026 to 30 Sept 2026', lines: ['Supplier: Hydroscand'] },
    ));
    expect(exports.excel).not.toHaveBeenCalled();
  });

  it('shows who was responsible for each write-off, the totals by person, and filters by choosing one', async () => {
    renderAt('/movements?report=writeoffs&from=2026-10-01&to=2026-10-31', [[
      { ...row(1), type: 'ADJUSTMENT', reasonCode: 'DAMAGE', recipientId: 'r-1', recipientName: 'Sabelo', reasonNote: 'Dropped off the bench' },
      { ...row(2), type: 'ADJUSTMENT', reasonCode: 'LOSS' },
      { ...row(3), type: 'ADJUSTMENT', reasonCode: 'OTHER' },
      { ...row(4), type: 'ADJUSTMENT', reasonCode: 'DAMAGE', recipientName: 'Sabelo', reversedById: 'tx-5' },
      { ...row(5), type: 'ADJUSTMENT', reasonCode: 'DAMAGE', recipientName: 'Sabelo', quantity: '1', reversesId: 'tx-4' },
    ]]);
    await screen.findByText('SKU-1');
    expect(within(screen.getByText('SKU-1').closest('tr')!).getByText('Sabelo')).toBeInTheDocument();
    expect(within(screen.getByText('SKU-2').closest('tr')!).getByText('Not known')).toBeInTheDocument();
    expect(within(screen.getByText('SKU-3').closest('tr')!).queryByText('Not known')).not.toBeInTheDocument();
    // The totals leave reversed write-offs and their reversals out, so the list marks them.
    expect(within(screen.getByText('SKU-1').closest('tr')!).queryByText(/^Revers/)).not.toBeInTheDocument();
    expect(within(screen.getByText('SKU-4').closest('tr')!).getByText('Reversed')).toBeInTheDocument();
    expect(within(screen.getByText('SKU-5').closest('tr')!).getByText('Reversal')).toBeInTheDocument();

    const totals = await screen.findByRole('region', { name: 'Written off by who was responsible' });
    expect(within(totals).getByText(/listed below but not counted here/)).toBeInTheDocument();
    expect(within(totals).getByText('Not known')).toBeInTheDocument();
    expect(within(totals).getByText('3')).toBeInTheDocument();
    expect(screen.getByLabelText('Responsible')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Not known' })).toBeInTheDocument();

    fireEvent.click(within(totals).getByRole('button', { name: 'Sabelo' }));
    await waitFor(() => expect(listCalls().at(-1)).toBe('/inventory-transactions?from=2026-10-01&to=2026-10-31&recipientId=r-1&report=writeoffs&limit=100'));
    expect(within(totals).getByRole('button', { name: 'Sabelo' })).toHaveAttribute('aria-pressed', 'true');
    // The totals keep every person in view.
    expect(calls('/inventory-transactions/writeoffs-by-responsible').every((p) => !p.includes('recipientId'))).toBe(true);
  });

  it('downloads a ledger report as a PDF of that report, and as Excel', async () => {
    for (const f of Object.values(exports)) f.mockReset().mockResolvedValue(undefined);
    renderAt('/movements?report=writeoffs&from=2026-10-05');
    await screen.findByText('SKU-1');
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'PDF (.pdf)' }));
    await waitFor(() => expect(exports.ledger).toHaveBeenCalledWith('from=2026-10-05&to=2026-10-05', 'writeoffs', { title: 'Write-offs and adjustments, 05 Oct 2026', lines: [] }));
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Excel (.xlsx)' }));
    await waitFor(() => expect(exports.excel).toHaveBeenCalledWith('from=2026-10-05&to=2026-10-05&report=writeoffs'));
  });

  it('lists tool loans, filtered by who has them, with the condition each came back in', async () => {
    const lines = [
      { ...row(1), type: 'LOAN', quantity: '-1', recipientName: 'Sabelo' },
      { ...row(2), type: 'LOAN_RETURN', quantity: '1', recipientName: 'Sabelo', reasonCode: 'DAMAGE', reasonNote: 'Chuck damaged' },
    ];
    renderAt('/movements?report=loans&from=2026-10-05&recipientId=r-1', [lines]);
    expect(await screen.findByText('Chuck damaged')).toBeInTheDocument();
    expect(listCalls()[0]).toBe('/inventory-transactions?from=2026-10-05&to=2026-10-05&recipientId=r-1&report=loans&limit=100');
    expect(screen.getByText('Checked out to', { selector: 'label' })).toBeInTheDocument();
    expect(screen.getByText('Check out')).toBeInTheDocument();
    expect(screen.getByText('Check in')).toBeInTheDocument();
    expect(screen.getByText('Damaged')).toBeInTheDocument();
  });

  it('lists an item deactivated among the movements, with no stock moved, at all locations, and why', async () => {
    const lines = [{ ...row(1), type: 'ITEM_DEACTIVATED', quantity: null, locationName: 'All locations', reasonCode: 'SUPERSEDED', reasonNote: 'Replaced by the new range', referenceType: 'MaterialStatusChange' }];
    renderAt('/movements?from=2026-10-05', [lines]);
    const line = (await screen.findByText('Item deactivated')).closest('tr')!;
    expect(within(line).getByText('No stock moved')).toBeInTheDocument();
    expect(within(line).getByText('All locations')).toBeInTheDocument();
    expect(within(line).getByText('superseded')).toBeInTheDocument();
    expect(within(line).getByText('Replaced by the new range')).toBeInTheDocument();
    expect(within(line).queryByText('MaterialStatusChange')).not.toBeInTheDocument();
  });

  it('lists due date changes among the loans, with no stock moved, when each tool is due and why', async () => {
    const lines = [
      { ...row(3), type: 'DUE_DATE_CHANGE', quantity: null, recipientName: 'Khodani', reasonNote: 'Pour delayed.', referenceType: 'ToolLoan', referenceId: 'loan-1',
        dueOn: '2026-11-06', previousDueOn: '2026-10-30' },
      { ...row(2), type: 'LOAN_RETURN', quantity: '1', recipientName: 'Sipho', dueOn: '2026-10-16', daysLate: 14, referenceType: 'ToolLoan', referenceId: 'loan-2' },
      { ...row(1), type: 'LOAN', quantity: '-1', recipientName: 'KTS', dueOn: '2026-10-30', currentDueOn: '2026-11-06', overdueOverrideReason: 'Site needs a drill today' },
    ];
    renderAt('/movements?report=loans&from=2026-10-05', [lines]);
    expect(await screen.findByText('Due date moved')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Due back' })).toBeInTheDocument();
    const change = screen.getByText('Due date moved').closest('tr')!;
    expect(within(change).getByText('No stock moved')).toBeInTheDocument();
    expect(within(change).getByText('moved later')).toBeInTheDocument();
    expect(within(change).getByText('Pour delayed.')).toBeInTheDocument();
    expect(within(screen.getByText('Sipho').closest('tr')!).getByText('14 days late')).toBeInTheDocument();
    const out = screen.getByText('KTS').closest('tr')!;
    expect(within(out).getByText(`now ${formatDay('2026-11-06')}`)).toBeInTheDocument();
    expect(within(out).getByText('Lent while overdue: Site needs a drill today')).toBeInTheDocument();

    // Its detail tells the whole loan, with going overdue worked out, not recorded.
    fireEvent.click(within(change).getAllByRole('button')[0]!);
    const drawer = await screen.findByRole('dialog');
    expect(within(drawer).getByText('No stock moved')).toBeInTheDocument();
    expect(await within(drawer).findByText('This loan, start to finish')).toBeInTheDocument();
    expect(within(drawer).getByText('Became overdue')).toBeInTheDocument();
    expect(within(drawer).getByText(`Due date moved later: ${formatDay('2026-10-30')} → ${formatDay('2026-11-06')}`)).toBeInTheDocument();
    expect(within(drawer).queryByRole('button', { name: 'Reverse this movement' })).not.toBeInTheDocument();
    expect(calls('/tools/loans/')).toEqual(['/tools/loans/loan-1/history']);
  });

  it('lists returned stock by the day it came back, with who returned it and a link to the issue it came from', async () => {
    const back = {
      ...row(1), type: 'RETURN', quantity: '3', recipientId: 'r-1', recipientName: 'Sabelo', projectNumber: 'AFRI-1325', locationName: 'Main Storeroom',
      reasonNote: 'Job finished early', returnOf: { id: 'tx-9', postedAt: '2026-09-28T07:30:00.000Z', issueId: 'slip-9', locationName: 'Boiler Shop' },
    };
    renderAt('/movements?report=returned&from=2026-10-05&recipientId=r-1', [[back]]);
    expect(await screen.findByText('Job finished early')).toBeInTheDocument();
    expect(listCalls()[0]).toBe('/inventory-transactions?from=2026-10-05&to=2026-10-05&recipientId=r-1&report=returned&limit=100');
    expect(screen.getByText('Returned by', { selector: 'label' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Boiler Shop/ })).toHaveAttribute('href', '/movements?report=issued&from=2026-09-28&to=2026-09-28&materialId=m-1&recipientId=r-1');
  });

  // Qodo, PR #144: marks and withdrawals listed here say what they are and move no stock.
  it('lists used up, broken and withdrawals among returned stock, saying what each recorded and that no stock moved', async () => {
    const returnOf = { id: 'tx-9', postedAt: '2026-09-28T07:30:00.000Z', issueId: 'slip-9', locationName: 'Boiler Shop' };
    const base = { ...row(1), recipientId: 'r-1', recipientName: 'Sabelo', locationName: 'Main Storeroom', returnOf, trackUse: true };
    renderAt('/movements?report=returned&from=2026-10-05', [[
      { ...base, id: 'w-1', type: 'OUTCOME_WITHDRAWN', quantity: null, brokenQuantity: '1', reasonNote: 'Belonged to Khodani', referenceType: 'ConsumableOutcome' },
      { ...base, id: 'o-1', type: 'USED_UP', quantity: null, usedUpQuantity: '2', referenceType: 'ConsumableOutcome' },
      { ...base, id: 'r-9', type: 'RETURN', quantity: '2', usedUpQuantity: '1', brokenQuantity: '0' },
      { ...base, id: 'r-8', type: 'RETURN', quantity: '1', usedUpQuantity: '0', brokenQuantity: '0' },
    ]]);
    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((r) => within(r).getAllByRole('cell')[1]!.textContent)).toEqual(['Withdrawn', 'Used up', 'Return', 'Return']);
    // Marks move no stock, so they say so and go back into nowhere.
    expect(within(rows[0]!).getByText('No stock moved')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Used up', { selector: 'dt' }).nextElementSibling).toHaveTextContent('2');
    // A return shows the used up booked with it; a plain return has nothing to add.
    expect(within(rows[2]!).getByText('Used up', { selector: 'dt' }).nextElementSibling).toHaveTextContent('1');
    expect(within(rows[3]!).queryByText('Used up', { selector: 'dt' })).not.toBeInTheDocument();
    expect(within(rows[0]!).getByText('Belonged to Khodani')).toBeInTheDocument();
  });

  it('links what came back on an issue to those returns, from the issue to today', async () => {
    renderAt('/movements?report=issued&from=2026-09-25');
    const link = await screen.findByTitle('See when and where it came back');
    expect(link).toHaveTextContent('1');
    expect(link.getAttribute('href')).toBe(`/movements?report=returned&from=2026-10-05&to=${todayIso()}&materialId=m-1`);
  });

  it('labels each filter of the chosen report', async () => {
    renderAt('/movements');
    await screen.findByText('SKU-1');
    for (const label of ['Location', 'Person', 'Item', 'Search']) {
      expect(screen.getByText(label, { selector: 'label' })).toBeInTheDocument();
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    }
  });
});

describe('Movements: a room with the racks inside', () => {
  it('offers rooms holding racks, and asks for the room and its racks (inside=true)', async () => {
    mockGet.mockReset().mockImplementation(async (path: string) => {
      if (path.startsWith('/locations')) return [
        { id: 'store', name: 'Main Storeroom', parentId: null },
        { id: 'd1', name: 'D-1', parentId: 'store', parent: { name: 'Main Storeroom' } },
      ];
      if (path.startsWith('/inventory-transactions/summary')) return { total: 0, byType: {} };
      if (path.startsWith('/inventory-transactions/actors')) return [];
      return [];
    });
    render(<MemoryRouter initialEntries={['/movements?from=2026-10-01']}><ToastProvider><Movements /></ToastProvider></MemoryRouter>);
    const select = await screen.findByLabelText('Location');
    await screen.findByRole('option', { name: 'Main Storeroom and its racks' });
    fireEvent.change(select, { target: { value: 'inside:store' } });
    await waitFor(() => expect(calls('/inventory-transactions?').some((p) => p.includes('locationId=store') && p.includes('inside=true'))).toBe(true));
    // One location on its own asks for exactly that location.
    fireEvent.change(select, { target: { value: 'd1' } });
    await waitFor(() => expect(calls('/inventory-transactions?').some((p) => p.includes('locationId=d1') && !p.includes('inside='))).toBe(true));
  });
});
