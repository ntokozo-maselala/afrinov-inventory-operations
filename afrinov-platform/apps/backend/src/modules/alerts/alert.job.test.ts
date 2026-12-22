import { describe, expect, it, vi } from 'vitest';
import { createAlertMonitor, messageOf, startAlerts } from './alert.job.js';
import type { Snapshot } from './alert-rules.js';
import type { AlertMessage } from './alert-mailer.js';

const t0 = new Date('2027-01-10T08:00:00Z'); // 10:00 in South Africa
const later = (minutes: number) => new Date(t0.getTime() + minutes * 60_000);

const quiet = { requests: 0, serverErrors: 0, reads: 0, readP95Ms: 0, stockFloorRefusals: 0 };
const up: Snapshot = { databaseError: null, requests: quiet, backup: null, reconciliation: null };
const down: Snapshot = { ...up, databaseError: 'the database did not answer' };

function monitor(snapshots: Snapshot[], failSends = 0) {
  const sent: AlertMessage[] = [];
  let failures = failSends;
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const m = createAlertMonitor({
    site: 'Afrinov OMS',
    log,
    sender: {
      describe: 'test',
      async send(message) {
        if (failures > 0) { failures -= 1; throw new Error('Graph is down'); }
        sent.push(message);
      },
    },
    snapshot: async () => snapshots.shift() ?? up,
  });
  return { m, sent, log };
}

describe('the alert monitor', () => {
  it('emails when the database goes, nothing while it stays down, and once when it is back', async () => {
    const { m, sent } = monitor([down, down, up]);
    await m.tick(t0);
    await m.tick(later(5));
    await m.tick(later(10));
    expect(sent.map((s) => s.subject)).toEqual([
      '[Afrinov OMS] PROBLEM: The API cannot reach the database',
      '[Afrinov OMS] Cleared: The API cannot reach the database',
    ]);
    expect(sent[1]!.body).toContain('open since 10 Jan 2027, 10:00 SAST');
  });

  it('logs a failed send and sends it at the next check', async () => {
    const { m, sent, log } = monitor([down, down], 1);
    await m.tick(t0);
    expect(sent).toHaveLength(0);
    expect(log.error).toHaveBeenCalledWith(expect.objectContaining({ event: 'alert-not-sent', reason: 'Graph is down' }), expect.any(String));
    await m.tick(later(5));
    expect(sent.map((s) => s.subject)).toEqual(['[Afrinov OMS] PROBLEM: The API cannot reach the database']);
  });

  it('keeps a backup alert open while the database is down, rather than telling it cleared', async () => {
    const lateBackup: Snapshot = {
      ...up,
      backup: {
        backup: { state: 'LATE', lastSuccessAt: null, lastRun: null },
        restoreTest: { state: 'OK', lastSuccessAt: null, lastRun: null },
        recent: [],
      },
      reconciliation: { state: 'OK', lastRun: null },
    };
    const { m, sent } = monitor([lateBackup, down, lateBackup]);
    await m.tick(t0);
    await m.tick(later(5));
    await m.tick(later(10));
    expect(sent.map((s) => s.subject)).toEqual([
      '[Afrinov OMS] PROBLEM: No backup in the last day',
      '[Afrinov OMS] PROBLEM: The API cannot reach the database',
      '[Afrinov OMS] Cleared: The API cannot reach the database',
    ]);
    expect([...m.open().keys()]).toEqual(['backup']);
  });

  it('logs every change as an alert event, whether or not it is emailed', async () => {
    const { m, log } = monitor([down]);
    await m.tick(t0);
    expect(log.warn).toHaveBeenCalledWith(expect.objectContaining({ event: 'alert', change: 'opened', key: 'database-down' }), expect.any(String));
  });
});

describe('messageOf', () => {
  const backup = { key: 'backup', severity: 'critical' as const, title: 'The last backup failed', detail: 'disk full' };
  const slow = { key: 'slow-pages', severity: 'warning' as const, title: 'Pages are slow', detail: 'busy' };

  it('names one problem in the subject', () => {
    const m = messageOf('stock.example.test', [{ kind: 'opened', condition: backup }], t0);
    expect(m.subject).toBe('[stock.example.test] PROBLEM: The last backup failed');
    expect(m.body).toContain('stock.example.test, 10 Jan 2027, 10:00 SAST');
    expect(m.body).toContain('PROBLEM: The last backup failed\ndisk full');
  });

  it('counts several in the subject and lists each in the body', () => {
    const m = messageOf('Afrinov OMS', [
      { kind: 'opened', condition: slow },
      { kind: 'reminder', condition: backup, openedAt: later(-24 * 60) },
      { kind: 'cleared', condition: { ...backup, key: 'stock-check', title: 'Stock figures do not add up' }, openedAt: later(-60) },
    ], t0);
    expect(m.subject).toBe('[Afrinov OMS] 2 open, 1 cleared: Pages are slow and more');
    expect(m.body).toContain('Warning: Pages are slow\nbusy');
    expect(m.body).toContain('PROBLEM: The last backup failed (still open since 09 Jan 2027, 10:00 SAST)');
    expect(m.body).toContain('Cleared: Stock figures do not add up (open since 10 Jan 2027, 09:00 SAST)');
  });
});

describe('startAlerts', () => {
  it('runs one check at a time: a tick due while one is still sending is skipped', async () => {
    vi.useFakeTimers();
    try {
      const releases: (() => void)[] = [];
      let snapshots = 0;
      const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
      const sender = {
        describe: 'test',
        send: () => new Promise<void>((resolve) => { releases.push(resolve); }),
      };
      const handle = startAlerts({ site: 'Afrinov OMS', log, sender, snapshot: async () => { snapshots += 1; return down; } }, 1_000, 1_000);
      await vi.advanceTimersByTimeAsync(1_000); // the first check: opens database-down, its send still going
      await vi.advanceTimersByTimeAsync(3_000); // three ticks due while it sends
      expect(snapshots).toBe(1);
      expect(releases).toHaveLength(1);
      releases[0]!();
      await vi.advanceTimersByTimeAsync(1_000); // the next tick runs, and finds nothing new to send
      expect(snapshots).toBe(2);
      expect(releases).toHaveLength(1);
      handle.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
