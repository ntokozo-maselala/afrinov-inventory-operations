// The mock API raises and edits requests for quotation as the server does
// (rfq.service.ts), so frontend-only mode shows the same numbers and Activity.
import { describe, it, expect, beforeEach } from 'vitest';
import { createMockApi, resetMockState, mockInRand, mockOrderRaisedBy } from './mockApi';

const api = createMockApi();

// RFQs are for one project and its material (Stores ordering roadmap): the
// seed's two plates and angles become AFRI-1325's, and AFRI-1402 gets a pipe.
let otherItem: string;
beforeEach(async () => {
  resetMockState();
  for (const id of ['mat-9', 'mat-10']) await api.patch(`/materials/${id}`, { projectNumber: 'AFRI-1325' });
  otherItem = (await api.post<{ id: string }>('/materials', { sku: 'AFRI-1402-PIPE', name: 'Pipe', category: 'PROJECT_MATERIAL', unitOfMeasure: 'm', projectNumber: 'AFRI-1402' })).id;
});

interface Rfq {
  id: string; number: string; status: string; projectNumber: string | null; description: string | null;
  lines: Array<{ lineNo: number; materialId: string; quantity: string; material?: { sku: string } }>;
  suppliers: Array<{ supplierId: string; vatRate: number; totals: unknown; supplier?: { name: string } }>;
}
const raise = (body: Record<string, unknown>) => api.post<Rfq>('/rfqs', body);

describe('mock: requests for quotation', () => {
  it("numbers a project's RFQs as the workbook's documents", async () => {
    const first = await raise({ projectNumber: 'AFRI-1325', lines: [{ materialId: 'mat-9', quantity: 4 }], supplierIds: ['sup-1', 'sup-2', 'sup-1'] });
    expect(first).toMatchObject({ number: 'AFRI-02A-1325-02-01', status: 'DRAFT', description: 'Hydroscand line build Q4' });
    expect(first.lines).toMatchObject([{ lineNo: 1, materialId: 'mat-9', quantity: '4' }]);
    expect(first.suppliers.map((s) => s.supplierId)).toEqual(['sup-1', 'sup-2']);
    expect(first.suppliers[0]).toMatchObject({ vatRate: 15, totals: null, supplier: { name: 'Hydroscand' } });

    expect((await raise({ projectNumber: 'AFRI-1325', lines: [{ materialId: 'mat-10', quantity: 1 }] })).number).toBe('AFRI-02A-1325-02-02');
  });

  it('refuses no project, a Stores item, an unknown supplier and no lines', async () => {
    await expect(raise({ lines: [{ materialId: 'mat-9', quantity: 1 }] })).rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringContaining('is for one project') });
    await expect(raise({ projectNumber: 'AFRI-1325', lines: [{ materialId: 'mat-1', quantity: 1 }] }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringContaining('is a Stores item') });
    await expect(raise({ projectNumber: 'AFRI-1325', lines: [{ materialId: 'mat-9', quantity: 1 }], supplierIds: ['sup-nope'] })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(raise({ projectNumber: 'AFRI-1325', lines: [] })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('edits a draft, renumbers it on a new project, and keeps the change on its Activity', async () => {
    const draft = await raise({ projectNumber: 'AFRI-1402', lines: [{ materialId: otherItem, quantity: 3 }], supplierIds: ['sup-1'] });
    const edited = await api.patch<Rfq>(`/rfqs/${draft.id}`, { projectNumber: 'AFRI-1325', lines: [{ materialId: 'mat-9', quantity: 3 }], supplierIds: ['sup-3'] });
    expect(edited.number).toBe('AFRI-02A-1325-02-01');
    expect(edited.suppliers.map((s) => s.supplierId)).toEqual(['sup-3']);
    // An unchanged save logs nothing.
    await api.patch(`/rfqs/${draft.id}`, { supplierIds: ['sup-3'] });

    const history = await api.get<Array<{ action: string; actorName: string | null; after: Record<string, unknown> | null }>>(`/rfqs/${draft.id}/history`);
    expect(history.map((e) => e.action)).toEqual(['UPDATE', 'CREATE']);
    expect(history[0]).toMatchObject({ actorName: 'You (admin)', after: { projectNumber: 'AFRI-1325', number: 'AFRI-02A-1325-02-01', supplierIds: ['sup-3'] } });

    const listed = await api.get<Rfq[]>('/rfqs?projectNumber=AFRI-1325');
    expect(listed.map((r) => r.id)).toEqual([draft.id]);
  });

  it('refuses what the server refuses: finer than 4 decimal places, overlong text, too many lines', async () => {
    const line = { materialId: 'mat-9', quantity: 1 };
    await expect(raise({ projectNumber: 'AFRI-1325', lines: [{ ...line, quantity: 0.00001 }] })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(raise({ projectNumber: 'AFRI-1325', lines: [line], description: 'x'.repeat(501) })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(raise({ projectNumber: 'AFRI-1325', lines: Array.from({ length: 201 }, () => line) })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect((await raise({ projectNumber: 'AFRI-1325', lines: [{ ...line, quantity: 254.466 }], description: 'x'.repeat(500) })).lines[0]!.quantity).toBe('254.466');
  });

  it('starts the Activity with everything the draft was raised with', async () => {
    const created = await raise({ projectNumber: 'AFRI-1325', lines: [{ materialId: 'mat-9', quantity: 2 }], notes: 'Mill certificates required', penaltiesApply: true });
    const [entry] = await api.get<Array<{ after: Record<string, unknown> }>>(`/rfqs/${created.id}/history`);
    expect(entry!.after).toMatchObject({ projectNumber: 'AFRI-1325', description: 'Hydroscand line build Q4', notes: 'Mill certificates required', penaltiesApply: true });
  });

  it("moves a description that was the project's name with the project", async () => {
    const draft = await raise({ projectNumber: 'AFRI-1325', lines: [{ materialId: 'mat-9', quantity: 1 }] });
    expect((await api.patch<Rfq>(`/rfqs/${draft.id}`, { projectNumber: 'AFRI-1402', lines: [{ materialId: otherItem, quantity: 1 }] })).description).toBe('Boiler refurb – Site A');
    // It stays on a project.
    await expect(api.patch(`/rfqs/${draft.id}`, { projectNumber: null })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('sends a draft with a supplier, closing four days after today, and then moves only its closing date and adds suppliers', async () => {
    const lonely = await raise({ projectNumber: 'AFRI-1325', lines: [{ materialId: 'mat-9', quantity: 1 }] });
    await expect(api.post(`/rfqs/${lonely.id}/send`, {})).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    const draft = await raise({ projectNumber: 'AFRI-1325', lines: [{ materialId: 'mat-9', quantity: 1 }], supplierIds: ['sup-1'] });
    const sent = await api.post<Rfq & { issuedAt: string; closingDate: string; closed: boolean }>(`/rfqs/${draft.id}/send`, {});
    const issued = sent.issuedAt.slice(0, 10);
    const four = new Date(`${issued}T00:00:00Z`);
    four.setUTCDate(four.getUTCDate() + 4);
    expect(sent).toMatchObject({ status: 'SENT', closed: false });
    expect(sent.closingDate.slice(0, 10)).toBe(four.toISOString().slice(0, 10));
    await expect(api.post(`/rfqs/${draft.id}/send`, {})).rejects.toMatchObject({ code: 'INVALID_STATE' });

    await expect(api.patch(`/rfqs/${draft.id}`, { notes: 'Too late' })).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await expect(api.patch(`/rfqs/${draft.id}`, { supplierIds: ['sup-2'] })).rejects.toMatchObject({ code: 'INVALID_STATE' });
    const moved = await api.patch<Rfq & { closingDate: string }>(`/rfqs/${draft.id}`, { closingDate: '2099-01-31', supplierIds: ['sup-1', 'sup-2'] });
    expect(moved.closingDate.slice(0, 10)).toBe('2099-01-31');
    expect(moved.suppliers.map((s) => s.supplierId)).toEqual(['sup-1', 'sup-2']);

    const history = await api.get<Array<{ action: string }>>(`/rfqs/${draft.id}/history`);
    expect(history.map((e) => e.action)).toEqual(['UPDATE', 'RFQ_SEND', 'CREATE']);
  });

  it('adds a supplier to a sent RFQ although one already asked has since been deactivated', async () => {
    const draft = await raise({ projectNumber: 'AFRI-1325', lines: [{ materialId: 'mat-9', quantity: 1 }], supplierIds: ['sup-1'] });
    await api.post(`/rfqs/${draft.id}/send`, {});
    await api.patch('/suppliers/sup-1', { active: false });
    const added = await api.patch<Rfq>(`/rfqs/${draft.id}`, { supplierIds: ['sup-1', 'sup-2'] });
    expect(added.suppliers.map((s) => s.supplierId)).toEqual(['sup-1', 'sup-2']);
    await api.patch('/suppliers/sup-3', { active: false });
    await expect(api.patch(`/rfqs/${draft.id}`, { supplierIds: ['sup-1', 'sup-2', 'sup-3'] })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('refuses a day that does not exist, and names who sent it, as the server does', async () => {
    const draft = await raise({ projectNumber: 'AFRI-1325', lines: [{ materialId: 'mat-9', quantity: 1 }], supplierIds: ['sup-1'] });
    await expect(api.post(`/rfqs/${draft.id}/send`, { closingDate: '2099-02-30' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect((await api.get<Rfq & { sentBy: unknown }>(`/rfqs/${draft.id}`)).sentBy).toBeNull();
    const sent = await api.post<Rfq & { sentBy: { name: string } }>(`/rfqs/${draft.id}/send`, {});
    expect(sent.sentBy).toMatchObject({ name: 'You (admin)' });
    await expect(api.patch(`/rfqs/${draft.id}`, { closingDate: '2099-13-01' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('refuses a closing date on a draft, as the server does', async () => {
    const draft = await raise({ projectNumber: 'AFRI-1325', lines: [{ materialId: 'mat-9', quantity: 1 }] });
    await expect(api.patch(`/rfqs/${draft.id}`, { closingDate: '2099-01-31' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('cancels a draft or a sent RFQ with a reason, and nothing after that', async () => {
    const draft = await raise({ projectNumber: 'AFRI-1325', lines: [{ materialId: 'mat-9', quantity: 1 }], supplierIds: ['sup-1'] });
    await api.post(`/rfqs/${draft.id}/send`, {});
    await expect(api.post(`/rfqs/${draft.id}/cancel`, { reason: ' ' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(await api.post<Rfq & { cancellationReason: string }>(`/rfqs/${draft.id}/cancel`, { reason: 'Client postponed' })).toMatchObject({ status: 'CANCELLED', cancellationReason: 'Client postponed' });
    await expect(api.post(`/rfqs/${draft.id}/cancel`, { reason: 'Again' })).rejects.toMatchObject({ code: 'INVALID_STATE' });
  });

  it('answers NOT_FOUND for an unknown RFQ rather than falling through to the order routes', async () => {
    await expect(api.get('/rfqs/rfq-nope')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

// As the server (Phase 4): quotes, declines and the supplier's own PDF, only while it is sent.
describe('mock: quotes', () => {
  type Quoted = Omit<Rfq, 'lines' | 'suppliers'> & { lines: Array<{ id: string }>; suppliers: Array<{ supplierId: string; declined: boolean; totals: { net: string; unpricedLines: number } | null; quoteFile: { fileName: string; size: number } | null }> };
  async function sent(): Promise<Quoted> {
    const draft = await raise({ projectNumber: 'AFRI-1325', lines: [{ materialId: 'mat-9', quantity: 4 }, { materialId: 'mat-10', quantity: 2 }], supplierIds: ['sup-1', 'sup-2'] });
    return api.post<Quoted>(`/rfqs/${draft.id}/send`, {});
  }

  it('records a quote with its totals, and refuses one on a draft or with no price', async () => {
    const rfq = await sent();
    const quoted = await api.put<Quoted>(`/rfqs/${rfq.id}/suppliers/sup-1/quote`, { quoteReference: 'Q-1', prices: [{ rfqLineId: rfq.lines[0]!.id, unitPrice: 160 }] });
    // 4 x 160 = 640, plus 15% VAT; the second line not offered.
    expect(quoted.suppliers.find((s) => s.supplierId === 'sup-1')!.totals).toMatchObject({ net: '736.00', unpricedLines: 1 });
    await expect(api.put(`/rfqs/${rfq.id}/suppliers/sup-1/quote`, { prices: [] })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    const draft = await api.post<Quoted>('/rfqs', { projectNumber: 'AFRI-1325', lines: [{ materialId: 'mat-9', quantity: 1 }], supplierIds: ['sup-1'] });
    await expect(api.put(`/rfqs/${draft.id}/suppliers/sup-1/quote`, { prices: [{ rfqLineId: draft.lines[0]!.id, unitPrice: 1 }] })).rejects.toMatchObject({ code: 'INVALID_STATE' });
  });

  it('records a decline, setting a quote aside', async () => {
    const rfq = await sent();
    await api.put(`/rfqs/${rfq.id}/suppliers/sup-2/quote`, { prices: [{ rfqLineId: rfq.lines[0]!.id, unitPrice: 99 }] });
    const declined = await api.post<Quoted>(`/rfqs/${rfq.id}/suppliers/sup-2/decline`, { notes: 'No stock' });
    expect(declined.suppliers.find((s) => s.supplierId === 'sup-2')).toMatchObject({ declined: true, totals: null });
    const history = await api.get<Array<{ action: string }>>(`/rfqs/${rfq.id}/history`);
    expect(history.slice(0, 2).map((e) => e.action)).toEqual(['RFQ_DECLINED', 'RFQ_QUOTE']);
  });

  it('refuses what the server refuses: overlong text, over 200 prices, a price too fine to keep, a quote expired before it came', async () => {
    const rfq = await sent();
    const line = rfq.lines[0]!.id;
    const put = (body: Record<string, unknown>) => api.put(`/rfqs/${rfq.id}/suppliers/sup-1/quote`, { prices: [{ rfqLineId: line, unitPrice: 1 }], ...body });
    await expect(put({ quoteReference: 'x'.repeat(101) })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(put({ prices: Array.from({ length: 201 }, () => ({ rfqLineId: line, unitPrice: 1 })) })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(put({ prices: [{ rfqLineId: line, unitPrice: 0.000000001 }] })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(put({ validUntil: '2020-01-01' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(api.post(`/rfqs/${rfq.id}/suppliers/sup-1/decline`, { notes: 'x'.repeat(2001) })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('keeps a quotation under a .pdf name whatever it was called', async () => {
    const { mockPutQuoteFile } = await import('./mockApi');
    const rfq = await sent();
    const saved = await mockPutQuoteFile(rfq.id, 'sup-1', 'quote.html', new TextEncoder().encode('%PDF-<script>')) as Quoted;
    expect(saved.suppliers.find((s) => s.supplierId === 'sup-1')!.quoteFile?.fileName).toBe('quote.pdf');
  });

  it("keeps the supplier's PDF, gives it back, refuses one that isn't a PDF, and takes it off", async () => {
    const { mockPutQuoteFile, mockGetQuoteFile } = await import('./mockApi');
    const rfq = await sent();
    const pdf = new TextEncoder().encode('%PDF-1.4 quote');
    await expect(mockPutQuoteFile(rfq.id, 'sup-1', 'quote.txt', new TextEncoder().encode('hello'))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    const saved = await mockPutQuoteFile(rfq.id, 'sup-1', 'EMV quote.pdf', pdf) as Quoted;
    expect(saved.suppliers.find((s) => s.supplierId === 'sup-1')!.quoteFile).toEqual(expect.objectContaining({ fileName: 'EMV quote.pdf', size: pdf.length }));
    // The detail carries the name and size, never the contents.
    expect(JSON.stringify(await api.get(`/rfqs/${rfq.id}`))).not.toContain('"data"');
    expect(mockGetQuoteFile(rfq.id, 'sup-1').data).toEqual(pdf);
    await api.del(`/rfqs/${rfq.id}/suppliers/sup-1/quote-file`);
    expect(() => mockGetQuoteFile(rfq.id, 'sup-1')).toThrow();
  });
});

// As the server (Phase 5): the award raises a draft order at the quoted prices, linked both ways.
describe('mock: award', () => {
  type Awarded = Omit<Rfq, 'lines' | 'status'> & { status: string; lines: Array<{ id: string }>; purchaseOrder: { id: string; number: string; supplierId: string } | null };
  async function quoted(): Promise<Awarded> {
    const draft = await raise({ projectNumber: 'AFRI-1325', lines: [{ materialId: 'mat-9', quantity: 4 }, { materialId: 'mat-10', quantity: 2 }], supplierIds: ['sup-1', 'sup-2'] });
    const rfq = await api.post<Awarded>(`/rfqs/${draft.id}/send`, {});
    const [l1, l2] = rfq.lines;
    await api.put(`/rfqs/${rfq.id}/suppliers/sup-1/quote`, { quoteReference: 'H-1', leadTime: '2 weeks', prices: [{ rfqLineId: l1!.id, unitPrice: 150 }, { rfqLineId: l2!.id, unitPrice: 20 }] });
    await api.put(`/rfqs/${rfq.id}/suppliers/sup-2/quote`, { prices: [{ rfqLineId: l1!.id, unitPrice: 160 }, { rfqLineId: l2!.id, unitPrice: 20 }] });
    return rfq;
  }

  it('raises a draft order for the clear choice at its prices, named on both sides', async () => {
    const rfq = await quoted();
    const awarded = await api.post<Awarded>(`/rfqs/${rfq.id}/award`, { supplierId: 'sup-1' });
    expect(awarded).toMatchObject({ status: 'AWARDED', purchaseOrder: { supplierId: 'sup-1' } });
    const order = await api.get<{ status: string; notes: string; rfq: { number: string }; lines: Array<{ unitPrice: string }> }>(`/purchase-orders/${awarded.purchaseOrder!.id}`);
    expect(order).toMatchObject({ status: 'DRAFT', rfq: { number: rfq.number }, notes: `As per your quotation H-1 for ${rfq.number}.\nLead time quoted: 2 weeks` });
    expect(order.lines.map((l) => Number(l.unitPrice))).toEqual([150, 20]);
    const orderHistory = await api.get<Array<{ after: Record<string, unknown> }>>(`/purchase-orders/${awarded.purchaseOrder!.id}/history`);
    expect(orderHistory.at(-1)!.after).toMatchObject({ rfqNumber: rfq.number });
    await expect(api.post(`/rfqs/${rfq.id}/award`, { supplierId: 'sup-1' })).rejects.toMatchObject({ code: 'INVALID_STATE' });
  });

  it('weighs quotes after their discounts, and carries them to the order', async () => {
    const rfq = await quoted();
    const [l1, l2] = rfq.lines;
    const put = (off: number) => api.put(`/rfqs/${rfq.id}/suppliers/sup-2/quote`, { prices: [{ rfqLineId: l1!.id, unitPrice: 200, discountPercent: off }, { rfqLineId: l2!.id, unitPrice: 20 }] });
    await expect(put(101)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await put(40);
    // The Activity names a discount only where there is one, as the server's.
    const logged = await api.get<Array<{ after: { prices?: unknown } }>>(`/rfqs/${rfq.id}/history`);
    expect(logged[0]!.after.prices).toEqual([{ rfqLineId: l1!.id, unitPrice: '200', discountPercent: '40' }, { rfqLineId: l2!.id, unitPrice: '20' }]);
    await expect(api.post(`/rfqs/${rfq.id}/award`, { supplierId: 'sup-1' })).rejects.toMatchObject({ details: { concerns: [expect.stringContaining('quoted less')] } });
    const awarded = await api.post<Awarded>(`/rfqs/${rfq.id}/award`, { supplierId: 'sup-2' });
    const order = await api.get<{ lines: Array<{ unitPrice: string; discountPercent: string }> }>(`/purchase-orders/${awarded.purchaseOrder!.id}`);
    expect(order.lines.map((l) => [Number(l.unitPrice), Number(l.discountPercent)])).toEqual([[200, 40], [20, 0]]);
  });

  it('asks why for a dearer quote, and refuses a supplier who has not quoted', async () => {
    const rfq = await quoted();
    await expect(api.post(`/rfqs/${rfq.id}/award`, { supplierId: 'sup-2' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR', details: { concerns: [expect.stringContaining('quoted less')] } });
    expect((await api.post<Awarded>(`/rfqs/${rfq.id}/award`, { supplierId: 'sup-2', reason: 'Faster delivery' })).status).toBe('AWARDED');

    const other = await raise({ projectNumber: 'AFRI-1325', lines: [{ materialId: 'mat-9', quantity: 1 }], supplierIds: ['sup-3'] });
    await api.post(`/rfqs/${other.id}/send`, {});
    await expect(api.post(`/rfqs/${other.id}/award`, { supplierId: 'sup-3' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});

describe('mock: award again', () => {
  it('takes an award again once the order is cancelled, and waits for who has time left', async () => {
    const draft = await raise({ projectNumber: 'AFRI-1325', lines: [{ materialId: 'mat-9', quantity: 1 }], supplierIds: ['sup-1', 'sup-2'] });
    const rfq = await api.post<Rfq & { lines: Array<{ id: string }> }>(`/rfqs/${draft.id}/send`, {});
    const quote = (s: string, unitPrice: number) => api.put(`/rfqs/${rfq.id}/suppliers/${s}/quote`, { prices: [{ rfqLineId: rfq.lines[0]!.id, unitPrice }] });
    await quote('sup-1', 100);
    await expect(api.post(`/rfqs/${rfq.id}/award`, { supplierId: 'sup-1' })).rejects.toMatchObject({ details: { concerns: [expect.stringContaining('to answer')] } });
    await quote('sup-2', 120);
    const first = (await api.post<{ purchaseOrder: { id: string } }>(`/rfqs/${rfq.id}/award`, { supplierId: 'sup-1' })).purchaseOrder;
    await expect(quote('sup-2', 110)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await api.post(`/purchase-orders/${first.id}/cancel`, { reason: 'No stock' });
    await quote('sup-2', 110);
    const again = await api.post<{ purchaseOrder: { id: string; status: string; supplierId: string } }>(`/rfqs/${rfq.id}/award`, { supplierId: 'sup-2', reason: 'No stock at the first' });
    expect(again.purchaseOrder).toMatchObject({ status: 'DRAFT', supplierId: 'sup-2' });
    expect(again.purchaseOrder.id).not.toBe(first.id);
    const order = await api.get<{ lines: Array<{ unitPrice: string }> }>(`/purchase-orders/${again.purchaseOrder.id}`);
    expect(order.lines.map((l) => Number(l.unitPrice))).toEqual([110]);
    // The Activity keeps the order it replaced, as on the server.
    const history = await api.get<Array<{ action: string; before: unknown }>>(`/rfqs/${rfq.id}/history`);
    expect(history.filter((h) => h.action === 'RFQ_AWARD').map((h) => h.before)).toContainEqual(expect.objectContaining({ status: 'AWARDED', purchaseOrderId: first.id }));
  });

  it('works out rand to the cent as the server does, half up', async () => {
    expect(mockInRand('1.00', 'USD')).toBeNull();
    try {
      await api.patch('/settings', { updates: { 'purchaseOrders.exchangeRateUSD': 1.005 } });
      expect(mockInRand('1.00', 'USD')).toBe('1.01');
      expect(mockInRand('0.01', 'USD')).toBe('0.01');
      expect(mockInRand('2200.00', 'ZAR')).toBe('2200.00');
    } finally {
      // Settings outlive a test here, so put back even when one of these fails.
      await api.patch('/settings', { updates: { 'purchaseOrders.exchangeRateUSD': 0 } });
    }
  });
});

describe('mock: quote currency', () => {
  it('works out VAT at the currency a quote was given in, not the one the supplier moved to', async () => {
    const draft = await raise({ projectNumber: 'AFRI-1325', lines: [{ materialId: 'mat-9', quantity: 1 }], supplierIds: ['sup-1'] });
    const rfq = await api.post<Rfq & { lines: Array<{ id: string }> }>(`/rfqs/${draft.id}/send`, {});
    await api.put(`/rfqs/${rfq.id}/suppliers/sup-1/quote`, { prices: [{ rfqLineId: rfq.lines[0]!.id, unitPrice: 100 }] });
    await api.patch('/suppliers/sup-1', { currency: 'EUR' });
    const after = await api.get<{ suppliers: Array<{ supplierId: string; totals: { vat: string } | null }> }>(`/rfqs/${rfq.id}`);
    // Quoted in rand, so still with 15% VAT.
    expect(after.suppliers.find((s) => s.supplierId === 'sup-1')!.totals!.vat).toBe('15.00');
  });
});

describe('mock: award currency', () => {
  it("won't award a quote given in another currency than the supplier trades in now", async () => {
    const draft = await raise({ projectNumber: 'AFRI-1325', lines: [{ materialId: 'mat-9', quantity: 1 }], supplierIds: ['sup-1'] });
    const rfq = await api.post<Rfq & { lines: Array<{ id: string }> }>(`/rfqs/${draft.id}/send`, {});
    await api.put(`/rfqs/${rfq.id}/suppliers/sup-1/quote`, { prices: [{ rfqLineId: rfq.lines[0]!.id, unitPrice: 10 }] });
    await api.patch('/suppliers/sup-1', { currency: 'EUR' });
    await expect(api.post(`/rfqs/${rfq.id}/award`, { supplierId: 'sup-1' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringContaining('quoted in ZAR but now trades in EUR') });
  });
});

// The savings report, as procurement-savings.service.ts.
describe('mock: Procurement savings report', () => {
  type Row = { procurement: { lowest: string | null }; order: { lineTotal: string | null; discount: string | null } | null; procurementVsOrder: string | null; notes: string[] };
  type Report = { rows: Row[]; total: Record<string, string | number> };
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Johannesburg' });
  const report = (query = `from=${today}&to=${today}`) => api.get<Report>(`/reports/procurement-savings?${query}`);

  const quotedRfq = async (quantity = 24, materialId = 'mat-9') => {
    const r = await api.post<{ id: string; lines: Array<{ id: string }> }>('/rfqs', { projectNumber: 'AFRI-1325', lines: [{ materialId, quantity }], supplierIds: ['sup-1', 'sup-2'] });
    await api.post(`/rfqs/${r.id}/send`, {});
    const line = r.lines[0]!.id;
    await api.put(`/rfqs/${r.id}/suppliers/sup-1/quote`, { prices: [{ rfqLineId: line, unitPrice: 95 }] });
    await api.put(`/rfqs/${r.id}/suppliers/sup-2/quote`, { prices: [{ rfqLineId: line, unitPrice: 88 }] });
    return { id: r.id, line };
  };

  it('compares the lowest quote with the order once awarded, with no Sales column', async () => {
    const r = await quotedRfq();
    expect((await report()).rows[0]).toMatchObject({ order: null, procurementVsOrder: null, notes: ['Not awarded yet, so there is no order to compare'] });
    const awarded = await api.post<{ purchaseOrder: { id: string } }>(`/rfqs/${r.id}/award`, { supplierId: 'sup-2' });
    // A draft order is shown but not compared (F16-5); every total is over the compared lines (F16-1).
    const draft = await report();
    expect(draft.rows[0]).toMatchObject({ order: { lineTotal: '2112.00' }, procurementVsOrder: null });
    expect(draft.rows[0]!.notes[0]).toMatch(/is still a draft, so it is not compared yet/);
    expect(draft.total).toEqual({ procurement: '0.00', order: '0.00', discount: '0.00', procurementVsOrder: '0.00', lines: 1, compared: 0 });
    const po = awarded.purchaseOrder.id;
    await api.post(`/purchase-orders/${po}/submit`, {});
    mockOrderRaisedBy(po, 'user-2');
    await api.post(`/purchase-orders/${po}/approve`, {});
    const { rows, total } = await report();
    expect(rows[0]).toMatchObject({ procurement: { lowest: '2112.00' }, order: { lineTotal: '2112.00' }, procurementVsOrder: '0.00', notes: [] });
    expect(rows[0]).not.toHaveProperty('sales');
    expect(total).toEqual({ procurement: '2112.00', order: '2112.00', discount: '0.00', procurementVsOrder: '0.00', lines: 1, compared: 1 });
  });

  it('works the discount out from the rounded line totals, as the order does', async () => {
    const r = await quotedRfq(1);
    // 0.05 less 10% is 0.045, which rounds back to 0.05: nothing is saved.
    await api.put(`/rfqs/${r.id}/suppliers/sup-2/quote`, { prices: [{ rfqLineId: r.line, unitPrice: 0.05, discountPercent: 10 }] });
    await api.post(`/rfqs/${r.id}/award`, { supplierId: 'sup-2' });
    expect((await report()).rows[0]!.order).toMatchObject({ lineTotal: '0.05', discount: '0.00' });
  });

  it('filters by project and period, leaves out drafts, and refuses a backward period', async () => {
    await quotedRfq();
    await api.post('/rfqs', { projectNumber: 'AFRI-1325', lines: [{ materialId: 'mat-9', quantity: 1 }] });
    expect((await report()).rows).toHaveLength(1);
    expect((await report(`from=${today}&to=${today}&projectNumber=AFRI-1402`)).rows).toEqual([]);
    expect((await report('from=2020-01-01&to=2020-01-31')).rows).toEqual([]);
    await expect(report('from=2020-02-01&to=2020-01-01')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    // As the server: a period not started yet, and a project that doesn't exist (F16-10, F16-4).
    await expect(report('from=2999-01-01&to=2999-01-31')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(report(`from=${today}&to=${today}&projectNumber=NO-SUCH`)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('no longer links lines to Sales lines', async () => {
    const r = await quotedRfq();
    await expect(api.get(`/rfqs/${r.id}/sales-lines`)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

// Sales RFQs, as sales-rfq.service.ts: equipment lines, each with labour at the
// listed rates, the project's Procurement quotes and other costs, the markup
// times the line's quantity, and the Director.
describe('mock: Sales requests for quotation', () => {
  interface SalesRfq {
    id: string; number: string; status: string; quoteReference: string | null; clientName: string | null; deliveryTerms: string | null;
    equipmentLines: Array<{
      quantity: number; labour: Array<{ role: string; total: string }>; materials: Array<{ rfqId: string; supplierId: string; amount: string; recommended: boolean }>;
      totals: { unitPrice: string | null; total: string | null };
    }>;
    totals: { labour: string; material: string; other: string; cost: string; markup: string | null; equipment: string | null; totalExVat: string | null };
  }
  type Rate = { id: string; role: string; hourlyRate: string; active: boolean };
  /** Sent for AFRI-1325: sup-1 quoted R9 000 (recommended), sup-2 R9 500. */
  let quoted: string;
  let welder: Rate;

  beforeEach(async () => {
    const rfq = await api.post<{ id: string; lines: Array<{ id: string }> }>('/rfqs', { projectNumber: 'AFRI-1325', lines: [{ materialId: 'mat-9', quantity: 10 }], supplierIds: ['sup-1', 'sup-2'] });
    await api.post(`/rfqs/${rfq.id}/send`, {});
    const line = rfq.lines[0]!.id;
    await api.put(`/rfqs/${rfq.id}/suppliers/sup-1/quote`, { prices: [{ rfqLineId: line, unitPrice: 900 }] });
    await api.put(`/rfqs/${rfq.id}/suppliers/sup-2/quote`, { prices: [{ rfqLineId: line, unitPrice: 950 }] });
    await api.put(`/rfqs/${rfq.id}/recommended-quote`, { supplierId: 'sup-1' });
    quoted = rfq.id;
    welder = (await api.get<Rate[]>('/labour-rates?active=true')).find((r) => r.role === 'Welder')!;
  });

  const pump = (over: Record<string, unknown> = {}) => ({ equipment: 'Main Piston Pump', labour: [{ labourRateId: welder.id, hours: 10 }], materials: [{ rfqId: quoted, supplierId: 'sup-1' }], ...over });
  const draft = (over: Record<string, unknown> = {}, line: Record<string, unknown> = {}) => api.post<SalesRfq>('/sales-rfqs', {
    projectNumber: 'AFRI-1325', equipmentLines: [pump(line)], markupPercent: 40, deliveryPrice: 500, ...over,
  });

  it("lists the sheet's selling rates, and lets them be added and changed", async () => {
    expect(welder.hourlyRate).toBe('400');
    const added = await api.post<Rate>('/labour-rates', { role: 'Pipe Fitter', hourlyRate: 350 });
    await expect(api.post('/labour-rates', { role: 'pipe fitter', hourlyRate: 1 })).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await api.patch<Rate>(`/labour-rates/${added.id}`, { active: false })).toMatchObject({ active: false });
    expect((await api.get<Rate[]>('/labour-rates?active=true')).some((r) => r.id === added.id)).toBe(false);
  });

  it("prices labour and the recommended quote's material with the markup on the whole", async () => {
    const options = await api.get<Array<{ id: string; recommendedSupplierId: string; quotes: Array<{ supplierId: string; amount: string; recommended: boolean }> }>>('/sales-rfqs/quote-options?projectNumber=AFRI-1325');
    expect(options.find((o) => o.id === quoted)?.quotes.map((q) => [q.supplierId, q.amount, q.recommended])).toEqual([['sup-1', '9000.00', true], ['sup-2', '9500.00', false]]);
    const r = await draft();
    expect(r).toMatchObject({ status: 'DRAFT', deliveryTerms: expect.stringMatching(/^DAP/) });
    expect(r.number).toMatch(/^AFRI-02A-1325-02-\d{2}$/);
    expect(r.totals).toMatchObject({ labour: '4000.00', material: '9000.00', cost: '13000.00', markup: '5200.00', equipment: '18200.00', totalExVat: '18700.00' });
    expect(r.equipmentLines[0]!.materials[0]).toMatchObject({ supplierId: 'sup-1', recommended: true });
    const other = await draft({}, { materials: [{ rfqId: quoted, supplierId: 'sup-2' }] });
    expect(other.equipmentLines[0]!.materials[0]).toMatchObject({ amount: '9500.00', recommended: false });
  });

  it('prices each equipment line for one unit times its quantity, with other costs, and counts a quote on one line only', async () => {
    const r = await draft({ deliveryPrice: 0 }, { quantity: 2 });
    // 13 000 a pump × 1.4 = 18 200, × 2.
    expect(r.equipmentLines[0]!.totals).toMatchObject({ unitPrice: '18200.00', total: '36400.00' });
    const two = await draft({ deliveryPrice: 0, equipmentLines: [pump(), { equipment: 'Installation', otherCosts: [{ description: 'Accommodation', quantity: 2, unitCost: 1200 }] }] });
    expect(two.equipmentLines.map((l) => l.totals.total)).toEqual(['18200.00', '3360.00']);
    expect(two.totals).toMatchObject({ other: '2400.00', equipment: '21560.00' });
    await expect(draft({ equipmentLines: [pump(), pump()] })).rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringContaining('one quote on each') });
    const bare = await api.post<SalesRfq>('/sales-rfqs', { projectNumber: 'AFRI-1325' });
    expect(bare.equipmentLines).toHaveLength(1);
    await expect(api.post(`/sales-rfqs/${bare.id}/submit`)).rejects.toMatchObject({ message: expect.stringContaining('the equipment being quoted') });
  });

  it('recommends a quote without awarding, and drops it when that supplier declines', async () => {
    const rfq = await api.get<{ status: string; recommendedSupplierId: string | null; purchaseOrder: unknown }>(`/rfqs/${quoted}`);
    expect(rfq).toMatchObject({ status: 'SENT', recommendedSupplierId: 'sup-1', purchaseOrder: null });
    await api.post(`/rfqs/${quoted}/suppliers/sup-1/decline`, {});
    expect((await api.get<{ recommendedSupplierId: string | null }>(`/rfqs/${quoted}`)).recommendedSupplierId).toBeNull();
    await expect(api.put(`/rfqs/${quoted}/recommended-quote`, { supplierId: 'sup-1' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it("refuses another project's RFQ and a role no longer used", async () => {
    const other = await api.post<Rate>('/labour-rates', { role: 'Retired', hourlyRate: 1 });
    await api.patch(`/labour-rates/${other.id}`, { active: false });
    await expect(draft({}, { labour: [{ labourRateId: other.id, hours: 1 }] })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(draft({ projectNumber: 'AFRI-1402' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: "That isn't a request for quotation sent for AFRI-1402" });
  });

  it('submits, is sent back, then approved with its quotation reference', async () => {
    const r = await draft({ markupPercent: null });
    await expect(api.post(`/sales-rfqs/${r.id}/submit`)).rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringContaining('the markup') });
    await api.patch(`/sales-rfqs/${r.id}`, { markupPercent: 40 });
    expect((await api.post<SalesRfq>(`/sales-rfqs/${r.id}/submit`)).status).toBe('PENDING_APPROVAL');
    await expect(api.patch(`/sales-rfqs/${r.id}`, { markupPercent: 50 })).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect((await api.post<SalesRfq>(`/sales-rfqs/${r.id}/send-back`, { reason: 'Too low' })).status).toBe('DRAFT');
    await api.post(`/sales-rfqs/${r.id}/submit`);
    const approved = await api.post<SalesRfq>(`/sales-rfqs/${r.id}/approve`);
    expect(approved).toMatchObject({ status: 'APPROVED', quoteReference: 'AFRI-02A-1325-04-1' });
    const history = await api.get<Array<{ action: string }>>(`/sales-rfqs/${r.id}/history`);
    expect(history.map((e) => e.action)).toEqual(['SALES_RFQ_APPROVE', 'SALES_RFQ_SUBMIT', 'SALES_RFQ_RETURN', 'SALES_RFQ_SUBMIT', 'UPDATE', 'CREATE']);
  });

  it('cancels with a reason, and answers NOT_FOUND for one it does not have', async () => {
    const r = await draft();
    await expect(api.post(`/sales-rfqs/${r.id}/cancel`, {})).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect((await api.post<SalesRfq>(`/sales-rfqs/${r.id}/cancel`, { reason: 'Lost' })).status).toBe('CANCELLED');
    await expect(api.get('/sales-rfqs/nope')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
