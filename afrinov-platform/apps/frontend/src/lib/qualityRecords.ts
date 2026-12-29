// A project's quality records (ADR-051): their shapes as the API returns them,
// their words, and who may do what with them, as the server decides it.
import { forQualityLabel, qualityRoles } from './quality';

export type RecordKind = 'NCR' | 'CONCESSION' | 'TECHNICAL_QUERY' | 'COC' | 'DOCUMENT' | 'INSPECTION_REPORT' | 'INSPECTION_REQUEST' | 'CYLINDER_TEST';
export type RecordStatus = 'OPEN' | 'CORRECTED' | 'CLOSED' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'ANSWERED' | 'ISSUED' | 'FILED' | 'WITHDRAWN';
/** A data pack section's code, from the shared list (ADR-080): DRAWING, MATERIAL_CERTIFICATE, … and any added since. */
export type DocumentSection = string;

/** GET /quality-document-sections: one list for every project, retired sections kept (active false). */
export interface DocumentSectionRow { code: string; label: string; position: number; active: boolean }

/** GET /projects/:projectNumber/quality-records */
export interface RecordRow {
  id: string;
  kind: RecordKind;
  number: string;
  status: RecordStatus;
  title: string;
  section: DocumentSection | null;
  documentRevision: string | null;
  /** The data pack index item it is filed under (ADR-053); null: by its section or kind. */
  indexItemKey?: string | null;
  step: { number: string; description: string } | null;
  stepId: string | null;
  files: number;
  createdAt: string;
  updatedAt: string;
  /** A request for inspection: whether its report is prepared (ADR-063). */
  reportPrepared?: boolean;
  /** A request: the reports it asks for, and those prepared (ADR-065). */
  reportsAsked?: RecordKind[];
  reportsPrepared?: RecordKind[];
}

/** GET /quality-records/:id */
export interface QualityRecord {
  id: string;
  projectNumber: string;
  kind: RecordKind;
  number: string;
  status: RecordStatus;
  title: string;
  step: { id: string; number: string; description: string } | null;
  section: DocumentSection | null;
  documentRevision: string | null;
  indexItemKey?: string | null;
  fields: Record<string, unknown>;
  createdBy: { id: string; name: string };
  createdAt: string;
  updatedAt: string;
  files: Array<{ id: string; fileName: string; contentType: string; size: number; uploadedAt: string; signedCopy?: boolean; uploadedBy: { id: string; name: string } }>;
  events: Array<{ id: string; action: string; actor: { id: string; name: string }; at: string; note: string | null; data: unknown }>;
  /** An inspection report: the request it was prepared from; a request: its reports, a withdrawn one among them (ADR-063). */
  inspectionRequest?: { id: string; number: string; status: RecordStatus } | null;
  inspectionReports?: Array<{ id: string; number: string; status: RecordStatus; kind?: RecordKind }>;
  /** A request: the reports it asks for (ADR-065). */
  reportsAsked?: RecordKind[];
}

/** GET /quality-records/waiting */
export interface WaitingRecord {
  id: string;
  projectNumber: string;
  projectName: string | null;
  kind: RecordKind;
  number: string;
  status: RecordStatus;
  title: string;
  waitingFor: string;
  createdAt: string;
}

export const KIND_LABEL: Record<RecordKind, string> = {
  NCR: 'Non-conformance report', CONCESSION: 'Concession request', TECHNICAL_QUERY: 'Technical query', COC: 'Certificate of Conformance', DOCUMENT: 'Document',
  INSPECTION_REPORT: 'Dimensional inspection report', INSPECTION_REQUEST: 'Request for inspection', CYLINDER_TEST: 'Pressure test',
};
/** The kind, as the list of kinds names it. */
const PLURAL: Record<RecordKind, string> = {
  NCR: 'Non-conformance reports', CONCESSION: 'Concession requests', TECHNICAL_QUERY: 'Technical queries', COC: 'Certificates of Conformance', DOCUMENT: 'Documents',
  INSPECTION_REPORT: 'Dimensional inspection reports', INSPECTION_REQUEST: 'Requests for inspection', CYLINDER_TEST: 'Pressure tests',
};
export const KIND_PLURAL = (k: RecordKind) => PLURAL[k];
export const KIND_SHORT: Record<RecordKind, string> = { NCR: 'NCR', CONCESSION: 'Concession', TECHNICAL_QUERY: 'TQ', COC: 'COC', DOCUMENT: 'Document', INSPECTION_REPORT: 'Inspection', INSPECTION_REQUEST: 'RFI', CYLINDER_TEST: 'Pressure test' };
/**
 * Printed from the system, signed and stamped on paper, the signed copy uploaded (ADR-054). A concession (ADR-062) and
 * an inspection report (ADR-064) are signed on screen; a pressure test takes its handwritten sheets while open, and
 * once issued its certificate signed by hand (ADR-084, ADR-087, `certificateScans`).
 */
export const SIGNED_FORMS: RecordKind[] = ['COC'];
/** The reports prepared from a request (ADR-063, ADR-065). */
export const REPORT_KINDS: RecordKind[] = ['INSPECTION_REPORT', 'CYLINDER_TEST'];
/** What the button on a request says for each report it asks for. */
export const PREPARE_LABEL: Partial<Record<RecordKind, string>> = { INSPECTION_REPORT: 'Prepare inspection report', CYLINDER_TEST: 'Prepare pressure test' };
/** Printed from the system: the signed forms, a concession with its approvals, and a request for inspection. */
export const PRINTED_FORMS: RecordKind[] = [...SIGNED_FORMS, 'CYLINDER_TEST', 'INSPECTION_REPORT', 'CONCESSION', 'INSPECTION_REQUEST'];

/** The kinds of inspection FORM-AFRI-QAS-008 ticks (ADR-063). */
export const INSPECTION_TYPES = [
  { value: 'MATERIAL_IDENTIFICATION', label: 'Material identification' }, { value: 'VISUAL', label: 'Visual inspection' }, { value: 'DIMENSIONAL', label: 'Dimensional inspection' },
  { value: 'PRESSURE_TEST', label: 'Pressure test' }, { value: 'CORROSION_PROTECTION', label: 'Corrosion protection inspection' }, { value: 'DATA_PACKAGE_REVIEW', label: 'Review of data package' },
  { value: 'FINAL_RELEASE', label: 'Final release' }, { value: 'PARTIAL_RELEASE', label: 'Partial release' }, { value: 'OTHER', label: 'Other (specify)' },
] as const;
export const INSPECTION_POINTS = ['HOLD', 'WITNESS', 'VERIFY', 'REVIEW'] as const;
/** A request's proposed date is at least this many days ahead: the form's 48 hours' notice. */
export const INSPECTION_NOTICE_DAYS = 2;
export interface RequestItem { itemNo: string; description: string }

/** A concession's rows on FORM-AFRI-QAS-003, approved on screen (ADR-062). */
export type ConcessionRow = 'QUALITY' | 'ENGINEERING' | 'REQUESTER' | 'RELEASE';
export const CONCESSION_ROWS: ConcessionRow[] = ['QUALITY', 'ENGINEERING', 'REQUESTER', 'RELEASE'];
export const ROW_TITLE: Record<ConcessionRow, string> = { QUALITY: 'Afrinov (Quality)', ENGINEERING: 'Afrinov (Engineering)', REQUESTER: 'Requester', RELEASE: 'Afrinov (release by the Workshop Manager)' };
/** What the button says for each row. */
export const ROW_ACTION: Record<ConcessionRow, string> = { QUALITY: 'Approve as Quality', ENGINEERING: 'Approve as Engineering', REQUESTER: 'Approve as requester', RELEASE: 'Release' };
export interface ConcessionApproval { byId: string; by: string; at: string }
export const approvalsOf = (r: QualityRecord) => ((r.fields.approvals ?? {}) as Partial<Record<ConcessionRow, ConcessionApproval>>);
export const rejectionOf = (r: QualityRecord) => (r.fields.rejection ?? null) as (ConcessionApproval & { as: ConcessionRow; reasons: string }) | null;
/** The rows an inspection report's part starts with, as the paper's A to L: any not needed are removed (ADR-059). */
export const STARTING_ROWS = 12;
/** The instruments the floor measures with, offered on an inspection report; any other is typed in. */
export const INSPECTION_INSTRUMENTS = ['Vernier Caliper', 'Measuring Tape', 'Micrometer', 'Steel Ruler', 'Height Gauge', 'Thread Gauge Plug'] as const;
/** Afrinov's form for each, as printed on it. */
export const KIND_FORM: Partial<Record<RecordKind, string>> = { NCR: 'FORM-NCR-001', CONCESSION: 'FORM-AFRI-QAS-003', TECHNICAL_QUERY: 'FORM-AFRI-PRJ-009', INSPECTION_REQUEST: 'FORM-AFRI-QAS-008' };

export const STATUS_LABEL: Record<RecordStatus, string> = {
  OPEN: 'Open', CORRECTED: 'Corrected', CLOSED: 'Closed', PENDING: 'Waiting for approval', APPROVED: 'Approved', REJECTED: 'Rejected',
  ANSWERED: 'Answered', ISSUED: 'Issued', FILED: 'Filed', WITHDRAWN: 'Withdrawn',
};
export const STATUS_TONE: Record<RecordStatus, 'warning' | 'success' | 'neutral' | 'danger' | 'info'> = {
  OPEN: 'warning', CORRECTED: 'info', CLOSED: 'success', PENDING: 'warning', APPROVED: 'success', REJECTED: 'danger',
  ANSWERED: 'info', ISSUED: 'success', FILED: 'neutral', WITHDRAWN: 'neutral',
};

/** A section's name as compared, as the server compares it: case, accents, spacing and punctuation ignored. */
export const sectionKey = (label: string) => label.normalize('NFKD').toLowerCase().replace(/\p{Diacritic}/gu, '').replace(/[^\p{Letter}\p{Number}]+/gu, ' ').trim();

// Words every kind of section has, which say nothing about which one it is.
const COMMON = new Set(['and', 'the', 'of', 'for', 'to', 'in', 'on', 'a', 'report', 'reports', 'record', 'records', 'copy', 'copies', 'document', 'documents', 'sheet', 'sheets']);
const stem = (w: string) => w.replace(/ies$/, 'y').replace(/([^s])s$/, '$1');
const words = (label: string) => sectionKey(label).split(' ').filter((w) => w.length > 2 && !COMMON.has(w)).map(stem);

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const was = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = was;
    }
  }
  return row[b.length]!;
}

/**
 * The sections a new name is like (ADR-080), so a section isn't added twice under two spellings: the same name, a
 * name differing by a slip of the keys, one holding the other's words whole, or one sharing a word that tells sections apart ("Hardness" in "Hardness
 * tests" and "Hardness reports"). Retired ones count too: restoring one beats adding it again.
 */
export function similarSections(label: string, sections: DocumentSectionRow[]): DocumentSectionRow[] {
  const key = sectionKey(label);
  if (key.length < 3) return [];
  const mine = new Set(words(label));
  return sections.filter((s) => {
    const theirs = sectionKey(s.label);
    if (theirs === key || distance(theirs, key) <= Math.min(2, Math.floor(key.length / 4))) return true;
    // One name whole inside the other, word for word ("NDT" in "NDT reports", not "other" in "Another").
    const within = (a: string, b: string) => ` ${b} `.includes(` ${a} `);
    if (theirs.length >= 4 && (within(key, theirs) || within(theirs, key))) return true;
    return words(s.label).some((w) => mine.has(w));
  });
}

export const NCR_SOURCES = ['QUALITY', 'DESIGN', 'MANUFACTURING', 'PROCUREMENT', 'SUPPLY', 'COST', 'TIME', 'CONSTRUCTION', 'AUDIT', 'CUSTOMER', 'SAFETY', 'HEALTH', 'ENVIRONMENT', 'OTHER'] as const;
export const CONCESSION_CHANGES = [
  { value: 'MATERIAL', label: 'Material change' }, { value: 'DESIGN', label: 'Design change' },
  { value: 'SPECIFICATION', label: 'Specification change' }, { value: 'MANUFACTURING_PROCESS', label: 'Change in manufacturing process' },
] as const;
export const CONCESSION_AFFECTS = ['SAFETY', 'INTERCHANGEABILITY', 'STRENGTH', 'LIFE', 'MAINTENANCE', 'FUNCTION'] as const;

/** "MANUFACTURING" → "Manufacturing". */
export const word = (v: string) => (v.charAt(0) + v.slice(1).toLowerCase()).replace(/_/g, ' ');

const EVENT_LABEL: Record<string, string> = {
  RAISE: 'Raised', REQUEST: 'Requested', RELEASED: 'Signed release uploaded: closed', REPORT_CLOSED: 'A report closed',  MEASURE: 'Readings saved', SUBMIT: 'Submitted', REVIEW: 'Reviewed', SEND_BACK: 'Sent back to be measured again', NCR_RAISED: 'NCR raised', REPORT_PREPARED: 'Inspection report prepared', INSPECTED: 'Inspected: its report closed', ISSUE: 'Issued', ADD_HANDWRITTEN_SHEET: 'Handwritten sheet uploaded', FILE: 'Filed', PREPARE: 'Prepared', ADD_SIGNED_COPY: 'Signed copy uploaded', EDIT: 'Changed', CORRECT: 'Corrective action recorded', NOT_EFFECTIVE: 'Action not effective, reopened', NOT_SATISFIED: 'Originator not satisfied, reopened',
  CLOSE: 'Closed', FILE_UNDER: 'Filed under another index item', APPROVE: 'Recorded as approved', REJECT: 'Recorded as rejected', ANSWER: 'Answered', WITHDRAW: 'Withdrawn', ADD_FILE: 'File added', REMOVE_FILE: 'File removed',
};
export const eventLabel = (action: string, data: unknown) => {
  // ADR-084: a pressure test's certificate, by its number and the role it was issued in.
  const certificate = (data as { certificate?: string } | null)?.certificate;
  if (action === 'ISSUE' && certificate) { const by = forQualityLabel((data as { as?: string }).as); return `Certificate ${certificate} issued${by ? ` by the ${by}` : ''}`; }
  const as = (data as { as?: string } | null)?.as;
  const file = (data as { fileName?: string } | null)?.fileName;
  const report = (data as { report?: string } | null)?.report;
  const ncr = (data as { ncr?: string; part?: string } | null);
  return `${EVENT_LABEL[action] ?? word(action)}${as ? ` for ${word(as)}` : ''}${file ? `: ${file}` : ''}${report ? `: ${report}` : ''}${ncr?.ncr ? `: ${ncr.ncr}${ncr.part ? ` for ${ncr.part}` : ''}` : ''}`;
};

type User = { id?: string; roles?: string[] } | null | undefined;
// ADR-094: the Director acts as the Quality Engineer and the Workshop Manager, as on the server.
const rolesOf = (user: User) => qualityRoles(user?.roles);

/**
 * The rows of a pending concession this person may approve now, as the server decides it (concession-approvals.ts):
 * Quality or Engineering by a Quality Engineer, never both by the same one; the requester by whoever raised it; the
 * release by the Workshop Manager once the other three are given.
 */
export function concessionRowsFor(record: QualityRecord, user: User): ConcessionRow[] {
  if (record.kind !== 'CONCESSION' || record.status !== 'PENDING' || !user?.id) return [];
  const roles = rolesOf(user);
  const given = approvalsOf(record);
  return CONCESSION_ROWS.filter((row) => {
    if (given[row]) return false;
    if (row === 'QUALITY') return roles.includes('QUALITY_ENGINEER') && given.ENGINEERING?.byId !== user.id;
    if (row === 'ENGINEERING') return roles.includes('QUALITY_ENGINEER') && given.QUALITY?.byId !== user.id;
    if (row === 'REQUESTER') return record.createdBy.id === user.id;
    // ADR-094: nobody releases what they raised or approved; the Director releases one the Workshop Manager raised.
    if (record.createdBy.id === user.id || given.QUALITY?.byId === user.id || given.ENGINEERING?.byId === user.id) return false;
    return roles.includes('WORKSHOP_MANAGER') && !!given.QUALITY && !!given.ENGINEERING && !!given.REQUESTER;
  });
}

/** The row a person rejects a pending concession as: Quality or Engineering for a Quality Engineer, the release for the Workshop Manager. */
export function concessionRejectRow(record: QualityRecord, user: User): ConcessionRow | null {
  if (record.kind !== 'CONCESSION' || record.status !== 'PENDING') return null;
  const roles = rolesOf(user);
  const given = approvalsOf(record);
  // As the server allows: any row not yet approved, whoever approved the other.
  if (roles.includes('QUALITY_ENGINEER')) {
    if (!given.QUALITY) return 'QUALITY';
    if (!given.ENGINEERING) return 'ENGINEERING';
  }
  // ADR-094: whoever raised it withdraws it rather than rejecting it at release.
  return roles.includes('WORKSHOP_MANAGER') && !given.RELEASE && record.createdBy.id !== user?.id ? 'RELEASE' : null;
}

/** What this person may do with a record, as the server decides it (quality-record.service.ts). */
export function recordActions(record: QualityRecord, user: User) {
  const roles = rolesOf(user);
  const qe = roles.includes('QUALITY_ENGINEER');
  const wm = roles.includes('WORKSHOP_MANAGER');
  const own = !!user?.id && record.createdBy.id === user.id;
  const open = ['OPEN', 'CORRECTED', 'PENDING', 'ANSWERED'].includes(record.status);
  // ADR-063: a request's report, once prepared (and not withdrawn), holds the request as it stands.
  const reportLive = (record.inspectionReports ?? []).some((x) => x.status !== 'WITHDRAWN');
  // ADR-065: the reports a request asks for that aren't prepared yet; a pressure test entered and submitted on screen.
  const live = (record.inspectionReports ?? []).filter((x) => x.status !== 'WITHDRAWN').map((x) => x.kind ?? 'INSPECTION_REPORT');
  const cylinder = record.kind === 'CYLINDER_TEST';
  // ADR-064: a report measured and signed on screen; one signed on paper before keeps its scan and its old close.
  const report = record.kind === 'INSPECTION_REPORT';
  const onPaper = report && record.files.some((f) => f.signedCopy);
  const internal = record.fields.variant !== 'EXTERNAL';
  const signatures = (record.fields.signatures ?? {}) as Record<string, { byId?: string } | undefined>;
  const reviewed = !!signatures.REVIEWED;
  const pending = report && record.status === 'PENDING';
  // ADR-094: the Workshop Manager, or the Director, raises and enters Quality's records standing in, "for Quality";
  // whoever prepared or reviewed a report doesn't approve it, and one who prepared it standing in doesn't review it.
  const forQuality = qe || wm;
  const prepared = !!user?.id && signatures.CREATED?.byId === user.id;
  const reviewedByMe = !!user?.id && signatures.REVIEWED?.byId === user.id;
  const preparedStandingIn = record.fields.preparedAs === 'WORKSHOP_MANAGER' || record.fields.preparedAs === 'DIRECTOR';
  return {
    correct: record.kind === 'NCR' && record.status === 'OPEN' && (qe || wm),
    closeNcr: record.kind === 'NCR' && record.status === 'CORRECTED' && qe,
    // ADR-062: a concession is approved on screen, row by row, or rejected with reasons.
    approveRows: concessionRowsFor(record, user),
    rejectAs: concessionRejectRow(record, user),
    answer: record.kind === 'TECHNICAL_QUERY' && record.status === 'OPEN' && qe,
    // A pressure test prints its blank sheet while open and its certificate once issued (ADR-084).
    print: PRINTED_FORMS.includes(record.kind) && (!cylinder || record.status !== 'WITHDRAWN'),
    // ADR-087: a pressure test's certificate, once issued, is signed by hand and its scan uploaded.
    uploadSigned: (qe || wm) && ((SIGNED_FORMS.includes(record.kind) && record.status === 'ISSUED') || (cylinder && record.status === 'CLOSED' && !!record.fields.certificate)),
    // ADR-084: the handwritten sheet of the attempt being entered, uploaded while the test is open.
    uploadSheet: cylinder && record.status === 'OPEN' && (qe || wm),
    enterCylinder: cylinder && record.status === 'OPEN' && forQuality,
    sendBackCylinder: cylinder && record.status === 'PENDING' && forQuality,
    // ADR-084: the certificate, by the Quality Engineer or the Workshop Manager standing in, once every item has passed.
    issueCertificate: cylinder && record.status === 'PENDING' && (qe || wm),
    closeReport: report && record.status === 'OPEN' && qe && onPaper,
    measure: report && record.status === 'OPEN' && forQuality && !onPaper,
    review: pending && internal && !reviewed && qe && !(prepared && preparedStandingIn),
    approveReport: pending && internal && reviewed && wm && !prepared && !reviewedByMe,
    sendBack: pending && (reviewed ? wm : qe || wm),
    closeQuery: record.kind === 'TECHNICAL_QUERY' && record.status === 'ANSWERED' && qe,
    withdraw: record.status !== 'WITHDRAWN' && !(record.kind === 'INSPECTION_REQUEST' && reportLive) && (qe || (own && (open || record.status === 'FILED'))),
    prepareReport: record.kind === 'INSPECTION_REQUEST' && record.status === 'OPEN' && forQuality && !reportLive,
    prepareKinds: record.kind === 'INSPECTION_REQUEST' && record.status === 'OPEN' && forQuality ? (record.reportsAsked ?? ['INSPECTION_REPORT']).filter((k) => !live.includes(k)) : [],
    addFiles: record.status !== 'WITHDRAWN' && (qe || wm),
    removeFile: (uploaderId: string) => (open || record.status === 'FILED') && (qe || uploaderId === user?.id),
  };
}

/** Who raises which kind: every kind the Quality Engineer, or the Workshop Manager or the Director standing in "for Quality" (ADR-094). */
export function kindsRaisedBy(user: User): RecordKind[] {
  const roles = rolesOf(user);
  const qe = roles.includes('QUALITY_ENGINEER');
  const wm = roles.includes('WORKSHOP_MANAGER');
  if (!qe && !wm) return [];
  return ['NCR', 'CONCESSION', 'TECHNICAL_QUERY', 'DOCUMENT', 'INSPECTION_REQUEST', 'INSPECTION_REPORT', 'CYLINDER_TEST', 'COC'];
}
