// Job cards, their timesheets, HR's clock times and Who is busy (ADR-073).
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../shared/db.js';
import { PermissionCode } from '../../shared/permissions.js';
import { requirePermission, userHasPermission } from '../../shared/authorization.js';
import { Errors } from '../../shared/errors.js';
import { parseDay } from '../../shared/working-days.js';
import { idempotentMutation } from '../../shared/idempotency.js';
import { JobCardService, type CardActor } from './job-card.service.js';
import { JobCardReports } from './job-card.reports.js';
import { workload } from './workload.service.js';
import { workloadScope, workloadViewer } from './workload-scope.js';
import { timesheetReport, timesheetXlsx, type TimesheetFilter } from './timesheet-report.js';
import { jobCardsPdf } from './job-card-pdf.js';

const day = z.string().refine((v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && parseDay(v) !== null, 'A date that exists, as YYYY-MM-DD');
/** The longest range Who is busy, Everyone and Timesheets are asked for at once. */
const MAX_RANGE_DAYS = 184;
const hours = z.number().min(0).max(24).nullable();
export const jobCardSaveSchema = z.object({
  lines: z.array(z.object({
    id: z.uuid(),
    workedHours: hours,
    outcome: z.enum(['FINISHED', 'MORE_NEEDED', 'NOT_STARTED']).nullable(),
    leftHours: z.number().min(0).max(9999).nullable(),
    reason: z.string().max(500).nullable(),
  })).max(60),
  /** Send it for approval, not only save it. */
  send: z.boolean(),
  /** Why the day ran past midnight or the overtime window; left out, it stays as it was. */
  lateReason: z.string().max(500).nullable().optional(),
});
export const timesheetReportQuerySchema = z.object({
  from: day,
  to: day,
  status: z.enum(['OPEN', 'SUBMITTED', 'RETURNED', 'APPROVED', 'CLOSED']).optional(),
  recipientId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
});
export const workloadQuerySchema = z.object({
  from: day,
  to: day,
  /** One person, for those who see everyone; anyone else gets their own whoever they ask for. */
  recipientId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
});
export const jobCardReasonSchema = z.object({ reason: z.string().min(1).max(500) });
export const clockTimesSchema = z.object({
  people: z.array(z.object({ recipientId: z.uuid(), clockIn: z.string().max(5).nullable(), clockOut: z.string().max(5).nullable(), long: z.boolean().optional(), night: z.boolean().optional() })).max(500),
});

export const clockingPeopleSchema = z.object({
  people: z.array(z.object({ personNo: z.string().max(50), name: z.string().min(1).max(200), recipientId: z.uuid().nullable() })).max(500),
});

export const absenceSchema = z.object({ recipientId: z.uuid(), kind: z.enum(['LEAVE', 'SICK', 'ABSENT']).nullable(), from: day, to: day });

function parse<T>(schema: z.ZodType<T>, body: unknown, what: string): T {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) throw Errors.validation(`Invalid ${what}`, parsed.error.flatten() as unknown as Record<string, unknown>);
  return parsed.data;
}

const userId = (req: unknown) => (req as { user: { id: string } }).user.id;
const param = (req: FastifyRequest, name: string) => decodeURIComponent((req.params as Record<string, string>)[name] ?? '');
const dateOf = (req: FastifyRequest) => {
  const d = day.safeParse(param(req, 'date'));
  if (!d.success) throw Errors.validation('The day is a date as YYYY-MM-DD.');
  return d.data;
};

function checkRange(q: { from: string; to: string }): void {
  if (q.to < q.from) throw Errors.validation('The period ends on or after the day it starts.');
  if (parseDay(q.to)!.getTime() - parseDay(q.from)!.getTime() >= MAX_RANGE_DAYS * 86_400_000) throw Errors.validation(`Ask for at most ${MAX_RANGE_DAYS} days at a time.`);
}

function reportFilter(req: FastifyRequest): TimesheetFilter {
  const q = parse(timesheetReportQuerySchema, req.query, 'timesheet filter');
  checkRange(q);
  return q;
}

/** Everyone's cards and timesheets of a day: who is busy, and their clock times with it (ADR-074). */
async function requireEveryone(req: FastifyRequest): Promise<void> {
  await requirePermission(req, PermissionCode.ViewWorkload);
  await requirePermission(req, PermissionCode.ViewTime);
}

async function cardActor(req: FastifyRequest): Promise<CardActor> {
  return { id: userId(req), sees: await userHasPermission(req, PermissionCode.ViewTime) };
}

export async function jobCardRoutes(app: FastifyInstance): Promise<void> {
  const signedIn = { preHandler: [app.authenticate] };

  // Anyone's own card: whose it is comes from the account, never the request.
  app.get('/job-cards/mine', signedIn, async (req) => ({
    ...await JobCardService.mine(await cardActor(req)),
    /** Who is busy shows them everyone, not only themselves. */
    seesWorkload: (await workloadScope(await workloadViewer(req))).all,
  }));

  app.get('/job-cards/day/:date', signedIn, async (req) => {
    await requireEveryone(req);
    return JobCardService.day(dateOf(req), await cardActor(req));
  });

  app.get('/job-cards/day/:date/print', signedIn, async (req, reply) => {
    await requireEveryone(req);
    const date = dateOf(req);
    const { cards } = await JobCardService.day(date, await cardActor(req));
    if (!cards.length) throw Errors.notFound('Job cards for that day');
    return reply.type('application/pdf').header('Content-Disposition', `attachment; filename="job-cards-${date}.pdf"`).send(await jobCardsPdf(cards));
  });

  app.get('/job-cards/waiting', signedIn, async (req) => {
    await requireEveryone(req);
    return JobCardService.waiting(await cardActor(req));
  });

  // Who is busy: anyone signed in may ask; whose rows come back is the server's answer, not the request's.
  app.get('/job-cards/workload', signedIn, async (req) => {
    const q = parse(workloadQuerySchema, req.query, 'range');
    checkRange(q);
    return workload(q, await workloadScope(await workloadViewer(req)), await userHasPermission(req, PermissionCode.ViewTime));
  });

  // Every timesheet of a period, approved or not.
  app.get('/job-cards/timesheets', signedIn, async (req) => {
    await requirePermission(req, PermissionCode.ViewTime);
    const filter = reportFilter(req);
    return timesheetReport({ ...filter, page: filter.page ?? 1 });
  });

  app.get('/job-cards/timesheets/export', signedIn, async (req, reply) => {
    await requirePermission(req, PermissionCode.ViewTime);
    // All of them, whatever page is on screen.
    const report = await timesheetReport({ ...reportFilter(req), page: undefined });
    return reply.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', `attachment; filename="timesheets-${report.from}-to-${report.to}.xlsx"`)
      .header('Cache-Control', 'no-store')
      .send(await timesheetXlsx(report));
  });

  app.get('/job-cards/:id', signedIn, async (req) => JobCardService.get(param(req, 'id'), await cardActor(req)));

  // Their own only; the service decides.
  app.put('/job-cards/:id', signedIn, async (req, reply) => {
    const id = param(req, 'id');
    // Refused, not ignored: a page opened before ADR-074 mustn't seem to have saved work (I-2).
    if (['added', 'removed'].some((k) => Object.hasOwn((req.body ?? {}) as object, k))) {
      throw Errors.validation("Work can't be added to a card or taken off it: the project's manager gives it out. Load the page again.");
    }
    const body = parse(jobCardSaveSchema, req.body, 'timesheet');
    const actor = await cardActor(req);
    return idempotentMutation(req, reply, 'PUT /job-cards/:id', async (tx) => {
      const run = (t: NonNullable<typeof tx>) => JobCardService.save(id, body, actor, t);
      return { statusCode: 200, body: tx ? await run(tx) : await prisma.$transaction(run) };
    });
  });

  // Their own only; the service decides.
  app.post('/job-cards/:id/take-back', signedIn, async (req, reply) => {
    const id = param(req, 'id');
    const actor = await cardActor(req);
    return idempotentMutation(req, reply, 'POST /job-cards/:id/take-back', async (tx) => {
      const run = (t: NonNullable<typeof tx>) => JobCardService.takeBack(id, actor, t);
      return { statusCode: 200, body: tx ? await run(tx) : await prisma.$transaction(run) };
    });
  });

  for (const path of ['approve', 'return', 'reopen'] as const) {
    app.post(`/job-cards/:id/${path}`, signedIn, async (req, reply) => {
      await requirePermission(req, PermissionCode.ApproveTime);
      const id = param(req, 'id');
      const reason = path === 'approve' ? '' : parse(jobCardReasonSchema, req.body, 'reason').reason;
      const actor = await cardActor(req);
      return idempotentMutation(req, reply, `POST /job-cards/:id/${path}`, async (tx) => {
        const run = (t: NonNullable<typeof tx>) => (path === 'approve'
          ? JobCardService.approve(id, actor, t)
          : JobCardService.sendBack(id, reason, path === 'reopen', actor, t));
        return { statusCode: 200, body: tx ? await run(tx) : await prisma.$transaction(run) };
      });
    });
  }

  app.get('/clock-times/:date', signedIn, async (req) => {
    if (!(await userHasPermission(req, PermissionCode.LoadClockTimes))) await requirePermission(req, PermissionCode.ViewTime);
    return JobCardService.clockTimes(dateOf(req));
  });

  app.put('/clock-times/:date', signedIn, async (req) => {
    await requirePermission(req, PermissionCode.LoadClockTimes);
    return JobCardService.setClockTimes(dateOf(req), parse(clockTimesSchema, req.body, 'clock times').people, userId(req));
  });

  app.get('/clocking-people', signedIn, async (req) => {
    await requirePermission(req, PermissionCode.LoadClockTimes);
    return JobCardService.clockingPeople();
  });

  app.put('/clocking-people', signedIn, async (req) => {
    await requirePermission(req, PermissionCode.LoadClockTimes);
    return JobCardService.setClockingPeople(parse(clockingPeopleSchema, req.body, 'list of people').people, userId(req));
  });

  app.put('/absences', signedIn, async (req) => {
    await requirePermission(req, PermissionCode.LoadClockTimes);
    return JobCardService.setAbsence(parse(absenceSchema, req.body, 'absence'), userId(req));
  });

  app.get('/project-schedules/:id/delays', signedIn, async (req) =>
    JobCardReports.delays(param(req, 'id'), { id: userId(req), seesTime: await userHasPermission(req, PermissionCode.ViewTime) }));
}
