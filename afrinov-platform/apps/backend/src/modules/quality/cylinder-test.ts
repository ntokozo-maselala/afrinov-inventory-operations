// The pressure test (ADR-065, ADR-067): one sheet per item of the request for
// inspection, entered on screen by the Quality Engineer, who types the
// technician's name. For each item the Quality Engineer picks the test it
// takes, each on Afrinov's own sheet:
//
// - Single acting cylinder test and double acting cylinder test, on the
//   Hydraulic Cylinder Test Report Sheet: the stroke test and the static
//   pressure test. A cylinder passes only when every stroke cycle reaches the
//   full stroke with no leakage; the static pressure test holds with no
//   pressure drop at all, no leakage and smooth rod movement; and every final
//   check is YES. A leakage or pressure drop written N/A on the sheet is
//   entered N/A: it was not measured, and fails nothing (ADR-084).
// - Mechanical seal test, on the Mechanical Seal Test Report Sheet: a low
//   pressure water leak test. A seal passes only when it doesn't leak and every
//   final check is YES.
//
// Anything else fails the item, and an NCR is raised for it. The same rules are
// in the frontend (src/lib/cylinderTest.ts), so the screen shows what the
// server will decide.
//
// A failed item is tested again until it passes (ADR-072). Each submission is an
// attempt, kept as entered: its date, technician, Quality's verification and the
// sheets tested in it. A retest takes only the items that failed; an item that
// passed keeps its result and its date.
//
// ADR-084: the test is run on the floor on a printed blank sheet, written up by
// hand; the handwritten sheet of each attempt is uploaded and its figures
// entered as written, N/A included where the sheet says N/A for a leakage or a
// pressure drop. Once every item has passed, the Quality Engineer (the Workshop
// Manager or the Director standing in for Quality, ADR-094) issues the Pressure
// Test Certificate, numbered AFRI-PTC-<job>-001 on, which mirrors the
// handwritten sheet and names a stand-in's role. The stroke test
// keeps no Retracted column.

export type TestType = 'SINGLE_ACTING' | 'DOUBLE_ACTING' | 'MECHANICAL_SEAL';
export const TEST_TYPES: TestType[] = ['SINGLE_ACTING', 'DOUBLE_ACTING', 'MECHANICAL_SEAL'];
export const TEST_TYPE_LABEL: Record<TestType, string> = { SINGLE_ACTING: 'Single acting cylinder test', DOUBLE_ACTING: 'Double acting cylinder test', MECHANICAL_SEAL: 'Mechanical seal test' };

/** Section 4 of the cylinder sheet, in its order. */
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

/** Section 3 of the mechanical seal sheet, in its order (ADR-067). */
export const SEAL_CHECKS = [
  ['FACES_CLEAN', 'Seal faces clean, no scoring/cracks/chips'],
  ['FACE_CONDITION', 'Seal face condition acceptable'],
  ['PRESSURE_HELD', 'Test pressure held for full duration'],
  ['NO_FACE_LEAKAGE', 'No leakage at seal faces'],
  ['NO_JOINT_LEAKAGE', 'No leakage at static joints'],
  ['TEST_COMPLETED', 'Test completed successfully'],
] as const;

export type FinalCheck = (typeof FINAL_CHECKS)[number][0] | (typeof SEAL_CHECKS)[number][0];

/** The final checks of a test, in the sheet's order. */
export const checksOf = (type: TestType): ReadonlyArray<readonly [FinalCheck, string]> => (type === 'MECHANICAL_SEAL' ? SEAL_CHECKS : FINAL_CHECKS);

/** The stroke test takes up to five cycles, as the sheet's rows. */
export const MAX_CYCLES = 5;

/** A cylinder's leakage as written on the sheet: Yes, No, or N/A (ADR-084); null until entered. */
export type Leakage = boolean | 'NA' | null;
/** What a pressure drop written N/A is kept as (ADR-084). */
export const NOT_APPLICABLE = 'N/A';
/** A cycle; `retracted` is kept only on a sheet entered before ADR-084, and judges nothing. */
export interface StrokeCycle { extendPressure: string; strokeAchieved: string; leakage: Leakage; retracted?: boolean | null; remarks: string }
export interface StaticTest { testPressure: string; holdTime: string; pressureDrop: string; leakage: Leakage; rodMovement: 'SMOOTH' | 'NOT_SMOOTH' | null }
/** The mechanical seal's water pressure test (ADR-067): the hold time in minutes. */
export interface WaterTest { testPressure: string; holdTime: string; leakage: boolean | null; remarks: string }

/**
 * One item's sheet. A cylinder test keeps the cylinder's details, its cycles and its static test; a mechanical seal
 * test its seal type, test medium and water test. Both keep the test pressure and the final checks.
 */
export interface TestSheet {
  serialNo: string; description: string;
  testType: TestType;
  testPressure: string;
  bore?: string; rod?: string; stroke?: string; operatingPressure?: string; hydraulicFluid?: string;
  cycles?: StrokeCycle[];
  staticTest?: StaticTest;
  sealType?: string; testMedium?: string;
  waterTest?: WaterTest;
  checks: Partial<Record<FinalCheck, { ok: boolean | null; remarks: string }>>;
  /** Once submitted: PASS or FAIL, why it failed, and its NCR. */
  result?: 'PASS' | 'FAIL'; failures?: string[]; ncrRef?: string | null;
  /** The attempt it was last tested in (ADR-072). */
  attempt?: number;
  /** A sheet entered before ADR-067 gave the type of cylinder instead of the test. */
  cylinderType?: 'SINGLE_ACTING' | 'DOUBLE_ACTING';
}

/** The test a sheet is for; a sheet entered before ADR-067 is a cylinder test of its cylinder's type. */
export const testTypeOf = (s: { testType?: TestType | null; cylinderType?: TestSheet['cylinderType'] }): TestType =>
  s.testType && TEST_TYPES.includes(s.testType) ? s.testType : s.cylinderType === 'DOUBLE_ACTING' ? 'DOUBLE_ACTING' : 'SINGLE_ACTING';

/** A number as the floor writes it: 10, 210, 0, 0,5. Null if it isn't one. */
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

/** A cycle with anything entered in it. */
export const usedCycle = (c: StrokeCycle | undefined) => !!c && !!(c.extendPressure || c.strokeAchieved || (c.leakage !== null && c.leakage !== undefined) || c.remarks);

/** A pressure drop written N/A (ADR-084). */
export const dropNotApplicable = (v: unknown) => typeof v === 'string' && v.trim().toUpperCase() === NOT_APPLICABLE;

/** A leakage as the sheet writes it: Yes, No or N/A; blank until entered. */
export const leakageText = (v: Leakage | undefined) => (v === true ? 'Yes' : v === false ? 'No' : v === 'NA' ? NOT_APPLICABLE : '');

function judgeChecks(sheet: TestSheet, missing: string[], failures: string[]) {
  for (const [key, label] of checksOf(testTypeOf(sheet))) {
    const c = sheet.checks[key];
    if (!c || c.ok === null || c.ok === undefined) missing.push(`${sheet.serialNo}: final check "${label}"`);
    else if (!c.ok) failures.push(`final check "${label}" is NO`);
  }
}

/**
 * What is still missing before a sheet can be submitted, or why it fails, from what was entered. A sheet with nothing
 * missing and no failures passes.
 */
export function judge(sheet: TestSheet): { missing: string[]; failures: string[] } {
  const missing: string[] = [];
  const failures: string[] = [];
  const name = sheet.serialNo;
  const type = testTypeOf(sheet);
  // A pressure, length or time is never negative: one entered so is still to be filled in.
  if (amountOf(sheet.testPressure) === null) missing.push(`${name}: the test pressure`);
  if (type === 'MECHANICAL_SEAL') {
    // ADR-067: a seal passes with no leakage and every final check YES.
    if (!sheet.sealType?.trim()) missing.push(`${name}: the seal type`);
    if (!sheet.testMedium?.trim()) missing.push(`${name}: the test medium`);
    const w = sheet.waterTest ?? { testPressure: '', holdTime: '', leakage: null, remarks: '' };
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
  const cycles = (sheet.cycles ?? []).filter(usedCycle);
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
  const s = sheet.staticTest ?? { testPressure: '', holdTime: '', pressureDrop: '', leakage: null, rodMovement: null };
  if (amountOf(s.testPressure) === null) missing.push(`${name}: the static test pressure`);
  if (!s.holdTime?.trim()) missing.push(`${name}: the hold time`);
  // ADR-084: a drop written N/A on the sheet was not measured, and fails nothing.
  const dropNa = dropNotApplicable(s.pressureDrop);
  const drop = dropNa ? null : amountOf(s.pressureDrop);
  if (drop === null && !dropNa) missing.push(`${name}: the pressure drop (0 if none, or N/A)`);
  if (s.leakage === null || s.leakage === undefined) missing.push(`${name}: whether the static test leaked`);
  if (!s.rodMovement) missing.push(`${name}: the rod movement`);
  // ADR-065: the pressure must not drop at all.
  if (drop !== null && drop !== 0) failures.push(`the pressure dropped ${drop} bar in the static test`);
  if (s.leakage === true) failures.push('the static test leaked');
  if (s.rodMovement === 'NOT_SMOOTH') failures.push('the rod did not move smoothly');
  judgeChecks(sheet, missing, failures);
  return { missing, failures };
}

/** The signatures of the test (ADR-065): the technician's name as typed, Quality's on screen; the release is signed on paper. */
export interface CylinderSignatures { technician?: { name: string; on: string }; verified?: { byId: string; by: string; at: string } }

/**
 * One attempt at the test (ADR-072): the sheets tested in it as submitted, who tested them and when, and Quality's
 * verification; and the files of its handwritten sheet (ADR-084), none on an attempt submitted before.
 */
export interface TestAttempt { number: number; technician: string; testDate: string; verified: { byId: string; by: string; at: string }; sheets: TestSheet[]; sheetFiles?: string[] }

/** Who may issue the certificate (ADR-084): the Quality Engineer, the Workshop Manager or the Director standing in (ADR-094). */
export type CertifiedAs = 'QUALITY_ENGINEER' | 'WORKSHOP_MANAGER' | 'DIRECTOR';
/** The Pressure Test Certificate (ADR-084), issued once every item has passed. */
/**
 * A test's certificate (ADR-084). The order, item and drawing are kept as they stood when it was issued, so a later
 * revision of the plan never changes an issued certificate; one issued before they were kept has none and reads the plan.
 */
export interface TestCertificate {
  number: string; issuedAt: string; byId: string; by: string; as: CertifiedAs;
  orderNumber?: string | null; item?: string | null; drawingNumber?: string | null;
}

/** The certificate of a test, if issued; a test closed before ADR-084 by its signed release has none. */
export function certificateOf(fields: Record<string, unknown>): TestCertificate | null {
  const c = fields.certificate as TestCertificate | undefined;
  return c && typeof c === 'object' && typeof c.number === 'string' ? c : null;
}

/**
 * The signed scans of a test's certificate: the signed copies uploaded once it is issued, which are not any attempt's
 * handwritten sheet. The certificate is signed by hand (the Workshop Manager approves for release, the Quality Engineer
 * certifies), and the latest scan goes in the data pack; until one is uploaded the test is a gap. A test with no
 * certificate has none.
 */
export function certificateScans<F extends { id: string; signedCopy: boolean }>(fields: Record<string, unknown>, files: F[]): F[] {
  if (!certificateOf(fields)) return [];
  const sheets = new Set(attemptsOf(fields).flatMap((a) => a.sheetFiles ?? []));
  return files.filter((f) => f.signedCopy && !sheets.has(f.id));
}

/** The certificate's number: AFRI-PTC-<job>-001, counted per project from 001 (ADR-084). */
export const certificateNumber = (projectNumber: string, n: number) => `AFRI-PTC-${projectNumber.replace(/^AFRI-/i, '')}-${String(n).padStart(3, '0')}`;

/**
 * A test's attempts. A test submitted before ADR-072 kept no attempts: once submitted, it is its one attempt; never
 * submitted, it has none.
 */
export function attemptsOf(fields: Record<string, unknown>): TestAttempt[] {
  if (Array.isArray(fields.attempts)) return fields.attempts as TestAttempt[];
  const sig = (fields.signatures ?? {}) as CylinderSignatures;
  if (!sig.verified) return [];
  return [{ number: 1, technician: sig.technician?.name ?? (fields.technician as string | null) ?? '', testDate: sig.technician?.on ?? (fields.testDate as string | null) ?? '', verified: sig.verified, sheets: (fields.sheets as TestSheet[] | undefined) ?? [] }];
}

/** A sheet as it waits for a retest: the item's details and its NCR kept, the readings, checks and result cleared. */
export function forRetest(s: TestSheet): TestSheet {
  const type = testTypeOf(s);
  const checks = Object.fromEntries(checksOf(type).map(([key]) => [key, { ok: null, remarks: '' }]));
  const kept: TestSheet = { serialNo: s.serialNo, description: s.description, testType: type, testPressure: s.testPressure, checks, ...(s.ncrRef ? { ncrRef: s.ncrRef } : {}) };
  if (type === 'MECHANICAL_SEAL') return { ...kept, sealType: s.sealType ?? '', testMedium: s.testMedium ?? '', waterTest: { testPressure: '', holdTime: '', leakage: null, remarks: '' } };
  return {
    ...kept, bore: s.bore ?? '', rod: s.rod ?? '', stroke: s.stroke ?? '', operatingPressure: s.operatingPressure ?? '', hydraulicFluid: s.hydraulicFluid ?? '',
    cycles: [], staticTest: { testPressure: '', holdTime: '', pressureDrop: '', leakage: null, rodMovement: null },
  };
}

/** A page of the printed test: one item's sheet in one attempt, with that attempt's approval. */
export interface CylinderPage {
  sheet: TestSheet;
  /** The attempt and how many there are; null for a sheet not submitted yet. */
  attempt: number | null; attempts: number;
  technician: string | null; testDate: string | null; verified: { by: string; at: string } | null;
  /** False on a failed attempt's sheet: it is not released, it is tested again. */
  releasable: boolean;
}

/**
 * The pages of the printed test (ADR-072): every attempt's sheets in order, the failed ones included, then, while it is
 * open, the sheets still to be tested as they stand.
 */
export function cylinderPages(fields: Record<string, unknown>, open: boolean): CylinderPage[] {
  const attempts = attemptsOf(fields);
  const sheets = (fields.sheets as TestSheet[] | undefined) ?? [];
  const waiting = open ? sheets.filter((s) => s.result !== 'PASS') : [];
  const count = attempts.length + (waiting.length > 0 && attempts.length > 0 ? 1 : 0);
  const done = attempts.flatMap((a) => a.sheets.map((sheet): CylinderPage => ({
    sheet, attempt: a.number, attempts: count, technician: a.technician, testDate: a.testDate, verified: { by: a.verified.by, at: a.verified.at }, releasable: sheet.result === 'PASS',
  })));
  const next = waiting.map((sheet): CylinderPage => ({
    sheet, attempt: attempts.length > 0 ? attempts.length + 1 : null, attempts: count,
    technician: (fields.technician as string | null) ?? null, testDate: (fields.testDate as string | null) ?? null, verified: null, releasable: true,
  }));
  return [...done, ...next];
}
