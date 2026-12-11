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
import { timesheetReport, timesheetXlsx, type TimesheetFilter } from './timesheet-report.js';
import { jobCardsPdf } from './job-card-pdf.js';

const day = z.string().refine((v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && parseDay(v) !== null, 'A date that exists, as YYYY-MM-DD');
const hours = z.number().min(0).max(24).nullable();
export const jobCardSaveSchema = z.object({
  lines: z.array(z.object({
    id: z.uuid(),
    workedHours: hours,
    outcome: z.enum(['FINISHED', 'MORE_NEEDED', 'NOT_STARTED']).nullable(),
    leftHours: z.number().min(0).max(9999).nullable(),
    reason: z.string().max(500).nullable(),
  })).max(60),
  /** Work not on the card, put on it: a step or a workshop activity. */
  added: z.array(z.object({
    stepId: z.uuid().nullable(),
    activityId: z.uuid().nullable(),
    workedHours: hours,
    outcome: z.enum(['FINISHED', 'MORE_NEEDED', 'NOT_STARTED']).nullable(),
    leftHours: z.number().min(0).max(9999).nullable(),
    reason: z.string().max(500).nullable(),
  })).max(20).optional(),
  /** Work added before, taken off again. */
  removed: z.array(z.uuid()).max(60).optional(),
  /** Send it for approval, not only save it. */
  send: z.boolean(),
});
export const dayOffSchema = z.object({ workDate: day, stepIds: z.array(z.uuid()).max(60) });
const MAX_REPORT_DAYS = 92;
export const timesheetReportQuerySchema = z.object({
  from: day,
  to: day,
  status: z.enum(['OPEN', 'SUBMITTED', 'RETURNED', 'APPROVED', 'CLOSED']).optional(),
  recipientId: z.uuid().optional(),
});
export const jobCardReasonSchema = z.object({ reason: z.string().min(1).max(500) });
export const clockTimesSchema = z.object({
  people: z.array(z.object({ recipientId: z.uuid(), clockIn: z.string().max(5).nullable(), clockOut: z.string().max(5).nullable(), long: z.boolean().optional() })).max(500),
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

function reportFilter(req: FastifyRequest): TimesheetFilter {
  const q = parse(timesheetReportQuerySchema, req.query, 'timesheet filter');
  if (q.to < q.from) throw Errors.validation('The period ends on or after the day it starts.');
  if (parseDay(q.to)!.getTime() - parseDay(q.from)!.getTime() >= MAX_REPORT_DAYS * 86_400_000) throw Errors.validation(`Ask for at most ${MAX_REPORT_DAYS} days at a time.`);
  return q;
}

async function cardActor(req: FastifyRequest): Promise<CardActor> {
  return { id: userId(req), sees: await userHasPermission(req, PermissionCode.ViewTime) };
}

export async function jobCardRoutes(app: FastifyInstance): Promise<void> {
  const signedIn = { preHandler: [app.authenticate] };

  // Anyone's own card: whose it is comes from the account, never the request.
  app.get('/job-cards/mine', signedIn, async (req) => JobCardService.mine(await cardActor(req)));

  // Their own work on a weekend or other closed day, which no morning's card covers.
  app.post('/job-cards/mine', signedIn, async (req, reply) => {
    const body = parse(dayOffSchema, req.body, 'day off');
    const actor = await cardActor(req);
    return idempotentMutation(req, reply, 'POST /job-cards/mine', async (tx) => {
      const run = (t: NonNullable<typeof tx>) => JobCardService.startDayOff(body.workDate, body.stepIds, actor, t);
      return { statusCode: 201, body: tx ? await run(tx) : await prisma.$transaction(run) };
    });
  });

  app.get('/job-cards/work', signedIn, async (req) => {
    // Only for someone with a card of their own to fill in.
    if (!(await prisma.recipient.count({ where: { userId: userId(req), jobCards: { some: { status: { in: ['OPEN', 'RETURNED'] } } } } }))) throw Errors.forbidden();
    return JobCardService.workToAdd();
  });

  app.get('/job-cards/day/:date', signedIn, async (req) => {
    await requirePermission(req, PermissionCode.ViewTime);
    return JobCardService.day(dateOf(req), await cardActor(req));
  });

  app.get('/job-cards/day/:date/print', signedIn, async (req, reply) => {
    await requirePermission(req, PermissionCode.ViewTime);
    const date = dateOf(req);
    const { cards } = await JobCardService.day(date, await cardActor(req));
    if (!cards.length) throw Errors.notFound('Job cards for that day');
    return reply.type('application/pdf').header('Content-Disposition', `attachment; filename="job-cards-${date}.pdf"`).send(await jobCardsPdf(cards));
  });

  app.get('/job-cards/waiting', signedIn, async (req) => {
    await requirePermission(req, PermissionCode.ViewTime);
    return JobCardService.waiting(await cardActor(req));
  });

  app.get('/job-cards/busy/:date', signedIn, async (req) => {
    await requirePermission(req, PermissionCode.ViewTime);
    return JobCardReports.busy(dateOf(req));
  });

  // Every timesheet of a period, approved or not.
  app.get('/job-cards/timesheets', signedIn, async (req) => {
    await requirePermission(req, PermissionCode.ViewTime);
    return timesheetReport(reportFilter(req));
  });

  app.get('/job-cards/timesheets/export', signedIn, async (req, reply) => {
    await requirePermission(req, PermissionCode.ViewTime);
    const report = await timesheetReport(reportFilter(req));
    return reply.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', `attachment; filename="timesheets-${report.from}-to-${report.to}.xlsx"`)
      .header('Cache-Control', 'no-store')
      .send(await timesheetXlsx(report));
  });

  app.get('/job-cards/:id', signedIn, async (req) => JobCardService.get(param(req, 'id'), await cardActor(req)));

  // Their own only; the service decides.
  app.put('/job-cards/:id', signedIn, async (req, reply) => {
    const id = param(req, 'id');
    const body = parse(jobCardSaveSchema, req.body, 'timesheet');
    const actor = await cardActor(req);
    return idempotentMutation(req, reply, 'PUT /job-cards/:id', async (tx) => {
      const run = (t: NonNullable<typeof tx>) => JobCardService.save(id, body.lines, body.send, actor, t, new Date(), { added: body.added ?? [], removed: body.removed ?? [] });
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
