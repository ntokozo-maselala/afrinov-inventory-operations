// The pressure test (ADR-065, ADR-067): the same rules as the server (backend
// src/modules/quality/cylinder-test.ts), so the screen shows what the server
// will decide. The Quality Engineer picks each item's test:
// - a single or double acting cylinder test passes only with every cycle at
//   full stroke and dry, no pressure drop at all, no leakage, smooth rod
//   movement, and every final check YES; a leakage or pressure drop written
//   N/A on the handwritten sheet fails nothing, and there is no Retracted
//   column (ADR-084);
// - a mechanical seal test passes only when the seal doesn't leak and every
//   final check is YES.

export type TestType = 'SINGLE_ACTING' | 'DOUBLE_ACTING' | 'MECHANICAL_SEAL';
export const TEST_TYPES: TestType[] = ['SINGLE_ACTING', 'DOUBLE_ACTING', 'MECHANICAL_SEAL'];
export const TEST_TYPE_LABEL: Record<TestType, string> = { SINGLE_ACTING: 'Single acting cylinder test', DOUBLE_ACTING: 'Double acting cylinder test', MECHANICAL_SEAL: 'Mechanical seal test' };

export const FINAL_CHECKS = [
  ['FULL_STROKE', 'Full stroke achieved'],
  ['ROD_CONDITION', 'Rod Condition acceptable'],
  ['NO_ROD_DAMAGE', 'No rod scoring/pitting/corrosion'],
  ['SEALS', 'Seals inspected and acceptable'],
  ['SMOOTH_OPERATION', 'Smooth operation'],
  ['NO_LEAKAGE', 'No hydraulic leakage'],
  ['NO_STRUCTURAL_FAILURE', 'No structural failure'],
  ['TEST_COMPLETED', 'Test completed successfully'],
  ['APPROVED_FOR_SERVICE', 'Cylinder approved for service'],
] as const;
export const SEAL_CHECKS = [
  ['FACES_CLEAN', 'Seal faces clean, no scoring/cracks/chips'],
  ['FACE_CONDITION', 'Seal face condition acceptable'],
  ['PRESSURE_HELD', 'Test pressure held for full duration'],
  ['NO_FACE_LEAKAGE', 'No leakage at seal faces'],
  ['NO_JOINT_LEAKAGE', 'No leakage at static joints'],
  ['TEST_COMPLETED', 'Test completed successfully'],
] as const;
export type FinalCheck = (typeof FINAL_CHECKS)[number][0] | (typeof SEAL_CHECKS)[number][0];
export const checksOf = (type: TestType): ReadonlyArray<readonly [FinalCheck, string]> => (type === 'MECHANICAL_SEAL' ? SEAL_CHECKS : FINAL_CHECKS);
export const MAX_CYCLES = 5;

/** A cylinder's leakage as the handwritten sheet writes it: Yes, No or N/A (ADR-084); null until entered. */
export type Leakage = boolean | 'NA' | null;
/** A pressure drop written N/A on the sheet (ADR-084). */
export const NOT_APPLICABLE = 'N/A';
export const dropNotApplicable = (v: unknown) => typeof v === 'string' && v.trim().toUpperCase() === NOT_APPLICABLE;
export interface StrokeCycle { extendPressure: string; strokeAchieved: string; leakage: Leakage; remarks: string }
export interface StaticTest { testPressure: string; holdTime: string; pressureDrop: string; leakage: Leakage; rodMovement: 'SMOOTH' | 'NOT_SMOOTH' | null }
export interface WaterTest { testPressure: string; holdTime: string; leakage: boolean | null; remarks: string }
/**
 * An item's sheet as entered on screen: every section is kept, so changing the test loses nothing typed; the server
 * keeps only the sections of the test picked.
 */
export interface TestSheet {
  serialNo: string; description: string;
  testType: TestType;
  testPressure: string;
  bore: string; rod: string; stroke: string; operatingPressure: string; hydraulicFluid: string;
  cycles: StrokeCycle[];
  staticTest: StaticTest;
  sealType: string; testMedium: string;
  waterTest: WaterTest;
  checks: Partial<Record<FinalCheck, { ok: boolean | null; remarks: string }>>;
  result?: 'PASS' | 'FAIL'; failures?: string[]; ncrRef?: string | null;
  /** The attempt it was last tested in (ADR-072). */
  attempt?: number;
}
/** One attempt at the test (ADR-072): the sheets tested in it as submitted, who tested them and when, and Quality's verification. */
export interface TestAttempt {
  number: number; technician: string; testDate: string; verified: { by: string; at: string };
  /** The files of the attempt's handwritten sheet (ADR-084). */
  sheetFiles?: string[];
  sheets: Array<{ serialNo: string; description: string; result?: 'PASS' | 'FAIL'; failures?: string[]; ncrRef?: string | null }>;
}
export interface CylinderSignatures { technician?: { name: string; on: string }; verified?: { byId: string; by: string; at: string } }
/**
 * The Pressure Test Certificate (ADR-084): issued once every item has passed, by the Quality Engineer, or the Workshop
 * Manager or the Director standing in for Quality (ADR-094), which numbers it and closes the test; then printed, naming
 * a stand-in's role, and signed by hand by two people.
 */
export interface TestCertificate { number: string; issuedAt: string; by: string; as: 'QUALITY_ENGINEER' | 'WORKSHOP_MANAGER' | 'DIRECTOR' }

/**
 * The signed scans of a test's certificate: signed copies that are not an attempt's handwritten sheet, uploaded once it
 * is issued; the latest goes in the data pack. As the backend's `certificateScans` (cylinder-test.ts).
 */
export function certificateScans<F extends { id: string; signedCopy?: boolean }>(fields: Record<string, unknown>, files: F[]): F[] {
  const c = fields.certificate as TestCertificate | undefined;
  if (!c || typeof c.number !== 'string') return [];
  const sheets = new Set(((fields.attempts as TestAttempt[] | undefined) ?? []).flatMap((a) => a.sheetFiles ?? []));
  return files.filter((f) => f.signedCopy && !sheets.has(f.id));
}

export const blankCycle = (): StrokeCycle => ({ extendPressure: '', strokeAchieved: '', leakage: null, remarks: '' });
export const blankSheet = (serialNo: string, description: string): TestSheet => ({
  serialNo, description, testType: 'SINGLE_ACTING', testPressure: '',
  bore: '', rod: '', stroke: '', operatingPressure: '', hydraulicFluid: '',
  cycles: Array.from({ length: MAX_CYCLES }, blankCycle),
  staticTest: { testPressure: '', holdTime: '', pressureDrop: '', leakage: null, rodMovement: null },
  sealType: '', testMedium: '',
  waterTest: { testPressure: '', holdTime: '', leakage: null, remarks: '' },
  checks: Object.fromEntries([...FINAL_CHECKS, ...SEAL_CHECKS].map(([k]) => [k, { ok: null, remarks: '' }])),
});

/** A sheet as the server keeps it, made whole for the screen; one entered before ADR-067 is a cylinder test of its type. */
export function sheetOf(stored: Partial<TestSheet> & { cylinderType?: string; serialNo: string; description: string }): TestSheet {
  const blank = blankSheet(stored.serialNo, stored.description);
  const testType = stored.testType && TEST_TYPES.includes(stored.testType) ? stored.testType : stored.cylinderType === 'DOUBLE_ACTING' ? 'DOUBLE_ACTING' : 'SINGLE_ACTING';
  // A retraction kept from a sheet entered before ADR-084 is dropped: the sheet has no Retracted column.
  const cycles = Array.from({ length: MAX_CYCLES }, (_, i) => {
    const { extendPressure = '', strokeAchieved = '', leakage = null, remarks = '' } = stored.cycles?.[i] ?? {};
    return { extendPressure, strokeAchieved, leakage, remarks };
  });
  const sheet: TestSheet = {
    ...blank, ...stored, testType, cycles,
    staticTest: { ...blank.staticTest, ...stored.staticTest },
    waterTest: { ...blank.waterTest, ...stored.waterTest },
    checks: { ...blank.checks, ...stored.checks },
  };
  delete (sheet as { cylinderType?: string }).cylinderType;
  return sheet;
}

export function numberOf(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const t = value.trim().replace(',', '.');
  return /^[-+]?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}

/** A number not below zero, as a pressure, length or time is; null otherwise. */
export function amountOf(value: unknown): number | null {
  const n = numberOf(value);
  return n !== null && n >= 0 ? n : null;
}

function judgeChecks(sheet: TestSheet, missing: string[], failures: string[]) {
  for (const [key, label] of checksOf(sheet.testType)) {
    const c = sheet.checks[key];
    if (!c || c.ok === null || c.ok === undefined) missing.push(`${sheet.serialNo}: final check "${label}"`);
    else if (!c.ok) failures.push(`final check "${label}" is NO`);
  }
}

/** What is still missing before a sheet can be submitted, and why it fails. Nothing missing and no failures: it passes. */
export function judge(sheet: TestSheet): { missing: string[]; failures: string[] } {
  const missing: string[] = [];
  const failures: string[] = [];
  const name = sheet.serialNo;
  // A pressure, length or time is never negative: one entered so is still to be filled in.
  if (amountOf(sheet.testPressure) === null) missing.push(`${name}: the test pressure`);
  if (sheet.testType === 'MECHANICAL_SEAL') {
    if (!sheet.sealType?.trim()) missing.push(`${name}: the seal type`);
    if (!sheet.testMedium?.trim()) missing.push(`${name}: the test medium`);
    const w = sheet.waterTest;
    if (amountOf(w.testPressure) === null) missing.push(`${name}: the water test pressure`);
    if (amountOf(w.holdTime) === null) missing.push(`${name}: the hold time in minutes`);
    if (w.leakage === null || w.leakage === undefined) missing.push(`${name}: whether the seal leaked`);
    if (w.leakage === true) failures.push('the seal leaked in the water pressure test');
    judgeChecks(sheet, missing, failures);
    return { missing, failures };
  }
  const stroke = amountOf(sheet.stroke);
  if (stroke === null) missing.push(`${name}: the stroke length`);
  // The cylinder's details, as the sheet asks for them.
  if (amountOf(sheet.bore) === null) missing.push(`${name}: the bore diameter`);
  if (amountOf(sheet.rod) === null) missing.push(`${name}: the rod diameter`);
  if (amountOf(sheet.operatingPressure) === null) missing.push(`${name}: the operating pressure`);
  if (!sheet.hydraulicFluid?.trim()) missing.push(`${name}: the hydraulic fluid`);
  const cycles = sheet.cycles.filter((c) => c.extendPressure || c.strokeAchieved || (c.leakage !== null && c.leakage !== undefined) || c.remarks);
  if (cycles.length === 0) missing.push(`${name}: at least one stroke cycle`);
  cycles.forEach((c, i) => {
    const n = i + 1;
    const achieved = amountOf(c.strokeAchieved);
    if (amountOf(c.extendPressure) === null) missing.push(`${name}: cycle ${n}'s extend pressure`);
    if (achieved === null) missing.push(`${name}: cycle ${n}'s stroke achieved`);
    if (c.leakage === null || c.leakage === undefined) missing.push(`${name}: whether cycle ${n} leaked`);
    if (stroke !== null && achieved !== null && achieved < stroke) failures.push(`cycle ${n} reached ${achieved} mm of the ${stroke} mm stroke`);
    if (c.leakage === true) failures.push(`cycle ${n} leaked`);
  });
  const s = sheet.staticTest;
  if (amountOf(s.testPressure) === null) missing.push(`${name}: the static test pressure`);
  if (!s.holdTime?.trim()) missing.push(`${name}: the hold time`);
  const dropNa = dropNotApplicable(s.pressureDrop);
  const drop = dropNa ? null : amountOf(s.pressureDrop);
  if (drop === null && !dropNa) missing.push(`${name}: the pressure drop (0 if none, or N/A)`);
  if (s.leakage === null || s.leakage === undefined) missing.push(`${name}: whether the static test leaked`);
  if (!s.rodMovement) missing.push(`${name}: the rod movement`);
  if (drop !== null && drop !== 0) failures.push(`the pressure dropped ${drop} bar in the static test`);
  if (s.leakage === true) failures.push('the static test leaked');
  if (s.rodMovement === 'NOT_SMOOTH') failures.push('the rod did not move smoothly');
  judgeChecks(sheet, missing, failures);
  return { missing, failures };
}
