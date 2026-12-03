// Workshop activities (ADR-060): what time not on a project goes on, such as
// maintenance, cleaning, training or waiting. Kept by whoever approves working
// days (approve:time: the Workshop Manager, and the Director standing in). One
// in use is made inactive, never deleted or renamed, so old days keep its name.
// A name is unique whatever its case, held by the database as well
// (work_activities_name_ci_key, migration 90), so two at once can't both pass.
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

/** A race lost to the database's unique index reads like the check above. */
function rethrowNameClash(err: unknown, name: string): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw Errors.conflict(`There is already an activity called "${name}".`);
  throw err;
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
    }).catch((err: unknown) => rethrowNameClash(err, clean));
  },

  async update(id: string, input: { name?: string; active?: boolean }, actorId: string) {
    const before = await prisma.workActivity.findUnique({ where: { id }, select: { id: true, name: true, active: true } });
    if (!before) throw Errors.notFound('Activity');
    const data: Prisma.WorkActivityUpdateInput = {};
    if (input.name !== undefined && cleanName(input.name) !== before.name) {
      data.name = cleanName(input.name);
      if (await prisma.timeEntry.findFirst({ where: { activityId: id }, select: { id: true } })) {
        throw Errors.invalidState(`"${before.name}" is on recorded days, so it keeps its name: make it inactive and add the new one.`);
      }
      await nameFree(data.name, id);
    }
    if (input.active !== undefined) data.active = input.active;
    return prisma.$transaction(async (tx) => {
      const after = await tx.workActivity.update({ where: { id }, data, select: { id: true, name: true, active: true } });
      await tx.auditLogEntry.create({ data: { actorId, action: 'UPDATE', entityType: 'WorkActivity', entityId: id, before, after } });
      return after;
    }).catch((err: unknown) => rethrowNameClash(err, String(data.name ?? before.name)));
  },
};
