import { describe, expect, it } from 'vitest';
import { conditionsOf, SERVER_ERROR_THRESHOLD, SLOW_PAGES_MIN_READS, type Snapshot } from './alert-rules.js';
import type { BackupHealth } from '../backups/backup-status.js';
import type { ReconciliationHealth } from '../inventory/stock-reconciliation.js';
import { PERFORMANCE_TARGETS } from '../../shared/performance-targets.js';

const NOW = '2027-01-10T10:00:00.000Z';

const healthyBackup: BackupHealth = {
  backup: { state: 'OK', lastSuccessAt: NOW, lastRun: null },
  restoreTest: { state: 'OK', lastSuccessAt: NOW, lastRun: null },
  recent: [],
};
const healthyCheck: ReconciliationHealth = { state: 'OK', lastRun: null };

function snapshot(over: Partial<Snapshot> = {}): Snapshot {
  return {
    databaseError: null,
    requests: { requests: 100, serverErrors: 0, reads: 80, readP95Ms: 120, stockFloorRefusals: 0 },
    backup: healthyBackup,
    reconciliation: healthyCheck,
    ...over,
  };
}

const keys = (s: Snapshot) => conditionsOf(s).map((c) => c.key);

describe('conditionsOf', () => {
  it('finds nothing wrong on a healthy snapshot', () => {
    expect(conditionsOf(snapshot())).toEqual([]);
  });

  it('opens database-down, without the driver words', () => {
    const [c] = conditionsOf(snapshot({ databaseError: 'the database did not answer', backup: null, reconciliation: null }));
    expect(c).toMatchObject({ key: 'database-down', severity: 'critical' });
  });

  it('opens server-errors from the threshold on, not below it', () => {
    const at = (n: number) => keys(snapshot({ requests: { ...snapshot().requests, serverErrors: n } }));
    expect(at(SERVER_ERROR_THRESHOLD - 1)).toEqual([]);
    expect(at(SERVER_ERROR_THRESHOLD)).toEqual(['server-errors']);
  });

  it('judges page speed against the QA-08 read target, only with enough reads', () => {
    const slow = PERFORMANCE_TARGETS.readP95Ms + 1;
    const at = (reads: number, p95: number) => keys(snapshot({ requests: { ...snapshot().requests, reads, readP95Ms: p95 } }));
    expect(at(SLOW_PAGES_MIN_READS, slow)).toEqual(['slow-pages']);
    expect(at(SLOW_PAGES_MIN_READS - 1, slow)).toEqual([]);
    expect(at(SLOW_PAGES_MIN_READS, PERFORMANCE_TARGETS.readP95Ms)).toEqual([]);
  });

  it('opens stock-floor-refused on a single refusal', () => {
    expect(keys(snapshot({ requests: { ...snapshot().requests, stockFloorRefusals: 1 } }))).toEqual(['stock-floor-refused']);
  });

  it.each([
    ['FAILED', 'backup', 'critical'],
    ['LATE', 'backup', 'critical'],
    ['NONE', 'backup', 'critical'],
    ['LOCAL_ONLY', 'backup-offsite', 'warning'],
  ] as const)('a backup %s opens %s (%s)', (state, key, severity) => {
    const backup = { ...healthyBackup, backup: { ...healthyBackup.backup, state } };
    expect(conditionsOf(snapshot({ backup }))).toEqual([expect.objectContaining({ key, severity })]);
  });

  it.each([
    ['FAILED', 'critical'],
    ['DUE', 'warning'],
    ['NONE', 'warning'],
  ] as const)('a restore test %s opens restore-test (%s)', (state, severity) => {
    const backup = { ...healthyBackup, restoreTest: { ...healthyBackup.restoreTest, state } };
    expect(conditionsOf(snapshot({ backup }))).toEqual([expect.objectContaining({ key: 'restore-test', severity })]);
  });

  it.each([
    ['DRIFT', 'critical'],
    ['FAILED', 'warning'],
    ['LATE', 'warning'],
  ] as const)('a stock check %s opens stock-check (%s)', (state, severity) => {
    expect(conditionsOf(snapshot({ reconciliation: { state, lastRun: null } }))).toEqual([expect.objectContaining({ key: 'stock-check', severity })]);
  });

  it('says nothing of a stock check that has not run yet: it runs on start', () => {
    expect(conditionsOf(snapshot({ reconciliation: { state: 'NONE', lastRun: null } }))).toEqual([]);
  });

  it('says nothing of backups or the stock check it could not read', () => {
    expect(conditionsOf(snapshot({ backup: null, reconciliation: null }))).toEqual([]);
  });
});
