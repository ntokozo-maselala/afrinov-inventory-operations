// Clock times as typed: what is read as a time, and what is asked about.
import { describe, expect, it } from 'vitest';
import { checkClock, readClock, typeClock } from './clockTime';

describe('reading a clock time', () => {
  it.each([
    ['0700', '07:00'], ['700', '07:00'], ['7:00', '07:00'], ['07:00', '07:00'], [' 0700 ', '07:00'],
    ['0000', '00:00'], ['000', '00:00'], ['23:59', '23:59'], ['1605', '16:05'], ['', ''],
  ])('%j is %j', (typed, time) => expect(readClock(typed)).toBe(time));

  it.each(['24:00', '2515', '0760', '7', '70', '07:0', '7:5', '07000', 'abc', '7am', '-700', '07.00'])('%j isn’t a time', (typed) => expect(readClock(typed)).toBeNull());
});

describe('checking a person’s times', () => {
  const check = (from: string, to: string, night = false) => checkClock({ in: from, out: to, night });

  it('takes a day, a time in alone, and nothing at all', () => {
    expect(check('0700', '1600')).toEqual({ ok: true, in: '07:00', out: '16:00', night: false });
    expect(check('0700', '')).toEqual({ ok: true, in: '07:00', out: '', night: false });
    expect(check('', '')).toEqual({ ok: true, in: '', out: '', night: false });
    expect(check('0700', '1600', true)).toMatchObject({ ok: true, night: false });
  });

  it('asks about a time out before the time in, until it is called a night shift', () => {
    expect(check('1800', '200')).toEqual({ ok: false, box: 'out', night: '02:00', problem: 'The time out is before the time in. Fix it, or say it is a night shift.' });
    expect(check('1800', '200', true)).toEqual({ ok: true, in: '18:00', out: '02:00', night: true });
  });

  it('says which box to put right, with no night shift to choose', () => {
    expect(check('2515', '1600')).toMatchObject({ ok: false, box: 'in' });
    expect(check('0700', '1660')).toMatchObject({ ok: false, box: 'out' });
    expect(check('', '1600')).toMatchObject({ ok: false, box: 'in' });
    expect(check('0700', '7:00', true)).toEqual({ ok: false, box: 'out', problem: 'The time out is the same as the time in.' });
  });

  it('keeps the answer when a time is only written tidily', () => {
    const row = { in: '1800', out: '0200', night: true };
    expect(typeClock(row, 'out', '02:00')).toEqual({ in: '1800', out: '02:00', night: true });
    expect(typeClock(row, 'out', '0300').night).toBe(false);
    expect(typeClock(row, 'in', '1').night).toBe(false);
  });
});
