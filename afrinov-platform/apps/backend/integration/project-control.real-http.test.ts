// Real-HTTP + real-database tests for Project Control (ADR-060): a budget
// accepted from the approved Sales RFQ the client took; crews on schedule
// steps; working days recorded by a timekeeper and approved by the Workshop
// Manager, with overtime split by the rules the owner set on 2 Dec 2026; the
// figures a project adds up to, cut to what each role may see; capacity, the
// overtime report, missing days; completing a project only once its time is
// decided; the rollbacks of migrations 89 and 90; and what review of PR #234
// asked for.
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';

const JOB_CARDS_ROLLBACK = resolve(process.cwd(), 'prisma/rollbacks/20260101000101_job_cards.sql');
const ROLLBACK = resolve(process.cwd(), 'prisma/rollbacks/20260101000089_project_control.sql');
const MIGRATION = resolve(process.cwd(), 'prisma/migrations/20260101000089_project_control/migration.sql');
class LookedOnly extends Error {}
const statements = (file: string) => readFileSync(file, 'utf8').split(/;\s*$/m).map((s) => s.trim()).filter((s) => s.replace(/--.*$/gm, '').trim());

type Api = ReturnType<typeof client>;
interface ApiErrorBody { error: { code: string; message: string } }
interface LabourRate { id: string; role: string; hourlyRate: string }
interface Budget {
  id: string; projectNumber: string; clientOrderRef: string | null; labourCost: string; materialCost: string; otherCost: string; deliveryCost: string;
  cost: string; revenueExVat: string | null; supersededAt: string | null; supersededReason: string | null;
  labour: Array<{ role: string; hours: string; cost: string }>;
}
interface Step { id: string; name: string; crew: Array<{ recipientId: string; name: string; plannedHours: string; trade: { role: string } | null }>; plannedHours: string }
interface Schedule { id: string; status: string; steps: Step[]; atRisk: { reason: string } | null }
interface Split { ordinary: number; weekdayOvertime: number; saturday: number; sunday: number; holiday: number }
interface Day {
  id: string; status: string; workDate: string; clockIn: string; clockOut: string | null; returnReason: string | null; decidedStandIn: boolean | null;
  entries: Array<{ start: string; end: string; minutes: number; split: Split; cost: string | null; offCrew: boolean; step: { id: string } | null; activity: { id: string } | null }>;
  totals: { attendanceMinutes: number | null; workedMinutes: number; projectMinutes: number; unbookedMinutes: number | null; overtimeMinutes: number; split: Split; projectCost: string | null };
  flags: { pastMidnight: boolean; noteNeeded: boolean; overDailyLimit: boolean; missingClockOut: boolean };
  rules: { rates: Record<string, string> } | null;
}
interface Control {
  hours: { allowed: string; planned: string; booked: string; pending: string; forecast: string; byTrade: Array<{ role: string; allowed: string; planned: string; booked: string; forecast: string; overAllowance: boolean }> };
  steps: Array<{ name: string; booked: string; crew: Array<{ name: string; booked: string; planned: string; onCrew: boolean }> }>;
  spend: { labour: { booked: string; forecast: string }; material: { received: string; committed: string }; other: { atBudget: string }; forecastCost: string; variance: string | null } | null;
  margin: { revenueExVat: string; quoted: string; quotedPercent: string | null } | null;
  quality: unknown;
  materials: { items: unknown[] };
  signals: Array<{ kind: string; text: string }>;
}

describe('Project Control over real HTTP', () => {
  const run = runId();
  const projectNumber = `AFRI-${parseInt(run, 16)}`;
  let server: TestServer;
  let admin: Api;
  const users = new Map<string, { api: Api; id: string }>();
  let rates: Record<string, LabourRate>;
  let firstQuote: string;
  let revisedQuote: string;
  let schedule: Schedule;
  let thabo: string;
  let sipho: string;
  let machine: string;
  let noTrade: string;
  let activity: string;

  /** A user holding one role, made once per run. */
  async function as(label: string, role: string): Promise<{ api: Api; id: string }> {
    const known = users.get(label);
    if (known) return known;
    const email = `it-pc-${label}-${run}@example.test`;
    const password = `It-${run}-pc-${label}`;
    const made = await admin<{ id: string }>('POST', '/users', { email, name: `${label} ${run}`, password, roleNames: [role], mustChangePassword: false });
    expect(made.status, label).toBe(201);
    const u = { api: client(server.port, await login(server.port, email, password)), id: made.body.id };
    users.set(label, u);
    return u;
  }
  const sales = () => as('sales', 'SALES');
  const director = () => as('director', 'DIRECTOR');
  const workshop = () => as('workshop', 'WORKSHOP_MANAGER');
  const timekeeper = () => as('timekeeper', 'TIMEKEEPER');
  const store = () => as('store', 'STORE_CONTROLLER');
  const manager = () => as('manager', 'PROJECT_MANAGER');
  /** HR's clock times, which a day waits for (ADR-074). */
  const clocked = async (recipientId: string, day: string, clockIn: string, clockOut: string, night = false) =>
    expect((await (await as('hr', 'HR')).api('PUT', `/clock-times/${day}`, { people: [{ recipientId, clockIn, clockOut, night }] })).status).toBe(200);

  /** A Sales RFQ for the hydraulic power unit and two accumulator skids, submitted and approved. */
  async function approvedQuote(skidHoursGA: number): Promise<string> {
    const s = (await sales()).api;
    const made = await s<{ id: string }>('POST', '/sales-rfqs', {
      projectNumber, markupPercent: 40, deliveryPrice: 1500,
      equipmentLines: [
        {
          equipment: 'Hydraulic power unit', quantity: 1,
          labour: [{ labourRateId: rates['Boiler Maker']!.id, hours: 40 }, { labourRateId: rates.Welder!.id, hours: 24 }, { labourRateId: rates['General Assistants']!.id, hours: 64 }],
          allowances: [{ description: 'Steel and fittings', amount: 20000 }],
          otherCosts: [{ description: 'Crane hire', quantity: 1, unitCost: 5000 }],
        },
        {
          equipment: 'Accumulator skid', quantity: 2,
          labour: [{ labourRateId: rates['General Assistants']!.id, hours: skidHoursGA }, { labourRateId: rates.Welder!.id, hours: 8 }],
          allowances: [{ description: 'Skid frame', amount: 3000 }],
        },
      ],
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect((await s('POST', `/sales-rfqs/${made.body.id}/submit`)).status).toBe(200);
    expect((await (await director()).api('POST', `/sales-rfqs/${made.body.id}/approve`)).status).toBe(200);
    return made.body.id;
  }

  beforeAll(async () => {
    server = await startServer({ procurementEnabled: true });
    admin = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    const pm = await manager();
    expect((await admin('POST', '/projects', { projectNumber, name: `Hydraulic power unit refurbishment ${run}`, client: 'Northam Platinum', status: 'ACTIVE', managerId: pm.id })).status).toBe(201);
    const list = await (await workshop()).api<LabourRate[]>('GET', '/labour-rates?active=true');
    rates = Object.fromEntries(list.body.map((r) => [r.role, r]));
    const recipient = async (name: string, type: string, labourRateId?: string) => {
      const r = await admin<{ id: string }>('POST', '/recipients', { name: `${name} ${run}`, type, ...(labourRateId ? { labourRateId } : {}) });
      expect(r.status, name).toBe(201);
      return r.body.id;
    };
    thabo = await recipient('Thabo', 'WORKER', rates['Boiler Maker']!.id);
    sipho = await recipient('Sipho', 'WORKER');
    machine = await recipient('Press', 'MACHINE');
    noTrade = await recipient('Lerato', 'WORKER');
    const acts = await admin<Array<{ id: string; name: string }>>('GET', '/work-activities');
    activity = acts.body.find((a) => a.name === 'Maintenance')!.id;
  });

  afterAll(async () => { await server?.close(); });

  describe('the trade', () => {
    it('is set on Recipients by the store or the Workshop Manager, and only on a person', async () => {
      const wm = (await workshop()).api;
      const set = await wm<{ labourRate: { role: string } | null; labourRateId: string }>('PUT', `/recipients/${sipho}/trade`, { labourRateId: rates['General Assistants']!.id });
      expect(set.status).toBe(200);
      expect(set.body.labourRateId).toBe(rates['General Assistants']!.id);
      const listed = await (await store()).api<Array<{ id: string; labourRate: { role: string } | null }>>('GET', `/recipients?q=Sipho ${run}`);
      expect(listed.body[0]!.labourRate?.role).toBe('General Assistants');
      expect((await admin('PUT', `/recipients/${machine}/trade`, { labourRateId: rates.Welder!.id })).status).toBe(400);
      expect((await (await timekeeper()).api('PUT', `/recipients/${sipho}/trade`, { labourRateId: null })).status).toBe(403);
    });
  });

  describe('the budget', () => {
    it('freezes the approved quotation the client took: cost by kind, hours by trade, revenue for Sales only', async () => {
      firstQuote = await approvedQuote(16);
      const s = (await sales()).api;
      const key = `budget-${run}`;
      const res = await s<Budget>('POST', `/sales-rfqs/${firstQuote}/accept-budget`, { clientOrderRef: 'PO 4500123' }, { 'Idempotency-Key': key });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      // Labour 40×300 + 24×400 + 64×150 = 31 200, plus 2 × (16×150 + 8×400) = 11 200.
      expect(res.body).toMatchObject({
        clientOrderRef: 'PO 4500123', labourCost: '42400.00', materialCost: '26000.00', otherCost: '5000.00', deliveryCost: '1500.00', cost: '74900.00',
        revenueExVat: '104260.00', supersededAt: null,
      });
      expect(Object.fromEntries(res.body.labour.map((l) => [l.role, l.hours]))).toEqual({ 'Boiler Maker': '40.00', Welder: '40.00', 'General Assistants': '96.00' });
      const again = await s<Budget>('POST', `/sales-rfqs/${firstQuote}/accept-budget`, { clientOrderRef: 'PO 4500123' }, { 'Idempotency-Key': key });
      expect(again.headers.get('idempotency-replayed')).toBe('true');
      expect(again.body.id).toBe(res.body.id);
      expect((await s('POST', `/sales-rfqs/${firstQuote}/accept-budget`, {})).status).toBe(409);
    });

    it('is refused for a quotation not approved, and to anyone without the right', async () => {
      const s = (await sales()).api;
      const draft = await s<{ id: string }>('POST', '/sales-rfqs', { projectNumber, markupPercent: 40, equipmentLines: [{ equipment: 'X', labour: [{ labourRateId: rates.Welder!.id, hours: 1 }] }] });
      expect((await s<ApiErrorBody>('POST', `/sales-rfqs/${draft.body.id}/accept-budget`, {})).status).toBe(409);
      expect((await (await workshop()).api('POST', `/sales-rfqs/${firstQuote}/accept-budget`, {})).status).toBe(403);
    });

    it('shows the budget to management and the project\'s manager, never to the store', async () => {
      expect((await (await store()).api('GET', `/projects/${projectNumber}/budget`)).status).toBe(403);
      expect((await (await workshop()).api('GET', `/projects/${projectNumber}/budget`)).status).toBe(403);
      const own = await (await manager()).api<{ current: Budget }>('GET', `/projects/${projectNumber}/budget`);
      expect(own.status).toBe(200);
      expect(own.body.current.cost).toBe('74900.00');
      // The manager isn't one who sees Sales RFQs, so not the revenue.
      expect(own.body.current.revenueExVat).toBeNull();
      expect((await (await director()).api<{ current: Budget }>('GET', `/projects/${projectNumber}/budget`)).body.current.revenueExVat).toBe('104260.00');
    });

    it("keeps the client's order number once, for the quality plan to take", async () => {
      const qe = await as('qe', 'QUALITY_ENGINEER');
      const plan = await qe.api<{ approved: unknown; draft: { clientOrderNumber: string | null } }>('POST', `/projects/${projectNumber}/quality-plans`, { item: 'Hydraulic power unit' });
      expect(plan.status, JSON.stringify(plan.body)).toBe(201);
      expect(JSON.stringify(plan.body)).toContain('PO 4500123');
    });

    it('is superseded by a revised quotation, with the reason; the one in force can\'t be cancelled', async () => {
      const s = (await sales()).api;
      const cancel = await s<ApiErrorBody>('POST', `/sales-rfqs/${firstQuote}/cancel`, { reason: 'Revised' });
      expect(cancel.status).toBe(409);
      expect(cancel.body.error.message).toMatch(/budget/);
      revisedQuote = await approvedQuote(16);
      const noReason = await s<ApiErrorBody>('POST', `/sales-rfqs/${revisedQuote}/accept-budget`, {});
      expect(noReason.status).toBe(400);
      const res = await s<Budget>('POST', `/sales-rfqs/${revisedQuote}/accept-budget`, { clientOrderRef: 'PO 4500123', reason: 'Client changed the delivery address' });
      expect(res.status).toBe(201);
      const all = await (await director()).api<{ current: Budget; history: Budget[] }>('GET', `/projects/${projectNumber}/budget`);
      expect(all.body.history).toHaveLength(2);
      expect(all.body.history.find((b) => b.supersededAt !== null)?.supersededReason).toBe('Client changed the delivery address');
      expect((await s('POST', `/sales-rfqs/${firstQuote}/cancel`, { reason: 'Superseded' })).status).toBe(200);
    });

    it("corrects the client's order number on the budget in force only, keeping the old one in the audit log (QA-05)", async () => {
      const s = (await sales()).api;
      const before = (await (await director()).api<{ current: Budget; history: Budget[] }>('GET', `/projects/${projectNumber}/budget`)).body;
      const fixed = await s<Budget>('PATCH', `/projects/${projectNumber}/budget`, { clientOrderRef: '  PO 4500124  ' });
      expect(fixed.status, JSON.stringify(fixed.body)).toBe(200);
      expect(fixed.body).toMatchObject({ id: before.current.id, clientOrderRef: 'PO 4500124', cost: before.current.cost, supersededAt: null });
      const after = (await (await director()).api<{ current: Budget; history: Budget[] }>('GET', `/projects/${projectNumber}/budget`)).body;
      expect(after.history).toHaveLength(2);
      // The superseded budget keeps the number it was accepted with.
      expect(after.history.find((b) => b.supersededAt !== null)?.clientOrderRef).toBe('PO 4500123');
      const audit = await prisma.auditLogEntry.findFirst({
        where: { action: 'PROJECT_BUDGET_ORDER_REF', entityId: before.current.id }, orderBy: { createdAt: 'desc' },
      });
      expect(audit?.before).toEqual({ clientOrderRef: 'PO 4500123' });
      expect(audit?.after).toEqual({ clientOrderRef: 'PO 4500124' });

      expect((await s('PATCH', `/projects/${projectNumber}/budget`, { clientOrderRef: 'x'.repeat(101) })).status).toBe(400);
      expect((await (await store()).api('PATCH', `/projects/${projectNumber}/budget`, { clientOrderRef: 'PO 1' })).status).toBe(403);
      expect((await (await manager()).api('PATCH', `/projects/${projectNumber}/budget`, { clientOrderRef: 'PO 1' })).status).toBe(403);
      expect((await s('PATCH', `/projects/NO-BUDGET-${run}/budget`, { clientOrderRef: 'PO 1' })).status).toBe(404);
      // Nothing refused changed it.
      expect((await (await director()).api<{ current: Budget }>('GET', `/projects/${projectNumber}/budget`)).body.current.clientOrderRef).toBe('PO 4500124');
    });
  });

  describe('crews', () => {
    it('plans a crew on each step, by the project\'s manager only, from people with a trade', async () => {
      const pm = (await manager()).api;
      const made = await pm<Schedule>('POST', `/projects/${projectNumber}/schedules`, { name: 'Refurbishment' });
      expect(made.status).toBe(201);
      for (const [name, start, end] of [['Cutting', '2026-11-23', '2026-11-27'], ['Welding', '2026-11-23', '2026-12-11']]) {
        expect((await pm('POST', `/project-schedules/${made.body.id}/steps`, { name, baselineStart: start, baselineEnd: end })).status).toBe(201);
      }
      schedule = (await pm<Schedule>('GET', `/project-schedules/${made.body.id}`)).body;
      const [cutting, welding] = schedule.steps;
      const candidates = await pm<Array<{ id: string; trade: { role: string } | null }>>('GET', `/projects/${projectNumber}/crew-candidates`);
      expect(candidates.body.find((c) => c.id === thabo)?.trade?.role).toBe('Boiler Maker');
      expect(candidates.body.some((c) => c.id === machine)).toBe(false);

      const crew = await pm<Schedule>('PUT', `/project-steps/${cutting!.id}/crew`, { crew: [{ recipientId: thabo, plannedHours: 10 }, { recipientId: sipho, plannedHours: 8 }] });
      expect(crew.status, JSON.stringify(crew.body)).toBe(200);
      expect(crew.body.steps[0]!.plannedHours).toBe('18.00');
      expect((await pm('PUT', `/project-steps/${welding!.id}/crew`, { crew: [{ recipientId: thabo, plannedHours: 30 }, { recipientId: sipho, plannedHours: 100 }] })).status).toBe(200);

      expect((await pm<ApiErrorBody>('PUT', `/project-steps/${cutting!.id}/crew`, { crew: [{ recipientId: noTrade, plannedHours: 4 }] })).body.error.message).toMatch(/trade/);
      expect((await pm('PUT', `/project-steps/${cutting!.id}/crew`, { crew: [{ recipientId: machine, plannedHours: 4 }] })).status).toBe(400);
      // The Workshop Manager may, standing in (ADR-093: project-manager-role.real-http.test.ts); the store may not.
      expect((await (await store()).api('PUT', `/project-steps/${cutting!.id}/crew`, { crew: [] })).status).toBe(403);
    });

    it('refuses time on a schedule not started', async () => {
      const tk = (await timekeeper()).api;
      const res = await tk<ApiErrorBody>('POST', '/timesheets', {
        recipientId: thabo, workDate: '2026-11-23', clockIn: '2026-11-23T07:00', clockOut: '2026-11-23T16:00',
        entries: [{ start: '2026-11-23T07:00', end: '2026-11-23T16:00', stepId: schedule.steps[0]!.id }],
      });
      expect(res.status).toBe(400);
      expect(res.body.error.message).toMatch(/hasn't started/);
      expect((await (await manager()).api('PATCH', `/project-schedules/${schedule.id}`, { status: 'ACTIVE' })).status).toBe(200);
    });

    it('flags a job at risk with the reason, and clears it', async () => {
      const pm = (await manager()).api;
      const flagged = await pm<Schedule>('PUT', `/project-schedules/${schedule.id}/at-risk`, { reason: 'Cylinders late from the supplier' });
      expect(flagged.body.atRisk?.reason).toBe('Cylinders late from the supplier');
      const board = await (await store()).api<Array<{ scheduleId: string; atRisk: { reason: string } | null }>>('GET', '/project-board');
      expect(board.body.find((b) => b.scheduleId === schedule.id)?.atRisk?.reason).toBe('Cylinders late from the supplier');
      expect((await pm<Schedule>('PUT', `/project-schedules/${schedule.id}/at-risk`, { reason: null })).body.atRisk).toBeNull();
    });
  });

  describe('working days', () => {
    let thaboTue: Day;

    it('records a day, splitting the time after 17:00 off as overtime, priced at the trade', async () => {
      const tk = (await timekeeper()).api;
      const [cutting, welding] = schedule.steps;
      const key = `day-${run}`;
      const body = {
        recipientId: thabo, workDate: '2026-11-24', clockIn: '2026-11-24T07:00', clockOut: '2026-11-24T19:00',
        entries: [
          { start: '2026-11-24T07:00', end: '2026-11-24T12:00', stepId: cutting!.id },
          { start: '2026-11-24T12:30', end: '2026-11-24T19:00', stepId: welding!.id },
        ],
      };
      const res = await tk<Day>('POST', '/timesheets', body, { 'Idempotency-Key': key });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      thaboTue = res.body;
      expect(res.body.status).toBe('DRAFT');
      expect(res.body.entries.map((e) => [e.minutes, e.split.ordinary, e.split.weekdayOvertime])).toEqual([[300, 300, 0], [390, 270, 120]]);
      expect(res.body.totals).toMatchObject({ attendanceMinutes: 720, workedMinutes: 690, projectMinutes: 690, unbookedMinutes: 30, overtimeMinutes: 120 });
      // The timekeeper sees no rand.
      expect(res.body.entries[0]!.cost).toBeNull();
      const again = await tk<Day>('POST', '/timesheets', body, { 'Idempotency-Key': key });
      expect(again.headers.get('idempotency-replayed')).toBe('true');
      expect((await tk('POST', '/timesheets', body)).status).toBe(409);
    });

    it('refuses stretches that overlap or fall outside the clock times, and a person with no trade', async () => {
      const tk = (await timekeeper()).api;
      const step = schedule.steps[0]!.id;
      const base = { recipientId: sipho, workDate: '2026-11-24', clockIn: '2026-11-24T07:00', clockOut: '2026-11-24T16:00' };
      const overlap = await tk<ApiErrorBody>('POST', '/timesheets', { ...base, entries: [{ start: '2026-11-24T07:00', end: '2026-11-24T10:00', stepId: step }, { start: '2026-11-24T09:00', end: '2026-11-24T11:00', activityId: activity }] });
      expect(overlap.body.error.message).toMatch(/overlap/);
      const outside = await tk<ApiErrorBody>('POST', '/timesheets', { ...base, entries: [{ start: '2026-11-24T06:00', end: '2026-11-24T10:00', stepId: step }] });
      expect(outside.body.error.message).toMatch(/outside the clock-in/);
      const both = await tk<ApiErrorBody>('POST', '/timesheets', { ...base, entries: [{ start: '2026-11-24T07:00', end: '2026-11-24T10:00', stepId: step, activityId: activity }] });
      expect(both.status).toBe(400);
      const untraded = await tk<ApiErrorBody>('POST', '/timesheets', { ...base, recipientId: noTrade, entries: [] });
      expect(untraded.body.error.message).toMatch(/trade/);
      const ahead = await tk<ApiErrorBody>('POST', '/timesheets', { ...base, workDate: '2099-01-05', clockIn: '2099-01-05T07:00', clockOut: '2099-01-05T16:00', entries: [] });
      expect(ahead.status).toBe(400);
    });

    it('needs a note for a night past midnight, and splits it into the day each part falls in', async () => {
      const tk = (await timekeeper()).api;
      const welding = schedule.steps[1]!.id;
      // Friday 27 Nov 22:00 to Saturday 02:00.
      const made = await tk<Day>('POST', '/timesheets', {
        recipientId: sipho, workDate: '2026-11-27', clockIn: '2026-11-27T22:00', clockOut: '2026-11-28T02:00',
        entries: [{ start: '2026-11-27T22:00', end: '2026-11-28T02:00', stepId: welding }],
      });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      expect(made.body.entries[0]!.split).toMatchObject({ weekdayOvertime: 120, saturday: 120 });
      expect(made.body.flags).toMatchObject({ pastMidnight: true, noteNeeded: true, overDailyLimit: true });
      const refused = await tk<ApiErrorBody>('POST', `/timesheets/${made.body.id}/submit`);
      expect(refused.status).toBe(400);
      expect(refused.body.error.message).toMatch(/midnight/);
      const noted = await tk<Day>('PUT', `/timesheets/${made.body.id}`, {
        clockIn: '2026-11-27T22:00', clockOut: '2026-11-28T02:00', note: 'Night shift to finish the frame before the client visit',
        entries: [{ start: '2026-11-27T22:00', end: '2026-11-28T02:00', stepId: welding }],
      });
      expect(noted.status).toBe(200);
      expect((await tk('POST', `/timesheets/${made.body.id}/submit`)).status).toBe(200);
      // A day of Sipho's the next morning can't overlap the night.
      const clash = await tk<ApiErrorBody>('POST', '/timesheets', { recipientId: sipho, workDate: '2026-11-28', clockIn: '2026-11-28T01:00', clockOut: '2026-11-28T05:00', entries: [] });
      expect(clash.body.error.message).toMatch(/overlaps the day recorded for 2026-11-27/);
    });

    it('is approved by the Workshop Manager, never by whoever recorded it, and fixes the rate and rules', async () => {
      const tk = (await timekeeper()).api;
      const wm = (await workshop()).api;
      expect((await tk('POST', `/timesheets/${thaboTue.id}/approve`)).status).toBe(403);
      expect((await wm<ApiErrorBody>('POST', `/timesheets/${thaboTue.id}/approve`)).status).toBe(409);
      expect((await tk('POST', `/timesheets/${thaboTue.id}/submit`)).status).toBe(200);
      const waiting = await wm<Array<{ id: string; canDecide: boolean }>>('GET', '/timesheets/waiting');
      expect(waiting.body.find((d) => d.id === thaboTue.id)?.canDecide).toBe(true);
      // Half an hour's lunch was recorded and an hour is taken off, so HR's times hold the extra half hour.
      await clocked(thabo, '2026-11-24', '07:00', '19:30');
      const approved = await wm<Day>('POST', `/timesheets/${thaboTue.id}/approve`, undefined, { 'Idempotency-Key': `approve-${run}` });
      expect(approved.status, JSON.stringify(approved.body)).toBe(200);
      expect(approved.body.status).toBe('APPROVED');
      // The Workshop Manager decides as themselves (ADR-090).
      expect(approved.body.decidedStandIn).toBe(false);
      expect(approved.body.rules?.rates).toEqual({ weekdayOvertime: '1.5', saturday: '1.5', sunday: '2', holiday: '2' });
      // Cutting 5 h × R300 = 1 500; welding 4.5 h × R300 + 2 h × R300 × 1.5 = 2 250. Only management sees it.
      const seen = await (await director()).api<Day>('GET', `/timesheets/${thaboTue.id}`);
      expect(seen.body.entries.map((e) => e.cost)).toEqual(['1500.00', '2250.00']);
      expect(seen.body.totals.projectCost).toBe('3750.00');
    });

    it('lets the Director approve a day the Workshop Manager recorded, and keeps every step', async () => {
      const wm = (await workshop()).api;
      const made = await wm<Day>('POST', '/timesheets', {
        recipientId: thabo, workDate: '2026-11-25', clockIn: '2026-11-25T07:00', clockOut: '2026-11-25T16:00',
        entries: [{ start: '2026-11-25T07:00', end: '2026-11-25T11:00', stepId: schedule.steps[1]!.id }, { start: '2026-11-25T11:00', end: '2026-11-25T15:00', activityId: activity }],
      });
      expect(made.status).toBe(201);
      expect((await wm('POST', `/timesheets/${made.body.id}/submit`)).status).toBe(200);
      const own = await wm<ApiErrorBody>('POST', `/timesheets/${made.body.id}/approve`);
      expect(own.status).toBe(403);
      expect(own.body.error.message).toMatch(/recorded or changed/);
      const d = (await director()).api;
      const back = await d<Day>('POST', `/timesheets/${made.body.id}/return`, { reason: 'Maintenance was on the press, say which' });
      // The Director stands in for the Workshop Manager, and the day says so (ADR-090).
      expect(back.body).toMatchObject({ status: 'RETURNED', returnReason: 'Maintenance was on the press, say which', decidedStandIn: true });
      expect((await wm('POST', `/timesheets/${made.body.id}/submit`)).status).toBe(200);
      await clocked(thabo, '2026-11-25', '07:00', '16:00');
      const approved = await d<Day>('POST', `/timesheets/${made.body.id}/approve`);
      expect(approved.status).toBe(200);
      expect(approved.body.decidedStandIn).toBe(true);
      const reopened = await d<Day>('POST', `/timesheets/${made.body.id}/reopen`, { reason: 'The welding was 3 hours' });
      expect(reopened.body).toMatchObject({ status: 'RETURNED', decidedStandIn: true });
      const history = await wm<Array<{ kind: string; toStatus: string; reason: string | null; standIn: boolean | null }>>('GET', `/timesheets/${made.body.id}/history`);
      expect(history.body.map((h) => h.kind)).toEqual(['RECORDED', 'SUBMITTED', 'RETURNED', 'SUBMITTED', 'APPROVED', 'REOPENED']);
      expect(history.body[5]!.reason).toBe('The welding was 3 hours');
      // Only the decisions say who stood in; recording and sending say nothing.
      expect(history.body.map((h) => h.standIn)).toEqual([null, null, true, null, true, true]);
    });

    it('approves Sipho\'s night, and lists the days not recorded', async () => {
      const wm = (await workshop()).api;
      const nights = await wm<Day[]>('GET', `/timesheets?from=2026-11-27&to=2026-11-27&recipientId=${sipho}`);
      await clocked(sipho, '2026-11-27', '22:00', '02:00', true);
      expect((await wm('POST', `/timesheets/${nights.body[0]!.id}/approve`)).status).toBe(200);
      const missing = await wm<{ missing: Array<{ workDate: string; people: Array<{ id: string }> }> }>('GET', '/timesheets/missing?from=2026-11-23&to=2026-11-27');
      expect(missing.status).toBe(200);
      // Recipients made today have nothing missing before today.
      expect(missing.body.missing.flatMap((m) => m.people).some((p) => p.id === thabo)).toBe(false);
      expect((await (await store()).api('GET', '/timesheets/missing?from=2026-11-23&to=2026-11-27')).status).toBe(403);
    });
  });

  // What review of PR #234 asked for.
  describe('after review', () => {
    it("shows a day's rates and costs in its history only to those who may see money", async () => {
      type History = Array<{ kind: string; snapshot: { entries: Array<{ hourlyRate?: string | null; cost?: string | null }> } }>;
      const day = (await (await workshop()).api<Day[]>('GET', `/timesheets?from=2026-11-25&to=2026-11-25&recipientId=${thabo}`)).body[0]!;
      const wmView = await (await workshop()).api<History>('GET', `/timesheets/${day.id}/history`);
      expect(wmView.status).toBe(200);
      expect(wmView.body.flatMap((h) => h.snapshot.entries).every((e) => e.hourlyRate === null && e.cost === null)).toBe(true);
      const directorView = await (await director()).api<History>('GET', `/timesheets/${day.id}/history`);
      expect(Number(directorView.body[0]!.snapshot.entries[0]!.hourlyRate)).toBe(Number(rates['Boiler Maker']!.hourlyRate));
    });

    it('says on the day sheet who may decide on a day: never whoever recorded it', async () => {
      type Sheet = { people: Array<{ recipient: { id: string }; timesheet: (Day & { canDecide: boolean }) | null }> };
      const of = (s: Sheet) => s.people.find((p) => p.recipient.id === thabo)!.timesheet!;
      expect(of((await (await workshop()).api<Sheet>('GET', '/timesheets/day/2026-11-25')).body).canDecide).toBe(false);
      expect(of((await (await director()).api<Sheet>('GET', '/timesheets/day/2026-11-25')).body).canDecide).toBe(true);
    });

    it('refuses a day that does not exist, and a new day for someone inactive', async () => {
      const wm = (await workshop()).api;
      const bad = await wm<ApiErrorBody>('GET', '/timesheets?from=2026-02-30&to=2026-03-01');
      expect(bad.status).toBe(400);
      expect(bad.body.error.code).toBe('VALIDATION_ERROR');
      expect((await wm('GET', '/timesheets/day/2026-02-30')).status).toBe(400);
      const left = await admin<{ id: string }>('POST', '/recipients', { name: `Nomsa ${run}`, type: 'WORKER', labourRateId: rates.Welder!.id });
      expect((await admin('PATCH', `/recipients/${left.body.id}`, { active: false })).status).toBe(200);
      const refused = await (await timekeeper()).api<ApiErrorBody>('POST', '/timesheets', {
        recipientId: left.body.id, workDate: '2026-11-24', clockIn: '2026-11-24T07:00', clockOut: '2026-11-24T16:00', entries: [],
      });
      expect(refused.status).toBe(400);
      expect(refused.body.error.message).toMatch(/inactive/);
    });

    it('keeps an activity on recorded days under its name, and its name unique whatever the case', async () => {
      const wm = (await workshop()).api;
      const renamed = await wm<ApiErrorBody>('PATCH', `/work-activities/${activity}`, { name: `Upkeep ${run}` });
      expect(renamed.status).toBe(409);
      expect(renamed.body.error.message).toMatch(/keeps its name/);
      expect((await wm('POST', '/work-activities', { name: 'maintenance' })).status).toBe(409);
    });

    it('refuses an overtime window that ends before it starts', async () => {
      const both = await admin<ApiErrorBody>('PATCH', '/settings', { updates: { 'projects.overtimeFrom': '22:00', 'projects.overtimeUntil': '20:00' } });
      expect(both.status).toBe(400);
      expect(both.body.error.message).toMatch(/Overtime until/);
      expect((await admin('PUT', '/settings/projects.overtimeUntil', { value: '17:00' })).status).toBe(400);
      const settings = await admin<Array<{ key: string; value: unknown }>>('GET', '/settings?category=projects');
      expect(settings.body.find((s) => s.key === 'projects.overtimeUntil')?.value).toBe('24:00');
    });

    it('rolls migration 90 back and forward again, inside a transaction it then undoes', async () => {
      const ROLLBACK_90 = resolve(process.cwd(), 'prisma/rollbacks/20260101000090_project_control_checks.sql');
      const MIGRATION_90 = resolve(process.cwd(), 'prisma/migrations/20260101000090_project_control_checks/migration.sql');
      const state = async (db: Pick<typeof prisma, '$queryRaw'>) => {
        const [row] = await db.$queryRaw<Array<{ idx: number; returned: string }>>`
          SELECT (SELECT count(*)::int FROM pg_indexes WHERE indexname = 'work_activities_name_ci_key') AS idx,
                 (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'timesheets_returned_check') AS returned`;
        return row!;
      };
      const now = await state(prisma);
      expect(now.idx).toBe(1);
      expect(now.returned).toMatch(/return_reason IS NOT NULL/);
      const attempt = prisma.$transaction(async (tx) => {
        for (const statement of statements(ROLLBACK_90)) await tx.$executeRawUnsafe(statement);
        for (const statement of statements(ROLLBACK_90)) await tx.$executeRawUnsafe(statement);
        const back = await state(tx);
        expect(back.idx).toBe(0);
        expect(back.returned).not.toMatch(/IS NOT NULL/);
        for (const statement of statements(MIGRATION_90)) await tx.$executeRawUnsafe(statement);
        expect(await state(tx)).toEqual(now);
        throw new LookedOnly();
      }, { timeout: 30_000 });
      await expect(attempt).rejects.toBeInstanceOf(LookedOnly);
      expect(await state(prisma)).toEqual(now);
    });
  });

  describe('what it adds up to', () => {
    it('sets hours by trade against the allowance, and money only for those who may see it', async () => {
      const shopFloor = await (await store()).api<Control>('GET', `/projects/${projectNumber}/control`);
      expect(shopFloor.status).toBe(200);
      expect(shopFloor.body.spend).toBeNull();
      expect(shopFloor.body.margin).toBeNull();
      expect(shopFloor.body.quality).toBeNull();
      const bm = shopFloor.body.hours.byTrade.find((t) => t.role === 'Boiler Maker')!;
      // Thabo: Tuesday 11.5 h approved; Wednesday's 4 h on welding is open again, so pending isn't booked.
      expect(bm).toMatchObject({ allowed: '40.00', planned: '40.00', booked: '11.50' });
      const ga = shopFloor.body.hours.byTrade.find((t) => t.role === 'General Assistants')!;
      // Sipho is planned 108 h against 96 allowed: the warning on the Overview.
      expect(ga).toMatchObject({ allowed: '96.00', planned: '108.00', booked: '4.00', overAllowance: true });
      expect(shopFloor.body.signals.map((s) => s.kind)).toContain('OVER_ALLOWANCE');

      const own = await (await manager()).api<Control>('GET', `/projects/${projectNumber}/control`);
      expect(own.body.spend).not.toBeNull();
      // Booked: Thabo's R3 750 and Sipho's night, 2 h weekday overtime and 2 Saturday hours at R150 × 1.5 = R900.
      expect(own.body.spend!.labour.booked).toBe('4650.00');
      expect(own.body.spend!.other.atBudget).toBe('6500.00');
      expect(own.body.margin).toBeNull();
      expect(own.body.quality).not.toBeNull();
      const top = await (await director()).api<Control>('GET', `/projects/${projectNumber}/control`);
      expect(top.body.margin).toMatchObject({ revenueExVat: '104260.00', quoted: '29360.00' });
    });

    it("answers capacity for the month, and whether a job not yet won fits", async () => {
      const wm = (await workshop()).api;
      const cap = await wm<{ workingDays: number; capacityPerPerson: string; people: Array<{ recipientId: string; load: string }>; trades: Array<{ role: string; proposed: string }>; fits: boolean | null; proposal: unknown }>(
        'GET', `/capacity?month=2026-11&salesRfqId=${revisedQuote}&start=2026-11-02&end=2026-11-27`,
      );
      expect(cap.status, JSON.stringify(cap.body)).toBe(200);
      expect(cap.body.workingDays).toBeGreaterThanOrEqual(19);
      expect(cap.body.people.find((p) => p.recipientId === thabo)).toBeTruthy();
      expect(cap.body.trades.find((t) => t.role === 'General Assistants')?.proposed).toBe('96.00');
      expect(cap.body.fits).not.toBeNull();
      expect((await (await store()).api('GET', '/capacity?month=2026-11')).status).toBe(403);
    });

    it('reports the month\'s overtime by person and by project', async () => {
      const ot = await (await director()).api<{ total: { overtime: string; saturday: string }; byPerson: Array<{ recipientId: string; hours: { overtime: string }; cost: string }> }>('GET', '/overtime?month=2026-11');
      expect(ot.status).toBe(200);
      expect(ot.body.byPerson.find((p) => p.recipientId === sipho)?.hours.overtime).toBe('4.00');
      expect(ot.body.byPerson.find((p) => p.recipientId === thabo)?.hours.overtime).toBe('2.00');
      const wmView = await (await workshop()).api<{ byPerson: Array<{ cost: string | null }> }>('GET', '/overtime?month=2026-11');
      expect(wmView.body.byPerson.every((p) => p.cost === null)).toBe(true);
    });
  });

  describe('closing the job', () => {
    it("won't remove a step with hours, or complete the project while a day waits", async () => {
      const pm = (await manager()).api;
      const removed = await pm<ApiErrorBody>('DELETE', `/project-steps/${schedule.steps[0]!.id}?reason=Merged`);
      expect(removed.status).toBe(409);
      expect(removed.body.error.message).toMatch(/hours recorded/);
      const check = await admin<{ blockers: Array<{ text: string }> }>('GET', `/projects/${projectNumber}/closing-check?to=COMPLETED`);
      expect(check.body.blockers.some((b) => /timesheet.*not approved/.test(b.text))).toBe(true);
    });
  });

  it('rolls migration 89 back and forward again, inside a transaction it then undoes', async () => {
    const tables = async (db: Pick<typeof prisma, '$queryRaw'>) =>
      (await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM pg_tables WHERE tablename IN ('project_budgets', 'project_budget_labour', 'project_step_crew', 'work_activities', 'timesheets', 'time_entries', 'timesheet_events')`)[0]!.n;
    const grants = async (db: Pick<typeof prisma, '$queryRaw'>) =>
      (await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE p.code IN ('record:time', 'approve:time', 'view:time', 'view:project_budget', 'accept:project_budget')`)[0]!.n;
    const before = await grants(prisma);
    const attempt = prisma.$transaction(async (tx) => {
      // Rollbacks run newest first: job cards (101) stand on the timesheets.
      for (const statement of statements(JOB_CARDS_ROLLBACK)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(ROLLBACK)) await tx.$executeRawUnsafe(statement);
      expect(await tables(tx)).toBe(0);
      expect(await grants(tx)).toBe(0);
      for (const statement of statements(ROLLBACK)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(MIGRATION)) await tx.$executeRawUnsafe(statement);
      expect(await tables(tx)).toBe(7);
      expect(await grants(tx)).toBeGreaterThanOrEqual(13);
      throw new LookedOnly();
    }, { timeout: 30_000 });
    await expect(attempt).rejects.toBeInstanceOf(LookedOnly);
    expect(await tables(prisma)).toBe(7);
    expect(await grants(prisma)).toBe(before);
  });
});
