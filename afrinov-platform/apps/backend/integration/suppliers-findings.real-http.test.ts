// Real-HTTP + real-database tests for the Feature 21 review of Suppliers
// (F21-1 to F21-11): one supplier's orders, the open orders of both kinds
// for whoever deactivates, a draft for an inactive supplier, line breaks in
// an address and notes, and a save that changes nothing.
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';

type Supplier = { id: string; name: string; address: string | null; notes: string | null; active: boolean; openOrders?: { stores: number; projects: number } };
type Order = { id: string; number: string; status: string; supplierId: string };
type ErrorBody = { error: { code: string; message: string } };

describe('Suppliers: the Feature 21 findings over real HTTP', () => {
  const run = runId();
  let server: TestServer;
  let api: ReturnType<typeof client>;
  let users = 0;
  let material: string;

  async function asRole(role: string) {
    const email = `it-${role.toLowerCase()}-sup-${++users}-${run}@example.com`;
    const password = `${role.toLowerCase()}-${run}-pass`;
    const made = await api('POST', '/users', { email, name: `IT ${role} sup ${users} ${run}`, password, roleNames: [role], mustChangePassword: false });
    expect(made.status).toBe(201);
    return client(server.port, await login(server.port, email, password));
  }
  const supplier = async (name: string, extra: Record<string, unknown> = {}) => {
    const res = await api<Supplier>('POST', '/suppliers', { name: `${name} ${run}`, ...extra });
    expect(res.status).toBe(201);
    return res.body;
  };
  const draft = async (supplierId: string) => {
    const res = await api<Order>('POST', '/purchase-orders', { supplierId, lines: [{ materialId: material, orderedQty: 5, unitPrice: 10 }] });
    expect(res.status).toBe(201);
    return res.body;
  };

  beforeAll(async () => {
    server = await startServer();
    api = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    const made = await api<{ id: string }>('POST', '/materials', { sku: `IT-SUP-${run}`, name: `Supplier test disc ${run}`, category: 'CONSUMABLES', unitOfMeasure: 'each' });
    expect(made.status).toBe(201);
    material = made.body.id;
  });

  afterAll(async () => {
    await server?.close();
  });

  it("lists one supplier's orders when asked (F21-5)", async () => {
    const a = await supplier('IT Sup A');
    const b = await supplier('IT Sup B');
    const mine = await draft(a.id);
    await draft(b.id);
    const res = await api<Order[]>('GET', `/purchase-orders?supplierId=${a.id}`);
    expect(res.status).toBe(200);
    expect(res.body.map((o) => o.id)).toEqual([mine.id]);
    expect((await api('GET', '/purchase-orders?supplierId=not-a-uuid')).status).toBe(400);
  });

  it('gives whoever may deactivate the open orders of each kind, counts only (F21-1)', async () => {
    const s = await supplier('IT Sup Open');
    await draft(s.id);
    const store = await asRole('STORE_CONTROLLER');
    const viewer = await asRole('VIEWER');
    expect((await store<Supplier>('GET', `/suppliers/${s.id}`)).body.openOrders).toEqual({ stores: 1, projects: 0 });
    expect((await viewer<Supplier>('GET', `/suppliers/${s.id}`)).body).not.toHaveProperty('openOrders');
  });

  it('keeps a draft waiting while its supplier is inactive (F21-6)', async () => {
    const s = await supplier('IT Sup Inactive');
    const order = await draft(s.id);
    expect((await api('PATCH', `/suppliers/${s.id}`, { active: false })).status).toBe(200);
    const refused = await api<ErrorBody>('POST', `/purchase-orders/${order.id}/submit`);
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toBe(`IT Sup Inactive ${run} is inactive. Reactivate the supplier to order from them.`);
    expect((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('DRAFT');
    expect((await api('PATCH', `/suppliers/${s.id}`, { active: true })).status).toBe(200);
    const sent = await api<Order>('POST', `/purchase-orders/${order.id}/submit`);
    expect(sent.status).toBe(200);
    expect(sent.body.status).not.toBe('DRAFT');
  });

  it('keeps the line breaks of an address and notes (F21-8)', async () => {
    const s = await supplier('IT Sup Lines', { address: '12 Sample  Road\n\nSampleville ', notes: 'Line one\nLine two' });
    expect(s).toMatchObject({ address: '12 Sample Road\nSampleville', notes: 'Line one\nLine two' });
    const edited = await api<Supplier>('PATCH', `/suppliers/${s.id}`, { address: '1 Other Street\nSampleville' });
    expect(edited.body.address).toBe('1 Other Street\nSampleville');
  });

  it('logs no change when a save changes nothing (F21-9)', async () => {
    const s = await supplier('IT Sup Same', { paymentTerms: 'cod' });
    const count = () => prisma.auditLogEntry.count({ where: { entityType: 'Supplier', entityId: s.id, action: 'UPDATE' } });
    expect((await api('PATCH', `/suppliers/${s.id}`, {})).status).toBe(200);
    expect((await api('PATCH', `/suppliers/${s.id}`, { name: s.name, paymentTerms: 'C.O.D', currency: 'ZAR', website: null })).status).toBe(200);
    expect(await count()).toBe(0);
    expect((await api('PATCH', `/suppliers/${s.id}`, { contactName: 'Priya' })).status).toBe(200);
    expect(await count()).toBe(1);
  });
});
