import { describe, it, expect } from 'vitest';
import { dayKey, parseDay } from '../../shared/working-days.js';
import { expectedDates, inOrder, plannedDates, type PlanStep } from './schedule-plan.rules.js';

const d = (s: string) => parseDay(s)!;
const none = new Set<string>();
// Monday 7 December 2026.
const step = (id: string, start: string, end: string, over: Partial<PlanStep> = {}): PlanStep => ({
  id, baselineStart: d(start), baselineEnd: d(end), forecastStart: d(start), forecastEnd: d(end), actualStart: null, actualEnd: null, done: false, after: [], crew: [], ...over,
});
const show = (m: Map<string, { start: Date; end: Date }>) => Object.fromEntries([...m].map(([k, v]) => [k, `${dayKey(v.start)} ${dayKey(v.end)}`]));

describe('steps that follow one another', () => {
  it('finds a circle', () => {
    expect(inOrder([{ id: 'a', after: ['b'] }, { id: 'b', after: ['a'] }])).toBeNull();
    expect(inOrder([{ id: 'b', after: ['a'] }, { id: 'a', after: [] }])!.map((s) => s.id)).toEqual(['a', 'b']);
  });

  it('plans each the working day after the last before it, keeping its length, over weekends and closed days', () => {
    const steps = [step('a', '2026-12-10', '2026-12-11'), step('b', '2026-12-01', '2026-12-02', { after: ['a'] })];
    expect(show(plannedDates(steps, new Set(['2026-12-14'])))).toEqual({ a: '2026-12-10 2026-12-11', b: '2026-12-15 2026-12-16' });
  });

  it('pushes what follows when a step is expected later, and never pulls it ahead of its plan', () => {
    const a = step('a', '2026-12-07', '2026-12-07');
    const b = step('b', '2026-12-08', '2026-12-09', { after: ['a'] });
    const late = expectedDates([{ ...a, forecastEnd: d('2026-12-09') }, b], { today: d('2026-12-07'), closed: none, cards: false });
    expect(show(late).b).toBe('2026-12-10 2026-12-11');
    const early = expectedDates([{ ...a, done: true, actualStart: d('2026-12-03'), actualEnd: d('2026-12-03') }, b], { today: d('2026-12-07'), closed: none, cards: false });
    expect(show(early).b).toBe('2026-12-08 2026-12-09');
  });

  it('with job cards, the hours still needed set the end', () => {
    const a = step('a', '2026-12-07', '2026-12-07', { crew: [{ left: 300, perDay: 180, from: d('2026-12-08') }], actualStart: d('2026-12-07') });
    const b = step('b', '2026-12-08', '2026-12-08', { after: ['a'] });
    expect(show(expectedDates([a, b], { today: d('2026-12-08'), closed: none, cards: true }))).toEqual({ a: '2026-12-07 2026-12-09', b: '2026-12-10 2026-12-10' });
  });

  it('with job cards, a step nobody is on moves on with today once it is past its end; without them it stays', () => {
    const a = step('a', '2026-12-07', '2026-12-07');
    expect(show(expectedDates([a], { today: d('2026-12-12'), closed: none, cards: true })).a).toBe('2026-12-07 2026-12-14');
    expect(show(expectedDates([a], { today: d('2026-12-12'), closed: none, cards: false })).a).toBe('2026-12-07 2026-12-07');
  });
});
