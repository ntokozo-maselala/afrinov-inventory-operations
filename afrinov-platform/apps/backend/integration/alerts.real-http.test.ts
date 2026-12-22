// Real-HTTP + real-database test of the alerts (ADR-088). The snapshot is
// taken from the database as the running job takes it, with backup_runs
// written as the backup service writes them; the request window is filled by
// real requests through the server's hooks. Rows are removed again, so the CI
// backup drill that runs later sees only its own.
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, startServer, type TestServer } from './helpers.js';
import { conditionsOf } from '../src/modules/alerts/alert-rules.js';
import { createAlertMonitor, takeSnapshot } from '../src/modules/alerts/alert.job.js';
import { createRequestStats, requestStats } from '../src/modules/alerts/request-stats.js';
import type { AlertMessage } from '../src/modules/alerts/alert-mailer.js';

describe('alerts over a real database and real HTTP', () => {
  let server: TestServer;
  let api: ReturnType<typeof client>;
  const ids: string[] = [];
  const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);

  async function addRun(kind: string, status: string, ago: number, offsite = true) {
    const row = await prisma.backupRun.create({
      data: { kind, status, startedAt: hoursAgo(ago + 0.05), finishedAt: hoursAgo(ago), fileName: 'afrinov-test.dump.gpg', sizeBytes: BigInt(1), offsite, detail: status === 'FAILED' ? 'disk full' : null },
    });
    ids.push(row.id);
  }

  const keys = async () => conditionsOf(await takeSnapshot(new Date(), createRequestStats())).map((c) => c.key);

  beforeAll(async () => {
    server = await startServer();
    api = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    await prisma.backupRun.deleteMany({});
  });

  afterAll(async () => {
    await prisma.backupRun.deleteMany({ where: { id: { in: ids } } });
    await server?.close();
  });

  it('opens a backup alert on an install that has never backed up, and a restore test reminder', async () => {
    expect(await keys()).toEqual(expect.arrayContaining(['backup', 'restore-test']));
    expect(await keys()).not.toContain('database-down');
  });

  it('closes both once a backup went off site and a restore test passed', async () => {
    await addRun('BACKUP', 'OK', 2);
    await addRun('RESTORE_TEST', 'OK', 2, false);
    expect(await keys()).not.toEqual(expect.arrayContaining(['backup']));
    expect(await keys()).not.toContain('restore-test');
  });

  it('emails a failed backup once, then that it cleared', async () => {
    const sent: AlertMessage[] = [];
    const log = { info: () => {}, warn: () => {}, error: () => {} };
    const monitor = createAlertMonitor({
      site: 'Afrinov OMS', log,
      sender: { describe: 'test', async send(m) { sent.push(m); } },
      snapshot: (now) => takeSnapshot(now, createRequestStats()),
    });
    await monitor.tick();
    expect(sent).toHaveLength(0);

    await addRun('BACKUP', 'FAILED', 0.1, false);
    await monitor.tick();
    await monitor.tick();
    expect(sent.map((m) => m.subject)).toEqual(['[Afrinov OMS] PROBLEM: The last backup failed']);
    expect(sent[0]!.body).toContain('disk full');

    await addRun('BACKUP', 'OK', 0);
    await monitor.tick();
    expect(sent.map((m) => m.subject)).toEqual([
      '[Afrinov OMS] PROBLEM: The last backup failed',
      '[Afrinov OMS] Cleared: The last backup failed',
    ]);
  });

  it('counts real requests: page reads timed, server errors counted, probes left out', async () => {
    requestStats.take();
    for (let i = 0; i < 3; i += 1) expect((await api('GET', '/materials?limit=5')).status).toBe(200);
    expect((await api('GET', '/health/ready')).status).toBe(200);
    expect((await api('POST', '/materials', {})).status).toBe(400);
    const figures = requestStats.take();
    expect(figures.reads).toBe(3);
    expect(figures.requests).toBeGreaterThanOrEqual(5);
    expect(figures.serverErrors).toBe(0);
    expect(figures.readP95Ms).toBeGreaterThan(0);
  });
});
