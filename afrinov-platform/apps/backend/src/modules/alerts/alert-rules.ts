// What is wrong, from what the API can see (ADR-088). Every five minutes the
// alert job takes a snapshot and asks this which conditions are open; the
// alert state (alert-state.ts) decides who hears about which. Pure, so each
// rule is tested on its own.
//
// What the API can't see is watched from outside: the server or the API being
// down is the Azure availability test's to report.
import type { BackupHealth } from '../backups/backup-status.js';
import type { ReconciliationHealth } from '../inventory/stock-reconciliation.js';
import { PERFORMANCE_TARGETS } from '../../shared/performance-targets.js';

/** Server errors in one five-minute window before it is an alert: one is a defect to read, five is an outage. */
export const SERVER_ERROR_THRESHOLD = 5;
/** Page reads in one window before their speed is judged: a handful says nothing. */
export const SLOW_PAGES_MIN_READS = 50;

export type Severity = 'critical' | 'warning';

export interface Condition {
  /** Stable while the same thing stays wrong: an alert opens and clears by its key. */
  key: string;
  severity: Severity;
  title: string;
  detail: string;
}

/** What the requests in the window did (request-stats.ts). */
export interface RequestFigures {
  requests: number;
  serverErrors: number;
  reads: number;
  readP95Ms: number;
  stockFloorRefusals: number;
}

export interface Snapshot {
  /** Null when the database answered; the reason when it didn't. */
  databaseError: string | null;
  requests: RequestFigures;
  /** Null when it couldn't be read (the database being down is its own condition). */
  backup: BackupHealth | null;
  reconciliation: ReconciliationHealth | null;
}

const WHERE = 'Settings → Data & backup';

export function conditionsOf(s: Snapshot): Condition[] {
  const out: Condition[] = [];
  const r = s.requests;

  if (s.databaseError !== null) {
    out.push({
      key: 'database-down',
      severity: 'critical',
      title: 'The API cannot reach the database',
      detail: `Every page that reads or saves anything is failing. On the server: docker compose ps, then docker compose logs db. (${s.databaseError})`,
    });
  }

  if (r.serverErrors >= SERVER_ERROR_THRESHOLD) {
    out.push({
      key: 'server-errors',
      severity: 'critical',
      title: 'The API is answering with server errors',
      detail: `${r.serverErrors} of ${r.requests} requests in the last five minutes failed with a server error. On the server: docker compose logs backend --since 10m.`,
    });
  }

  if (r.reads >= SLOW_PAGES_MIN_READS && r.readP95Ms > PERFORMANCE_TARGETS.readP95Ms) {
    out.push({
      key: 'slow-pages',
      severity: 'warning',
      title: 'Pages are slow',
      detail: `95 in 100 of the last five minutes' ${r.reads} page reads took up to ${Math.round(r.readP95Ms)} ms; the target is ${PERFORMANCE_TARGETS.readP95Ms} ms (QA-08). Check the server's load: docker stats.`,
    });
  }

  if (r.stockFloorRefusals > 0) {
    out.push({
      key: 'stock-floor-refused',
      severity: 'critical',
      title: 'The database refused a stock movement below zero',
      detail: `${r.stockFloorRefusals} in the last five minutes. Stock is still correct, but a code path skipped its own check: report it as a defect with the request id from docker compose logs backend | grep stock-floor-refused (ADR-047).`,
    });
  }

  const b = s.backup;
  if (b) {
    if (b.backup.state === 'FAILED') {
      out.push({ key: 'backup', severity: 'critical', title: 'The last backup failed',
        detail: `${b.backup.lastRun?.detail ?? 'No reason was recorded.'} Last good backup: ${b.backup.lastSuccessAt ?? 'none'}. See ${WHERE}, and docker compose logs backup.` });
    } else if (b.backup.state === 'LATE') {
      out.push({ key: 'backup', severity: 'critical', title: 'No backup in the last day',
        detail: `Last good backup: ${b.backup.lastSuccessAt ?? 'none'}. Check the backup service is running: docker compose ps backup.` });
    } else if (b.backup.state === 'NONE') {
      out.push({ key: 'backup', severity: 'critical', title: 'There is no backup yet',
        detail: `Take one now: docker compose run --rm backup now (deployment guide, Part 8).` });
    } else if (b.backup.state === 'LOCAL_ONLY') {
      out.push({ key: 'backup-offsite', severity: 'warning', title: 'The last backup was not copied off site',
        detail: `A copy on the server is lost with the server. Check BACKUP_REMOTE and the Azure access (backup-and-recovery.md). See ${WHERE}.` });
    }

    if (b.restoreTest.state === 'FAILED') {
      out.push({ key: 'restore-test', severity: 'critical', title: 'The last restore test failed',
        detail: `${b.restoreTest.lastRun?.detail ?? 'No reason was recorded.'} A backup that can't be restored is no backup. See ${WHERE}.` });
    } else if (b.restoreTest.state === 'DUE' || b.restoreTest.state === 'NONE') {
      out.push({ key: 'restore-test', severity: 'warning', title: 'A restore test is due',
        detail: `Last passed: ${b.restoreTest.lastSuccessAt ?? 'never'}. Run it every three months (deployment guide, Part 8.3), and have the owner sign it off.` });
    }
  }

  const c = s.reconciliation;
  if (c) {
    if (c.state === 'DRIFT') {
      out.push({ key: 'stock-check', severity: 'critical', title: 'Stock figures do not add up',
        detail: `The daily check found ${c.lastRun?.problemCount ?? 'some'} balance(s) that differ from their movements. Nothing is lost; don't correct by hand. Report it as a defect with the list in ${WHERE} (ADR-047).` });
    } else if (c.state === 'FAILED') {
      out.push({ key: 'stock-check', severity: 'warning', title: 'The daily stock check could not run',
        detail: `It tries again each hour. docker compose logs backend | grep stock-check-failed.` });
    } else if (c.state === 'LATE') {
      out.push({ key: 'stock-check', severity: 'warning', title: 'The daily stock check is late',
        detail: `Last run: ${c.lastRun?.finishedAt ?? 'never'}. It runs from the API: check the backend has been running.` });
    }
  }

  return out;
}

/**
 * The conditions this snapshot could not judge: with the database down, or a
 * health read failing, the backup and stock-check figures are unknown, not
 * healthy. An alert open under these keys stays open (`keepUnjudged`), so
 * nobody is told it cleared when nothing was seen.
 */
export function unjudgedKeys(s: Snapshot): string[] {
  const out: string[] = [];
  if (s.backup === null) out.push('backup', 'backup-offsite', 'restore-test');
  if (s.reconciliation === null) out.push('stock-check');
  return out;
}
