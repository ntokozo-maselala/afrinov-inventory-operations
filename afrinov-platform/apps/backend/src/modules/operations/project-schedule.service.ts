// Job tracking (ADR-032, Project Tracking Roadmap, Phase 1): a project's
// schedules and their steps.
//
// A schedule is planned (PLANNING), then started (ACTIVE), which locks its
// baseline; from then on each step carries a forecast and progress, and the
// baseline changes only by a re-plan with a reason. Only the project's manager
// and holders of manage:project_schedule (Admin) change a project's schedules.
// Every change is written to the audit log in the same transaction, and the
// schedule's row is locked first, so two changes to one schedule can't
// interleave.
//
// The rules that need no database are in project-schedule.rules.ts.
import { Prisma, type ProjectScheduleStatus } from '@prisma/client';
import type { ProjectStatus } from './project.service.js';
import { prisma } from '../../shared/db.js';
import { Errors } from '../../shared/errors.js';
import { dayKey, isWorkingDay, parseClosedDays, parseDay, type ClosedDays } from '../../shared/working-days.js';
import { SettingsService } from '../settings/settings.service.js';
import {
  MAX_STEPS,
  addOneMonth,
  behindOf,
  boardOrder,
  daysBehind,
  monthName,
  parseStepTemplates,
  scheduleTotals,
  shiftForecast,
  stepProblem,
  type Behind,
  type ScheduleTotals,
  type StepFacts,
} from './project-schedule.rules.js';
import { inOrder } from './schedule-plan.rules.js';
import { cutOff } from '../project-control/job-card.rules.js';
import { EVERYONE, crewScope, inScope, type WorkloadScope, type WorkloadViewer } from '../project-control/workload-scope.js';
import { approvedMinutes, jobCardsFrom, jobCardsOn, planSettings, settlePlan, settleSteps } from './schedule-plan.service.js';

type Tx = Prisma.TransactionClient;

/** Who is asking, and whether they may change every project's schedules. */
export interface ScheduleActor {
  id: string;
  manageAll: boolean;
}

/** A day as the API takes it: YYYY-MM-DD, null to clear, undefined to leave as it is. */
type DayInput = string | null | undefined;

export interface CreateScheduleInput {
  name: string;
  template?: string;
  dueDate?: string | null;
  alsoCovers?: string[];
}

export interface UpdateScheduleInput {
  name?: string;
  dueDate?: string | null;
  alsoCovers?: string[];
  status?: ProjectScheduleStatus;
}

export interface AddStepInput {
  name: string;
  position?: number;
  baselineStart?: string | null;
  baselineEnd?: string | null;
  assigneeId?: string | null;
  notes?: string | null;
  /** The part of the job it belongs to (ADR-073). */
  phase?: string | null;
  /** The steps that finish before it begins. */
  after?: string[];
  /** The order it waits for: done once Stores has received it. */
  orderId?: string | null;
  /** Needed once the schedule has started: adding a step changes its plan. */
  reason?: string;
}

export interface UpdateStepInput {
  name?: string;
  position?: number;
  baselineStart?: DayInput;
  baselineEnd?: DayInput;
  forecastStart?: DayInput;
  forecastEnd?: DayInput;
  actualStart?: DayInput;
  actualEnd?: DayInput;
  progress?: number;
  assigneeId?: string | null;
  notes?: string | null;
  phase?: string | null;
  after?: string[];
  orderId?: string | null;
  /** Move the expected dates of the steps after this one by this many working days. */
  shiftLaterBy?: number;
}

export interface ReplanInput {
  reason: string;
  steps: Array<{ id: string; baselineStart: string; baselineEnd: string }>;
}

/** A step's whole crew (ADR-060): who works on it, and the hours planned for each. */
export interface CrewInput {
  crew: Array<{ recipientId: string; plannedHours: number; /** How many of them a day, for the job card (ADR-073). */ hoursPerDay?: number | null }>;
}

/** A step's work for one weekend or other closed day (ADR-074): everyone on it that day, and their hours. */
export interface DayOffWorkInput { workDate: string; people: Array<{ recipientId: string; hours: number }> }

export const MAX_CREW = 30;
/** People who can be on a crew: those who work with their hands, not machines or sites. */
export const CREW_TYPES = ['WORKER', 'CONTRACTOR'] as const;

const OPEN: ProjectScheduleStatus[] = ['PLANNING', 'ACTIVE'];
/** A project that is over: its schedules are not added to, and leave the board and My steps (F24-2). */
const CLOSED_PROJECT: string[] = ['COMPLETED', 'CANCELLED'];
const MAX_ALSO_COVERS = 10;

const STEP_INCLUDE = {
  assignee: { select: { id: true, name: true } },
  // The crew (ADR-060): people on the step, each with planned hours, by name.
  crew: {
    select: { recipientId: true, plannedHours: true, hoursPerDay: true, recipient: { select: { name: true, type: true, active: true, labourRate: { select: { id: true, role: true } } } } },
    orderBy: { recipient: { name: 'asc' } },
  },
  after: { select: { afterId: true } },
  dayOffWork: { select: { recipientId: true, workDate: true, minutes: true, recipient: { select: { name: true } } }, orderBy: { workDate: 'asc' } },
} as const;
const SCHEDULE_INCLUDE = { steps: { orderBy: { position: 'asc' }, include: STEP_INCLUDE } } as const;
type ScheduleRow = Prisma.ProjectScheduleGetPayload<{ include: typeof SCHEDULE_INCLUDE }>;
type StepRow = ScheduleRow['steps'][number];

/** Today in South Africa, as the business sees it. */
export function todayInSouthAfrica(now: Date = new Date()): Date {
  return parseDay(now.toLocaleDateString('en-CA', { timeZone: 'Africa/Johannesburg' }))!;
}

async function closedDays(tx?: Tx): Promise<ClosedDays> {
  const text = await SettingsService.getValue<string>('projects.closedDays', tx);
  return parseClosedDays(typeof text === 'string' ? text : '').days;
}

/**
 * Dates a schedule may hold. Working days are counted day by day, so a date
 * centuries away would make every read of the schedule slow; nothing Afrinov
 * plans falls outside this.
 */
const FIRST_YEAR = 2000;
const LAST_YEAR = 2100;

function day(value: DayInput, what: string): Date | null | undefined {
  if (value === undefined || value === null) return value;
  const d = parseDay(value);
  if (!d) throw Errors.validation(`The ${what} must be a date as YYYY-MM-DD.`);
  const year = d.getUTCFullYear();
  if (year < FIRST_YEAR || year > LAST_YEAR) throw Errors.validation(`The ${what} must be between ${FIRST_YEAR} and ${LAST_YEAR}.`);
  return d;
}

const iso = (d: Date | null) => (d ? dayKey(d) : null);

function facts(s: StepRow): StepFacts {
  return {
    id: s.id, position: s.position, name: s.name,
    baselineStart: s.baselineStart, baselineEnd: s.baselineEnd,
    forecastStart: s.forecastStart, forecastEnd: s.forecastEnd,
    actualStart: s.actualStart, actualEnd: s.actualEnd,
    progress: s.progress,
  };
}

/** A step, with the names and hours of its crew that the reader may see (X-7, ADR-074). */
function stepView(s: StepRow, crews: WorkloadScope) {
  return {
    id: s.id,
    position: s.position,
    name: s.name,
    baselineStart: iso(s.baselineStart),
    baselineEnd: iso(s.baselineEnd),
    forecastStart: iso(s.forecastStart),
    forecastEnd: iso(s.forecastEnd),
    actualStart: iso(s.actualStart),
    actualEnd: iso(s.actualEnd),
    progress: s.progress,
    done: s.progress >= 100,
    assignee: s.assignee,
    notes: s.notes,
    phase: s.phase,
    after: s.after.map((a) => a.afterId),
    orderId: s.orderId,
    /** Everyone on it, named below or not. */
    crewCount: s.crew.length,
    crew: s.crew.filter((c) => inScope(crews, c.recipientId)).map((c) => ({
      recipientId: c.recipientId,
      name: c.recipient.name,
      active: c.recipient.active,
      trade: c.recipient.labourRate,
      plannedHours: c.plannedHours.toFixed(2),
      hoursPerDay: c.hoursPerDay?.toFixed(2) ?? null,
    })),
    /** Work given out for weekends and other closed days (ADR-074). */
    dayOffWork: s.dayOffWork.filter((w) => inScope(crews, w.recipientId)).map((w) => ({ workDate: dayKey(w.workDate), recipientId: w.recipientId, name: w.recipient.name, hours: new Prisma.Decimal(w.minutes).div(60).toFixed(2) })),
    plannedHours: s.crew.reduce((sum, c) => sum.plus(c.plannedHours), new Prisma.Decimal(0)).toFixed(2),
  };
}

export type StepView = ReturnType<typeof stepView>;

export interface ScheduleView {
  id: string;
  projectNumber: string;
  name: string;
  status: ProjectScheduleStatus;
  dueDate: string | null;
  alsoCovers: string[];
  /** The project manager's flag, and why (ADR-060); null when not at risk. */
  atRisk: { reason: string; since: string } | null;
  createdAt: string;
  updatedAt: string;
  steps: StepView[];
  totals: ScheduleTotals;
}

/** The at-risk flag as the API shows it. */
const atRiskOf = (s: { atRiskReason: string | null; atRiskAt: Date | null }) =>
  s.atRiskReason ? { reason: s.atRiskReason, since: (s.atRiskAt ?? new Date(0)).toISOString() } : null;

/** A schedule's totals; only one under way can be behind (a planned one hasn't started). */
const totalsOf = (s: ScheduleRow, today: Date, closed: ClosedDays) =>
  scheduleTotals(s.steps.map(facts), { dueDate: s.dueDate, today, closed, started: s.status === 'ACTIVE' });

function scheduleView(s: ScheduleRow, today: Date, closed: ClosedDays, crews: WorkloadScope): ScheduleView {
  return {
    id: s.id,
    projectNumber: s.projectNumber,
    name: s.name,
    status: s.status,
    dueDate: iso(s.dueDate),
    alsoCovers: s.alsoCovers,
    atRisk: atRiskOf(s),
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
    steps: s.steps.map((x) => stepView(x, crews)),
    totals: totalsOf(s, today, closed),
  };
}

/** A project's totals over its open schedules: the worst lateness, the latest end, progress over all their steps. */
export interface ProjectScheduleTotals {
  openSchedules: number;
  progress: number | null;
  forecastEnd: string | null;
  daysLate: number | null;
  daysPastDue: number | null;
}

/** Over the open schedules' views already worked out, plus one pass for progress over all their steps. */
function projectTotals(schedules: ScheduleRow[], views: ScheduleView[], today: Date, closed: ClosedDays): ProjectScheduleTotals {
  const open = schedules.filter((s) => OPEN.includes(s.status));
  if (open.length === 0) return { openSchedules: 0, progress: null, forecastEnd: null, daysLate: null, daysPastDue: null };
  const all = scheduleTotals(open.flatMap((s) => s.steps.map(facts)), { dueDate: null, today, closed, started: false });
  const each = views.filter((v) => OPEN.includes(v.status)).map((v) => v.totals);
  const worst = (xs: Array<number | null>) => xs.reduce<number | null>((m, x) => (x !== null && (m === null || x > m) ? x : m), null);
  return {
    openSchedules: open.length,
    progress: all.progress,
    forecastEnd: all.forecastEnd,
    daysLate: worst(each.map((t) => t.daysLate)),
    daysPastDue: worst(each.map((t) => t.daysPastDue)),
  };
}

/** One open schedule on the board. */
export interface BoardRow {
  scheduleId: string;
  name: string;
  status: ProjectScheduleStatus;
  projectNumber: string;
  projectName: string | null;
  /** The project's own status: a job on hold says so (F24-3). Never COMPLETED or CANCELLED: those jobs leave the board. */
  projectStatus: ProjectStatus;
  manager: { id: string; name: string } | null;
  dueDate: string | null;
  steps: number;
  stepsDone: number;
  totals: ScheduleTotals;
  /** A step that should already have ended (behindOf), or null (F24-1). */
  behind: Behind | null;
  atRisk: { reason: string; since: string } | null;
}

/** One unfinished step assigned to the signed-in user. */
export interface MyStep {
  stepId: string;
  name: string;
  scheduleId: string;
  scheduleName: string;
  scheduleStatus: ProjectScheduleStatus;
  projectNumber: string;
  projectName: string | null;
  expectedStart: string | null;
  expectedEnd: string | null;
  progress: number;
  /** Under way and past its expected end. */
  late: boolean;
}

/** One purchase order behind a Procurement step: what it owes and when, with no prices. */
export interface StepOrder {
  id: string;
  number: string;
  status: string;
  projectNumber: string;
  supplierName: string;
  lines: number;
  /** Lines still to come; 0 once received or closed. */
  linesOwed: number;
  /** When what it still owes is expected (the earliest owed line); the order's date once nothing is owed. */
  expectedDelivery: string | null;
  /** The day of its last delivery, in South Africa. */
  lastReceivedOn: string | null;
  /** Placed, still owing, and past its expected delivery. */
  overdue: boolean;
  /** Closed with lines not fully received: nothing more is coming, but not everything came. */
  closedShort: boolean;
}

export interface StepProcurement {
  /** The project and any others the schedule covers. */
  projects: string[];
  orders: StepOrder[];
  summary: {
    orders: number;
    owing: number;
    overdue: number;
    /** Drafts and orders waiting to be signed: nothing is coming yet. */
    notPlaced: number;
    /** Every order received, or closed with nothing more coming. */
    allReceived: boolean;
    /** Orders closed short: allReceived counts them as done, but part of what they ordered never came. */
    closedShort: number;
    lastReceivedOn: string | null;
    /** The latest expected delivery of what is still owed. */
    latestExpected: string | null;
  };
}

async function inTx<T>(tx: Tx | undefined, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return tx ? fn(tx) : prisma.$transaction(fn);
}

async function audit(tx: Tx, actorId: string, scheduleId: string, action: string, before: unknown, after: unknown): Promise<void> {
  await tx.auditLogEntry.create({
    data: {
      actorId,
      action,
      entityType: 'ProjectSchedule',
      entityId: scheduleId,
      before: (before ?? Prisma.JsonNull) as Prisma.InputJsonValue,
      after: (after ?? Prisma.JsonNull) as Prisma.InputJsonValue,
    },
  });
}

type ProjectRef = { projectNumber: string; managerId: string | null; status: string; active: boolean };

/**
 * The project, refused unless the actor may change its schedules. Its row is
 * held FOR SHARE until the transaction ends, so marking the project Completed
 * (which takes it FOR UPDATE, project.service.ts) waits for this change, and
 * this change sees the project as it is once that has committed.
 */
async function projectFor(tx: Tx, projectNumber: string, actor: ScheduleActor): Promise<ProjectRef> {
  await tx.$queryRaw`SELECT 1 FROM "projects" WHERE "project_number" = ${projectNumber} FOR SHARE`;
  const project = await tx.project.findUnique({ where: { projectNumber }, select: { projectNumber: true, managerId: true, status: true, active: true } });
  if (!project) throw Errors.notFound('Project');
  if (!actor.manageAll && project.managerId !== actor.id) {
    throw Errors.forbidden("Only the project's manager or an administrator can change its schedules.");
  }
  return project;
}

const isClosedProject = (project: { status: string; active: boolean }) => !project.active || CLOSED_PROJECT.includes(project.status);

function refuseClosedProject(project: { status: string; active: boolean }, doing = 'takes no new schedules'): void {
  if (isClosedProject(project)) throw Errors.invalidState(`This project is closed, so it ${doing}.`);
}

/** Locks the schedule's row for the rest of the transaction, then checks who is asking. */
async function lockSchedule(tx: Tx, scheduleId: string, actor: ScheduleActor): Promise<{ schedule: ScheduleRow; project: ProjectRef }> {
  await tx.$queryRaw`SELECT "id" FROM "project_schedules" WHERE "id" = ${scheduleId} FOR UPDATE`;
  const schedule = await tx.projectSchedule.findUnique({ where: { id: scheduleId }, include: SCHEDULE_INCLUDE });
  if (!schedule) throw Errors.notFound('Schedule');
  const project = await projectFor(tx, schedule.projectNumber, actor);
  return { schedule, project };
}

/** A step's schedule locked, and the step as it is now: gone if it was removed while this waited for the lock. */
async function lockStep(tx: Tx, stepId: string, actor: ScheduleActor): Promise<{ schedule: ScheduleRow; project: ProjectRef; step: StepRow }> {
  const found = await tx.projectStep.findUnique({ where: { id: stepId }, select: { scheduleId: true } });
  if (!found) throw Errors.notFound('Step');
  const locked = await lockSchedule(tx, found.scheduleId, actor);
  const step = locked.schedule.steps.find((s) => s.id === stepId);
  if (!step) throw Errors.notFound('Step');
  return { ...locked, step };
}

function refuseUnlessOpen(schedule: { status: ProjectScheduleStatus }): void {
  if (schedule.status === 'DONE') throw Errors.invalidState("This schedule is done, so it can't be changed. Reopen it first.");
  if (schedule.status === 'CANCELLED') throw Errors.invalidState("This schedule is cancelled, so it can't be changed.");
}

const CHANGES_NOTHING = "can't have its schedules changed";

async function checkAssignee(tx: Tx, assigneeId: string | null | undefined): Promise<void> {
  if (!assigneeId) return;
  const user = await tx.user.findUnique({ where: { id: assigneeId }, select: { active: true } });
  if (!user?.active) throw Errors.validation('A step can be assigned only to an active user.');
}

async function checkAlsoCovers(tx: Tx, projectNumber: string, numbers: string[] | undefined): Promise<string[] | undefined> {
  if (numbers === undefined) return undefined;
  const unique = [...new Set(numbers.map((n) => n.trim()).filter(Boolean))];
  if (unique.includes(projectNumber)) throw Errors.validation('A schedule already covers its own project; list only the others.');
  if (unique.length > MAX_ALSO_COVERS) throw Errors.validation(`A schedule can cover at most ${MAX_ALSO_COVERS} other projects.`);
  const found = await tx.project.findMany({ where: { projectNumber: { in: unique } }, select: { projectNumber: true } });
  const missing = unique.filter((n) => !found.some((p) => p.projectNumber === n));
  if (missing.length) throw Errors.validation(`No such project: ${missing.join(', ')}.`);
  return unique;
}

function cleanName(name: string, what: string, max = 120): string {
  const trimmed = name.trim();
  if (!trimmed) throw Errors.validation(`The ${what} needs a name.`);
  if (trimmed.length > max) throw Errors.validation(`The ${what}'s name can be at most ${max} characters.`);
  return trimmed;
}

function cleanReason(reason: string | undefined, why: string): string {
  const trimmed = reason?.trim() ?? '';
  if (!trimmed) throw Errors.validation(`Say why: ${why}.`);
  if (trimmed.length > 500) throw Errors.validation('The reason can be at most 500 characters.');
  return trimmed;
}

/** Gives the steps positions 1, 2, 3 … in the order given, writing only those that change. */
async function renumber(tx: Tx, ordered: Array<{ id: string; position: number }>): Promise<void> {
  for (const [i, s] of ordered.entries()) {
    if (s.position !== i + 1) await tx.projectStep.update({ where: { id: s.id }, data: { position: i + 1 } });
  }
}

/** A schedule just changed, for whoever changed it: they plan the project, so they see its crews. */
async function view(tx: Tx, scheduleId: string): Promise<ScheduleView> {
  const row = await tx.projectSchedule.findUniqueOrThrow({ where: { id: scheduleId }, include: SCHEDULE_INCLUDE });
  return scheduleView(row, todayInSouthAfrica(), await closedDays(tx), EVERYONE);
}

const cleanPhase = (phase: string | null | undefined) => {
  const text = phase?.trim() || null;
  if (text && text.length > 60) throw Errors.validation('A phase can be at most 60 characters.');
  return text;
};

/** The order a step waits for: one for the project, or a project the schedule covers. */
async function checkOrder(tx: Tx, schedule: { projectNumber: string; alsoCovers: string[] }, orderId: string | null | undefined): Promise<void> {
  if (!orderId) return;
  const order = await tx.purchaseOrder.findUnique({ where: { id: orderId }, select: { projectNumber: true, status: true } });
  if (!order?.projectNumber || ![schedule.projectNumber, ...schedule.alsoCovers].includes(order.projectNumber)) {
    throw Errors.validation("A step waits for an order of its own project.");
  }
  if (order.status === 'CANCELLED') throw Errors.validation('That order is cancelled.');
}

/** Sets which steps finish before this one begins (ADR-073): steps of its schedule, never in a circle. */
async function setLinks(tx: Tx, schedule: ScheduleRow, stepId: string, after: string[] | undefined): Promise<void> {
  if (after === undefined) return;
  const ids = [...new Set(after)];
  if (ids.includes(stepId)) throw Errors.validation("A step can't wait for itself.");
  if (ids.some((id) => !schedule.steps.some((s) => s.id === id))) throw Errors.validation('A step waits only for steps of its own schedule.');
  const links = [...schedule.steps.filter((s) => s.id !== stepId).map((s) => ({ id: s.id, after: s.after.map((a) => a.afterId) })), { id: stepId, after: ids }];
  if (!inOrder(links)) throw Errors.validation('Those steps would wait for one another in a circle.');
  await tx.projectStepLink.deleteMany({ where: { stepId } });
  await tx.projectStepLink.createMany({ data: ids.map((afterId) => ({ stepId, afterId })) });
}

/** The plan of every step, for the audit log. */
const baselines = (steps: StepRow[]) =>
  steps.map((s) => ({ id: s.id, name: s.name, baselineStart: iso(s.baselineStart), baselineEnd: iso(s.baselineEnd) }));

export const ProjectScheduleService = {
  /** A project's schedules; whose names their crews show is the caller's to say. */
  async listForProject(projectNumber: string, reader: WorkloadViewer | WorkloadScope): Promise<{ schedules: ScheduleView[]; totals: ProjectScheduleTotals }> {
    const project = await prisma.project.findUnique({ where: { projectNumber }, select: { managerId: true } });
    if (!project) throw Errors.notFound('Project');
    const crews = 'all' in reader ? reader : await crewScope(reader, project.managerId);
    const rows = await prisma.projectSchedule.findMany({
      where: { projectNumber },
      include: SCHEDULE_INCLUDE,
      orderBy: [{ createdAt: 'asc' }],
    });
    const today = todayInSouthAfrica();
    const closed = await closedDays();
    // Open schedules first, then the rest, each in the order they were added.
    const rank = (s: ScheduleRow) => (OPEN.includes(s.status) ? 0 : 1);
    const sorted = [...rows].sort((a, b) => rank(a) - rank(b));
    const views = sorted.map((s) => scheduleView(s, today, closed, crews));
    return { schedules: views, totals: projectTotals(rows, views, today, closed) };
  },

  async get(scheduleId: string, viewer: WorkloadViewer): Promise<ScheduleView> {
    const row = await prisma.projectSchedule.findUnique({ where: { id: scheduleId }, include: { ...SCHEDULE_INCLUDE, project: { select: { managerId: true } } } });
    if (!row) throw Errors.notFound('Schedule');
    return scheduleView(row, todayInSouthAfrica(), await closedDays(), await crewScope(viewer, row.project.managerId));
  },

  /**
   * Who a step can be assigned to: every active user, by name. For those who may
   * change the project's schedules, who don't all hold view:users.
   */
  async assignees(projectNumber: string, actor: ScheduleActor): Promise<Array<{ id: string; name: string }>> {
    const project = await prisma.project.findUnique({ where: { projectNumber }, select: { managerId: true } });
    if (!project) throw Errors.notFound('Project');
    if (!actor.manageAll && project.managerId !== actor.id) {
      throw Errors.forbidden("Only the project's manager or an administrator can change its schedules.");
    }
    return prisma.user.findMany({ where: { active: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  },

  /** The step templates a new schedule can start from. */
  async templates(): Promise<Array<{ name: string; steps: string[] }>> {
    const text = await SettingsService.getValue<string>('projects.stepTemplates');
    return parseStepTemplates(typeof text === 'string' ? text : '').templates;
  },

  async create(projectNumber: string, input: CreateScheduleInput, actor: ScheduleActor, tx?: Tx): Promise<ScheduleView> {
    return inTx(tx, async (tx) => {
      const project = await projectFor(tx, projectNumber, actor);
      refuseClosedProject(project);
      const name = cleanName(input.name, 'schedule');
      const alsoCovers = await checkAlsoCovers(tx, projectNumber, input.alsoCovers);
      let steps: string[] = [];
      if (input.template !== undefined) {
        const text = await SettingsService.getValue<string>('projects.stepTemplates', tx);
        const found = parseStepTemplates(typeof text === 'string' ? text : '').templates
          .find((t) => t.name.toLowerCase() === input.template!.trim().toLowerCase());
        if (!found) throw Errors.validation(`There is no step template called "${input.template}".`);
        steps = found.steps;
      }
      const created = await tx.projectSchedule.create({
        data: {
          projectNumber,
          name,
          dueDate: day(input.dueDate, 'due date') ?? null,
          alsoCovers: alsoCovers ?? [],
          createdById: actor.id,
          steps: { create: steps.map((stepName, i) => ({ position: i + 1, name: stepName })) },
        },
      });
      await audit(tx, actor.id, created.id, 'CREATE', null, { projectNumber, name, template: input.template ?? null, steps });
      return view(tx, created.id);
    });
  },

  async update(scheduleId: string, input: UpdateScheduleInput, actor: ScheduleActor): Promise<ScheduleView> {
    return inTx(undefined, async (tx) => {
      const { schedule, project } = await lockSchedule(tx, scheduleId, actor);
      const data: Prisma.ProjectScheduleUpdateInput = {};
      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};

      const editing = input.name !== undefined || input.dueDate !== undefined || input.alsoCovers !== undefined;
      const reopening = schedule.status === 'DONE' && input.status === 'ACTIVE';
      // A closed project's schedules can still be cancelled, and nothing else.
      const onlyCancelling = !editing && input.status === 'CANCELLED';
      if (!onlyCancelling && (editing || (input.status !== undefined && input.status !== schedule.status))) {
        refuseClosedProject(project, CHANGES_NOTHING);
      }
      // Reopening and renaming in one go is fine; editing a done or cancelled schedule otherwise isn't.
      if (editing && !reopening) refuseUnlessOpen(schedule);
      if (input.name !== undefined) {
        data.name = cleanName(input.name, 'schedule');
        before.name = schedule.name; after.name = data.name;
      }
      if (input.dueDate !== undefined) {
        data.dueDate = day(input.dueDate, 'due date');
        before.dueDate = iso(schedule.dueDate); after.dueDate = input.dueDate;
      }
      if (input.alsoCovers !== undefined) {
        data.alsoCovers = await checkAlsoCovers(tx, schedule.projectNumber, input.alsoCovers);
        before.alsoCovers = schedule.alsoCovers; after.alsoCovers = data.alsoCovers;
      }

      if (input.status !== undefined && input.status !== schedule.status) {
        const from = schedule.status;
        const to = input.status;
        if (to === 'ACTIVE' && from === 'PLANNING') {
          if (schedule.steps.length === 0) throw Errors.invalidState('Add the steps before starting the schedule.');
          const unplanned = schedule.steps.filter((s) => !s.baselineStart || !s.baselineEnd);
          if (unplanned.length) {
            throw Errors.invalidState(`Plan every step's start and end before starting the schedule: ${unplanned.map((s) => s.name).join(', ')}.`);
          }
          // The plan is locked from here; each step's expected dates start as its plan.
          for (const s of schedule.steps) {
            if (!s.forecastStart || !s.forecastEnd) {
              await tx.projectStep.update({
                where: { id: s.id },
                data: { forecastStart: s.forecastStart ?? s.baselineStart, forecastEnd: s.forecastEnd ?? s.baselineEnd },
              });
            }
          }
        } else if (to === 'DONE' && from === 'ACTIVE') {
          const open = schedule.steps.filter((s) => s.progress < 100);
          if (open.length) throw Errors.invalidState(`Every step must be done first: ${open.map((s) => s.name).join(', ')}.`);
        } else if (to === 'ACTIVE' && from === 'DONE') {
          // Reopening: allowed, so a step marked done too soon can be put right.
        } else if (to === 'CANCELLED' && OPEN.includes(from)) {
          // A job called off.
        } else {
          throw Errors.invalidState(`A ${from.toLowerCase()} schedule can't become ${to.toLowerCase()}.`);
        }
        data.status = to;
        before.status = from; after.status = to;
      }

      if (Object.keys(data).length === 0) return view(tx, scheduleId);
      await tx.projectSchedule.update({ where: { id: scheduleId }, data });
      if (after.status === 'ACTIVE') await settlePlan(tx, scheduleId);
      await audit(tx, actor.id, scheduleId, after.status ? 'STATUS' : 'UPDATE', before, after);
      return view(tx, scheduleId);
    });
  },

  /**
   * A recurring job's next month: a new schedule on the same project with this
   * one's steps at 0%, their plan moved on a month. This one stays as it is.
   */
  async nextMonth(scheduleId: string, input: { name?: string }, actor: ScheduleActor, tx?: Tx): Promise<ScheduleView> {
    return inTx(tx, async (tx) => {
      const { schedule: source, project } = await lockSchedule(tx, scheduleId, actor);
      refuseClosedProject(project);
      if (source.status === 'CANCELLED') throw Errors.invalidState('A cancelled schedule is not repeated: start the next month from one that went ahead.');
      const firstStart = source.steps.map((s) => s.baselineStart).filter((d): d is Date => d !== null).sort((a, b) => a.getTime() - b.getTime())[0];
      const name = input.name !== undefined
        ? cleanName(input.name, 'schedule')
        : monthName(addOneMonth(firstStart ?? todayInSouthAfrica()));
      const move = (d: Date | null) => (d ? addOneMonth(d) : null);
      const activeAssignees = new Set(
        (await tx.user.findMany({
          where: { id: { in: source.steps.map((s) => s.assigneeId).filter((id): id is string => id !== null) }, active: true },
          select: { id: true },
        })).map((u) => u.id),
      );
      const created = await tx.projectSchedule.create({
        data: {
          projectNumber: source.projectNumber,
          name,
          dueDate: move(source.dueDate),
          alsoCovers: source.alsoCovers,
          createdById: actor.id,
          steps: {
            create: source.steps.map((s) => ({
              position: s.position,
              name: s.name,
              phase: s.phase,
              baselineStart: move(s.baselineStart),
              baselineEnd: move(s.baselineEnd),
              assigneeId: s.assigneeId && activeAssignees.has(s.assigneeId) ? s.assigneeId : null,
              // The same crew and hours (ADR-060), leaving out anyone setCrew would refuse
              // now: no longer active, no longer a worker or contractor, or with no trade.
              crew: { create: s.crew.filter((c) => c.recipient.active && (CREW_TYPES as readonly string[]).includes(c.recipient.type) && c.recipient.labourRate !== null).map((c) => ({ recipientId: c.recipientId, plannedHours: c.plannedHours, hoursPerDay: c.hoursPerDay })) },
            })),
          },
        },
        include: { steps: { select: { id: true, position: true } } },
      });
      const copyOf = (id: string) => created.steps.find((c) => c.position === source.steps.find((s) => s.id === id)?.position)!.id;
      await tx.projectStepLink.createMany({ data: source.steps.flatMap((s) => s.after.map((a) => ({ stepId: copyOf(s.id), afterId: copyOf(a.afterId) }))) });
      await settlePlan(tx, created.id);
      await audit(tx, actor.id, created.id, 'NEXT_MONTH', null, { from: scheduleId, name });
      return view(tx, created.id);
    });
  },

  /** A new plan for a started schedule, with the reason. The old plan stays in the audit log. */
  async replan(scheduleId: string, input: ReplanInput, actor: ScheduleActor): Promise<ScheduleView> {
    return inTx(undefined, async (tx) => {
      const { schedule, project } = await lockSchedule(tx, scheduleId, actor);
      refuseClosedProject(project, CHANGES_NOTHING);
      if (schedule.status !== 'ACTIVE') {
        throw Errors.invalidState('Only a started schedule is re-planned; while it is being planned, change the dates directly.');
      }
      const reason = cleanReason(input.reason, 'a re-plan changes the plan the schedule is measured against');
      if (input.steps.length === 0) throw Errors.validation('Give the new planned dates of at least one step.');
      const byId = new Map(schedule.steps.map((s) => [s.id, s]));
      const cards = await jobCardsOn(tx);
      for (const change of input.steps) {
        const s = byId.get(change.id);
        if (!s) throw Errors.validation('A step being re-planned is not on this schedule.');
        const start = day(change.baselineStart, 'planned start')!;
        const end = day(change.baselineEnd, 'planned end')!;
        const problem = stepProblem({ ...facts(s), baselineStart: start, baselineEnd: end });
        if (problem) throw Errors.validation(`${s.name}: ${problem}`);
        // With job cards, a step put off isn't given out on its old day: one not begun is expected no sooner than its new plan.
        const putOff = cards && !s.actualStart && s.forecastStart !== null && s.forecastStart < start;
        await tx.projectStep.update({ where: { id: s.id }, data: { baselineStart: start, baselineEnd: end, ...(putOff ? { forecastStart: start, forecastEnd: end } : {}) } });
      }
      await settlePlan(tx, scheduleId);
      const after = await tx.projectStep.findMany({ where: { scheduleId }, orderBy: { position: 'asc' }, include: STEP_INCLUDE });
      await audit(tx, actor.id, scheduleId, 'REPLAN', { steps: baselines(schedule.steps) }, { reason, steps: baselines(after) });
      return view(tx, scheduleId);
    });
  },

  async addStep(scheduleId: string, input: AddStepInput, actor: ScheduleActor, tx?: Tx): Promise<ScheduleView> {
    return inTx(tx, async (tx) => {
      const { schedule, project } = await lockSchedule(tx, scheduleId, actor);
      refuseClosedProject(project, CHANGES_NOTHING);
      refuseUnlessOpen(schedule);
      if (schedule.steps.length >= MAX_STEPS) throw Errors.validation(`A schedule can have at most ${MAX_STEPS} steps.`);
      const started = schedule.status === 'ACTIVE';
      const reason = started ? cleanReason(input.reason, 'adding a step to a started schedule changes its plan') : null;
      const baselineStart = day(input.baselineStart, 'planned start') ?? null;
      const baselineEnd = day(input.baselineEnd, 'planned end') ?? null;
      if (started && (!baselineStart || !baselineEnd)) {
        throw Errors.validation('A step added to a started schedule needs its planned start and end.');
      }
      const problem = stepProblem({
        name: input.name, baselineStart, baselineEnd,
        forecastStart: null, forecastEnd: null, actualStart: null, actualEnd: null, progress: 0,
      });
      if (problem) throw Errors.validation(problem);
      await checkAssignee(tx, input.assigneeId);
      await checkOrder(tx, schedule, input.orderId);
      const position = Math.min(Math.max(1, Math.trunc(input.position ?? schedule.steps.length + 1)), schedule.steps.length + 1);

      const created = await tx.projectStep.create({
        data: {
          scheduleId,
          position: schedule.steps.length + 1,
          name: input.name.trim(),
          baselineStart,
          baselineEnd,
          forecastStart: started ? baselineStart : null,
          forecastEnd: started ? baselineEnd : null,
          assigneeId: input.assigneeId ?? null,
          notes: input.notes?.trim() || null,
          phase: cleanPhase(input.phase),
          orderId: input.orderId ?? null,
        },
      });
      await setLinks(tx, schedule, created.id, input.after);
      const ordered = [...schedule.steps];
      ordered.splice(position - 1, 0, { ...created, assignee: null, crew: [], after: [], dayOffWork: [] } as StepRow);
      await renumber(tx, ordered);
      await settlePlan(tx, scheduleId);
      await audit(tx, actor.id, scheduleId, 'STEP_ADD', null, {
        stepId: created.id, name: created.name, position, baselineStart: iso(baselineStart), baselineEnd: iso(baselineEnd),
        phase: created.phase, after: input.after ?? [], orderId: created.orderId, reason,
      });
      return view(tx, scheduleId);
    });
  },

  async updateStep(stepId: string, input: UpdateStepInput, actor: ScheduleActor, tx?: Tx): Promise<ScheduleView> {
    return inTx(tx, async (tx) => {
      const { schedule, project, step } = await lockStep(tx, stepId, actor);
      refuseClosedProject(project, CHANGES_NOTHING);
      refuseUnlessOpen(schedule);
      const started = schedule.status === 'ACTIVE';

      const next: StepFacts = { ...facts(step) };
      if (input.name !== undefined) next.name = input.name.trim();
      const dates = [
        ['baselineStart', 'planned start'], ['baselineEnd', 'planned end'],
        ['forecastStart', 'expected start'], ['forecastEnd', 'expected end'],
        ['actualStart', 'actual start'], ['actualEnd', 'actual end'],
      ] as const;
      for (const [field, what] of dates) {
        const value = day(input[field], what);
        if (value !== undefined) next[field] = value;
      }
      if (input.progress !== undefined) next.progress = input.progress;

      const sameDay = (a: Date | null, b: Date | null) => (a?.getTime() ?? null) === (b?.getTime() ?? null);
      if (started && (!sameDay(next.baselineStart, step.baselineStart) || !sameDay(next.baselineEnd, step.baselineEnd))) {
        throw Errors.invalidState("The plan of a started schedule changes only by a re-plan, with the reason.");
      }
      if (!started) {
        const recorded = next.progress > 0 || next.actualStart || next.actualEnd || next.forecastStart || next.forecastEnd;
        if (recorded) throw Errors.invalidState('Start the schedule before recording expected dates, progress or actual dates.');
      }
      const problem = stepProblem(next);
      if (problem) throw Errors.validation(problem);
      if (input.assigneeId !== undefined) await checkAssignee(tx, input.assigneeId);
      if (input.orderId !== undefined && input.orderId !== step.orderId) await checkOrder(tx, schedule, input.orderId);
      // Worked out from the timesheets, never typed (ADR-073).
      if (next.progress !== step.progress && step.crew.length > 0 && await jobCardsOn(tx)) {
        throw Errors.invalidState(`The progress of ${step.name} comes from the timesheets of the people on it.`);
      }

      const shift = input.shiftLaterBy;
      if (shift !== undefined) {
        if (!started) throw Errors.invalidState('Later steps are moved only once the schedule has started.');
        if (!Number.isInteger(shift) || shift === 0 || Math.abs(shift) > 260) {
          throw Errors.validation('Move later steps by a whole number of working days, from -260 to 260, but not 0.');
        }
      }

      await tx.projectStep.update({
        where: { id: stepId },
        data: {
          name: next.name,
          baselineStart: next.baselineStart, baselineEnd: next.baselineEnd,
          forecastStart: next.forecastStart, forecastEnd: next.forecastEnd,
          actualStart: next.actualStart, actualEnd: next.actualEnd,
          progress: next.progress,
          ...(input.assigneeId !== undefined ? { assigneeId: input.assigneeId } : {}),
          ...(input.notes !== undefined ? { notes: input.notes?.trim() || null } : {}),
          ...(input.phase !== undefined ? { phase: cleanPhase(input.phase) } : {}),
          ...(input.orderId !== undefined ? { orderId: input.orderId } : {}),
        },
      });
      await setLinks(tx, schedule, stepId, input.after);

      const moved: string[] = [];
      if (shift !== undefined) {
        const closed = await closedDays(tx);
        for (const later of schedule.steps.filter((s) => s.position > step.position && s.progress < 100)) {
          await tx.projectStep.update({ where: { id: later.id }, data: shiftForecast(facts(later), shift, closed) });
          moved.push(later.id);
        }
      }

      if (input.position !== undefined && Math.trunc(input.position) !== step.position) {
        const ordered = schedule.steps.filter((s) => s.id !== stepId);
        const at = Math.min(Math.max(1, Math.trunc(input.position)), schedule.steps.length);
        ordered.splice(at - 1, 0, step);
        await renumber(tx, ordered);
      }

      await settlePlan(tx, schedule.id);
      await audit(tx, actor.id, schedule.id, 'STEP_UPDATE', { stepId, ...stepView(step, EVERYONE) }, {
        stepId, ...input, ...(moved.length ? { movedSteps: moved } : {}),
      });
      return view(tx, schedule.id);
    });
  },

  async removeStep(stepId: string, input: { reason?: string }, actor: ScheduleActor): Promise<ScheduleView> {
    return inTx(undefined, async (tx) => {
      const { schedule, project, step } = await lockStep(tx, stepId, actor);
      refuseClosedProject(project, CHANGES_NOTHING);
      refuseUnlessOpen(schedule);
      const started = schedule.status === 'ACTIVE';
      const reason = started ? cleanReason(input.reason, 'removing a step from a started schedule changes its plan') : null;
      if (started && schedule.steps.length === 1) throw Errors.invalidState('A started schedule keeps at least one step.');
      // Hours worked on it stay where they were booked (ADR-060).
      const booked = await tx.timeEntry.count({ where: { stepId } }) + await tx.jobCardLine.count({ where: { stepId } });
      if (booked > 0) throw Errors.invalidState(`${step.name} has hours recorded against it or is on a job card, so it can't be removed. Mark it done instead.`);
      await tx.projectStep.delete({ where: { id: stepId } });
      await renumber(tx, schedule.steps.filter((s) => s.id !== stepId));
      await settlePlan(tx, schedule.id);
      await audit(tx, actor.id, schedule.id, 'STEP_REMOVE', { stepId, ...stepView(step, EVERYONE) }, { reason });
      return view(tx, schedule.id);
    });
  },

  /**
   * Sets a step's whole crew (ADR-060): people the store issues to, each with
   * a trade, and the hours planned for them. Changing it is planning, so only
   * the project's manager and Admin do it, on a schedule not yet done. Hours
   * already recorded stay where they are when someone leaves the crew.
   */
  async setCrew(stepId: string, input: CrewInput, actor: ScheduleActor, tx?: Tx): Promise<ScheduleView> {
    return inTx(tx, async (tx) => {
      // First, as giving out cards does (job-card.job.ts), so no card goes out to someone while they are taken off.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('afrinov:job-cards'))::text`;
      const { schedule, project, step } = await lockStep(tx, stepId, actor);
      refuseClosedProject(project, CHANGES_NOTHING);
      refuseUnlessOpen(schedule);
      if (input.crew.length > MAX_CREW) throw Errors.validation(`A step can have at most ${MAX_CREW} people on its crew.`);
      const ids = input.crew.map((c) => c.recipientId);
      if (new Set(ids).size !== ids.length) throw Errors.validation('Each person is on the crew once: give their hours together.');
      for (const c of input.crew) {
        const hours = new Prisma.Decimal(c.plannedHours);
        if (!hours.isFinite() || hours.lte(0) || hours.gt(9999.99) || hours.decimalPlaces() > 2) {
          throw Errors.validation('Planned hours are more than 0, up to 9 999.99, to 2 decimal places.');
        }
        const perDay = c.hoursPerDay;
        if (perDay !== undefined && perDay !== null && (!(perDay > 0) || perDay > 24 || new Prisma.Decimal(perDay).decimalPlaces() > 2)) {
          throw Errors.validation('Hours a day are more than 0, up to 24, to 2 decimal places.');
        }
      }
      const people = await tx.recipient.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true, type: true, active: true, labourRateId: true },
      });
      const known = new Map(people.map((p) => [p.id, p]));
      const already = new Set(step.crew.map((c) => c.recipientId));
      for (const id of ids) {
        const p = known.get(id);
        if (!p) throw Errors.validation('Someone on the crew is not on the recipients list.');
        if (!(CREW_TYPES as readonly string[]).includes(p.type)) throw Errors.validation(`${p.name} is a ${p.type.toLowerCase()}, not a person, so can't be on a crew.`);
        // Someone already on the crew who has since left keeps their hours; nobody inactive is added.
        if (!p.active && !already.has(id)) throw Errors.validation(`${p.name} is inactive, so can't be added to a crew.`);
        if (!p.labourRateId) throw Errors.validation(`Give ${p.name} a trade on Recipients first: it decides the rate and the allowance their hours count against.`);
      }
      await tx.projectStepCrew.deleteMany({ where: { stepId, recipientId: { notIn: ids } } });
      // Their weekend work still to come goes too; what is on a card stays there.
      await tx.dayOffWork.deleteMany({ where: { stepId, recipientId: { notIn: ids }, workDate: { gte: todayInSouthAfrica() } } });
      for (const c of input.crew) {
        await tx.projectStepCrew.upsert({
          where: { stepId_recipientId: { stepId, recipientId: c.recipientId } },
          create: { stepId, recipientId: c.recipientId, plannedHours: c.plannedHours, hoursPerDay: c.hoursPerDay ?? null },
          update: {
            plannedHours: c.plannedHours, hoursPerDay: c.hoursPerDay ?? null,
            // A new plan for them replaces what they last said is left.
            ...(step.crew.some((x) => x.recipientId === c.recipientId && x.plannedHours.equals(c.plannedHours)) ? {} : { leftMinutes: null }),
          },
        });
      }
      await settlePlan(tx, schedule.id);
      // Someone taken off, or given other hours, changes how much of it is done.
      const changed = step.crew.length !== input.crew.length
        || input.crew.some((c) => !step.crew.some((x) => x.recipientId === c.recipientId && x.plannedHours.equals(c.plannedHours)));
      const reported = changed && (await tx.timeEntry.count({ where: { stepId, timesheet: { status: 'APPROVED' } } }) > 0
        // Finished, or still needing more, with no hours worked.
        || await tx.jobCardLine.count({ where: { stepId, outcome: { in: ['FINISHED', 'MORE_NEEDED'] }, card: { status: 'APPROVED' } } }) > 0);
      if (reported) await settleSteps(tx, [stepId]);
      await audit(tx, actor.id, schedule.id, 'STEP_CREW',
        { stepId, name: step.name, crew: step.crew.map((c) => ({ recipientId: c.recipientId, name: c.recipient.name, plannedHours: c.plannedHours.toFixed(2), hoursPerDay: c.hoursPerDay?.toFixed(2) ?? null })) },
        { stepId, crew: input.crew.map((c) => ({ recipientId: c.recipientId, name: known.get(c.recipientId)!.name, plannedHours: new Prisma.Decimal(c.plannedHours).toFixed(2), hoursPerDay: c.hoursPerDay?.toFixed(2) ?? null })) });
      return view(tx, schedule.id);
    });
  },

  /**
   * Gives out a step's work for one weekend or other closed day (ADR-074): the
   * list replaces that day's. Only people on its crew, so nobody is booked
   * outside the plan. Their cards go out when the day begins, or at once if it
   * has; what is on a card already doesn't change.
   */
  async setDayOffWork(stepId: string, input: DayOffWorkInput, actor: ScheduleActor, tx?: Tx, now = new Date()): Promise<ScheduleView> {
    return inTx(tx, async (tx) => {
      // First, as giving out cards does (job-card.job.ts), so none goes out while this is checked.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('afrinov:job-cards'))::text`;
      const { schedule, project, step } = await lockStep(tx, stepId, actor);
      refuseClosedProject(project, CHANGES_NOTHING);
      refuseUnlessOpen(schedule);
      if (schedule.status !== 'ACTIVE') throw Errors.invalidState('Start the schedule first: work is given out only from one under way.');
      const workDate = day(input.workDate, 'day')!;
      const name = dayKey(workDate);
      const from = await jobCardsFrom(tx);
      if (!from || name < from) throw Errors.validation("Job cards don't cover that day, so no work is given out for it.");
      const { closed, cutOffAt } = await planSettings(tx);
      if (isWorkingDay(workDate, closed)) throw Errors.validation(`${name} is a working day: its cards come from the plan. Change the crew instead.`);
      const deadline = cutOff(name, closed, cutOffAt);
      if (step.progress >= 100) throw Errors.validation(`${step.name} is finished. Open it for rework first.`);
      const ids = input.people.map((p) => p.recipientId);
      if (new Set(ids).size !== ids.length) throw Errors.validation('Each person is there once: give their hours together.');
      const before = new Map(step.dayOffWork.filter((w) => dayKey(w.workDate) === name).map((w) => [w.recipientId, w]));
      const next = new Map(input.people.map((p) => [p.recipientId, Math.round(p.hours * 60)]));
      for (const [id, minutes] of next) {
        const c = step.crew.find((x) => x.recipientId === id);
        if (!c) throw Errors.validation('Work is given only to people on the step: add them to its crew first.');
        if (!(minutes > 0) || minutes > 1440) throw Errors.validation('Hours are more than 0 and at most 24.');
        if (before.get(id)?.minutes === minutes) continue;
        if (!c.recipient.active) throw Errors.validation(`${c.recipient.name} is inactive, so is given no more work.`);
        if (!c.recipient.labourRate) throw Errors.validation(`Give ${c.recipient.name} a trade on Recipients first: without one they get no job card.`);
      }
      const nameOf = (id: string) => step.crew.find((c) => c.recipientId === id)?.recipient.name ?? before.get(id)!.recipient.name;
      const changed = [...new Set([...before.keys(), ...next.keys()])].filter((id) => before.get(id)?.minutes !== next.get(id));
      const where = { workDate, recipientId: { in: changed } };
      const [cards, days, away, others] = await Promise.all([
        tx.jobCard.findMany({ where, select: { recipientId: true, status: true, dueAt: true, lines: { where: { stepId }, select: { id: true } } } }),
        tx.timesheet.findMany({ where: { ...where, jobCard: null }, select: { recipientId: true } }),
        tx.absence.findMany({ where, select: { recipientId: true } }),
        tx.dayOffWork.findMany({ where: { ...where, stepId: { not: stepId } }, select: { recipientId: true, minutes: true } }),
      ]);
      for (const id of changed) {
        const card = cards.find((c) => c.recipientId === id);
        if (card && card.status !== 'OPEN') throw Errors.conflict(`${nameOf(id)}'s job card for ${name} has been sent or closed, so its work can't change.`);
        // A card out already keeps its deadline, though the setting has changed since.
        if ((card?.dueAt ?? deadline) <= now) throw Errors.validation(`The deadline for ${name} has passed, so no more work is given out for it.`);
        if (card?.lines.length) throw Errors.conflict(`This work is already on ${nameOf(id)}'s job card for ${name}, which doesn't change once it is out.`);
        if (!next.has(id)) continue;
        if (days.some((d) => d.recipientId === id)) throw Errors.conflict(`${nameOf(id)}'s hours for ${name} are already recorded without a card.`);
        if (away.some((a) => a.recipientId === id)) throw Errors.conflict(`${nameOf(id)} is marked on leave, sick or absent on ${name}. HR clears that first.`);
        const total = others.filter((o) => o.recipientId === id).reduce((n, o) => n + o.minutes, next.get(id)!);
        if (total > 1440) throw Errors.validation(`That gives ${nameOf(id)} more than 24 hours on ${name}.`);
      }
      if (changed.length) {
        await tx.dayOffWork.deleteMany({ where: { stepId, ...where } });
        await tx.dayOffWork.createMany({ data: changed.filter((id) => next.has(id)).map((id) => ({ stepId, recipientId: id, workDate, minutes: next.get(id)!, setById: actor.id })) });
        const list = (of: Array<[string, number]>) => of.map(([id, minutes]) => ({ recipientId: id, name: nameOf(id), minutes }));
        await audit(tx, actor.id, schedule.id, 'DAY_OFF_WORK',
          { stepId, name: step.name, workDate: name, people: list([...before].map(([id, w]) => [id, w.minutes])) },
          { stepId, workDate: name, people: list([...next]) });
      }
      return view(tx, schedule.id);
    });
  },

  /**
   * Opens a finished step again for work to be redone (ADR-073): who does it,
   * the hours it needs, and why. It is on their job card from the next morning.
   */
  async rework(stepId: string, input: { recipientId: string; hours: number; reason: string }, actor: ScheduleActor, tx?: Tx): Promise<ScheduleView> {
    return inTx(tx, async (tx) => {
      const { schedule, project, step } = await lockStep(tx, stepId, actor);
      refuseClosedProject(project, CHANGES_NOTHING);
      if (schedule.status !== 'ACTIVE') throw Errors.invalidState('Only a step of a schedule under way is reworked.');
      const reason = cleanReason(input.reason, 'reworking a finished step changes what is left to do');
      if (step.progress < 100) throw Errors.invalidState(`${step.name} isn't finished, so its hours are changed on its crew.`);
      if (!(await jobCardsOn(tx))) throw Errors.invalidState('Job cards are off: change its progress instead.');
      const order = step.orderId ? await tx.purchaseOrder.findUnique({ where: { id: step.orderId }, select: { status: true } }) : null;
      if (order?.status === 'RECEIVED') throw Errors.invalidState(`${step.name} is done when its order is received, so it can't be reworked.`);
      const p = await tx.recipient.findUnique({ where: { id: input.recipientId }, select: { name: true, type: true, active: true, labourRateId: true } });
      if (!p || !p.active || !p.labourRateId || !(CREW_TYPES as readonly string[]).includes(p.type)) throw Errors.validation('Choose an active worker or contractor with a trade.');
      const on = step.crew.some((c) => c.recipientId === input.recipientId);
      if (!on && step.crew.length >= MAX_CREW) throw Errors.validation(`A step can have at most ${MAX_CREW} people on its crew.`);
      const leftMinutes = Math.round(input.hours * 60);
      // What they have worked and the rework, so the project's forecast has it too.
      const booked = (await approvedMinutes(tx, [stepId])).get(`${stepId}:${input.recipientId}`) ?? 0;
      const withRework = new Prisma.Decimal(booked).dividedBy(60).plus(input.hours).toDecimalPlaces(2);
      const planned = step.crew.find((c) => c.recipientId === input.recipientId)?.plannedHours ?? withRework;
      // Everyone else on it is done: some finished it before job cards, and never said so.
      await tx.projectStepCrew.updateMany({ where: { stepId, recipientId: { not: input.recipientId } }, data: { leftMinutes: 0 } });
      await tx.projectStepCrew.upsert({
        where: { stepId_recipientId: { stepId, recipientId: input.recipientId } },
        create: { stepId, recipientId: input.recipientId, plannedHours: withRework, leftMinutes },
        update: { plannedHours: Prisma.Decimal.max(planned, withRework), leftMinutes },
      });
      await settleSteps(tx, [stepId]);
      await audit(tx, actor.id, schedule.id, 'STEP_REWORK', { stepId, name: step.name }, { stepId, recipientId: input.recipientId, name: p.name, hours: input.hours, reason });
      return view(tx, schedule.id);
    });
  },

  /**
   * The project manager's own flag that a job is at risk, and why (ADR-060):
   * on the board and in the report. A null reason clears it.
   */
  async setAtRisk(scheduleId: string, reason: string | null, actor: ScheduleActor): Promise<ScheduleView> {
    return inTx(undefined, async (tx) => {
      const { schedule, project } = await lockSchedule(tx, scheduleId, actor);
      refuseClosedProject(project, CHANGES_NOTHING);
      refuseUnlessOpen(schedule);
      const before = await tx.projectSchedule.findUniqueOrThrow({ where: { id: scheduleId }, select: { atRiskReason: true } });
      const why = reason === null ? null : cleanReason(reason, 'a job at risk says what puts it at risk');
      if (why === before.atRiskReason) return view(tx, scheduleId);
      await tx.projectSchedule.update({
        where: { id: scheduleId },
        data: why === null ? { atRiskReason: null, atRiskAt: null, atRiskById: null } : { atRiskReason: why, atRiskAt: new Date(), atRiskById: actor.id },
      });
      await audit(tx, actor.id, scheduleId, why === null ? 'AT_RISK_CLEARED' : 'AT_RISK', { atRiskReason: before.atRiskReason }, { atRiskReason: why });
      return view(tx, scheduleId);
    });
  },

  /**
   * Who can be put on a crew: active workers and contractors, with their trade.
   * For those who may change the project's schedules, who don't all hold
   * manage:recipients.
   */
  async crewCandidates(projectNumber: string, actor: ScheduleActor) {
    const project = await prisma.project.findUnique({ where: { projectNumber }, select: { managerId: true } });
    if (!project) throw Errors.notFound('Project');
    if (!actor.manageAll && project.managerId !== actor.id) {
      throw Errors.forbidden("Only the project's manager or an administrator can change its schedules.");
    }
    const people = await prisma.recipient.findMany({
      where: { active: true, type: { in: [...CREW_TYPES] } },
      select: { id: true, name: true, type: true, labourRate: { select: { id: true, role: true } } },
      orderBy: { name: 'asc' },
    });
    return people.map((p) => ({ id: p.id, name: p.name, type: p.type, trade: p.labourRate }));
  },

  /**
   * The board of open jobs (Phase 3.2): every schedule being planned or under
   * way, most at risk first (boardOrder). Filtered by the project's manager, or
   * by a user assigned to any of its steps. A completed or cancelled project's
   * schedules leave it (F24-2): cancelling a project doesn't close them
   * (ADR-032), but the job is no longer open.
   */
  async board(filter: { managerId?: string; assigneeId?: string } = {}): Promise<BoardRow[]> {
    // The schedules and the closed days don't depend on each other: read them together.
    const [rows, closed] = await Promise.all([prisma.projectSchedule.findMany({
      where: {
        status: { in: OPEN },
        project: { status: { notIn: CLOSED_PROJECT }, ...(filter.managerId ? { managerId: filter.managerId } : {}) },
        ...(filter.assigneeId ? { steps: { some: { assigneeId: filter.assigneeId } } } : {}),
      },
      include: {
        ...SCHEDULE_INCLUDE,
        project: { select: { name: true, status: true, manager: { select: { id: true, name: true } } } },
      },
    }), closedDays()]);
    const today = todayInSouthAfrica();
    return rows
      .map((s) => ({
        scheduleId: s.id,
        name: s.name,
        status: s.status,
        projectNumber: s.projectNumber,
        projectName: s.project.name,
        projectStatus: s.project.status as ProjectStatus,
        manager: s.project.manager,
        dueDate: iso(s.dueDate),
        steps: s.steps.length,
        stepsDone: s.steps.filter((st) => st.progress >= 100).length,
        totals: totalsOf(s, today, closed),
        behind: behindOf(s.steps.map(facts), { today, closed, started: s.status === 'ACTIVE' }),
        atRisk: atRiskOf(s),
      }))
      .sort(boardOrder);
  },

  /**
   * The steps assigned to a user that aren't finished, on schedules being
   * planned or under way, the soonest expected end first (Phase 3.3).
   */
  async mySteps(userId: string): Promise<MyStep[]> {
    const [steps, closed] = await Promise.all([prisma.projectStep.findMany({
      where: { assigneeId: userId, progress: { lt: 100 }, schedule: { status: { in: OPEN }, project: { status: { notIn: CLOSED_PROJECT } } } },
      include: { schedule: { select: { id: true, name: true, status: true, projectNumber: true, project: { select: { name: true } } } } },
    }), closedDays()]);
    const today = todayInSouthAfrica();
    return steps
      .map((st) => {
        const end = iso(st.forecastEnd ?? st.baselineEnd);
        return {
          stepId: st.id,
          name: st.name,
          scheduleId: st.schedule.id,
          scheduleName: st.schedule.name,
          scheduleStatus: st.schedule.status,
          projectNumber: st.schedule.projectNumber,
          projectName: st.schedule.project.name,
          expectedStart: iso(st.forecastStart ?? st.baselineStart),
          expectedEnd: end,
          progress: st.progress,
          // Late as the board's behind: a working day gone by since its expected end (daysBehind).
          late: st.schedule.status === 'ACTIVE' && daysBehind(st.forecastEnd ?? st.baselineEnd, today, closed) > 0,
        };
      })
      .sort((a, b) => (a.expectedEnd ?? '9999').localeCompare(b.expectedEnd ?? '9999') || a.projectNumber.localeCompare(b.projectNumber));
  },

  /**
   * What the Procurement step stands on (Phase 4): the project's purchase
   * orders, and those of the other projects a joint schedule covers, with what
   * each still owes and when it is expected. No prices. Seen by the project's
   * manager, Admin, and those who see or receive project orders.
   */
  async procurementFor(projectNumber: string, scheduleId: string | undefined, actor: ScheduleActor & { seesOrders: boolean }): Promise<StepProcurement> {
    const project = await prisma.project.findUnique({ where: { projectNumber }, select: { managerId: true } });
    if (!project) throw Errors.notFound('Project');
    const seesAll = actor.manageAll || actor.seesOrders;
    if (!seesAll && project.managerId !== actor.id) {
      throw Errors.forbidden("Only the project's manager, an administrator or those who see project orders can see its orders here.");
    }
    let projects = [projectNumber];
    if (scheduleId) {
      const schedule = await prisma.projectSchedule.findUnique({ where: { id: scheduleId }, select: { projectNumber: true, alsoCovers: true } });
      if (!schedule || schedule.projectNumber !== projectNumber) throw Errors.notFound('Schedule');
      let covered = schedule.alsoCovers;
      // A manager who doesn't see project orders sees only those of projects they manage too:
      // covering a project on their own schedule must not show them its orders.
      if (!seesAll && covered.length) {
        const own = await prisma.project.findMany({ where: { projectNumber: { in: covered }, managerId: actor.id }, select: { projectNumber: true } });
        covered = covered.filter((n) => own.some((p) => p.projectNumber === n));
      }
      projects = [projectNumber, ...covered];
    }
    const rows = await prisma.purchaseOrder.findMany({
      where: { projectNumber: { in: projects }, status: { not: 'CANCELLED' } },
      select: {
        id: true, number: true, status: true, projectNumber: true, expectedDeliveryDate: true, deliveredAt: true,
        supplier: { select: { name: true } },
        lines: { select: { orderedQty: true, receivedQty: true, deliveryDate: true } },
        goodsReceipts: { where: { status: 'POSTED' }, select: { postedAt: true, receivedAt: true } },
      },
      orderBy: [{ createdAt: 'asc' }],
    });
    const today = dayKey(todayInSouthAfrica());
    /** The day an instant falls on in South Africa. */
    const saDay = (at: Date) => dayKey(todayInSouthAfrica(at));
    const owedDates: string[] = [];
    const orders = rows.map((o): StepOrder => {
      // An order closed short is finished with: nothing more is coming.
      const finished = o.status === 'RECEIVED' || o.status === 'CLOSED';
      const placed = o.status === 'APPROVED' || o.status === 'PARTIALLY_RECEIVED';
      const owed = finished ? [] : o.lines.filter((l) => l.receivedQty.lessThan(l.orderedQty));
      const owedOn = owed.map((l) => iso(l.deliveryDate ?? o.expectedDeliveryDate)).filter((d): d is string => d !== null).sort();
      owedDates.push(...owedOn);
      // When what it still owes is expected; once nothing is owed, the order's own date.
      const expected = owed.length ? (owedOn[0] ?? null) : iso(o.expectedDeliveryDate);
      // A receipt's delivery note date, not the day it was booked. An order received in one go
      // (POST /purchase-orders/:id/receive, retired by system audit D3) has no receipt for that delivery: its deliveredAt is
      // the day, when it came after every receipt was booked.
      const notes = o.goodsReceipts.map((r) => r.receivedAt.getTime());
      const lastBooked = Math.max(0, ...o.goodsReceipts.map((r) => (r.postedAt ?? r.receivedAt).getTime()));
      const wholeOrder = o.deliveredAt && o.deliveredAt.getTime() > lastBooked + 60_000 ? o.deliveredAt.getTime() : 0;
      const lastAt = Math.max(0, ...notes, wholeOrder);
      const lastReceived = lastAt ? new Date(lastAt) : null;
      return {
        id: o.id,
        number: o.number,
        status: o.status,
        projectNumber: o.projectNumber!,
        supplierName: o.supplier.name,
        lines: o.lines.length,
        linesOwed: finished ? 0 : owed.length,
        expectedDelivery: expected,
        lastReceivedOn: lastReceived ? saDay(lastReceived) : null,
        overdue: placed && owed.length > 0 && expected !== null && expected < today,
        closedShort: o.status === 'CLOSED' && o.lines.some((l) => l.receivedQty.lessThan(l.orderedQty)),
      };
    });
    const received = orders.map((o) => o.lastReceivedOn).filter((d): d is string => d !== null).sort();
    return {
      projects,
      orders,
      summary: {
        orders: orders.length,
        owing: orders.filter((o) => o.linesOwed > 0).length,
        overdue: orders.filter((o) => o.overdue).length,
        notPlaced: orders.filter((o) => o.status === 'DRAFT' || o.status === 'PENDING_APPROVAL').length,
        allReceived: orders.length > 0 && orders.every((o) => o.status === 'RECEIVED' || o.status === 'CLOSED'),
        closedShort: orders.filter((o) => o.closedShort).length,
        lastReceivedOn: received.length ? received[received.length - 1]! : null,
        // The latest of every line still owed, not each order's earliest.
        latestExpected: owedDates.sort().pop() ?? null,
      },
    };
  },

  /** How many open schedules a project has: it can't be marked Completed while any are. */
  async openCount(projectNumber: string, tx?: Tx): Promise<number> {
    return (tx ?? prisma).projectSchedule.count({ where: { projectNumber, status: { in: OPEN } } });
  },
};
