import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dueText, linesBody, overUnder, ownPart, readHours, type JobCard, type JobCardLine } from './jobCards';

const line = (over: Partial<JobCardLine> = {}) => ({ id: 'l1', stepName: 'Cutting', outcome: null, partDone: null, workedBeforeMinutes: 0, neededMinutes: 480, ...over }) as JobCardLine;
const draft = { worked: '2', outcome: 'MORE_NEEDED' as const, left: '6', reason: '' };

describe('job cards', () => {
  it('reads hours with a comma or a point, and nothing else', () => {
    expect([readHours('2,5'), readHours(' 2.5 '), readHours(''), readHours('two'), readHours('-1')]).toEqual([2.5, 2.5, null, undefined, undefined]);
  });

  it('works out the person’s own part from hours done and hours left', () => {
    expect(ownPart(line(), draft)).toBe(25);
    expect(ownPart(line({ workedBeforeMinutes: 240 }), draft)).toBe(50);
    expect(ownPart(line(), { ...draft, outcome: 'FINISHED' })).toBe(100);
    expect(ownPart(line(), { ...draft, outcome: '' })).toBeNull();
    expect(ownPart(line(), { ...draft, left: '' })).toBeNull();
    // Not started today keeps what was done before.
    const idle = { ...draft, worked: '0', outcome: 'NOT_STARTED' as const };
    expect(ownPart(line({ workedBeforeMinutes: 240, neededMinutes: 240 }), idle)).toBe(50);
    expect(ownPart(line(), idle)).toBe(0);
  });

  it('says over or under plan with its sign', () => {
    expect([60, -120, 0, null].map(overUnder)).toEqual(['+1 h', '−2 h', '0 h', '—']);
  });

  it('has one name for unallocated time on every job card screen (ADR-074)', () => {
    for (const file of ['lib/jobCards.ts', 'components/JobCardSheet.tsx', 'components/Unallocated.tsx', 'pages/JobCards.tsx']) {
      expect(readFileSync(resolve(import.meta.dirname, '..', file), 'utf8'), file).not.toMatch(/not ?planned|plannedUnallocated|unplanned|no planned work|nothing planned|\bidle/i);
    }
  });

  it('sends hours left only for work that needs more', () => {
    const card = { lines: [line()] } as JobCard;
    expect(linesBody(card.lines, [{ ...draft, outcome: 'FINISHED' }])).toEqual({ lines: [{ id: 'l1', workedHours: 2, outcome: 'FINISHED', leftHours: null, reason: null }] });
    expect(linesBody(card.lines, [{ ...draft, worked: 'x' }])).toEqual({ problem: expect.stringContaining('Cutting') });
    expect(linesBody(card.lines, [{ ...draft, left: '9999.99' }])).toEqual({ problem: expect.stringContaining('9999') });
  });

  it('names the day a card closes at the end of', () => {
    // Midnight in South Africa at the end of Tuesday 8 December.
    expect(dueText('2026-12-08T22:00:00.000Z')).toMatch(/^midnight on Tue.* 0?8 Dec/);
  });
});
