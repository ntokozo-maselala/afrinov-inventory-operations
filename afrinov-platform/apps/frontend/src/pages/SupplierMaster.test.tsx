// The supplier record brought up to the vendor list in the AFRI-0000_x
// purchase order template (procurement roadmap Phase 1): vendor code, address,
// currency, payment terms, website and services, editing and deactivating.
// Signed in through the auth mock, so the real permission table decides.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const { mockGet, mockPost, mockPatch, signedIn } = vi.hoisted(() => ({
  mockGet: vi.fn(), mockPost: vi.fn(), mockPatch: vi.fn(), signedIn: { roles: [] as string[] },
}));
vi.mock('../api/client', () => ({
  api: { get: mockGet, post: mockPost, patch: mockPatch, del: vi.fn() },
  isApiError: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e,
}));
vi.mock('../auth', () => ({ useAuth: () => ({ user: { roles: signedIn.roles } }) }));

const { Suppliers } = await import('./Suppliers');
const { SupplierDetail } = await import('./SupplierDetail');
const { ToastProvider } = await import('../components/Toast');

const HYDAC = {
  id: 's-1', name: 'Hydac', vendorCode: 'V006', contactName: 'Lillian', contactEmail: 'Lillian.Obi@hydac.com', contactPhone: '011 723 9080',
  address: 'Hydac Technology, Edenvale', currency: 'ZAR', paymentTerms: '30 DAYS NETT', website: 'www.hydac.co.za',
  services: 'Hydraulics & Filtrations', active: true,
};
const HS = { id: 's-2', name: 'HS SRL', vendorCode: 'V162', currency: 'EUR', paymentTerms: 'C.O.D', services: 'Hydraulic Power Units', active: true };
const BARE = { id: 's-3', name: 'Local Steel Supplies', currency: 'ZAR', active: true };

let supplier: Record<string, unknown>;

beforeEach(() => {
  supplier = { ...HYDAC };
  mockGet.mockReset().mockImplementation(async (path: string) => {
    if (path === '/suppliers') return [HYDAC, HS, BARE];
    if (path.startsWith('/suppliers/')) return supplier;
    return [];
  });
  mockPost.mockReset();
  mockPatch.mockReset().mockImplementation(async (_path: string, body: Record<string, unknown>) => {
    supplier = { ...supplier, ...body };
    return supplier;
  });
});

const listPage = (roles: string[]) => {
  signedIn.roles = roles;
  render(<MemoryRouter><ToastProvider><Suppliers /></ToastProvider></MemoryRouter>);
};
const detailPage = (roles: string[]) => {
  signedIn.roles = roles;
  render(
    <MemoryRouter initialEntries={['/suppliers/s-1']}>
      <ToastProvider><Routes><Route path="/suppliers/:id" element={<SupplierDetail />} /></Routes></ToastProvider>
    </MemoryRouter>,
  );
};

describe('Suppliers list', () => {
  it('shows vendor code, services, payment terms and a foreign currency', async () => {
    listPage(['VIEWER']);
    const row = (await screen.findByText('HS SRL')).closest('tr')!;
    expect(within(row).getByText('V162')).toBeInTheDocument();
    expect(within(row).getByText('Hydraulic Power Units')).toBeInTheDocument();
    expect(within(row).getByText('C.O.D')).toBeInTheDocument();
    expect(within(row).getByText('EUR')).toBeInTheDocument();
    expect(within(screen.getByText('Hydac').closest('tr')!).queryByText('ZAR')).not.toBeInTheDocument();
  });

  it('finds a supplier by vendor code or by what they supply', async () => {
    listPage(['VIEWER']);
    await screen.findByText('Hydac');
    const search = screen.getByLabelText('Search suppliers');
    fireEvent.change(search, { target: { value: 'v162' } });
    expect(screen.getByText('HS SRL')).toBeInTheDocument();
    expect(screen.queryByText('Hydac')).not.toBeInTheDocument();
    fireEvent.change(search, { target: { value: 'filtration' } });
    expect(screen.getByText('Hydac')).toBeInTheDocument();
    expect(screen.queryByText('HS SRL')).not.toBeInTheDocument();
  });

  it('adds a supplier with the purchasing fields, leaving blank ones out', async () => {
    mockPost.mockResolvedValue({ id: 's-9', name: 'Fast Flame' });
    listPage(['PROCUREMENT']);
    await screen.findByText('Hydac');
    fireEvent.click(screen.getByRole('button', { name: 'Add supplier' }));
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Fast Flame' } });
    fireEvent.change(screen.getByLabelText(/Vendor code/), { target: { value: 'V003' } });
    fireEvent.change(screen.getByLabelText(/Payment terms/), { target: { value: 'C.O.D' } });
    fireEvent.change(screen.getByLabelText(/Services and supplies/), { target: { value: 'Laser Cut & Machining' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save supplier' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    expect(mockPost).toHaveBeenCalledWith('/suppliers', expect.objectContaining({
      name: 'Fast Flame', vendorCode: 'V003', currency: 'ZAR', paymentTerms: 'C.O.D', services: 'Laser Cut & Machining', address: undefined, website: undefined,
    }), expect.objectContaining({ idempotencyKey: expect.any(String) }));
  });

  it('refuses a vendor code with spaces or symbols before sending it', async () => {
    listPage(['PROCUREMENT']);
    await screen.findByText('Hydac');
    fireEvent.click(screen.getByRole('button', { name: 'Add supplier' }));
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Fast Flame' } });
    fireEvent.change(screen.getByLabelText(/Vendor code/), { target: { value: 'V 003/A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save supplier' }));
    expect(await screen.findByText(/letters, digits and dashes only/)).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
  });
});

describe('Supplier detail', () => {
  it('shows the purchasing details and loads only this supplier', async () => {
    detailPage(['VIEWER']);
    expect(await screen.findByRole('heading', { name: 'Hydac' })).toBeInTheDocument();
    expect(mockGet).toHaveBeenCalledWith('/suppliers/s-1');
    for (const text of ['30 DAYS NETT', 'Hydac Technology, Edenvale']) expect(screen.getAllByText(text).length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'www.hydac.co.za' })).toHaveAttribute('href', 'https://www.hydac.co.za');
  });

  it('a viewer cannot edit or deactivate', async () => {
    detailPage(['VIEWER']);
    await screen.findByRole('heading', { name: 'Hydac' });
    for (const name of ['Edit', 'Deactivate']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  });

  it('a store controller edits a supplier; clearing a field sends null', async () => {
    detailPage(['STORE_CONTROLLER']);
    await screen.findByRole('heading', { name: 'Hydac' });
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText(/Vendor code/)).toHaveValue('V006');
    fireEvent.change(screen.getByLabelText(/Payment terms/), { target: { value: 'C.O.D' } });
    fireEvent.change(screen.getByLabelText(/Website/), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText(/Currency/), { target: { value: 'EUR' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalled());
    expect(mockPatch).toHaveBeenCalledWith('/suppliers/s-1', expect.objectContaining({
      name: 'Hydac', vendorCode: 'V006', paymentTerms: 'C.O.D', website: null, currency: 'EUR',
    }));
    expect(await screen.findByText('Hydac saved')).toBeInTheDocument();
  });

  it('asks before deactivating, then shows Reactivate', async () => {
    detailPage(['PROCUREMENT']);
    await screen.findByRole('heading', { name: 'Hydac' });
    fireEvent.click(screen.getByRole('button', { name: 'Deactivate' }));
    // System audit D2: no new orders, but orders already sent still go through; a draft waits (F21-6).
    expect(screen.getAllByText(/no new purchase orders or quotes are raised with them, and a draft waits until they are reactivated. Orders already sent still go through/).length).toBeGreaterThan(0);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Deactivate' }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalledWith('/suppliers/s-1', { active: false }));
    expect(await screen.findByRole('button', { name: 'Reactivate' })).toBeInTheDocument();
  });

  it('offers to add a missing vendor code', async () => {
    supplier = { ...BARE, id: 's-1' };
    detailPage(['PROCUREMENT']);
    await screen.findByRole('heading', { name: 'Local Steel Supplies' });
    fireEvent.click(screen.getByRole('button', { name: 'Add one' }));
    expect(screen.getByLabelText(/Vendor code/)).toHaveValue('');
  });

  const ORDERS = [
    { id: 'po-1', number: 'AFRI-0001', status: 'RECEIVED', supplierId: 's-1', projectNumber: null, createdAt: '2026-12-30T08:00:00Z', supplier: { name: 'Hydac' },
      lines: [{ id: 'l-1', orderedQty: '200', receivedQty: '200', material: { sku: 'D', name: 'Disc', unitOfMeasure: 'each' } }, { id: 'l-2', orderedQty: '25', receivedQty: '25', material: { sku: 'W', name: 'Wire', unitOfMeasure: 'kg' } }] },
    { id: 'po-2', number: 'AFRI-0002', status: 'PARTIALLY_RECEIVED', supplierId: 's-1', projectNumber: null, createdAt: '2026-12-30T08:00:00Z', supplier: { name: 'Hydac' },
      lines: [{ id: 'l-3', orderedQty: '500', receivedQty: '250', material: { sku: 'B', name: 'Bolt', unitOfMeasure: 'each' } }] },
  ];
  const withOrders = () => mockGet.mockImplementation(async (path: string) => {
    if (path.startsWith('/purchase-orders')) return ORDERS;
    if (path.startsWith('/suppliers/')) return supplier;
    return [];
  });
  const asked = (prefix: string) => mockGet.mock.calls.map((c) => String(c[0])).filter((p) => p.startsWith(prefix));

  it("asks only for this supplier's orders, and totals them by unit (F21-4, F21-5)", async () => {
    withOrders();
    detailPage(['STORE_CONTROLLER']);
    expect(await screen.findByText('700 each · 25 kg')).toBeInTheDocument();
    expect(screen.getByText('450 each · 25 kg')).toBeInTheDocument();
    expect(asked('/purchase-orders')).toEqual(['/purchase-orders?supplierId=s-1']);
  });

  it('says which kind of order the history lists (F21-1)', async () => {
    withOrders();
    detailPage(['STORE_CONTROLLER']);
    expect(await screen.findByText(/Stores orders raised with this supplier. Project orders are Procurement/)).toBeInTheDocument();
    detailPage(['PROCUREMENT']);
    expect(await screen.findByText(/Project orders raised with this supplier. Stores orders are the store/)).toBeInTheDocument();
  });

  it("names the other side's open orders by count when deactivating (F21-1)", async () => {
    withOrders();
    supplier = { ...HYDAC, openOrders: { stores: 1, projects: 2 } };
    detailPage(['STORE_CONTROLLER']);
    await screen.findByText('AFRI-0002');
    fireEvent.click(screen.getByRole('button', { name: 'Deactivate' }));
    expect(screen.getAllByText(/3 still open \(AFRI-0002, and 2 project orders not listed for you\)/).length).toBeGreaterThan(0);
  });

  it('shows no order figures to someone who sees no orders, and asks for none (F21-2)', async () => {
    withOrders();
    detailPage(['VIEWER']);
    await screen.findByRole('heading', { name: 'Hydac' });
    expect(screen.queryByText('Purchase history')).not.toBeInTheDocument();
    expect(screen.queryByText('No purchase history')).not.toBeInTheDocument();
    expect(asked('/purchase-orders')).toEqual([]);
    expect(screen.getByText('Deliveries')).toBeInTheDocument();
  });

  it('leaves out Deliveries for someone who may not see stock reports (F21-3)', async () => {
    detailPage(['HR']);
    await screen.findByRole('heading', { name: 'Hydac' });
    expect(screen.queryByText('Deliveries')).not.toBeInTheDocument();
    expect(screen.queryByText('Open in Movements')).not.toBeInTheDocument();
    expect(asked('/stock-receipts')).toEqual([]);
  });

  it("refuses an email the server would, on the form, and shows the server's field error under its field (F21-7)", async () => {
    detailPage(['STORE_CONTROLLER']);
    await screen.findByRole('heading', { name: 'Hydac' });
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByText(/Past orders and deliveries show the new details/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Email/), { target: { value: 'a@b.c' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Enter a valid email address.')).toBeInTheDocument();
    expect(mockPatch).not.toHaveBeenCalled();
    mockPatch.mockRejectedValueOnce({ code: 'VALIDATION_ERROR', message: 'Invalid supplier payload', details: { formErrors: [], fieldErrors: { vendorCode: ['Letters, digits and dashes only'] } } });
    fireEvent.change(screen.getByLabelText(/Email/), { target: { value: 'sales@example.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Letters, digits and dashes only')).toBeInTheDocument();
    expect(screen.getByText('Check Vendor code.')).toBeInTheDocument();
    expect(screen.queryByText('Invalid supplier payload')).not.toBeInTheDocument();
  });

  it('shows a refusal under any field the server names, and clears it once that field is edited (F21-7)', async () => {
    detailPage(['STORE_CONTROLLER']);
    await screen.findByRole('heading', { name: 'Hydac' });
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    mockPatch.mockRejectedValueOnce({ code: 'VALIDATION_ERROR', message: 'Invalid supplier payload', details: { formErrors: [], fieldErrors: { notes: ['At most 2000 characters'], name: ['Too long'] } } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('At most 2000 characters')).toBeInTheDocument();
    expect(screen.getByText('Too long')).toBeInTheDocument();
    expect(screen.getByLabelText(/Notes/)).toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(screen.getByLabelText(/Notes/), { target: { value: 'Shorter' } });
    expect(screen.queryByText('At most 2000 characters')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Notes/)).not.toHaveAttribute('aria-invalid');
    expect(screen.getByText('Too long')).toBeInTheDocument();
  });

  it("keeps another field's summary out of the Name error (F21-7)", async () => {
    detailPage(['STORE_CONTROLLER']);
    await screen.findByRole('heading', { name: 'Hydac' });
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    mockPatch.mockRejectedValueOnce({ code: 'VALIDATION_ERROR', message: 'Invalid supplier payload', details: { formErrors: [], fieldErrors: { contactEmail: ['Not an email'] } } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Check Email.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: '' } });
    // The summary stays in the alert, never under Name.
    expect(screen.getByText('Check Email.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Name/)).not.toHaveAttribute('aria-invalid');
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Name is required.')).toBeInTheDocument();
    expect(screen.queryByText('Check Email.')).not.toBeInTheDocument();
  });

  it("doesn't call the reader's own open orders unlisted while their list has failed (F21-1)", async () => {
    supplier = { ...HYDAC, openOrders: { stores: 1, projects: 2 } };
    mockGet.mockImplementation(async (path: string) => {
      if (path.startsWith('/suppliers/')) return supplier;
      if (path.startsWith('/purchase-orders')) throw { code: 'SERVICE_UNAVAILABLE', message: 'Down' };
      return [];
    });
    detailPage(['STORE_CONTROLLER']);
    await screen.findByRole('heading', { name: 'Hydac' });
    fireEvent.click(screen.getByRole('button', { name: 'Deactivate' }));
    expect(screen.getAllByText(/3 still open \(2 project orders not listed for you\)/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Stores order.? not listed/)).not.toBeInTheDocument();
  });

  it('says when the supplier does not exist', async () => {
    mockGet.mockImplementation(async (path: string) => {
      if (path.startsWith('/suppliers/')) throw { code: 'NOT_FOUND', message: 'Supplier not found' };
      return [];
    });
    detailPage(['VIEWER']);
    expect(await screen.findByText('Supplier not found')).toBeInTheDocument();
  });
});
