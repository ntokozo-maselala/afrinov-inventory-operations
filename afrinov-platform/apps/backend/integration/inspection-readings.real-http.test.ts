// Real-HTTP + real-database tests for a Dimensional Inspection Report measured
// and signed on screen (ADR-064): the Quality Engineer saves and submits the
// readings; a reading out of tolerance rejects its part and raises an NCR; an
// internal report is reviewed by a Quality Engineer and approved by the
// Workshop Manager, an external one is done once submitted; either may be sent
// back; it takes no signed copy; approving it closes its request; and migration
// 94 rolls back.
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';

const ROLLBACK = resolve(process.cwd(), 'prisma/rollbacks/20260101000095_inspection_readings.sql');
const MIGRATION = resolve(process.cwd(), 'prisma/migrations/20260101000095_inspection_readings/migration.sql');
class LookedOnly extends Error {}
const statements = (file: string) => readFileSync(file, 'utf8').split(/;\s*$/m).map((s) => s.trim()).filter((s) => s.replace(/--.*$/gm, '').trim());

interface Row { feature: string; nominal: string; tolerance: string; measured?: string; judged?: string; result?: string; addedOnFloor?: boolean }
interface Part { partNo: string; name: string; features: Row[]; disposition?: string; ncrRef?: string | null }
interface Rec {
  id: string; kind: string; number: string; status: string; fields: Record<string, unknown> & { parts?: Part[]; signatures?: Record<string, { by: string }> };
  events: Array<{ action: string; data: unknown }>;
}
interface Step { id: string; number: string }
interface Plan { id: string; stages: Array<{ steps: Step[] }> }
interface ApiErrorBody { error: { code: string; message: string } }

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

describe('Inspection readings over real HTTP', () => {
  const run = runId();
  const projectNumber = `AFRI-${parseInt(run, 16) + 62}`;
  let server: TestServer;
  let admin: ReturnType<typeof client>;
  let quality: ReturnType<typeof client>;
  let qualityToken: string;
  let quality2: ReturnType<typeof client>;
  let workshop: ReturnType<typeof client>;
  let plan: Plan;
  const step = (n: string) => plan.stages.flatMap((s) => s.steps).find((s) => s.number === n)!;
  const record = (api: ReturnType<typeof client>, body: Record<string, unknown>) => api<Rec & ApiErrorBody>('POST', `/projects/${projectNumber}/quality-records`, body);
  const act = (api: ReturnType<typeof client>, id: string, body: Record<string, unknown>) => api<Rec & ApiErrorBody>('POST', `/quality-records/${id}/actions`, body);
  const get = async (id: string) => (await quality<Rec>('GET', `/quality-records/${id}`)).body;

  async function user(label: string, roles: string[]) {
    const email = `it-dir-${label}-${run}@example.test`;
    const password = `It-${run}-dir`;
    expect((await admin('POST', '/users', { email, name: `${label} ${run}`, password, roleNames: roles, mustChangePassword: false })).status).toBe(201);
    const token = await login(server.port, email, password);
    return { api: client(server.port, token), token };
  }

  /** A request on a step, and the report prepared from it with what to measure. */
  async function reportOn(stepNumber: string, variant: 'INTERNAL' | 'EXTERNAL') {
    const request = (await record(workshop, { kind: 'INSPECTION_REQUEST', stepId: step(stepNumber).id, fields: {
      items: [{ itemNo: 'AFRI-05CB-032-1C-000', description: 'Secondary Manifold' }], inspectionTypes: ['DIMENSIONAL'], proposedDate: inDays(3),
    } })).body;
    const report = (await record(quality, { kind: 'INSPECTION_REPORT', inspectionRequestId: request.id, fields: { variant, parts: [{ features: [
      { feature: 'Overall length', nominal: '1038', tolerance: '±2' }, { feature: 'Hole distance from top', nominal: '7', tolerance: '±0.5' }, { feature: '' },
    ] }] } })).body;
    return { request, report };
  }
  const readings = (a: string, b: string, extra: Row[] = []) => [{ features: [
    { feature: 'Overall length', nominal: '1038', tolerance: '±2', measured: a }, { feature: 'Hole distance from top', nominal: '7', tolerance: '±0.5', measured: b }, { feature: '' }, ...extra,
  ] }];

  beforeAll(async () => {
    server = await startServer();
    admin = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    ({ api: quality, token: qualityToken } = await user('quality', ['QUALITY_ENGINEER']));
    ({ api: quality2 } = await user('quality2', ['QUALITY_ENGINEER']));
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

  let internal: { request: Rec; report: Rec };

  it('takes the readings from the Quality Engineer, never from someone in no Quality role, and refuses a signed copy', async () => {
    internal = await reportOn('1.1', 'INTERNAL');
    const { report } = internal;
    // ADR-094: the Workshop Manager measures one for Quality (director-in-quality); someone in no Quality role doesn't.
    expect((await act(admin, report.id, { action: 'MEASURE', data: { parts: readings('1038.5', '') } })).status).toBe(403);
    const saved = await act(quality, report.id, { action: 'MEASURE', data: { parts: readings('1038.5', '') } });
    expect(saved.status).toBe(200);
    expect(saved.body.fields.parts![0]!.features.map((f) => f.measured ?? null)).toEqual(['1038.5', null, null]);
    // The part's number and name stay the request's item.
    expect(saved.body.fields.parts![0]!.partNo).toBe('AFRI-05CB-032-1C-000');
    const scan = await PDFDocument.create(); scan.addPage([595, 842]);
    const up = await fetch(`http://127.0.0.1:${server.port}/api/v1/quality-records/${report.id}/signed-copy`, {
      method: 'POST', headers: { authorization: `Bearer ${qualityToken}`, 'content-type': 'application/octet-stream', 'x-file-name': 'signed.pdf' }, body: new Uint8Array(await scan.save()),
    });
    expect(up.status).toBe(400);
  });

  it('submits only every row measured and judged; an out-of-tolerance part is rejected and raises its NCR', async () => {
    const { report } = internal;
    const missing = await act(quality, report.id, { action: 'SUBMIT', data: { parts: readings('1038.5', '') } });
    expect(missing.status).toBe(400);
    expect(missing.body.error.message).toContain('Enter the reading of row B');
    const unjudged = await act(quality, report.id, { action: 'SUBMIT', data: { parts: readings('1038.5', '7.8', [{ feature: 'Thread M12', nominal: 'M12', tolerance: 'Go / No-go', measured: 'OK' }]) } });
    expect(unjudged.body.error.message).toContain('passes or fails');
    const res = await act(quality, report.id, { action: 'SUBMIT', data: { parts: readings('1038.5', '7.8', [{ feature: 'Thread M12', nominal: 'M12', tolerance: 'Go / No-go', measured: 'OK', judged: 'PASS' }]) } });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('PENDING');
    const part = res.body.fields.parts![0]!;
    // The blank row is dropped; the row added while measuring is kept and marked.
    expect(part.features.map((f) => [f.feature, f.result])).toEqual([['Overall length', 'IN'], ['Hole distance from top', 'OUT'], ['Thread M12', 'PASS']]);
    expect(part.features[2]!.addedOnFloor).toBe(true);
    expect(part.disposition).toBe('REJECTED');
    expect(part.ncrRef).toMatch(/^NCR-/);
    expect(res.body.fields.signatures!.CREATED!.by).toBe(`quality ${run}`);
    const ncrs = (await quality<Array<{ number: string; status: string }>>('GET', `/projects/${projectNumber}/quality-records?kind=NCR`)).body;
    expect(ncrs.map((n) => n.number)).toEqual([part.ncrRef]);
    const ncr = (await quality<Array<{ id: string }>>('GET', `/projects/${projectNumber}/quality-records?kind=NCR`)).body[0]!;
    expect((await get(ncr.id)).fields).toMatchObject({ documentReference: report.number, sources: ['QUALITY'] });
    expect((await get(ncr.id)).fields.description).toContain('measured 7.8 against 7 ±0.5');
    // Submitted, it is what is reviewed: no more readings or changes.
    expect((await act(quality, report.id, { action: 'MEASURE', data: { parts: readings('1', '1') } })).status).toBe(409);
    expect((await quality('PATCH', `/quality-records/${report.id}`, { fields: { description: 'Changed' } })).status).toBe(409);
  });

  it('is sent back with a reason, keeping its readings and NCR, and submitted again without a second NCR', async () => {
    const { report } = internal;
    expect((await act(quality2, report.id, { action: 'SEND_BACK' })).status).toBe(400);
    const back = await act(quality2, report.id, { action: 'SEND_BACK', note: 'Measure B again with the height gauge' });
    expect(back.body.status).toBe('OPEN');
    expect(back.body.fields.signatures).toBeUndefined();
    expect(back.body.fields.parts![0]!.ncrRef).toMatch(/^NCR-/);
    expect(back.body.fields.parts![0]!.features[1]!.measured).toBe('7.8');
    const again = await act(quality, report.id, { action: 'SUBMIT' });
    expect(again.body.status).toBe('PENDING');
    expect((await quality<Array<{ number: string }>>('GET', `/projects/${projectNumber}/quality-records?kind=NCR`)).body).toHaveLength(1);
  });

  it('is reviewed by a Quality Engineer, then approved by the Workshop Manager, which closes its request', async () => {
    const { report, request } = internal;
    expect((await act(workshop, report.id, { action: 'APPROVE' })).status).toBe(409);
    expect((await act(workshop, report.id, { action: 'REVIEW' })).status).toBe(403);
    expect((await act(quality2, report.id, { action: 'REVIEW' })).status).toBe(200);
    expect((await act(quality2, report.id, { action: 'REVIEW' })).status).toBe(409);
    // Reviewed, only the Workshop Manager sends it back.
    expect((await act(quality, report.id, { action: 'SEND_BACK', note: 'Again' })).status).toBe(403);
    expect((await act(quality, report.id, { action: 'APPROVE' })).status).toBe(403);
    const done = await act(workshop, report.id, { action: 'APPROVE' });
    expect(done.body.status).toBe('CLOSED');
    expect(Object.fromEntries(Object.entries(done.body.fields.signatures!).map(([k, v]) => [k, v.by]))).toEqual({ CREATED: `quality ${run}`, REVIEWED: `quality2 ${run}`, APPROVED: `workshop ${run}` });
    expect((await get(request.id)).status).toBe('CLOSED');
    expect((await get(report.id)).events.map((e) => e.action)).toEqual(['PREPARE', 'MEASURE', 'NCR_RAISED', 'SUBMIT', 'SEND_BACK', 'SUBMIT', 'REVIEW', 'APPROVE']);
    const pdf = await fetch(`http://127.0.0.1:${server.port}/api/v1/quality-records/${report.id}/print`, { headers: { authorization: `Bearer ${qualityToken}` } });
    expect(pdf.status).toBe(200);
    expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  it('is done once submitted when external: the Quality Engineer\'s signature only', async () => {
    const { report, request } = await reportOn('1.2', 'EXTERNAL');
    const res = await act(quality, report.id, { action: 'SUBMIT', data: { parts: readings('1037', '7.2') } });
    expect(res.body.status).toBe('CLOSED');
    expect(res.body.fields.parts![0]!.disposition).toBe('ACCEPTED');
    expect(Object.keys(res.body.fields.signatures!)).toEqual(['CREATED']);
    expect((await get(request.id)).status).toBe('CLOSED');
    expect((await act(quality, report.id, { action: 'REVIEW' })).status).toBe(400);
  });

  it('keeps the NCR the server raised, whatever reference an edit sends in', async () => {
    // A report whose rejected part has raised its NCR, sent back: the edit can't swap that NCR for another.
    const { report } = await reportOn('1.2', 'INTERNAL');
    const res = await act(quality, report.id, { action: 'SUBMIT', data: { parts: readings('1038', '9') } });
    const raised = res.body.fields.parts![0]!.ncrRef!;
    expect(raised).toMatch(/^NCR-/);
    expect((await act(quality2, report.id, { action: 'SEND_BACK', note: 'Measure B again' })).body.status).toBe('OPEN');
    const edited = await quality<Rec>('PATCH', `/quality-records/${report.id}`, { fields: { variant: 'INTERNAL', parts: [{ ...readings('1038', '9')[0]!, ncrRef: 'NCR-MADE-UP' }] } });
    expect(edited.status).toBe(200);
    expect(edited.body.fields.parts![0]!.ncrRef).toBe(raised);
  });

  it('rolls migration 95 back and forward again, inside a transaction it then undoes', async () => {
    const pending = (await reportOn('1.1', 'INTERNAL')).report;
    expect((await act(quality, pending.id, { action: 'SUBMIT', data: { parts: readings('1038', '7') } })).body.status).toBe('PENDING');
    const statusOf = async (db: Pick<typeof prisma, '$queryRaw'>) => (await db.$queryRaw<Array<{ s: string }>>`SELECT status::text AS s FROM quality_records WHERE id = ${pending.id}`)[0]!.s;
    const attempt = prisma.$transaction(async (tx) => {
      for (const s of statements(ROLLBACK)) await tx.$executeRawUnsafe(s);
      expect(await statusOf(tx)).toBe('OPEN');
      for (const s of statements(ROLLBACK)) await tx.$executeRawUnsafe(s);
      for (const s of statements(MIGRATION)) await tx.$executeRawUnsafe(s);
      throw new LookedOnly();
    }, { timeout: 30_000 });
    await expect(attempt).rejects.toBeInstanceOf(LookedOnly);
    expect(await statusOf(prisma)).toBe('PENDING');
  });
});
