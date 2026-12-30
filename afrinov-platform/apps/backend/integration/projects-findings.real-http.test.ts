// The Feature 23 findings on projects over real HTTP and a real database
// (F23-1 to F23-12): emptied fields clear, a duplicate number is named as the
// number, codes are unique in any capitals, a manager without manage:projects
// closes their own project and nothing more, a completed project isn't
// archived, reopening takes the close right and a reason, a manager is an
// active person, no manager email goes out, and an unknown status is refused.
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ADMIN_EMAIL, client, clientPerson, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';

type Api = ReturnType<typeof client>;
interface Project { projectNumber: string; name: string; code: string | null; client: string | null; notes: string | null; startDate: string | null; status: string; active: boolean; manager: Record<string, unknown> | null }
interface Failure { error: { code: string; message: string; details?: { field?: string } } }

describe('projects: Feature 23 findings over real HTTP', () => {
  const run = runId();
  const num = (n: number) => `IT-P23-${run}-${n}`;
  let server: TestServer;
  let admin: Api;
  let manager: Api;
  let managerId: string;
  let store: Api;
  let goneId: string;

  async function person(role: string, label: string): Promise<{ api: Api; id: string }> {
    const email = `it-p23-${label}-${run}@example.test`;
    const password = `It-${run}-${label}-1a`;
    const made = await admin<{ id: string }>('POST', '/users', { email, name: `IT ${label} ${run}`, password, roleNames: [role], mustChangePassword: false });
    expect(made.status).toBe(201);
    return { api: client(server.port, await login(server.port, email, password)), id: made.body.id };
  }

  beforeAll(async () => {
    server = await startServer();
    admin = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    ({ api: manager, id: managerId } = await person('PROCUREMENT_MANAGER', 'pm'));
    ({ api: store } = await person('STORE_CONTROLLER', 'store'));
    goneId = (await person('VIEWER', 'gone')).id;
    expect((await admin('PATCH', `/users/${goneId}`, { active: false })).status).toBe(200);
  });

  afterAll(async () => {
    await prisma.timesheet.deleteMany({ where: { recipient: { name: `IT P23 fitter ${run}` } } });
    await prisma.recipient.deleteMany({ where: { name: `IT P23 fitter ${run}` } });
    await prisma.labourRate.deleteMany({ where: { role: `IT P23 fitter ${run}` } });
    await prisma.projectSchedule.deleteMany({ where: { projectNumber: { startsWith: `IT-P23-${run}` } } });
    await prisma.auditLogEntry.deleteMany({ where: { entityType: 'Project', entityId: { startsWith: `IT-P23-${run}` } } });
    await prisma.project.deleteMany({ where: { projectNumber: { startsWith: `IT-P23-${run}` } } });
    await server?.close();
  });

  it('F23-1: clears an emptied field, and stores a blank code as none', async () => {
    const made = await admin<Project>('POST', '/projects', { projectNumber: num(1), name: 'Chute liner', code: `C${run}`, client: 'Sample Quarries', notes: 'Kept', startDate: '2027-01-11' });
    expect(made.status).toBe(201);
    const cleared = await admin<Project>('PATCH', `/projects/${num(1)}`, { client: null, code: null, notes: '  ', startDate: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body).toMatchObject({ client: null, code: null, notes: null, startDate: null, name: 'Chute liner' });
    const blank = await admin<Project>('POST', '/projects', { projectNumber: num(2), name: 'No code', code: '' });
    expect(blank.body.code).toBeNull();
  });

  it('F23-2, F23-7: names a duplicate number as the number, and a code clash in any capitals', async () => {
    const dup = await admin<Failure>('POST', '/projects', { projectNumber: ` ${num(1)} `, name: 'Again' });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toMatchObject({ message: `A project numbered ${num(1)} already exists.`, details: { field: 'projectNumber' } });
    expect((await admin('POST', '/projects', { projectNumber: num(3), name: 'Guards', code: `G${run}` })).status).toBe(201);
    const clash = await admin<Failure>('POST', '/projects', { projectNumber: num(4), name: 'Other', code: `g${run}`.toLowerCase() });
    expect(clash.status).toBe(409);
    expect(clash.body.error).toMatchObject({ details: { field: 'code' }, message: expect.stringContaining(num(3)) });
  });

  it('F23-8: refuses a name of spaces on edit', async () => {
    const res = await admin<Failure>('PATCH', `/projects/${num(3)}`, { name: '   ' });
    expect(res.status).toBe(400);
    expect(res.body.error.details).toMatchObject({ field: 'name' });
  });

  it('F23-6: a manager is an active person, never a client or someone unknown', async () => {
    for (const id of [goneId, '00000000-0000-4000-8000-000000000000']) {
      const res = await admin<Failure>('PATCH', `/projects/${num(3)}`, { managerId: id });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatchObject({ message: "Choose an active person as the project's manager.", details: { field: 'managerId' } });
    }
    const cp = await clientPerson(server.port, admin, `p23-${run}`, [num(1)]);
    expect((await admin('PATCH', `/projects/${num(3)}`, { managerId: cp.id })).status).toBe(400);
    expect((await admin('PATCH', `/projects/${num(3)}`, { managerId })).status).toBe(200);
  });

  it('F23-10: no manager email goes out', async () => {
    const one = await store<Project>('GET', `/projects/${num(3)}`);
    expect(one.body.manager).toEqual({ id: managerId, name: expect.any(String) });
    const list = await store<Project[]>('GET', '/projects');
    expect(JSON.stringify(list.body.filter((p) => p.projectNumber.startsWith(`IT-P23-${run}`)))).not.toMatch(/@/);
  });

  it('F23-3: its manager without manage:projects closes their own project, and changes nothing else', async () => {
    expect((await manager<Failure>('PATCH', `/projects/${num(3)}`, { name: 'Renamed' })).status).toBe(403);
    expect((await manager('PATCH', `/projects/${num(1)}`, { status: 'ON_HOLD' })).status).toBe(403);
    expect((await manager('GET', `/projects/${num(3)}/closing-check?to=CANCELLED`)).status).toBe(200);
    expect((await manager('GET', `/projects/${num(1)}/closing-check?to=CANCELLED`)).status).toBe(403);
    const held = await manager<Project>('PATCH', `/projects/${num(3)}`, { status: 'ON_HOLD' });
    expect(held.status).toBe(200);
    expect(held.body.status).toBe('ON_HOLD');
    const archived = await manager<Project>('DELETE', `/projects/${num(3)}`);
    expect(archived.status).toBe(200);
    expect(archived.body).toMatchObject({ status: 'CANCELLED', active: false });
  });

  // cubic, PR #280: a working day not yet decided stops its manager closing it too.
  it('F23-3: its manager closes it only once the time booked to it is approved', async () => {
    expect((await admin('POST', '/projects', { projectNumber: num(5), name: 'Booked time', status: 'ACTIVE', managerId })).status).toBe(201);
    const schedule = await prisma.projectSchedule.create({ data: { projectNumber: num(5), name: 'Plan', createdById: managerId } });
    const step = await prisma.projectStep.create({ data: { scheduleId: schedule.id, position: 1, name: 'Weld' } });
    const rate = await prisma.labourRate.create({ data: { role: `IT P23 fitter ${run}`, hourlyRate: '100.00' } });
    const fitter = await prisma.recipient.create({ data: { name: `IT P23 fitter ${run}`, type: 'WORKER', labourRateId: rate.id } });
    const day = await prisma.timesheet.create({ data: {
      recipientId: fitter.id, workDate: new Date('2026-11-23'), status: 'DRAFT', recordedById: managerId,
      clockIn: new Date('2026-11-23T05:00:00Z'), clockOut: new Date('2026-11-23T09:00:00Z'),
      entries: { create: [{ startsAt: new Date('2026-11-23T05:00:00Z'), endsAt: new Date('2026-11-23T09:00:00Z'), minutes: 240, stepId: step.id,
        ordinaryMinutes: 240, weekdayOvertimeMinutes: 0, saturdayMinutes: 0, sundayMinutes: 0, holidayMinutes: 0, labourRateId: rate.id, hourlyRate: '100.00', cost: '400.00' }] },
    } });
    for (const status of ['DRAFT', 'SUBMITTED', 'RETURNED'] as const) {
      await prisma.timesheet.update({ where: { id: day.id }, data: { status, returnReason: status === 'RETURNED' ? 'Times wrong' : null } });
      const check = await manager<{ blockers: Array<{ kind: string }> }>('GET', `/projects/${num(5)}/closing-check?to=CANCELLED`);
      expect(check.body.blockers.map((b) => b.kind)).toContain('APPROVAL');
      expect((await manager('PATCH', `/projects/${num(5)}`, { status: 'CANCELLED' })).status).toBe(409);
      expect((await manager('DELETE', `/projects/${num(5)}`)).status).toBe(409);
    }
    await prisma.timesheet.update({ where: { id: day.id }, data: { status: 'APPROVED' } });
    expect((await manager<{ blockers: unknown[] }>('GET', `/projects/${num(5)}/closing-check?to=CANCELLED`)).body.blockers).toEqual([]);
    expect((await manager<Project>('DELETE', `/projects/${num(5)}`)).body).toMatchObject({ status: 'CANCELLED' });
  });

  it('F23-5: reopening takes the close right and a reason, kept in the history', async () => {
    expect((await store('PATCH', `/projects/${num(3)}`, { status: 'ACTIVE', reason: 'More work' })).status).toBe(403);
    const noReason = await manager<Failure>('PATCH', `/projects/${num(3)}`, { status: 'ACTIVE' });
    expect(noReason.status).toBe(400);
    expect(noReason.body.error.details).toMatchObject({ field: 'reason' });
    const reopened = await manager<Project>('PATCH', `/projects/${num(3)}`, { status: 'ACTIVE', reason: 'Client added a phase' });
    expect(reopened.status).toBe(200);
    expect(reopened.body).toMatchObject({ status: 'ACTIVE', active: true });
    const entry = await prisma.auditLogEntry.findFirst({ where: { entityType: 'Project', entityId: num(3), action: 'REOPEN' } });
    expect(entry?.after).toMatchObject({ reason: 'Client added a phase' });
  });

  it('F23-4: a completed project is not archived', async () => {
    expect((await admin('PATCH', `/projects/${num(2)}`, { status: 'COMPLETED' })).status).toBe(200);
    const res = await admin<Failure>('DELETE', `/projects/${num(2)}`);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/is completed, so it isn't archived/);
    expect((await prisma.project.findUnique({ where: { projectNumber: num(2) } }))?.status).toBe('COMPLETED');
  });

  it('F23-12: an unknown status filter is refused', async () => {
    expect((await store('GET', '/projects?status=bogus')).status).toBe(400);
    expect((await store('GET', '/projects?status=COMPLETED')).status).toBe(200);
  });
});
