// The data pack's document sections (ADR-080): one list for every project, in
// place of the fixed eleven. Whoever files documents (the Quality Engineer or
// the Workshop Manager) adds a section while filing; the Quality Engineer
// renames, orders, retires and restores them. A section is never deleted: a
// record or an index item may name it, so it is retired, kept for them, and no
// longer offered. Two sections never share a name, however it is spelt.
import { Prisma } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { inTx } from '../../shared/tx.js';
import { Errors } from '../../shared/errors.js';
import { ownRolesOf, qualityRoles, standsInForQuality } from './quality-roles.js';

export interface DocumentSection { code: string; label: string; position: number; active: boolean }

const select = { code: true, label: true, position: true, active: true } as const;

/** The name as compared: case, accents, spacing and punctuation ignored; letters of any script kept. */
export const sectionKey = (label: string) => label.normalize('NFKD').toLowerCase().replace(/\p{Diacritic}/gu, '').replace(/[^\p{Letter}\p{Number}]+/gu, ' ').trim();

/** A code for a new section, from its name: "Hardness reports" is HARDNESS_REPORTS. */
export function codeOf(label: string, taken: Set<string>): string {
  let base = label.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 50) || 'SECTION';
  if (!/^[A-Z]/.test(base)) base = `S_${base}`.slice(0, 50);
  let code = base;
  for (let n = 2; taken.has(code); n++) code = `${base}_${n}`;
  return code;
}

function checkedLabel(label: unknown): string {
  const l = typeof label === 'string' ? label.trim().replace(/\s+/g, ' ') : '';
  if (!l) throw Errors.validation('Name the section');
  if (l.length > 80) throw Errors.validation('A section name has at most 80 characters');
  return l;
}

/** The roles the person acts in for Quality, the Director standing in (ADR-094), and their own. */
async function rolesOf(actorId: string, db: Prisma.TransactionClient): Promise<{ roles: string[]; own: string[] }> {
  const own = await ownRolesOf(actorId, db);
  return { roles: qualityRoles(own), own };
}

/** Refuses a name another section has (the one being renamed apart). */
async function checkUnique(label: string, tx: Prisma.TransactionClient, except?: string) {
  const all = await tx.qualityDocumentSection.findMany({ select });
  const same = all.find((s) => s.code !== except && sectionKey(s.label) === sectionKey(label));
  if (same) {
    throw Errors.conflict(same.active ? `There is a section "${same.label}" already: choose it instead.` : `"${same.label}" was retired: restore it on the Data pack sections page instead of adding it again.`, { code: same.code, active: same.active });
  }
  return all;
}

export const DocumentSectionService = {
  /** Every section in order, retired ones too (they still name records); the forms offer the active ones. */
  async list(db: Prisma.TransactionClient | typeof prisma = prisma): Promise<DocumentSection[]> {
    return db.qualityDocumentSection.findMany({ select, orderBy: [{ position: 'asc' }, { label: 'asc' }] });
  },

  /** Adds a section at the end of the list, by whoever files documents. */
  async create(label: unknown, actorId: string, within?: Prisma.TransactionClient): Promise<DocumentSection> {
    return inTx(within, async (tx) => {
      const { roles, own } = await rolesOf(actorId, tx);
      if (!roles.includes('QUALITY_ENGINEER') && !roles.includes('WORKSHOP_MANAGER')) throw Errors.forbidden('Data pack sections are added by the Quality Engineer or the Workshop Manager, or the Director standing in.');
      // ADR-094: the Director holding neither role adds it standing in.
      const standingIn = !own.includes('QUALITY_ENGINEER') && !own.includes('WORKSHOP_MANAGER');
      const name = checkedLabel(label);
      // One adds at a time, so two people adding "Hardness reports" at once can't both get it.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('afrinov:document-sections'))`;
      const all = await checkUnique(name, tx);
      const created = await tx.qualityDocumentSection.create({
        data: { code: codeOf(name, new Set(all.map((s) => s.code))), label: name, position: Math.max(0, ...all.map((s) => s.position)) + 1 },
        select,
      });
      await tx.auditLogEntry.create({ data: { actorId, action: 'CREATE', entityType: 'QualityDocumentSection', entityId: created.code, after: { label: name, ...(standingIn ? { standingIn } : {}) } } });
      return created;
    });
  },

  /** Renames, retires or restores a section, or moves it in the list: the Quality Engineer's. */
  async update(code: string, input: { label?: unknown; active?: boolean; position?: number }, actorId: string): Promise<DocumentSection> {
    return prisma.$transaction(async (tx) => {
      const { roles, own } = await rolesOf(actorId, tx);
      if (!roles.includes('QUALITY_ENGINEER')) throw Errors.forbidden('Data pack sections are kept by the Quality Engineer, or the Director standing in.');
      const standingIn = standsInForQuality(own);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('afrinov:document-sections'))`;
      const was = await tx.qualityDocumentSection.findUnique({ where: { code }, select });
      if (!was) throw Errors.notFound('Data pack section');
      const data: Prisma.QualityDocumentSectionUpdateInput = {};
      if (input.label !== undefined) {
        const name = checkedLabel(input.label);
        await checkUnique(name, tx, code);
        data.label = name;
      }
      if (input.active !== undefined && input.active !== was.active) {
        if (!input.active && code === 'OTHER') throw Errors.invalidState('Other is where a document goes when no section fits: it stays.');
        // Every new index is copied from the default (ADR-057), so a section it names would come back on each one.
        const named = !input.active ? await tx.dataPackIndexTemplateItem.findFirst({ where: { defaultSection: code }, select: { name: true } }) : null;
        if (named) throw Errors.invalidState(`The default data pack index files "${named.name}" in ${was.label}, so every new index takes it: it stays.`);
        data.active = input.active;
        data.retiredAt = input.active ? null : new Date();
      }
      if (input.position !== undefined) {
        // Moves it to that place in the list (1 first), the others closing up behind it.
        const order = (await tx.qualityDocumentSection.findMany({ select, orderBy: [{ position: 'asc' }, { label: 'asc' }] })).filter((s) => s.code !== code);
        const at = Math.min(Math.max(1, Math.trunc(input.position)), order.length + 1) - 1;
        order.splice(at, 0, was);
        for (const [n, s] of order.entries()) if (s.position !== n + 1 && s.code !== code) await tx.qualityDocumentSection.update({ where: { code: s.code }, data: { position: n + 1 } });
        data.position = at + 1;
      }
      const updated = await tx.qualityDocumentSection.update({ where: { code }, data, select });
      await tx.auditLogEntry.create({ data: { actorId, action: 'UPDATE', entityType: 'QualityDocumentSection', entityId: code, before: { ...was }, after: { ...updated, ...(standingIn ? { standingIn } : {}) } } });
      return updated;
    });
  },

  /** The section a document is filed in: one on the list and, when newly chosen, still offered. */
  async check(code: string, tx: Prisma.TransactionClient, keepRetired = false): Promise<DocumentSection> {
    const s = await tx.qualityDocumentSection.findUnique({ where: { code }, select });
    if (!s) throw Errors.validation('That is not a data pack section');
    if (!s.active && !keepRetired) throw Errors.validation(`"${s.label}" is retired: choose another section`);
    return s;
  },
};
