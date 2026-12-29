// Real-HTTP + real-database tests for the stand-ins in Quality (ADR-094;
// Role Access and Permissions, Phase 5): the Workshop Manager raises Quality's
// records "for Quality", and whoever raised or prepared one doesn't approve it,
// so the Director releases or approves it; the Director stands in for the
// Quality Engineer and the Workshop Manager, marked as standing in, signs one
// column of a step, and never column C; and migration 126 rolls back.
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';
import { RolePermissions } from '../src/shared/permissions.js';

class LookedOnly extends Error {}
const statements = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8').split(/;\s*$/m).map((s) => s.trim()).filter((s) => s.replace(/--.*$/gm, '').trim());

interface Rec { id: string; kind: string; number: string; status: string; fields: Record<string, unknown> }
interface Step { id: string; number: string }
interface Plan { id: string; approvedStandingIn: boolean; stages: Array<{ steps: Step[] }> }
interface ApiErrorBody { error: { code: string; message: string } }
type Api = ReturnType<typeof client>;

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

describe('Stand-ins in Quality over real HTTP (ADR-094)', () => {
  const run = runId();
  const projectNumber = `AFRI-${parseInt(run, 16) + 94}`;
  let server: TestServer;
  let admin: Api;
  let quality: Api;
  let quality2: Api;
  let workshop: Api;
  let director: Api;
  let customer: Api;
  let plan: Plan;
  const step = (n: string) => plan.stages.flatMap((s) => s.steps).find((s) => s.number === n)!;
  const record = (api: Api, body: Record<string, unknown>) => api<Rec & ApiErrorBody>('POST', `/projects/${projectNumber}/quality-records`, body);
  const act = (api: Api, id: string, body: Record<string, unknown>) => api<Rec & ApiErrorBody>('POST', `/quality-records/${id}/actions`, body);
  const sign = (api: Api, stepId: string, party: string) => api<ApiErrorBody>('POST', `/quality-plan-steps/${stepId}/sign-offs`, { party });

  async function user(label: string, roles: string[], extra: Record<string, unknown> = {}) {
    const email = `it-dq-${label}-${run}@example.test`;
    const password = `It-${run}-dq`;
    const made = await admin<{ id: string }>('POST', '/users', { email, name: `${label} ${run}`, password, roleNames: roles, mustChangePassword: false, ...extra });
    expect(made.status).toBe(201);
    return { api: client(server.port, await login(server.port, email, password)), id: made.body.id };
  }

  beforeAll(async () => {
    server = await startServer();
    admin = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    ({ api: quality } = await user('quality', ['QUALITY_ENGINEER']));
    ({ api: quality2 } = await user('quality2', ['QUALITY_ENGINEER']));
    ({ api: workshop } = await user('workshop', ['WORKSHOP_MANAGER']));
    ({ api: director } = await user('director', ['DIRECTOR']));
    expect((await admin('POST', '/projects', { projectNumber, name: `Manifold ${run}`, client: 'Northam Platinum', status: 'ACTIVE' })).status).toBe(201);
    ({ api: customer } = await user('client', ['CLIENT'], { phone: '011 555 0194', clientProjects: [projectNumber] }));
  });

  afterAll(async () => {
    await prisma.qualityRecord.updateMany({ where: { projectNumber }, data: { inspectionRequestId: null } });
    await prisma.qualityRecord.deleteMany({ where: { projectNumber } });
    await prisma.qualityPlan.deleteMany({ where: { projectNumber } });
    await server?.close();
  });

  it('lets the Director draft a plan, and marks their approval as standing in for the Workshop Manager', async () => {
    const made = await director<Plan>('POST', `/projects/${projectNumber}/quality-plans`, { item: 'Hot Air Distribution Outlet Manifold', quantity: '90', clientOrderNumber: '4500606170', drawingNumber: 'AFRI-05CB-032-D002' });
    expect(made.status).toBe(201);
    expect((await director('PATCH', `/quality-plans/${made.body.id}`, { stages: [
      { name: 'Workshop Fabrication', steps: [
        { description: 'Fit Up Inspection', workshopCheck: 'H', qualityCheck: 'H' },
        { description: 'Weld Visual', workshopCheck: 'S', qualityCheck: 'V', clientCheck: 'W' },
      ] },
    ] })).status).toBe(200);
    const approved = await director<Plan>('POST', `/quality-plans/${made.body.id}/approve`);
    expect(approved.status).toBe(200);
    expect(approved.body.approvedStandingIn).toBe(true);
    plan = approved.body;
    const entry = await prisma.auditLogEntry.findFirst({ where: { entityType: 'QualityPlan', entityId: plan.id, action: 'APPROVE' }, select: { after: true } });
    expect(entry?.after).toMatchObject({ standingIn: true });
  });

  it('lets the Director sign one column of a step, standing in, never a second, and never column C', async () => {
    const s = step('1.2');
    expect((await sign(director, s.id, 'A')).status).toBe(201);
    const refused = await sign(director, s.id, 'B');
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toBe('You signed step 1.2 in column A: column B is signed by someone else.');
    expect((await sign(quality, s.id, 'B')).status).toBe(201);
    const c = await sign(director, s.id, 'C');
    expect(c.status).toBe(403);
    expect(c.body.error.message).toBe("Column C is signed by the client's person.");
    expect((await sign(customer, s.id, 'C')).status).toBe(201);
    const signs = await prisma.auditLogEntry.findMany({ where: { entityType: 'QualityPlan', entityId: plan.id, action: 'SIGN' }, select: { after: true }, orderBy: { createdAt: 'asc' } });
    expect(signs.map((e) => e.after)).toEqual([
      { step: '1.2', party: 'A', standingIn: true },
      { step: '1.2', party: 'B' },
      { step: '1.2', party: 'C' },
    ]);
  });

  it('lets the Workshop Manager issue a COC for Quality', async () => {
    const coc = await record(workshop, { kind: 'COC', stepId: step('1.1').id });
    expect(coc.status).toBe(201);
    expect(coc.body.fields.raisedAs).toBe('WORKSHOP_MANAGER');
  });

  it('sends a concession the Workshop Manager raised to the Director for release', async () => {
    const cr = await record(workshop, { kind: 'CONCESSION', fields: { changes: ['DESIGN'], deviation: 'Hole distance from top changed from 8 mm to 7 mm', reason: 'To align the manifold and nozzles' } });
    expect(cr.status).toBe(201);
    expect(cr.body.fields.raisedAs).toBe('WORKSHOP_MANAGER');
    // An edit never changes the role it was raised in.
    const edited = await workshop<Rec>('PATCH', `/quality-records/${cr.body.id}`, { fields: { raisedAs: 'QUALITY_ENGINEER' } });
    expect(edited.status).toBe(200);
    expect(edited.body.fields.raisedAs).toBe('WORKSHOP_MANAGER');
    expect((await act(quality, cr.body.id, { action: 'APPROVE', data: { as: 'QUALITY' } })).status).toBe(200);
    expect((await act(quality2, cr.body.id, { action: 'APPROVE', data: { as: 'ENGINEERING' } })).status).toBe(200);
    expect((await act(workshop, cr.body.id, { action: 'APPROVE', data: { as: 'REQUESTER' } })).status).toBe(200);
    // On the Director's list, not the Workshop Manager's.
    const waiting = async (api: Api) => (await api<Array<{ number: string; waitingFor: string }>>('GET', '/quality-records/waiting')).body.find((w) => w.number === cr.body.number);
    expect(await waiting(workshop)).toBeUndefined();
    expect((await waiting(director))?.waitingFor).toBe('Approval by the Workshop Manager (release)');
    const own = await act(workshop, cr.body.id, { action: 'APPROVE', data: { as: 'RELEASE' } });
    expect(own.status).toBe(403);
    expect(own.body.error.message).toContain('You raised it');
    const released = await act(director, cr.body.id, { action: 'APPROVE', data: { as: 'RELEASE' } });
    expect(released.status).toBe(200);
    expect(released.body.status).toBe('APPROVED');
    // Recorded as standing in for the Workshop Manager; the Quality Engineer's own row isn't.
    const decisions = await prisma.auditLogEntry.findMany({ where: { entityType: 'QualityRecord', entityId: cr.body.id, action: 'APPROVE' }, orderBy: { createdAt: 'asc' }, select: { after: true } });
    expect(decisions.map((d) => d.after)).toEqual([
      expect.not.objectContaining({ standingIn: true }), expect.not.objectContaining({ standingIn: true }), expect.not.objectContaining({ standingIn: true }),
      expect.objectContaining({ as: 'RELEASE', standingIn: true }),
    ]);
  });

  it('has an inspection report the Workshop Manager prepared reviewed by a Quality Engineer and approved by the Director', async () => {
    const request = (await record(workshop, { kind: 'INSPECTION_REQUEST', stepId: step('1.1').id, fields: {
      items: [{ itemNo: 'AFRI-05CB-032-1C-000', description: 'Secondary Manifold' }], inspectionTypes: ['DIMENSIONAL'], proposedDate: inDays(3),
    } })).body;
    const report = await record(workshop, { kind: 'INSPECTION_REPORT', inspectionRequestId: request.id, fields: { variant: 'INTERNAL', parts: [{ features: [{ feature: 'Overall length', nominal: '1038', tolerance: '±2' }] }] } });
    expect(report.status).toBe(201);
    expect(report.body.fields.raisedAs).toBe('WORKSHOP_MANAGER');
    const parts = [{ features: [{ feature: 'Overall length', nominal: '1038', tolerance: '±2', measured: '1038.5' }] }];
    expect((await act(workshop, report.body.id, { action: 'MEASURE', data: { parts } })).status).toBe(200);
    const submitted = await act(workshop, report.body.id, { action: 'SUBMIT', data: { parts } });
    expect(submitted.status).toBe(200);
    expect(submitted.body.fields.preparedAs).toBe('WORKSHOP_MANAGER');
    // Not reviewed by its preparer, and not approved before a review.
    expect((await act(workshop, report.body.id, { action: 'REVIEW' })).status).toBe(403);
    expect((await act(quality, report.body.id, { action: 'REVIEW' })).status).toBe(200);
    const own = await act(workshop, report.body.id, { action: 'APPROVE' });
    expect(own.status).toBe(403);
    expect(own.body.error.message).toContain(`You prepared ${report.body.number}`);
    const waiting = (await director<Array<{ number: string; waitingFor: string }>>('GET', '/quality-records/waiting')).body.find((w) => w.number === report.body.number);
    expect(waiting?.waitingFor).toBe('Approval by the Director, as the Workshop Manager prepared it');
    const approved = await act(director, report.body.id, { action: 'APPROVE' });
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe('CLOSED');
    // The signature and its record say the Director stood in.
    expect(approved.body.fields).toMatchObject({ signatures: { APPROVED: { standingIn: true } } });
    const entry = await prisma.auditLogEntry.findFirst({ where: { entityType: 'QualityRecord', entityId: report.body.id, action: 'APPROVE' }, select: { after: true } });
    expect(entry?.after).toMatchObject({ standingIn: true });
  });

  it('keeps a report the Director prepared from their own review and approval', async () => {
    const request = (await record(quality, { kind: 'INSPECTION_REQUEST', stepId: step('1.1').id, fields: {
      items: [{ itemNo: 'AFRI-05CB-032-1C-001', description: 'Primary Manifold' }], inspectionTypes: ['DIMENSIONAL'], proposedDate: inDays(3),
    } })).body;
    const report = (await record(director, { kind: 'INSPECTION_REPORT', inspectionRequestId: request.id, fields: { variant: 'INTERNAL', parts: [{ features: [{ feature: 'Overall length', nominal: '1038', tolerance: '±2' }] }] } })).body;
    expect(report.fields.raisedAs).toBe('DIRECTOR');
    const parts = [{ features: [{ feature: 'Overall length', nominal: '1038', tolerance: '±2', measured: '1037.5' }] }];
    expect((await act(director, report.id, { action: 'SUBMIT', data: { parts } })).status).toBe(200);
    expect((await act(director, report.id, { action: 'REVIEW' })).status).toBe(403);
    const reviewed = await act(quality2, report.id, { action: 'REVIEW' });
    expect(reviewed.status).toBe(200);
    // A Quality Engineer reviews in their own role.
    expect(reviewed.body.fields).not.toMatchObject({ signatures: { REVIEWED: { standingIn: true } } });
    expect((await act(director, report.id, { action: 'APPROVE' })).status).toBe(403);
    expect((await act(workshop, report.id, { action: 'APPROVE' })).status).toBe(200);
  });

  it('refuses Quality\'s records to someone in no Quality role', async () => {
    const res = await record(admin, { kind: 'COC', stepId: step('1.1').id });
    expect(res.status).toBe(403);
    expect(res.body.error.message).toBe('A Certificate of Conformance is issued by the Quality Engineer, or the Workshop Manager for Quality.');
  });

  it('migration 126 rolls back and goes on again, and matches the role map', async () => {
    await expect(prisma.$transaction(async (tx) => {
      const held = async () => (await tx.rolePermission.findMany({
        where: { role: { name: 'DIRECTOR' } }, select: { permission: { select: { code: true } } },
      })).map((r) => r.permission.code).sort();
      // ADR-094: a data pack index signed off by the Director standing in keeps their role.
      const check = async () => (await tx.$queryRawUnsafe<Array<{ def: string }>>(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'data_pack_index_sign_offs_role_check'`))[0]!.def;
      const column = async () => (await tx.$queryRawUnsafe<unknown[]>(`SELECT 1 FROM information_schema.columns WHERE table_name = 'quality_plans' AND column_name = 'approved_standing_in'`)).length;
      expect(await held()).toEqual([...RolePermissions.DIRECTOR!].sort());
      // Quality takes the Director too: DIRECTOR named for both parties.
      expect((await check()).match(/'DIRECTOR'/g)).toHaveLength(2);
      for (let twice = 0; twice < 2; twice++) for (const s of statements('prisma/rollbacks/20260101000126_director_in_quality.sql')) await tx.$executeRawUnsafe(s);
      expect(await held()).toEqual([...RolePermissions.DIRECTOR!].filter((c) => c !== 'manage:quality' && c !== 'contribute:quality').sort());
      expect(await column()).toBe(0);
      expect((await check()).match(/'DIRECTOR'/g)).toHaveLength(1);
      for (let twice = 0; twice < 2; twice++) for (const s of statements('prisma/migrations/20260101000126_director_in_quality/migration.sql')) await tx.$executeRawUnsafe(s);
      expect(await held()).toEqual([...RolePermissions.DIRECTOR!].sort());
      expect(await column()).toBe(1);
      // Put back, the column is filled from the audit log: the Director's approval is still marked.
      const marked = await tx.$queryRawUnsafe<Array<{ s: boolean }>>(`SELECT "approved_standing_in" AS s FROM "quality_plans" WHERE "id" = $1`, plan.id);
      expect(marked).toEqual([{ s: true }]);
      throw new LookedOnly();
    }, { timeout: 30_000 })).rejects.toBeInstanceOf(LookedOnly);
  });
});
