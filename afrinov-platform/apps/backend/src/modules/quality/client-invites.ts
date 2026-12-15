// Invites to a client's person to sign chosen steps of a plan (ADR-086): the
// token in the link and the one rule of which steps such a person signs. Kept
// apart from the invite service so the plan's signing reads it without a cycle.
import { createHash, randomBytes } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { prisma } from '../../shared/db.js';

/** How long a link lasts once sent. */
export const INVITE_DAYS = 7;

/** Who invites a client, sends an invite again or revokes it: the Quality Engineer or the Workshop Manager. */
export const CLIENT_INVITE_ROLES = ['QUALITY_ENGINEER', 'WORKSHOP_MANAGER'] as const;

/** A new link's token (256 bits, URL-safe) and the hash kept of it. The token itself is never stored. */
export function newInviteToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashInviteToken(token) };
}

export const hashInviteToken = (token: string) => createHash('sha256').update(token, 'utf8').digest('hex');

export type InviteState = 'WAITING' | 'EXPIRED' | 'ACCEPTED' | 'REVOKED';

/** Where an invite stands: revoked or accepted for good, else waiting until it expires. */
export function inviteState(i: { acceptedAt: Date | null; revokedAt: Date | null; expiresAt: Date }, now = new Date()): InviteState {
  if (i.revokedAt) return 'REVOKED';
  if (i.acceptedAt) return 'ACCEPTED';
  return i.expiresAt <= now ? 'EXPIRED' : 'WAITING';
}

/**
 * The steps of the plan a client's person may sign in column C (ADR-086): null when they came by no invite on the
 * project (given it by an Admin, ADR-061), so every column-C step is theirs; otherwise the steps of their accepted
 * invites on this plan that are not revoked. An invite on an earlier revision gives nothing on the plan in force,
 * and a revoked one takes its steps away without opening the rest.
 */
export async function invitedStepsOf(
  db: Prisma.TransactionClient | typeof prisma, userId: string, projectNumber: string, planId: string,
): Promise<Set<string> | null> {
  const invites = await db.qualityPlanClientInvite.findMany({
    where: { acceptedById: userId, plan: { projectNumber } },
    select: { planId: true, revokedAt: true, steps: { select: { stepId: true } } },
  });
  if (invites.length === 0) return null;
  return new Set(invites.filter((i) => i.planId === planId && !i.revokedAt).flatMap((i) => i.steps.map((s) => s.stepId)));
}
