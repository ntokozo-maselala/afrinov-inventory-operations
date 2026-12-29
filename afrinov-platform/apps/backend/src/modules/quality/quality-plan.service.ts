// A project's Quality Control Plan (ADR-049, Quality Control Roadmap phase 2).
//
// The Quality Engineer drafts a plan from the template (qcp-template.ts),
// fills in the header from the client order and rewrites stage 3 for the item;
// the Workshop Manager may draft too, and approves it or sends it back
// (ADR-055). An approved plan is never edited: a change is a new revision,
// drafted beside it with a note saying why, which supersedes it when approved.
// A draft can be discarded. Every step of a plan's life goes to the audit log
// (entity type QualityPlan).
//
// The plan in force is signed in the system, step by step and column by
// column (ADR-061, superseding ADR-056's paper): A by the Workshop Manager, B
// by the Quality Engineer, C by the client's person, each only where that
// column has a check (quality-sign-offs.ts). The printed plan shows each
// signer's initials, and their name, "Signed off in system", the date and telephone at the
// foot; the progress figure counts the clearances given against those asked for.
//
// A plan may be signed by hand instead (ADR-085): built on screen all the same,
// printed with its clearance columns blank, signed on the floor, and its scan
// uploaded by the Quality Engineer or the Workshop Manager. The scan clears the
// plan the moment it is uploaded; the system's plan stays, as the roadmap for
// filing and where a client may still sign and remark, and both go in the pack.
//
// Approving asks for the role itself, so Admin approves only by holding it (as
// with project issues, ADR-043).
//
// Every change to a project's plans holds the project's row first, so two
// people can't draft two plans, or approve two revisions, at once; the partial
// unique indexes of migration 77 stand behind that.
import { Prisma, QualityPlanSigning, QualityPlanStatus, type QualityCheck, type QualityParty } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { inTx } from '../../shared/tx.js';
import { Errors } from '../../shared/errors.js';
import { ownRolesOf, qualityRoles, qualityRolesOf, standsInForQuality, standsInForWorkshop } from './quality-roles.js';
import { QCP_TEMPLATE, qcpNo, qcpNumber, type TemplateStage } from './qcp-template.js';
import { pairSteps, stepNumber } from './quality-steps.js';
import { QUALITY_FILE_LIMIT, QualityRecordService, sniffType } from './quality-record.service.js';
import { printQcp } from './qcp-pdf.js';
import { invitedStepsOf } from './client-invites.js';
import { PARTIES, PARTY_COLUMN, PARTY_LABEL, PARTY_ROLE, initialsOf, progressOf } from './quality-sign-offs.js';
import { isEvidence, isOpenNcr, loadStepForSigning, loadStepsForSigning, needsEvidence, signRefusal, takeBackRefusal, type StepForSigning } from './step-evidence.js';

/** Who approves a plan, or sends a draft back (ADR-055): the Workshop Manager, or the Director standing in. */
export const QUALITY_APPROVER_ROLES = ['WORKSHOP_MANAGER', 'DIRECTOR'] as const;
/** Who drafts and edits a plan: mainly the Quality Engineer, and the Workshop Manager too (ADR-055). */
export const QUALITY_DRAFTER_ROLES = ['QUALITY_ENGINEER', 'WORKSHOP_MANAGER'] as const;
/** Who chooses how a plan is signed, and uploads its hand-signed scan (ADR-085). */
export const HAND_SIGNING_ROLES = ['QUALITY_ENGINEER', 'WORKSHOP_MANAGER'] as const;
/** Who sends a step back to the workshop, taking back its column A (ADR-075, ADR-085). */
export const STEP_SEND_BACK_ROLES = ['QUALITY_ENGINEER', 'WORKSHOP_MANAGER'] as const;
const holdsAny = (roles: string[], wanted: readonly string[]) => wanted.some((r) => roles.includes(r));
/** Every step says how Workshop or Quality takes part: a draft the approver can approve. */
const readyToApprove = (steps: Array<{ workshopCheck: unknown; qualityCheck: unknown }>) => steps.length > 0 && steps.every((s) => s.workshopCheck || s.qualityCheck);

export interface PlanHeaderInput {
  clientOrderNumber?: string | null;
  item?: string;
  quantity?: string | null;
  drawingNumber?: string | null;
  drawingRevision?: string | null;
}

export interface StepInput {
  description: string;
  verificationDocument?: string | null;
  dataBook?: boolean;
  workshopCheck?: QualityCheck | null;
  qualityCheck?: QualityCheck | null;
  clientCheck?: QualityCheck | null;
  remarks?: string | null;
}

export interface StageInput {
  name: string;
  steps: StepInput[];
}

export interface PlanUpdateInput extends PlanHeaderInput {
  /** Replaces every stage and step, in order; numbered from it. */
  stages?: StageInput[];
}

/** Who signed a step's column, and when (ADR-061). */
const signOffSelect = {
  party: true, signedAt: true, remark: true, signedBy: { select: { id: true, name: true, phone: true } },
} satisfies Prisma.QualityPlanSignOffSelect;

const withDetail = {
  project: { select: { projectNumber: true, name: true, client: true, managerId: true } },
  createdBy: { select: { id: true, name: true } },
  approvedBy: { select: { id: true, name: true } },
  sentBackBy: { select: { id: true, name: true } },
  // The scans of a plan signed by hand, oldest first: the last is the plan as signed (ADR-085).
  handCopies: { select: { id: true, fileName: true, contentType: true, size: true, uploadedAt: true, uploadedBy: { select: { id: true, name: true } } }, orderBy: { uploadedAt: 'asc' } },
  steps: {
    orderBy: [{ stageNo: 'asc' }, { position: 'asc' }],
    include: {
      records: { select: { id: true, kind: true, number: true, status: true, title: true, _count: { select: { files: true } } }, orderBy: { createdAt: 'asc' } },
      signOffs: { select: signOffSelect },
      // The latest send-back to the Afrinov Workshop (ADR-075); shown until column A is signed again.
      sendBacks: { select: { note: true, sentAt: true, sentBy: { select: { id: true, name: true } } }, orderBy: { sentAt: 'desc' }, take: 1 },
    },
  },
} satisfies Prisma.QualityPlanInclude;

type PlanWithDetail = Prisma.QualityPlanGetPayload<{ include: typeof withDetail }>;

/** Trimmed text, or null for blank. */
function text(value: string | null | undefined, max: number, what: string): string | null {
  const t = value?.trim() ?? '';
  if (t.length > max) throw Errors.validation(`${what} is too long: at most ${max} characters`);
  return t.length > 0 ? t : null;
}

function shape(p: PlanWithDetail) {
  const stages: Array<{ stageNo: number; name: string; steps: Array<ReturnType<typeof stepView>> }> = [];
  for (const s of p.steps) {
    let stage = stages.find((x) => x.stageNo === s.stageNo);
    if (!stage) stages.push((stage = { stageNo: s.stageNo, name: s.stageName, steps: [] }));
    stage.steps.push(stepView(s));
  }
  return {
    id: p.id,
    number: qcpNumber(p.projectNumber),
    qcpNo: qcpNo(p.projectNumber),
    projectNumber: p.projectNumber,
    projectName: p.project.name,
    client: p.project.client,
    revision: p.revision,
    status: p.status,
    clientOrderNumber: p.clientOrderNumber,
    item: p.item,
    quantity: p.quantity,
    drawingNumber: p.drawingNumber,
    drawingRevision: p.drawingRevision,
    revisionNote: p.revisionNote,
    createdBy: p.createdBy,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    approvedBy: p.approvedBy,
    approvedAt: p.approvedAt?.toISOString() ?? null,
    // ADR-094: approved by the Director standing in for the Workshop Manager.
    approvedStandingIn: p.approvedStandingIn,
    // The latest send-back of a draft, and whether the draft has changed since (ADR-055).
    sentBack: p.status === QualityPlanStatus.DRAFT && p.sentBackAt
      ? { note: p.sentBackNote ?? '', by: p.sentBackBy, at: p.sentBackAt.toISOString(), changedSince: p.updatedAt > p.sentBackAt }
      : null,
    stages,
    // Clearances given against those asked for, on the plan's steps (ADR-061).
    progress: progressOf(p.steps),
    // ADR-085: signed in the system, or by hand with its scans; the latest scan clears the plan.
    signing: p.signing,
    signedCopies: p.handCopies.map((c) => ({ id: c.id, fileName: c.fileName, contentType: c.contentType, size: c.size, uploadedAt: c.uploadedAt.toISOString(), uploadedBy: c.uploadedBy })),
    signedByHand: p.signing === QualityPlanSigning.HAND && p.handCopies.length > 0,
  };
}

function stepView(s: PlanWithDetail['steps'][number]) {
  const records = s.records.map(({ _count, ...r }) => ({ ...r, files: _count.files, evidence: isEvidence({ ...r, files: _count.files }) }));
  const signing: StepForSigning = {
    number: stepNumber(s), verificationDocument: s.verificationDocument,
    workshopCheck: s.workshopCheck, qualityCheck: s.qualityCheck, clientCheck: s.clientCheck,
    records, signed: s.signOffs.map((o) => o.party),
  };
  const last = s.sendBacks[0];
  const a = s.signOffs.find((o) => o.party === 'A');
  return {
    id: s.id,
    number: stepNumber(s),
    description: s.description,
    verificationDocument: s.verificationDocument,
    dataBook: s.dataBook,
    workshopCheck: s.workshopCheck,
    qualityCheck: s.qualityCheck,
    clientCheck: s.clientCheck,
    remarks: s.remarks,
    // Records on the step (ADR-051), each with its files and whether it is evidence of the step (ADR-075).
    records,
    needsEvidence: needsEvidence(s),
    openNcrs: records.filter(isOpenNcr).map((r) => r.number),
    // Why each column still to sign can't be yet, by the step's own state (ADR-075); the role is checked on signing.
    waiting: Object.fromEntries(PARTIES.filter((p) => s[PARTY_COLUMN[p]] !== null && !signing.signed.includes(p))
      .flatMap((p) => { const why = signRefusal(signing, p); return why ? [[p, why]] : []; })) as Partial<Record<QualityParty, string>>,
    // Sent back to the Afrinov Workshop, until column A is signed again (ADR-075).
    sentBack: last && (!a || a.signedAt < last.sentAt) ? { note: last.note, by: last.sentBy, at: last.sentAt.toISOString() } : null,
    // Who cleared each column, and when (ADR-061); the phone stays on the server, for the print.
    signOffs: Object.fromEntries(s.signOffs.map((o) => [o.party, { by: { id: o.signedBy.id, name: o.signedBy.name }, initials: initialsOf(o.signedBy.name), at: o.signedAt.toISOString(), remark: o.remark }])) as Partial<Record<QualityParty, { by: { id: string; name: string }; initials: string; at: string; remark: string | null }>>,
  };
}

export type QualityPlanView = ReturnType<typeof shape>;

/** The plan's stages as rows, numbered from their order. Refuses an empty plan, stage or description. */
function stepRows(stages: StageInput[] | TemplateStage[]) {
  if (stages.length === 0) throw Errors.validation('A plan needs at least one stage');
  if (stages.length > 20) throw Errors.validation('A plan has at most 20 stages');
  return stages.flatMap((stage, i) => {
    const stageName = text(stage.name, 100, `Stage ${i + 1}'s name`);
    if (!stageName) throw Errors.validation(`Give stage ${i + 1} a name`);
    if (stage.steps.length === 0) throw Errors.validation(`${stageName} has no steps: add one or take the stage out`);
    if (stage.steps.length > 100) throw Errors.validation(`${stageName} has more than 100 steps`);
    return stage.steps.map((step, j) => {
      const description = text(step.description, 300, `Step ${i + 1}.${j + 1}`);
      if (!description) throw Errors.validation(`Step ${i + 1}.${j + 1} needs a description`);
      return {
        stageNo: i + 1,
        stageName,
        position: j + 1,
        description,
        verificationDocument: text(step.verificationDocument, 200, `Step ${i + 1}.${j + 1}'s verification document`),
        dataBook: step.dataBook ?? false,
        workshopCheck: step.workshopCheck ?? null,
        qualityCheck: step.qualityCheck ?? null,
        clientCheck: step.clientCheck ?? null,
        remarks: text(step.remarks, 500, `Step ${i + 1}.${j + 1}'s remarks`),
      };
    });
  });
}

/** Holds the project's row, so its plans change one at a time. */
async function lockProject(projectNumber: string, tx: Prisma.TransactionClient) {
  await tx.$executeRaw`SELECT project_number FROM projects WHERE project_number = ${projectNumber} FOR UPDATE`;
  const project = await tx.project.findUnique({ where: { projectNumber }, select: { projectNumber: true, active: true, status: true } });
  if (!project) throw Errors.notFound('Project');
  return project;
}

/** The plan, after holding its project's row. */
export async function lockPlan(id: string, tx: Prisma.TransactionClient) {
  const found = await tx.qualityPlan.findUnique({ where: { id }, select: { projectNumber: true } });
  if (!found) throw Errors.notFound('Quality plan');
  const project = await lockProject(found.projectNumber, tx);
  const plan = await tx.qualityPlan.findUniqueOrThrow({ where: { id }, include: { steps: { orderBy: [{ stageNo: 'asc' }, { position: 'asc' }] } } });
  return { plan, project };
}

/** The plan in force of an open project: the only plan signed (ADR-061). */
export function refuseUnlessInForce(plan: { status: QualityPlanStatus; revision: number }, project: { projectNumber: string; active: boolean; status: string }) {
  refuseClosedProject(project);
  if (plan.status !== QualityPlanStatus.APPROVED) {
    throw Errors.invalidState(plan.status === QualityPlanStatus.DRAFT
      ? `Rev ${plan.revision} is a draft: a plan is signed once the Workshop Manager approves it.`
      : `Rev ${plan.revision} has been superseded: sign the plan in force.`, { status: plan.status });
  }
}

/**
 * Signs one column of one step of the locked plan (ADR-061): only a column with a check, once; its evidence first, B and
 * C after A, B with no NCR open on it (ADR-075); B and C once its inspection is done (ADR-063). Audited on the plan.
 */
type PlanStep = { id: string; stageNo: number; position: number; workshopCheck: QualityCheck | null; qualityCheck: QualityCheck | null; clientCheck: QualityCheck | null };

/** Why the step's column can't be signed now, as the error to answer with, or null: one rule for one step or many. */
function signError(step: PlanStep, party: QualityParty, held: StepForSigning & { signedBy: Partial<Record<QualityParty, string>> }, actorId: string) {
  if (step[PARTY_COLUMN[party]] === null) return Errors.validation(`Step ${stepNumber(step)} asks nothing of ${PARTY_LABEL[party]}: there is nothing to sign in column ${party}.`);
  const by = held.signedBy[party];
  if (by) return Errors.conflict(`Step ${stepNumber(step)} is already signed in column ${party}, by ${by}.`);
  const why = signRefusal(held, party, actorId);
  return why ? Errors.invalidState(why) : null;
}

/**
 * Signs one column of the given steps of the locked plan, all or none, in the plan's order so a refusal names the first
 * step it stops at (ADR-061, ADR-076): only a column with a check, once; its evidence first, B and C after A, B with no
 * NCR open on it (ADR-075); B and C once its inspection is done (ADR-063). The steps are read in one query and the
 * sign-offs written together, so a whole plan signs well inside the transaction. Audited on the plan, a line a step.
 */
async function signSteps(
  tx: Prisma.TransactionClient, plan: { id: string; steps: PlanStep[] },
  stepIds: ReadonlySet<string>, party: QualityParty, actorId: string, remark: string | null,
) {
  const steps = plan.steps.filter((s) => stepIds.has(s.id));
  const held = await loadStepsForSigning(steps.map((s) => s.id), tx);
  for (const step of steps) {
    const error = signError(step, party, held.get(step.id)!, actorId);
    if (error) throw error;
  }
  await tx.qualityPlanSignOff.createMany({ data: steps.map((s) => ({ stepId: s.id, party, signedById: actorId, remark })) });
  // ADR-094: the Director signing column A or B without its role stands in, and the audit log says so.
  const own = await ownRolesOf(actorId, tx);
  const standingIn = party === 'A' ? standsInForWorkshop(own) : party === 'B' ? standsInForQuality(own) : false;
  await tx.auditLogEntry.createMany({
    data: steps.map((s) => ({ actorId, action: 'SIGN', entityType: 'QualityPlan', entityId: plan.id, after: { step: stepNumber(s), party, ...(remark ? { remark } : {}), ...(standingIn ? { standingIn: true } : {}) } })),
  });
}

/** The person signs this column: holds its role, and for the client's column, has been given the project. */
async function refuseUnlessSigner(party: QualityParty, actorId: string, projectNumber: string, tx: Prisma.TransactionClient) {
  if (!(await rolesOf(actorId, tx)).includes(PARTY_ROLE[party])) {
    throw Errors.forbidden(party === 'A' ? 'Column A is signed by the Workshop Manager, or the Director standing in.' : party === 'B' ? 'Column B is signed by the Quality Engineer, or the Director standing in.' : "Column C is signed by the client's person.");
  }
  if (party === 'C' && !(await tx.clientProjectAccess.findUnique({ where: { userId_projectNumber: { userId: actorId, projectNumber } }, select: { userId: true } }))) {
    throw Errors.forbidden(`You haven't been given project ${projectNumber}.`);
  }
}

/**
 * A client's person who came by invite signs only the steps of their invites on this plan (ADR-086); one given the
 * project by an Admin signs every column-C step, as before. Names the first step that isn't theirs.
 */
async function refuseStepsNotInvited(tx: Prisma.TransactionClient, actorId: string, plan: { id: string; projectNumber: string; steps: PlanStep[] }, stepIds: ReadonlySet<string>) {
  const invited = await invitedStepsOf(tx, actorId, plan.projectNumber, plan.id);
  if (!invited) return;
  const outside = plan.steps.find((s) => stepIds.has(s.id) && !invited.has(s.id));
  if (outside) throw Errors.forbidden(`Step ${stepNumber(outside)} isn't one you were invited to sign. Ask Afrinov for an invite to it.`);
}

/** The plan as printed, read afresh: for the data pack's plan page. */
export async function qcpPrintFor(id: string, db: Prisma.TransactionClient | typeof prisma = prisma) {
  return qcpPrintOf(await load(id, db));
}

/** The plan as printed: each column's initials, and at the foot who signed for each party (ADR-061). */
export function qcpPrintOf(p: PlanWithDetail, opts: { blank?: boolean } = {}) {
  const signers = (party: QualityParty) => {
    const offs = p.steps.flatMap((s) => s.signOffs.filter((o) => o.party === party));
    const people = [...new Map(offs.map((o) => [o.signedBy.id, o.signedBy])).values()];
    const last = offs.reduce<Date | null>((d, o) => (!d || o.signedAt > d ? o.signedAt : d), null);
    // One telephone per signer, in the order of their names; a dash for one without, so each stays beside its name.
    const phones = people.some((x) => x.phone) ? people.map((x) => x.phone || '–') : [];
    return { names: people.map((x) => x.name), phones, lastAt: last };
  };
  const stageNos = [...new Set(p.steps.map((s) => s.stageNo))];
  return {
    number: qcpNumber(p.projectNumber), revision: p.revision, projectNumber: p.projectNumber, client: p.project.client,
    clientOrderNumber: p.clientOrderNumber, item: p.item, quantity: p.quantity, drawingNumber: p.drawingNumber, drawingRevision: p.drawingRevision,
    stages: stageNos.map((n) => ({
      stageNo: n, name: p.steps.find((s) => s.stageNo === n)!.stageName,
      steps: p.steps.filter((s) => s.stageNo === n).map((s) => ({
        number: stepNumber(s), description: s.description, verificationDocument: s.verificationDocument, dataBook: s.dataBook,
        workshopCheck: s.workshopCheck, qualityCheck: s.qualityCheck, clientCheck: s.clientCheck, remarks: s.remarks,
        initials: opts.blank ? {} : Object.fromEntries(s.signOffs.map((o) => [o.party, initialsOf(o.signedBy.name)])) as Partial<Record<QualityParty, string>>,
        // ADR-066: each signer's remark, in column order, under the step's own.
        signOffRemarks: opts.blank ? [] : [...s.signOffs].filter((o) => o.remark).sort((a, b) => a.party.localeCompare(b.party)).map((o) => ({ party: o.party, initials: initialsOf(o.signedBy.name), remark: o.remark! })),
      })),
    })),
    // ADR-085: printed to sign by hand, the clearance columns and the foot are left blank.
    signers: opts.blank ? {} : { A: signers('A'), B: signers('B'), C: signers('C') },
    // Marked under its heading as generated and signed in the system; the blank print becomes the hand-signed original.
    systemGenerated: !opts.blank,
  };
}

function refuseClosedProject(project: { projectNumber: string; active: boolean; status: string }) {
  if (!project.active) {
    throw Errors.invalidState(`Project ${project.projectNumber} is ${project.status.toLowerCase()}: its quality plan can no longer change.`, { status: project.status });
  }
}

function refuseUnlessDraft(plan: { status: QualityPlanStatus; revision: number }) {
  if (plan.status !== QualityPlanStatus.DRAFT) {
    throw Errors.invalidState(
      plan.status === QualityPlanStatus.APPROVED
        ? `Rev ${plan.revision} is approved and can't be edited: start a new revision to change it.`
        : `Rev ${plan.revision} has been superseded by a later revision.`,
      { status: plan.status },
    );
  }
}

/** What the audit log keeps of a plan. */
function asLog(p: { status: QualityPlanStatus; revision: number; clientOrderNumber: string | null; item: string; quantity: string | null; drawingNumber: string | null; drawingRevision: string | null; revisionNote: string | null }, steps?: number) {
  return {
    status: p.status, revision: p.revision, clientOrderNumber: p.clientOrderNumber, item: p.item, quantity: p.quantity,
    drawingNumber: p.drawingNumber, drawingRevision: p.drawingRevision, revisionNote: p.revisionNote,
    ...(steps === undefined ? {} : { steps }),
  };
}

async function load(id: string, db: Prisma.TransactionClient | typeof prisma = prisma) {
  const plan = await db.qualityPlan.findUnique({ where: { id }, include: withDetail });
  if (!plan) throw Errors.notFound('Quality plan');
  return plan;
}

/**
 * Refuses anyone but the Quality Engineer or the Workshop Manager (the Director standing in, ADR-094) before a signed plan's file is read (ADR-085); the
 * upload checks it again inside its transaction.
 * @throws {ApiError} FORBIDDEN for anyone else
 */
export async function refuseUnlessHandSigner(actorId: string): Promise<void> {
  if (!holdsAny(await rolesOf(actorId, prisma), HAND_SIGNING_ROLES)) throw Errors.forbidden('The signed plan is uploaded by the Quality Engineer or the Workshop Manager, or the Director standing in.');
}

export /** The roles the person acts in for Quality, the Director standing in (ADR-094). */
async function rolesOf(actorId: string, db: Prisma.TransactionClient | typeof prisma): Promise<string[]> {
  return qualityRolesOf(actorId, db);
}

export const QualityPlanService = {
  /** The template a new plan starts from, as stages of steps. */
  template() {
    return { stages: QCP_TEMPLATE };
  },

  /**
   * Plans across projects for the Quality page: the current one of each
   * project (its draft when it has one, as that is where the work is), newest
   * change first. Superseded revisions only on request.
   */
  async list(filter: { status?: QualityPlanStatus; projectNumber?: string; projectNumbers?: string[] } = {}) {
    const plans = await prisma.qualityPlan.findMany({
      where: {
        ...(filter.status ? { status: filter.status } : { status: { not: QualityPlanStatus.SUPERSEDED } }),
        ...(filter.projectNumber ? { projectNumber: filter.projectNumber } : {}),
        // A client's person: only the projects they have been given (ADR-061).
        ...(filter.projectNumbers ? { projectNumber: { in: filter.projectNumber ? filter.projectNumbers.filter((n) => n === filter.projectNumber) : filter.projectNumbers } } : {}),
      },
      include: {
        project: { select: { name: true, client: true, status: true } },
        approvedBy: { select: { id: true, name: true } },
        steps: { select: { workshopCheck: true, qualityCheck: true, clientCheck: true, signOffs: { select: { party: true } } } },
        _count: { select: { handCopies: true } },
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      take: 500,
    });
    // One row a project: its draft when it has one, else the plan in force (a status asked for lists every plan of it).
    const draftOf = new Set(plans.filter((p) => p.status === QualityPlanStatus.DRAFT).map((p) => p.projectNumber));
    const current = filter.status ? plans : plans.filter((p) => p.status === QualityPlanStatus.DRAFT || !draftOf.has(p.projectNumber));
    return current.map((p) => ({
      id: p.id,
      number: qcpNumber(p.projectNumber),
      projectNumber: p.projectNumber,
      projectName: p.project.name,
      projectStatus: p.project.status,
      client: p.project.client,
      revision: p.revision,
      status: p.status,
      item: p.item,
      steps: p.steps.length,
      // Clearances given against those asked for (ADR-061).
      progress: progressOf(p.steps),
      // ADR-085: how it is signed, and whether its hand-signed scan is uploaded.
      signing: p.signing,
      signedByHand: p.signing === QualityPlanSigning.HAND && p._count.handCopies > 0,
      approvedBy: p.approvedBy,
      approvedAt: p.approvedAt?.toISOString() ?? null,
      updatedAt: p.updatedAt.toISOString(),
    }));
  },

  /** A project's plans: the approved one, a draft (a first plan or a revision), and every revision so far. */
  async forProject(projectNumber: string) {
    const project = await prisma.project.findUnique({ where: { projectNumber }, select: { projectNumber: true } });
    if (!project) throw Errors.notFound('Project');
    const plans = await prisma.qualityPlan.findMany({
      where: { projectNumber },
      include: withDetail,
      orderBy: { revision: 'desc' },
    });
    const approved = plans.find((p) => p.status === QualityPlanStatus.APPROVED);
    const draft = plans.find((p) => p.status === QualityPlanStatus.DRAFT);
    return {
      projectNumber,
      number: qcpNumber(projectNumber),
      approved: approved ? shape(approved) : null,
      draft: draft ? shape(draft) : null,
      revisions: plans.map((p) => ({
        id: p.id, revision: p.revision, status: p.status, revisionNote: p.revisionNote,
        approvedBy: p.approvedBy, approvedAt: p.approvedAt?.toISOString() ?? null, approvedStandingIn: p.approvedStandingIn, createdAt: p.createdAt.toISOString(),
      })),
    };
  },

  async getById(id: string) {
    return shape(await load(id));
  },

  /** The project's number, for deciding who may see a plan. */
  async projectOf(id: string) {
    const plan = await prisma.qualityPlan.findUnique({ where: { id }, select: { projectNumber: true } });
    if (!plan) throw Errors.notFound('Quality plan');
    return plan.projectNumber;
  },

  /**
   * Drafts a project's first plan (Rev 0) from the template, with the header
   * given. A project with a plan already starts a new revision instead.
   * @throws {ApiError} NOT_FOUND; INVALID_STATE for a closed project; CONFLICT when it has a plan.
   */
  async create(projectNumber: string, input: PlanHeaderInput, actorId: string, within?: Prisma.TransactionClient) {
    const item = text(input.item, 300, 'The item');
    if (!item) throw Errors.validation('Say what the plan is for: the item, equipment or service');
    const rows = stepRows(QCP_TEMPLATE);
    return inTx(within, async (tx) => {
      const project = await lockProject(projectNumber, tx);
      refuseClosedProject(project);
      const existing = await tx.qualityPlan.findFirst({ where: { projectNumber }, orderBy: { revision: 'desc' } });
      if (existing) {
        throw Errors.conflict(`Project ${projectNumber} already has a quality plan (Rev ${existing.revision}): open it, or start a new revision.`, { planId: existing.id });
      }
      // The client's order number is typed once, when the quotation becomes the
      // budget (ADR-060, D11); a draft takes it from there unless one is typed
      // (a blank field, sent as null or "", is not one).
      const ordered = text(input.clientOrderNumber, 100, 'The client order number')
        ?? (await tx.projectBudget.findFirst({ where: { projectNumber, supersededAt: null }, select: { clientOrderRef: true } }))?.clientOrderRef ?? null;
      const created = await tx.qualityPlan.create({
        data: {
          projectNumber,
          revision: 0,
          clientOrderNumber: text(ordered, 100, 'The client order number'),
          item,
          quantity: text(input.quantity, 50, 'The quantity'),
          drawingNumber: text(input.drawingNumber, 100, 'The drawing number'),
          drawingRevision: text(input.drawingRevision, 20, 'The drawing revision'),
          createdById: actorId,
          steps: { create: rows },
        },
      });
      await tx.auditLogEntry.create({
        data: { actorId, action: 'CREATE', entityType: 'QualityPlan', entityId: created.id, after: asLog(created, rows.length) },
      });
      return shape(await load(created.id, tx));
    });
  },

  /**
   * Changes a draft's header, and its stages and steps when given (all of
   * them, in order). @throws {ApiError} NOT_FOUND; INVALID_STATE unless a draft of an open project.
   */
  async update(id: string, input: PlanUpdateInput, actorId: string) {
    const rows = input.stages ? stepRows(input.stages) : null;
    return prisma.$transaction(async (tx) => {
      const { plan, project } = await lockPlan(id, tx);
      refuseClosedProject(project);
      refuseUnlessDraft(plan);
      const data: Prisma.QualityPlanUpdateInput = {};
      if (input.item !== undefined) {
        const item = text(input.item, 300, 'The item');
        if (!item) throw Errors.validation('Say what the plan is for: the item, equipment or service');
        data.item = item;
      }
      if (input.clientOrderNumber !== undefined) data.clientOrderNumber = text(input.clientOrderNumber, 100, 'The client order number');
      if (input.quantity !== undefined) data.quantity = text(input.quantity, 50, 'The quantity');
      if (input.drawingNumber !== undefined) data.drawingNumber = text(input.drawingNumber, 100, 'The drawing number');
      if (input.drawingRevision !== undefined) data.drawingRevision = text(input.drawingRevision, 20, 'The drawing revision');
      if (rows) {
        // Records raised against the draft keep their step: noted before the steps are replaced (deleting them
        // clears the records' step), and put back on the same step of the new rows. A step taken out leaves none.
        const linked = await tx.qualityRecord.findMany({ where: { stepId: { in: plan.steps.map((s) => s.id) } }, select: { id: true, stepId: true } });
        await tx.qualityPlanStep.deleteMany({ where: { planId: id } });
        await tx.qualityPlanStep.createMany({ data: rows.map((r) => ({ ...r, planId: id })) });
        if (linked.length > 0) {
          const fresh = await tx.qualityPlanStep.findMany({ where: { planId: id }, select: { id: true, stageName: true, description: true }, orderBy: [{ stageNo: 'asc' }, { position: 'asc' }] });
          const ordered = [...plan.steps].sort((a, b) => a.stageNo - b.stageNo || a.position - b.position);
          // The records by the step they were on, so each step that had records takes one update.
          const byStep = new Map<string, string[]>();
          for (const r of linked) if (r.stepId) byStep.set(r.stepId, [...(byStep.get(r.stepId) ?? []), r.id]);
          for (const p of pairSteps(ordered, fresh)) {
            const ids = byStep.get(p.from);
            if (ids) await tx.qualityRecord.updateMany({ where: { id: { in: ids } }, data: { stepId: p.to } });
          }
        }
      }
      // Touches updatedAt even when only the steps changed.
      const updated = await tx.qualityPlan.update({ where: { id }, data: { ...data, updatedAt: new Date() } });
      await tx.auditLogEntry.create({
        data: {
          actorId, action: 'UPDATE', entityType: 'QualityPlan', entityId: id,
          before: asLog(plan, plan.steps.length), after: asLog(updated, rows?.length ?? plan.steps.length),
        },
      });
      return shape(await load(id, tx));
    });
  },

  /**
   * Approves a draft: the Workshop Manager, or the Director standing in, even
   * a draft they wrote (ADR-055). A revision supersedes the plan approved
   * before it. Every step must say how Workshop or Quality takes part.
   * @throws {ApiError} FORBIDDEN without the role; INVALID_STATE unless a draft.
   */
  async approve(id: string, actorId: string) {
    return prisma.$transaction(async (tx) => {
      const own = await ownRolesOf(actorId, tx);
      // ADR-094: the Director approving without the Workshop Manager's role stands in, and it is recorded.
      const standingIn = standsInForWorkshop(own);
      if (!holdsAny(qualityRoles(own), QUALITY_APPROVER_ROLES)) {
        throw Errors.forbidden('A quality plan is approved by the Workshop Manager, or the Director standing in.');
      }
      const { plan, project } = await lockPlan(id, tx);
      refuseClosedProject(project);
      refuseUnlessDraft(plan);
      const silent = plan.steps.filter((s) => !s.workshopCheck && !s.qualityCheck);
      if (silent.length > 0) {
        const named = silent.slice(0, 3).map((s) => `${s.stageNo}.${s.position} ${s.description}`).join(', ');
        throw Errors.validation(`Say how Workshop or Quality takes part in every step before approving: ${named}${silent.length > 3 ? ` and ${silent.length - 3} more` : ''}.`);
      }
      const before = await tx.qualityPlan.findFirst({
        where: { projectNumber: plan.projectNumber, status: QualityPlanStatus.APPROVED },
        select: { id: true, steps: { select: { id: true, stageName: true, description: true, signOffs: { select: { party: true, signedById: true, signedAt: true, remark: true } } }, orderBy: [{ stageNo: 'asc' }, { position: 'asc' }] } },
      });
      const superseded = await tx.qualityPlan.updateMany({
        where: { projectNumber: plan.projectNumber, status: QualityPlanStatus.APPROVED },
        data: { status: QualityPlanStatus.SUPERSEDED },
      });
      const approved = await tx.qualityPlan.update({
        where: { id },
        data: { status: QualityPlanStatus.APPROVED, approvedById: actorId, approvedAt: new Date(), approvedStandingIn: standingIn },
      });
      // The records on the revision before follow their steps to this one (ADR-051): the same stage and description.
      if (before) {
        const ordered = [...plan.steps].sort((a, b) => a.stageNo - b.stageNo || a.position - b.position);
        const pairs = pairSteps(before.steps, ordered);
        await QualityRecordService.moveToRevision(pairs, tx);
        // Clearances follow their steps too (ADR-061), where the step still asks for them.
        const copies = pairs.flatMap((pr) => {
          const from = before.steps.find((s) => s.id === pr.from)!;
          const to = ordered.find((s) => s.id === pr.to)!;
          return from.signOffs.filter((o) => to[PARTY_COLUMN[o.party]] !== null).map((o) => ({ stepId: to.id, party: o.party, signedById: o.signedById, signedAt: o.signedAt, remark: o.remark }));
        });
        if (copies.length) await tx.qualityPlanSignOff.createMany({ data: copies });
      }
      await tx.auditLogEntry.create({
        data: {
          actorId, action: 'APPROVE', entityType: 'QualityPlan', entityId: id,
          before: { status: plan.status }, after: { status: approved.status, revision: approved.revision, superseded: superseded.count, ...(standingIn ? { standingIn: true } : {}) },
        },
      });
      return shape(await load(id, tx));
    });
  },

  /**
   * Starts a new revision of the approved plan: a draft copy, with the note
   * saying why. The approved plan stays in force until the revision is approved.
   * @throws {ApiError} INVALID_STATE unless approved, or while a draft revision exists.
   */
  async revise(id: string, note: string, actorId: string, within?: Prisma.TransactionClient) {
    const revisionNote = text(note, 1000, 'The reason');
    if (!revisionNote) throw Errors.validation('Say why the plan is being revised');
    return inTx(within, async (tx) => {
      const { plan, project } = await lockPlan(id, tx);
      refuseClosedProject(project);
      if (plan.status !== QualityPlanStatus.APPROVED) {
        throw Errors.invalidState(
          plan.status === QualityPlanStatus.DRAFT
            ? `Rev ${plan.revision} is still a draft: edit it instead.`
            : `Rev ${plan.revision} has been superseded: revise the plan in force.`,
          { status: plan.status },
        );
      }
      const draft = await tx.qualityPlan.findFirst({ where: { projectNumber: plan.projectNumber, status: QualityPlanStatus.DRAFT } });
      if (draft) throw Errors.invalidState(`Rev ${draft.revision} is already being drafted: finish or discard it first.`, { planId: draft.id });
      const last = await tx.qualityPlan.aggregate({ where: { projectNumber: plan.projectNumber }, _max: { revision: true } });
      const created = await tx.qualityPlan.create({
        data: {
          projectNumber: plan.projectNumber,
          revision: (last._max.revision ?? plan.revision) + 1,
          clientOrderNumber: plan.clientOrderNumber,
          item: plan.item,
          quantity: plan.quantity,
          drawingNumber: plan.drawingNumber,
          drawingRevision: plan.drawingRevision,
          revisionNote,
          createdById: actorId,
          // ADR-085: a revision is signed the way the plan it revises was.
          signing: plan.signing,
          steps: {
            create: plan.steps.map((s) => ({
              stageNo: s.stageNo, stageName: s.stageName, position: s.position, description: s.description,
              verificationDocument: s.verificationDocument, dataBook: s.dataBook,
              workshopCheck: s.workshopCheck, qualityCheck: s.qualityCheck, clientCheck: s.clientCheck, remarks: s.remarks,
            })),
          },
        },
      });
      await tx.auditLogEntry.create({
        data: { actorId, action: 'REVISE', entityType: 'QualityPlan', entityId: created.id, after: { ...asLog(created), from: plan.id } },
      });
      return shape(await load(created.id, tx));
    });
  },

  /**
   * Sends a draft back to whoever drafts it, saying what to change: the
   * Workshop Manager or the Director, as for approving. It stays a draft; the
   * latest send-back is kept on the plan and each is in the audit log.
   * @throws {ApiError} FORBIDDEN without the role; VALIDATION_ERROR without a note; INVALID_STATE unless a draft.
   */
  async sendBack(id: string, note: string, actorId: string) {
    const sentBackNote = text(note, 1000, 'What to change');
    if (!sentBackNote) throw Errors.validation('Say what should change before it is approved');
    return prisma.$transaction(async (tx) => {
      if (!holdsAny(await rolesOf(actorId, tx), QUALITY_APPROVER_ROLES)) {
        throw Errors.forbidden('A draft is sent back by the Workshop Manager, or the Director standing in.');
      }
      const { plan, project } = await lockPlan(id, tx);
      refuseClosedProject(project);
      refuseUnlessDraft(plan);
      // The same time on both: the draft counts as changed only once edited after this.
      const now = new Date();
      await tx.qualityPlan.update({ where: { id }, data: { sentBackNote, sentBackById: actorId, sentBackAt: now, updatedAt: now } });
      await tx.auditLogEntry.create({
        data: { actorId, action: 'SEND_BACK', entityType: 'QualityPlan', entityId: id, after: { revision: plan.revision, note: sentBackNote } },
      });
      return shape(await load(id, tx));
    });
  },

  /**
   * Drafts waiting on this person (ADR-055): for the Workshop Manager and the
   * Director, drafts ready to approve (every step says how Workshop or Quality
   * takes part) and not sent back unchanged; for those who draft, drafts sent
   * back by someone else and not changed since.
   */
  async waiting(actorId: string) {
    const roles = await rolesOf(actorId, prisma as unknown as Prisma.TransactionClient);
    const approves = holdsAny(roles, QUALITY_APPROVER_ROLES);
    const drafts = holdsAny(roles, QUALITY_DRAFTER_ROLES);
    if (!approves && !drafts) return [];
    const plans = await prisma.qualityPlan.findMany({
      where: { status: QualityPlanStatus.DRAFT, project: { active: true } },
      include: {
        project: { select: { name: true, client: true } },
        createdBy: { select: { id: true, name: true } },
        sentBackBy: { select: { id: true, name: true } },
        steps: { select: { workshopCheck: true, qualityCheck: true } },
      },
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
    });
    return plans.flatMap((p) => {
      const sentBackOpen = !!p.sentBackAt && p.updatedAt <= p.sentBackAt;
      const waitingFor = approves && !sentBackOpen && readyToApprove(p.steps) ? 'APPROVAL' as const
        : drafts && sentBackOpen && p.sentBackById !== actorId ? 'CHANGES' as const : null;
      if (!waitingFor) return [];
      return [{
        id: p.id, projectNumber: p.projectNumber, projectName: p.project.name, client: p.project.client,
        number: qcpNumber(p.projectNumber), revision: p.revision, item: p.item, waitingFor,
        createdBy: p.createdBy, updatedAt: p.updatedAt.toISOString(),
        sentBack: p.sentBackAt ? { note: p.sentBackNote ?? '', by: p.sentBackBy, at: p.sentBackAt.toISOString() } : null,
      }];
    });
  },

  /**
   * The plan on Afrinov's paper form (ADR-061): each column cleared shows its signer's initials, and the foot each
   * party's name, "Signed off in system", the date and telephone. Only the plan in force is printed: a draft isn't agreed yet,
   * and a superseded revision isn't worked to.
   * @throws {ApiError} NOT_FOUND; INVALID_STATE unless approved.
   */
  async print(id: string, opts: { blank?: boolean } = {}) {
    const p = await load(id);
    if (p.status !== QualityPlanStatus.APPROVED) {
      throw Errors.invalidState(p.status === QualityPlanStatus.DRAFT
        ? `Rev ${p.revision} is a draft: it is printed once the Workshop Manager approves it.`
        : `Rev ${p.revision} has been superseded: print the plan in force.`, { status: p.status });
    }
    const pdf = await printQcp(qcpPrintOf(p, opts));
    return { pdf, fileName: `${qcpNumber(p.projectNumber)} QCP Rev ${p.revision}${opts.blank ? ' to sign by hand' : ''}.pdf` };
  },

  /**
   * Clears a step's column on the plan in force (ADR-061): A by the Workshop Manager, B by the Quality Engineer, C by
   * a client's person given the project; only a column with a check, once; B and C only once any request for
   * inspection of the step is inspected (ADR-063). The signer may add a remark of their own (ADR-066). Audited on the plan.
   * @throws {ApiError} FORBIDDEN without the role (or, for a client, the project); VALIDATION_ERROR for a column with
   * no check; INVALID_STATE unless the plan in force of an open project, or while the step's inspection waits; CONFLICT when already cleared.
   */
  async signOff(stepId: string, party: QualityParty, actorId: string, remark: string | null = null) {
    return prisma.$transaction(async (tx) => {
      const found = await tx.qualityPlanStep.findUnique({ where: { id: stepId }, select: { planId: true } });
      if (!found) throw Errors.notFound('Plan step');
      const { plan, project } = await lockPlan(found.planId, tx);
      await refuseUnlessSigner(party, actorId, plan.projectNumber, tx);
      refuseUnlessInForce(plan, project);
      if (party === 'C') await refuseStepsNotInvited(tx, actorId, plan, new Set([stepId]));
      await signSteps(tx, plan, new Set([stepId]), party, actorId, remark);
      return shape(await load(plan.id, tx));
    });
  },

  /**
   * Signs several steps of the plan in force in one column at once (ADR-076), each as `signOff` would, with the same
   * remark if one is given: all of them or none. Any kind of check may be signed so.
   * @throws {ApiError} as `signOff`, naming the step refused; VALIDATION_ERROR for a step not on the plan, or none given.
   */
  async signMany(planId: string, party: QualityParty, stepIds: string[], actorId: string, remark: string | null = null) {
    return prisma.$transaction(async (tx) => {
      const { plan, project } = await lockPlan(planId, tx);
      await refuseUnlessSigner(party, actorId, plan.projectNumber, tx);
      refuseUnlessInForce(plan, project);
      const wanted = new Set(stepIds);
      if (wanted.size === 0) throw Errors.validation('Choose the steps to sign');
      const foreign = [...wanted].filter((id) => !plan.steps.some((s) => s.id === id));
      if (foreign.length > 0) throw Errors.validation(`${foreign.length === 1 ? 'A step chosen is' : `${foreign.length} steps chosen are`} not on Rev ${plan.revision}`);
      if (party === 'C') await refuseStepsNotInvited(tx, actorId, plan, wanted);
      await signSteps(tx, plan, wanted, party, actorId, remark);
      return shape(await load(plan.id, tx));
    }, { timeout: 30_000 });
  },

  /** Takes back a clearance given by mistake: only by whoever gave it, while the plan is in force and the project open. */
  async takeBack(stepId: string, party: QualityParty, actorId: string) {
    return prisma.$transaction(async (tx) => {
      const found = await tx.qualityPlanStep.findUnique({ where: { id: stepId }, select: { planId: true } });
      if (!found) throw Errors.notFound('Plan step');
      const { plan, project } = await lockPlan(found.planId, tx);
      refuseUnlessInForce(plan, project);
      const step = plan.steps.find((s) => s.id === stepId)!;
      const existing = await tx.qualityPlanSignOff.findUnique({ where: { stepId_party: { stepId, party } }, select: { id: true, signedById: true, remark: true } });
      if (!existing) throw Errors.notFound('Sign-off');
      if (existing.signedById !== actorId) throw Errors.forbidden('A clearance is taken back only by whoever gave it.');
      // ADR-075: B and C were signed on the strength of A.
      const after = takeBackRefusal((await loadStepForSigning(stepId, tx))!, party);
      if (after) throw Errors.invalidState(after);
      // Only while they may still sign the column: a client's person no longer given the project, or anyone whose role
      // changed, can't take it back.
      await refuseUnlessSigner(party, actorId, plan.projectNumber, tx);
      // ADR-086: a client's person who came by invite takes back only on the steps they are still invited to; a revoked
      // invite leaves what they signed in place.
      if (party === 'C') {
        const invited = await invitedStepsOf(tx, actorId, plan.projectNumber, plan.id);
        if (invited && !invited.has(stepId)) throw Errors.forbidden(`Step ${stepNumber(step)} is no longer one you are invited to: what you signed stays. Ask Afrinov if it needs changing.`);
      }
      await tx.qualityPlanSignOff.delete({ where: { id: existing.id } });
      await tx.auditLogEntry.create({ data: { actorId, action: 'UNSIGN', entityType: 'QualityPlan', entityId: plan.id, before: { step: stepNumber(step), party, ...(existing.remark ? { remark: existing.remark } : {}) } } });
      return shape(await load(plan.id, tx));
    });
  },

  /**
   * Sends a step back to the Afrinov Workshop (ADR-075): the Quality Engineer or the Workshop Manager (ADR-085), or the Director standing in (ADR-094), not satisfied with what column A cleared,
   * takes A's clearance back with a note of what to put right. Only while B is unsigned (and C, which follows A). Kept in
   * quality_step_send_backs with the clearance it took back, and audited on the plan.
   * @throws {ApiError} FORBIDDEN unless the Quality Engineer or the Workshop Manager (or the Director standing in); VALIDATION_ERROR without a note; INVALID_STATE unless the
   * plan in force of an open project, with A signed and B and C not.
   */
  async sendBackStep(stepId: string, note: string, actorId: string) {
    return prisma.$transaction(async (tx) => {
      const found = await tx.qualityPlanStep.findUnique({ where: { id: stepId }, select: { planId: true } });
      if (!found) throw Errors.notFound('Plan step');
      const { plan, project } = await lockPlan(found.planId, tx);
      if (!holdsAny(await rolesOf(actorId, tx), STEP_SEND_BACK_ROLES)) throw Errors.forbidden('A step is sent back to the workshop by the Quality Engineer or the Workshop Manager, or the Director standing in.');
      refuseUnlessInForce(plan, project);
      const step = plan.steps.find((s) => s.id === stepId)!;
      const said = text(note, 1000, 'The note');
      if (!said) throw Errors.validation('Say what the workshop is to put right');
      const offs = await tx.qualityPlanSignOff.findMany({ where: { stepId }, select: { id: true, party: true, signedById: true, signedAt: true, remark: true } });
      const a = offs.find((o) => o.party === 'A');
      if (!a) throw Errors.invalidState(`Step ${stepNumber(step)} isn't signed in column A: there is nothing to send back.`);
      const after = offs.filter((o) => o.party !== 'A').map((o) => o.party);
      if (after.length > 0) throw Errors.invalidState(`Step ${stepNumber(step)} is signed in column ${after.join(' and ')}: ${after.length > 1 ? 'those are' : 'that is'} taken back before it is sent back.`);
      await tx.qualityPlanSignOff.delete({ where: { id: a.id } });
      await tx.qualityStepSendBack.create({ data: { stepId, note: said, sentById: actorId, signedById: a.signedById, signedAt: a.signedAt, signedRemark: a.remark } });
      await tx.auditLogEntry.create({ data: { actorId, action: 'SEND_BACK_STEP', entityType: 'QualityPlan', entityId: plan.id, before: { step: stepNumber(step), party: 'A', signedById: a.signedById }, after: { step: stepNumber(step), note: said } } });
      return shape(await load(plan.id, tx));
    });
  },

  /**
   * What stops the project being completed on its quality plan, or null: a plan still a draft (approve or discard
   * it), or the plan in force with clearances still to sign (ADR-061). A project with no plan at all isn't held up.
   */
  async completionBlocker(projectNumber: string, db: Prisma.TransactionClient): Promise<string | null> {
    const plans = await db.qualityPlan.findMany({
      where: { projectNumber, status: { in: [QualityPlanStatus.APPROVED, QualityPlanStatus.DRAFT] } },
      select: { revision: true, status: true, signing: true, _count: { select: { handCopies: true } }, steps: { select: { workshopCheck: true, qualityCheck: true, clientCheck: true, signOffs: { select: { party: true } } } } },
    });
    const draft = plans.find((p) => p.status === QualityPlanStatus.DRAFT);
    if (draft) return `Its quality plan Rev ${draft.revision} is still a draft: approve it or discard it`;
    const inForce = plans.find((p) => p.status === QualityPlanStatus.APPROVED);
    // ADR-085: a plan signed by hand is cleared by its scan, whatever was signed in the system.
    if (inForce?.signing === QualityPlanSigning.HAND) {
      return inForce._count.handCopies > 0 ? null : `Its quality plan (Rev ${inForce.revision}) is signed by hand: upload its signed scan`;
    }
    if (inForce) {
      const { cleared, required } = progressOf(inForce.steps);
      if (cleared < required) return `Its quality plan (Rev ${inForce.revision}) has ${required - cleared} of ${required} clearances still to sign`;
    }
    return null;
  },

  /**
   * Chooses how a plan is signed (ADR-085): in the system, column by column, or by hand with its scan uploaded. The
   * Quality Engineer or the Workshop Manager, on a draft or the plan in force of an open project; a plan with a
   * hand-signed scan stays signed by hand (revise it to change). Clearances given in the system stay either way.
   * @throws {ApiError} FORBIDDEN without the role; INVALID_STATE for a superseded plan, a closed project, or a scan.
   */
  async setSigning(id: string, signing: QualityPlanSigning, actorId: string) {
    return prisma.$transaction(async (tx) => {
      if (!holdsAny(await rolesOf(actorId, tx), HAND_SIGNING_ROLES)) throw Errors.forbidden('How a plan is signed is chosen by the Quality Engineer or the Workshop Manager, or the Director standing in.');
      const { plan, project } = await lockPlan(id, tx);
      refuseClosedProject(project);
      if (plan.status === QualityPlanStatus.SUPERSEDED) throw Errors.invalidState(`Rev ${plan.revision} has been superseded: change the plan in force.`, { status: plan.status });
      if (plan.signing === signing) return shape(await load(id, tx));
      if (signing === QualityPlanSigning.SYSTEM && (await tx.qualityPlanHandCopy.count({ where: { planId: id } })) > 0) {
        throw Errors.invalidState(`Rev ${plan.revision}'s signed scan is uploaded: it stays signed by hand. Start a revision to sign it in the system.`);
      }
      await tx.qualityPlan.update({ where: { id }, data: { signing } });
      await tx.auditLogEntry.create({ data: { actorId, action: 'SET_SIGNING', entityType: 'QualityPlan', entityId: id, before: { signing: plan.signing }, after: { signing, revision: plan.revision } } });
      return shape(await load(id, tx));
    });
  },

  /**
   * Uploads the scan of the plan in force signed by hand (ADR-085): the Quality Engineer or the Workshop Manager, PDF,
   * JPEG or PNG up to 10 MB. It clears the plan the moment it is uploaded; a later scan takes its place in the pack.
   * @throws {ApiError} FORBIDDEN without the role; VALIDATION_ERROR for an empty, too large or unknown file; INVALID_STATE
   * unless the plan in force of an open project, signed by hand.
   */
  async uploadSigned(id: string, file: { fileName: string; data: Buffer }, actorId: string) {
    if (file.data.length === 0) throw Errors.validation('The file is empty');
    if (file.data.length > QUALITY_FILE_LIMIT) throw Errors.validation('A file is at most 10 MB');
    const contentType = sniffType(file.data);
    if (!contentType) throw Errors.validation('Attach the signed plan as a PDF, JPEG or PNG');
    const fileName = file.fileName.trim().slice(0, 200) || 'signed plan';
    return prisma.$transaction(async (tx) => {
      if (!holdsAny(await rolesOf(actorId, tx), HAND_SIGNING_ROLES)) throw Errors.forbidden('The signed plan is uploaded by the Quality Engineer or the Workshop Manager, or the Director standing in.');
      const { plan, project } = await lockPlan(id, tx);
      refuseUnlessInForce(plan, project);
      if (plan.signing !== QualityPlanSigning.HAND) throw Errors.invalidState(`Rev ${plan.revision} is signed in the system: choose "Signed by hand" first.`);
      const created = await tx.qualityPlanHandCopy.create({ data: { planId: id, fileName, contentType, size: file.data.length, data: new Uint8Array(file.data), uploadedById: actorId } });
      await tx.auditLogEntry.create({ data: { actorId, action: 'ADD_SIGNED_COPY', entityType: 'QualityPlan', entityId: id, after: { revision: plan.revision, fileId: created.id, fileName, size: created.size } } });
      return shape(await load(id, tx));
    });
  },

  /** A hand-signed scan, with its plan's project for deciding who may see it. */
  async getSignedCopy(copyId: string) {
    const c = await prisma.qualityPlanHandCopy.findUnique({ where: { id: copyId }, select: { fileName: true, contentType: true, data: true, plan: { select: { projectNumber: true } } } });
    if (!c) throw Errors.notFound('Signed plan');
    return c;
  },

  /** Throws a draft away: a revision not wanted, or a first plan started by mistake. */
  async discard(id: string, actorId: string) {
    return prisma.$transaction(async (tx) => {
      const { plan } = await lockPlan(id, tx);
      refuseUnlessDraft(plan);
      await tx.qualityPlan.delete({ where: { id } });
      await tx.auditLogEntry.create({
        data: { actorId, action: 'DISCARD', entityType: 'QualityPlan', entityId: id, before: asLog(plan, plan.steps.length) },
      });
      return { id, discarded: true as const };
    });
  },
};
