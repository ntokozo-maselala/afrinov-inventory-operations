// The Data to check list (ADR-048), for whoever holds manage:data_exceptions:
// the store controller and Admin.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requirePermission } from '../../shared/authorization.js';
import { PermissionCode } from '../../shared/permissions.js';
import { pageLimit } from '../../shared/paging.js';
import { Errors } from '../../shared/errors.js';
import { DATA_EXCEPTION_KINDS } from '../migration/data-exceptions.js';
import { DATA_EXCEPTION_CLOSINGS, DATA_EXCEPTION_STATUSES, DataExceptionService } from './data-exception.service.js';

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

export async function dataExceptionRoutes(app: FastifyInstance): Promise<void> {
  app.get('/data-exceptions', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ManageDataExceptions);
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
    return DataExceptionService.list({ status, kind, limit: pageLimit(limit, 1000) });
  });

  app.get('/data-exceptions/summary', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ManageDataExceptions);
    return DataExceptionService.summary();
  });

  app.patch('/data-exceptions/:id', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ManageDataExceptions);
    const parsed = resolveDataExceptionSchema.safeParse(req.body);
    if (!parsed.success) throw Errors.validation('Say CONFIRMED (the default was right) or FIXED (it has been put right), with a note of at most 500 characters', { fieldErrors: parsed.error.flatten().fieldErrors });
    const { id } = req.params as { id: string };
    const actorId = (req as unknown as { user: { id: string } }).user.id;
    return DataExceptionService.resolve(id, parsed.data, actorId);
  });
}
