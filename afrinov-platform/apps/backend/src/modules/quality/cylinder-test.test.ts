import { describe, it, expect } from 'vitest';
import { FINAL_CHECKS, judge, type CylinderSheet } from './cylinder-test.js';

const allYes = Object.fromEntries(FINAL_CHECKS.map(([k]) => [k, { ok: true, remarks: '' }]));
const sheet = (over: Partial<CylinderSheet> = {}): CylinderSheet => ({
  serialNo: 'AFRI-1420 i', description: 'Cylinder', cylinderType: 'SINGLE_ACTING', bore: '82', rod: '80', stroke: '210', operatingPressure: '4', testPressure: '10', hydraulicFluid: 'ISO VG 46',
  cycles: [{ extendPressure: '10', strokeAchieved: '210', leakage: false, remarks: '' }],
  staticTest: { testPressure: '10', holdTime: '20 min', pressureDrop: '0', leakage: false, rodMovement: 'SMOOTH' },
  checks: allYes, ...over,
});

describe('a hydraulic cylinder test (ADR-064)', () => {
  it('passes a cylinder that held its pressure, reached its stroke and passed every check', () => {
    expect(judge(sheet())).toEqual({ missing: [], failures: [] });
  });

  it('fails it on any pressure drop at all', () => {
    expect(judge(sheet({ staticTest: { testPressure: '10', holdTime: '20 min', pressureDrop: '0.1', leakage: false, rodMovement: 'SMOOTH' } })).failures).toEqual(['the pressure dropped 0.1 bar in the static test']);
  });

  it('fails a short stroke, a leak, rough rod movement or a NO', () => {
    const f = judge(sheet({
      cycles: [{ extendPressure: '10', strokeAchieved: '205', leakage: true, remarks: '' }],
      staticTest: { testPressure: '10', holdTime: '20 min', pressureDrop: '0', leakage: false, rodMovement: 'NOT_SMOOTH' },
      checks: { ...allYes, SEALS: { ok: false, remarks: 'Rod seal weeping' } },
    })).failures;
    expect(f).toEqual(['cycle 1 reached 205 mm of the 210 mm stroke', 'cycle 1 leaked', 'the rod did not move smoothly', 'final check "Seals inspected and acceptable" is NO']);
  });

  it('asks a double acting cylinder whether each cycle retracted', () => {
    expect(judge(sheet({ cylinderType: 'DOUBLE_ACTING' })).missing).toEqual(['AFRI-1420 i: whether cycle 1 retracted']);
    expect(judge(sheet({ cylinderType: 'DOUBLE_ACTING', cycles: [{ extendPressure: '10', strokeAchieved: '210', leakage: false, retracted: false, remarks: '' }] })).failures).toEqual(['cycle 1 did not retract as it should']);
  });

  it('says what is still missing: the fluid, a cycle\'s figures, the pressure drop, a check', () => {
    const m = judge(sheet({ hydraulicFluid: '', cycles: [{ extendPressure: '10', strokeAchieved: '', leakage: null, remarks: 'x' }], staticTest: { testPressure: '10', holdTime: '20 min', pressureDrop: '', leakage: false, rodMovement: 'SMOOTH' }, checks: {} })).missing;
    expect(m.slice(0, 4)).toEqual(['AFRI-1420 i: the hydraulic fluid', "AFRI-1420 i: cycle 1's stroke achieved", 'AFRI-1420 i: whether cycle 1 leaked', 'AFRI-1420 i: the pressure drop (0 if none)']);
    expect(m).toContain('AFRI-1420 i: final check "Full stroke achieved"');
  });
});
