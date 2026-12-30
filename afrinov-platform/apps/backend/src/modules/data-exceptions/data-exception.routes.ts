// The Data to check list (ADR-048), for whoever holds manage:data_exceptions:
// the store controller and Admin. Whoever sets unit costs (edit:unit_cost, the
// buyer) reads and closes the price kinds alone (F22-2): the prices are theirs
// to settle, and the store controller can't set one.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requirePermission, userHasPermission } from '../../shared/authorization.js';
import { PermissionCode } from '../../shared/permissions.js';
import { pageLimit } from '../../shared/paging.js';
import { Errors } from '../../shared/errors.js';
import { DATA_EXCEPTION_KINDS, PRICE_KINDS } from '../migration/data-exceptions.js';
import { DATA_EXCEPTION_CLOSINGS, DATA_EXCEPTION_STATUSES, DataExceptionService, type DataExceptionScope } from './data-exception.service.js';

export const listDataExceptionsQuerySchema = z.object({
  status: z.enum(DATA_EXCEPTION_STATUSES).optional(),
  /** One of the kinds the import keeps (a dry-run problem code). */
  kind: z.string().optional(),
  limit: z.string().optional(),
});

export const resolveDataExceptionSchema = z.object({
  /** CONFIRMED: the default was right. FIXED: it has been put right. */
  status: z.enum(DATA_EXCEPTION_CLOSINGS),
  note: z.string().trim().max(500).optional(),
});

/** Every kind for manage:data_exceptions; the price kinds for edit:unit_cost; else refused as before. */
async function scopeOf(req: FastifyRequest): Promise<DataExceptionScope> {
  if (await userHasPermission(req, PermissionCode.EditUnitCost) && !(await userHasPermission(req, PermissionCode.ManageDataExceptions))) return PRICE_KINDS;
  await requirePermission(req, PermissionCode.ManageDataExceptions);
  return null;
}

export async function dataExceptionRoutes(app: FastifyInstance): Promise<void> {
  app.get('/data-exceptions', { preHandler: [app.authenticate] }, async (req) => {
    const scope = await scopeOf(req);
    const parsed = listDataExceptionsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      // Names the parameter that failed: a repeated ?kind or ?limit is not a status problem.
      const fieldErrors = parsed.error.flatten().fieldErrors;
      const message = fieldErrors.status
        ? `status must be one of ${DATA_EXCEPTION_STATUSES.join(', ')}`
        : `${Object.keys(fieldErrors).join(', ') || 'The query'} must be given once, as text`;
      throw Errors.validation(message, { fieldErrors });
    }
    const { status, kind, limit } = parsed.data;
    // Checked against the list, so an unknown kind is a 400, not an empty page that looks like nothing to do.
    if (kind && !DATA_EXCEPTION_KINDS.has(kind as never)) throw Errors.validation(`kind must be one of ${[...DATA_EXCEPTION_KINDS].join(', ')}`, { kind });
    return DataExceptionService.list({ status, kind, limit: pageLimit(limit, 1000) }, scope);
  });

  app.get('/data-exceptions/summary', { preHandler: [app.authenticate] }, async (req) => {
    return DataExceptionService.summary(await scopeOf(req));
  });

  app.patch('/data-exceptions/:id', { preHandler: [app.authenticate] }, async (req) => {
    const scope = await scopeOf(req);
    const parsed = resolveDataExceptionSchema.safeParse(req.body);
    if (!parsed.success) {
      // Says what was wrong: a long note is not a wrong closing (F22-10).
      const fieldErrors = parsed.error.flatten().fieldErrors;
      const message = fieldErrors.note && !fieldErrors.status
        ? 'A note is at most 500 characters'
        : 'Say CONFIRMED (the default was right) or FIXED (it has been put right), with a note of at most 500 characters';
      throw Errors.validation(message, { fieldErrors });
    }
    const { id } = req.params as { id: string };
    const actorId = (req as unknown as { user: { id: string } }).user.id;
    return DataExceptionService.resolve(id, parsed.data, actorId, scope);
  });
}
