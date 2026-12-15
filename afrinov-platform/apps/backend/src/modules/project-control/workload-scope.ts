// Whose work a person sees (ADR-074, C-5): the one place it is decided, for
// Who is busy and for the names on a schedule's crews.
//
//   view:workload, or managing an open project   everyone's
//   anyone else                                  their own, if an account of
//                                                theirs is linked to a person
//
// A client's person never gets here: the client fence refuses them.
import type { FastifyRequest } from 'fastify';
import { prisma } from '../../shared/db.js';
import { userHasPermission } from '../../shared/authorization.js';
import { PermissionCode } from '../../shared/permissions.js';

export interface WorkloadViewer {
  id: string;
  /** Holds view:workload. */
  workload: boolean;
  /** Holds manage:project_schedule: plans every project. */
  plansAll: boolean;
}

/** Everyone's, or one person's: their own. Null is nobody's. */
export interface WorkloadScope { all: boolean; recipientId: string | null }

/** What everyone does: for audit entries, for totals, and for whoever plans the project. */
export const EVERYONE: WorkloadScope = { all: true, recipientId: null };

export async function workloadViewer(req: FastifyRequest): Promise<WorkloadViewer> {
  return {
    id: (req as unknown as { user: { id: string } }).user.id,
    workload: await userHasPermission(req, PermissionCode.ViewWorkload),
    plansAll: await userHasPermission(req, PermissionCode.ManageProjectSchedule),
  };
}

export async function managesOpenProject(userId: string): Promise<boolean> {
  return (await prisma.project.count({ where: { managerId: userId, active: true } })) > 0;
}

export async function workloadScope(viewer: Pick<WorkloadViewer, 'id' | 'workload'>): Promise<WorkloadScope> {
  if (viewer.workload || await managesOpenProject(viewer.id)) return EVERYONE;
  const me = await prisma.recipient.findUnique({ where: { userId: viewer.id }, select: { id: true } });
  return { all: false, recipientId: me?.id ?? null };
}

/** Whose names and hours they see on a project's crews (X-7): as above, and whoever plans the project sees all of its own. */
export async function crewScope(viewer: WorkloadViewer, managerId: string | null): Promise<WorkloadScope> {
  return viewer.plansAll || managerId === viewer.id ? EVERYONE : workloadScope(viewer);
}

export const inScope = (scope: WorkloadScope, recipientId: string): boolean => scope.all || scope.recipientId === recipientId;
