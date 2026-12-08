// A project's Quality Control Plan (ADR-049): its shapes as the API returns
// them, the QCP's legend, and who may do what, as the server decides it. The
// plan in force is signed on paper and its scan uploaded (ADR-056).

export type QualityCheck = 'H' | 'W' | 'R' | 'V' | 'S' | 'C';
export type QualityPlanStatus = 'DRAFT' | 'APPROVED' | 'SUPERSEDED';

export interface QualityStep {
  id: string;
  /** "<stage>.<position>", e.g. "3.4". */
  number: string;
  description: string;
  verificationDocument: string | null;
  dataBook: boolean;
  workshopCheck: QualityCheck | null;
  qualityCheck: QualityCheck | null;
  clientCheck: QualityCheck | null;
  remarks: string | null;
  /** Records on the step (ADR-051), with their files and whether each shows the step was done (ADR-073). */
  records?: StepRecord[];
  /** Who cleared each column in the system, and when (ADR-061). */
  signOffs?: Partial<Record<QualityParty, SignOff>>;
  /** The step names its verification document, so it is signed only with a record of it (ADR-073). */
  needsEvidence?: boolean;
  /** NCRs raised on the step and still open: they hold column B. */
  openNcrs?: string[];
  /** Why each column still to sign can't be yet, as the server words it (ADR-073, ADR-063). */
  waiting?: Partial<Record<QualityParty, string>>;
  /** Sent back to the Afrinov Workshop by the Quality Engineer, until column A is signed again (ADR-073). */
  sentBack?: { note: string; by: { id: string; name: string }; at: string } | null;
  /** The nearest earlier hold point not yet released: signing is warned of, not refused (ADR-074). */
  holdBefore?: { number: string; description: string } | null;
}

export interface StepRecord {
  id: string; kind: string; number: string; status: string; title: string;
  files?: number;
  /** A document with a file, a COC, an inspection report or a pressure test, not withdrawn or rejected. */
  evidence?: boolean;
}

/** A plan's columns: A Afrinov Workshop, B Afrinov Quality Engineer, C Client. */
export type QualityParty = 'A' | 'B' | 'C';

/** A clearance given in the system (ADR-061). */
/** A column cleared (ADR-061), with the signer's own remark if they gave one (ADR-066). */
export interface SignOff { by: { id: string; name: string }; initials: string; at: string; remark?: string | null }

/** Clearances given against those asked for (ADR-061). */
export interface PlanProgress { cleared: number; required: number }

export interface QualityStage {
  stageNo: number;
  name: string;
  steps: QualityStep[];
}

/** GET /quality-plans/:id */
export interface QualityPlan {
  id: string;
  number: string;
  /** The paper header's "QCP No", worked out by the system (AFRI-001). */
  qcpNo: string;
  projectNumber: string;
  projectName: string | null;
  client: string | null;
  revision: number;
  status: QualityPlanStatus;
  clientOrderNumber: string | null;
  item: string;
  quantity: string | null;
  drawingNumber: string | null;
  drawingRevision: string | null;
  revisionNote: string | null;
  createdBy: { id: string; name: string };
  createdAt: string;
  updatedAt: string;
  approvedBy: { id: string; name: string } | null;
  approvedAt: string | null;
  /** The latest send-back of a draft by its approver, and whether it has changed since (ADR-055). */
  sentBack?: { note: string; by: { id: string; name: string } | null; at: string; changedSince: boolean } | null;
  stages: QualityStage[];
  /** Clearances given against those asked for, on the plan's steps (ADR-061). */
  progress?: PlanProgress;
}

/** GET /projects/:projectNumber/quality-plans */
export interface ProjectQualityPlans {
  projectNumber: string;
  number: string;
  approved: QualityPlan | null;
  draft: QualityPlan | null;
  revisions: Array<{
    id: string; revision: number; status: QualityPlanStatus; revisionNote: string | null;
    approvedBy: { id: string; name: string } | null; approvedAt: string | null; createdAt: string;
  }>;
}

/** GET /quality-plans */
export interface QualityPlanListRow {
  id: string;
  number: string;
  projectNumber: string;
  projectName: string | null;
  projectStatus: string;
  client: string | null;
  revision: number;
  status: QualityPlanStatus;
  item: string;
  steps: number;
  approvedBy: { id: string; name: string } | null;
  approvedAt: string | null;
  updatedAt: string;
  /** Clearances given against those asked for (ADR-061). */
  progress?: PlanProgress;
}

/** The legend printed on the QCP. */
export const CHECK_LABEL: Record<QualityCheck, string> = {
  H: 'Hold', W: 'Witness', R: 'Review', V: 'Verify', S: 'Surveillance', C: 'Certificate',
};

export const CHECKS: QualityCheck[] = ['H', 'W', 'R', 'V', 'S', 'C'];

/** The three parties of the QCP, in its column order. */
export const PARTIES = [
  { key: 'workshopCheck', column: 'A', label: 'Afrinov Workshop' },
  { key: 'qualityCheck', column: 'B', label: 'Afrinov Quality Engineer' },
  { key: 'clientCheck', column: 'C', label: 'Client' },
] as const;


export const PLAN_STATUS_LABEL: Record<QualityPlanStatus, string> = {
  DRAFT: 'Draft', APPROVED: 'Approved', SUPERSEDED: 'Superseded',
};

export const PLAN_STATUS_TONE: Record<QualityPlanStatus, 'warning' | 'success' | 'neutral'> = {
  DRAFT: 'warning', APPROVED: 'success', SUPERSEDED: 'neutral',
};

/** "Draft", "Rev 1 draft", "Rev 0". */
export function revisionLabel(plan: { revision: number; status: QualityPlanStatus }): string {
  return plan.status === 'DRAFT' ? `Rev ${plan.revision} draft` : `Rev ${plan.revision}`;
}

type User = { id?: string; roles?: string[]; permissions?: string[] } | null | undefined;

const rolesOf = (user: User) => (user?.roles ?? []).map((r) => r.toUpperCase());

/** view:quality (a client's person holds it for the projects they were given, ADR-061), or the project's own manager, as the server allows. */
export function canSeeQualityPlan(user: User, managerId: string | null | undefined, hasViewPermission: boolean): boolean {
  if (hasViewPermission) return true;
  return !!user?.id && !!managerId && user.id === managerId;
}

/** The column each role clears on the plan in force (ADR-061): Admin only by holding the role. */
export const PARTY_ROLE: Record<QualityParty, string> = { A: 'WORKSHOP_MANAGER', B: 'QUALITY_ENGINEER', C: 'CLIENT' };
export const PARTY_COLUMN = { A: 'workshopCheck', B: 'qualityCheck', C: 'clientCheck' } as const satisfies Record<QualityParty, keyof QualityStep>;
export const PARTY_LABEL: Record<QualityParty, string> = { A: 'Afrinov Workshop', B: 'Afrinov Quality Engineer', C: 'Client' };

/** The columns this person clears, by role. The server also checks a client's person was given the project. */
export function partiesSignedBy(user: User): QualityParty[] {
  const roles = rolesOf(user);
  return (['A', 'B', 'C'] as const).filter((p) => roles.includes(PARTY_ROLE[p]));
}

/** "18 of 40 signed", or the plan fully signed. */
export function progressLabel(p: PlanProgress | undefined): string {
  if (!p || p.required === 0) return 'Nothing to sign';
  return p.cleared === p.required ? `All ${p.required} signed` : `${p.cleared} of ${p.required} signed`;
}

/** Approving, or sending a draft back, asks for the Workshop Manager's role or the Director's standing in: Admin alone is refused (ADR-055). */
export function canApproveQualityPlan(user: User): boolean {
  const roles = rolesOf(user);
  return roles.includes('WORKSHOP_MANAGER') || roles.includes('DIRECTOR');
}

/** GET /quality-plans/waiting: a draft to approve, or one sent back to those who draft it (ADR-055). */
export interface WaitingPlan {
  id: string; projectNumber: string; projectName: string | null; client: string | null; number: string; revision: number; item: string;
  waitingFor: 'APPROVAL' | 'CHANGES'; createdBy: { id: string; name: string }; updatedAt: string;
  sentBack: { note: string; by: { id: string; name: string } | null; at: string } | null;
}

/** GET /data-pack-indexes/waiting (ADR-071): an index Quality has signed off, for the Workshop; one sent back, for Quality. */
export interface WaitingIndex {
  id: string; projectNumber: string; projectName: string | null; number: string; revision: number; waitingFor: 'SIGN_OFF' | 'CHANGES';
  signOffs: Partial<Record<'QUALITY' | 'WORKSHOP', { by: { id: string; name: string }; at: string; remark: string | null }>>;
  sentBack: { note: string; by: { id: string; name: string } | null; at: string } | null; updatedAt: string;
}

/** A plan's stages as PATCH /quality-plans/:id takes them. */
export function stagesInput(stages: QualityStage[]) {
  return stages.map((s) => ({
    name: s.name,
    steps: s.steps.map((st) => ({
      description: st.description,
      verificationDocument: st.verificationDocument,
      dataBook: st.dataBook,
      workshopCheck: st.workshopCheck,
      qualityCheck: st.qualityCheck,
      clientCheck: st.clientCheck,
      remarks: st.remarks,
    })),
  }));
}

/** Steps nobody from Afrinov takes part in: the server refuses to approve while any is left. */
export function silentSteps(stages: QualityStage[]): string[] {
  return stages.flatMap((s, i) => s.steps
    .map((st, j) => ({ st, n: `${i + 1}.${j + 1}` }))
    .filter(({ st }) => !st.workshopCheck && !st.qualityCheck)
    .map(({ st, n }) => `${n} ${st.description || '(no description)'}`));
}
