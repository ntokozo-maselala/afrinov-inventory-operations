// Three ways the new-order form could raise a wrong order without the buyer
// noticing: a started line left out, a rand unit cost taken as a dollar price,
// and Enter in a field sending the order for approval.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const { mockGet, mockPost, auth } = vi.hoisted(() => ({ mockGet: vi.fn(), mockPost: vi.fn(), auth: { roles: ['PROCUREMENT'] as string[] } }));
vi.mock('../api/client', () => ({
  api: { get: mockGet, post: mockPost, patch: vi.fn(), del: vi.fn() },
  isApiError: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e,
}));
vi.mock('../auth', () => ({ useAuth: () => ({ user: { name: 'Buyer', roles: auth.roles } }) }));

const { EditPurchaseOrder, NewPurchaseOrder, NewStockOrder, unfinishedLine } = await import('./PurchaseOrderForm');
const { ToastProvider } = await import('../components/Toast');

const project = { projectNumber: 'AFRI-1325', status: 'ACTIVE' };
const item = (id: string, sku: string, unitCost: string | null) => ({ id, sku, name: `Item ${sku}`, category: 'PROJECT_MATERIAL', unitOfMeasure: 'each', requiredStock: '0', unitCost, active: true, projectNumber: 'AFRI-1325', project });
const GLOVE = { id: 'm-g', sku: 'GLOVE', name: 'Gloves', category: 'CONSUMABLES', unitOfMeasure: 'pair', requiredStock: '50', unitCost: '95', active: true };

beforeEach(() => {
  auth.roles = ['PROCUREMENT'];
  mockGet.mockReset().mockImplementation(async (path: string) => {
    if (path === '/suppliers') return [{ id: 's-za', name: 'Hydac', active: true, currency: 'ZAR' }, { id: 's-us', name: 'Seals Inc', active: true, currency: 'USD' }, { id: 's-eu', name: 'HS SRL', active: true, currency: 'EUR' }];
    if (path === '/materials') return [item('m-1', 'PLATE', '9800'), item('m-2', 'BOLT', '42'), GLOVE, { ...GLOVE, id: 'm-r', sku: 'RODS', name: 'Rods' }];
    if (path === '/projects?active=true') return [{ projectNumber: 'AFRI-1325', name: 'Drive', active: true, status: 'ACTIVE' }];
    if (path === '/reports/stock-status') return [{ materialId: 'm-g', reorderQuantity: '45', lastSupplier: { id: 's-us' } }];
    if (path.startsWith('/settings/values')) return { 'purchaseOrders.vatRate': 15 };
    return [];
  });
  mockPost.mockReset().mockResolvedValue({ id: 'po-1', number: 'AFRI-0101' });
});

/** Both kinds of order use the form: Procurement's for a project, and the store's. */
const FORMS = [
  { kind: 'project', url: '/purchase-orders/new', role: 'PROCUREMENT', first: 'm-1', second: 'm-2', cost: 9800 },
  { kind: 'Stores', url: '/stock/orders/new', role: 'STORE_CONTROLLER', first: 'm-g', second: 'm-r', cost: 95 },
];

async function open(url = '/purchase-orders/new') {
  render(
    <MemoryRouter initialEntries={[url]}>
      <ToastProvider>
        <Routes>
          <Route path="/purchase-orders/new" element={<NewPurchaseOrder />} />
          <Route path="/stock/orders/new" element={<NewStockOrder />} />
          <Route path="/purchase-orders/:id" element={<h1>The order</h1>} />
          <Route path="/stock/orders/:id" element={<h1>The order</h1>} />
        </Routes>
      </ToastProvider>
    </MemoryRouter>,
  );
  await screen.findByRole('option', { name: 'Hydac' });
}
const supplier = (id: string) => fireEvent.change(screen.getByLabelText(/^Supplier(?! address)/), { target: { value: id } });
function line(n: number, materialId: string, values: { quantity?: string; 'unit price'?: string; 'discount percent'?: string } = {}) {
  fireEvent.click(screen.getByRole('button', { name: 'Add line' }));
  if (materialId) fireEvent.change(screen.getByLabelText(`Line ${n} material`), { target: { value: materialId } });
  for (const [k, value] of Object.entries(values)) fireEvent.change(screen.getByLabelText(`Line ${n} ${k}`), { target: { value } });
}
const save = (name = 'Save draft') => fireEvent.click(screen.getByRole('button', { name }));
const price = (n: number) => (screen.getByLabelText(`Line ${n} unit price`) as HTMLInputElement).value;
const sentLines = () => (mockPost.mock.calls[0]![1] as { lines: unknown[] }).lines;

describe.each(FORMS)('a line that was started is never left out silently ($kind order)', ({ url, role, first, second, cost }) => {
  beforeEach(() => { auth.roles = [role]; });

  it.each(['Save draft', 'Create & submit'])('names the line without a quantity on %s, and saves nothing', async (button) => {
    await open(url);
    supplier('s-za');
    line(1, first, { quantity: '2' });
    line(2, second);
    save(button);
    expect(await screen.findByText('Line 2 has no quantity. Enter one, or remove the line.')).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('names the line without a material', async () => {
    await open(url);
    supplier('s-za');
    line(1, first, { quantity: '2' });
    line(2, '', { quantity: '5', 'unit price': '900' });
    save();
    expect(await screen.findByText('Line 2 has no material. Choose one, or remove the line.')).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('saves once the line is removed', async () => {
    await open(url);
    supplier('s-za');
    line(1, first, { quantity: '2' });
    line(2, second);
    save();
    await screen.findByText(/Line 2 has no quantity/);
    fireEvent.click(screen.getByRole('button', { name: 'Remove line 2' }));
    save();
    await screen.findByRole('heading', { name: 'The order' });
    expect(sentLines()).toEqual([{ materialId: first, orderedQty: 2, unitPrice: cost }]);
  });

  it('still leaves out an empty line, even one that took a date from the others', async () => {
    await open(url);
    supplier('s-za');
    line(1, first, { quantity: '2' });
    line(2, '');
    const expected = screen.getByLabelText('Expected delivery');
    fireEvent.change(expected, { target: { value: '2027-03-10' } });
    fireEvent.blur(expected);
    fireEvent.change(screen.getByLabelText('Line 1 delivery date'), { target: { value: '2027-03-20' } });
    save();
    await screen.findByRole('heading', { name: 'The order' });
    expect(sentLines()).toHaveLength(1);
  });
});

describe('unfinishedLine', () => {
  it('counts a discount alone as started, and spaces as nothing', () => {
    const empty = { materialId: '', orderedQty: '', unitPrice: '', discountPercent: '' };
    expect(unfinishedLine(empty, 1)).toBeNull();
    expect(unfinishedLine({ ...empty, orderedQty: '  ' }, 1)).toBeNull();
    expect(unfinishedLine({ ...empty, discountPercent: '5' }, 3)).toBe('Line 3 has no material. Choose one, or remove the line.');
    expect(unfinishedLine({ ...empty, materialId: 'm-1', orderedQty: '2' }, 1)).toBeNull();
  });
});

describe('a rand unit cost is not a price in another currency', () => {
  it('starts blank on a dollar order, and says why', async () => {
    await open();
    supplier('s-us');
    line(1, 'm-1', { quantity: '1' });
    expect(price(1)).toBe('');
    expect(screen.getByText('Unit costs are in rand, so prices are not filled in on a USD order. Enter the prices the supplier quoted.')).toBeInTheDocument();
    save();
    await screen.findByRole('heading', { name: 'The order' });
    expect(sentLines()).toEqual([{ materialId: 'm-1', orderedQty: 1 }]);
  });

  it('takes filled-in prices away when the supplier changes to dollars, keeps typed ones, and fills them again for rand', async () => {
    await open();
    supplier('s-za');
    line(1, 'm-1', { quantity: '1' });
    line(2, 'm-2', { quantity: '1', 'unit price': '3.5' });
    supplier('s-us');
    expect([price(1), price(2)]).toEqual(['', '3.5']);
    supplier('s-eu');
    expect([price(1), price(2)]).toEqual(['', '3.5']);
    supplier('s-za');
    expect([price(1), price(2)]).toEqual(['9800', '3.5']);
  });

  it('keeps a dollar price that happens to equal the unit cost when the item changes', async () => {
    await open();
    supplier('s-us');
    line(1, 'm-2', { 'unit price': '42' });
    fireEvent.change(screen.getByLabelText('Line 1 material'), { target: { value: 'm-1' } });
    expect(price(1)).toBe('42');
  });

  it('keeps a typed rand price that equals the unit cost when the supplier or the item changes', async () => {
    await open();
    supplier('s-za');
    line(1, 'm-2', { quantity: '1' });
    // Typed over, back to the same figure: it is the buyer's now.
    for (const value of ['4', '42']) fireEvent.change(screen.getByLabelText('Line 1 unit price'), { target: { value } });
    supplier('s-us');
    expect(price(1)).toBe('42');
    supplier('s-za');
    fireEvent.change(screen.getByLabelText('Line 1 material'), { target: { value: 'm-1' } });
    expect(price(1)).toBe('42');
  });

  it('starts blank when what needs ordering was last bought in dollars', async () => {
    auth.roles = ['STORE_CONTROLLER'];
    await open('/stock/orders/new?materialIds=m-g');
    expect(await screen.findByLabelText('Line 1 quantity')).toHaveValue('45');
    expect(screen.getByLabelText(/^Supplier(?! address)/)).toHaveValue('s-us');
    expect(price(1)).toBe('');
    expect(screen.queryByText(/prices start from unit cost/)).not.toBeInTheDocument();
  });

  it('still starts at the unit cost when what needs ordering is bought in rand', async () => {
    auth.roles = ['STORE_CONTROLLER'];
    await open('/stock/orders/new?supplierId=s-za&materialIds=m-g');
    await screen.findByLabelText('Line 1 quantity');
    expect(price(1)).toBe('95');
    expect(screen.getByText(/prices start from unit cost/)).toBeInTheDocument();
  });
});

describe.each(FORMS)('Enter in a field ($kind order)', ({ url, role, first }) => {
  beforeEach(() => { auth.roles = [role]; });

  it.each(['Line 1 quantity', 'Line 1 unit price', 'Payment terms', 'Afrinov contact'])('in %s neither saves nor submits the order', async (field) => {
    const user = userEvent.setup();
    await open(url);
    supplier('s-za');
    line(1, first, { quantity: '2' });
    await user.type(screen.getByLabelText(field), '{Enter}');
    expect(mockPost).not.toHaveBeenCalled();
    save('Create & submit');
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/purchase-orders/po-1/submit'));
  });
});

describe('who to ask, for someone who may not raise the order', () => {
  it.each([
    ['/purchase-orders/new', 'STORE_CONTROLLER', /Ask a buyer in Procurement or an administrator/],
    ['/stock/orders/new', 'PROCUREMENT', /Ask a store controller or an administrator/],
    ['/purchase-orders/po-1/edit', 'APPROVER', /Ask a buyer in Procurement or an administrator/],
    ['/stock/orders/po-1/edit', 'APPROVER', /Ask a store controller or an administrator/],
  ])('at %s, a %s is sent to someone who can', async (url, role, who) => {
    auth.roles = [role];
    render(<MemoryRouter initialEntries={[url]}><Routes><Route path="/purchase-orders/new" element={<NewPurchaseOrder />} /><Route path="/stock/orders/new" element={<NewStockOrder />} /><Route path="/purchase-orders/:id/edit" element={<EditPurchaseOrder />} /><Route path="/stock/orders/:id/edit" element={<EditPurchaseOrder />} /></Routes></MemoryRouter>);
    expect(await screen.findByText(who)).toBeInTheDocument();
  });
});

describe('the edit page of an order the server will not show this person', () => {
  const edit = (url: string) => render(
    <MemoryRouter initialEntries={[url]}>
      <ToastProvider>
        <Routes>
          <Route path="/purchase-orders/:id/edit" element={<EditPurchaseOrder />} />
          <Route path="/stock/orders/:id/edit" element={<EditPurchaseOrder />} />
        </Routes>
      </ToastProvider>
    </MemoryRouter>,
  );
  const answer = (how: () => unknown) => {
    const base = mockGet.getMockImplementation()!;
    mockGet.mockImplementation(async (path: string) => (path === '/purchase-orders/po-1' ? how() : base(path)));
  };
  const notFound = () => { throw { code: 'NOT_FOUND', message: 'Purchase order not found', status: 404 }; };

  it.each([
    ['/purchase-orders/po-1/edit', 'STORE_CONTROLLER', /Ask a buyer in Procurement or an administrator/],
    ['/stock/orders/po-1/edit', 'PROCUREMENT', /Ask a store controller or an administrator/],
  ])('%s tells %s who to ask', async (url, role, who) => {
    auth.roles = [role];
    answer(notFound);
    edit(url);
    expect(await screen.findByText(who)).toBeInTheDocument();
  });

  it('still says not found to someone who edits that kind', async () => {
    answer(notFound);
    edit('/purchase-orders/po-1/edit');
    expect(await screen.findByText("We couldn't find that record")).toBeInTheDocument();
    expect(screen.queryByText(/or an administrator/)).not.toBeInTheDocument();
  });

  it("still opens a buyer's own order from a Stores address", async () => {
    answer(() => ({ id: 'po-1', number: 'AFRI-0101', status: 'DRAFT', projectNumber: 'AFRI-1325', lines: [] }));
    edit('/stock/orders/po-1/edit');
    expect(await screen.findByRole('heading', { name: 'Edit AFRI-0101' })).toBeInTheDocument();
    expect(screen.queryByText(/or an administrator/)).not.toBeInTheDocument();
  });
});
