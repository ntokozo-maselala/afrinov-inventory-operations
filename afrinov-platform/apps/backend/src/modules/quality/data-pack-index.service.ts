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
// Records are filed under an item by its key, which stays the same across
// revisions; a record not filed under one goes under the item whose default
// section (documents) or kinds (forms) match it. The Index and QCP items are
// fixed: always in the pack, drawn by the system.
import { randomUUID } from 'node:crypto';
import { Prisma, type QualityDocumentSection } from '@prisma/client';
import PDFDocument from 'pdfkit';
import { prisma } from '../../shared/db.js';
import { inTx } from '../../shared/tx.js';
import { Errors } from '../../shared/errors.js';
import { QUALITY_FILE_LIMIT, sniffType } from './quality-record.service.js';
import { logo } from './forms-pdf.js';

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
  // A cylinder test goes with the test reports on an index made before it was a kind (ADR-064).
  if (!byKind && r.kind === 'CYLINDER_TEST') return items.find((i) => !i.fixed && i.defaultSection === 'TEST') ?? null;
  return byKind ?? null;
}

const view = (x: {
  id: string; projectNumber: string; revision: number; status: string; items: unknown; createdAt: Date; updatedAt: Date;
  signedFileName: string | null; signedContentType: string | null; signedSize: number | null; signedUploadedAt: Date | null;
  createdBy: { id: string; name: string }; signedUploadedBy: { id: string; name: string } | null;
}) => ({
  id: x.id, number: indexNumber(x.projectNumber), projectNumber: x.projectNumber, revision: x.revision, status: x.status,
  items: x.items as IndexItem[], createdBy: x.createdBy, createdAt: x.createdAt.toISOString(), updatedAt: x.updatedAt.toISOString(),
  signedCopy: x.signedUploadedAt ? { fileName: x.signedFileName, contentType: x.signedContentType, size: x.signedSize, uploadedBy: x.signedUploadedBy, uploadedAt: x.signedUploadedAt.toISOString() } : null,
});

const select = {
  id: true, projectNumber: true, revision: true, status: true, items: true, createdAt: true, updatedAt: true,
  signedFileName: true, signedContentType: true, signedSize: true, signedUploadedAt: true,
  createdBy: { select: { id: true, name: true } }, signedUploadedBy: { select: { id: true, name: true } },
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
      revisions: all.map((x) => ({ id: x.id, revision: x.revision, status: x.status, signedAt: x.signedUploadedAt?.toISOString() ?? null })),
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

  /** The index on Afrinov's form, to print, sign and stamp. */
  async print(id: string) {
    const x = await prisma.dataPackIndex.findUnique({ where: { id }, select: { projectNumber: true, revision: true, status: true, items: true, project: { select: { name: true } } } });
    if (!x) throw Errors.notFound('Data pack index');
    // Only a draft is printed for signing, so no signed or superseded index goes round again as if new.
    if (x.status !== 'DRAFT') throw Errors.invalidState(x.status === 'SIGNED' ? `Rev ${x.revision} is already signed: download its signed copy.` : `Rev ${x.revision} has been superseded.`);
    const plan = await prisma.qualityPlan.findFirst({ where: { projectNumber: x.projectNumber, status: { in: ['APPROVED', 'DRAFT'] } }, orderBy: { revision: 'desc' }, select: { item: true, clientOrderNumber: true } });
    const pdf = await printIndex({
      number: indexNumber(x.projectNumber), revision: x.revision, projectNumber: x.projectNumber,
      description: plan?.item ?? x.project.name ?? '', orderNumber: plan?.clientOrderNumber ?? null,
      items: x.items as unknown as IndexItem[],
    });
    return { pdf, fileName: `${indexNumber(x.projectNumber)} Index Rev ${x.revision}.pdf` };
  },
};

/** The index form, as AFRI-02A-0000-06-05-01 Index: the project, the items with Applicable, and the approval block left to sign. */
export function printIndex(p: { number: string; revision: number; projectNumber: string; description: string; orderNumber: string | null; items: IndexItem[] }): Promise<Buffer> {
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
      row(['Afrinov Workshop', '', '', ''], false);
      row(['Afrinov Quality', '', '', ''], false);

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
