// A project's quality records (ADR-051, Quality Control Roadmap phase 4).
//
// The forms Afrinov fills, with the fields of its paper forms:
// - NCR (FORM-NCR-001): registered OPEN by Quality or the workshop, its
//   corrective action recorded (CORRECTED), then CLOSED by the Quality Engineer
//   once the action is effective, with the originator's satisfaction; an
//   action found not effective sends it back to OPEN. A project is completed
//   only with no NCR open.
// - Concession (FORM-AFRI-QAS-003, ADR-062): PENDING, approved on screen row
//   by row (concession-approvals.ts): Quality and Engineering by two different
//   Quality Engineers, the requester (whoever raised it), then released by the
//   Workshop Manager, which makes it APPROVED; Quality, Engineering or the
//   release may reject it with reasons (REJECTED). Printed, the form shows the
//   names, "Approved" and the dates, and "Approved in Afrinov OMS" where the
//   stamp was.
// - Technical query (FORM-AFRI-PRJ-009): OPEN, ANSWERED and CLOSED by the
//   Quality Engineer.
// - Certificate of Conformance: ISSUED by the Quality Engineer against the
//   approved plan.
// - Request for Inspection (FORM-AFRI-QAS-008, ADR-063): raised OPEN by the
//   Workshop Manager on a step of the plan in force, at least 48 hours ahead;
//   the Quality Engineer prepares the Dimensional Inspection Report from it,
//   its parts the request's items (fixed), and closing that report CLOSES the
//   request. The step's Quality and client clearances wait for it. Not in the
//   data pack.
// - Pressure test (ADR-065, ADR-084) and flow test (ADR-089): prepared by the
//   Quality Engineer from a request that ticks them, one sheet per item, run on
//   the floor from a printed blank sheet, its scan uploaded and its figures
//   entered; a failed item is retested, an NCR raised for it; once every item
//   has passed, its certificate is issued (CLOSED) and signed by hand.
// And the documents filed as they come (DOCUMENT, FILED): certificates,
// procedures, reports, photos and the client's signed copies, each in its data
// pack section. Any record may be WITHDRAWN with a reason: by whoever raised
// it while it is open, and by the Quality Engineer at any time.
//
// Files are PDF, JPEG or PNG of at most 10 MB, recognised by their first bytes,
// kept in the database. Every step of a record is a row of
// quality_record_events, only added; each change also goes to the audit log.
import { Prisma, QualityPlanStatus, type QualityRecordKind, type QualityRecordStatus } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { DocumentSectionService } from './document-sections.service.js';
import { inTx } from '../../shared/tx.js';
import { Errors } from '../../shared/errors.js';
import { stepNumber } from './quality-steps.js';
import { evidenceHoldRefusal, loadStepForSigning } from './step-evidence.js';
import { printFlowCertificate, printFlowTest, type FlowCertificateForm } from './flow-test-pdf.js';
import {
  CALIBRATED, FLOW_CHECKS, FLOW_INSTRUMENTS, FLOW_POINTS, blankFlowSheet, flowCertificateNumber, forFlowRetest, judgeFlow,
  deviationOf, flowPages, maxPressureOf, pressureDropOf, type FlowSheet,
} from './flow-test.js';
import {
  printBlankTestSheets, printCoc, printConcession, printCylinderTest, printInspectionReport, printInspectionRequest, printPressureCertificate,
  type InspectionPart, type PressureCertificateForm,
} from './forms-pdf.js';
import {
  MAX_CYCLES, NOT_APPLICABLE, TEST_TYPES, TEST_TYPE_LABEL, attemptsOf, certificateNumber, certificateOf, checksOf, cylinderPages, dropNotApplicable, forRetest, judge, testTypeOf,
  type CertifiedAs, type CylinderSignatures, type TestCertificate, type Leakage, type TestAttempt, type TestSheet, type TestType,
} from './cylinder-test.js';
import { ROW_LABEL, approvalsOf, rejectionOf, whyNot, whyNotReject, type Approvals, type ConcessionRow } from './concession-approvals.js';
import { saToday } from '../../shared/dates.js';
import { failed, resultOf, signaturesOf, type Signatures } from './inspection-readings.js';

/**
 * An applicable item of the index the pack is built from (its draft while one is being made, else the signed one),
 * not one of its fixed items: a record filed anywhere else would be left out of the pack.
 */
/** The project's index being worked on: its draft, else the signed one; null before it has one. */
const currentIndex = (projectNumber: string, tx: Prisma.TransactionClient) =>
  tx.dataPackIndex.findFirst({ where: { projectNumber, status: { in: ['DRAFT', 'SIGNED'] } }, orderBy: [{ status: 'asc' }, { revision: 'desc' }], select: { items: true } });

async function checkIndexItem(projectNumber: string, key: string, tx: Prisma.TransactionClient) {
  const index = await currentIndex(projectNumber, tx);
  const item = ((index?.items ?? []) as Array<{ key: string; fixed?: string | null; applicable?: boolean; defaultSection?: string | null }>).find((i) => i.key === key);
  if (!item || item.fixed) throw Errors.validation("That item is not on this project's data pack index");
  if (item.applicable === false) throw Errors.validation('That item of the index is marked not applicable: nothing is filed under it');
  return item;
}

/**
 * A document's section (ADR-080). With an index, a document is filed under one of its items and takes the item's
 * section, or Other; before the project has an index, it is filed in a section from the shared list.
 */
async function documentSection(projectNumber: string, input: { section?: string | null; indexItemKey?: string | null }, tx: Prisma.TransactionClient): Promise<string> {
  if (await currentIndex(projectNumber, tx)) {
    if (!input.indexItemKey) throw Errors.validation('Choose the data pack index item the document is filed under');
    const item = await checkIndexItem(projectNumber, input.indexItemKey, tx);
    return item.defaultSection ?? 'OTHER';
  }
  if (input.indexItemKey) await checkIndexItem(projectNumber, input.indexItemKey, tx);
  if (!input.section) throw Errors.validation('Choose the data pack section the document goes in');
  return (await DocumentSectionService.check(input.section, tx)).code;
}

export const QUALITY_FILE_LIMIT = 10 * 1024 * 1024;

const PREFIX: Record<QualityRecordKind, string> = { NCR: 'NCR', CONCESSION: 'CR', TECHNICAL_QUERY: 'TQ', COC: 'AFRI-COC', DOCUMENT: 'DOC', INSPECTION_REPORT: 'DIR', INSPECTION_REQUEST: 'RFI', CYLINDER_TEST: 'HCT', FLOW_TEST: 'WFT' };
const FIRST_STATUS: Record<QualityRecordKind, QualityRecordStatus> = { NCR: 'OPEN', CONCESSION: 'PENDING', TECHNICAL_QUERY: 'OPEN', COC: 'ISSUED', DOCUMENT: 'FILED', INSPECTION_REPORT: 'OPEN', INSPECTION_REQUEST: 'OPEN', CYLINDER_TEST: 'OPEN', FLOW_TEST: 'OPEN' };
/**
 * Forms printed from the system and signed on paper, whose signed copy is uploaded (ADR-054). A concession is approved
 * on screen (ADR-062). A pressure test is not one (ADR-084): it takes its handwritten sheets while open, and once issued
 * its certificate's signed scan (`certificateScans`); one closed before by its signed release keeps that scan.
 */
export const SIGNED_FORMS: QualityRecordKind[] = ['COC'];
/** The reports prepared from a request for inspection (ADR-063, ADR-065). */
export const REPORT_KINDS: QualityRecordKind[] = ['INSPECTION_REPORT', 'CYLINDER_TEST', 'FLOW_TEST'];
/** The tests run from a handwritten sheet and certified (ADR-084, ADR-089): a pressure test and a flow test. */
export const TEST_KINDS = ['CYLINDER_TEST', 'FLOW_TEST'] as const;
export type TestKind = (typeof TEST_KINDS)[number];
export const isTest = (kind: string): kind is TestKind => (TEST_KINDS as readonly string[]).includes(kind);
/** The tick on the request that asks for each test. */
const TEST_TICK: Record<TestKind, string> = { CYLINDER_TEST: 'PRESSURE_TEST', FLOW_TEST: 'FLOW_TEST' };
/**
 * The reports a request asks for (ADR-065, ADR-089): a pressure test if it ticks Pressure test, a flow test if it ticks
 * Flow test, and the dimensional inspection report for anything else it ticks. It is inspected once each is closed.
 */
export function reportsAskedFor(fields: unknown): QualityRecordKind[] {
  const types = ((fields as Record<string, unknown> | null)?.inspectionTypes as string[] | undefined) ?? [];
  const ticks = Object.values(TEST_TICK);
  return [...(types.some((t) => !ticks.includes(t)) ? ['INSPECTION_REPORT' as const] : []), ...TEST_KINDS.filter((k) => types.includes(TEST_TICK[k]))];
}
const REPORT_NAME: Partial<Record<QualityRecordKind, string>> = { INSPECTION_REPORT: 'dimensional inspection report', CYLINDER_TEST: 'pressure test', FLOW_TEST: 'flow test' };
/**
 * Forms that are their own pages in the data pack, printed or signed, not a list of fields: an inspection report
 * measured and signed on screen (ADR-064), a concession approved on screen, a pressure test's handwritten sheets and
 * certificate (ADR-084).
 */
export const FORM_PAGES: QualityRecordKind[] = [...SIGNED_FORMS, ...TEST_KINDS, 'INSPECTION_REPORT', 'CONCESSION'];
/** Kept with the project's records, never in its data pack (ADR-063). */
export const NOT_IN_PACK: QualityRecordKind[] = ['INSPECTION_REQUEST'];
/** Still waiting on someone: an open NCR or query, a pending concession, a request not yet inspected. */
export const OPEN_RECORD_STATUSES: QualityRecordStatus[] = ['OPEN', 'CORRECTED', 'PENDING', 'ANSWERED'];

/** The kinds of inspection FORM-AFRI-QAS-008 ticks. */
export const INSPECTION_TYPES = ['MATERIAL_IDENTIFICATION', 'VISUAL', 'DIMENSIONAL', 'PRESSURE_TEST', 'FLOW_TEST', 'CORROSION_PROTECTION', 'DATA_PACKAGE_REVIEW', 'FINAL_RELEASE', 'PARTIAL_RELEASE', 'OTHER'] as const;
/** The plan's check codes the form's Hold, Witness, Verify and Review boxes stand for. */
export const INSPECTION_POINTS = ['HOLD', 'WITNESS', 'VERIFY', 'REVIEW'] as const;
const POINT_OF_CHECK: Record<string, (typeof INSPECTION_POINTS)[number]> = { H: 'HOLD', W: 'WITNESS', V: 'VERIFY', R: 'REVIEW' };
/** The form's own rule: "Inspection Request 48 Hours' Notice - Required", as days ahead of today (South African). */
export const INSPECTION_NOTICE_DAYS = 2;
/** Where the inspection is done unless another address is given. */
export const WORKSHOP_ADDRESS = 'Unit 9 & 11, 546 Constantia Office Park, 16th Road, Randjespark, Midrand, 1685';
/** Items a request lists, each a part of its report; as many as a report takes. */
const MAX_REQUEST_ITEMS = 20;

/** The day N days after an ISO day. */
const daysAfter = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** A request's proposed date, at least 48 hours' notice from today. */
/** A YYYY-MM-DD date that is on the calendar: 2026-02-31 isn't. */
export function isCalendarDate(day: unknown): day is string {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const d = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day;
}

function checkNotice(day: unknown) {
  const earliest = daysAfter(saToday(), INSPECTION_NOTICE_DAYS);
  if (!isCalendarDate(day)) throw Errors.validation('Give the proposed date of the inspection, a date on the calendar');
  if (day < earliest) throw Errors.validation(`An inspection is requested with 48 hours' notice: propose ${earliest} or later`);
}

export type RecordAction = 'CORRECT' | 'CLOSE' | 'APPROVE' | 'REJECT' | 'ANSWER' | 'WITHDRAW' | 'MEASURE' | 'SUBMIT' | 'REVIEW' | 'SEND_BACK' | 'ISSUE';

export interface CreateRecordInput {
  kind: QualityRecordKind;
  title?: string | null;
  stepId?: string | null;
  section?: string | null;
  documentRevision?: string | null;
  fields?: Record<string, unknown>;
  /** The data pack index item it is filed under (ADR-053); null: by its section or kind. */
  indexItemKey?: string | null;
  /** An inspection report: the Request for Inspection it is prepared from (ADR-063). */
  inspectionRequestId?: string | null;
}

export interface ActionInput {
  action: RecordAction;
  note?: string | null;
  /** CORRECT: action, byWho, byWhen, completedOn. CLOSE: effective, satisfied. ANSWER: response. APPROVE: as. */
  data?: Record<string, unknown>;
}

function text(value: unknown, max: number, what: string): string | null {
  if (value !== undefined && value !== null && typeof value !== 'string') throw Errors.validation(`${what} must be text`);
  const t = (value as string | null | undefined)?.trim() ?? '';
  if (t.length > max) throw Errors.validation(`${what} is too long: at most ${max} characters`);
  return t.length > 0 ? t : null;
}

const pickList = (value: unknown, allowed: readonly string[], what: string): string[] => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some((v) => typeof v !== 'string' || !allowed.includes(v))) throw Errors.validation(`${what}: choose from ${allowed.join(', ')}`);
  return [...new Set(value as string[])];
};

export const NCR_SOURCES = ['QUALITY', 'DESIGN', 'MANUFACTURING', 'PROCUREMENT', 'SUPPLY', 'COST', 'TIME', 'CONSTRUCTION', 'AUDIT', 'CUSTOMER', 'SAFETY', 'HEALTH', 'ENVIRONMENT', 'OTHER'] as const;
export const CONCESSION_CHANGES = ['MATERIAL', 'DESIGN', 'SPECIFICATION', 'MANUFACTURING_PROCESS'] as const;
export const CONCESSION_AFFECTS = ['SAFETY', 'INTERCHANGEABILITY', 'STRENGTH', 'LIFE', 'MAINTENANCE', 'FUNCTION'] as const;

/** A Dimensional Inspection Report's parts and what to measure on each, checked. */
function checkedParts(value: unknown): InspectionPart[] {
  if (!Array.isArray(value) || value.length === 0) throw Errors.validation('Add at least one part to inspect');
  if (value.length > 20) throw Errors.validation('A report has at most 20 parts');
  const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  return value.map((p, i) => {
    if (!isObject(p)) throw Errors.validation(`Part ${i + 1} is not a part: give its number, name and rows`);
    const part = p;
    const partNo = text(part.partNo, 100, `Part ${i + 1}'s number`);
    if (!partNo) throw Errors.validation(`Give part ${i + 1} its part number`);
    const features = Array.isArray(part.features) ? part.features : [];
    if (features.length === 0) throw Errors.validation(`Part ${partNo} needs at least one row`);
    if (features.length > 26) throw Errors.validation(`Part ${partNo} has at most 26 features (A to Z)`);
    const ncrRef = text(part.ncrRef, 100, `The NCR reference for ${partNo}`);
    return {
      partNo, name: text(part.name, 200, `Part ${partNo}'s name`) ?? '',
      // An NCR already raised for the part stays with it (ADR-064).
      ...(ncrRef ? { ncrRef } : {}),
      features: features.map((x, n) => {
        if (!isObject(x)) throw Errors.validation(`Row ${String.fromCharCode(65 + n)} of ${partNo} is not a row of the report`);
        const f = x;
        const L = String.fromCharCode(65 + n);
        // A row may be left blank: filled in while measuring, as the paper's rows A to L were on the floor.
        const measured = text(f.measured, 50, `The reading of row ${L} of ${partNo}`);
        const judged = f.judged === 'PASS' || f.judged === 'FAIL' ? f.judged : null;
        return {
          feature: text(f.feature, 200, `Feature ${L} of ${partNo}`) ?? '', nominal: text(f.nominal, 50, 'The nominal') ?? '', tolerance: text(f.tolerance, 50, 'The tolerance') ?? '',
          instrument: text(f.instrument, 100, 'The instrument') ?? '', instrumentId: text(f.instrumentId, 50, 'The instrument ID') ?? '',
          // ADR-064: the reading entered on screen, the Quality Engineer's PASS or FAIL where the limits can't be read, and a row added while measuring.
          ...(measured ? { measured } : {}), ...(judged ? { judged } : {}), ...(f.addedOnFloor === true ? { addedOnFloor: true } : {}),
        };
      }),
    };
  });
}

export interface RequestItem { itemNo: string; description: string }

/** A request's items, each with its number (as per order) and description: the parts its report measures. */
function checkedItems(value: unknown): RequestItem[] {
  if (!Array.isArray(value) || value.length === 0) throw Errors.validation('List at least one item to inspect, with its item number and description');
  if (value.length > MAX_REQUEST_ITEMS) throw Errors.validation(`A request lists at most ${MAX_REQUEST_ITEMS} items`);
  const items = value.map((v, i) => {
    const o = (typeof v === 'object' && v !== null && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
    const itemNo = text(o.itemNo, 100, `Item ${i + 1}'s number`);
    const description = text(o.description, 200, `Item ${i + 1}'s description`);
    if (!itemNo || !description) throw Errors.validation(`Give item ${i + 1} its item number and description`);
    return { itemNo, description };
  });
  const seen = new Set<string>();
  for (const it of items) {
    if (seen.has(it.itemNo)) throw Errors.validation(`Item ${it.itemNo} is listed twice`);
    seen.add(it.itemNo);
  }
  return items;
}

/** A request's items as the parts of its report (ADR-063): the number and name fixed, what to measure as given, else rows A to L blank. */
function partsFromRequest(items: RequestItem[], given: unknown): unknown[] {
  const list = Array.isArray(given) ? given : [];
  return items.map((it, i) => {
    const p = list[i] as { features?: unknown } | undefined;
    const features = p && typeof p === 'object' && Array.isArray(p.features) && p.features.length > 0 ? p.features : Array.from({ length: 12 }, () => ({}));
    return { partNo: it.itemNo, name: it.description, features };
  });
}

/**
 * An item's sheet as entered (ADR-065, ADR-067): its serial number and description are the request's item; the test it
 * takes as picked, and only that test's sections kept; the rest as given.
 */
function checkedSheet(value: unknown, item: RequestItem): TestSheet {
  const o = (typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
  const n = item.itemNo;
  const yn = (v: unknown) => (v === true || v === false ? v : null);
  const num = (v: unknown, what: string) => text(v, 20, `${n}: ${what}`) ?? '';
  if (o.testType !== undefined && o.testType !== null && !(TEST_TYPES as unknown[]).includes(o.testType)) {
    throw Errors.validation(`${n}: the test is SINGLE_ACTING, DOUBLE_ACTING or MECHANICAL_SEAL`);
  }
  const testType = testTypeOf({ testType: o.testType as TestType | undefined, cylinderType: o.cylinderType === 'DOUBLE_ACTING' ? 'DOUBLE_ACTING' : undefined });
  const ck = (o.checks && typeof o.checks === 'object' ? o.checks : {}) as Record<string, Record<string, unknown> | undefined>;
  const checks = Object.fromEntries(checksOf(testType).map(([key]) => [key, { ok: yn(ck[key]?.ok), remarks: text(ck[key]?.remarks, 200, `${n}: a check's remarks`) ?? '' }]));
  // An item's NCR is never taken from what is given: the server raises it, and keeps it (see the pressure test's entry).
  const common = { serialNo: n, description: item.description, testType, testPressure: num(o.testPressure, 'the test pressure') };
  if (testType === 'MECHANICAL_SEAL') {
    const w = (o.waterTest && typeof o.waterTest === 'object' ? o.waterTest : {}) as Record<string, unknown>;
    return {
      ...common,
      sealType: text(o.sealType, 100, `${n}: the seal type`) ?? '',
      testMedium: text(o.testMedium, 100, `${n}: the test medium`) ?? '',
      waterTest: { testPressure: num(w.testPressure, 'the water test pressure'), holdTime: num(w.holdTime, 'the hold time'), leakage: yn(w.leakage), remarks: text(w.remarks, 200, `${n}: the water test's remarks`) ?? '' },
      checks,
    };
  }
  // ADR-084: a cylinder's leakage is Yes, No or N/A as the sheet writes it, and its pressure drop may be N/A.
  const leak = (v: unknown): Leakage => (v === 'NA' ? 'NA' : yn(v));
  const drop = (v: unknown) => (dropNotApplicable(v) ? NOT_APPLICABLE : num(v, 'the pressure drop'));
  const cyclesIn = Array.isArray(o.cycles) ? o.cycles : [];
  if (cyclesIn.length > MAX_CYCLES) throw Errors.validation(`${n}: at most ${MAX_CYCLES} stroke cycles`);
  const cycles = Array.from({ length: MAX_CYCLES }, (_, i) => {
    const c = (cyclesIn[i] && typeof cyclesIn[i] === 'object' ? cyclesIn[i] : {}) as Record<string, unknown>;
    return { extendPressure: num(c.extendPressure, `cycle ${i + 1}'s extend pressure`), strokeAchieved: num(c.strokeAchieved, `cycle ${i + 1}'s stroke`), leakage: leak(c.leakage), remarks: text(c.remarks, 200, `${n}: cycle ${i + 1}'s remarks`) ?? '' };
  });
  const st = (o.staticTest && typeof o.staticTest === 'object' ? o.staticTest : {}) as Record<string, unknown>;
  return {
    ...common,
    bore: num(o.bore, 'the bore'), rod: num(o.rod, 'the rod'), stroke: num(o.stroke, 'the stroke length'),
    operatingPressure: num(o.operatingPressure, 'the operating pressure'),
    hydraulicFluid: text(o.hydraulicFluid, 100, `${n}: the hydraulic fluid`) ?? '',
    cycles,
    staticTest: {
      testPressure: num(st.testPressure, 'the static test pressure'), holdTime: text(st.holdTime, 30, `${n}: the hold time`) ?? '',
      pressureDrop: drop(st.pressureDrop), leakage: leak(st.leakage),
      rodMovement: st.rodMovement === 'SMOOTH' || st.rodMovement === 'NOT_SMOOTH' ? st.rodMovement : null,
    },
    checks,
  };
}

/**
 * An item's flow test sheet as entered (ADR-089): its serial number and description are the request's item; the
 * datasheet's figures, instruments, readings, hold and checks as given, each a short text; the result is the server's.
 */
function checkedFlowSheet(value: unknown, item: RequestItem): FlowSheet {
  const o = (typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
  const n = item.itemNo;
  const obj = (v: unknown) => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
  const num = (v: unknown, what: string) => text(v, 20, `${n}: ${what}`) ?? '';
  const words = (v: unknown, what: string, max = 100) => text(v, max, `${n}: ${what}`) ?? '';
  const yn = (v: unknown) => (v === true || v === false ? v : null);
  const day = (v: unknown, what: string) => {
    const d = text(v, 10, `${n}: ${what}`) ?? '';
    if (d && !isCalendarDate(d)) throw Errors.validation(`${n}: ${what} is a date, YYYY-MM-DD`);
    return d;
  };
  const inst = obj(o.instruments);
  const instruments = Object.fromEntries(FLOW_INSTRUMENTS.map(([key, label]) => {
    const i = obj(inst[key]);
    const what = label.toLowerCase();
    return [key, {
      idNo: words(i.idNo, `the ${what}'s ID`), range: words(i.range, `the ${what}'s range`, 50),
      certNo: words(i.certNo, `the ${what}'s calibration certificate`),
      dueDate: CALIBRATED.includes(key) ? day(i.dueDate, `the ${what}'s calibration due date`) : (text(i.dueDate, 10, `${n}: the ${what}'s due date`) ?? ''),
    }];
  }));
  const given = Array.isArray(o.readings) ? o.readings : [];
  if (given.length > FLOW_POINTS.length) throw Errors.validation(`${n}: the sheet has ${FLOW_POINTS.length} test points`);
  const readings = FLOW_POINTS.map((p, i) => {
    const r = obj(given[i]);
    const at = `test point ${i + 1}`;
    return { inletPressure: num(r.inletPressure, `${at}'s inlet pressure`), outletPressure: num(r.outletPressure, `${at}'s outlet pressure`), measuredFlow: num(r.measuredFlow, `${at}'s measured flow`), waterTemp: num(r.waterTemp, `${at}'s water temperature`) };
  });
  const hold = obj(o.hold);
  const ck = obj(o.checks) as Record<string, Record<string, unknown> | undefined>;
  const blank = blankFlowSheet(n, item.description);
  // An item's NCR is never taken from what is given: the server raises it, and keeps it.
  return {
    serialNo: n, description: item.description,
    connectionSize: words(o.connectionSize, 'the connection size', 50),
    ratedFlow: num(o.ratedFlow, 'the rated flow'), flowTolerance: o.flowTolerance === undefined ? blank.flowTolerance : num(o.flowTolerance, 'the flow tolerance'),
    minimumFlow: num(o.minimumFlow, 'the minimum flow'),
    testingPressure: num(o.testingPressure, 'the testing pressure'), operatingPressure: num(o.operatingPressure, 'the operating pressure'),
    maxWorkingPressure: num(o.maxWorkingPressure, 'the maximum working pressure'), maxPressureDrop: num(o.maxPressureDrop, 'the maximum pressure drop'),
    ratedHeatDuty: num(o.ratedHeatDuty, 'the rated heat duty'),
    testWater: words(o.testWater, 'the test water type'), testLocation: words(o.testLocation, 'the test location', 200),
    instruments, readings,
    hold: { minutes: num(hold.minutes, 'the hold time'), start: words(hold.start, 'the start time', 20), end: words(hold.end, 'the end time', 20) },
    checks: Object.fromEntries(FLOW_CHECKS.map(([key]) => [key, { ok: yn(ck[key]?.ok), remarks: text(ck[key]?.remarks, 200, `${n}: a check's remarks`) ?? '' }])),
  };
}

/**
 * The day a test was run, as given: a day on the calendar or nothing, never any ten characters, since an instrument's
 * calibration is judged against it.
 */
function testDay(value: unknown): string | null {
  const d = text(value, 10, 'The date of the test');
  if (d && !isCalendarDate(d)) throw Errors.validation('The date of the test is a date on the calendar, YYYY-MM-DD');
  return d;
}

/** The role a request for inspection was raised in (ADR-070); one raised before was the Workshop Manager's, the only one who could. */
type RequestRole = 'WORKSHOP_MANAGER' | 'QUALITY_ENGINEER';
const REQUEST_ROLE_LABEL: Record<RequestRole, string> = { WORKSHOP_MANAGER: 'Workshop Manager', QUALITY_ENGINEER: 'Quality Engineer' };
const requestRoleOf = (f: Record<string, unknown>): RequestRole => (f.requestedAs === 'QUALITY_ENGINEER' ? 'QUALITY_ENGINEER' : 'WORKSHOP_MANAGER');

/** The form's fields as kept, and its title, checked by kind. */
function checkedFields(kind: QualityRecordKind, input: CreateRecordInput, defaults: {
  orderNumber: string | null; item: string; drawingNumber: string | null; quantity: string | null; client: string | null; actorName?: string | null;
  /** A request: whoever raises it's telephone, and the step's operation and check point, fixed when it is raised. */
  phone?: string | null; operation?: string | null; point?: string | null;
  /** A request: the role it is raised in (ADR-070), printed beside the name. */
  requestedAs?: RequestRole;
  /** A report prepared from a request: the request's items, its parts. */
  requestItems?: RequestItem[] | null;
}) {
  const f = input.fields ?? {};
  switch (kind) {
    case 'NCR': {
      const description = text(f.description, 4000, 'The description of the non-conformity');
      if (!description) throw Errors.validation('Describe the non-conformity');
      const sources = pickList(f.sources, NCR_SOURCES, 'Source of the non-conformity');
      return {
        title: text(input.title, 200, 'The title') ?? description.slice(0, 120),
        fields: {
          reportType: f.reportType === 'CUSTOMER_COMPLAINT' ? 'CUSTOMER_COMPLAINT' : 'NON_CONFORMANCE',
          sources, description,
          orderNumber: text(f.orderNumber, 100, 'The order number') ?? defaults.orderNumber,
          responsiblePerson: text(f.responsiblePerson, 200, 'The responsible person'),
          estimatedCost: text(f.estimatedCost, 50, 'The estimated cost'),
          documentReference: text(f.documentReference, 200, 'The document reference'),
        },
      };
    }
    case 'CONCESSION': {
      const deviation = text(f.deviation, 4000, 'The deviation');
      const reason = text(f.reason, 2000, 'The reason for the deviation');
      if (!deviation) throw Errors.validation('Describe the deviation submitted for approval');
      if (!reason) throw Errors.validation('Give the reason for the deviation');
      return {
        title: text(input.title, 200, 'The title') ?? deviation.slice(0, 120),
        fields: {
          changes: pickList(f.changes, CONCESSION_CHANGES, 'Kind of change'),
          affects: pickList(f.affects, CONCESSION_AFFECTS, 'What it affects'),
          deviation, reason,
          supplier: text(f.supplier, 200, 'The manufacturer or supplier') ?? 'Afrinov (Pty) Ltd',
          description: text(f.description, 300, 'The description') ?? defaults.item,
          effect: text(f.effect, 1000, 'The effect on delivery, completion and cost') ?? 'None',
          drawingNumber: text(f.drawingNumber, 100, 'The drawing number') ?? defaults.drawingNumber,
          orderNumber: text(f.orderNumber, 100, 'The order number') ?? defaults.orderNumber,
          requester: text(f.requester, 200, 'The requester'),
        },
      };
    }
    case 'TECHNICAL_QUERY': {
      const query = text(f.query, 4000, 'The query');
      const title = text(input.title, 200, 'The title of the query');
      if (!title) throw Errors.validation('Give the query a title');
      if (!query) throw Errors.validation('Describe the query');
      return {
        title,
        fields: {
          query,
          addressedTo: text(f.addressedTo, 200, 'Addressed to'),
          areaAffected: text(f.areaAffected, 500, 'The area affected'),
          documentsAffected: text(f.documentsAffected, 1000, 'The documents affected'),
          proposedSolution: text(f.proposedSolution, 4000, 'The proposed solution'),
          actionRequired: text(f.actionRequired, 1000, 'The action required'),
          responseRequestedBy: text(f.responseRequestedBy, 10, 'The date a response is needed'),
        },
      };
    }
    case 'COC': {
      // ADR-068: a certificate may be one of several on the job, each for its own scope, as Afrinov issues them.
      const remarks = text(f.remarks, 300, 'The remarks');
      const issueDate = text(f.issueDate, 10, 'The date') ?? saToday();
      if (!isCalendarDate(issueDate)) throw Errors.validation('The date is YYYY-MM-DD, a date on the calendar');
      return {
        title: `Certificate of Conformance${remarks ? `, ${remarks}` : ''}`.slice(0, 200),
        fields: {
          issueDate,
          orderNumber: text(f.orderNumber, 100, 'The order number') ?? defaults.orderNumber,
          itemDescription: text(f.itemDescription, 300, 'The item description') ?? defaults.item,
          partNumber: text(f.partNumber, 100, 'The part number'),
          deliveryAddress: text(f.deliveryAddress, 500, 'The delivery address') ?? defaults.client,
          drawingNumber: text(f.drawingNumber, 100, 'The drawing number') ?? defaults.drawingNumber,
          quantity: text(f.quantity, 50, 'The quantity') ?? defaults.quantity,
          remarks,
          statement: text(f.statement, 1000, 'The statement') ?? 'This document certifies that the item(s) submitted and mentioned above were manufactured according to the approved drawing.',
        },
      };
    }
    case 'INSPECTION_REPORT': {
      const variant = f.variant === 'EXTERNAL' ? 'EXTERNAL' : 'INTERNAL';
      const drawingNumber = text(f.drawingNumber, 100, 'The drawing number') ?? defaults.drawingNumber;
      if (!drawingNumber) throw Errors.validation('Give the drawing the sizes are checked against');
      const description = text(f.description, 300, 'The description') ?? defaults.item;
      return {
        title: `${variant === 'EXTERNAL' ? 'External' : 'Internal'} dimensional inspection, ${drawingNumber}`,
        fields: {
          variant, drawingNumber, description,
          qualityEngineer: text(f.qualityEngineer, 200, 'The Quality Engineer') ?? defaults.actorName ?? '',
          inspectionDate: text(f.inspectionDate, 10, 'The date'),
          parts: checkedParts(defaults.requestItems ? partsFromRequest(defaults.requestItems, f.parts) : f.parts),
          ...(f.disposition ? { disposition: f.disposition } : {}),
        },
      };
    }
    case 'INSPECTION_REQUEST': {
      const items = checkedItems(f.items);
      const inspectionTypes = pickList(f.inspectionTypes, INSPECTION_TYPES, 'Type of inspection');
      if (inspectionTypes.length === 0) throw Errors.validation('Tick at least one type of inspection');
      const otherType = text(f.otherType, 200, 'The other inspection');
      if (inspectionTypes.includes('OTHER') && !otherType) throw Errors.validation('Say what the other inspection is');
      const partiesPoint = f.partiesPoint === undefined || f.partiesPoint === null || f.partiesPoint === '' ? null : f.partiesPoint;
      if (partiesPoint !== null && !(INSPECTION_POINTS as readonly unknown[]).includes(partiesPoint)) throw Errors.validation(`The additional parties' point: choose from ${INSPECTION_POINTS.join(', ')}`);
      const operation = defaults.operation ?? null;
      return {
        title: text(input.title, 200, 'The title') ?? `Request for inspection${operation ? `, ${operation}` : ''}`.slice(0, 200),
        fields: {
          to: text(f.to, 200, 'To') ?? 'Quality', attention: text(f.attention, 200, 'Attention'),
          company: text(f.company, 200, 'The company') ?? 'Afrinov (Pty) Ltd',
          poNumber: text(f.poNumber, 100, 'The PO number') ?? defaults.orderNumber,
          operation, point: defaults.point ?? null,
          items, inspectionTypes, otherType: inspectionTypes.includes('OTHER') ? otherType : null,
          additionalParties: text(f.additionalParties, 500, 'The additional parties'), partiesPoint,
          inspectionRequired: text(f.inspectionRequired, 2000, 'The inspection required'),
          proposedDate: text(f.proposedDate, 10, 'The proposed date'),
          contactPerson: text(f.contactPerson, 200, 'The contact person') ?? defaults.actorName ?? null,
          contactNumber: text(f.contactNumber, 30, 'The contact number') ?? defaults.phone ?? null,
          physicalAddress: text(f.physicalAddress, 500, 'The physical address') ?? WORKSHOP_ADDRESS,
          requestedAs: defaults.requestedAs ?? 'WORKSHOP_MANAGER',
        },
      };
    }
    case 'CYLINDER_TEST': {
      // ADR-065, ADR-067: one sheet per item of the request, each with the test picked for it.
      const items = defaults.requestItems ?? [];
      const given = Array.isArray(f.sheets) ? f.sheets : [];
      return {
        title: `Pressure test, ${items.map((i) => i.itemNo).join(', ')}`.slice(0, 200),
        fields: {
          sheets: items.map((it, i) => checkedSheet(given[i], it)),
          technician: text(f.technician, 200, 'The technician'),
          testDate: testDay(f.testDate),
        },
      };
    }
    case 'FLOW_TEST': {
      // ADR-089: one sheet per item of the request, the datasheet's figures as known when it is prepared.
      const items = defaults.requestItems ?? [];
      const given = Array.isArray(f.sheets) ? f.sheets : [];
      return {
        title: `Flow test, ${items.map((i) => i.itemNo).join(', ')}`.slice(0, 200),
        fields: {
          sheets: items.map((it, i) => checkedFlowSheet(given[i], it)),
          technician: text(f.technician, 200, 'The technician'),
          testDate: testDay(f.testDate),
        },
      };
    }
    case 'DOCUMENT': {
      const title = text(input.title, 200, 'The title');
      if (!title) throw Errors.validation('Say what the document is, e.g. "Mill certificate, 65NB pipe"');
      if (!input.section) throw Errors.validation('Choose the data pack section the document goes in');
      return { title, fields: { description: text(f.description, 2000, 'The description') } };
    }
  }
}

async function rolesOf(actorId: string, db: Prisma.TransactionClient): Promise<string[]> {
  const user = await db.user.findUnique({ where: { id: actorId }, select: { roles: { select: { role: { select: { name: true } } } } } });
  return (user?.roles ?? []).map((r) => r.role.name);
}

const has = (roles: string[], ...wanted: string[]) => wanted.some((w) => roles.includes(w));

async function lockProject(projectNumber: string, tx: Prisma.TransactionClient) {
  await tx.$executeRaw`SELECT project_number FROM projects WHERE project_number = ${projectNumber} FOR UPDATE`;
  const project = await tx.project.findUnique({ where: { projectNumber }, select: { projectNumber: true, active: true, status: true, client: true } });
  if (!project) throw Errors.notFound('Project');
  return project;
}

const detail = {
  step: { select: { id: true, stageNo: true, position: true, description: true, planId: true } },
  createdBy: { select: { id: true, name: true } },
  files: { select: { id: true, fileName: true, contentType: true, size: true, uploadedAt: true, signedCopy: true, uploadedBy: { select: { id: true, name: true } } }, orderBy: { uploadedAt: 'asc' } },
  events: { include: { actor: { select: { id: true, name: true } } }, orderBy: [{ at: 'asc' }, { id: 'asc' }] },
  inspectionRequest: { select: { id: true, number: true, status: true } },
  inspectionReports: { select: { id: true, number: true, status: true, kind: true }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.QualityRecordInclude;

type RecordWithDetail = Prisma.QualityRecordGetPayload<{ include: typeof detail }>;

function shape(r: RecordWithDetail) {
  return {
    id: r.id, projectNumber: r.projectNumber, kind: r.kind, number: r.number, status: r.status, title: r.title,
    step: r.step ? { id: r.step.id, number: stepNumber(r.step), description: r.step.description } : null,
    section: r.section, documentRevision: r.documentRevision, indexItemKey: r.indexItemKey, fields: r.fields as Record<string, unknown>,
    createdBy: r.createdBy, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
    files: r.files.map((f) => ({ ...f, uploadedAt: f.uploadedAt.toISOString() })),
    events: r.events.map((e) => ({ id: e.id, action: e.action, actor: e.actor, at: e.at.toISOString(), note: e.note, data: e.data })),
    // ADR-063: a report's request, and a request's reports (a withdrawn one among them).
    inspectionRequest: r.inspectionRequest,
    inspectionReports: r.inspectionReports,
    ...(r.kind === 'INSPECTION_REQUEST' ? { reportsAsked: reportsAskedFor(r.fields) } : {}),
  };
}

export type QualityRecordView = ReturnType<typeof shape>;

async function load(id: string, db: Prisma.TransactionClient | typeof prisma = prisma) {
  const r = await db.qualityRecord.findUnique({ where: { id }, include: detail });
  if (!r) throw Errors.notFound('Quality record');
  return r;
}

async function event(tx: Prisma.TransactionClient, recordId: string, actorId: string, action: string, note: string | null, data?: Record<string, unknown>) {
  await tx.qualityRecordEvent.create({ data: { recordId, actorId, action, note, ...(data ? { data: data as Prisma.InputJsonValue } : {}) } });
  await tx.auditLogEntry.create({ data: { actorId, action, entityType: 'QualityRecord', entityId: recordId, after: { note, ...(data ?? {}) } as Prisma.InputJsonValue } });
}

/** The next number of a kind in a project, under the project's lock. */
async function nextNumber(projectNumber: string, kind: QualityRecordKind, tx: Prisma.TransactionClient): Promise<string> {
  const job = projectNumber.replace(/^AFRI-/i, '');
  const count = await tx.qualityRecord.count({ where: { projectNumber, kind } });
  if (kind === 'COC') return count === 0 ? `AFRI-COC-${job}` : `AFRI-COC-${job}-${count + 1}`;
  // The paper report's folder: 06 Project Operations, 05 Quality, 07 Visual and dimensional reports.
  if (kind === 'INSPECTION_REPORT') return `AFRI-02A-${job}-06-05-07-${String(count + 1).padStart(2, '0')}`;
  return `${PREFIX[kind]}-${job}-${String(count + 1).padStart(3, '0')}`;
}

/** ADR-063: a report closed, its request is inspected; the step's Quality and client clearances may then be signed. */
async function closeRequestOf(tx: Prisma.TransactionClient, r: { number: string; inspectionRequestId: string | null }, actorId: string) {
  if (!r.inspectionRequestId) return;
  // ADR-065: a request asking for a dimensional report and a cylinder test is inspected once both are closed.
  const q = await tx.qualityRecord.findUniqueOrThrow({ where: { id: r.inspectionRequestId }, select: { fields: true } });
  const closed = await tx.qualityRecord.findMany({ where: { inspectionRequestId: r.inspectionRequestId, status: 'CLOSED' }, select: { kind: true } });
  if (!reportsAskedFor(q.fields).every((k) => closed.some((c) => c.kind === k))) {
    await event(tx, r.inspectionRequestId, actorId, 'REPORT_CLOSED', null, { report: r.number });
    return;
  }
  await tx.qualityRecord.update({ where: { id: r.inspectionRequestId }, data: { status: 'CLOSED' } });
  await event(tx, r.inspectionRequestId, actorId, 'INSPECTED', null, { report: r.number });
}

/** An NCR raised for a report's failed part or cylinder (ADR-064, ADR-065): sources Quality, the report its document reference. */
async function raiseNcr(tx: Prisma.TransactionClient, r: { id: string; number: string; projectNumber: string; stepId: string | null }, actorId: string, title: string, description: string, part: string) {
  const plan = await tx.qualityPlan.findFirst({ where: { projectNumber: r.projectNumber, status: QualityPlanStatus.APPROVED }, select: { clientOrderNumber: true } });
  const ncr = await tx.qualityRecord.create({
    data: {
      projectNumber: r.projectNumber, kind: 'NCR', number: await nextNumber(r.projectNumber, 'NCR', tx), status: 'OPEN',
      title: title.slice(0, 200), stepId: r.stepId, createdById: actorId,
      fields: { reportType: 'NON_CONFORMANCE', sources: ['QUALITY'], description: description.slice(0, 4000), orderNumber: plan?.clientOrderNumber ?? null, responsiblePerson: null, estimatedCost: null, documentReference: r.number } as Prisma.InputJsonValue,
    },
  });
  await event(tx, ncr.id, actorId, 'RAISE', null, { number: ncr.number, from: r.number });
  await event(tx, r.id, actorId, 'NCR_RAISED', null, { ncr: ncr.number, part });
  return ncr.number;
}

/** A sheet of either test, as the shared steps read it: the item, and once submitted its result and NCR. */
interface AnySheet { serialNo: string; description: string; result?: 'PASS' | 'FAIL'; failures?: string[]; ncrRef?: string | null; attempt?: number }

/** What differs between the pressure test and the flow test; how each is entered, retested and certified is shared. */
interface TestSpec {
  /** As a sentence names it: "pressure test". */
  name: string;
  sheetFrom: (value: unknown, item: RequestItem) => AnySheet;
  judge: (sheet: AnySheet, testDate: string) => { missing: string[]; failures: string[] };
  forRetest: (sheet: AnySheet) => AnySheet;
  /** What an item failed, as its NCR says: "double acting cylinder test". */
  testOf: (sheet: AnySheet) => string;
  certificateNumber: (projectNumber: string, n: number) => string;
}

const TEST_SPECS: Record<TestKind, TestSpec> = {
  CYLINDER_TEST: {
    name: 'pressure test',
    sheetFrom: checkedSheet,
    judge: (s) => judge(s as TestSheet),
    forRetest: (s) => forRetest(s as TestSheet),
    testOf: (s) => TEST_TYPE_LABEL[testTypeOf(s as TestSheet)].toLowerCase(),
    certificateNumber,
  },
  FLOW_TEST: {
    name: 'flow test',
    sheetFrom: checkedFlowSheet,
    judge: (s, testDate) => judgeFlow(s as FlowSheet, testDate),
    forRetest: (s) => forFlowRetest(s as FlowSheet),
    testOf: () => 'flow test',
    certificateNumber: flowCertificateNumber,
  },
};

/**
 * Enters, submits or sends back a pressure test (ADR-065, ADR-067) or a flow test (ADR-089), or issues its certificate
 * (ADR-084). Each submission is an attempt (ADR-072): one with a failed item stays open for that item's retest, the
 * items that passed keeping their result; one where everything has passed waits for its certificate.
 */
async function testAction(tx: Prisma.TransactionClient, r: ReportRow & { kind: TestKind }, input: ActionInput, actorId: string, roles: string[]) {
  const spec = TEST_SPECS[r.kind];
  const fields = r.fields as Record<string, unknown>;
  const note = text(input.note, 2000, 'The note');
  const d = input.data ?? {};
  // ADR-084: the certificate is the Quality Engineer's to issue, the Workshop Manager standing in; the rest is Quality's alone.
  if (input.action !== 'ISSUE' && !has(roles, 'QUALITY_ENGINEER')) throw Errors.forbidden(`A ${spec.name} is entered and submitted by the Quality Engineer.`);
  const refuse = (what: string) => { throw Errors.invalidState(`${r.number} is ${r.status === 'PENDING' ? 'submitted' : r.status.toLowerCase()}: it can't be ${what}.`, { status: r.status }); };
  const items = async () => {
    const q = await tx.qualityRecord.findUniqueOrThrow({ where: { id: r.inspectionRequestId! }, select: { fields: true } });
    return ((q.fields as Record<string, unknown>).items as RequestItem[] | undefined) ?? [];
  };
  const kept = (fields.sheets as AnySheet[] | undefined) ?? [];
  /** The sheets as given, or as kept, an item passed in an earlier attempt kept as it passed (ADR-072); the technician and date as given, or as kept. */
  const entered = async () => {
    const its = await items();
    const sheets = d.sheets === undefined ? kept : (() => {
      if (!Array.isArray(d.sheets) || d.sheets.length !== its.length) throw Errors.validation('Give the sheet of every item of the test');
      return d.sheets;
    })();
    return {
      // An item's NCR is the one the server raised for it, never one given.
      sheets: its.map((it, i) => {
        if (kept[i]?.result === 'PASS') return kept[i]!;
        const sheet = spec.sheetFrom(sheets[i], it);
        return kept[i]?.ncrRef ? { ...sheet, ncrRef: kept[i]!.ncrRef } : sheet;
      }),
      technician: d.technician === undefined ? (fields.technician as string | null) : text(d.technician, 200, 'The technician'),
      testDate: d.testDate === undefined ? (fields.testDate as string | null) : testDay(d.testDate),
    };
  };
  const save = async (data: Prisma.QualityRecordUpdateInput, action: string) => {
    await tx.qualityRecord.update({ where: { id: r.id }, data });
    await event(tx, r.id, actorId, action, note);
  };
  switch (input.action) {
    case 'MEASURE': {
      if (r.status !== 'OPEN') refuse('changed');
      await save({ fields: { ...fields, ...(await entered()) } as unknown as Prisma.InputJsonValue }, 'MEASURE');
      return;
    }
    case 'SUBMIT': {
      if (r.status !== 'OPEN') refuse('submitted');
      const e = await entered();
      if (!e.technician) throw Errors.validation('Give the name of the technician who did the test');
      // ADR-072: an attempt tests the items not passed yet.
      const attempts = attemptsOf(fields) as unknown as Array<TestAttempt & { sheets: AnySheet[] }>;
      const number = attempts.length + 1;
      // ADR-084: entered from the handwritten sheet of this attempt, uploaded first; it goes with the attempt.
      const withAttempts = new Set(attempts.flatMap((a) => a.sheetFiles ?? []));
      const handwritten = (await tx.qualityFile.findMany({ where: { recordId: r.id, signedCopy: true }, select: { id: true }, orderBy: [{ uploadedAt: 'asc' }, { id: 'asc' }] }))
        .map((x) => x.id).filter((x) => !withAttempts.has(x));
      if (handwritten.length === 0) throw Errors.invalidState(`Upload the handwritten sheet of attempt ${number} first: its figures are entered from it.`);
      const testDate = e.testDate ?? saToday();
      const judged = e.sheets.map((sh) => ({ sh, ...(sh.result === 'PASS' ? { missing: [], failures: [] } : spec.judge(sh, testDate)), tested: sh.result !== 'PASS' }));
      const missing = judged.flatMap((j) => j.missing);
      if (missing.length > 0) throw Errors.validation(`Still to fill in: ${missing.slice(0, 4).join('; ')}${missing.length > 4 ? `; and ${missing.length - 4} more` : ''}`);
      const sheets: AnySheet[] = [];
      for (const j of judged) {
        if (!j.tested) { sheets.push(j.sh); continue; }
        const failed = j.failures.length > 0;
        let ncrRef = j.sh.ncrRef ?? null;
        const test = spec.testOf(j.sh);
        if (failed && !ncrRef) {
          ncrRef = await raiseNcr(tx, r, actorId, `${j.sh.serialNo} failed its ${test}`, `${j.sh.serialNo} ${j.sh.description} failed its ${test} on ${r.number}: ${j.failures.join('; ')}`, j.sh.serialNo);
        } else if (failed && ncrRef) {
          // A retest failed again: it goes on the item's NCR, not a new one.
          const ncr = await tx.qualityRecord.findFirst({ where: { projectNumber: r.projectNumber, kind: 'NCR', number: ncrRef }, select: { id: true } });
          if (ncr) await event(tx, ncr.id, actorId, 'RETEST_FAILED', `${j.sh.serialNo} failed its ${test} again, attempt ${number} on ${testDate}: ${j.failures.join('; ')}`.slice(0, 2000), { from: r.number, attempt: number });
        }
        sheets.push({ ...j.sh, result: failed ? 'FAIL' : 'PASS', failures: j.failures, attempt: number, ...(ncrRef ? { ncrRef } : {}) });
      }
      const actor = await tx.user.findUniqueOrThrow({ where: { id: actorId }, select: { name: true } });
      const verified = { byId: actorId, by: actor.name, at: new Date().toISOString() };
      const attempt = { number, technician: e.technician, testDate, verified, sheets: sheets.filter((_, i) => judged[i]!.tested), sheetFiles: handwritten };
      const all = [...attempts, attempt];
      if (attempt.sheets.some((x) => x.result === 'FAIL')) {
        // Open for the retest of what failed; what passed keeps its result. Nothing is released yet.
        const rest: Record<string, unknown> = { ...fields, attempts: all, sheets: sheets.map((x) => (x.result === 'FAIL' ? spec.forRetest(x) : x)), technician: e.technician, testDate: null };
        delete rest.signatures;
        delete rest.result;
        await save({ fields: rest as unknown as Prisma.InputJsonValue }, 'SUBMIT');
        return;
      }
      const signatures: CylinderSignatures = { technician: { name: e.technician, on: testDate }, verified };
      await save({ status: 'PENDING', fields: { ...fields, attempts: all, sheets, technician: e.technician, testDate, signatures, result: 'PASS' } as unknown as Prisma.InputJsonValue }, 'SUBMIT');
      return;
    }
    case 'SEND_BACK': {
      if (r.status !== 'PENDING') refuse('sent back');
      if (!note) throw Errors.validation('Say what is to be tested again or corrected');
      // Back to be entered again: the last attempt is undone, its figures and NCRs kept, its results and verification
      // gone; items passed in an earlier attempt keep their result (ADR-072).
      const attempts = attemptsOf(fields);
      const last = attempts.at(-1)?.number ?? 1;
      const sheets = kept.map((x) => {
        if (x.result === 'PASS' && (x.attempt ?? last) < last) return x;
        const again = { ...x }; delete again.result; delete again.failures; delete again.attempt; return again;
      });
      const rest: Record<string, unknown> = { ...fields, sheets, attempts: attempts.slice(0, -1) };
      delete rest.signatures;
      delete rest.result;
      await save({ status: 'OPEN', fields: rest as unknown as Prisma.InputJsonValue }, 'SEND_BACK');
      return;
    }
    case 'ISSUE': {
      // ADR-084, ADR-089: the test's certificate, once every item has passed: numbered and the test closed here, then
      // printed and signed by hand, its signed scan uploaded for the data pack.
      if (r.status === 'OPEN') throw Errors.invalidState(`Submit ${r.number}'s results first: the certificate is issued once every item has passed.`, { status: r.status });
      if (r.status !== 'PENDING') refuse('certified');
      const as: CertifiedAs | null = has(roles, 'QUALITY_ENGINEER') ? 'QUALITY_ENGINEER' : has(roles, 'WORKSHOP_MANAGER') ? 'WORKSHOP_MANAGER' : null;
      if (!as) throw Errors.forbidden('The certificate is issued by the Quality Engineer, or the Workshop Manager standing in for Quality.');
      // A test submitted before ADR-084 has no handwritten sheet on its last attempt: it is entered again with one.
      if (!attemptsOf(fields).at(-1)?.sheetFiles?.length) throw Errors.invalidState(`${r.number}'s last attempt has no handwritten sheet: send it back, upload the sheet and submit it again.`);
      // Numbered in the project from 001 for each kind of test, a withdrawn test's number never given again; the project's row is held.
      const tests = await tx.qualityRecord.findMany({ where: { projectNumber: r.projectNumber, kind: r.kind }, select: { fields: true } });
      const number = spec.certificateNumber(r.projectNumber, tests.filter((x) => certificateOf(x.fields as Record<string, unknown>)).length + 1);
      const actor = await tx.user.findUniqueOrThrow({ where: { id: actorId }, select: { name: true } });
      // What the certificate prints of the job, as the plan in force has it now: kept, so a revision can't change it.
      const plan = await tx.qualityPlan.findFirst({ where: { projectNumber: r.projectNumber, status: QualityPlanStatus.APPROVED }, select: { clientOrderNumber: true, item: true, drawingNumber: true } });
      const certificate: TestCertificate = {
        number, issuedAt: new Date().toISOString(), byId: actorId, by: actor.name, as,
        orderNumber: plan?.clientOrderNumber ?? null, item: plan?.item ?? null, drawingNumber: plan?.drawingNumber ?? null,
      };
      await tx.qualityRecord.update({ where: { id: r.id }, data: { status: 'CLOSED', fields: { ...fields, certificate, closedOn: saToday() } as unknown as Prisma.InputJsonValue } });
      await event(tx, r.id, actorId, 'ISSUE', note, { certificate: number, as });
      // The test closed, its request is inspected once every report it asks for is closed (ADR-063).
      await closeRequestOf(tx, r, actorId);
      return;
    }
  }
}

/**
 * What a pressure test's certificate prints (ADR-084), or null before it is issued: each item with its test, test
 * pressure, the date and attempt it passed in, and the job's order, item and drawing as kept when it was issued.
 */
export async function pressureCertificateOf(id: string, db: Prisma.TransactionClient | typeof prisma = prisma): Promise<PressureCertificateForm | null> {
  const r = await db.qualityRecord.findUnique({
    where: { id },
    select: { kind: true, number: true, projectNumber: true, fields: true, inspectionRequest: { select: { number: true } }, project: { select: { name: true, client: true } } },
  });
  if (!r || r.kind !== 'CYLINDER_TEST') return null;
  const f = r.fields as Record<string, unknown>;
  const certificate = certificateOf(f);
  if (!certificate) return null;
  // Kept when issued; a certificate from before they were kept reads the plan in force.
  const kept = 'item' in certificate;
  const plan = kept ? null : await db.qualityPlan.findFirst({ where: { projectNumber: r.projectNumber, status: QualityPlanStatus.APPROVED }, select: { clientOrderNumber: true, item: true, drawingNumber: true } });
  const attempts = attemptsOf(f);
  const items = ((f.sheets as TestSheet[] | undefined) ?? []).map((sheet) => {
    const a = attempts.find((x) => x.number === sheet.attempt) ?? attempts.at(-1);
    return { serialNo: sheet.serialNo, description: sheet.description, testType: testTypeOf(sheet), testPressure: sheet.testPressure ?? '', testDate: a?.testDate ?? null, attempt: a?.number ?? null };
  });
  return {
    certificateNumber: certificate.number, issuedAt: certificate.issuedAt,
    testNumber: r.number, requestNumber: r.inspectionRequest?.number ?? null,
    project: { number: r.projectNumber, name: r.project.name, client: r.project.client },
    orderNumber: kept ? certificate.orderNumber ?? null : plan?.clientOrderNumber ?? null,
    item: kept ? certificate.item ?? null : plan?.item ?? null,
    drawingNumber: kept ? certificate.drawingNumber ?? null : plan?.drawingNumber ?? null,
    items, attempts: attempts.length,
  };
}

/**
 * What a flow test's certificate prints (ADR-089), or null before it is issued: each item with what its datasheet
 * specifies and what was measured at rated flow, the date and attempt it passed in, and the job as kept when issued.
 */
export async function flowCertificateOf(id: string, db: Prisma.TransactionClient | typeof prisma = prisma): Promise<FlowCertificateForm | null> {
  const r = await db.qualityRecord.findUnique({
    where: { id },
    select: { kind: true, number: true, projectNumber: true, fields: true, inspectionRequest: { select: { number: true } }, project: { select: { name: true, client: true } } },
  });
  if (!r || r.kind !== 'FLOW_TEST') return null;
  const f = r.fields as Record<string, unknown>;
  const certificate = certificateOf(f);
  if (!certificate) return null;
  const attempts = attemptsOf(f);
  const num = (n: number | null) => (n === null ? null : Math.round(n * 100) / 100);
  const items = ((f.sheets as FlowSheet[] | undefined) ?? []).map((sheet) => {
    const a = attempts.find((x) => x.number === sheet.attempt) ?? attempts.at(-1);
    return {
      serialNo: sheet.serialNo, description: sheet.description,
      ratedFlow: sheet.ratedFlow, flowTolerance: sheet.flowTolerance, measuredFlow: sheet.readings[2]?.measuredFlow ?? '',
      deviation: num(deviationOf(sheet, 2)), pressureDrop: num(pressureDropOf(sheet, 2)), maxPressureDrop: sheet.maxPressureDrop,
      maxPressure: num(maxPressureOf(sheet)), maxWorkingPressure: sheet.maxWorkingPressure, testWater: sheet.testWater,
      testDate: a?.testDate ?? null, attempt: a?.number ?? null,
    };
  });
  return {
    certificateNumber: certificate.number, issuedAt: certificate.issuedAt,
    testNumber: r.number, requestNumber: r.inspectionRequest?.number ?? null,
    project: { number: r.projectNumber, name: r.project.name, client: r.project.client },
    orderNumber: certificate.orderNumber ?? null, item: certificate.item ?? null, drawingNumber: certificate.drawingNumber ?? null,
    items, attempts: attempts.length,
  };
}

type ReportRow = { id: string; number: string; status: QualityRecordStatus; projectNumber: string; stepId: string | null; inspectionRequestId: string | null; fields: Prisma.JsonValue };

/**
 * A report's readings as given (ADR-064): the prepared parts, their number and name kept, each row's text, reading and
 * PASS or FAIL as entered; rows past the prepared ones are rows added while measuring.
 */
function readingsFrom(r: ReportRow, given: unknown): InspectionPart[] {
  const parts = ((r.fields as Record<string, unknown>).parts as InspectionPart[] | undefined) ?? [];
  if (given === undefined) return parts;
  if (!Array.isArray(given) || given.length !== parts.length) throw Errors.validation('Give the readings of every part of the report');
  return checkedParts(parts.map((p, i) => {
    const g = given[i] as { features?: unknown } | null;
    const rows = g && Array.isArray(g.features) ? (g.features as Array<Record<string, unknown>>) : null;
    if (!rows) throw Errors.validation(`Give the rows of ${p.partNo}`);
    return {
      partNo: p.partNo, name: p.name, ncrRef: p.ncrRef ?? null,
      features: rows.map((x, n) => {
        const prepared = p.features[n];
        const addedOnFloor = n >= p.features.length || prepared?.addedOnFloor === true;
        // A prepared row with its feature named is fixed, as the screen shows it: only its reading and judgement change.
        if (prepared && !addedOnFloor && prepared.feature) {
          return { ...x, feature: prepared.feature, nominal: prepared.nominal, tolerance: prepared.tolerance, instrument: prepared.instrument, instrumentId: prepared.instrumentId, addedOnFloor };
        }
        return { ...x, addedOnFloor };
      }),
    };
  }));
}

/** Measures, submits, reviews, approves or sends back an inspection report (ADR-064). */
async function reportAction(tx: Prisma.TransactionClient, r: ReportRow, input: ActionInput, actorId: string, roles: string[]) {
  const fields = r.fields as Record<string, unknown>;
  const qe = has(roles, 'QUALITY_ENGINEER');
  const internal = fields.variant !== 'EXTERNAL';
  const note = text(input.note, 2000, 'The note');
  const d = input.data ?? {};
  const actor = await tx.user.findUniqueOrThrow({ where: { id: actorId }, select: { name: true } });
  const at = new Date().toISOString();
  const signatures: Signatures = signaturesOf(fields);
  const refuse = (what: string) => { throw Errors.invalidState(`${r.number} is ${r.status === 'PENDING' ? 'submitted' : r.status.toLowerCase()}: it can't be ${what}.`, { status: r.status }); };
  const save = async (data: Prisma.QualityRecordUpdateInput, action: string, extra?: Record<string, unknown>) => {
    await tx.qualityRecord.update({ where: { id: r.id }, data });
    await event(tx, r.id, actorId, action, note, extra);
  };

  switch (input.action) {
    case 'MEASURE': {
      if (r.status !== 'OPEN') refuse('measured');
      if (!qe) throw Errors.forbidden('The readings are entered by the Quality Engineer.');
      await save({ fields: { ...fields, parts: readingsFrom(r, d.parts) } as unknown as Prisma.InputJsonValue }, 'MEASURE');
      return;
    }
    case 'SUBMIT': {
      if (r.status !== 'OPEN') refuse('submitted');
      if (!qe) throw Errors.forbidden('A report is submitted by the Quality Engineer who measured it.');
      // Rows left blank are dropped; every row kept has its feature and reading, and a result.
      const parts = readingsFrom(r, d.parts).map((p) => {
        const rows = p.features.filter((f) => f.feature || f.measured);
        if (rows.length === 0) throw Errors.validation(`${p.partNo} has no rows measured`);
        const features = rows.map((f, n) => {
          const L = String.fromCharCode(65 + n);
          if (!f.feature) throw Errors.validation(`Say what row ${L} of ${p.partNo} measures`);
          if (!f.measured) throw Errors.validation(`Enter the reading of row ${L} of ${p.partNo}, ${f.feature}`);
          const result = resultOf(f);
          if (!result) throw Errors.validation(`Row ${L} of ${p.partNo}, ${f.feature}: its tolerance can't be read, so say whether it passes or fails`);
          return { ...f, result };
        });
        return { ...p, features, disposition: features.some((f) => failed(f.result)) ? 'REJECTED' as const : 'ACCEPTED' as const };
      });
      // A rejected part raises its NCR, with the readings out of tolerance (unless one is raised for it already).
      const plan = await tx.qualityPlan.findFirst({ where: { projectNumber: r.projectNumber, status: QualityPlanStatus.APPROVED }, select: { clientOrderNumber: true } });
      for (const p of parts) {
        if (p.disposition !== 'REJECTED' || p.ncrRef) continue;
        const out = p.features.map((f, n) => ({ f, L: String.fromCharCode(65 + n) })).filter(({ f }) => failed(f.result ?? null));
        const description = `${p.partNo} ${p.name} rejected on ${r.number}: ${out.map(({ f, L }) => `row ${L} ${f.feature}, measured ${f.measured} against ${f.nominal}${f.tolerance ? ` ${f.tolerance}` : ''}${f.result === 'FAIL' ? ' (failed)' : ''}`).join('; ')}`.slice(0, 4000);
        const ncr = await tx.qualityRecord.create({
          data: {
            projectNumber: r.projectNumber, kind: 'NCR', number: await nextNumber(r.projectNumber, 'NCR', tx), status: 'OPEN',
            title: `${p.partNo} out of tolerance`.slice(0, 200), stepId: r.stepId, createdById: actorId,
            fields: { reportType: 'NON_CONFORMANCE', sources: ['QUALITY'], description, orderNumber: plan?.clientOrderNumber ?? null, responsiblePerson: null, estimatedCost: null, documentReference: r.number } as Prisma.InputJsonValue,
          },
        });
        await event(tx, ncr.id, actorId, 'RAISE', null, { number: ncr.number, from: r.number });
        await event(tx, r.id, actorId, 'NCR_RAISED', null, { ncr: ncr.number, part: p.partNo });
        p.ncrRef = ncr.number;
      }
      const rejected = parts.some((p) => p.disposition === 'REJECTED');
      const signed: Signatures = { CREATED: { byId: actorId, by: actor.name, at } };
      const decided = { ...fields, parts, disposition: rejected ? 'REJECTED' : 'ACCEPTED', qualityEngineer: actor.name, inspectionDate: (fields.inspectionDate as string | null) ?? saToday(), signatures: signed };
      // An external sheet carries the Quality Engineer's signature only: submitted, it is done.
      await save({ status: internal ? 'PENDING' : 'CLOSED', fields: { ...decided, ...(internal ? {} : { closedOn: saToday() }) } as unknown as Prisma.InputJsonValue }, 'SUBMIT');
      if (!internal) await closeRequestOf(tx, r, actorId);
      return;
    }
    case 'REVIEW': {
      if (!internal) throw Errors.validation('An external report has the Quality Engineer\'s signature only: it is done once submitted');
      if (r.status !== 'PENDING' || signatures.REVIEWED) refuse('reviewed');
      if (!qe) throw Errors.forbidden('A report is reviewed by a Quality Engineer.');
      await save({ fields: { ...fields, signatures: { ...signatures, REVIEWED: { byId: actorId, by: actor.name, at } } } as unknown as Prisma.InputJsonValue }, 'REVIEW');
      return;
    }
    case 'APPROVE': {
      if (!internal) throw Errors.validation('An external report has the Quality Engineer\'s signature only: it is done once submitted');
      if (r.status !== 'PENDING') refuse('approved');
      if (!has(roles, 'WORKSHOP_MANAGER')) throw Errors.forbidden('A report is approved by the Workshop Manager.');
      if (!signatures.REVIEWED) throw Errors.invalidState(`${r.number} is approved once a Quality Engineer has reviewed it.`);
      await save({ status: 'CLOSED', fields: { ...fields, closedOn: saToday(), signatures: { ...signatures, APPROVED: { byId: actorId, by: actor.name, at } } } as unknown as Prisma.InputJsonValue }, 'APPROVE');
      await closeRequestOf(tx, r, actorId);
      return;
    }
    case 'SEND_BACK': {
      if (r.status !== 'PENDING') refuse('sent back');
      if (signatures.REVIEWED ? !has(roles, 'WORKSHOP_MANAGER') : !qe && !has(roles, 'WORKSHOP_MANAGER')) {
        throw Errors.forbidden('A report is sent back by a Quality Engineer or the Workshop Manager before it is reviewed, and by the Workshop Manager after.');
      }
      if (!note) throw Errors.validation('Say what is to be measured again or corrected');
      // Back to be measured again: the readings stay, the signatures and dispositions go; NCRs raised stay with their parts.
      const parts = ((fields.parts as InspectionPart[] | undefined) ?? []).map((p) => { const kept = { ...p }; delete kept.disposition; return kept; });
      const rest: Record<string, unknown> = { ...fields, parts };
      delete rest.signatures;
      delete rest.disposition;
      await save({ status: 'OPEN', fields: rest as unknown as Prisma.InputJsonValue }, 'SEND_BACK');
      return;
    }
  }
}

/** The type of a file from its first bytes: PDF, JPEG or PNG, or null. */
export function sniffType(data: Buffer): 'application/pdf' | 'image/jpeg' | 'image/png' | null {
  if (data.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  return null;
}

export const QualityRecordService = {
  async list(projectNumber: string, filter: { kind?: QualityRecordKind } = {}) {
    const project = await prisma.project.findUnique({ where: { projectNumber }, select: { projectNumber: true } });
    if (!project) throw Errors.notFound('Project');
    const rows = await prisma.qualityRecord.findMany({
      where: { projectNumber, ...(filter.kind ? { kind: filter.kind } : {}) },
      include: { step: { select: { stageNo: true, position: true, description: true } }, _count: { select: { files: true } }, inspectionReports: { where: { status: { not: 'WITHDRAWN' } }, select: { kind: true } } },
      orderBy: [{ createdAt: 'asc' }, { number: 'asc' }],
    });
    return rows.map((r) => ({
      id: r.id, kind: r.kind, number: r.number, status: r.status, title: r.title, section: r.section, documentRevision: r.documentRevision, indexItemKey: r.indexItemKey,
      step: r.step ? { number: stepNumber(r.step), description: r.step.description } : null, stepId: r.stepId,
      files: r._count.files, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
      // A request: the reports it asks for, those prepared (not withdrawn), and whether all are (ADR-065).
      ...(r.kind === 'INSPECTION_REQUEST' ? (() => {
        const asked = reportsAskedFor(r.fields);
        const prepared = r.inspectionReports.map((x) => x.kind);
        return { reportsAsked: asked, reportsPrepared: prepared, reportPrepared: asked.every((k) => prepared.includes(k)) };
      })() : {}),
    }));
  },

  async getById(id: string) {
    return shape(await load(id));
  },

  async projectOf(id: string) {
    const r = await prisma.qualityRecord.findUnique({ where: { id }, select: { projectNumber: true } });
    if (!r) throw Errors.notFound('Quality record');
    return r.projectNumber;
  },

  /**
   * Raises a record. NCRs, queries, documents and Requests for Inspection (ADR-063, ADR-070) by Quality or the workshop;
   * a concession request (ADR-069), a COC, and an inspection report prepared from a request, by the Quality Engineer.
   * @throws {ApiError} FORBIDDEN; NOT_FOUND; INVALID_STATE for a closed project, a COC or request without an approved
   * plan, or a request already inspected or with its report prepared.
   */
  async create(projectNumber: string, input: CreateRecordInput, actorId: string, within?: Prisma.TransactionClient) {
    return inTx(within, async (tx) => {
      const roles = await rolesOf(actorId, tx);
      const byQe = input.kind === 'COC' || input.kind === 'INSPECTION_REPORT' || isTest(input.kind) || input.kind === 'CONCESSION';
      if (byQe ? !has(roles, 'QUALITY_ENGINEER') : !has(roles, 'QUALITY_ENGINEER', 'WORKSHOP_MANAGER')) {
        throw Errors.forbidden(input.kind === 'COC' ? 'A Certificate of Conformance is issued by the Quality Engineer.'
          : input.kind === 'CONCESSION' ? 'A concession request is raised by the Quality Engineer.'
          : input.kind === 'INSPECTION_REPORT' || isTest(input.kind) ? `A ${REPORT_NAME[input.kind]} is prepared by the Quality Engineer, from a request for inspection.`
            : 'Quality records are raised by the Quality Engineer or the Workshop Manager.');
      }
      const project = await lockProject(projectNumber, tx);
      if (!project.active) throw Errors.invalidState(`Project ${projectNumber} is ${project.status.toLowerCase()}: no more records are raised for it.`);
      const plan = await tx.qualityPlan.findFirst({ where: { projectNumber, status: QualityPlanStatus.APPROVED }, include: { steps: true } })
        ?? await tx.qualityPlan.findFirst({ where: { projectNumber, status: QualityPlanStatus.DRAFT }, include: { steps: true } });
      let step: { id: string; stageNo: number; position: number; description: string } | null = null;
      if (input.stepId) {
        step = plan?.steps.find((s) => s.id === input.stepId) ?? null;
        if (!step) throw Errors.validation('That step is not on this project\x27s plan');
      }
      if (input.kind === 'COC') {
        if (!plan || plan.status !== QualityPlanStatus.APPROVED) throw Errors.invalidState('A Certificate of Conformance is issued against an approved quality plan.');
      }
      // ADR-063: a request is of a step of the plan in force, whose operation and Quality check point it prints.
      let operation: string | null = null;
      let point: string | null = null;
      if (input.kind === 'INSPECTION_REQUEST') {
        if (!plan || plan.status !== QualityPlanStatus.APPROVED) throw Errors.invalidState('An inspection is requested on a step of the approved quality plan.');
        if (!step) throw Errors.validation('Choose the step of the plan to be inspected');
        if (input.indexItemKey) throw Errors.validation('A request for inspection is not filed in the data pack');
        checkNotice(input.fields?.proposedDate);
        operation = `${stepNumber(step)} ${step.description}`;
        point = POINT_OF_CHECK[(plan.steps.find((s) => s.id === step!.id)?.qualityCheck ?? '').toUpperCase()] ?? null;
      }
      // ADR-063: a report is prepared from an open request of this project, one at a time; its parts are the request's items.
      let request: { id: string; stepId: string | null; items: RequestItem[] } | null = null;
      if (REPORT_KINDS.includes(input.kind)) {
        if (!input.inspectionRequestId) throw Errors.validation('Prepare the report from a request for inspection');
        const q = await tx.qualityRecord.findUnique({ where: { id: input.inspectionRequestId }, select: { id: true, number: true, projectNumber: true, kind: true, status: true, stepId: true, fields: true } });
        if (!q || q.projectNumber !== projectNumber || q.kind !== 'INSPECTION_REQUEST') throw Errors.validation('That is not a request for inspection on this project');
        if (q.status !== 'OPEN') throw Errors.invalidState(`${q.number} is ${q.status.toLowerCase()}: no report is prepared from it.`, { status: q.status });
        // ADR-065: a request asks for a cylinder test by ticking Pressure test, and for the dimensional report by ticking anything else.
        if (!reportsAskedFor(q.fields).includes(input.kind)) {
          const asked = reportsAskedFor(q.fields).map((k) => REPORT_NAME[k]!).join(' and ');
          throw Errors.validation(isTest(input.kind) ? `${q.number} doesn't ask for a ${REPORT_NAME[input.kind]}` : `${q.number} asks only for a ${asked}: prepare the ${asked} from it`);
        }
        const live = await tx.qualityRecord.findFirst({ where: { inspectionRequestId: q.id, kind: input.kind, status: { not: 'WITHDRAWN' } }, select: { number: true } });
        if (live) throw Errors.conflict(`${live.number} is already prepared from ${q.number}: withdraw it to prepare another.`);
        request = { id: q.id, stepId: q.stepId, items: ((q.fields as Record<string, unknown>).items as RequestItem[] | undefined) ?? [] };
      }
      if (input.kind === 'DOCUMENT') input = { ...input, section: await documentSection(projectNumber, input, tx) };
      else if (input.indexItemKey) await checkIndexItem(projectNumber, input.indexItemKey, tx);
      const actor = await tx.user.findUnique({ where: { id: actorId }, select: { name: true, phone: true } });
      const checked = checkedFields(input.kind, input, {
        orderNumber: plan?.clientOrderNumber ?? null, item: plan?.item ?? '', drawingNumber: plan?.drawingNumber ?? null, quantity: plan?.quantity ?? null, client: project.client,
        actorName: actor?.name ?? null, phone: actor?.phone ?? null, operation, point, requestItems: request?.items ?? null,
        // ADR-070: a request is the Workshop Manager's when they hold the role, else the Quality Engineer's.
        requestedAs: has(roles, 'WORKSHOP_MANAGER') ? 'WORKSHOP_MANAGER' : 'QUALITY_ENGINEER',
      });
      const created = await tx.qualityRecord.create({
        data: {
          projectNumber, kind: input.kind, number: await nextNumber(projectNumber, input.kind, tx), status: FIRST_STATUS[input.kind],
          // A report is on its request's step.
          title: checked.title, stepId: request ? request.stepId : step?.id ?? null,
          section: input.kind === 'DOCUMENT' ? input.section ?? null : null,
          documentRevision: input.kind === 'DOCUMENT' ? text(input.documentRevision, 20, 'The revision') : null,
          fields: checked.fields as Prisma.InputJsonValue, createdById: actorId,
          indexItemKey: input.indexItemKey ?? null,
          inspectionRequestId: request?.id ?? null,
        },
      });
      await event(tx, created.id, actorId, input.kind === 'COC' ? 'ISSUE' : input.kind === 'DOCUMENT' ? 'FILE' : REPORT_KINDS.includes(input.kind) ? 'PREPARE' : input.kind === 'INSPECTION_REQUEST' ? 'REQUEST' : 'RAISE', null, { number: created.number });
      if (request) await event(tx, request.id, actorId, 'REPORT_PREPARED', null, { report: created.number });
      return shape(await load(created.id, tx));
    });
  },

  /** Changes a record's title and fields while it is still open, or a filed document's title and revision; never an issued COC, or a form once its signed copy is in. */
  async update(id: string, input: { title?: string | null; fields?: Record<string, unknown>; documentRevision?: string | null }, actorId: string) {
    return prisma.$transaction(async (tx) => {
      const r = await tx.qualityRecord.findUnique({ where: { id } });
      if (!r) throw Errors.notFound('Quality record');
      await lockProject(r.projectNumber, tx);
      const roles = await rolesOf(actorId, tx);
      if (!has(roles, 'QUALITY_ENGINEER') && r.createdById !== actorId) throw Errors.forbidden('Only whoever raised it, or the Quality Engineer, changes it.');
      // A report submitted (PENDING) is what is being reviewed: it changes only once sent back (ADR-064).
      const editable = r.kind === 'DOCUMENT' ? r.status === 'FILED' : REPORT_KINDS.includes(r.kind) ? r.status === 'OPEN' : (r.status === 'OPEN' || r.status === 'PENDING');
      if (!editable || r.kind === 'COC') throw Errors.invalidState(`${r.number} is ${r.status.toLowerCase()} and can no longer be changed.`);
      // A pressure test is entered through its results (MEASURE, SUBMIT), which keep its attempts and NCRs (ADR-072).
      // Its title is its items', and rebuilding its fields would drop them, so a test isn't changed here at all.
      if (isTest(r.kind)) throw Errors.validation(`Enter ${r.number}'s results on the test itself: its fields aren't edited.`);
      // ADR-062: once anyone has approved a concession, it is what they approved.
      const given = r.kind === 'CONCESSION' ? Object.values(approvalsOf(r.fields)) : [];
      if (given.length > 0) throw Errors.invalidState(`${r.number} has been approved by ${given.map((a) => a!.by).join(', ')}: withdraw it and raise another to change it.`);
      // What was signed is what stands: once its signed copy is in, a concession or inspection report is no longer changed.
      if ((r.kind === 'CONCESSION' || r.kind === 'INSPECTION_REPORT') && (await tx.qualityFile.count({ where: { recordId: id, signedCopy: true } })) > 0) {
        throw Errors.invalidState(r.kind === 'CONCESSION'
          ? `${r.number} has its signed copy: record the outcome from it, or withdraw it and raise another.`
          : `${r.number} has its signed copy: close it with the dispositions written on it, or withdraw it and prepare another.`);
      }
      const old = r.fields as Record<string, unknown>;
      const merged = { ...old, ...(input.fields ?? {}) };
      // ADR-063: a request is changed only until its report is prepared; a report's parts stay its request's items.
      let requestItems: RequestItem[] | null = null;
      if (r.kind === 'INSPECTION_REQUEST') {
        const live = await tx.qualityRecord.findFirst({ where: { inspectionRequestId: id, status: { not: 'WITHDRAWN' } }, select: { number: true } });
        if (live) throw Errors.invalidState(`${live.number} is prepared from ${r.number}: it is no longer changed.`);
        if (merged.proposedDate !== old.proposedDate) checkNotice(merged.proposedDate);
      }
      if (REPORT_KINDS.includes(r.kind) && r.inspectionRequestId) {
        const q = await tx.qualityRecord.findUniqueOrThrow({ where: { id: r.inspectionRequestId }, select: { fields: true } });
        requestItems = ((q.fields as Record<string, unknown>).items as RequestItem[] | undefined) ?? [];
      }
      const plan = await tx.qualityPlan.findFirst({ where: { projectNumber: r.projectNumber, status: { not: 'SUPERSEDED' } } });
      const checked = checkedFields(r.kind, { kind: r.kind, title: input.title ?? r.title, section: r.section, fields: merged }, {
        orderNumber: plan?.clientOrderNumber ?? null, item: plan?.item ?? '', drawingNumber: plan?.drawingNumber ?? null, quantity: plan?.quantity ?? null, client: null,
        operation: typeof old.operation === 'string' ? old.operation : null, point: typeof old.point === 'string' ? old.point : null, requestItems,
        // A request keeps the role it was raised in (ADR-070).
        requestedAs: old.requestedAs === 'QUALITY_ENGINEER' ? 'QUALITY_ENGINEER' : 'WORKSHOP_MANAGER',
      });
      // A report's parts keep the NCRs already raised for them (ADR-064), and only those: a reference sent in is
      // never taken, or a rejected part could skip raising its NCR.
      if (r.kind === 'INSPECTION_REPORT') {
        const before = (old.parts as InspectionPart[] | undefined) ?? [];
        const parts = (checked.fields as { parts?: InspectionPart[] }).parts;
        if (parts) {
          (checked.fields as { parts: InspectionPart[] }).parts = parts.map((p, i) => {
            const given = { ...p };
            delete given.ncrRef;
            return before[i]?.ncrRef && before[i]!.partNo === p.partNo ? { ...given, ncrRef: before[i]!.ncrRef } : given;
          });
        }
      }
      await tx.qualityRecord.update({
        where: { id },
        data: { title: checked.title, fields: checked.fields as Prisma.InputJsonValue, ...(r.kind === 'DOCUMENT' && input.documentRevision !== undefined ? { documentRevision: text(input.documentRevision, 20, 'The revision') } : {}) },
      });
      await event(tx, id, actorId, 'EDIT', null, { before: { title: r.title, fields: r.fields } as Record<string, unknown> });
      return shape(await load(id, tx));
    });
  },

  /** Files a record under another index item, or back under its section or kind (null), whatever its status. */
  async fileUnder(id: string, indexItemKey: string | null, actorId: string) {
    return prisma.$transaction(async (tx) => {
      const r = await tx.qualityRecord.findUnique({ where: { id }, select: { projectNumber: true, kind: true, indexItemKey: true } });
      if (!r) throw Errors.notFound('Quality record');
      await lockProject(r.projectNumber, tx);
      if (!has(await rolesOf(actorId, tx), 'QUALITY_ENGINEER', 'WORKSHOP_MANAGER')) throw Errors.forbidden('Records are filed by the Quality Engineer or the Workshop Manager.');
      const item = indexItemKey ? await checkIndexItem(r.projectNumber, indexItemKey, tx) : null;
      // ADR-080: a document takes the section of the item it is filed under.
      await tx.qualityRecord.update({ where: { id }, data: { indexItemKey, ...(item && r.kind === 'DOCUMENT' ? { section: item.defaultSection ?? 'OTHER' } : {}) } });
      await event(tx, id, actorId, 'FILE_UNDER', null, { from: r.indexItemKey, to: indexItemKey });
      return shape(await load(id, tx));
    });
  },

  /** Moves a record on, by kind, status and role (see the top of this file). */
  async act(id: string, input: ActionInput, actorId: string) {
    return prisma.$transaction(async (tx) => {
      const found = await tx.qualityRecord.findUnique({ where: { id }, select: { projectNumber: true } });
      if (!found) throw Errors.notFound('Quality record');
      await lockProject(found.projectNumber, tx);
      const r = await tx.qualityRecord.findUniqueOrThrow({ where: { id } });
      const roles = await rolesOf(actorId, tx);
      const qe = has(roles, 'QUALITY_ENGINEER');
      const note = text(input.note, 2000, 'The note');
      const d = input.data ?? {};
      const refuse = (what: string) => { throw Errors.invalidState(`${r.number} is ${r.status.toLowerCase()}: it can't be ${what}.`, { status: r.status }); };
      const fields = r.fields as Record<string, unknown>;
      let data: Prisma.QualityRecordUpdateInput = {};

      // ADR-064: an inspection report is measured, submitted, reviewed and approved on screen.
      // ADR-065: a cylinder test is entered, submitted and sent back on screen; ADR-084: and its certificate issued.
      // ADR-089: a flow test the same way.
      if (isTest(r.kind) && (['MEASURE', 'SUBMIT', 'SEND_BACK', 'ISSUE'] as RecordAction[]).includes(input.action)) {
        await testAction(tx, r as typeof r & { kind: TestKind }, input, actorId, roles);
        return shape(await load(id, tx));
      }
      const onScreen: RecordAction[] = ['MEASURE', 'SUBMIT', 'REVIEW', 'SEND_BACK'];
      // ADR-084: only a pressure test's certificate is issued (a COC is issued when it is raised).
      if (input.action === 'ISSUE') throw Errors.validation('Only a pressure test or a flow test has a certificate to issue');
      if (onScreen.includes(input.action) || (input.action === 'APPROVE' && r.kind === 'INSPECTION_REPORT')) {
        if (r.kind !== 'INSPECTION_REPORT') throw Errors.validation('Only an inspection report is measured, submitted, reviewed or sent back');
        await reportAction(tx, r, input, actorId, roles);
        return shape(await load(id, tx));
      }

      switch (input.action) {
        case 'WITHDRAW': {
          if (r.status === 'WITHDRAWN') refuse('withdrawn again');
          if (!note) throw Errors.validation('Say why it is withdrawn');
          const ownOpen = r.createdById === actorId && (OPEN_RECORD_STATUSES.includes(r.status) || r.status === 'FILED');
          if (!qe && !ownOpen) throw Errors.forbidden('A record is withdrawn by whoever raised it while it is open, or by the Quality Engineer.');
          // ADR-075: the only evidence of a step already signed stays.
          if (r.stepId) {
            const held = evidenceHoldRefusal(r, await loadStepForSigning(r.stepId, tx), 'withdrawn');
            if (held) throw Errors.invalidState(held);
          }
          if (r.kind === 'INSPECTION_REQUEST') {
            const live = await tx.qualityRecord.findFirst({ where: { inspectionRequestId: id, status: { not: 'WITHDRAWN' } }, select: { number: true } });
            if (live) throw Errors.invalidState(`${live.number} is prepared from ${r.number}: withdraw the report first.`);
          }
          // A report withdrawn after its request closed reopens the request, so another is prepared from it.
          if (REPORT_KINDS.includes(r.kind) && r.inspectionRequestId) {
            const reopened = await tx.qualityRecord.updateMany({ where: { id: r.inspectionRequestId, status: 'CLOSED' }, data: { status: 'OPEN' } });
            if (reopened.count > 0) await event(tx, r.inspectionRequestId, actorId, 'REOPENED', note, { report: r.number });
          }
          data = { status: 'WITHDRAWN' };
          break;
        }
        case 'CORRECT': {
          if (r.kind !== 'NCR') throw Errors.validation('Only an NCR records a corrective action');
          if (r.status !== 'OPEN') refuse('corrected');
          if (!has(roles, 'QUALITY_ENGINEER', 'WORKSHOP_MANAGER')) throw Errors.forbidden('The corrective action is recorded by Quality or the workshop.');
          const action = text(d.action, 4000, 'The corrective or preventive action');
          if (!action) throw Errors.validation('Describe the corrective or preventive action taken');
          data = {
            status: 'CORRECTED',
            fields: { ...fields, correction: { action, byWho: text(d.byWho, 200, 'By who'), byWhen: text(d.byWhen, 10, 'By when'), completedOn: text(d.completedOn, 10, 'The date completed') } } as Prisma.InputJsonValue,
          };
          break;
        }
        case 'CLOSE': {
          if (r.kind === 'NCR') {
            if (r.status !== 'CORRECTED') refuse('closed');
            if (!qe) throw Errors.forbidden('An NCR is closed by the Quality Engineer.');
            if (typeof d.effective !== 'boolean' || typeof d.satisfied !== 'boolean') throw Errors.validation('Say whether the action is effective and whether the originator is satisfied');
            const closing = { effective: d.effective, satisfied: d.satisfied, comments: note };
            // Closed only when the action worked and the originator is satisfied; otherwise it goes back to be corrected again.
            data = { status: d.effective && d.satisfied ? 'CLOSED' : 'OPEN', fields: { ...fields, closing } as Prisma.InputJsonValue };
          } else if (r.kind === 'INSPECTION_REPORT') {
            // A report signed on paper before ADR-064, its scan uploaded, is still closed from the sheet.
            if (r.status !== 'OPEN') refuse('closed');
            if (!qe) throw Errors.forbidden('An inspection report is closed by the Quality Engineer.');
            const signed = await tx.qualityFile.count({ where: { recordId: id, signedCopy: true } });
            if (signed === 0) throw Errors.invalidState(`Enter the readings of ${r.number} and submit it: it is measured and signed on screen.`);
            const parts = (fields.parts as InspectionPart[] | undefined) ?? [];
            const given = Array.isArray(d.parts) ? (d.parts as Array<Record<string, unknown>>) : [];
            if (given.length !== parts.length) throw Errors.validation('Give the disposition of every part, as written on the signed sheet');
            const decided = parts.map((p, i) => {
              const g = given[i]!;
              if (g.disposition !== 'ACCEPTED' && g.disposition !== 'REJECTED') throw Errors.validation(`Say whether ${p.partNo} is accepted or rejected`);
              return { ...p, disposition: g.disposition, ncrRef: text(g.ncrRef, 100, `The NCR reference for ${p.partNo}`) };
            });
            const rejected = decided.filter((p) => p.disposition === 'REJECTED');
            if (rejected.length > 0 && !note && rejected.some((p) => !p.ncrRef)) throw Errors.validation('Say what was rejected, or give the NCR raised for each rejected part');
            data = {
              status: 'CLOSED',
              fields: { ...fields, parts: decided, disposition: rejected.length > 0 ? 'REJECTED' : 'ACCEPTED', closedOn: new Date().toISOString().slice(0, 10) } as unknown as Prisma.InputJsonValue,
            };
          } else if (r.kind === 'TECHNICAL_QUERY') {
            if (r.status !== 'ANSWERED') refuse('closed');
            if (!qe) throw Errors.forbidden('A technical query is closed by the Quality Engineer.');
            data = { status: 'CLOSED', fields: { ...fields, closedOn: new Date().toISOString().slice(0, 10) } as Prisma.InputJsonValue };
          } else {
            throw Errors.validation('Only an NCR, a technical query or an inspection report is closed');
          }
          break;
        }
        case 'ANSWER': {
          if (r.kind !== 'TECHNICAL_QUERY') throw Errors.validation('Only a technical query is answered');
          if (r.status !== 'OPEN') refuse('answered');
          if (!qe) throw Errors.forbidden('A technical query is answered by the Quality Engineer.');
          const response = text(d.response, 4000, 'The response');
          if (!response) throw Errors.validation('Give the response');
          data = { status: 'ANSWERED', fields: { ...fields, response } as Prisma.InputJsonValue };
          break;
        }
        // ADR-062: approved on screen row by row; any of Quality, Engineering or the release may reject it.
        case 'APPROVE':
        case 'REJECT': {
          if (r.kind !== 'CONCESSION') throw Errors.validation('Only a concession is approved or rejected');
          const row = d.as as ConcessionRow;
          if (!['QUALITY', 'ENGINEERING', 'REQUESTER', 'RELEASE'].includes(row)) throw Errors.validation('Say which row of the form: QUALITY, ENGINEERING, REQUESTER or RELEASE');
          const actor = await tx.user.findUniqueOrThrow({ where: { id: actorId }, select: { name: true } });
          const at = new Date().toISOString();
          if (input.action === 'APPROVE') {
            const why = whyNot(row, r, actorId, roles);
            if (why) throw r.status !== 'PENDING' || why.includes('already') || why.includes('once Quality') ? Errors.invalidState(`${r.number}: ${why}`) : Errors.forbidden(why);
            const approvals: Approvals = { ...approvalsOf(fields), [row]: { byId: actorId, by: actor.name, at } };
            data = { status: row === 'RELEASE' ? 'APPROVED' : 'PENDING', fields: { ...fields, approvals } as unknown as Prisma.InputJsonValue };
          } else {
            const why = whyNotReject(row, r, roles);
            if (why) throw r.status !== 'PENDING' || why.includes('already') || why.includes('withdraws') ? Errors.invalidState(`${r.number}: ${why}`) : Errors.forbidden(why);
            if (!note) throw Errors.validation('Give the reasons for rejecting it');
            data = { status: 'REJECTED', fields: { ...fields, rejection: { as: row, byId: actorId, by: actor.name, at, reasons: note } } as unknown as Prisma.InputJsonValue };
          }
          break;
        }
      }
      await tx.qualityRecord.update({ where: { id }, data });
      // ADR-063: the report closed, its request is inspected; the step's Quality and client clearances may be signed.
      if (input.action === 'CLOSE' && r.kind === 'INSPECTION_REPORT') await closeRequestOf(tx, r, actorId);
      const reopened = input.action === 'CLOSE' && r.kind === 'NCR' ? (d.effective === false ? 'NOT_EFFECTIVE' : d.satisfied === false ? 'NOT_SATISFIED' : null) : null;
      await event(tx, id, actorId, reopened ?? input.action, note,
        input.action === 'CLOSE' && r.kind === 'NCR' ? { effective: d.effective, satisfied: d.satisfied }
          : input.action === 'APPROVE' || input.action === 'REJECT' ? { as: d.as } : undefined);
      return shape(await load(id, tx));
    });
  },

  /**
   * Adds a file to a record: PDF, JPEG or PNG, at most 10 MB. A signed copy (ADR-054) is the signed, stamped copy of a
   * COC or an open inspection report, printed from the system, and takes the printed page's place in the data pack.
   * A concession is approved on screen (ADR-062) and takes none.
   */
  async addFile(id: string, file: { fileName: string; data: Buffer }, actorId: string, options: { signedCopy?: boolean } = {}) {
    if (file.data.length === 0) throw Errors.validation('The file is empty');
    if (file.data.length > QUALITY_FILE_LIMIT) throw Errors.validation('A file is at most 10 MB');
    const contentType = sniffType(file.data);
    if (!contentType) throw Errors.validation('Attach a PDF, JPEG or PNG');
    const fileName = text(file.fileName, 200, 'The file name') ?? 'file';
    return prisma.$transaction(async (tx) => {
      const r = await tx.qualityRecord.findUnique({ where: { id }, select: { projectNumber: true, status: true, number: true, kind: true, fields: true, inspectionRequestId: true } });
      if (!r) throw Errors.notFound('Quality record');
      await lockProject(r.projectNumber, tx);
      if (!has(await rolesOf(actorId, tx), 'QUALITY_ENGINEER', 'WORKSHOP_MANAGER')) throw Errors.forbidden('Files are added by the Quality Engineer or the Workshop Manager.');
      if (r.status === 'WITHDRAWN') throw Errors.invalidState(`${r.number} was withdrawn.`);
      const signedCopy = !!options.signedCopy;
      if (signedCopy) {
        // ADR-084: a pressure test's signed copy is the handwritten sheet of the attempt being entered, or once issued
        // the certificate signed by hand.
        if (!SIGNED_FORMS.includes(r.kind) && !isTest(r.kind)) {
          throw Errors.validation(r.kind === 'CONCESSION' ? 'A concession is approved on screen: it takes no signed copy'
            : r.kind === 'INSPECTION_REPORT' ? 'An inspection report is measured and signed on screen: it takes no signed copy'
              : 'A signed copy is uploaded for a Certificate of Conformance printed from the system, or a pressure or flow test\'s handwritten sheet or signed certificate');
        }
        const issued = isTest(r.kind) && r.status === 'CLOSED' && !!certificateOf(r.fields as Record<string, unknown>);
        if (isTest(r.kind) && r.status !== 'OPEN' && !issued) {
          throw Errors.invalidState(r.status === 'PENDING'
            ? `${r.number} is submitted: its handwritten sheets are with its attempts. Send it back to enter an attempt again with another sheet.`
            : `${r.number} is closed: its handwritten sheets are kept.`, { status: r.status });
        }
      }
      const created = await tx.qualityFile.create({ data: { recordId: id, fileName, contentType, size: file.data.length, data: new Uint8Array(file.data), uploadedById: actorId, signedCopy } });
      await event(tx, id, actorId, signedCopy ? (isTest(r.kind) && r.status === 'OPEN' ? 'ADD_HANDWRITTEN_SHEET' : 'ADD_SIGNED_COPY') : 'ADD_FILE', null, { fileId: created.id, fileName, size: created.size });
      return { id: created.id, fileName, contentType, size: created.size, signedCopy, uploadedAt: created.uploadedAt.toISOString() };
    });
  },

  /** The form printed from the system: a COC or inspection report sheet to sign and stamp, a concession, or a request for inspection. */
  async print(id: string) {
    const r = await prisma.qualityRecord.findUnique({ where: { id }, select: { kind: true, number: true, projectNumber: true, documentRevision: true, fields: true, createdAt: true, status: true, createdBy: { select: { name: true } }, project: { select: { client: true } } } });
    if (!r) throw Errors.notFound('Quality record');
    const f = r.fields as Record<string, unknown>;
    const s = (v: unknown) => (typeof v === 'string' ? v : null);
    if (r.kind === 'COC') {
      const pdf = await printCoc({
        certificateNumber: r.number, orderNumber: s(f.orderNumber), itemDescription: s(f.itemDescription), deliveryAddress: s(f.deliveryAddress),
        drawingNumber: s(f.drawingNumber), quantity: s(f.quantity), qualityRepresentative: r.createdBy.name, statement: s(f.statement) ?? '',
        issueDate: s(f.issueDate), partNumber: s(f.partNumber), remarks: s(f.remarks),
      });
      return { pdf, fileName: `${r.number} Certificate of Conformance.pdf`, projectNumber: r.projectNumber };
    }
    if (r.kind === 'INSPECTION_REPORT') {
      const pdf = await printInspectionReport({
        documentNumber: r.number, revision: r.documentRevision ?? '0', projectNumber: r.projectNumber,
        date: s(f.inspectionDate) ?? '', variant: f.variant === 'EXTERNAL' ? 'EXTERNAL' : 'INTERNAL',
        drawingNumber: s(f.drawingNumber) ?? '', description: s(f.description) ?? '', qualityEngineer: s(f.qualityEngineer) ?? '',
        parts: (f.parts as InspectionPart[] | undefined) ?? [], signatures: signaturesOf(f), closedOn: r.status === 'CLOSED' ? s(f.closedOn) : null,
      });
      return { pdf, fileName: `${r.number} Dimensional Inspection Report.pdf`, projectNumber: r.projectNumber };
    }
    if (r.kind === 'CONCESSION') {
      const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
      const pdf = await printConcession({
        number: r.number, customer: r.project.client ?? '', supplier: s(f.supplier) ?? 'Afrinov (Pty) Ltd', orderNumber: s(f.orderNumber),
        drawingNumber: s(f.drawingNumber), description: s(f.description) ?? '', changes: list(f.changes), deviation: s(f.deviation) ?? '',
        reason: s(f.reason) ?? '', effect: s(f.effect) ?? 'None', affects: list(f.affects), requester: r.createdBy.name,
        approvals: approvalsOf(f), rejection: rejectionOf(f), status: r.status,
      });
      return { pdf, fileName: `${r.number} Concession Request.pdf`, projectNumber: r.projectNumber };
    }
    if (r.kind === 'INSPECTION_REQUEST') {
      const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
      const pdf = await printInspectionRequest({
        number: r.number, to: s(f.to) ?? '', attention: s(f.attention) ?? '', company: s(f.company) ?? '', from: r.createdBy.name, date: r.createdAt.toISOString(),
        poNumber: s(f.poNumber) ?? '', operation: s(f.operation) ?? '', point: s(f.point), items: (f.items as RequestItem[] | undefined) ?? [],
        inspectionTypes: list(f.inspectionTypes), otherType: s(f.otherType), additionalParties: s(f.additionalParties) ?? '', partiesPoint: s(f.partiesPoint),
        inspectionRequired: s(f.inspectionRequired) ?? '', proposedDate: s(f.proposedDate) ?? '', contactPerson: s(f.contactPerson) ?? '',
        contactNumber: s(f.contactNumber) ?? '', physicalAddress: s(f.physicalAddress) ?? '', requestedBy: `${r.createdBy.name}, ${REQUEST_ROLE_LABEL[requestRoleOf(f)]}`,
      });
      return { pdf, fileName: `${r.number} Request for Inspection.pdf`, projectNumber: r.projectNumber };
    }
    if (r.kind === 'CYLINDER_TEST') {
      // ADR-084: the certificate once issued; while open, the blank sheet for the floor of the items still to test.
      const certificate = await pressureCertificateOf(id);
      if (certificate) return { pdf: await printPressureCertificate(certificate), fileName: `${certificate.certificateNumber} Pressure Test Certificate.pdf`, projectNumber: r.projectNumber };
      if (r.status === 'OPEN') {
        const toTest = ((f.sheets as TestSheet[] | undefined) ?? []).filter((x) => x.result !== 'PASS');
        const pdf = await printBlankTestSheets({ number: r.number, projectNumber: r.projectNumber, attempt: attemptsOf(f).length + 1, items: toTest.map((x) => ({ serialNo: x.serialNo, description: x.description, testType: testTypeOf(x) })) });
        return { pdf, fileName: `${r.number} Pressure Test Sheet.pdf`, projectNumber: r.projectNumber };
      }
      // Submitted and waiting for its certificate, or closed before ADR-084 by its signed release: every attempt as entered.
      const pdf = await printCylinderTest({ number: r.number, pages: cylinderPages(f, false) });
      return { pdf, fileName: `${r.number} Pressure Test Report.pdf`, projectNumber: r.projectNumber };
    }
    if (r.kind === 'FLOW_TEST') {
      // ADR-089, as the pressure test: the certificate once issued; while open, the blank sheet of the items still to test.
      const certificate = await flowCertificateOf(id);
      if (certificate) return { pdf: await printFlowCertificate(certificate), fileName: `${certificate.certificateNumber} Flow Test Certificate.pdf`, projectNumber: r.projectNumber };
      const open = r.status === 'OPEN';
      const pages = flowPages(f, open).filter((p) => !open || p.verified === null);
      const pdf = await printFlowTest({ number: r.number, projectNumber: r.projectNumber, blank: open, pages: open ? pages.map((p) => ({ ...p, attempt: attemptsOf(f).length + 1 })) : flowPages(f, false) });
      return { pdf, fileName: `${r.number} ${open ? 'Flow Test Sheet' : 'Flow Test Report'}.pdf`, projectNumber: r.projectNumber };
    }
    throw Errors.validation('Only a Certificate of Conformance, an inspection report, a pressure test, a flow test, a concession or a request for inspection is printed');
  },

  /** The project a file's record belongs to, read without the file. */
  async fileProjectOf(fileId: string) {
    const f = await prisma.qualityFile.findUnique({ where: { id: fileId }, select: { record: { select: { projectNumber: true } } } });
    if (!f) throw Errors.notFound('File');
    return f.record.projectNumber;
  },

  async getFile(fileId: string) {
    const f = await prisma.qualityFile.findUnique({ where: { id: fileId }, include: { record: { select: { projectNumber: true } } } });
    if (!f) throw Errors.notFound('File');
    return f;
  },

  /** Removes a file added by mistake: by whoever added it or the Quality Engineer, while the record is still open or filed. */
  async removeFile(fileId: string, actorId: string) {
    return prisma.$transaction(async (tx) => {
      const f = await tx.qualityFile.findUnique({ where: { id: fileId }, select: { id: true, fileName: true, uploadedById: true, record: { select: { id: true, projectNumber: true, status: true, number: true, kind: true, stepId: true, fields: true } } } });
      if (!f) throw Errors.notFound('File');
      await lockProject(f.record.projectNumber, tx);
      if (f.uploadedById !== actorId && !has(await rolesOf(actorId, tx), 'QUALITY_ENGINEER')) throw Errors.forbidden('A file is removed by whoever added it, or by the Quality Engineer.');
      if (!(OPEN_RECORD_STATUSES.includes(f.record.status) || f.record.status === 'FILED')) throw Errors.invalidState(`${f.record.number} is ${f.record.status.toLowerCase()}: its files are kept.`);
      // ADR-084: a handwritten sheet entered with an attempt is that attempt's record.
      if (isTest(f.record.kind) && attemptsOf(f.record.fields as Record<string, unknown>).some((a) => a.sheetFiles?.includes(fileId))) {
        throw Errors.invalidState(`${f.fileName} is the handwritten sheet of an attempt at ${f.record.number}: it is kept.`);
      }
      // ADR-075: a document's last file is the evidence it gives; the only evidence of a step already signed stays.
      if (f.record.kind === 'DOCUMENT' && f.record.stepId && (await tx.qualityFile.count({ where: { recordId: f.record.id } })) === 1) {
        const held = evidenceHoldRefusal(f.record, await loadStepForSigning(f.record.stepId, tx), 'left without its file');
        if (held) throw Errors.invalidState(held);
      }
      await tx.qualityFile.delete({ where: { id: fileId } });
      await event(tx, f.record.id, actorId, 'REMOVE_FILE', null, { fileId, fileName: f.fileName });
      return { id: fileId, removed: true as const };
    });
  },

  /** NCRs still open on a project (a project is completed only with none, ADR-051). */
  async openNcrs(projectNumber: string, db: Prisma.TransactionClient): Promise<number> {
    return db.qualityRecord.count({ where: { projectNumber, kind: 'NCR', status: { in: ['OPEN', 'CORRECTED'] } } });
  },

  /**
   * What waits on this person: for the Quality Engineer, queries to answer or close and NCRs to close; and concessions
   * waiting for a row of the form they may give (ADR-062): Quality or Engineering, the requester's, the release.
   */
  async waitingFor(actorId: string) {
    const roles = await rolesOf(actorId, prisma as unknown as Prisma.TransactionClient);
    const qe = has(roles, 'QUALITY_ENGINEER');
    const rows = await prisma.qualityRecord.findMany({
      where: {
        OR: [
          { kind: 'CONCESSION', status: 'PENDING' },
          ...(qe ? [
            { kind: 'NCR' as const, status: 'CORRECTED' as const }, { kind: 'TECHNICAL_QUERY' as const, status: { in: ['OPEN' as const, 'ANSWERED' as const] } },
            // ADR-063: a request whose report isn't prepared yet.
            { kind: 'INSPECTION_REQUEST' as const, status: 'OPEN' as const },
            // ADR-065: a pressure test to enter, or one waiting for its certificate (ADR-084).
            { kind: { in: [...TEST_KINDS] }, status: { in: ['OPEN' as const, 'PENDING' as const] } },
            // ADR-064: a report to measure, or one submitted to review.
            { kind: 'INSPECTION_REPORT' as const, status: { in: ['OPEN' as const, 'PENDING' as const] } },
          ] : []),
          ...(has(roles, 'WORKSHOP_MANAGER') ? [{ kind: 'INSPECTION_REPORT' as const, status: 'PENDING' as const }] : []),
        ],
        project: { active: true },
      },
      include: { project: { select: { name: true } }, inspectionReports: { where: { status: { not: 'WITHDRAWN' } }, select: { kind: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return rows.flatMap((r) => {
      let waitingFor: string;
      if (r.kind === 'CONCESSION') {
        const mine = (['QUALITY', 'ENGINEERING', 'REQUESTER', 'RELEASE'] as const).filter((row) => whyNot(row, r, actorId, roles) === null);
        if (mine.length === 0) return [];
        waitingFor = `Approval by ${mine.map((row) => ROW_LABEL[row]).join(' or ')}`;
      } else if (r.kind === 'INSPECTION_REQUEST') {
        // The reports it asks for that aren't prepared yet (ADR-065).
        const missing = reportsAskedFor(r.fields).filter((k) => !r.inspectionReports.some((x) => x.kind === k));
        if (missing.length === 0) return [];
        const by = (r.fields as Record<string, unknown>).proposedDate ?? 'the date proposed';
        waitingFor = `${missing.map((k) => `${k === 'INSPECTION_REPORT' ? 'An' : 'A'} ${REPORT_NAME[k]!.replace('dimensional ', '')}`).join(' and ')}, by ${by}`;
      } else if (isTest(r.kind)) {
        // ADR-072: after a failed attempt, the retest of what failed.
        const f = r.fields as Record<string, unknown>;
        const retest = r.status === 'OPEN' && attemptsOf(f).length > 0 ? ((f.sheets as TestSheet[] | undefined) ?? []).filter((x) => x.result !== 'PASS').map((x) => x.serialNo) : [];
        // ADR-084: entered from the handwritten sheet, then certified once every item has passed.
        waitingFor = retest.length > 0 ? `Retest of ${retest.join(', ')} (attempt ${attemptsOf(f).length + 1})` : r.status === 'OPEN' ? 'Results, from the handwritten sheet' : `The ${REPORT_NAME[r.kind]} certificate`;
      } else if (r.kind === 'INSPECTION_REPORT') {
        const sig = signaturesOf(r.fields);
        if (r.status === 'OPEN') { if (!qe) return []; waitingFor = 'Readings'; }
        else if (!sig.REVIEWED) { if (!qe) return []; waitingFor = 'Review by a Quality Engineer'; }
        else { if (!has(roles, 'WORKSHOP_MANAGER')) return []; waitingFor = 'Approval by the Workshop Manager'; }
      } else {
        waitingFor = r.kind === 'NCR' ? 'Closing' : r.status === 'OPEN' ? 'An answer' : 'Closing';
      }
      return [{ id: r.id, projectNumber: r.projectNumber, projectName: r.project.name, kind: r.kind, number: r.number, status: r.status, title: r.title, waitingFor, createdAt: r.createdAt.toISOString() }];
    });
  },

  /** On approving a revision: moves records on the superseded plan's steps to the same steps of the new one. */
  async moveToRevision(stepPairs: Array<{ from: string; to: string }>, tx: Prisma.TransactionClient) {
    for (const p of stepPairs) await tx.qualityRecord.updateMany({ where: { stepId: p.from }, data: { stepId: p.to } });
  },
};
