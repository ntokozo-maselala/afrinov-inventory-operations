// Data to check (ADR-048): the defaults the workbook import took, grouped by
// kind with the dry run's advice, each linked to the screen that fixes it, and
// closed once as confirmed or fixed. Made-up rows only.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const { mockGet, mockPatch, auth } = vi.hoisted(() => ({ mockGet: vi.fn(), mockPatch: vi.fn(), auth: { roles: ['STORE_CONTROLLER'] } }));
vi.mock('../api/client', () => ({
  api: { get: mockGet, patch: mockPatch },
  isApiError: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e,
  // Lets a domain message through, as the client does for one it trusts.
  isSafeServerMessage: () => true,
}));
vi.mock('../auth', () => ({ useAuth: () => ({ user: { id: 'u-1', roles: auth.roles } }) }));

const { DataToCheck, fixLink, whereInWorkbook } = await import('./DataToCheck');
const { dataChecksCard } = await import('./Dashboard');
const { ToastProvider } = await import('../components/Toast');

const row = (id: string, kind: string, title: string, extra: Record<string, unknown> = {}) => ({
  id, kind, title, resolution: `Advice for ${title}.`, status: 'OPEN', detail: `Detail of ${id}`,
  sheet: 'Consumables Main', row: 30, productId: 'P-150', itemName: 'Bucket',
  material: { id: 'm-1', sku: 'CON-1', name: 'Bucket' }, location: null,
  createdAt: '2026-11-30T08:00:00.000Z', resolvedAt: null, resolvedBy: null, resolutionNote: null, ...extra,
});

let lists: Record<string, unknown[]>;
// The kinds the server keeps, in its order (F22-1), with what each is called here.
const KINDS: Array<[string, string]> = [
  ['NEGATIVE_STOCK', 'Negative stock'], ['STOCK_MISMATCH', 'Current Stock is not Brought Forward + IN - OUT'],
  ['DUPLICATE_ROW_MERGED', 'Repeated row counted once'], ['ITEM_TO_BE_PLACED', 'Item with no location'],
  ['TOOL_COUNT_BLANK', 'Tool with no count'], ['TOOL_CHECKED_OUT', 'Tool checked out in the workbook'],
  ['MISSING_UNIT_PRICE', 'No unit price'], ['PRICE_CONFLICT', 'Different prices for the same item'],
  ['SKU_JOINS_DIFFERENT_NAMES', 'One SKU joins different names or prices'], ['NAME_IN_SEVERAL_CATEGORIES', 'Same item name in more than one category'],
  ['MASTER_DATA_NOT_LISTED', 'Project or name not in master-data.xlsx'], ['RACK_WITHOUT_ROOM', 'Rack with no room'],
  ['MAPPING_ROW_SUGGESTED', 'Mapping row added or changed for you'],
];
const countOf = (status: string, kind: string) => (lists[status] ?? []).filter((r) => (r as { kind: string }).kind === kind).length;
const summary = () => ({
  open: lists.OPEN!.length, confirmed: (lists.CONFIRMED ?? []).length, fixed: (lists.FIXED ?? []).length,
  kinds: KINDS.map(([kind, title]) => ({ kind, title, open: countOf('OPEN', kind), confirmed: countOf('CONFIRMED', kind), fixed: countOf('FIXED', kind) })),
  openByKind: [...new Set(lists.OPEN!.map((r) => (r as { kind: string }).kind))].map((kind) => ({
    kind, title: (lists.OPEN!.find((r) => (r as { kind: string }).kind === kind) as { title: string }).title,
    open: lists.OPEN!.filter((r) => (r as { kind: string }).kind === kind).length,
  })),
});

function renderPage(at = '/data-to-check') {
  render(<MemoryRouter initialEntries={[at]}><ToastProvider><DataToCheck /></ToastProvider></MemoryRouter>);
}

beforeEach(() => {
  auth.roles = ['STORE_CONTROLLER'];
  lists = {
    OPEN: [
      row('x-1', 'NEGATIVE_STOCK', 'Negative stock', { detail: 'Current Stock -2' }),
      row('x-2', 'RACK_WITHOUT_ROOM', 'Rack with no room', { material: null, location: { id: 'l-1', name: 'D-1' }, sheet: 'Locations (mapping)', row: null, productId: null, itemName: 'D-1' }),
    ],
    FIXED: [row('x-3', 'PRICE_CONFLICT', 'Different prices for the same item', { status: 'FIXED', resolvedAt: '2026-11-30T10:00:00.000Z', resolvedBy: { id: 'u-1', name: 'Thandi Nkosi' }, resolutionNote: 'Buyer confirmed R10' })],
  };
  mockGet.mockReset().mockImplementation(async (url: string) => {
    if (url === '/data-exceptions/summary') return summary();
    const status = new URLSearchParams(url.split('?')[1]).get('status') ?? 'OPEN';
    const kind = new URLSearchParams(url.split('?')[1]).get('kind');
    return (lists[status] ?? []).filter((r) => !kind || (r as { kind: string }).kind === kind);
  });
  mockPatch.mockReset();
});

describe('Data to check', () => {
  it('groups the open ones by kind, with the dry run\'s advice and a way to the screen that fixes each', async () => {
    renderPage();
    const negative = await screen.findByRole('region', { name: 'Negative stock' });
    expect(within(negative).getByText('Advice for Negative stock.')).toBeInTheDocument();
    expect(within(negative).getByText('Current Stock -2')).toBeInTheDocument();
    expect(within(negative).getByText('Consumables Main, row 30 · P-150')).toBeInTheDocument();
    expect(within(negative).getByRole('link', { name: 'Count stock' })).toHaveAttribute('href', '/stock/count');
    // A rack opens its own entry on Locations, by its name and its form (F22-8).
    const rack = screen.getByRole('region', { name: 'Rack with no room' });
    expect(within(rack).getByRole('link', { name: 'D-1' })).toHaveAttribute('href', '/locations?q=D-1&edit=l-1');
    expect(within(rack).getByRole('link', { name: 'Open the rack' })).toHaveAttribute('href', '/locations?q=D-1&edit=l-1');
  });

  it('tells someone without access so, rather than show filters over an error (F22-9)', async () => {
    auth.roles = ['HR'];
    renderPage();
    expect(await screen.findByText('Your role cannot see what the workbook import left to check')).toBeInTheDocument();
    expect(screen.queryByLabelText('Show')).not.toBeInTheDocument();
    expect(mockGet).not.toHaveBeenCalled();
  });

  it('shows the buyer the prices, each with a way to set it (F22-2)', async () => {
    auth.roles = ['PROCUREMENT'];
    lists.OPEN = [row('x-4', 'MISSING_UNIT_PRICE', 'No unit price', { detail: 'No price on the Summary sheet' })];
    renderPage();
    const prices = await screen.findByRole('region', { name: 'No unit price' });
    expect(within(prices).getByRole('link', { name: 'Set price' })).toHaveAttribute('href', '/materials/m-1?price=1');
    expect(screen.getByText(/Prices the workbook import could not settle/)).toBeInTheDocument();
  });

  it('sets aside a kind from a link it does not know, and shows every kind (F22-6)', async () => {
    renderPage('/data-to-check?kind=NOPE');
    expect(await screen.findByText(/a kind of check this page doesn't know/)).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Negative stock' })).toBeInTheDocument();
    expect(screen.getByLabelText('Kind')).toHaveValue('');
    // The list was never asked for the unknown kind, so no refusal is shown.
    expect(mockGet.mock.calls.some(([url]) => String(url).includes('kind=NOPE'))).toBe(false);
  });

  it('offers Kind on the closed views too, so a kind from a link can be seen and cleared (F22-7)', async () => {
    lists.CONFIRMED = [];
    renderPage('/data-to-check?status=CONFIRMED&kind=NEGATIVE_STOCK');
    expect(await screen.findByText('Nothing of this kind confirmed yet')).toBeInTheDocument();
    expect(screen.getByLabelText('Kind')).toHaveValue('NEGATIVE_STOCK');
  });

  it('says a note typed was not saved when someone closed the row first (F22-5)', async () => {
    mockPatch.mockRejectedValue({ code: 'INVALID_STATE', message: 'Already confirmed by Sipho Dlamini on 30 Nov 2026.', status: 409, details: { status: 'CONFIRMED' } });
    renderPage();
    const negative = await screen.findByRole('region', { name: 'Negative stock' });
    fireEvent.click(within(negative).getByRole('button', { name: 'Mark fixed' }));
    fireEvent.change(await screen.findByLabelText('Note', { exact: false }), { target: { value: 'Counted 4' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Mark fixed' }).at(-1)!);
    expect(await screen.findByText(/Already confirmed by Sipho Dlamini on 30 Nov 2026\. Your note was not saved\./)).toBeInTheDocument();
  });

  it('marks one fixed with a note, then shows the list as it is now', async () => {
    mockPatch.mockImplementation(async () => {
      const [done] = lists.OPEN!.splice(0, 1);
      lists.FIXED!.push({ ...(done as object), status: 'FIXED' });
      return done;
    });
    renderPage();
    const negative = await screen.findByRole('region', { name: 'Negative stock' });
    fireEvent.click(within(negative).getByRole('button', { name: 'Mark fixed' }));
    fireEvent.change(await screen.findByLabelText('Note', { exact: false }), { target: { value: ' Counted again: 4 ' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Mark fixed' }).at(-1)!);
    await waitFor(() => expect(mockPatch).toHaveBeenCalledWith('/data-exceptions/x-1', { status: 'FIXED', note: 'Counted again: 4' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Negative stock' })).not.toBeInTheDocument());
  });

  it('confirms a default with no note, and says so when someone else closed it first', async () => {
    mockPatch.mockRejectedValue({ code: 'INVALID_STATE', message: 'Already confirmed by Sipho Dlamini on 30 Nov 2026.', status: 409 });
    renderPage();
    const rack = await screen.findByRole('region', { name: 'Rack with no room' });
    fireEvent.click(within(rack).getByRole('button', { name: 'Confirm' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Confirm' }).at(-1)!);
    const listsBefore = mockGet.mock.calls.filter(([url]) => String(url).startsWith('/data-exceptions?')).length;
    await waitFor(() => expect(mockPatch).toHaveBeenCalledWith('/data-exceptions/x-2', { status: 'CONFIRMED' }));
    expect(await screen.findByText(/Already confirmed by Sipho Dlamini on 30 Nov 2026\.$/)).toBeInTheDocument();
    // The dialog closes, so the closed one can't be sent again, and the list is asked for again.
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(mockGet.mock.calls.filter(([url]) => String(url).startsWith('/data-exceptions?')).length).toBeGreaterThan(listsBefore));
  });

  it('keeps the chosen kind on the list once none of it is open, with a way back to all kinds', async () => {
    lists.OPEN = lists.OPEN!.filter((r) => (r as { kind: string }).kind !== 'NEGATIVE_STOCK');
    renderPage('/data-to-check?kind=NEGATIVE_STOCK');
    expect(await screen.findByText('Nothing of this kind to check')).toBeInTheDocument();
    expect(screen.getByLabelText('Kind')).toHaveValue('NEGATIVE_STOCK');
    fireEvent.click(screen.getByRole('button', { name: 'Show all kinds' }));
    expect(await screen.findByRole('region', { name: 'Rack with no room' })).toBeInTheDocument();
  });

  it('shows who closed the fixed ones, when and why', async () => {
    renderPage('/data-to-check?status=FIXED');
    const prices = await screen.findByRole('region', { name: 'Different prices for the same item' });
    expect(within(prices).getByText('Fixed')).toBeInTheDocument();
    expect(within(prices).getByText(/Thandi Nkosi/)).toBeInTheDocument();
    expect(within(prices).getByText('Buyer confirmed R10')).toBeInTheDocument();
    expect(within(prices).queryByRole('button', { name: 'Mark fixed' })).not.toBeInTheDocument();
  });

  it('says there is nothing to check when every default is closed', async () => {
    lists.OPEN = [];
    renderPage();
    expect(await screen.findByText('Nothing to check')).toBeInTheDocument();
  });
});

describe('where each kind is fixed, and the Dashboard card', () => {
  it('sends each kind to its screen, and an item\'s own note to the item', () => {
    expect(fixLink({ kind: 'TOOL_CHECKED_OUT', sheet: 'Tools Main', material: null })).toEqual({ to: '/tools', label: 'Open Tools' });
    expect(fixLink({ kind: 'MASTER_DATA_NOT_LISTED', sheet: 'Project No.', material: null })?.to).toBe('/projects');
    expect(fixLink({ kind: 'MASTER_DATA_NOT_LISTED', sheet: 'Employees', material: null })?.to).toBe('/recipients');
    expect(fixLink({ kind: 'PRICE_CONFLICT', sheet: 'S', material: { id: 'm-9', sku: 'X', name: 'X' } })).toEqual({ to: '/materials/m-9', label: 'Open the item' });
    expect(fixLink({ kind: 'PRICE_CONFLICT', sheet: 'S', material: { id: 'm-9', sku: 'X', name: 'X' } }, { setPrice: true })).toEqual({ to: '/materials/m-9?price=1', label: 'Set price' });
    // An item with no location is moved by a transfer on Stock (F22-3).
    expect(fixLink({ kind: 'ITEM_TO_BE_PLACED', sheet: 'S', material: { id: 'm-9', sku: 'CON 9', name: 'X' } })).toEqual({ to: '/stock?q=CON%209&transfer=m-9', label: 'Transfer it' });
    expect(fixLink({ kind: 'MAPPING_ROW_SUGGESTED', sheet: 'Locations (mapping)', material: null, location: { id: 'l-2', name: 'Bay 2' } })).toEqual({ to: '/locations?q=Bay%202&edit=l-2', label: 'Open the location' });
    expect(fixLink({ kind: 'MASTER_DATA_NOT_LISTED', sheet: 'Suppliers', material: null })).toEqual({ to: '/suppliers', label: 'Open Suppliers' });
    expect(fixLink({ kind: 'MAPPING_ROW_SUGGESTED', sheet: 'Locations (mapping)', material: null })).toEqual({ to: '/locations', label: 'Open Locations' });
    expect(fixLink({ kind: 'MISSING_UNIT_PRICE', sheet: 'Tools Main', material: null })).toBeNull();
    expect(whereInWorkbook({ sheet: 'Locations (mapping)', row: null, productId: null })).toBe('Locations (mapping)');
    // A code that is only the item's SKU isn't shown twice (F22-11); another code is.
    expect(whereInWorkbook({ sheet: null, row: null, productId: 'con-021', material: { id: 'm-1', sku: 'CON-021', name: 'X' } })).toBe('');
    expect(whereInWorkbook({ sheet: 'Consumables Main', row: 30, productId: 'P-150', material: { id: 'm-1', sku: 'CON-021', name: 'X' } })).toBe('Consumables Main, row 30 · P-150');
  });

  it('shows a card only while something is left to check', () => {
    expect(dataChecksCard({ open: 0 })).toBeNull();
    expect(dataChecksCard(null)).toBeNull();
    expect(dataChecksCard({ open: 12 })).toMatchObject({ label: 'Data to check', value: '12', to: '/data-to-check' });
    expect(dataChecksCard({ open: 2 }, true)).toMatchObject({ note: 'prices the workbook import left to settle' });
  });
});
