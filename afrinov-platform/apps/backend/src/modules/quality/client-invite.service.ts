// Invites to a client's person to sign chosen steps of the plan in force in
// column C (ADR-086). The Quality Engineer or the Workshop Manager picks the
// steps (each with a check in column C) and the address; the system makes a link,
// which they copy into their own email: the platform sends no mail. Only the
// token's SHA-256 is kept. The person opening the link sees the project, the plan
// and the steps; accepting it creates their client account (or, with one
// already, signs them in with it) and gives it the project. They then sign only
// the steps of their invites on the plan in force (`invitedStepsOf`).
import { Prisma, QualityPlanStatus } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { Errors } from '../../shared/errors.js';
import { AuthService } from '../identity/identity.service.js';
import type { SignInContext } from '../identity/sign-in-log.js';
import { qcpNumber } from './qcp-template.js';
import { stepNumber } from './quality-steps.js';
import { lockPlan, refuseUnlessInForce, rolesOf } from './quality-plan.service.js';
import { CLIENT_INVITE_ROLES, INVITE_DAYS, hashInviteToken, inviteState, newInviteToken } from './client-invites.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const expiryFrom = (sent: Date) => new Date(sent.getTime() + INVITE_DAYS * DAY_MS);

const INVITE_SELECT = {
  id: true, planId: true, email: true, createdAt: true, sentAt: true, expiresAt: true, acceptedAt: true, revokedAt: true,
  invitedBy: { select: { id: true, name: true } },
  acceptedBy: { select: { id: true, name: true } },
  revokedBy: { select: { id: true, name: true } },
  steps: { select: { step: { select: { id: true, stageNo: true, position: true, description: true, clientCheck: true } } } },
} satisfies Prisma.QualityPlanClientInviteSelect;

type InviteRow = Prisma.QualityPlanClientInviteGetPayload<{ select: typeof INVITE_SELECT }>;

const stepsOf = (i: InviteRow) => i.steps.map((s) => s.step)
  .sort((a, b) => a.stageNo - b.stageNo || a.position - b.position)
  .map((s) => ({ id: s.id, number: stepNumber(s), description: s.description, clientCheck: s.clientCheck }));

/** An invite as the plan's page lists it. Never its token. */
function shape(i: InviteRow) {
  return {
    id: i.id, planId: i.planId, email: i.email, state: inviteState(i),
    createdAt: i.createdAt.toISOString(), sentAt: i.sentAt.toISOString(), expiresAt: i.expiresAt.toISOString(),
    acceptedAt: i.acceptedAt?.toISOString() ?? null, revokedAt: i.revokedAt?.toISOString() ?? null,
    invitedBy: i.invitedBy, acceptedBy: i.acceptedBy, revokedBy: i.revokedBy, steps: stepsOf(i),
  };
}

async function refuseUnlessInviter(actorId: string, tx: Prisma.TransactionClient | typeof prisma) {
  const roles = await rolesOf(actorId, tx);
  if (!CLIENT_INVITE_ROLES.some((r) => roles.includes(r))) throw Errors.forbidden('A client is invited by the Quality Engineer or the Workshop Manager.');
}

/** Holds the invite's row after its plan's project's, as every change of a plan does. */
async function lockInvite(id: string, tx: Prisma.TransactionClient) {
  const found = await tx.qualityPlanClientInvite.findUnique({ where: { id }, select: { planId: true } });
  if (!found) throw Errors.notFound('Invite');
  const { plan, project } = await lockPlan(found.planId, tx);
  const invite = await tx.qualityPlanClientInvite.findUniqueOrThrow({ where: { id }, select: INVITE_SELECT });
  return { invite, plan, project };
}

/** The address of an Afrinov account, or of a client account no longer active, is never invited. */
async function refuseUnusableAddress(email: string, tx: Prisma.TransactionClient) {
  const user = await tx.user.findUnique({ where: { email }, select: { active: true, roles: { select: { role: { select: { name: true } } } } } });
  if (!user) return;
  const roles = user.roles.map((r) => r.role.name);
  if (!(roles.length === 1 && roles[0] === 'CLIENT')) throw Errors.invalidState(`${email} belongs to an Afrinov account: a client's invite goes to the client's own address.`);
  if (!user.active) throw Errors.invalidState(`${email}'s client account is switched off: ask an Admin to switch it on first.`);
}

export const ClientInviteService = {
  /**
   * Invites a client's person to sign the chosen steps of the plan in force (ADR-086). Each step must be on the plan
   * and have a check in column C. One waiting invite per address per plan: send that one again, or revoke it.
   * @returns the invite and the token for its link, shown once.
   * @throws {ApiError} FORBIDDEN without the role; VALIDATION_ERROR for no steps, a step not on the plan or with no
   * column-C check; INVALID_STATE unless the plan in force of an open project, or for an Afrinov address; CONFLICT
   * when an invite to the address is waiting.
   */
  async create(planId: string, input: { email: string; stepIds: string[] }, actorId: string) {
    const email = input.email.trim().toLowerCase();
    return prisma.$transaction(async (tx) => {
      await refuseUnlessInviter(actorId, tx);
      const { plan, project } = await lockPlan(planId, tx);
      refuseUnlessInForce(plan, project);
      const wanted = new Set(input.stepIds);
      if (wanted.size === 0) throw Errors.validation('Choose the steps the client is to sign');
      const steps = plan.steps.filter((s) => wanted.has(s.id));
      if (steps.length !== wanted.size) throw Errors.validation(`A step chosen is not on Rev ${plan.revision}`);
      const unasked = steps.filter((s) => !s.clientCheck);
      if (unasked.length > 0) throw Errors.validation(`Step ${unasked.map(stepNumber).join(', ')} has no check for the client in column C: add one in a revision first.`);
      await refuseUnusableAddress(email, tx);
      const waiting = await tx.qualityPlanClientInvite.findFirst({ where: { planId, email, acceptedAt: null, revokedAt: null }, select: { id: true } });
      if (waiting) throw Errors.conflict(`An invite to ${email} is waiting on Rev ${plan.revision}: send it again or revoke it.`, { inviteId: waiting.id });
      const { token, hash } = newInviteToken();
      const sentAt = new Date();
      const created = await tx.qualityPlanClientInvite.create({
        data: { planId, email, tokenHash: hash, invitedById: actorId, sentAt, expiresAt: expiryFrom(sentAt), steps: { create: steps.map((s) => ({ stepId: s.id })) } },
        select: INVITE_SELECT,
      });
      await tx.auditLogEntry.create({ data: { actorId, action: 'INVITE_CLIENT', entityType: 'QualityPlan', entityId: planId, after: { inviteId: created.id, email, revision: plan.revision, steps: steps.map(stepNumber) } } });
      return { invite: shape(created), token };
    });
  },

  /**
   * The invites on a plan, newest first: for those who send them only, the Quality Engineer or the Workshop Manager.
   * The addresses are the client's people's, so seeing the plan is not enough.
   * @throws {ApiError} FORBIDDEN without the role.
   */
  async list(planId: string, actorId: string) {
    await refuseUnlessInviter(actorId, prisma);
    const rows = await prisma.qualityPlanClientInvite.findMany({ where: { planId }, select: INVITE_SELECT, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] });
    return rows.map(shape);
  },

  /** The plan an invite is on, and its project, for deciding who may see it. */
  async planOf(inviteId: string) {
    const i = await prisma.qualityPlanClientInvite.findUnique({ where: { id: inviteId }, select: { planId: true, plan: { select: { projectNumber: true } } } });
    if (!i) throw Errors.notFound('Invite');
    return { planId: i.planId, projectNumber: i.plan.projectNumber };
  },

  /**
   * Sends a waiting or expired invite again: a new link, the old one stops working, and 7 days from now.
   * @throws {ApiError} FORBIDDEN without the role; INVALID_STATE once accepted or revoked, or the plan no longer in force.
   */
  async resend(inviteId: string, actorId: string) {
    return prisma.$transaction(async (tx) => {
      await refuseUnlessInviter(actorId, tx);
      const { invite, plan, project } = await lockInvite(inviteId, tx);
      refuseUnlessInForce(plan, project);
      const state = inviteState(invite);
      if (state === 'ACCEPTED' || state === 'REVOKED') throw Errors.invalidState(`The invite to ${invite.email} is ${state === 'ACCEPTED' ? 'accepted' : 'revoked'}: send a new one for more steps.`);
      const { token, hash } = newInviteToken();
      const sentAt = new Date();
      const updated = await tx.qualityPlanClientInvite.update({ where: { id: inviteId }, data: { tokenHash: hash, sentAt, expiresAt: expiryFrom(sentAt), invitedById: actorId }, select: INVITE_SELECT });
      await tx.auditLogEntry.create({ data: { actorId, action: 'RESEND_CLIENT_INVITE', entityType: 'QualityPlan', entityId: invite.planId, after: { inviteId, email: invite.email } } });
      return { invite: shape(updated), token };
    });
  },

  /**
   * Revokes an invite: a waiting link stops working; an accepted one stops its steps being signed by that person.
   * Signatures given stay, and so does the account and its project.
   * @throws {ApiError} FORBIDDEN without the role; INVALID_STATE when already revoked.
   */
  async revoke(inviteId: string, actorId: string) {
    return prisma.$transaction(async (tx) => {
      await refuseUnlessInviter(actorId, tx);
      const { invite } = await lockInvite(inviteId, tx);
      if (invite.revokedAt) throw Errors.invalidState(`The invite to ${invite.email} is already revoked.`);
      const updated = await tx.qualityPlanClientInvite.update({ where: { id: inviteId }, data: { revokedAt: new Date(), revokedById: actorId }, select: INVITE_SELECT });
      await tx.auditLogEntry.create({ data: { actorId, action: 'REVOKE_CLIENT_INVITE', entityType: 'QualityPlan', entityId: invite.planId, before: { state: inviteState(invite) }, after: { inviteId, email: invite.email } } });
      return shape(updated);
    });
  },

  /**
   * What the link shows before it is accepted (no sign-in): the project, the plan, the steps, who sent it, and
   * whether the address already has an account. A token not known is NOT_FOUND, whatever it was.
   */
  async preview(token: string) {
    const invite = await prisma.qualityPlanClientInvite.findUnique({
      where: { tokenHash: hashInviteToken(token) },
      select: { ...INVITE_SELECT, plan: { select: { revision: true, status: true, projectNumber: true, project: { select: { name: true, client: true } } } } },
    });
    if (!invite) throw Errors.notFound('Invite');
    const state = inviteState(invite);
    const account = await prisma.user.findUnique({ where: { email: invite.email }, select: { id: true } });
    return {
      email: invite.email, state,
      superseded: invite.plan.status !== QualityPlanStatus.APPROVED,
      projectNumber: invite.plan.projectNumber, projectName: invite.plan.project.name, client: invite.plan.project.client,
      planNumber: qcpNumber(invite.plan.projectNumber), revision: invite.plan.revision,
      invitedBy: invite.invitedBy.name, expiresAt: invite.expiresAt.toISOString(),
      account: account ? 'EXISTING' as const : 'NEW' as const,
      steps: stepsOf(invite),
    };
  },

  /**
   * Accepts an invite (no sign-in): with no account for the address, creates one with the client role alone, the name
   * and password given; with a client account already, signs in with its password. Either way gives the account the
   * project and marks the invite accepted. Returns the account to sign in as.
   * @throws {ApiError} NOT_FOUND for a token not known; INVALID_STATE once expired, accepted, revoked, or the plan no
   * longer in force or the project closed; UNAUTHENTICATED for a wrong password; VALIDATION_ERROR with no name for a
   * new account.
   */
  async accept(token: string, input: { name?: string | null; password: string }, from: SignInContext & { onLogError?: (err: Error) => void } = {}) {
    const found = await prisma.qualityPlanClientInvite.findUnique({ where: { tokenHash: hashInviteToken(token) }, select: { id: true, email: true } });
    if (!found) throw Errors.notFound('Invite');
    // A client account already: its password first, counted as a sign-in is (outside the transaction, so a wrong try is kept).
    const existing = await prisma.user.findUnique({ where: { email: found.email }, select: { id: true } });
    if (existing) await AuthService.login(found.email, input.password, from);
    const name = input.name?.trim() ?? '';
    if (!existing && !name) throw Errors.validation('Give your name, as it is to show beside your sign-offs.');
    const hash = existing ? null : await AuthService.hashPassword(input.password);

    const userId = await prisma.$transaction(async (tx) => {
      const { invite, plan, project } = await lockInvite(found.id, tx);
      const state = inviteState(invite);
      if (state !== 'WAITING') {
        throw Errors.invalidState(state === 'EXPIRED' ? 'This invite has expired: ask Afrinov to send it again.'
          : state === 'ACCEPTED' ? 'This invite is already accepted: sign in instead.' : 'This invite was withdrawn by Afrinov.');
      }
      if (plan.status !== QualityPlanStatus.APPROVED) throw Errors.invalidState(`The plan has been revised since this invite: ask Afrinov for a new one.`);
      refuseUnlessInForce(plan, project);
      await refuseUnusableAddress(invite.email, tx);
      let id = (await tx.user.findUnique({ where: { email: invite.email }, select: { id: true } }))?.id;
      if (id && !existing) throw Errors.conflict('An account was made for this address a moment ago: sign in with it, then open the link again.');
      if (!id) {
        const role = await tx.role.findUniqueOrThrow({ where: { name: 'CLIENT' }, select: { id: true } });
        const user = await tx.user.create({
          data: { email: invite.email, name: name.slice(0, 200), passwordHash: hash!, mustChangePassword: false, passwordChangedAt: new Date(), roles: { create: [{ roleId: role.id }] } },
          select: { id: true },
        });
        id = user.id;
        await tx.auditLogEntry.create({ data: { actorId: id, action: 'CREATE', entityType: 'User', entityId: id, after: { email: invite.email, name, roles: ['CLIENT'], by: 'CLIENT_INVITE', inviteId: invite.id } } });
      }
      await tx.clientProjectAccess.upsert({
        where: { userId_projectNumber: { userId: id, projectNumber: plan.projectNumber } },
        create: { userId: id, projectNumber: plan.projectNumber, grantedById: invite.invitedBy.id },
        update: {},
      });
      await tx.qualityPlanClientInvite.update({ where: { id: invite.id }, data: { acceptedAt: new Date(), acceptedById: id } });
      await tx.auditLogEntry.create({ data: { actorId: id, action: 'ACCEPT_CLIENT_INVITE', entityType: 'QualityPlan', entityId: plan.id, after: { inviteId: invite.id, email: invite.email, steps: stepsOf(invite).map((s) => s.number) } } });
      return id;
    });
    const user = await AuthService.sessionUser(userId);
    if (!user) throw Errors.unauthenticated();
    return user;
  },
};
