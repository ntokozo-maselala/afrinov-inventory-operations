// Order stock's Feature 11 findings: a Stores order's bar names the store
// controller (F11-2), quantities are shown unit by unit (F11-3) with the unit
// in the ordinary font (F11-4), a failed action reads plainly (F11-1), an
// order decided elsewhere closes the box (F11-5), and the SKU stays on one line (F11-7).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const { mockGet, mockPost, signedIn } = vi.hoisted(() => ({ mockGet: vi.fn(), mockPost: vi.fn(), signedIn: { roles: [] as string[] } }));
vi.mock('../api/client', () => ({
  api: { get: mockGet, post: mockPost, patch: vi.fn(), del: vi.fn() },
  isApiError: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e,
}));
vi.mock('../auth', () => ({ useAuth: () => ({ user: { name: 'Someone', roles: signedIn.roles } }) }));
vi.mock('../config/features', () => ({ PROCUREMENT_ENABLED: true }));

const { PurchaseOrderDetail, stepRole, barSteps } = await import('./PurchaseOrderDetail');
const { openOrdersOf } = await import('./PurchaseOrderForm');
const { ToastProvider } = await import('../components/Toast');

const line = (id: string, sku: string, name: string, unit: string, qty: string, price: string) => ({
  id, materialId: `m-${id}`, material: { sku, name, unitOfMeasure: unit }, orderedQty: qty, receivedQty: '0', unitPrice: price,
  subtotal: (Number(qty) * Number(price)).toFixed(2), vat: '0.00', net: (Number(qty) * Number(price)).toFixed(2),
});
const storesOrder = (status: string) => ({
  id: 'po-6', number: 'AFRI-0006', status, supplierId: 's-1', supplier: { name: 'Sample Safety Supplies' }, projectNumber: null,
  createdAt: '2026-12-25T06:43:00Z', currency: 'ZAR', vatRate: '15', totals: { subtotal: '4585.00', vat: '687.75', net: '5272.75', unpricedLines: 0 },
  lines: [line('1', 'CON-020', 'Hydraulic oil ISO 46', 'l', '35', '95'), line('2', 'PPE-010', 'Leather welding gloves', 'pair', '28', '45')],
});
const approval = { subtotal: '4585.00', vat: '687.75', net: '5272.75', unpricedLines: 0, currency: 'ZAR', canApprove: true, reason: null, randValue: '4585.00', exchangeRate: null, noRate: false,
  steps: [{ step: 'MANAGER', label: 'Procurement Manager', signature: null }], next: { step: 'MANAGER', label: 'Procurement Manager' }, approvers: [{ id: 'u-pm', name: 'Themba Sithole', standIn: false }] };

let po = storesOrder('PENDING_APPROVAL');
beforeEach(() => {
  po = storesOrder('PENDING_APPROVAL');
  mockGet.mockReset().mockImplementation(async (path: string) => {
    if (path === '/purchase-orders/po-6') return po;
    if (path === '/purchase-orders/po-6/approval') return approval;
    return [];
  });
  mockPost.mockReset().mockResolvedValue({});
});

const page = (roles: string[]) => {
  signedIn.roles = roles;
  render(
    <MemoryRouter initialEntries={['/stock/orders/po-6']}>
      <ToastProvider><Routes><Route path="/stock/orders/:id" element={<PurchaseOrderDetail />} /></Routes></ToastProvider>
    </MemoryRouter>,
  );
};
const approve = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getAllByRole('button').find((b) => /^Approve/.test(b.textContent ?? ''))!);
  return dialog;
};

describe('the bar on a Stores order (F11-2)', () => {
  it('names the Store Controller on the steps the store does, and the Buyer on a project order', () => {
    expect(stepRole('DRAFT', null, 'stores')).toBe('Store Controller');
    expect(stepRole('PENDING_APPROVAL', null, 'stores')).toBe('Store Controller');
    expect(stepRole('CLOSED', null, 'stores')).toBe('Store Controller');
    expect(stepRole('DRAFT', null, 'projects')).toBe('Buyer');
    expect(stepRole('DRAFT', null)).toBe('Buyer');
  });

  it("shows the store controller's own name on a step they did", () => {
    const history = [{ id: 'h1', action: 'PO_CREATED', createdAt: '2026-12-25T06:43:00Z', actorName: 'Naledi Dlamini', actorRoles: ['STORE_CONTROLLER'], after: { status: 'DRAFT' } }];
    const stores = barSteps('DRAFT', history as never, null, [], 'stores');
    expect(stores[0]!.line!.label).toBe('Naledi D.');
    expect(stores.find((s) => s.key === 'CLOSED')!.line!.label).toBe('Store Controller');
    // On a project order the store controller isn't the buyer, so the role shows.
    expect(barSteps('DRAFT', history as never, null, [], 'projects')[0]!.line!.label).toBe('Buyer');
  });
});

describe("a Stores order's page", () => {
  it('shows quantities unit by unit, the unit in the ordinary font and the SKU on one line (F11-3, F11-4, F11-7)', async () => {
    page(['STORE_CONTROLLER']);
    const summary = (await screen.findByRole('heading', { name: 'Summary' })).closest('aside')!;
    expect(within(summary).getByText('l')).toHaveClass('font-sans');
    expect(within(summary).getByText('pair')).toBeInTheDocument();
    expect(summary.textContent).not.toMatch(/\b63\b/);
    expect(screen.getByRole('link', { name: 'CON-020' })).toHaveClass('whitespace-nowrap');
    const ordered = screen.getAllByText('l').find((n) => n.closest('td'));
    expect(ordered).toHaveClass('font-sans');
  });

  it('asks to approve the lines unit by unit, never as one total of units (F11-3)', async () => {
    page(['PROCUREMENT_MANAGER']);
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    expect(await screen.findByText(/Approve AFRI-0006 from Sample Safety Supplies\. 2 lines: 35 l · 28 pair\./)).toBeInTheDocument();
  });

  it('closes the box and reads the order again when someone else signed it first (F11-5)', async () => {
    page(['PROCUREMENT_MANAGER']);
    // Someone else signed it while the box was open: the server now holds it approved.
    mockPost.mockImplementationOnce(async () => {
      po = storesOrder('APPROVED');
      throw { code: 'INVALID_STATE', message: 'Cannot approve a PO in status APPROVED', details: { status: 'APPROVED' } };
    });
    const reads = () => mockGet.mock.calls.filter(([p]) => p === '/purchase-orders/po-6').length;
    await waitFor(() => expect(reads()).toBe(1));
    await approve();
    expect(await screen.findByText('Someone else changed this order first')).toBeInTheDocument();
    expect(screen.getByText("AFRI-0006 is approved now, so it wasn't approved. The page shows it as it stands.")).toBeInTheDocument();
    expect(screen.queryByText(/status APPROVED/)).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(reads()).toBe(2));
    // The page shows the order as it stands now: approved, with nothing left to approve.
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument());
    expect(screen.getAllByText('Approved').length).toBeGreaterThan(0);
  });

  it('says plainly what could not be done (F11-1)', async () => {
    page(['PROCUREMENT_MANAGER']);
    mockPost.mockRejectedValueOnce({ code: 'VALIDATION_ERROR', message: 'Every line needs a price before the order can be approved' });
    await approve();
    expect(await screen.findByText('Could not approve AFRI-0006')).toBeInTheDocument();
    expect(screen.queryByText(/Could not approved/)).not.toBeInTheDocument();
  });
});

describe('what needs ordering, less what open orders hold (F11-6)', () => {
  const orders = [
    { number: 'AFRI-0005', status: 'PENDING_APPROVAL', lines: [{ materialId: 'm-bolt', orderedQty: '460' }] },
    { number: 'AFRI-0008', status: 'DRAFT', lines: [{ materialId: 'm-bolt', orderedQty: '100' }, { materialId: 'm-washer', orderedQty: '500' }] },
    { number: 'AFRI-0004', status: 'APPROVED', lines: [{ materialId: 'm-bolt', orderedQty: '50' }] },
    { number: 'AFRI-0002', status: 'CANCELLED', lines: [{ materialId: 'm-bolt', orderedQty: '400' }] },
  ];

  it('counts drafts and orders waiting to be signed, not signed or cancelled ones', () => {
    expect(openOrdersOf(orders, 'm-bolt')).toEqual([
      { number: 'AFRI-0005', status: 'PENDING_APPROVAL', qty: 460 },
      { number: 'AFRI-0008', status: 'DRAFT', qty: 100 },
    ]);
    expect(openOrdersOf(orders, 'm-nut')).toEqual([]);
  });
});
