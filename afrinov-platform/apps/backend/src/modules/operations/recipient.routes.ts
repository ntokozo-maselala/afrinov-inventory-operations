import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { RecipientService, RECIPIENT_TYPES, type RecipientViewer } from './recipient.service.js';
import { PermissionCode } from '../../shared/permissions.js';
import { requirePermission, userHasPermission } from '../../shared/authorization.js';
import { PIN_PATTERN } from './recipient-pin.js';
import { selfIssuedSlips } from './self-issue.js';

const recipientTypeEnum = z.enum(RECIPIENT_TYPES as ['WORKER', 'MACHINE', 'SITE', 'CONTRACTOR']);

export const listRecipientsQuerySchema = z.object({
  q: z.string().max(120).optional(),
  type: recipientTypeEnum.optional(),
  active: z.enum(['true', 'false']).optional(),
});

export const createRecipientSchema = z.object({
  name: z.string().trim().min(1).max(120),
  type: recipientTypeEnum,
  notes: z.string().max(1000).optional(),
  /** The person's user account (system audit F5). */
  userId: z.uuid().optional(),
  /** A worker's or contractor's trade, from Labour rates (ADR-060). */
  labourRateId: z.uuid().nullable().optional(),
});

export const updateRecipientSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  type: recipientTypeEnum.optional(),
  notes: z.string().max(1000).nullable().optional(),
  active: z.boolean().optional(),
  userId: z.uuid().nullable().optional(),
  labourRateId: z.uuid().nullable().optional(),
  /** Deactivate someone who still has tools out: refused with 409 without it (F20-1). */
  confirmToolsOut: z.boolean().optional(),
  /** Make a person a machine or site, taking away their PIN, trade and account: refused with 409 without it (F20-2). */
  confirmDropPerson: z.boolean().optional(),
});

export const setTradeSchema = z.object({ labourRateId: z.uuid().nullable() });

export const setPinSchema = z.object({
  pin: z.string().regex(PIN_PATTERN),
});

export const resetPinSchema = z.object({
  reason: z.string().trim().min(1).max(500),
});

/** What this reader may see of each recipient's PIN (F20-5). */
async function viewerOf(req: Parameters<typeof userHasPermission>[0]): Promise<RecipientViewer> {
  // One after another, so the first fills the request's permission cache for the rest.
  const store = await userHasPermission(req, PermissionCode.ManageRecipients);
  const counter = store || (await userHasPermission(req, PermissionCode.IssueInventory)) || (await userHasPermission(req, PermissionCode.CheckOutTool));
  return { store, counter };
}

function actorId(req: unknown): string {
  return (req as { user: { id: string } }).user.id;
}

export async function recipientRoutes(app: FastifyInstance): Promise<void> {
  // Slips someone issued or lent to themselves in the last 30 days (system
  // audit F5), for the Dashboard: for those who read Activity.
  app.get('/reports/self-issued', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ViewAuditLog);
    return selfIssuedSlips();
  });

  // Any signed-in user can read the list: it fills the "Issued To" dropdown.
  app.get('/recipients', { preHandler: [app.authenticate] }, async (req, reply) => {
    const parsed = listRecipientsQuerySchema.safeParse(req.query ?? {});
    if (!parsed.success) {
      return reply.code(400).send({
        error: { code: 'VALIDATION_ERROR', message: 'Invalid recipient filter', details: parsed.error.flatten() },
      });
    }
    const { q, type, active } = parsed.data;
    return RecipientService.list({ q, type, active: active === undefined ? undefined : active === 'true' }, await viewerOf(req));
  });

  app.get('/recipients/:id', { preHandler: [app.authenticate] }, async (req) => {
    return RecipientService.getById((req.params as { id: string }).id, await viewerOf(req));
  });

  app.post('/recipients', { preHandler: [app.authenticate] }, async (req, reply) => {
    await requirePermission(req, PermissionCode.ManageRecipients);
    const parsed = createRecipientSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: { code: 'VALIDATION_ERROR', message: 'Invalid recipient payload', details: parsed.error.flatten() },
      });
    }
    const created = await RecipientService.create(parsed.data, actorId(req));
    return reply.code(201).send(created);
  });

  app.patch('/recipients/:id', { preHandler: [app.authenticate] }, async (req, reply) => {
    await requirePermission(req, PermissionCode.ManageRecipients);
    const parsed = updateRecipientSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: { code: 'VALIDATION_ERROR', message: 'Invalid recipient payload', details: parsed.error.flatten() },
      });
    }
    return RecipientService.update({ id: (req.params as { id: string }).id, ...parsed.data }, actorId(req));
  });

  // A worker's trade (ADR-060): the store keeps the list, the Workshop Manager
  // the labour rates, so either may set it.
  app.put('/recipients/:id/trade', { preHandler: [app.authenticate] }, async (req, reply) => {
    if (!(await userHasPermission(req, PermissionCode.ManageRecipients))) await requirePermission(req, PermissionCode.ManageLabourRates);
    const parsed = setTradeSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: { code: 'VALIDATION_ERROR', message: 'Choose a trade, or none', details: parsed.error.flatten() },
      });
    }
    const id = (req.params as { id: string }).id;
    await RecipientService.update({ id, labourRateId: parsed.data.labourRateId }, actorId(req));
    // As this reader may see it: the Workshop Manager doesn't see PIN details (F20-5).
    return RecipientService.getById(id, await viewerOf(req));
  });

  // Counter PINs (ADR-034). A store controller starts each of these; the PIN
  // itself is typed by the person it belongs to.
  app.put('/recipients/:id/pin', { preHandler: [app.authenticate] }, async (req, reply) => {
    await requirePermission(req, PermissionCode.ManageRecipients);
    const parsed = setPinSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: { code: 'VALIDATION_ERROR', message: 'A PIN is 4 to 6 digits', details: parsed.error.flatten() },
      });
    }
    return RecipientService.setPin((req.params as { id: string }).id, parsed.data.pin, actorId(req));
  });

  app.post('/recipients/:id/pin/reset', { preHandler: [app.authenticate] }, async (req, reply) => {
    await requirePermission(req, PermissionCode.ManageRecipients);
    const parsed = resetPinSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: { code: 'VALIDATION_ERROR', message: 'Say why the PIN is reset', details: parsed.error.flatten() },
      });
    }
    return RecipientService.resetPin((req.params as { id: string }).id, parsed.data.reason, actorId(req));
  });

  app.post('/recipients/:id/pin/unlock', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ManageRecipients);
    return RecipientService.unlockPin((req.params as { id: string }).id, actorId(req));
  });
}
