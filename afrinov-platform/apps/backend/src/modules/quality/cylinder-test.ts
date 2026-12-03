// The Hydraulic Cylinder Test Report Sheet (ADR-064): Afrinov's stroke test and
// static pressure test of each cylinder, entered on screen by the Quality
// Engineer, who types the hydraulic technician's name. One sheet per cylinder,
// the cylinder being an item of the request for inspection.
//
// A cylinder passes only when every stroke cycle reaches the full stroke with
// no leakage (and, double acting, retracts as it should, once the setup is
// changed to return it); the static pressure test holds with no pressure drop
// at all, no leakage and smooth rod movement; and every final check is YES.
// Anything else fails it, and an NCR is raised for it. The same rules are in
// the frontend (src/lib/cylinderTest.ts), so the screen shows what the server
// will decide.

export type CylinderType = 'SINGLE_ACTING' | 'DOUBLE_ACTING';
export const CYLINDER_TYPES: CylinderType[] = ['SINGLE_ACTING', 'DOUBLE_ACTING'];
export const CYLINDER_TYPE_LABEL: Record<CylinderType, string> = { SINGLE_ACTING: 'Single acting cylinder', DOUBLE_ACTING: 'Double acting cylinder' };

/** Section 4 of the sheet, in its order. */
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
export type FinalCheck = (typeof FINAL_CHECKS)[number][0];

/** The stroke test takes up to five cycles, as the sheet's rows. */
export const MAX_CYCLES = 5;

export interface StrokeCycle { extendPressure: string; strokeAchieved: string; leakage: boolean | null; retracted?: boolean | null; remarks: string }
export interface StaticTest { testPressure: string; holdTime: string; pressureDrop: string; leakage: boolean | null; rodMovement: 'SMOOTH' | 'NOT_SMOOTH' | null }
export interface CylinderSheet {
  serialNo: string; description: string;
  cylinderType: CylinderType; bore: string; rod: string; stroke: string; operatingPressure: string; testPressure: string; hydraulicFluid: string;
  cycles: StrokeCycle[];
  staticTest: StaticTest;
  checks: Partial<Record<FinalCheck, { ok: boolean | null; remarks: string }>>;
  /** Once submitted: PASS or FAIL, why it failed, and its NCR. */
  result?: 'PASS' | 'FAIL'; failures?: string[]; ncrRef?: string | null;
}

/** A number as the floor writes it: 10, 210, 0, 0,5. Null if it isn't one. */
export function numberOf(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const t = value.trim().replace(',', '.');
  return /^[-+]?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}

/**
 * What is still missing before a sheet can be submitted, or why it fails, from what was entered. A sheet with nothing
 * missing and no failures passes.
 */
export function judge(sheet: CylinderSheet): { missing: string[]; failures: string[] } {
  const missing: string[] = [];
  const failures: string[] = [];
  const name = sheet.serialNo;
  const stroke = numberOf(sheet.stroke);
  if (stroke === null) missing.push(`${name}: the stroke length`);
  if (numberOf(sheet.testPressure) === null) missing.push(`${name}: the test pressure`);
  if (!sheet.hydraulicFluid?.trim()) missing.push(`${name}: the hydraulic fluid`);
  const cycles = sheet.cycles.filter((c) => c.extendPressure || c.strokeAchieved || c.leakage !== null || c.remarks);
  if (cycles.length === 0) missing.push(`${name}: at least one stroke cycle`);
  cycles.forEach((c, i) => {
    const n = i + 1;
    const achieved = numberOf(c.strokeAchieved);
    if (numberOf(c.extendPressure) === null) missing.push(`${name}: cycle ${n}'s extend pressure`);
    if (achieved === null) missing.push(`${name}: cycle ${n}'s stroke achieved`);
    if (c.leakage === null || c.leakage === undefined) missing.push(`${name}: whether cycle ${n} leaked`);
    if (stroke !== null && achieved !== null && achieved < stroke) failures.push(`cycle ${n} reached ${achieved} mm of the ${stroke} mm stroke`);
    if (c.leakage === true) failures.push(`cycle ${n} leaked`);
    if (sheet.cylinderType === 'DOUBLE_ACTING') {
      if (c.retracted === null || c.retracted === undefined) missing.push(`${name}: whether cycle ${n} retracted`);
      if (c.retracted === false) failures.push(`cycle ${n} did not retract as it should`);
    }
  });
  const s = sheet.staticTest;
  if (numberOf(s.testPressure) === null) missing.push(`${name}: the static test pressure`);
  if (!s.holdTime?.trim()) missing.push(`${name}: the hold time`);
  const drop = numberOf(s.pressureDrop);
  if (drop === null) missing.push(`${name}: the pressure drop (0 if none)`);
  if (s.leakage === null || s.leakage === undefined) missing.push(`${name}: whether the static test leaked`);
  if (!s.rodMovement) missing.push(`${name}: the rod movement`);
  // ADR-064: the pressure must not drop at all.
  if (drop !== null && drop !== 0) failures.push(`the pressure dropped ${drop} bar in the static test`);
  if (s.leakage === true) failures.push('the static test leaked');
  if (s.rodMovement === 'NOT_SMOOTH') failures.push('the rod did not move smoothly');
  for (const [key, label] of FINAL_CHECKS) {
    const c = sheet.checks[key];
    if (!c || c.ok === null || c.ok === undefined) missing.push(`${name}: final check "${label}"`);
    else if (!c.ok) failures.push(`final check "${label}" is NO`);
  }
  return { missing, failures };
}

/** The signatures of the sheet (ADR-064): the technician's name as typed, Quality's on screen; the release is signed on paper. */
export interface CylinderSignatures { technician?: { name: string; on: string }; verified?: { byId: string; by: string; at: string } }
