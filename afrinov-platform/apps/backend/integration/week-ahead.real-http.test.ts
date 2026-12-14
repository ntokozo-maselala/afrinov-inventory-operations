// The week ahead (ADR-074, C-5): what Who is busy shows for days to come is what
// each morning's cards then give, when everything goes to plan, and asking for
// it writes nothing (I-4).
//
// Run with: npm run test:integration
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tickJobCards } from '../src/modules/project-control/job-card.job.js';
import { planAhead } from '../src/modules/project-control/plan-ahead.js';
import { saToday } from '../src/shared/dates.js';
import { dayKey } from '../src/shared/working-days.js';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';

type Api = ReturnType<typeof client>;
interface Period { from: string; status: string | null; plannedMinutes: number; workedMinutes: number; unallocatedMinutes: number; provisional: boolean; projected: boolean }
interface Workload { scope: string; people: Array<{ recipient: { id: string }; totals: { plannedMinutes: number; provisional: boolean }; periods: Period[] }>; totals: { projectedMinutes: number } }
interface Card { id: string; recipient: { id: string }; lines: Array<{ id: string; stepName: string; plannedMinutes: number }> }

// Monday 1 to Friday 5 June 2026, and the Monday after.
const DAYS = ['2026-06-01', '2026-06-02', '2026-06-03', '2026-06-04', '2026-06-05', '2026-06-08'] as const;
const [MON, , , , FRI, LAST] = DAYS;
const at = (day: string) => new Date(`${day}T05:30:00Z`);
const plus = (day: string, n: number) => dayKey(new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000));

describe('The week ahead over real HTTP', () => {
  const run = runId();
  let server: TestServer;
  let admin: Api;
  let wm: Api;
  let hr: Api;
  let rate: string;
  let n = 0;

  const from = (value: string) => prisma.setting.updateMany({ where: { key: 'projects.jobCardsFrom' }, data: { value } });
  async function user(role: string) {
    const [email, password] = [`it-wa-${++n}-${run}@example.test`, `It-${run}-wa-${n}`];
    const made = await admin<{ id: string }>('POST', '/users', { email, name: `P${n} ${run}`, password, roleNames: [role], mustChangePassword: false });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    return { id: made.body.id, api: client(server.port, await login(server.port, email, password)) };
  }
  async function worker() {
    const u = await user('VIEWER');
    const r = await prisma.recipient.create({ data: { name: `W${n} ${run}`, type: 'WORKER', labourRateId: rate, userId: u.id } });
    return { api: u.api, id: r.id };
  }
  interface NewStep { name: string; after?: string; baselineStart?: string; baselineEnd?: string; crew: Array<{ recipientId: string; plannedHours: number; hoursPerDay?: number }> }
  async function job(start: string, end: string, steps: NewStep[]) {
    await from('');
    const projectNumber = `WA-${run}-${++n}`;
    expect((await admin('POST', '/projects', { projectNumber, name: projectNumber, client: 'A client', status: 'ACTIVE' })).status).toBe(201);
    let s = (await admin<{ id: string; steps: Array<{ id: string; name: string }> }>('POST', `/projects/${projectNumber}/schedules`, { name: 'Main' })).body;
    const id = (name: string) => s.steps.find((x) => x.name === name)!.id;
    for (const { crew, after, ...step } of steps) {
      const made = await admin<typeof s>('POST', `/project-schedules/${s.id}/steps`, { baselineStart: start, baselineEnd: end, ...step, ...(after ? { after: [id(after)] } : {}) });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      s = made.body;
      expect((await admin('PUT', `/project-steps/${id(step.name)}/crew`, { crew })).status).toBe(200);
    }
    expect((await admin('PATCH', `/project-schedules/${s.id}`, { status: 'ACTIVE' })).status).toBe(200);
    await from('2026-01-01');
    return id;
  }
  const cardsOf = async (ids: string[], day: string) => (await wm<{ cards: Card[] }>('GET', `/job-cards/day/${day}`)).body.cards.filter((c) => ids.includes(c.recipient.id));
  /** Each person's work by day, "step minutes". */
  const viewOf = async (ids: string[], day: string, to: string) => {
    const { days } = await planAhead(day, to, at(day));
    return Object.fromEntries(days.filter((d) => ids.includes(d.recipientId)).map((d) => [`${d.workDate} ${ids.indexOf(d.recipientId) + 1}`, d.lines.map((l) => `${l.stepName} ${l.plannedMinutes}`)]));
  };

  beforeAll(async () => {
    server = await startServer({ procurementEnabled: true });
    admin = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    wm = (await user('WORKSHOP_MANAGER')).api;
    hr = (await user('HR')).api;
    rate = (await prisma.labourRate.findFirstOrThrow({ where: { active: true } })).id;
  });
  afterAll(async () => {
    await from('');
    await server?.close();
  });

  it("Monday's view of the week is what each morning then gives out, when all goes to plan", async () => {
    const [a, b] = [await worker(), await worker()];
    const ids = [a.id, b.id];
    await job(MON, FRI, [
      { name: 'Cut', baselineEnd: DAYS[2], crew: [{ recipientId: a.id, plannedHours: 20, hoursPerDay: 8 }] },
      { name: 'Weld', after: 'Cut', baselineStart: DAYS[3], crew: [{ recipientId: a.id, plannedHours: 10, hoursPerDay: 8 }, { recipientId: b.id, plannedHours: 6 }] },
      { name: 'Paint', baselineStart: MON, crew: [{ recipientId: b.id, plannedHours: 15 }] },
    ]);
    const view = await viewOf(ids, MON, LAST);
    expect(Object.keys(view).length, 'a card each on every working day, with work on it or none').toBe(12);
    expect([0, 1, 2, 3, 4].map((i) => view[`${DAYS[i]} 1`])).toEqual([['Cut 480'], ['Cut 480'], ['Cut 240'], ['Weld 480'], ['Weld 120']]);

    const given: typeof view = {};
    const left = new Map([['1 Cut', 1200], ['1 Weld', 600], ['2 Weld', 360], ['2 Paint', 900]]);
    for (const day of DAYS) {
      // The view from that morning still says the same of every day to come.
      expect(await viewOf(ids, day, LAST), `seen on ${day}`).toEqual(Object.fromEntries(Object.entries(view).filter(([k]) => k >= day)));
      await tickJobCards(at(day));
      const cards = await cardsOf(ids, day);
      expect(cards).toHaveLength(2);
      for (const c of cards) {
        const who = ids.indexOf(c.recipient.id);
        given[`${day} ${who + 1}`] = c.lines.map((l) => `${l.stepName} ${l.plannedMinutes}`);
        await prisma.jobCard.update({ where: { id: c.id }, data: { dueAt: new Date(Date.now() + 3_600_000) } });
        const lines = c.lines.map((l) => {
          const key = `${who + 1} ${l.stepName}`;
          left.set(key, left.get(key)! - l.plannedMinutes);
          const more = left.get(key)! > 0;
          return { id: l.id, workedHours: l.plannedMinutes / 60, outcome: more ? 'MORE_NEEDED' : 'FINISHED', leftHours: more ? left.get(key)! / 60 : null, reason: null };
        });
        const sent = await [a, b][who]!.api('PUT', `/job-cards/${c.id}`, { send: true, lines });
        expect(sent.status, JSON.stringify(sent.body)).toBe(200);
        expect((await hr('PUT', `/clock-times/${day}`, { people: [{ recipientId: c.recipient.id, clockIn: '07:00', clockOut: '18:00' }] })).status).toBe(200);
        const approved = await wm('POST', `/job-cards/${c.id}/approve`);
        expect(approved.status, JSON.stringify(approved.body)).toBe(200);
      }
    }
    expect(given).toEqual(view);
    expect([...left.values()]).toEqual([0, 0, 0, 0]);
  });

  it('counts cards still out as done to plan, and leaves out leave', async () => {
    const w = await worker();
    await job(MON, FRI, [{ name: 'Cut', crew: [{ recipientId: w.id, plannedHours: 20, hoursPerDay: 8 }] }]);
    await prisma.jobCard.create({
      data: { recipientId: w.id, workDate: new Date(`${MON}T00:00:00Z`), dayMinutes: 480, dueAt: new Date(Date.now() + 3_600_000),
        lines: { create: [{ position: 1, stepId: (await prisma.projectStep.findFirstOrThrow({ where: { crew: { some: { recipientId: w.id } } } })).id, plannedMinutes: 480 }] } },
    });
    expect((await hr('PUT', '/absences', { recipientId: w.id, kind: 'LEAVE', from: DAYS[1], to: DAYS[1] })).status).toBe(200);
    expect(await viewOf([w.id], MON, FRI)).toEqual({ [`${DAYS[2]} 1`]: ['Cut 480'], [`${DAYS[3]} 1`]: ['Cut 240'], [`${FRI} 1`]: [] });
  });

  it("shows a morning's cards as they will go out, an earlier one not sent among them", async () => {
    const w = await worker();
    await job(MON, '2026-06-12', [{ name: 'Cut', crew: [{ recipientId: w.id, plannedHours: 12, hoursPerDay: 8 }] }]);
    await tickJobCards(at(FRI));
    expect((await cardsOf([w.id], FRI))[0]!.lines).toMatchObject([{ plannedMinutes: 480 }]);
    // On the Saturday it still counts as done to plan; on Monday morning, not sent, its hours are given again.
    expect((await viewOf([w.id], '2026-06-06', LAST))[`${LAST} 1`]).toEqual(['Cut 240']);
    const seen = (await viewOf([w.id], LAST, LAST))[`${LAST} 1`];
    await tickJobCards(at(LAST));
    expect((await cardsOf([w.id], LAST))[0]!.lines.map((l) => `${l.stepName} ${l.plannedMinutes}`)).toEqual(seen);
    expect(seen).toEqual(['Cut 480']);
  });

  it('shows days to come on Who is busy, provisional, to each only whom they may see, and writes nothing', async () => {
    const [me, other] = [await worker(), await worker()];
    const today = saToday();
    const [first, last] = [plus(today, 1), plus(today, 14)];
    const id = await job(first, last, [{ name: 'Cut', crew: [me, other].map((x) => ({ recipientId: x.id, plannedHours: 12, hoursPerDay: 8 })) }]);
    const counted = async () => [await prisma.jobCard.count(), await prisma.jobCardLine.count(), await prisma.auditLogEntry.count(), await prisma.projectStep.findUniqueOrThrow({ where: { id: id('Cut') } })];
    const before = await counted();

    const busy = async (api: Api, more = '') => {
      const res = await api<Workload>('GET', `/job-cards/workload?from=${first}&to=${last}${more}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return res.body;
    };
    // One person: everyone in the test database is more than a page.
    const all = await busy(wm, `&recipientId=${me.id}`);
    const mine = all.people.find((p) => p.recipient.id === me.id)!;
    expect(mine.totals).toMatchObject({ plannedMinutes: 720, provisional: true });
    expect(mine.periods.filter((p) => p.plannedMinutes).map((p) => [p.plannedMinutes, p.unallocatedMinutes])).toEqual([[480, 0], [240, 240]]);
    expect(mine.periods.every((p) => p.projected && p.provisional && p.status === null && p.workedMinutes === 0)).toBe(true);
    expect([all.scope, all.totals.projectedMinutes]).toEqual(['all', 720]);
    const own = await busy(me.api, `&recipientId=${other.id}`);
    expect([own.scope, own.people.map((p) => p.recipient.id)]).toEqual(['own', [me.id]]);

    // Everyone's preview of a day is the same.
    const day = mine.periods.find((p) => p.plannedMinutes === 240)!.from;
    const { preview } = (await wm<{ preview: Array<{ recipient: { id: string }; plannedMinutes: number }> }>('GET', `/job-cards/day/${day}`)).body;
    expect(preview.find((p) => p.recipient.id === me.id)!.plannedMinutes).toBe(240);
    expect(await counted()).toEqual(before);

    // No further ahead than the plan is walked.
    const far = plus(today, 185);
    expect((await wm<Workload>('GET', `/job-cards/workload?from=${far}&to=${plus(far, 6)}`)).body.people).toEqual([]);
  });
});
