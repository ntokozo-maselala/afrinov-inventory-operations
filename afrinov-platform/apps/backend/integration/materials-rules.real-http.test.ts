// Real-HTTP + real-database tests for the Materials rules put right after the
// Feature 18 review: the catalogue is for whoever sees stock (F18-2); a SKU is
// trimmed, never blank, of a sane length and unique in any capitals, and a
// name the same (F18-3); a tool with every one out on loan is in stock, not out
// of it (F18-4); Procurement prices an item with the cost and its reason alone
// (F18-1); adding an item answers 201 (F18-10).
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ADMIN_EMAIL, client, login, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';
import type { CatalogueSummary } from '../src/modules/inventory/catalogue.service.js';

interface ErrorBody { error: { code: string; message: string } }
interface StatusRow { materialId: string; stockState: string; onHand: string; onLoan: string }

describe('Materials rules over real HTTP', () => {
  const run = runId();
  let server: TestServer;
  let api: ReturnType<typeof client>;
  let users = 0;

  async function asRole(role: string) {
    const email = `it-${role.toLowerCase()}-mat-${++users}-${run}@example.com`;
    const password = `${role.toLowerCase()}-${run}-pass`;
    expect((await api('POST', '/users', { email, name: `IT ${role} ${run}`, password, roleNames: [role], mustChangePassword: false })).status).toBe(201);
    return client(server.port, await login(server.port, email, password));
  }

  const add = (sku: string, name = `Item ${sku}`, extra: Record<string, unknown> = {}) =>
    api<{ id: string; sku: string; name: string } & ErrorBody>('POST', '/materials', { sku, name, category: 'CONSUMABLES', unitOfMeasure: 'each', ...extra });

  beforeAll(async () => {
    server = await startServer();
    api = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
  });

  afterAll(async () => {
    await server?.close();
  });

  it('answers 201 Created for a new item, trimming its SKU and name (F18-10, F18-3)', async () => {
    const res = await add(`  IT-MR-${run}  `, '  Hex bolts M16  ');
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ sku: `IT-MR-${run}`, name: 'Hex bolts M16' });
  });

  it('refuses a SKU another item has in other capitals, and a blank or overlong SKU or name (F18-3)', async () => {
    const lower = await add(`it-mr-${run}`);
    expect(lower.status).toBe(409);
    expect(lower.body.error.message).toBe(`IT-MR-${run} already exists: codes that differ only in capitals are the same item`);
    expect((await add('   ')).status).toBe(400);
    expect((await add(`IT-MR-B-${run}`, '   ')).status).toBe(400);
    expect((await add(`IT-MR-${'L'.repeat(70)}`)).status).toBe(400);
    expect((await add(`IT-MR-N-${run}`, 'N'.repeat(201))).status).toBe(400);
  });

  it('lets one of two look-alike adds through, never both (F18-3)', async () => {
    const [a, b] = await Promise.all([add(`IT-MR-RACE-${run}`), add(`it-mr-race-${run}`)]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
  });

  it('keeps the catalogue, an item and the leftovers to whoever sees stock (F18-2, F18-10)', async () => {
    const id = (await add(`IT-MR-HR-${run}`)).body.id;
    const hr = await asRole('HR');
    for (const path of ['/materials', `/materials/${id}`, '/materials/no-project/leftovers', `/projects/IT-NONE-${run}/leftovers`]) {
      const res = await hr<ErrorBody>('GET', path);
      expect(res.status, path).toBe(403);
    }
    const viewer = await asRole('VIEWER');
    expect((await viewer('GET', '/materials')).status).toBe(200);
    expect((await viewer('GET', `/materials/${id}`)).status).toBe(200);
  });

  it('lets Procurement price an item with the cost and its reason alone (F18-1)', async () => {
    const id = (await add(`IT-MR-PR-${run}`)).body.id;
    const buyer = await asRole('PROCUREMENT');
    expect((await buyer('PATCH', `/materials/${id}`, { unitCost: 14.5 })).status).toBe(400);
    const priced = await buyer<{ unitCost: string }>('PATCH', `/materials/${id}`, { unitCost: 14.5, unitCostReason: 'Supplier quote' });
    expect(priced.status).toBe(200);
    expect(Number(priced.body.unitCost)).toBe(14.5);
    expect((await buyer('PATCH', `/materials/${id}`, { name: 'Renamed' })).status).toBe(403);
    const history = await api<Array<{ reason: string }>>('GET', `/materials/${id}/cost-history`);
    expect(history.body[0]?.reason).toBe('Supplier quote');
  });

  it('counts a tool with every one out on loan as in stock, on the summary and Stock status (F18-4)', async () => {
    const rack = (await api<{ id: string }>('POST', '/locations', { name: `IT materials rack ${run}`, type: 'RACK' })).body.id;
    const recipientId = (await api<{ id: string }>('POST', '/recipients', { name: `IT rigger ${run}`, type: 'WORKER' })).body.id;
    const wrench = await api<{ id: string }>('POST', '/materials', { sku: `IT-MR-TW-${run}`, name: `Torque wrench ${run}`, category: 'TOOLS', unitOfMeasure: 'each', requiredStock: 1 });
    expect(wrench.status).toBe(201);
    expect((await api('POST', '/inventory-adjustments', { materialId: wrench.body.id, locationId: rack, quantity: 1, reasonCode: 'COUNT_VARIANCE' })).status).toBe(201);
    const before = (await api<CatalogueSummary>('GET', '/materials/summary')).body;
    expect((await api('POST', '/tools/check-out', { recipientId, lines: [{ materialId: wrench.body.id, locationId: rack, quantity: 1 }] })).status).toBe(201);

    const after = (await api<CatalogueSummary>('GET', '/materials/summary')).body;
    expect(after.states.IN_STOCK).toBe(before.states.IN_STOCK);
    expect(after.states.OUT_OF_STOCK).toBe(before.states.OUT_OF_STOCK);
    const row = (await api<StatusRow[]>('GET', '/reports/stock-status?section=ALL&includeInactive=true')).body.find((r) => r.materialId === wrench.body.id);
    expect(row).toMatchObject({ stockState: 'IN_STOCK', onHand: '0', onLoan: '1' });
  });
});
