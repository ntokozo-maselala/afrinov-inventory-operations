// Real-HTTP + real-database tests for the flow test of water-cooled equipment
// (ADR-089): prepared by the Quality Engineer from a request ticking Flow test,
// one sheet per item; printed blank for the floor, each attempt entered from
// its handwritten sheet uploaded first; an item failed on its flow, pressure
// drop, repeat, hold or calibration raising its NCR and retested alone; the
// Water Flow Test Certificate issued once every item has passed, which closes
// the test and its request; in the data pack its signed scan first, then the
// sheets; and migration 120 rolls back.
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';

const ROLLBACK = resolve(process.cwd(), 'prisma/rollbacks/20260101000120_flow_tests.sql');
const MIGRATION = resolve(process.cwd(), 'prisma/migrations/20260101000120_flow_tests/migration.sql');
class LookedOnly extends Error {}
const statements = (file: string) => readFileSync(file, 'utf8').split(/;\s*$/m).map((s) => s.trim()).filter((s) => s.replace(/--.*$/gm, '').trim());

interface Sheet { serialNo: string; result?: string; failures?: string[]; ncrRef?: string | null; [k: string]: unknown }
interface Rec { id: string; kind: string; number: string; status: string; title: string; fields: Record<string, unknown> & { sheets?: Sheet[] }; events: Array<{ action: string; data: unknown }> }
interface Step { id: string; number: string }
interface Plan { id: string; stages: Array<{ steps: Step[] }> }
interface ApiErrorBody { error: { code: string; message: string } }

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const CHECKS = ['PER_PROCEDURE', 'INSTRUMENTS_CALIBRATED', 'AIR_VENTED', 'FLOW_IN_TOLERANCE', 'PRESSURE_DROP_IN_LIMIT', 'NO_LEAKAGE', 'NO_NOISE_VIBRATION', 'STRAINER_CLEAN', 'DRAINED_SECURED', 'TEST_COMPLETED', 'APPROVED_FOR_DELIVERY'];
const instrument = (idNo: string) => ({ idNo, range: '0–16 bar', certNo: `CAL-${idNo}`, dueDate: '2027-06-30' });
/** A cooler rated 120 L/min ± 5 %, a 0.5 bar drop allowed; `outlet` is the outlet pressure at rated flow. */
const tested = (outlet = '2.8') => ({
  connectionSize: 'DN25', ratedFlow: '120', flowTolerance: '5', minimumFlow: '', testingPressure: '4', operatingPressure: '3', maxWorkingPressure: '10', maxPressureDrop: '0.5',
  ratedHeatDuty: '', testWater: 'Potable', testLocation: 'Workshop bay 2',
  instruments: { FLOW_METER: instrument('FM-01'), INLET_GAUGE: instrument('PG-01'), OUTLET_GAUGE: instrument('PG-02'), PUMP: { idNo: 'P-07', range: '', certNo: '', dueDate: '' } },
  readings: [
    { inletPressure: '2.0', outletPressure: '1.9', measuredFlow: '61', waterTemp: '21' },
    { inletPressure: '2.6', outletPressure: '2.4', measuredFlow: '89', waterTemp: '21' },
    { inletPressure: '3.2', outletPressure: outlet, measuredFlow: '121', waterTemp: '22' },
    { inletPressure: '3.2', outletPressure: outlet, measuredFlow: '120', waterTemp: '22' },
  ],
  hold: { minutes: '15', start: '09:00', end: '09:15' },
  checks: Object.fromEntries(CHECKS.map((k) => [k, { ok: true, remarks: '' }])),
});

describe('Flow tests over real HTTP', () => {
  const run = runId();
  const projectNumber = `AFRI-${parseInt(run, 16) + 88}`;
  const job = projectNumber.slice(5);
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
  const upload = async (id: string, name: string) => {
    const doc = await PDFDocument.create(); doc.addPage([595, 842]);
    return fetch(`http://127.0.0.1:${server.port}/api/v1/quality-records/${id}/signed-copy`, {
      method: 'POST', headers: { authorization: `Bearer ${qualityToken}`, 'content-type': 'application/octet-stream', 'x-file-name': name }, body: new Uint8Array(await doc.save()),
    });
  };
  const printed = (id: string) => fetch(`http://127.0.0.1:${server.port}/api/v1/quality-records/${id}/print`, { headers: { authorization: `Bearer ${qualityToken}` } });
  const request = (types: string[]) => record(workshop, { kind: 'INSPECTION_REQUEST', stepId: step('1.1').id, fields: {
    items: [{ itemNo: 'AFRI-1483 i', description: 'Motor cooling jacket' }, { itemNo: 'AFRI-1483 ii', description: 'Motor cooling jacket' }], inspectionTypes: types, proposedDate: inDays(3),
  } });

  async function user(label: string, roles: string[]) {
    const email = `it-wft-${label}-${run}@example.test`;
    const password = `It-${run}-wft`;
    expect((await admin('POST', '/users', { email, name: `${label} ${run}`, password, roleNames: roles, mustChangePassword: false })).status).toBe(201);
    const token = await login(server.port, email, password);
    return { api: client(server.port, token), token };
  }

  beforeAll(async () => {
    server = await startServer();
    admin = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    ({ api: quality, token: qualityToken } = await user('quality', ['QUALITY_ENGINEER']));
    ({ api: workshop } = await user('workshop', ['WORKSHOP_MANAGER']));
    expect((await admin('POST', '/projects', { projectNumber, name: `Jackets ${run}`, client: 'Northam Platinum', status: 'ACTIVE' })).status).toBe(201);
    const made = await quality<Plan>('POST', `/projects/${projectNumber}/quality-plans`, { item: 'Motor cooling jackets', quantity: '2', clientOrderNumber: '4500618738', drawingNumber: 'AFRI-1483-D001' });
    expect((await quality('PATCH', `/quality-plans/${made.body.id}`, { stages: [
      { name: 'Testing', steps: [{ description: 'Water flow test', workshopCheck: 'H', qualityCheck: 'H' }] },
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
  let flow: Rec;

  it('is prepared by the Quality Engineer only from a request ticking Flow test, beside a pressure test it also asks for', async () => {
    const pressure = (await request(['PRESSURE_TEST'])).body;
    expect((await record(quality, { kind: 'FLOW_TEST', inspectionRequestId: pressure.id })).body.error.message).toContain("doesn't ask for a flow test");
    const onlyFlow = (await request(['FLOW_TEST'])).body;
    expect((await record(quality, { kind: 'INSPECTION_REPORT', inspectionRequestId: onlyFlow.id })).body.error.message).toContain('asks only for a flow test');
    both = (await request(['PRESSURE_TEST', 'FLOW_TEST'])).body;
    expect((await get(both.id)) as unknown as { reportsAsked: string[] }).toMatchObject({ reportsAsked: ['CYLINDER_TEST', 'FLOW_TEST'] });
    expect((await record(workshop, { kind: 'FLOW_TEST', inspectionRequestId: both.id })).status).toBe(403);
    const res = await record(quality, { kind: 'FLOW_TEST', inspectionRequestId: both.id });
    expect(res.status).toBe(201);
    flow = res.body;
    expect(flow.number).toMatch(/^WFT-\d+-001$/);
    expect(flow.title).toBe('Flow test, AFRI-1483 i, AFRI-1483 ii');
    expect(flow.fields.sheets!.map((s) => [s.serialNo, s.flowTolerance])).toEqual([['AFRI-1483 i', '5'], ['AFRI-1483 ii', '5']]);
    expect((await record(quality, { kind: 'FLOW_TEST', inspectionRequestId: both.id })).status).toBe(409);
  });

  it('is entered from its handwritten sheet; a pressure drop over the limit fails an item, raises its NCR and keeps the test open for its retest', async () => {
    const blank = await printed(flow.id);
    expect(blank.headers.get('content-disposition')).toContain(`${flow.number} Flow Test Sheet.pdf`);
    expect((await PDFDocument.load(await blank.arrayBuffer())).getPageCount()).toBe(2);
    expect((await act(quality, flow.id, { action: 'MEASURE', data: { sheets: [tested(), { ...tested(), readings: [{}, {}, {}, {}, {}] }] } })).body.error.message).toContain('4 test points');
    const sheets = [tested(), tested('2.5')];
    expect((await act(quality, flow.id, { action: 'SUBMIT', data: { technician: 'S. Phiri', testDate: '2026-12-14', sheets } })).body.error.message).toContain('Upload the handwritten sheet of attempt 1 first');
    expect((await upload(flow.id, 'attempt 1.pdf')).status).toBe(201);
    const incomplete = await act(quality, flow.id, { action: 'SUBMIT', data: { technician: 'S. Phiri', testDate: '2026-12-14', sheets: [tested(), { ...tested(), testWater: '' }] } });
    expect(incomplete.body.error.message).toContain('AFRI-1483 ii: the test water type');
    const res = await act(quality, flow.id, { action: 'SUBMIT', data: { technician: 'S. Phiri', testDate: '2026-12-14', sheets } });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('OPEN');
    const f = res.body.fields as unknown as { sheets: Sheet[]; attempts: Array<{ sheets: Sheet[]; sheetFiles: string[] }> };
    const [i, ii] = f.attempts[0]!.sheets;
    expect(i).toMatchObject({ result: 'PASS', failures: [] });
    expect(ii!.result).toBe('FAIL');
    expect(ii!.failures).toEqual(['test point 3: the pressure drop of 0.7 bar is over the 0.5 bar allowed', 'test point 4: the pressure drop of 0.7 bar is over the 0.5 bar allowed']);
    expect(ii!.ncrRef).toMatch(/^NCR-/);
    const ncr = (await quality<Array<{ number: string; title: string }>>('GET', `/projects/${projectNumber}/quality-records?kind=NCR`)).body;
    expect(ncr.map((n) => [n.number, n.title])).toEqual([[ii!.ncrRef, 'AFRI-1483 ii failed its flow test']]);
    // Kept for the retest: the datasheet figures, instruments and NCR; the readings cleared.
    expect(f.sheets[1]).toMatchObject({ ratedFlow: '120', maxPressureDrop: '0.5', ncrRef: ii!.ncrRef, instruments: { FLOW_METER: { idNo: 'FM-01' } } });
    expect((f.sheets[1]!.readings as Array<{ measuredFlow: string }>)[2]!.measuredFlow).toBe('');
    // The handwritten sheet goes with its attempt and is kept.
    expect((await quality<ApiErrorBody>('DELETE', `/quality-files/${f.attempts[0]!.sheetFiles[0]}`)).status).toBe(409);
    const waiting = (await quality<Array<{ number: string; waitingFor: string }>>('GET', '/quality-records/waiting')).body.find((w) => w.number === flow.number);
    expect(waiting?.waitingFor).toBe('Retest of AFRI-1483 ii (attempt 2)');
    expect((await act(quality, flow.id, { action: 'ISSUE' })).body.error.message).toContain('Submit');
  });

  it('retests the failed item alone, on its own sheet, then is certified AFRI-FTC, which closes it and its request once the pressure test is closed too', async () => {
    expect((await PDFDocument.load(await (await printed(flow.id)).arrayBuffer())).getPageCount()).toBe(1);
    expect((await upload(flow.id, 'attempt 2.pdf')).status).toBe(201);
    // A gauge past its calibration on the day fails it again, on the same NCR.
    const late = { ...tested(), instruments: { ...tested().instruments, OUTLET_GAUGE: { ...instrument('PG-02'), dueDate: '2026-12-01' } } };
    const again = await act(quality, flow.id, { action: 'SUBMIT', data: { technician: 'S. Phiri', testDate: '2026-12-15', sheets: [tested(), late] } });
    expect(again.body.status).toBe('OPEN');
    expect((again.body.fields as unknown as { attempts: Array<{ sheets: Sheet[] }> }).attempts[1]!.sheets[0]!.failures).toEqual(['the pressure gauge (outlet) was past its calibration (due 2026-12-01) on the day of the test']);
    expect((await quality<unknown[]>('GET', `/projects/${projectNumber}/quality-records?kind=NCR`)).body).toHaveLength(1);
    expect((await upload(flow.id, 'attempt 3.pdf')).status).toBe(201);
    const passed = await act(quality, flow.id, { action: 'SUBMIT', data: { technician: 'T. Mokoena', testDate: '2026-12-16', sheets: [tested(), tested()] } });
    expect(passed.body.status).toBe('PENDING');
    // Waiting for its certificate, it prints every attempt as entered: two items, then the second twice more.
    const report = await printed(flow.id);
    expect(report.headers.get('content-disposition')).toContain(`${flow.number} Flow Test Report.pdf`);
    expect((await PDFDocument.load(await report.arrayBuffer())).getPageCount()).toBe(4);
    const waiting = (await quality<Array<{ number: string; waitingFor: string }>>('GET', '/quality-records/waiting')).body.find((w) => w.number === flow.number);
    expect(waiting?.waitingFor).toBe('The flow test certificate');
    expect((await act(admin, flow.id, { action: 'ISSUE' })).status).toBe(403);
    const issued = await act(quality, flow.id, { action: 'ISSUE' });
    expect(issued.body.status).toBe('CLOSED');
    const certificate = (issued.body.fields as unknown as { certificate: { number: string; as: string; orderNumber: string } }).certificate;
    expect(certificate).toMatchObject({ number: `AFRI-FTC-${job}-001`, as: 'QUALITY_ENGINEER', orderNumber: '4500618738' });
    const cert = await printed(flow.id);
    expect(cert.headers.get('content-disposition')).toContain(`AFRI-FTC-${job}-001 Flow Test Certificate.pdf`);
    expect((await PDFDocument.load(await cert.arrayBuffer())).getPageCount()).toBe(1);
    // The request also asks for a pressure test: it waits for that one.
    const req = await get(both.id);
    expect(req.status).toBe('OPEN');
    expect(req.events.at(-1)).toMatchObject({ action: 'REPORT_CLOSED', data: { report: flow.number } });
  });

  it('goes under the test reports item in the data pack, a gap until its certificate\'s signed scan is uploaded, which then comes before the sheets', async () => {
    const drafted = (await quality<{ items: Array<{ key: string; defaultSection: string | null; defaultKinds: string[] }> }>('POST', `/projects/${projectNumber}/data-pack-index`, {})).body;
    const testItem = drafted.items.find((i) => i.defaultSection === 'TEST')!;
    expect(testItem.defaultKinds).toContain('FLOW_TEST');
    const overview = () => quality<{ gaps: string[]; items: Array<{ key: string; records: Array<{ number: string }> }> }>('GET', `/projects/${projectNumber}/data-pack`);
    let over = await overview();
    expect(over.body.items.find((i) => i.key === testItem.key)!.records.map((r) => r.number)).toContain(flow.number);
    expect(over.body.gaps).toContain(`${flow.number}: certificate AFRI-FTC-${job}-001 not signed yet: upload its signed copy`);
    expect((await upload(flow.id, `AFRI-FTC-${job}-001 signed.pdf`)).status).toBe(201);
    over = await overview();
    expect(over.body.gaps.filter((g) => g.startsWith(flow.number))).toEqual([]);
  });

  it('is never changed by PATCH, not even its title, and takes only a day on the calendar as its test date', async () => {
    const q = (await request(['FLOW_TEST'])).body;
    const t = (await record(quality, { kind: 'FLOW_TEST', inspectionRequestId: q.id })).body;
    const patched = await quality<ApiErrorBody>('PATCH', `/quality-records/${t.id}`, { title: 'Renamed' });
    expect(patched.status).toBe(400);
    expect(patched.body.error.message).toContain('on the test itself');
    expect((await get(t.id)).title).toBe('Flow test, AFRI-1483 i, AFRI-1483 ii');
    // Ten characters that sort before every due date are not a day, so a lapsed calibration can't slip past.
    const bad = await act(quality, t.id, { action: 'MEASURE', data: { testDate: '2026-00-99' } });
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toContain('a date on the calendar');
    expect((await record(quality, { kind: 'FLOW_TEST', inspectionRequestId: (await request(['FLOW_TEST'])).body.id, fields: { testDate: '2026-02-30' } })).status).toBe(400);
  });

  it('rolls migration 120 back and forward again, inside a transaction it then undoes', async () => {
    const count = async (db: Pick<typeof prisma, '$queryRaw'>) => (await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM quality_records WHERE kind::text = 'FLOW_TEST'`)[0]!.n;
    const attempt = prisma.$transaction(async (tx) => {
      for (const s of statements(ROLLBACK)) await tx.$executeRawUnsafe(s);
      expect(await count(tx)).toBe(0);
      // The request it came from stays; it is a pressure test's too.
      expect((await tx.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM quality_records WHERE number = ${both.number}`)[0]!.n).toBe(1);
      for (const s of statements(ROLLBACK)) await tx.$executeRawUnsafe(s);
      for (const s of statements(MIGRATION)) await tx.$executeRawUnsafe(s);
      throw new LookedOnly();
    }, { timeout: 30_000 });
    await expect(attempt).rejects.toBeInstanceOf(LookedOnly);
    expect(await count(prisma)).toBeGreaterThan(0);
  });
});
