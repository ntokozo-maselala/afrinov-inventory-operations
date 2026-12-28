// The Project Manager's role (ADR-093; Role Access and Permissions, Phase 4).
// Only someone holding it, the Director or an Admin is named a project's
// manager, and keeps that role while managing an open project. Across every
// project the role sees who is busy, every order with its prices, quality and
// reports, and approves nothing; a project's budget, schedule and closing stay
// with being named on it. The Director and the Workshop Manager stand in for
// an absent Project Manager on the schedule, marked so in the audit log; the
// Workshop Manager doesn't close the project or see its money. Migration 125's
// rollback is tried inside a transaction that is undone.
//
// Run with: npm run test:integration

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RolePermissions } from '../src/shared/permissions.js';
import { checkProjectManagers } from '../src/modules/operations/project-manager-check.js';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';

class LookedOnly extends Error {}
type Api = ReturnType<typeof client>;
interface Person { api: Api; id: string }

describe('The Project Manager role', () => {
  const run = runId();
  let server: TestServer;
  let admin: Api;
  let users = 0;
  /** Named on `theirs`; `other` is managed by another Project Manager. */
  let pm: Person;
  let otherPm: Person;
  const theirs = `IT-PMR-A-${run}`;
  const other = `IT-PMR-B-${run}`;

  async function as(roles: string[], label = roles[0]!.toLowerCase()): Promise<Person> {
    const email = `it-pmr-${label}-${++users}-${run}@afrinov.local`;
    const password = `It-${run}-${label}`;
    const made = await admin<{ id: string }>('POST', '/users', { email, name: `IT PMR ${label} ${users} ${run}`, password, roleNames: roles, mustChangePassword: false });
    expect(made.status).toBe(201);
    return { api: client(server.port, await login(server.port, email, password)), id: made.body.id };
  }

  beforeAll(async () => {
    server = await startServer({ procurementEnabled: true });
    admin = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    pm = await as(['PROJECT_MANAGER']);
    otherPm = await as(['PROJECT_MANAGER']);
    expect((await admin('POST', '/projects', { projectNumber: theirs, name: `IT PM role A ${run}`, status: 'ACTIVE', managerId: pm.id })).status).toBe(201);
    expect((await admin('POST', '/projects', { projectNumber: other, name: `IT PM role B ${run}`, status: 'ACTIVE', managerId: otherPm.id })).status).toBe(201);
  });

  afterAll(async () => {
    await server?.close();
  });

  it('names only a Project Manager, the Director or an Admin, and keeps a manager in the role', async () => {
    const store = await as(['STORE_CONTROLLER']);
    const director = await as(['DIRECTOR']);
    const refused = await admin<{ error: { code: string; message: string } }>('POST', '/projects', { projectNumber: `IT-PMR-C-${run}`, name: 'No', managerId: store.id });
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toMatch(/isn't a Project Manager/);
    expect(await prisma.project.count({ where: { projectNumber: `IT-PMR-C-${run}` } })).toBe(0);
    expect((await admin('POST', '/projects', { projectNumber: `IT-PMR-D-${run}`, name: 'Covered', managerId: director.id })).status).toBe(201);
    // A handover is checked the same way; the store's own edit with no new manager goes through.
    expect((await admin('PATCH', `/projects/${theirs}`, { managerId: store.id })).status).toBe(400);
    expect((await store.api('PATCH', `/projects/${theirs}`, { notes: 'Checked' })).status).toBe(200);
    expect((await prisma.project.findUniqueOrThrow({ where: { projectNumber: theirs } })).managerId).toBe(pm.id);

    // The role isn't taken from someone managing an open project, until it is handed on.
    const leaving = await as(['PROJECT_MANAGER']);
    const job = `IT-PMR-E-${run}`;
    expect((await admin('POST', '/projects', { projectNumber: job, name: 'Handed on', status: 'ACTIVE', managerId: leaving.id })).status).toBe(201);
    const kept = await admin<{ error: { message: string } }>('PATCH', `/users/${leaving.id}`, { roleNames: ['VIEWER'] });
    expect(kept.status).toBe(409);
    expect(kept.body.error.message).toContain(job);
    expect((await leaving.api('PATCH', `/projects/${job}`, { managerId: otherPm.id })).status).toBe(200);
    expect((await admin('PATCH', `/users/${leaving.id}`, { roleNames: ['VIEWER'] })).status).toBe(200);
  });

  it('lists the managers named before the rule, to settle one by one', async () => {
    const store = await as(['STORE_CONTROLLER']);
    const job = `IT-PMR-F-${run}`;
    expect((await admin('POST', '/projects', { projectNumber: job, name: 'Named before' })).status).toBe(201);
    // As a project named before ADR-093 stands: written around the API, as the rule didn't exist.
    await prisma.project.update({ where: { projectNumber: job }, data: { managerId: store.id } });
    const report = await checkProjectManagers(prisma);
    expect(report.toSettle.filter((p) => p.projectNumber === job)).toMatchObject([{ manager: { roles: ['STORE_CONTROLLER'] } }]);
    expect(report.toSettle.map((p) => p.projectNumber)).not.toContain(theirs);
    // Settled by giving them the role.
    expect((await admin('PATCH', `/users/${store.id}`, { roleNames: ['STORE_CONTROLLER', 'PROJECT_MANAGER'] })).status).toBe(200);
    expect((await checkProjectManagers(prisma)).toSettle.map((p) => p.projectNumber)).not.toContain(job);
  });

  it('sees every order with its prices, who is busy and capacity, and approves nothing', async () => {
    const supplier = await admin<{ id: string }>('POST', '/suppliers', { name: `IT PMR Supplier ${run}` });
    const beam = await admin<{ id: string }>('POST', '/materials', {
      sku: `IT-PMR-BEAM-${run}`, name: `Integration beam ${run}`, category: 'PROJECT_MATERIAL', unitOfMeasure: 'PC', projectNumber: other,
    });
    expect([supplier.status, beam.status]).toEqual([201, 201]);
    const order = await admin<{ id: string }>('POST', '/purchase-orders', {
      supplierId: supplier.body.id, projectNumber: other, vatRate: 15, lines: [{ materialId: beam.body.id, orderedQty: 2, unitPrice: 1250 }],
    });
    expect(order.status).toBe(201);
    // Another manager's project: the order and its price.
    const seen = await pm.api<{ lines: Array<{ unitPrice: string | number }> }>('GET', `/purchase-orders/${order.body.id}`);
    expect(seen.status).toBe(200);
    expect(Number(seen.body.lines[0]!.unitPrice)).toBe(1250);
    expect((await pm.api('GET', '/purchase-orders')).status).toBe(200);
    expect((await pm.api('POST', `/purchase-orders/${order.body.id}/approve`)).status).toBe(403);
    // Who is busy and capacity, also for one not yet named on an open project.
    const fresh = await as(['PROJECT_MANAGER']);
    expect((await fresh.api('GET', '/capacity?month=2026-03')).status).toBe(200);
    const day = '2026-03-02';
    expect((await fresh.api('GET', `/job-cards/workload?from=${day}&to=${day}`)).status).toBe(200);
  });

  it("keeps a project's money, schedule and closing to its own manager", async () => {
    expect((await pm.api('GET', `/projects/${theirs}/budget`)).status).toBe(200);
    expect((await pm.api('GET', `/projects/${other}/budget`)).status).toBe(403);
    expect((await pm.api('POST', `/projects/${theirs}/schedules`, { name: 'Main' })).status).toBe(201);
    expect((await pm.api('POST', `/projects/${other}/schedules`, { name: 'Not mine' })).status).toBe(403);
    expect((await pm.api('PATCH', `/projects/${other}`, { status: 'CANCELLED' })).status).toBe(403);
    // Their own schedule isn't a stand-in.
    const mine = await prisma.auditLogEntry.findFirstOrThrow({ where: { entityType: 'ProjectSchedule', action: 'CREATE', actorId: pm.id }, orderBy: { createdAt: 'desc' } });
    expect(mine.after).not.toHaveProperty('standingIn');
  });

  it('lets the Director and the Workshop Manager stand in on the schedule, marked so, and keeps money and closing from the Workshop Manager', async () => {
    const workshop = await as(['WORKSHOP_MANAGER']);
    const director = await as(['DIRECTOR']);
    for (const [who, name] of [[workshop, 'Workshop cover'], [director, 'Director cover']] as const) {
      const made = await who.api<{ id: string }>('POST', `/projects/${other}/schedules`, { name });
      expect(made.status).toBe(201);
      const entry = await prisma.auditLogEntry.findFirstOrThrow({ where: { entityType: 'ProjectSchedule', entityId: made.body.id, action: 'CREATE' } });
      expect(entry).toMatchObject({ actorId: who.id, after: { name, standingIn: true } });
    }
    expect((await workshop.api('GET', `/projects/${other}/budget`)).status).toBe(403);
    expect((await workshop.api('PATCH', `/projects/${other}`, { status: 'CANCELLED' })).status).toBe(403);
    expect((await prisma.project.findUniqueOrThrow({ where: { projectNumber: other } })).status).toBe('ACTIVE');
  });

  it('rolls migration 125 back and on again, matching the role map', async () => {
    const sql = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8').split(/;\s*$/m).filter((x) => x.replace(/--.*$/gm, '').trim());
    await expect(prisma.$transaction(async (tx) => {
      const held = async (role: string) => (await tx.rolePermission.findMany({
        where: { role: { name: role as never } }, select: { permission: { select: { code: true } } },
      })).map((r) => r.permission.code).sort();
      expect(await held('PROJECT_MANAGER')).toEqual([...RolePermissions.PROJECT_MANAGER!].sort());
      expect(await held('WORKSHOP_MANAGER')).toEqual([...RolePermissions.WORKSHOP_MANAGER!].sort());
      for (let twice = 0; twice < 2; twice++) for (const s of sql('prisma/rollbacks/20260101000125_project_manager_permissions.sql')) await tx.$executeRawUnsafe(s);
      expect([await tx.role.count({ where: { name: 'PROJECT_MANAGER' as never } }), await held('PROJECT_MANAGER')]).toEqual([0, []]);
      expect(await held('WORKSHOP_MANAGER')).toEqual(RolePermissions.WORKSHOP_MANAGER!.filter((c) => c !== 'manage:project_schedule').sort());
      // Projects keep their managers.
      expect((await tx.project.findUniqueOrThrow({ where: { projectNumber: theirs } })).managerId).toBe(pm.id);
      for (let twice = 0; twice < 2; twice++) for (const s of sql('prisma/migrations/20260101000125_project_manager_permissions/migration.sql')) await tx.$executeRawUnsafe(s);
      expect(await held('PROJECT_MANAGER')).toEqual([...RolePermissions.PROJECT_MANAGER!].sort());
      expect(await held('WORKSHOP_MANAGER')).toEqual([...RolePermissions.WORKSHOP_MANAGER!].sort());
      throw new LookedOnly();
    }, { timeout: 30_000 })).rejects.toBeInstanceOf(LookedOnly);
  });
});
