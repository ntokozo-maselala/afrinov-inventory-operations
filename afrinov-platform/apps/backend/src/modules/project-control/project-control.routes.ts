// Project Control (ADR-060): budgets, crews, the at-risk flag, timesheets,
// capacity, overtime and the figures that put them together. Rights are
// checked here and again in the services where they depend on the record (a
// project's own manager; who may decide on a day).
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../shared/db.js';
import { PermissionCode } from '../../shared/permissions.js';
import { requirePermission, userHasPermission } from '../../shared/authorization.js';
import { Errors } from '../../shared/errors.js';
import { parseDay } from '../../shared/working-days.js';
import { idempotentMutation } from '../../shared/idempotency.js';
import { ProjectScheduleService, type ScheduleActor } from '../operations/project-schedule.service.js';
import { ProjectBudgetService, budgetView } from './budget.service.js';
import { TimesheetService, type TimeActor } from './timesheet.service.js';
import { WorkActivityService } from './work-activity.service.js';
import { crewScope, managesOpenProject, workloadViewer } from './workload-scope.js';
import { addNewWork, giveOutDayOffWork } from './job-card.job.js';
import { CapacityService, ControlService, OvertimeService, type ControlViewer } from './control.service.js';

// A real calendar day: 2024-02-30 is refused here, not left to fail later as a 500.
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'A date as YYYY-MM-DD').refine((v) => parseDay(v) !== null, 'A date that exists, as YYYY-MM-DD');
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'A month as YYYY-MM');
const localTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'A time as YYYY-MM-DDTHH:MM, South African time');
const MAX_RANGE_DAYS = 62;

/** Puts newly planned work on today's cards at once. The plan is saved and the answer sent by then, so a failure is only logged: the next tick tries again. */
async function newWorkOnCards(req: FastifyRequest): Promise<void> {
  // Each on its own, so one failing doesn't hold up the other.
  for (const put of [addNewWork, giveOutDayOffWork]) {
    try {
      await put();
    } catch (err) {
      req.log.error({ event: 'job-cards-failed', job: put.name, err }, 'New work could not be put on job cards');
    }
  }
}

export const acceptBudgetSchema = z.object({
  clientOrderRef: z.string().max(100).nullable().optional(),
  reason: z.string().max(500).optional(),
});
export const budgetOrderRefSchema = z.object({ clientOrderRef: z.string().max(100).nullable() });
export const reworkSchema = z.object({ recipientId: z.uuid(), hours: z.number().min(0.25).max(999).refine((h) => Number(h.toFixed(2)) === h, 'Hours to 2 decimal places'), reason: z.string().trim().min(1).max(500) });
export const crewSchema = z.object({
  crew: z.array(z.object({ recipientId: z.uuid(), plannedHours: z.number().positive().max(9999.99), hoursPerDay: z.number().positive().max(24).nullable().optional() })).max(30),
});
export const dayOffWorkSchema = z.object({
  workDate: z.string().refine((v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && parseDay(v) !== null, 'A date that exists, as YYYY-MM-DD'),
  people: z.array(z.object({ recipientId: z.uuid(), hours: z.number().min(0.25).max(24).refine((h) => new Prisma.Decimal(h).decimalPlaces() <= 2, 'To 2 decimal places') })).max(30),
});
export const atRiskSchema = z.object({ reason: z.string().min(1).max(500).nullable() });
const entrySchema = z.object({
  start: localTime,
  end: localTime,
  stepId: z.uuid().nullable().optional(),
  activityId: z.uuid().nullable().optional(),
  note: z.string().max(500).nullable().optional(),
});
export const dayBodySchema = z.object({
  clockIn: localTime,
  clockOut: localTime.nullable().optional(),
  note: z.string().max(1000).nullable().optional(),
  entries: z.array(entrySchema).max(30),
});
export const createDaySchema = dayBodySchema.extend({ recipientId: z.uuid(), workDate: day });
export const decisionReasonSchema = z.object({ reason: z.string().min(1).max(500) });
export const timesheetListQuerySchema = z.object({
  from: day,
  to: day,
  status: z.enum(['DRAFT', 'SUBMITTED', 'RETURNED', 'APPROVED']).optional(),
  recipientId: z.uuid().optional(),
});
export const rangeQuerySchema = z.object({ from: day, to: day });
export const monthQuerySchema = z.object({ month });
export const capacityQuerySchema = z.object({ month, salesRfqId: z.uuid().optional(), start: day.optional(), end: day.optional() });
export const activityCreateSchema = z.object({ name: z.string().min(1).max(80) });
export const activityUpdateSchema = z.object({ name: z.string().min(1).max(80).optional(), active: z.boolean().optional() });
export const activityListQuerySchema = z.object({ all: z.enum(['true', 'false']).optional() });

function parse<T>(schema: z.ZodType<T>, body: unknown, what: string): T {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) throw Errors.validation(`Invalid ${what}`, parsed.error.flatten() as unknown as Record<string, unknown>);
  return parsed.data;
}

const actorId = (req: unknown) => (req as { user: { id: string } }).user.id;
const param = (req: FastifyRequest, name: string) => (req.params as Record<string, string>)[name] ?? '';

function checkRange(from: string, to: string): void {
  if (to < from) throw Errors.validation('The range ends on or after the day it starts.');
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  if (days > MAX_RANGE_DAYS) throw Errors.validation(`Ask for at most ${MAX_RANGE_DAYS} days at a time.`);
}

async function scheduleActor(req: FastifyRequest): Promise<ScheduleActor> {
  return { id: actorId(req), manageAll: await userHasPermission(req, PermissionCode.ManageProjectSchedule) };
}

async function timeActor(req: FastifyRequest): Promise<TimeActor> {
  return { id: actorId(req), seesMoney: await userHasPermission(req, PermissionCode.ViewProjectBudget) };
}

async function managerOf(projectNumber: string): Promise<string | null> {
  const p = await prisma.project.findUnique({ where: { projectNumber }, select: { managerId: true } });
  if (!p) throw Errors.notFound('Project');
  return p.managerId;
}

/** What this person may see of a project: its own manager sees its money and quality, and whoever sees who is busy its crews. */
async function controlViewer(req: FastifyRequest, projectNumber: string): Promise<ControlViewer> {
  const id = actorId(req);
  const [money, sales, quality, manager] = await Promise.all([
    userHasPermission(req, PermissionCode.ViewProjectBudget),
    userHasPermission(req, PermissionCode.ViewSalesRfq),
    userHasPermission(req, PermissionCode.ViewQuality),
    managerOf(projectNumber),
  ]);
  const own = manager === id;
  const crews = await crewScope(await workloadViewer(req), manager);
  return { id, seesMoney: money || own, seesSales: sales, seesQuality: quality || own, crews };
}

/**
 * Capacity: those who plan work or take it on. Workshop and management, whoever
 * changes any project's schedules, Sales (can we take this job?), and anyone
 * who manages an open project.
 */
async function requireCapacityRight(req: FastifyRequest): Promise<void> {
  for (const p of [PermissionCode.ViewTime, PermissionCode.ViewWorkload, PermissionCode.ManageProjectSchedule, PermissionCode.ViewProjectBudget, PermissionCode.AcceptProjectBudget]) {
    if (await userHasPermission(req, p)) return;
  }
  if (await managesOpenProject(actorId(req))) return;
  throw Errors.forbidden('Capacity is for the workshop, management, Sales and project managers.');
}

export async function projectControlRoutes(app: FastifyInstance, opts: { procurementEnabled?: boolean } = {}): Promise<void> {
  // ── Budget ─────────────────────────────────────────────────────────────
  // Sales RFQs exist only while purchasing is switched on.
  if (opts.procurementEnabled) {
    app.post('/sales-rfqs/:id/accept-budget', { preHandler: [app.authenticate] }, async (req, reply) => {
      await requirePermission(req, PermissionCode.AcceptProjectBudget);
      const id = param(req, 'id');
      const body = parse(acceptBudgetSchema, req.body, 'budget');
      const seesRevenue = await userHasPermission(req, PermissionCode.ViewSalesRfq);
      return idempotentMutation(req, reply, 'POST /sales-rfqs/:id/accept-budget', async (tx) => {
        const run = async (t: NonNullable<typeof tx>) => budgetView(await ProjectBudgetService.accept(id, body, actorId(req), t), seesRevenue);
        return { statusCode: 201, body: tx ? await run(tx) : await prisma.$transaction(run) };
      });
    });
  }

  app.get('/projects/:projectNumber/budget', { preHandler: [app.authenticate] }, async (req) => {
    const projectNumber = param(req, 'projectNumber');
    const viewer = await controlViewer(req, projectNumber);
    if (!viewer.seesMoney) throw Errors.forbidden("A project's budget is for management and the project's own manager.");
    const history = await ProjectBudgetService.history(projectNumber);
    const views = history.map((b) => budgetView(b, viewer.seesSales));
    return { current: views.find((b) => b.supersededAt === null) ?? null, history: views };
  });

  app.patch('/projects/:projectNumber/budget', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.AcceptProjectBudget);
    const body = parse(budgetOrderRefSchema, req.body, 'budget');
    const updated = await ProjectBudgetService.setClientOrderRef(param(req, 'projectNumber'), body.clientOrderRef, actorId(req));
    return budgetView(updated, await userHasPermission(req, PermissionCode.ViewSalesRfq));
  });

  // ── Crews and the at-risk flag: planning, by the project's manager or Admin ──
  app.put('/project-steps/:id/crew', { preHandler: [app.authenticate] }, async (req, reply) => {
    const id = param(req, 'id');
    const body = parse(crewSchema, req.body, 'crew');
    const actor = await scheduleActor(req);
    const saved = await idempotentMutation(req, reply, 'PUT /project-steps/:id/crew', async (tx) => ({
      statusCode: 200, body: await ProjectScheduleService.setCrew(id, body, actor, tx),
    }));
    await newWorkOnCards(req);
    return saved;
  });

  // Weekend and closed-day work (ADR-074): only the project's manager or Admin, as the service checks.
  app.put('/project-steps/:id/day-off-work', { preHandler: [app.authenticate] }, async (req, reply) => {
    const id = param(req, 'id');
    const body = parse(dayOffWorkSchema, req.body, 'weekend work');
    const actor = await scheduleActor(req);
    const saved = await idempotentMutation(req, reply, 'PUT /project-steps/:id/day-off-work', async (tx) => ({
      statusCode: 200, body: await ProjectScheduleService.setDayOffWork(id, body, actor, tx),
    }));
    await newWorkOnCards(req);
    return saved;
  });

  app.post('/project-steps/:id/rework', { preHandler: [app.authenticate] }, async (req, reply) => {
    const id = param(req, 'id');
    const body = parse(reworkSchema, req.body, 'rework');
    const actor = await scheduleActor(req);
    const saved = await idempotentMutation(req, reply, 'POST /project-steps/:id/rework', async (tx) => ({
      statusCode: 200, body: await ProjectScheduleService.rework(id, body, actor, tx),
    }));
    await newWorkOnCards(req);
    return saved;
  });

  app.get('/projects/:projectNumber/crew-candidates', { preHandler: [app.authenticate] }, async (req) => {
    return ProjectScheduleService.crewCandidates(param(req, 'projectNumber'), await scheduleActor(req));
  });

  app.put('/project-schedules/:id/at-risk', { preHandler: [app.authenticate] }, async (req) => {
    const body = parse(atRiskSchema, req.body, 'at-risk flag');
    return ProjectScheduleService.setAtRisk(param(req, 'id'), body.reason, await scheduleActor(req));
  });

  // ── What it adds up to ─────────────────────────────────────────────────
  app.get('/projects/:projectNumber/control', { preHandler: [app.authenticate] }, async (req) => {
    const projectNumber = param(req, 'projectNumber');
    return ControlService.project(projectNumber, await controlViewer(req, projectNumber));
  });

  app.get('/project-control/overview', { preHandler: [app.authenticate] }, async (req) => {
    const [money, sales] = await Promise.all([
      userHasPermission(req, PermissionCode.ViewProjectBudget),
      userHasPermission(req, PermissionCode.ViewSalesRfq),
    ]);
    return ControlService.overview({ id: actorId(req), seesMoney: money, seesSales: sales });
  });

  app.get('/capacity', { preHandler: [app.authenticate] }, async (req) => {
    await requireCapacityRight(req);
    const q = parse(capacityQuerySchema, req.query, 'capacity query');
    return CapacityService.month(q);
  });

  app.get('/overtime', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ViewTime);
    const q = parse(monthQuerySchema, req.query, 'month');
    return OvertimeService.month(q.month, { seesMoney: await userHasPermission(req, PermissionCode.ViewProjectBudget) });
  });

  // ── Timesheets ─────────────────────────────────────────────────────────
  app.get('/timesheets', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ViewTime);
    const q = parse(timesheetListQuerySchema, req.query, 'timesheet filter');
    checkRange(q.from, q.to);
    return TimesheetService.list(q, await timeActor(req));
  });

  app.get('/timesheets/day/:date', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ViewTime);
    const date = param(req, 'date');
    if (!day.safeParse(date).success) throw Errors.validation('The day is a date as YYYY-MM-DD.');
    return TimesheetService.daySheet(date, await timeActor(req));
  });

  app.get('/timesheets/missing', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ViewTime);
    const q = parse(rangeQuerySchema, req.query, 'range');
    checkRange(q.from, q.to);
    return TimesheetService.missing(q.from, q.to);
  });

  app.get('/timesheets/bookable-steps', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.RecordTime);
    return TimesheetService.bookableSteps();
  });

  app.get('/timesheets/waiting', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ViewTime);
    return TimesheetService.waiting(await timeActor(req));
  });

  app.get('/timesheets/:id', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ViewTime);
    return TimesheetService.get(param(req, 'id'), await timeActor(req));
  });

  app.get('/timesheets/:id/history', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ViewTime);
    return TimesheetService.history(param(req, 'id'), await timeActor(req));
  });

  app.post('/timesheets', { preHandler: [app.authenticate] }, async (req, reply) => {
    await requirePermission(req, PermissionCode.RecordTime);
    const body = parse(createDaySchema, req.body, 'working day');
    const actor = await timeActor(req);
    return idempotentMutation(req, reply, 'POST /timesheets', async (tx) => {
      const run = async (t: NonNullable<typeof tx>) => TimesheetService.create(body, actor, t);
      return { statusCode: 201, body: tx ? await run(tx) : await prisma.$transaction(run) };
    });
  });

  app.put('/timesheets/:id', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.RecordTime);
    const body = parse(dayBodySchema, req.body, 'working day');
    return TimesheetService.update(param(req, 'id'), body, await timeActor(req));
  });

  app.delete('/timesheets/:id', { preHandler: [app.authenticate] }, async (req, reply) => {
    await requirePermission(req, PermissionCode.RecordTime);
    await TimesheetService.discard(param(req, 'id'), actorId(req));
    return reply.code(204).send();
  });

  const decision = (path: 'submit' | 'approve' | 'return' | 'reopen') => {
    app.post(`/timesheets/:id/${path}`, { preHandler: [app.authenticate] }, async (req, reply) => {
      await requirePermission(req, path === 'submit' ? PermissionCode.RecordTime : PermissionCode.ApproveTime);
      const id = param(req, 'id');
      const reason = path === 'return' || path === 'reopen' ? parse(decisionReasonSchema, req.body, 'reason').reason : '';
      const actor = await timeActor(req);
      return idempotentMutation(req, reply, `POST /timesheets/:id/${path}`, async (tx) => {
        const run = async (t: NonNullable<typeof tx>) => {
          if (path === 'submit') return TimesheetService.submit(id, actor, t);
          if (path === 'approve') return TimesheetService.approve(id, actor, t);
          return TimesheetService.sendBack(id, reason, actor, t, path === 'reopen');
        };
        return { statusCode: 200, body: tx ? await run(tx) : await prisma.$transaction(run) };
      });
    });
  };
  decision('submit');
  decision('approve');
  decision('return');
  decision('reopen');

  // The trades a worker can have: the Labour rates list by name, without its rates,
  // which are selling prices (ADR-060). For the Recipients form and the crew dialog.
  app.get('/trades', { preHandler: [app.authenticate] }, async () => {
    return prisma.labourRate.findMany({ where: { active: true }, select: { id: true, role: true }, orderBy: { role: 'asc' } });
  });

  // ── Workshop activities ────────────────────────────────────────────────
  app.get('/work-activities', { preHandler: [app.authenticate] }, async (req) => {
    const q = parse(activityListQuerySchema, req.query, 'query');
    return WorkActivityService.list(q.all === 'true');
  });

  app.post('/work-activities', { preHandler: [app.authenticate] }, async (req, reply) => {
    await requirePermission(req, PermissionCode.ApproveTime);
    const body = parse(activityCreateSchema, req.body, 'activity');
    return reply.code(201).send(await WorkActivityService.create(body.name, actorId(req)));
  });

  app.patch('/work-activities/:id', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ApproveTime);
    const body = parse(activityUpdateSchema, req.body, 'activity');
    return WorkActivityService.update(param(req, 'id'), body, actorId(req));
  });
}
