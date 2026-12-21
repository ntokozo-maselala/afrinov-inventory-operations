// Real-HTTP + real-database races on decisions that had no race test: two
// people deciding the same thing at the same moment, and the same day
// recorded twice at once. Each test states what must hold afterwards in the
// database, not only in the answers: one decision, one posting, a balance
// that matches its ledger.
//
// A decision that ends in a ledger write (an issue or write-off approved) is
// raced with `overlapping`, as AGENTS.md says: both requests are held inside
// their transactions until each has reached a lock, so neither can finish
// before the other starts, and the test fails if both could post. The rest
// write no ledger line, which `overlapping` can't see, so they use Promise.all.
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { ADMIN_EMAIL, client, ledgerAndBalance, login, overlapping, prisma, requireAdminPassword, runId, startServer, workshopManager, type TestServer } from './helpers.js';

type Api = ReturnType<typeof client>;
interface Failure { error: { code: string; message: string } }

describe('Concurrent decisions over real HTTP', () => {
  const run = runId();
  let server: TestServer;
  let admin: Api;
  let users = 0;
  async function as(role: string): Promise<{ api: Api; id: string }> {
    const email = `it-race-${role.toLowerCase()}-${++users}-${run}@example.test`;
    const password = `It-${run}-race-${users}`;
    const made = await admin<{ id: string }>('POST', '/users', { email, name: `IT race ${role} ${users} ${run}`, password, roleNames: [role], mustChangePassword: false });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    return { api: client(server.port, await login(server.port, email, password)), id: made.body.id };
  }
  const statuses = (rs: Array<{ status: number }>) => rs.map((r) => r.status).sort((a, b) => a - b);

  beforeAll(async () => {
    server = await startServer();
    admin = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
  });
  afterAll(async () => { await server?.close(); });

  describe('a working day (timesheets)', () => {
    let tk: Api;
    let wm: Api;
    let director: Api;
    let hr: Api;
    let person: string;
    let activity: string;
    // Wednesday 14 October 2026, a past working day with no job cards.
    const DAY = '2026-10-14';
    const body = () => ({ recipientId: person, workDate: DAY, clockIn: `${DAY}T07:00`, clockOut: `${DAY}T16:00`, entries: [{ start: `${DAY}T07:00`, end: `${DAY}T12:00`, activityId: activity }] });

    beforeAll(async () => {
      tk = (await as('TIMEKEEPER')).api;
      wm = (await as('WORKSHOP_MANAGER')).api;
      director = (await as('DIRECTOR')).api;
      hr = (await as('HR')).api;
      const [rate] = (await wm<Array<{ id: string }>>('GET', '/labour-rates?active=true')).body;
      const made = await admin<{ id: string }>('POST', '/recipients', { name: `IT race worker ${run}`, type: 'WORKER', labourRateId: rate!.id });
      expect(made.status).toBe(201);
      person = made.body.id;
      activity = (await admin<Array<{ id: string; name: string }>>('GET', '/work-activities')).body.find((a) => a.name === 'Maintenance')!.id;
    });

    it('is recorded once when the same day is sent twice at the same moment', async () => {
      const both = await Promise.all([tk<{ id: string } & Failure>('POST', '/timesheets', body()), tk<{ id: string } & Failure>('POST', '/timesheets', body())]);
      expect(statuses(both), JSON.stringify(both.map((b) => b.body))).toEqual([201, 409]);
      const rows = await prisma.timesheet.findMany({ where: { recipientId: person, workDate: new Date(`${DAY}T00:00:00Z`) } });
      expect(rows).toHaveLength(1);
    });

    it('is approved once when two approvers approve it at the same moment', async () => {
      const day = await prisma.timesheet.findFirstOrThrow({ where: { recipientId: person, workDate: new Date(`${DAY}T00:00:00Z`) } });
      expect((await tk('POST', `/timesheets/${day.id}/submit`)).status).toBe(200);
      expect((await hr('PUT', `/clock-times/${DAY}`, { people: [{ recipientId: person, clockIn: '07:00', clockOut: '16:00' }] })).status).toBe(200);
      const both = await Promise.all([wm<Failure>('POST', `/timesheets/${day.id}/approve`), director<Failure>('POST', `/timesheets/${day.id}/approve`)]);
      expect(statuses(both), JSON.stringify(both.map((b) => b.body))).toEqual([200, 409]);
      const events = await prisma.timesheetEvent.findMany({ where: { timesheetId: day.id, kind: 'APPROVED' } });
      expect(events).toHaveLength(1);
      const after = await prisma.timesheet.findUniqueOrThrow({ where: { id: day.id }, include: { entries: true } });
      expect(after.status).toBe('APPROVED');
      // Priced once: the one entry recorded, not two.
      expect(after.entries).toHaveLength(1);
    });
  });

  describe('project material (issue requests, ADR-043)', () => {
    let storeman: Api;
    let manager: Api;
    let director: Api;
    let job: string;
    let rack: string;
    let plate: string;
    let welder: string;
    const ask = (quantity: number) => storeman<{ requestId: string } & Failure>('POST', '/issue-requests', { recipientId: welder, projectNumber: job, lines: [{ materialId: plate, locationId: rack, quantity }] });
    const held = async () => {
      const { ledger, balance } = await ledgerAndBalance(plate, rack, job);
      expect(balance).toBe(ledger);
      return ledger;
    };

    beforeAll(async () => {
      storeman = (await as('STORE_CONTROLLER')).api;
      manager = await workshopManager(server.port, admin, run);
      director = (await as('DIRECTOR')).api;
      job = `IT-RACE-${run}`;
      expect((await admin('POST', '/projects', { projectNumber: job, name: `Race job ${run}`, status: 'ACTIVE' })).status).toBe(201);
      rack = (await admin<{ id: string }>('POST', '/locations', { name: `IT race rack ${run}`, type: 'RACK' })).body.id;
      plate = (await admin<{ id: string }>('POST', '/materials', { sku: `IT-RACE-PL-${run}`, name: `Race plate ${run}`, category: 'PROJECT_MATERIAL', unitOfMeasure: 'each', unitCost: 100 })).body.id;
      welder = (await admin<{ id: string }>('POST', '/recipients', { name: `IT race welder ${run}`, type: 'WORKER' })).body.id;
      expect((await admin('POST', '/inventory-adjustments', { materialId: plate, locationId: rack, quantity: 10, reasonCode: 'FOUND', reasonNote: 'Opening stock', heldForProject: job })).status).toBe(201);
    });

    it('issues once when the Workshop Manager and the Director approve the same request at once', async () => {
      const asked = await ask(4);
      expect(asked.status).toBe(202);
      const both = await overlapping([() => manager<Failure>('POST', `/issue-requests/${asked.body.requestId}/approve`, {}), () => director<Failure>('POST', `/issue-requests/${asked.body.requestId}/approve`, {})]);
      expect(statuses(both), JSON.stringify(both.map((b) => b.body))).toEqual([201, 409]);
      expect(await held()).toBe('6');
      const request = await prisma.issueRequest.findUniqueOrThrow({ where: { id: asked.body.requestId } });
      const issues = await prisma.inventoryTransaction.count({ where: { type: 'ISSUE', materialId: plate, issueId: request.issueId! } });
      expect(issues).toBe(1);
      expect(await prisma.receiptConfirmation.count({ where: { slipId: request.issueId! } })).toBe(1);
    });

    it('accepts only one of two requests asked at once for more than is held between them', async () => {
      // 6 held. Asking reserves: what is already waiting counts against what is held.
      const both = await Promise.all([ask(4), ask(4)]);
      expect(statuses(both), JSON.stringify(both.map((b) => b.body))).toEqual([202, 422]);
      const waiting = await prisma.issueRequest.count({ where: { projectNumber: job, status: 'PENDING' } });
      expect(waiting).toBe(1);
      const accepted = both.find((b) => b.status === 202)!;
      expect((await storeman('POST', `/issue-requests/${accepted.body.requestId}/cancel`, { reason: 'Race test' })).status).toBe(200);
    });

    it('never takes the held stock below zero when stock falls after asking and both are approved at once', async () => {
      // 6 held; two requests of 3 fit. Then 2 are lost, so only one can still be issued.
      const [a, b] = [await ask(3), await ask(3)];
      expect([a.status, b.status]).toEqual([202, 202]);
      const lost = await admin<Failure & { status: string }>('POST', '/inventory-adjustments', { materialId: plate, locationId: rack, quantity: -2, reasonCode: 'LOSS', reasonNote: 'Dropped in the yard', heldForProject: job });
      expect(lost.status, JSON.stringify(lost.body)).toBe(201);
      expect(await held()).toBe('4');
      const both = await overlapping([() => manager<Failure>('POST', `/issue-requests/${a.body.requestId}/approve`, {}), () => director<Failure>('POST', `/issue-requests/${b.body.requestId}/approve`, {})]);
      expect(statuses(both), JSON.stringify(both.map((r) => r.body))).toEqual([201, 422]);
      expect(both.find((r) => r.status === 422)!.body.error.code).toBe('INSUFFICIENT_BALANCE');
      expect(await held()).toBe('1');
    });
  });

  describe('a write-off waiting for approval', () => {
    let storeman: Api;
    let colleague: Api;
    let materialId: string;
    let locationId: string;
    let approvalWas: unknown;
    let limitWas: unknown;
    const setting = (key: string, value: unknown) => prisma.setting.update({ where: { key }, data: { value: value as never } });
    const onHand = async () => {
      const { ledger, balance } = await ledgerAndBalance(materialId, locationId);
      expect(balance).toBe(ledger);
      return ledger;
    };

    beforeAll(async () => {
      storeman = (await as('STORE_CONTROLLER')).api;
      colleague = (await as('STORE_CONTROLLER')).api;
      locationId = (await admin<{ id: string }>('POST', '/locations', { name: `IT race store ${run}`, type: 'STOREROOM' })).body.id;
      materialId = (await admin<{ id: string }>('POST', '/materials', { sku: `IT-RACE-WO-${run}`, name: `Race cable ${run}`, category: 'CONSUMABLES', unitOfMeasure: 'm', unitCost: 250 })).body.id;
      expect((await admin('POST', '/inventory-adjustments', { materialId, locationId, quantity: 20, reasonCode: 'COUNT_VARIANCE', reasonNote: 'Opening count' })).status).toBe(201);
      approvalWas = (await prisma.setting.findUniqueOrThrow({ where: { key: 'inventory.requireWriteOffApproval' } })).value;
      limitWas = (await prisma.setting.findUniqueOrThrow({ where: { key: 'inventory.writeOffApprovalAbove' } })).value;
      await setting('inventory.requireWriteOffApproval', true);
      await setting('inventory.writeOffApprovalAbove', 1000);
    });
    afterAll(async () => {
      await setting('inventory.requireWriteOffApproval', approvalWas);
      await setting('inventory.writeOffApprovalAbove', limitWas);
    });

    it('posts once when two people approve it at the same moment', async () => {
      const asked = await storeman<{ requestId: string; status: string }>('POST', '/inventory-adjustments', { materialId, locationId, quantity: -8, reasonCode: 'LOSS', reasonNote: 'Missing after the weekend' });
      expect([asked.status, asked.body.status]).toEqual([202, 'PENDING_APPROVAL']);
      const both = await overlapping([() => admin<Failure>('POST', `/adjustment-requests/${asked.body.requestId}/approve`), () => colleague<Failure>('POST', `/adjustment-requests/${asked.body.requestId}/approve`)]);
      expect(statuses(both), JSON.stringify(both.map((b) => b.body))).toEqual([201, 409]);
      expect(await onHand()).toBe('12');
      const events = await prisma.adjustmentRequestEvent.findMany({ where: { requestId: asked.body.requestId, kind: 'APPROVED' } });
      expect(events).toHaveLength(1);
    });

    it('posts once when the same approval is sent twice at once with one idempotency key', async () => {
      const asked = await storeman<{ requestId: string; status: string }>('POST', '/inventory-adjustments', { materialId, locationId, quantity: -6, reasonCode: 'LOSS', reasonNote: 'Cut short twice' });
      expect(asked.status).toBe(202);
      const key = randomUUID();
      const both = await overlapping([0, 1].map(() => () => admin<Failure>('POST', `/adjustment-requests/${asked.body.requestId}/approve`, undefined, { 'Idempotency-Key': key })));
      for (const r of both) expect(r.status, JSON.stringify(r.body)).toBeLessThan(500);
      expect(both.some((r) => r.status === 201)).toBe(true);
      expect(await onHand()).toBe('6');
      expect(await prisma.adjustmentRequestEvent.count({ where: { requestId: asked.body.requestId, kind: 'APPROVED' } })).toBe(1);
    });
  });

  // Someone always holds Admin, and once two do, two stay (ADR-036). Each
  // change takes the `afrinov:admins` lock before counting, so two changes at
  // once can't both see the other Admin still there (QA-04).
  describe('the Admin floor (ADR-036)', () => {
    const activeAdmins = () => prisma.user.count({ where: { active: true, roles: { some: { role: { name: 'ADMIN' } } } } });
    let bootId: string;
    /** Admins other suites left active, retired for the race and put back after. */
    const retired: string[] = [];
    const madeHere = new Set<string>();

    beforeAll(async () => {
      bootId = (await admin<{ id: string }>('GET', '/auth/me')).body.id;
    });
    afterAll(async () => {
      for (const id of retired) expect((await admin('PATCH', `/users/${id}`, { active: true })).status).toBe(200);
    });

    /** Exactly three active Admins: the bootstrap one and two made now. */
    async function threeAdmins() {
      const a = await as('ADMIN');
      const b = await as('ADMIN');
      madeHere.add(a.id).add(b.id);
      const others = await prisma.user.findMany({
        where: { active: true, id: { notIn: [bootId, a.id, b.id] }, roles: { some: { role: { name: 'ADMIN' } } } }, select: { id: true },
      });
      // Each leaves three or more, so the floor allows it.
      for (const { id } of others) {
        expect((await admin('PATCH', `/users/${id}`, { active: false })).status).toBe(200);
        if (!madeHere.has(id)) retired.push(id);
      }
      expect(await activeAdmins()).toBe(3);
      return { a, b };
    }

    it('two Admins removing each other at once leave two Admins, never one', async () => {
      for (let round = 0; round < 5; round++) {
        const { a, b } = await threeAdmins();
        const both = await Promise.all([
          a.api<Failure>('PATCH', `/users/${b.id}`, { active: false }),
          b.api<Failure>('PATCH', `/users/${a.id}`, { active: false }),
        ]);
        expect(both.filter((r) => r.status === 200), `round ${round}`).toHaveLength(1);
        const refused = both.find((r) => r.status !== 200)!;
        // Refused by the floor, or, if the other's change landed first, because its sender is no longer active.
        expect([401, 409], `round ${round}`).toContain(refused.status);
        if (refused.status === 409) {
          expect(refused.body.error.code).toBe('INVALID_STATE');
          expect(refused.body.error.message).toMatch(/one active Admin/);
        }
        expect(await activeAdmins(), `round ${round}`).toBe(2);
        expect(await prisma.user.count({ where: { id: { in: [a.id, b.id] }, active: true } })).toBe(1);
      }
    }, 120_000);

    it("one Admin's deactivation and another's role removal at once leave two Admins", async () => {
      for (let round = 0; round < 3; round++) {
        const { a, b } = await threeAdmins();
        const both = await Promise.all([
          admin<Failure>('PATCH', `/users/${a.id}`, { active: false }),
          admin<Failure>('PATCH', `/users/${b.id}`, { roleNames: ['VIEWER'] }),
        ]);
        expect(statuses(both), `round ${round}`).toEqual([200, 409]);
        expect(both.find((r) => r.status === 409)!.body.error.message).toMatch(/one active Admin/);
        expect(await activeAdmins(), `round ${round}`).toBe(2);
      }
    }, 120_000);
  });
});
