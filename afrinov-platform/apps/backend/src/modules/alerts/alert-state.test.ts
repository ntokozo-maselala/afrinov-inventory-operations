import { describe, expect, it } from 'vitest';
import { changesOf, nextState, REMIND_HOURS, type OpenAlert } from './alert-state.js';
import type { Condition } from './alert-rules.js';

const backup: Condition = { key: 'backup', severity: 'critical', title: 'The last backup failed', detail: 'x' };
const slow: Condition = { key: 'slow-pages', severity: 'warning', title: 'Pages are slow', detail: 'y' };
const t0 = new Date('2027-01-10T08:00:00Z');
const later = (minutes: number) => new Date(t0.getTime() + minutes * 60_000);
const kinds = (state: ReadonlyMap<string, OpenAlert>, cs: Condition[], now: Date) =>
  changesOf(state, cs, now).map((c) => `${c.kind}:${c.condition.key}`);

describe('alert state', () => {
  it('sends a condition once when it opens, not at every check', () => {
    let state: Map<string, OpenAlert> = new Map();
    expect(kinds(state, [backup], t0)).toEqual(['opened:backup']);
    state = nextState(state, [backup], t0, true);
    expect(kinds(state, [backup], later(5))).toEqual([]);
    state = nextState(state, [backup], later(5), true);
    expect(state.get('backup')).toMatchObject({ openedAt: t0, notifiedAt: t0 });
  });

  it(`reminds every ${REMIND_HOURS} hours while it stays open`, () => {
    let state = nextState(new Map(), [backup], t0, true);
    expect(kinds(state, [backup], later(REMIND_HOURS * 60 - 5))).toEqual([]);
    const at = later(REMIND_HOURS * 60);
    expect(kinds(state, [backup], at)).toEqual(['reminder:backup']);
    state = nextState(state, [backup], at, true);
    expect(state.get('backup')).toMatchObject({ openedAt: t0, notifiedAt: at });
  });

  it('says once when it clears, and forgets it', () => {
    let state = nextState(new Map(), [backup, slow], t0, true);
    expect(kinds(state, [slow], later(5))).toEqual(['cleared:backup']);
    state = nextState(state, [slow], later(5), true);
    expect([...state.keys()]).toEqual(['slow-pages']);
    expect(kinds(state, [slow], later(10))).toEqual([]);
  });

  it('tries an opening again when it could not be sent', () => {
    let state = nextState(new Map(), [backup], t0, false);
    expect(state.get('backup')).toMatchObject({ openedAt: t0, notifiedAt: null });
    expect(kinds(state, [backup], later(5))).toEqual(['opened:backup']);
    state = nextState(state, [backup], later(5), true);
    expect(state.get('backup')).toMatchObject({ openedAt: t0, notifiedAt: later(5) });
  });

  it('tries a clearance again when it could not be sent', () => {
    let state = nextState(new Map(), [backup], t0, true);
    state = nextState(state, [], later(5), false);
    expect(kinds(state, [], later(10))).toEqual(['cleared:backup']);
    state = nextState(state, [], later(10), true);
    expect(state.size).toBe(0);
  });

  it('keeps the last reminder time when a reminder could not be sent', () => {
    let state = nextState(new Map(), [backup], t0, true);
    const at = later(REMIND_HOURS * 60);
    state = nextState(state, [backup], at, false);
    expect(state.get('backup')!.notifiedAt).toEqual(t0);
    expect(kinds(state, [backup], later(REMIND_HOURS * 60 + 5))).toEqual(['reminder:backup']);
  });

  it('clears quietly a condition nobody was told of', () => {
    const state = nextState(new Map(), [backup], t0, false);
    expect(kinds(state, [], later(5))).toEqual([]);
    expect(nextState(state, [], later(5), true).size).toBe(0);
  });
});
