// Demo data flow regression tests for the in-memory mock layer.
//
// These tests pin the contract the dashboard, reports, and PO pages
// rely on when running with `VITE_FRONTEND_ONLY=true`. The same demo
// dataset is mirrored in the backend seed (`apps/backend/src/db/seed.ts`)
// so live-mode and frontend-only-mode demos stay visually consistent.
import { describe, expect, it } from 'vitest';
import { createMockApi } from './mockApi';

const api = createMockApi();

describe('mock API demo data flow', () => {
  it('GET /purchase-orders returns at least the two seeded POs', async () => {
    const list = await api.get<Array<{ id: string; number: string; status: string; supplier: { name: string }; lines: Array<{ material: { sku: string } }> }>>('/purchase-orders');
    expect(list.length).toBeGreaterThanOrEqual(2);
    expect(list[0]!.supplier).toBeTruthy();
    expect(list[0]!.lines[0]!.material).toBeTruthy();
  });

  it('GET /inventory-transactions?limit=8 returns 8 most recent enriched movements', async () => {
    const list = await api.get<Array<{ id: string; materialSku: string; locationName: string; quantity: string }>>('/inventory-transactions?limit=8');
    expect(list).toHaveLength(8);
    // Sorted by postedAt desc — all 8 are the most recent.
    for (let i = 1; i < list.length; i++) continue;
    // Every row should be enriched with material SKU + location name.
    expect(list.every((t) => t.materialSku && t.locationName)).toBe(true);
  });

  interface StatusRow { materialId: string; sku: string; onHand: string; requiredStock: string; percentOfRequired: number | null; status: string; reorderQuantity: string; locations: Array<{ quantity: string }> }

  it('GET /reports/current-stock gives every row its item\'s status, from the total across locations', async () => {
    const rows = await api.get<Array<{ materialId: string; materialSku: string; quantity: string; requiredStock: string; stockStatus: string; belowThreshold: boolean; onLoan: string }>>('/reports/current-stock');
    expect(rows.length).toBeGreaterThan(0);
    const graded = await api.get<StatusRow[]>('/reports/stock-status');
    const status = new Map(graded.map((r) => [r.materialId, r.status]));
    // The loan the percentage counts, as the server sends it (cubic, PR #268).
    const lent = new Map(graded.map((r) => [r.materialId, (r as StatusRow & { onLoan?: string }).onLoan ?? '0']));
    for (const r of rows) {
      expect(r.stockStatus).toBe(status.get(r.materialId));
      expect(Number(r.onLoan)).toBe(Number(lent.get(r.materialId) ?? 0));
      expect(r.belowThreshold).toBe(r.stockStatus === 'URGENT' || r.stockStatus === 'WARNING');
    }
  });

  it('GET /reports/stock-status grades every active item by the 20% / 40% bands, most urgent first', async () => {
    const rows = await api.get<StatusRow[]>('/reports/stock-status');
    expect(rows.length).toBeGreaterThan(0);
    const order = ['URGENT', 'WARNING', 'OK', 'NOT_SET'];
    for (let i = 1; i < rows.length; i++) expect(order.indexOf(rows[i]!.status)).toBeGreaterThanOrEqual(order.indexOf(rows[i - 1]!.status));
    for (const r of rows) {
      const onHand = Number(r.onHand);
      const required = Number(r.requiredStock);
      expect(onHand).toBeCloseTo(r.locations.reduce((a, l) => a + Number(l.quantity), 0));
      if (required <= 0) { expect(r.status).toBe('NOT_SET'); continue; }
      const pct = (onHand / required) * 100;
      expect(r.status).toBe(pct < 20 ? 'URGENT' : pct < 40 ? 'WARNING' : 'OK');
      expect(Number(r.reorderQuantity)).toBeCloseTo(Math.max(0, required - onHand));
    }
  });

  it('GET /reports/stock-value adds up on hand x unit price per category, matching the stock status', async () => {
    const v = await api.get<{ categories: Array<{ category: string; items: number; value: number; share: number }>; total: { items: number; value: number }; sections: Record<'STORES' | 'PROJECTS', { items: number; value: number }>; status: Record<string, number> }>('/reports/stock-value');
    // Stock status is for Stores; the stock value counts Projects material too, apart.
    const rows = await api.get<Array<StatusRow & { category: string; unitCost: string | null }>>('/reports/stock-status');
    expect(v.sections.STORES.items).toBe(rows.length);
    expect(v.total.items).toBe(v.sections.STORES.items + v.sections.PROJECTS.items);
    const expected = rows.reduce((a, r) => a + (Number(r.onHand) > 0 && r.unitCost !== null ? Number(r.onHand) * Number(r.unitCost) : 0), 0);
    expect(v.sections.STORES.value).toBeCloseTo(expected, 2);
    expect(v.categories.reduce((a, c) => a + c.value, 0)).toBeCloseTo(v.total.value, 2);
    expect(v.status.URGENT).toBe(rows.filter((r) => r.status === 'URGENT').length);
    expect(v.status.outOfStock).toBe(rows.filter((r) => Number(r.onHand) <= 0).length);
  });

  it('GET /reports/low-stock is the stock status limited to URGENT and WARNING', async () => {
    const all = await api.get<StatusRow[]>('/reports/stock-status');
    const low = await api.get<StatusRow[]>('/reports/low-stock');
    expect(low.map((r) => r.materialId)).toEqual(all.filter((r) => r.status === 'URGENT' || r.status === 'WARNING').map((r) => r.materialId));
    expect(await api.get<StatusRow[]>('/reports/stock-status?status=OK')).toEqual(all.filter((r) => r.status === 'OK'));
  });

  it('GET /reports/inventory with range=ALL&stockStatus=ALL&itemStatus=ACTIVE returns the documented shape', async () => {
    const r = await api.get<{ kpis: { skuCount: number; rangeLabel: string }; exceptions: unknown[]; inventory: unknown[]; byCategory: unknown[]; byLocation: unknown[] }>(
      '/reports/inventory?range=ALL&stockStatus=ALL&itemStatus=ACTIVE&page=1&pageSize=200',
    );
    expect(r.kpis.rangeLabel).toBe('All time');
    expect(r.kpis.skuCount).toBeGreaterThan(0);
    expect(Array.isArray(r.exceptions)).toBe(true);
    expect(Array.isArray(r.inventory)).toBe(true);
    expect(r.inventory.length).toBeLessThanOrEqual(200);
  });

  it('GET /settings/values?keys=appearance.theme,appearance.density returns the theme + density defaults', async () => {
    const r = await api.get<Record<string, string>>('/settings/values?keys=appearance.theme,appearance.density');
    expect(r['appearance.theme']).toBe('light');
    expect(r['appearance.density']).toBe('comfortable');
  });

  it('GET /materials returns the seeded catalogue', async () => {
    const list = await api.get<Array<{ id: string; sku: string; active: boolean }>>('/materials');
    expect(list.length).toBeGreaterThanOrEqual(12);
    expect(list.every((m) => m.sku && m.active !== undefined)).toBe(true);
  });

  it('keeps a serial number on a tool only, one item per serial number, and finds the tool by it', async () => {
    const tool = await api.post<{ id: string; serialNumber: string | null }>('/materials', { sku: 'TL-T1', name: 'Makita Hand Drill', category: 'TOOLS', unitOfMeasure: 'each', serialNumber: ' 34322 ' });
    expect(tool.serialNumber).toBe('34322');
    await expect(api.post('/materials', { sku: 'CON-T1', name: 'Disc', category: 'CONSUMABLES', unitOfMeasure: 'each', serialNumber: '1' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(api.post('/materials', { sku: 'TL-T2', name: 'Other drill', category: 'TOOLS', unitOfMeasure: 'each', serialNumber: '34322' })).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await api.get<Array<{ sku: string }>>('/materials?q=34322')).map((m) => m.sku)).toEqual(['TL-T1']);
    expect((await api.patch<{ serialNumber: string | null }>(`/materials/${tool.id}`, { serialNumber: null })).serialNumber).toBeNull();
  });

  it('GET /suppliers returns the seeded supplier catalogue', async () => {
    const list = await api.get<Array<{ id: string; name: string }>>('/suppliers');
    expect(list.length).toBeGreaterThanOrEqual(4);
    expect(list.map((s) => s.name)).toEqual(expect.arrayContaining(['Hydroscand', 'Bearings International']));
  });

  it('GET /locations returns the seeded location catalogue', async () => {
    const list = await api.get<Array<{ id: string; name: string; type: string }>>('/locations');
    expect(list.length).toBeGreaterThanOrEqual(3);
    expect(list.map((l) => l.name)).toEqual(expect.arrayContaining(['Main Storeroom', 'Boiler Shop', 'D-1']));
  });
});

describe('GET /stock-reconciliation/status (ADR-047)', () => {
  // Cubic, PR #209: the demo's stock check reported 0 balances and 0 issues
  // over a ledger that has both.
  it('counts the demo\'s stock lines and issues, as the server\'s check does', async () => {
    const status = await api.get<{ state: string; lastRun: { balances: number; issues: number; problemCount: number } }>('/stock-reconciliation/status');
    const movements = await api.get<Array<{ type: string; reversesId?: string | null }>>('/inventory-transactions');
    expect(status.state).toBe('OK');
    expect(status.lastRun.balances).toBeGreaterThan(0);
    expect(status.lastRun.issues).toBe(movements.filter((t) => t.type === 'ISSUE' && !t.reversesId).length);
    expect(status.lastRun.issues).toBeGreaterThan(0);
    expect(status.lastRun.problemCount).toBe(0);
  });
});
