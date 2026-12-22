// Who has been told what (ADR-088). A condition is sent when it opens, again
// every REMIND_HOURS while it stays open, and once when it clears. The state
// changes only once a message has gone (`afterSent`), so a message that fails
// to send is tried again at the next tick. Kept in memory: after a restart an
// open condition is sent again, which is wanted.
import type { Condition } from './alert-rules.js';

export const REMIND_HOURS = 24;

export interface OpenAlert {
  condition: Condition;
  openedAt: Date;
  /** Null until the opening message has gone. */
  notifiedAt: Date | null;
}

export type AlertState = ReadonlyMap<string, OpenAlert>;

export type Change =
  | { kind: 'opened'; condition: Condition }
  | { kind: 'reminder'; condition: Condition; openedAt: Date }
  | { kind: 'cleared'; condition: Condition; openedAt: Date };

/**
 * The conditions found, with the open alerts under keys the snapshot could not
 * judge carried as they were (`unjudgedKeys`): unknown is not cleared.
 */
export function keepUnjudged(state: AlertState, conditions: readonly Condition[], unjudged: readonly string[]): Condition[] {
  const found = new Set(conditions.map((c) => c.key));
  const kept = unjudged.flatMap((key) => {
    const known = state.get(key);
    return known && !found.has(key) ? [known.condition] : [];
  });
  return [...conditions, ...kept];
}

/** What to send now, given the conditions open in this snapshot. */
export function changesOf(state: AlertState, conditions: readonly Condition[], now: Date): Change[] {
  const changes: Change[] = [];
  const openKeys = new Set(conditions.map((c) => c.key));
  for (const c of conditions) {
    const known = state.get(c.key);
    if (!known || known.notifiedAt === null) changes.push({ kind: 'opened', condition: c });
    else if (now.getTime() - known.notifiedAt.getTime() >= REMIND_HOURS * 3_600_000) {
      changes.push({ kind: 'reminder', condition: c, openedAt: known.openedAt });
    }
  }
  for (const [key, known] of state) {
    // A condition nobody was told of clears quietly: there is nothing to take back.
    if (!openKeys.has(key) && known.notifiedAt !== null) {
      changes.push({ kind: 'cleared', condition: known.condition, openedAt: known.openedAt });
    }
  }
  return changes;
}

/**
 * The state once this snapshot is taken in. `sent` says whether the changes
 * went: if not, the conditions are still held, unnotified or as notified
 * before, so the same changes come again next time.
 */
export function nextState(state: AlertState, conditions: readonly Condition[], now: Date, sent: boolean): Map<string, OpenAlert> {
  const next = new Map<string, OpenAlert>();
  for (const c of conditions) {
    const known = state.get(c.key);
    const due = !known || known.notifiedAt === null
      || now.getTime() - known.notifiedAt.getTime() >= REMIND_HOURS * 3_600_000;
    next.set(c.key, {
      condition: c,
      openedAt: known?.openedAt ?? now,
      notifiedAt: due ? (sent ? now : known?.notifiedAt ?? null) : known!.notifiedAt,
    });
  }
  if (!sent) {
    // A clearance not yet told is kept open until it is.
    for (const [key, known] of state) {
      if (!next.has(key) && known.notifiedAt !== null) next.set(key, known);
    }
  }
  return next;
}
