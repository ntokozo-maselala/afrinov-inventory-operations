import { describe, expect, it } from 'vitest';
import { startOfWeek, weekAhead } from './dates';

describe('weeks, Monday to Sunday', () => {
  it.each([['2026-12-14', '2026-12-14', '2026-12-14'], ['2026-12-15', '2026-12-14', '2026-12-21'], ['2026-12-20', '2026-12-14', '2026-12-21'], ['2027-01-01', '2026-12-28', '2027-01-04']])(
    '%s is in the week of %s, and plans for the week of %s', (day, start, ahead) => {
      expect([startOfWeek(day), weekAhead(day)]).toEqual([start, ahead]);
    });
});
