// The data pack index (ADR-053): what a project's data pack will hold, agreed
// on paper before the pack is compiled, as AFRI-1404's was.
//
// A default list of items is built in (migration 82, AFRI-1404's index); it
// isn't edited in the app. Each project's index starts as a copy of it (Rev 0, a draft) and is edited for the job: items
// added, renamed, reordered, marked applicable or not. It is signed off in the
// system by the Quality Engineer alone (ADR-077, below), or the Director standing
// in (ADR-094); for a client who asks,
// it is still printed on Afrinov's form, signed and stamped, and the scan
// uploaded, which signs it too. A signed index changes only by a new revision,
// drafted beside it, which supersedes it once signed.
//
// What follows is the history of how it came to be signed this way.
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
// ADR-077: the Quality Engineer alone approves the index; ADR-094: or the
// Director standing in, the sign-off keeping the role DIRECTOR. Afrinov Quality's
// sign-off signs it and supersedes the index signed before; there is no
// Workshop sign-off, send-back or take-back any more. Workshop sign-offs given
// before stay on the indexes they signed, but are no longer printed.
//
// Records are filed under an item by its key, which stays the same across
// revisions; a record not filed under one goes under the item whose default
// section (documents) or kinds (forms) match it. The Index and QCP items are
// fixed: always in the pack, drawn by the system.
import { createHash, randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { inTx } from '../../shared/tx.js';
import { Errors } from '../../shared/errors.js';
import { ownRolesOf, qualityRoles, qualityRolesOf } from './quality-roles.js';
import { QUALITY_FILE_LIMIT, sniffType } from './quality-record.service.js';
import { printIndexPdf } from './index-pdf.js';
import { DocumentSectionService } from './document-sections.service.js';
import { saDayOf } from '../../shared/dates.js';

export const FORM_KINDS = ['NCR', 'CONCESSION', 'TECHNICAL_QUERY', 'COC', 'INSPECTION_REPORT', 'CYLINDER_TEST'] as const;
export type FixedItem = 'INDEX' | 'QCP';

export interface IndexItem {
  key: string;
  name: string;
  fixed: FixedItem | null;
  applicable: boolean;
  defaultSection: string | null;
  defaultKinds: string[];
}

export interface ItemInput {
  key?: string | null;
  name: string;
  fixed?: FixedItem | null;
  applicable?: boolean;
  defaultSection?: string | null;
  defaultKinds?: string[];
}

/** The index's number: AFRI-02A-<job>-06-05-01, the paper index's folder. */
export const indexNumber = (projectNumber: string) => `AFRI-02A-${projectNumber.replace(/^AFRI-/i, '')}-06-05-01`;

/** The roles the person acts in for Quality, the Director standing in (ADR-094). */
async function rolesOf(actorId: string, db: Prisma.TransactionClient | typeof prisma): Promise<string[]> {
  return qualityRolesOf(actorId, db);
}

/**
 * A sign-off's party. Only Afrinov Quality signs an index now (ADR-077); WORKSHOP is kept for the sign-offs
 * given under ADR-071, which stay on the indexes they signed.
 */
export type IndexParty = 'QUALITY' | 'WORKSHOP';
const ROLE_LABEL: Record<string, string> = { QUALITY_ENGINEER: 'Quality Engineer', WORKSHOP_MANAGER: 'Workshop Manager', DIRECTOR: 'Director' };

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
export const paperDate = (at: Date) => saDayOf(at).split('-').reverse().join('/');

async function requireQualityEngineer(actorId: string, db: Prisma.TransactionClient, what: string) {
  if (!(await rolesOf(actorId, db)).includes('QUALITY_ENGINEER')) throw Errors.forbidden(`${what} by the Quality Engineer, or the Director standing in.`);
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

/**
 * The kinds of form no applicable item of the index takes (ADR-082): a record of one would be left out of the pack.
 * Read as the pack places them: itemOf over every item, so a kind whose own item is not applicable is left out
 * even when an applicable item of the section it would fall back to exists.
 */
export function unplacedKinds(items: IndexItem[]): string[] {
  return FORM_KINDS.filter((k) => {
    const item = itemOf(items, { kind: k, section: null, indexItemKey: null });
    return !item || !item.applicable;
  });
}

/** A record is in the pack unless withdrawn, rejected, a concession still waiting, or a request for inspection (ADR-063). */
export const inPack = (r: { kind: string; status: string }) =>
  r.kind !== 'INSPECTION_REQUEST' && r.status !== 'WITHDRAWN' && r.status !== 'REJECTED' && !(r.kind === 'CONCESSION' && r.status !== 'APPROVED');

/**
 * The applicable items with nothing filed under them, placed as the pack places records (ADR-083): the index is signed
 * off only once there are none. A concession still waiting doesn't count as filed (it isn't in the pack, see inPack);
 * another form not signed yet does, and the pack still lists it as a gap.
 */
export async function unfilledItems(projectNumber: string, items: IndexItem[], db: Prisma.TransactionClient | typeof prisma): Promise<string[]> {
  const records = await db.qualityRecord.findMany({ where: { projectNumber }, select: { kind: true, status: true, section: true, indexItemKey: true } });
  const filled = new Set<string>();
  for (const r of records.filter(inPack)) {
    const item = itemOf(items, r);
    if (item && item.applicable) filled.add(item.key);
  }
  return items.filter((i) => !i.fixed && i.applicable && !filled.has(i.key)).map((i) => i.name);
}

/** Refuses to sign an index while an applicable item has nothing filed under it (ADR-083). */
async function checkAllFiled(idx: { projectNumber: string; revision: number; items: unknown }, tx: Prisma.TransactionClient) {
  const empty = await unfilledItems(idx.projectNumber, idx.items as unknown as IndexItem[], tx);
  if (empty.length === 0) return;
  const named = empty.length > 3 ? `${empty.slice(0, 3).join(', ')} and ${empty.length - 3} more` : empty.join(', ');
  throw Errors.invalidState(`Nothing is filed under ${named} yet: file a record under every applicable item, or mark it not applicable, before Rev ${idx.revision} is signed off.`, { items: empty });
}

type SignOffRow = { party: string; signedById: string; signerName: string; signerRole: string; remark: string | null; signedAt: Date };

const view = (x: {
  id: string; projectNumber: string; revision: number; status: string; items: unknown; createdAt: Date; updatedAt: Date;
  signedFileName: string | null; signedContentType: string | null; signedSize: number | null; signedUploadedAt: Date | null;
  createdBy: { id: string; name: string }; signedUploadedBy: { id: string; name: string } | null;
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
    // Signed off in the system by Afrinov Quality (ADR-077), or signed on paper and its scan uploaded. Only
    // Quality's sign-off is shown: a Workshop sign-off given under ADR-071 stays in the database and the audit log.
    signOffs: signOffs.QUALITY ? { QUALITY: signOffs.QUALITY } : {},
    signedIn: x.status === 'DRAFT' ? null : x.signedUploadedAt ? 'PAPER' as const : signOffs.QUALITY ? 'SYSTEM' as const : null,
  };
};

/** When an index was signed: its scan uploaded, or the last sign-off, which signed it (Quality's; the Workshop's under ADR-071). */
const signedAtOf = (x: { status: string; signedUploadedAt: Date | null; signOffs: SignOffRow[] }) =>
  x.status === 'DRAFT' ? null : (x.signedUploadedAt ?? x.signOffs.at(-1)?.signedAt)?.toISOString() ?? null;

const select = {
  id: true, projectNumber: true, revision: true, status: true, items: true, createdAt: true, updatedAt: true,
  signedFileName: true, signedContentType: true, signedSize: true, signedUploadedAt: true,
  createdBy: { select: { id: true, name: true } }, signedUploadedBy: { select: { id: true, name: true } },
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
      // ADR-080: a new index takes only sections still offered. A section the default names can't be retired
      // (DocumentSectionService.update), so this holds the same rule from the other side.
      for (const t of template) {
        if (!t.defaultSection) continue;
        const s = await DocumentSectionService.check(t.defaultSection, tx, true);
        if (!s.active) throw Errors.invalidState(`The default data pack index files "${t.name}" in "${s.label}", which is retired: restore it on the Data pack sections page first.`);
      }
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
      const before = new Map((idx.items as unknown as IndexItem[]).map((i) => [i.key, i]));
      const given = items.map((i) => {
        const was = i.key ? before.get(i.key) : undefined;
        if (!was && i.fixed) throw Errors.validation(`${i.name?.trim() || 'A new item'} can't be added as the Index or the QCP: they are on the index already`);
        return { ...i, fixed: was ? was.fixed : null };
      });
      const checked = checkedItems(given, (i) => (i.key && before.has(i.key) ? i.key : randomUUID()));
      // ADR-080: a section from the shared list; a retired one stays only on an item that already had it.
      for (const c of checked) if (c.defaultSection) await DocumentSectionService.check(c.defaultSection, tx, before.get(c.key)?.defaultSection === c.defaultSection);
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

  /** Signs a draft: the scan of the printed index, signed and stamped, for a client who asks for paper. Supersedes the index signed before. */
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
      await checkAllFiled(idx, tx);
      await tx.dataPackIndex.updateMany({ where: { projectNumber: idx.projectNumber, status: 'SIGNED' }, data: { status: 'SUPERSEDED' } });
      const signed = await tx.dataPackIndex.update({
        where: { id },
        data: { status: 'SIGNED', signedFileName: fileName, signedContentType: contentType, signedSize: file.data.length, signedData: new Uint8Array(file.data), signedUploadedById: actorId, signedUploadedAt: new Date() },
        select,
      });
      await audit(tx, actorId, 'SIGN', id, { revision: idx.revision, fileName, size: file.data.length });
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
   * the system prints with Afrinov Quality's name, "Signed off in system" and the date (ADR-071, ADR-077). One signed
   * on paper is its scan, and a superseded one isn't printed again as if new.
   */
  async print(id: string, db: Prisma.TransactionClient | typeof prisma = prisma) {
    const x = await db.dataPackIndex.findUnique({
      where: { id },
      select: { projectNumber: true, revision: true, status: true, items: true, signedUploadedAt: true, project: { select: { name: true } }, signOffs: { select: { party: true, signerName: true, signedAt: true } } },
    });
    if (!x) throw Errors.notFound('Data pack index');
    const quality = x.signOffs.find((o) => o.party === 'QUALITY');
    if (x.status === 'SUPERSEDED') throw Errors.invalidState(`Rev ${x.revision} has been superseded.`);
    if (x.status === 'SIGNED' && (x.signedUploadedAt || !quality)) throw Errors.invalidState(`Rev ${x.revision} was signed on paper: download its signed copy.`);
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
      approvals: x.status === 'SIGNED' ? { QUALITY: row('QUALITY') } : undefined,
    });
    return { pdf, fileName: `${indexNumber(x.projectNumber)} Index Rev ${x.revision}.pdf` };
  },

  /**
   * Signs a draft in the system as Afrinov Quality (ADR-071, ADR-077): a Quality Engineer alone approves the index, or the
   * Director standing in (ADR-094), signed as DIRECTOR and recorded as standing in.
   * The sign-off keeps the signer's name and role, the remark, and the SHA-256 of the items signed off; the index is
   * signed, supersedes the index signed before, and changes only by a new revision.
   * @throws {ApiError} FORBIDDEN unless a Quality Engineer or the Director; INVALID_STATE unless a draft, or while an applicable item has nothing filed (ADR-083).
   */
  async signOff(id: string, actorId: string, remark?: string | null) {
    const note = remark?.trim() || null;
    if (note && note.length > 500) throw Errors.validation('A remark is at most 500 characters');
    return prisma.$transaction(async (tx) => {
      const idx = await lockIndex(id, tx);
      const own = await ownRolesOf(actorId, tx);
      if (!qualityRoles(own).includes('QUALITY_ENGINEER')) throw Errors.forbidden('The data pack index is approved by a Quality Engineer, or the Director standing in.');
      // ADR-094: the sign-off keeps the role it was given in: the Director's when they stood in.
      const role = own.includes('QUALITY_ENGINEER') ? 'QUALITY_ENGINEER' : 'DIRECTOR';
      if (idx.status !== 'DRAFT') throw Errors.invalidState(`Rev ${idx.revision} is already ${idx.status.toLowerCase()}.`);
      await checkAllFiled(idx, tx);
      const actor = await tx.user.findUniqueOrThrow({ where: { id: actorId }, select: { name: true } });
      const hash = itemsHashOf(idx.items);
      await tx.dataPackIndexSignOff.create({ data: { indexId: id, party: 'QUALITY', signedById: actorId, signerName: actor.name, signerRole: role, remark: note, itemsHash: hash } });
      await tx.dataPackIndex.updateMany({ where: { projectNumber: idx.projectNumber, status: 'SIGNED' }, data: { status: 'SUPERSEDED' } });
      await tx.dataPackIndex.update({ where: { id }, data: { status: 'SIGNED' } });
      await audit(tx, actorId, 'SIGN_OFF', id, { revision: idx.revision, party: 'QUALITY', role, ...(role === 'DIRECTOR' ? { standingIn: true } : {}), itemsHash: hash, ...(note ? { remark: note } : {}) });
      return view(await tx.dataPackIndex.findUniqueOrThrow({ where: { id }, select }));
    });
  },
};

/**
 * The index form, as AFRI-02A-0000-06-05-01 Index: the project, the items with Applicable, and the approval block,
 * left to sign, or with the sign-offs given in the system (ADR-071). Drawn by index-pdf.ts, as the pack's index page is.
 */
export function printIndex(p: {
  number: string; revision: number; projectNumber: string; description: string; orderNumber: string | null; items: IndexItem[];
  approvals?: Partial<Record<IndexParty, { name: string; date: string } | undefined>>;
}): Promise<Buffer> {
  return printIndexPdf({
    number: p.number, revision: p.revision, projectNumber: p.projectNumber, description: p.description, orderNumber: p.orderNumber,
    rows: p.items.map((i) => ({ name: i.name, applicable: i.applicable })), approvals: p.approvals,
  });
}
