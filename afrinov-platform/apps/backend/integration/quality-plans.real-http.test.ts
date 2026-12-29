// Real-HTTP + real-database tests for a project's Quality Control Plan
// (ADR-049, Quality Control Roadmap phases 1 and 2): the Quality Engineer
// drafts it from the template and edits stage 3 for the item; the Workshop
// Manager, or the Director standing in, approves it or sends it back (ADR-055);
// a change is a revision that supersedes it; the plan in force printed for
// signing on paper and its signed copy uploaded (ADR-056), which a project's
// completion waits for; who may see and change plans; and the rollbacks of
// migrations 77, 85, 86 and 116 (a plan signed by hand, ADR-085: see
// quality-plans-by-hand.real-http.test.ts).
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, startServer, type TestServer, clientPerson, fileEvidence, signWholePlan } from './helpers.js';
import { pdfText } from '../src/test-support/pdf-text.js';

const ROLLBACK = resolve(process.cwd(), 'prisma/rollbacks/20260101000077_quality_plans.sql');
// Rollbacks run newest first: signed copies (86), records (80) and packs (81, 82) hang on the plans.
const ROLLBACK_87 = resolve(process.cwd(), 'prisma/rollbacks/20260101000087_quality_integrity.sql');
const MIGRATION_87 = resolve(process.cwd(), 'prisma/migrations/20260101000087_quality_integrity/migration.sql');
const MIGRATION_83 = resolve(process.cwd(), 'prisma/migrations/20260101000083_inspection_report_kind/migration.sql');
const ROLLBACK_92 = resolve(process.cwd(), 'prisma/rollbacks/20260101000092_quality_sign_offs.sql');
const MIGRATION_92 = resolve(process.cwd(), 'prisma/migrations/20260101000092_quality_sign_offs/migration.sql');
const ROLLBACK_86 = resolve(process.cwd(), 'prisma/rollbacks/20260101000086_quality_plan_signed_copy.sql');
const MIGRATION_86 = resolve(process.cwd(), 'prisma/migrations/20260101000086_quality_plan_signed_copy/migration.sql');
const ROLLBACK_80 = resolve(process.cwd(), 'prisma/rollbacks/20260101000080_quality_records.sql');
const ROLLBACK_81 = resolve(process.cwd(), 'prisma/rollbacks/20260101000081_data_packs.sql');
const ROLLBACK_82 = resolve(process.cwd(), 'prisma/rollbacks/20260101000082_data_pack_index.sql');
const ROLLBACK_99 = resolve(process.cwd(), 'prisma/rollbacks/20260101000099_index_sign_offs.sql');
const MIGRATION_99 = resolve(process.cwd(), 'prisma/migrations/20260101000099_index_sign_offs/migration.sql');
const MIGRATION_82 = resolve(process.cwd(), 'prisma/migrations/20260101000082_data_pack_index/migration.sql');
const MIGRATION_81 = resolve(process.cwd(), 'prisma/migrations/20260101000081_data_packs/migration.sql');
const MIGRATION_80 = resolve(process.cwd(), 'prisma/migrations/20260101000080_quality_records/migration.sql');
const MIGRATION = resolve(process.cwd(), 'prisma/migrations/20260101000077_quality_plans/migration.sql');
const ROLLBACK_98 = resolve(process.cwd(), 'prisma/rollbacks/20260101000098_sign_off_remarks.sql');
const MIGRATION_98 = resolve(process.cwd(), 'prisma/migrations/20260101000098_sign_off_remarks/migration.sql');
const ROLLBACK_112 = resolve(process.cwd(), 'prisma/rollbacks/20260101000112_step_send_backs.sql');
const MIGRATION_112 = resolve(process.cwd(), 'prisma/migrations/20260101000112_step_send_backs/migration.sql');
const ROLLBACK_114 = resolve(process.cwd(), 'prisma/rollbacks/20260101000114_send_backs_no_truncate.sql');
const MIGRATION_114 = resolve(process.cwd(), 'prisma/migrations/20260101000114_send_backs_no_truncate/migration.sql');
const ROLLBACK_117 = resolve(process.cwd(), 'prisma/rollbacks/20260101000117_client_invites.sql');
const MIGRATION_117 = resolve(process.cwd(), 'prisma/migrations/20260101000117_client_invites/migration.sql');
const ROLLBACK_118 = resolve(process.cwd(), 'prisma/rollbacks/20260101000118_hand_copies_append_only.sql');
const MIGRATION_118 = resolve(process.cwd(), 'prisma/migrations/20260101000118_hand_copies_append_only/migration.sql');
const ROLLBACK_116 = resolve(process.cwd(), 'prisma/rollbacks/20260101000116_plan_signed_by_hand.sql');
const MIGRATION_116 = resolve(process.cwd(), 'prisma/migrations/20260101000116_plan_signed_by_hand/migration.sql');
const ROLLBACK_85 = resolve(process.cwd(), 'prisma/rollbacks/20260101000085_quality_plan_send_back.sql');
const MIGRATION_85 = resolve(process.cwd(), 'prisma/migrations/20260101000085_quality_plan_send_back/migration.sql');
class LookedOnly extends Error {}
/** A script's statements, one by one: Postgres runs one per prepared statement. */
const statements = (file: string) => readFileSync(file, 'utf8').split(/;\s*$/m).map((s) => s.trim()).filter((s) => s.replace(/--.*$/gm, '').trim());

type Check = 'H' | 'W' | 'R' | 'V' | 'S' | 'C' | null;
interface Step {
  id: string; number: string; description: string; verificationDocument: string | null; dataBook: boolean;
  workshopCheck: Check; qualityCheck: Check; clientCheck: Check; remarks: string | null;
  signOffs: Partial<Record<'A' | 'B' | 'C', { by: { id: string; name: string }; initials: string; at: string; remark: string | null }>>;
}
interface Stage { stageNo: number; name: string; steps: Step[] }
interface Plan {
  id: string; number: string; projectNumber: string; revision: number; status: string;
  clientOrderNumber: string | null; item: string; quantity: string | null; drawingNumber: string | null; drawingRevision: string | null;
  revisionNote: string | null; approvedBy: { id: string; name: string } | null; approvedAt: string | null;
  sentBack: { note: string; by: { id: string; name: string } | null; at: string; changedSince: boolean } | null;
  progress: { cleared: number; required: number };
  stages: Stage[];
}
interface ProjectPlans {
  number: string; approved: Plan | null; draft: Plan | null;
  revisions: Array<{ id: string; revision: number; status: string; revisionNote: string | null }>;
}
interface ApiErrorBody { error: { code: string; message: string } }

/** A plan's stages as the PATCH body takes them. */
const asInput = (stages: Stage[]) => stages.map((s) => ({
  name: s.name,
  steps: s.steps.map(({ description, verificationDocument, dataBook, workshopCheck, qualityCheck, clientCheck, remarks }) =>
    ({ description, verificationDocument, dataBook, workshopCheck, qualityCheck, clientCheck, remarks })),
}));

describe('Quality Control Plans over real HTTP', () => {
  const run = runId();
  const projectNumber = `AFRI-${parseInt(run, 16)}`;
  const closedProject = `AFRI-${parseInt(run, 16) + 1}`;
  const bigProject = `AFRI-${parseInt(run, 16) + 2}`;
  let server: TestServer;
  let admin: ReturnType<typeof client>;
  let adminToken: string;
  let quality: ReturnType<typeof client>;
  let qualityId: string;
  let qualityToken: string;
  let managerToken: string;
  let workshop: ReturnType<typeof client>;
  let workshopId: string;
  let director: ReturnType<typeof client>;
  let directorId: string;
  let manager: ReturnType<typeof client>;
  let storeman: ReturnType<typeof client>;

  async function user(label: string, roles: string[]): Promise<{ api: ReturnType<typeof client>; id: string; token: string }> {
    const email = `it-qcp-${label}-${run}@example.test`;
    const password = `It-${run}-qcp`;
    const made = await admin<{ id: string }>('POST', '/users', { email, name: `${label} ${run}`, password, roleNames: roles, mustChangePassword: false });
    expect(made.status).toBe(201);
    const token = await login(server.port, email, password);
    return { api: client(server.port, token), id: made.body.id, token };
  }
  const get = (token: string, path: string) => fetch(`http://127.0.0.1:${server.port}/api/v1${path}`, { headers: { authorization: `Bearer ${token}` } });
  /** A PDF served (200), read to its end. */
  // The status and the file's first bytes, so a failure shows a 403 or 500 as it came.
  const printed = async (token: string, path: string) => {
    const res = await get(token, path);
    const body = Buffer.from(await res.arrayBuffer());
    return `${res.status} ${body.subarray(0, 5).toString('latin1')}`;
  };

  beforeAll(async () => {
    server = await startServer();
    adminToken = await login(server.port, ADMIN_EMAIL, requireAdminPassword());
    admin = client(server.port, adminToken);
    ({ api: quality, id: qualityId, token: qualityToken } = await user('quality', ['QUALITY_ENGINEER']));
    ({ api: workshop, id: workshopId } = await user('workshop', ['WORKSHOP_MANAGER']));
    ({ api: director, id: directorId } = await user('director', ['DIRECTOR']));
    const pm = await user('manager', ['VIEWER']);
    manager = pm.api;
    managerToken = pm.token;
    ({ api: storeman } = await user('storeman', ['STORE_CONTROLLER']));
    expect((await admin('POST', '/projects', { projectNumber, name: `Hot air manifold ${run}`, client: 'Northam Platinum', status: 'ACTIVE' })).status).toBe(201);
    // Named before ADR-093, without the Project Manager role: what being named gives, apart from any role.
    await prisma.project.update({ where: { projectNumber }, data: { managerId: pm.id } });
    expect((await admin('POST', '/projects', { projectNumber: closedProject, name: `Closed job ${run}`, status: 'ACTIVE' })).status).toBe(201);
    expect((await admin('PATCH', `/projects/${closedProject}`, { status: 'CANCELLED' })).status).toBe(200);
  });

  afterAll(async () => {
    await prisma.qualityPlan.deleteMany({ where: { projectNumber: { in: [projectNumber, closedProject, bigProject] } } });
    await server?.close();
  });

  let rev0: Plan;

  it('drafts Rev 0 from the template, numbered for the job, and replays a retry', async () => {
    const key = `qcp-${run}`;
    const body = { item: 'Hot Air Distribution Outlet Manifold', quantity: '90', clientOrderNumber: '4500606170', drawingNumber: 'AFRI-05CB-032-D002', drawingRevision: '0' };
    const res = await quality<Plan>('POST', `/projects/${projectNumber}/quality-plans`, body, { 'Idempotency-Key': key });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      number: `AFRI-02A-${projectNumber.slice(5)}-06-05-02`, revision: 0, status: 'DRAFT', item: body.item, quantity: '90', approvedAt: null,
    });
    expect(res.body.stages.map((s) => s.name)).toEqual(['Document Review', 'Material Control', 'Workshop Fabrication']);
    expect(res.body.stages.map((s) => s.steps.length)).toEqual([5, 4, 19]);
    expect(res.body.stages[1]!.steps[2]).toMatchObject({
      number: '2.3', description: 'Traceability', verificationDocument: 'Material Certificates', dataBook: true, workshopCheck: 'S', qualityCheck: 'H',
    });
    expect(res.body.stages[2]!.steps.map((s) => s.description).slice(-2)).toEqual(['Data Pack', 'Release to Client']);
    rev0 = res.body;

    const again = await quality<Plan>('POST', `/projects/${projectNumber}/quality-plans`, body, { 'Idempotency-Key': key });
    expect(again.status).toBe(201);
    expect(again.headers.get('idempotency-replayed')).toBe('true');
    expect(again.body.id).toBe(rev0.id);
  });

  it('refuses a second plan for the project, a closed project and a plan with no item', async () => {
    const twice = await quality<ApiErrorBody>('POST', `/projects/${projectNumber}/quality-plans`, { item: 'Another' });
    expect(twice.status).toBe(409);
    expect(twice.body.error.message).toContain('already has a quality plan');
    const closed = await quality<ApiErrorBody>('POST', `/projects/${closedProject}/quality-plans`, { item: 'Spares' });
    expect(closed.status).toBe(409);
    expect(closed.body.error.code).toBe('INVALID_STATE');
    expect((await quality('POST', `/projects/${closedProject}/quality-plans`, { item: '   ' })).status).toBe(400);
    expect((await quality('POST', '/projects/AFRI-NOPE-1/quality-plans', { item: 'x' })).status).toBe(404);
  });

  it('lets the Workshop Manager draft as the Quality Engineer did, and the Director (ADR-094), not the storeman; management and the project manager see it', async () => {
    // Past the permission check: the project has its plan already (ADR-055).
    expect((await workshop('POST', `/projects/${projectNumber}/quality-plans`, { item: 'x' })).status).toBe(409);
    expect((await director('POST', `/projects/${projectNumber}/quality-plans`, { item: 'x' })).status).toBe(409);
    expect((await storeman('POST', `/projects/${projectNumber}/quality-plans`, { item: 'x' })).status).toBe(403);
    expect((await workshop('GET', `/projects/${projectNumber}/quality-plans`)).status).toBe(200);
    expect((await manager<ProjectPlans>('GET', `/projects/${projectNumber}/quality-plans`)).body.draft?.id).toBe(rev0.id);
    expect((await manager('GET', `/quality-plans/${rev0.id}`)).status).toBe(200);
    // The manager sees their own project's plan, not the list of every project's.
    expect((await manager('GET', '/quality-plans')).status).toBe(403);
    expect((await storeman('GET', `/projects/${projectNumber}/quality-plans`)).status).toBe(403);
    expect((await storeman('GET', `/quality-plans/${rev0.id}`)).status).toBe(403);
    expect((await storeman('PATCH', `/quality-plans/${rev0.id}`, { quantity: '1' })).status).toBe(403);
  });

  it("edits the draft's header and rewrites stage 3 for the item, numbering steps from their order", async () => {
    const stages = asInput(rev0.stages);
    stages[2] = {
      name: 'Workshop Fabrication',
      steps: [
        { description: 'Mark & Cut 65NB and 20NB Pipes', verificationDocument: null, dataBook: false, workshopCheck: 'H', qualityCheck: 'H', clientCheck: null, remarks: null },
        { description: 'Tack and Weld 20NB to 65NB Pipes', verificationDocument: null, dataBook: false, workshopCheck: 'V', qualityCheck: 'H', clientCheck: null, remarks: null },
        { description: 'Dye Pen Test', verificationDocument: 'NDE report', dataBook: true, workshopCheck: 'H', qualityCheck: 'H', clientCheck: 'W', remarks: null },
        { description: 'Pickle and Passivate', verificationDocument: null, dataBook: false, workshopCheck: 'H', qualityCheck: 'H', clientCheck: null, remarks: null },
        { description: 'Release to Client', verificationDocument: null, dataBook: false, workshopCheck: 'S', qualityCheck: 'V', clientCheck: null, remarks: null },
      ],
    };
    const res = await quality<Plan>('PATCH', `/quality-plans/${rev0.id}`, { drawingRevision: '1', stages });
    expect(res.status).toBe(200);
    expect(res.body.drawingRevision).toBe('1');
    expect(res.body.item).toBe(rev0.item);
    expect(res.body.stages[2]!.steps.map((s) => s.number)).toEqual(['3.1', '3.2', '3.3', '3.4', '3.5']);
    expect(res.body.stages[2]!.steps[2]).toMatchObject({ description: 'Dye Pen Test', clientCheck: 'W', dataBook: true });
    rev0 = res.body;

    // A record raised against the draft keeps its step when the stages are saved again, the steps reordered.
    const dye = rev0.stages[2]!.steps[2]!;
    const filed = await quality<{ id: string }>('POST', `/projects/${projectNumber}/quality-records`, { kind: 'DOCUMENT', section: 'NDE', title: 'DPT report', stepId: dye.id });
    expect(filed.status).toBe(201);
    const reordered = asInput(rev0.stages);
    reordered[2]!.steps = [reordered[2]!.steps[2]!, ...reordered[2]!.steps.filter((_, i) => i !== 2)];
    const saved = await quality<Plan>('PATCH', `/quality-plans/${rev0.id}`, { stages: reordered });
    expect(saved.status).toBe(200);
    const moved = saved.body.stages[2]!.steps[0]!;
    expect(moved).toMatchObject({ number: '3.1', description: 'Dye Pen Test' });
    expect((await prisma.qualityRecord.findUniqueOrThrow({ where: { id: filed.body.id } })).stepId).toBe(moved.id);
    rev0 = (await quality<Plan>('PATCH', `/quality-plans/${rev0.id}`, { stages })).body;
    expect((await prisma.qualityRecord.findUniqueOrThrow({ where: { id: filed.body.id } })).stepId).toBe(rev0.stages[2]!.steps[2]!.id);

    const emptyStage = await quality<ApiErrorBody>('PATCH', `/quality-plans/${rev0.id}`, { stages: [{ name: 'Document Review', steps: [] }] });
    expect(emptyStage.status).toBe(400);
    expect(emptyStage.body.error.message).toContain('has no steps');
    expect((await quality('PATCH', `/quality-plans/${rev0.id}`, { stages: [{ name: 'X', steps: [{ description: 'Y', workshopCheck: 'Q' }] }] })).status).toBe(400);
  });

  it('refuses approval of a step nobody takes part in, and approval by anyone but the Workshop Manager or the Director', async () => {
    const stages = asInput(rev0.stages);
    stages[0]!.steps[0] = { ...stages[0]!.steps[0]!, workshopCheck: null, qualityCheck: null };
    expect((await quality('PATCH', `/quality-plans/${rev0.id}`, { stages })).status).toBe(200);
    // Not ready: the approver isn't asked yet.
    expect((await workshop<Array<{ id: string }>>('GET', '/quality-plans/waiting')).body.map((p) => p.id)).not.toContain(rev0.id);
    const silent = await workshop<ApiErrorBody>('POST', `/quality-plans/${rev0.id}/approve`);
    expect(silent.status).toBe(400);
    expect(silent.body.error.message).toContain('1.1 Acknowledgement of Order');
    stages[0]!.steps[0] = { ...stages[0]!.steps[0]!, workshopCheck: 'S', qualityCheck: 'R' };
    expect((await quality('PATCH', `/quality-plans/${rev0.id}`, { stages })).status).toBe(200);

    const byAdmin = await admin<ApiErrorBody>('POST', `/quality-plans/${rev0.id}/approve`);
    expect(byAdmin.status).toBe(403);
    expect(byAdmin.body.error.message).toContain('Workshop Manager');
    expect((await quality('POST', `/quality-plans/${rev0.id}/approve`)).status).toBe(403);
    expect((await storeman('POST', `/quality-plans/${rev0.id}/approve`)).status).toBe(403);
  });

  it('lets the Workshop Manager draft too, and the Director standing in: the template and the draft open to them, not to others', async () => {
    expect((await workshop('GET', '/quality-plans/template')).status).toBe(200);
    expect((await director('GET', '/quality-plans/template')).status).toBe(200);
    expect((await storeman('GET', '/quality-plans/template')).status).toBe(403);
    expect((await storeman('PATCH', `/quality-plans/${rev0.id}`, { quantity: '90' })).status).toBe(403);
    // ADR-094: the Director edits a draft standing in.
    const byDirector = await director<Plan>('PATCH', `/quality-plans/${rev0.id}`, { quantity: '85' });
    expect(byDirector.status).toBe(200);
    expect(byDirector.body).toMatchObject({ quantity: '85' });
    const edited = await workshop<Plan>('PATCH', `/quality-plans/${rev0.id}`, { quantity: '90' });
    expect(edited.status).toBe(200);
    rev0 = edited.body;
  });

  it('sends a draft back with what to change, which waits on those who draft until it is changed', async () => {
    expect((await workshop<Array<{ id: string; waitingFor: string }>>('GET', '/quality-plans/waiting')).body.find((p) => p.id === rev0.id)?.waitingFor).toBe('APPROVAL');
    expect((await quality('POST', `/quality-plans/${rev0.id}/send-back`, { note: 'Add the hydro test' })).status).toBe(403);
    expect((await workshop('POST', `/quality-plans/${rev0.id}/send-back`, { note: ' ' })).status).toBe(400);
    const back = await workshop<Plan>('POST', `/quality-plans/${rev0.id}/send-back`, { note: 'Add the hydro test after welding' });
    expect(back.status).toBe(200);
    expect(back.body).toMatchObject({ status: 'DRAFT', sentBack: { note: 'Add the hydro test after welding', by: { id: workshopId }, changedSince: false } });
    // Waiting on the Quality Engineer, not on the Workshop Manager who sent it back.
    const forQuality = await quality<Array<{ id: string; waitingFor: string; sentBack: { note: string } | null }>>('GET', '/quality-plans/waiting');
    expect(forQuality.body.find((p) => p.id === rev0.id)).toMatchObject({ waitingFor: 'CHANGES', sentBack: { note: 'Add the hydro test after welding' } });
    expect((await workshop<Array<{ id: string }>>('GET', '/quality-plans/waiting')).body.map((p) => p.id)).not.toContain(rev0.id);
    expect((await storeman<unknown[]>('GET', '/quality-plans/waiting')).body).toEqual([]);

    const changed = await quality<Plan>('PATCH', `/quality-plans/${rev0.id}`, { quantity: '90' });
    expect(changed.body.sentBack).toMatchObject({ changedSince: true });
    expect((await quality<Array<{ id: string }>>('GET', '/quality-plans/waiting')).body.map((p) => p.id)).not.toContain(rev0.id);
    expect((await director<Array<{ id: string; waitingFor: string }>>('GET', '/quality-plans/waiting')).body.find((p) => p.id === rev0.id)?.waitingFor).toBe('APPROVAL');
    const audit = await prisma.auditLogEntry.findMany({ where: { entityType: 'QualityPlan', entityId: rev0.id, action: 'SEND_BACK' } });
    expect(audit).toHaveLength(1);
  });

  it('approves Rev 0 by the Workshop Manager, after which it is never edited', async () => {
    const res = await workshop<Plan>('POST', `/quality-plans/${rev0.id}/approve`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'APPROVED', approvedBy: { id: workshopId }, sentBack: null });
    expect(res.body.approvedBy?.id).not.toBe(qualityId);
    expect(res.body.approvedAt).not.toBeNull();
    const edit = await quality<ApiErrorBody>('PATCH', `/quality-plans/${rev0.id}`, { quantity: '91' });
    expect(edit.status).toBe(409);
    expect(edit.body.error.message).toContain('start a new revision');
    expect((await workshop('POST', `/quality-plans/${rev0.id}/approve`)).status).toBe(409);
    expect((await workshop('POST', `/quality-plans/${rev0.id}/send-back`, { note: 'x' })).status).toBe(409);
    expect((await quality('DELETE', `/quality-plans/${rev0.id}`)).status).toBe(409);
  });

  let rev1: Plan;

  it('starts Rev 1 with a reason, keeping Rev 0 in force until it is approved', async () => {
    expect((await quality('POST', `/quality-plans/${rev0.id}/revisions`, { note: ' ' })).status).toBe(400);
    const key = `qcp-rev-${run}`;
    const res = await quality<Plan>('POST', `/quality-plans/${rev0.id}/revisions`, { note: 'Hole distance changed by concession' }, { 'Idempotency-Key': key });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ revision: 1, status: 'DRAFT', revisionNote: 'Hole distance changed by concession', drawingRevision: '1' });
    expect(res.body.stages[2]!.steps.map((s) => s.description)).toEqual(rev0.stages[2]!.steps.map((s) => s.description));
    rev1 = res.body;
    expect((await quality<Plan>('POST', `/quality-plans/${rev0.id}/revisions`, { note: 'Hole distance changed by concession' }, { 'Idempotency-Key': key })).body.id).toBe(rev1.id);

    const second = await quality<ApiErrorBody>('POST', `/quality-plans/${rev0.id}/revisions`, { note: 'Another' });
    expect(second.status).toBe(409);
    expect(second.body.error.message).toContain('already being drafted');
    expect((await quality('POST', `/quality-plans/${rev1.id}/revisions`, { note: 'x' })).status).toBe(409);

    const plans = await workshop<ProjectPlans>('GET', `/projects/${projectNumber}/quality-plans`);
    expect(plans.body.approved?.id).toBe(rev0.id);
    expect(plans.body.draft?.id).toBe(rev1.id);
    expect(plans.body.revisions.map((r) => [r.revision, r.status])).toEqual([[1, 'DRAFT'], [0, 'APPROVED']]);
  });

  it('lists one plan a project on the Quality page, its draft while there is one, and others only on request', async () => {
    type Row = { id: string; projectNumber: string; revision: number; status: string; steps: number };
    const list = await workshop<Row[]>('GET', `/quality-plans?projectNumber=${projectNumber}`);
    expect(list.status).toBe(200);
    expect(list.body.map((p) => [p.revision, p.status])).toEqual([[1, 'DRAFT']]);
    expect((await workshop<Row[]>('GET', `/quality-plans?projectNumber=${projectNumber}&status=APPROVED`)).body.map((p) => p.revision)).toEqual([0]);
    expect((await workshop('GET', '/quality-plans?status=NOPE')).status).toBe(400);
  });

  it('approving Rev 1, by the Director standing in, supersedes Rev 0', async () => {
    const res = await director<Plan>('POST', `/quality-plans/${rev1.id}/approve`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'APPROVED', approvedBy: { id: directorId } });
    const plans = await quality<ProjectPlans>('GET', `/projects/${projectNumber}/quality-plans`);
    expect(plans.body.approved?.id).toBe(rev1.id);
    expect(plans.body.draft).toBeNull();
    expect(plans.body.revisions.map((r) => [r.revision, r.status])).toEqual([[1, 'APPROVED'], [0, 'SUPERSEDED']]);
    const old = await quality<ApiErrorBody>('POST', `/quality-plans/${rev0.id}/revisions`, { note: 'x' });
    expect(old.status).toBe(409);
    expect(old.body.error.message).toContain('superseded');
    const superseded = await quality<Array<{ id: string }>>('GET', `/quality-plans?projectNumber=${projectNumber}&status=SUPERSEDED`);
    expect(superseded.body.map((p) => p.id)).toEqual([rev0.id]);
  });

  it('prints the plan in force, and no draft or superseded revision', async () => {
    const sheet = await get(qualityToken, `/quality-plans/${rev1.id}/print`);
    expect(sheet.status).toBe(200);
    expect(sheet.headers.get('content-type')).toBe('application/pdf');
    expect(sheet.headers.get('content-disposition')).toContain(`AFRI-02A-${projectNumber.slice(5)}-06-05-02 QCP Rev 1.pdf`);
    expect(Buffer.from(await sheet.arrayBuffer()).subarray(0, 5).toString('latin1')).toBe('%PDF-');
    // The project's own manager prints it too; a store controller doesn't see it.
    // Each PDF is read to the end: one left unread holds its response open, and the server's close waits for it.
    expect(await printed(managerToken, `/quality-plans/${rev1.id}/print`)).toBe('200 %PDF-');
    expect((await storeman('GET', `/quality-plans/${rev1.id}/print`)).status).toBe(403);
    const old = await get(qualityToken, `/quality-plans/${rev0.id}/print`);
    expect(old.status).toBe(409);
    expect((await old.json()).error.message).toContain('superseded');
  });

  let customer: { api: ReturnType<typeof client>; id: string; token: string };

  it('keeps a client account to the plans of its own projects (ADR-061)', async () => {
    customer = await clientPerson(server.port, admin, `${run}-own`, [projectNumber]);
    const listed = await customer.api<Array<{ projectNumber: string }>>('GET', '/quality-plans');
    expect(listed.status).toBe(200);
    expect([...new Set(listed.body.map((p) => p.projectNumber))]).toEqual([projectNumber]);
    expect((await customer.api('GET', `/quality-plans/${rev1.id}`)).status).toBe(200);
    expect((await customer.api('GET', `/projects/${projectNumber}/quality-plans`)).status).toBe(200);
    expect((await customer.api('GET', `/projects/${projectNumber}`)).status).toBe(200);
    expect(await printed(customer.token, `/quality-plans/${rev1.id}/print`)).toBe('200 %PDF-');
    // Nothing else, though many of these answer any other signed-in person.
    for (const path of ['/materials', '/suppliers', '/projects', `/projects/${closedProject}`, '/recipients', '/settings', `/projects/${projectNumber}/quality-records`, `/projects/${projectNumber}/data-pack`, '/quality-plans/waiting']) {
      expect((await customer.api('GET', path)).status, path).toBe(403);
    }
    expect((await customer.api('GET', '/auth/me')).status).toBe(200);
    // Another client's person sees none of it.
    const other = await clientPerson(server.port, admin, `${run}-other`, [closedProject]);
    expect((await other.api<unknown[]>('GET', `/quality-plans?projectNumber=${projectNumber}`)).body).toEqual([]);
    expect((await other.api('GET', `/quality-plans/${rev1.id}`)).status).toBe(403);
    expect((await other.api('GET', `/projects/${projectNumber}`)).status).toBe(403);
    // A client account holds the Client role alone, and only it is given projects.
    expect((await admin('POST', '/users', { email: `it-mixed-${run}@example.test`, name: 'Mixed', password: `It-${run}-mixed`, roleNames: ['CLIENT', 'VIEWER'], mustChangePassword: false })).status).toBe(400);
    expect((await admin('POST', '/users', { email: `it-given-${run}@example.test`, name: 'Given', password: `It-${run}-given`, roleNames: ['VIEWER'], clientProjects: [projectNumber], mustChangePassword: false })).status).toBe(400);
    // A client account is given at least one project, made or changed: with none it could sign in to nothing.
    const bare = await admin<ApiErrorBody>('POST', '/users', { email: `it-bare-${run}@example.test`, name: 'Bare', password: `It-${run}-bare`, roleNames: ['CLIENT'], phone: '011 555 0101', clientProjects: [], mustChangePassword: false });
    expect(bare.status).toBe(400);
    expect(bare.body.error.message).toContain('at least one project');
    expect((await admin('PATCH', `/users/${customer.id}`, { clientProjects: [] })).status).toBe(400);
    // The same project twice is given once.
    expect((await admin('PATCH', `/users/${customer.id}`, { clientProjects: [projectNumber, projectNumber] })).status).toBe(200);
    const shown = await admin<{ phone: string | null; clientProjects: Array<{ projectNumber: string }> }>('GET', `/users/${customer.id}`);
    expect(shown.body).toMatchObject({ phone: '011 555 0100', clientProjects: [{ projectNumber }] });
  });

  it('signs each column by its role, only where the column has a check, once, and lets the signer take it back (ADR-061)', async () => {
    const steps = rev1.stages.flatMap((st) => st.steps);
    // The first step naming its verification document (the drawing).
    const first = steps.find((st) => st.verificationDocument)!;
    const witnessed = steps.find((st) => st.clientCheck !== null)!;
    const noClient = steps.find((st) => st.clientCheck === null)!;
    const sign = (who: ReturnType<typeof client>, stepId: string, party: 'A' | 'B' | 'C') => who<Plan & ApiErrorBody>('POST', `/quality-plan-steps/${stepId}/sign-offs`, { party });
    const before = (await quality<Plan>('GET', `/quality-plans/${rev1.id}`)).body.progress;
    expect(before.cleared).toBe(0);
    expect(before.required).toBeGreaterThan(steps.length);

    // ADR-075: a step naming its verification document is signed once a record of it, with its file, is on the step.
    const bare = await sign(workshop, first.id, 'A');
    expect(bare.status).toBe(409);
    expect(bare.body.error.message).toContain(`names its verification document (${first.verificationDocument})`);
    const waiting = (await workshop<{ stages: Array<{ steps: Array<{ id: string; waiting: Record<string, string> }> }> }>('GET', `/quality-plans/${rev1.id}`)).body;
    expect(waiting.stages.flatMap((st) => st.steps).find((st) => st.id === first.id)!.waiting.A).toContain('verification document');
    await fileEvidence(workshop, projectNumber, first);
    const a = await sign(workshop, first.id, 'A');
    expect(a.status).toBe(201);
    const signedStep = a.body.stages.flatMap((st) => st.steps).find((st) => st.id === first.id)!;
    expect(signedStep.signOffs.A).toMatchObject({ by: { id: workshopId } });
    expect(signedStep.signOffs.A!.initials).toMatch(/^[A-Z]{1,4}$/);
    expect(a.body.progress.cleared).toBe(1);
    // Each column by its own role: an Admin only by holding it.
    expect((await sign(quality, first.id, 'A')).status).toBe(403);
    expect((await sign(workshop, first.id, 'B')).status).toBe(403);
    expect((await sign(admin, first.id, 'B')).status).toBe(403);
    expect((await sign(customer.api, first.id, 'B')).status).toBe(403);
    expect((await sign(quality, first.id, 'B')).status).toBe(201);
    expect((await sign(workshop, first.id, 'A')).status).toBe(409);
    // Column C by the client's person given the project, only where the step asks for the client.
    const c = await sign(customer.api, noClient.id, 'C');
    expect(c.status).toBe(400);
    expect(c.body.error.message).toContain('asks nothing of Client');
    expect((await sign(quality, witnessed.id, 'C')).status).toBe(403);
    // The client waits for the record, then for the workshop's column A (ADR-075).
    expect((await sign(customer.api, witnessed.id, 'C')).body.error.message).toContain('verification document');
    await fileEvidence(workshop, projectNumber, witnessed);
    const early = await sign(customer.api, witnessed.id, 'C');
    expect(early.status).toBe(409);
    expect(early.body.error.message).toContain('once the Afrinov Workshop has signed column A');
    expect((await sign(workshop, witnessed.id, 'A')).status).toBe(201);
    expect((await sign(customer.api, witnessed.id, 'C')).status).toBe(201);
    // Taken back only by whoever gave it, and A not while B stands on it.
    expect((await quality('DELETE', `/quality-plan-steps/${first.id}/sign-offs/A`)).status).toBe(403);
    const standing = await workshop<ApiErrorBody>('DELETE', `/quality-plan-steps/${first.id}/sign-offs/A`);
    expect(standing.status).toBe(409);
    expect(standing.body.error.message).toContain('column B');
    expect((await quality('DELETE', `/quality-plan-steps/${first.id}/sign-offs/B`)).status).toBe(200);
    const back = await workshop<Plan>('DELETE', `/quality-plan-steps/${first.id}/sign-offs/A`);
    expect(back.status).toBe(200);
    expect(back.body.stages.flatMap((st) => st.steps).find((st) => st.id === first.id)!.signOffs.A).toBeUndefined();
    expect((await workshop('DELETE', `/quality-plan-steps/${first.id}/sign-offs/Z`)).status).toBe(400);
    // Only the plan in force: never a superseded revision.
    const old = rev0.stages.flatMap((st) => st.steps)[0]!;
    expect((await sign(workshop, old.id, 'A')).status).toBe(409);
    // The list carries the figure too.
    const listed = await quality<Array<{ id: string; progress: { cleared: number; required: number } }>>('GET', `/quality-plans?projectNumber=${projectNumber}`);
    expect(listed.body.find((p) => p.id === rev1.id)?.progress.cleared).toBe(2);
  });

  it('sends a step back to the workshop with what to put right, holds B on an open NCR, and keeps the only record of a signed step (ADR-075)', async () => {
    const first = rev1.stages.flatMap((st) => st.steps).find((st) => st.verificationDocument)!;
    const sign = (who: ReturnType<typeof client>, party: 'A' | 'B') => who<Plan & ApiErrorBody>('POST', `/quality-plan-steps/${first.id}/sign-offs`, { party });
    const sendBack = (who: ReturnType<typeof client>, note: string) => who<Plan & ApiErrorBody & { stages: Array<{ steps: Array<{ id: string; sentBack: { note: string; by: { id: string } } | null }> }> }>('POST', `/quality-plan-steps/${first.id}/send-back`, { note });
    const stepOf = (p: { stages: Array<{ steps: Array<{ id: string }> }> }) => p.stages.flatMap((st) => st.steps).find((st) => st.id === first.id)! as unknown as { signOffs: Record<string, unknown>; sentBack: { note: string; by: { id: string } } | null; openNcrs: string[]; records: Array<{ id: string; number: string; evidence: boolean; files: number }> };
    expect((await sendBack(quality, 'Nothing signed yet')).status).toBe(409);
    expect((await sign(workshop, 'A')).status).toBe(201);
    // ADR-085: the Quality Engineer or the Workshop Manager sends a step back; nobody else.
    expect((await sendBack(storeman, 'Not theirs to send')).status).toBe(403);
    expect((await sendBack(quality, '   ')).status).toBe(400);
    const sent = await sendBack(quality, 'The drawing filed is Rev 0: file the Rev 1 the client approved');
    expect(sent.status).toBe(200);
    expect(stepOf(sent.body).signOffs.A).toBeUndefined();
    expect(stepOf(sent.body).sentBack).toMatchObject({ note: 'The drawing filed is Rev 0: file the Rev 1 the client approved', by: { id: qualityId } });
    const kept = await prisma.qualityStepSendBack.findFirstOrThrow({ where: { stepId: first.id } });
    expect(kept).toMatchObject({ signedById: workshopId, sentById: qualityId });
    expect(await prisma.auditLogEntry.count({ where: { entityId: rev1.id, action: 'SEND_BACK_STEP' } })).toBe(1);
    // Rows are only added.
    await expect(prisma.qualityStepSendBack.update({ where: { id: kept.id }, data: { note: 'changed' } })).rejects.toThrow(/only added/);
    await expect(prisma.qualityStepSendBack.delete({ where: { id: kept.id } })).rejects.toThrow(/only added/);
    // Signed again, the note is no longer shown.
    expect(stepOf((await sign(workshop, 'A')).body).sentBack).toBeNull();
    // The Workshop Manager sends it back too (ADR-085), and it is signed again.
    const byWorkshop = await sendBack(workshop, 'Signed before the drawing was filed: file it, then sign');
    expect(byWorkshop.status).toBe(200);
    expect(stepOf(byWorkshop.body).sentBack).toMatchObject({ by: { id: workshopId } });
    expect(stepOf((await sign(workshop, 'A')).body).sentBack).toBeNull();

    // The only record of a signed step stays: neither withdrawn nor left without its file.
    const evidence = stepOf((await quality<Plan>('GET', `/quality-plans/${rev1.id}`)).body).records.find((r) => r.evidence)!;
    const withdrawn = await workshop<ApiErrorBody>('POST', `/quality-records/${evidence.id}/actions`, { action: 'WITHDRAW', note: 'Wrong drawing' });
    expect(withdrawn.status).toBe(409);
    expect(withdrawn.body.error.message).toContain('the only record of step');
    const files = await prisma.qualityFile.findMany({ where: { recordId: evidence.id }, select: { id: true } });
    expect(files).toHaveLength(1);
    expect((await workshop('DELETE', `/quality-files/${files[0]!.id}`)).status).toBe(409);

    // An NCR raised on the step holds B until it is closed (here, withdrawn); it is never evidence.
    const ncr = await workshop<{ id: string; number: string }>('POST', `/projects/${projectNumber}/quality-records`, { kind: 'NCR', stepId: first.id, fields: { sources: ['MANUFACTURING'], description: 'Drawing revision does not match the order' } });
    expect(ncr.status).toBe(201);
    const held = await sign(quality, 'B');
    expect(held.status).toBe(409);
    expect(held.body.error.message).toContain(`${ncr.body.number} open`);
    expect(stepOf((await quality<Plan>('GET', `/quality-plans/${rev1.id}`)).body).openNcrs).toEqual([ncr.body.number]);
    expect((await workshop('POST', `/quality-records/${ncr.body.id}/actions`, { action: 'WITHDRAW', note: 'Raised against the wrong step' })).status).toBe(200);
    expect((await sign(quality, 'B')).status).toBe(201);
    // B stands: the step is no longer sent back, and A is taken back only after B.
    expect((await sendBack(quality, 'Too late')).body.error.message).toContain('signed in column B');
    expect((await quality('DELETE', `/quality-plan-steps/${first.id}/sign-offs/B`)).status).toBe(200);
    expect((await workshop('DELETE', `/quality-plan-steps/${first.id}/sign-offs/A`)).status).toBe(200);
  });

  it("takes an optional remark of the signer's own with a clearance, printed with the plan, and gone when it is taken back (ADR-066)", async () => {
    const first = rev1.stages.flatMap((st) => st.steps)[0]!;
    const url = `/quality-plan-steps/${first.id}/sign-offs`;
    expect((await workshop<ApiErrorBody>('POST', url, { party: 'A', remark: 'x'.repeat(501) })).status).toBe(400);
    const signed = await workshop<Plan>('POST', url, { party: 'A', remark: '  Order acknowledged, PO 4500606170  ' });
    expect(signed.status).toBe(201);
    const off = () => signed.body.stages.flatMap((st) => st.steps).find((st) => st.id === first.id)!.signOffs.A!;
    expect(off().remark).toBe('Order acknowledged, PO 4500606170');
    expect((await quality<Plan>('GET', `/quality-plans/${rev1.id}`)).body.stages.flatMap((st) => st.steps).find((st) => st.id === first.id)!.signOffs.A!.remark).toBe('Order acknowledged, PO 4500606170');
    const logged = await prisma.auditLogEntry.findFirst({ where: { entityId: rev1.id, action: 'SIGN', actorId: workshopId }, orderBy: { createdAt: 'desc' } });
    expect(logged?.after).toMatchObject({ party: 'A', remark: 'Order acknowledged, PO 4500606170' });
    const pdf = await get(qualityToken, `/quality-plans/${rev1.id}/print`);
    expect(pdf.status).toBe(200);
    // In the narrow Remarks column it wraps over lines: read the print as one line.
    expect(pdfText(Buffer.from(await pdf.arrayBuffer())).replace(/\s+/g, ' ')).toContain('Order acknowledged, PO 4500606170');
    // Taken back, its remark goes with it; signed again blank, there is none.
    expect((await workshop('DELETE', `${url}/A`)).status).toBe(200);
    const again = await workshop<Plan>('POST', url, { party: 'A', remark: '   ' });
    expect(again.body.stages.flatMap((st) => st.steps).find((st) => st.id === first.id)!.signOffs.A!.remark).toBeNull();
    expect((await workshop('DELETE', `${url}/A`)).status).toBe(200);
  });

  it('signs several steps in one column at once, all or none (ADR-076)', async () => {
    type HoldStep = { id: string; number: string; verificationDocument: string | null; workshopCheck: string | null; signOffs: Record<string, unknown> };
    const read = async () => (await workshop<{ stages: Array<{ steps: HoldStep[] }> }>('GET', `/quality-plans/${rev1.id}`)).body.stages.flatMap((st) => st.steps);
    const byNo = (steps: HoldStep[], n: string) => steps.find((st) => st.number === n)!;
    let steps = await read();
    const many = (who: ReturnType<typeof client>, party: string, ids: string[]) => who<ApiErrorBody & { stages: Array<{ steps: HoldStep[] }> }>('POST', `/quality-plans/${rev1.id}/sign-offs`, { party, stepIds: ids });
    const easy = ['1.1', '1.3', '1.4'].map((n) => byNo(steps, n).id);
    // A step naming its document with no record of it: none of them is signed.
    const bare = steps.find((st) => st.verificationDocument && !st.signOffs.A && st.number.startsWith('2.'))!;
    const refused = await many(workshop, 'A', [...easy, bare.id]);
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toContain(`Step ${bare.number} names its verification document`);
    expect((await read()).filter((st) => easy.includes(st.id) && st.signOffs.A)).toHaveLength(0);
    // Only the column's own signer, and only steps of this revision.
    expect((await many(quality, 'A', easy)).status).toBe(403);
    expect((await many(workshop, 'A', [rev0.stages[0]!.steps[0]!.id])).status).toBe(400);
    expect((await many(workshop, 'A', [])).status).toBe(400);
    const before = await prisma.auditLogEntry.count({ where: { entityId: rev1.id, action: 'SIGN' } });
    const signed = await many(workshop, 'A', easy);
    expect(signed.status).toBe(200);
    steps = signed.body.stages.flatMap((st) => st.steps);
    expect(easy.every((id) => steps.find((st) => st.id === id)!.signOffs.A)).toBe(true);
    expect(await prisma.auditLogEntry.count({ where: { entityId: rev1.id, action: 'SIGN' } })).toBe(before + 3);
    // No hold point is asked about: the plan carries no warning of one (ADR-081).
    expect((await many(quality, 'B', [byNo(steps, '1.4').id])).status).toBe(200);
    expect(byNo(await read(), '1.5')).not.toHaveProperty('holdBefore');
  });

  it('signs a whole plan of 2000 steps in one call, well inside its transaction (ADR-076)', async () => {
    expect((await admin('POST', '/projects', { projectNumber: bigProject, name: `Large plan ${run}`, status: 'ACTIVE' })).status).toBe(201);
    const draft = await quality<Plan>('POST', `/projects/${bigProject}/quality-plans`, { item: 'Large plan' }, { 'Idempotency-Key': `qcp-big-${run}` });
    expect(draft.status).toBe(201);
    // As many as a plan holds: 20 stages of 100 steps.
    const stages = Array.from({ length: 20 }, (_, i) => ({
      name: `Stage ${i + 1}`,
      steps: Array.from({ length: 100 }, (_, j) => ({ description: `Step ${i + 1}.${j + 1}`, verificationDocument: null, dataBook: false, workshopCheck: 'S', qualityCheck: 'S', clientCheck: null, remarks: null })),
    }));
    expect((await quality('PATCH', `/quality-plans/${draft.body.id}`, { stages })).status).toBe(200);
    expect((await workshop('POST', `/quality-plans/${draft.body.id}/approve`)).status).toBe(200);
    const plan = (await quality<Plan>('GET', `/quality-plans/${draft.body.id}`)).body;
    const ids = plan.stages.flatMap((st) => st.steps.map((s) => s.id));
    expect(ids).toHaveLength(2000);
    const started = Date.now();
    const signed = await workshop<Plan>('POST', `/quality-plans/${plan.id}/sign-offs`, { party: 'A', stepIds: ids });
    expect(signed.status).toBe(200);
    expect(Date.now() - started).toBeLessThan(15_000);
    expect(await prisma.qualityPlanSignOff.count({ where: { step: { planId: plan.id }, party: 'A' } })).toBe(2000);
    expect(await prisma.auditLogEntry.count({ where: { entityId: plan.id, action: 'SIGN' } })).toBe(2000);
    // One more is refused whole, naming the step: all of them are signed already.
    const again = await workshop<ApiErrorBody>('POST', `/quality-plans/${plan.id}/sign-offs`, { party: 'A', stepIds: ids.slice(0, 2) });
    expect(again.status).toBe(409);
    expect(again.body.error.message).toContain('Step 1.1 is already signed in column A');
  });

  it('keeps the project open until every clearance on the plan in force is signed', async () => {
    const open = await admin<ApiErrorBody>('PATCH', `/projects/${projectNumber}`, { status: 'COMPLETED' });
    expect(open.status).toBe(409);
    expect(open.body.error.message).toContain('clearances still to sign');
    const current = (await quality<Plan>('GET', `/quality-plans/${rev1.id}`)).body;
    // The client's person reaches the bulk sign through the fence (ADR-076), for column C only: 3.3, the step
    // asking the client, signed earlier, is taken back and signed again that way.
    const cStep = current.stages.flatMap((st) => st.steps).find((st) => st.clientCheck && st.signOffs.C)!;
    expect((await customer.api('DELETE', `/quality-plan-steps/${cStep.id}/sign-offs/C`)).status).toBe(200);
    expect((await customer.api('POST', `/quality-plans/${rev1.id}/sign-offs`, { party: 'A', stepIds: [cStep.id] })).status).toBe(403);
    const bulk = await customer.api<Plan>('POST', `/quality-plans/${rev1.id}/sign-offs`, { party: 'C', stepIds: [cStep.id] });
    expect(bulk.status).toBe(200);
    expect(bulk.body.stages.flatMap((st) => st.steps).find((st) => st.id === cStep.id)!.signOffs.C).toBeDefined();
    const done = await signWholePlan<Plan>((await quality<Plan>('GET', `/quality-plans/${rev1.id}`)).body, { A: workshop, B: quality, C: customer.api });
    expect(done.progress.cleared).toBe(done.progress.required);
    expect(await printed(customer.token, `/quality-plans/${rev1.id}/print`)).toBe('200 %PDF-');
  });

  it('discards an unwanted draft revision, and logs each step of a plan', async () => {
    const draft = await quality<Plan>('POST', `/quality-plans/${rev1.id}/revisions`, { note: 'Started by mistake' });
    expect(draft.status).toBe(201);
    expect(draft.body.revision).toBe(2);
    // A draft is approved or thrown away before the project is completed.
    const held = await admin<ApiErrorBody>('PATCH', `/projects/${projectNumber}`, { status: 'COMPLETED' });
    expect(held.status).toBe(409);
    expect(held.body.error.message).toContain('Rev 2 is still a draft');
    const gone = await quality<{ discarded: boolean }>('DELETE', `/quality-plans/${draft.body.id}`);
    expect(gone.status).toBe(200);
    expect((await quality('GET', `/quality-plans/${draft.body.id}`)).status).toBe(404);
    const actions = await prisma.auditLogEntry.findMany({
      where: { entityType: 'QualityPlan', entityId: { in: [rev0.id, rev1.id, draft.body.id] } }, orderBy: { createdAt: 'asc' }, select: { action: true },
    });
    expect(new Set(actions.map((a) => a.action))).toEqual(new Set(['CREATE', 'UPDATE', 'SEND_BACK', 'APPROVE', 'REVISE', 'DISCARD', 'SIGN', 'UNSIGN', 'SEND_BACK_STEP']));
  });

  it('keeps one draft and one approved plan per project in the database itself', async () => {
    const plan = await prisma.qualityPlan.findUniqueOrThrow({ where: { id: rev1.id } });
    await expect(prisma.qualityPlan.create({
      data: { projectNumber, revision: 9, status: 'APPROVED', approvedAt: new Date(), item: plan.item, createdById: plan.createdById },
    })).rejects.toThrow();
    await expect(prisma.qualityPlan.create({
      data: { projectNumber, revision: 9, status: 'DRAFT', approvedAt: new Date(), item: plan.item, createdById: plan.createdById },
    })).rejects.toThrow();
    // An approved or superseded plan names who approved it (migration 87).
    await expect(prisma.qualityPlan.create({
      data: { projectNumber, revision: 9, status: 'SUPERSEDED', approvedAt: new Date(), item: plan.item, createdById: plan.createdById },
    })).rejects.toThrow(/quality_plans_approval_check/);
  });

  it('completes the project once its plan in force is signed throughout', async () => {
    expect((await admin('PATCH', `/projects/${projectNumber}`, { status: 'COMPLETED' })).status).toBe(200);
    // A plan of a closed project takes no more clearances, nor gives any back.
    const step = rev1.stages.flatMap((st) => st.steps)[0]!;
    expect((await workshop('DELETE', `/quality-plan-steps/${step.id}/sign-offs/A`)).status).toBe(409);
  });

  it('refuses a TRUNCATE of the send-backs too (migration 114)', async () => {
    const attempt = prisma.$transaction(async (tx) => { await tx.$executeRawUnsafe('TRUNCATE "quality_step_send_backs"'); });
    await expect(attempt).rejects.toThrow(/rows are only added/);
  });

  it('rolls migration 118 back and forward again, inside a transaction it then undoes', async () => {
    const guards = async (db: Pick<typeof prisma, '$queryRaw'>) => (await db.$queryRaw<Array<{ n: number }>>`SELECT
      (SELECT count(*) FROM pg_trigger WHERE tgname IN ('quality_plan_hand_copies_append_only', 'quality_plan_hand_copies_no_truncate'))
      + (SELECT count(*) FROM pg_proc WHERE proname IN ('quality_plan_hand_copies_append_only', 'quality_plan_hand_copies_no_truncate'))
      + (SELECT count(*) FROM pg_constraint WHERE conname = 'quality_plan_hand_copies_plan_id_fkey' AND confdeltype = 'c') AS n`)[0]!.n;
    const attempt = prisma.$transaction(async (tx) => {
      for (const statement of statements(ROLLBACK_118)) await tx.$executeRawUnsafe(statement);
      expect(Number(await guards(tx))).toBe(0);
      // Safe to run twice.
      for (const statement of statements(ROLLBACK_118)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(MIGRATION_118)) await tx.$executeRawUnsafe(statement);
      expect(Number(await guards(tx))).toBe(5);
      throw new LookedOnly();
    }, { timeout: 30_000 });
    await expect(attempt).rejects.toBeInstanceOf(LookedOnly);
    expect(Number(await guards(prisma))).toBe(5);
  });

  it('rolls migration 116 back and forward again, inside a transaction it then undoes', async () => {
    const shape = async (db: Pick<typeof prisma, '$queryRaw'>) => (await db.$queryRaw<Array<{ n: number }>>`SELECT
      (SELECT count(*) FROM pg_tables WHERE tablename = 'quality_plan_hand_copies')
      + (SELECT count(*) FROM information_schema.columns WHERE table_name = 'quality_plans' AND column_name = 'signing')
      + (SELECT count(*) FROM pg_type WHERE typname = 'QualityPlanSigning') AS n`)[0]!.n;
    const attempt = prisma.$transaction(async (tx) => {
      for (const statement of statements(ROLLBACK_118)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(ROLLBACK_116)) await tx.$executeRawUnsafe(statement);
      expect(Number(await shape(tx))).toBe(0);
      // Safe to run twice.
      for (const statement of statements(ROLLBACK_116)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(MIGRATION_116)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(MIGRATION_118)) await tx.$executeRawUnsafe(statement);
      expect(Number(await shape(tx))).toBe(3);
      throw new LookedOnly();
    }, { timeout: 30_000 });
    await expect(attempt).rejects.toBeInstanceOf(LookedOnly);
    expect(Number(await shape(prisma))).toBe(3);
  });

  it('rolls migrations 114 and 112 back and forward again, inside a transaction it then undoes', async () => {
    const table = async (db: Pick<typeof prisma, '$queryRaw'>) =>
      (await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_name = 'quality_step_send_backs'`)[0]!.n;
    const guard = async (db: Pick<typeof prisma, '$queryRaw'>) =>
      (await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM pg_trigger WHERE tgname = 'quality_step_send_backs_no_truncate'`)[0]!.n;
    const attempt = prisma.$transaction(async (tx) => {
      for (const statement of statements(ROLLBACK_114)) await tx.$executeRawUnsafe(statement);
      expect(await guard(tx)).toBe(0);
      for (const statement of statements(ROLLBACK_114)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(MIGRATION_114)) await tx.$executeRawUnsafe(statement);
      expect(await guard(tx)).toBe(1);
      for (const statement of statements(ROLLBACK_114)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(ROLLBACK_112)) await tx.$executeRawUnsafe(statement);
      expect(await table(tx)).toBe(0);
      for (const statement of statements(ROLLBACK_112)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(MIGRATION_112)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(MIGRATION_114)) await tx.$executeRawUnsafe(statement);
      expect(await table(tx)).toBe(1);
      expect(await guard(tx)).toBe(1);
      throw new LookedOnly();
    }, { timeout: 30_000 });
    await expect(attempt).rejects.toBeInstanceOf(LookedOnly);
    expect(await table(prisma)).toBe(1);
  });

  it('rolls migration 98 back and forward again, inside a transaction it then undoes', async () => {
    const column = async (db: Pick<typeof prisma, '$queryRaw'>) =>
      (await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'quality_plan_sign_offs' AND column_name = 'remark'`)[0]!.n;
    const signOffs = async (db: Pick<typeof prisma, '$queryRaw'>) => (await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM quality_plan_sign_offs`)[0]!.n;
    const kept = await signOffs(prisma);
    const attempt = prisma.$transaction(async (tx) => {
      for (const statement of statements(ROLLBACK_98)) await tx.$executeRawUnsafe(statement);
      expect(await column(tx)).toBe(0);
      // The clearances stay; only their remarks go.
      expect(await signOffs(tx)).toBe(kept);
      for (const statement of statements(ROLLBACK_98)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(MIGRATION_98)) await tx.$executeRawUnsafe(statement);
      expect(await column(tx)).toBe(1);
      throw new LookedOnly();
    }, { timeout: 30_000 });
    await expect(attempt).rejects.toBeInstanceOf(LookedOnly);
    expect(await column(prisma)).toBe(1);
  });

  it('rolls migration 92 back and forward again, inside a transaction it then undoes', async () => {
    const tables = async (db: Pick<typeof prisma, '$queryRaw'>) =>
      (await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM pg_tables WHERE tablename IN ('quality_plan_sign_offs', 'client_project_access')`)[0]!.n;
    const remark = async (db: Pick<typeof prisma, '$queryRaw'>) =>
      (await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'quality_plan_sign_offs' AND column_name = 'remark'`)[0]!.n;
    const attempt = prisma.$transaction(async (tx) => {
      // Newest first: 98 (the remarks) before 92, and forward again 92 then 98, so the schema is the one in use.
      for (const statement of statements(ROLLBACK_98)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(ROLLBACK_92)) await tx.$executeRawUnsafe(statement);
      expect(await tables(tx)).toBe(0);
      for (const statement of statements(ROLLBACK_92)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(MIGRATION_92)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(MIGRATION_98)) await tx.$executeRawUnsafe(statement);
      expect(await tables(tx)).toBe(2);
      expect(await remark(tx)).toBe(1);
      throw new LookedOnly();
    }, { timeout: 30_000 });
    await expect(attempt).rejects.toBeInstanceOf(LookedOnly);
    expect(await tables(prisma)).toBe(2);
  });

  it('rolls migration 86 back and forward again, inside a transaction it then undoes', async () => {
    const table = async (db: Pick<typeof prisma, '$queryRaw'>) =>
      (await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM pg_tables WHERE tablename = 'quality_plan_signed_copies'`)[0]!.n;
    // 92 dropped the table again (ADR-061): its rollback puts it back, and 86's takes it away.
    const attempt = prisma.$transaction(async (tx) => {
      for (const statement of statements(ROLLBACK_98)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(ROLLBACK_92)) await tx.$executeRawUnsafe(statement);
      expect(await table(tx)).toBe(1);
      for (const statement of statements(ROLLBACK_86)) await tx.$executeRawUnsafe(statement);
      expect(await table(tx)).toBe(0);
      for (const statement of statements(ROLLBACK_86)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(MIGRATION_86)) await tx.$executeRawUnsafe(statement);
      expect(await table(tx)).toBe(1);
      for (const statement of statements(MIGRATION_92)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(MIGRATION_98)) await tx.$executeRawUnsafe(statement);
      expect(await table(tx)).toBe(0);
      throw new LookedOnly();
    }, { timeout: 30_000 });
    await expect(attempt).rejects.toBeInstanceOf(LookedOnly);
    expect(await table(prisma)).toBe(0);
  });

  it('rolls migration 85 back and forward again, inside a transaction it then undoes', async () => {
    const columns = async (db: Pick<typeof prisma, '$queryRaw'>) =>
      (await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'quality_plans' AND column_name LIKE 'sent_back_%'`)[0]!.n;
    const attempt = prisma.$transaction(async (tx) => {
      for (const statement of statements(ROLLBACK_85)) await tx.$executeRawUnsafe(statement);
      expect(await columns(tx)).toBe(0);
      for (const statement of statements(ROLLBACK_85)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(MIGRATION_85)) await tx.$executeRawUnsafe(statement);
      expect(await columns(tx)).toBe(3);
      throw new LookedOnly();
    }, { timeout: 30_000 });
    await expect(attempt).rejects.toBeInstanceOf(LookedOnly);
    expect(await columns(prisma)).toBe(3);
  });

  it('rolls migration 77 back and forward again, inside a transaction it then undoes', async () => {
    const tables = async (db: Pick<typeof prisma, '$queryRaw'>) =>
      (await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM pg_tables WHERE tablename IN ('quality_plans', 'quality_plan_steps')`)[0]!.n;
    const grants = async (db: Pick<typeof prisma, '$queryRaw'>) =>
      (await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE p.code IN ('view:quality', 'manage:quality')`)[0]!.n;
    const before = await grants(prisma);
    const attempt = prisma.$transaction(async (tx) => {
      for (const statement of statements(ROLLBACK_118)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(ROLLBACK_117)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(ROLLBACK_116)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(ROLLBACK_114)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(ROLLBACK_112)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(ROLLBACK_99)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(ROLLBACK_92)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(ROLLBACK_87)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(ROLLBACK_86)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(ROLLBACK_82)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(ROLLBACK_81)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(ROLLBACK_80)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(ROLLBACK)) await tx.$executeRawUnsafe(statement);
      expect(await tables(tx)).toBe(0);
      expect(await grants(tx)).toBe(0);
      // Safe to run twice.
      for (const statement of statements(ROLLBACK)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(MIGRATION)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(MIGRATION_80)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(MIGRATION_83)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(MIGRATION_81)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(MIGRATION_82)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(MIGRATION_86)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(MIGRATION_87)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(MIGRATION_92)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(MIGRATION_99)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(MIGRATION_112)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(MIGRATION_114)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(MIGRATION_116)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(MIGRATION_117)) await tx.$executeRawUnsafe(statement);
      for (const statement of statements(MIGRATION_118)) await tx.$executeRawUnsafe(statement);
      expect(await tables(tx)).toBe(2);
      expect(await grants(tx)).toBeGreaterThanOrEqual(6);
      throw new LookedOnly();
    }, { timeout: 30_000 });
    await expect(attempt).rejects.toBeInstanceOf(LookedOnly);
    expect(await tables(prisma)).toBe(2);
    expect(await grants(prisma)).toBe(before);
  });
});
