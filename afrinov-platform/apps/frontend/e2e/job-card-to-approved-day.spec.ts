// Browser workflow BP-09 (QA-06): a worker's job card becomes an approved,
// paid working day (ADR-073). The plan gives a fitter 4 h of cutting on a
// Monday; the morning's card goes out; HR loads the clock times; the fitter
// fills the card in and sends it on My job card; the Workshop Manager agrees
// on To approve. The server is asked what it stored: the card approved at 4 h,
// the step finished, and the hours booked to the project.
//
// The day is in the past, as in the integration suite, so the spec doesn't
// depend on the day it runs (cards go out only on working days). A card is
// issued by the backend's own morning job, not through the API, so this spec
// runs that job, and keeps the card open past its cut-off, through the
// backend's code: loaded by a computed path, so the frontend's typecheck
// doesn't take in the backend.
import { test, expect } from '@playwright/test';
import { mkdir, rm, stat, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { adminApi, apiAs, browserAs, ok, person, runId } from './workflow.js';

const DAY = '2026-03-02'; // a Monday
const MORNING = new Date(`${DAY}T05:30:00Z`); // 07:30 in South Africa

interface Backend {
  tickJobCards: (now: Date) => Promise<unknown>;
  prisma: {
    jobCard: { findFirst: (q: object) => Promise<{ id: string } | null>; update: (q: object) => Promise<unknown> };
    setting: { findUnique: (q: object) => Promise<{ value: unknown } | null>; update: (q: object) => Promise<unknown> };
    $disconnect: () => Promise<void>;
  };
}

async function backendCode(): Promise<Backend> {
  const src = resolve(dirname(fileURLToPath(import.meta.url)), '../../backend/src');
  const load = (file: string) => import(pathToFileURL(resolve(src, file)).href);
  const [job, db] = await Promise.all([load('modules/project-control/job-card.job.ts'), load('shared/db.ts')]);
  return { tickJobCards: job.tickJobCards, prisma: db.prisma };
}

/**
 * The morning job works on the whole database: it brings every active plan up to the morning it is told it is,
 * and issues a card to every worker. Two runs of this spec side by side would move each other's plan, so a
 * second waits for the first. The run holding the lock touches it every few seconds, so a lock untouched
 * for half a minute was left by a run that died, and is taken over; a slow run is never mistaken for one.
 */
async function oneAtATime(): Promise<() => Promise<void>> {
  const lock = resolve(tmpdir(), 'afrinov-e2e-job-cards.lock');
  for (const waitUntil = Date.now() + 240_000; ;) {
    try {
      await mkdir(lock);
      const beat = setInterval(() => { const now = new Date(); void utimes(lock, now, now).catch(() => {}); }, 5_000);
      return async () => { clearInterval(beat); await rm(lock, { recursive: true, force: true }); };
    } catch {
      const age = await stat(lock).then((s) => Date.now() - s.mtimeMs, () => 0);
      if (age > 30_000) await rm(lock, { recursive: true, force: true });
      else if (Date.now() > waitUntil) throw new Error(`Another run of this spec still holds ${lock}`);
      else await new Promise((settle) => setTimeout(settle, 250));
    }
  }
}

interface Card { id: string; status: string; bookedMinutes: number; workDate: string }
interface Step { id: string; name: string; progress: number; actualStart: string | null; actualEnd: string | null }
interface Schedule { id: string; steps: Step[] }

test('a job card is filled in by its worker and agreed by the Workshop Manager', async ({ browser }) => {
  test.setTimeout(330_000); // with time to wait for another run of it
  const run = runId();
  const projectNumber = `E2E-JC-${run}`;
  // Everything after the lock is undone in order, set-up included, so a failure anywhere still releases it.
  const closers: Array<() => Promise<void>> = [await oneAtATime()];
  try {
    const { api: admin, dispose } = await adminApi();
    closers.push(dispose);
    const backend = await backendCode();
    closers.push(() => backend.prisma.$disconnect());
    const before = (await backend.prisma.setting.findUnique({ where: { key: 'projects.jobCardsFrom' } }))?.value ?? '';
    closers.push(async () => { await backend.prisma.setting.update({ where: { key: 'projects.jobCardsFrom' }, data: { value: before } }); });
    // Set-up: a fitter who signs in, their HR, their Workshop Manager, and a plan with 4 h of cutting on the day.
    const manager = await person(admin, run, 'Workshop', ['WORKSHOP_MANAGER']);
    const hrPerson = await person(admin, run, 'HR', ['HR']);
    const fitter = await person(admin, run, 'Fitter', ['VIEWER']);
    const [rate] = ok(await admin<Array<{ id: string }>>('GET', '/labour-rates?active=true'), 200, 'labour rates');
    expect(rate, 'the seed has a labour rate').toBeDefined();
    const recipientId = ok(await admin<{ id: string }>('POST', '/recipients', { name: fitter.name, type: 'WORKER', labourRateId: rate!.id, userId: fitter.id }), 201, 'fitter on Recipients').id;
    ok(await admin('POST', '/projects', { projectNumber, name: `E2E job card job ${run}`, client: 'E2E client', status: 'ACTIVE' }), 201, 'project');
    let schedule = ok(await admin<Schedule>('POST', `/projects/${projectNumber}/schedules`, { name: 'Main' }), 201, 'schedule');
    schedule = ok(await admin<Schedule>('POST', `/project-schedules/${schedule.id}/steps`, { name: 'Cut', baselineStart: DAY, baselineEnd: DAY }), 201, 'step');
    const cut = schedule.steps.find((s) => s.name === 'Cut')!;
    ok(await admin('PUT', `/project-steps/${cut.id}/crew`, { crew: [{ recipientId, plannedHours: 4, hoursPerDay: 4 }] }), 200, 'crew');
    ok(await admin('PATCH', `/project-schedules/${schedule.id}`, { status: 'ACTIVE' }), 200, 'plan active');

    // The morning's card, as the backend issues it, kept open to be sent. Job cards are on only while the job runs:
    // nothing after it reads the setting but the screens' notice.
    await backend.prisma.setting.update({ where: { key: 'projects.jobCardsFrom' }, data: { value: DAY } });
    await backend.tickJobCards(MORNING);
    await backend.prisma.setting.update({ where: { key: 'projects.jobCardsFrom' }, data: { value: before } });
    const issued = await backend.prisma.jobCard.findFirst({ where: { recipientId, workDate: new Date(`${DAY}T00:00:00Z`) } });
    expect(issued, 'the morning job issued a card').not.toBeNull();
    await backend.prisma.jobCard.update({ where: { id: issued!.id }, data: { status: 'OPEN', dueAt: new Date(Date.now() + 3_600_000) } });

    // HR's clock times for the day.
    const hr = await apiAs(hrPerson.email, hrPerson.password);
    closers.push(hr.dispose);
    ok(await hr.api('PUT', `/clock-times/${DAY}`, { people: [{ recipientId, clockIn: '07:00', clockOut: '16:00', long: true }] }), 200, 'clock times');

    // The fitter fills in their card and sends it.
    const worker = await browserAs(browser, fitter);
    closers.push(() => worker.context.close());
    await worker.page.goto('/job-cards');
    const line = `${projectNumber} Cut`;
    // The card holding the day's work: the only one with this project on it.
    const sheet = worker.page.getByRole('article').filter({ hasText: projectNumber });
    await sheet.getByLabel(`Hours worked, ${line}`).fill('4');
    await sheet.getByLabel(`Is it finished?, ${line}`).selectOption('FINISHED');
    const sent = worker.page.waitForResponse((r) => new URL(r.url()).pathname === `/api/v1/job-cards/${issued!.id}` && r.request().method() === 'PUT');
    await sheet.getByRole('button', { name: 'Send for approval' }).click();
    expect((await sent).status()).toBe(200);
    const wmApi = await apiAs(manager.email, manager.password);
    closers.push(wmApi.dispose);
    const card = () => wmApi.api<Card>('GET', `/job-cards/${issued!.id}`);
    expect(ok(await card(), 200, 'card after sending')).toMatchObject({ status: 'SUBMITTED', bookedMinutes: 240 });

    // The Workshop Manager agrees.
    const approver = await browserAs(browser, manager);
    closers.push(() => approver.context.close());
    await approver.page.goto('/job-cards');
    await approver.page.getByRole('tab', { name: 'To approve' }).click();
    const approved = approver.page.waitForResponse((r) => new URL(r.url()).pathname === `/api/v1/job-cards/${issued!.id}/approve`);
    await approver.page.getByRole('button', { name: `I agree, approve ${fitter.name}'s timesheet` }).click();
    expect((await approved).status()).toBe(200);
    await expect(approver.page.getByRole('button', { name: `I agree, approve ${fitter.name}'s timesheet` })).toHaveCount(0);

    // Stored: the card approved at 4 h; the step done on the day; 4 h booked to the project.
    expect(ok(await card(), 200, 'card after approval')).toMatchObject({ status: 'APPROVED', bookedMinutes: 240 });
    const step = ok(await admin<Schedule>('GET', `/project-schedules/${schedule.id}`), 200, 'schedule after').steps.find((s) => s.id === cut.id)!;
    expect(step).toMatchObject({ progress: 100, actualStart: DAY, actualEnd: DAY });
    const control = ok(await admin<{ hours: { booked: string } }>('GET', `/projects/${projectNumber}/control`), 200, 'project control');
    expect(Number(control.hours.booked)).toBe(4);

    // And the fitter's own page shows the card as the server has it.
    await worker.page.reload();
    // In full while it is their newest card; as a line of its own under a newer one.
    const inFull = worker.page.getByRole('article').filter({ hasText: projectNumber }).filter({ hasText: 'Approved' })
      .getByRole('row').filter({ hasText: projectNumber }).filter({ hasText: '100%' });
    const asLine = worker.page.getByText('Approved', { exact: true }).locator('..').filter({ hasText: '4 h worked' });
    await expect(inFull.or(asLine).first()).toBeVisible();
  } finally {
    // Newest first, the lock last; one that fails doesn't stop the rest, nor hide the test's own failure.
    for (const close of closers.reverse()) await close().catch((err: unknown) => console.error('Clean-up step failed:', err));
  }
});
