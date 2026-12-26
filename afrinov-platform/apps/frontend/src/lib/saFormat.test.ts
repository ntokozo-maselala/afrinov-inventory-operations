// Times and days written as South Africa reads them, whatever the device's time zone (cubic, PR #268).
import { describe, it, expect } from 'vitest';
import { formatDayOnly, formatSaDateTime, formatSaDay } from './format';

describe('South African formats', () => {
  it('writes an instant in South African time', () => {
    expect(formatSaDateTime(new Date('2026-12-24T23:30:00Z'))).toBe('25 Dec 2026, 01:30');
  });
  it('writes the South African day of an instant: a month closed late on 30 September is closed on 1 October (cubic, PR #270)', () => {
    expect(formatSaDay('2026-09-30T23:30:00.000Z')).toBe('01 Oct 2026');
    expect(formatSaDay('2026-09-30T21:30:00.000Z')).toMatch(/^30 Sept? 2026$/);
  });
  it('writes a calendar day as given, never a day earlier', () => {
    expect(formatDayOnly('2027-01-08')).toBe('08 Jan 2027');
    expect(formatDayOnly('2027-01-08T00:00:00.000Z')).toBe('08 Jan 2027');
  });
});

describe('loanText', async () => {
  const { loanText } = await import('./stockStatus');
  it('names tools on loan with the unit, for every status badge (cubic, PR #268)', () => {
    expect(loanText('2', 'each')).toBe('2 each');
    expect(loanText('0', 'each')).toBeNull();
    expect(loanText(undefined, 'each')).toBeNull();
  });
});
