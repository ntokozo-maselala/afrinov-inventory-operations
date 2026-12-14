// The plan walked forward (ADR-074, C-5): hours are used up as it goes.
import { describe, expect, it } from 'vitest';
import { parseDay } from '../../shared/working-days.js';
import type { PlanStep } from '../operations/schedule-plan.rules.js';
import type { WorkStep } from './job-card.rules.js';
import { walkPlan, type WalkOptions } from './plan-ahead.rules.js';

// Monday 7 to Friday 18 December 2026; Wednesday the 16th is closed.
const d = (day: string) => parseDay(day)!;
const [MON, FRI, NEXT_FRI] = ['2026-12-07', '2026-12-11', '2026-12-18'];
const closed = new Set(['2026-12-16']);
type Crew = Partial<WorkStep['crew'][number]>;
const step = (id: string, crew: Crew[], over: Partial<WorkStep> = {}): WorkStep => ({
  id, baselineStart: d(MON), baselineEnd: d(FRI), forecastStart: null, forecastEnd: null, actualStart: null, finished: false, done: false, after: [],
  crew: crew.map((c, i) => ({ recipientId: `p${i + 1}`, left: 0, perDay: 480, unsaid: false, ...c })), ...over,
});
/** The same steps for their dates, as the service reads them. */
const planOf = (steps: WorkStep[]): PlanStep[] => steps.map((s) => ({
  id: s.id, baselineStart: s.baselineStart, baselineEnd: s.baselineEnd, forecastStart: s.forecastStart, forecastEnd: s.forecastEnd, actualStart: s.actualStart, actualEnd: null,
  done: s.finished, after: s.after, crew: s.crew.map((c) => ({ left: c.left, perDay: c.perDay ?? 480, from: d(MON) })),
}));
const walk = (steps: WorkStep[], over: Partial<WalkOptions> = {}, dates = false) =>
  walkPlan([{ work: steps, plan: dates ? planOf(steps) : null }], { from: d(MON), to: d(NEXT_FRI), closed, dayMinutes: 480, takes: () => true, dayOff: [], ...over })
    .map((l) => `${l.day.slice(8)} ${l.recipientId} ${l.stepId} ${l.minutes / 60}`);

describe('the plan walked forward', () => {
  it.each([false, true])('uses up a step and opens the next the day after (dates brought up to date: %s)', (dates) => {
    const steps = [step('A', [{ left: 1200 }]), step('B', [{ left: 600 }], { after: ['A'] })];
    expect(walk(steps, {}, dates)).toEqual(['07 p1 A 8', '08 p1 A 8', '09 p1 A 4', '10 p1 B 8', '11 p1 B 2']);
    // What was passed in is as it was.
    expect(steps[0]).toMatchObject({ done: false, actualStart: null, crew: [{ left: 1200 }] });
  });

  it('waits for everyone on a step before the next opens', () => {
    const steps = [step('A', [{ left: 480 }, { left: 960 }]), step('B', [{ left: 480 }], { after: ['A'] })];
    expect(walk(steps)).toEqual(['07 p1 A 8', '07 p2 A 8', '08 p2 A 8', '09 p1 B 8']);
  });

  it('never starts a step ahead of its plan', () => {
    const steps = [step('A', [{ left: 480 }]), step('B', [{ left: 480 }], { after: ['A'], baselineStart: d('2026-12-10') })];
    expect(walk(steps)).toEqual(['07 p1 A 8', '10 p1 B 8']);
  });

  it('spreads hours with no daily figure to the end of the step', () => {
    expect(walk([step('A', [{ left: 600, perDay: null }])])).toEqual(['07', '08', '09', '10', '11'].map((day) => `${day} p1 A 2`));
  });

  it('gives nothing on a closed day or while someone is away, and their hours wait for them', () => {
    const steps = [step('A', [{ left: 1440 }], { baselineStart: d('2026-12-14'), baselineEnd: d(NEXT_FRI) })];
    expect(walk(steps)).toEqual(['14 p1 A 8', '15 p1 A 8', '17 p1 A 8']);
    expect(walk(steps, { takes: (_, day) => day !== '2026-12-15' })).toEqual(['14 p1 A 8', '17 p1 A 8', '18 p1 A 8']);
  });

  it('gives only the work given out for a weekend, and takes it off what is left', () => {
    const dayOff = [{ day: '2026-12-12', stepId: 'A', recipientId: 'p1', minutes: 300 }, { day: '2026-12-12', stepId: 'A', recipientId: 'p9', minutes: 300 }];
    const steps = [step('A', [{ left: 960 }], { baselineStart: d(FRI) }), step('B', [{ left: 60 }], { after: ['A'] })];
    expect(walk(steps, { dayOff })).toEqual(['11 p1 A 8', '12 p1 A 5', '14 p1 A 3', '15 p1 B 1']);
  });

  it('takes a step with nobody on it as done on the day it is expected', () => {
    const steps = [step('Delivery', [], { baselineEnd: d('2026-12-09') }), step('B', [{ left: 480 }], { after: ['Delivery'] })];
    expect(walk(steps)).toEqual(['10 p1 B 8']);
    // Late already: today, and no later.
    expect(walk(steps, { from: d('2026-12-14') }, true)[0]).toBe('15 p1 B 8');
  });

  it('asks once about hours used up and not said to be finished', () => {
    const steps = [step('A', [{ left: 0, unsaid: true }]), step('B', [{ left: 480 }], { after: ['A'] })];
    expect(walk(steps)).toEqual(['07 p1 A 0', '08 p1 B 8']);
  });
});
