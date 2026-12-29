// Real-HTTP + real-database tests for the Hydraulic Cylinder Test Report Sheet
// (ADR-065): prepared by the Quality Engineer from a request asking for a
// pressure test, one sheet per cylinder; entered and submitted on screen, a
// failed cylinder (any pressure drop among the reasons) raising its NCR;
// each attempt entered from its handwritten sheet, uploaded first, N/A taken
// where the sheet says N/A, and certified once every item has passed, by the
// Quality Engineer or the Workshop Manager standing in (ADR-084); a request
// asking for both reports closes once both are closed; each item takes the
// test picked for it, a mechanical seal on its own sheet (ADR-067); and
// migration 97 rolls back.
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { pdfText } from '../src/test-support/pdf-text.js';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';

const ROLLBACK = resolve(process.cwd(), 'prisma/rollbacks/20260101000097_cylinder_tests.sql');
const MIGRATION = resolve(process.cwd(), 'prisma/migrations/20260101000097_cylinder_tests/migration.sql');
class LookedOnly extends Error {}
const statements = (file: string) => readFileSync(file, 'utf8').split(/;\s*$/m).map((s) => s.trim()).filter((s) => s.replace(/--.*$/gm, '').trim());

interface Sheet { serialNo: string; testType?: string; result?: string; failures?: string[]; ncrRef?: string | null; [k: string]: unknown }
interface Rec {
  id: string; kind: string; number: string; status: string; title: string; fields: Record<string, unknown> & { sheets?: Sheet[]; signatures?: { technician?: { name: string }; verified?: { by: string } } };
  events: Array<{ action: string; data: unknown }>;
}
interface Step { id: string; number: string }
interface Plan { id: string; stages: Array<{ steps: Step[] }> }
interface ApiErrorBody { error: { code: string; message: string } }

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const SEAL_CHECKS = ['FACES_CLEAN', 'FACE_CONDITION', 'PRESSURE_HELD', 'NO_FACE_LEAKAGE', 'NO_JOINT_LEAKAGE', 'TEST_COMPLETED'];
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
  /** ADR-084: the scan of an attempt's handwritten sheet, uploaded as the test's signed copy. */
  const handwritten = async (id: string, name = 'sheet.pdf') => {
    const doc = await PDFDocument.create(); doc.addPage([595, 842]);
    return fetch(`http://127.0.0.1:${server.port}/api/v1/quality-records/${id}/signed-copy`, {
      method: 'POST', headers: { authorization: `Bearer ${qualityToken}`, 'content-type': 'application/octet-stream', 'x-file-name': name }, body: new Uint8Array(await doc.save()),
    });
  };
  const printed = (id: string) => fetch(`http://127.0.0.1:${server.port}/api/v1/quality-records/${id}/print`, { headers: { authorization: `Bearer ${qualityToken}` } });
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

  it('is prepared by the Quality Engineer, or the Workshop Manager for Quality, only from a request asking for a pressure test, beside its dimensional report', async () => {
    const visual = (await request(['VISUAL'])).body;
    expect((await record(quality, { kind: 'CYLINDER_TEST', inspectionRequestId: visual.id })).body.error.message).toContain("doesn't ask for a pressure test");
    const onlyPressure = (await request(['PRESSURE_TEST'])).body;
    expect((await record(quality, { kind: 'INSPECTION_REPORT', inspectionRequestId: onlyPressure.id })).body.error.message).toContain('asks only for a pressure test');
    both = (await request(['DIMENSIONAL', 'PRESSURE_TEST'])).body;
    expect((await get(both.id)) as unknown as { reportsAsked: string[] }).toMatchObject({ reportsAsked: ['INSPECTION_REPORT', 'CYLINDER_TEST'] });
    // ADR-094: the Workshop Manager may prepare one for Quality (director-in-quality); someone in no Quality role may not.
    expect((await record(admin, { kind: 'CYLINDER_TEST', inspectionRequestId: both.id })).status).toBe(403);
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

    // ADR-094: the Workshop Manager prepares one for Quality, from a request of its own, and enters it; recorded as such.
    const forQuality = await record(workshop, { kind: 'CYLINDER_TEST', inspectionRequestId: onlyPressure.id });
    expect(forQuality.status).toBe(201);
    expect(forQuality.body.fields).toMatchObject({ raisedAs: 'WORKSHOP_MANAGER' });
    const entered = await act(workshop, forQuality.body.id, { action: 'MEASURE', data: { sheets: forQuality.body.fields.sheets!.map(() => tested('0')) } });
    expect(entered.status).toBe(200);
    expect(entered.body.fields).toMatchObject({ raisedAs: 'WORKSHOP_MANAGER' });
  });

  it('is submitted only complete; any pressure drop fails a cylinder, raises its NCR and keeps the test open for its retest (ADR-072)', async () => {
    // ADR-084: the blank sheet for the floor, a page per cylinder, its serial and test printed in.
    const blank = await printed(testRec.id);
    expect(blank.headers.get('content-disposition')).toContain(`${testRec.number} Pressure Test Sheet.pdf`);
    expect((await PDFDocument.load(await blank.arrayBuffer())).getPageCount()).toBe(2);
    expect((await act(admin, testRec.id, { action: 'MEASURE', data: { sheets: [tested('0'), tested('0')] } })).status).toBe(403);
    expect((await act(quality, testRec.id, { action: 'MEASURE', data: { sheets: [tested('0'), tested('0.5')] } })).status).toBe(200);
    expect((await act(quality, testRec.id, { action: 'SUBMIT' })).body.error.message).toContain('name of the technician');
    // Entered from the handwritten sheet, uploaded first.
    const noSheet = await act(quality, testRec.id, { action: 'SUBMIT', data: { technician: 'S. Phiri', sheets: [tested('0'), tested('0.5')] } });
    expect(noSheet.status).toBe(409);
    expect(noSheet.body.error.message).toContain('Upload the handwritten sheet of attempt 1 first');
    expect((await handwritten(testRec.id, 'attempt 1.pdf')).status).toBe(201);
    const incomplete = await act(quality, testRec.id, { action: 'SUBMIT', data: { technician: 'S. Phiri', sheets: [tested('0'), { ...tested('0.5'), hydraulicFluid: '' }] } });
    expect(incomplete.body.error.message).toContain('AFRI-1420 ii: the hydraulic fluid');
    const res = await act(quality, testRec.id, { action: 'SUBMIT', data: { technician: 'S. Phiri', testDate: '2026-10-28', sheets: [tested('0'), tested('0.5')] } });
    expect(res.status).toBe(200);
    // ADR-072: a failed cylinder isn't released: the test stays open for its retest.
    expect(res.body.status).toBe('OPEN');
    const f = res.body.fields as unknown as { sheets: Sheet[]; attempts: Array<{ number: number; technician: string; testDate: string; verified: { by: string }; sheets: Sheet[]; sheetFiles: string[] }>; testDate: string | null; signatures?: unknown };
    expect(f.attempts).toHaveLength(1);
    // The handwritten sheet goes with its attempt, and is kept.
    expect(f.attempts[0]!.sheetFiles).toHaveLength(1);
    const removed = await quality<ApiErrorBody>('DELETE', `/quality-files/${f.attempts[0]!.sheetFiles[0]}`);
    expect(removed.status).toBe(409);
    expect(removed.body.error.message).toContain('handwritten sheet of an attempt');
    expect(f.attempts[0]).toMatchObject({ number: 1, technician: 'S. Phiri', testDate: '2026-10-28', verified: { by: `quality ${run}` } });
    const [i, ii] = f.attempts[0]!.sheets;
    expect(i).toMatchObject({ result: 'PASS', failures: [], attempt: 1 });
    expect(ii).toMatchObject({ result: 'FAIL', failures: ['the pressure dropped 0.5 bar in the static test'], attempt: 1 });
    expect(ii!.ncrRef).toMatch(/^NCR-/);
    // The cylinder that passed keeps its result; the failed one waits for its retest, its details and NCR kept.
    expect(f.sheets[0]).toMatchObject({ result: 'PASS', attempt: 1 });
    expect(f.sheets[1]).toMatchObject({ serialNo: 'AFRI-1420 ii', stroke: '230', ncrRef: ii!.ncrRef, cycles: [] });
    expect(f.sheets[1]).not.toHaveProperty('result');
    expect(f.testDate).toBeNull();
    expect(f.signatures).toBeUndefined();
    const ncrs = (await quality<Array<{ id: string; number: string }>>('GET', `/projects/${projectNumber}/quality-records?kind=NCR`)).body;
    expect(ncrs.map((n) => n.number)).toEqual([ii!.ncrRef]);
    // Only a pressure test has a certificate to issue: ISSUE on any other kind is refused and records nothing.
    const ncrId = ncrs[0]!.id;
    const notIssued = await act(quality, ncrId, { action: 'ISSUE' });
    expect(notIssued.status).toBe(400);
    expect(notIssued.body.error.message).toBe('Only a pressure test has a certificate to issue');
    expect(await prisma.qualityRecordEvent.count({ where: { recordId: ncrId, action: 'ISSUE' } })).toBe(0);
    // Not certified while a cylinder has failed.
    expect((await act(quality, testRec.id, { action: 'ISSUE' })).body.error.message).toContain('Submit');
    const waiting = (await quality<Array<{ number: string; waitingFor: string }>>('GET', '/quality-records/waiting')).body.find((w) => w.number === testRec.number);
    expect(waiting?.waitingFor).toBe('Retest of AFRI-1420 ii (attempt 2)');
  });

  it('retests only the failed cylinder, each failure again on its NCR, until it passes; send back undoes only the last attempt (ADR-072)', async () => {
    // Attempt 2 fails again: no second NCR, the failure goes on the first. What is given for the passed cylinder is ignored.
    // Its own handwritten sheet: attempt 1's is not taken again.
    expect((await act(quality, testRec.id, { action: 'SUBMIT', data: { technician: 'S. Phiri', testDate: '2026-10-30', sheets: [tested('9'), tested('0.2')] } })).body.error.message).toContain('attempt 2');
    // The blank sheet now holds only the cylinder still to test.
    expect((await PDFDocument.load(await (await printed(testRec.id)).arrayBuffer())).getPageCount()).toBe(1);
    expect((await handwritten(testRec.id, 'attempt 2.pdf')).status).toBe(201);
    const again = await act(quality, testRec.id, { action: 'SUBMIT', data: { technician: 'S. Phiri', testDate: '2026-10-30', sheets: [tested('9'), tested('0.2')] } });
    expect(again.body.status).toBe('OPEN');
    const f2 = again.body.fields as unknown as { sheets: Sheet[]; attempts: Array<{ number: number; sheets: Sheet[] }> };
    expect(f2.attempts.map((a) => [a.number, a.sheets.map((s) => `${s.serialNo} ${s.result}`)])).toEqual([[1, ['AFRI-1420 i PASS', 'AFRI-1420 ii FAIL']], [2, ['AFRI-1420 ii FAIL']]]);
    expect(f2.sheets[0]).toMatchObject({ result: 'PASS', attempt: 1 });
    const ncrs = (await quality<Array<{ id: string; number: string }>>('GET', `/projects/${projectNumber}/quality-records?kind=NCR`)).body;
    expect(ncrs).toHaveLength(1);
    const ncr = (await get(ncrs[0]!.id)) as unknown as { events: Array<{ action: string; note: string | null }> };
    expect(ncr.events.find((e) => e.action === 'RETEST_FAILED')?.note).toContain('AFRI-1420 ii failed its single acting cylinder test again, attempt 2 on 2026-10-30');
    // Attempt 3 passes: now it waits for its certificate.
    expect((await handwritten(testRec.id, 'attempt 3.pdf')).status).toBe(201);
    const passed = await act(quality, testRec.id, { action: 'SUBMIT', data: { technician: 'T. Mokoena', testDate: '2026-11-02', sheets: [tested('0'), tested('0')] } });
    expect(passed.body.status).toBe('PENDING');
    const f3 = passed.body.fields as unknown as { sheets: Sheet[]; attempts: Array<{ number: number; technician: string }>; result: string; signatures: { technician: { name: string; on: string } } };
    expect(f3.attempts.map((a) => [a.number, a.technician])).toEqual([[1, 'S. Phiri'], [2, 'S. Phiri'], [3, 'T. Mokoena']]);
    expect(f3.sheets.map((s) => [s.result, s.attempt])).toEqual([['PASS', 1], ['PASS', 3]]);
    expect(f3.result).toBe('PASS');
    expect(f3.signatures.technician).toEqual({ name: 'T. Mokoena', on: '2026-11-02' });
    // Submitted, no sheet is added: they are with their attempts.
    expect((await handwritten(testRec.id)).status).toBe(409);
    // Sent back: attempt 3 is undone, its figures kept, its sheet free for the attempt again; the first cylinder keeps its pass from attempt 1.
    expect((await act(quality, testRec.id, { action: 'SEND_BACK' })).status).toBe(400);
    const back = await act(quality, testRec.id, { action: 'SEND_BACK', note: 'Hold time to correct' });
    expect(back.body.status).toBe('OPEN');
    const fb = back.body.fields as unknown as { sheets: Sheet[]; attempts: unknown[]; signatures?: unknown };
    expect(fb.attempts).toHaveLength(2);
    expect(fb.signatures).toBeUndefined();
    expect(fb.sheets[0]).toMatchObject({ result: 'PASS', attempt: 1 });
    expect(fb.sheets[1]).not.toHaveProperty('result');
    expect(fb.sheets[1]!.ncrRef).toBe(ncrs[0]!.number);
    expect((await act(quality, testRec.id, { action: 'SUBMIT' })).body.status).toBe('PENDING');
    expect((await quality<unknown[]>('GET', `/projects/${projectNumber}/quality-records?kind=NCR`)).body).toHaveLength(1);
  });

  it('is certified by the Quality Engineer or the Workshop Manager standing in, which closes it; its request waits for the dimensional report too (ADR-084)', async () => {
    const pdf = await printed(testRec.id);
    expect(pdf.status).toBe(200);
    // Waiting for its certificate, it prints every attempt as entered (ADR-072): both cylinders in attempt 1, then the second in attempts 2 and 3.
    expect((await PDFDocument.load(await pdf.arrayBuffer())).getPageCount()).toBe(4);
    const waiting = (await quality<Array<{ number: string; waitingFor: string }>>('GET', '/quality-records/waiting')).body.find((w) => w.number === testRec.number);
    expect(waiting?.waitingFor).toBe('The pressure test certificate');
    // Neither the Admin alone nor anyone else certifies it.
    expect((await act(admin, testRec.id, { action: 'ISSUE' })).status).toBe(403);
    const issued = await act(workshop, testRec.id, { action: 'ISSUE' });
    expect(issued.status).toBe(200);
    expect(issued.body.status).toBe('CLOSED');
    const certificate = (issued.body.fields as unknown as { certificate: { number: string; by: string; as: string } }).certificate;
    expect(certificate).toMatchObject({ number: `AFRI-PTC-${projectNumber.slice(5)}-001`, by: `workshop ${run}`, as: 'WORKSHOP_MANAGER' });
    expect(issued.body.events.at(-1)).toMatchObject({ action: 'ISSUE', data: { certificate: certificate.number } });
    expect((await act(quality, testRec.id, { action: 'ISSUE' })).status).toBe(409);
    // The certificate: one page for the whole test, printed to be signed by hand; its scan comes later.
    const cert = await printed(testRec.id);
    expect(cert.headers.get('content-disposition')).toContain(`${certificate.number} Pressure Test Certificate.pdf`);
    const certBytes = Buffer.from(await cert.arrayBuffer());
    expect((await PDFDocument.load(certBytes)).getPageCount()).toBe(1);
    // ADR-094: certified by the Workshop Manager for Quality, so released by the Director, never by the same person.
    const certText = pdfText(certBytes);
    expect(certText).toContain('Workshop Manager, for Quality');
    expect(certText).toContain('Director, for the Workshop Manager');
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
    const overview = () => quality<{ gaps: string[]; items: Array<{ key: string; records: Array<{ number: string }> }> }>('GET', `/projects/${projectNumber}/data-pack`);
    let over = await overview();
    expect(over.body.items.find((i) => i.key === testItem.key)!.records.map((r) => r.number)).toContain(testRec.number);
    // Issued, its certificate is signed by hand: until its scan is uploaded the pack waits for it.
    const number = `AFRI-PTC-${projectNumber.slice(5)}-001`;
    expect(over.body.gaps).toContain(`${testRec.number}: certificate ${number} not signed yet: upload its signed copy`);
    expect((await handwritten(testRec.id, `${number} signed.pdf`)).status).toBe(201);
    const rec = await get(testRec.id);
    expect(rec.events.at(-1)).toMatchObject({ action: 'ADD_SIGNED_COPY' });
    over = await overview();
    expect(over.body.gaps.filter((g) => g.startsWith(testRec.number))).toEqual([]);
  });

  it('takes the test picked for each item: a double acting cylinder and a mechanical seal on one record, the seal failed on a leak (ADR-067)', async () => {
    const mixed = (await request(['PRESSURE_TEST'], [{ itemNo: 'AFRI-1437 i', description: 'Pump cylinder' }, { itemNo: 'AFRI-1437 ii', description: 'Mechanical seal' }])).body;
    // As AFRI-1421's handwritten sheet: every leakage and the pressure drop written N/A (ADR-084).
    const doubleOk = {
      ...tested('0'), cylinderType: undefined, testType: 'DOUBLE_ACTING', cycles: [{ extendPressure: '10', strokeAchieved: '230', leakage: 'NA', retracted: true, remarks: '' }],
      staticTest: { testPressure: '10', holdTime: '30 min', pressureDrop: 'n/a', leakage: 'NA', rodMovement: 'SMOOTH' },
    };
    const seal = (leakage: boolean, holdTime = '10') => ({
      testType: 'MECHANICAL_SEAL', sealType: 'Mechanical seal 3AG-01', testPressure: '5', testMedium: 'Water',
      waterTest: { testPressure: '5', holdTime, leakage, remarks: '' }, checks: Object.fromEntries(SEAL_CHECKS.map((k) => [k, { ok: true, remarks: '' }])),
    });
    const made = await record(quality, { kind: 'CYLINDER_TEST', inspectionRequestId: mixed.id, fields: { sheets: [doubleOk, { ...seal(false), stroke: '230', cycles: [{ extendPressure: '1' }] }] } });
    expect(made.status).toBe(201);
    const rec = made.body;
    expect(rec.title).toBe('Pressure test, AFRI-1437 i, AFRI-1437 ii');
    // Only the sections of the test picked are kept.
    const [cyl0, seal0] = rec.fields.sheets!;
    expect(cyl0).toMatchObject({ testType: 'DOUBLE_ACTING', stroke: '230' });
    expect(cyl0).not.toHaveProperty('waterTest');
    expect(seal0).toMatchObject({ testType: 'MECHANICAL_SEAL', sealType: 'Mechanical seal 3AG-01', testMedium: 'Water' });
    expect(seal0).not.toHaveProperty('stroke');
    expect(seal0).not.toHaveProperty('cycles');
    expect(Object.keys(seal0!.checks as object).sort()).toEqual([...SEAL_CHECKS].sort());
    // N/A kept as written; no Retracted column is kept.
    expect(cyl0).toMatchObject({ cycles: expect.arrayContaining([expect.objectContaining({ leakage: 'NA' })]), staticTest: { pressureDrop: 'N/A', leakage: 'NA' } });
    expect((cyl0!.cycles as Array<Record<string, unknown>>)[0]).not.toHaveProperty('retracted');
    expect((await act(quality, rec.id, { action: 'MEASURE', data: { sheets: [{ testType: 'PNEUMATIC' }, {}] } })).body.error.message).toContain('AFRI-1437 i: the test is');
    expect((await handwritten(rec.id, 'AFRI-1437 attempt 1.jpg.pdf')).status).toBe(201);
    const incomplete = await act(quality, rec.id, { action: 'SUBMIT', data: { technician: 'C. Gaolatlhe', sheets: [doubleOk, seal(false, '')] } });
    expect(incomplete.body.error.message).toContain('AFRI-1437 ii: the hold time in minutes');
    const res = await act(quality, rec.id, { action: 'SUBMIT', data: { technician: 'C. Gaolatlhe', testDate: '2026-11-20', sheets: [doubleOk, seal(true)] } });
    expect(res.status).toBe(200);
    const [cyl, sl] = (res.body.fields as unknown as { attempts: Array<{ sheets: Sheet[] }> }).attempts[0]!.sheets;
    expect(cyl).toMatchObject({ result: 'PASS', failures: [] });
    expect(sl).toMatchObject({ result: 'FAIL', failures: ['the seal leaked in the water pressure test'] });
    const ncr = (await quality<Array<{ number: string; title: string }>>('GET', `/projects/${projectNumber}/quality-records?kind=NCR`)).body.find((n) => n.number === sl!.ncrRef)!;
    expect(ncr.title).toBe('AFRI-1437 ii failed its mechanical seal test');
    expect(res.body.status).toBe('OPEN');
    // The blank sheet for the retest: the seal alone, on its own sheet.
    const pdf = await printed(rec.id);
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('content-disposition')).toContain(`${rec.number} Pressure Test Sheet.pdf`);
    expect((await PDFDocument.load(await pdf.arrayBuffer())).getPageCount()).toBe(1);
    // Retested from its own sheet and passed, it is certified by the Quality Engineer: the project's second certificate.
    expect((await handwritten(rec.id, 'AFRI-1437 attempt 2.pdf')).status).toBe(201);
    expect((await act(quality, rec.id, { action: 'SUBMIT', data: { technician: 'C. Gaolatlhe', testDate: '2026-11-21', sheets: [doubleOk, seal(false)] } })).body.status).toBe('PENDING');
    const issued = await act(quality, rec.id, { action: 'ISSUE' });
    expect((issued.body.fields as unknown as { certificate: { number: string; as: string } }).certificate).toMatchObject({ number: `AFRI-PTC-${projectNumber.slice(5)}-002`, as: 'QUALITY_ENGINEER' });
  });

  it("isn't edited by PATCH, and withdrawn once released it reopens its request for another", async () => {
    expect((await get(both.id)).status).toBe('CLOSED');
    const withdrawn = await act(quality, testRec.id, { action: 'WITHDRAW', note: 'Release signed against the wrong job' });
    expect(withdrawn.status).toBe(200);
    const req = await get(both.id);
    expect(req.status).toBe('OPEN');
    expect(req.events.at(-1)).toMatchObject({ action: 'REOPENED', data: { report: testRec.number } });
    const again = await record(quality, { kind: 'CYLINDER_TEST', inspectionRequestId: both.id });
    expect(again.status).toBe(201);
    // Its results are entered through the test itself, never patched in, even while it is open.
    const patched = await quality<ApiErrorBody>('PATCH', `/quality-records/${again.body.id}`, { fields: { sheets: [] } });
    expect(patched.status).toBe(400);
    expect(patched.body.error.message).toContain('on the test itself');
  });

  it('rolls migration 97 back and forward again, inside a transaction it then undoes', async () => {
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
