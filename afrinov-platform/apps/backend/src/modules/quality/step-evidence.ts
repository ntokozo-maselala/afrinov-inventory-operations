// What a step of the plan in force needs before each column is signed (ADR-073), on top of the check in the column
// (ADR-061) and the role of whoever signs:
// - a step that names a verification document is signed only once a record of it is on the step: a document with a
//   file, a certificate of conformance, an inspection report or a pressure test, not withdrawn or rejected; an NCR is
//   never evidence;
// - B and C sign after A, where the step asks A for anything;
// - B waits while an NCR raised on the step is open, and B and C while a request for inspection of it is (ADR-063).
// A step signed before the rule keeps its clearances: nothing here is checked again once a column is signed.
import type { Prisma, QualityCheck, QualityParty, QualityRecordKind, QualityRecordStatus } from '@prisma/client';

/** The kinds that show a step was done, with the document a DOCUMENT needs (a file). */
export const EVIDENCE_KINDS: readonly QualityRecordKind[] = ['DOCUMENT', 'COC', 'INSPECTION_REPORT', 'CYLINDER_TEST'];
const VOID: readonly QualityRecordStatus[] = ['WITHDRAWN', 'REJECTED'];
const NCR_OPEN: readonly QualityRecordStatus[] = ['OPEN', 'CORRECTED'];

export interface StepRecord { id: string; kind: QualityRecordKind; status: QualityRecordStatus; number: string; files: number }
export interface StepForSigning {
  number: string;
  verificationDocument: string | null;
  workshopCheck: QualityCheck | null;
  qualityCheck: QualityCheck | null;
  clientCheck: QualityCheck | null;
  records: StepRecord[];
  signed: QualityParty[];
}

/** The step names a verification document, so it is signed only with a record of it. */
export function needsEvidence(step: { verificationDocument: string | null }): boolean {
  return (step.verificationDocument ?? '').trim().length > 0;
}

/** The record shows the step was done: a kind that does, not withdrawn or rejected, and a document only with a file. */
export function isEvidence(r: Pick<StepRecord, 'kind' | 'status' | 'files'>): boolean {
  if (!EVIDENCE_KINDS.includes(r.kind) || VOID.includes(r.status)) return false;
  return r.kind !== 'DOCUMENT' || r.files > 0;
}

export function isOpenNcr(r: Pick<StepRecord, 'kind' | 'status'>): boolean {
  return r.kind === 'NCR' && NCR_OPEN.includes(r.status);
}

const COLUMN = { A: 'workshopCheck', B: 'qualityCheck', C: 'clientCheck' } as const;

/**
 * Why the party may not sign the step's column yet, or null. The column's check, the role and an earlier signature of
 * the same column are checked by the caller.
 */
export function signRefusal(step: StepForSigning, party: QualityParty): string | null {
  if (needsEvidence(step) && !step.records.some(isEvidence)) {
    return `Step ${step.number} names its verification document (${step.verificationDocument!.trim()}): it is signed once a record of it is on the step (a document, with its file; a COC; an inspection report or a pressure test).`;
  }
  if (party !== 'A' && step[COLUMN.A] !== null && !step.signed.includes('A')) {
    return `Step ${step.number} is signed in column ${party} once the Afrinov Workshop has signed column A.`;
  }
  if (party === 'B') {
    const ncr = step.records.find(isOpenNcr);
    if (ncr) return `Step ${step.number} has ${ncr.number} open: column B is signed once it is closed.`;
  }
  if (party !== 'A') {
    const request = step.records.find((r) => r.kind === 'INSPECTION_REQUEST' && r.status === 'OPEN');
    if (request) return `Step ${step.number} waits on ${request.number}: column ${party} is signed once its inspection report is closed.`;
  }
  return null;
}

/** Why the signer of column A may not take it back, or null: B and C stand on A's clearance. */
export function takeBackRefusal(step: { number: string; signed: QualityParty[] }, party: QualityParty): string | null {
  if (party !== 'A') return null;
  const after = step.signed.filter((p) => p !== 'A');
  return after.length > 0
    ? `Step ${step.number} is signed in column ${after.join(' and ')} on the strength of column A: ${after.length > 1 ? 'they are' : 'that is'} taken back first.`
    : null;
}

/**
 * Why the record may not be withdrawn (or, a document, lose its last file), or null: it is the only evidence of a
 * step that names its verification document and is signed in any column, whether signed before ADR-073 or after. A
 * step with no signature, or that names no verification document, doesn't hold it.
 */
export function evidenceHoldRefusal(record: Pick<StepRecord, 'id' | 'number'>, step: StepForSigning | null, after: 'withdrawn' | 'left without its file'): string | null {
  if (!step || !needsEvidence(step) || step.signed.length === 0) return null;
  const others = step.records.filter((r) => r.id !== record.id && isEvidence(r));
  if (others.length > 0) return null;
  const held = step.records.find((r) => r.id === record.id);
  if (!held || !isEvidence(held)) return null;
  return `${record.number} is the only record of step ${step.number}'s ${step.verificationDocument!.trim()}, and the step is signed in column ${step.signed.join(', ')}: file another record of it first, or have the step's clearances taken back, before it is ${after}.`;
}

const FOR_SIGNING = {
  id: true, stageNo: true, position: true, verificationDocument: true, workshopCheck: true, qualityCheck: true, clientCheck: true,
  records: { select: { id: true, kind: true, status: true, number: true, _count: { select: { files: true } } }, orderBy: { createdAt: 'asc' } },
  signOffs: { select: { party: true, signedBy: { select: { name: true } } } },
} satisfies Prisma.QualityPlanStepSelect;
type StepRow = Prisma.QualityPlanStepGetPayload<{ select: typeof FOR_SIGNING }>;

function forSigning(s: StepRow): StepForSigning {
  return {
    number: `${s.stageNo}.${s.position}`,
    verificationDocument: s.verificationDocument, workshopCheck: s.workshopCheck, qualityCheck: s.qualityCheck, clientCheck: s.clientCheck,
    records: s.records.map((r) => ({ id: r.id, kind: r.kind, status: r.status, number: r.number, files: r._count.files })),
    signed: s.signOffs.map((o) => o.party).sort(),
  };
}

/** The step as the rule reads it, inside the caller's transaction (which holds the project's row). */
export async function loadStepForSigning(stepId: string, db: Prisma.TransactionClient): Promise<StepForSigning | null> {
  const s = await db.qualityPlanStep.findUnique({ where: { id: stepId }, select: FOR_SIGNING });
  return s ? forSigning(s) : null;
}

/**
 * Several steps as the rule reads them, in one query (ADR-074's bulk sign), with who signed each column already
 * signed. Inside the caller's transaction, which holds the project's row.
 */
export async function loadStepsForSigning(stepIds: string[], db: Prisma.TransactionClient): Promise<Map<string, StepForSigning & { signedBy: Partial<Record<QualityParty, string>> }>> {
  const rows = await db.qualityPlanStep.findMany({ where: { id: { in: stepIds } }, select: FOR_SIGNING });
  return new Map(rows.map((s) => [s.id, { ...forSigning(s), signedBy: Object.fromEntries(s.signOffs.map((o) => [o.party, o.signedBy.name])) }]));
}

export interface StepForHold {
  id: string; number: string; description: string;
  workshopCheck: QualityCheck | null; qualityCheck: QualityCheck | null; clientCheck: QualityCheck | null;
  signed: QualityParty[];
}

/** A hold point: some column of the step is H. Released once every party asked to hold it has signed. */
export function isHoldReleased(step: StepForHold): boolean {
  return (['A', 'B', 'C'] as const).every((p) => step[COLUMN[p]] !== 'H' || step.signed.includes(p));
}

/**
 * The nearest hold point before the step, in the plan's order, not yet released, or null (ADR-074). Signing after it
 * is warned of, not refused: the workshop may be ahead of the paperwork.
 */
export function unreleasedHoldBefore(steps: StepForHold[], stepId: string): { number: string; description: string } | null {
  const at = steps.findIndex((s) => s.id === stepId);
  for (let i = at - 1; i >= 0; i--) {
    const s = steps[i]!;
    const hold = (['A', 'B', 'C'] as const).some((p) => s[COLUMN[p]] === 'H');
    if (hold && !isHoldReleased(s)) return { number: s.number, description: s.description };
  }
  return null;
}
