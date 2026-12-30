import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { UserService } from './identity.service.js';
import { PermissionCode } from '../../shared/permissions.js';
import { requirePermission } from '../../shared/authorization.js';
import { newPasswordSchema } from './auth.routes.js';
import { listSignIns, SIGN_IN_OUTCOMES } from './sign-in-log.js';
import { Errors } from '../../shared/errors.js';

const ROLE_NAMES = ['ADMIN', 'STORE_CONTROLLER', 'PROCUREMENT', 'APPROVER', 'TECHNICIAN', 'VIEWER', 'PROCUREMENT_MANAGER', 'DIRECTOR', 'CEO', 'WORKSHOP_MANAGER', 'SALES', 'QUALITY_ENGINEER', 'TIMEKEEPER', 'HR', 'SUPERVISOR', 'CLIENT'] as const;
// A telephone, printed beside the person's name on the plans they sign (ADR-061).
const phoneSchema = z.string().trim().max(30).nullable().optional();
// For a client's person: the projects whose quality plans they see and sign (ADR-061).
const clientProjectsSchema = z.array(z.string().trim().min(1).max(50)).max(200).optional();

export const createUserSchema = z.object({
  email: z.email(),
  name: z.string().min(1),
  password: newPasswordSchema,
  roleNames: z.array(z.enum(ROLE_NAMES)).min(1),
  // A starting password unless false: chosen again by the person at first sign-in (ADR-036).
  mustChangePassword: z.boolean().optional(),
  phone: phoneSchema,
  clientProjects: clientProjectsSchema,
});

export const updateUserSchema = z.object({
  name: z.string().min(1).optional(),
  active: z.boolean().optional(),
  roleNames: z.array(z.enum(ROLE_NAMES)).min(1).optional(),
  phone: phoneSchema,
  clientProjects: clientProjectsSchema,
});

/** Filters for the sign-in log (system audit F3). Dates are days (YYYY-MM-DD) in South Africa; `to` takes in the whole day. */
export const signInQuerySchema = z.object({
  userId: z.uuid().optional(),
  outcome: z.enum(SIGN_IN_OUTCOMES).optional(),
  email: z.string().trim().max(320).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

export const temporaryPasswordSchema = z.object({ temporaryPassword: newPasswordSchema });

/** forRecipient: the accounts a recipient may be linked to (F20-7), for a new one ('new') or this one's. */
export const lookupQuerySchema = z.object({ forRecipient: z.union([z.literal('new'), z.uuid()]).optional() });

function actorId(req: unknown): string {
  return (req as { user: { id: string } }).user.id;
}

export async function userRoutes(app: FastifyInstance): Promise<void> {
  app.get('/users', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ManageUsers);
    return UserService.list();
  });

  app.get('/users/lookup', { preHandler: [app.authenticate] }, async (req) => {
    // Read-only id/name list of active users, used by the issue form
    // (recipient selection) and the transaction drawer (actor
    // reassignment). Requires the dedicated read permission — not the
    // write permission it previously (mis)used (K10).
    await requirePermission(req, PermissionCode.ViewUsers);
    const parsed = lookupQuerySchema.safeParse(req.query ?? {});
    if (!parsed.success) throw Errors.validation('Invalid lookup filter', parsed.error.flatten());
    return UserService.listForLookup(parsed.data.forRecipient);
  });

  // The sign-in log, newest first, for Admins (system audit F3).
  app.get('/sign-ins', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ManageUsers);
    const parsed = signInQuerySchema.safeParse(req.query);
    if (!parsed.success) throw Errors.validation('Invalid sign-in filter', parsed.error.flatten());
    const { from, to, ...rest } = parsed.data;
    const dayAfter = (d: string) => new Date(new Date(`${d}T00:00:00+02:00`).getTime() + 86_400_000);
    return listSignIns({ ...rest, from: from ? new Date(`${from}T00:00:00+02:00`) : undefined, to: to ? dayAfter(to) : undefined });
  });

  app.get('/users/:id', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ManageUsers);
    const id = (req.params as { id: string }).id;
    return UserService.getById(id);
  });

  app.post('/users', { preHandler: [app.authenticate] }, async (req, reply) => {
    await requirePermission(req, PermissionCode.ManageUsers);
    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: { code: 'VALIDATION_ERROR', message: 'Invalid user payload', details: parsed.error.flatten() },
      });
    }
    const created = await UserService.create(parsed.data, actorId(req));
    return reply.code(201).send(created);
  });

  app.patch('/users/:id', { preHandler: [app.authenticate] }, async (req, reply) => {
    await requirePermission(req, PermissionCode.ManageUsers);
    const id = (req.params as { id: string }).id;
    const parsed = updateUserSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: { code: 'VALIDATION_ERROR', message: 'Invalid user payload', details: parsed.error.flatten() },
      });
    }
    const updated = await UserService.update({ id, ...parsed.data }, actorId(req));
    return updated;
  });

  // ADR-036: an Admin gives someone a temporary password, to be changed at their next sign-in.
  app.post('/users/:id/password', { preHandler: [app.authenticate] }, async (req, reply) => {
    await requirePermission(req, PermissionCode.ManageUsers);
    const id = (req.params as { id: string }).id;
    const parsed = temporaryPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: { code: 'VALIDATION_ERROR', message: 'A temporary password needs at least 8 characters', details: parsed.error.flatten() },
      });
    }
    return UserService.setTemporaryPassword(id, parsed.data.temporaryPassword, actorId(req));
  });
}
