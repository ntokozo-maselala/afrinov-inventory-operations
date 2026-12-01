// A project's Quality Control Plan (ADR-048): its shapes as the API returns
// them, the QCP's legend, and who may do what, as the server decides it. The
// plan in force is signed on paper and its scan uploaded (ADR-055).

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
  /** Records on the step (ADR-050). */
  records?: Array<{ id: string; kind: string; number: string; status: string; title: string }>;
}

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
  /** The latest send-back of a draft by its approver, and whether it has changed since (ADR-054). */
  sentBack?: { note: string; by: { id: string; name: string } | null; at: string; changedSince: boolean } | null;
  stages: QualityStage[];
  /** The plan signed on paper and stamped, once uploaded (ADR-055). */
  signedCopy?: SignedCopy | null;
}

/** A plan's signed copy, as described (the file is downloaded on its own). */
export interface SignedCopy {
  fileName: string; contentType: string; size: number; uploadedBy: { id: string; name: string } | null; uploadedAt: string;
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
  /** When the plan signed on paper was uploaded (ADR-055). */
  signedCopy: { uploadedAt: string; uploadedBy: { id: string; name: string } | null } | null;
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

/** view:quality, or the project's own manager, as the server allows. */
export function canSeeQualityPlan(user: User, managerId: string | null | undefined, hasViewPermission: boolean): boolean {
  if (hasViewPermission) return true;
  return !!user?.id && !!managerId && user.id === managerId;
}

/** Approving, or sending a draft back, asks for the Workshop Manager's role or the Director's standing in: Admin alone is refused (ADR-054). */
export function canApproveQualityPlan(user: User): boolean {
  const roles = rolesOf(user);
  return roles.includes('WORKSHOP_MANAGER') || roles.includes('DIRECTOR');
}

/** GET /quality-plans/waiting: a draft to approve, or one sent back to those who draft it (ADR-054). */
export interface WaitingPlan {
  id: string; projectNumber: string; projectName: string | null; client: string | null; number: string; revision: number; item: string;
  waitingFor: 'APPROVAL' | 'CHANGES'; createdBy: { id: string; name: string }; updatedAt: string;
  sentBack: { note: string; by: { id: string; name: string } | null; at: string } | null;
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
