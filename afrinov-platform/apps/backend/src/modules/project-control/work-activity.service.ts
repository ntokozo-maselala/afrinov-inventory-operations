// Workshop activities (ADR-060): what time not on a project goes on, such as
// maintenance, cleaning, training or waiting. Kept by whoever approves working
// days; one in use is made inactive, never deleted, so old days keep its name.
import { Prisma } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { Errors } from '../../shared/errors.js';

function cleanName(name: string): string {
  const t = name.trim().replace(/\s+/g, ' ');
  if (!t) throw Errors.validation('An activity needs a name.');
  if (t.length > 80) throw Errors.validation("An activity's name can be at most 80 characters.");
  return t;
}

async function nameFree(name: string, exceptId?: string): Promise<void> {
  const clash = await prisma.workActivity.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { NOT: { id: exceptId } } : {}) } });
  if (clash) throw Errors.conflict(`There is already an activity called "${clash.name}".`);
}

export const WorkActivityService = {
  async list(includeInactive: boolean) {
    return prisma.workActivity.findMany({
      where: includeInactive ? {} : { active: true },
      select: { id: true, name: true, active: true },
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
    });
  },

  async create(name: string, actorId: string) {
    const clean = cleanName(name);
    await nameFree(clean);
    return prisma.$transaction(async (tx) => {
      const created = await tx.workActivity.create({ data: { name: clean }, select: { id: true, name: true, active: true } });
      await tx.auditLogEntry.create({ data: { actorId, action: 'CREATE', entityType: 'WorkActivity', entityId: created.id, before: Prisma.JsonNull, after: created } });
      return created;
    });
  },

  async update(id: string, input: { name?: string; active?: boolean }, actorId: string) {
    const before = await prisma.workActivity.findUnique({ where: { id }, select: { id: true, name: true, active: true } });
    if (!before) throw Errors.notFound('Activity');
    const data: Prisma.WorkActivityUpdateInput = {};
    if (input.name !== undefined) {
      data.name = cleanName(input.name);
      await nameFree(data.name, id);
    }
    if (input.active !== undefined) data.active = input.active;
    return prisma.$transaction(async (tx) => {
      const after = await tx.workActivity.update({ where: { id }, data, select: { id: true, name: true, active: true } });
      await tx.auditLogEntry.create({ data: { actorId, action: 'UPDATE', entityType: 'WorkActivity', entityId: id, before, after } });
      return after;
    });
  },
};
