// Date ranges on Job cards (ADR-074, C-6): a range says what its days say added
// up, whatever state each day is in; every person and timesheet is on one page;
// hiding weekends hides no hours; and half a year of a full workshop is quick.
//
// Run with: npm run test:integration
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JobCardStatus } from '@prisma/client';
import type { PersonPay, TimesheetReport } from '../src/modules/project-control/timesheet-report.js';
import { rulesRecord } from '../src/modules/project-control/time-rules.js';
import { timeRules } from '../src/modules/project-control/timesheet.service.js';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';

type Api = ReturnType<typeof client>;
interface Figures { days: number; plannedMinutes: number; workedMinutes: number; varianceMinutes: number | null; unallocatedMinutes: number; overbookedMinutes: number; provisional: boolean; overtimeMinutes: number; noClockOut: boolean }
interface Workload {
  by: string; hidesWeekends: boolean; hidden: Figures | null; nextPage: number | null;
  people: Array<{ recipient: { id: string }; totals: Figures; periods: Array<Figures & { from: string; to: string; cardId: string | null }> }>;
  totals: Figures & { people: number };
}
class LookedOnly extends Error {}

const date = (day: string) => new Date(`${day}T00:00:00Z`);
/** A South African clock time of a day. */
const at = (day: string, time: string) => new Date(`${day}T${time}:00+02:00`);
const plus = (day: string, n: number) => new Date(date(day).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const daysOf = (from: string, to: string) => Array.from({ length: (date(to).getTime() - date(from).getTime()) / 86_400_000 + 1 }, (_, n) => plus(from, n));

describe('Date ranges on Job cards over real HTTP', () => {
  const run = runId();
  let server: TestServer;
  let admin: Api;
  let adminId: string;
  let sup: Api;
  let supToken: string;
  let hr: Api;
  let rate: string;
  let activity: string;
  let other: string;
  let n = 0;

  async function user(role: string) {
    const [email, password] = [`it-dr-${++n}-${run}@example.test`, `It-${run}-dr-${n}`];
    const made = await admin<{ id: string }>('POST', '/users', { email, name: `D${n} ${run}`, password, roleNames: [role], mustChangePassword: false });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const token = await login(server.port, email, password);
    return { id: made.body.id, token, api: client(server.port, token) };
  }
  /** An entry's own overtime and cost aren't read by anything here. */
  const split = (minutes: number) => ({ ordinaryMinutes: minutes, weekdayOvertimeMinutes: 0, saturdayMinutes: 0, sundayMinutes: 0, holidayMinutes: 0, labourRateId: rate, hourlyRate: 0, cost: 0 });
  const worker = async (name = `R${++n} ${run}`) => (await prisma.recipient.create({ data: { name, type: 'WORKER', labourRateId: rate } })).id;
  const clock = (recipientId: string, day: string, from: string, to: string | null) =>
    prisma.clockTime.create({ data: { recipientId, workDate: date(day), clockIn: at(day, from), clockOut: to && at(day, to), loadedById: adminId } });
  /** A working day as it is kept once approved, under rules of its own. */
  async function working(recipientId: string, day: string, status: 'DRAFT' | 'SUBMITTED' | 'RETURNED' | 'APPROVED', from: string, to: string, over: { lunchMinutes?: number } = {}) {
    const rules = { ...rulesRecord(await timeRules()), ...over };
    const minutes = (at(day, to).getTime() - at(day, from).getTime()) / 60_000;
    return (await prisma.timesheet.create({
      data: {
        recipientId, workDate: date(day), status, clockIn: at(day, from), clockOut: at(day, to), recordedById: adminId, ...(status === 'APPROVED' ? { rules } : {}), ...(status === 'RETURNED' ? { returnReason: 'Look again' } : {}),
        entries: { create: [{ startsAt: at(day, from), endsAt: at(day, to), minutes, activityId: activity, ...split(minutes) }] },
      },
    })).id;
  }
  const decided = (status: JobCardStatus) => (status === 'APPROVED' || status === 'RETURNED' ? { decidedById: adminId, decidedAt: new Date(), ...(status === 'RETURNED' ? { returnReason: 'Look again' } : {}) } : {});
  const card = (recipientId: string, day: string, status: JobCardStatus, planned: number, worked: number | null, over: { dayOff?: boolean; timesheetId?: string } = {}) =>
    prisma.jobCard.create({
      data: {
        recipientId, workDate: date(day), status, dayMinutes: 480, dueAt: at(plus(day, 2), '00:00'), ...over, ...decided(status),
        // On two lines, so adding them up is tried.
        lines: { create: [activity, other].map((activityId, i) => ({ position: i + 1, activityId, plannedMinutes: i ? 60 : planned - 60, workedMinutes: worked === null ? null : i ? 0 : worked })) },
      },
    });
  const busy = async (from: string, to: string, q = '') => {
    const r = await sup<Workload>('GET', `/job-cards/workload?from=${from}&to=${to}${q}`);
    expect(r.status, JSON.stringify(r.body).slice(0, 300)).toBe(200);
    return r.body;
  };
  const sheets = async (from: string, to: string, q = '') => {
    const r = await sup<TimesheetReport>('GET', `/job-cards/timesheets?from=${from}&to=${to}${q}`);
    expect(r.status, JSON.stringify(r.body).slice(0, 300)).toBe(200);
    return r.body;
  };
  const weekDays = async (value: 'all' | 'working') => expect((await admin('PATCH', '/settings', { updates: { 'projects.weekDays': value } })).status).toBe(200);

  beforeAll(async () => {
    server = await startServer({ procurementEnabled: true });
    admin = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    adminId = (await prisma.user.findFirstOrThrow({ where: { email: ADMIN_EMAIL } })).id;
    const supervisor = await user('SUPERVISOR');
    [sup, supToken, hr] = [supervisor.api, supervisor.token, (await user('HR')).api];
    rate = (await prisma.labourRate.findFirstOrThrow({ where: { active: true } })).id;
    [activity, other] = (await prisma.workActivity.findMany({ take: 2 })).map((x) => x.id) as [string, string];
  });
  afterAll(async () => {
    await prisma.setting.updateMany({ where: { key: 'projects.weekDays' }, data: { value: 'all' } });
    await server?.close();
  });

  // Thursday 18 December 2025 to Wednesday 7 January 2026: over a week, a month and a year end.
  const [FROM, TO] = ['2025-12-18', '2026-01-07'];
  let a: string;
  let b: string;
  it('has a day in every state a day can be in', async () => {
    [a, b] = [await worker(), await worker()];
    // Approved, with work approved from before the day starts, under a half-hour lunch.
    const early = await working(a, FROM, 'APPROVED', '06:00', '16:30', { lunchMinutes: 30 });
    await card(a, FROM, 'APPROVED', 480, 600, { timesheetId: early });
    await clock(a, FROM, '05:45', '17:30');
    await card(a, '2025-12-19', 'SUBMITTED', 360, 240);
    await clock(a, '2025-12-19', '07:00', '17:00');
    // A Saturday given out, then one closed at zero, one sent back and one not sent.
    await card(a, '2025-12-20', 'SUBMITTED', 240, 240, { dayOff: true });
    await clock(a, '2025-12-20', '08:00', '14:00');
    await card(a, '2025-12-29', 'CLOSED', 480, 300);
    await clock(a, '2025-12-29', '07:00', null);
    await card(a, '2025-12-31', 'RETURNED', 600, 500);
    await card(a, '2026-01-02', 'OPEN', 120, null);
    await card(a, '2026-01-05', 'SUBMITTED', 480, 480);
    // No card: recorded by hand, clocked only, and away.
    await working(b, '2025-12-18', 'APPROVED', '08:00', '17:00');
    await working(b, '2025-12-19', 'SUBMITTED', '08:00', '12:00');
    await clock(b, '2025-12-19', '07:00', '19:00');
    await working(b, '2025-12-22', 'DRAFT', '08:00', '12:00');
    await working(b, '2025-12-23', 'RETURNED', '08:00', '12:00');
    await clock(b, '2025-12-21', '08:00', '12:30');
    await prisma.absence.createMany({ data: (['LEAVE', 'SICK', 'ABSENT'] as const).map((kind, i) => ({ recipientId: b, workDate: date(plus('2026-01-05', i)), kind, markedById: adminId })) });
    const rows = (await sheets(FROM, TO, `&recipientId=${a}`)).rows;
    expect(rows.map((r) => [r.workDate, r.status, r.minutes, r.unallocatedMinutes, r.provisional, r.paidMinutes, r.overtimeMinutes])).toEqual([
      ['2026-01-05', 'SUBMITTED', 480, 0, true, null, null],
      ['2026-01-02', 'OPEN', 0, 360, true, null, null],
      ['2025-12-31', 'RETURNED', 500, 0, true, null, null],
      ['2025-12-29', 'CLOSED', 0, 0, false, 0, 0],
      ['2025-12-20', 'SUBMITTED', 240, 60, false, 300, 300],
      ['2025-12-19', 'SUBMITTED', 240, 300, false, 540, 0],
      // 05:45 to 17:30 less the half hour kept with the day: paid from 06:00, when its work was approved, an hour and a half of it overtime.
      [FROM, 'APPROVED', 600, 75, false, 660, 90],
    ]);
  });

  it('a range adds up to its days, over a week, a month and a year end', async () => {
    for (const [from, to] of [[FROM, TO], ['2025-12-29', '2026-01-04'], ['2025-12-15', '2025-12-21'], ['2025-12-31', '2026-01-01']] as const) {
      const days = daysOf(from, to);
      const range = (await busy(from, to, `&recipientId=${a}`)).people[0]!;
      const each = (await Promise.all(days.map((d) => busy(d, d, `&recipientId=${a}`)))).flatMap((w) => w.people.map((p) => p.totals));
      const sum = (f: (x: Figures) => number) => each.reduce((m, x) => m + f(x), 0);
      for (const key of ['days', 'plannedMinutes', 'workedMinutes', 'varianceMinutes', 'unallocatedMinutes', 'overbookedMinutes', 'overtimeMinutes'] as const) {
        expect(range.totals[key] ?? 0, `${key}, ${from} to ${to}`).toBe(sum((x) => x[key] ?? 0));
        expect(range.periods.reduce((m, p) => m + (p[key] ?? 0), 0), `${key} by period, ${from} to ${to}`).toBe(sum((x) => x[key] ?? 0));
      }
      expect(range.totals.provisional).toBe(each.some((x) => x.provisional));
      expect(range.totals.noClockOut).toBe(each.some((x) => x.noClockOut));
      for (const person of [a, b]) {
        const whole = await sheets(from, to, `&recipientId=${person}`);
        const parts = await Promise.all(days.map((d) => sheets(d, d, `&recipientId=${person}`)));
        const pay = (f: (p: PersonPay) => number) => parts.flatMap((p) => p.pay).reduce((m, p) => m + f(p), 0);
        const p = whole.pay[0];
        expect([p?.days, p?.minutes, p?.split.weekdayOvertime, p?.split.saturday, p?.split.sunday, p?.noClockOut, p?.leave, p?.sick, p?.absent].map((x) => x ?? 0))
          .toEqual([pay((x) => x.days), pay((x) => x.minutes), pay((x) => x.split.weekdayOvertime), pay((x) => x.split.saturday), pay((x) => x.split.sunday), pay((x) => x.noClockOut), pay((x) => x.leave), pay((x) => x.sick), pay((x) => x.absent)]);
        // What is listed pays what the totals say, and Who is busy has the same overtime.
        expect(whole.rows.reduce((m, r) => m + (r.paidMinutes ?? 0), 0)).toBe(p?.minutes ?? 0);
        expect(whole.counts.all).toBe(whole.rows.length);
        if (person === a) expect(whole.rows.reduce((m, r) => m + (r.overtimeMinutes ?? 0), 0)).toBe(range.totals.overtimeMinutes);
      }
    }
    const week = (await busy('2025-12-01', '2026-01-31', `&recipientId=${a}`)).people[0]!.periods;
    expect(week.map((p) => [p.from, p.to, p.days])).toEqual([['2025-12-15', '2025-12-21', 3], ['2025-12-29', '2026-01-04', 3], ['2026-01-05', '2026-01-11', 1]]);
  });

  it('counts each status over the whole range, whichever is listed, and still offers everyone', async () => {
    const d = await sheets(FROM, TO, `&recipientId=${a}&status=SUBMITTED`);
    expect(d.rows).toHaveLength(3);
    expect(d.counts).toEqual({ all: 7, OPEN: 1, SUBMITTED: 3, RETURNED: 1, APPROVED: 1, CLOSED: 1 });
    expect(d.pay).toHaveLength(1);
    expect(d.people.map((p) => p.id)).toEqual(expect.arrayContaining([a, b]));
  });

  it('hiding weekends changes no total, and says what was on them', async () => {
    const seen = async (from: string, to: string) => {
      const { hidesWeekends, hidden, ...rest } = await busy(from, to, `&recipientId=${a}`);
      return { hidesWeekends, hidden, rest };
    };
    const all = await seen('2025-12-15', '2025-12-21');
    expect([all.hidesWeekends, all.hidden]).toEqual([false, null]);
    await weekDays('working');
    const five = await seen('2025-12-15', '2025-12-21');
    expect(five.rest).toEqual(all.rest);
    expect(five).toMatchObject({ hidesWeekends: true, hidden: { days: 1, plannedMinutes: 240, workedMinutes: 240, unallocatedMinutes: 60 } });
    // Nothing on the weekend to speak of; and a Saturday asked for by itself is shown.
    expect(await seen('2026-01-05', '2026-01-11')).toMatchObject({ hidesWeekends: true, hidden: null });
    expect(await seen('2025-12-20', '2025-12-20')).toMatchObject({ hidesWeekends: false, hidden: null });
    expect((await admin('PATCH', '/settings', { updates: { 'projects.weekDays': 'some' } })).status).toBe(400);
    await weekDays('all');
  });

  it("gives a day's card only to those who see time", async () => {
    const [from, to] = ['2025-12-15', '2025-12-21'];
    expect((await busy(from, to, `&recipientId=${a}`)).people[0]!.periods.every((p) => p.cardId)).toBe(true);
    // A project's manager sees who is busy, and no card.
    const manager = await user('PROJECT_MANAGER');
    expect((await admin('POST', '/projects', { projectNumber: `DR-${run}`, name: `Ranges ${run}`, client: 'A client', status: 'ACTIVE', managerId: manager.id })).status).toBe(201);
    const theirs = (await manager.api<Workload>('GET', `/job-cards/workload?from=${from}&to=${to}&recipientId=${a}`)).body.people[0]!.periods;
    expect(theirs.map((p) => p.cardId)).toEqual([null, null, null]);
    const r = await hr<Workload>('GET', `/job-cards/workload?from=${from}&to=${to}&recipientId=${a}`);
    expect(r.body.people, 'HR gets only their own').toEqual([]);
  });

  it('refuses more than 184 days', async () => {
    for (const path of ['workload', 'timesheets']) expect((await sup('GET', `/job-cards/${path}?from=2025-07-01&to=2025-12-31`)).status, path).toBe(200);
    for (const path of ['workload', 'timesheets', 'timesheets/export']) {
      expect((await sup('GET', `/job-cards/${path}?from=2025-07-01&to=2026-01-01`)).status, path).toBe(400);
    }
  });

  describe('60 people over 184 days', () => {
    const [start, end] = ['2023-01-02', '2023-07-04'];
    let ids: string[];
    beforeAll(async () => {
      const names = Array.from({ length: 60 }, (_, i) => `Crew ${String(i).padStart(2, '0')} ${run}`);
      ids = await Promise.all(names.map((name) => worker(name)));
      const rules = rulesRecord(await timeRules());
      const days = daysOf(start, end).filter((d) => ![0, 6].includes(date(d).getUTCDay()));
      const all = ids.flatMap((recipientId, i) => days.map((day, k) => ({ recipientId, day, key: `${i}-${k}-${run}`, approved: (i + k) % 4 !== 0 })));
      await prisma.timesheet.createMany({ data: all.filter((x) => x.approved).map((x) => ({ id: `t-${x.key}`, recipientId: x.recipientId, workDate: date(x.day), status: 'APPROVED' as const, clockIn: at(x.day, '07:00'), clockOut: at(x.day, '18:00'), recordedById: adminId, rules })) });
      await prisma.timeEntry.createMany({ data: all.filter((x) => x.approved).map((x) => ({ timesheetId: `t-${x.key}`, startsAt: at(x.day, '08:00'), endsAt: at(x.day, '12:00'), minutes: 240, activityId: activity, ...split(240) })) });
      await prisma.jobCard.createMany({ data: all.map((x) => ({ id: `c-${x.key}`, recipientId: x.recipientId, workDate: date(x.day), dayMinutes: 480, dueAt: at(plus(x.day, 2), '00:00'), status: x.approved ? 'APPROVED' as const : 'CLOSED' as const, ...decided(x.approved ? 'APPROVED' : 'CLOSED'), timesheetId: x.approved ? `t-${x.key}` : null })) });
      await prisma.jobCardLine.createMany({ data: all.map((x) => ({ cardId: `c-${x.key}`, position: 1, activityId: activity, plannedMinutes: 480, workedMinutes: x.approved ? 240 : null })) });
      await prisma.clockTime.createMany({ data: all.map((x) => ({ recipientId: x.recipientId, workDate: date(x.day), clockIn: at(x.day, '07:00'), clockOut: at(x.day, '18:00'), loadedById: adminId })) });
      // As autovacuum leaves it soon after.
      await prisma.$executeRawUnsafe('ANALYZE job_cards, job_card_lines, clock_times, timesheets, time_entries');
    }, 120_000);
    // The other suites share the database, and a workshop of 60 more people is in their way.
    afterAll(async () => {
      const recipientId = { in: ids };
      await prisma.jobCard.deleteMany({ where: { recipientId } });
      await prisma.timesheet.deleteMany({ where: { recipientId } });
      await prisma.clockTime.deleteMany({ where: { recipientId } });
      await prisma.recipient.deleteMany({ where: { id: recipientId } });
    }, 60_000);

    it('everyone, and every timesheet, is on exactly one page', async () => {
      const people: string[] = [];
      for (let page: number | null = 1; page;) {
        const d: Workload = await busy(start, end, `&page=${page}`);
        expect(d.totals.people).toBe(60);
        people.push(...d.people.map((p) => p.recipient.id));
        page = d.nextPage;
      }
      expect([...people].sort()).toEqual([...ids].sort());
      const [rows, listed, to] = [[] as string[], [] as string[][], '2023-01-11'];
      let minutes = 0;
      for (let page: number | null = 1; page;) {
        const d: TimesheetReport = await sheets(start, to, `&page=${page}`);
        expect(d.rows.length).toBeLessThanOrEqual(100);
        expect(d.counts.all).toBe(480);
        minutes = d.pay.reduce((m, p) => m + p.minutes, 0);
        rows.push(...d.rows.map((r) => r.id));
        listed.push(...d.rows.map((r) => [r.workDate, r.recipient.name]));
        page = d.nextPage;
      }
      expect(new Set(rows).size).toBe(480);
      expect(rows).toHaveLength(480);
      expect(minutes, '07:00 to 18:00 less lunch').toBe(480 * 10 * 60);
      expect((await sheets(start, to, '&page=9')).rows).toEqual([]);
      // The Excel has them all in the same order, whatever page is asked for.
      const file = await fetch(`http://127.0.0.1:${server.port}/api/v1/job-cards/timesheets/export?from=${start}&to=${to}&page=2`, { headers: { authorization: `Bearer ${supToken}` } });
      expect(file.status).toBe(200);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(await file.arrayBuffer());
      const sheet = wb.getWorksheet('Timesheets')!;
      expect(Array.from({ length: sheet.rowCount - 3 }, (_, i) => [sheet.getRow(i + 4).getCell(1).value, sheet.getRow(i + 4).getCell(2).value])).toEqual(listed);
    });

    it('answers in under a second', async () => {
      for (const ask of [() => busy(start, end), () => sheets(start, end)]) {
        // The quickest of three: what the work takes, not what else the machine was doing.
        const took: number[] = [];
        for (let i = 0; i < 3; i++) {
          const began = performance.now();
          await ask();
          took.push(performance.now() - began);
        }
        expect(Math.min(...took), `${ask}: ${took.map(Math.round).join(', ')} ms`).toBeLessThan(1000);
      }
    });
  });

  it('migration 109 rolls back and goes on again', async () => {
    const sql = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8').split(/;\s*$/m).filter((x) => x.replace(/--.*$/gm, '').trim());
    await expect(prisma.$transaction(async (tx) => {
      for (let twice = 0; twice < 2; twice++) for (const s of sql('prisma/rollbacks/20260101000109_week_days_setting.sql')) await tx.$executeRawUnsafe(s);
      expect(await tx.setting.count({ where: { key: 'projects.weekDays' } })).toBe(0);
      for (let twice = 0; twice < 2; twice++) for (const s of sql('prisma/migrations/20260101000109_week_days_setting/migration.sql')) await tx.$executeRawUnsafe(s);
      expect(await tx.setting.findUnique({ where: { key: 'projects.weekDays' } })).toMatchObject({ value: 'all', enumOptions: ['all', 'working'] });
      throw new LookedOnly();
    }, { timeout: 30_000 })).rejects.toBeInstanceOf(LookedOnly);
  });
});
