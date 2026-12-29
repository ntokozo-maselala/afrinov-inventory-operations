// A project's Quality Control Plan (ADR-049): its shapes as the API returns
// them, the QCP's legend, and who may do what, as the server decides it. The
// plan in force is signed in the system, column by column (ADR-061), or by hand
// with its scan uploaded (ADR-085).

export type QualityCheck = 'H' | 'W' | 'R' | 'V' | 'S' | 'C';
export type QualityPlanStatus = 'DRAFT' | 'APPROVED' | 'SUPERSEDED';
/** How the plan's clearances are signed (ADR-085): in the system, or by hand with its scan uploaded. */
export type QualityPlanSigning = 'SYSTEM' | 'HAND';

/** A scan of the plan signed by hand (ADR-085). */
export interface PlanSignedCopy { id: string; fileName: string; contentType: string; size: number; uploadedAt: string; uploadedBy: { id: string; name: string } }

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
  /** Records on the step (ADR-051), with their files and whether each shows the step was done (ADR-075). */
  records?: StepRecord[];
  /** Who cleared each column in the system, and when (ADR-061). */
  signOffs?: Partial<Record<QualityParty, SignOff>>;
  /** The step names its verification document, so it is signed only with a record of it (ADR-075). */
  needsEvidence?: boolean;
  /** NCRs raised on the step and still open: they hold column B. */
  openNcrs?: string[];
  /** Why each column still to sign can't be yet, as the server words it (ADR-075, ADR-063). */
  waiting?: Partial<Record<QualityParty, string>>;
  /** Sent back to the Afrinov Workshop by the Quality Engineer or the Workshop Manager, until column A is signed again (ADR-075, ADR-085). */
  sentBack?: { note: string; by: { id: string; name: string }; at: string } | null;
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
  /** Approved by the Director standing in for the Workshop Manager (ADR-094). */
  approvedStandingIn?: boolean;
  /** The latest send-back of a draft by its approver, and whether it has changed since (ADR-055). */
  sentBack?: { note: string; by: { id: string; name: string } | null; at: string; changedSince: boolean } | null;
  stages: QualityStage[];
  /** Clearances given against those asked for, on the plan's steps (ADR-061). */
  progress?: PlanProgress;
  /** How it is signed (ADR-085); the scans of it signed by hand, oldest first; and whether one is uploaded. */
  signing?: QualityPlanSigning;
  signedCopies?: PlanSignedCopy[];
  signedByHand?: boolean;
  /** To a client's person only (ADR-086): the steps of their invites on this plan, or null when they sign every column-C step. */
  invitedSteps?: string[] | null;
}

/** An invite to a client's person to sign chosen steps (ADR-086), as GET /quality-plans/:id/client-invites lists it. */
export interface ClientInvite {
  id: string; planId: string; email: string; state: 'WAITING' | 'EXPIRED' | 'ACCEPTED' | 'REVOKED';
  createdAt: string; sentAt: string; expiresAt: string; acceptedAt: string | null; revokedAt: string | null;
  invitedBy: { id: string; name: string }; acceptedBy: { id: string; name: string } | null; revokedBy: { id: string; name: string } | null;
  steps: Array<{ id: string; number: string; description: string; clientCheck: QualityCheck | null }>;
}

export const INVITE_STATE_LABEL: Record<ClientInvite['state'], string> = { WAITING: 'Waiting', EXPIRED: 'Expired', ACCEPTED: 'Accepted', REVOKED: 'Revoked' };
export const INVITE_STATE_TONE: Record<ClientInvite['state'], 'warning' | 'neutral' | 'success' | 'danger'> = { WAITING: 'warning', EXPIRED: 'neutral', ACCEPTED: 'success', REVOKED: 'danger' };

/** The link an invite's token opens (ADR-086): in the fragment, so it never reaches a server log. */
export const inviteLink = (origin: string, token: string) => `${origin}/client-invite#${token}`;

/** The email the sender pastes into their own mail (the platform sends none). */
export function inviteMessage(o: { sender: string; planNumber: string; revision: number; projectNumber: string; projectName?: string | null; steps: Array<{ number: string; description: string }>; link: string; expiresAt: string }): string {
  const expires = new Date(o.expiresAt).toLocaleDateString('en-ZA', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Johannesburg' });
  return [
    'Good day,',
    '',
    `Afrinov invites you to sign ${o.steps.length === 1 ? 'a step' : `${o.steps.length} steps`} of the Quality Control Plan ${o.planNumber} Rev ${o.revision} for ${o.projectNumber}${o.projectName ? ` (${o.projectName})` : ''}, in column C, in the Afrinov Operations Management System:`,
    '',
    ...o.steps.map((s) => `  ${s.number}  ${s.description}`),
    '',
    `Open this link to accept the invite and see the plan (it expires on ${expires}):`,
    o.link,
    '',
    'Kind regards,',
    o.sender,
  ].join('\n');
}

/** GET /projects/:projectNumber/quality-plans */
export interface ProjectQualityPlans {
  projectNumber: string;
  number: string;
  approved: QualityPlan | null;
  draft: QualityPlan | null;
  revisions: Array<{
    id: string; revision: number; status: QualityPlanStatus; revisionNote: string | null;
    approvedBy: { id: string; name: string } | null; approvedAt: string | null; approvedStandingIn?: boolean; createdAt: string;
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
  /** ADR-085: how it is signed, and whether its hand-signed scan is uploaded. */
  signing?: QualityPlanSigning;
  signedByHand?: boolean;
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

/**
 * The roles a person acts in for Quality's checks, as the server's quality-roles.ts: their own, and the Quality
 * Engineer's and the Workshop Manager's for the Director standing in (ADR-094). Never the client's.
 */
export function qualityRoles(roles: readonly string[] | undefined): string[] {
  const own = (roles ?? []).map((r) => r.toUpperCase());
  return own.includes('DIRECTOR') ? [...new Set([...own, 'QUALITY_ENGINEER', 'WORKSHOP_MANAGER'])] : own;
}

/** "Workshop Manager, for Quality" (or the Director's) for a record raised or prepared standing in; null for the Quality Engineer's. */
export function forQualityLabel(as: unknown): string | null {
  return as === 'WORKSHOP_MANAGER' ? 'Workshop Manager, for Quality' : as === 'DIRECTOR' ? 'Director, for Quality' : null;
}

/**
 * The role a record was raised in, beside its raiser's name: a stand-in's for Quality, or, on a request for
 * inspection, the Director's (requestedAs, ADR-070), the Workshop Manager and the Quality Engineer raising it in
 * their own roles. Null when raised in the usual role.
 */
export function raisedInLabel(kind: string, fields: Record<string, unknown>): string | null {
  if (kind === 'INSPECTION_REQUEST') return fields.requestedAs === 'DIRECTOR' ? 'Director, standing in' : null;
  return forQualityLabel(fields.raisedAs);
}

const rolesOf = (user: User) => qualityRoles(user?.roles);

/** view:quality (a client's person holds it for the projects they were given, ADR-061), or the project's own manager, as the server allows. */
export function canSeeQualityPlan(user: User, managerId: string | null | undefined, hasViewPermission: boolean): boolean {
  if (hasViewPermission) return true;
  return !!user?.id && !!managerId && user.id === managerId;
}

/** The column each role clears on the plan in force (ADR-061): Admin only by holding the role. */
export const PARTY_ROLE: Record<QualityParty, string> = { A: 'WORKSHOP_MANAGER', B: 'QUALITY_ENGINEER', C: 'CLIENT' };
export const PARTY_COLUMN = { A: 'workshopCheck', B: 'qualityCheck', C: 'clientCheck' } as const satisfies Record<QualityParty, keyof QualityStep>;
export const PARTY_LABEL: Record<QualityParty, string> = { A: 'Afrinov Workshop', B: 'Afrinov Quality Engineer', C: 'Client' };

/** The columns this person clears, by role (the Director A and B, standing in, ADR-094). The server also checks a client's person was given the project, and that nobody signs two columns of a step. */
export function partiesSignedBy(user: User): QualityParty[] {
  const roles = rolesOf(user);
  return (['A', 'B', 'C'] as const).filter((p) => roles.includes(PARTY_ROLE[p]));
}

/** The other column of this step the person signed, or null: a person signs one column of a step (ADR-094). */
export function signedAnotherColumn(step: { signOffs?: Partial<Record<QualityParty, SignOff>> }, userId: string | undefined, party: QualityParty): QualityParty | null {
  if (!userId) return null;
  return (['A', 'B', 'C'] as const).find((p) => p !== party && step.signOffs?.[p]?.by.id === userId) ?? null;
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

/** Choosing how a plan is signed, uploading its hand-signed scan, or sending a step back: the Quality Engineer or the Workshop Manager (ADR-085), or the Director standing in (ADR-094). */
export function canSignByHand(user: User): boolean {
  const roles = rolesOf(user);
  return roles.includes('QUALITY_ENGINEER') || roles.includes('WORKSHOP_MANAGER');
}

/**
 * What to look at before the hand-signed scan is uploaded (ADR-085): steps naming a verification document with no
 * record of it, and steps with an NCR still open. Warnings only: the scan clears the plan all the same.
 */
export function handSigningChecks(plan: Pick<QualityPlan, 'stages'>): { noRecord: string[]; openNcr: string[] } {
  const steps = plan.stages.flatMap((s) => s.steps);
  return {
    noRecord: steps.filter((s) => s.needsEvidence && !(s.records ?? []).some((r) => r.evidence)).map((s) => s.number),
    openNcr: steps.filter((s) => (s.openNcrs ?? []).length > 0).map((s) => s.number),
  };
}

/** GET /quality-plans/waiting: a draft to approve, or one sent back to those who draft it (ADR-055). */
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
