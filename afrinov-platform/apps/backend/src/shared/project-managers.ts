// Who may be named a project's manager (ADR-093). Being named gives the
// project's money, schedule, work, closing and handover, so it is kept to
// those whose job it is: the Project Manager, and the Director and Admin to
// cover a project. Managers named before the rule keep their projects until
// settled: npm run check:project-managers lists them.
//
// Naming and changing someone's roles both take the accounts lock
// (`afrinov:admins`, as UserService.update does), so a manager can't be named
// while the role that allows it is being taken away.
import type { Prisma } from '@prisma/client';
import { Errors } from './errors.js';

export const PROJECT_MANAGER_ROLES: readonly string[] = ['PROJECT_MANAGER', 'DIRECTOR', 'ADMIN'];

export const mayManageProjects = (roles: readonly string[]): boolean => roles.some((r) => PROJECT_MANAGER_ROLES.includes(r));

/** Takes the accounts lock for the rest of the transaction. */
export async function lockAccounts(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('afrinov:admins'))`;
}

/** Refuses a manager who doesn't hold one of the roles, or whose account is inactive, read under the accounts lock. */
export async function checkManagerNamed(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  await lockAccounts(tx);
  const user = await tx.user.findUnique({ where: { id: userId }, select: { name: true, active: true, roles: { select: { role: { select: { name: true } } } } } });
  if (!user) throw Errors.validation('The project manager is not a user.');
  if (!user.active) throw Errors.validation(`${user.name}'s account is inactive: name someone whose account is active.`);
  if (!mayManageProjects(user.roles.map((r) => r.role.name))) {
    throw Errors.validation(`${user.name} isn't a Project Manager. Give them the Project Manager role first, or name the Director or an Admin.`);
  }
}

/**
 * Refuses taking the last of those roles from someone who manages an open
 * project: hand the projects to another manager first. Call it under the
 * accounts lock, with the roles they keep.
 */
export async function checkManagerKeepsRole(tx: Prisma.TransactionClient, userId: string, rolesBefore: readonly string[], rolesAfter: readonly string[]): Promise<void> {
  if (!mayManageProjects(rolesBefore) || mayManageProjects(rolesAfter)) return;
  const open = await tx.project.findMany({ where: { managerId: userId, active: true }, select: { projectNumber: true }, orderBy: { projectNumber: 'asc' } });
  if (open.length === 0) return;
  throw Errors.invalidState(`They manage ${open.map((p) => p.projectNumber).join(', ')}. Hand ${open.length === 1 ? 'it' : 'them'} to another manager first, or keep a role that may manage projects.`);
}
