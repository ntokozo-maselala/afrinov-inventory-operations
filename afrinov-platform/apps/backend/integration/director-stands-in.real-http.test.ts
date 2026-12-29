// The Director stands in for every role (ADR-092; Role Access and
// Permissions, Phase 3). They hold every permission but Admin's own (users,
// settings, the audit log) and Quality's work, and sign the Procurement
// Manager's step in their place, marked as standing in. The safeguards hold:
// nobody signs an order they raised, and two signatures come from two people.
// Migration 123's rollback is tried inside a transaction that is undone.
//
// Run with: npm run test:integration

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DIRECTOR_LEAVES, RolePermissions } from '../src/shared/permissions.js';

const QUALITY_WORK: string[] = ['manage:quality', 'contribute:quality'];
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';

class LookedOnly extends Error {}

/** What the Director held before migration 123. */
const BEFORE = [
  'accept:project_budget', 'approve:project_issue', 'approve:purchase_order', 'approve:sales_rfq', 'approve:time', 'view:project_budget',
  'view:purchase_order', 'view:quality', 'view:reports', 'view:sales_rfq', 'view:time', 'view:workload',
];

describe('The Director stands in for every role', () => {
  const run = runId();
  let server: TestServer;
  let api: ReturnType<typeof client>;
  let supplierId: string;
  let projectNumber: string;
  let beamId: string;
  let users = 0;

  async function as(role: string, label = role.toLowerCase()) {
    const email = `it-dsi-${label}-${++users}-${run}@afrinov.local`;
    const password = `It-${run}-${label}`;
    expect((await api('POST', '/users', { email, name: `IT DSI ${label} ${run}`, password, roleNames: [role], mustChangePassword: false })).status).toBe(201);
    return client(server.port, await login(server.port, email, password));
  }

  const approvalKey = '/settings/purchaseOrders.requireApprovalBeforeProcessing';
  let approvalWas: boolean;

  beforeAll(async () => {
    server = await startServer({ procurementEnabled: true });
    api = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    approvalWas = (await api<{ value: boolean }>('GET', approvalKey)).body.value;
    expect((await api('PUT', approvalKey, { value: true })).status).toBe(200);
    projectNumber = `IT-DSI-${run}`;
    expect((await api('POST', '/projects', { projectNumber, name: `IT Director stands in ${run}` })).status).toBe(201);
    const beam = await api<{ id: string }>('POST', '/materials', {
      sku: `IT-DSI-BEAM-${run}`, name: `Integration beam ${run}`, category: 'PROJECT_MATERIAL', unitOfMeasure: 'PC', projectNumber,
    });
    expect(beam.status).toBe(201);
    beamId = beam.body.id;
    const supplier = await api<{ id: string }>('POST', '/suppliers', { name: `IT DSI Supplier ${run}` });
    expect(supplier.status).toBe(201);
    supplierId = supplier.body.id;
  });

  afterAll(async () => {
    if (api) await api('PUT', approvalKey, { value: approvalWas, reason: 'Put back as the test found it' });
    await server?.close();
  });

  const raise = async (who: ReturnType<typeof client>, price: number) => {
    const made = await who<{ id: string }>('POST', '/purchase-orders', { supplierId, projectNumber, vatRate: 15, lines: [{ materialId: beamId, orderedQty: 1, unitPrice: price }] });
    expect(made.status).toBe(201);
    expect((await who<{ status: string }>('POST', `/purchase-orders/${made.body.id}/submit`)).body.status).toBe('PENDING_APPROVAL');
    return made.body.id;
  };
  const signatures = async (id: string) =>
    (await api<{ signatures: Array<{ step: string; standIn: boolean; signedBy: { name: string } }> }>('GET', `/purchase-orders/${id}`)).body.signatures;

  it("keeps Admin's own from the Director: users, settings and the audit log", async () => {
    const director = await as('DIRECTOR');
    expect((await director('POST', '/users', { email: `it-dsi-no-${run}@afrinov.local`, name: 'No', password: `It-${run}-no-user`, roleNames: ['VIEWER'] })).status).toBe(403);
    expect((await director('PUT', approvalKey, { value: false, reason: 'Should not be allowed' })).status).toBe(403);
    expect((await director('GET', '/audit')).status).toBe(403);
    // And reaches what another role does: a supplier, as Procurement and the store do.
    expect((await director('POST', '/suppliers', { name: `IT DSI by the Director ${run}` })).status).toBe(201);
  });

  it("signs the Procurement Manager's step standing in, and never the second signature as well", async () => {
    const buyer = await as('PROCUREMENT');
    const director = await as('DIRECTOR');
    const ceo = await as('CEO');
    const big = await raise(buyer, 250000);

    const signed = await director<{ status: string }>('POST', `/purchase-orders/${big}/approve`);
    expect([signed.status, signed.body.status]).toEqual([200, 'PENDING_APPROVAL']);
    const twice = await director<{ error: { message: string } }>('POST', `/purchase-orders/${big}/approve`);
    expect(twice.status).toBe(403);
    expect(twice.body.error.message).toMatch(/^You have already signed this order/);
    expect((await ceo<{ status: string }>('POST', `/purchase-orders/${big}/approve`)).body.status).toBe('APPROVED');
    expect(await signatures(big)).toMatchObject([
      { step: 'MANAGER', standIn: true, signedBy: { name: expect.stringMatching(/^IT DSI director /) } },
      { step: 'DIRECTOR', standIn: true, signedBy: { name: expect.stringMatching(/^IT DSI ceo /) } },
    ]);
  });

  it('raises an order in the buyer\'s place, and someone else signs it', async () => {
    const director = await as('DIRECTOR');
    const manager = await as('PROCUREMENT_MANAGER');
    const own = await raise(director, 1000);
    const refused = await director<{ error: { message: string } }>('POST', `/purchase-orders/${own}/approve`);
    expect(refused.status).toBe(403);
    expect(refused.body.error.message).toMatch(/^You raised this order, so someone else must sign it/);
    expect((await manager<{ status: string }>('POST', `/purchase-orders/${own}/approve`)).body.status).toBe('APPROVED');
    expect(await signatures(own)).toMatchObject([{ step: 'MANAGER', standIn: false }]);
  });

  it('migration 123 rolls back and goes on again, and matches the role map', async () => {
    const sql = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8').split(/;\s*$/m).filter((x) => x.replace(/--.*$/gm, '').trim());
    await expect(prisma.$transaction(async (tx) => {
      const held = async () => (await tx.rolePermission.findMany({
        where: { role: { name: 'DIRECTOR' } }, select: { permission: { select: { code: true } } },
      })).map((r) => r.permission.code).sort();
      expect(await held()).toEqual([...RolePermissions.DIRECTOR!].sort());
      for (const code of DIRECTOR_LEAVES) expect(await held()).not.toContain(code);
      for (let twice = 0; twice < 2; twice++) for (const s of sql('prisma/rollbacks/20260101000123_director_stands_in.sql')) await tx.$executeRawUnsafe(s);
      // It takes back only what 123 gave: Quality's work from 126 stays until 126 is rolled back.
      expect(await held()).toEqual([...BEFORE, ...QUALITY_WORK].sort());
      for (const s of sql('prisma/rollbacks/20260101000126_director_in_quality.sql')) await tx.$executeRawUnsafe(s);
      expect(await held()).toEqual(BEFORE);
      for (let twice = 0; twice < 2; twice++) for (const s of sql('prisma/migrations/20260101000123_director_stands_in/migration.sql')) await tx.$executeRawUnsafe(s);
      // Quality's work came with migration 126 (ADR-094).
      expect(await held()).toEqual([...RolePermissions.DIRECTOR!].filter((c) => !QUALITY_WORK.includes(c)).sort());
      for (const s of sql('prisma/migrations/20260101000126_director_in_quality/migration.sql')) await tx.$executeRawUnsafe(s);
      expect(await held()).toEqual([...RolePermissions.DIRECTOR!].sort());
      throw new LookedOnly();
    }, { timeout: 30_000 })).rejects.toBeInstanceOf(LookedOnly);
  });
});
