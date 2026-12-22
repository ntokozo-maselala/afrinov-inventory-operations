// Real-HTTP + real-database tests for inviting a client's person to sign chosen steps of a plan (ADR-086): only the
// Quality Engineer or the Workshop Manager invites, to steps of the plan in force with a check in column C; the link
// shows the invite and, accepted, makes a client account (or signs one in) given the project; that person signs only
// the steps of their invites, while one given the project by an Admin signs every column-C step; an invite is sent
// again with a new link, revoked, and expires; and the rollback of migration 117.
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ADMIN_EMAIL, client, clientPerson, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';

const ROLLBACK_117 = resolve(process.cwd(), 'prisma/rollbacks/20260101000117_client_invites.sql');
const MIGRATION_117 = resolve(process.cwd(), 'prisma/migrations/20260101000117_client_invites/migration.sql');
class LookedOnly extends Error {}
const statements = (file: string) => readFileSync(file, 'utf8').split(/;\s*$/m).map((s) => s.trim()).filter((s) => s.replace(/--.*$/gm, '').trim());

type Check = 'H' | 'W' | 'R' | 'V' | 'S' | 'C' | null;
interface Step { id: string; number: string; description: string; verificationDocument: string | null; dataBook: boolean; workshopCheck: Check; qualityCheck: Check; clientCheck: Check; remarks: string | null }
interface Plan { id: string; revision: number; status: string; stages: Array<{ name: string; steps: Step[] }>; invitedSteps?: string[] | null }
interface Invite { id: string; email: string; state: string; steps: Array<{ id: string; number: string }>; invitedBy: { id: string } }
interface ApiErrorBody { error: { code: string; message: string; details?: Record<string, unknown> } }

describe("Inviting a client's person to sign chosen steps (ADR-086)", () => {
  const run = runId();
  const projectNumber = `AFRI-${parseInt(run, 16) + 11}`;
  let server: TestServer;
  let admin: ReturnType<typeof client>;
  let quality: ReturnType<typeof client>;
  let qualityId: string;
  let workshop: ReturnType<typeof client>;
  let workshopEmail: string;
  let storeman: ReturnType<typeof client>;
  let plan: Plan;
  let cSteps: Step[];
  const guest = `it-guest-${run}@client.test`;
  const second = `it-second-${run}@client.test`;
  const third = `it-third-${run}@client.test`;
  const password = `Guest-${run}-pw`;
  const pub = (path: string, body: unknown) => client(server.port)<Record<string, unknown> & ApiErrorBody>('POST', path, body);

  async function user(label: string, roles: string[]) {
    const email = `it-ci-${label}-${run}@example.test`;
    const pw = `It-${run}-ci`;
    const made = await admin<{ id: string }>('POST', '/users', { email, name: `${label} ${run}`, password: pw, roleNames: roles, mustChangePassword: false });
    expect(made.status).toBe(201);
    return { api: client(server.port, await login(server.port, email, pw)), id: made.body.id, email };
  }
  const invite = (who: ReturnType<typeof client>, email: string, stepIds: string[]) =>
    who<{ invite: Invite; token: string } & ApiErrorBody>('POST', `/quality-plans/${plan.id}/client-invites`, { email, stepIds });
  const sign = (who: ReturnType<typeof client>, step: Step) => who<ApiErrorBody>('POST', `/quality-plan-steps/${step.id}/sign-offs`, { party: 'C' });

  beforeAll(async () => {
    server = await startServer();
    admin = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    ({ api: quality, id: qualityId } = await user('quality', ['QUALITY_ENGINEER']));
    ({ api: workshop, email: workshopEmail } = await user('workshop', ['WORKSHOP_MANAGER']));
    ({ api: storeman } = await user('storeman', ['STORE_CONTROLLER']));
    expect((await admin('POST', '/projects', { projectNumber, name: `Cylinder ${run}`, client: 'Northam Platinum', status: 'ACTIVE' })).status).toBe(201);
    const draft = await quality<Plan>('POST', `/projects/${projectNumber}/quality-plans`, { item: 'Hydraulic cylinder', quantity: '1' }, { 'Idempotency-Key': `ci-${run}` });
    expect(draft.status).toBe(201);
    // Four steps with no verification document ask the client to witness them; the rest ask nothing of column C.
    const picked = draft.body.stages.flatMap((s) => s.steps).filter((s) => !s.verificationDocument && s.workshopCheck).slice(0, 4).map((s) => s.id);
    const stages = draft.body.stages.map((s) => ({
      name: s.name,
      steps: s.steps.map(({ id, description, verificationDocument, dataBook, workshopCheck, qualityCheck, remarks }) =>
        ({ description, verificationDocument, dataBook, workshopCheck, qualityCheck, clientCheck: picked.includes(id) ? 'W' : null, remarks })),
    }));
    expect((await quality('PATCH', `/quality-plans/${draft.body.id}`, { stages })).status).toBe(200);
    plan = draft.body;
  });

  afterAll(async () => {
    await prisma.qualityPlan.deleteMany({ where: { projectNumber } });
    await server?.close();
  });

  it('is sent only by the Quality Engineer or the Workshop Manager, for steps of the plan in force with a column-C check', async () => {
    const draftSteps = (await quality<Plan>('GET', `/quality-plans/${plan.id}`)).body.stages.flatMap((s) => s.steps);
    const early = await invite(quality, guest, [draftSteps.find((s) => s.clientCheck)!.id]);
    expect(early.status).toBe(409);
    expect(early.body.error.message).toContain('draft');
    const approved = await workshop<Plan>('POST', `/quality-plans/${plan.id}/approve`);
    expect(approved.status).toBe(200);
    plan = approved.body;
    const steps = plan.stages.flatMap((s) => s.steps);
    cSteps = steps.filter((s) => s.clientCheck);
    expect(cSteps).toHaveLength(4);

    expect((await invite(storeman, guest, [cSteps[0]!.id])).status).toBe(403);
    expect((await invite(admin, guest, [cSteps[0]!.id])).status).toBe(403);
    expect((await invite(quality, guest, [])).status).toBe(400);
    expect((await invite(quality, 'not an address', [cSteps[0]!.id])).status).toBe(400);
    const noC = await invite(quality, guest, [steps.find((s) => !s.clientCheck)!.id]);
    expect(noC.status).toBe(400);
    expect(noC.body.error.message).toContain('no check for the client in column C');
    const staff = await invite(quality, workshopEmail, [cSteps[0]!.id]);
    expect(staff.status).toBe(409);
    expect(staff.body.error.message).toContain('Afrinov account');

    const made = await invite(quality, `  ${guest.toUpperCase()} `, [cSteps[1]!.id, cSteps[0]!.id]);
    expect(made.status).toBe(201);
    expect(made.body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(made.body.invite).toMatchObject({ email: guest, state: 'WAITING', invitedBy: { id: qualityId } });
    expect(made.body.invite.steps.map((s) => s.id)).toEqual([cSteps[0]!.id, cSteps[1]!.id]);
    guestToken = made.body.token;
    guestInvite = made.body.invite.id;
    const again = await invite(workshop, guest, [cSteps[2]!.id]);
    expect(again.status).toBe(409);
    expect(again.body.error.details).toMatchObject({ inviteId: guestInvite });
    // Only the hash is kept.
    const row = await prisma.qualityPlanClientInvite.findUniqueOrThrow({ where: { id: guestInvite } });
    expect(row.tokenHash).not.toBe(guestToken);
    expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    const listed = await workshop<Array<Invite & { token?: string }>>('GET', `/quality-plans/${plan.id}/client-invites`);
    expect(listed.status).toBe(200);
    expect(listed.body.map((i) => i.email)).toEqual([guest]);
    expect(listed.body[0]!.token).toBeUndefined();
    expect((await storeman('GET', `/quality-plans/${plan.id}/client-invites`)).status).toBe(403);
    // Seeing the plan isn't enough: the addresses are listed only to those who send invites.
    expect((await admin('GET', `/quality-plans/${plan.id}`)).status).toBe(200);
    expect((await admin('GET', `/quality-plans/${plan.id}/client-invites`)).status).toBe(403);
  });

  let guestToken: string;
  let guestInvite: string;
  let guestApi: ReturnType<typeof client>;

  it('shows what the link invites to, without a sign-in, and makes the account on accepting', async () => {
    expect((await pub('/client-invites/preview', { token: 'x'.repeat(43) })).status).toBe(404);
    const preview = await pub('/client-invites/preview', { token: guestToken });
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({ email: guest, state: 'WAITING', account: 'NEW', projectNumber, revision: 0, superseded: false, client: 'Northam Platinum' });
    expect((preview.body.steps as Array<{ number: string }>).map((s) => s.number)).toEqual([cSteps[0]!.number, cSteps[1]!.number]);

    expect((await pub('/client-invites/accept', { token: guestToken, password })).status).toBe(400);
    expect((await pub('/client-invites/accept', { token: guestToken, name: 'Thandi Nkosi', password: 'short' })).status).toBe(400);
    const accepted = await pub('/client-invites/accept', { token: guestToken, name: ' Thandi Nkosi ', password });
    expect(accepted.status).toBe(200);
    expect(accepted.body.user).toMatchObject({ email: guest, name: 'Thandi Nkosi', roles: ['CLIENT'] });
    guestApi = client(server.port, accepted.body.token as string);
    expect((await pub('/client-invites/accept', { token: guestToken, name: 'Again', password })).status).toBe(409);
    expect((await pub('/client-invites/preview', { token: guestToken })).body).toMatchObject({ state: 'ACCEPTED', account: 'EXISTING' });
    // A client account with the project, and nothing else.
    const account = await prisma.user.findUniqueOrThrow({ where: { email: guest }, include: { roles: { include: { role: true } }, clientProjects: true } });
    expect(account.roles.map((r) => r.role.name)).toEqual(['CLIENT']);
    expect(account.clientProjects.map((c) => c.projectNumber)).toEqual([projectNumber]);
    expect(account.mustChangePassword).toBe(false);
    expect(await login(server.port, guest, password)).toBeTruthy();
    const logged = await prisma.auditLogEntry.findFirst({ where: { entityId: plan.id, action: 'ACCEPT_CLIENT_INVITE' } });
    expect(logged?.actorId).toBe(account.id);
  });

  it('lets the invited person sign only the steps of their invites, all or none', async () => {
    for (const s of cSteps) expect((await workshop('POST', `/quality-plan-steps/${s.id}/sign-offs`, { party: 'A' })).status).toBe(201);
    const seen = await guestApi<Plan>('GET', `/quality-plans/${plan.id}`);
    expect(seen.body.invitedSteps?.sort()).toEqual([cSteps[0]!.id, cSteps[1]!.id].sort());
    expect((await guestApi<{ approved: Plan }>('GET', `/projects/${projectNumber}/quality-plans`)).body.approved.invitedSteps).toHaveLength(2);
    expect((await quality<Plan>('GET', `/quality-plans/${plan.id}`)).body.invitedSteps).toBeUndefined();
    const outside = await sign(guestApi, cSteps[2]!);
    expect(outside.status).toBe(403);
    expect(outside.body.error.message).toContain(`Step ${cSteps[2]!.number} isn't one you were invited to sign`);
    const many = await guestApi<ApiErrorBody>('POST', `/quality-plans/${plan.id}/sign-offs`, { party: 'C', stepIds: [cSteps[1]!.id, cSteps[2]!.id] });
    expect(many.status).toBe(403);
    expect(await prisma.qualityPlanSignOff.count({ where: { party: 'C', step: { planId: plan.id } } })).toBe(0);
    expect((await sign(guestApi, cSteps[0]!)).status).toBe(201);
    // The invite list stays closed to a client.
    expect((await guestApi('GET', `/quality-plans/${plan.id}/client-invites`)).status).toBe(403);
  });

  it('adds steps by a further invite, accepted with the account already made', async () => {
    const more = await invite(workshop, guest, [cSteps[2]!.id]);
    expect(more.status).toBe(201);
    expect((await pub('/client-invites/preview', { token: more.body.token })).body).toMatchObject({ account: 'EXISTING' });
    const wrong = await pub('/client-invites/accept', { token: more.body.token, password: 'Not-the-password-1' });
    expect(wrong.status).toBe(401);
    expect((await prisma.qualityPlanClientInvite.findUniqueOrThrow({ where: { id: more.body.invite.id } })).acceptedAt).toBeNull();
    const ok = await pub('/client-invites/accept', { token: more.body.token, password });
    expect(ok.status).toBe(200);
    expect((await sign(guestApi, cSteps[2]!)).status).toBe(201);
  });

  it("leaves a person given the project by an Admin, with no invite, signing every column-C step", async () => {
    const given = await clientPerson(server.port, admin, `${run}-given`, [projectNumber]);
    expect((await given.api<Plan>('GET', `/quality-plans/${plan.id}`)).body.invitedSteps).toBeNull();
    expect((await sign(given.api, cSteps[3]!)).status).toBe(201);
  });

  it('sends an invite again with a new link, revokes it, and lets one expire', async () => {
    const first = await invite(quality, second, [cSteps[3]!.id]);
    expect(first.status).toBe(201);
    const resent = await workshop<{ invite: Invite; token: string }>('POST', `/client-invites/${first.body.invite.id}/resend`);
    expect(resent.status).toBe(200);
    expect(resent.body.token).not.toBe(first.body.token);
    expect((await pub('/client-invites/preview', { token: first.body.token })).status).toBe(404);
    expect((await pub('/client-invites/preview', { token: resent.body.token })).body).toMatchObject({ state: 'WAITING' });
    expect((await storeman('POST', `/client-invites/${first.body.invite.id}/revoke`)).status).toBe(403);
    const revoked = await quality<Invite>('POST', `/client-invites/${first.body.invite.id}/revoke`);
    expect(revoked.body.state).toBe('REVOKED');
    expect((await quality('POST', `/client-invites/${first.body.invite.id}/revoke`)).status).toBe(409);
    expect((await quality('POST', `/client-invites/${first.body.invite.id}/resend`)).status).toBe(409);
    const refused = await pub('/client-invites/accept', { token: resent.body.token, name: 'Late', password });
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toContain('withdrawn');
    expect(await prisma.user.count({ where: { email: second } })).toBe(0);

    const lapsing = await invite(quality, third, [cSteps[3]!.id]);
    await prisma.qualityPlanClientInvite.update({ where: { id: lapsing.body.invite.id }, data: { sentAt: new Date(Date.now() - 9 * 86_400_000), expiresAt: new Date(Date.now() - 86_400_000) } });
    expect((await pub('/client-invites/preview', { token: lapsing.body.token })).body).toMatchObject({ state: 'EXPIRED' });
    const late = await pub('/client-invites/accept', { token: lapsing.body.token, name: 'Late', password });
    expect(late.status).toBe(409);
    expect(late.body.error.message).toContain('expired');
    const fresh = await quality<{ token: string; invite: Invite }>('POST', `/client-invites/${lapsing.body.invite.id}/resend`);
    expect(fresh.body.invite.state).toBe('WAITING');
  });

  it("revoking an accepted invite takes its steps from that person, keeping what they signed", async () => {
    // The first invite named steps 0 and 1; 0 is signed. Revoked, 1 is no longer theirs, and nothing else opens.
    expect((await quality('POST', `/client-invites/${guestInvite}/revoke`)).status).toBe(200);
    expect((await sign(guestApi, cSteps[1]!)).status).toBe(403);
    expect((await guestApi<Plan>('GET', `/quality-plans/${plan.id}`)).body.invitedSteps).toEqual([cSteps[2]!.id]);
    expect(await prisma.qualityPlanSignOff.count({ where: { party: 'C', stepId: cSteps[0]!.id } })).toBe(1);
  });

  it('refuses an invite once the plan is revised, and keeps the earlier revision from giving steps on the new one', async () => {
    const pending = await invite(quality, `it-fourth-${run}@client.test`, [cSteps[1]!.id]);
    const rev = await quality<Plan>('POST', `/quality-plans/${plan.id}/revisions`, { note: 'Seal kit changed' }, { 'Idempotency-Key': `ci-rev-${run}` });
    expect(rev.status).toBe(201);
    const rev1 = await workshop<Plan>('POST', `/quality-plans/${rev.body.id}/approve`);
    expect(rev1.status).toBe(200);
    expect((await pub('/client-invites/preview', { token: pending.body.token })).body).toMatchObject({ superseded: true });
    const refused = await pub('/client-invites/accept', { token: pending.body.token, name: 'Late', password });
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toContain('revised');
    const onRev1 = await guestApi<Plan>('GET', `/quality-plans/${rev1.body.id}`);
    expect(onRev1.body.invitedSteps).toEqual([]);
    // A step the person was invited to on Rev 0, its A carried over to Rev 1 and C not signed: not theirs on Rev 1.
    const sameStep = rev1.body.stages.flatMap((st) => st.steps).find((st) => st.number === cSteps[1]!.number)!;
    expect((await sign(guestApi, sameStep)).status).toBe(403);
  });

  it('rolls migration 117 back and forward again, inside a transaction it then undoes', async () => {
    const tables = async (db: Pick<typeof prisma, '$queryRaw'>) => Number((await db.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM pg_tables WHERE tablename IN ('quality_plan_client_invites', 'quality_plan_client_invite_steps')`)[0]!.n);
    const attempt = prisma.$transaction(async (tx) => {
      for (const s of statements(ROLLBACK_117)) await tx.$executeRawUnsafe(s);
      expect(await tables(tx)).toBe(0);
      for (const s of statements(ROLLBACK_117)) await tx.$executeRawUnsafe(s);
      for (const s of statements(MIGRATION_117)) await tx.$executeRawUnsafe(s);
      expect(await tables(tx)).toBe(2);
      throw new LookedOnly();
    }, { timeout: 30_000 });
    await expect(attempt).rejects.toBeInstanceOf(LookedOnly);
    expect(await tables(prisma)).toBe(2);
  });
});
