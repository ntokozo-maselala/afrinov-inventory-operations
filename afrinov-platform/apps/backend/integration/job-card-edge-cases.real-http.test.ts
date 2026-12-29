// Real-HTTP + real-database tests of what goes wrong on a real working day
// (ADR-073, amended 2026-12-08): work that wasn't planned, pay from clock times,
// leave, a server that was off, clock times typed wrongly, people who leave,
// rework and cancelled jobs.
//
// Set in the past, on days of its own. A schedule is started while job cards are
// off, so it isn't re-dated to today, and a cut-off is put off where a card is sent.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { addNewWork, giveOutDayOffWork, tickJobCards } from '../src/modules/project-control/job-card.job.js';
import { ProjectScheduleService } from '../src/modules/operations/project-schedule.service.js';
import { timesheetReport } from '../src/modules/project-control/timesheet-report.js';
import { saDayOf, saToday } from '../src/shared/dates.js';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';

type Api = ReturnType<typeof client>;
interface Err { error: { message: string } }
interface Line { id: string; stepId: string | null; stepName: string; plannedMinutes: number; added: boolean; hoursOnly: boolean; workedMinutes: number | null }
interface Card { id: string; status: string; recipient: { id: string }; lines: Line[]; bookedMinutes: number; canDecide: boolean; canTakeBack: boolean; lateWithNoReason: boolean; holdUp: string | null }
type Told = [hours: number | null, outcome: string | null, left?: number | null, reason?: string | null];
interface NewStep { name: string; after?: string; baselineStart?: string; baselineEnd?: string; crew?: object[] }

const [MON, TUE, WED, THU] = ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05'] as const;
const ROLLBACK = resolve(process.cwd(), 'prisma/rollbacks/20260101000102_job_card_fixes.sql');
class LookedOnly extends Error {}

describe('Job cards on a real working day', () => {
  const run = runId();
  let n = 0;
  let server: TestServer;
  let admin: Api;
  let wm: Api;
  let hr: Api;
  let timekeeper: Api;
  let rate: string;
  let activity: string;

  const from = (value: string) => prisma.setting.updateMany({ where: { key: 'projects.jobCardsFrom' }, data: { value } });
  async function user(label: string, role: string) {
    const email = `it-jce-${label}-${run}@example.test`;
    const password = `It-${run}-jce-${label}`;
    const made = await admin<{ id: string }>('POST', '/users', { email, name: `${label} ${run}`, password, roleNames: [role], mustChangePassword: false });
    return { api: client(server.port, await login(server.port, email, password)), id: made.body.id };
  }
  async function worker() {
    const label = `w${++n}`;
    const u = await user(label, 'VIEWER');
    const r = await admin<{ id: string }>('POST', '/recipients', { name: `${label} ${run}`, type: 'WORKER', labourRateId: rate, userId: u.id });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return { api: u.api, id: r.body.id };
  }
  async function job(steps: NewStep[]) {
    await from('');
    const projectNumber = `JCE-${run}-${++n}`;
    await admin('POST', '/projects', { projectNumber, name: projectNumber, client: 'A client', status: 'ACTIVE' });
    let s = (await admin<{ id: string; steps: Array<{ id: string; name: string }> }>('POST', `/projects/${projectNumber}/schedules`, { name: 'Main' })).body;
    const id = (name: string) => s.steps.find((x) => x.name === name)!.id;
    for (const { crew, after, ...step } of steps) {
      const made = await admin<typeof s>('POST', `/project-schedules/${s.id}/steps`, { baselineStart: MON, baselineEnd: '2026-03-06', ...step, ...(after ? { after: [id(after)] } : {}) });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      s = made.body;
      if (crew) expect((await admin('PUT', `/project-steps/${id(step.name)}/crew`, { crew })).status).toBe(200);
    }
    expect((await admin('PATCH', `/project-schedules/${s.id}`, { status: 'ACTIVE' })).status).toBe(200);
    await from('2026-01-01');
    return { projectNumber, scheduleId: s.id, step: id };
  }
  const tick = (day: string) => tickJobCards(new Date(`${day}T05:30:00Z`));
  const cardOf = async (id: string, day: string) => (await wm<{ cards: Card[] }>('GET', `/job-cards/day/${day}`)).body.cards.find((c) => c.recipient.id === id)!;
  /** Their row on Who is busy for a day, as the Workshop Manager sees it. */
  const busyOf = async (id: string, day: string) => (await wm<{ people: Array<{ totals: { unallocatedMinutes: number; provisional: boolean; overtimeMinutes: number }; unallocatedDays: number }> }>('GET', `/job-cards/workload?from=${day}&to=${day}&recipientId=${id}`)).body.people[0];
  /** Their card for a day, open to be filled in. */
  async function open(id: string, day: string) {
    await tick(day);
    const card = await cardOf(id, day);
    await prisma.jobCard.update({ where: { id: card.id }, data: { status: 'OPEN', dueAt: new Date(Date.now() + 3_600_000) } });
    return card;
  }
  const told = ([workedHours, outcome, leftHours = null, reason = null]: Told) => ({ workedHours, outcome, leftHours, reason });
  const fill = (api: Api, card: Card, lines: Told[], more: object = {}) => api<Card & Err>('PUT', `/job-cards/${card.id}`, {
    send: true, lines: lines.map((l, i) => ({ id: card.lines[i]!.id, ...told(l) })), ...more,
  });
  const clock = (day: string, recipientId: string, clockIn: string | null, clockOut: string | null, more: object = {}) =>
    hr<Err>('PUT', `/clock-times/${day}`, { people: [{ recipientId, clockIn, clockOut, ...more }] });
  const approve = (card: { id: string }) => wm<Err>('POST', `/job-cards/${card.id}/approve`);
  // The other tests are set in the past, with no card as late as today's, so none is left behind.
  afterEach(() => prisma.jobCard.deleteMany({ where: { workDate: new Date(`${saToday()}T00:00:00Z`), recipient: { name: { endsWith: run } } } }));
  const step = (id: string) => prisma.projectStep.findUniqueOrThrow({ where: { id } });
  async function agreed(w: { api: Api; id: string }, day: string, lines: Told[]) {
    const card = await open(w.id, day);
    expect((await fill(w.api, card, lines)).body.status).toBe('SUBMITTED');
    expect((await clock(day, w.id, '07:00', '16:00')).status).toBe(200);
    expect((await approve(card)).status).toBe(200);
    return card;
  }

  beforeAll(async () => {
    server = await startServer({ procurementEnabled: true });
    admin = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    wm = (await user('wm', 'WORKSHOP_MANAGER')).api;
    hr = (await user('hr', 'HR')).api;
    timekeeper = (await user('tk', 'TIMEKEEPER')).api;
    rate = (await wm<Array<{ id: string }>>('GET', '/labour-rates?active=true')).body[0]!.id;
    activity = (await prisma.workActivity.create({ data: { name: `Cleaning ${run}` } })).id;
    await from('2026-01-01');
  });
  afterAll(async () => {
    await from('');
    await server?.close();
  });

  it('nobody gives themselves work, and a card with nothing on it is sent and approved', async () => {
    const w = await worker();
    const j = await job([{ name: 'Other crew' }]);
    const card = await open(w.id, MON);
    expect(card.lines).toEqual([]);
    // Every way there was, refused by the API and not only gone from the screen (ADR-074, I-2).
    for (const [stepId, activityId] of [[j.step('Other crew'), null], [null, activity]] as const) {
      const res = await fill(w.api, card, [], { send: false, added: [{ stepId, activityId, ...told([5, null]) }] });
      expect([res.status, res.body.error.message]).toEqual([400, expect.stringMatching(/the project's manager gives it out/)]);
    }
    expect((await fill(w.api, card, [], { send: false, removed: [] })).status).toBe(400);
    expect((await w.api('POST', '/job-cards/mine', { workDate: '2026-03-07', stepIds: [] })).status).toBe(404);
    expect((await w.api('GET', '/job-cards/work')).status).toBe(404);
    expect(await prisma.jobCardLine.count({ where: { cardId: card.id } })).toBe(0);

    expect((await fill(w.api, card, [])).body).toMatchObject({ status: 'SUBMITTED', bookedMinutes: 0 });
    expect((await approve(card)).status, 'before HR loads the times').toBe(409);
    await clock(MON, w.id, '07:00', '16:00');
    expect((await approve(card)).status).toBe(200);
    expect(await cardOf(w.id, MON)).toMatchObject({ status: 'APPROVED', unallocatedMinutes: 480 });
    expect((await w.api('POST', `/job-cards/${card.id}/take-back`)).status, 'once decided').toBe(409);
  });

  it('work added to a card before only a manager gave it out can still be sent and approved', async () => {
    const w = await worker();
    const j = await job([{ name: 'Other crew' }]);
    const card = await open(w.id, MON);
    const line = (position: number, target: object) => ({ cardId: card.id, position, added: true, plannedMinutes: 0, ...target });
    await prisma.jobCardLine.createMany({ data: [line(1, { stepId: j.step('Other crew') }), line(2, { activityId: activity }), line(3, { activityId: (await prisma.workActivity.create({ data: { name: `Training ${run} ${n}` } })).id })] });
    // Nothing was planned for them, so their hours are over plan.
    const added = await cardOf(w.id, MON);
    expect((await fill(w.api, added, [[5, null], [3, null], [0, null]])).body.error.message).toMatch(/5 h longer than planned/);
    const sent = await fill(w.api, added, [[5, null, null, 'Helped out'], [3, null, null, 'Clean-up'], [0, null]]);
    expect(sent.body).toMatchObject({ status: 'SUBMITTED', bookedMinutes: 480 });
    await clock(MON, w.id, '07:00', '16:00');
    expect((await approve(card)).status).toBe(200);
    const entries = await prisma.timeEntry.findMany({ where: { timesheet: { recipientId: w.id } } });
    expect(entries.filter((e) => e.stepId).reduce((m, e) => m + e.minutes, 0)).toBe(300);
    expect(entries.filter((e) => e.activityId === activity).reduce((m, e) => m + e.minutes, 0)).toBe(180);
    // A helper's hours don't finish a step nobody is on.
    expect((await step(j.step('Other crew'))).progress).toBe(0);
  });

  it('work planned after the card went out joins it until it is sent', async () => {
    const [w, sent] = [await worker(), await worker()];
    const on = (id: string, hoursPerDay: number) => ({ recipientId: id, plannedHours: 8, hoursPerDay });
    const j = await job([{ name: 'A', crew: [on(w.id, 4), on(sent.id, 4)] }, { name: 'B' }]);
    const card = await open(w.id, TUE);
    await prisma.jobCard.update({ where: { id: (await cardOf(sent.id, TUE)).id }, data: { status: 'SUBMITTED', dueAt: new Date(Date.now() + 3_600_000) } });
    // What they have filled in stays.
    expect((await fill(w.api, card, [[4, 'MORE_NEEDED', 4]], { send: false })).status).toBe(200);
    // Not through the API, which would date the step from today.
    await prisma.projectStepCrew.createMany({ data: [on(w.id, 3), on(sent.id, 3)].map((c) => ({ ...c, stepId: j.step('B') })) });
    await Promise.all([tick(TUE), tick(TUE)]);
    await tick(TUE);
    expect((await cardOf(w.id, TUE)).lines.map((l) => [l.stepName, l.plannedMinutes, l.workedMinutes, l.added])).toEqual([['A', 240, 240, false], ['B', 180, null, false]]);
    expect((await cardOf(sent.id, TUE)).lines.map((l) => l.stepName)).toEqual(['A']);
    // Saved from a page opened before: the new job has to be answered too.
    expect((await fill(w.api, card, [[4, 'FINISHED']])).body.error.message).toMatch(/B: put in the hours/);
    expect((await fill(w.api, await cardOf(w.id, TUE), [[4, 'FINISHED', null, 'Quick'], [0, 'NOT_STARTED', null, 'No time']])).body.status).toBe('SUBMITTED');
  });

  it('work planned now is on today’s card as soon as the crew is saved', async () => {
    const w = await worker();
    const today = saToday();
    const later = saDayOf(new Date(Date.now() + 14 * 86_400_000));
    const j = await job([{ name: 'A', baselineStart: today, baselineEnd: later }]);
    const card = await prisma.jobCard.create({ data: { recipientId: w.id, workDate: new Date(`${today}T00:00:00Z`), dayMinutes: 480, issuedAt: new Date(), dueAt: new Date(Date.now() + 3_600_000) } });
    // The step is open today, whatever day of the week that is.
    await prisma.projectStep.update({ where: { id: j.step('A') }, data: { actualStart: new Date(`${today}T00:00:00Z`) } });
    expect((await admin('PUT', `/project-steps/${j.step('A')}/crew`, { crew: [{ recipientId: w.id, plannedHours: 8, hoursPerDay: 8 }] })).status).toBe(200);
    // The save answers first; the cards follow.
    await expect.poll(() => prisma.jobCardLine.findMany({ where: { cardId: card.id }, select: { stepId: true, plannedMinutes: true, added: true } }), { timeout: 10_000 }).toEqual([{ stepId: j.step('A'), plannedMinutes: 480, added: false }]);
  });

  it('new work is shared out by the day the card was issued with', async () => {
    const w = await worker();
    const j = await job([{ name: 'A' }]);
    const card = await open(w.id, TUE);
    // Issued when the standard day was six hours.
    await prisma.jobCard.update({ where: { id: card.id }, data: { dayMinutes: 360 } });
    await prisma.projectStepCrew.create({ data: { stepId: j.step('A'), recipientId: w.id, plannedHours: 80 } });
    await tick(TUE);
    expect((await cardOf(w.id, TUE)).lines.map((l) => [l.stepName, l.plannedMinutes])).toEqual([['A', 360]]);
  });

  it('work taken off the plan while its card is being changed does not join it', async () => {
    const w = await worker();
    const j = await job([{ name: 'A' }]);
    const card = await open(w.id, TUE);
    await prisma.projectStepCrew.create({ data: { stepId: j.step('A'), recipientId: w.id, plannedHours: 8, hoursPerDay: 8 } });
    let adding: Promise<number> | undefined;
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "job_cards" WHERE "id" = ${card.id} FOR UPDATE`;
      const [{ pid }] = await tx.$queryRaw<[{ pid: number }]>`SELECT pg_backend_pid() AS pid`;
      adding = addNewWork(new Date(`${TUE}T05:30:00Z`));
      // It has read the plan, and waits for the card.
      await expect.poll(async () => (await prisma.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM pg_stat_activity a WHERE ${pid}::int = ANY(pg_blocking_pids(a.pid))`)[0]!.n, { timeout: 10_000 }).toBeGreaterThan(0);
      await prisma.projectStepCrew.deleteMany({ where: { stepId: j.step('A') } });
    }, { timeout: 20_000 });
    await adding;
    expect((await cardOf(w.id, TUE)).lines).toEqual([]);
  });

  it('planned work cannot be taken off a card', async () => {
    const w = await worker();
    await job([{ name: 'A', crew: [{ recipientId: w.id, plannedHours: 8, hoursPerDay: 8 }] }]);
    const card = await open(w.id, MON);
    expect((await fill(w.api, card, [], { send: false, removed: [card.lines[0]!.id] })).status).toBe(400);
  });

  it('pay comes from the clock times, whatever was booked or sent', async () => {
    const [busy, idle, away, early] = [await worker(), await worker(), await worker(), await worker()];
    await job([{ name: 'A', crew: [{ recipientId: busy.id, plannedHours: 40, hoursPerDay: 6 }, { recipientId: early.id, plannedHours: 40, hoursPerDay: 10 }] }]);
    const card = await open(busy.id, MON);
    await fill(busy.api, card, [[6, 'MORE_NEEDED', 34]]);
    await clock(MON, busy.id, '06:40', '20:00');
    expect((await approve(card)).status).toBe(200);
    await clock(MON, idle.id, '07:00', '17:00');
    expect((await hr('PUT', '/absences', { recipientId: away.id, kind: 'LEAVE', from: TUE, to: WED })).status).toBe(200);
    // Hours approved from before the ordinary start are paid from then.
    const tenHours = await open(early.id, MON);
    await fill(early.api, tenHours, [[10, 'MORE_NEEDED', 30]]);
    await clock(MON, early.id, '05:00', '16:00');
    expect((await approve(tenHours)).status).toBe(200);
    await tick(THU);

    const report = await timesheetReport({ from: MON, to: WED });
    const pay = (id: string) => report.pay.find((p) => p.recipient.id === id);
    // 07:00 to 20:00 less lunch; twenty minutes early isn't paid.
    expect(pay(busy.id)).toMatchObject({ days: 1, minutes: 720, split: { ordinary: 540, weekdayOvertime: 180 } });
    expect(report.rows.find((r) => r.recipient.id === busy.id && r.workDate === MON)).toMatchObject({ minutes: 360, paidMinutes: 720, overtimeMinutes: 180 });
    expect(pay(early.id)).toMatchObject({ minutes: 600, split: { ordinary: 480, weekdayOvertime: 120 } });
    // Who is busy has the same overtime as Timesheets.
    expect([(await busyOf(early.id, MON))!.totals.overtimeMinutes, (await busyOf(busy.id, MON))!.totals.overtimeMinutes]).toEqual([120, 180]);
    // Never sent, so closed at zero for the job, and still paid.
    expect(report.rows.find((r) => r.recipient.id === idle.id && r.workDate === MON)).toMatchObject({ status: 'CLOSED', minutes: 0, unallocatedMinutes: 540, provisional: false, paidMinutes: 540 });
    expect(pay(away.id)).toMatchObject({ days: 0, leave: 2 });
    // Narrowing the list doesn't narrow the pay.
    const some = await timesheetReport({ from: MON, to: WED, status: 'APPROVED' });
    expect(some.rows.some((r) => r.recipient.id === idle.id)).toBe(false);
    expect(some.pay.find((p) => p.recipient.id === idle.id)?.minutes).toBe(540);
    // Reopened, the early start is no longer approved, on either page.
    expect((await wm('POST', `/job-cards/${tenHours.id}/reopen`, { reason: 'Check the start' })).status).toBe(200);
    const again = (await timesheetReport({ from: MON, to: MON })).rows.find((r) => r.recipient.id === early.id)!;
    expect([again.overtimeMinutes, (await busyOf(early.id, MON))!.totals.overtimeMinutes]).toEqual([0, 0]);
  });

  it('unallocated time is settled by sending and the clock times, and moves neither pay nor the project', async () => {
    const [full, part] = [await worker(), await worker()];
    const j = await job([{ name: 'A', crew: [full, part].map((x) => ({ recipientId: x.id, plannedHours: 20, hoursPerDay: 5 })) }]);
    const booked = async () => (await admin<{ hours: { booked: string } }>('GET', `/projects/${j.projectNumber}/control`)).body.hours.booked;
    const figures = async (id: string) => {
      const row = (await timesheetReport({ from: MON, to: MON, recipientId: id })).rows[0]!;
      const card = await cardOf(id, MON);
      const onBusy = (await busyOf(id, MON))!.totals;
      // The card, Who is busy and Timesheets say the same.
      const { unallocatedMinutes, provisional } = row;
      expect(card).toMatchObject({ unallocatedMinutes, provisional });
      expect(onBusy).toMatchObject({ unallocatedMinutes, provisional });
      return [unallocatedMinutes, provisional];
    };
    const [a, b] = [await open(full.id, MON), await open(part.id, MON)];
    expect(await figures(full.id)).toEqual([180, true]);
    await fill(full.api, a, [[8, 'MORE_NEEDED', 12, 'Harder than planned']]);
    await fill(part.api, b, [[2, 'MORE_NEEDED', 18, 'Waited for the crane']]);
    expect([await figures(full.id), await figures(part.id)]).toEqual([[0, true], [360, true]]);
    expect(Number(await booked()), 'sent, not approved (I-8)').toBe(0);
    for (const x of [full, part]) await clock(MON, x.id, '07:00', '16:00');
    expect([await figures(full.id), await figures(part.id)]).toEqual([[0, false], [360, false]]);
    expect(await cardOf(part.id, MON)).toMatchObject({ varianceMinutes: -180, lines: [expect.objectContaining({ varianceMinutes: -180 })] });
    for (const c of [a, b]) expect((await approve(c)).status).toBe(200);
    expect(Number(await booked())).toBe(10);
    const { pay } = await timesheetReport({ from: MON, to: MON });
    const of = (id: string) => pay.find((p) => p.recipient.id === id)!;
    expect(of(full.id).split).toEqual(of(part.id).split);
    expect([of(full.id).minutes, of(part.id).minutes]).toEqual([480, 480]);
  });

  it('someone clocked in with no card is still paid', async () => {
    const w = await worker();
    await clock('2026-03-07', w.id, '07:00', '12:00');
    const { rows, pay } = await timesheetReport({ from: '2026-03-07', to: '2026-03-07', recipientId: w.id });
    expect(rows).toMatchObject([{ kind: 'CLOCK', status: null, unallocatedMinutes: 300, provisional: false, paidMinutes: 300, overtimeMinutes: 300 }]);
    expect(pay).toMatchObject([{ minutes: 300, split: { saturday: 300 } }]);
  });

  it('someone on leave gets no card, is not idle, and is back if they clock in', async () => {
    const w = await worker();
    const mark = (kind: string | null, a: string, b: string, api = hr) => api<Err & { days: string[] }>('PUT', '/absences', { recipientId: w.id, kind, from: a, to: b });
    expect((await mark('LEAVE', MON, TUE, wm)).status).toBe(403);
    expect((await mark('LEAVE', '2026-03-07', '2026-03-08')).status, 'a weekend').toBe(400);
    await tick(MON);
    expect((await mark('SICK', MON, '2026-03-09')).body.days).toEqual([MON, TUE, WED, THU, '2026-03-06', '2026-03-09']);
    expect(await cardOf(w.id, MON)).toBeUndefined();
    await tick(TUE);
    expect(await cardOf(w.id, TUE)).toBeUndefined();
    expect(await busyOf(w.id, TUE)).toBeUndefined();
    await clock(WED, w.id, '07:00', '16:00');
    expect(await prisma.absence.count({ where: { recipientId: w.id, workDate: new Date(WED) } })).toBe(0);
    expect((await mark('SICK', WED, WED)).status, 'clocked in').toBe(409);
    await tick(WED);
    const card = await open(w.id, WED);
    await fill(w.api, card, []);
    await clock(WED, w.id, null, null);
    expect((await mark('SICK', WED, WED)).status, 'a timesheet sent').toBe(409);
    // Nor is a working day recorded for them without a card.
    await from('');
    const entries = [{ start: `${TUE}T07:00`, end: `${TUE}T11:00`, activityId: activity }];
    const recorded = await timekeeper<Err>('POST', '/timesheets', { recipientId: w.id, workDate: TUE, clockIn: `${TUE}T07:00`, clockOut: `${TUE}T11:00`, entries });
    await from('2026-01-01');
    expect([recorded.status, recorded.body.error.message]).toEqual([409, expect.stringMatching(/leave, sick or absent/)]);
    expect((await mark(null, MON, TUE)).status).toBe(200);
    await tick(TUE);
    expect(await cardOf(w.id, TUE)).toBeDefined();
  });

  it('nobody fills in, sends or takes back a timesheet for someone else', async () => {
    const w = await worker();
    await job([{ name: 'A', crew: [{ recipientId: w.id, plannedHours: 8, hoursPerDay: 8 }] }]);
    const card = await open(w.id, MON);
    const lines: Told[] = [[8, 'FINISHED']];
    for (const api of [wm, timekeeper, admin]) {
      expect((await api<{ canFill: boolean }>('GET', `/job-cards/${card.id}`)).body.canFill).toBe(false);
      for (const send of [false, true]) {
        const res = await fill(api, card, lines, { send });
        expect([res.status, res.body.error.message]).toEqual([403, 'Only the person whose timesheet it is fills it in and sends it.']);
      }
    }
    expect((await fill((await worker()).api, card, lines)).status).toBe(404);
    expect((await fill(w.api, card, lines)).status).toBe(200);
    for (const api of [wm, timekeeper, admin]) expect((await api('POST', `/job-cards/${card.id}/take-back`)).status).toBe(403);
    await clock(MON, w.id, '07:00', '16:00');
    // Still for the Workshop Manager to send back, or approve.
    expect((await wm('POST', `/job-cards/${card.id}/return`, { reason: 'Wrong' })).status).toBe(200);
    expect((await fill(wm, card, lines)).status).toBe(403);
  });

  it('a missing clock-out holds the approval, not the sending', async () => {
    const w = await worker();
    await job([{ name: 'A', crew: [{ recipientId: w.id, plannedHours: 8, hoursPerDay: 8 }] }]);
    const card = await open(w.id, MON);
    await clock(MON, w.id, '07:00', null);
    expect((await fill(w.api, card, [[8, 'FINISHED']])).body.status).toBe('SUBMITTED');
    expect((await approve(card)).body.error.message).toMatch(/No clock-out/);
  });

  it('cards missed while the server was off are made when it is back', async () => {
    const w = await worker();
    await prisma.recipient.update({ where: { id: w.id }, data: { createdAt: new Date('2026-01-05') } });
    // No card of anyone's on 14 and 15 July.
    await tick('2026-07-13');
    const now = new Date('2026-07-16T04:00:00Z');
    await Promise.all([tickJobCards(now), tickJobCards(now)]);
    for (const day of ['2026-07-14', '2026-07-15']) {
      const cards = await prisma.jobCard.findMany({ where: { recipientId: w.id, workDate: new Date(day) } });
      expect(cards).toHaveLength(1);
      // Time to fill it in, from when the server came back.
      expect(cards[0]!.dueAt.toISOString()).toBe('2026-07-17T22:00:00.000Z');
    }
    // Someone who wasn't here then has none.
    expect(await prisma.jobCard.count({ where: { workDate: new Date('2026-07-14'), recipient: { createdAt: { gt: new Date('2026-07-16') } } } })).toBe(0);
  });

  it('cards missed before the first ever are made from the day job cards were switched on', async () => {
    const w = await worker();
    await prisma.recipient.update({ where: { id: w.id }, data: { createdAt: new Date('2025-01-06') } });
    expect(await prisma.jobCard.count({ where: { workDate: { lt: new Date('2025-02-06') } } })).toBe(0);
    await prisma.setting.update({ where: { key: 'projects.jobCardsFrom' }, data: { value: '2025-01-01', updatedAt: new Date('2025-02-04T08:00:00Z') } });
    // Tuesday's and Wednesday's, not Monday's, before it was switched on.
    await tickJobCards(new Date('2025-02-06T04:00:00Z'));
    const made = await prisma.jobCard.findMany({ where: { recipientId: w.id }, orderBy: { workDate: 'asc' } });
    expect(made.map((c) => c.workDate.toISOString().slice(0, 10))).toEqual(['2025-02-04', '2025-02-05']);
    await prisma.jobCard.deleteMany({ where: { recipientId: w.id } });
    await prisma.recipient.update({ where: { id: w.id }, data: { active: false } });
    await from('2026-01-01');
  });

  it('refuses clock times still to come, the same twice, and a long shift not confirmed', async () => {
    const w = await worker();
    const today = new Date(Date.now() + 2 * 3_600_000).toISOString().slice(0, 10);
    // Into tomorrow morning, which hasn't come.
    expect((await clock(today, w.id, '00:00', '23:59')).body.error.message).toMatch(/hasn't come yet/);
    expect((await clock(MON, w.id, '07:00', '07:00')).body.error.message).toMatch(/same/);
    expect((await clock(MON, w.id, '16:00', '07:00', { night: true })).body.error.message).toMatch(/15 h/);
    expect(await prisma.clockTime.count({ where: { recipientId: w.id } })).toBe(0);
    expect((await clock(MON, w.id, '16:00', '07:00', { long: true, night: true })).status).toBe(200);
  });

  it('takes a time out before the time in only as a night shift HR says it is', async () => {
    const w = await worker();
    const kept = async () => (await hr<{ people: Array<{ recipient: { id: string }; clockIn: string; clockOut: string; night: boolean }> }>('GET', `/clock-times/${MON}`)).body.people.find((p) => p.recipient.id === w.id);
    for (const more of [{}, { night: false }, { long: true }]) {
      const res = await clock(MON, w.id, '22:00', '06:00', more);
      expect([res.status, res.body.error.message]).toEqual([400, expect.stringMatching(/: the time out is before the time in\. Fix it, or say it is a night shift\.$/)]);
    }
    expect((await clock(MON, w.id, '07:00', '07:00', { night: true })).status, 'the same time is never a whole day').toBe(400);
    for (const time of ['24:00', '0700', '7:00']) expect((await clock(MON, w.id, time, null)).status, time).toBe(400);
    expect(await prisma.clockTime.count({ where: { recipientId: w.id } })).toBe(0);
    expect((await clock(MON, w.id, '22:00', '06:00', { night: true })).status).toBe(200);
    expect(await kept()).toMatchObject({ clockIn: '22:00', clockOut: '06:00', night: true });
    // Said of an ordinary day, it changes nothing.
    expect((await clock(MON, w.id, '07:00', '16:00', { night: true })).status).toBe(200);
    expect(await kept()).toMatchObject({ clockOut: '16:00', night: false, atWorkMinutes: 480 });
    expect((await wm('PUT', `/clock-times/${MON}`, { people: [{ recipientId: w.id, clockIn: '22:00', clockOut: '06:00', night: true }] })).status).toBe(403);
  });

  it('someone who has left can have their last day clocked and approved', async () => {
    const w = await worker();
    await job([{ name: 'A', crew: [{ recipientId: w.id, plannedHours: 8, hoursPerDay: 8 }] }]);
    const card = await open(w.id, MON);
    await fill(w.api, card, [[8, 'FINISHED']]);
    await admin('PATCH', `/recipients/${w.id}`, { active: false });
    const day = await hr<{ people: Array<{ recipient: { id: string } }> }>('GET', `/clock-times/${MON}`);
    expect(day.body.people.some((p) => p.recipient.id === w.id)).toBe(true);
    await clock(MON, w.id, '07:00', '16:00');
    expect((await approve(card)).status).toBe(200);
  });

  it('taking someone off a job works out its progress again, and frees the next', async () => {
    const [a, b] = [await worker(), await worker()];
    const j = await job([
      { name: 'A', crew: [{ recipientId: a.id, plannedHours: 8, hoursPerDay: 8 }, { recipientId: b.id, plannedHours: 8, hoursPerDay: 8 }] },
      { name: 'B', after: 'A', crew: [{ recipientId: a.id, plannedHours: 8 }] },
    ]);
    await agreed(a, MON, [[8, 'FINISHED']]);
    expect((await step(j.step('A'))).progress).toBe(50);
    await admin('PUT', `/project-steps/${j.step('A')}/crew`, { crew: [{ recipientId: a.id, plannedHours: 8, hoursPerDay: 8 }] });
    expect((await step(j.step('A'))).progress).toBe(100);
    // Nobody left on it is not the same as done.
    const c = await worker();
    const k = await job([{ name: 'A', crew: [{ recipientId: c.id, plannedHours: 16, hoursPerDay: 8 }] }]);
    await agreed(c, MON, [[8, 'MORE_NEEDED', 8]]);
    await admin('PUT', `/project-steps/${k.step('A')}/crew`, { crew: [] });
    expect((await step(k.step('A'))).progress).toBe(50);
  });

  it('a finished job can be reworked', async () => {
    const w = await worker();
    const j = await job([{ name: 'A', crew: [{ recipientId: w.id, plannedHours: 8, hoursPerDay: 8 }] }]);
    const rework = (api = admin, reason = 'Weld failed') => api<Err>('POST', `/project-steps/${j.step('A')}/rework`, { recipientId: w.id, hours: 4, reason });
    expect((await rework()).body.error.message).toMatch(/isn't finished/);
    await agreed(w, MON, [[8, 'FINISHED']]);
    expect(await step(j.step('A'))).toMatchObject({ progress: 100, actualEnd: new Date(MON) });
    expect((await rework(w.api)).status).toBe(403);
    expect((await rework(admin, ' ')).status).toBe(400);
    expect((await admin('POST', `/project-steps/${j.step('A')}/rework`, { recipientId: w.id, hours: 1.234, reason: 'x' })).status).toBe(400);
    expect((await rework()).status).toBe(200);
    expect(await step(j.step('A'))).toMatchObject({ progress: 67, actualEnd: null });
    // The project's forecast has the rework too.
    expect((await prisma.projectStepCrew.findFirstOrThrow({ where: { stepId: j.step('A') } })).plannedHours.toNumber()).toBe(12);
    await tick(TUE);
    expect((await cardOf(w.id, TUE)).lines.map((l) => [l.stepName, l.plannedMinutes])).toEqual([['A', 240]]);
    await agreed(w, TUE, [[4, 'FINISHED']]);
    expect(await step(j.step('A'))).toMatchObject({ progress: 100, actualEnd: new Date(TUE) });
  });

  it('work finished with no hours ends on its day, and counts when the crew changes', async () => {
    const [a, b] = [await worker(), await worker()];
    const j = await job([{ name: 'A', crew: [{ recipientId: a.id, plannedHours: 8, hoursPerDay: 8 }, { recipientId: b.id, plannedHours: 8, hoursPerDay: 8 }] }]);
    await agreed(a, MON, [[0, 'FINISHED', null, 'Already done']]);
    await admin('PUT', `/project-steps/${j.step('A')}/crew`, { crew: [{ recipientId: a.id, plannedHours: 8, hoursPerDay: 8 }] });
    expect(await step(j.step('A'))).toMatchObject({ progress: 100, actualEnd: new Date(MON) });
  });

  it('weekend work goes out on its day, once, with its hours, and never counts as a day with no work', async () => {
    const w = await worker();
    const j = await job([{ name: 'A', crew: [{ recipientId: w.id, plannedHours: 20, hoursPerDay: 8 }] }, { name: 'B', crew: [{ recipientId: w.id, plannedHours: 20 }] }]);
    const sat = '2026-03-07';
    const at = (time: string) => new Date(`${sat}T${time}:00Z`);
    const { id: adminId } = await prisma.user.findUniqueOrThrow({ where: { email: ADMIN_EMAIL } });
    const give = (name: string, hours: number | null, now: Date) => ProjectScheduleService.setDayOffWork(j.step(name),
      { workDate: sat, people: hours === null ? [] : [{ recipientId: w.id, hours }] }, { id: adminId, manageAll: true }, undefined, now);
    await give('A', 5, new Date('2026-03-04T08:00:00Z'));
    await give('A', 4, new Date('2026-03-04T09:00:00Z'));
    // 06:30 in South Africa: the day hasn't begun.
    await tickJobCards(at('04:30'));
    const where = { recipientId: w.id, workDate: new Date(sat) };
    expect(await prisma.jobCard.count({ where })).toBe(0);
    // Two backends at once.
    await Promise.all([tickJobCards(at('05:30')), tickJobCards(at('05:30'))]);
    await tickJobCards(at('05:35'));
    const card = await cardOf(w.id, sat);
    expect(card.lines.map((l) => [l.stepName, l.plannedMinutes, l.added])).toEqual([['A', 240, false]]);
    expect(card).toMatchObject({ extra: true, overbookedMinutes: 0, unallocatedMinutes: 0, provisional: true });
    // It closes when Monday does.
    expect((await prisma.jobCard.findFirstOrThrow({ where })).dueAt.toISOString()).toBe('2026-03-09T22:00:00.000Z');
    // More work joins it until it is sent; what is on it stays.
    await give('B', 2, at('06:00'));
    await tickJobCards(at('06:05'));
    expect((await cardOf(w.id, sat)).lines.map((l) => [l.stepName, l.plannedMinutes])).toEqual([['A', 240], ['B', 120]]);
    for (const hours of [6, null]) await expect(give('A', hours, at('06:10'))).rejects.toThrow(/already on .* job card/);
    await prisma.jobCard.updateMany({ where, data: { status: 'SUBMITTED' } });
    expect((await busyOf(w.id, sat))!.unallocatedDays).toBe(0);
  });

  it('weekend work on a job finished or cancelled since, or by someone taken off it, does not go out', async () => {
    const [w, off] = [await worker(), await worker()];
    const crew = [w, off].map((x) => ({ recipientId: x.id, plannedHours: 20 }));
    const j = await job([{ name: 'A', crew }, { name: 'B', crew }, { name: 'C', crew }]);
    const sat = '2030-01-05';
    const give = (name: string) => admin('PUT', `/project-steps/${j.step(name)}/day-off-work`, { workDate: sat, people: [w, off].map((x) => ({ recipientId: x.id, hours: 2 })) });
    for (const name of ['A', 'B', 'C']) expect((await give(name)).status).toBe(200);
    await prisma.projectStep.update({ where: { id: j.step('A') }, data: { progress: 100 } });
    expect((await admin('PUT', `/project-steps/${j.step('B')}/crew`, { crew: [crew[0]] })).status).toBe(200);
    const took = () => prisma.dayOffWork.findMany({ where: { recipientId: off.id }, select: { stepId: true } });
    expect((await took()).map((x) => x.stepId).sort()).toEqual([j.step('A'), j.step('C')].sort());
    await giveOutDayOffWork(new Date(`${sat}T06:00:00Z`));
    const on = async (id: string) => (await cardOf(id, sat)).lines.map((l) => l.stepName);
    expect([await on(w.id), await on(off.id)]).toEqual([['B', 'C'], ['C']]);
    await prisma.jobCard.deleteMany({ where: { workDate: new Date(sat) } });
    // The job called off before the day: no card at all.
    expect((await admin('PATCH', `/project-schedules/${j.scheduleId}`, { status: 'CANCELLED', reason: 'Called off' })).status).toBe(200);
    await giveOutDayOffWork(new Date(`${sat}T06:00:00Z`));
    expect(await prisma.jobCard.count({ where: { workDate: new Date(sat) } })).toBe(0);
  });

  it("only the project's manager, Admin or a stand-in gives out weekend work", async () => {
    const w = await worker();
    const j = await job([{ name: 'A', crew: [{ recipientId: w.id, plannedHours: 8 }] }]);
    const body = { workDate: '2030-01-05', people: [{ recipientId: w.id, hours: 4 }] };
    const give = (api: Api) => api<Err & { steps: Array<{ name: string; dayOffWork: object[] }> }>('PUT', `/project-steps/${j.step('A')}/day-off-work`, body);
    // Their own person, HR and the Timekeeper: none may (I-2).
    for (const api of [w.api, hr, timekeeper]) expect((await give(api)).status).toBe(403);
    const pm = await user(`pm${++n}`, 'VIEWER');
    await prisma.project.update({ where: { projectNumber: j.projectNumber }, data: { managerId: pm.id } });
    const res = await give(pm.api);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.steps[0]!.dayOffWork).toEqual([expect.objectContaining({ workDate: '2030-01-05', recipientId: w.id, hours: '4.00' })]);
    expect((await give(admin)).status).toBe(200);
    // The Workshop Manager stands in for an absent Project Manager (ADR-093).
    expect((await give(wm)).status).toBe(200);
  });

  it('taking someone off a crew waits for cards going out', async () => {
    const w = await worker();
    const j = await job([{ name: 'A', crew: [{ recipientId: w.id, plannedHours: 8 }] }]);
    let done = false;
    let off: ReturnType<typeof admin> | undefined;
    // Held as a tick holds it while it gives out cards.
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('afrinov:job-cards'))::text`;
      off = admin('PUT', `/project-steps/${j.step('A')}/crew`, { crew: [] }).then((r) => { done = true; return r; });
      await new Promise((r) => setTimeout(r, 700));
      expect(done).toBe(false);
    });
    expect((await off!).status).toBe(200);
    expect(await prisma.projectStepCrew.count({ where: { stepId: j.step('A') } })).toBe(0);
  });

  it('weekend work is refused where it could not be done or would change a plan', async () => {
    const [w, stranger] = [await worker(), await worker()];
    const j = await job([{ name: 'A', crew: [{ recipientId: w.id, plannedHours: 8 }] }, { name: 'B', crew: [{ recipientId: w.id, plannedHours: 8 }] }]);
    const give = async (workDate: string, people: object[], name = 'A') => {
      const r = await admin<Err>('PUT', `/project-steps/${j.step(name)}/day-off-work`, { workDate, people });
      return [r.status, r.body.error?.message ?? ''];
    };
    const [me, sat] = [{ recipientId: w.id, hours: 4 }, '2030-01-12'];
    expect(await give('2030-01-07', [me])).toEqual([400, expect.stringMatching(/is a working day/)]);
    expect(await give('2026-03-07', [me])).toEqual([400, expect.stringMatching(/deadline .* has passed/)]);
    expect(await give('2025-12-06', [me])).toEqual([400, expect.stringMatching(/don't cover that day/)]);
    expect(await give(sat, [{ recipientId: stranger.id, hours: 4 }])).toEqual([400, expect.stringMatching(/add them to its crew first/)]);
    expect(await give(sat, [me, me])).toEqual([400, expect.stringMatching(/once/)]);
    for (const hours of [0, -1, 25, 1.005]) expect((await give(sat, [{ ...me, hours }]))[0]).toBe(400);
    expect((await give(sat, [{ ...me, hours: 14 }], 'B'))[0]).toBe(200);
    expect(await give(sat, [{ ...me, hours: 11 }])).toEqual([400, expect.stringMatching(/more than 24 hours/)]);
    await prisma.projectStep.update({ where: { id: j.step('B') }, data: { progress: 100 } });
    expect(await give(sat, [me], 'B')).toEqual([400, expect.stringMatching(/is finished/)]);
    const { id: userId } = await prisma.user.findUniqueOrThrow({ where: { email: ADMIN_EMAIL } });
    await prisma.absence.create({ data: { recipientId: w.id, workDate: new Date(sat), kind: 'LEAVE', markedById: userId } });
    expect(await give(sat, [me])).toEqual([409, expect.stringMatching(/marked on leave/)]);
    await expect(prisma.dayOffWork.create({ data: { stepId: j.step('A'), recipientId: w.id, workDate: new Date(sat), minutes: 0, setById: userId } })).rejects.toThrow(/day_off_work_minutes_check/);
    await prisma.dayOffWork.deleteMany({ where: { recipientId: w.id } });
  });

  it('once job cards have started, nobody records hours without one, not even their own', async () => {
    const w = await user(`tk${++n}`, 'TIMEKEEPER');
    const r = await admin<{ id: string }>('POST', '/recipients', { name: `tk${n} ${run}`, type: 'WORKER', labourRateId: rate, userId: w.id });
    const record = (day: string) => w.api<Err>('POST', '/timesheets', { recipientId: r.body.id, workDate: day, clockIn: `${day}T07:00`, clockOut: `${day}T11:00`, entries: [{ start: `${day}T07:00`, end: `${day}T11:00`, activityId: activity }] });
    const res = await record('2026-03-14');
    expect([res.status, res.body.error.message]).toEqual([409, expect.stringMatching(/Job cards cover this day/)]);
    expect((await record('2025-12-30')).status, 'a day before they started').toBe(201);
    // One recorded before the start date was set says so.
    await from('');
    expect((await record('2026-03-14')).status).toBe(201);
    await from('2026-01-01');
    expect((await record('2026-03-14')).body.error.message).toMatch(/already recorded/);
  });

  it('a report covers at most 184 days', async () => {
    const get = (to: string) => wm('GET', `/job-cards/timesheets?from=2026-03-01&to=${to}`);
    expect((await get('2026-08-31')).status).toBe(200);
    expect((await get('2026-09-01')).status).toBe(400);
  });

  it('a job cancelled while its cards are out still takes the hours worked', async () => {
    const w = await worker();
    const crew = [{ recipientId: w.id, plannedHours: 20, hoursPerDay: 4 }];
    const j = await job([{ name: 'A', crew }]);
    await job([{ name: 'Z', crew }]);
    const card = await open(w.id, MON);
    await fill(w.api, card, [[4, 'MORE_NEEDED', 16], [4, 'MORE_NEEDED', 16]]);
    await clock(MON, w.id, '07:00', '16:00');
    expect((await admin('PATCH', `/project-schedules/${j.scheduleId}`, { status: 'CANCELLED', reason: 'Called off' })).status).toBe(200);
    expect((await approve(card)).status).toBe(200);
    expect((await prisma.timeEntry.aggregate({ where: { stepId: j.step('A') }, _sum: { minutes: true } }))._sum.minutes).toBe(240);
  });

  it("nobody records or sends someone else's hours without a card", async () => {
    const w = await worker();
    const day = '2026-03-14';
    const times = { clockIn: `${day}T07:00`, clockOut: `${day}T11:00`, entries: [{ start: `${day}T07:00`, end: `${day}T11:00`, activityId: activity }] };
    const body = { recipientId: w.id, workDate: day, ...times };
    for (const api of [wm, timekeeper, admin]) expect((await api('POST', '/timesheets', body)).status).toBe(403);
    // Nor send on one left as a draft from before job cards started; it can be deleted.
    await from('');
    const made = await timekeeper<{ id: string }>('POST', '/timesheets', body);
    expect(made.status).toBe(201);
    await from('2026-01-01');
    for (const api of [wm, timekeeper, admin]) {
      expect((await api('PUT', `/timesheets/${made.body.id}`, times)).status).toBe(403);
      expect((await api('POST', `/timesheets/${made.body.id}/submit`)).status).toBe(403);
    }
    expect((await timekeeper('DELETE', `/timesheets/${made.body.id}`)).status).toBe(204);
  });

  it('hours recorded without a card move the job, which is done only when they say so', async () => {
    const w = await worker();
    const j = await job([{ name: 'A', crew: [{ recipientId: w.id, plannedHours: 4, hoursPerDay: 4 }] }]);
    const day = '2026-03-07';
    await from('');
    const made = await timekeeper<{ id: string }>('POST', '/timesheets', { recipientId: w.id, workDate: day, clockIn: `${day}T07:00`, clockOut: `${day}T11:00`, entries: [{ start: `${day}T07:00`, end: `${day}T11:00`, stepId: j.step('A') }] });
    await timekeeper('POST', `/timesheets/${made.body.id}/submit`);
    await from('2026-01-01');
    expect((await clock(day, w.id, '07:00', '11:00')).status).toBe(200);
    expect((await wm('POST', `/timesheets/${made.body.id}/approve`)).status).toBe(200);
    expect((await step(j.step('A'))).progress).toBe(99);
    await agreed(w, '2026-03-09', [[0, 'FINISHED', null, 'Finished on Saturday']]);
    expect((await step(j.step('A'))).progress).toBe(100);
    expect((await wm('POST', `/timesheets/${made.body.id}/reopen`, { reason: 'Wrong' })).status).toBe(200);
  });

  describe('a day recorded without a card', () => {
    const day = '2026-03-04';
    interface Recorded { id: string; status: string; clockIn: string; clockOut: string; note: string | null; holdUp: string | null; hrClock: { in: string; out: string | null } | null }
    async function sent(id: string, start = '07:00', end = '15:00', on = day) {
      await from('');
      const made = await timekeeper<Recorded>('POST', '/timesheets', {
        recipientId: id, workDate: on, clockIn: `${on}T${start}`, clockOut: `${on}T${end}`, entries: [{ start: `${on}T${start}`, end: `${on}T${end}`, activityId: activity }],
      });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      expect((await timekeeper('POST', `/timesheets/${made.body.id}/submit`)).status).toBe(200);
      await from('2026-01-01');
      return made.body.id;
    }
    const read = async (id: string) => (await wm<Recorded>('GET', `/timesheets/${id}`)).body;
    const decide = async (id: string) => {
      const r = await wm<Recorded & Err>('POST', `/timesheets/${id}/approve`);
      return [r.status, r.status === 200 ? r.body.status : r.body.error.message];
    };
    const listed = async (id: string) => (await hr<{ people: Array<{ recipient: { id: string }; locked: boolean }> }>('GET', `/clock-times/${day}`)).body.people.find((p) => p.recipient.id === id);

    it('waits for HR, a clock-out, hours that fit and times inside, then keeps what HR has', async () => {
      const w = await worker();
      const id = await sent(w.id);
      const waits = async (why: RegExp) => {
        expect(await decide(id)).toEqual([409, expect.stringMatching(why)]);
        expect((await wm<Recorded[]>('GET', '/timesheets/waiting')).body.find((d) => d.id === id)!.holdUp).toMatch(why);
        expect((await timesheetReport({ from: day, to: day, recipientId: w.id })).rows[0]!.note).toMatch(why);
      };
      await waits(/HR hasn't loaded the clock times/);
      expect((await clock(day, w.id, '07:00', null)).status).toBe(200);
      await waits(/No clock-out/);
      expect((await clock(day, w.id, '07:00', '15:00')).status).toBe(200);
      await waits(/8 h worked, but only 7 h clocked less lunch/);
      expect((await clock(day, w.id, '07:05', '17:00')).status).toBe(200);
      await waits(/outside HR's clock times, 07:05 to 17:00/);
      expect((await clock(day, w.id, '06:55', '16:04')).status).toBe(200);
      expect(await read(id)).toMatchObject({ holdUp: null, clockIn: `${day}T07:00`, hrClock: { in: `${day}T06:55`, out: `${day}T16:04` } });
      expect(await decide(id)).toEqual([200, 'APPROVED']);
      expect(await read(id)).toMatchObject({ clockIn: `${day}T06:55`, clockOut: `${day}T16:04`, holdUp: null, hrClock: null });
      // Approved on these, so they stay until it is reopened.
      expect((await listed(w.id))!.locked).toBe(true);
      expect((await clock(day, w.id, '07:00', '10:00')).body.error.message).toMatch(/is approved, so the clock times stay/);
      expect((await wm('POST', `/timesheets/${id}/reopen`, { reason: 'Wrong day' })).status).toBe(200);
      expect((await clock(day, w.id, '07:00', '10:00')).status).toBe(200);
    });

    it('says so when the clock times run late and nobody said why', async () => {
      const w = await worker();
      const id = await sent(w.id, '16:00', '23:00');
      expect((await clock(day, w.id, '16:00', '00:30', { night: true })).status).toBe(200);
      expect(await decide(id)).toEqual([200, 'APPROVED']);
      expect((await read(id)).note).toBe('Approved with no reason given for running late.');
    });

    it('refuses clock times that run into the next day recorded', async () => {
      const w = await worker();
      const id = await sent(w.id, '16:00', '22:00');
      await sent(w.id, '05:00', '08:00', '2026-03-05');
      expect((await clock(day, w.id, '16:00', '05:30', { night: true })).status).toBe(200);
      expect(await decide(id)).toEqual([400, expect.stringMatching(/overlaps the day recorded for 2026-03-05/)]);
    });

    it('leaves a day approved before the rule as it is, and HR can still load its times once', async () => {
      const w = await worker();
      const id = await sent(w.id);
      await prisma.timesheet.update({ where: { id }, data: { status: 'APPROVED', decidedAt: new Date() } });
      expect((await clock(day, w.id, '07:00', '16:00')).status).toBe(200);
      expect(await read(id)).toMatchObject({ status: 'APPROVED', clockOut: `${day}T15:00` });
      expect((await clock(day, w.id, '07:00', '12:00')).status).toBe(409);
    });

    it('lets HR load the times of someone who has left since', async () => {
      const w = await worker();
      const id = await sent(w.id);
      await prisma.recipient.update({ where: { id: w.id }, data: { active: false } });
      expect(await listed(w.id)).toBeDefined();
      expect((await clock(day, w.id, '07:00', '16:00')).status).toBe(200);
      expect(await decide(id)).toEqual([200, 'APPROVED']);
    });

    it('is never approved on times HR is changing at that moment', async () => {
      const w = await worker();
      const id = await sent(w.id);
      expect((await clock(day, w.id, '07:00', '16:00')).status).toBe(200);
      const [decided, changed] = await Promise.all([decide(id), clock(day, w.id, '07:00', '12:00')]);
      // Whichever came first, the other is refused.
      expect([decided[0], changed.status].sort()).toEqual([200, 409]);
    });
  });

  it('a job someone else finished is done with no hours', async () => {
    const w = await worker();
    const j = await job([{ name: 'A', crew: [{ recipientId: w.id, plannedHours: 8, hoursPerDay: 8 }] }]);
    const card = await open(w.id, MON);
    expect(card.lines[0]!.plannedMinutes).toBe(480);
    await agreed(w, MON, [[0, 'FINISHED']]);
    expect((await step(j.step('A'))).progress).toBe(100);
  });

  it('a reason is asked for only over plan, from the first minute, and only to send', async () => {
    const w = await worker();
    await job([{ name: 'A', crew: [{ recipientId: w.id, plannedHours: 7, hoursPerDay: 7 }] }]);
    const card = await open(w.id, MON);
    const again = () => prisma.jobCard.update({ where: { id: card.id }, data: { status: 'OPEN' } });
    // 7 h 1 min, as it is typed.
    for (const reason of [null, '', '   ']) {
      const res = await fill(w.api, card, [[7.02, 'FINISHED', null, reason]]);
      expect([res.status, res.body.error.message]).toEqual([400, expect.stringMatching(/A: it took .* longer than planned\. Say why\./)]);
    }
    expect((await fill(w.api, card, [[7.02, 'FINISHED']], { send: false })).status, 'saved for later').toBe(200);
    const fine: Told[] = [[7, 'FINISHED'], [6.98, 'FINISHED'], [1, 'FINISHED'], [0, 'FINISHED'], [0, 'NOT_STARTED'], [2, 'MORE_NEEDED', 50], [7.02, 'FINISHED', null, 'Plate arrived bent']];
    for (const line of fine) {
      expect((await fill(w.api, card, [line])).status, JSON.stringify(line)).toBe(200);
      await again();
    }
  });

  it('a timesheet sent under the rule before still loads and is approved, whatever reasons it has', async () => {
    const w = await worker();
    await job([{ name: 'A', crew: [{ recipientId: w.id, plannedHours: 4, hoursPerDay: 4 }] }, { name: 'B', crew: [{ recipientId: w.id, plannedHours: 4, hoursPerDay: 4 }] }]);
    const card = await open(w.id, MON);
    // 15 minutes over with none, as was allowed, and one under plan, as was asked for.
    await fill(w.api, card, [[4.25, 'FINISHED'], [2, 'FINISHED', null, 'Quicker than planned']], { send: false });
    const { userId } = await prisma.recipient.findUniqueOrThrow({ where: { id: w.id } });
    await prisma.jobCard.update({ where: { id: card.id }, data: { status: 'SUBMITTED', submittedById: userId, submittedAt: new Date() } });
    await clock(MON, w.id, '18:00', '02:00', { night: true });
    expect(await cardOf(w.id, MON)).toMatchObject({ lateWithNoReason: true, lines: [{ reason: null }, { reason: 'Quicker than planned' }] });
    expect((await approve(card)).status).toBe(200);
    expect((await prisma.timesheet.findFirstOrThrow({ where: { recipientId: w.id } })).note).toBe('Approved with no reason given for running late. On its jobs: Quicker than planned');
  });

  it('closes an unsent card at the time Settings give, and one already out keeps its deadline', async () => {
    const cutOff = (value: string) => prisma.setting.updateMany({ where: { key: 'projects.jobCardCutOff' }, data: { value } });
    const w = await worker();
    const dueOf = async (day: string) => (await prisma.jobCard.findUniqueOrThrow({ where: { recipientId_workDate: { recipientId: w.id, workDate: new Date(day) } } })).dueAt.toISOString();
    const [THU, FRI, NEXT] = ['2026-03-12', '2026-03-13', '2026-03-16'];
    try {
      await tick(THU);
      await cutOff('12:00');
      await tick(FRI);
      // Midnight at the end of Friday, and noon on Monday, by the South African clock.
      expect([await dueOf(THU), await dueOf(FRI)]).toEqual(['2026-03-13T22:00:00.000Z', '2026-03-16T10:00:00.000Z']);
      const statusAt = async (now: string) => { await tickJobCards(new Date(now)); return (await cardOf(w.id, FRI)).status; };
      expect(await statusAt(`${NEXT}T09:59:00Z`)).toBe('OPEN');
      expect(await statusAt(`${NEXT}T10:00:00Z`)).toBe('CLOSED');
      expect(await cardOf(w.id, FRI)).toMatchObject({ bookedMinutes: 0 });
      const early = await admin<Err>('PATCH', '/settings', { updates: { 'projects.jobCardCutOff': '05:00' } });
      expect([early.status, JSON.stringify(early.body)]).toEqual([400, expect.stringMatching(/from 06:00 to 24:00/)]);
    } finally {
      await cutOff('24:00');
    }
  });

  it('a sent timesheet is taken back by its own person, until it is decided', async () => {
    const [w, other] = [await worker(), await worker()];
    await job([{ name: 'A', crew: [{ recipientId: w.id, plannedHours: 8, hoursPerDay: 8 }] }]);
    const card = await open(w.id, MON);
    expect((await fill(w.api, card, [[8, 'FINISHED']])).body.canTakeBack).toBe(true);
    // Sent in time, so it is open again, even past its first cut-off.
    await prisma.jobCard.update({ where: { id: card.id }, data: { dueAt: new Date(Date.now() - 1000) } });
    expect((await other.api('POST', `/job-cards/${card.id}/take-back`)).status).toBe(404);
    expect((await wm('POST', `/job-cards/${card.id}/take-back`)).status).toBe(403);
    expect((await w.api<Card>('POST', `/job-cards/${card.id}/take-back`)).body.status).toBe('OPEN');
    expect((await fill(w.api, card, [[8, 'FINISHED']])).status).toBe(200);
    await clock(MON, w.id, '07:00', '16:00');
    const race = await Promise.all([approve(card), w.api('POST', `/job-cards/${card.id}/take-back`)]);
    expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('shows its person every card still to fill in, however old', async () => {
    const w = await worker();
    for (let i = 1; i <= 12; i++) {
      const day = new Date(Date.UTC(2026, 3, i));
      await prisma.jobCard.create({ data: { recipientId: w.id, workDate: day, dayMinutes: 480, status: 'CLOSED', dueAt: day } });
    }
    const oldest = await prisma.jobCard.findFirstOrThrow({ where: { recipientId: w.id }, orderBy: { workDate: 'asc' } });
    const ids = async () => (await w.api<{ cards: Card[] }>('GET', '/job-cards/mine')).body.cards.map((c) => c.id);
    expect(await ids()).not.toContain(oldest.id);
    await wm('POST', `/job-cards/${oldest.id}/reopen`, { reason: 'Was here' });
    expect(await ids()).toContain(oldest.id);
  });

  it('asks once why a day ran past midnight when it is sent, and tells the approver when it was not given', async () => {
    const w = await worker();
    await job([{ name: 'A', crew: [{ recipientId: w.id, plannedHours: 40, hoursPerDay: 7 }] }]);
    const card = await open(w.id, MON);
    await clock(MON, w.id, '22:00', '06:00', { night: true });
    expect((await fill(w.api, card, [[7, 'MORE_NEEDED', 33]])).body.error.message).toMatch(/say why it ran late/);
    // Once for the day: the reason on a job doesn't stand for it.
    expect((await fill(w.api, card, [[7, 'MORE_NEEDED', 33, 'Waited for steel']])).status).toBe(400);
    expect((await fill(w.api, card, [[7, 'MORE_NEEDED', 33]], { lateReason: '  ' })).status).toBe(400);
    expect((await fill(w.api, card, [[7, 'MORE_NEEDED', 33]], { lateReason: 'x'.repeat(501) })).status).toBe(400);
    expect((await fill(w.api, card, [[7, 'MORE_NEEDED', 33]], { send: false, lateReason: ' Crane came at 22:00 ' })).body).toMatchObject({ lateReason: 'Crane came at 22:00', mayRunLate: true });
    // Left out, as by a page opened before, it stays.
    expect((await fill(w.api, card, [[7, 'MORE_NEEDED', 33]])).body).toMatchObject({ status: 'SUBMITTED', lateReason: 'Crane came at 22:00', lateWithNoReason: false });
    expect((await approve(card)).status).toBe(200);
    const note = async () => (await prisma.timesheet.findFirstOrThrow({ where: { recipientId: w.id } })).note;
    expect(await note()).toBe('Crane came at 22:00');
    expect((await wm('POST', `/job-cards/${card.id}/reopen`, { reason: 'Check it' })).status).toBe(200);
    expect((await fill(w.api, card, [[7, 'MORE_NEEDED', 33]], { send: false, lateReason: null })).body).toMatchObject({ lateReason: null });
    await clock(MON, w.id, null, null);
    expect((await fill(w.api, card, [[7, 'MORE_NEEDED', 33]])).status).toBe(200);
    await clock(MON, w.id, '22:00', '06:00', { night: true });
    expect((await cardOf(w.id, MON)).lateWithNoReason).toBe(true);
    expect((await approve(card)).status).toBe(200);
    expect(await note()).toMatch(/no reason given/);
  });

  it('a timesheet sent before the clock times, with more hours than they hold, goes back to its person', async () => {
    const w = await worker();
    await job([{ name: 'A', crew: [{ recipientId: w.id, plannedHours: 40, hoursPerDay: 8 }] }]);
    const card = await open(w.id, MON);
    expect((await fill(w.api, card, [[10, 'MORE_NEEDED', 30, 'Stayed late']])).body.status).toBe('SUBMITTED');
    expect((await clock(MON, w.id, '07:00', '16:00')).status).toBe(200);
    const back = await cardOf(w.id, MON);
    expect(back).toMatchObject({ status: 'RETURNED', returnReason: expect.stringMatching(/10 h worked, but only 8 h clocked/) });
    expect(new Date((back as Card & { dueAt: string }).dueAt).getTime()).toBeGreaterThan(Date.now());
    // Put right, it is sent again and approved.
    expect((await fill(w.api, back, [[8, 'MORE_NEEDED', 32]])).body.status).toBe('SUBMITTED');
    expect((await approve(card)).status).toBe(200);
  });

  it('takes off the lunch Settings say, and an approved day keeps the lunch it was approved with', async () => {
    const lunch = (from: string, minutes: number) => Promise.all([
      prisma.setting.updateMany({ where: { key: 'projects.lunchFrom' }, data: { value: from } }),
      prisma.setting.updateMany({ where: { key: 'projects.lunchMinutes' }, data: { value: minutes } }),
    ]);
    const overtimeFrom = (value: string) => prisma.setting.updateMany({ where: { key: 'projects.overtimeFrom' }, data: { value } });
    const [w, idle] = [await worker(), await worker()];
    await job([{ name: 'A', crew: [{ recipientId: w.id, plannedHours: 40, hoursPerDay: 8 }] }]);
    try {
      await lunch('12:30', 30);
      const card = await open(w.id, MON);
      expect((await fill(w.api, card, [[8.5, 'MORE_NEEDED', 31.5, 'Short lunch']])).body.status).toBe('SUBMITTED');
      expect((await clock(MON, w.id, '07:00', '16:00')).status).toBe(200);
      expect((await clock(MON, idle.id, '07:00', '16:00')).status).toBe(200);
      // 07:00 to 16:00 less half an hour holds the 8.5 hours, so it isn't sent back.
      expect(await cardOf(w.id, MON)).toMatchObject({ status: 'SUBMITTED', atWorkMinutes: 510, lunch: { from: '12:30', to: '13:00' }, holdUp: null });
      expect((await approve(card)).status).toBe(200);
      await lunch('12:00', 60);
      // The approved card shows the lunch it was approved with, as its pay does.
      expect(await cardOf(w.id, MON)).toMatchObject({ status: 'APPROVED', atWorkMinutes: 510, lunch: { from: '12:30', to: '13:00' } });
      // So does Clock times, for HR; someone not approved goes by the lunch in force.
      const times = (await hr<{ people: Array<{ recipient: { id: string }; atWorkMinutes: number }> }>('GET', `/clock-times/${MON}`)).body.people;
      expect([w.id, idle.id].map((id) => times.find((p) => p.recipient.id === id)!.atWorkMinutes)).toEqual([510, 480]);
      // And Who is busy counts its overtime by the times it was approved with.
      await overtimeFrom('15:00');
      expect((await busyOf(w.id, MON))!.totals).toMatchObject({ overtimeMinutes: 0, unallocatedMinutes: 0 });
      await overtimeFrom('17:00');
      const report = await timesheetReport({ from: MON, to: MON });
      const row = (id: string) => report.rows.find((r) => r.recipient.id === id);
      expect(row(w.id)).toMatchObject({ paidMinutes: 510 });
      // A day not approved goes by the lunch in force.
      expect(row(idle.id)).toMatchObject({ paidMinutes: 480 });
    } finally {
      await lunch('12:00', 60);
      await overtimeFrom('17:00');
    }
  });

  describe("the project's figures", () => {
    interface Control {
      hours: { booked: string; pending: string; forecast: string; byTrade: Array<{ labourRateId: string; role: string; pending: string; forecast: string }> };
      steps: Array<{ stepId: string; crew: Array<{ recipientId: string; booked: string; pending: string; left: string; forecast: string }> }>;
      spend: { labour: { booked: string; pending: string; forecast: string } };
      signals: Array<{ kind: string; text: string }>;
    }
    const control = async (projectNumber: string, api: Api = admin) => (await api<Control>('GET', `/projects/${projectNumber}/control`)).body;
    const person = (c: Control, stepId: string, id: string) => c.steps.find((s) => s.stepId === stepId)!.crew.find((x) => x.recipientId === id)!;
    const load = async (month: string, id: string) => Number((await wm<{ people: Array<{ recipientId: string; load: string }> }>('GET', `/capacity?month=${month}`)).body.people.find((p) => p.recipientId === id)!.load);

    it('forecast the hours people say are left, and count a sent card as not approved', async () => {
      const w = await worker();
      const j = await job([{ name: 'Weld', crew: [{ recipientId: w.id, plannedHours: 16, hoursPerDay: 8 }] }]);
      const id = j.step('Weld');
      const { hourlyRate } = await prisma.labourRate.findUniqueOrThrow({ where: { id: rate } });
      const rand = (hours: number) => hourlyRate.times(hours).toFixed(2);

      await agreed(w, MON, [[8, 'MORE_NEEDED', 12, 'Frame out of true']]);
      expect(person(await control(j.projectNumber), id, w.id)).toMatchObject({ booked: '8.00', pending: '0.00', left: '12.00', forecast: '20.00' });
      expect((await control(j.projectNumber)).spend.labour).toEqual({ booked: rand(8), pending: '0.00', forecast: rand(20) });
      const notApproved = async () => (await admin<{ daysNotApproved: number }>('GET', '/overtime?month=2026-03')).body.daysNotApproved;
      const before = await notApproved();

      const card = await open(w.id, TUE);
      const told: Told[] = [[10, 'MORE_NEEDED', 2, 'Stayed on to catch up']];
      await fill(w.api, card, told, { send: false });
      expect((await control(j.projectNumber)).hours.pending, 'saved, not sent').toBe('0.00');
      expect((await fill(w.api, card, told)).body.status).toBe('SUBMITTED');
      const sent = await control(j.projectNumber);
      expect(person(sent, id, w.id)).toMatchObject({ booked: '8.00', pending: '10.00', left: '2.00', forecast: '20.00' });
      expect(sent.hours).toMatchObject({ booked: '8.00', pending: '10.00', forecast: '20.00' });
      expect(sent.hours.byTrade.find((x) => x.labourRateId === rate)).toMatchObject({ pending: '10.00', forecast: '20.00' });
      // With no clock times yet: nine ordinary hours and one of overtime.
      expect(sent.spend.labour).toEqual({ booked: rand(8), pending: rand(10.5), forecast: rand(20.5) });
      expect(sent.signals.find((s) => s.kind === 'TIME_WAITING')?.text).toMatch(/^1 timesheet /);
      expect((await control(j.projectNumber, w.api)).spend, 'no rand for the worker').toBeNull();
      expect(await load('2026-03', w.id)).toBe(18);
      expect(await notApproved()).toBe(before + 1);

      await clock(TUE, w.id, '07:00', '18:00');
      expect((await approve(card)).status).toBe(200);
      const done = await control(j.projectNumber);
      expect(person(done, id, w.id)).toMatchObject({ booked: '18.00', pending: '0.00', left: '2.00', forecast: '20.00' });
      expect(done.spend.labour).toEqual({ booked: rand(18.5), pending: '0.00', forecast: rand(20.5) });
      expect(await notApproved()).toBe(before);
      // The two hours left are ahead of them, this month or on its first working day after.
      const now = new Date();
      const months = [0, 1].map((m) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + m, 1)).toISOString().slice(0, 7));
      expect((await load(months[0]!, w.id)) + (await load(months[1]!, w.id))).toBe(2);

      // Reopened and sent again, it counts once.
      expect((await wm('POST', `/job-cards/${card.id}/reopen`, { reason: 'Check the hours' })).status).toBe(200);
      expect(person(await control(j.projectNumber), id, w.id)).toMatchObject({ booked: '8.00', pending: '0.00', left: '12.00' });
      expect((await fill(w.api, card, told)).body.status).toBe('SUBMITTED');
      expect(person(await control(j.projectNumber), id, w.id)).toMatchObject({ booked: '8.00', pending: '10.00', left: '2.00', forecast: '20.00' });
    });

    it('price a sent card to the cent as approving it does', async () => {
      const w = await worker();
      const odd = await prisma.labourRate.create({ data: { role: `Odd rate ${run}`, hourlyRate: '400.00' } });
      await prisma.recipient.update({ where: { id: w.id }, data: { labourRateId: odd.id } });
      const j = await job([{ name: 'A', crew: [{ recipientId: w.id, plannedHours: 16, hoursPerDay: 4 }] }, { name: 'B', crew: [{ recipientId: w.id, plannedHours: 16, hoursPerDay: 4 }] }]);
      const card = await open(w.id, MON);
      // The second job is worked before and after lunch: 28 minutes, then 94, each rounded up.
      expect((await fill(w.api, card, [[4.53, 'MORE_NEEDED', 8, 'Slow'], [2.03, 'MORE_NEEDED', 8, 'Slow']])).body.status).toBe('SUBMITTED');
      const { pending } = (await control(j.projectNumber)).spend.labour;
      await clock(MON, w.id, '07:00', '16:00');
      expect((await approve(card)).status).toBe(200);
      const entries = await prisma.timeEntry.findMany({ where: { timesheet: { recipientId: w.id } } });
      expect(entries.map((e) => e.minutes).sort((a, b) => a - b)).toEqual([28, 94, 272]);
      expect((await control(j.projectNumber)).spend.labour.booked).toBe(pending);
    });

    it('keep the hours of a sent card whose person has lost their trade', async () => {
      const w = await worker();
      const j = await job([{ name: 'Weld', crew: [{ recipientId: w.id, plannedHours: 16, hoursPerDay: 8 }] }]);
      const card = await open(w.id, MON);
      expect((await fill(w.api, card, [[8, 'MORE_NEEDED', 6]])).body.status, 'sent').toBe('SUBMITTED');
      expect((await admin('PATCH', `/recipients/${w.id}`, { labourRateId: null })).status).toBe(200);
      const c = await control(j.projectNumber);
      expect(person(c, j.step('Weld'), w.id)).toMatchObject({ pending: '8.00', left: '6.00', forecast: '14.00' });
      expect(c.hours).toMatchObject({ pending: '8.00', forecast: '14.00' });
      expect(c.hours.byTrade.find((x) => x.role === 'No trade')).toMatchObject({ labourRateId: '', pending: '8.00', forecast: '14.00' });
      expect(c.spend.labour).toEqual({ booked: '0.00', pending: '0.00', forecast: '0.00' });
      expect((await admin('PATCH', `/recipients/${w.id}`, { labourRateId: rate })).status).toBe(200);
      expect((await control(j.projectNumber)).hours.byTrade.map((x) => x.role)).not.toContain('No trade');
    });

    it('take the newest word on a job, and nothing more from someone who has finished', async () => {
      const [a, b] = [await worker(), await worker()];
      const j = await job([{ name: 'Fit', crew: [a, b].map((x) => ({ recipientId: x.id, plannedHours: 16, hoursPerDay: 8 })) }]);
      const id = j.step('Fit');
      // Finished early, though the other hasn't.
      await agreed(a, MON, [[4, 'FINISHED', null, 'Quicker than planned']]);
      expect(person(await control(j.projectNumber), id, a.id)).toMatchObject({ booked: '4.00', left: '0.00', forecast: '4.00' });
      // Monday's still waits when Tuesday's is approved: Tuesday's is the newer word.
      const first = await open(b.id, MON);
      expect((await fill(b.api, first, [[8, 'MORE_NEEDED', 10, 'Slow start']])).body.status).toBe('SUBMITTED');
      await agreed(b, TUE, [[8, 'MORE_NEEDED', 3, 'Got going']]);
      expect(person(await control(j.projectNumber), id, b.id)).toMatchObject({ booked: '8.00', pending: '8.00', left: '3.00', forecast: '19.00' });
    });
  });

  it('weekend work is given out by the deadline of a card already out, not one set since', async () => {
    const cutOff = (value: string) => prisma.setting.updateMany({ where: { key: 'projects.jobCardCutOff' }, data: { value } });
    const [w, none] = [await worker(), await worker()];
    const crew = [w, none].map((p) => ({ recipientId: p.id, plannedHours: 20 }));
    const j = await job([{ name: 'A', crew }, { name: 'B', crew }]);
    const { id: adminId } = await prisma.user.findUniqueOrThrow({ where: { email: ADMIN_EMAIL } });
    const sat = '2026-03-14';
    const give = (name: string, recipientId: string, now: string) => ProjectScheduleService.setDayOffWork(j.step(name),
      { workDate: sat, people: [{ recipientId, hours: 2 }] }, { id: adminId, manageAll: true }, undefined, new Date(now));
    try {
      await cutOff('12:00');
      await give('A', w.id, '2026-03-12T08:00:00Z');
      await tickJobCards(new Date(`${sat}T05:30:00Z`));
      expect((await cardOf(w.id, sat)).lines).toHaveLength(1);
      // Later since: their card still closed at noon on Monday, so more work would never reach it.
      await cutOff('24:00');
      await expect(give('B', w.id, '2026-03-16T10:01:00Z')).rejects.toThrow(/deadline for 2026-03-14 has passed/);
      // Someone with no card has the new deadline.
      await give('B', none.id, '2026-03-16T10:01:00Z');
      await expect(give('A', none.id, '2026-03-16T22:00:00Z')).rejects.toThrow(/deadline for 2026-03-14 has passed/);
    } finally {
      await cutOff('24:00');
    }
  });

  it('migration 106 rolls back, leaving the cards', async () => {
    const before = await prisma.jobCard.count();
    await expect(prisma.$transaction(async (tx) => {
      for (const sql of readFileSync(resolve(process.cwd(), 'prisma/rollbacks/20260101000106_late_reason_and_cut_off.sql'), 'utf8').split(/;\s*$/m).filter((x) => x.replace(/--.*$/gm, '').trim())) await tx.$executeRawUnsafe(sql);
      const [left] = await tx.$queryRaw<[{ n: number; cards: number }]>`SELECT count(*)::int AS n, (SELECT count(*)::int FROM job_cards) AS cards FROM information_schema.columns WHERE table_name = 'job_cards' AND column_name = 'late_reason'`;
      expect(left).toEqual({ n: 0, cards: before });
      expect(await tx.setting.count({ where: { key: 'projects.jobCardCutOff' } })).toBe(0);
      throw new LookedOnly();
    }, { timeout: 30_000 })).rejects.toBeInstanceOf(LookedOnly);
  });

  it('migration 105 rolls back, leaving the cards', async () => {
    const before = await prisma.jobCard.count();
    await expect(prisma.$transaction(async (tx) => {
      for (const sql of readFileSync(resolve(process.cwd(), 'prisma/rollbacks/20260101000105_day_off_work.sql'), 'utf8').split(/;\s*$/m).filter((x) => x.replace(/--.*$/gm, '').trim())) await tx.$executeRawUnsafe(sql);
      const [left] = await tx.$queryRaw<[{ n: number }]>`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_name = 'day_off_work'`;
      expect(left.n).toBe(0);
      expect(await tx.jobCard.count()).toBe(before);
      throw new LookedOnly();
    }, { timeout: 30_000 })).rejects.toBeInstanceOf(LookedOnly);
  });

  it('migration 104 rolls back', async () => {
    await expect(prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(readFileSync(resolve(process.cwd(), 'prisma/rollbacks/20260101000104_lunch_settings.sql'), 'utf8'));
      expect(await tx.setting.count({ where: { key: { in: ['projects.lunchFrom', 'projects.lunchMinutes'] } } })).toBe(0);
      throw new LookedOnly();
    })).rejects.toBeInstanceOf(LookedOnly);
  });

  it('remembers who the people in the clocking file are, by number and name', async () => {
    const [a, b] = [await worker(), await worker()];
    const no = `no${run}`;
    const put = (people: object[], api = hr) => api<{ people: Array<{ personNo: string; name: string; recipientId: string | null }> } & Err>('PUT', '/clocking-people', { people });
    const ours = (r: Awaited<ReturnType<typeof put>>) => r.body.people.filter((p) => p.personNo === no.toUpperCase()).map((p) => [p.name, p.recipientId]);
    expect(ours(await put([{ personNo: no, name: 'Carol  One', recipientId: a.id }, { personNo: no, name: 'Andrew Two', recipientId: null }]))).toEqual([['andrew two', null], ['carol one', a.id]]);
    expect(ours(await put([{ personNo: no.toUpperCase(), name: 'CAROL ONE', recipientId: b.id }]))).toEqual([['andrew two', null], ['carol one', b.id]]);
    expect((await put([{ personNo: no, name: 'x', recipientId: a.id }, { personNo: no, name: 'X', recipientId: b.id }])).status, 'listed twice').toBe(400);
    expect((await put([{ personNo: no, name: 'y', recipientId: randomUUID() }])).status, 'nobody').toBe(400);
    expect((await put([], wm)).status).toBe(403);
    expect((await a.api('GET', '/clocking-people')).status).toBe(403);
  });

  it('migration 103 rolls back', async () => {
    await expect(prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(readFileSync(resolve(process.cwd(), 'prisma/rollbacks/20260101000103_clocking_people.sql'), 'utf8'));
      expect(await tx.$queryRaw`SELECT 1 FROM information_schema.tables WHERE table_name = 'clocking_people'`).toEqual([]);
      throw new LookedOnly();
    })).rejects.toBeInstanceOf(LookedOnly);
  });

  it('migration 102 rolls back', async () => {
    const sql = readFileSync(ROLLBACK, 'utf8').split(/;\s*$/m).map((s) => s.trim()).filter((s) => s.replace(/--.*$/gm, '').trim());
    await expect(prisma.$transaction(async (tx) => {
      for (const s of sql) await tx.$executeRawUnsafe(s);
      const left = await tx.$queryRaw<unknown[]>`SELECT 1 FROM information_schema.columns WHERE (table_name = 'job_card_lines' AND column_name IN ('activity_id', 'added')) OR (table_name = 'job_cards' AND column_name = 'day_off') OR table_name = 'absences'`;
      expect(left).toEqual([]);
      expect(await tx.$queryRaw`SELECT 1 FROM pg_type WHERE typname = 'AbsenceKind'`).toEqual([]);
      expect(await tx.$queryRaw`SELECT 1 FROM pg_constraint WHERE conname = 'job_card_lines_target_check'`).toEqual([]);
      expect(await tx.$queryRaw`SELECT is_nullable FROM information_schema.columns WHERE table_name = 'job_card_lines' AND column_name = 'step_id'`).toEqual([{ is_nullable: 'NO' }]);
      expect((await tx.setting.findUniqueOrThrow({ where: { key: 'projects.jobCardsFrom' } })).description).toMatch(/recording days on Timesheets/);
      throw new LookedOnly();
    }, { timeout: 30_000 })).rejects.toBeInstanceOf(LookedOnly);
  });
});
