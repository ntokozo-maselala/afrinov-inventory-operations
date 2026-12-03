// Real-HTTP + real-database tests for the Hydraulic Cylinder Test Report Sheet
// (ADR-064): prepared by the Quality Engineer from a request asking for a
// pressure test, one sheet per cylinder; entered and submitted on screen, a
// failed cylinder (any pressure drop among the reasons) raising its NCR;
// released by the Workshop supervisor on the printed sheet, whose scan closes
// it; a request asking for both reports closes once both are closed; and
// migration 94 rolls back.
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';

const ROLLBACK = resolve(process.cwd(), 'prisma/rollbacks/20260101000094_cylinder_tests.sql');
const MIGRATION = resolve(process.cwd(), 'prisma/migrations/20260101000094_cylinder_tests/migration.sql');
class LookedOnly extends Error {}
const statements = (file: string) => readFileSync(file, 'utf8').split(/;\s*$/m).map((s) => s.trim()).filter((s) => s.replace(/--.*$/gm, '').trim());

interface Sheet { serialNo: string; result?: string; failures?: string[]; ncrRef?: string | null }
interface Rec {
  id: string; kind: string; number: string; status: string; fields: Record<string, unknown> & { sheets?: Sheet[]; signatures?: { technician?: { name: string }; verified?: { by: string } } };
  events: Array<{ action: string; data: unknown }>;
}
interface Step { id: string; number: string }
interface Plan { id: string; stages: Array<{ steps: Step[] }> }
interface ApiErrorBody { error: { code: string; message: string } }

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const CHECKS = ['FULL_STROKE', 'ROD_CONDITION', 'NO_ROD_DAMAGE', 'SEALS', 'SMOOTH_OPERATION', 'NO_LEAKAGE', 'NO_STRUCTURAL_FAILURE', 'TEST_COMPLETED', 'APPROVED_FOR_SERVICE'];
const tested = (drop: string) => ({
  cylinderType: 'SINGLE_ACTING', bore: '82', rod: '80', stroke: '230', operatingPressure: '4', testPressure: '10', hydraulicFluid: 'ISO VG 46',
  cycles: [{ extendPressure: '10', strokeAchieved: '230', leakage: false, remarks: '' }],
  staticTest: { testPressure: '10', holdTime: '20 min', pressureDrop: drop, leakage: false, rodMovement: 'SMOOTH' },
  checks: Object.fromEntries(CHECKS.map((k) => [k, { ok: true, remarks: '' }])),
});

describe('Hydraulic cylinder tests over real HTTP', () => {
  const run = runId();
  const projectNumber = `AFRI-${parseInt(run, 16) + 64}`;
  let server: TestServer;
  let admin: ReturnType<typeof client>;
  let quality: ReturnType<typeof client>;
  let qualityToken: string;
  let workshop: ReturnType<typeof client>;
  let plan: Plan;
  const step = (n: string) => plan.stages.flatMap((s) => s.steps).find((s) => s.number === n)!;
  const record = (api: ReturnType<typeof client>, body: Record<string, unknown>) => api<Rec & ApiErrorBody>('POST', `/projects/${projectNumber}/quality-records`, body);
  const act = (api: ReturnType<typeof client>, id: string, body: Record<string, unknown>) => api<Rec & ApiErrorBody>('POST', `/quality-records/${id}/actions`, body);
  const get = async (id: string) => (await quality<Rec>('GET', `/quality-records/${id}`)).body;
  const signedRelease = async (id: string) => {
    const doc = await PDFDocument.create(); doc.addPage([595, 842]);
    return fetch(`http://127.0.0.1:${server.port}/api/v1/quality-records/${id}/signed-copy`, {
      method: 'POST', headers: { authorization: `Bearer ${qualityToken}`, 'content-type': 'application/octet-stream', 'x-file-name': 'release.pdf' }, body: new Uint8Array(await doc.save()),
    });
  };
  const request = (types: string[], items = [{ itemNo: 'AFRI-1420 i', description: 'Cylinder' }, { itemNo: 'AFRI-1420 ii', description: 'Cylinder' }]) =>
    record(workshop, { kind: 'INSPECTION_REQUEST', stepId: step('1.1').id, fields: { items, inspectionTypes: types, proposedDate: inDays(3) } });

  async function user(label: string, roles: string[]) {
    const email = `it-hct-${label}-${run}@example.test`;
    const password = `It-${run}-hct`;
    expect((await admin('POST', '/users', { email, name: `${label} ${run}`, password, roleNames: roles, mustChangePassword: false })).status).toBe(201);
    const token = await login(server.port, email, password);
    return { api: client(server.port, token), token };
  }

  beforeAll(async () => {
    server = await startServer();
    admin = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    ({ api: quality, token: qualityToken } = await user('quality', ['QUALITY_ENGINEER']));
    ({ api: workshop } = await user('workshop', ['WORKSHOP_MANAGER']));
    expect((await admin('POST', '/projects', { projectNumber, name: `Cylinders ${run}`, client: 'Northam Platinum', status: 'ACTIVE' })).status).toBe(201);
    const made = await quality<Plan>('POST', `/projects/${projectNumber}/quality-plans`, { item: 'Hydraulic cylinders', quantity: '2', clientOrderNumber: '4500606170', drawingNumber: 'AFRI-1420-D001' });
    expect((await quality('PATCH', `/quality-plans/${made.body.id}`, { stages: [
      { name: 'Testing', steps: [{ description: 'Hydraulic Test', workshopCheck: 'H', qualityCheck: 'H' }, { description: 'Final Inspection', workshopCheck: 'S', qualityCheck: 'V' }] },
    ] })).status).toBe(200);
    expect((await workshop('POST', `/quality-plans/${made.body.id}/approve`)).status).toBe(200);
    plan = (await quality<Plan>('GET', `/quality-plans/${made.body.id}`)).body;
  });

  afterAll(async () => {
    await prisma.qualityRecord.updateMany({ where: { projectNumber }, data: { inspectionRequestId: null } });
    await prisma.qualityRecord.deleteMany({ where: { projectNumber } });
    await prisma.dataPackIndex.deleteMany({ where: { projectNumber } });
    await prisma.qualityPlan.deleteMany({ where: { projectNumber } });
    await server?.close();
  });

  let both: Rec;
  let testRec: Rec;
  let dimensional: Rec;

  it('is prepared by the Quality Engineer only from a request asking for a pressure test, beside its dimensional report', async () => {
    const visual = (await request(['VISUAL'])).body;
    expect((await record(quality, { kind: 'CYLINDER_TEST', inspectionRequestId: visual.id })).body.error.message).toContain("doesn't ask for a pressure test");
    const onlyPressure = (await request(['PRESSURE_TEST'])).body;
    expect((await record(quality, { kind: 'INSPECTION_REPORT', inspectionRequestId: onlyPressure.id })).body.error.message).toContain('asks only for a pressure test');
    both = (await request(['DIMENSIONAL', 'PRESSURE_TEST'])).body;
    expect((await get(both.id)) as unknown as { reportsAsked: string[] }).toMatchObject({ reportsAsked: ['INSPECTION_REPORT', 'CYLINDER_TEST'] });
    expect((await record(workshop, { kind: 'CYLINDER_TEST', inspectionRequestId: both.id })).status).toBe(403);
    const res = await record(quality, { kind: 'CYLINDER_TEST', inspectionRequestId: both.id, fields: { sheets: [{ ...tested('0'), serialNo: 'CHANGED' }] } });
    expect(res.status).toBe(201);
    testRec = res.body;
    expect(testRec.number).toMatch(/^HCT-\d+-001$/);
    // One sheet per cylinder, its serial number the request's item.
    expect(testRec.fields.sheets!.map((s) => s.serialNo)).toEqual(['AFRI-1420 i', 'AFRI-1420 ii']);
    expect((await record(quality, { kind: 'CYLINDER_TEST', inspectionRequestId: both.id })).status).toBe(409);
    dimensional = (await record(quality, { kind: 'INSPECTION_REPORT', inspectionRequestId: both.id, fields: { variant: 'EXTERNAL', parts: [{ features: [{ feature: 'Overall length', nominal: '500', tolerance: '±1' }] }, { features: [{ feature: 'Overall length', nominal: '500', tolerance: '±1' }] }] } })).body;
    expect(dimensional.status).toBe('OPEN');
    const listed = (await quality<Array<{ number: string; reportsPrepared: string[]; reportPrepared: boolean }>>('GET', `/projects/${projectNumber}/quality-records?kind=INSPECTION_REQUEST`)).body.find((x) => x.number === both.number)!;
    expect(listed.reportsPrepared.sort()).toEqual(['CYLINDER_TEST', 'INSPECTION_REPORT']);
    expect(listed.reportPrepared).toBe(true);
  });

  it('is submitted only complete; any pressure drop fails a cylinder and raises its NCR', async () => {
    expect((await signedRelease(testRec.id)).status).toBe(409);
    expect((await act(workshop, testRec.id, { action: 'MEASURE', data: { sheets: [tested('0'), tested('0')] } })).status).toBe(403);
    expect((await act(quality, testRec.id, { action: 'MEASURE', data: { sheets: [tested('0'), tested('0.5')] } })).status).toBe(200);
    expect((await act(quality, testRec.id, { action: 'SUBMIT' })).body.error.message).toContain('hydraulic technician');
    const incomplete = await act(quality, testRec.id, { action: 'SUBMIT', data: { technician: 'S. Phiri', sheets: [tested('0'), { ...tested('0.5'), hydraulicFluid: '' }] } });
    expect(incomplete.body.error.message).toContain('AFRI-1420 ii: the hydraulic fluid');
    const res = await act(quality, testRec.id, { action: 'SUBMIT', data: { technician: 'S. Phiri', testDate: '2026-10-28', sheets: [tested('0'), tested('0.5')] } });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('PENDING');
    const [i, ii] = res.body.fields.sheets!;
    expect(i).toMatchObject({ result: 'PASS', failures: [] });
    expect(ii).toMatchObject({ result: 'FAIL', failures: ['the pressure dropped 0.5 bar in the static test'] });
    expect(ii!.ncrRef).toMatch(/^NCR-/);
    expect(res.body.fields.signatures).toMatchObject({ technician: { name: 'S. Phiri' }, verified: { by: `quality ${run}` } });
    const ncrs = (await quality<Array<{ number: string }>>('GET', `/projects/${projectNumber}/quality-records?kind=NCR`)).body;
    expect(ncrs.map((n) => n.number)).toEqual([ii!.ncrRef]);
    expect((await act(quality, testRec.id, { action: 'MEASURE', data: { sheets: [tested('0'), tested('0')] } })).status).toBe(409);
  });

  it('is sent back with a reason, keeping its NCR, and submitted again without a second one', async () => {
    expect((await act(quality, testRec.id, { action: 'SEND_BACK' })).status).toBe(400);
    const back = await act(quality, testRec.id, { action: 'SEND_BACK', note: 'Retest AFRI-1420 ii after resealing' });
    expect(back.body.status).toBe('OPEN');
    expect(back.body.fields.signatures).toBeUndefined();
    expect(back.body.fields.sheets![1]!.ncrRef).toMatch(/^NCR-/);
    expect((await act(quality, testRec.id, { action: 'SUBMIT' })).body.status).toBe('PENDING');
    expect((await quality<Array<{ number: string }>>('GET', `/projects/${projectNumber}/quality-records?kind=NCR`)).body).toHaveLength(1);
  });

  it('prints for the Workshop supervisor, and closes on the signed release; its request waits for the dimensional report too', async () => {
    const pdf = await fetch(`http://127.0.0.1:${server.port}/api/v1/quality-records/${testRec.id}/print`, { headers: { authorization: `Bearer ${qualityToken}` } });
    expect(pdf.status).toBe(200);
    expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect((await signedRelease(testRec.id)).status).toBe(201);
    expect((await get(testRec.id)).status).toBe('CLOSED');
    expect((await signedRelease(testRec.id)).status).toBe(409);
    let req = await get(both.id);
    expect(req.status).toBe('OPEN');
    expect(req.events.at(-1)).toMatchObject({ action: 'REPORT_CLOSED', data: { report: testRec.number } });
    // The dimensional report (external) closes on submission, and with it the request.
    const closed = await act(quality, dimensional.id, { action: 'SUBMIT', data: { parts: [{ features: [{ feature: 'Overall length', nominal: '500', tolerance: '±1', measured: '500.2' }] }, { features: [{ feature: 'Overall length', nominal: '500', tolerance: '±1', measured: '499.9' }] }] } });
    expect(closed.body.status).toBe('CLOSED');
    req = await get(both.id);
    expect(req.status).toBe('CLOSED');
    expect(req.events.at(-1)).toMatchObject({ action: 'INSPECTED' });
  });

  it('goes under the index\'s test reports item in the data pack', async () => {
    const drafted = (await quality<{ id: string; items: Array<{ key: string; name: string; fixed: string | null; defaultSection: string | null }> }>('POST', `/projects/${projectNumber}/data-pack-index`, {})).body;
    const testItem = drafted.items.find((i) => i.defaultSection === 'TEST')!;
    const over = await quality<{ items: Array<{ key: string; records: Array<{ number: string }> }> }>('GET', `/projects/${projectNumber}/data-pack`);
    expect(over.body.items.find((i) => i.key === testItem.key)!.records.map((r) => r.number)).toContain(testRec.number);
  });

  it('rolls migration 94 back and forward again, inside a transaction it then undoes', async () => {
    const tests = async (db: Pick<typeof prisma, '$queryRaw'>) => (await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM quality_records WHERE kind::text = 'CYLINDER_TEST'`)[0]!.n;
    const attempt = prisma.$transaction(async (tx) => {
      for (const s of statements(ROLLBACK)) await tx.$executeRawUnsafe(s);
      expect(await tests(tx)).toBe(0);
      // The dimensional report of the request stays.
      expect((await tx.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM quality_records WHERE number = ${dimensional.number}`)[0]!.n).toBe(1);
      for (const s of statements(ROLLBACK)) await tx.$executeRawUnsafe(s);
      for (const s of statements(MIGRATION)) await tx.$executeRawUnsafe(s);
      throw new LookedOnly();
    }, { timeout: 30_000 });
    await expect(attempt).rejects.toBeInstanceOf(LookedOnly);
    expect(await tests(prisma)).toBeGreaterThan(0);
  });
});
