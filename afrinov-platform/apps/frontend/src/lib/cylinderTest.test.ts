// ADR-065, ADR-067: the screen judges a pressure test as the server does (cylinder-test.ts).
import { describe, it, expect } from 'vitest';
import { FINAL_CHECKS, SEAL_CHECKS, blankSheet, judge, sheetOf, type TestSheet } from './cylinderTest';

const passing = (): TestSheet => ({
  ...blankSheet('AFRI-1420 i', 'Cylinder'), stroke: '210', bore: '80', rod: '45', operatingPressure: '8', testPressure: '10', hydraulicFluid: 'ISO VG 46',
  cycles: [{ extendPressure: '10', strokeAchieved: '210', leakage: false, remarks: '' }, ...blankSheet('x', '').cycles.slice(1)],
  staticTest: { testPressure: '10', holdTime: '20 min', pressureDrop: '0', leakage: false, rodMovement: 'SMOOTH' },
  checks: Object.fromEntries(FINAL_CHECKS.map(([k]) => [k, { ok: true, remarks: '' }])),
});

const sealPassing = (): TestSheet => ({
  ...blankSheet('AFRI-1437', 'Mechanical seal'), testType: 'MECHANICAL_SEAL', sealType: 'Mechanical seal 3AG-01', testPressure: '5', testMedium: 'Water',
  waterTest: { testPressure: '5', holdTime: '10', leakage: false, remarks: '' },
  checks: Object.fromEntries(SEAL_CHECKS.map(([k]) => [k, { ok: true, remarks: '' }])),
});

describe('a hydraulic cylinder test on screen', () => {
  it('passes a cylinder with everything entered and nothing wrong', () => {
    expect(judge(passing())).toEqual({ missing: [], failures: [] });
  });

  it('fails any pressure drop, and asks no double acting cylinder whether it retracted (ADR-084)', () => {
    expect(judge({ ...passing(), staticTest: { ...passing().staticTest, pressureDrop: '0,2' } }).failures).toEqual(['the pressure dropped 0.2 bar in the static test']);
    expect(judge({ ...passing(), testType: 'DOUBLE_ACTING' })).toEqual({ missing: [], failures: [] });
  });

  it('takes N/A for leakage and the pressure drop, as written on the handwritten sheet, and fails neither (ADR-084)', () => {
    const cycles = passing().cycles.map((c, i) => (i === 0 ? { ...c, leakage: 'NA' as const } : c));
    expect(judge({ ...passing(), cycles, staticTest: { ...passing().staticTest, pressureDrop: 'N/A', leakage: 'NA' } })).toEqual({ missing: [], failures: [] });
    expect(judge({ ...passing(), staticTest: { ...passing().staticTest, pressureDrop: 'n/a' } })).toEqual({ missing: [], failures: [] });
  });

  it('starts blank, a single acting cylinder test with the five cycles of the sheet', () => {
    const s = blankSheet('AFRI-1420 i', 'Cylinder');
    expect(s.testType).toBe('SINGLE_ACTING');
    expect(s.cycles).toHaveLength(5);
    expect(judge(s).missing).toContain('AFRI-1420 i: the hydraulic fluid');
  });

  it('needs the bore, rod and operating pressure, and takes no negative figure', () => {
    expect(judge({ ...passing(), bore: '', rod: '', operatingPressure: '' }).missing).toEqual([
      'AFRI-1420 i: the bore diameter', 'AFRI-1420 i: the rod diameter', 'AFRI-1420 i: the operating pressure',
    ]);
    expect(judge({ ...passing(), testPressure: '-10' }).missing).toContain('AFRI-1420 i: the test pressure');
    expect(judge({ ...passing(), staticTest: { ...passing().staticTest, pressureDrop: '-1' } }).missing).toContain('AFRI-1420 i: the pressure drop (0 if none, or N/A)');
  });

  it('counts a cycle where only the leakage is entered, N/A included', () => {
    const cycles = passing().cycles.map((c, i) => (i === 1 ? { ...c, leakage: 'NA' as const } : c));
    expect(judge({ ...passing(), testType: 'DOUBLE_ACTING', cycles }).missing).toContain("AFRI-1420 i: cycle 2's extend pressure");
  });

  it('needs the static test hold time', () => {
    expect(judge({ ...passing(), staticTest: { ...passing().staticTest, holdTime: '' } }).missing).toEqual(['AFRI-1420 i: the hold time']);
  });
});

describe('a mechanical seal test on screen (ADR-067)', () => {
  it('passes a dry seal with every check YES, whatever the cylinder sections hold', () => {
    expect(judge(sealPassing())).toEqual({ missing: [], failures: [] });
  });

  it('fails a leak or a NO', () => {
    expect(judge({ ...sealPassing(), waterTest: { ...sealPassing().waterTest, leakage: true } }).failures).toEqual(['the seal leaked in the water pressure test']);
    expect(judge({ ...sealPassing(), checks: { ...sealPassing().checks, PRESSURE_HELD: { ok: false, remarks: '' } } }).failures).toEqual(['final check "Test pressure held for full duration" is NO']);
  });

  it('keeps a cylinder\'s figures when the test is changed and changed back', () => {
    const s = { ...passing(), testType: 'MECHANICAL_SEAL' as const };
    expect(judge(s).missing).toContain('AFRI-1420 i: the seal type');
    expect(judge({ ...s, testType: 'SINGLE_ACTING' })).toEqual({ missing: [], failures: [] });
  });
});

describe('a sheet as the server keeps it', () => {
  it('is made whole, and one entered before ADR-067 reads its cylinder type', () => {
    const old = sheetOf({ serialNo: 'AFRI-1420 i', description: 'Cylinder', cylinderType: 'DOUBLE_ACTING', stroke: '210', checks: {} });
    expect(old.testType).toBe('DOUBLE_ACTING');
    expect(old.cycles).toHaveLength(5);
    expect(old.waterTest).toEqual({ testPressure: '', holdTime: '', leakage: null, remarks: '' });
    expect('cylinderType' in old).toBe(false);
    expect(sheetOf({ serialNo: 'AFRI-1437', description: 'Seal', testType: 'MECHANICAL_SEAL', sealType: '3AG-01' }).sealType).toBe('3AG-01');
  });
});
