// ADR-064: the screen reads tolerances as the server does (inspection-readings.ts).
import { describe, it, expect } from 'vitest';
import { autoResult, dispositionOf, limitsOf, resultOf } from './inspection';

describe('readings against their tolerance', () => {
  it('reads the forms the floor writes', () => {
    expect(limitsOf('1038', '±2')).toEqual({ lower: 1036, upper: 1040 });
    expect(limitsOf('50', '+0.5/-0')).toEqual({ lower: 50, upper: 50.5 });
    expect(limitsOf('', '1036-1040')).toEqual({ lower: 1036, upper: 1040 });
    expect(limitsOf('', 'min 5')).toEqual({ lower: 5, upper: Infinity });
    expect(limitsOf('M12', 'Go / No-go')).toBeNull();
  });

  it('marks a reading in or out, and leaves the rest to the Quality Engineer', () => {
    expect(autoResult({ nominal: '7', tolerance: '±0.5', measured: '7,5' })).toBe('IN');
    expect(autoResult({ nominal: '7', tolerance: '±0.5', measured: '7.6' })).toBe('OUT');
    expect(resultOf({ nominal: 'M12', tolerance: 'Go / No-go', measured: 'OK' })).toBeNull();
    expect(resultOf({ nominal: 'M12', tolerance: 'Go / No-go', measured: 'OK', judged: 'FAIL' })).toBe('FAIL');
  });

  it('rejects a part on any row out, and accepts it once every row used has passed', () => {
    const row = (measured: string) => ({ feature: 'Length', nominal: '10', tolerance: '±1', instrument: '', instrumentId: '', measured });
    expect(dispositionOf({ partNo: 'P', name: '', features: [row('10'), row('12')] })).toBe('REJECTED');
    expect(dispositionOf({ partNo: 'P', name: '', features: [row('10'), { ...row(''), measured: undefined }] })).toBeNull();
    expect(dispositionOf({ partNo: 'P', name: '', features: [row('10'), { feature: '', nominal: '', tolerance: '', instrument: '', instrumentId: '' }] })).toBe('ACCEPTED');
  });
});
