// Real-HTTP + real-database tests for the Feature 19 review of Locations
// (F19-1 to F19-10): names and codes in any capitals, the project-deliveries
// place, clearing a code, what keeps a location from being deleted, a room's stock, who sees
// stock figures, the deactivation advice and the list's query checks.
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';

type Blocker = { kind: string; text: string; sku?: string; materialId?: string; storesStock?: boolean };
type ErrorBody = { error: { code: string; message: string; details?: { blockers?: Blocker[] } } };
type Place = { id: string; name: string; inventoryCount?: number; withinCount?: number; heldForProjectCount?: number };

describe('Locations: the Feature 19 findings over real HTTP', () => {
  const run = runId();
  let server: TestServer;
  let api: ReturnType<typeof client>;
  let users = 0;

  async function asRole(role: string) {
    const email = `it-${role.toLowerCase()}-loc-${++users}-${run}@example.com`;
    const password = `${role.toLowerCase()}-${run}-pass`;
    expect((await api('POST', '/users', { email, name: `IT ${role} ${run}`, password, roleNames: [role], mustChangePassword: false })).status).toBe(201);
    return client(server.port, await login(server.port, email, password));
  }
  const place = async (name: string, extra: Record<string, unknown> = {}) => {
    const res = await api<{ id: string } & ErrorBody>('POST', '/locations', { name: `${name} ${run}`, type: 'RACK', ...extra });
    expect(res.status).toBe(201);
    return res.body.id;
  };
  const material = async (sku: string, unitCost = 10) => {
    const res = await api<{ id: string }>('POST', '/materials', { sku: `${sku}-${run}`, name: `${sku} item ${run}`, category: 'CONSUMABLES', unitOfMeasure: 'each', unitCost });
    expect(res.status).toBe(201);
    return res.body.id;
  };
  const found = (materialId: string, locationId: string, quantity: number) =>
    api('POST', '/inventory-adjustments', { materialId, locationId, quantity, reasonCode: 'FOUND', reasonNote: 'Locations test' });

  beforeAll(async () => {
    server = await startServer();
    api = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
  });

  afterAll(async () => {
    await api?.('PUT', '/settings/inventory.projectReceivingLocationId', { value: '' });
    await api?.('PUT', '/settings/inventory.requireWriteOffApproval', { value: false, reason: 'Back as the test found it' });
    await server?.close();
  });

  it('refuses a name or code another location has in other capitals (F19-1)', async () => {
    await place('IT Loc Rack', { code: `IL-${run}` });
    const name = await api<ErrorBody>('POST', '/locations', { name: `it loc rack ${run}`.toUpperCase(), type: 'RACK' });
    expect(name.status).toBe(409);
    expect(name.body.error.message).toMatch(/already exists/);
    const code = await api<ErrorBody>('POST', '/locations', { name: `IT Loc other ${run}`, type: 'RACK', code: `il-${run}` });
    expect(code.status).toBe(409);
    expect(code.body.error.message).toMatch(/already in use/);
  });

  it('clears a code on an edit, so another place may then take it (F19-5)', async () => {
    const r = await place('IT Loc coded', { code: `CD-${run}` });
    const cleared = await api<{ code: string | null }>('PATCH', `/locations/${r}`, { code: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.code).toBeNull();
    expect((await prisma.location.findUnique({ where: { id: r } }))?.code).toBeNull();
    expect((await api('PATCH', `/locations/${r}`, { code: '   ' })).status).toBe(200);
    await place('IT Loc coded again', { code: `CD-${run}` });
  });

  it('will not delete the place project deliveries are booked to (F19-2)', async () => {
    const bay = await place('IT Loc deliveries', { type: 'SHOP_FLOOR_AREA' });
    expect((await api('PUT', '/settings/inventory.projectReceivingLocationId', { value: bay })).status).toBe(200);
    const refused = await api<ErrorBody>('DELETE', `/locations/${bay}`);
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toBe(`Project deliveries are booked to IT Loc deliveries ${run}. Choose another place for them on Settings → Inventory before deleting it.`);
    expect((await api('PUT', '/settings/inventory.projectReceivingLocationId', { value: '' })).status).toBe(200);
    expect((await api('DELETE', `/locations/${bay}`)).status).toBe(204);
    // A deleted place can't be chosen.
    expect((await api('PUT', '/settings/inventory.projectReceivingLocationId', { value: bay })).status).toBe(400);
  });

  it('never both deletes a place and books project deliveries to it, sent at once (F19-2)', async () => {
    for (let i = 0; i < 3; i++) {
      const bay = await place(`IT Loc race ${i}`, { type: 'SHOP_FLOOR_AREA' });
      const [set, del] = await Promise.all([
        api('PUT', '/settings/inventory.projectReceivingLocationId', { value: bay }),
        api('DELETE', `/locations/${bay}`),
      ]);
      // One wins: deleted and the setting refused, or set and the delete refused.
      expect([[400, 204], [200, 409]]).toContainEqual([set.status, del.status]);
      expect((await api('PUT', '/settings/inventory.projectReceivingLocationId', { value: '' })).status).toBe(200);
    }
  });

  it('refuses, in words, to delete a place with only a write-off waiting on it (F19-3)', async () => {
    const fresh = await place('IT Loc fresh');
    const grinder = await material('IT-LOC-GRINDER', 2000);
    // With approval on, the store controller's Found above the write-off limit waits for an approver.
    expect((await api('PUT', '/settings/inventory.requireWriteOffApproval', { value: true })).status).toBe(200);
    const store = await asRole('STORE_CONTROLLER');
    const waiting = await store('POST', '/inventory-adjustments', { materialId: grinder, locationId: fresh, quantity: 3, reasonCode: 'FOUND', reasonNote: 'Locations test' });
    expect(waiting.status).toBeLessThan(300);
    expect((await api('PUT', '/settings/inventory.requireWriteOffApproval', { value: false, reason: 'Back as the test found it' })).status).toBe(200);
    expect(await prisma.adjustmentRequest.count({ where: { locationId: fresh, status: 'PENDING' } })).toBe(1);
    expect(await prisma.inventoryTransaction.count({ where: { locationId: fresh } })).toBe(0);
    const refused = await api<ErrorBody>('DELETE', `/locations/${fresh}`);
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toBe('This location cannot be deleted because other records use it (1 write-off or count request). Deactivate the location instead.');
  });

  it('counts a room with what its racks hold, and lists it in its details (F19-4)', async () => {
    const room = await place('IT Loc room', { type: 'STOREROOM' });
    const r1 = await place('IT Loc room rack 1', { parentId: room });
    const r2 = await place('IT Loc room rack 2', { parentId: room });
    const bolt = await material('IT-LOC-BOLT');
    expect((await found(bolt, r1, 5)).status).toBe(201);
    expect((await found(bolt, r2, 4)).status).toBe(201);
    const list = await api<Place[]>('GET', `/locations?q=${encodeURIComponent(`IT Loc room ${run}`)}`);
    expect(list.body.find((l) => l.id === room)).toMatchObject({ inventoryCount: 0, withinCount: 1 });
    const details = await api<Place & { stock: Array<{ sku: string; locationName: string; quantity: string }> }>('GET', `/locations/${room}`);
    expect(details.body.withinCount).toBe(1);
    expect(details.body.stock.map((l) => [l.locationName, l.quantity])).toEqual([[`IT Loc room rack 1 ${run}`, '5'], [`IT Loc room rack 2 ${run}`, '4']]);
  });

  it('gives HR the places but no stock figures (F19-8)', async () => {
    const r = await place('IT Loc hr');
    expect((await found(await material('IT-LOC-HR'), r, 2)).status).toBe(201);
    const hr = await asRole('HR');
    const list = await hr<Place[]>('GET', '/locations');
    expect(list.status).toBe(200);
    const mine = list.body.find((l) => l.id === r)!;
    expect(mine).toBeDefined();
    expect(mine).not.toHaveProperty('inventoryCount');
    const details = await hr<Place>('GET', `/locations/${r}`);
    expect(details.body).not.toHaveProperty('stock');
    expect(details.body).not.toHaveProperty('inventoryCount');
    // Nor how many stock lines keep it from being deleted; the other records still say why.
    expect((details.body as { dependencyCounts?: object }).dependencyCounts).not.toHaveProperty('inventoryBalances');
    expect((details.body as { dependencyCounts?: object }).dependencyCounts).toMatchObject({ inventoryTransactions: 1 });
  });

  it('names the item, and advises only on what is in the way (F19-9)', async () => {
    const r = await place('IT Loc advice');
    expect((await found(await material('IT-LOC-GLOVE'), r, 3)).status).toBe(201);
    const refused = await api<ErrorBody>('PATCH', `/locations/${r}/status`, { active: false });
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toBe(`IT Loc advice ${run} is not clear yet: 3 each of IT-LOC-GLOVE item ${run} (IT-LOC-GLOVE-${run}). Issue, move or write off the stock first.`);
    expect(refused.body.error.details?.blockers?.[0]).toMatchObject({ kind: 'STOCK', sku: `IT-LOC-GLOVE-${run}`, storesStock: true });
    const check = await api<{ blockers: Blocker[]; advice: string }>('GET', `/locations/${r}/deactivation-check`);
    expect(check.body.advice).toBe('Issue, move or write off the stock');
  });

  it('refuses an unknown active filter or a room that is no location id (F19-10)', async () => {
    expect((await api('GET', '/locations?active=maybe')).status).toBe(400);
    expect((await api('GET', '/locations?parentId=bad')).status).toBe(400);
    expect((await api('GET', '/locations?active=true')).status).toBe(200);
  });
});
