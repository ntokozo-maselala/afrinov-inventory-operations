// Real-HTTP + real-database tests for who sees whom (ADR-074, C-5): every role
// against each route that shows other people's work, whose rows Who is busy
// returns, the names on a schedule's crews, what a Supervisor can't do, and
// the rollback of migration 108.
//
// Run with: npm run test:integration
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { RolePermissions } from '../src/shared/permissions.js';
import { ADMIN_EMAIL, client, clientPerson, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';

class LookedOnly extends Error {}
type Api = ReturnType<typeof client>;
interface Figures { plannedMinutes: number; workedMinutes: number; varianceMinutes: number | null; unallocatedMinutes: number; provisional: boolean; overtimeMinutes?: number; noClockOut?: boolean }
interface Workload {
  scope: 'all' | 'own'; by: string; nextPage: number | null; totals: Figures & { people: number };
  people: Array<{ recipient: { id: string; name: string }; totals: Figures; periods: Array<Figures & { from: string; to: string; status: string | null }> }>;
}
interface CrewStep { crewCount: number; plannedHours: string; crew: Array<{ recipientId: string; name: string }>; dayOffWork: Array<{ name: string }> }

// Tuesday 12 and Thursday 21 May 2026, a week apart.
const TUE = '2026-05-12';
const THU = '2026-05-21';
const at = (day: string) => new Date(`${day}T00:00:00Z`);
/** See everyone, and their timesheets. */
const EVERYONE = ['ADMIN', 'WORKSHOP_MANAGER', 'DIRECTOR', 'CEO', 'TIMEKEEPER', 'SUPERVISOR'];
/** See everyone, without their clock times or timesheets (ADR-093). */
const WORKLOAD_ONLY = ['PROJECT_MANAGER'];
const ROLES = Object.keys(RolePermissions).filter((r) => r !== 'CLIENT');

describe('Who sees whom over real HTTP', () => {
  const run = runId();
  const projectNumber = `AFRI-${parseInt(run, 16)}`;
  let server: TestServer;
  let admin: Api;
  let pm: { api: Api; id: string };
  let me: { api: Api; id: string };
  let storekeeper: Api;
  let colleague: { id: string; name: string };
  let scheduleId: string;
  let stepId: string;
  let n = 0;

  async function user(...roleNames: string[]): Promise<{ api: Api; id: string; token: string }> {
    const [email, password] = [`it-wsw-${++n}-${run}@example.test`, `It-${run}-wsw-${n}`];
    const made = await admin<{ id: string }>('POST', '/users', { email, name: `Person ${n} ${run}`, password, roleNames, mustChangePassword: false });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const token = await login(server.port, email, password);
    return { api: client(server.port, token), id: made.body.id, token };
  }
  async function person(name: string, userId?: string) {
    const rate = await prisma.labourRate.findFirstOrThrow({ where: { active: true } });
    return prisma.recipient.create({ data: { name: `${name} ${run}`, type: 'WORKER', labourRateId: rate.id, ...(userId ? { userId } : {}) } });
  }
  /** A card for a day, with `planned` hours on the step and, once sent, `worked`. */
  const card = (recipientId: string, day: string, planned: number, worked: number | null) => prisma.jobCard.create({
    data: {
      recipientId, workDate: at(day), dayMinutes: 480, status: worked === null ? 'OPEN' : 'SUBMITTED', dueAt: new Date(Date.now() + 3_600_000),
      lines: { create: [{ position: 1, stepId, plannedMinutes: planned * 60, workedMinutes: worked === null ? null : worked * 60, ...(worked === null ? {} : { outcome: 'FINISHED' as const }) }] },
    },
  });
  const clocked = (recipientId: string, day: string, out: string) =>
    prisma.clockTime.create({ data: { recipientId, workDate: at(day), clockIn: new Date(`${day}T05:00:00Z`), clockOut: new Date(`${day}T${out}:00Z`), loadedById: pm.id } });
  const busy = async (api: Api, more = '', from = TUE, to = TUE) => {
    const res = await api<Workload>('GET', `/job-cards/workload?from=${from}&to=${to}${more}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body;
  };
  const ours = (w: Workload) => w.people.filter((p) => p.recipient.name.endsWith(run)).map((p) => p.recipient.id);

  beforeAll(async () => {
    server = await startServer({ procurementEnabled: true });
    admin = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    pm = await user('VIEWER');
    const worker = await user('VIEWER');
    storekeeper = (await user('STORE_CONTROLLER')).api;
    const mine = await person('Me', worker.id);
    me = { api: worker.api, id: mine.id };
    colleague = await person('Colleague');
    expect((await admin('POST', '/projects', { projectNumber, name: `Who sees whom ${run}`, client: 'A client', status: 'ACTIVE' })).status).toBe(201);
    // Named before ADR-093, without the Project Manager role: what managing an open project gives, apart from any role.
    await prisma.project.update({ where: { projectNumber }, data: { managerId: pm.id } });
    const made = (await pm.api<{ id: string }>('POST', `/projects/${projectNumber}/schedules`, { name: 'Main' })).body;
    scheduleId = made.id;
    const s = (await pm.api<{ steps: Array<{ id: string }> }>('POST', `/project-schedules/${scheduleId}/steps`, { name: 'Cut', baselineStart: TUE, baselineEnd: THU })).body;
    stepId = s.steps[0]!.id;
    expect((await pm.api('PUT', `/project-steps/${stepId}/crew`, { crew: [{ recipientId: me.id, plannedHours: 7 }, { recipientId: colleague.id, plannedHours: 13 }] })).status).toBe(200);
    expect((await pm.api('PATCH', `/project-schedules/${scheduleId}`, { status: 'ACTIVE' })).status).toBe(200);
    for (const id of [me.id, colleague.id]) await prisma.dayOffWork.create({ data: { stepId, recipientId: id, workDate: at('2026-05-16'), minutes: 120, setById: pm.id } });
    await card(me.id, TUE, 6, null);
    await card(colleague.id, TUE, 6, 8);
    await card(colleague.id, THU, 4, 3);
    // 07:00 to 18:00: 10 hours at work, the last of them overtime.
    await clocked(colleague.id, TUE, '16:00');
  });
  afterAll(async () => { await server?.close(); });

  it.each(ROLES)('%s sees everyone, the timesheets, or only themselves', async (role) => {
    const { api, token } = await user(role);
    const everyone = EVERYONE.includes(role) || WORKLOAD_ONLY.includes(role);
    const time = EVERYONE.includes(role) || role === 'HR';
    const status = async (path: string) => {
      const res = await fetch(`http://127.0.0.1:${server.port}/api/v1${path}`, { headers: { Authorization: `Bearer ${token}` } });
      // Read to the end: an answer left unread holds its connection, and the server can't close.
      await res.arrayBuffer();
      return res.status;
    };

    const w = await busy(api, `&recipientId=${colleague.id}`);
    expect([w.scope, ours(w)]).toEqual(everyone ? ['all', [colleague.id]] : ['own', []]);
    if (everyone && time) expect(w.people[0]!.totals).toMatchObject({ overtimeMinutes: expect.any(Number), noClockOut: false });
    if (!time) expect(JSON.stringify(w)).not.toMatch(/overtimeMinutes|noClockOut/);
    expect((await api<{ seesWorkload: boolean }>('GET', '/job-cards/mine')).body.seesWorkload).toBe(everyone);
    for (const path of [`/job-cards/day/${TUE}`, `/job-cards/day/${TUE}/print`, '/job-cards/waiting']) expect(await status(path), path).toBe(everyone && time ? 200 : 403);
    for (const path of [`/job-cards/timesheets?from=${TUE}&to=${TUE}`, `/job-cards/timesheets/export?from=${TUE}&to=${TUE}`, `/timesheets/day/${TUE}`, `/clock-times/${TUE}`]) expect(await status(path), path).toBe(time ? 200 : 403);
    expect((await api<{ steps: CrewStep[] }>('GET', `/project-schedules/${scheduleId}`)).body.steps[0]!.crew).toHaveLength(everyone ? 2 : 0);
  });

  it("refuses a client's person everything", async () => {
    const { api } = await clientPerson(server.port, admin, `wsw-${run}`, [projectNumber]);
    for (const path of [`/job-cards/workload?from=${TUE}&to=${TUE}`, '/job-cards/mine', `/job-cards/day/${TUE}`, '/job-cards/waiting', `/job-cards/timesheets?from=${TUE}&to=${TUE}`, `/project-schedules/${scheduleId}`]) {
      expect((await api('GET', path)).status, path).toBe(403);
    }
  });

  it('gives a worker their own rows, whoever they ask for', async () => {
    for (const more of ['', `&recipientId=${colleague.id}`, `&recipientId=${me.id}`]) {
      const w = await busy(me.api, more);
      expect([w.scope, w.people.map((p) => p.recipient.id), w.totals.people]).toEqual(['own', [me.id], 1]);
      expect(w.totals).toMatchObject({ plannedMinutes: 360, workedMinutes: 0, varianceMinutes: null, unallocatedMinutes: 120, provisional: true });
      expect(JSON.stringify(w)).not.toMatch(/overtimeMinutes|noClockOut|Colleague/);
    }
  });

  it('shows whoever manages an open project who is busy, without clock times, until the last one closes', async () => {
    const w = await busy(pm.api, `&recipientId=${colleague.id}`);
    expect([w.scope, ours(w)]).toEqual(['all', [colleague.id]]);
    expect(w.totals).toMatchObject({ workedMinutes: 480, unallocatedMinutes: 120, varianceMinutes: 120, provisional: false });
    expect(JSON.stringify(w)).not.toMatch(/overtimeMinutes|noClockOut/);
    expect((await pm.api<{ seesWorkload: boolean }>('GET', '/job-cards/mine')).body.seesWorkload).toBe(true);
    for (const path of [`/job-cards/day/${TUE}`, '/job-cards/waiting', `/job-cards/timesheets?from=${TUE}&to=${TUE}`]) expect((await pm.api('GET', path)).status, path).toBe(403);
    try {
      await prisma.project.update({ where: { projectNumber }, data: { status: 'COMPLETED', active: false } });
      const after = await busy(pm.api, `&recipientId=${colleague.id}`);
      expect([after.scope, after.people]).toEqual(['own', []]);
      // It is still their project: its crews keep their names.
      expect((await pm.api<{ steps: CrewStep[] }>('GET', `/project-schedules/${scheduleId}`)).body.steps[0]!.crew).toHaveLength(2);
    } finally {
      await prisma.project.update({ where: { projectNumber }, data: { status: 'ACTIVE', active: true } });
    }
  });

  it('names a crew only to those who see who is busy, plan the project, or are on it', async () => {
    const read = async (api: Api) => {
      const one = (await api<{ steps: CrewStep[] }>('GET', `/project-schedules/${scheduleId}`)).body.steps[0]!;
      const listed = (await api<{ schedules: Array<{ steps: CrewStep[] }> }>('GET', `/projects/${projectNumber}/schedules`)).body.schedules[0]!.steps[0]!;
      const control = (await api<{ steps: Array<{ crewCount: number; planned: string; crew: Array<{ recipientId: string }> }> }>('GET', `/projects/${projectNumber}/control`)).body.steps[0]!;
      expect(listed).toEqual(one);
      // Everyone has how many people, and their hours together.
      expect([one.crewCount, one.plannedHours, control.crewCount, control.planned]).toEqual([2, '20.00', 2, '20.00']);
      expect(control.crew.map((c) => c.recipientId)).toEqual(one.crew.map((c) => c.recipientId));
      expect(one.dayOffWork).toHaveLength(one.crew.length);
      return { ids: one.crew.map((c) => c.recipientId).sort(), text: JSON.stringify([one, control]) };
    };
    const both = [me.id, colleague.id].sort();
    expect((await read(pm.api)).ids).toEqual(both);
    expect((await read((await user('SUPERVISOR')).api)).ids).toEqual(both);
    const store = await read(storekeeper);
    expect(store.ids).toEqual([]);
    for (const hidden of [colleague.name, colleague.id, '13.00']) expect(store.text).not.toContain(hidden);
    const own = await read(me.api);
    expect(own.ids).toEqual([me.id]);
    expect(own.text).not.toContain(colleague.name);
  });

  it('keeps the names out of the audit log as well', async () => {
    const actions = async (api: Api) => (await api<Array<{ action: string }>>('GET', `/audit?entityType=ProjectSchedule&entityId=${scheduleId}`)).body.map((e) => e.action);
    expect(await actions(admin)).toContain('STEP_CREW');
    const seen = await actions(storekeeper);
    expect(seen).toContain('STEP_ADD');
    expect(seen).not.toContain('STEP_CREW');
    expect(JSON.stringify((await storekeeper('GET', '/audit?limit=500')).body)).not.toMatch(new RegExp(`${colleague.id}.*plannedHours|"JobCard"|"Timesheet"`));
  });

  it('a Supervisor gives out, records, approves and loads nothing', async () => {
    const { api } = await user('SUPERVISOR');
    const sent = await prisma.jobCard.findFirstOrThrow({ where: { recipientId: colleague.id, workDate: at(TUE) } });
    const tries: Array<[string, string, object]> = [
      ['POST', `/job-cards/${sent.id}/approve`, {}],
      ['POST', `/job-cards/${sent.id}/return`, { reason: 'x' }],
      ['POST', `/job-cards/${sent.id}/reopen`, { reason: 'x' }],
      ['PUT', `/job-cards/${sent.id}`, { send: true, lines: [] }],
      ['PUT', `/project-steps/${stepId}/crew`, { crew: [] }],
      ['PUT', `/project-steps/${stepId}/day-off-work`, { workDate: '2026-05-16', people: [] }],
      ['POST', '/timesheets', { recipientId: colleague.id, workDate: TUE, clockIn: `${TUE}T07:00`, clockOut: `${TUE}T16:00`, entries: [] }],
      ['PUT', `/clock-times/${TUE}`, { people: [] }],
      ['PUT', '/absences', { recipientId: colleague.id, kind: 'SICK', from: TUE, to: TUE }],
    ];
    for (const [method, path, body] of tries) expect((await api(method as 'PUT', path, body)).status, `${method} ${path}`).toBe(403);
    expect((await prisma.jobCard.findUniqueOrThrow({ where: { id: sent.id } })).status).toBe('SUBMITTED');
  });

  it('nobody approves their own day by holding the Supervisor role as well (I-7)', async () => {
    const both = await user('SUPERVISOR', 'WORKSHOP_MANAGER');
    const them = await person('Both', both.id);
    const c = await card(them.id, TUE, 8, null);
    await clocked(them.id, TUE, '14:00');
    const line = await prisma.jobCardLine.findFirstOrThrow({ where: { cardId: c.id } });
    const sent = await both.api<{ status: string }>('PUT', `/job-cards/${c.id}`, { send: true, lines: [{ id: line.id, workedHours: 8, outcome: 'FINISHED', leftHours: null, reason: null }] });
    expect(sent.body.status, JSON.stringify(sent.body)).toBe('SUBMITTED');
    expect((await both.api('POST', `/job-cards/${c.id}/approve`)).status).toBe(403);
    expect((await (await user('WORKSHOP_MANAGER')).api('POST', `/job-cards/${c.id}/approve`)).status).toBe(200);
  });

  it('adds days up by day, week or month, and refuses too long a range', async () => {
    const of = (from: string, to: string) => busy(admin, `&recipientId=${colleague.id}`, from, to);
    const days = await of('2026-05-11', '2026-05-24');
    expect([days.by, days.people[0]!.periods.map((p) => [p.from, p.to, p.status, p.workedMinutes])]).toEqual(['day', [[TUE, TUE, 'SUBMITTED', 480], [THU, THU, 'SUBMITTED', 180]]]);
    const weeks = await of('2026-05-12', '2026-06-30');
    expect([weeks.by, weeks.people[0]!.periods.map((p) => [p.from, p.to, p.status])]).toEqual(['week', [[TUE, '2026-05-17', null], ['2026-05-18', '2026-05-24', null]]]);
    const months = await of('2026-02-15', '2026-08-01');
    expect([months.by, months.people[0]!.periods.map((p) => [p.from, p.to])]).toEqual(['month', [['2026-05-01', '2026-05-31']]]);
    // However it is cut, it comes to the same; Thursday has no clock times yet.
    for (const w of [days, weeks, months]) {
      expect(w.people[0]!.totals).toEqual(days.people[0]!.totals);
      expect(w.totals).toMatchObject({ people: 1, plannedMinutes: 600, workedMinutes: 660, varianceMinutes: 60, unallocatedMinutes: 420, settledUnallocatedMinutes: 120, provisionalPeople: 1, provisional: true });
    }
    for (const q of ['from=2026-01-01&to=2026-07-04', 'from=2026-05-12&to=2026-05-11', 'from=2026-05-12', `from=${TUE}&to=${TUE}&recipientId=x`, `from=${TUE}&to=${TUE}&page=0`]) {
      expect((await admin('GET', `/job-cards/workload?${q}`)).status, q).toBe(400);
    }
  });

  it('gives 50 people a page, with the totals of them all', async () => {
    const day = '2025-01-06';
    const people = Array.from({ length: 51 }, (_, i) => ({ id: crypto.randomUUID(), name: `Page ${String(i).padStart(2, '0')} ${run}`, type: 'WORKER' as const }));
    const ids = people.map((p) => p.id);
    await prisma.recipient.createMany({ data: people });
    try {
      await prisma.jobCard.createMany({ data: ids.map((recipientId) => ({ recipientId, workDate: at(day), dayMinutes: 480, status: 'CLOSED' as const, dueAt: at(day) })) });
      const [first, second] = [await busy(admin, '', day, day), await busy(admin, '&page=2', day, day)];
      expect([first.people.length, first.nextPage, second.people.length, second.nextPage]).toEqual([50, 2, 1, null]);
      expect([...first.people, ...second.people].map((p) => p.recipient.id)).toEqual(ids);
      for (const w of [first, second]) expect(w.totals).toMatchObject({ people: 51, unallocatedMinutes: 51 * 480 });
    } finally {
      await prisma.jobCard.deleteMany({ where: { recipientId: { in: ids } } });
      await prisma.recipient.deleteMany({ where: { id: { in: ids } } });
    }
  });

  it('migration 108 rolls back and goes on again, leaving the cards', async () => {
    const cards = await prisma.jobCard.count();
    const sql = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8').replace(/--.*$/gm, '').split(/;\s*$/m).filter((s) => s.trim());
    await expect(prisma.$transaction(async (tx) => {
      const held = () => tx.rolePermission.findMany({ where: { OR: [{ permission: { code: 'view:workload' } }, { role: { name: 'SUPERVISOR' } }] }, select: { role: { select: { name: true } }, permission: { select: { code: true } } } });
      const before = (await held()).map((x) => `${x.role.name} ${x.permission.code}`).sort();
      for (let twice = 0; twice < 2; twice++) for (const s of sql('prisma/rollbacks/20260101000108_view_workload.sql')) await tx.$executeRawUnsafe(s);
      expect([await held(), await tx.role.count({ where: { name: 'SUPERVISOR' } }), await tx.jobCard.count()]).toEqual([[], 0, cards]);
      for (let twice = 0; twice < 2; twice++) for (const s of sql('prisma/migrations/20260101000108_view_workload/migration.sql')) await tx.$executeRawUnsafe(s);
      // The Project Manager's comes back with its own migration, run again after 108 as AGENTS.md says.
      for (const s of sql('prisma/migrations/20260101000125_project_manager_permissions/migration.sql')) await tx.$executeRawUnsafe(s);
      expect((await held()).map((x) => `${x.role.name} ${x.permission.code}`).sort()).toEqual(before);
      expect(before).toEqual([...EVERYONE, ...WORKLOAD_ONLY].map((r) => `${r} view:workload`).concat('SUPERVISOR view:time').sort());
      throw new LookedOnly();
    }, { timeout: 30_000 })).rejects.toBeInstanceOf(LookedOnly);
  });
});
