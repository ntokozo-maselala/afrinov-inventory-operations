import { describe, it, expect } from 'vitest';
import { isCalendarDate } from './quality-record.service.js';

describe('a date on a quality form', () => {
  it('is a real day on the calendar, written YYYY-MM-DD', () => {
    expect(isCalendarDate('2026-12-07')).toBe(true);
    expect(isCalendarDate('2028-02-29')).toBe(true);
    expect(isCalendarDate('2026-02-30')).toBe(false);
    expect(isCalendarDate('2026-13-01')).toBe(false);
    expect(isCalendarDate('7 Dec 2026')).toBe(false);
    expect(isCalendarDate(20261207)).toBe(false);
  });
});
