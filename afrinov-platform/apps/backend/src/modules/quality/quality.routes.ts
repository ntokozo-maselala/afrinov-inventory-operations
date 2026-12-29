// Quality Control (ADR-049): a project's Quality Control Plan. Seen with
// view:quality or by the project's own manager; drafted, edited, revised and
// discarded by the Quality Engineer (manage:quality) or the Workshop Manager
// (contribute:quality); approved, or sent back, by the Workshop Manager or
// the Director standing in, checked by role in quality-plan.service.ts (ADR-055).
// The plan in force is printed, signed on paper and its scan uploaded by the
// Quality Engineer (ADR-056).
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { Errors } from '../../shared/errors.js';
import { idempotentMutation } from '../../shared/idempotency.js';
import { PermissionCode } from '../../shared/permissions.js';
import { requirePermission, userHasPermission } from '../../shared/authorization.js';
import { prisma } from '../../shared/db.js';
import { QualityPlanService, refuseUnlessHandSigner } from './quality-plan.service.js';
import { QUALITY_FILE_LIMIT, QualityRecordService } from './quality-record.service.js';
import { DataPackService } from './data-pack.service.js';
import { DataPackIndexService, FORM_KINDS } from './data-pack-index.service.js';
import { DocumentSectionService } from './document-sections.service.js';
import { ClientInviteService } from './client-invite.service.js';
import { invitedStepsOf } from './client-invites.js';
import { newPasswordSchema } from '../identity/auth.routes.js';
import { issueSessionToken } from '../identity/session.js';

export const QUALITY_PLAN_STATUSES = ['DRAFT', 'APPROVED', 'SUPERSEDED'] as const;
export const QUALITY_CHECKS = ['H', 'W', 'R', 'V', 'S', 'C'] as const;

const optionalText = (max: number) => z.string().max(max).nullable().optional();
const check = z.enum(QUALITY_CHECKS).nullable().optional();

const headerFields = {
  clientOrderNumber: optionalText(100),
  quantity: optionalText(50),
  drawingNumber: optionalText(100),
  drawingRevision: optionalText(20),
};

export const createQualityPlanSchema = z.object({ item: z.string().max(300), ...headerFields });

export const qualityStepSchema = z.object({
  description: z.string().max(300),
  verificationDocument: optionalText(200),
  dataBook: z.boolean().optional(),
  workshopCheck: check,
  qualityCheck: check,
  clientCheck: check,
  remarks: optionalText(500),
});

// Fields left out are unchanged; stages, when given, replace every stage and step.
export const updateQualityPlanSchema = z.object({
  item: z.string().max(300).optional(),
  ...headerFields,
  stages: z.array(z.object({ name: z.string().max(100), steps: z.array(qualityStepSchema).max(100) })).max(20).optional(),
});

export const reviseQualityPlanSchema = z.object({ note: z.string().max(1000) });

/** How a plan is signed (ADR-085): in the system, column by column, or by hand with its scan uploaded. */
export const QUALITY_PLAN_SIGNINGS = ['SYSTEM', 'HAND'] as const;
export const planSigningSchema = z.object({ signing: z.enum(QUALITY_PLAN_SIGNINGS) });
/** The plan printed to sign by hand: its clearance columns and foot left blank (ADR-085). */
export const planPrintQuerySchema = z.object({ blank: z.enum(['true', 'false']).optional() });
// ADR-086: an invite to a client's person to sign chosen steps of the plan in force, and the link's token.
export const clientInviteSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  stepIds: z.array(z.uuid()).min(1, 'Choose the steps the client is to sign').max(2000),
});
const inviteToken = z.string().min(20).max(200).regex(/^[A-Za-z0-9_-]+$/);
export const clientInviteTokenSchema = z.object({ token: inviteToken });
export const acceptClientInviteSchema = z.object({
  token: inviteToken,
  name: z.string().trim().max(200).nullish(),
  password: newPasswordSchema,
});

export const QUALITY_RECORD_KINDS = ['NCR', 'CONCESSION', 'TECHNICAL_QUERY', 'COC', 'DOCUMENT', 'INSPECTION_REPORT', 'INSPECTION_REQUEST', 'CYLINDER_TEST', 'FLOW_TEST'] as const;
// A data pack section's code, from the shared list (ADR-080); the service checks it is on it.
const sectionCode = z.string().regex(/^[A-Z][A-Z0-9_]{0,59}$/, 'That is not a data pack section');
export const QUALITY_RECORD_ACTIONS = ['CORRECT', 'CLOSE', 'APPROVE', 'REJECT', 'ANSWER', 'WITHDRAW', 'MEASURE', 'SUBMIT', 'REVIEW', 'SEND_BACK', 'ISSUE'] as const;

// The form's fields are checked by kind in the service, with messages naming them.
const recordFields = z.record(z.string(), z.unknown()).optional();

export const createQualityRecordSchema = z.object({
  kind: z.enum(QUALITY_RECORD_KINDS),
  title: optionalText(200),
  stepId: z.uuid().nullable().optional(),
  section: sectionCode.nullable().optional(),
  documentRevision: optionalText(20),
  fields: recordFields,
  // The index item it is filed under (ADR-053); left out, by its section or kind.
  indexItemKey: z.string().max(64).nullable().optional(),
  // An inspection report: the Request for Inspection it is prepared from (ADR-063).
  inspectionRequestId: z.uuid().nullable().optional(),
});

export const updateQualityRecordSchema = z.object({ title: optionalText(200), documentRevision: optionalText(20), fields: recordFields });

export const qualityRecordActionSchema = z.object({
  action: z.enum(QUALITY_RECORD_ACTIONS),
  note: optionalText(2000),
  data: z.record(z.string(), z.unknown()).optional(),
});

// The index's items, in order (ADR-053); the service checks the finer rules.
export const indexItemsSchema = z.object({
  items: z.array(z.object({
    key: z.string().max(64).nullable().optional(),
    name: z.string().max(200),
    fixed: z.enum(['INDEX', 'QCP']).nullable().optional(),
    applicable: z.boolean().optional(),
    defaultSection: sectionCode.nullable().optional(),
    defaultKinds: z.array(z.enum(FORM_KINDS)).max(4).optional(),
  })).max(60),
});

export const createDocumentSectionSchema = z.object({ label: z.string().max(80) });
export const updateDocumentSectionSchema = z.object({ label: z.string().max(80).optional(), active: z.boolean().optional(), position: z.number().int().min(1).max(1000).optional() });

export const recordIndexItemSchema = z.object({ indexItemKey: z.string().max(64).nullable().optional() });

export const listQualityRecordsQuerySchema = z.object({ kind: z.enum(QUALITY_RECORD_KINDS).optional() });

export const listQualityPlansQuerySchema = z.object({
  status: z.enum(QUALITY_PLAN_STATUSES).optional(),
  projectNumber: z.string().max(64).optional(),
});

function actorId(req: unknown): string {
  return (req as { user: { id: string } }).user.id;
}

function parse<T>(schema: z.ZodType<T>, body: unknown, what: string): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw Errors.validation(`Invalid ${what}`, parsed.error.flatten());
  return parsed.data;
}

const idOf = (req: { params: unknown }) => (req.params as { id: string }).id;
const projectOf = (req: { params: unknown }) => (req.params as { projectNumber: string }).projectNumber;

/**
 * A client's person sees on the plan in force which steps they sign (ADR-086): `invitedSteps`, the step ids of their
 * invites on it, or null when they were given the project by an Admin and sign every column-C step. Others see none.
 */
async function withInvitedSteps<T extends { id: string }>(req: FastifyRequest, projectNumber: string, plan: T): Promise<T & { invitedSteps?: string[] | null }> {
  const roles = (req.user as { roles?: string[] }).roles ?? [];
  if (!roles.includes('CLIENT')) return plan;
  const invited = await invitedStepsOf(prisma, actorId(req), projectNumber, plan.id);
  return { ...plan, invitedSteps: invited ? [...invited] : null };
}

/** Drafting and editing a plan: the Quality Engineer or the Workshop Manager (ADR-055). */
async function requirePlanDrafting(req: FastifyRequest): Promise<void> {
  if (await userHasPermission(req, PermissionCode.ContributeQuality)) return;
  await requirePermission(req, PermissionCode.ManageQuality);
}

/** Raising records and adding files: Quality or the workshop (the service checks the role). */
async function requireRecords(req: FastifyRequest): Promise<void> {
  if (await userHasPermission(req, PermissionCode.ContributeQuality)) return;
  await requirePermission(req, PermissionCode.ManageQuality);
}

/** Moving a record on: Quality or the workshop (the service checks the role for the action). */
async function requireRecordActions(req: FastifyRequest): Promise<void> {
  await requireRecords(req);
}

/** view:quality, managing this project, or a client's person given it (ADR-061; the client fence keeps them to the plan). */
async function requireSeesProject(req: FastifyRequest, projectNumber: string): Promise<void> {
  if (await userHasPermission(req, PermissionCode.ViewQuality)) return;
  const project = await prisma.project.findUnique({ where: { projectNumber }, select: { managerId: true } });
  if (!project) throw Errors.notFound('Project');
  if (project.managerId === actorId(req)) return;
  if (await prisma.clientProjectAccess.findUnique({ where: { userId_projectNumber: { userId: actorId(req), projectNumber } }, select: { userId: true } })) return;
  throw Errors.forbidden("Only Quality, the workshop, management, the project's manager and its client can see its quality plan.");
}

// ADR-066: an optional remark of the signer's own; blank means none.
export const signOffSchema = z.object({
  party: z.enum(['A', 'B', 'C']),
  remark: z.string().trim().max(500, 'A remark is at most 500 characters').nullish().transform((v) => v || null),
});
// ADR-076: several steps of the plan in force signed in one column at once, with one optional remark.
export const signManySchema = z.object({
  party: z.enum(['A', 'B', 'C']),
  // As many as a plan holds: 20 stages of up to 100 steps.
  stepIds: z.array(z.uuid()).min(1, 'Choose the steps to sign').max(2000),
  remark: z.string().trim().max(500, 'A remark is at most 500 characters').nullish().transform((v) => v || null),
});
// ADR-077: the index is approved by Afrinov Quality alone, with an optional remark.
export const indexSignOffSchema = z.object({
  party: z.literal('QUALITY', { error: 'The index is signed off by Afrinov Quality alone' }).default('QUALITY'),
  remark: z.string().trim().max(500, 'A remark is at most 500 characters').nullish().transform((v) => v || null),
});
const partyOf = (req: { params: unknown }) => {
  const party = (req.params as { party: string }).party;
  if (party !== 'A' && party !== 'B' && party !== 'C') throw Errors.validation('The column is A, B or C');
  return party;
};

export async function qualityRoutes(app: FastifyInstance): Promise<void> {
  // A record's file is sent as itself, its name in a header; its type is read
  // from its first bytes (PDF, JPEG or PNG), not from what the client says.
  // In a scope of its own, so no other route starts taking octet-streams (the
  // RFQ quote file refuses them with 415).
  await app.register(async (files) => {
    files.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: QUALITY_FILE_LIMIT }, (_req, body, done) => done(null, body));

    // Who is sending it, and may they, is checked when the request arrives,
    // before up to 10 MB is read.
    files.post('/quality-records/:id/files', {
      onRequest: [files.authenticate, async (req) => { await requireRecords(req); }],
      bodyLimit: QUALITY_FILE_LIMIT,
    }, async (req, reply) => {
      if (!Buffer.isBuffer(req.body)) {
        return reply.code(415).send({ error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Send the file as application/octet-stream' } });
      }
      let fileName = 'file';
      try {
        const header = req.headers['x-file-name'];
        if (typeof header === 'string' && header) fileName = decodeURIComponent(header);
      } catch {
        throw Errors.validation('Invalid file name');
      }
      return reply.code(201).send(await QualityRecordService.addFile(idOf(req), { fileName, data: req.body }, actorId(req)));
    });

    // The signed, stamped copy of a COC or inspection report printed from the system (ADR-054).
    files.post('/quality-records/:id/signed-copy', {
      onRequest: [files.authenticate, async (req) => { await requireRecords(req); }],
      bodyLimit: QUALITY_FILE_LIMIT,
    }, async (req, reply) => {
      if (!Buffer.isBuffer(req.body)) {
        return reply.code(415).send({ error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Send the file as application/octet-stream' } });
      }
      let fileName = 'signed copy';
      try {
        const header = req.headers['x-file-name'];
        if (typeof header === 'string' && header) fileName = decodeURIComponent(header);
      } catch {
        throw Errors.validation('Invalid file name');
      }
      return reply.code(201).send(await QualityRecordService.addFile(idOf(req), { fileName, data: req.body }, actorId(req), { signedCopy: true }));
    });

    // The scan of the plan in force signed by hand, which clears it (ADR-085): the role is checked before the file is read,
    // and again by the service.
    files.post('/quality-plans/:id/signed-copy', {
      onRequest: [files.authenticate, async (req) => { await refuseUnlessHandSigner(actorId(req)); }],
      bodyLimit: QUALITY_FILE_LIMIT,
    }, async (req, reply) => {
      if (!Buffer.isBuffer(req.body)) {
        return reply.code(415).send({ error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Send the file as application/octet-stream' } });
      }
      let fileName = 'signed plan';
      try {
        const header = req.headers['x-file-name'];
        if (typeof header === 'string' && header) fileName = decodeURIComponent(header);
      } catch {
        throw Errors.validation('Invalid file name');
      }
      return reply.code(201).send(await QualityPlanService.uploadSigned(idOf(req), { fileName, data: req.body }, actorId(req)));
    });

    // The signed, stamped scan of a printed index, which signs it (ADR-053).
    files.post('/data-pack-indexes/:id/signed-copy', {
      onRequest: [files.authenticate, async (req) => { await requirePermission(req, PermissionCode.ManageQuality); }],
      bodyLimit: QUALITY_FILE_LIMIT,
    }, async (req, reply) => {
      if (!Buffer.isBuffer(req.body)) {
        return reply.code(415).send({ error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Send the file as application/octet-stream' } });
      }
      let fileName = 'signed index';
      try {
        const header = req.headers['x-file-name'];
        if (typeof header === 'string' && header) fileName = decodeURIComponent(header);
      } catch {
        throw Errors.validation('Invalid file name');
      }
      return reply.code(200).send(await DataPackIndexService.uploadSigned(idOf(req), { fileName, data: req.body }, actorId(req)));
    });

  });

  app.get('/quality-plans', { preHandler: [app.authenticate] }, async (req) => {
    const filter = parse(listQualityPlansQuerySchema, req.query ?? {}, 'quality plan filter');
    if (await userHasPermission(req, PermissionCode.ViewQuality)) return QualityPlanService.list(filter);
    // A client's person sees the plans of the projects they have been given, and no others (ADR-061).
    const given = await prisma.clientProjectAccess.findMany({ where: { userId: actorId(req) }, select: { projectNumber: true } });
    if (given.length === 0) await requirePermission(req, PermissionCode.ViewQuality);
    return QualityPlanService.list({ ...filter, projectNumbers: given.map((g) => g.projectNumber) });
  });

  // Before /quality-plans/:id, as a fixed path. The service decides what waits on whom.
  app.get('/quality-plans/waiting', { preHandler: [app.authenticate] }, async (req) => QualityPlanService.waiting(actorId(req)));

  app.get('/quality-plans/template', { preHandler: [app.authenticate] }, async (req) => {
    await requirePlanDrafting(req);
    return QualityPlanService.template();
  });

  app.get('/quality-plans/:id', { preHandler: [app.authenticate] }, async (req) => {
    const projectNumber = await QualityPlanService.projectOf(idOf(req));
    await requireSeesProject(req, projectNumber);
    return withInvitedSteps(req, projectNumber, await QualityPlanService.getById(idOf(req)));
  });

  app.get('/projects/:projectNumber/quality-plans', { preHandler: [app.authenticate] }, async (req) => {
    await requireSeesProject(req, projectOf(req));
    const plans = await QualityPlanService.forProject(projectOf(req));
    return plans.approved ? { ...plans, approved: await withInvitedSteps(req, projectOf(req), plans.approved) } : plans;
  });

  // ADR-086: invites to a client's person, by the Quality Engineer or the Workshop Manager (checked in the service).
  app.get('/quality-plans/:id/client-invites', { preHandler: [app.authenticate] }, async (req) => {
    await requireSeesProject(req, await QualityPlanService.projectOf(idOf(req)));
    return ClientInviteService.list(idOf(req), actorId(req));
  });
  app.post('/quality-plans/:id/client-invites', { preHandler: [app.authenticate] }, async (req, reply) => {
    const body = parse(clientInviteSchema, req.body ?? {}, 'invite');
    return reply.code(201).send(await ClientInviteService.create(idOf(req), body, actorId(req)));
  });
  app.post('/client-invites/:id/resend', { preHandler: [app.authenticate] }, async (req) => ClientInviteService.resend(idOf(req), actorId(req)));
  app.post('/client-invites/:id/revoke', { preHandler: [app.authenticate] }, async (req) => ClientInviteService.revoke(idOf(req), actorId(req)));
  // The link itself, with no sign-in: what it invites to, and accepting it, which signs the person in.
  app.post('/client-invites/preview', async (req) => {
    const { token } = parse(clientInviteTokenSchema, req.body ?? {}, 'invite link');
    return ClientInviteService.preview(token);
  });
  app.post('/client-invites/accept', async (req, reply) => {
    const { token, name, password } = parse(acceptClientInviteSchema, req.body ?? {}, 'invite');
    const user = await ClientInviteService.accept(token, { name, password }, {
      ip: req.ip, userAgent: req.headers['user-agent'] ?? null,
      onLogError: (err) => req.log.warn({ err: err.message }, 'Sign-in log write failed'),
    });
    const session = await issueSessionToken(app, user);
    if (!session) throw new Error('An accepted invite was refused a token');
    return reply.send({ token: session, user });
  });

  app.post('/projects/:projectNumber/quality-plans', { preHandler: [app.authenticate] }, async (req, reply) => {
    await requirePlanDrafting(req);
    const body = parse(createQualityPlanSchema, req.body, 'quality plan');
    return idempotentMutation(req, reply, 'POST /projects/:projectNumber/quality-plans', async (tx) => ({
      statusCode: 201, body: await QualityPlanService.create(projectOf(req), body, actorId(req), tx),
    }));
  });

  app.patch('/quality-plans/:id', { preHandler: [app.authenticate] }, async (req) => {
    await requirePlanDrafting(req);
    return QualityPlanService.update(idOf(req), parse(updateQualityPlanSchema, req.body, 'quality plan'), actorId(req));
  });

  // The Workshop Manager or the Director: the service checks the role.
  app.post('/quality-plans/:id/approve', { preHandler: [app.authenticate] }, async (req) => QualityPlanService.approve(idOf(req), actorId(req)));

  app.post('/quality-plans/:id/send-back', { preHandler: [app.authenticate] }, async (req) => {
    const { note } = parse(reviseQualityPlanSchema, req.body ?? {}, 'send-back');
    return QualityPlanService.sendBack(idOf(req), note, actorId(req));
  });

  app.post('/quality-plans/:id/revisions', { preHandler: [app.authenticate] }, async (req, reply) => {
    await requirePlanDrafting(req);
    const { note } = parse(reviseQualityPlanSchema, req.body ?? {}, 'revision');
    return idempotentMutation(req, reply, 'POST /quality-plans/:id/revisions', async (tx) => ({
      statusCode: 201, body: await QualityPlanService.revise(idOf(req), note, actorId(req), tx),
    }));
  });

  // Clearing a step's column on the plan in force (ADR-061): the service checks the role, and for column C the project.
  app.post('/quality-plan-steps/:id/sign-offs', { preHandler: [app.authenticate] }, async (req, reply) => {
    const { party, remark } = parse(signOffSchema, req.body ?? {}, 'sign-off');
    return reply.code(201).send(await QualityPlanService.signOff(idOf(req), party, actorId(req), remark));
  });

  // Taking back a clearance given by mistake: only whoever gave it.
  app.delete('/quality-plan-steps/:id/sign-offs/:party', { preHandler: [app.authenticate] }, async (req) => QualityPlanService.takeBack(idOf(req), partyOf(req), actorId(req)));

  // ADR-076: several steps signed at once, all or none; the service checks the role, and for column C the project.
  app.post('/quality-plans/:id/sign-offs', { preHandler: [app.authenticate] }, async (req) => {
    const { party, stepIds, remark } = parse(signManySchema, req.body ?? {}, 'sign-offs');
    return QualityPlanService.signMany(idOf(req), party, stepIds, actorId(req), remark);
  });

  // ADR-085: how the plan is signed, in the system or by hand; the service checks the role.
  app.put('/quality-plans/:id/signing', { preHandler: [app.authenticate] }, async (req) => {
    const { signing } = parse(planSigningSchema, req.body ?? {}, 'signing');
    return QualityPlanService.setSigning(idOf(req), signing, actorId(req));
  });

  // A hand-signed scan of a plan (ADR-085), to whoever sees the project.
  app.get('/quality-plan-signed-copies/:id', { preHandler: [app.authenticate] }, async (req, reply) => {
    const c = await QualityPlanService.getSignedCopy(idOf(req));
    await requireSeesProject(req, c.plan.projectNumber);
    return reply.type(c.contentType).header('x-content-type-options', 'nosniff')
      .header('content-disposition', `attachment; filename="${c.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(c.fileName)}`)
      .send(Buffer.from(c.data));
  });

  // ADR-075, ADR-085: the Quality Engineer or the Workshop Manager sends a step back to the workshop, taking back column A with what to put right.
  app.post('/quality-plan-steps/:id/send-back', { preHandler: [app.authenticate] }, async (req) => {
    const { note } = parse(reviseQualityPlanSchema, req.body ?? {}, 'send-back');
    return QualityPlanService.sendBackStep(idOf(req), note, actorId(req));
  });

  // The plan in force on Afrinov's paper form, with the initials and names of those who cleared it (ADR-061).
  app.get('/quality-plans/:id/print', { preHandler: [app.authenticate] }, async (req, reply) => {
    await requireSeesProject(req, await QualityPlanService.projectOf(idOf(req)));
    const { blank } = parse(planPrintQuerySchema, req.query ?? {}, 'print');
    const { pdf, fileName } = await QualityPlanService.print(idOf(req), { blank: blank === 'true' });
    return reply.type('application/pdf').header('x-content-type-options', 'nosniff')
      .header('content-disposition', `attachment; filename="${fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')}"`).send(pdf);
  });

  // ADR-080: the data pack's sections, one list for every project. Seen by anyone signed in (names only;
  // a project's manager reads its records without a quality permission; a client is fenced out); added by whoever files documents, kept by the Quality Engineer (the service checks roles).
  app.get('/quality-document-sections', { preHandler: [app.authenticate] }, async () => {
    return DocumentSectionService.list();
  });

  app.post('/quality-document-sections', { preHandler: [app.authenticate] }, async (req, reply) => {
    await requireRecords(req);
    const body = parse(createDocumentSectionSchema, req.body, 'section');
    return idempotentMutation(req, reply, 'POST /quality-document-sections', async (tx) => ({
      statusCode: 201, body: await DocumentSectionService.create(body.label, actorId(req), tx),
    }));
  });

  app.patch('/quality-document-sections/:code', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ManageQuality);
    return DocumentSectionService.update((req.params as { code: string }).code, parse(updateDocumentSectionSchema, req.body, 'section'), actorId(req));
  });

  app.get('/projects/:projectNumber/quality-records', { preHandler: [app.authenticate] }, async (req) => {
    await requireSeesProject(req, projectOf(req));
    return QualityRecordService.list(projectOf(req), parse(listQualityRecordsQuerySchema, req.query ?? {}, 'record filter'));
  });

  app.post('/projects/:projectNumber/quality-records', { preHandler: [app.authenticate] }, async (req, reply) => {
    await requireRecords(req);
    const body = parse(createQualityRecordSchema, req.body, 'quality record');
    return idempotentMutation(req, reply, 'POST /projects/:projectNumber/quality-records', async (tx) => ({
      statusCode: 201, body: await QualityRecordService.create(projectOf(req), body, actorId(req), tx),
    }));
  });

  // Before /quality-records/:id, as a fixed path.
  app.get('/quality-records/waiting', { preHandler: [app.authenticate] }, async (req) => {
    await requireRecordActions(req);
    return QualityRecordService.waitingFor(actorId(req));
  });

  app.get('/quality-records/:id', { preHandler: [app.authenticate] }, async (req) => {
    await requireSeesProject(req, await QualityRecordService.projectOf(idOf(req)));
    return QualityRecordService.getById(idOf(req));
  });

  app.patch('/quality-records/:id', { preHandler: [app.authenticate] }, async (req) => {
    await requireRecords(req);
    return QualityRecordService.update(idOf(req), parse(updateQualityRecordSchema, req.body, 'quality record'), actorId(req));
  });

  app.post('/quality-records/:id/actions', { preHandler: [app.authenticate] }, async (req) => {
    await requireRecordActions(req);
    return QualityRecordService.act(idOf(req), parse(qualityRecordActionSchema, req.body, 'action'), actorId(req));
  });

  app.get('/projects/:projectNumber/data-pack', { preHandler: [app.authenticate] }, async (req) => {
    await requireSeesProject(req, projectOf(req));
    return DataPackService.overview(projectOf(req));
  });

  app.post('/projects/:projectNumber/data-packs', { preHandler: [app.authenticate] }, async (req, reply) => {
    await requirePermission(req, PermissionCode.ManageQuality);
    return idempotentMutation(req, reply, 'POST /projects/:projectNumber/data-packs', async (tx) => ({
      statusCode: 201, body: await DataPackService.generate(projectOf(req), actorId(req), tx),
    }));
  });

  // The data pack index (ADR-053): each project's index, drafted from the built-in default, its printout and signed copy.

  app.get('/projects/:projectNumber/data-pack-index', { preHandler: [app.authenticate] }, async (req) => {
    await requireSeesProject(req, projectOf(req));
    return DataPackIndexService.forProject(projectOf(req));
  });

  app.post('/projects/:projectNumber/data-pack-index', { preHandler: [app.authenticate] }, async (req, reply) => {
    await requirePermission(req, PermissionCode.ManageQuality);
    return idempotentMutation(req, reply, 'POST /projects/:projectNumber/data-pack-index', async (tx) => ({
      statusCode: 201, body: await DataPackIndexService.create(projectOf(req), actorId(req), tx),
    }));
  });

  app.patch('/data-pack-indexes/:id', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ManageQuality);
    return DataPackIndexService.update(idOf(req), parse(indexItemsSchema, req.body, 'index').items, actorId(req));
  });

  app.post('/data-pack-indexes/:id/revisions', { preHandler: [app.authenticate] }, async (req, reply) => {
    await requirePermission(req, PermissionCode.ManageQuality);
    return idempotentMutation(req, reply, 'POST /data-pack-indexes/:id/revisions', async (tx) => ({
      statusCode: 201, body: await DataPackIndexService.revise(idOf(req), actorId(req), tx),
    }));
  });

  app.get('/data-pack-indexes/:id/print', { preHandler: [app.authenticate] }, async (req, reply) => {
    await requireSeesProject(req, await DataPackIndexService.projectOf(idOf(req)));
    const { pdf, fileName } = await DataPackIndexService.print(idOf(req));
    return reply.type('application/pdf').header('x-content-type-options', 'nosniff')
      .header('content-disposition', `attachment; filename="${fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')}"`).send(pdf);
  });

  // ADR-077: signed off in the system by Afrinov Quality alone, which signs the index; the service checks the role.
  app.post('/data-pack-indexes/:id/sign-offs', { preHandler: [app.authenticate] }, async (req, reply) => {
    const { remark } = parse(indexSignOffSchema, req.body ?? {}, 'sign-off');
    return reply.code(201).send(await DataPackIndexService.signOff(idOf(req), actorId(req), remark));
  });

  app.get('/data-pack-indexes/:id/signed-copy', { preHandler: [app.authenticate] }, async (req, reply) => {
    await requireSeesProject(req, await DataPackIndexService.projectOf(idOf(req)));
    const x = await DataPackIndexService.getSigned(idOf(req));
    const name = x.signedFileName ?? `Index Rev ${x.revision}`;
    return reply.type(x.signedContentType ?? 'application/pdf').header('x-content-type-options', 'nosniff')
      .header('content-disposition', `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`)
      .send(Buffer.from(x.signedData!));
  });

  // A COC or inspection report sheet to print, sign and stamp (ADR-054).
  app.get('/quality-records/:id/print', { preHandler: [app.authenticate] }, async (req, reply) => {
    await requireSeesProject(req, await QualityRecordService.projectOf(idOf(req)));
    const { pdf, fileName } = await QualityRecordService.print(idOf(req));
    return reply.type('application/pdf').header('x-content-type-options', 'nosniff')
      .header('content-disposition', `attachment; filename="${fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')}"`).send(pdf);
  });

  // Filing a record under another index item, whatever its status: where it goes in the pack, not what it says.
  app.patch('/quality-records/:id/index-item', { preHandler: [app.authenticate] }, async (req) => {
    await requireRecords(req);
    return QualityRecordService.fileUnder(idOf(req), parse(recordIndexItemSchema, req.body, 'index item').indexItemKey ?? null, actorId(req));
  });

  app.post('/data-packs/:id/approve', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ManageQuality);
    return DataPackService.approve(idOf(req), actorId(req));
  });

  app.get('/data-packs/:id/pdf', { preHandler: [app.authenticate] }, async (req, reply) => {
    await requireSeesProject(req, await DataPackService.projectOf(idOf(req)));
    const pack = await DataPackService.getPdf(idOf(req));
    const name = `${pack.projectNumber} Data Pack v${pack.version}.pdf`;
    return reply
      .type('application/pdf')
      .header('x-content-type-options', 'nosniff')
      .header('content-disposition', `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')}"`)
      .send(Buffer.from(pack.data));
  });

  app.get('/quality-files/:id', { preHandler: [app.authenticate] }, async (req, reply) => {
    await requireSeesProject(req, await QualityRecordService.fileProjectOf(idOf(req)));
    const file = await QualityRecordService.getFile(idOf(req));
    const ascii = file.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    return reply
      .type(file.contentType)
      .header('x-content-type-options', 'nosniff')
      .header('content-disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`)
      .send(Buffer.from(file.data));
  });

  app.delete('/quality-files/:id', { preHandler: [app.authenticate] }, async (req) => {
    await requireRecords(req);
    return QualityRecordService.removeFile(idOf(req), actorId(req));
  });

  app.delete('/quality-plans/:id', { preHandler: [app.authenticate] }, async (req) => {
    await requirePlanDrafting(req);
    return QualityPlanService.discard(idOf(req), actorId(req));
  });
}
