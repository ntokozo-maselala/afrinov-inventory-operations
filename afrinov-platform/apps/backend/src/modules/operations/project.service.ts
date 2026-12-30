// Project management service.
//
// The Project entity already exists in the schema as a reference target for
// inventory transactions (`projectNumber`). This service extends it with a
// full project master: name, code, status, dates, manager (FK to User),
// client, and notes. `projectNumber` remains the canonical primary key so
// existing transaction references keep working.
import { Prisma } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { Errors } from '../../shared/errors.js';
import { ProjectScheduleService } from './project-schedule.service.js';
import { QualityPlanService } from '../quality/quality-plan.service.js';
import { QualityRecordService } from '../quality/quality-record.service.js';
import { toolsOutOn } from '../../shared/inventory/tool-loans.js';

export type ProjectStatus = 'PLANNING' | 'ACTIVE' | 'ON_HOLD' | 'COMPLETED' | 'CANCELLED';

export const PROJECT_STATUSES: ProjectStatus[] = [
  'PLANNING',
  'ACTIVE',
  'ON_HOLD',
  'COMPLETED',
  'CANCELLED',
];

export interface CreateProjectInput {
  projectNumber: string;
  name: string;
  code?: string;
  description?: string;
  status?: ProjectStatus;
  managerId?: string;
  client?: string;
  startDate?: string;
  endDate?: string;
  notes?: string;
}

export interface UpdateProjectInput {
  projectNumber: string;
  name?: string;
  code?: string | null;
  description?: string | null;
  status?: ProjectStatus;
  managerId?: string | null;
  client?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  notes?: string | null;
  /** Why a completed or cancelled project is being reopened (F23-5): required then, kept in the audit entry. */
  reason?: string;
}

/**
 * The manager as every project answer carries it: id and name only. No screen
 * shows a manager's email, so it is not sent to everyone signed in (F23-10).
 */
const MANAGER_INCLUDE = { manager: { select: { id: true, name: true } } } as const;

/** A project that takes no more work: its status says so, and it is inactive. */
export const isClosedStatus = (status: string): boolean => status === 'COMPLETED' || status === 'CANCELLED';

/** What has to be dealt with before a project can be completed or cancelled (system audit E1). */
export interface ClosingBlocker {
  kind: 'ORDER' | 'RFQ' | 'LOAN' | 'APPROVAL' | 'SCHEDULE' | 'QUALITY';
  text: string;
  /** ORDER and RFQ: which one, to link to it. */
  id?: string;
}

/** An order not yet finished: its lines may still be bought or received. */
const OPEN_ORDER_STATUSES = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PARTIALLY_RECEIVED'] as const;

/**
 * Orders still open, requests for quotation not yet awarded or cancelled,
 * tools still out on loan to it, write-offs of its stock and issues of its
 * material waiting for approval; and, to complete it, open schedules. Closing with any of these
 * left would land deliveries, loans or stock on a project that takes no more
 * work. Stock held for it is not in the way: once it is closed, Leftovers
 * moves that to Stores. Sales RFQs are prices asked for, never closed, so they
 * don't count.
 */
async function closingBlockers(projectNumber: string, to: 'COMPLETED' | 'CANCELLED', db: Prisma.TransactionClient): Promise<ClosingBlocker[]> {
  const [orders, rfqs, tools, waiting, issues, schedules, qualityPlan, ncrs, days, cards] = await Promise.all([
    db.purchaseOrder.findMany({ where: { projectNumber, status: { in: [...OPEN_ORDER_STATUSES] } }, select: { id: true, number: true, status: true }, orderBy: { number: 'asc' } }),
    db.rfq.findMany({ where: { projectNumber, status: { in: ['DRAFT', 'SENT'] } }, select: { id: true, number: true, status: true }, orderBy: { number: 'asc' } }),
    toolsOutOn(db, { projectNumber }),
    db.adjustmentRequest.count({ where: { status: { in: ['PENDING', 'CHANGES_REQUESTED'] }, OR: [{ projectNumber }, { heldForProject: projectNumber }] } }),
    db.issueRequest.count({ where: { status: 'PENDING', projectNumber } }),
    to === 'COMPLETED' ? ProjectScheduleService.openCount(projectNumber, db) : Promise.resolve(0),
    to === 'COMPLETED' ? QualityPlanService.completionBlocker(projectNumber, db) : Promise.resolve(null),
    to === 'COMPLETED' ? QualityRecordService.openNcrs(projectNumber, db) : Promise.resolve(0),
    // ADR-060: working days with time on it, not yet decided. Either way: hours
    // approved after it closes would change a closed job's cost.
    db.timesheet.count({ where: { status: { not: 'APPROVED' }, jobCard: null, entries: { some: { step: { schedule: { projectNumber } } } } } }),
    // ADR-073: job cards with its work on them, not yet decided or closed.
    db.jobCard.count({ where: { status: { in: ['OPEN', 'SUBMITTED', 'RETURNED'] }, lines: { some: { step: { schedule: { projectNumber } } } } } }),
  ]);
  const word = (s: string) => s.toLowerCase().replace('_', ' ');
  const blockers: ClosingBlocker[] = [
    ...orders.map((o): ClosingBlocker => ({ kind: 'ORDER', id: o.id, text: `Order ${o.number} is ${word(o.status)}: close, cancel or finish receiving it` })),
    ...rfqs.map((r): ClosingBlocker => ({ kind: 'RFQ', id: r.id, text: `Request for quotation ${r.number} is ${word(r.status)}: award or cancel it` })),
    ...tools.map((t): ClosingBlocker => ({ kind: 'LOAN', text: `${t.out.toString()} × ${t.sku} still out on loan to it: check them in` })),
  ];
  if (waiting > 0) blockers.push({ kind: 'APPROVAL', text: `${waiting} write-off${waiting === 1 ? '' : 's'} of its stock waiting for approval` });
  // ADR-043: approving one would issue to a project that takes no more.
  if (issues > 0) blockers.push({ kind: 'APPROVAL', text: `${issues} issue${issues === 1 ? '' : 's'} of its material waiting for the Workshop Manager: approve, reject or cancel ${issues === 1 ? 'it' : 'them'}` });
  if (schedules > 0) blockers.push({ kind: 'SCHEDULE', text: `${schedules} open schedule${schedules === 1 ? '' : 's'}: finish or cancel ${schedules === 1 ? 'it' : 'them'}` });
  // ADR-061: a plan still a draft, or one in force with a clearance still to sign, means the job isn't shown finished. A job called off stops, so it may still be cancelled.
  if (qualityPlan) blockers.push({ kind: 'QUALITY', text: qualityPlan });
  // ADR-051: a non-conformance still open isn't put right yet.
  if (ncrs > 0) blockers.push({ kind: 'QUALITY', text: `${ncrs} NCR${ncrs === 1 ? '' : 's'} still open: close ${ncrs === 1 ? 'it' : 'them'}` });
  if (days > 0) blockers.push({ kind: 'APPROVAL', text: `${days} timesheet${days === 1 ? '' : 's'} (a person's working day each) with time on it not approved yet: approve ${days === 1 ? 'it' : 'them'}, or move the time off it` });
  if (cards > 0) blockers.push({ kind: 'APPROVAL', text: `${cards} job card${cards === 1 ? '' : 's'} with its work on ${cards === 1 ? 'it' : 'them'} not approved yet: approve ${cards === 1 ? 'it' : 'them'}, or wait for the cut-off` });
  return blockers;
}

/**
 * Refuses to close a project until nothing still depends on it. Its row is
 * held FOR UPDATE; issuing, lending, ordering for it and changing its
 * schedules hold it FOR SHARE, so none can start between this check and the
 * change committing.
 */
async function assertClosable(projectNumber: string, to: 'COMPLETED' | 'CANCELLED', tx: Prisma.TransactionClient): Promise<void> {
  // The caller holds the row FOR UPDATE already (`lockProject`).
  const blockers = await closingBlockers(projectNumber, to, tx);
  if (blockers.length > 0) {
    throw Errors.invalidState(`Project ${projectNumber} can't be ${to === 'COMPLETED' ? 'completed' : 'cancelled'} yet: ${blockers.map((b) => b.text).join('; ')}.`, { blockers });
  }
}

/**
 * Whether the caller holds close:project (system audit E3), and whether they
 * hold manage:projects (F23-3). Someone without manage:projects may still
 * complete, cancel, reopen, archive or hand on a project they manage, and
 * change nothing else about it.
 */
export interface CloseRights { canClose: boolean; canEdit?: boolean }

export const CLOSE_REFUSED = "Only an Admin or the project's manager completes, cancels or archives a project.";
export const HANDOVER_REFUSED = "Only an Admin or the project's manager hands the project to another manager.";
export const REOPEN_REFUSED = "Only an Admin or the project's manager reopens a completed or cancelled project.";
export const DETAILS_REFUSED = "Only someone who manages projects changes a project's details. As its manager you may complete, cancel, reopen or hand it on.";
export const MANAGE_REFUSED = 'Missing permission: manage:projects';

/** The fields a project's own manager may change without manage:projects (F23-3). */
const MANAGER_FIELDS = new Set(['projectNumber', 'status', 'managerId', 'reason']);

/**
 * Holds the project's row FOR UPDATE and reads it as it is now, so whether a
 * change closes, reopens or hands it on is decided from the row no one else
 * can change until this commits (F23-3, F23-4, F23-5).
 */
async function lockProject(projectNumber: string, tx: Prisma.TransactionClient) {
  await tx.$queryRaw`SELECT 1 FROM "projects" WHERE "project_number" = ${projectNumber} FOR UPDATE`;
  const row = await tx.project.findUnique({ where: { projectNumber } });
  if (!row) throw Errors.notFound('Project');
  return row;
}

/**
 * Someone without manage:projects reaches a project only as its manager, or
 * holding close:project, and then only to complete, cancel, reopen, archive or
 * hand it on (F23-3). Read from the row already held, so a handover can't slip
 * between.
 */
function assertManagerOrEditor(current: { managerId: string | null }, actorId: string, rights: CloseRights): void {
  if (rights.canEdit !== false || rights.canClose) return;
  if (current.managerId !== actorId) throw Errors.forbidden(MANAGE_REFUSED);
}

/** Codes are unique in any capitals, checked under one lock so two saves can't both pass (F23-7). */
async function lockProjectCodes(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('afrinov:project-code'))`;
}

async function checkCodeFree(code: string, except: string | null, tx: Prisma.TransactionClient): Promise<void> {
  const dup = await tx.project.findFirst({
    where: { code: { equals: code, mode: 'insensitive' }, ...(except ? { NOT: { projectNumber: except } } : {}) },
    select: { projectNumber: true, code: true },
  });
  if (dup) throw Errors.conflict(`Project code "${code}" is already used by ${dup.projectNumber}.`, { field: 'code' });
}

/** A manager is an active person, never a client's (F23-6). */
async function checkManager(managerId: string, tx: Prisma.TransactionClient): Promise<void> {
  const u = await tx.user.findUnique({ where: { id: managerId }, select: { active: true, roles: { select: { role: { select: { name: true } } } } } });
  if (!u || !u.active || u.roles.some((r) => r.role.name === 'CLIENT')) {
    throw Errors.validation("Choose an active person as the project's manager.", { field: 'managerId' });
  }
}

/** Optional text: trimmed, and blank becomes nothing (F23-1, F23-7). */
const optional = (v: string | null | undefined): string | null => {
  const t = (v ?? '').trim();
  return t ? t : null;
};

/**
 * Completing, cancelling, reopening or archiving a project, and changing its
 * manager, take close:project or being its manager (system audit E3, ADR-039).
 * Creating and editing it stay with manage:projects. The manager is read from
 * the row held by `lockProject`, so a handover can't slip between.
 */
function assertMayClose(current: { managerId: string | null }, actorId: string, rights: CloseRights, refused: string): void {
  if (rights.canClose) return;
  if (current.managerId !== actorId) throw Errors.forbidden(refused);
}

function toDateOrNull(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw Errors.validation('Invalid date');
  return d;
}

function validateDates(start?: string | null, end?: string | null): void {
  if (start && end) {
    if (new Date(end).getTime() < new Date(start).getTime()) {
      throw Errors.validation('End date cannot be earlier than start date');
    }
  }
}

export const ProjectService = {
  async list(filter: { q?: string; status?: ProjectStatus; active?: boolean } = {}) {
    const where: Prisma.ProjectWhereInput = {};
    if (filter.status) where.status = filter.status;
    if (filter.active !== undefined) where.active = filter.active;
    if (filter.q) {
      where.OR = [
        { projectNumber: { contains: filter.q, mode: 'insensitive' } },
        { name: { contains: filter.q, mode: 'insensitive' } },
        { code: { contains: filter.q, mode: 'insensitive' } },
        { client: { contains: filter.q, mode: 'insensitive' } },
      ];
    }
    return prisma.project.findMany({
      where,
      include: MANAGER_INCLUDE,
      orderBy: [{ active: 'desc' }, { startDate: 'desc' }, { projectNumber: 'asc' }],
    });
  },

  /** Whether this person manages the project now (F23-3); closing-check lets them read it. */
  async isManager(projectNumber: string, actorId: string): Promise<boolean> {
    const p = await prisma.project.findUnique({ where: { projectNumber }, select: { managerId: true } });
    return !!p && p.managerId === actorId;
  },

  async getById(projectNumber: string) {
    const p = await prisma.project.findUnique({
      where: { projectNumber },
      include: MANAGER_INCLUDE,
    });
    if (!p) throw Errors.notFound('Project');
    return p;
  },

  async create(input: CreateProjectInput, actorId: string) {
    const projectNumber = input.projectNumber.trim();
    const name = input.name.trim();
    if (!projectNumber) throw Errors.validation('Project number is required', { field: 'projectNumber' });
    if (!name) throw Errors.validation('Project name is required', { field: 'name' });
    if (input.endDate && input.startDate && new Date(input.endDate).getTime() < new Date(input.startDate).getTime()) {
      throw Errors.validation('End date cannot be earlier than start date');
    }
    validateDates(input.startDate, input.endDate);
    const code = optional(input.code);

    const created = await prisma.$transaction(async (tx) => {
      // A second project with the same number is named as such, not as a duplicate code (F23-2).
      if (await tx.project.findUnique({ where: { projectNumber }, select: { projectNumber: true } })) {
        throw Errors.conflict(`A project numbered ${projectNumber} already exists.`, { field: 'projectNumber' });
      }
      if (code) {
        await lockProjectCodes(tx);
        await checkCodeFree(code, null, tx);
      }
      if (input.managerId) await checkManager(input.managerId, tx);
      const project = await tx.project.create({
        data: {
          projectNumber,
          name,
          code,
          description: optional(input.description),
          status: input.status ?? 'PLANNING',
          managerId: input.managerId ?? null,
          client: optional(input.client),
          startDate: toDateOrNull(input.startDate),
          endDate: toDateOrNull(input.endDate),
          notes: optional(input.notes),
          // Status decides (system audit E2): a project is active unless completed or cancelled.
          active: !isClosedStatus(input.status ?? 'PLANNING'),
        },
        include: MANAGER_INCLUDE,
      });
      // The project row and its audit record commit together, so a change can
      // never be recorded without the history entry that explains it.
      await tx.auditLogEntry.create({
        data: {
          actorId,
          action: 'CREATE',
          entityType: 'Project',
          entityId: project.projectNumber,
          after: project as unknown as Prisma.InputJsonValue,
        },
      });
      return project;
    });
    return created;
  },
  async update(input: UpdateProjectInput, actorId: string, rights: CloseRights) {
    const before = await prisma.project.findUnique({ where: { projectNumber: input.projectNumber } });
    if (!before) throw Errors.notFound('Project');

    if (input.endDate !== undefined && input.startDate !== undefined) {
      validateDates(input.startDate, input.endDate);
    } else if (input.endDate !== undefined && input.endDate && before.startDate) {
      validateDates(before.startDate.toISOString(), input.endDate);
    } else if (input.startDate !== undefined && input.startDate && before.endDate) {
      validateDates(input.startDate, before.endDate.toISOString());
    }

    // Its own manager, without manage:projects, changes only its status and manager (F23-3).
    if (rights.canEdit === false) {
      const other = Object.entries(input).find(([k, v]) => v !== undefined && !MANAGER_FIELDS.has(k));
      if (other) throw Errors.forbidden(DETAILS_REFUSED);
    }
    const code = input.code === undefined ? undefined : optional(input.code);

    const data: Prisma.ProjectUpdateInput = {};
    if (input.name !== undefined) {
      // A name of spaces is refused here as on creating (F23-8).
      const name = input.name.trim();
      if (!name) throw Errors.validation('Project name is required', { field: 'name' });
      data.name = name;
    }
    if (code !== undefined) data.code = code;
    if (input.description !== undefined) data.description = optional(input.description);
    if (input.status !== undefined) {
      data.status = input.status;
      // Status decides whether it is active (system audit E2).
      data.active = !isClosedStatus(input.status);
    }
    if (input.managerId !== undefined) {
      data.manager = input.managerId === null
        ? { disconnect: true }
        : { connect: { id: input.managerId } };
    }
    if (input.client !== undefined) data.client = optional(input.client);
    if (input.startDate !== undefined) data.startDate = toDateOrNull(input.startDate);
    if (input.endDate !== undefined) data.endDate = toDateOrNull(input.endDate);
    if (input.notes !== undefined) data.notes = optional(input.notes);

    const reason = input.reason?.trim();
    const after = await prisma.$transaction(async (tx) => {
      // Everything below is decided from the row as it is now, held until this
      // commits, never from the reading above: a close committed in between
      // still makes this a reopening (F23-5).
      const current = await lockProject(input.projectNumber, tx);
      assertManagerOrEditor(current, actorId, rights);
      const closing = !!input.status && isClosedStatus(input.status) && input.status !== current.status;
      // Reopening a completed or cancelled project takes the same right as closing it, and a reason (F23-5).
      const reopening = !!input.status && !isClosedStatus(input.status) && isClosedStatus(current.status);
      if (reopening && !reason) throw Errors.validation('Say why the project is being reopened.', { field: 'reason' });
      const managerChanging = input.managerId !== undefined && input.managerId !== current.managerId;
      if (closing || reopening || managerChanging) assertMayClose(current, actorId, rights, closing ? CLOSE_REFUSED : reopening ? REOPEN_REFUSED : HANDOVER_REFUSED);
      if (code) {
        await lockProjectCodes(tx);
        await checkCodeFree(code, input.projectNumber, tx);
      }
      if (managerChanging && input.managerId) await checkManager(input.managerId, tx);
      // A project closes only when nothing still depends on it (system audit E1);
      // completing it also needs every schedule done or cancelled (ADR-032).
      if (closing) {
        await assertClosable(input.projectNumber, input.status as 'COMPLETED' | 'CANCELLED', tx);
      }
      const project = await tx.project.update({
        where: { projectNumber: input.projectNumber },
        data,
        include: MANAGER_INCLUDE,
      });
      await tx.auditLogEntry.create({
        data: {
          actorId,
          action: reopening ? 'REOPEN' : 'UPDATE',
          entityType: 'Project',
          entityId: input.projectNumber,
          before: current as unknown as Prisma.InputJsonValue,
          after: (reopening ? { ...project, reason } : project) as unknown as Prisma.InputJsonValue,
        },
      });
      return project;
    });
    return after;
  },

  /** What must be dealt with before the project can be completed or cancelled, for the screen to show first. */
  async closingCheck(projectNumber: string, to: 'COMPLETED' | 'CANCELLED'): Promise<{ blockers: ClosingBlocker[] }> {
    if (!(await prisma.project.findUnique({ where: { projectNumber }, select: { projectNumber: true } }))) throw Errors.notFound('Project');
    return { blockers: await closingBlockers(projectNumber, to, prisma as unknown as Prisma.TransactionClient) };
  },

  async archive(projectNumber: string, actorId: string, rights: CloseRights) {
    const after = await prisma.$transaction(async (tx) => {
      // Read with the row held, so a completion committed in between is seen.
      const p = await lockProject(projectNumber, tx);
      assertMayClose(p, actorId, rights, CLOSE_REFUSED);
      // A finished job is never rewritten as called off (F23-4).
      if (p.status === 'COMPLETED') throw Errors.invalidState(`Project ${projectNumber} is completed, so it isn't archived: archiving would record it as cancelled.`);
      // Archiving cancels it, so the same check applies (system audit E1).
      if (p.status !== 'CANCELLED') await assertClosable(projectNumber, 'CANCELLED', tx);
      const project = await tx.project.update({
        where: { projectNumber },
        data: { active: false, status: 'CANCELLED' },
        include: MANAGER_INCLUDE,
      });
      await tx.auditLogEntry.create({
        data: {
          actorId,
          action: 'ARCHIVE',
          entityType: 'Project',
          entityId: projectNumber,
          before: { active: p.active, status: p.status },
          after: { active: false, status: 'CANCELLED' },
        },
      });
      return project;
    });
    return after;
  },
};