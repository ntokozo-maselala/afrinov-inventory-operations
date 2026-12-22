// The alert job (ADR-088): every five minutes, take a snapshot of what the API
// can see, work out which conditions are open (alert-rules.ts), and email the
// Admins what opened, what is still open after a day and what cleared
// (alert-state.ts). One message a tick at most. Never stops the server: a tick
// that throws is logged and the next one runs.
import { prisma } from '../../shared/db.js';
import { BackupStatusService } from '../backups/backup-status.js';
import { StockReconciliationService } from '../inventory/stock-reconciliation.js';
import { conditionsOf, unjudgedKeys, type Condition, type Snapshot } from './alert-rules.js';
import { changesOf, keepUnjudged, nextState, type Change, type OpenAlert } from './alert-state.js';
import type { AlertLog, AlertMessage, AlertSender } from './alert-mailer.js';
import { requestStats, type RequestStats } from './request-stats.js';

export const ALERT_EVERY_MS = 5 * 60 * 1000;
/** The first tick waits a minute, so the API is up and the window has requests in it. */
export const FIRST_TICK_MS = 60 * 1000;

const SA_TIME = new Intl.DateTimeFormat('en-ZA', {
  timeZone: 'Africa/Johannesburg', dateStyle: 'medium', timeStyle: 'short',
});
const sa = (d: Date) => `${SA_TIME.format(d)} SAST`;

const line = (c: Condition) => `${c.severity === 'critical' ? 'PROBLEM' : 'Warning'}: ${c.title}`;

/** One email for everything this tick changed. Plain text: it is read on a phone. */
export function messageOf(site: string, changes: readonly Change[], now: Date): AlertMessage {
  const opened = changes.filter((c) => c.kind === 'opened');
  const reminders = changes.filter((c) => c.kind === 'reminder');
  const cleared = changes.filter((c) => c.kind === 'cleared');
  const still = [...opened, ...reminders];

  let subject: string;
  if (still.length === 1 && cleared.length === 0) subject = line(still[0]!.condition);
  else if (still.length === 0 && cleared.length === 1) subject = `Cleared: ${cleared[0]!.condition.title}`;
  else {
    const parts = [];
    if (still.length > 0) parts.push(`${still.length} open`);
    if (cleared.length > 0) parts.push(`${cleared.length} cleared`);
    subject = `${parts.join(', ')}: ${(still[0] ?? cleared[0])!.condition.title}${changes.length > 1 ? ' and more' : ''}`;
  }

  const blocks: string[] = [];
  for (const c of opened) blocks.push(`${line(c.condition)}\n${c.condition.detail}`);
  for (const c of reminders) blocks.push(`${line(c.condition)} (still open since ${sa(c.openedAt)})\n${c.condition.detail}`);
  for (const c of cleared) blocks.push(`Cleared: ${c.condition.title} (open since ${sa(c.openedAt)})`);
  const body = [
    `${site}, ${sa(now)}`,
    '',
    blocks.join('\n\n'),
    '',
    '—',
    'Sent by the Afrinov OMS when something needs an Admin. Each problem is sent when it starts, again each day it stays, and once when it clears.',
    'What each means and what to do: deployment guide, Part 11, "When something goes wrong".',
  ].join('\n');
  return { subject: `[${site}] ${subject}`, body };
}

export interface AlertMonitorDeps {
  site: string;
  sender: AlertSender;
  log: AlertLog;
  snapshot: (now: Date) => Promise<Snapshot>;
}

export interface AlertMonitor {
  tick(now?: Date): Promise<Change[]>;
  open(): ReadonlyMap<string, OpenAlert>;
}

export function createAlertMonitor(deps: AlertMonitorDeps): AlertMonitor {
  let state = new Map<string, OpenAlert>();
  return {
    open: () => state,
    async tick(now = new Date()) {
      const snapshot = await deps.snapshot(now);
      const conditions = keepUnjudged(state, conditionsOf(snapshot), unjudgedKeys(snapshot));
      const changes = changesOf(state, conditions, now);
      let sent = true;
      if (changes.length > 0) {
        const message = messageOf(deps.site, changes, now);
        for (const c of changes) {
          deps.log.warn({ event: 'alert', change: c.kind, key: c.condition.key, severity: c.condition.severity, title: c.condition.title }, `Alert ${c.kind}: ${c.condition.title}`);
        }
        try {
          await deps.sender.send(message);
          deps.log.info({ event: 'alert-sent', to: deps.sender.describe, subject: message.subject }, 'Alert sent');
        } catch (err) {
          sent = false;
          deps.log.error({ event: 'alert-not-sent', to: deps.sender.describe, reason: (err as Error).message }, 'Alert could not be sent; it is tried again at the next check');
        }
      }
      state = nextState(state, conditions, now, sent);
      return changes;
    },
  };
}

/** What the API can see now. The request window starts again. */
export async function takeSnapshot(now: Date, stats: RequestStats = requestStats): Promise<Snapshot> {
  const requests = stats.take();
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    // Not the driver's words: they can name the host and the user.
    return { databaseError: 'the database did not answer', requests, backup: null, reconciliation: null };
  }
  const [backup, reconciliation] = await Promise.all([
    BackupStatusService.health(now).catch(() => null),
    StockReconciliationService.health(now).catch(() => null),
  ]);
  return { databaseError: null, requests, backup, reconciliation };
}

export function startAlerts(deps: Omit<AlertMonitorDeps, 'snapshot'> & { snapshot?: AlertMonitorDeps['snapshot'] }, everyMs = ALERT_EVERY_MS, firstMs = FIRST_TICK_MS): { monitor: AlertMonitor; stop(): void } {
  const monitor = createAlertMonitor({ ...deps, snapshot: deps.snapshot ?? ((now) => takeSnapshot(now)) });
  // One check at a time: a slow snapshot or send must not let the next tick
  // judge the same change and send it twice. A tick due meanwhile is skipped.
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await monitor.tick();
    } catch (err) {
      deps.log.error({ event: 'alert-check-failed', err }, 'Alert check failed; the next one runs as usual');
    } finally {
      running = false;
    }
  };
  let interval: NodeJS.Timeout | null = null;
  const first = setTimeout(() => {
    void run();
    interval = setInterval(() => void run(), everyMs);
    interval.unref();
  }, firstMs);
  first.unref();
  deps.log.info({ event: 'alerts-started', to: deps.sender.describe }, `Alerts go to ${deps.sender.describe}`);
  return {
    monitor,
    stop() { clearTimeout(first); if (interval) clearInterval(interval); },
  };
}
