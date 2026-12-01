// A project's quality records (ADR-051): their shapes as the API returns them,
// their words, and who may do what with them, as the server decides it.

export type RecordKind = 'NCR' | 'CONCESSION' | 'TECHNICAL_QUERY' | 'COC' | 'DOCUMENT' | 'INSPECTION_REPORT';
export type RecordStatus = 'OPEN' | 'CORRECTED' | 'CLOSED' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'ANSWERED' | 'ISSUED' | 'FILED' | 'WITHDRAWN';
export type DocumentSection = 'DRAWING' | 'MATERIAL_CERTIFICATE' | 'WELDING' | 'NDE' | 'INSPECTION' | 'STRESS_RELIEF' | 'TEST' | 'CLIENT_SIGNED' | 'PICTURE' | 'OTHER';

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
  INSPECTION_REPORT: 'Dimensional inspection report',
};
export const KIND_SHORT: Record<RecordKind, string> = { NCR: 'NCR', CONCESSION: 'Concession', TECHNICAL_QUERY: 'TQ', COC: 'COC', DOCUMENT: 'Document', INSPECTION_REPORT: 'Inspection' };
/** Printed from the system, signed and stamped on paper, the signed copy uploaded (ADR-054; the concession ADR-058). */
export const SIGNED_FORMS: RecordKind[] = ['COC', 'INSPECTION_REPORT', 'CONCESSION'];
/** The rows an inspection report's part starts with, as the paper's A to L: any not needed are removed (ADR-059). */
export const STARTING_ROWS = 12;
/** The instruments the floor measures with, offered on an inspection report; any other is typed in. */
export const INSPECTION_INSTRUMENTS = ['Vernier Caliper', 'Measuring Tape', 'Micrometer', 'Steel Ruler', 'Height Gauge', 'Thread Gauge Plug'] as const;
/** Afrinov's form for each, as printed on it. */
export const KIND_FORM: Partial<Record<RecordKind, string>> = { NCR: 'FORM-NCR-001', CONCESSION: 'FORM-AFRI-QAS-003', TECHNICAL_QUERY: 'FORM-AFRI-PRJ-009' };

export const STATUS_LABEL: Record<RecordStatus, string> = {
  OPEN: 'Open', CORRECTED: 'Corrected', CLOSED: 'Closed', PENDING: 'Waiting for approval', APPROVED: 'Approved', REJECTED: 'Rejected',
  ANSWERED: 'Answered', ISSUED: 'Issued', FILED: 'Filed', WITHDRAWN: 'Withdrawn',
};
export const STATUS_TONE: Record<RecordStatus, 'warning' | 'success' | 'neutral' | 'danger' | 'info'> = {
  OPEN: 'warning', CORRECTED: 'info', CLOSED: 'success', PENDING: 'warning', APPROVED: 'success', REJECTED: 'danger',
  ANSWERED: 'info', ISSUED: 'success', FILED: 'neutral', WITHDRAWN: 'neutral',
};

/** The data pack sections, in the Index's order. */
export const SECTIONS: Array<{ value: DocumentSection; label: string }> = [
  { value: 'DRAWING', label: 'Drawings' },
  { value: 'MATERIAL_CERTIFICATE', label: 'Material certificates' },
  { value: 'WELDING', label: 'Welder qualifications, WPS and PQR' },
  { value: 'NDE', label: 'NDE reports and procedures' },
  { value: 'INSPECTION', label: 'Visual and dimensional reports' },
  { value: 'STRESS_RELIEF', label: 'Stress relieve reports' },
  { value: 'TEST', label: 'Trial assembly and test reports' },
  { value: 'CLIENT_SIGNED', label: 'Client signed copies' },
  { value: 'PICTURE', label: 'Pictures' },
  { value: 'OTHER', label: 'Other' },
];
export const SECTION_LABEL = Object.fromEntries(SECTIONS.map((s) => [s.value, s.label])) as Record<DocumentSection, string>;

export const NCR_SOURCES = ['QUALITY', 'DESIGN', 'MANUFACTURING', 'PROCUREMENT', 'SUPPLY', 'COST', 'TIME', 'CONSTRUCTION', 'AUDIT', 'CUSTOMER', 'SAFETY', 'HEALTH', 'ENVIRONMENT', 'OTHER'] as const;
export const CONCESSION_CHANGES = [
  { value: 'MATERIAL', label: 'Material change' }, { value: 'DESIGN', label: 'Design change' },
  { value: 'SPECIFICATION', label: 'Specification change' }, { value: 'MANUFACTURING_PROCESS', label: 'Change in manufacturing process' },
] as const;
export const CONCESSION_AFFECTS = ['SAFETY', 'INTERCHANGEABILITY', 'STRENGTH', 'LIFE', 'MAINTENANCE', 'FUNCTION'] as const;

/** "MANUFACTURING" → "Manufacturing". */
export const word = (v: string) => (v.charAt(0) + v.slice(1).toLowerCase()).replace(/_/g, ' ');

const EVENT_LABEL: Record<string, string> = {
  RAISE: 'Raised', ISSUE: 'Issued', FILE: 'Filed', PREPARE: 'Prepared', ADD_SIGNED_COPY: 'Signed copy uploaded', EDIT: 'Changed', CORRECT: 'Corrective action recorded', NOT_EFFECTIVE: 'Action not effective, reopened', NOT_SATISFIED: 'Originator not satisfied, reopened',
  CLOSE: 'Closed', FILE_UNDER: 'Filed under another index item', APPROVE: 'Recorded as approved', REJECT: 'Recorded as rejected', ANSWER: 'Answered', WITHDRAW: 'Withdrawn', ADD_FILE: 'File added', REMOVE_FILE: 'File removed',
};
export const eventLabel = (action: string, data: unknown) => {
  const as = (data as { as?: string } | null)?.as;
  const file = (data as { fileName?: string } | null)?.fileName;
  return `${EVENT_LABEL[action] ?? word(action)}${as ? ` for ${word(as)}` : ''}${file ? `: ${file}` : ''}`;
};

type User = { id?: string; roles?: string[] } | null | undefined;
const rolesOf = (user: User) => (user?.roles ?? []).map((r) => r.toUpperCase());

/** What this person may do with a record, as the server decides it (quality-record.service.ts). */
export function recordActions(record: QualityRecord, user: User) {
  const roles = rolesOf(user);
  const qe = roles.includes('QUALITY_ENGINEER');
  const wm = roles.includes('WORKSHOP_MANAGER');
  const own = !!user?.id && record.createdBy.id === user.id;
  const open = ['OPEN', 'CORRECTED', 'PENDING', 'ANSWERED'].includes(record.status);
  const signed = record.files.some((f) => f.signedCopy);
  return {
    correct: record.kind === 'NCR' && record.status === 'OPEN' && (qe || wm),
    closeNcr: record.kind === 'NCR' && record.status === 'CORRECTED' && qe,
    // ADR-058: a concession's outcome is the one signed on the form, recorded from its signed copy by the Quality Engineer.
    approve: record.kind === 'CONCESSION' && record.status === 'PENDING' && qe && signed,
    reject: record.kind === 'CONCESSION' && record.status === 'PENDING' && qe && signed,
    answer: record.kind === 'TECHNICAL_QUERY' && record.status === 'OPEN' && qe,
    print: SIGNED_FORMS.includes(record.kind),
    uploadSigned: SIGNED_FORMS.includes(record.kind) && (qe || wm)
      && (record.kind === 'COC' ? record.status === 'ISSUED' : record.kind === 'CONCESSION' ? record.status === 'PENDING' : record.status === 'OPEN'),
    closeReport: record.kind === 'INSPECTION_REPORT' && record.status === 'OPEN' && qe && record.files.some((f) => f.signedCopy),
    closeQuery: record.kind === 'TECHNICAL_QUERY' && record.status === 'ANSWERED' && qe,
    withdraw: record.status !== 'WITHDRAWN' && (qe || (own && (open || record.status === 'FILED'))),
    addFiles: record.status !== 'WITHDRAWN' && (qe || wm),
    removeFile: (uploaderId: string) => (open || record.status === 'FILED') && (qe || uploaderId === user?.id),
  };
}

/** Who raises which kind: a COC the Quality Engineer, the rest Quality or the workshop. */
export function kindsRaisedBy(user: User): RecordKind[] {
  const roles = rolesOf(user);
  const qe = roles.includes('QUALITY_ENGINEER');
  const wm = roles.includes('WORKSHOP_MANAGER');
  if (!qe && !wm) return [];
  return ['NCR', 'CONCESSION', 'TECHNICAL_QUERY', 'DOCUMENT', 'INSPECTION_REPORT', ...(qe ? ['COC' as const] : [])];
}
