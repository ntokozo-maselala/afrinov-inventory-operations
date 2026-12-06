import { describe, it, expect } from 'vitest';
import { autoResult, limitsOf, numberOf, resultOf } from './inspection-readings.js';

describe('reading a tolerance into limits (ADR-063)', () => {
  it('reads ± around the nominal', () => {
    expect(limitsOf('1038', '±2')).toEqual({ lower: 1036, upper: 1040 });
    expect(limitsOf('7', '± 0.5')).toEqual({ lower: 6.5, upper: 7.5 });
    expect(limitsOf('7', '+/-0,5')).toEqual({ lower: 6.5, upper: 7.5 });
  });

  it('reads plus and minus given apart, either way round', () => {
    expect(limitsOf('50', '+0.5/-0')).toEqual({ lower: 50, upper: 50.5 });
    expect(limitsOf('50', '-0.2/+0.3')).toEqual({ lower: 49.8, upper: 50.3 });
  });

  it('reads a range, a minimum and a maximum', () => {
    expect(limitsOf('', '1036-1040')).toEqual({ lower: 1036, upper: 1040 });
    expect(limitsOf('', '1040 to 1036')).toEqual({ lower: 1036, upper: 1040 });
    expect(limitsOf('', 'min 5')).toEqual({ lower: 5, upper: Infinity });
    expect(limitsOf('', 'Max 7')).toEqual({ lower: -Infinity, upper: 7 });
  });

  it('gives up on what it can\'t read, for the Quality Engineer to judge', () => {
    expect(limitsOf('1038', '')).toBeNull();
    expect(limitsOf('', '±2')).toBeNull();
    expect(limitsOf('M12', 'Go / No-go')).toBeNull();
  });
});

describe('a reading against its limits', () => {
  it('is IN within the limits, the limits included, and OUT beyond them', () => {
    expect(autoResult({ nominal: '1038', tolerance: '±2', measured: '1038.5' })).toBe('IN');
    expect(autoResult({ nominal: '1038', tolerance: '±2', measured: '1040' })).toBe('IN');
    expect(autoResult({ nominal: '7', tolerance: '±0.5', measured: '7.6' })).toBe('OUT');
    expect(autoResult({ nominal: '7', tolerance: '±0.5', measured: '6,5' })).toBe('IN');
  });

  it('takes the Quality Engineer\'s PASS or FAIL where it can\'t work it out', () => {
    expect(resultOf({ nominal: 'M12', tolerance: 'Go / No-go', measured: 'OK' })).toBeNull();
    expect(resultOf({ nominal: 'M12', tolerance: 'Go / No-go', measured: 'OK', judged: 'PASS' })).toBe('PASS');
    expect(resultOf({ nominal: 'M12', tolerance: 'Go / No-go', measured: 'Tight', judged: 'FAIL' })).toBe('FAIL');
    // Worked out, a judgement given doesn't change it.
    expect(resultOf({ nominal: '7', tolerance: '±0.5', measured: '9', judged: 'PASS' })).toBe('OUT');
    expect(resultOf({ nominal: '7', tolerance: '±0.5', measured: '' })).toBeNull();
  });

  it('reads numbers as the floor writes them', () => {
    expect(numberOf('7,5')).toBe(7.5);
    expect(numberOf('-0.2')).toBe(-0.2);
    expect(numberOf('7.5mm')).toBeNull();
  });
});
