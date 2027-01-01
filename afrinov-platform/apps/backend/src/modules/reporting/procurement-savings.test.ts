// The savings report's figures: the lowest quote, line totals against the order,
// and what is left out and why.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import { MAX_SAVINGS_LINES, ProcurementSavingsService, buildSavingsReport, type SavingsRfq } from './procurement-savings.service.js';
import { buildSavingsXlsx, moneyText, savingsFilename } from './procurement-savings-export.js';
import { pdfText } from '../../test-support/pdf-text.js';
import { buildSavingsPdf } from './procurement-savings-pdf.js';

const { count, findMany, findProject } = vi.hoisted(() => ({ count: vi.fn(), findMany: vi.fn(), findProject: vi.fn() }));
vi.mock('../../shared/db.js', () => ({ prisma: { rfqLine: { count }, rfq: { findMany }, project: { findUnique: findProject } } }));

const D = (v: number) => new Prisma.Decimal(v);
const quote = (supplier: string, unitPrice: number, over: Record<string, unknown> = {}, discountPercent = 0) => ({
  unitPrice: D(unitPrice), discountPercent: D(discountPercent),
  rfqSupplier: { supplierId: supplier, currency: 'ZAR', declined: false, quotedAt: new Date('2026-11-01'), supplier: { name: supplier, currency: 'ZAR' }, ...over },
});
const line = (over: Record<string, unknown> = {}) => ({
  id: 'l-1', lineNo: 1, materialId: 'm-1', quantity: D(24),
  material: { sku: 'PIPE', name: 'Pipe', unitOfMeasure: 'each' }, prices: [quote('EMV', 95), quote('Macsteel', 88)], ...over,
});
const orderLine = (over: Record<string, unknown> = {}) => ({ id: 'o-1', materialId: 'm-1', orderedQty: D(24), unitPrice: D(88), discountPercent: D(0), ...over });
const order = (lines: unknown[] = [orderLine()], over: Record<string, unknown> = {}) => ({ number: 'PO-1', status: 'APPROVED', currency: 'ZAR', supplierId: 'Macsteel', supplier: { name: 'Macsteel' }, lines, ...over });
const rfq = (lines: unknown[], over: Record<string, unknown> = {}) => ({
  id: 'r-1', number: 'AFRI-02A-1404-02-02', status: 'AWARDED', projectNumber: 'AFRI-1404', project: { name: 'Pipe spools' }, purchaseOrder: order(), lines, ...over,
}) as unknown as SavingsRfq;
const range = { from: '2026-11-01', to: '2026-11-30' };
const build = (rfqs: SavingsRfq[]) => buildSavingsReport(rfqs, range);

describe('Procurement savings report', () => {
  it('lists every price by supplier, and compares the lowest with the order as line totals', () => {
    const r = build([rfq([line()])]);
    const row = r.rows[0]!;
    expect(row.procurement.prices).toEqual([
      { supplier: 'EMV', currency: 'ZAR', unitPrice: '95', lineTotal: '2280.00' },
      { supplier: 'Macsteel', currency: 'ZAR', unitPrice: '88', lineTotal: '2112.00' },
    ]);
    expect(row.procurement.lowest).toBe('2112.00');
    expect(row.order).toMatchObject({ number: 'PO-1', supplier: 'Macsteel', lineTotal: '2112.00' });
    expect(row).toMatchObject({ procurementVsOrder: '0.00', notes: [] });
    expect(row).not.toHaveProperty('sales');
    expect(r.total).toEqual({ procurement: '2112.00', order: '2112.00', discount: '0.00', procurementVsOrder: '0.00', lines: 1, compared: 1 });
  });

  it('shows a negative difference when the order did not go to the cheapest', () => {
    const r = build([rfq([line()], { purchaseOrder: order([orderLine({ unitPrice: D(95) })], { supplier: { name: 'EMV' } }) })]);
    expect(r.rows[0]).toMatchObject({ procurementVsOrder: '-168.00' });
    expect(r.total.procurementVsOrder).toBe('-168.00');
  });

  it('takes the order before its line discount, and shows the discount on its own', () => {
    const r = build([rfq([line()], { purchaseOrder: order([orderLine({ discountPercent: D(10) })]) })]);
    expect(r.rows[0]!.order).toMatchObject({ lineTotal: '2112.00', discountPercent: '10', discount: '211.20' });
    expect(r.rows[0]!.procurementVsOrder).toBe('0.00');
    expect(r.total.discount).toBe('211.20');
  });

  it('takes quotes before their discounts too, so a discount quoted and ordered is no difference (ADR-098)', () => {
    const r = build([rfq([line({ prices: [quote('EMV', 95), quote('Macsteel', 88, {}, 10)] })], { purchaseOrder: order([orderLine({ discountPercent: D(10) })]) })]);
    expect(r.rows[0]!.procurement.lowest).toBe('2112.00');
    expect(r.rows[0]).toMatchObject({ procurementVsOrder: '0.00', order: { lineTotal: '2112.00', discount: '211.20' } });
  });

  it('pairs the same item at the same quantity and price by its discount (ADR-098)', () => {
    const a = line({ prices: [quote('Macsteel', 10, {}, 5)] });
    const b = line({ id: 'l-2', lineNo: 2, prices: [quote('Macsteel', 10)] });
    const r = build([rfq([a, b], { purchaseOrder: order([orderLine({ id: 'o-1', unitPrice: D(10) }), orderLine({ id: 'o-2', unitPrice: D(10), discountPercent: D(5) })]) })]);
    expect(r.rows.map((x) => x.order?.discountPercent)).toEqual(['5', '0']);
  });

  it('leaves out declined quotes and those not yet recorded', () => {
    const r = build([rfq([line({ prices: [quote('EMV', 95), quote('Cheap', 1, { declined: true }), quote('Late', 2, { quotedAt: null })] })])]);
    expect(r.rows[0]!.procurement.prices.map((p) => p.supplier)).toEqual(['EMV']);
    expect(r.rows[0]!.procurement.lowest).toBe('2280.00');
  });

  it('compares only rand: other currencies are listed but not the lowest, or noted when they are all there is', () => {
    const mixed = build([rfq([line({ prices: [quote('Hydac', 1, { currency: 'EUR' }), quote('EMV', 95)] })])]);
    expect(mixed.rows[0]!.procurement.prices.map((p) => p.currency)).toEqual(['ZAR', 'EUR']);
    expect(mixed.rows[0]!.procurement.lowest).toBe('2280.00');

    const foreign = build([rfq([line({ prices: [quote('Hydac', 1, { currency: 'EUR' })] })], { purchaseOrder: order([orderLine()], { currency: 'EUR' }) })]);
    expect(foreign.rows[0]).toMatchObject({ procurementVsOrder: null });
    expect(foreign.rows[0]!.notes).toEqual(expect.arrayContaining([expect.stringMatching(/Procurement quotes are not in rand/), expect.stringMatching(/PO-1 is in EUR/)]));
    expect(foreign.total).toMatchObject({ procurement: '0.00', order: '0.00', discount: '0.00' });
  });

  it('notes an order that was cancelled, a line taken off it, and a quantity changed on it', () => {
    const gone = build([rfq([line()], { purchaseOrder: order([orderLine()], { status: 'CANCELLED' }) })]);
    expect(gone.rows[0]).toMatchObject({ order: null, procurementVsOrder: null });
    expect(gone.rows[0]!.notes).toEqual(['Order PO-1 was cancelled']);
    const off = build([rfq([line()], { purchaseOrder: order([]) })]);
    expect(off.rows[0]!.notes).toEqual(['Not on order PO-1']);
    const changed = build([rfq([line()], { purchaseOrder: order([orderLine({ orderedQty: D(30) })]) })]);
    expect(changed.rows[0]).toMatchObject({ procurementVsOrder: null });
    expect(changed.rows[0]!.notes[0]).toMatch(/PO-1 is for 30, the RFQ for 24/);
  });

  it('pairs the same item twice on an order by its quantity', () => {
    const a = line({ quantity: D(2), prices: [quote('EMV', 10)] });
    const b = line({ id: 'l-2', lineNo: 2, quantity: D(5), prices: [quote('EMV', 10)] });
    const r = build([rfq([a, b], { purchaseOrder: order([orderLine({ id: 'o-1', orderedQty: D(5), unitPrice: D(10) }), orderLine({ id: 'o-2', orderedQty: D(2), unitPrice: D(10) })]) })]);
    expect(r.rows.map((x) => x.order?.quantity)).toEqual(['2', '5']);
    expect(r.rows.map((x) => x.procurementVsOrder)).toEqual(['0.00', '0.00']);
  });

  it('pairs the same item at the same quantity by the price quoted for each line (Qodo, PR #159)', () => {
    const a = line({ prices: [quote('Macsteel', 10)] });
    const b = line({ id: 'l-2', lineNo: 2, prices: [quote('Macsteel', 20)] });
    // The order's lines come back in no particular order.
    const r = build([rfq([a, b], { purchaseOrder: order([orderLine({ id: 'o-1', unitPrice: D(20) }), orderLine({ id: 'o-2', unitPrice: D(10) })]) })]);
    expect(r.rows.map((x) => x.order?.unitPrice)).toEqual(['10', '20']);
    expect(r.rows.map((x) => x.procurementVsOrder)).toEqual(['0.00', '0.00']);
  });

  it('says why the order columns are blank on an RFQ not yet awarded (Qodo, PR #159)', () => {
    const r = build([rfq([line()], { status: 'SENT', purchaseOrder: null })]);
    expect(r.rows[0]).toMatchObject({ procurementVsOrder: null });
    expect(r.rows[0]!.notes).toEqual(['Not awarded yet, so there is no order to compare']);
  });

  it('adds up discounts over the same lines as the order total (Qodo, PR #159)', () => {
    const r = build([rfq([line()], { purchaseOrder: order([orderLine({ orderedQty: D(30), discountPercent: D(10) })]) })]);
    expect(r.rows[0]!.order).toMatchObject({ discount: '264.00' });
    expect(r.total).toMatchObject({ order: '0.00', discount: '0.00' });
  });

  it('adds up every total over the compared lines only, so they reconcile (F16-1)', () => {
    const compared = line();
    const unawarded = line({ id: 'l-2', lineNo: 2, materialId: 'm-2', prices: [quote('EMV', 500)] });
    const r = build([rfq([compared, unawarded], { purchaseOrder: order([orderLine({ unitPrice: D(80) })]) })]);
    expect(r.total).toMatchObject({ procurement: '2112.00', order: '1920.00', procurementVsOrder: '192.00', lines: 2, compared: 1 });
    expect(Number(r.total.procurement) - Number(r.total.order)).toBe(Number(r.total.procurementVsOrder));
  });

  it('marks an order not approved yet beside any other reason it isn\'t compared (cubic, PR #271)', () => {
    const r = build([rfq([line()], { purchaseOrder: order([orderLine()], { status: 'DRAFT', currency: 'USD' }) })]);
    expect(r.rows[0]!.notes).toEqual(['Order PO-1 is still a draft, so it is not compared yet', 'Order PO-1 is in USD, so it is not compared']);
    const unpriced = build([rfq([line()], { purchaseOrder: order([orderLine({ unitPrice: null })], { status: 'PENDING_APPROVAL' }) })]);
    expect(unpriced.rows[0]!.notes).toEqual(['Order PO-1 is waiting for approval, so it is not compared yet', 'Order PO-1 has no price on this line']);
  });

  it('shows an order not approved yet but does not compare it (F16-5)', () => {
    for (const [status, words] of [['DRAFT', 'is still a draft'], ['PENDING_APPROVAL', 'is waiting for approval']] as const) {
      const r = build([rfq([line()], { purchaseOrder: order([orderLine()], { status }) })]);
      expect(r.rows[0]!.order).toMatchObject({ status, lineTotal: '2112.00' });
      expect(r.rows[0]).toMatchObject({ procurementVsOrder: null, notes: [`Order PO-1 ${words}, so it is not compared yet`] });
      expect(r.total).toMatchObject({ order: '0.00', compared: 0 });
    }
  });

  describe('what it refuses', () => {
    beforeEach(() => {
      count.mockReset().mockResolvedValue(0);
      findMany.mockReset().mockResolvedValue([]);
      findProject.mockReset();
    });

    it('refuses a period that has not started yet, but not one running past today (F16-10)', async () => {
      const now = new Date('2026-12-28T10:00:00Z');
      await expect(ProcurementSavingsService.report({ from: '2026-12-29', to: '2026-12-31' }, now)).rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: 'That period has not started yet' });
      await expect(ProcurementSavingsService.report({ from: '2026-12-01', to: '2026-12-31' }, now)).resolves.toMatchObject({ rows: [] });
    });

    it('refuses a project that does not exist, rather than reading it as nothing sent (F16-4)', async () => {
      findProject.mockResolvedValue(null);
      await expect(ProcurementSavingsService.report({ from: '2026-11-01', to: '2026-11-30', projectNumber: 'AFRI-9999' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(findMany).not.toHaveBeenCalled();
      findProject.mockResolvedValue({ projectNumber: 'AFRI-1404' });
      await expect(ProcurementSavingsService.report({ from: '2026-11-01', to: '2026-11-30', projectNumber: 'AFRI-1404' })).resolves.toMatchObject({ rows: [] });
    });
  });

  describe('how much it loads (Qodo, PR #159)', () => {
    beforeEach(() => {
      count.mockReset();
      findMany.mockReset().mockResolvedValue([]);
    });

    it('refuses a selection over the limit, without loading it', async () => {
      count.mockResolvedValue(MAX_SAVINGS_LINES + 1);
      await expect(ProcurementSavingsService.report({ from: '2026-01-01', to: '2026-12-31' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringContaining('shorter period') });
      expect(findMany).not.toHaveBeenCalled();
    });

    it('loads one at the limit', async () => {
      count.mockResolvedValue(MAX_SAVINGS_LINES);
      await expect(ProcurementSavingsService.report({ from: '2026-01-01', to: '2026-12-31' })).resolves.toMatchObject({ rows: [] });
      expect(findMany).toHaveBeenCalledTimes(1);
    });
  });

  it('downloads as a sheet with every price, the notes and a total row', async () => {
    const r = build([rfq([line(), line({ id: 'l-2', lineNo: 2, materialId: 'm-2' })])]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await buildSavingsXlsx(r, { scope: 'All projects' }) as unknown as ArrayBuffer);
    const ws = wb.getWorksheet('Procurement savings')!;
    // Dates written out and prices as the page shows them (F16-7, F16-8).
    expect(String(ws.getCell('A1').value)).toBe('Procurement savings, 1 November 2026 to 30 November 2026');
    const first = ws.getRow(6);
    expect(String(first.getCell(6).value)).toBe('EMV: R 2 280,00\nMacsteel: R 2 112,00');
    expect(first.getCell(7).value).toBe(2112);
    expect(first.getCell(11).value).toBe(0);
    expect(String(ws.getRow(5).values)).not.toMatch(/Sales/);
    const total = ws.getRow(8);
    // The second line is not on the order, so it is out of every total.
    expect(String(total.getCell(3).value)).toContain('Total (2 lines, 1 compared)');
    expect(total.getCell(7).value).toBe(2112);
    expect(savingsFilename(r, 'AFRI-1404')).toBe('afrinov-procurement-savings-AFRI-1404-2026-11-01-to-2026-11-30.xlsx');
  });

  it('marks an order in another currency in the sheet, so it isn\'t read as rand (F16-7)', async () => {
    const r = build([rfq([line()], { purchaseOrder: order([orderLine({ discountPercent: D(5) })], { currency: 'USD' }) })]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await buildSavingsXlsx(r, { scope: 'All projects' }) as unknown as ArrayBuffer);
    const row = wb.getWorksheet('Procurement savings')!.getRow(6);
    expect(row.getCell(9).value).toBe(2112);
    expect(row.getCell(9).numFmt).toContain('"USD "');
    expect(row.getCell(10).numFmt).toContain('"USD "');
    expect(row.getCell(7).numFmt).not.toContain('USD');
    expect(moneyText('-1240.5', 'USD')).toBe('-USD 1 240,50');
  });

  it('dates the PDF in words and stamps it in South African time (F16-8)', async () => {
    const pdf = await buildSavingsPdf(build([rfq([line()])]), { scope: 'All projects', generatedAt: new Date('2026-11-30T22:30:00Z') });
    const text = pdfText(pdf);
    expect(text).toContain('Period: 1 November 2026 to 30 November 2026');
    expect(text).toContain('Generated 01 Dec 2026, 00:30');
    expect(text).not.toContain('UTC');
  });

  it('downloads as an A4 landscape PDF, running onto more pages as it needs', async () => {
    const one = await buildSavingsPdf(build([rfq([line()])]), { scope: 'All projects' });
    expect(one.subarray(0, 4).toString()).toBe('%PDF');
    expect(one.toString('latin1')).toMatch(/\/MediaBox \[0 0 841\.89 595\.28\]/);
    const pages = (pdf: Buffer) => pdf.toString('latin1').match(/\/Type \/Page\b(?!s)/g)?.length ?? 0;
    expect(pages(one)).toBe(1);
    const many = Array.from({ length: 40 }, (_, i) => line({ id: `l-${i}`, lineNo: i + 1, materialId: `m-${i}` }));
    expect(pages(await buildSavingsPdf(build([rfq(many)]), { scope: 'Project AFRI-1404' }))).toBeGreaterThan(1);
    expect(savingsFilename({ from: '2026-11-01', to: '2026-11-09' }, undefined, 'pdf')).toBe('afrinov-procurement-savings-2026-11-01-to-2026-11-09.pdf');
  });

  it('makes a PDF that says so when nothing was sent', async () => {
    expect((await buildSavingsPdf(build([]), { scope: 'All projects' })).subarray(0, 4).toString()).toBe('%PDF');
  });

  it('says so in the sheet when nothing was sent', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await buildSavingsXlsx(build([]), { scope: 'All projects' }) as unknown as ArrayBuffer);
    expect(String(wb.getWorksheet('Procurement savings')!.getRow(6).getCell(1).value)).toMatch(/No Procurement RFQ/);
  });
});
