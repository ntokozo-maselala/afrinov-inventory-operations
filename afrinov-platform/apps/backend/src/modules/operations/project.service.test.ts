// Unit tests for ProjectService.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Prisma } from '@prisma/client';

type Proj = {
  projectNumber: string;
  name: string | null;
  code: string | null;
  description: string | null;
  status: string;
  managerId: string | null;
  client: string | null;
  startDate: Date | null;
  endDate: Date | null;
  notes: string | null;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
};
type User = { id: string; name: string; email: string; roles: string[]; active?: boolean };
type AuditRow = { actorId: string; action: string; entityType: string; entityId: string };

const db = {
  projects: new Map<string, Proj>(),
  users: new Map<string, User>(),
  audit: [] as AuditRow[],
  schedules: [] as Array<{ projectNumber: string; status: string }>,
  orders: [] as Array<{ id: string; number: string; status: string; projectNumber: string }>,
  rfqs: [] as Array<{ id: string; number: string; status: string; projectNumber: string }>,
  loans: [] as Array<{ id: string; materialId: string; sku: string; projectNumber: string; lent: number; back: number }>,
  waiting: new Map<string, number>(),
  waitingIssues: new Map<string, number>(),
  // Working days with time on a project, not yet approved (ADR-060).
  waitingDays: new Map<string, number>(),
  cards: [] as Array<{ projectNumber: string; status: string }>,
  locks: 0,
};

vi.mock('../../shared/db.js', () => ({
  get prisma() { return makePrisma(); },
}));

function makePrisma(): unknown {
  return {
    project: {
      findUnique: async ({ where, include }: { where: { projectNumber: string }; include?: unknown }) => {
        const p = db.projects.get(where.projectNumber);
        if (!p) return null;
        if (include && (include as { manager?: boolean }).manager) {
          return { ...p, manager: p.managerId ? db.users.get(p.managerId) ?? null : null };
        }
        return p;
      },
      findFirst: async ({ where }: { where: { code?: string; NOT?: { projectNumber: string } } }) => {
        return [...db.projects.values()].find((p) => {
          if (where.code && p.code !== where.code) return false;
          if (where.NOT && p.projectNumber === where.NOT.projectNumber) return false;
          return true;
        }) ?? null;
      },
      findMany: async ({ where }: { where?: { status?: string; active?: boolean; OR?: unknown[] } }) => {
        let list = [...db.projects.values()];
        if (where?.status) list = list.filter((p) => p.status === where.status);
        if (where?.active !== undefined) list = list.filter((p) => p.active === where.active);
        return list;
      },
      create: async ({ data, include }: { data: Omit<Proj, 'createdAt' | 'updatedAt'>; include?: unknown }) => {
        const p: Proj = { ...data, createdAt: new Date(), updatedAt: new Date() };
        db.projects.set(p.projectNumber, p);
        if (include && (include as { manager?: boolean }).manager) {
          return { ...p, manager: p.managerId ? db.users.get(p.managerId) ?? null : null };
        }
        return p;
      },
      update: async ({ where, data, include }: { where: { projectNumber: string }; data: Partial<Proj> | { manager?: { connect?: { id: string }; disconnect?: boolean } }; include?: unknown }) => {
        const existing = db.projects.get(where.projectNumber);
        if (!existing) throw new Error('not found');
        const flatData = data as Partial<Proj> & { manager?: { connect?: { id: string }; disconnect?: boolean } };
        const managerId = flatData.managerId !== undefined
          ? flatData.managerId
          : flatData.manager?.connect?.id !== undefined
            ? flatData.manager.connect.id
            : flatData.manager?.disconnect === true
              ? null
              : existing.managerId;
        const updated: Proj = {
          ...existing,
          ...flatData,
          managerId,
          startDate: flatData.startDate !== undefined ? flatData.startDate : existing.startDate,
          endDate: flatData.endDate !== undefined ? flatData.endDate : existing.endDate,
          updatedAt: new Date(),
        };
        delete (updated as { manager?: unknown }).manager;
        db.projects.set(where.projectNumber, updated);
        if (include && (include as { manager?: boolean }).manager) {
          return { ...updated, manager: updated.managerId ? db.users.get(updated.managerId) ?? null : null };
        }
        return updated;
      },
    },
    auditLogEntry: {
      create: async ({ data }: { data: AuditRow }) => { db.audit.push(data); return data; },
    },
    purchaseOrder: {
      findMany: async ({ where }: { where: { projectNumber: string; status: { in: string[] } } }) =>
        db.orders.filter((o) => o.projectNumber === where.projectNumber && where.status.in.includes(o.status)),
    },
    rfq: {
      findMany: async ({ where }: { where: { projectNumber: string; status: { in: string[] } } }) =>
        db.rfqs.filter((r) => r.projectNumber === where.projectNumber && where.status.in.includes(r.status)),
    },
    inventoryTransaction: {
      findMany: async ({ where }: { where: { projectNumber?: string } }) => db.loans
        .filter((l) => l.projectNumber === where.projectNumber)
        .map((l) => ({ id: l.id, materialId: l.materialId, quantity: new Prisma.Decimal(-l.lent), material: { sku: l.sku } })),
      groupBy: async ({ where }: { where: { referenceId: { in: string[] } } }) => db.loans
        .filter((l) => where.referenceId.in.includes(l.id))
        .map((l) => ({ referenceId: l.id, _sum: { quantity: new Prisma.Decimal(l.back) } })),
    },
    adjustmentRequest: {
      count: async ({ where }: { where: { OR: Array<{ projectNumber?: string; heldForProject?: string }> } }) =>
        db.waiting.get(where.OR[0]!.projectNumber ?? '') ?? 0,
    },
    jobCard: {
      count: async ({ where }: { where: { status: { in: string[] }; lines: { some: { step: { schedule: { projectNumber: string } } } } } }) =>
        db.cards.filter((c) => c.projectNumber === where.lines.some.step.schedule.projectNumber && where.status.in.includes(c.status)).length,
    },
    timesheet: {
      // Counts only with the filter the service must send: every day not approved yet.
      count: async ({ where }: { where: { status?: { not?: string }; entries: { some: { step: { schedule: { projectNumber: string } } } } } }) =>
        where.status?.not === 'APPROVED' ? db.waitingDays.get(where.entries.some.step.schedule.projectNumber) ?? 0 : 0,
    },
    issueRequest: {
      count: async ({ where }: { where: { projectNumber: string } }) => db.waitingIssues.get(where.projectNumber) ?? 0,
    },
    projectSchedule: {
      count: async ({ where }: { where: { projectNumber: string; status: { in: string[] } } }) =>
        db.schedules.filter((s) => s.projectNumber === where.projectNumber && where.status.in.includes(s.status)).length,
    },
    // No quality plan in these tests: integration/quality-plans covers an unsigned plan blocking a close (ADR-056).
    qualityPlan: { findFirst: async () => null, findMany: async () => [] },
    qualityRecord: { count: async () => 0 },
    // The service wraps each mutation and its audit write in one transaction;
    // the mock runs the callback against the same in-memory client.
    // Who may be named its manager (ADR-093): their roles, read under the accounts lock.
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        const u = db.users.get(where.id);
        return u ? { name: u.name, active: u.active ?? true, roles: u.roles.map((name) => ({ role: { name } })) } : null;
      },
    },
    $executeRaw: async () => { db.locks += 1; return 0; },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(makePrisma()),
    // The row lock taken before counting open schedules.
    // Who manages it, read with the row held, for closing without close:project.
    $queryRaw: async (sql: TemplateStringsArray, ...values: unknown[]) => {
      db.locks += 1;
      return sql.join('?').includes('manager_id') ? [{ manager_id: db.projects.get(values[0] as string)?.managerId ?? null }] : [];
    },
  };
}

beforeEach(() => {
  db.projects.clear();
  db.users.clear();
  db.audit.length = 0;
  db.schedules.length = 0;
  db.orders.length = 0;
  db.rfqs.length = 0;
  db.loans.length = 0;
  db.waiting.clear();
  db.waitingIssues.clear();
  db.waitingDays.clear();
  db.cards = [];
  db.locks = 0;
  db.users.set('user-1', { id: 'user-1', name: 'Alice', email: 'alice@example.com', roles: ['ADMIN'] });
  db.users.set('user-2', { id: 'user-2', name: 'Bob', email: 'bob@example.com', roles: ['PROJECT_MANAGER'] });
  db.users.set('user-3', { id: 'user-3', name: 'Carol', email: 'carol@example.com', roles: ['SALES'] });
  db.users.set('user-4', { id: 'user-4', name: 'Dan', email: 'dan@example.com', roles: ['DIRECTOR', 'VIEWER'] });
});

const ADMIN = { canClose: true };

describe('ProjectService', () => {
  it('creates a project and writes audit', async () => {
    const { ProjectService } = await import('./project.service.js');
    const p = await ProjectService.create({
      projectNumber: 'PRJ-100',
      name: 'Test project',
      code: 'TP-100',
    }, 'user-1');
    expect(p.projectNumber).toBe('PRJ-100');
    expect(p.status).toBe('PLANNING');
    expect(p.active).toBe(true);
    expect(db.audit[0]).toMatchObject({ action: 'CREATE', entityType: 'Project' });
  });

  it('rejects duplicate code', async () => {
    const { ProjectService } = await import('./project.service.js');
    await ProjectService.create({ projectNumber: 'P-1', name: 'A', code: 'ABC' }, 'user-1');
    await expect(
      ProjectService.create({ projectNumber: 'P-2', name: 'B', code: 'ABC' }, 'user-1'),
    ).rejects.toThrow(/code/i);
  });

  it('rejects end date earlier than start date', async () => {
    const { ProjectService } = await import('./project.service.js');
    await expect(
      ProjectService.create({
        projectNumber: 'P-3',
        name: 'X',
        startDate: '2026-09-10',
        endDate: '2026-09-01',
      }, 'user-1'),
    ).rejects.toThrow(/end date/i);
  });

  it('updates and archives', async () => {
    const { ProjectService } = await import('./project.service.js');
    await ProjectService.create({ projectNumber: 'P-4', name: 'X' }, 'user-1');
    const updated = await ProjectService.update({ projectNumber: 'P-4', name: 'Renamed', managerId: 'user-2' }, 'user-1', ADMIN);
    expect(updated.name).toBe('Renamed');
    expect(updated.managerId).toBe('user-2');
    const archived = await ProjectService.archive('P-4', 'user-1', ADMIN);
    expect(archived.active).toBe(false);
    expect(archived.status).toBe('CANCELLED');
  });

  it('refuses Completed while a schedule is open, and allows it once every schedule is closed', async () => {
    const { ProjectService } = await import('./project.service.js');
    await ProjectService.create({ projectNumber: 'P-7', name: 'X', status: 'ACTIVE' }, 'user-1');
    db.schedules.push({ projectNumber: 'P-7', status: 'DONE' }, { projectNumber: 'P-7', status: 'ACTIVE' });
    await expect(ProjectService.update({ projectNumber: 'P-7', status: 'COMPLETED' }, 'user-1', ADMIN)).rejects.toThrow(/1 open schedule/);
    // Counted with the project's row locked, inside the update's transaction.
    expect(db.locks).toBe(1);
    db.schedules[1]!.status = 'CANCELLED';
    expect((await ProjectService.update({ projectNumber: 'P-7', status: 'COMPLETED' }, 'user-1', ADMIN)).status).toBe('COMPLETED');
  });

  // System audit E1: a project closes only when nothing still depends on it.
  it('refuses closing while orders, RFQs, tool loans or write-offs remain, and lists them', async () => {
    const { ProjectService } = await import('./project.service.js');
    await ProjectService.create({ projectNumber: 'P-8', name: 'X', status: 'ACTIVE' }, 'user-1');
    db.orders.push({ id: 'po-1', number: 'AFRI-0101', status: 'APPROVED', projectNumber: 'P-8' }, { id: 'po-2', number: 'AFRI-0102', status: 'RECEIVED', projectNumber: 'P-8' });
    db.rfqs.push({ id: 'rfq-1', number: 'AFRI-02A-0008-01', status: 'SENT', projectNumber: 'P-8' });
    db.loans.push({ id: 'loan-1', materialId: 't1', sku: 'GRINDER-01', projectNumber: 'P-8', lent: 1, back: 0 });
    db.waiting.set('P-8', 2);
    db.waitingIssues.set('P-8', 1);
    const { blockers } = await ProjectService.closingCheck('P-8', 'CANCELLED');
    expect(blockers.map((b) => b.kind)).toEqual(['ORDER', 'RFQ', 'LOAN', 'APPROVAL', 'APPROVAL']);
    // ADR-043: an issue waiting for the Workshop Manager would issue to a closed project.
    expect(blockers[4]!.text).toMatch(/1 issue of its material waiting for the Workshop Manager/);
    expect(blockers[0]).toMatchObject({ id: 'po-1', text: expect.stringMatching(/AFRI-0101 is approved/) });
    await expect(ProjectService.update({ projectNumber: 'P-8', status: 'CANCELLED' }, 'user-1', ADMIN)).rejects.toMatchObject({ code: 'INVALID_STATE', message: expect.stringMatching(/can't be cancelled yet/) });
    await expect(ProjectService.archive('P-8', 'user-1', ADMIN)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect(db.projects.get('P-8')).toMatchObject({ status: 'ACTIVE', active: true });

    db.orders[0]!.status = 'CLOSED';
    db.rfqs[0]!.status = 'AWARDED';
    db.loans[0]!.back = 1;
    db.waiting.clear();
    db.waitingIssues.clear();
    expect((await ProjectService.update({ projectNumber: 'P-8', status: 'CANCELLED' }, 'user-1', ADMIN))).toMatchObject({ status: 'CANCELLED', active: false });
  });

  // ADR-060: hours approved after it closes would change a closed job's cost.
  it('refuses closing while a working day with time on it is not approved', async () => {
    const { ProjectService } = await import('./project.service.js');
    await ProjectService.create({ projectNumber: 'P-11', name: 'X', status: 'ACTIVE' }, 'user-1');
    db.waitingDays.set('P-11', 2);
    const { blockers } = await ProjectService.closingCheck('P-11', 'COMPLETED');
    expect(blockers).toEqual([{ kind: 'APPROVAL', text: expect.stringMatching(/2 timesheets \(a person's working day each\) with time on it not approved yet/) }]);
    await expect(ProjectService.update({ projectNumber: 'P-11', status: 'COMPLETED' }, 'user-1', ADMIN)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    db.waitingDays.clear();
    expect((await ProjectService.update({ projectNumber: 'P-11', status: 'COMPLETED' }, 'user-1', ADMIN)).status).toBe('COMPLETED');
  });

  // ADR-073: a card not decided may still put hours on the job.
  it('refuses closing while a job card with its work is not decided', async () => {
    const { ProjectService } = await import('./project.service.js');
    await ProjectService.create({ projectNumber: 'P-12', name: 'X', status: 'ACTIVE' }, 'user-1');
    for (const status of ['OPEN', 'SUBMITTED', 'RETURNED']) {
      db.cards = [{ projectNumber: 'P-12', status }];
      expect((await ProjectService.closingCheck('P-12', 'COMPLETED')).blockers).toEqual([{ kind: 'APPROVAL', text: expect.stringMatching(/1 job card /) }]);
    }
    db.cards = [{ projectNumber: 'P-12', status: 'APPROVED' }, { projectNumber: 'P-12', status: 'CLOSED' }, { projectNumber: 'P-13', status: 'OPEN' }];
    expect((await ProjectService.closingCheck('P-12', 'COMPLETED')).blockers).toEqual([]);
  });

  // System audit E2: status decides whether a project is active.
  it('keeps active in step with status, both ways', async () => {
    const { ProjectService } = await import('./project.service.js');
    await ProjectService.create({ projectNumber: 'P-9', name: 'X', status: 'ACTIVE' }, 'user-1');
    expect((await ProjectService.update({ projectNumber: 'P-9', status: 'COMPLETED' }, 'user-1', ADMIN)).active).toBe(false);
    expect((await ProjectService.update({ projectNumber: 'P-9', status: 'ACTIVE' }, 'user-1', ADMIN)).active).toBe(true);
    expect((await ProjectService.update({ projectNumber: 'P-9', status: 'ON_HOLD' }, 'user-1', ADMIN)).active).toBe(true);
    expect((await ProjectService.create({ projectNumber: 'P-10', name: 'Y', status: 'CANCELLED' }, 'user-1')).active).toBe(false);
  });

  it('disconnects manager when null passed', async () => {
    const { ProjectService } = await import('./project.service.js');
    await ProjectService.create({ projectNumber: 'P-5', name: 'X', managerId: 'user-1' }, 'user-1');
    const updated = await ProjectService.update({ projectNumber: 'P-5', managerId: null }, 'user-1', ADMIN);
    expect(updated.managerId).toBeNull();
  });

  // System audit E3: closing takes close:project, or being the project's manager.
  it("lets only an Admin or the project's manager complete, cancel, archive or hand it on", async () => {
    const { ProjectService, CLOSE_REFUSED, HANDOVER_REFUSED } = await import('./project.service.js');
    const SALES = { canClose: false };
    await ProjectService.create({ projectNumber: 'P-11', name: 'X', status: 'ACTIVE', managerId: 'user-2' }, 'user-1');
    // Editing stays with manage:projects; closing and handing on don't.
    expect((await ProjectService.update({ projectNumber: 'P-11', name: 'Renamed', managerId: 'user-2' }, 'user-3', SALES)).name).toBe('Renamed');
    for (const status of ['COMPLETED', 'CANCELLED'] as const) {
      await expect(ProjectService.update({ projectNumber: 'P-11', status }, 'user-3', SALES)).rejects.toMatchObject({ code: 'FORBIDDEN', message: CLOSE_REFUSED });
    }
    await expect(ProjectService.archive('P-11', 'user-3', SALES)).rejects.toMatchObject({ code: 'FORBIDDEN', message: CLOSE_REFUSED });
    await expect(ProjectService.update({ projectNumber: 'P-11', managerId: 'user-3' }, 'user-3', SALES)).rejects.toMatchObject({ code: 'FORBIDDEN', message: HANDOVER_REFUSED });
    expect(db.projects.get('P-11')).toMatchObject({ status: 'ACTIVE', managerId: 'user-2' });
    // Its manager closes it without the permission.
    expect((await ProjectService.update({ projectNumber: 'P-11', status: 'COMPLETED' }, 'user-2', SALES)).status).toBe('COMPLETED');
    // Reopening isn't closing.
    expect((await ProjectService.update({ projectNumber: 'P-11', status: 'ACTIVE' }, 'user-3', SALES)).status).toBe('ACTIVE');
  });

  // ADR-093: only someone whose job it is is named, as naming gives the project's money and work.
  it('names only a Project Manager, the Director or an Admin', async () => {
    const { ProjectService } = await import('./project.service.js');
    await expect(ProjectService.create({ projectNumber: 'P-20', name: 'X', managerId: 'user-3' }, 'user-1'))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: "Carol isn't a Project Manager. Give them the Project Manager role first, or name the Director or an Admin." });
    expect(db.projects.has('P-20')).toBe(false);
    await expect(ProjectService.create({ projectNumber: 'P-20', name: 'X', managerId: 'nobody' }, 'user-1')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    // An inactive account isn't named, whatever its roles.
    db.users.set('user-9', { id: 'user-9', name: 'Gone', email: 'gone@example.com', roles: ['PROJECT_MANAGER'], active: false });
    await expect(ProjectService.create({ projectNumber: 'P-20', name: 'X', managerId: 'user-9' }, 'user-1'))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: "Gone's account is inactive: name someone whose account is active." });
    expect(db.projects.has('P-20')).toBe(false);
    for (const [n, managerId] of [['P-21', 'user-2'], ['P-22', 'user-4'], ['P-23', 'user-1']] as const) {
      expect((await ProjectService.create({ projectNumber: n, name: 'X', managerId }, 'user-1')).managerId).toBe(managerId);
    }
    // A handover is checked the same way, with the project's row held.
    await expect(ProjectService.update({ projectNumber: 'P-21', managerId: 'user-3' }, 'user-1', ADMIN)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(db.projects.get('P-21')!.managerId).toBe('user-2');
    db.locks = 0;
    expect((await ProjectService.update({ projectNumber: 'P-21', managerId: 'user-4' }, 'user-1', ADMIN)).managerId).toBe('user-4');
    expect(db.locks).toBe(2);
  });

  it('leaves a manager named before the rule in place while the rest of the project changes', async () => {
    const { ProjectService } = await import('./project.service.js');
    await ProjectService.create({ projectNumber: 'P-24', name: 'X' }, 'user-1');
    db.projects.get('P-24')!.managerId = 'user-3';
    expect(await ProjectService.update({ projectNumber: 'P-24', name: 'Renamed', managerId: 'user-3' }, 'user-1', ADMIN)).toMatchObject({ name: 'Renamed', managerId: 'user-3' });
  });

  it('throws when not found', async () => {
    const { ProjectService } = await import('./project.service.js');
    await expect(ProjectService.getById('NOPE')).rejects.toThrow(/Project not found/i);
  });

  it('rejects empty name', async () => {
    const { ProjectService } = await import('./project.service.js');
    await expect(
      ProjectService.create({ projectNumber: 'P-6', name: '   ' }, 'user-1'),
    ).rejects.toThrow(/name/i);
  });
});