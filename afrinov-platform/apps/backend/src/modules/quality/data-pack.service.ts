// A project's data pack (ADR-052, its index ADR-053).
//
// The pack holds what its index says: the cover, the index page (the signed
// scan once uploaded), the Quality Control Plan as printed with its clearances
// signed in the system (ADR-061), then each applicable item of
// the index behind its divider, with the records filed under it
// (data-pack-index.service.ts decides which item a record goes under).
// Before generating, the gaps are listed: an unsigned index, clearances on the
// plan still to sign, an applicable item with nothing filed, a document with no
// file, a data book step with no record, an NCR still open, a concession still
// waiting, a record filed under an item the index no longer has as applicable. A pack is generated only once
// there are none, and every filed file can be read (ADR-083); each
// generation is a new version, kept with the index it used. The Quality
// Engineer reviews it and approves the latest version only with no gaps still, built from the
// signed index and the plan still in force, and nothing changed since; a
// later approval supersedes it.
import { Prisma, QualityPlanSigning, QualityPlanStatus } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { inTx } from '../../shared/tx.js';
import { Errors } from '../../shared/errors.js';
import { qcpNumber } from './qcp-template.js';
import { stepNumber } from './quality-steps.js';
import { printQcp } from './qcp-pdf.js';
import { qcpPrintFor } from './quality-plan.service.js';
import { progressOf } from './quality-sign-offs.js';
import { buildDataPackPdf, type PackFile, type PackRecord } from './data-pack-pdf.js';
import { indexNumber, inPack, initialAndSurname, itemOf, paperDate, unplacedKinds, type IndexItem } from './data-pack-index.service.js';
import { FORM_PAGES, SIGNED_FORMS, isTest } from './quality-record.service.js';
import { signaturesOf } from './inspection-readings.js';
import { approvalsOf, rejectionOf } from './concession-approvals.js';
import { printCoc, printConcession, printCylinderTest, printInspectionReport, type InspectionPart } from './forms-pdf.js';
import { attemptsOf, certificateOf, certificateScans, cylinderPages } from './cylinder-test.js';
import { flowPages } from './flow-test.js';
import { printFlowTest } from './flow-test-pdf.js';

/** The pack's number: AFRI-02A-<job>-06-05-14, the folder of the paper pack. */
export const packNumber = (projectNumber: string) => qcpNumber(projectNumber).replace(/-02$/, '-14');

const recordInclude = {
  // In the order uploaded, so the last signed copy is the latest.
  files: { select: { id: true, fileName: true, contentType: true, size: true, signedCopy: true }, orderBy: [{ uploadedAt: 'asc' as const }, { id: 'asc' as const }] },
  createdBy: { select: { name: true } },
  events: { where: { action: 'CLOSE' }, include: { actor: { select: { name: true } } }, orderBy: { at: 'desc' as const }, take: 1 },
} satisfies Prisma.QualityRecordInclude;

type RecordRow = Prisma.QualityRecordGetPayload<{ include: typeof recordInclude }>;


async function rolesOf(actorId: string, db: Prisma.TransactionClient | typeof prisma): Promise<string[]> {
  const user = await db.user.findUnique({ where: { id: actorId }, select: { roles: { select: { role: { select: { name: true } } } } } });
  return (user?.roles ?? []).map((r) => r.role.name);
}

/** The plan in force, the index in use (its draft when one is being made, else the signed one), and the records. */
async function gather(projectNumber: string, db: Prisma.TransactionClient | typeof prisma) {
  const project = await db.project.findUnique({ where: { projectNumber }, select: { projectNumber: true, name: true, client: true, active: true, status: true } });
  if (!project) throw Errors.notFound('Project');
  const plan = await db.qualityPlan.findFirst({
    where: { projectNumber, status: QualityPlanStatus.APPROVED },
    include: {
      steps: {
        orderBy: [{ stageNo: 'asc' }, { position: 'asc' }],
        include: {
          records: { where: { status: { notIn: ['WITHDRAWN', 'REJECTED'] }, kind: { not: 'INSPECTION_REQUEST' } }, select: { id: true } },
          signOffs: { select: { party: true } },
        },
      },
      // ADR-085: the latest scan of a plan signed by hand.
      handCopies: { select: { id: true, fileName: true, contentType: true, uploadedAt: true }, orderBy: { uploadedAt: 'desc' }, take: 1 },
    },
  });
  const indexes = await db.dataPackIndex.findMany({
    where: { projectNumber, status: { in: ['DRAFT', 'SIGNED'] } },
    select: { id: true, revision: true, status: true, items: true, signOffs: { select: { party: true, signerName: true, signedAt: true } } },
    orderBy: { revision: 'desc' },
  });
  const index = indexes.find((i) => i.status === 'DRAFT') ?? indexes.find((i) => i.status === 'SIGNED') ?? null;
  const records = await db.qualityRecord.findMany({ where: { projectNumber }, include: recordInclude, orderBy: [{ createdAt: 'asc' }, { number: 'asc' }] });
  return { project, plan, index, records };
}

type Gathered = Awaited<ReturnType<typeof gather>>;

/** Each item of the index with the records it holds, and the records no applicable item holds. */
function itemsOf(g: Gathered) {
  const items = (g.index?.items ?? []) as unknown as IndexItem[];
  const placed = new Map<string, RecordRow[]>();
  const outside: RecordRow[] = [];
  for (const r of g.records.filter(inPack)) {
    const item = itemOf(items, r);
    if (item && item.applicable) placed.set(item.key, [...(placed.get(item.key) ?? []), r]);
    else outside.push(r);
  }
  return { items: items.map((i) => ({ ...i, records: placed.get(i.key) ?? [] })), outside };
}

/**
 * A form not signed yet stays out of the pack and is a gap (ADR-079): a COC until its signed copy is uploaded, an
 * inspection report until its readings are submitted and signed, a pressure or flow test until its certificate is issued
 * and its signed scan uploaded (ADR-084, ADR-089; a pressure test closed before by its signed release is in).
 */
export const notSignedYet = (r: { kind: string; status: string; fields: unknown; files: Array<{ id: string; signedCopy: boolean }> }) =>
  (SIGNED_FORMS.includes(r.kind as (typeof SIGNED_FORMS)[number]) && !r.files.some((f) => f.signedCopy)) || (r.kind === 'INSPECTION_REPORT' && r.status === 'OPEN')
  || (isTest(r.kind) && (r.status !== 'CLOSED' || unsignedCertificate(r)));

/** A pressure or flow test whose certificate is issued but whose signed scan isn't uploaded yet (ADR-084). */
const unsignedCertificate = (r: { fields: unknown; files: Array<{ id: string; signedCopy: boolean }> }) => {
  const f = (r.fields ?? {}) as Record<string, unknown>;
  return !!certificateOf(f) && certificateScans(f, r.files).length === 0;
};

/** What is missing before the pack can be approved. */
function gapsOf(g: Gathered, { items, outside }: ReturnType<typeof itemsOf>): string[] {
  const gaps: string[] = [];
  if (!g.plan) return ['There is no approved quality plan.'];
  if (!g.index) return ['There is no data pack index yet: draft it from the template.'];
  // ADR-077: signed off in the system by Afrinov Quality; or, for a client who asks, on paper.
  if (g.index.status !== 'SIGNED') gaps.push(`Index Rev ${g.index.revision} is not signed off yet: the Quality Engineer signs it off as Afrinov Quality.`);
  // ADR-061: the plan is signed in the system, every column a step asks for; ADR-085: or by hand, cleared by its scan.
  if (g.plan.signing === QualityPlanSigning.HAND) {
    if (g.plan.handCopies.length === 0) gaps.push(`Quality plan Rev ${g.plan.revision} is signed by hand: its signed scan is not uploaded yet.`);
  } else {
    const { cleared, required } = progressOf(g.plan.steps);
    if (cleared < required) gaps.push(`Quality plan Rev ${g.plan.revision}: ${required - cleared} of ${required} clearances still to sign.`);
  }
  for (const i of items) {
    if (i.fixed || !i.applicable) continue;
    if (i.records.length === 0) gaps.push(`${i.name}: nothing filed`);
    for (const r of i.records) {
      if (r.kind === 'DOCUMENT' && r.files.length === 0) gaps.push(`${r.number} ${r.title}: no file`);
      // ADR-054: a form printed from the system goes in the pack as signed and stamped.
      if (SIGNED_FORMS.includes(r.kind) && !r.files.some((f) => f.signedCopy)) gaps.push(`${r.number}: signed copy not uploaded`);
      // ADR-064: measured and signed on screen; a report signed on paper before keeps its scan.
      if (r.kind === 'INSPECTION_REPORT' && r.status === 'OPEN') gaps.push(`${r.number}: readings not submitted`);
      if (r.kind === 'INSPECTION_REPORT' && r.status === 'PENDING') gaps.push(`${r.number}: waiting for review and approval`);
      // ADR-084: entered from its handwritten sheets, then certified.
      // Open again after a failed attempt, it waits for the failed items' retest (ADR-072).
      if (isTest(r.kind) && r.status === 'OPEN') {
        gaps.push(attemptsOf(r.fields as Record<string, unknown>).length > 0 ? `${r.number}: retest not submitted` : `${r.number}: results not submitted`);
      }
      if (isTest(r.kind) && r.status === 'PENDING') gaps.push(`${r.number}: certificate not issued`);
      if (isTest(r.kind) && r.status === 'CLOSED' && unsignedCertificate(r)) {
        gaps.push(`${r.number}: certificate ${certificateOf(r.fields as Record<string, unknown>)!.number} not signed yet: upload its signed copy`);
      }
    }
  }
  // Filed under an item this index doesn't have, or marks not applicable (a revision took it out): it would be left out.
  for (const r of outside) if (r.indexItemKey) gaps.push(`${r.number}: filed under an item that isn't applicable on Index Rev ${g.index.revision}: file it under another item`);
  for (const s of g.plan.steps) {
    if (s.dataBook && s.records.length === 0) gaps.push(`${stepNumber(s)} ${s.description}: no record for the data book`);
  }
  for (const r of g.records) {
    if (r.kind === 'NCR' && (r.status === 'OPEN' || r.status === 'CORRECTED')) gaps.push(`${r.number}: still open`);
    if (r.kind === 'CONCESSION' && r.status === 'PENDING') gaps.push(`${r.number}: waiting for approval`);
  }
  return gaps;
}

/** The last time anything the pack is made of changed: a record, a file, the plan's approval, a clearance or hand-signed scan of it, the index. */
async function lastChange(projectNumber: string, planId: string, db: Prisma.TransactionClient | typeof prisma): Promise<Date | null> {
  const [rec, ev, plan, signed, idx, scan] = await Promise.all([
    // A request for inspection isn't in the pack (ADR-063): its changes don't make a version stale.
    db.qualityRecord.aggregate({ where: { projectNumber, kind: { not: 'INSPECTION_REQUEST' } }, _max: { updatedAt: true } }),
    db.qualityRecordEvent.aggregate({ where: { record: { projectNumber, kind: { not: 'INSPECTION_REQUEST' } } }, _max: { at: true } }),
    db.qualityPlan.findUnique({ where: { id: planId }, select: { approvedAt: true } }),
    db.qualityPlanSignOff.aggregate({ where: { step: { planId } }, _max: { signedAt: true } }),
    db.dataPackIndex.aggregate({ where: { projectNumber }, _max: { updatedAt: true } }),
    db.qualityPlanHandCopy.aggregate({ where: { planId }, _max: { uploadedAt: true } }),
  ]);
  const dates = [rec._max.updatedAt, ev._max.at, plan?.approvedAt, signed._max.signedAt, idx._max.updatedAt, scan._max.uploadedAt].filter((d): d is Date => !!d);
  return dates.length ? new Date(Math.max(...dates.map((d) => d.getTime()))) : null;
}

const packSelect = {
  id: true, version: true, status: true, sections: true, gaps: true, pageCount: true, size: true, generatedAt: true, approvedAt: true, indexId: true,
  generatedBy: { select: { id: true, name: true } }, approvedBy: { select: { id: true, name: true } }, index: { select: { revision: true, status: true } },
} satisfies Prisma.DataPackSelect;

const packView = (p: Prisma.DataPackGetPayload<{ select: typeof packSelect }>) => ({
  id: p.id, version: p.version, status: p.status, sections: p.sections, gaps: p.gaps, pageCount: p.pageCount, size: p.size,
  index: p.index ? { revision: p.index.revision, signed: p.index.status !== 'DRAFT' } : null,
  generatedBy: p.generatedBy, generatedAt: p.generatedAt.toISOString(), approvedBy: p.approvedBy, approvedAt: p.approvedAt?.toISOString() ?? null,
});

export const DataPackService = {
  /** The index in use and the records under each item, what is missing, records outside the pack, and every version so far. */
  async overview(projectNumber: string) {
    const g = await gather(projectNumber, prisma);
    const packs = await prisma.dataPack.findMany({ where: { projectNumber }, orderBy: { version: 'desc' }, select: packSelect });
    const { items, outside } = itemsOf(g);
    return {
      projectNumber,
      number: packNumber(projectNumber),
      hasPlan: !!g.plan,
      index: g.index ? { id: g.index.id, number: indexNumber(projectNumber), revision: g.index.revision, status: g.index.status } : null,
      items: items.map((i) => ({
        key: i.key, name: i.name, fixed: i.fixed, applicable: i.applicable,
        records: i.records.map((r) => ({ id: r.id, number: r.number, title: r.title, kind: r.kind, files: r.files.length })),
      })),
      outside: outside.map((r) => ({ id: r.id, number: r.number, title: r.title, kind: r.kind })),
      // ADR-082: kinds of form no applicable item takes, so a record of one would be left out.
      unplaced: g.index ? unplacedKinds((g.index.items ?? []) as unknown as IndexItem[]) : [],
      gaps: gapsOf(g, itemsOf(g)),
      packs: packs.map(packView),
    };
  },

  /**
   * Generates the next version from the plan in force and the signed index, once nothing is missing (ADR-083): the
   * version is a draft the Quality Engineer reviews, then approves.
   * @throws {ApiError} FORBIDDEN unless the Quality Engineer; INVALID_STATE without an approved plan or an index, for a
   * closed project, or while anything is missing (`details.gaps`).
   */
  async generate(projectNumber: string, actorId: string, within?: Prisma.TransactionClient) {
    return inTx(within, async (tx) => {
      if (!(await rolesOf(actorId, tx)).includes('QUALITY_ENGINEER')) throw Errors.forbidden('The data pack is generated by the Quality Engineer.');
      await tx.$executeRaw`SELECT project_number FROM projects WHERE project_number = ${projectNumber} FOR UPDATE`;
      const g = await gather(projectNumber, tx);
      if (!g.project.active) throw Errors.invalidState(`Project ${projectNumber} is ${g.project.status.toLowerCase()}.`);
      if (!g.plan) throw Errors.invalidState('A data pack is generated from an approved quality plan.');
      if (!g.index) throw Errors.invalidState('Draft the data pack index first: the pack holds what it lists.');
      const placed = itemsOf(g);
      const { items } = placed;
      const gaps = gapsOf(g, placed);
      // ADR-083: generated only once nothing is missing, so every version is complete and ready to review.
      if (gaps.length > 0) throw Errors.invalidState(`Close what is missing before the data pack is generated: ${gaps.slice(0, 3).join('; ')}${gaps.length > 3 ? ` and ${gaps.length - 3} more` : ''}.`, { gaps });
      const actor = await tx.user.findUniqueOrThrow({ where: { id: actorId }, select: { name: true } });
      const last = await tx.dataPack.aggregate({ where: { projectNumber }, _max: { version: true } });
      const version = (last._max.version ?? 0) + 1;
      const fileIds = items.filter((i) => i.applicable).flatMap((i) => i.records.flatMap((r) => r.files.map((f) => f.id)));
      const fileData = new Map((await tx.qualityFile.findMany({ where: { id: { in: fileIds } }, select: { id: true, data: true } })).map((f) => [f.id, Buffer.from(f.data)]));
      const signedIndex = g.index.status === 'SIGNED'
        ? await tx.dataPackIndex.findUniqueOrThrow({ where: { id: g.index.id }, select: { signedFileName: true, signedContentType: true, signedData: true } })
        : null;
      /** An inspection report or concession signed on screen, as the system prints it with its signatures. */
      const printed = async (r: RecordRow): Promise<PackFile> => {
        const f = r.fields as Record<string, unknown>;
        const s = (v: unknown) => (typeof v === 'string' ? v : null);
        const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
        const data = r.kind === 'CYLINDER_TEST'
          ? await printCylinderTest({ number: r.number, pages: cylinderPages(f, r.status === 'OPEN') })
          : r.kind === 'FLOW_TEST'
          ? await printFlowTest({ number: r.number, projectNumber, blank: false, pages: flowPages(f, r.status === 'OPEN') })
          : r.kind === 'CONCESSION'
          ? await printConcession({ number: r.number, customer: g.project.client ?? '', supplier: s(f.supplier) ?? 'Afrinov (Pty) Ltd', orderNumber: s(f.orderNumber), drawingNumber: s(f.drawingNumber), description: s(f.description) ?? '', changes: list(f.changes), deviation: s(f.deviation) ?? '', reason: s(f.reason) ?? '', effect: s(f.effect) ?? 'None', affects: list(f.affects), requester: r.createdBy.name, approvals: approvalsOf(f), rejection: rejectionOf(f), status: r.status })
          : r.kind === 'COC'
          ? await printCoc({ certificateNumber: r.number, orderNumber: s(f.orderNumber), itemDescription: s(f.itemDescription), deliveryAddress: s(f.deliveryAddress), drawingNumber: s(f.drawingNumber), quantity: s(f.quantity), qualityRepresentative: r.createdBy.name, statement: s(f.statement) ?? '', issueDate: s(f.issueDate), partNumber: s(f.partNumber), remarks: s(f.remarks) })
          : await printInspectionReport({ documentNumber: r.number, revision: r.documentRevision ?? '0', projectNumber, date: s(f.inspectionDate) ?? '', variant: f.variant === 'EXTERNAL' ? 'EXTERNAL' : 'INTERNAL', drawingNumber: s(f.drawingNumber) ?? '', description: s(f.description) ?? '', qualityEngineer: s(f.qualityEngineer) ?? '', parts: (f.parts as InspectionPart[] | undefined) ?? [], signatures: signaturesOf(f), closedOn: r.status === 'CLOSED' ? s(f.closedOn) : null });
        return { fileName: `${r.number}.pdf`, contentType: 'application/pdf', data };
      };
      const packFiles = async (r: RecordRow): Promise<PackFile[]> => {
        const all = r.files.map((f) => ({ fileName: f.fileName, contentType: f.contentType, data: fileData.get(f.id) ?? Buffer.alloc(0), signedCopy: f.signedCopy }));
        // A concession approved on screen (ADR-062) prints with its approvals; one signed on paper before keeps its scan.
        if (!FORM_PAGES.includes(r.kind)) return all;
        // ADR-084, ADR-089: a pressure or flow test's certificate as signed by hand (its latest scan) first, then the handwritten sheet of
        // every attempt, in order, then the rest. Without a signed scan it stays out of the pack (a gap).
        const f = r.fields as Record<string, unknown>;
        if (isTest(r.kind) && certificateOf(f)) {
          const order = attemptsOf(f).flatMap((a) => a.sheetFiles ?? []);
          const byId = new Map<string, PackFile>(r.files.map((x, i) => [x.id, all[i]!]));
          const sheets = order.flatMap((id) => byId.get(id) ?? []);
          const scan = certificateScans(f, r.files).at(-1);
          // A sheet uploaded but never entered with an attempt isn't the test's record: it stays out.
          const rest = r.files.flatMap((x, i) => (order.includes(x.id) || x.signedCopy ? [] : [all[i]!]));
          return [...(scan ? [byId.get(scan.id)!] : []), ...sheets, ...rest];
        }
        const signed = all.filter((f) => f.signedCopy);
        // Signed on paper: the latest signed copy alone, never the unsigned page it was printed from (ADR-079); signed on
        // screen: the form as printed with its signatures. Then the other files.
        return [...(signed.length ? [signed.at(-1)!] : [await printed(r)]), ...all.filter((f) => !f.signedCopy)];
      };
      const filesOf = new Map<string, PackFile[]>();
      // What goes in: each applicable item's records, less the forms not signed yet (listed as gaps).
      const inThePack = items.map((i) => ({ ...i, records: i.records.filter((r) => !notSignedYet(r)) }));
      for (const i of inThePack) if (i.applicable) for (const r of i.records) filesOf.set(r.id, await packFiles(r));
      const toPack = (r: RecordRow): PackRecord => ({
        number: r.number, kind: r.kind, title: r.title, status: r.status, section: r.section, documentRevision: r.documentRevision,
        fields: r.fields as Record<string, unknown>, raisedBy: r.createdBy.name, raisedAt: r.createdAt.toISOString(),
        approvals: [
          ...r.events.map((e) => ({ label: 'Closed by', name: e.actor.name, at: e.at.toISOString() })),
        ],
        files: filesOf.get(r.id) ?? [],
        // The COC, pressure test, inspection report and concession are their own pages, signed or printed, not a list of fields.
        replaceForm: FORM_PAGES.includes(r.kind),
      });
      const plan = g.plan;
      // The plan's page: as printed, with the initials and names of those who cleared it in the system (ADR-061).
      const planPage: PackFile = { fileName: `${qcpNumber(projectNumber)}.pdf`, contentType: 'application/pdf', data: await printQcp(await qcpPrintFor(plan.id, tx)) };
      // ADR-085: a plan signed by hand goes in as the system prints it, then its latest signed scan.
      const scan = plan.signing === QualityPlanSigning.HAND ? plan.handCopies[0] : undefined;
      const handSigned: PackFile | null = scan
        ? { fileName: scan.fileName, contentType: scan.contentType, data: Buffer.from((await tx.qualityPlanHandCopy.findUniqueOrThrow({ where: { id: scan.id }, select: { data: true } })).data) }
        : null;
      const planSigned = handSigned ? true : (() => { const pr = progressOf(plan.steps); return pr.required > 0 && pr.cleared === pr.required; })();
      const generatedAt = new Date();
      const built = await buildDataPackPdf({
        packNumber: packNumber(projectNumber), version, generatedAt, generatedBy: actor.name,
        project: { number: projectNumber, name: g.project.name, client: g.project.client },
        index: {
          number: indexNumber(projectNumber), revision: g.index.revision,
          // Signed on paper: its scan. Otherwise the pack draws the form, with the sign-offs given so far (ADR-071).
          signedCopy: signedIndex?.signedData ? { fileName: signedIndex.signedFileName ?? 'signed index', contentType: signedIndex.signedContentType ?? 'application/pdf', data: Buffer.from(signedIndex.signedData) } satisfies PackFile : null,
          approvals: Object.fromEntries(g.index.signOffs.filter((o) => o.party === 'QUALITY').map((o) => [o.party, { name: initialAndSurname(o.signerName), date: paperDate(o.signedAt) }])),
        },
        plan: {
          number: qcpNumber(projectNumber), revision: plan.revision, item: plan.item, quantity: plan.quantity, clientOrderNumber: plan.clientOrderNumber,
          drawingNumber: plan.drawingNumber, drawingRevision: plan.drawingRevision, page: planPage, signed: planSigned, signedByHand: handSigned,
        },
        sections: inThePack.map((i) => ({ key: i.key, label: i.name, fixed: i.fixed, applicable: i.applicable, records: i.records.map(toPack) })),
      });
      // A filed file that could not be read would leave a version that can never be approved: refuse it instead.
      if (built.problems.length > 0) throw Errors.invalidState(`A file in the pack could not be read: ${built.problems.slice(0, 3).join('; ')}${built.problems.length > 3 ? ` and ${built.problems.length - 3} more` : ''}. Upload it again, then generate the pack.`, { gaps: built.problems });
      const created = await tx.dataPack.create({
        data: {
          projectNumber, planId: plan.id, indexId: g.index.id, version, generatedById: actorId, generatedAt,
          sections: inThePack.map((i) => ({ key: i.key, label: i.name, applicable: i.applicable, records: i.records.map((r) => r.number) })) as Prisma.InputJsonValue,
          gaps: [...gaps, ...built.problems] as Prisma.InputJsonValue,
          pageCount: built.pageCount, size: built.pdf.length, data: new Uint8Array(built.pdf),
        },
        select: packSelect,
      });
      await tx.auditLogEntry.create({ data: { actorId, action: 'GENERATE', entityType: 'DataPack', entityId: created.id, after: { version, index: g.index.revision, pageCount: built.pageCount, gaps: gaps.length + built.problems.length } } });
      return packView(created);
    });
  },

  /**
   * Approves the latest version: the Quality Engineer, with no gaps, built from the signed index and the plan still in
   * force, and nothing changed since it was generated. A pack approved before is superseded.
   */
  async approve(id: string, actorId: string) {
    return prisma.$transaction(async (tx) => {
      if (!(await rolesOf(actorId, tx)).includes('QUALITY_ENGINEER')) throw Errors.forbidden('The data pack is approved by the Quality Engineer.');
      const found = await tx.dataPack.findUnique({ where: { id }, select: { projectNumber: true } });
      if (!found) throw Errors.notFound('Data pack');
      await tx.$executeRaw`SELECT project_number FROM projects WHERE project_number = ${found.projectNumber} FOR UPDATE`;
      const pack = await tx.dataPack.findUniqueOrThrow({ where: { id }, select: { id: true, version: true, status: true, planId: true, indexId: true, projectNumber: true, generatedAt: true, gaps: true } });
      if (pack.status !== 'DRAFT') throw Errors.invalidState(`Version ${pack.version} is already ${pack.status.toLowerCase()}.`);
      const latest = await tx.dataPack.aggregate({ where: { projectNumber: pack.projectNumber }, _max: { version: true } });
      if (latest._max.version !== pack.version) throw Errors.invalidState(`Version ${latest._max.version} is newer: approve that one.`);
      const g = await gather(pack.projectNumber, tx);
      if (!g.plan || g.plan.id !== pack.planId) throw Errors.invalidState('The quality plan has been revised since this version was generated: generate it again.');
      if (!g.index || g.index.id !== pack.indexId) throw Errors.invalidState('The index has changed since this version was generated: generate it again.');
      // What the PDF was built with: a gap then, or a file that couldn't be read and stands as a page saying so.
      const builtWith = Array.isArray(pack.gaps) ? pack.gaps : [];
      if (builtWith.length > 0) throw Errors.invalidState(`Version ${pack.version} was generated with gaps or a file that couldn't be read (${builtWith.slice(0, 3).join('; ')}${builtWith.length > 3 ? ` and ${builtWith.length - 3} more` : ''}): put them right and generate it again.`, { gaps: builtWith });
      const gaps = gapsOf(g, itemsOf(g));
      if (gaps.length > 0) throw Errors.invalidState(`The pack still has gaps: ${gaps.slice(0, 3).join('; ')}${gaps.length > 3 ? ` and ${gaps.length - 3} more` : ''}.`, { gaps });
      const changed = await lastChange(pack.projectNumber, pack.planId, tx);
      if (changed && changed > pack.generatedAt) throw Errors.invalidState('Records, the signed plan or the index have changed since this version was generated: generate it again.');
      await tx.dataPack.updateMany({ where: { projectNumber: pack.projectNumber, status: 'APPROVED' }, data: { status: 'SUPERSEDED' } });
      const approved = await tx.dataPack.update({ where: { id }, data: { status: 'APPROVED', approvedById: actorId, approvedAt: new Date() }, select: packSelect });
      await tx.auditLogEntry.create({ data: { actorId, action: 'APPROVE', entityType: 'DataPack', entityId: id, after: { version: pack.version } } });
      return packView(approved);
    });
  },

  /** The pack's project, read without its PDF. */
  async projectOf(id: string) {
    const pack = await prisma.dataPack.findUnique({ where: { id }, select: { projectNumber: true } });
    if (!pack) throw Errors.notFound('Data pack');
    return pack.projectNumber;
  },

  async getPdf(id: string) {
    const pack = await prisma.dataPack.findUnique({ where: { id }, select: { projectNumber: true, version: true, data: true } });
    if (!pack) throw Errors.notFound('Data pack');
    return pack;
  },
};
