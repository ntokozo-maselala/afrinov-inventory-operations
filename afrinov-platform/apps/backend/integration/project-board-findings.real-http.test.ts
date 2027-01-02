// Real-HTTP + real-database tests for the Project board's fixes (Feature 24):
// a job whose step has run past its day is behind (F24-1), a completed or
// cancelled project's jobs leave the board and My steps (F24-2), and each row
// carries its project's status so a job on hold says so (F24-3).
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ADMIN_EMAIL, client, login, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';

interface BoardRow {
  scheduleId: string; projectNumber: string; projectStatus: string;
  totals: { daysLate: number | null };
  behind: { step: { name: string }; end: string; days: number } | null;
}
interface Schedule { id: string; steps: Array<{ id: string; name: string }> }

describe('Project board findings over real HTTP', () => {
  const run = runId();
  const held = `BRD-${parseInt(run, 16)}`;
  const cancelled = `BRD-${parseInt(run, 16) + 1}`;
  let server: TestServer;
  let admin: ReturnType<typeof client>;
  let worker: ReturnType<typeof client>;
  let workerId: string;
  const ids: Record<string, string> = {};

  async function schedule(projectNumber: string): Promise<Schedule> {
    const made = await admin<Schedule>('POST', `/projects/${projectNumber}/schedules`, { name: 'Main' });
    expect(made.status).toBe(201);
    let s = made.body;
    // Two Monday-to-Friday weeks in March 2026, long past: the second step is never finished.
    for (const [name, start, end] of [['Strip', '2026-03-02', '2026-03-06'], ['Fabricate', '2026-03-09', '2026-03-13']] as const) {
      const res = await admin<Schedule>('POST', `/project-schedules/${s.id}/steps`, { name, baselineStart: start, baselineEnd: end, assigneeId: workerId });
      expect(res.status).toBe(201);
      s = res.body;
    }
    expect((await admin('PATCH', `/project-schedules/${s.id}`, { status: 'ACTIVE' })).status).toBe(200);
    expect((await admin('PATCH', `/project-steps/${s.steps[0]!.id}`, { progress: 100, actualStart: '2026-03-02', actualEnd: '2026-03-06' })).status).toBe(200);
    return s;
  }

  beforeAll(async () => {
    server = await startServer();
    admin = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    const email = `it-board-${run}@example.test`;
    const password = `It-${run}-board`;
    const made = await admin<{ id: string }>('POST', '/users', { email, name: `Board worker ${run}`, password, roleNames: ['TECHNICIAN'], mustChangePassword: false });
    expect(made.status).toBe(201);
    workerId = made.body.id;
    worker = client(server.port, await login(server.port, email, password));
    for (const p of [held, cancelled]) {
      expect((await admin('POST', '/projects', { projectNumber: p, name: `Board job ${p}`, status: 'ACTIVE' })).status).toBe(201);
      ids[p] = (await schedule(p)).id;
    }
  });

  afterAll(async () => { await server?.close(); });

  const rowOf = async (projectNumber: string) =>
    (await worker<BoardRow[]>('GET', `/project-board?assigneeId=${workerId}`)).body.find((r) => r.projectNumber === projectNumber);

  it('marks a job behind when an unfinished step has run past its day, though its forecast was never moved (F24-1)', async () => {
    const row = await rowOf(held);
    expect(row).toBeDefined();
    expect(row!.totals.daysLate).toBe(0);
    expect(row!.behind).toMatchObject({ step: { name: 'Fabricate' }, end: '2026-03-13' });
    expect(row!.behind!.days).toBeGreaterThan(100);
    // My steps calls the same step late, by the same rule.
    const mine = await worker<Array<{ name: string; projectNumber: string; late: boolean }>>('GET', '/my-project-steps');
    expect(mine.body.find((s) => s.projectNumber === held && s.name === 'Fabricate')?.late).toBe(true);
  });

  it('gives the overview the hours planned on the crews, apart from the forecast (F24-6)', async () => {
    const overview = await admin<Array<{ projectNumber: string; hours: Record<string, string> }>>('GET', '/project-control/overview');
    expect(overview.body.find((o) => o.projectNumber === held)?.hours).toEqual({ allowed: '0.00', planned: '0.00', booked: '0.00', forecast: '0.00' });
  });

  it('says when the project is on hold (F24-3)', async () => {
    expect((await rowOf(held))!.projectStatus).toBe('ACTIVE');
    expect((await admin('PATCH', `/projects/${held}`, { status: 'ON_HOLD' })).status).toBe(200);
    expect((await rowOf(held))!.projectStatus).toBe('ON_HOLD');
  });

  it("takes a cancelled project's job off the board and My steps, though its schedule stays open (F24-2)", async () => {
    expect(await rowOf(cancelled)).toBeDefined();
    expect((await admin('PATCH', `/projects/${cancelled}`, { status: 'CANCELLED' })).status).toBe(200);
    expect(await rowOf(cancelled)).toBeUndefined();
    const mine = await worker<Array<{ projectNumber: string }>>('GET', '/my-project-steps');
    expect(mine.body.map((s) => s.projectNumber)).toContain(held);
    expect(mine.body.map((s) => s.projectNumber)).not.toContain(cancelled);
    // Its schedule is still open: cancelling a project doesn't close its schedules (ADR-032).
    const schedules = await admin<{ schedules: Array<{ id: string; status: string }> }>('GET', `/projects/${cancelled}/schedules`);
    expect(schedules.body.schedules.find((s) => s.id === ids[cancelled])?.status).toBe('ACTIVE');
    // Nor does the overview count it.
    const overview = await admin<Array<{ projectNumber: string }>>('GET', '/project-control/overview');
    expect(overview.body.map((o) => o.projectNumber)).not.toContain(cancelled);
  });
});
