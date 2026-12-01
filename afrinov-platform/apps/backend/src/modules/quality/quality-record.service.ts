// A project's quality records (ADR-051, Quality Control Roadmap phase 4).
//
// The forms Afrinov fills, with the fields of its paper forms:
// - NCR (FORM-NCR-001): registered OPEN by Quality or the workshop, its
//   corrective action recorded (CORRECTED), then CLOSED by the Quality Engineer
//   once the action is effective, with the originator's satisfaction; an
//   action found not effective sends it back to OPEN. A project is completed
//   only with no NCR open.
// - Concession (FORM-AFRI-QAS-003, ADR-058): PENDING; printed, signed on paper
//   by two Quality Engineers (the form's Quality and Engineering rows), the
//   signed copy uploaded, then the Quality Engineer records it APPROVED or
//   REJECTED (with the reasons written on it) from that copy.
// - Technical query (FORM-AFRI-PRJ-009): OPEN, ANSWERED and CLOSED by the
//   Quality Engineer.
// - Certificate of Conformance: ISSUED by the Quality Engineer against the
//   approved plan. Hold points are kept on the paper plan (ADR-056).
// And the documents filed as they come (DOCUMENT, FILED): certificates,
// procedures, reports, photos and the client's signed copies, each in its data
// pack section. Any record may be WITHDRAWN with a reason: by whoever raised
// it while it is open, and by the Quality Engineer at any time.
//
// Files are PDF, JPEG or PNG of at most 10 MB, recognised by their first bytes,
// kept in the database. Every step of a record is a row of
// quality_record_events, only added; each change also goes to the audit log.
import { Prisma, QualityPlanStatus, type QualityDocumentSection, type QualityRecordKind, type QualityRecordStatus } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { inTx } from '../../shared/tx.js';
import { Errors } from '../../shared/errors.js';
import { stepNumber } from './quality-steps.js';
import { printCoc, printConcession, printInspectionReport, type InspectionPart } from './forms-pdf.js';

/**
 * An applicable item of the index the pack is built from (its draft while one is being made, else the signed one),
 * not one of its fixed items: a record filed anywhere else would be left out of the pack.
 */
async function checkIndexItem(projectNumber: string, key: string, tx: Prisma.TransactionClient) {
  const index = await tx.dataPackIndex.findFirst({ where: { projectNumber, status: { in: ['DRAFT', 'SIGNED'] } }, orderBy: [{ status: 'asc' }, { revision: 'desc' }], select: { items: true } });
  const item = ((index?.items ?? []) as Array<{ key: string; fixed?: string | null; applicable?: boolean }>).find((i) => i.key === key);
  if (!item || item.fixed) throw Errors.validation("That item is not on this project's data pack index");
  if (item.applicable === false) throw Errors.validation('That item of the index is marked not applicable: nothing is filed under it');
}

export const QUALITY_FILE_LIMIT = 10 * 1024 * 1024;

const PREFIX: Record<QualityRecordKind, string> = { NCR: 'NCR', CONCESSION: 'CR', TECHNICAL_QUERY: 'TQ', COC: 'AFRI-COC', DOCUMENT: 'DOC', INSPECTION_REPORT: 'DIR' };
const FIRST_STATUS: Record<QualityRecordKind, QualityRecordStatus> = { NCR: 'OPEN', CONCESSION: 'PENDING', TECHNICAL_QUERY: 'OPEN', COC: 'ISSUED', DOCUMENT: 'FILED', INSPECTION_REPORT: 'OPEN' };
/** Forms printed from the system and signed on paper, whose signed copy is uploaded (ADR-054). */
export const SIGNED_FORMS: QualityRecordKind[] = ['COC', 'INSPECTION_REPORT', 'CONCESSION'];
/** Still waiting on someone: an open NCR or query, a pending concession. */
export const OPEN_RECORD_STATUSES: QualityRecordStatus[] = ['OPEN', 'CORRECTED', 'PENDING', 'ANSWERED'];

export type RecordAction = 'CORRECT' | 'CLOSE' | 'APPROVE' | 'REJECT' | 'ANSWER' | 'WITHDRAW';

export interface CreateRecordInput {
  kind: QualityRecordKind;
  title?: string | null;
  stepId?: string | null;
  section?: QualityDocumentSection | null;
  documentRevision?: string | null;
  fields?: Record<string, unknown>;
  /** The data pack index item it is filed under (ADR-053); null: by its section or kind. */
  indexItemKey?: string | null;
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
    return {
      partNo, name: text(part.name, 200, `Part ${partNo}'s name`) ?? '',
      features: features.map((x, n) => {
        if (!isObject(x)) throw Errors.validation(`Row ${String.fromCharCode(65 + n)} of ${partNo} is not a row of the report`);
        const f = x;
        // A row may be left blank: printed empty for the floor to fill in, as the paper's rows A to L.
        return {
          feature: text(f.feature, 200, `Feature ${String.fromCharCode(65 + n)} of ${partNo}`) ?? '', nominal: text(f.nominal, 50, 'The nominal') ?? '', tolerance: text(f.tolerance, 50, 'The tolerance') ?? '',
          instrument: text(f.instrument, 100, 'The instrument') ?? '', instrumentId: text(f.instrumentId, 50, 'The instrument ID') ?? '',
        };
      }),
    };
  });
}

/** The form's fields as kept, and its title, checked by kind. */
function checkedFields(kind: QualityRecordKind, input: CreateRecordInput, defaults: { orderNumber: string | null; item: string; drawingNumber: string | null; quantity: string | null; client: string | null; actorName?: string | null }) {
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
    case 'COC':
      return {
        title: 'Certificate of Conformance',
        fields: {
          orderNumber: text(f.orderNumber, 100, 'The order number') ?? defaults.orderNumber,
          itemDescription: text(f.itemDescription, 300, 'The item description') ?? defaults.item,
          deliveryAddress: text(f.deliveryAddress, 500, 'The delivery address') ?? defaults.client,
          drawingNumber: text(f.drawingNumber, 100, 'The drawing number') ?? defaults.drawingNumber,
          quantity: text(f.quantity, 50, 'The quantity') ?? defaults.quantity,
          statement: text(f.statement, 1000, 'The statement') ?? 'This document certifies that the item(s) submitted and mentioned above were manufactured according to the approved drawing.',
        },
      };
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
          parts: checkedParts(f.parts),
          ...(f.disposition ? { disposition: f.disposition } : {}),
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
      include: { step: { select: { stageNo: true, position: true, description: true } }, _count: { select: { files: true } } },
      orderBy: [{ createdAt: 'asc' }, { number: 'asc' }],
    });
    return rows.map((r) => ({
      id: r.id, kind: r.kind, number: r.number, status: r.status, title: r.title, section: r.section, documentRevision: r.documentRevision, indexItemKey: r.indexItemKey,
      step: r.step ? { number: stepNumber(r.step), description: r.step.description } : null, stepId: r.stepId,
      files: r._count.files, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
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
   * Raises a record. NCRs, concessions, queries and documents by Quality or the workshop; a COC by the Quality
   * Engineer only. @throws {ApiError} FORBIDDEN; NOT_FOUND; INVALID_STATE for a closed project, or a COC without an approved plan.
   */
  async create(projectNumber: string, input: CreateRecordInput, actorId: string, within?: Prisma.TransactionClient) {
    return inTx(within, async (tx) => {
      const roles = await rolesOf(actorId, tx);
      if (input.kind === 'COC' ? !has(roles, 'QUALITY_ENGINEER') : !has(roles, 'QUALITY_ENGINEER', 'WORKSHOP_MANAGER')) {
        throw Errors.forbidden(input.kind === 'COC' ? 'A Certificate of Conformance is issued by the Quality Engineer.' : 'Quality records are raised by the Quality Engineer or the Workshop Manager.');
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
      if (input.indexItemKey) await checkIndexItem(projectNumber, input.indexItemKey, tx);
      const actor = await tx.user.findUnique({ where: { id: actorId }, select: { name: true } });
      const checked = checkedFields(input.kind, input, {
        orderNumber: plan?.clientOrderNumber ?? null, item: plan?.item ?? '', drawingNumber: plan?.drawingNumber ?? null, quantity: plan?.quantity ?? null, client: project.client,
        actorName: actor?.name ?? null,
      });
      const created = await tx.qualityRecord.create({
        data: {
          projectNumber, kind: input.kind, number: await nextNumber(projectNumber, input.kind, tx), status: FIRST_STATUS[input.kind],
          title: checked.title, stepId: step?.id ?? null,
          section: input.kind === 'DOCUMENT' ? input.section ?? null : null,
          documentRevision: input.kind === 'DOCUMENT' ? text(input.documentRevision, 20, 'The revision') : null,
          fields: checked.fields as Prisma.InputJsonValue, createdById: actorId,
          indexItemKey: input.indexItemKey ?? null,
        },
      });
      await event(tx, created.id, actorId, input.kind === 'COC' ? 'ISSUE' : input.kind === 'DOCUMENT' ? 'FILE' : input.kind === 'INSPECTION_REPORT' ? 'PREPARE' : 'RAISE', null, { number: created.number });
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
      const editable = r.kind === 'DOCUMENT' ? r.status === 'FILED' : (r.status === 'OPEN' || r.status === 'PENDING');
      if (!editable || r.kind === 'COC') throw Errors.invalidState(`${r.number} is ${r.status.toLowerCase()} and can no longer be changed.`);
      // What was signed is what stands: once its signed copy is in, a concession or inspection report is no longer changed.
      if ((r.kind === 'CONCESSION' || r.kind === 'INSPECTION_REPORT') && (await tx.qualityFile.count({ where: { recordId: id, signedCopy: true } })) > 0) {
        throw Errors.invalidState(r.kind === 'CONCESSION'
          ? `${r.number} has its signed copy: record the outcome from it, or withdraw it and raise another.`
          : `${r.number} has its signed copy: close it with the dispositions written on it, or withdraw it and prepare another.`);
      }
      const merged = { ...(r.fields as Record<string, unknown>), ...(input.fields ?? {}) };
      const plan = await tx.qualityPlan.findFirst({ where: { projectNumber: r.projectNumber, status: { not: 'SUPERSEDED' } } });
      const checked = checkedFields(r.kind, { kind: r.kind, title: input.title ?? r.title, section: r.section, fields: merged }, {
        orderNumber: plan?.clientOrderNumber ?? null, item: plan?.item ?? '', drawingNumber: plan?.drawingNumber ?? null, quantity: plan?.quantity ?? null, client: null,
      });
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
      const r = await tx.qualityRecord.findUnique({ where: { id }, select: { projectNumber: true, indexItemKey: true } });
      if (!r) throw Errors.notFound('Quality record');
      await lockProject(r.projectNumber, tx);
      if (!has(await rolesOf(actorId, tx), 'QUALITY_ENGINEER', 'WORKSHOP_MANAGER')) throw Errors.forbidden('Records are filed by the Quality Engineer or the Workshop Manager.');
      if (indexItemKey) await checkIndexItem(r.projectNumber, indexItemKey, tx);
      await tx.qualityRecord.update({ where: { id }, data: { indexItemKey } });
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

      switch (input.action) {
        case 'WITHDRAW': {
          if (r.status === 'WITHDRAWN') refuse('withdrawn again');
          if (!note) throw Errors.validation('Say why it is withdrawn');
          const ownOpen = r.createdById === actorId && (OPEN_RECORD_STATUSES.includes(r.status) || r.status === 'FILED');
          if (!qe && !ownOpen) throw Errors.forbidden('A record is withdrawn by whoever raised it while it is open, or by the Quality Engineer.');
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
            if (r.status !== 'OPEN') refuse('closed');
            if (!qe) throw Errors.forbidden('An inspection report is closed by the Quality Engineer.');
            const signed = await tx.qualityFile.count({ where: { recordId: id, signedCopy: true } });
            if (signed === 0) throw Errors.invalidState(`Upload the signed copy of ${r.number} first: it holds the measured sizes.`);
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
        // ADR-058: the outcome is the one signed on the form, recorded from its signed copy by the Quality Engineer.
        case 'APPROVE':
        case 'REJECT': {
          if (r.kind !== 'CONCESSION') throw Errors.validation('Only a concession is approved or rejected');
          if (r.status !== 'PENDING') refuse(input.action === 'APPROVE' ? 'approved' : 'rejected');
          if (!qe) throw Errors.forbidden('A concession\x27s outcome is recorded by the Quality Engineer, from its signed copy.');
          const signed = await tx.qualityFile.count({ where: { recordId: id, signedCopy: true } });
          if (signed === 0) throw Errors.invalidState(`Upload the signed copy of ${r.number} first: the outcome is the one signed on it.`);
          if (input.action === 'REJECT' && !note) throw Errors.validation('Give the reasons for rejecting it, as written on the form');
          data = { status: input.action === 'APPROVE' ? 'APPROVED' : 'REJECTED' };
          break;
        }
      }
      await tx.qualityRecord.update({ where: { id }, data });
      const reopened = input.action === 'CLOSE' && r.kind === 'NCR' ? (d.effective === false ? 'NOT_EFFECTIVE' : d.satisfied === false ? 'NOT_SATISFIED' : null) : null;
      await event(tx, id, actorId, reopened ?? input.action, note,
        input.action === 'CLOSE' && r.kind === 'NCR' ? { effective: d.effective, satisfied: d.satisfied } : undefined);
      return shape(await load(id, tx));
    });
  },

  /**
   * Adds a file to a record: PDF, JPEG or PNG, at most 10 MB. A signed copy (ADR-054) is the signed, stamped copy of a
   * COC, an open inspection report or a concession waiting for its outcome (ADR-058), printed from the system, and
   * takes the printed page's place in the data pack.
   */
  async addFile(id: string, file: { fileName: string; data: Buffer }, actorId: string, options: { signedCopy?: boolean } = {}) {
    if (file.data.length === 0) throw Errors.validation('The file is empty');
    if (file.data.length > QUALITY_FILE_LIMIT) throw Errors.validation('A file is at most 10 MB');
    const contentType = sniffType(file.data);
    if (!contentType) throw Errors.validation('Attach a PDF, JPEG or PNG');
    const fileName = text(file.fileName, 200, 'The file name') ?? 'file';
    return prisma.$transaction(async (tx) => {
      const r = await tx.qualityRecord.findUnique({ where: { id }, select: { projectNumber: true, status: true, number: true, kind: true } });
      if (!r) throw Errors.notFound('Quality record');
      await lockProject(r.projectNumber, tx);
      if (!has(await rolesOf(actorId, tx), 'QUALITY_ENGINEER', 'WORKSHOP_MANAGER')) throw Errors.forbidden('Files are added by the Quality Engineer or the Workshop Manager.');
      if (r.status === 'WITHDRAWN') throw Errors.invalidState(`${r.number} was withdrawn.`);
      const signedCopy = !!options.signedCopy;
      if (signedCopy) {
        if (!SIGNED_FORMS.includes(r.kind)) throw Errors.validation('A signed copy is uploaded for a Certificate of Conformance, an inspection report or a concession printed from the system');
        if (r.kind === 'INSPECTION_REPORT' && r.status !== 'OPEN') throw Errors.invalidState(`${r.number} is closed: its signed copy is kept.`);
        if (r.kind === 'CONCESSION' && r.status !== 'PENDING') throw Errors.invalidState(`${r.number} is ${r.status.toLowerCase()}: its signed copy is kept.`);
      }
      const created = await tx.qualityFile.create({ data: { recordId: id, fileName, contentType, size: file.data.length, data: new Uint8Array(file.data), uploadedById: actorId, signedCopy } });
      await event(tx, id, actorId, signedCopy ? 'ADD_SIGNED_COPY' : 'ADD_FILE', null, { fileId: created.id, fileName, size: created.size });
      return { id: created.id, fileName, contentType, size: created.size, signedCopy, uploadedAt: created.uploadedAt.toISOString() };
    });
  },

  /** The form printed from the system, to sign and stamp: a COC, an inspection report sheet or a concession request. */
  async print(id: string) {
    const r = await prisma.qualityRecord.findUnique({ where: { id }, select: { kind: true, number: true, projectNumber: true, documentRevision: true, fields: true, createdAt: true, createdBy: { select: { name: true } }, project: { select: { client: true } } } });
    if (!r) throw Errors.notFound('Quality record');
    const f = r.fields as Record<string, unknown>;
    const s = (v: unknown) => (typeof v === 'string' ? v : null);
    if (r.kind === 'COC') {
      const pdf = await printCoc({
        certificateNumber: r.number, orderNumber: s(f.orderNumber), itemDescription: s(f.itemDescription), deliveryAddress: s(f.deliveryAddress),
        drawingNumber: s(f.drawingNumber), quantity: s(f.quantity), qualityRepresentative: r.createdBy.name, statement: s(f.statement) ?? '',
      });
      return { pdf, fileName: `${r.number} Certificate of Conformance.pdf`, projectNumber: r.projectNumber };
    }
    if (r.kind === 'INSPECTION_REPORT') {
      const pdf = await printInspectionReport({
        documentNumber: r.number, revision: r.documentRevision ?? '0', projectNumber: r.projectNumber,
        date: s(f.inspectionDate) ?? '', variant: f.variant === 'EXTERNAL' ? 'EXTERNAL' : 'INTERNAL',
        drawingNumber: s(f.drawingNumber) ?? '', description: s(f.description) ?? '', qualityEngineer: s(f.qualityEngineer) ?? '',
        parts: (f.parts as InspectionPart[] | undefined) ?? [],
      });
      return { pdf, fileName: `${r.number} Dimensional Inspection Report.pdf`, projectNumber: r.projectNumber };
    }
    if (r.kind === 'CONCESSION') {
      const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
      const pdf = await printConcession({
        number: r.number, customer: r.project.client ?? '', supplier: s(f.supplier) ?? 'Afrinov (Pty) Ltd', orderNumber: s(f.orderNumber),
        drawingNumber: s(f.drawingNumber), description: s(f.description) ?? '', changes: list(f.changes), deviation: s(f.deviation) ?? '',
        reason: s(f.reason) ?? '', effect: s(f.effect) ?? 'None', affects: list(f.affects), requester: s(f.requester),
      });
      return { pdf, fileName: `${r.number} Concession Request.pdf`, projectNumber: r.projectNumber };
    }
    throw Errors.validation('Only a Certificate of Conformance, an inspection report or a concession is printed to sign');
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
      const f = await tx.qualityFile.findUnique({ where: { id: fileId }, select: { id: true, fileName: true, uploadedById: true, record: { select: { id: true, projectNumber: true, status: true, number: true } } } });
      if (!f) throw Errors.notFound('File');
      await lockProject(f.record.projectNumber, tx);
      if (f.uploadedById !== actorId && !has(await rolesOf(actorId, tx), 'QUALITY_ENGINEER')) throw Errors.forbidden('A file is removed by whoever added it, or by the Quality Engineer.');
      if (!(OPEN_RECORD_STATUSES.includes(f.record.status) || f.record.status === 'FILED')) throw Errors.invalidState(`${f.record.number} is ${f.record.status.toLowerCase()}: its files are kept.`);
      await tx.qualityFile.delete({ where: { id: fileId } });
      await event(tx, f.record.id, actorId, 'REMOVE_FILE', null, { fileId, fileName: f.fileName });
      return { id: fileId, removed: true as const };
    });
  },

  /** NCRs still open on a project (a project is completed only with none, ADR-051). */
  async openNcrs(projectNumber: string, db: Prisma.TransactionClient): Promise<number> {
    return db.qualityRecord.count({ where: { projectNumber, kind: 'NCR', status: { in: ['OPEN', 'CORRECTED'] } } });
  },

  /** What waits on the Quality Engineer: concessions to sign and decide, queries to answer or close, NCRs to close. */
  async waitingFor(actorId: string) {
    const roles = await rolesOf(actorId, prisma as unknown as Prisma.TransactionClient);
    if (!has(roles, 'QUALITY_ENGINEER')) return [];
    const rows = await prisma.qualityRecord.findMany({
      where: {
        OR: [{ kind: 'CONCESSION', status: 'PENDING' }, { kind: 'NCR', status: 'CORRECTED' }, { kind: 'TECHNICAL_QUERY', status: { in: ['OPEN', 'ANSWERED'] } }],
        project: { active: true },
      },
      include: { project: { select: { name: true } }, files: { where: { signedCopy: true }, select: { id: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((r) => ({
      id: r.id, projectNumber: r.projectNumber, projectName: r.project.name, kind: r.kind, number: r.number, status: r.status, title: r.title,
      waitingFor: r.kind === 'CONCESSION'
        ? (r.files.length > 0 ? 'The outcome, from the signed copy' : 'Printing, signing and the signed copy')
        : r.kind === 'NCR' ? 'Closing' : r.status === 'OPEN' ? 'An answer' : 'Closing',
      createdAt: r.createdAt.toISOString(),
    }));
  },

  /** On approving a revision: moves records on the superseded plan's steps to the same steps of the new one. */
  async moveToRevision(stepPairs: Array<{ from: string; to: string }>, tx: Prisma.TransactionClient) {
    for (const p of stepPairs) await tx.qualityRecord.updateMany({ where: { stepId: p.from }, data: { stepId: p.to } });
  },
};
