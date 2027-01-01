// Mutation-flow tests for the frontend-only mock API layer.
//
// These tests exercise the mock backend's write paths (POST/PATCH/DELETE)
// to verify that the mock enforces the same ADR-002 invariants the real
// backend does:
//   - balances are derived from posted transactions (never stored directly),
//   - issues cannot drive a balance below zero (when prevention is on),
//   - transfers are atomic and paired,
//   - SKUs are unique,
//   - PO state-machine transitions reject invalid source states,
//   - goods-receipt posting rejects receiving more than the ordered quantity.
//
// The mock is reset between tests via `resetMockState()`.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Counter receipts, as with procurement off; receiving against orders needs no switch in the mock.
vi.mock('../config/features', () => ({ PROCUREMENT_ENABLED: false }));
import { createMockApi, resetMockState, mockOrderRaisedBy } from './mockApi';
import { isApiError } from '../api/client';
import type { ApiError } from '../api/client';
import type { MockPurchaseOrder, MockSupplier } from './types';

const api = createMockApi();

/** Issue one line to a recipient ('rcp-1' is Sabelo, active in the seed). */
async function issue(materialId: string, locationId: string, quantity: number, recipientId = 'rcp-1'): Promise<string> {
  const { transactionIds } = await api.post<{ transactionIds: string[] }>('/inventory-issues', {
    recipientId, lines: [{ materialId, locationId, quantity }],
  });
  return transactionIds[0]!;
}

describe('mock API mutation flows', () => {
  beforeEach(() => {
    resetMockState();
  });

  it('initializes existing demo orders with supplier details that survive later supplier edits', async () => {
    const po = await api.get<MockPurchaseOrder>('/purchase-orders/po-1');
    const supplier = await api.get<MockSupplier>(`/suppliers/${po.supplierId}`);
    const expected = {
      supplierContactName: supplier.contactName ?? null, supplierContactPhone: supplier.contactPhone ?? null,
      supplierContactEmail: supplier.contactEmail ?? null, supplierAddress: supplier.address ?? null,
    };
    expect(po).toMatchObject(expected);
    await api.patch(`/suppliers/${po.supplierId}`, { contactName: 'New contact', contactPhone: null, contactEmail: 'new@example.com', address: 'New branch' });
    expect(await api.get(`/purchase-orders/${po.id}`)).toMatchObject(expected);
  });

  describe('suppliers (vendor fields, edit, deactivate)', () => {
    it('adds a supplier with a vendor code, tidied, and ZAR by default', async () => {
      const s = await api.post<{ id: string; vendorCode: string; currency: string; paymentTerms: string }>('/suppliers', { name: 'Fast Flame', vendorCode: ' v003', paymentTerms: 'cod' });
      expect(s).toMatchObject({ vendorCode: 'V003', currency: 'ZAR', paymentTerms: 'C.O.D' });
      expect(await api.get(`/suppliers/${s.id}`)).toMatchObject({ name: 'Fast Flame' });
    });

    it('refuses a vendor code another supplier has', async () => {
      const e = await api.post('/suppliers', { name: 'Someone else', vendorCode: 'V007' }).catch((x: unknown) => x);
      expect(isApiError(e) && (e as ApiError).code).toBe('CONFLICT');
    });

    it('edits only the fields sent, and clears one with null', async () => {
      const after = await api.patch<Record<string, unknown>>('/suppliers/sup-1', { paymentTerms: 'C.O.D', address: null });
      expect(after).toMatchObject({ name: 'Hydroscand', vendorCode: 'V007', paymentTerms: 'C.O.D' });
      expect(after.address).toBeUndefined();
    });

    it('takes no new purchase orders for an inactive supplier', async () => {
      await api.patch('/suppliers/sup-1', { active: false });
      const e = await api.post('/purchase-orders', { supplierId: 'sup-1', lines: [{ materialId: 'mat-1', orderedQty: 1 }] }).catch((x: unknown) => x);
      expect(isApiError(e) && (e as ApiError).code).toBe('VALIDATION_ERROR');
    });
  });

  describe('purchase order prices and VAT', () => {
    type Priced = { id: string; currency: string; vatRate: string; lines: Array<{ id: string; net: string | null }>; totals: { net: string; unpricedLines: number } };

    it('keeps prices and works out the totals at the VAT setting for rand suppliers', async () => {
      const po = await api.post<{ id: string }>('/purchase-orders', { supplierId: 'sup-1', lines: [{ materialId: 'mat-1', orderedQty: 3, unitPrice: 12.5 }, { materialId: 'mat-2', orderedQty: 1 }] });
      const read = await api.get<Priced>(`/purchase-orders/${po.id}`);
      expect(read).toMatchObject({ currency: 'ZAR', vatRate: '15', totals: { net: '43.13', unpricedLines: 1 } });
    });

    it('starts a foreign-currency order at 0%', async () => {
      await api.patch('/suppliers/sup-2', { currency: 'EUR' });
      const po = await api.post<{ id: string }>('/purchase-orders', { supplierId: 'sup-2', lines: [{ materialId: 'mat-1', orderedQty: 1, unitPrice: 100 }] });
      expect(await api.get<Priced>(`/purchase-orders/${po.id}`)).toMatchObject({ currency: 'EUR', vatRate: '0', totals: { net: '100.00' } });
    });

    it('edits a line price and the VAT rate', async () => {
      const po = await api.post<{ id: string }>('/purchase-orders', { supplierId: 'sup-1', lines: [{ materialId: 'mat-1', orderedQty: 4 }] });
      const lineId = (await api.get<Priced>(`/purchase-orders/${po.id}`)).lines[0]!.id;
      await api.patch(`/purchase-orders/${po.id}`, { vatRate: 0, linePrices: [{ lineId, unitPrice: 2.5 }] });
      expect((await api.get<Priced>(`/purchase-orders/${po.id}`)).totals).toMatchObject({ net: '10.00', unpricedLines: 0 });
    });
  });

  describe('goods receipts against an order (workflow Phase 1)', () => {
    it('refuses lines that do not name their order line, and credits the order when they do', async () => {
      const po = await api.get<{ id: string; supplierId: string; lines: Array<{ id: string; materialId: string }> }>('/purchase-orders/po-1');
      const line = po.lines[0]!;
      const bad = await api.post('/goods-receipts', { purchaseOrderId: po.id, supplierId: po.supplierId, deliveryRef: 'DN-1', lines: [{ materialId: line.materialId, locationId: 'loc-1', quantity: 1 }] }).catch((x: unknown) => x);
      expect(isApiError(bad) && (bad as ApiError).code).toBe('VALIDATION_ERROR');
      const gr = await api.post<{ id: string }>('/goods-receipts', { purchaseOrderId: po.id, supplierId: po.supplierId, deliveryRef: 'DN-1', lines: [{ materialId: line.materialId, locationId: 'loc-1', quantity: 1, purchaseOrderLineId: line.id }] });
      await api.post(`/goods-receipts/${gr.id}/post`, {});
      const after = await api.get<{ status: string; lines: Array<{ id: string; receivedQty: string }> }>('/purchase-orders/po-1');
      expect(after.status).toBe('PARTIALLY_RECEIVED');
      expect(after.lines.find((l) => l.id === line.id)!.receivedQty).toBe('1');
    });
  });

  describe('purchase order numbers and revisions', () => {
    it('numbers new orders AFRI-NNNN, from the setting, past the demo PO-2026 orders', async () => {
      const a = await api.post<{ number: string }>('/purchase-orders', { supplierId: 'sup-1', lines: [{ materialId: 'mat-1', orderedQty: 1 }] });
      const b = await api.post<{ number: string }>('/purchase-orders', { supplierId: 'sup-1', lines: [{ materialId: 'mat-1', orderedQty: 1 }] });
      expect([a.number, b.number]).toEqual(['AFRI-0001', 'AFRI-0002']);
    });

    it('raises the revision when an approved order changes, not for a draft or an unchanged save', async () => {
      const po = await api.post<{ id: string }>('/purchase-orders', { supplierId: 'sup-1', shippingTerms: 'FOB', lines: [{ materialId: 'mat-1', orderedQty: 1, unitPrice: 2 }] });
      await api.patch(`/purchase-orders/${po.id}`, { notes: 'Call first' });
      expect((await api.get<{ revision: number }>(`/purchase-orders/${po.id}`)).revision).toBe(0);
      await api.post(`/purchase-orders/${po.id}/submit`, {});
      mockOrderRaisedBy(po.id, 'user-2'); // raised by someone else: nobody approves their own
      await api.post(`/purchase-orders/${po.id}/approve`, {});
      await api.patch(`/purchase-orders/${po.id}`, { shippingTerms: 'FOB' });
      expect((await api.get<{ revision: number }>(`/purchase-orders/${po.id}`)).revision).toBe(0);
      await api.patch(`/purchase-orders/${po.id}`, { shippingTerms: 'Ex works' });
      expect((await api.get<{ revision: number }>(`/purchase-orders/${po.id}`)).revision).toBe(1);
    });
  });

  describe('purchase order approval by value', () => {
    async function submitted(lines: Array<{ materialId: string; orderedQty: number; unitPrice?: number }>) {
      const po = await api.post<{ id: string }>('/purchase-orders', { supplierId: 'sup-1', vatRate: 15, lines });
      await api.post(`/purchase-orders/${po.id}/submit`, {});
      mockOrderRaisedBy(po.id, 'user-2'); // raised by someone else: nobody approves their own
      return po.id;
    }

    // As the server (Qodo, PR #151): the demo user never approves an order they raised.
    it('refuses to let the demo user approve an order they raised, and leaves it off their list', async () => {
      const po = await api.post<{ id: string }>('/purchase-orders', { supplierId: 'sup-1', vatRate: 15, lines: [{ materialId: 'mat-1', orderedQty: 1, unitPrice: 10 }] });
      await api.post(`/purchase-orders/${po.id}/submit`, {});
      expect(await api.get(`/purchase-orders/${po.id}/approval`)).toMatchObject({ canApprove: false, reason: 'You raised this order, so someone else must sign it.' });
      const e = await api.post(`/purchase-orders/${po.id}/approve`, {}).catch((x: unknown) => x);
      expect(isApiError(e) && (e as ApiError)).toMatchObject({ code: 'FORBIDDEN', message: 'You raised this order, so someone else must sign it.' });
      expect((await api.get<Array<{ id: string }>>('/purchase-orders?awaitingMyApproval=true')).map((o) => o.id)).not.toContain(po.id);
    });

    // As the server (ADR-096): nor one whose money or signed terms they changed.
    it('refuses to let the demo user approve or send back an order they changed', async () => {
      const id = await submitted([{ materialId: 'mat-1', orderedQty: 1, unitPrice: 10 }]);
      await api.patch(`/purchase-orders/${id}`, { notes: 'Only a remark' });
      expect(await api.get(`/purchase-orders/${id}/approval`)).toMatchObject({ canApprove: true, canSendBack: true });
      await api.patch(`/purchase-orders/${id}`, { shippingTerms: 'Ex works' });
      const reason = 'You changed what this order is signed for, so someone else must sign it.';
      expect(await api.get(`/purchase-orders/${id}/approval`)).toMatchObject({ canApprove: false, canSendBack: false, reason });
      for (const [path, body] of [['approve', {}], ['send-back', { reason: 'x' }]] as const) {
        expect(await api.post(`/purchase-orders/${id}/${path}`, body).catch((x: unknown) => x)).toMatchObject({ code: 'FORBIDDEN', message: reason });
      }
    });

    it('sends an approved order back for signing when its signed terms change', async () => {
      const id = await submitted([{ materialId: 'mat-1', orderedQty: 1, unitPrice: 10 }]);
      await api.post(`/purchase-orders/${id}/approve`, {});
      await api.patch(`/purchase-orders/${id}`, { shippingTerms: 'Ex works' });
      expect(await api.get(`/purchase-orders/${id}`)).toMatchObject({ status: 'PENDING_APPROVAL', signatures: [], revision: 1 });
    });

    it('refuses to approve while a line has no price', async () => {
      const id = await submitted([{ materialId: 'mat-1', orderedQty: 1 }]);
      expect((await api.get<{ canApprove: boolean; unpricedLines: number }>(`/purchase-orders/${id}/approval`))).toMatchObject({ canApprove: false, unpricedLines: 1 });
      const e = await api.post(`/purchase-orders/${id}/approve`, {}).catch((x: unknown) => x);
      expect(isApiError(e) && (e as ApiError).code).toBe('VALIDATION_ERROR');
    });

    it('takes the Manager and then the Director on a project order from R200 000, excluding VAT', async () => {
      const projects = await api.get<Array<{ projectNumber: string; status?: string; active?: boolean }>>('/projects');
      const projectNumber = projects.find((p) => p.active !== false && p.status !== 'COMPLETED' && p.status !== 'CANCELLED')!.projectNumber;
      const beam = await api.post<{ id: string }>('/materials', { sku: 'MOCK-BEAM-SIGN', name: 'Beam', category: 'PROJECT_MATERIAL', unitOfMeasure: 'each', projectNumber });
      const raise = async (unitPrice: number) => {
        const po = await api.post<{ id: string }>('/purchase-orders', { supplierId: 'sup-1', projectNumber, vatRate: 15, lines: [{ materialId: beam.id, orderedQty: 1, unitPrice }] });
        // Raised by someone else: the demo user signs what others raise (ADR-028).
        mockOrderRaisedBy(po.id, 'user-2');
        await api.post(`/purchase-orders/${po.id}/submit`, {});
        return po.id;
      };
      const small = await raise(199999.99);
      expect(await api.post(`/purchase-orders/${small}/approve`, {})).toMatchObject({ status: 'APPROVED' });

      const big = await raise(200000);
      expect(await api.get(`/purchase-orders/${big}/approval`)).toMatchObject({ randValue: '200000.00', next: { step: 'MANAGER' }, steps: [{ step: 'MANAGER' }, { step: 'DIRECTOR' }] });
      expect(await api.post(`/purchase-orders/${big}/approve`, {})).toMatchObject({ status: 'PENDING_APPROVAL' });
      expect(await api.get(`/purchase-orders/${big}/approval`)).toMatchObject({ next: { step: 'DIRECTOR' } });
      expect(await api.post(`/purchase-orders/${big}/approve`, {})).toMatchObject({ status: 'APPROVED' });
    });

    it('takes one signature on a Stores order at any value', async () => {
      const id = await submitted([{ materialId: 'mat-1', orderedQty: 1, unitPrice: 5000000 }]);
      expect(await api.post(`/purchase-orders/${id}/approve`, {})).toMatchObject({ status: 'APPROVED' });
    });

    it('needs an exchange rate to submit an order in another currency, and locks it', async () => {
      const usd = await api.post<{ id: string }>('/suppliers', { name: 'Mock USD supplier', currency: 'USD' });
      const po = await api.post<{ id: string }>('/purchase-orders', { supplierId: usd.id, lines: [{ materialId: 'mat-1', orderedQty: 1, unitPrice: 100 }] });
      const e = await api.post(`/purchase-orders/${po.id}/submit`, {}).catch((x: unknown) => x);
      expect(isApiError(e) && (e as ApiError).code).toBe('VALIDATION_ERROR');
      await api.patch('/settings', { updates: { 'purchaseOrders.exchangeRateUSD': 18.5 } });
      try {
        await api.post(`/purchase-orders/${po.id}/submit`, {});
        await api.patch('/settings', { updates: { 'purchaseOrders.exchangeRateUSD': 25 } });
        expect(await api.get(`/purchase-orders/${po.id}/approval`)).toMatchObject({ exchangeRate: '18.5', randValue: '1850.00' });
      } finally {
        // Settings outlive resetMockState.
        await api.patch('/settings', { updates: { 'purchaseOrders.exchangeRateUSD': 0 } });
      }
    });
  });

  describe('purchase order details', () => {
    type Detailed = Record<string, unknown> & { lines: Array<{ id: string; deliveryDate?: string | null }> };

    it('fills the delivery block from Settings and the terms from the supplier', async () => {
      await api.patch('/suppliers/sup-1', { paymentTerms: '30 DAYS NETT' });
      const po = await api.post<{ id: string }>('/purchase-orders', { supplierId: 'sup-1', lines: [{ materialId: 'mat-1', orderedQty: 1 }] });
      expect(await api.get<Detailed>(`/purchase-orders/${po.id}`)).toMatchObject({
        paymentTerms: '30 DAYS NETT', deliveryMethod: 'DELIVERY', deliveryTo: 'Afrinov (PTY) Ltd', deliveryCountry: 'South Africa',
      });
    });

    it('refuses an unknown project, and edits details and a line date', async () => {
      const bad = await api.post('/purchase-orders', { supplierId: 'sup-1', projectNumber: 'NOPE', lines: [{ materialId: 'mat-1', orderedQty: 1 }] }).catch((x: unknown) => x);
      expect(isApiError(bad) && (bad as ApiError).code).toBe('VALIDATION_ERROR');
      const po = await api.post<{ id: string }>('/purchase-orders', { supplierId: 'sup-1', shippingTerms: 'FOB', lines: [{ materialId: 'mat-1', orderedQty: 1 }] });
      const lineId = (await api.get<Detailed>(`/purchase-orders/${po.id}`)).lines[0]!.id;
      await api.patch(`/purchase-orders/${po.id}`, { shippingTerms: null, penaltiesApply: true, lineDeliveryDates: [{ lineId, deliveryDate: '2026-12-01' }] });
      const read = await api.get<Detailed>(`/purchase-orders/${po.id}`);
      expect(read).toMatchObject({ shippingTerms: null, penaltiesApply: true });
      // An order has one date (ADR-099): a line's is the order's.
      expect(read.expectedDeliveryDate).toBe('2026-12-01');
      expect(read.lines.every((l) => !l.deliveryDate)).toBe(true);
      // A time counts as its UTC day, as on the server: 00:30 in South Africa is still the day before in UTC.
      await api.patch(`/purchase-orders/${po.id}`, { expectedDeliveryDate: '2026-12-10T00:30:00+02:00' });
      expect((await api.get<Detailed>(`/purchase-orders/${po.id}`)).expectedDeliveryDate).toBe('2026-12-09');
      // A date that isn't one is refused, changing nothing.
      const { expectedDeliveryDate, notes } = await api.get<Detailed>(`/purchase-orders/${po.id}`);
      await expect(api.patch(`/purchase-orders/${po.id}`, { notes: 'Not saved', expectedDeliveryDate: 'soon' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      expect(await api.get<Detailed>(`/purchase-orders/${po.id}`)).toMatchObject({ expectedDeliveryDate, notes });
      expect(expectedDeliveryDate).toBe('2026-12-09');
    });
  });

  describe('purchase order supplier details', () => {
    const supplier = { contactName: 'Nicole', contactPhone: '011 452 8413', contactEmail: 'nicole@example.com', address: '23 Grader Road, Spartan' };
    const copied = { supplierContactName: 'Nicole', supplierContactPhone: '011 452 8413', supplierContactEmail: 'nicole@example.com', supplierAddress: '23 Grader Road, Spartan' };
    const cleared = { supplierContactName: null, supplierContactPhone: null, supplierContactEmail: null, supplierAddress: null };

    async function createOrder(details: Partial<MockPurchaseOrder> = {}) {
      return api.post<MockPurchaseOrder>('/purchase-orders', {
        supplierId: 'sup-1', lines: [{ materialId: 'mat-1', orderedQty: 1 }], ...details,
      });
    }

    beforeEach(async () => { await api.patch('/suppliers/sup-1', supplier); });

    it('keeps a snapshot on a new order when the supplier is subsequently changed', async () => {
      const po = await createOrder();
      expect(po).toMatchObject(copied);
      await api.patch('/suppliers/sup-1', { contactName: 'Sean', contactPhone: null, contactEmail: 'sean@example.com', address: 'Branch 2' });
      await api.patch(`/purchase-orders/${po.id}`, { notes: 'Unrelated order edit' });
      expect(await api.get(`/purchase-orders/${po.id}`)).toMatchObject(copied);
      expect(await createOrder()).toMatchObject({ supplierContactName: 'Sean', supplierContactPhone: null, supplierContactEmail: 'sean@example.com', supplierAddress: 'Branch 2' });
    });

    it('combines order overrides, cleared fields and supplier defaults independently', async () => {
      expect(await createOrder({ supplierContactName: '  Sean  ', supplierContactPhone: null, supplierAddress: '  Branch 2\nRoodekop  ' }))
        .toMatchObject({ ...copied, supplierContactName: 'Sean', supplierContactPhone: null, supplierAddress: 'Branch 2\nRoodekop' });
      expect(await api.get<MockSupplier>('/suppliers/sup-1')).toMatchObject(supplier);
    });

    it.each([null, '', ' \t\n '])('keeps explicit clears on creation and edit (%j)', async (value) => {
      const blankDetails = { supplierContactName: value, supplierContactPhone: value, supplierContactEmail: value, supplierAddress: value };
      expect(await createOrder(blankDetails)).toMatchObject(cleared);
      const po = await createOrder();
      await api.patch(`/purchase-orders/${po.id}`, blankDetails);
      await api.patch(`/purchase-orders/${po.id}`, { notes: 'Do not repopulate' });
      expect(await api.get(`/purchase-orders/${po.id}`)).toMatchObject(cleared);
      expect(await api.get<MockSupplier>('/suppliers/sup-1')).toMatchObject(supplier);
    });

    it('stores absent supplier details as nulls', async () => {
      await api.patch('/suppliers/sup-1', { contactName: null, contactPhone: null, contactEmail: null, address: null });
      expect(await createOrder()).toMatchObject(cleared);
    });
  });

  describe('POST /materials (create)', () => {
    it('creates a material and returns it', async () => {
      const result = await api.post<{ id: string; sku: string; name: string; active: boolean }>('/materials', {
        sku: 'TEST-001',
        name: 'Test Bolt',
        category: 'FASTENERS_SLUGS_INSULATION',
        unitOfMeasure: 'each',
      });
      expect(result.sku).toBe('TEST-001');
      expect(result.name).toBe('Test Bolt');
      expect(result.active).toBe(true);
      expect(result.id).toBeTruthy();
    });

    it('rejects a duplicate SKU with CONFLICT', async () => {
      await api.post('/materials', {
        sku: 'DUP-SKU',
        name: 'First',
        category: 'FASTENERS_SLUGS_INSULATION',
        unitOfMeasure: 'each',
      });
      let caught: ApiError | undefined;
      try {
        await api.post('/materials', {
          sku: 'DUP-SKU',
          name: 'Second',
          category: 'FASTENERS_SLUGS_INSULATION',
          unitOfMeasure: 'each',
        });
      } catch (e) {
        if (isApiError(e)) caught = e;
      }
      expect(caught).toBeDefined();
      expect(caught!.code).toBe('CONFLICT');
      expect(caught!.message).toMatch(/SKU.*already exists/i);
    });

    it('rejects missing required fields with VALIDATION_ERROR', async () => {
      let caught: ApiError | undefined;
      try {
        await api.post('/materials', { name: 'No SKU', unitOfMeasure: 'each' });
      } catch (e) {
        if (isApiError(e)) caught = e;
      }
      expect(caught).toBeDefined();
      expect(caught!.code).toBe('VALIDATION_ERROR');
    });
  });

  // ── Inventory mutations (ADR-002) ───────────────────────────────────────
  describe('inventory issue / transfer / adjust', () => {
    // The seed data gives mat-1 at loc-1: 120 received - 70 issued - 20 transferred = 30.
    it('issues only up to the available balance', async () => {
      const before = await api.get<Array<{ materialId: string; locationId: string; quantity: string }>>(
        '/reports/current-stock?materialId=mat-1',
      );
      const loc1 = before.find((r) => r.locationId === 'loc-1');
      expect(loc1).toBeTruthy();
      const qtyBefore = Number(loc1!.quantity);
      expect(qtyBefore).toBe(30);

      await issue('mat-1', 'loc-1', 10);
      const after = await api.get<Array<{ materialId: string; locationId: string; quantity: string }>>(
        '/reports/current-stock?materialId=mat-1',
      );
      const loc1After = after.find((r) => r.locationId === 'loc-1');
      expect(Number(loc1After!.quantity)).toBe(20);
    });

    it('rejects an issue that would exceed the balance with INSUFFICIENT_BALANCE', async () => {
      // mat-1 at loc-1 has 30 after seed. Asking for 100 should fail.
      let caught: ApiError | undefined;
      try {
        await issue('mat-1', 'loc-1', 100);
      } catch (e) {
        if (isApiError(e)) caught = e;
      }
      expect(caught).toBeDefined();
      expect(caught!.code).toBe('INSUFFICIENT_BALANCE');
      // Balance must be unchanged after a rejected issue.
      const stock = await api.get<Array<{ materialId: string; locationId: string; quantity: string }>>(
        '/reports/current-stock?materialId=mat-1',
      );
      expect(Number(stock.find((s) => s.locationId === 'loc-1')!.quantity)).toBe(30);
    });

    it('transfer moves stock atomically between two locations', async () => {
      // mat-1 at loc-1 (30) → loc-3 (20). After: loc-1=25, loc-3=25.
      await api.post('/inventory-transfers', {
        materialId: 'mat-1',
        fromLocationId: 'loc-1',
        toLocationId: 'loc-3',
        quantity: 5,
      });
      const stock = await api.get<Array<{ materialId: string; locationId: string; quantity: string }>>(
        '/reports/current-stock?materialId=mat-1',
      );
      const loc1 = stock.find((s) => s.locationId === 'loc-1');
      const loc3 = stock.find((s) => s.locationId === 'loc-3');
      expect(Number(loc1!.quantity)).toBe(25);
      expect(Number(loc3!.quantity)).toBe(25);
    });

    it('transfer to the same location is rejected', async () => {
      let caught: ApiError | undefined;
      try {
        await api.post('/inventory-transfers', {
          materialId: 'mat-1',
          fromLocationId: 'loc-1',
          toLocationId: 'loc-1',
          quantity: 5,
        });
      } catch (e) {
        if (isApiError(e)) caught = e;
      }
      expect(caught).toBeDefined();
      expect(caught!.code).toBe('VALIDATION_ERROR');
    });

    it('adjustment with zero quantity is rejected', async () => {
      let caught: ApiError | undefined;
      try {
        await api.post('/inventory-adjustments', {
          materialId: 'mat-1',
          locationId: 'loc-1',
          quantity: 0,
          reasonCode: 'COUNT_VARIANCE',
        });
      } catch (e) {
        if (isApiError(e)) caught = e;
      }
      expect(caught).toBeDefined();
      expect(caught!.code).toBe('VALIDATION_ERROR');
    });

    it('negative adjustment reduces balance correctly', async () => {
      await api.post('/inventory-adjustments', {
        materialId: 'mat-1',
        locationId: 'loc-1',
        quantity: -5,
        reasonCode: 'DAMAGE',
      });
      const stock = await api.get<Array<{ materialId: string; locationId: string; quantity: string }>>(
        '/reports/current-stock?materialId=mat-1',
      );
      expect(Number(stock.find((s) => s.locationId === 'loc-1')!.quantity)).toBe(25);
    });

    it('rejects a negative adjustment larger than the balance with INSUFFICIENT_BALANCE', async () => {
      let caught: ApiError | undefined;
      try {
        await api.post('/inventory-adjustments', { materialId: 'mat-1', locationId: 'loc-1', quantity: -31, reasonCode: 'LOSS' });
      } catch (e) {
        if (isApiError(e)) caught = e;
      }
      expect(caught?.code).toBe('INSUFFICIENT_BALANCE');
    });
  });

  // ── ADR-002: balances derived from transactions ─────────────────────────
  describe('ADR-002 — balances are derived, not stored', () => {
    it('a posted receipt increases the current-stock balance', async () => {
      const beforeRows = await api.get<Array<{ materialId: string; locationId: string; quantity: string }>>(
        '/reports/current-stock?materialId=mat-8',
      );
      // mat-8 at loc-1: seed receipt 25 - issue 5 = 20
      const before = Number(beforeRows.find((r) => r.locationId === 'loc-1')?.quantity ?? 0);

      await issue('mat-8', 'loc-1', 10);
      const afterRows = await api.get<Array<{ materialId: string; locationId: string; quantity: string }>>(
        '/reports/current-stock?materialId=mat-8',
      );
      const after = Number(afterRows.find((r) => r.locationId === 'loc-1')?.quantity ?? 0);

      expect(after).toBe(before - 10);
    });

    it('inventory-transactions are enriched with material/location names', async () => {
      const txns = await api.get<Array<{ id: string; materialSku: string; locationName: string; type: string }>>(
        '/inventory-transactions?materialId=mat-1',
      );
      expect(txns.length).toBeGreaterThan(0);
      for (const t of txns) {
        expect(t.materialSku).toBeTruthy();
        expect(t.locationName).toBeTruthy();
      }
    });
  });

  // ── Purchase order state machine ────────────────────────────────────────
  describe('purchase order state machine', () => {
    function makeDraftPO() {
      return api.post<{ id: string }>('/purchase-orders', {
        supplierId: 'sup-1',
        // Priced: an order with unpriced lines can't be approved.
        lines: [{ materialId: 'mat-1', orderedQty: 5, unitPrice: 4.5 }],
      });
    }

    it('submit moves a DRAFT PO to PENDING_APPROVAL', async () => {
      const draft = await makeDraftPO();
      const result = await api.post<{ status: string }>(`/purchase-orders/${draft.id}/submit`, {});
      expect(result.status).toBe('PENDING_APPROVAL');
    });

    async function codeOf(p: Promise<unknown>): Promise<string | undefined> {
      try {
        await p;
        return undefined;
      } catch (e) {
        return isApiError(e) ? e.code : 'UNKNOWN';
      }
    }

    async function approvedPO() {
      const draft = await makeDraftPO();
      await api.post(`/purchase-orders/${draft.id}/submit`, {});
      mockOrderRaisedBy(draft.id, 'user-2'); // raised by someone else: nobody approves their own
      await api.post(`/purchase-orders/${draft.id}/approve`, {});
      return draft;
    }

    it('has no shipping stage', async () => {
      const draft = await makeDraftPO();
      expect(await codeOf(api.post(`/purchase-orders/${draft.id}/ship`, { trackingNumber: 'TRK-1' }))).not.toBeUndefined();
    });

    it('refuses to receive a whole order in one call, as the server (system audit D3)', async () => {
      const po = await approvedPO();
      expect(await codeOf(api.post(`/purchase-orders/${po.id}/receive`, { locationId: 'loc-1' }))).toBe('VALIDATION_ERROR');
      expect(await codeOf(api.post(`/purchase-orders/po-none/receive`, { locationId: 'loc-1' }))).toBe('NOT_FOUND');
      expect(await codeOf(api.post('/stock-items', { sku: 'X', name: 'X', category: 'CONSUMABLES', unitOfMeasure: 'each' }))).toBe('VALIDATION_ERROR');
    });

    it('receives everything outstanding on a goods receipt, then closes', async () => {
      const po = await approvedPO();
      const order = await api.get<{ supplierId: string; lines: Array<{ id: string; materialId: string; orderedQty: string }> }>(`/purchase-orders/${po.id}`);
      await api.post('/goods-receipts', { supplierId: order.supplierId, purchaseOrderId: po.id, deliveryRef: 'DN-1', post: true, lines: order.lines.map((l) => ({ materialId: l.materialId, locationId: 'loc-1', quantity: Number(l.orderedQty), purchaseOrderLineId: l.id })) });
      const received = await api.get<{ status: string }>(`/purchase-orders/${po.id}`);
      expect(received.status).toBe('RECEIVED');
      expect(await codeOf(api.post(`/purchase-orders/${po.id}/cancel`, { reason: 'Too late' }))).toBe('INVALID_STATE');
      const closed = await api.post<{ status: string }>(`/purchase-orders/${po.id}/close`, {});
      expect(closed.status).toBe('CLOSED');
    });

    it('refuses goods receipts against a PO that is not approved', async () => {
      const draft = await makeDraftPO();
      const code = await codeOf(api.post('/goods-receipts', {
        purchaseOrderId: draft.id,
        supplierId: 'sup-1', deliveryRef: 'DN-1',
        lines: [{ materialId: 'mat-1', locationId: 'loc-1', quantity: 1 }],
      }));
      expect(code).toBe('INVALID_STATE');
    });

    it('cancelling a DRAFT PO requires a reason', async () => {
      const draft = await makeDraftPO();
      let caught: ApiError | undefined;
      try {
        await api.post<{ status: string }>(`/purchase-orders/${draft.id}/cancel`, {});
      } catch (e) {
        if (isApiError(e)) caught = e;
      }
      expect(caught).toBeDefined();
      expect(caught!.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('reversing a movement', () => {
    it.each(['outTransactionId', 'inTransactionId'] as const)('leaves both balances and history untouched if %s cannot be reversed', async (selectedLeg) => {
      const transfer = await api.post<{ outTransactionId: string; inTransactionId: string }>('/inventory-transfers', {
        materialId: 'mat-1', fromLocationId: 'loc-1', toLocationId: 'loc-3', quantity: 5,
      });
      await issue('mat-1', 'loc-3', 21);
      const before = await api.get('/inventory-transactions?materialId=mat-1');
      await expect(api.post(`/inventory-transactions/${transfer[selectedLeg]}/reversal`, { reason: 'Wrong rack' }))
        .rejects.toMatchObject({ code: 'INSUFFICIENT_BALANCE' });
      expect(await stockAt('loc-1')).toBe(25);
      expect(await stockAt('loc-3')).toBe(4);
      expect(await api.get('/inventory-transactions?materialId=mat-1')).toEqual(before);
    });

    it('refuses to reverse a reversal without changing the restored stock', async () => {
      const transactionId = await issue('mat-1', 'loc-1', 5);
      const { reversalIds } = await api.post<{ reversalIds: string[] }>(`/inventory-transactions/${transactionId}/reversal`, { reason: 'Wrong item' });
      const before = await api.get('/inventory-transactions?materialId=mat-1');
      await expect(api.post(`/inventory-transactions/${reversalIds[0]}/reversal`, { reason: 'Undo reversal' }))
        .rejects.toMatchObject({ code: 'INVALID_STATE' });
      expect(await stockAt('loc-1')).toBe(30);
      expect(await api.get('/inventory-transactions?materialId=mat-1')).toEqual(before);
    });

    it('restores a negative adjustment with its reason code and a trimmed reversal note', async () => {
      const { transactionId } = await api.post<{ transactionId: string }>('/inventory-adjustments', {
        materialId: 'mat-1', locationId: 'loc-1', quantity: -5, reasonCode: 'LOSS', reasonNote: 'Missing stock',
      });
      const { reversalIds } = await api.post<{ reversalIds: string[] }>(`/inventory-transactions/${transactionId}/reversal`, { reason: '  Stock found  ' });
      const history = await api.get<Array<{ id: string }>>('/inventory-transactions?materialId=mat-1');
      expect(history.find((row) => row.id === transactionId)).toMatchObject({
        quantity: '-5', reasonCode: 'LOSS', reasonNote: 'Missing stock', reversedById: reversalIds[0],
      });
      expect(history.find((row) => row.id === reversalIds[0])).toMatchObject({
        type: 'ADJUSTMENT', quantity: '5', reasonCode: 'LOSS', reasonNote: 'Stock found', reversesId: transactionId,
      });
      expect(await stockAt('loc-1')).toBe(30);
    });

    async function stockAt(locationId: string): Promise<number> {
      const stock = await api.get<Array<{ locationId: string; quantity: string }>>('/reports/current-stock?materialId=mat-1');
      return Number(stock.find((s) => s.locationId === locationId)?.quantity ?? 0);
    }

    async function codeOf(p: Promise<unknown>): Promise<string | undefined> {
      try {
        await p;
        return undefined;
      } catch (e) {
        return isApiError(e) ? e.code : 'UNKNOWN';
      }
    }

    it('reverses both legs of a transfer and marks the pair in the history', async () => {
      const { inTransactionId } = await api.post<{ inTransactionId: string }>('/inventory-transfers', {
        materialId: 'mat-1', fromLocationId: 'loc-1', toLocationId: 'loc-3', quantity: 5,
      });

      const { reversalIds } = await api.post<{ reversalIds: string[] }>(
        `/inventory-transactions/${inTransactionId}/reversal`, { reason: 'Wrong store' },
      );

      expect(reversalIds).toHaveLength(2);
      expect(await stockAt('loc-1')).toBe(30);
      expect(await stockAt('loc-3')).toBe(20);
      const history = await api.get<Array<{ id: string; reversesId?: string; reversedById?: string }>>(
        '/inventory-transactions?materialId=mat-1',
      );
      expect(history.find((t) => t.id === inTransactionId)!.reversedById).toBeTruthy();
      expect(history.filter((t) => t.reversesId)).toHaveLength(2);
    });

    it('refuses a second reversal, a blank reason and an unknown id', async () => {
      const { transactionId } = await api.post<{ transactionId: string }>('/inventory-adjustments', {
        materialId: 'mat-1', locationId: 'loc-1', quantity: 2, reasonCode: 'COUNT_VARIANCE',
      });
      expect(await codeOf(api.post(`/inventory-transactions/${transactionId}/reversal`, { reason: ' ' }))).toBe('VALIDATION_ERROR');
      await api.post(`/inventory-transactions/${transactionId}/reversal`, { reason: 'Counted twice' });
      expect(await codeOf(api.post(`/inventory-transactions/${transactionId}/reversal`, { reason: 'Again' }))).toBe('CONFLICT');
      expect(await codeOf(api.post('/inventory-transactions/missing/reversal', { reason: 'Typo' }))).toBe('NOT_FOUND');
    });

    it('no longer accepts edits to a posted transaction', async () => {
      const { transactionId } = await api.post<{ transactionId: string }>('/inventory-adjustments', {
        materialId: 'mat-1', locationId: 'loc-1', quantity: 2, reasonCode: 'COUNT_VARIANCE',
      });
      expect(await codeOf(api.patch(`/inventory-transactions/${transactionId}`, { actorId: 'user-2' }))).not.toBeUndefined();
    });
  });

  describe('recipients ("Issued To")', () => {
    async function codeOf(p: Promise<unknown>): Promise<string | undefined> {
      try {
        await p;
        return undefined;
      } catch (e) {
        return isApiError(e) ? e.code : 'UNKNOWN';
      }
    }

    it('adds a recipient and refuses a duplicate name, ignoring case', async () => {
      const created = await api.post<{ id: string; name: string; active: boolean }>('/recipients', { name: ' Bukho ', type: 'WORKER' });
      expect(created).toMatchObject({ name: 'Bukho', active: true });
      expect(await codeOf(api.post('/recipients', { name: 'BUKHO', type: 'CONTRACTOR' }))).toBe('CONFLICT');
    });

    it('keeps a person’s account as the server does, and a refused save changes nothing (F20-2, F20-7)', async () => {
      const users = await api.get<Array<{ id: string; active: boolean; roles: Array<{ role: { name: string } }> }>>('/users');
      const names = (u: (typeof users)[number]) => u.roles.map((r) => r.role.name);
      const worker = users.find((u) => u.active && names(u).length > 0 && !names(u).includes('ADMIN'))!;
      const admin = users.find((u) => u.active && names(u).includes('ADMIN'))!;
      expect(await codeOf(api.post('/recipients', { name: 'Admin link', type: 'WORKER', userId: admin.id }))).toBe('VALIDATION_ERROR');

      const r = await api.post<{ id: string; userId: string | null }>('/recipients', { name: 'Linked worker', type: 'WORKER', userId: worker.id });
      expect(r.userId).toBe(worker.id);
      const ids = async (q: string) => (await api.get<Array<{ id: string }>>(`/users/lookup?forRecipient=${q}`)).map((u) => u.id);
      expect(await ids('new')).not.toContain(worker.id);
      expect(await ids('new')).not.toContain(admin.id);
      expect(await ids(r.id)).toContain(worker.id);
      // Even once that account is inactive, it stays listed for its own recipient only.
      await api.patch(`/users/${worker.id}`, { active: false });
      expect(await ids(r.id)).toContain(worker.id);
      expect(await ids('new')).not.toContain(worker.id);
      await api.patch(`/users/${worker.id}`, { active: true });

      // Refused for the account it takes away: the new name isn't kept either.
      const refused = api.patch(`/recipients/${r.id}`, { name: 'Renamed worker', type: 'MACHINE' });
      await expect(refused).rejects.toMatchObject({ code: 'CONFLICT', details: { confirm: 'DROP_PERSON', drops: ['user account'] } });
      // A trade, saved and named as what goes too.
      const [trade] = await api.get<Array<{ id: string; role: string }>>('/trades');
      // Refused when labourRateId is missing, empty or not text; null is the way to clear it. Answered in the list's shape.
      for (const bad of [{}, { labourRateId: '' }, { labourRateId: 7 }]) {
        expect(await codeOf(api.put(`/recipients/${r.id}/trade`, bad))).toBe('VALIDATION_ERROR');
      }
      const saved = await api.put<Record<string, unknown>>(`/recipients/${r.id}/trade`, { labourRateId: trade!.id });
      expect(saved).toMatchObject({ labourRateId: trade!.id, labourRate: { role: trade!.role, active: true }, pinSet: false, toolsOut: [] });
      // null clears it, as the server takes it.
      expect(await api.put(`/recipients/${r.id}/trade`, { labourRateId: null })).toMatchObject({ labourRateId: null, labourRate: null });
      await api.put(`/recipients/${r.id}/trade`, { labourRateId: trade!.id });
      await expect(api.patch(`/recipients/${r.id}`, { type: 'SITE' })).rejects.toMatchObject({
        details: { confirm: 'DROP_PERSON', drops: [`trade (${trade!.role})`, 'user account'] },
      });
      const list = async () => (await api.get<Array<{ id: string; name: string; userId?: string | null }>>('/recipients')).find((x) => x.id === r.id)!;
      expect(await list()).toMatchObject({ name: 'Linked worker', userId: worker.id });
      await api.patch(`/recipients/${r.id}`, { name: 'Renamed worker', type: 'MACHINE', confirmDropPerson: true });
      expect(await list()).toMatchObject({ name: 'Renamed worker', type: 'MACHINE', userId: null, labourRateId: null });
    });

    it('records the recipient on an issue and refuses an inactive one', async () => {
      const transactionId = await issue('mat-1', 'loc-1', 1, 'rcp-1');
      const history = await api.get<Array<{ id: string; recipientName?: string | null }>>('/inventory-transactions?materialId=mat-1');
      expect(history.find((t) => t.id === transactionId)?.recipientName).toBe('Sabelo');

      await api.patch('/recipients/rcp-1', { active: false });
      expect(await codeOf(issue('mat-1', 'loc-1', 1, 'rcp-1'))).toBe('VALIDATION_ERROR');
    });
  });

  describe('issuing several items at once', () => {
    it('books every line, and nothing when one line is short', async () => {
      const ids = await api.post<{ transactionIds: string[] }>('/inventory-issues', {
        recipientId: 'rcp-3', lines: [{ materialId: 'mat-1', locationId: 'loc-1', quantity: 1 }, { materialId: 'mat-2', locationId: 'loc-1', quantity: 1 }],
      });
      expect(ids.transactionIds).toHaveLength(2);

      const before = (await api.get<unknown[]>('/inventory-transactions')).length;
      await expect(api.post('/inventory-issues', {
        recipientId: 'rcp-3', lines: [{ materialId: 'mat-1', locationId: 'loc-1', quantity: 1 }, { materialId: 'mat-1', locationId: 'loc-1', quantity: 10000 }],
      })).rejects.toMatchObject({ code: 'INSUFFICIENT_BALANCE' });
      expect((await api.get<unknown[]>('/inventory-transactions')).length).toBe(before);
    });

    it('requires a recipient and refuses an unknown project', async () => {
      await expect(api.post('/inventory-issues', { lines: [{ materialId: 'mat-1', locationId: 'loc-1', quantity: 1 }] }))
        .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      // A project issue goes for approval (ADR-043), where an unknown project is refused.
      await expect(api.post('/inventory-issues', { recipientId: 'rcp-1', projectNumber: 'NOPE', lines: [{ materialId: 'mat-1', locationId: 'loc-1', quantity: 1 }] }))
        .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      await expect(api.post('/issue-requests', { recipientId: 'rcp-1', projectNumber: 'NOPE', lines: [{ materialId: 'mat-1', locationId: 'loc-1', quantity: 1 }] }))
        .rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('takes a project request on the server\'s terms: 4 decimal places, 50 lines, a 500-character note', async () => {
      const line = { materialId: 'mat-1', locationId: 'loc-1', quantity: 1 };
      const ask = (body: object) => api.post('/issue-requests', { recipientId: 'rcp-1', projectNumber: 'NOPE', lines: [line], ...body });
      await expect(ask({ lines: [{ ...line, quantity: 0.00001 }] })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      await expect(ask({ lines: [{ ...line, quantity: 1.23456 }] })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      await expect(ask({ lines: Array.from({ length: 51 }, () => line) })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      await expect(ask({ note: 'x'.repeat(501) })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      // Within those terms it reaches the project check.
      await expect(ask({ lines: [{ ...line, quantity: 1.2345 }], note: 'x'.repeat(500) })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  describe('returning stock from an issue', () => {
    async function onHand(): Promise<number> {
      const stock = await api.get<Array<{ locationId: string; quantity: string }>>('/reports/current-stock?materialId=mat-1');
      return Number(stock.find((s) => s.locationId === 'loc-1')?.quantity ?? 0);
    }

    it('puts stock back, shows it on the issue, and refuses more than is still out', async () => {
      const start = await onHand();
      const issueId = await issue('mat-1', 'loc-1', 6);
      const res = await api.post<{ returnedQuantity: string; returnableQuantity: string }>(`/inventory-transactions/${issueId}/returns`, { quantity: 4, reason: 'Spare' });
      expect(res).toMatchObject({ returnedQuantity: '4', returnableQuantity: '2' });
      expect(await onHand()).toBe(start - 2);
      const history = await api.get<Array<{ id: string; type: string; returnedQuantity?: string | null; recipientName?: string | null }>>('/inventory-transactions?materialId=mat-1');
      expect(history.find((t) => t.id === issueId)?.returnedQuantity).toBe('4');
      expect(history.find((t) => t.type === 'RETURN')?.recipientName).toBe('Sabelo');
      await expect(api.post(`/inventory-transactions/${issueId}/returns`, { quantity: 3 }))
        .rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringMatching(/only 2 of the 6 issued/) });
    });

    it('reverses the issue only after its returns are reversed', async () => {
      const start = await onHand();
      const issueId = await issue('mat-1', 'loc-1', 5);
      const { transactionId } = await api.post<{ transactionId: string }>(`/inventory-transactions/${issueId}/returns`, { quantity: 2 });
      await expect(api.post(`/inventory-transactions/${issueId}/reversal`, { reason: 'Wrong job' }))
        .rejects.toMatchObject({ code: 'INVALID_STATE' });
      await api.post(`/inventory-transactions/${transactionId}/reversal`, { reason: 'Booked by mistake' });
      await api.post(`/inventory-transactions/${issueId}/reversal`, { reason: 'Wrong job' });
      expect(await onHand()).toBe(start);
      await expect(api.post(`/inventory-transactions/${issueId}/returns`, { quantity: 1 }))
        .rejects.toMatchObject({ code: 'INVALID_STATE' });
    });

    it('lists what a recipient still has out, and returns several lines all-or-nothing', async () => {
      const start = await onHand();
      const a = await issue('mat-1', 'loc-1', 6);
      const b = await issue('mat-1', 'loc-1', 3);
      type Row = { issueTransactionId: string; outstanding: string };
      const out = async () => (await api.get<Row[]>('/inventory-returns/returnable?recipientId=rcp-1'))
        .filter((r) => r.issueTransactionId === a || r.issueTransactionId === b)
        .map((r) => [r.issueTransactionId, r.outstanding]);
      expect(await out()).toEqual([[b, '3'], [a, '6']]);

      await expect(api.post('/inventory-returns', { lines: [{ issueTransactionId: a, quantity: 2 }, { issueTransactionId: b, quantity: 4 }] }))
        .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      expect(await onHand()).toBe(start - 9);

      const res = await api.post<{ transactionIds: string[] }>('/inventory-returns', { lines: [{ issueTransactionId: a, quantity: 2 }, { issueTransactionId: b, quantity: 3 }], reason: 'Job done' });
      expect(res.transactionIds).toHaveLength(2);
      expect(await onHand()).toBe(start - 4);
      expect(await out()).toEqual([[a, '4']]);
      await expect(api.get('/inventory-returns/returnable')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    });

    it('lists returns in the Returned stock report, each naming the issue it came back from', async () => {
      const a = await issue('mat-1', 'loc-1', 6);
      await api.post('/inventory-returns', { lines: [{ issueTransactionId: a, quantity: 2 }] });
      const rows = await api.get<Array<{ type: string; quantity: string; returnOf: { id: string; locationName: string } | null }>>('/inventory-transactions?report=returned&recipientId=rcp-1');
      expect(rows.every((r) => r.type === 'RETURN')).toBe(true);
      const mine = rows.find((r) => r.returnOf?.id === a);
      expect(mine).toMatchObject({ quantity: '2', returnOf: { id: a } });
    });
  });

  describe('counting stock at a location', () => {
    async function onHand(materialId: string): Promise<number> {
      const stock = await api.get<Array<{ locationId: string; quantity: string }>>(`/reports/current-stock?materialId=${materialId}`);
      return Number(stock.find((s) => s.locationId === 'loc-1')?.quantity ?? 0);
    }

    it('posts each difference as a count-variance adjustment and nothing for a match', async () => {
      const disc = await onHand('mat-1');
      const other = await onHand('mat-2');
      const res = await api.post<{ counted: number; adjusted: number }>('/stock-counts', {
        locationId: 'loc-1', note: 'Go-live',
        lines: [
          { materialId: 'mat-1', expectedQuantity: disc, countedQuantity: disc - 2 },
          { materialId: 'mat-2', expectedQuantity: other, countedQuantity: other },
        ],
      });
      expect(res).toMatchObject({ counted: 2, adjusted: 1 });
      expect(await onHand('mat-1')).toBe(disc - 2);
      const history = await api.get<Array<{ type: string; reasonCode?: string; reasonNote?: string; quantity: string }>>('/inventory-transactions?materialId=mat-1');
      expect(history.find((t) => t.reasonCode === 'COUNT_VARIANCE')).toMatchObject({ type: 'ADJUSTMENT', quantity: '-2', reasonNote: 'Stock count: Go-live' });
    });

    it('refuses the count when stock moved since it was shown', async () => {
      const disc = await onHand('mat-1');
      await expect(api.post('/stock-counts', { locationId: 'loc-1', lines: [{ materialId: 'mat-1', expectedQuantity: disc + 1, countedQuantity: 0 }] }))
        .rejects.toMatchObject({ code: 'CONFLICT' });
      expect(await onHand('mat-1')).toBe(disc);
    });

    // Qodo, PR #135: as the server, what the system shows may be below zero (a booking
    // mistake the count puts right); a counted quantity may not.
    it('takes a system quantity below zero, but never a counted one', async () => {
      const disc = await onHand('mat-1');
      // Past the check: refused only because the shelf isn't really at -4 here.
      await expect(api.post('/stock-counts', { locationId: 'loc-1', lines: [{ materialId: 'mat-1', expectedQuantity: -4, countedQuantity: 0 }] }))
        .rejects.toMatchObject({ code: 'CONFLICT' });
      await expect(api.post('/stock-counts', { locationId: 'loc-1', lines: [{ materialId: 'mat-1', expectedQuantity: disc, countedQuantity: -1 }] }))
        .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    });

    // As the server (system audit C4, C5, C7).
    it('holds back a moved line and posts the rest, asks a full count for every item, and counts blind from the sheet', async () => {
      type Sheet = { openedAt: string; blind: boolean; lines: Array<{ materialId: string; expected: string | null }> };
      const sheet = await api.get<Sheet>('/stock-counts/sheet?locationId=loc-1');
      const [a, b] = sheet.lines;
      const res = await api.post<{ counted: number; heldBack: Array<{ materialId: string }> }>('/stock-counts', {
        locationId: 'loc-1', lines: [{ materialId: a!.materialId, expectedQuantity: Number(a!.expected) + 1, countedQuantity: 1 }, { materialId: b!.materialId, expectedQuantity: Number(b!.expected), countedQuantity: Number(b!.expected) }],
      });
      expect(res).toMatchObject({ counted: 1, heldBack: [{ materialId: a!.materialId }] });
      await expect(api.post('/stock-counts', { locationId: 'loc-1', kind: 'FULL', lines: [{ materialId: b!.materialId, expectedQuantity: Number(b!.expected), countedQuantity: 0 }] }))
        .rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringContaining('A full count lists every item') });

      await api.put('/settings/inventory.blindCounts', { value: true });
      const blind = await api.get<Sheet>('/stock-counts/sheet?locationId=loc-1');
      expect(blind.blind).toBe(true);
      expect(blind.lines.every((l) => l.expected === null)).toBe(true);
      await expect(api.post('/stock-counts', { locationId: 'loc-1', lines: [{ materialId: b!.materialId, countedQuantity: 0 }] }))
        .rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringContaining('Counts are blind') });
      expect((await api.post<{ counted: number }>('/stock-counts', { locationId: 'loc-1', openedAt: blind.openedAt, lines: [{ materialId: b!.materialId, countedQuantity: 0 }] })).counted).toBe(1);
    });
  });

  describe('receiving stock at the counter', () => {
    it('names the supplier on the stock status as the last supplier of the item', async () => {
      await api.post('/stock-receipts', { supplierId: 'sup-1', deliveryRef: 'INV-LAST', lines: [{ materialId: 'mat-1', locationId: 'loc-1', quantity: 1 }] });
      const rows = await api.get<Array<{ materialId: string; lastSupplier: { name: string } | null }>>('/reports/stock-status');
      const supplier = (await api.get<Array<{ id: string; name: string }>>('/suppliers')).find((x) => x.id === 'sup-1')!;
      expect(rows.find((r) => r.materialId === 'mat-1')?.lastSupplier?.name).toBe(supplier.name);
    });

    it('books every line, shows the supplier on the movement, and can be reversed', async () => {
      const before = await api.get<Array<{ locationId: string; quantity: string }>>('/reports/current-stock?materialId=mat-1');
      const onHand = Number(before.find((s) => s.locationId === 'loc-1')?.quantity ?? 0);
      const receipt = await api.post<{ number: string; transactionIds: string[] }>('/stock-receipts', {
        supplierId: 'sup-1', deliveryRef: 'INV-77', lines: [{ materialId: 'mat-1', locationId: 'loc-1', quantity: 12 }],
      });
      const after = await api.get<Array<{ locationId: string; quantity: string }>>('/reports/current-stock?materialId=mat-1');
      expect(Number(after.find((s) => s.locationId === 'loc-1')!.quantity)).toBe(onHand + 12);

      const history = await api.get<Array<{ id: string; deliveryRef?: string | null; supplierName?: string | null; receiptNumber?: string | null }>>('/inventory-transactions?materialId=mat-1');
      expect(history.find((t) => t.id === receipt.transactionIds[0])).toMatchObject({ deliveryRef: 'INV-77', receiptNumber: receipt.number });

      await api.post(`/inventory-transactions/${receipt.transactionIds[0]}/reversal`, { reason: 'Booked twice' });
      const reversed = await api.get<Array<{ locationId: string; quantity: string }>>('/reports/current-stock?materialId=mat-1');
      expect(Number(reversed.find((s) => s.locationId === 'loc-1')!.quantity)).toBe(onHand);
    });

    it('requires the invoice number and a known supplier', async () => {
      await expect(api.post('/stock-receipts', { supplierId: 'sup-1', deliveryRef: ' ', lines: [{ materialId: 'mat-1', locationId: 'loc-1', quantity: 1 }] }))
        .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      await expect(api.post('/stock-receipts', { supplierId: 'nope', deliveryRef: 'X', lines: [{ materialId: 'mat-1', locationId: 'loc-1', quantity: 1 }] }))
        .rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  describe('tools', () => {
    interface Tool { materialId: string; inStore: string; onLoan: string; owned: string; loans: Array<{ loanId: string; out: string; recipientName: string }> }
    const wrench = async () => (await api.get<Tool[]>('/tools')).find((t) => t.materialId === 'mat-12')!;
    const status = async () => (await api.get<Array<{ materialId: string; onHand: string; onLoan: string; status: string }>>('/reports/stock-status')).find((r) => r.materialId === 'mat-12')!;

    beforeEach(async () => {
      // Three torque wrenches (Required Stock 1) into the Main Storeroom.
      await api.post('/stock-receipts', { supplierId: 'sup-1', deliveryRef: 'T-1', lines: [{ materialId: 'mat-12', locationId: 'loc-1', quantity: 3 }] });
    });

    it('lends a tool off the shelf, still owned, and takes it back', async () => {
      await api.post('/tools/check-out', { recipientId: 'rcp-1', lines: [{ materialId: 'mat-12', locationId: 'loc-1', quantity: 2 }] });
      let t = await wrench();
      expect([t.inStore, t.onLoan, t.owned, t.loans[0]?.recipientName]).toEqual(['1', '2', '3', 'Sabelo']);
      expect(await status()).toMatchObject({ onHand: '1', onLoan: '2', status: 'OK' });
      await api.post('/tools/check-in', { lines: [{ loanId: t.loans[0]!.loanId, quantity: 2, condition: 'DAMAGED', note: 'Ratchet slips' }] });
      t = await wrench();
      expect([t.inStore, t.onLoan, t.loans]).toEqual(['3', '0', []]);
    });

    it('writes off a tool lost on loan, and refuses more back than is out', async () => {
      await api.post('/tools/check-out', { recipientId: 'rcp-1', lines: [{ materialId: 'mat-12', locationId: 'loc-1', quantity: 1 }] });
      const loanId = (await wrench()).loans[0]!.loanId;
      await expect(api.post('/tools/check-in', { lines: [{ loanId, quantity: 2, condition: 'GOOD' }] })).rejects.toMatchObject({
        code: 'VALIDATION_ERROR', message: expect.stringContaining('only 1 still checked out'),
      });
      await expect(api.post('/tools/check-in', { lines: [{ loanId, quantity: 1, condition: 'LOST' }] })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      await api.post('/tools/check-in', { lines: [{ loanId, quantity: 1, condition: 'LOST', note: 'Left on site' }] });
      expect((await wrench()).owned).toBe('2');
      const writeOffs = await api.get<Array<{ reasonNote?: string }>>('/inventory-transactions?report=writeoffs');
      expect(writeOffs.some((movement) => movement.reasonNote === 'Lost while checked out to Sabelo: Left on site')).toBe(true);
    });

    it('refuses more than is in store, issuing a tool, and reversing a loan', async () => {
      await expect(api.post('/tools/check-out', { recipientId: 'rcp-1', lines: [{ materialId: 'mat-12', locationId: 'loc-1', quantity: 4 }] }))
        .rejects.toMatchObject({ code: 'INSUFFICIENT_BALANCE' });
      await expect(issue('mat-12', 'loc-1', 1)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      const { loanIds } = await api.post<{ loanIds: string[] }>('/tools/check-out', { recipientId: 'rcp-1', lines: [{ materialId: 'mat-12', locationId: 'loc-1', quantity: 1 }] });
      await expect(api.post(`/inventory-transactions/${loanIds[0]}/reversal`, { reason: 'Wrong person' })).rejects.toMatchObject({ code: 'INVALID_STATE' });
    });

    // As the server (system audit B2): a damaged tool is held until repaired or written off.
    it('holds a tool checked in damaged, moves the hold with it, and lends it again once repaired', async () => {
      type Held = Tool & { heldForRepair: string; repairs: Array<{ id: string; locationId: string }> };
      const { loanIds } = await api.post<{ loanIds: string[] }>('/tools/check-out', { recipientId: 'rcp-1', lines: [{ materialId: 'mat-12', locationId: 'loc-1', quantity: 3 }] });
      await api.post('/tools/check-in', { lines: [{ loanId: loanIds[0]!, quantity: 3, condition: 'DAMAGED', note: 'Ratchet slips' }] });
      let t = (await wrench()) as Held;
      expect([t.inStore, t.heldForRepair, t.repairs.length]).toEqual(['3', '3', 1]);
      await expect(api.post('/tools/check-out', { recipientId: 'rcp-1', lines: [{ materialId: 'mat-12', locationId: 'loc-1', quantity: 1 }] }))
        .rejects.toMatchObject({ code: 'INSUFFICIENT_BALANCE', message: expect.stringContaining('held for repair') });
      // One goes to another location: its hold goes too.
      await api.post('/inventory-transfers', { materialId: 'mat-12', fromLocationId: 'loc-1', toLocationId: 'loc-2', quantity: 1 });
      t = (await wrench()) as Held;
      expect(t.repairs.map((r) => r.locationId).sort()).toEqual(['loc-1', 'loc-2']);
      for (const r of t.repairs) await api.post(`/tools/repairs/${r.id}/repaired`, {});
      await expect(api.post(`/tools/repairs/${t.repairs[0]!.id}/repaired`, {})).rejects.toMatchObject({ code: 'INVALID_STATE' });
      expect(((await wrench()) as Held).heldForRepair).toBe('0');
      expect((await api.post<{ loanIds: string[] }>('/tools/check-out', { recipientId: 'rcp-1', lines: [{ materialId: 'mat-12', locationId: 'loc-1', quantity: 2 }] })).loanIds).toHaveLength(1);
    });
  });
});

describe('mock API: a location inside another', () => {
  beforeEach(() => resetMockState());

  it('changes nothing when an edit is refused, as the server', async () => {
    const store = await api.post<{ id: string }>('/locations', { name: 'Test room', type: 'STOREROOM' });
    await api.post('/locations', { name: 'Test rack', type: 'RACK', parentId: store.id });
    // Renaming the room while deactivating it is refused (its rack is active): the name stays.
    await expect(api.patch(`/locations/${store.id}`, { name: 'Renamed room', active: false })).rejects.toMatchObject({ code: 'CONFLICT' });
    const after = await api.get<{ name: string; active: boolean }>(`/locations/${store.id}`);
    expect(after).toMatchObject({ name: 'Test room', active: true });
  });

  it('takes back on the shelf, used up and broken at the counter in one booking, all or nothing, as the server', async () => {
    // mat-5 (grinding disc) tracks use; mat-1 does not.
    const disc = await issue('mat-5', 'loc-1', 10);
    const bolt = await issue('mat-1', 'loc-1', 2);
    const listed = await api.get<Array<{ issueTransactionId: string; trackUse: boolean }>>('/inventory-returns/returnable?recipientId=rcp-1');
    expect(listed.find((l) => l.issueTransactionId === disc)?.trackUse).toBe(true);
    expect(listed.find((l) => l.issueTransactionId === bolt)?.trackUse).toBe(false);

    // Used up on an item that does not track use refuses the whole booking.
    await expect(api.post('/inventory-returns', { lines: [{ issueTransactionId: disc, quantity: 2, usedUp: 6 }, { issueTransactionId: bolt, usedUp: 1 }] }))
      .rejects.toMatchObject({ code: 'INVALID_STATE' });
    // The three together are checked against what is still out.
    await expect(api.post('/inventory-returns', { lines: [{ issueTransactionId: disc, quantity: 4, usedUp: 6, broken: 1 }] }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect((await api.get<{ stillOut: string }>(`/inventory-transactions/${disc}/outcomes`)).stillOut).toBe('10');

    const booked = await api.post<{ transactionIds: string[]; outcomeIds: string[] }>('/inventory-returns', {
      reason: 'Disc shattered', lines: [{ issueTransactionId: disc, quantity: 2, usedUp: 6, broken: 1 }, { issueTransactionId: bolt, quantity: 1 }],
    });
    expect(booked.transactionIds).toHaveLength(2);
    expect(booked.outcomeIds).toHaveLength(2);
    const after = await api.get<{ returned: string; usedUp: string; broken: string; stillOut: string }>(`/inventory-transactions/${disc}/outcomes`);
    expect(after).toMatchObject({ returned: '2', usedUp: '6', broken: '1', stillOut: '1' });

    // The return is reversed only once the marks booked with it are withdrawn (Qodo, PR #144).
    const returnId = booked.transactionIds[0]!;
    const returnRow = async () => (await api.get<Array<{ id: string; usedUpQuantity: string; bookedMarksLive: boolean }>>('/inventory-transactions?materialId=mat-5&type=RETURN'))
      .find((r) => r.id === returnId)!;
    expect(await returnRow()).toMatchObject({ usedUpQuantity: '6', bookedMarksLive: true });
    await expect(api.post(`/inventory-transactions/${returnId}/reversal`, { reason: 'Wrong worker' })).rejects.toMatchObject({ code: 'INVALID_STATE' });
    for (const id of booked.outcomeIds) await api.post(`/consumable-outcomes/${id}/withdrawal`, { reason: 'Wrong worker' });
    expect(await returnRow()).toMatchObject({ usedUpQuantity: '6', bookedMarksLive: false });
    await api.post(`/inventory-transactions/${returnId}/reversal`, { reason: 'Wrong worker' });
  });

  it('marks a tracked consumable used up or broken, sharing what is still out with returns, as the server', async () => {
    // mat-5 (grinding disc) tracks use; 35 are at loc-1 in the seed.
    const id = await issue('mat-5', 'loc-1', 10);
    const used = await api.post<{ usedUp: string; broken: string; stillOut: string }>(`/inventory-transactions/${id}/outcomes`, { outcome: 'USED_UP', quantity: 6 });
    expect(used).toMatchObject({ usedUp: '6', broken: '0', stillOut: '4' });
    await api.post(`/inventory-transactions/${id}/outcomes`, { outcome: 'BROKEN', quantity: 1, note: 'Shattered' });
    await expect(api.post(`/inventory-transactions/${id}/outcomes`, { outcome: 'USED_UP', quantity: 4 })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(api.post(`/inventory-transactions/${id}/returns`, { quantity: 4 })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    const rows = await api.get<Array<{ id: string; trackUse: boolean; usedUpQuantity: string | null; brokenQuantity: string | null }>>('/inventory-transactions?materialId=mat-5&type=ISSUE');
    expect(rows.find((r) => r.id === id)).toMatchObject({ trackUse: true, usedUpQuantity: '6', brokenQuantity: '1' });
    await expect(api.post(`/inventory-transactions/${id}/reversal`, { reason: 'Wrong worker' })).rejects.toMatchObject({ code: 'INVALID_STATE' });

    const detail = await api.get<{ stillOut: string; outcomes: Array<{ id: string; withdrawn: unknown }> }>(`/inventory-transactions/${id}/outcomes`);
    expect(detail.stillOut).toBe('3');
    for (const o of detail.outcomes) await api.post(`/consumable-outcomes/${o.id}/withdrawal`, { reason: 'Wrong worker' });
    await expect(api.post(`/consumable-outcomes/${detail.outcomes[0]!.id}/withdrawal`, { reason: 'Twice' })).rejects.toMatchObject({ code: 'CONFLICT' });
    const after = await api.get<{ stillOut: string; outcomes: Array<{ withdrawn: { reason: string } | null }> }>(`/inventory-transactions/${id}/outcomes`);
    expect(after.stillOut).toBe('10');
    expect(after.outcomes.every((o) => o.withdrawn?.reason === 'Wrong worker')).toBe(true);
    await api.post(`/inventory-transactions/${id}/reversal`, { reason: 'Wrong worker' });
  });

  it('refuses outcomes for an item that does not track use, and track use on a tool', async () => {
    const id = await issue('mat-1', 'loc-1', 1);
    await expect(api.post(`/inventory-transactions/${id}/outcomes`, { outcome: 'USED_UP', quantity: 1 })).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await expect(api.post('/materials', { sku: 'TL-NEW', name: 'Drill', category: 'TOOLS', unitOfMeasure: 'each', trackUse: true })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    const m = await api.patch<{ trackUse: boolean }>('/materials/mat-1', { trackUse: true });
    expect(m.trackUse).toBe(true);
  });

  it('keeps a rack inactive while its room is, and says to move locations out before deleting a room', async () => {
    const store = await api.post<{ id: string }>('/locations', { name: 'Test room', type: 'STOREROOM' });
    const rack = await api.post<{ id: string }>('/locations', { name: 'Test rack', type: 'RACK', parentId: store.id });
    await expect(api.del(`/locations/${store.id}`)).rejects.toMatchObject({ message: 'Test room has 1 location inside it. Move them out of it before deleting it.' });
    await api.patch(`/locations/${rack.id}/status`, { active: false });
    await api.patch(`/locations/${store.id}/status`, { active: false });
    await expect(api.patch(`/locations/${rack.id}/status`, { active: true })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('lists what keeps a location open as the server does, with its advice (F19-9)', async () => {
    const store = await api.post<{ id: string }>('/locations', { name: 'Test room', type: 'STOREROOM' });
    await api.post('/locations', { name: 'Test rack', type: 'RACK', parentId: store.id });
    await api.put('/settings/inventory.projectReceivingLocationId', { value: store.id });
    const check = await api.get<{ blockers: Array<{ kind: string; text: string }>; advice: string }>(`/locations/${store.id}/deactivation-check`);
    expect(check.blockers).toEqual([
      { kind: 'LOCATIONS', text: '1 active location inside it' },
      { kind: 'SETTING', text: 'Project deliveries are booked here (Settings → Inventory)' },
    ]);
    expect(check.advice).toBe('Move the locations inside it out or deactivate them and choose another place for project deliveries on Settings → Inventory');
    await api.put('/settings/inventory.projectReceivingLocationId', { value: '' });
    // Stock is named with its unit, item and SKU, and carries what its link needs, as on the server.
    const bin = await api.post<{ id: string }>('/locations', { name: 'Test bin', type: 'RACK' });
    await api.post('/inventory-adjustments', { materialId: 'mat-1', locationId: bin.id, quantity: 7, reasonCode: 'FOUND', reasonNote: 'Mock test' });
    const stocked = await api.get<{ blockers: Array<Record<string, unknown>>; advice: string }>(`/locations/${bin.id}/deactivation-check`);
    expect(stocked.blockers).toEqual([{
      kind: 'STOCK', text: '7 each of M16 x 40 8.8 BLACK HEX SET SCREW (M16X40-88-HEX)',
      sku: 'M16X40-88-HEX', materialId: 'mat-1', storesStock: true,
    }]);
    expect(stocked.advice).toBe('Issue, move or write off the stock');
  });
});

// Qodo, PR #151: switched on in the demo, write-off approval works as on the
// server: nothing moves, the demo user can't approve their own, only withdraw it.
describe('mock: write-off approval when switched on', () => {
  const api = createMockApi();
  beforeEach(async () => {
    resetMockState();
    await api.put('/settings/inventory.requireWriteOffApproval', { value: true });
  });
  afterEach(async () => {
    // As the server (system audit C9): not without a reason.
    await expect(api.put('/settings/inventory.requireWriteOffApproval', { value: false })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await api.put('/settings/inventory.requireWriteOffApproval', { value: false, reason: 'Test with it off' });
  });

  it('holds an adjustment over the limit, which the demo user may withdraw but not approve', async () => {
    const stock = async () => (await api.get<Array<{ materialId: string; locationId: string; quantity: string }>>('/reports/current-stock'))
      .filter((r) => r.materialId === 'mat-1' && r.locationId === 'loc-1').reduce((n, r) => n + Number(r.quantity), 0);
    const before = await stock();
    const small = await api.post<{ status: string }>('/inventory-adjustments', { materialId: 'mat-1', locationId: 'loc-1', quantity: 2, reasonCode: 'OTHER', reasonNote: 'Found' });
    expect(small.status).toBe('POSTED'); // R 9,00
    const big = await api.post<{ status: string; requestId: string; value: string }>('/inventory-adjustments', { materialId: 'mat-1', locationId: 'loc-1', quantity: 300, reasonCode: 'OTHER', reasonNote: 'Found a box' });
    expect(big).toMatchObject({ status: 'PENDING_APPROVAL', value: '1350.00' });
    expect(await stock()).toBe(before + 2);
    expect((await api.get<Array<{ id: string; requestedBy: { id: string } }>>('/adjustment-requests')).map((r) => r.id)).toEqual([big.requestId]);
    await expect(api.post(`/adjustment-requests/${big.requestId}/approve`, {})).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await api.post(`/adjustment-requests/${big.requestId}/reject`, { reason: 'Booked on the wrong item' });
    expect(await api.get<unknown[]>('/adjustment-requests')).toEqual([]);
    expect(await stock()).toBe(before + 2);
  });
});

// As the server: units are a list, a counted item moves in whole units, and
// the reason decides which way an adjustment goes.
describe('mock: units of measure and the direction of an adjustment', () => {
  beforeEach(() => {
    resetMockState();
  });

  const refusal = async (p: Promise<unknown>): Promise<ApiError | undefined> => {
    try { await p; } catch (e) { if (isApiError(e)) return e; }
    return undefined;
  };

  it('lists the units, counted and measured', async () => {
    const units = await api.get<Array<{ code: string; kind: string }>>('/units-of-measure');
    expect(units.find((u) => u.code === 'each')?.kind).toBe('COUNTED');
    expect(units.find((u) => u.code === 'kg')?.kind).toBe('MEASURED');
  });

  it('refuses part of a counted item, and takes part of a measured one', async () => {
    expect(await refusal(issue('mat-3', 'loc-1', 0.5))).toMatchObject({ code: 'VALIDATION_ERROR', message: 'M16 FLAT WASHER is counted in whole numbers (each). Enter 1, 2, 3 …' });
    expect(await refusal(api.post('/inventory-adjustments', { materialId: 'mat-3', locationId: 'loc-1', quantity: -0.0001, reasonCode: 'DAMAGE' })))
      .toMatchObject({ code: 'VALIDATION_ERROR' });
    await api.post('/inventory-adjustments', { materialId: 'mat-4', locationId: 'loc-1', quantity: 2.5, reasonCode: 'FOUND', reasonNote: 'Open box' });
  });

  it('lets damage only remove stock and found stock only add it, with a note', async () => {
    expect(await refusal(api.post('/inventory-adjustments', { materialId: 'mat-1', locationId: 'loc-1', quantity: 5, reasonCode: 'DAMAGE' })))
      .toMatchObject({ message: 'Damage, loss and scrap remove stock. To add stock, choose Found or Other.' });
    expect(await refusal(api.post('/inventory-adjustments', { materialId: 'mat-1', locationId: 'loc-1', quantity: -5, reasonCode: 'FOUND', reasonNote: 'x' })))
      .toMatchObject({ message: 'Found adds stock. To remove stock, choose Damage, Loss, Scrap or Other.' });
    expect(await refusal(api.post('/inventory-adjustments', { materialId: 'mat-1', locationId: 'loc-1', quantity: 5, reasonCode: 'FOUND' })))
      .toMatchObject({ message: 'Say where the stock was found.' });
  });

  it('refuses an item on a unit that is not on the list', async () => {
    expect(await refusal(api.post('/materials', { sku: 'NEW-1', name: 'Rods', category: 'CONSUMABLES', unitOfMeasure: 'bundle' })))
      .toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});
