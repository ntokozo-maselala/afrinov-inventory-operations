// Real-HTTP + real-database tests for the Request for Inspection
// (FORM-AFRI-QAS-008, ADR-063): raised by the Workshop Manager on a step of the
// plan in force with 48 hours' notice; the Quality Engineer prepares the
// Dimensional Inspection Report from it, its parts the request's items; the
// step's Quality clearance waits until that report is closed, which closes the
// request; the request prints, stays out of the data pack, and migration 94
// rolls back.
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';
import { pdfText } from '../src/test-support/pdf-text.js';

const ROLLBACK = resolve(process.cwd(), 'prisma/rollbacks/20260101000094_inspection_requests.sql');
const MIGRATION = resolve(process.cwd(), 'prisma/migrations/20260101000094_inspection_requests/migration.sql');
class LookedOnly extends Error {}
const statements = (file: string) => readFileSync(file, 'utf8').split(/;\s*$/m).map((s) => s.trim()).filter((s) => s.replace(/--.*$/gm, '').trim());

interface Rec {
  id: string; kind: string; number: string; status: string; title: string; fields: Record<string, unknown>;
  step: { id: string; number: string } | null;
  inspectionRequest: { id: string; number: string; status: string } | null;
  inspectionReports: Array<{ id: string; number: string; status: string }>;
  events: Array<{ action: string; data: unknown }>;
}
interface Step { id: string; number: string }
interface Plan { id: string; stages: Array<{ steps: Step[] }> }
interface ApiErrorBody { error: { code: string; message: string } }

/** A day N days from now, as the form takes it. */
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

describe('Requests for inspection over real HTTP', () => {
  const run = runId();
  const projectNumber = `AFRI-${parseInt(run, 16) + 61}`;
  const job = projectNumber.slice(5);
  let server: TestServer;
  let admin: ReturnType<typeof client>;
  let quality: ReturnType<typeof client>;
  let qualityToken: string;
  let workshop: ReturnType<typeof client>;
  let plan: Plan;
  const step = (n: string) => plan.stages.flatMap((s) => s.steps).find((s) => s.number === n)!;
  const record = (api: ReturnType<typeof client>, body: Record<string, unknown>) => api<Rec & ApiErrorBody>('POST', `/projects/${projectNumber}/quality-records`, body);
  const sign = (api: ReturnType<typeof client>, stepId: string, party: 'A' | 'B') => api<ApiErrorBody>('POST', `/quality-plan-steps/${stepId}/sign-offs`, { party });
  const items = [{ itemNo: 'AFRI-05CB-032-1C-000', description: 'Secondary Manifold' }, { itemNo: 'AFRI-05CB-032-1C-001', description: 'Nozzle' }];
  const requestBody = (extra: Record<string, unknown> = {}) => ({
    kind: 'INSPECTION_REQUEST', stepId: step('1.1').id,
    fields: { items, inspectionTypes: ['VISUAL', 'DIMENSIONAL'], proposedDate: inDays(3), inspectionRequired: 'Fit-up before welding' }, ...extra,
  });

  async function user(label: string, roles: string[]) {
    const email = `it-rfi-${label}-${run}@example.test`;
    const password = `It-${run}-rfi`;
    expect((await admin('POST', '/users', { email, name: `${label} ${run}`, password, roleNames: roles, mustChangePassword: false })).status).toBe(201);
    const token = await login(server.port, email, password);
    return { api: client(server.port, token), token };
  }

  beforeAll(async () => {
    server = await startServer();
    admin = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    ({ api: quality, token: qualityToken } = await user('quality', ['QUALITY_ENGINEER']));
    ({ api: workshop } = await user('workshop', ['WORKSHOP_MANAGER']));
    expect((await admin('POST', '/projects', { projectNumber, name: `Manifold ${run}`, client: 'Northam Platinum', status: 'ACTIVE' })).status).toBe(201);
    const made = await quality<Plan>('POST', `/projects/${projectNumber}/quality-plans`, { item: 'Hot Air Distribution Outlet Manifold', quantity: '90', clientOrderNumber: '4500606170', drawingNumber: 'AFRI-05CB-032-D002' });
    expect((await quality('PATCH', `/quality-plans/${made.body.id}`, { stages: [
      { name: 'Workshop Fabrication', steps: [{ description: 'Fit Up Inspection', workshopCheck: 'H', qualityCheck: 'H' }, { description: 'Final Inspection', workshopCheck: 'S', qualityCheck: 'V' }] },
    ] })).status).toBe(200);
    expect((await workshop('POST', `/quality-plans/${made.body.id}/approve`)).status).toBe(200);
    plan = (await quality<Plan>('GET', `/quality-plans/${made.body.id}`)).body;
  });

  afterAll(async () => {
    await prisma.qualityRecord.updateMany({ where: { projectNumber }, data: { inspectionRequestId: null } });
    await prisma.qualityRecord.deleteMany({ where: { projectNumber } });
    await prisma.qualityPlan.deleteMany({ where: { projectNumber } });
    await server?.close();
  });

  let request: Rec;

  it('is raised by the Workshop Manager on a step of the plan in force, with items, a type and 48 hours\' notice', async () => {
    // ADR-070: a Quality Engineer may raise one too, with the same 48 hours' notice.
    const qeEarly = await record(quality, requestBody({ fields: { items, inspectionTypes: ['VISUAL'], proposedDate: inDays(0) } }));
    expect(qeEarly.status).toBe(400);
    expect(qeEarly.body.error.message).toContain("48 hours' notice");
    expect((await record(workshop, requestBody({ stepId: null }))).body.error.message).toContain('Choose the step');
    const early = await record(workshop, requestBody({ fields: { items, inspectionTypes: ['VISUAL'], proposedDate: inDays(0) } }));
    expect(early.status).toBe(400);
    expect(early.body.error.message).toContain("48 hours' notice");
    expect((await record(workshop, requestBody({ fields: { items: [], inspectionTypes: ['VISUAL'], proposedDate: inDays(3) } }))).body.error.message).toContain('at least one item');
    expect((await record(workshop, requestBody({ fields: { items, inspectionTypes: [], proposedDate: inDays(3) } }))).body.error.message).toContain('type of inspection');
    expect((await record(workshop, requestBody({ fields: { items: [items[0], items[0]], inspectionTypes: ['VISUAL'], proposedDate: inDays(3) } }))).body.error.message).toContain('listed twice');
    expect((await record(workshop, requestBody({ indexItemKey: 'anything' }))).status).toBe(400);
    const res = await record(workshop, requestBody());
    expect(res.status).toBe(201);
    request = res.body;
    expect(request).toMatchObject({ number: `RFI-${job}-001`, status: 'OPEN', title: 'Request for inspection, 1.1 Fit Up Inspection', step: { number: '1.1' } });
    expect(request.fields).toMatchObject({
      to: 'Quality', company: 'Afrinov (Pty) Ltd', poNumber: '4500606170', operation: '1.1 Fit Up Inspection', point: 'HOLD',
      items, inspectionTypes: ['VISUAL', 'DIMENSIONAL'], contactPerson: `workshop ${run}`, requestedAs: 'WORKSHOP_MANAGER',
    });
    const waiting = (await quality<Array<{ number: string; waitingFor: string }>>('GET', '/quality-records/waiting')).body.find((w) => w.number === request.number);
    expect(waiting?.waitingFor).toContain('An inspection report');
  });

  it('holds the step\'s Quality clearance until the inspection is done, but not the workshop\'s', async () => {
    // Step 1.1 names no verification document: the workshop signs A while the inspection waits.
    expect((await sign(workshop, step('1.1').id, 'A')).status).toBe(201);
    const held = await sign(quality, step('1.1').id, 'B');
    expect(held.status).toBe(409);
    expect(held.body.error.message).toContain(`waits on ${request.number}`);
  });

  let report: Rec;

  it('has its report prepared by the Quality Engineer, once, the request\'s items as its parts', async () => {
    const ncr = (await record(workshop, { kind: 'NCR', fields: { description: 'Not a request' } })).body;
    expect((await record(quality, { kind: 'INSPECTION_REPORT', fields: { parts: [] } })).body.error.message).toContain('request for inspection');
    expect((await record(quality, { kind: 'INSPECTION_REPORT', inspectionRequestId: ncr.id })).status).toBe(400);
    // ADR-094: the Workshop Manager may prepare it for Quality (director-in-quality); someone in no Quality role may not.
    expect((await record(admin, { kind: 'INSPECTION_REPORT', inspectionRequestId: request.id })).status).toBe(403);
    const res = await record(quality, {
      kind: 'INSPECTION_REPORT', inspectionRequestId: request.id,
      // A part number sent is not taken: the request's items are the parts.
      fields: { parts: [{ partNo: 'CHANGED', name: 'Changed', features: [{ feature: 'Overall Length', nominal: '1045' }] }] },
    });
    expect(res.status).toBe(201);
    report = res.body;
    expect(report).toMatchObject({ number: `AFRI-02A-${job}-06-05-07-01`, step: { number: '1.1' }, inspectionRequest: { id: request.id, number: request.number } });
    const parts = report.fields.parts as Array<{ partNo: string; name: string; features: Array<{ feature: string }> }>;
    expect(parts.map((p) => [p.partNo, p.name])).toEqual(items.map((i) => [i.itemNo, i.description]));
    expect(parts[0]!.features.map((f) => f.feature)).toEqual(['Overall Length']);
    // The second item starts with rows A to L blank, as the paper (ADR-059).
    expect(parts[1]!.features).toHaveLength(12);
    expect((await record(quality, { kind: 'INSPECTION_REPORT', inspectionRequestId: request.id })).status).toBe(409);
    const patched = await quality<Rec>('PATCH', `/quality-records/${report.id}`, { fields: { parts: [{ partNo: 'X', name: 'Y', features: [{ feature: 'Hole Distance' }] }] } });
    expect(patched.status).toBe(200);
    expect((patched.body.fields.parts as Array<{ partNo: string; features: Array<{ feature: string }> }>).map((p) => p.partNo)).toEqual(items.map((i) => i.itemNo));
    // The request stands as the report was prepared from it.
    expect((await workshop<ApiErrorBody>('PATCH', `/quality-records/${request.id}`, { fields: { inspectionRequired: 'Changed' } })).status).toBe(409);
    expect((await workshop<ApiErrorBody>('POST', `/quality-records/${request.id}/actions`, { action: 'WITHDRAW', note: 'Not needed' })).status).toBe(409);
    const got = await quality<Rec>('GET', `/quality-records/${request.id}`);
    expect(got.body.inspectionReports.map((x) => x.number)).toEqual([report.number]);
    expect(got.body.events.map((e) => e.action)).toEqual(['REQUEST', 'REPORT_PREPARED']);
    const listed = await quality<Array<{ number: string; reportPrepared?: boolean }>>('GET', `/projects/${projectNumber}/quality-records?kind=INSPECTION_REQUEST`);
    expect(listed.body.find((x) => x.number === request.number)?.reportPrepared).toBe(true);
    const waiting = (await quality<Array<{ number: string }>>('GET', '/quality-records/waiting')).body.map((w) => w.number);
    expect(waiting).not.toContain(request.number);
  });

  it('is closed when its report is, and the step\'s Quality clearance may then be given', async () => {
    // ADR-064: measured and signed on screen; an internal report closes on the Workshop Manager's approval.
    const submitted = await quality<Rec>('POST', `/quality-records/${report.id}/actions`, { action: 'SUBMIT', data: { parts: [
      { features: [{ feature: 'Hole Distance', measured: 'Correct', judged: 'PASS' }] },
      { features: [{ feature: 'Overall length', nominal: '90', tolerance: '±1', measured: '90.4' }] },
    ] } });
    expect(submitted.body.status).toBe('PENDING');
    expect((await sign(quality, step('1.1').id, 'B')).status).toBe(409);
    expect((await quality('POST', `/quality-records/${report.id}/actions`, { action: 'REVIEW' })).status).toBe(200);
    const closed = await workshop<Rec>('POST', `/quality-records/${report.id}/actions`, { action: 'APPROVE' });
    expect(closed.body.status).toBe('CLOSED');
    const after = await quality<Rec>('GET', `/quality-records/${request.id}`);
    expect(after.body.status).toBe('CLOSED');
    expect(after.body.events.at(-1)).toMatchObject({ action: 'INSPECTED', data: { report: report.number } });
    expect((await sign(quality, step('1.1').id, 'B')).status).toBe(201);
    // Inspected, it no longer takes a report.
    expect((await record(quality, { kind: 'INSPECTION_REPORT', inspectionRequestId: request.id })).status).toBe(409);
  });

  it('prints on FORM-AFRI-QAS-008, and stays out of the data pack', async () => {
    const res = await fetch(`http://127.0.0.1:${server.port}/api/v1/quality-records/${request.id}/print`, { headers: { authorization: `Bearer ${qualityToken}` } });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(Buffer.from(await res.arrayBuffer()).subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const over = await quality<{ outside: Array<{ number: string }>; items: Array<{ records: Array<{ number: string }> }> }>('GET', `/projects/${projectNumber}/data-pack`);
    const numbers = [...over.body.outside, ...over.body.items.flatMap((i) => i.records)].map((r) => r.number);
    expect(numbers).toContain(report.number);
    expect(numbers).not.toContain(request.number);
  });

  it('is raised by a Quality Engineer too, kept and printed as theirs (ADR-070)', async () => {
    const res = await record(quality, requestBody({ stepId: step('1.2').id }));
    expect(res.status).toBe(201);
    expect(res.body.fields).toMatchObject({ contactPerson: `quality ${run}`, requestedAs: 'QUALITY_ENGINEER' });
    const pdf = await fetch(`http://127.0.0.1:${server.port}/api/v1/quality-records/${res.body.id}/print`, { headers: { authorization: `Bearer ${qualityToken}` } });
    expect(pdf.status).toBe(200);
    expect(pdfText(Buffer.from(await pdf.arrayBuffer()))).toContain(`quality ${run}, Quality Engineer`);
    // Its report is prepared from it as from any request.
    expect((await record(quality, { kind: 'INSPECTION_REPORT', inspectionRequestId: res.body.id, fields: { variant: 'EXTERNAL' } })).status).toBe(201);
  });

  it('rolls migration 94 back and forward again, inside a transaction it then undoes', async () => {
    const column = async (db: Pick<typeof prisma, '$queryRaw'>) =>
      (await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'quality_records' AND column_name = 'inspection_request_id'`)[0]!.n;
    const requests = async (db: Pick<typeof prisma, '$queryRaw'>) =>
      (await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM quality_records WHERE kind::text = 'INSPECTION_REQUEST'`)[0]!.n;
    const attempt = prisma.$transaction(async (tx) => {
      for (const s of statements(ROLLBACK)) await tx.$executeRawUnsafe(s);
      expect(await column(tx)).toBe(0);
      expect(await requests(tx)).toBe(0);
      // The report stays, no longer naming a request.
      expect((await tx.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM quality_records WHERE number = ${report.number}`)[0]!.n).toBe(1);
      for (const s of statements(ROLLBACK)) await tx.$executeRawUnsafe(s);
      for (const s of statements(MIGRATION)) await tx.$executeRawUnsafe(s);
      expect(await column(tx)).toBe(1);
      throw new LookedOnly();
    }, { timeout: 30_000 });
    await expect(attempt).rejects.toBeInstanceOf(LookedOnly);
    expect(await column(prisma)).toBe(1);
    expect(await requests(prisma)).toBeGreaterThan(0);
  });
});
