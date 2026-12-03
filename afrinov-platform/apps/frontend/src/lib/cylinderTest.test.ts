// ADR-064: the screen judges a cylinder test as the server does (cylinder-test.ts).
import { describe, it, expect } from 'vitest';
import { FINAL_CHECKS, blankSheet, judge, type CylinderSheet } from './cylinderTest';

const passing = (): CylinderSheet => ({
  ...blankSheet('AFRI-1420 i', 'Cylinder'), stroke: '210', testPressure: '10', hydraulicFluid: 'ISO VG 46',
  cycles: [{ extendPressure: '10', strokeAchieved: '210', leakage: false, retracted: null, remarks: '' }, ...blankSheet('x', '').cycles.slice(1)],
  staticTest: { testPressure: '10', holdTime: '20 min', pressureDrop: '0', leakage: false, rodMovement: 'SMOOTH' },
  checks: Object.fromEntries(FINAL_CHECKS.map(([k]) => [k, { ok: true, remarks: '' }])),
});

describe('a hydraulic cylinder test on screen', () => {
  it('passes a cylinder with everything entered and nothing wrong', () => {
    expect(judge(passing())).toEqual({ missing: [], failures: [] });
  });

  it('fails any pressure drop, and asks a double acting cylinder whether it retracted', () => {
    expect(judge({ ...passing(), staticTest: { ...passing().staticTest, pressureDrop: '0,2' } }).failures).toEqual(['the pressure dropped 0.2 bar in the static test']);
    expect(judge({ ...passing(), cylinderType: 'DOUBLE_ACTING' }).missing).toEqual(['AFRI-1420 i: whether cycle 1 retracted']);
  });

  it('starts blank, with the five cycles of the sheet', () => {
    const s = blankSheet('AFRI-1420 i', 'Cylinder');
    expect(s.cycles).toHaveLength(5);
    expect(judge(s).missing).toContain('AFRI-1420 i: the hydraulic fluid');
  });
});
