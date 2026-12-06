// The data pack index (ADR-053): what a project's data pack will hold, agreed
// on paper before the pack is compiled, as AFRI-1404's was.
//
// A default list of items is built in (migration 82, AFRI-1404's index); it
// isn't edited in the app. Each project's index starts as a copy of it (Rev 0, a draft) and is edited for the job: items
// added, renamed, reordered, marked applicable or not. It is printed on
// Afrinov's form, signed by the Workshop and Quality and stamped, and the scan
// is uploaded, which signs it; that scan is the index page of every pack built
// from it. A signed index changes only by a new revision, drafted beside it,
// which supersedes it once its own signed copy is uploaded.
//
// ADR-071: the index is signed off in the system instead. A Quality Engineer
// signs off as Afrinov Quality, which locks the draft; then the Workshop
// Manager, or the Director standing in, signs off as Afrinov Workshop, which
// signs it. Two different people. Each sign-off keeps the signer's name and
// role, an optional remark, and a SHA-256 of the items signed off. The
// Workshop may send the draft back with what to change, which takes back
// Quality's sign-off. Printed, the index shows the names, "Signed off in
// Afrinov OMS" and the dates. A signed copy uploaded still signs an index, for
// a client who asks for one signed on paper.
//
// Records are filed under an item by its key, which stays the same across
// revisions; a record not filed under one goes under the item whose default
// section (documents) or kinds (forms) match it. The Index and QCP items are
// fixed: always in the pack, drawn by the system.
import { createHash, randomUUID } from 'node:crypto';
import { Prisma, type QualityDocumentSection } from '@prisma/client';
import PDFDocument from 'pdfkit';
import { prisma } from '../../shared/db.js';
import { inTx } from '../../shared/tx.js';
import { Errors } from '../../shared/errors.js';
import { QUALITY_FILE_LIMIT, sniffType } from './quality-record.service.js';
import { logo } from './forms-pdf.js';
import { saDayOf } from '../../shared/dates.js';

export const DOCUMENT_SECTIONS: QualityDocumentSection[] = ['DRAWING', 'MATERIAL_CERTIFICATE', 'WELDING', 'NDE', 'INSPECTION', 'STRESS_RELIEF', 'TEST', 'CLIENT_SIGNED', 'PICTURE', 'OTHER'];
export const FORM_KINDS = ['NCR', 'CONCESSION', 'TECHNICAL_QUERY', 'COC', 'INSPECTION_REPORT', 'CYLINDER_TEST'] as const;
export type FixedItem = 'INDEX' | 'QCP';

export interface IndexItem {
  key: string;
  name: string;
  fixed: FixedItem | null;
  applicable: boolean;
  defaultSection: QualityDocumentSection | null;
  defaultKinds: string[];
}

export interface ItemInput {
  key?: string | null;
  name: string;
  fixed?: FixedItem | null;
  applicable?: boolean;
  defaultSection?: QualityDocumentSection | null;
  defaultKinds?: string[];
}

/** The index's number: AFRI-02A-<job>-06-05-01, the paper index's folder. */
export const indexNumber = (projectNumber: string) => `AFRI-02A-${projectNumber.replace(/^AFRI-/i, '')}-06-05-01`;

async function rolesOf(actorId: string, db: Prisma.TransactionClient | typeof prisma): Promise<string[]> {
  const user = await db.user.findUnique({ where: { id: actorId }, select: { roles: { select: { role: { select: { name: true } } } } } });
  return (user?.roles ?? []).map((r) => r.role.name);
}

/** The two rows of the index's approval block (ADR-071): Afrinov Quality signs off first, then Afrinov Workshop. */
export type IndexParty = 'QUALITY' | 'WORKSHOP';
export const INDEX_PARTIES: IndexParty[] = ['QUALITY', 'WORKSHOP'];
export const INDEX_PARTY_LABEL: Record<IndexParty, string> = { QUALITY: 'Afrinov Quality', WORKSHOP: 'Afrinov Workshop' };
const ROLE_LABEL: Record<string, string> = { QUALITY_ENGINEER: 'Quality Engineer', WORKSHOP_MANAGER: 'Workshop Manager', DIRECTOR: 'Director' };
/** Who signs off as Afrinov Workshop: the Workshop Manager, or the Director standing in, as for approving a plan. */
const WORKSHOP_SIGNERS = ['WORKSHOP_MANAGER', 'DIRECTOR'];

/** JSON with its keys sorted, so the same items give the same text however the database orders them. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v as Record<string, unknown>).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

/** The SHA-256 of an index's items, kept with each sign-off (ADR-071): what was signed off. */
export const itemsHashOf = (items: unknown) => createHash('sha256').update(canonical(items)).digest('hex');

/** "P. Mahlangu": the initial and surname, as the paper's approval block has them. */
export function initialAndSurname(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return words[0] ?? '';
  return `${words[0]![0]!.toUpperCase()}. ${words.at(-1)}`;
}

/** 28/11/2026, in South African time. */
const paperDate = (at: Date) => saDayOf(at).split('-').reverse().join('/');

async function requireQualityEngineer(actorId: string, db: Prisma.TransactionClient, what: string) {
  if (!(await rolesOf(actorId, db)).includes('QUALITY_ENGINEER')) throw Errors.forbidden(`${what} by the Quality Engineer.`);
}

/**
 * The items as kept: names given, the Index and QCP items there once each and always applicable, and no section or
 * kind the default of two items, so every record has one place to go.
 */
export function checkedItems(items: ItemInput[], keep: (i: ItemInput) => string = () => randomUUID()): IndexItem[] {
  if (items.length === 0) throw Errors.validation('The index needs its items');
  if (items.length > 60) throw Errors.validation('An index has at most 60 items');
  const out = items.map((i, n): IndexItem => {
    const name = i.name?.trim() ?? '';
    if (!name) throw Errors.validation(`Item ${n + 1} needs a description`);
    if (name.length > 200) throw Errors.validation(`Item ${n + 1}'s description is too long: at most 200 characters`);
    if (i.fixed && i.fixed !== 'INDEX' && i.fixed !== 'QCP') throw Errors.validation(`Item ${n + 1} is fixed as INDEX or QCP only`);
    if (i.defaultSection && !DOCUMENT_SECTIONS.includes(i.defaultSection)) throw Errors.validation(`Item ${n + 1}'s section is not a data pack section`);
    const kinds = [...new Set(i.defaultKinds ?? [])];
    if (kinds.some((k) => !(FORM_KINDS as readonly string[]).includes(k))) throw Errors.validation(`Item ${n + 1}'s forms are NCR, CONCESSION, TECHNICAL_QUERY, COC, INSPECTION_REPORT or CYLINDER_TEST`);
    return {
      key: keep(i), name, fixed: i.fixed ?? null,
      // The index and the plan are always in the pack.
      applicable: i.fixed ? true : i.applicable ?? true,
      defaultSection: i.fixed ? null : i.defaultSection ?? null,
      defaultKinds: i.fixed ? [] : kinds,
    };
  });
  for (const f of ['INDEX', 'QCP'] as const) {
    const n = out.filter((i) => i.fixed === f).length;
    if (n !== 1) throw Errors.validation(`The index has ${f === 'INDEX' ? 'the Index' : 'the Quality Control Plan'} as an item once (found ${n})`);
  }
  const sections = out.map((i) => i.defaultSection).filter(Boolean);
  if (new Set(sections).size !== sections.length) throw Errors.validation('Each data pack section is the default of one item at most');
  const kinds = out.flatMap((i) => i.defaultKinds);
  if (new Set(kinds).size !== kinds.length) throw Errors.validation('Each kind of form is the default of one item at most');
  if (new Set(out.map((i) => i.key)).size !== out.length) throw Errors.validation('Two items share a key');
  return out;
}

/** The item a record goes under in this index: the one it was filed under, else the one its section or kind defaults to. */
export function itemOf(items: IndexItem[], r: { kind: string; section: string | null; indexItemKey: string | null }): IndexItem | null {
  if (r.indexItemKey) {
    const chosen = items.find((i) => i.key === r.indexItemKey && !i.fixed);
    if (chosen) return chosen;
  }
  if (r.kind === 'DOCUMENT') return items.find((i) => !i.fixed && i.defaultSection === r.section) ?? null;
  const byKind = items.find((i) => !i.fixed && i.defaultKinds.includes(r.kind));
  // An inspection report goes with the visual and dimensional reports on an index made before it was a kind (ADR-054).
  if (!byKind && r.kind === 'INSPECTION_REPORT') return items.find((i) => !i.fixed && i.defaultSection === 'INSPECTION') ?? null;
  // A cylinder test goes with the test reports on an index made before it was a kind (ADR-065).
  if (!byKind && r.kind === 'CYLINDER_TEST') return items.find((i) => !i.fixed && i.defaultSection === 'TEST') ?? null;
  return byKind ?? null;
}

type SignOffRow = { party: string; signedById: string; signerName: string; signerRole: string; remark: string | null; signedAt: Date };

const view = (x: {
  id: string; projectNumber: string; revision: number; status: string; items: unknown; createdAt: Date; updatedAt: Date;
  signedFileName: string | null; signedContentType: string | null; signedSize: number | null; signedUploadedAt: Date | null;
  createdBy: { id: string; name: string }; signedUploadedBy: { id: string; name: string } | null;
  sentBackNote: string | null; sentBackAt: Date | null; sentBackBy: { id: string; name: string } | null;
  signOffs: SignOffRow[];
}) => {
  const signOffs = Object.fromEntries(x.signOffs.map((o) => [o.party, {
    by: { id: o.signedById, name: o.signerName }, role: o.signerRole, roleLabel: ROLE_LABEL[o.signerRole] ?? o.signerRole,
    initialAndSurname: initialAndSurname(o.signerName), at: o.signedAt.toISOString(), remark: o.remark,
  }])) as Partial<Record<IndexParty, { by: { id: string; name: string }; role: string; roleLabel: string; initialAndSurname: string; at: string; remark: string | null }>>;
  return {
    id: x.id, number: indexNumber(x.projectNumber), projectNumber: x.projectNumber, revision: x.revision, status: x.status,
    items: x.items as IndexItem[], createdBy: x.createdBy, createdAt: x.createdAt.toISOString(), updatedAt: x.updatedAt.toISOString(),
    signedCopy: x.signedUploadedAt ? { fileName: x.signedFileName, contentType: x.signedContentType, size: x.signedSize, uploadedBy: x.signedUploadedBy, uploadedAt: x.signedUploadedAt.toISOString() } : null,
    // ADR-071: signed off in the system, or signed on paper and its scan uploaded.
    signOffs,
    signedIn: x.status === 'DRAFT' ? null : x.signedUploadedAt ? 'PAPER' as const : signOffs.WORKSHOP ? 'SYSTEM' as const : null,
    // The latest send-back, shown on the draft until Quality signs it off again.
    sentBack: x.status === 'DRAFT' && x.sentBackAt && !signOffs.QUALITY ? { note: x.sentBackNote ?? '', by: x.sentBackBy, at: x.sentBackAt.toISOString() } : null,
  };
};

/** When an index was signed: its scan uploaded, or the Workshop's sign-off. */
const signedAtOf = (x: { signedUploadedAt: Date | null; signOffs: SignOffRow[] }) =>
  (x.signedUploadedAt ?? x.signOffs.find((o) => o.party === 'WORKSHOP')?.signedAt)?.toISOString() ?? null;

const select = {
  id: true, projectNumber: true, revision: true, status: true, items: true, createdAt: true, updatedAt: true,
  signedFileName: true, signedContentType: true, signedSize: true, signedUploadedAt: true,
  createdBy: { select: { id: true, name: true } }, signedUploadedBy: { select: { id: true, name: true } },
  sentBackNote: true, sentBackAt: true, sentBackBy: { select: { id: true, name: true } },
  signOffs: { select: { party: true, signedById: true, signerName: true, signerRole: true, remark: true, signedAt: true }, orderBy: { signedAt: 'asc' } },
} satisfies Prisma.DataPackIndexSelect;

export type DataPackIndexView = ReturnType<typeof view>;

/** Holds the project's row, then reads the index; a completed or cancelled project's index no longer changes. */
async function lockIndex(id: string, tx: Prisma.TransactionClient) {
  const found = await tx.dataPackIndex.findUnique({ where: { id }, select: { projectNumber: true } });
  if (!found) throw Errors.notFound('Data pack index');
  await tx.$executeRaw`SELECT project_number FROM projects WHERE project_number = ${found.projectNumber} FOR UPDATE`;
  const project = await tx.project.findUniqueOrThrow({ where: { projectNumber: found.projectNumber }, select: { active: true, status: true } });
  if (!project.active) throw Errors.invalidState(`Project ${found.projectNumber} is ${project.status.toLowerCase()}: its data pack index no longer changes.`);
  return tx.dataPackIndex.findUniqueOrThrow({ where: { id } });
}

const audit = (tx: Prisma.TransactionClient, actorId: string, action: string, entityId: string, after: Record<string, unknown>) =>
  tx.auditLogEntry.create({ data: { actorId, action, entityType: 'DataPackIndex', entityId, after: after as Prisma.InputJsonValue } });

export const DataPackIndexService = {
  /** A project's signed index, its draft, and every revision. */
  async forProject(projectNumber: string) {
    const project = await prisma.project.findUnique({ where: { projectNumber }, select: { projectNumber: true } });
    if (!project) throw Errors.notFound('Project');
    const all = await prisma.dataPackIndex.findMany({ where: { projectNumber }, select, orderBy: { revision: 'desc' } });
    const signed = all.find((x) => x.status === 'SIGNED');
    const draft = all.find((x) => x.status === 'DRAFT');
    return {
      projectNumber, number: indexNumber(projectNumber),
      signed: signed ? view(signed) : null, draft: draft ? view(draft) : null,
      revisions: all.map((x) => ({ id: x.id, revision: x.revision, status: x.status, signedAt: signedAtOf(x) })),
    };
  },

  async projectOf(id: string) {
    const x = await prisma.dataPackIndex.findUnique({ where: { id }, select: { projectNumber: true } });
    if (!x) throw Errors.notFound('Data pack index');
    return x.projectNumber;
  },

  /** Drafts a project's first index (Rev 0) from the default template. */
  async create(projectNumber: string, actorId: string, within?: Prisma.TransactionClient) {
    return inTx(within, async (tx) => {
      await requireQualityEngineer(actorId, tx, 'The data pack index is drafted');
      await tx.$executeRaw`SELECT project_number FROM projects WHERE project_number = ${projectNumber} FOR UPDATE`;
      const project = await tx.project.findUnique({ where: { projectNumber }, select: { active: true, status: true } });
      if (!project) throw Errors.notFound('Project');
      if (!project.active) throw Errors.invalidState(`Project ${projectNumber} is ${project.status.toLowerCase()}.`);
      if (await tx.dataPackIndex.count({ where: { projectNumber } })) throw Errors.conflict(`Project ${projectNumber} already has a data pack index: open it, or start a new revision.`);
      const template = await tx.dataPackIndexTemplateItem.findMany({ orderBy: { position: 'asc' } });
      const items = checkedItems(template.map((t) => ({ name: t.name, fixed: t.fixed as FixedItem | null, applicable: true, defaultSection: t.defaultSection, defaultKinds: t.defaultKinds })));
      const created = await tx.dataPackIndex.create({ data: { projectNumber, revision: 0, items: items as unknown as Prisma.InputJsonValue, createdById: actorId }, select });
      await audit(tx, actorId, 'CREATE', created.id, { revision: 0, items: items.length });
      return view(created);
    });
  },

  /**
   * Changes a draft's items, in order. Keys of items kept stay, so records filed under them stay; the Index and QCP
   * items stay what they are, a new item is never fixed, and an item with records filed under it isn't taken out.
   */
  async update(id: string, items: ItemInput[], actorId: string) {
    return prisma.$transaction(async (tx) => {
      await requireQualityEngineer(actorId, tx, 'The data pack index is changed');
      const idx = await lockIndex(id, tx);
      if (idx.status !== 'DRAFT') throw Errors.invalidState(`Rev ${idx.revision} is ${idx.status.toLowerCase()}: start a new revision to change it.`);
      // ADR-071: Quality's sign-off locks the draft; what was signed off isn't changed under it.
      if (await tx.dataPackIndexSignOff.count({ where: { indexId: id } })) throw Errors.invalidState(`Afrinov Quality has signed off Rev ${idx.revision}: take the sign-off back to change it.`);
      const before = new Map((idx.items as unknown as IndexItem[]).map((i) => [i.key, i]));
      const given = items.map((i) => {
        const was = i.key ? before.get(i.key) : undefined;
        if (!was && i.fixed) throw Errors.validation(`${i.name?.trim() || 'A new item'} can't be added as the Index or the QCP: they are on the index already`);
        return { ...i, fixed: was ? was.fixed : null };
      });
      const checked = checkedItems(given, (i) => (i.key && before.has(i.key) ? i.key : randomUUID()));
      const removed = [...before.values()].filter((b) => !checked.some((c) => c.key === b.key));
      if (removed.length > 0) {
        const filed = await tx.qualityRecord.findMany({ where: { projectNumber: idx.projectNumber, indexItemKey: { in: removed.map((r) => r.key) } }, select: { number: true, indexItemKey: true } });
        if (filed.length > 0) {
          const item = removed.find((r) => r.key === filed[0]!.indexItemKey)!;
          throw Errors.invalidState(`${item.name} has ${filed.map((f) => f.number).slice(0, 3).join(', ')}${filed.length > 3 ? ` and ${filed.length - 3} more` : ''} filed under it: file ${filed.length === 1 ? 'it' : 'them'} under another item before taking it out, or mark it not applicable.`);
        }
      }
      const updated = await tx.dataPackIndex.update({ where: { id }, data: { items: checked as unknown as Prisma.InputJsonValue }, select });
      await audit(tx, actorId, 'UPDATE', id, { items: checked.map((i) => `${i.name}${i.applicable ? '' : ' (not applicable)'}`) });
      return view(updated);
    });
  },

  /** Starts a new revision of the signed index, as a draft copy; the signed one stays in force until it is signed. */
  async revise(id: string, actorId: string, within?: Prisma.TransactionClient) {
    return inTx(within, async (tx) => {
      await requireQualityEngineer(actorId, tx, 'The data pack index is revised');
      const idx = await lockIndex(id, tx);
      if (idx.status !== 'SIGNED') throw Errors.invalidState(idx.status === 'DRAFT' ? `Rev ${idx.revision} is still a draft: edit it instead.` : `Rev ${idx.revision} has been superseded.`);
      if (await tx.dataPackIndex.count({ where: { projectNumber: idx.projectNumber, status: 'DRAFT' } })) throw Errors.invalidState('A revision is already being drafted.');
      const last = await tx.dataPackIndex.aggregate({ where: { projectNumber: idx.projectNumber }, _max: { revision: true } });
      const created = await tx.dataPackIndex.create({
        data: { projectNumber: idx.projectNumber, revision: (last._max.revision ?? idx.revision) + 1, items: idx.items as Prisma.InputJsonValue, createdById: actorId },
        select,
      });
      await audit(tx, actorId, 'REVISE', created.id, { revision: created.revision, from: id });
      return view(created);
    });
  },

  /** Signs a draft: the scan of the printed index, signed by the Workshop and Quality and stamped. Supersedes the index signed before. */
  async uploadSigned(id: string, file: { fileName: string; data: Buffer }, actorId: string) {
    if (file.data.length === 0) throw Errors.validation('The file is empty');
    if (file.data.length > QUALITY_FILE_LIMIT) throw Errors.validation('A file is at most 10 MB');
    const contentType = sniffType(file.data);
    if (!contentType) throw Errors.validation('Attach the signed index as a PDF, JPEG or PNG');
    const fileName = file.fileName.trim().slice(0, 200) || 'signed index';
    return prisma.$transaction(async (tx) => {
      await requireQualityEngineer(actorId, tx, 'The signed index is uploaded');
      const idx = await lockIndex(id, tx);
      if (idx.status !== 'DRAFT') throw Errors.invalidState(`Rev ${idx.revision} is already ${idx.status.toLowerCase()}.`);
      // ADR-071: signed on paper instead; a sign-off begun in the system gives way to it, and stays in the audit log.
      const replaced = await tx.dataPackIndexSignOff.findMany({ where: { indexId: id }, select: { party: true, signedById: true, signerName: true, signerRole: true, remark: true, itemsHash: true, signedAt: true } });
      await tx.dataPackIndexSignOff.deleteMany({ where: { indexId: id } });
      await tx.dataPackIndex.updateMany({ where: { projectNumber: idx.projectNumber, status: 'SIGNED' }, data: { status: 'SUPERSEDED' } });
      const signed = await tx.dataPackIndex.update({
        where: { id },
        data: { status: 'SIGNED', signedFileName: fileName, signedContentType: contentType, signedSize: file.data.length, signedData: new Uint8Array(file.data), signedUploadedById: actorId, signedUploadedAt: new Date() },
        select,
      });
      await audit(tx, actorId, 'SIGN', id, { revision: idx.revision, fileName, size: file.data.length, ...(replaced.length ? { signOffsReplaced: replaced.map((o) => ({ ...o, signedAt: o.signedAt.toISOString() })) } : {}) });
      return view(signed);
    });
  },

  async getSigned(id: string) {
    const x = await prisma.dataPackIndex.findUnique({ where: { id }, select: { projectNumber: true, revision: true, signedFileName: true, signedContentType: true, signedData: true } });
    if (!x) throw Errors.notFound('Data pack index');
    if (!x.signedData) throw Errors.notFound('Signed copy');
    return x;
  },

  /**
   * The index on Afrinov's form. A draft prints with the approval block empty, to sign on paper; an index signed off in
   * the system prints with the names, "Signed off in Afrinov OMS" and the dates (ADR-071). One signed on paper is
   * its scan, and a superseded one isn't printed again as if new.
   */
  async print(id: string, db: Prisma.TransactionClient | typeof prisma = prisma) {
    const x = await db.dataPackIndex.findUnique({
      where: { id },
      select: { projectNumber: true, revision: true, status: true, items: true, signedUploadedAt: true, project: { select: { name: true } }, signOffs: { select: { party: true, signerName: true, signedAt: true } } },
    });
    if (!x) throw Errors.notFound('Data pack index');
    const workshop = x.signOffs.find((o) => o.party === 'WORKSHOP');
    if (x.status === 'SUPERSEDED') throw Errors.invalidState(`Rev ${x.revision} has been superseded.`);
    if (x.status === 'SIGNED' && (x.signedUploadedAt || !workshop)) throw Errors.invalidState(`Rev ${x.revision} was signed on paper: download its signed copy.`);
    // The plan in force, as the pack is made from it; a draft only while there is none.
    const plan = (await db.qualityPlan.findFirst({ where: { projectNumber: x.projectNumber, status: 'APPROVED' }, select: { item: true, clientOrderNumber: true } }))
      ?? (await db.qualityPlan.findFirst({ where: { projectNumber: x.projectNumber, status: 'DRAFT' }, orderBy: { revision: 'desc' }, select: { item: true, clientOrderNumber: true } }));
    const row = (party: IndexParty) => {
      const o = x.signOffs.find((s) => s.party === party);
      return o ? { name: initialAndSurname(o.signerName), date: paperDate(o.signedAt) } : undefined;
    };
    const pdf = await printIndex({
      number: indexNumber(x.projectNumber), revision: x.revision, projectNumber: x.projectNumber,
      description: plan?.item ?? x.project.name ?? '', orderNumber: plan?.clientOrderNumber ?? null,
      items: x.items as unknown as IndexItem[],
      approvals: x.status === 'SIGNED' ? { WORKSHOP: row('WORKSHOP'), QUALITY: row('QUALITY') } : undefined,
    });
    return { pdf, fileName: `${indexNumber(x.projectNumber)} Index Rev ${x.revision}.pdf` };
  },

  /**
   * Signs off a draft in the system (ADR-071): QUALITY by a Quality Engineer, which locks it; then WORKSHOP by the
   * Workshop Manager or the Director, someone other than Quality's signer, which signs it and supersedes the index
   * signed before. Each keeps the signer's name and role, the remark, and the SHA-256 of the items signed off.
   * @throws {ApiError} FORBIDDEN without the role, or Workshop by Quality's signer; INVALID_STATE unless a draft, or out of order; CONFLICT if signed off already.
   */
  async signOff(id: string, party: IndexParty, actorId: string, remark?: string | null) {
    const note = remark?.trim() || null;
    if (note && note.length > 500) throw Errors.validation('A remark is at most 500 characters');
    return prisma.$transaction(async (tx) => {
      const idx = await lockIndex(id, tx);
      const roles = await rolesOf(actorId, tx);
      const actor = await tx.user.findUniqueOrThrow({ where: { id: actorId }, select: { name: true } });
      if (party === 'QUALITY' && !roles.includes('QUALITY_ENGINEER')) throw Errors.forbidden('Afrinov Quality is signed off by a Quality Engineer.');
      if (party === 'WORKSHOP' && !WORKSHOP_SIGNERS.some((r) => roles.includes(r))) throw Errors.forbidden('Afrinov Workshop is signed off by the Workshop Manager, or the Director standing in.');
      if (idx.status !== 'DRAFT') throw Errors.invalidState(`Rev ${idx.revision} is already ${idx.status.toLowerCase()}.`);
      const existing = await tx.dataPackIndexSignOff.findMany({ where: { indexId: id } });
      if (existing.some((o) => o.party === party)) throw Errors.conflict(`${INDEX_PARTY_LABEL[party]} has already signed off Rev ${idx.revision}.`);
      const hash = itemsHashOf(idx.items);
      if (party === 'WORKSHOP') {
        const quality = existing.find((o) => o.party === 'QUALITY');
        if (!quality) throw Errors.invalidState('Afrinov Quality signs off first: the Quality Engineer confirms the index, then the Workshop.');
        if (quality.signedById === actorId) throw Errors.forbidden('You signed off as Afrinov Quality: Afrinov Workshop is signed off by someone else.');
        if (quality.itemsHash !== hash) throw Errors.invalidState('The items have changed since Afrinov Quality signed off: Quality signs off again first.');
      }
      const signerRole = party === 'QUALITY' ? 'QUALITY_ENGINEER' : roles.includes('WORKSHOP_MANAGER') ? 'WORKSHOP_MANAGER' : 'DIRECTOR';
      await tx.dataPackIndexSignOff.create({ data: { indexId: id, party, signedById: actorId, signerName: actor.name, signerRole, remark: note, itemsHash: hash } });
      if (party === 'WORKSHOP') {
        await tx.dataPackIndex.updateMany({ where: { projectNumber: idx.projectNumber, status: 'SIGNED' }, data: { status: 'SUPERSEDED' } });
        await tx.dataPackIndex.update({ where: { id }, data: { status: 'SIGNED' } });
      } else {
        await tx.dataPackIndex.update({ where: { id }, data: { updatedAt: new Date() } });
      }
      await audit(tx, actorId, 'SIGN_OFF', id, { revision: idx.revision, party, role: signerRole, itemsHash: hash, ...(note ? { remark: note } : {}) });
      return view(await tx.dataPackIndex.findUniqueOrThrow({ where: { id }, select }));
    });
  },

  /**
   * Takes back one's own sign-off while the index is a draft (ADR-071), which unlocks it. Once the Workshop has
   * signed off the index is signed, and changes only by a new revision.
   * @throws {ApiError} FORBIDDEN if someone else's; INVALID_STATE unless a draft signed off by that party.
   */
  async takeBack(id: string, party: IndexParty, actorId: string) {
    return prisma.$transaction(async (tx) => {
      const idx = await lockIndex(id, tx);
      if (idx.status !== 'DRAFT') throw Errors.invalidState(`Rev ${idx.revision} is ${idx.status.toLowerCase()}: start a new revision to change it.`);
      const o = await tx.dataPackIndexSignOff.findUnique({ where: { indexId_party: { indexId: id, party } } });
      if (!o) throw Errors.invalidState(`${INDEX_PARTY_LABEL[party]} hasn't signed off Rev ${idx.revision}.`);
      if (o.signedById !== actorId) throw Errors.forbidden(`Only ${o.signerName} takes back their sign-off.`);
      await tx.dataPackIndexSignOff.delete({ where: { id: o.id } });
      await tx.dataPackIndex.update({ where: { id }, data: { updatedAt: new Date() } });
      await audit(tx, actorId, 'TAKE_BACK', id, { revision: idx.revision, party });
      return view(await tx.dataPackIndex.findUniqueOrThrow({ where: { id }, select }));
    });
  },

  /**
   * Sends a draft back to the Quality Engineer with what to change (ADR-071): the Workshop Manager or the Director.
   * Quality's sign-off is taken back, so the draft can be edited; the note shows until Quality signs off again.
   * @throws {ApiError} FORBIDDEN without the role; VALIDATION_ERROR without a note; INVALID_STATE unless a draft.
   */
  async sendBack(id: string, note: string, actorId: string) {
    const sentBackNote = note.trim();
    if (!sentBackNote) throw Errors.validation('Say what should change before the Workshop signs off');
    if (sentBackNote.length > 1000) throw Errors.validation('What to change is at most 1000 characters');
    return prisma.$transaction(async (tx) => {
      const roles = await rolesOf(actorId, tx);
      if (!WORKSHOP_SIGNERS.some((r) => roles.includes(r))) throw Errors.forbidden('An index is sent back by the Workshop Manager, or the Director standing in.');
      const idx = await lockIndex(id, tx);
      if (idx.status !== 'DRAFT') throw Errors.invalidState(`Rev ${idx.revision} is already ${idx.status.toLowerCase()}.`);
      // Sent back is what Afrinov Quality put forward: a draft Quality hasn't signed off isn't before the Workshop yet.
      if (!(await tx.dataPackIndexSignOff.findUnique({ where: { indexId_party: { indexId: id, party: 'QUALITY' } }, select: { id: true } }))) {
        throw Errors.invalidState(`Rev ${idx.revision} isn't signed off by Afrinov Quality yet: there is nothing to send back.`);
      }
      const taken = await tx.dataPackIndexSignOff.deleteMany({ where: { indexId: id } });
      await tx.dataPackIndex.update({ where: { id }, data: { sentBackNote, sentBackById: actorId, sentBackAt: new Date() } });
      await audit(tx, actorId, 'SEND_BACK', id, { revision: idx.revision, note: sentBackNote, signOffsTakenBack: taken.count });
      return view(await tx.dataPackIndex.findUniqueOrThrow({ where: { id }, select }));
    });
  },

  /**
   * Indexes waiting on this person (ADR-071): for the Workshop Manager and the Director, drafts Quality has signed
   * off, unless they signed it off themselves; for Quality Engineers, drafts sent back by someone else.
   */
  async waiting(actorId: string) {
    const roles = await rolesOf(actorId, prisma);
    const signs = WORKSHOP_SIGNERS.some((r) => roles.includes(r));
    const qe = roles.includes('QUALITY_ENGINEER');
    if (!signs && !qe) return [];
    const drafts = await prisma.dataPackIndex.findMany({
      where: { status: 'DRAFT', project: { active: true } },
      select: { ...select, project: { select: { name: true } } },
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
    });
    return drafts.flatMap((x) => {
      const quality = x.signOffs.find((o) => o.party === 'QUALITY');
      const waitingFor = signs && quality && quality.signedById !== actorId ? 'SIGN_OFF' as const
        : qe && !quality && x.sentBackAt && x.sentBackBy?.id !== actorId ? 'CHANGES' as const : null;
      if (!waitingFor) return [];
      const v = view(x);
      return [{ id: x.id, projectNumber: x.projectNumber, projectName: x.project.name, number: v.number, revision: x.revision, waitingFor, signOffs: v.signOffs, sentBack: x.sentBackAt ? { note: x.sentBackNote ?? '', by: x.sentBackBy, at: x.sentBackAt.toISOString() } : null, updatedAt: x.updatedAt.toISOString() }];
    });
  },
};

/**
 * The index form, as AFRI-02A-0000-06-05-01 Index: the project, the items with Applicable, and the approval block,
 * left to sign, or with the sign-offs given in the system (ADR-071).
 */
export function printIndex(p: {
  number: string; revision: number; projectNumber: string; description: string; orderNumber: string | null; items: IndexItem[];
  approvals?: Partial<Record<IndexParty, { name: string; date: string } | undefined>>;
}): Promise<Buffer> {
  const W = 595.28;
  const M = 56;
  return new Promise<Buffer>((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: M, info: { Title: `${p.number} Index Rev ${p.revision}`, Author: 'Afrinov (Pty) Ltd' } });
      const chunks: Buffer[] = [];
      doc.on('data', (c) => chunks.push(c as Buffer));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      const ink = '#0f172a';
      logo(doc, W - M - 100, M - 10, 90);
      doc.fillColor(ink).font('Helvetica-Bold').fontSize(15).text('QUALITY MANAGEMENT SYSTEM', M, 120, { align: 'center', width: W - 2 * M });
      doc.font('Helvetica').fontSize(13).text('Project Data Pack Index', { align: 'center', width: W - 2 * M });
      doc.text('(Manufacturing)', { align: 'center', width: W - 2 * M });

      const box = (y: number, rows: Array<[string, string]>, widths: [number, number], bold = true) => {
        let yy = y;
        for (const [a, b] of rows) {
          const h = Math.max(doc.heightOfString(b || ' ', { width: widths[1] - 10 }), 12) + 10;
          doc.rect(M, yy, widths[0], h).stroke('#334155');
          doc.rect(M + widths[0], yy, widths[1], h).stroke('#334155');
          doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(10).fillColor(ink).text(a, M + 5, yy + 5, { width: widths[0] - 10 });
          doc.font('Helvetica').text(b, M + widths[0] + 5, yy + 5, { width: widths[1] - 10 });
          yy += h;
        }
        return yy;
      };
      const full = W - 2 * M;
      let y = box(210, [['Project', p.projectNumber], ['Project Description', p.description.toUpperCase()], ['Purchase Order Number', p.orderNumber ?? ''], ['Supplier', 'Afrinov (Pty) Ltd']], [150, full - 150]);

      y += 24;
      const cols = [60, full - 60 - 110, 110];
      const cell = (x: number, w: number, h: number, text: string, bold: boolean, align: 'left' | 'center') => {
        doc.rect(x, y, w, h).stroke('#334155');
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(10).fillColor(ink).text(text, x + 5, y + 6, { width: w - 10, align });
      };
      cell(M, cols[0]!, 22, 'ITEM NO', true, 'center');
      cell(M + cols[0]!, cols[1]!, 22, 'DESCRIPTION', true, 'center');
      cell(M + cols[0]! + cols[1]!, cols[2]!, 22, 'APPLICABLE', true, 'center');
      y += 22;
      p.items.forEach((item, n) => {
        const h = Math.max(doc.heightOfString(item.name, { width: cols[1]! - 10 }), 12) + 10;
        if (y + h > 700) { doc.addPage(); y = M; }
        cell(M, cols[0]!, h, `${n + 1}.`, false, 'center');
        cell(M + cols[0]!, cols[1]!, h, item.name, false, 'left');
        cell(M + cols[0]! + cols[1]!, cols[2]!, h, item.applicable ? 'Applicable' : 'Not applicable', false, 'center');
        y += h;
      });

      if (y + 120 > 780) { doc.addPage(); y = M; }
      y += 24;
      doc.font('Helvetica').fontSize(11).fillColor(ink).text('APPROVAL', M, y);
      y += 18;
      const a = [120, 130, 120, full - 370];
      const row = (cells: string[], bold: boolean) => {
        let x = M;
        cells.forEach((c, i) => { cell(x, a[i]!, 24, c, bold, i === 0 ? 'left' : 'center'); x += a[i]!; });
        y += 24;
      };
      row(['', 'INITIAL & SURNAME', 'SIGNATURE', 'DATE'], true);
      const signed = (party: IndexParty) => p.approvals?.[party];
      const line = (label: string, party: IndexParty) => {
        const s = signed(party);
        row([label, s?.name ?? '', s ? 'Signed off in system' : '', s?.date ?? ''], false);
      };
      line('Afrinov Workshop', 'WORKSHOP');
      line('Afrinov Quality', 'QUALITY');
      if (p.approvals) {
        doc.font('Helvetica').fontSize(8).fillColor('#475569')
          .text('Signed off in the Afrinov Operations Management System: Afrinov Quality, then Afrinov Workshop. This print stands in for the signed and stamped paper.', M, y + 6, { width: full });
      }

      doc.font('Helvetica-Bold').fontSize(9).text('Afrinov (Pty) Ltd', M, 790, { lineBreak: false });
      // Placed by its width, not aligned in a box: a boxed line below the margin starts a new page.
      const ref = `${p.number} Rev ${p.revision}`;
      doc.font('Helvetica').fontSize(8).fillColor('#64748b');
      doc.text(ref, M + full - doc.widthOfString(ref), 790, { lineBreak: false });
      doc.end();
    } catch (err) {
      reject(err as Error);
    }
  });
}
