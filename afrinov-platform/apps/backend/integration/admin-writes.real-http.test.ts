// Real-HTTP + real-database tests for two Admin and store writes the
// integration suite didn't call (QA-05, docs/quality-assurance/DEFECT_REGISTER.md):
// an Admin setting someone's temporary password, and deleting a location.
// The third, correcting the client's order number on a budget, is in
// project-control.real-http.test.ts, where a budget exists.
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';
import { ACCOUNT_FAILURE_LIMIT } from '../src/modules/identity/login-throttle.js';

type ErrorBody = { error: { code: string; message: string; details?: Record<string, unknown> } };

describe('Admin and store writes over real HTTP (QA-05)', () => {
  const run = runId();
  let server: TestServer;
  let admin: ReturnType<typeof client>;
  let adminId: string;

  /** A person made for the run, with one role, signed in. */
  async function person(label: string, role: string, password = `It-${label}-${run}-pw`) {
    const email = `it-${label}-${run}@example.test`;
    const made = await admin<{ id: string }>('POST', '/users', { email, name: `IT ${label} ${run}`, password, roleNames: [role], mustChangePassword: false });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const token = await login(server.port, email, password);
    return { id: made.body.id, email, password, token, api: client(server.port, token) };
  }

  const signIn = (email: string, password: string) =>
    fetch(`http://127.0.0.1:${server.port}/api/v1/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }),
    });

  beforeAll(async () => {
    server = await startServer();
    const token = await login(server.port, ADMIN_EMAIL, requireAdminPassword());
    admin = client(server.port, token);
    adminId = (await admin<{ id: string }>('GET', '/auth/me')).body.id;
  });

  afterAll(async () => {
    await server.close();
  });

  describe("POST /users/:id/password: an Admin sets someone's temporary password", () => {
    it('ends their sign-ins, unlocks them, and lets them do nothing but choose a new password', async () => {
      const target = await person('temp', 'STORE_CONTROLLER');

      // Locked out by wrong guesses.
      for (let i = 0; i < ACCOUNT_FAILURE_LIMIT; i++) expect((await signIn(target.email, 'wrong-password')).status).toBe(401);
      const locked = await signIn(target.email, target.password);
      expect(locked.status).toBe(429);
      expect(((await locked.json()) as ErrorBody).error.message).toMatch(/Too many wrong passwords/);

      expect((await admin<ErrorBody>('POST', `/users/${target.id}/password`, { temporaryPassword: 'short' })).status).toBe(400);
      const temporary = `Temp-${run}-pass`;
      const set = await admin<Record<string, unknown>>('POST', `/users/${target.id}/password`, { temporaryPassword: temporary });
      expect(set.status, JSON.stringify(set.body)).toBe(200);
      expect(set.body).toEqual({ id: target.id, mustChangePassword: true });

      // The sign-in from before is over, and the old password no longer works.
      expect((await target.api('GET', '/auth/me')).status).toBe(401);
      // The lock was cleared: the temporary password signs in at once.
      const tempToken = await login(server.port, target.email, temporary);
      expect((await signIn(target.email, target.password)).status).toBe(401);

      // Until they choose a new one, only the password routes answer.
      const asTemp = client(server.port, tempToken);
      expect((await asTemp<{ mustChangePassword: boolean }>('GET', '/auth/me')).body.mustChangePassword).toBe(true);
      const held = await asTemp<ErrorBody>('GET', '/materials');
      expect(held.status).toBe(403);
      expect(held.body.error.message).toMatch(/new password/);

      const chosen = `Chosen-${run}-pass`;
      const changed = await asTemp('POST', '/auth/password', { currentPassword: temporary, newPassword: chosen });
      expect(changed.status, JSON.stringify(changed.body)).toBe(200);
      const fresh = client(server.port, await login(server.port, target.email, chosen));
      expect((await fresh('GET', '/materials')).status).toBe(200);

      // Recorded, without the password.
      const audit = await prisma.auditLogEntry.findFirst({ where: { action: 'PASSWORD_RESET', entityId: target.id } });
      expect(audit?.actorId).toBe(adminId);
      expect(audit?.after).toEqual({ temporary: true });
      expect(JSON.stringify(audit)).not.toContain(temporary);
    });

    it('is refused for their own account, an unknown person, and anyone who does not manage users', async () => {
      const own = await admin<ErrorBody>('POST', `/users/${adminId}/password`, { temporaryPassword: `Own-${run}-pass` });
      expect(own.status).toBe(409);
      expect(own.body.error.code).toBe('INVALID_STATE');
      expect((await admin('POST', '/users/00000000-0000-4000-8000-000000000000/password', { temporaryPassword: `None-${run}-pass` })).status).toBe(404);

      const store = await person('nomanage', 'STORE_CONTROLLER');
      const other = await person('other', 'VIEWER');
      expect((await store.api('POST', `/users/${other.id}/password`, { temporaryPassword: `Nope-${run}-pass` })).status).toBe(403);
      // Nothing changed: their own password still signs in.
      expect((await signIn(other.email, other.password)).status).toBe(200);
    });
  });

  describe('DELETE /locations/:id', () => {
    it('deletes a location nothing refers to, keeping it in the audit log', async () => {
      const store = await person('delloc', 'STORE_CONTROLLER');
      const made = await store.api<{ id: string }>('POST', '/locations', { name: `IT delete ${run}`, type: 'STOREROOM' });
      expect(made.status).toBe(201);
      const gone = await store.api('DELETE', `/locations/${made.body.id}`);
      expect(gone.status).toBe(204);
      expect((await store.api('GET', `/locations/${made.body.id}`)).status).toBe(404);
      expect(await prisma.location.findUnique({ where: { id: made.body.id } })).toBeNull();
      const audit = await prisma.auditLogEntry.findFirst({ where: { action: 'DELETE', entityType: 'Location', entityId: made.body.id } });
      expect(audit?.actorId).toBe(store.id);
      expect((audit?.before as { name?: string } | null)?.name).toBe(`IT delete ${run}`);
      expect((await store.api('DELETE', `/locations/${made.body.id}`)).status).toBe(404);
    });

    it('refuses a location with another inside it, or with stock history, and keeps it', async () => {
      const room = await admin<{ id: string }>('POST', '/locations', { name: `IT room ${run}`, type: 'STOREROOM' });
      const rack = await admin<{ id: string }>('POST', '/locations', { name: `IT rack ${run}`, type: 'RACK', parentId: room.body.id });
      expect(rack.status, JSON.stringify(rack.body)).toBe(201);
      const withChild = await admin<ErrorBody>('DELETE', `/locations/${room.body.id}`);
      expect(withChild.status).toBe(409);
      expect(withChild.body.error.message).toMatch(/inside it/);

      const materialId = (await admin<{ id: string }>('POST', '/materials', { sku: `IT-DEL-${run}`, name: `Delete test ${run}`, category: 'CONSUMABLES', unitOfMeasure: 'each' })).body.id;
      for (const quantity of [2, -2]) {
        const moved = await admin('POST', '/inventory-adjustments', { materialId, locationId: rack.body.id, quantity, reasonCode: 'OTHER', reasonNote: 'Stock for the test' });
        expect(moved.status, JSON.stringify(moved.body)).toBe(201);
      }
      // Empty now, but its ledger lines refer to it: deactivate it instead.
      const withHistory = await admin<ErrorBody>('DELETE', `/locations/${rack.body.id}`);
      expect(withHistory.status).toBe(409);
      expect(withHistory.body.error.message).toMatch(/Deactivate/);
      expect(await prisma.location.findUnique({ where: { id: rack.body.id } })).not.toBeNull();
      expect(await prisma.location.findUnique({ where: { id: room.body.id } })).not.toBeNull();
    });

    it('is refused to anyone without the right to delete locations', async () => {
      const made = await admin<{ id: string }>('POST', '/locations', { name: `IT keep ${run}`, type: 'STOREROOM' });
      const viewer = await person('noloc', 'VIEWER');
      expect((await viewer.api('DELETE', `/locations/${made.body.id}`)).status).toBe(403);
      expect(await prisma.location.findUnique({ where: { id: made.body.id } })).not.toBeNull();
    });
  });
});
