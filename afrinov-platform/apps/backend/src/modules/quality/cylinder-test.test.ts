import { describe, it, expect } from 'vitest';
import { FINAL_CHECKS, SEAL_CHECKS, attemptsOf, certificateNumber, certificateOf, certificateScans, checksOf, cylinderPages, forRetest, judge, leakageText, testTypeOf, type TestSheet } from './cylinder-test.js';

const allYes = Object.fromEntries(FINAL_CHECKS.map(([k]) => [k, { ok: true, remarks: '' }]));
const sheet = (over: Partial<TestSheet> = {}): TestSheet => ({
  serialNo: 'AFRI-1420 i', description: 'Cylinder', testType: 'SINGLE_ACTING', bore: '82', rod: '80', stroke: '210', operatingPressure: '4', testPressure: '10', hydraulicFluid: 'ISO VG 46',
  cycles: [{ extendPressure: '10', strokeAchieved: '210', leakage: false, remarks: '' }],
  staticTest: { testPressure: '10', holdTime: '20 min', pressureDrop: '0', leakage: false, rodMovement: 'SMOOTH' },
  checks: allYes, ...over,
});

describe('a hydraulic cylinder test (ADR-065)', () => {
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

  it('fails a leak in the static test', () => {
    expect(judge(sheet({ staticTest: { testPressure: '10', holdTime: '20 min', pressureDrop: '0', leakage: true, rodMovement: 'SMOOTH' } })).failures).toEqual(['the static test leaked']);
  });

  it('asks no retraction of a double acting cylinder: the sheet has no Retracted column (ADR-083)', () => {
    expect(judge(sheet({ testType: 'DOUBLE_ACTING' }))).toEqual({ missing: [], failures: [] });
    // A retraction kept from a sheet entered before judges nothing.
    expect(judge(sheet({ testType: 'DOUBLE_ACTING', cycles: [{ extendPressure: '10', strokeAchieved: '210', leakage: false, retracted: false, remarks: '' }] })).failures).toEqual([]);
  });

  it('takes a leakage or pressure drop written N/A, which fails nothing (ADR-083)', () => {
    // As AFRI-1421's handwritten sheet: every leakage N/A, the drop N/A.
    const na = sheet({ cycles: [{ extendPressure: '150', strokeAchieved: '210', leakage: 'NA', remarks: '' }], staticTest: { testPressure: '150', holdTime: '30 min', pressureDrop: 'N/A', leakage: 'NA', rodMovement: 'SMOOTH' } });
    expect(judge(na)).toEqual({ missing: [], failures: [] });
    expect(judge(sheet({ staticTest: { testPressure: '10', holdTime: '20 min', pressureDrop: ' n/a ', leakage: false, rodMovement: 'SMOOTH' } }))).toEqual({ missing: [], failures: [] });
    expect(['Yes', 'No', 'N/A', ''].map((t, i) => leakageText([true, false, 'NA', null][i] as never))).toEqual(['Yes', 'No', 'N/A', '']);
  });

  it('says what is still missing: the fluid, a cycle\'s figures, the pressure drop, a check', () => {
    const m = judge(sheet({ hydraulicFluid: '', cycles: [{ extendPressure: '10', strokeAchieved: '', leakage: null, remarks: 'x' }], staticTest: { testPressure: '10', holdTime: '20 min', pressureDrop: '', leakage: false, rodMovement: 'SMOOTH' }, checks: {} })).missing;
    expect(m.slice(0, 4)).toEqual(['AFRI-1420 i: the hydraulic fluid', "AFRI-1420 i: cycle 1's stroke achieved", 'AFRI-1420 i: whether cycle 1 leaked', 'AFRI-1420 i: the pressure drop (0 if none, or N/A)']);
    expect(m).toContain('AFRI-1420 i: final check "Full stroke achieved"');
  });

  it('needs the bore, rod and operating pressure, takes no negative figure, and needs the hold time', () => {
    expect(judge(sheet({ bore: '', rod: '', operatingPressure: '' })).missing).toEqual(['AFRI-1420 i: the bore diameter', 'AFRI-1420 i: the rod diameter', 'AFRI-1420 i: the operating pressure']);
    expect(judge(sheet({ testPressure: '-10' })).missing).toContain('AFRI-1420 i: the test pressure');
    expect(judge(sheet({ staticTest: { testPressure: '10', holdTime: '', pressureDrop: '-1', leakage: false, rodMovement: 'SMOOTH' } })).missing).toEqual(['AFRI-1420 i: the hold time', 'AFRI-1420 i: the pressure drop (0 if none, or N/A)']);
  });

  it('takes no negative figure anywhere on the sheet', () => {
    const cycle = { extendPressure: '10', strokeAchieved: '210', leakage: false, remarks: '' };
    const st = { testPressure: '10', holdTime: '20 min', pressureDrop: '0', leakage: false, rodMovement: 'SMOOTH' as const };
    const cases: Array<[Partial<TestSheet>, string]> = [
      [{ bore: '-82' }, 'the bore diameter'], [{ rod: '-80' }, 'the rod diameter'], [{ stroke: '-210' }, 'the stroke length'],
      [{ operatingPressure: '-4' }, 'the operating pressure'], [{ testPressure: '-10' }, 'the test pressure'],
      [{ cycles: [{ ...cycle, extendPressure: '-10' }] }, "cycle 1's extend pressure"], [{ cycles: [{ ...cycle, strokeAchieved: '-210' }] }, "cycle 1's stroke achieved"],
      [{ staticTest: { ...st, testPressure: '-10' } }, 'the static test pressure'], [{ staticTest: { ...st, pressureDrop: '-1' } }, 'the pressure drop (0 if none, or N/A)'],
    ];
    for (const [over, what] of cases) expect(judge(sheet(over)).missing, what).toContain(`AFRI-1420 i: ${what}`);
  });

  it('counts a cycle where only the leakage is entered, N/A included', () => {
    const m = judge(sheet({ cycles: [{ extendPressure: '10', strokeAchieved: '210', leakage: false, remarks: '' }, { extendPressure: '', strokeAchieved: '', leakage: 'NA', remarks: '' }] })).missing;
    expect(m).toContain("AFRI-1420 i: cycle 2's extend pressure");
  });

  it('reads a sheet entered before ADR-067 by its cylinder type', () => {
    expect(testTypeOf({ cylinderType: 'DOUBLE_ACTING' })).toBe('DOUBLE_ACTING');
    expect(testTypeOf({})).toBe('SINGLE_ACTING');
    const legacy = { ...sheet(), testType: undefined as unknown as TestSheet['testType'], cylinderType: 'DOUBLE_ACTING' as const };
    expect(testTypeOf(legacy)).toBe('DOUBLE_ACTING');
    expect(judge(legacy).missing).toEqual([]);
  });
});

describe('a mechanical seal test (ADR-067)', () => {
  // As the seal of AFRI-1437 was tested: 5 bar of water held 10 minutes, no leakage, every check YES.
  const sealYes = Object.fromEntries(SEAL_CHECKS.map(([k]) => [k, { ok: true, remarks: '' }]));
  const seal = (over: Partial<TestSheet> = {}): TestSheet => ({
    serialNo: 'AFRI-1437', description: 'Mechanical seal', testType: 'MECHANICAL_SEAL', sealType: 'Mechanical seal 3AG-01', testPressure: '5', testMedium: 'Water',
    waterTest: { testPressure: '5', holdTime: '10', leakage: false, remarks: '' }, checks: sealYes, ...over,
  });

  it('has the seal sheet\'s six final checks, not the cylinder\'s', () => {
    expect(checksOf('MECHANICAL_SEAL').map(([, l]) => l)).toEqual(['Seal faces clean, no scoring/cracks/chips', 'Seal face condition acceptable', 'Test pressure held for full duration', 'No leakage at seal faces', 'No leakage at static joints', 'Test completed successfully']);
  });

  it('passes a seal that held its water pressure dry with every check YES', () => {
    expect(judge(seal())).toEqual({ missing: [], failures: [] });
  });

  it('fails a seal that leaked, or any check NO', () => {
    expect(judge(seal({ waterTest: { testPressure: '5', holdTime: '10', leakage: true, remarks: 'Drip at the faces' } })).failures).toEqual(['the seal leaked in the water pressure test']);
    expect(judge(seal({ checks: { ...sealYes, NO_JOINT_LEAKAGE: { ok: false, remarks: '' } } })).failures).toEqual(['final check "No leakage at static joints" is NO']);
  });

  it('says what is still missing: the seal type, medium, hold time in minutes, leakage and checks', () => {
    const m = judge(seal({ sealType: '', testMedium: ' ', waterTest: { testPressure: '5', holdTime: '10 min', leakage: null, remarks: '' }, checks: {} })).missing;
    expect(m.slice(0, 4)).toEqual(['AFRI-1437: the seal type', 'AFRI-1437: the test medium', 'AFRI-1437: the hold time in minutes', 'AFRI-1437: whether the seal leaked']);
    expect(m).toContain('AFRI-1437: final check "Seal faces clean, no scoring/cracks/chips"');
    expect(m).not.toContain('AFRI-1437: the stroke length');
  });
});

describe('retests (ADR-072)', () => {
  const verified = { byId: 'u-1', by: 'M. Khoza', at: '2026-12-01T10:00:00.000Z' };
  const passed = { ...sheet({ serialNo: 'i' }), result: 'PASS' as const, failures: [], attempt: 1 };
  const failed = { ...sheet({ serialNo: 'ii' }), result: 'FAIL' as const, failures: ['cycle 1 leaked'], ncrRef: 'NCR-1420-001', attempt: 1 };

  it('reads a test submitted before ADR-072 as its one attempt, and one never submitted as none', () => {
    expect(attemptsOf({ sheets: [sheet()] })).toEqual([]);
    expect(attemptsOf({ sheets: [passed], technician: 'S. Phiri', testDate: '2026-10-28', signatures: { technician: { name: 'S. Phiri', on: '2026-10-28' }, verified } }))
      .toEqual([{ number: 1, technician: 'S. Phiri', testDate: '2026-10-28', verified, sheets: [passed] }]);
  });

  it('clears a failed sheet for its retest, keeping the item, its details and its NCR', () => {
    const again = forRetest(failed);
    expect(again).toMatchObject({ serialNo: 'ii', stroke: '210', bore: '82', hydraulicFluid: 'ISO VG 46', ncrRef: 'NCR-1420-001', cycles: [] });
    expect(again).not.toHaveProperty('result');
    expect(again).not.toHaveProperty('attempt');
    expect(Object.values(again.checks).every((c) => c!.ok === null)).toBe(true);
    expect(judge(again).missing.length).toBeGreaterThan(0);
  });

  it('prints every attempt, the failed one not released, then the sheet waiting for its retest', () => {
    const fields = { attempts: [{ number: 1, technician: 'S. Phiri', testDate: '2026-12-01', verified, sheets: [passed, failed] }], sheets: [passed, forRetest(failed)], technician: 'S. Phiri', testDate: null };
    const pages = cylinderPages(fields, true);
    expect(pages.map((p) => [p.sheet.serialNo, p.attempt, p.attempts, p.releasable])).toEqual([['i', 1, 2, true], ['ii', 1, 2, false], ['ii', 2, 2, true]]);
    expect(pages[2]!.verified).toBeNull();
    // Passed on the retest: both attempts, nothing waiting.
    const retested = { ...failed, result: 'PASS' as const, failures: [], attempt: 2 };
    const done = cylinderPages({ ...fields, attempts: [...fields.attempts, { number: 2, technician: 'S. Phiri', testDate: '2026-12-03', verified, sheets: [retested] }], sheets: [passed, retested] }, false);
    expect(done.map((p) => [p.sheet.serialNo, p.attempt, p.attempts, p.releasable, p.testDate])).toEqual([['i', 1, 2, true, '2026-12-01'], ['ii', 1, 2, false, '2026-12-01'], ['ii', 2, 2, true, '2026-12-03']]);
    // Never submitted: the sheets as they stand, no attempt.
    expect(cylinderPages({ sheets: [sheet()] }, true).map((p) => [p.attempt, p.attempts])).toEqual([[null, 0]]);
  });
});

describe('the certificate (ADR-083)', () => {
  it('is numbered AFRI-PTC-<job>-001 on, per project', () => {
    expect(certificateNumber('AFRI-1421', 1)).toBe('AFRI-PTC-1421-001');
    expect(certificateNumber('AFRI-1404', 12)).toBe('AFRI-PTC-1404-012');
  });

  it('is read from the test once issued; a test released before has none', () => {
    const certificate = { number: 'AFRI-PTC-1421-001', issuedAt: '2026-10-28T10:00:00.000Z', byId: 'u-1', by: 'M. Khoza', as: 'QUALITY_ENGINEER' };
    expect(certificateOf({ certificate })).toEqual(certificate);
    expect(certificateOf({ closedOn: '2026-10-28' })).toBeNull();
  });
});

describe('the certificate signed by hand (ADR-086)', () => {
  const issued = { certificate: { number: 'AFRI-PTC-1421-001', issuedAt: '2026-10-29T08:00:00.000Z', byId: 'u', by: 'M. Khoza', as: 'QUALITY_ENGINEER' }, attempts: [{ number: 1, sheetFiles: ['sheet-1'] }] };
  const files = [{ id: 'sheet-1', signedCopy: true }, { id: 'photo', signedCopy: false }, { id: 'scan-1', signedCopy: true }, { id: 'scan-2', signedCopy: true }];

  it('is a signed copy that is no attempt\'s handwritten sheet', () => {
    expect(certificateScans(issued, files).map((f) => f.id)).toEqual(['scan-1', 'scan-2']);
  });

  it('is none before the certificate is issued, or on a test closed by its signed release', () => {
    expect(certificateScans({ attempts: issued.attempts }, files)).toEqual([]);
    expect(certificateScans({ closedOn: '2026-10-28' }, [{ id: 'release', signedCopy: true }])).toEqual([]);
  });
});
