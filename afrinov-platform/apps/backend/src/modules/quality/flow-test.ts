// The flow test of water-cooled equipment (ADR-089): Afrinov's Water Flow Test
// Procedure (AFRI-02A-1483-07-001) and its Water Flow Test Report Sheet, one
// sheet per item of the request for inspection. It runs as the pressure test
// does (ADR-084): printed blank for the floor, written up and signed by hand,
// its scan uploaded and its figures entered by the Quality Engineer; a failed
// item is tested again until it passes, an NCR raised for it; then the Water
// Flow Test Certificate is issued, one for the whole test, and signed by hand.
//
// An item passes only when (procedure, section 10):
// - the measured flow is within the flow tolerance of the target at every test
//   point (50 %, 75 %, 100 % and 100 % again after the hold), and at rated flow
//   not below the datasheet's minimum flow where one is given;
// - the repeat at 100 % is within 2 % of the first reading at 100 %;
// - the pressure drop (inlet less outlet) at rated flow is within the
//   datasheet's maximum, and the inlet pressure never exceeds the maximum
//   working pressure;
// - rated flow was held at least 15 minutes;
// - every instrument was within its calibration on the day of the test;
// - and every final check is YES.
// Anything else fails it. The same rules are in the frontend
// (src/lib/flowTest.ts), so the screen shows what the server will decide.
import { amountOf, numberOf } from './cylinder-test.js';

/** The procedure the sheet and certificate refer to, printed on both. */
export const FLOW_TEST_PROCEDURE = 'AFRI-02A-1483-07-001 Rev 0';

/** The instruments the sheet records, in its order. The pressure gauge at the outlet gives the pressure drop. */
export const FLOW_INSTRUMENTS = [
  ['FLOW_METER', 'Flow meter'],
  ['INLET_GAUGE', 'Pressure gauge (inlet)'],
  ['OUTLET_GAUGE', 'Pressure gauge (outlet)'],
  ['PUMP', 'Pump'],
] as const;
export type FlowInstrumentKey = (typeof FLOW_INSTRUMENTS)[number][0];
/** The instruments that measure, and so carry a calibration certificate; the pump only supplies the water. */
export const CALIBRATED: readonly FlowInstrumentKey[] = ['FLOW_METER', 'INLET_GAUGE', 'OUTLET_GAUGE'];

/** The four test points, each a share of the rated flow: the fourth repeats the third after the hold. */
export const FLOW_POINTS = [
  { label: '1 (50 %)', share: 50 },
  { label: '2 (75 %)', share: 75 },
  { label: '3 (100 %)', share: 100 },
  { label: '4 (100 % repeat)', share: 100 },
] as const;

/** Section 4 of the sheet, in its order. */
export const FLOW_CHECKS = [
  ['PER_PROCEDURE', 'Test carried out per approved procedure'],
  ['INSTRUMENTS_CALIBRATED', 'Instruments within calibration'],
  ['AIR_VENTED', 'Air vented from circuit; steady flow achieved'],
  ['FLOW_IN_TOLERANCE', 'Measured flow within tolerance at all test points'],
  ['PRESSURE_DROP_IN_LIMIT', 'Pressure drop within limit'],
  ['NO_LEAKAGE', 'No leakage from joints, flanges or equipment'],
  ['NO_NOISE_VIBRATION', 'No abnormal noise or vibration'],
  ['STRAINER_CLEAN', 'Strainer clean; no blockage observed'],
  ['DRAINED_SECURED', 'Equipment drained and secured after test'],
  ['TEST_COMPLETED', 'Test completed successfully'],
  ['APPROVED_FOR_DELIVERY', 'Equipment approved for delivery'],
] as const;
export type FlowCheck = (typeof FLOW_CHECKS)[number][0];

/** The tolerance the procedure takes unless the datasheet says otherwise (10.1), in ± %. */
export const DEFAULT_FLOW_TOLERANCE = '5';
/** How close the repeat at 100 % must be to the first reading at 100 % (10.2), in %. */
export const REPEAT_TOLERANCE = 2;
/** The least time rated flow is held (9.9), in minutes. */
export const HOLD_MINUTES = 15;

export interface FlowInstrument { idNo: string; range: string; certNo: string; dueDate: string }
export interface FlowReading { inletPressure: string; outletPressure: string; measuredFlow: string; waterTemp: string }
export interface FlowHold { minutes: string; start: string; end: string }

/** One item's sheet: section 1's details, section 2's instruments, section 3's readings and hold, section 4's checks. */
export interface FlowSheet {
  serialNo: string; description: string;
  connectionSize: string;
  /** In L/min. */
  ratedFlow: string;
  /** In ± %. */
  flowTolerance: string;
  /** In L/min; blank where the datasheet gives none. */
  minimumFlow: string;
  /** In bar. */
  testingPressure: string; operatingPressure: string; maxWorkingPressure: string; maxPressureDrop: string;
  /** In kW; blank where the datasheet gives none. */
  ratedHeatDuty: string;
  testWater: string; testLocation: string;
  instruments: Partial<Record<FlowInstrumentKey, FlowInstrument>>;
  readings: FlowReading[];
  hold: FlowHold;
  checks: Partial<Record<FlowCheck, { ok: boolean | null; remarks: string }>>;
  /** Once submitted: PASS or FAIL, why it failed, and its NCR. */
  result?: 'PASS' | 'FAIL'; failures?: string[]; ncrRef?: string | null;
  /** The attempt it was last tested in. */
  attempt?: number;
}

export const emptyReading = (): FlowReading => ({ inletPressure: '', outletPressure: '', measuredFlow: '', waterTemp: '' });
export const emptyInstrument = (): FlowInstrument => ({ idNo: '', range: '', certNo: '', dueDate: '' });

/** An item's sheet with nothing entered: the request's item, the procedure's tolerance. */
export function blankFlowSheet(serialNo: string, description: string): FlowSheet {
  return {
    serialNo, description, connectionSize: '', ratedFlow: '', flowTolerance: DEFAULT_FLOW_TOLERANCE, minimumFlow: '',
    testingPressure: '', operatingPressure: '', maxWorkingPressure: '', maxPressureDrop: '', ratedHeatDuty: '', testWater: '', testLocation: '',
    instruments: Object.fromEntries(FLOW_INSTRUMENTS.map(([k]) => [k, emptyInstrument()])),
    readings: FLOW_POINTS.map(emptyReading),
    hold: { minutes: '', start: '', end: '' },
    checks: Object.fromEntries(FLOW_CHECKS.map(([k]) => [k, { ok: null, remarks: '' }])),
  };
}

/** A figure rounded for the sheet: at most two decimals, no trailing zeros. */
export const figure = (n: number) => String(Math.round(n * 100) / 100);

/** The flow a test point is set to: its share of the rated flow, in L/min; null until the rated flow is given. */
export function targetFlow(sheet: Pick<FlowSheet, 'ratedFlow'>, point: number): number | null {
  const rated = amountOf(sheet.ratedFlow);
  return rated === null || rated === 0 ? null : (rated * FLOW_POINTS[point]!.share) / 100;
}

/** A point's measured flow against its target, in %; null until both are known. */
export function deviationOf(sheet: Pick<FlowSheet, 'ratedFlow' | 'readings'>, point: number): number | null {
  const target = targetFlow(sheet, point);
  const measured = amountOf(sheet.readings[point]?.measuredFlow);
  return target === null || measured === null ? null : ((measured - target) / target) * 100;
}

/** A point's pressure drop, inlet less outlet, in bar; null until both are read. */
export function pressureDropOf(sheet: Pick<FlowSheet, 'readings'>, point: number): number | null {
  const r = sheet.readings[point];
  const inlet = amountOf(r?.inletPressure);
  const outlet = amountOf(r?.outletPressure);
  return inlet === null || outlet === null ? null : inlet - outlet;
}

/** The highest inlet pressure read in the test, in bar; null if none is. */
export function maxPressureOf(sheet: Pick<FlowSheet, 'readings'>): number | null {
  const all = sheet.readings.map((r) => amountOf(r.inletPressure)).filter((x): x is number => x !== null);
  return all.length ? Math.max(...all) : null;
}

/** The result of one test point as the sheet writes it: PASS, FAIL, or blank until it can be told. */
export function pointResult(sheet: FlowSheet, point: number): 'PASS' | 'FAIL' | null {
  const r = sheet.readings[point];
  // Told only once the row is read in full: a row with a blank pressure or temperature is never shown passed.
  if (amountOf(r?.inletPressure) === null || amountOf(r?.outletPressure) === null || numberOf(r?.waterTemp) === null) return null;
  if (deviationOf(sheet, point) === null || amountOf(sheet.flowTolerance) === null) return null;
  // The repeat is told against point 3: until point 3's flow is in, point 4 waits too.
  if (point === 3 && amountOf(sheet.readings[2]?.measuredFlow) === null) return null;
  // The repeat (point 4) fails as its row too when it is too far from point 3.
  return pointFailures(sheet, point).length > 0 || (point === 3 && repeatFailure(sheet) !== null) ? 'FAIL' : 'PASS';
}

/**
 * Why the repeat at 100 % after the hold disagrees with the first reading at 100 %, or null if it doesn't or can't be
 * told yet. A first reading of no flow at all can't be compared, and fails.
 */
function repeatFailure(sheet: Pick<FlowSheet, 'readings'>): string | null {
  const first = amountOf(sheet.readings[2]?.measuredFlow);
  const again = amountOf(sheet.readings[3]?.measuredFlow);
  if (first === null || again === null) return null;
  if (first === 0) return 'there was no flow at test point 3 (100 %), so the repeat has nothing to agree with';
  const off = (Math.abs(again - first) / first) * 100;
  return off > REPEAT_TOLERANCE + 1e-9 ? `the repeat at 100 % (${figure(again)} L/min) is ${figure(off)} % from the first (${figure(first)} L/min), over the ${REPEAT_TOLERANCE} % allowed` : null;
}

/** What fails at one test point: its flow out of tolerance or below the minimum, its pressure drop or pressure too high. */
function pointFailures(sheet: FlowSheet, point: number): string[] {
  const failures: string[] = [];
  const n = point + 1;
  const tol = amountOf(sheet.flowTolerance);
  const dev = deviationOf(sheet, point);
  const measured = amountOf(sheet.readings[point]?.measuredFlow);
  const target = targetFlow(sheet, point);
  if (tol !== null && dev !== null && Math.abs(dev) > tol + 1e-9) {
    failures.push(`test point ${n}: ${figure(measured!)} L/min is ${figure(dev)} % from ${figure(target!)} L/min (± ${figure(tol)} %)`);
  }
  const atRated = FLOW_POINTS[point]!.share === 100;
  const minimum = amountOf(sheet.minimumFlow);
  if (atRated && minimum !== null && measured !== null && measured < minimum) failures.push(`test point ${n}: ${figure(measured)} L/min is below the minimum flow of ${figure(minimum)} L/min`);
  const drop = pressureDropOf(sheet, point);
  const maxDrop = amountOf(sheet.maxPressureDrop);
  if (atRated && drop !== null && maxDrop !== null && drop > maxDrop + 1e-9) failures.push(`test point ${n}: the pressure drop of ${figure(drop)} bar is over the ${figure(maxDrop)} bar allowed`);
  const inlet = amountOf(sheet.readings[point]?.inletPressure);
  const mwp = amountOf(sheet.maxWorkingPressure);
  if (inlet !== null && mwp !== null && inlet > mwp + 1e-9) failures.push(`test point ${n}: the inlet pressure of ${figure(inlet)} bar is over the maximum working pressure of ${figure(mwp)} bar`);
  return failures;
}

/** A YYYY-MM-DD date that is on the calendar. */
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/**
 * What is still missing before a sheet can be submitted, or why it fails, from what was entered; `testDate` is the day
 * of the test, which an instrument's calibration must reach. A sheet with nothing missing and no failures passes.
 */
export function judgeFlow(sheet: FlowSheet, testDate: string | null): { missing: string[]; failures: string[] } {
  const missing: string[] = [];
  const failures: string[] = [];
  const name = sheet.serialNo;
  const need = (v: string | undefined, what: string) => { if (!v?.trim()) missing.push(`${name}: ${what}`); };
  const amount = (v: string | undefined, what: string, positive = false) => {
    const n = amountOf(v);
    if (n === null || (positive && n === 0)) missing.push(`${name}: ${what}`);
  };
  // Section 1: the datasheet's figures the test is judged against.
  need(sheet.connectionSize, 'the connection size');
  amount(sheet.ratedFlow, 'the rated flow', true);
  amount(sheet.flowTolerance, 'the flow tolerance', true);
  if (sheet.minimumFlow?.trim()) amount(sheet.minimumFlow, 'the minimum flow, or leave it blank');
  amount(sheet.testingPressure, 'the testing pressure');
  amount(sheet.operatingPressure, 'the operating pressure');
  amount(sheet.maxWorkingPressure, 'the maximum working pressure', true);
  amount(sheet.maxPressureDrop, 'the maximum pressure drop');
  if (sheet.ratedHeatDuty?.trim()) amount(sheet.ratedHeatDuty, 'the rated heat duty, or leave it blank');
  need(sheet.testWater, 'the test water type');
  need(sheet.testLocation, 'the test location');
  // Section 2: every instrument named; those that measure with their calibration, valid on the day of the test.
  for (const [key, label] of FLOW_INSTRUMENTS) {
    const i = sheet.instruments[key];
    need(i?.idNo, `the ${label.toLowerCase()}'s ID or serial number`);
    if (!CALIBRATED.includes(key)) continue;
    need(i?.range, `the ${label.toLowerCase()}'s range`);
    need(i?.certNo, `the ${label.toLowerCase()}'s calibration certificate`);
    if (!i?.dueDate || !isDay(i.dueDate)) missing.push(`${name}: the ${label.toLowerCase()}'s calibration due date`);
    else if (testDate && i.dueDate < testDate) failures.push(`the ${label.toLowerCase()} was past its calibration (due ${i.dueDate}) on the day of the test`);
  }
  // Section 3: every reading of every point, judged as it is entered.
  FLOW_POINTS.forEach((p, i) => {
    const r = sheet.readings[i];
    const at = `test point ${p.label}`;
    if (amountOf(r?.inletPressure) === null) missing.push(`${name}: ${at}'s inlet pressure`);
    if (amountOf(r?.outletPressure) === null) missing.push(`${name}: ${at}'s outlet pressure`);
    if (amountOf(r?.measuredFlow) === null) missing.push(`${name}: ${at}'s measured flow`);
    if (numberOf(r?.waterTemp) === null) missing.push(`${name}: ${at}'s inlet water temperature`);
    failures.push(...pointFailures(sheet, i));
  });
  // The repeat at 100 % after the hold agrees with the first reading at 100 %.
  const repeat = repeatFailure(sheet);
  if (repeat) failures.push(repeat);
  // The hold: how long, and when it started and ended, as the sheet records it (9.9).
  const held = amountOf(sheet.hold?.minutes);
  if (held === null) missing.push(`${name}: the hold time at rated flow in minutes`);
  else if (held < HOLD_MINUTES) failures.push(`rated flow was held ${figure(held)} min, under the ${HOLD_MINUTES} min the procedure asks`);
  need(sheet.hold?.start, 'the time the hold started');
  need(sheet.hold?.end, 'the time the hold ended');
  // Section 4.
  for (const [key, label] of FLOW_CHECKS) {
    const c = sheet.checks[key];
    if (!c || c.ok === null || c.ok === undefined) missing.push(`${name}: final check "${label}"`);
    else if (!c.ok) failures.push(`final check "${label}" is NO`);
  }
  return { missing, failures };
}

/**
 * A sheet as it waits for a retest: the item's datasheet figures, test water, location and instruments, and its NCR,
 * kept; the readings, hold, checks and result cleared. The whole test is repeated from step 9.1 (11.3).
 */
export function forFlowRetest(s: FlowSheet): FlowSheet {
  const blank = blankFlowSheet(s.serialNo, s.description);
  return {
    ...blank,
    connectionSize: s.connectionSize, ratedFlow: s.ratedFlow, flowTolerance: s.flowTolerance, minimumFlow: s.minimumFlow,
    testingPressure: s.testingPressure, operatingPressure: s.operatingPressure, maxWorkingPressure: s.maxWorkingPressure, maxPressureDrop: s.maxPressureDrop,
    ratedHeatDuty: s.ratedHeatDuty, testWater: s.testWater, testLocation: s.testLocation, instruments: s.instruments,
    ...(s.ncrRef ? { ncrRef: s.ncrRef } : {}),
  };
}

/** The certificate's number: AFRI-FTC-<job>-001, counted per project from 001. */
export const flowCertificateNumber = (projectNumber: string, n: number) => `AFRI-FTC-${projectNumber.replace(/^AFRI-/i, '')}-${String(n).padStart(3, '0')}`;

/** A page of the printed flow test: an item's sheet in one attempt, as `cylinderPages` gives a pressure test's (ADR-072). */
export interface FlowPage {
  sheet: FlowSheet;
  /** The attempt and how many there are; null for a sheet not submitted yet. */
  attempt: number | null; attempts: number;
  technician: string | null; testDate: string | null; verified: { by: string; at: string } | null;
}

/** The attempts of a flow test as the fields keep them, each with its sheets. */
interface FlowAttempt { number: number; technician: string; testDate: string; verified: { byId: string; by: string; at: string }; sheets: FlowSheet[]; sheetFiles?: string[] }

/**
 * The pages of the printed flow test: every attempt's sheets in order, the failed ones included, then, while it is
 * open, the sheets still to be tested as they stand.
 */
export function flowPages(fields: Record<string, unknown>, open: boolean): FlowPage[] {
  const attempts = Array.isArray(fields.attempts) ? (fields.attempts as FlowAttempt[]) : [];
  const sheets = (fields.sheets as FlowSheet[] | undefined) ?? [];
  const waiting = open ? sheets.filter((s) => s.result !== 'PASS') : [];
  const count = attempts.length + (waiting.length > 0 && attempts.length > 0 ? 1 : 0);
  const done = attempts.flatMap((a) => a.sheets.map((sheet): FlowPage => ({
    sheet, attempt: a.number, attempts: count, technician: a.technician, testDate: a.testDate, verified: { by: a.verified.by, at: a.verified.at },
  })));
  const next = waiting.map((sheet): FlowPage => ({
    sheet, attempt: attempts.length > 0 ? attempts.length + 1 : null, attempts: count,
    technician: (fields.technician as string | null) ?? null, testDate: (fields.testDate as string | null) ?? null, verified: null,
  }));
  return [...done, ...next];
}
