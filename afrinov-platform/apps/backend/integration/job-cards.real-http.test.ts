// Real-HTTP + real-database tests for job cards (ADR-073): steps that follow
// one another, the morning's cards from the plan, the timesheet beside them,
// HR's clock times, approval moving the plan, the cut-off, Who is busy, and the
// rollback of migration 101.
//
// The story is set in the past, on working days of its own, so nothing depends
// on the day it runs. A card's cut-off is put in the future where one is sent.
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { tickJobCards } from '../src/modules/project-control/job-card.job.js';
import { settleProgress } from '../src/modules/operations/schedule-plan.service.js';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';

const ROLLBACK = resolve(process.cwd(), 'prisma/rollbacks/20260101000101_job_cards.sql');
class LookedOnly extends Error {}
const statements = (file: string) => readFileSync(file, 'utf8').split(/;\s*$/m).map((s) => s.trim()).filter((s) => s.replace(/--.*$/gm, '').trim());

type Api = ReturnType<typeof client>;
interface ApiErrorBody { error: { code: string; message: string } }
interface Step { id: string; name: string; progress: number; phase: string | null; after: string[]; baselineStart: string; baselineEnd: string; forecastStart: string | null; forecastEnd: string | null; actualStart: string | null; actualEnd: string | null }
interface Schedule { id: string; steps: Step[] }
interface Card {
  id: string; status: string; workDate: string; recipient: { id: string }; plannedMinutes: number; plannedUnallocatedMinutes: number; atWorkMinutes: number; bookedMinutes: number; unallocatedMinutes: number;
  lines: Array<{ id: string; stepId: string; stepName: string; plannedMinutes: number; neededMinutes: number; workedBeforeMinutes: number; partDone: number | null }>; holdUp: string | null; canFill: boolean; canDecide: boolean;
}

// Monday 2 to Friday 6 February 2026.
const MON = '2026-02-02';
const TUE = '2026-02-03';
const WED = '2026-02-04';
const morning = (day: string) => new Date(`${day}T05:30:00Z`); // 07:30 in South Africa

describe('Job cards over real HTTP', () => {
  const run = runId();
  const projectNumber = `AFRI-${parseInt(run, 16)}`;
  let server: TestServer;
  let admin: Api;
  let wm: Api;
  let hr: Api;
  let timekeeper: Api;
  let sipho: { api: Api; id: string };
  let lerato: string;
  let schedule: Schedule;
  const step = (name: string) => schedule.steps.find((s) => s.name === name)!;

  async function user(label: string, role: string): Promise<{ api: Api; id: string }> {
    const email = `it-jc-${label}-${run}@example.test`;
    const password = `It-${run}-jc-${label}`;
    const made = await admin<{ id: string }>('POST', '/users', { email, name: `${label} ${run}`, password, roleNames: [role], mustChangePassword: false });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    return { api: client(server.port, await login(server.port, email, password)), id: made.body.id };
  }
  const reload = async () => { schedule = (await admin<Schedule>('GET', `/project-schedules/${schedule.id}`)).body; };
  const cardOf = async (recipientId: string, day: string) => {
    const res = await wm<{ cards: Card[] }>('GET', `/job-cards/day/${day}`);
    return res.body.cards.find((c) => c.recipient.id === recipientId)!;
  };
  /** Lets a card of the past still be sent. */
  const keepOpen = (id: string) => prisma.jobCard.update({ where: { id }, data: { status: 'OPEN', dueAt: new Date(Date.now() + 3_600_000) } });
  const fill = (api: Api, card: Card, lines: Array<[string, number | null, string | null, number?, string?]>, send = true) => api<Card & ApiErrorBody>('PUT', `/job-cards/${card.id}`, {
    send,
    lines: lines.map(([name, workedHours, outcome, leftHours, reason]) => ({ id: card.lines.find((l) => l.stepName === name)!.id, workedHours, outcome, leftHours: leftHours ?? null, reason: reason ?? null })),
  });
  const clock = (day: string, recipientId: string, clockIn: string | null, clockOut: string | null) =>
    hr<ApiErrorBody>('PUT', `/clock-times/${day}`, { people: [{ recipientId, clockIn, clockOut }] });

  beforeAll(async () => {
    server = await startServer({ procurementEnabled: true });
    admin = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    wm = (await user('workshop', 'WORKSHOP_MANAGER')).api;
    hr = (await user('hr', 'HR')).api;
    timekeeper = (await user('timekeeper', 'TIMEKEEPER')).api;
    const account = await user('sipho', 'VIEWER');
    const [rate] = (await wm<Array<{ id: string }>>('GET', '/labour-rates?active=true')).body;
    const person = async (name: string, userId?: string) => {
      const r = await admin<{ id: string }>('POST', '/recipients', { name: `${name} ${run}`, type: 'WORKER', labourRateId: rate!.id, ...(userId ? { userId } : {}) });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      return r.body.id;
    };
    sipho = { api: account.api, id: await person('Sipho', account.id) };
    lerato = await person('Lerato');
    expect((await admin('POST', '/projects', { projectNumber, name: `Job cards ${run}`, client: 'A client', status: 'ACTIVE' })).status).toBe(201);
    schedule = (await admin<Schedule>('POST', `/projects/${projectNumber}/schedules`, { name: 'Main' })).body;
  });

  afterAll(async () => {
    await prisma.setting.updateMany({ where: { key: 'projects.jobCardsFrom' }, data: { value: '' } });
    await server?.close();
  });

  describe('the plan', () => {
    it('dates each step after those before it, and refuses a circle', async () => {
      const add = async (name: string, extra: object) => {
        const res = await admin<Schedule>('POST', `/project-schedules/${schedule.id}/steps`, { name, ...extra });
        expect(res.status, JSON.stringify(res.body)).toBe(201);
        schedule = res.body;
      };
      await add('Cut', { phase: 'Make', baselineStart: MON, baselineEnd: MON });
      await add('Weld', { phase: 'Make', after: [step('Cut').id], baselineStart: MON, baselineEnd: TUE });
      await add('Deliver', { after: [step('Weld').id] });
      expect(step('Cut').phase).toBe('Make');
      expect([step('Weld').baselineStart, step('Weld').baselineEnd]).toEqual([TUE, WED]);
      expect(step('Deliver').baselineStart).toBe('2026-02-05');
      const circle = await admin<ApiErrorBody>('PATCH', `/project-steps/${step('Cut').id}`, { after: [step('Deliver').id] });
      expect(circle.status).toBe(400);
      expect(circle.body.error.message).toMatch(/circle/);
      // Cut moved a day later moves everything after it; then back.
      schedule = (await admin<Schedule>('PATCH', `/project-steps/${step('Cut').id}`, { baselineStart: TUE, baselineEnd: TUE })).body;
      expect(step('Deliver').baselineStart).toBe('2026-02-06');
      schedule = (await admin<Schedule>('PATCH', `/project-steps/${step('Cut').id}`, { baselineStart: MON, baselineEnd: MON })).body;
      expect(step('Deliver').baselineStart).toBe('2026-02-05');
    });

    it('takes people with hours a day', async () => {
      const crew = async (name: string, people: object[]) => expect((await admin('PUT', `/project-steps/${step(name).id}/crew`, { crew: people })).status).toBe(200);
      await crew('Cut', [{ recipientId: sipho.id, plannedHours: 4, hoursPerDay: 4 }, { recipientId: lerato, plannedHours: 10, hoursPerDay: 9 }]);
      await crew('Weld', [{ recipientId: sipho.id, plannedHours: 16, hoursPerDay: 8 }]);
      expect((await admin('PATCH', `/project-schedules/${schedule.id}`, { status: 'ACTIVE' })).status).toBe(200);
    });
  });

  describe('the cards', () => {
    it('are not issued until a start date is set, and never twice', async () => {
      await tickJobCards(morning(MON));
      expect(await prisma.jobCard.count({ where: { recipientId: sipho.id } })).toBe(0);
      const bad = await admin('PUT', '/settings/projects.jobCardsFrom', { value: 'soon' });
      expect(bad.status).toBe(400);
      await prisma.setting.update({ where: { key: 'projects.jobCardsFrom' }, data: { value: MON } });
      // Before the ordinary day starts, nothing; then one each, however many servers tick.
      await tickJobCards(new Date(`${MON}T04:00:00Z`));
      expect(await prisma.jobCard.count({ where: { recipientId: sipho.id } })).toBe(0);
      await Promise.all([tickJobCards(morning(MON)), tickJobCards(morning(MON))]);
      expect(await prisma.jobCard.count({ where: { recipientId: sipho.id } })).toBe(1);
    });

    it('hold only work that can be done, planned against the day', async () => {
      const card = await cardOf(sipho.id, MON);
      expect(card.lines.map((l) => [l.stepName, l.plannedMinutes])).toEqual([['Cut', 240]]);
      expect(card.plannedUnallocatedMinutes).toBe(240);
      const over = await cardOf(lerato, MON);
      expect(over.plannedUnallocatedMinutes).toBe(-60);
    });

    it('are seen by their own person, and by nobody else without the right', async () => {
      const mine = await sipho.api<{ person: { id: string }; cards: Card[] }>('GET', '/job-cards/mine');
      expect(mine.body.person.id).toBe(sipho.id);
      expect(mine.body.cards).toHaveLength(1);
      const other = await cardOf(lerato, MON);
      expect((await sipho.api('GET', `/job-cards/${other.id}`)).status).toBe(404);
      expect((await sipho.api('GET', `/job-cards/day/${MON}`)).status).toBe(403);
      expect((await fill(sipho.api, other, [])).status).toBe(404);
    });

    it('print', async () => {
      const res = await fetch(`http://127.0.0.1:${server.port}/api/v1/job-cards/day/${MON}/print`, { headers: { Authorization: `Bearer ${await login(server.port, ADMIN_EMAIL, requireAdminPassword())}` } });
      expect(res.status).toBe(200);
      expect(Buffer.from(await res.arrayBuffer()).subarray(0, 4).toString()).toBe('%PDF');
    });

    it('take the place of a day on Timesheets', async () => {
      const res = await timekeeper<ApiErrorBody>('POST', '/timesheets', { recipientId: sipho.id, workDate: MON, clockIn: `${MON}T07:00`, clockOut: `${MON}T16:00`, entries: [] });
      expect(res.status).toBe(409);
      expect(res.body.error.message).toMatch(/job card/);
    });
  });

  describe('the timesheet', () => {
    it('asks for what is missing, and for a reason when it did not go as planned', async () => {
      const card = await cardOf(sipho.id, MON);
      const late = await fill(sipho.api, card, [['Cut', 4, 'FINISHED']]);
      expect(late.status, 'past its cut-off').toBe(409);
      await keepOpen(card.id);
      const why = async (line: [string, number | null, string | null, number?, string?]) => (await fill(sipho.api, card, [line])).body.error?.message;
      expect(await why(['Cut', null, null])).toMatch(/hours worked/);
      expect(await why(['Cut', 4, null])).toMatch(/finished/);
      expect(await why(['Cut', 3, 'MORE_NEEDED', 1])).toMatch(/Say why/);
      expect((await fill(sipho.api, card, [['Cut', 3, 'MORE_NEEDED', 1, 'Saw blade broke']], false)).body.status).toBe('OPEN');
      const sent = await fill(sipho.api, card, [['Cut', 3, 'MORE_NEEDED', 1, 'Saw blade broke']]);
      expect(sent.body).toMatchObject({ status: 'SUBMITTED', bookedMinutes: 180, unallocatedMinutes: 300 });
      expect(sent.body.lines[0]!.partDone).toBe(75);
    });

    it('waits for HR: only HR loads clock times, and a day with no clock-out counts as zero', async () => {
      const card = await cardOf(sipho.id, MON);
      expect(card.holdUp).toMatch(/HR/);
      expect((await wm('POST', `/job-cards/${card.id}/approve`)).status).toBe(409);
      expect((await wm('PUT', `/clock-times/${MON}`, { people: [] })).status).toBe(403);
      expect((await timekeeper('PUT', `/clock-times/${MON}`, { people: [] })).status).toBe(403);
      expect((await clock(MON, sipho.id, '07:00', null)).status).toBe(200);
      expect(await cardOf(sipho.id, MON)).toMatchObject({ atWorkMinutes: 0, holdUp: expect.stringMatching(/No clock-out/) });
      expect((await clock(MON, sipho.id, '07:00', '09:00')).status).toBe(200);
      expect((await cardOf(sipho.id, MON)).holdUp).toMatch(/only 1 h clocked/);
      expect((await clock(MON, sipho.id, '07:00', '16:00')).status).toBe(200);
      expect(await cardOf(sipho.id, MON)).toMatchObject({ atWorkMinutes: 480, unallocatedMinutes: 300, holdUp: null, canDecide: true });
    });

    it('is agreed by the Workshop Manager, never whoever filled it in, and moves the plan', async () => {
      const card = await cardOf(sipho.id, MON);
      expect((await timekeeper('POST', `/job-cards/${card.id}/approve`)).status).toBe(403);
      expect((await hr('POST', `/job-cards/${card.id}/approve`)).status).toBe(403);
      expect((await admin('POST', `/job-cards/${card.id}/approve`)).status, 'Admin holds neither role').toBe(403);
      const both = await Promise.all([1, 2].map(() => wm<Card>('POST', `/job-cards/${card.id}/approve`)));
      expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
      // Agreed, it still shows what was needed before it: not the hour left after.
      expect((await cardOf(sipho.id, MON)).lines[0]).toMatchObject({ neededMinutes: card.lines[0]!.neededMinutes, workedBeforeMinutes: 0, partDone: 75 });
      expect(card.lines[0]!.neededMinutes).not.toBe(60);

      // Captured from paper by the Workshop Manager: someone else agrees it.
      const other = await cardOf(lerato, MON);
      await keepOpen(other.id);
      expect((await fill(wm, other, [['Cut', 5, 'MORE_NEEDED', 5, 'Waited for the crane']])).status).toBe(200);
      await clock(MON, lerato, '07:00', '18:00');
      expect((await wm('POST', `/job-cards/${other.id}/approve`)).status).toBe(403);
      const director = (await user('director', 'DIRECTOR')).api;
      expect((await director('POST', `/job-cards/${other.id}/approve`)).status).toBe(200);

      await reload();
      // 8 h worked by the two of them, 1 h and 5 h still needed.
      expect(step('Cut')).toMatchObject({ progress: 57, actualStart: MON, actualEnd: null });
      expect(step('Weld').forecastStart! > step('Weld').baselineStart).toBe(true);
      const day = await prisma.timesheet.findFirstOrThrow({ where: { recipientId: sipho.id }, include: { entries: true } });
      expect(day).toMatchObject({ status: 'APPROVED' });
      expect(day.entries.map((e) => [e.minutes, e.weekdayOvertimeMinutes])).toEqual([[180, 0]]);
      // Its hours count on the project, and it is changed only through the card.
      const control = await admin<{ hours: { booked: string } }>('GET', `/projects/${projectNumber}/control`);
      expect(Number(control.body.hours.booked)).toBe(8);
      const direct = await wm<ApiErrorBody>('POST', `/timesheets/${day.id}/reopen`, { reason: 'x' });
      expect(direct.status).toBe(409);
      expect(direct.body.error.message).toMatch(/job card/);
      expect((await clock(MON, sipho.id, '07:00', '17:00')).status, 'clock times stay once agreed').toBe(409);
    });

    it('sets progress: nobody types it, and the reason it is late is shown', async () => {
      const typed = await admin<ApiErrorBody>('PATCH', `/project-steps/${step('Cut').id}`, { progress: 90 });
      expect(typed.status).toBe(409);
      expect(typed.body.error.message).toMatch(/timesheets/);
      const delays = await admin<Array<{ stepName: string; reasons: string[]; delays: string[] }>>('GET', `/project-schedules/${schedule.id}/delays`);
      expect(delays.body).toHaveLength(1);
      expect(delays.body[0]).toMatchObject({ stepName: 'Cut', delays: ['Weld', 'Deliver'] });
      expect(delays.body[0]!.reasons.join()).toMatch(/Saw blade broke/);
      // What people wrote is not for everyone who may see the plan.
      const viewer = await sipho.api<Array<{ stepName: string; reasons: string[] }>>('GET', `/project-schedules/${schedule.id}/delays`);
      expect(viewer.body[0]).toMatchObject({ stepName: 'Cut', reasons: [] });
    });
  });

  describe('the next day', () => {
    it('carries only the hours left, and leaves off what is blocked', async () => {
      await tickJobCards(morning(TUE));
      expect((await cardOf(sipho.id, TUE)).lines.map((l) => [l.stepName, l.plannedMinutes])).toEqual([['Cut', 60]]);
      expect((await cardOf(lerato, TUE)).lines.map((l) => [l.stepName, l.plannedMinutes])).toEqual([['Cut', 300]]);
    });

    it('closes at zero once its cut-off has passed, and an approver can reopen it', async () => {
      const card = await cardOf(lerato, TUE);
      await tickJobCards(new Date('2026-02-04T21:59:00Z'));
      expect((await cardOf(lerato, TUE)).status).toBe('OPEN');
      await tickJobCards(new Date('2026-02-04T22:00:00Z'));
      expect(await cardOf(lerato, TUE)).toMatchObject({ status: 'CLOSED', bookedMinutes: 0, unallocatedMinutes: 480 });
      expect((await wm('POST', `/job-cards/${card.id}/reopen`, { reason: ' ' })).status).toBe(400);
      expect((await wm<Card>('POST', `/job-cards/${card.id}/reopen`, { reason: 'Sick note' })).body.status).toBe('RETURNED');
    });

    it('finishes the step when everyone on it has, which frees the next', async () => {
      const mine = await cardOf(sipho.id, TUE);
      const other = await cardOf(lerato, TUE);
      await keepOpen(mine.id);
      await keepOpen(other.id);
      await fill(sipho.api, mine, [['Cut', 1, 'FINISHED']]);
      await fill(timekeeper, other, [['Cut', 5, 'FINISHED']]);
      // Sent but not yet agreed: Wednesday's card already takes the next step, not this one again.
      // The cut-off's tick, late on Wednesday, issued that day's cards already: as if it hadn't.
      await prisma.jobCard.deleteMany({ where: { workDate: new Date(WED), recipientId: { in: [sipho.id, lerato] } } });
      await tickJobCards(morning(WED));
      expect((await cardOf(sipho.id, WED)).lines.map((l) => [l.stepName, l.plannedMinutes])).toEqual([['Weld', 480]]);
      expect((await cardOf(lerato, WED)).lines).toEqual([]);
      for (const [c, id] of [[mine, sipho.id], [other, lerato]] as const) {
        await clock(TUE, id, '07:00', '16:00');
        expect((await wm('POST', `/job-cards/${c.id}/approve`)).status).toBe(200);
      }
      await reload();
      expect(step('Cut')).toMatchObject({ progress: 100, actualStart: MON, actualEnd: TUE });
      // Monday's card still reads as it did, and Tuesday's as from where Monday left it.
      expect((await cardOf(sipho.id, MON)).lines[0]).toMatchObject({ workedBeforeMinutes: 0, partDone: 75 });
      expect((await cardOf(sipho.id, TUE)).lines[0]).toMatchObject({ workedBeforeMinutes: 180, neededMinutes: 60, partDone: 100 });
    });

    it('can be taken back once agreed: its hours and progress go with it', async () => {
      const card = await cardOf(lerato, TUE);
      expect((await wm('POST', `/job-cards/${card.id}/reopen`, { reason: 'Wrong hours' })).status).toBe(200);
      await reload();
      expect(step('Cut')).toMatchObject({ progress: 64, actualEnd: null });
      const again = await cardOf(lerato, TUE);
      expect((await fill(timekeeper, again, [['Cut', 5, 'FINISHED']])).body.status).toBe('SUBMITTED');
      expect((await wm('POST', `/job-cards/${card.id}/approve`)).status).toBe(200);
      await reload();
      expect(step('Cut').progress).toBe(100);
      expect(await prisma.timesheet.count({ where: { recipientId: lerato } })).toBe(2);
    });

    it('holds the project open until its cards are decided', async () => {
      const res = await admin<ApiErrorBody>('PATCH', `/projects/${projectNumber}`, { status: 'CANCELLED' });
      expect(res.status).toBe(409);
      expect(JSON.stringify(res.body)).toMatch(/job card/);
    });

    it('is never decided by anyone who ever filled it in, and needs a reason when the day runs past midnight', async () => {
      const card = await cardOf(sipho.id, WED);
      await keepOpen(card.id);
      expect((await fill(wm, card, [['Weld', 8, 'MORE_NEEDED', 8]], false)).status).toBe(200);
      expect((await fill(sipho.api, card, [['Weld', 8, 'MORE_NEEDED', 8]])).body.status).toBe('SUBMITTED');
      await clock(WED, sipho.id, '07:00', '00:30');
      expect((await cardOf(sipho.id, WED)).canDecide).toBe(false);
      expect((await wm('POST', `/job-cards/${card.id}/approve`)).status).toBe(403);
      expect((await wm('POST', `/job-cards/${card.id}/return`, { reason: 'x' })).status).toBe(403);
      const director = (await user('director2', 'DIRECTOR')).api;
      const late = await director<ApiErrorBody>('POST', `/job-cards/${card.id}/approve`);
      expect(late.status).toBe(409);
      expect(late.body.error.message).toMatch(/midnight/);
      await clock(WED, sipho.id, '07:00', '16:00');
      expect((await director('POST', `/job-cards/${card.id}/approve`)).status).toBe(200);
      expect((await wm('POST', `/job-cards/${card.id}/reopen`, { reason: 'x' })).status).toBe(403);
    });
  });

  it('shows the Director who is busy', async () => {
    const res = await wm<{ people: Array<{ recipient: { id: string }; bookedMinutes: number; unallocatedMinutes: number; overtimeMinutes: number; idleDays: number; idleFlag: boolean }> }>('GET', `/job-cards/busy/${MON}`);
    const of = (id: string) => res.body.people.find((p) => p.recipient.id === id);
    expect(of(sipho.id)).toMatchObject({ bookedMinutes: 180, unallocatedMinutes: 300, overtimeMinutes: 0, idleFlag: false });
    expect(of(lerato)).toMatchObject({ bookedMinutes: 300, unallocatedMinutes: 300, overtimeMinutes: 60 });
    expect((await sipho.api('GET', `/job-cards/busy/${MON}`)).status).toBe(403);
    // Seven days closed at zero in a row are flagged.
    for (let d = 9; d <= 19; d++) {
      const date = new Date(`2026-02-${String(d).padStart(2, '0')}T00:00:00Z`);
      if (date.getUTCDay() % 6) await prisma.jobCard.create({ data: { recipientId: lerato, workDate: date, dayMinutes: 480, status: 'CLOSED', dueAt: date } });
    }
    const idle = await wm<{ people: Array<{ recipient: { id: string }; idleDays: number; idleFlag: boolean }> }>('GET', '/job-cards/busy/2026-02-19');
    expect(idle.body.people.find((p) => p.recipient.id === lerato)).toMatchObject({ idleDays: 9, idleFlag: true });
  });

  it('finishes a delivery when Stores has received its order', async () => {
    const admins = await prisma.user.findFirstOrThrow({ where: { email: ADMIN_EMAIL } });
    const supplier = await prisma.supplier.findFirstOrThrow();
    const order = await prisma.purchaseOrder.create({ data: { number: `JC-${run}`, supplierId: supplier.id, projectNumber, createdById: admins.id, status: 'RECEIVED' } });
    const other = await prisma.purchaseOrder.create({ data: { number: `JC2-${run}`, supplierId: supplier.id, createdById: admins.id } });
    expect((await admin('PATCH', `/project-steps/${step('Deliver').id}`, { orderId: other.id })).status).toBe(400);
    expect((await admin('PATCH', `/project-steps/${step('Deliver').id}`, { orderId: order.id })).status).toBe(200);
    await tickJobCards(new Date(`${WED}T20:00:00Z`));
    await reload();
    expect(step('Deliver')).toMatchObject({ progress: 100, actualEnd: WED });
    // Time approved on it later doesn't undo that.
    await prisma.$transaction((tx) => settleProgress(tx, [step('Deliver').id]));
    await reload();
    expect(step('Deliver')).toMatchObject({ progress: 100, actualEnd: WED });
  });

  it('expects a step put off by a re-plan no sooner than its new plan', async () => {
    const made = (await admin<Schedule>('POST', `/projects/${projectNumber}/schedules`, { name: 'Later' })).body;
    const added = (await admin<Schedule>('POST', `/project-schedules/${made.id}/steps`, { name: 'Paint', baselineStart: '2030-01-07', baselineEnd: '2030-01-08' })).body;
    expect((await admin('PATCH', `/project-schedules/${made.id}`, { status: 'ACTIVE' })).status).toBe(200);
    const res = await admin<Schedule>('POST', `/project-schedules/${made.id}/replan`, { reason: 'Client asked', steps: [{ id: added.steps.find((s) => s.name === 'Paint')!.id, baselineStart: '2030-01-14', baselineEnd: '2030-01-15' }] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.steps.find((s) => s.name === 'Paint')).toMatchObject({ forecastStart: '2030-01-14', forecastEnd: '2030-01-15' });
  });

  it('gives a person a card or a day on Timesheets, never both', async () => {
    for (const day of ['2026-02-05', '2026-02-06', '2026-02-23', '2026-02-24']) {
      await Promise.all([
        tickJobCards(morning(day)),
        timekeeper('POST', '/timesheets', { recipientId: lerato, workDate: day, clockIn: `${day}T07:00`, clockOut: `${day}T16:00`, entries: [] }),
      ]);
      const where = { recipientId: lerato, workDate: new Date(day) };
      expect(await prisma.jobCard.count({ where }) + await prisma.timesheet.count({ where })).toBe(1);
    }
  });

  it('migration 101 rolls back', async () => {
    await expect(prisma.$transaction(async (tx) => {
      for (const sql of statements(ROLLBACK)) await tx.$executeRawUnsafe(sql);
      const [left] = await tx.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM information_schema.tables WHERE table_name IN ('job_cards', 'job_card_lines', 'clock_times', 'project_step_links')`;
      expect(Number(left!.n)).toBe(0);
      throw new LookedOnly();
    }, { timeout: 30_000 })).rejects.toBeInstanceOf(LookedOnly);
  });
});
