// Stock status, Feature 13 findings: units beside every figure in the text
// font, decimal commas, orders waiting for approval, order numbers for whoever
// signs Stores orders, cards that follow the filters, search by word, a no-access
// page, South African dates and the loan named in the badge.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const { mockGet, granted } = vi.hoisted(() => ({ mockGet: vi.fn(), granted: { list: ['reports:view'] as string[] } }));
vi.mock('../api/client', () => ({
  api: { get: mockGet },
  isApiError: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e,
}));
vi.mock('../hooks/usePermissions', () => ({
  useIsAdmin: () => false,
  useHasRole: () => false,
  usePermissions: () => ({ hasPermission: (p: string) => granted.list.includes(p) }),
}));
vi.mock('../auth', () => ({ useAuth: () => ({ user: { roles: ['HR'] } }) }));
vi.mock('../api/exportReorderList', () => ({ downloadReorderList: vi.fn(), downloadReorderListPdf: vi.fn() }));
vi.mock('../config/features', () => ({ PROCUREMENT_ENABLED: true }));
vi.mock('../lib/rfq', () => ({ todayInSouthAfrica: () => '2026-12-25' }));

const { StockStatus } = await import('./StockStatus');
const { ToastProvider } = await import('../components/Toast');

const order = (n: string, outstanding: string, dueDate: string) => ({ purchaseOrderId: `po-${n}`, number: `AFRI-${n}`, outstanding, dueDate });
const item = (o: Record<string, unknown>) => ({
  materialId: `m-${o['sku']}`, category: 'CONSUMABLES', unitOfMeasure: 'each', onLoan: '0', onOrder: '0', orders: [],
  awaitingApproval: '0', awaitingOrders: [], unitCost: '10', lastSupplier: null, locations: [], ...o,
});
const ROWS = [
  item({ sku: 'CON-020', name: 'Hydraulic oil', unitOfMeasure: 'l', requiredStock: '60', onHand: '0', percentOfRequired: 0, status: 'URGENT', reorderQuantity: '60', awaitingApproval: '40', awaitingOrders: [order('0005', '40', '2027-01-05')] }),
  item({
    sku: 'FS-001', name: 'Hex bolts', category: 'FASTENERS_SLUGS_INSULATION', requiredStock: '600', onHand: '90', percentOfRequired: 15, status: 'URGENT', reorderQuantity: '310',
    onOrder: '200', orders: [order('0001', '200', '2027-01-08')], locations: [{ locationId: 'a', locationName: 'Rack A', quantity: '90' }],
    // 01:30 on 25 December in South Africa.
    lastSupplier: { id: 's-1', name: 'Sample Fasteners', receivedAt: '2026-12-24T23:30:00.000Z' },
  }),
  item({ sku: 'CON-022', name: 'MIG wire', unitOfMeasure: 'kg', requiredStock: '45', onHand: '12.5', percentOfRequired: 27.8, status: 'WARNING', reorderQuantity: '32.5', locations: [{ locationId: 'b', locationName: 'Rack B', quantity: '12.5' }] }),
  item({
    sku: 'FS-002', name: 'Hex nuts', category: 'FASTENERS_SLUGS_INSULATION', requiredStock: '600', onHand: '180', percentOfRequired: 30, status: 'WARNING', reorderQuantity: '420',
    locations: [{ locationId: 'a', locationName: 'Rack A', quantity: '120' }, { locationId: 'b', locationName: 'Rack B', quantity: '60' }],
  }),
  item({ sku: 'TL-101', name: 'Angle grinder', category: 'TOOLS', requiredStock: '4', onHand: '1', onLoan: '2', percentOfRequired: 75, status: 'OK', reorderQuantity: '1', locations: [{ locationId: 'c', locationName: 'Tool cage', quantity: '1' }] }),
  item({ sku: 'CON-023', name: 'Lithium grease', unitOfMeasure: 'kg', requiredStock: '0', onHand: '8', percentOfRequired: null, status: 'NOT_SET', reorderQuantity: '0' }),
];

const renderAt = (path = '/reports/stock-status') => render(<MemoryRouter initialEntries={[path]}><ToastProvider><StockStatus /></ToastProvider></MemoryRouter>);

/** The cell of a row under a column, by the column's header. */
function cellOf(name: string, header: string): HTMLElement {
  const headers = screen.getAllByRole('columnheader').map((h) => h.textContent);
  return screen.getByText(name).closest('tr')!.querySelectorAll('td')[headers.indexOf(header)] as HTMLElement;
}

describe('Stock status findings', () => {
  beforeEach(() => {
    granted.list = ['reports:view'];
    mockGet.mockReset().mockImplementation(async (path: string) => (path.startsWith('/settings/values') ? {} : ROWS));
  });

  it('writes the unit in the text font, apart from the figure (F13-1)', async () => {
    renderAt();
    await screen.findByText('Hydraulic oil');
    const unit = within(cellOf('Hydraulic oil', 'On hand')).getByText('l');
    expect(unit).toHaveClass('font-sans');
    expect(unit.closest('.font-mono')).toBeNull();
  });

  it('gives every quantity its unit, the decimals from the digits (F13-2)', async () => {
    renderAt('/reports/stock-status?view=all');
    await screen.findByText('MIG wire');
    expect(cellOf('MIG wire', 'Required')).toHaveTextContent('45 kg');
    expect(cellOf('MIG wire', 'Re-order qty')).toHaveTextContent('32,5 kg');
    expect(cellOf('MIG wire', 'Where')).toHaveTextContent('Rack B (12,5 kg)');
    expect(cellOf('Hex bolts', 'On order')).toHaveTextContent('200 each');
    expect(cellOf('Angle grinder', 'On hand')).toHaveTextContent('+2 each checked out');
  });

  it('writes percentages with a decimal comma, as the quantities (F13-3)', async () => {
    renderAt();
    await screen.findByText('MIG wire');
    expect(cellOf('MIG wire', '% of required')).toHaveTextContent('27,8%');
  });

  it('shows an order waiting for approval, without taking it off the re-order quantity (F13-4)', async () => {
    renderAt();
    await screen.findByText('Hydraulic oil');
    const cell = cellOf('Hydraulic oil', 'On order');
    expect(cell).toHaveTextContent('AFRI-0005 · 40 l waiting approval');
    expect(cellOf('Hydraulic oil', 'Re-order qty')).toHaveTextContent('60 l');
  });

  it('links the orders for whoever signs Stores orders, not only who places them (F13-5)', async () => {
    granted.list = ['reports:view', 'stores:view'];
    renderAt();
    await screen.findByText('Hex bolts');
    expect(within(cellOf('Hex bolts', 'On order')).getByRole('link', { name: 'AFRI-0001' })).toHaveAttribute('href', '/stock/orders/po-0001');
    expect(within(cellOf('Hydraulic oil', 'On order')).getByRole('link', { name: 'AFRI-0005' })).toBeInTheDocument();
    // No ticks: signing isn't ordering.
    expect(screen.queryByRole('checkbox', { name: 'Tick every item shown' })).not.toBeInTheDocument();
  });

  it('counts the cards from the category and search chosen (F13-6)', async () => {
    renderAt();
    await screen.findByText('Hydraulic oil');
    const cards = screen.getByLabelText('Items by status');
    expect(within(cards).getByText('Urgent').previousSibling).toHaveTextContent('2');
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'CONSUMABLES' } });
    expect(within(cards).getByText('Urgent').previousSibling).toHaveTextContent('1');
    expect(within(cards).getByText('Warning').previousSibling).toHaveTextContent('1');
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'grease' } });
    expect(within(cards).getByText('Not set').previousSibling).toHaveTextContent('1');
    expect(within(cards).getByText('Urgent').previousSibling).toHaveTextContent('0');
  });

  it('matches whole words: "rack b" finds Rack B, not bolts in Rack A (F13-7)', async () => {
    renderAt('/reports/stock-status?view=all');
    await screen.findByText('Hex bolts');
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'rack b' } });
    expect(screen.getByText('MIG wire')).toBeInTheDocument();
    expect(screen.getByText('Hex nuts')).toBeInTheDocument();
    expect(screen.queryByText('Hex bolts')).not.toBeInTheDocument();
  });

  it('tells someone without the reports permission so, and reads nothing (F13-8)', () => {
    granted.list = [];
    renderAt();
    expect(screen.getByText('Your role cannot see stock status')).toBeInTheDocument();
    expect(screen.queryByLabelText('Search')).not.toBeInTheDocument();
    expect(mockGet).not.toHaveBeenCalled();
  });

  it('dates the last delivery by the South African day, as the app writes dates (F13-9)', async () => {
    renderAt();
    await screen.findByText('Sample Fasteners');
    expect(screen.getByText('Sample Fasteners')).toHaveAttribute('title', 'Last delivered 25 Dec 2026');
  });

  it('names the loan the percentage counts (F13-10)', async () => {
    renderAt('/reports/stock-status?view=OK');
    await screen.findByText('Angle grinder');
    expect(within(cellOf('Angle grinder', 'Status')).getByText('OK').closest('[title]')).toHaveAttribute('title', '75% of Required Stock, counting 2 each on loan');
    fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'URGENT' } });
    expect(within(cellOf('Hex bolts', 'Status')).getByText('Urgent').closest('[title]')).toHaveAttribute('title', '15% of Required Stock on hand');
  });
});
