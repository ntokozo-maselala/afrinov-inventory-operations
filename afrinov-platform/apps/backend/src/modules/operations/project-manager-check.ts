// Projects whose manager may no longer be named (ADR-093), across a whole
// database, read-only. From ADR-093 a manager holds the Project Manager,
// Director or Admin role; managers named before keep their projects, and the
// rights being named gives, until each is settled: give them the Project
// Manager role, or hand the project to someone who holds one.
import type { Prisma } from '@prisma/client';
import { mayManageProjects } from '../../shared/project-managers.js';

type Client = Pick<Prisma.TransactionClient, 'project'>;

export interface ProjectManagerRow {
  projectNumber: string;
  name: string | null;
  status: string;
  active: boolean;
  manager: { name: string; email: string; active: boolean; roles: string[] };
}

export interface ProjectManagerReport {
  projects: number;
  withManager: number;
  /** Managers who don't hold a role that may manage projects: open projects first. */
  toSettle: ProjectManagerRow[];
}

export async function checkProjectManagers(db: Client): Promise<ProjectManagerReport> {
  const [projects, managed] = await Promise.all([
    db.project.count(),
    db.project.findMany({
      where: { managerId: { not: null } },
      select: {
        projectNumber: true, name: true, status: true, active: true,
        manager: { select: { name: true, email: true, active: true, roles: { select: { role: { select: { name: true } } } } } },
      },
      orderBy: [{ active: 'desc' }, { projectNumber: 'asc' }],
    }),
  ]);
  const toSettle = managed
    .filter((p): p is typeof p & { manager: NonNullable<typeof p.manager> } => p.manager !== null)
    .map((p) => ({ ...p, manager: { ...p.manager, roles: p.manager.roles.map((r) => r.role.name as string).sort() } }))
    .filter((p) => !mayManageProjects(p.manager.roles));
  return { projects, withManager: managed.length, toSettle };
}
