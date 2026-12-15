// Real-HTTP + real-database tests for the forms printed from the system and
// signed on paper (ADR-054): the Certificate of Conformance and the Dimensional
// Inspection Report, their signed copies, closing a report with its
// disposition, their place in the data pack, and the rollback of migration 84
// (after 94's, as the rollback order says).
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, signWholePlan, startServer, type TestServer } from './helpers.js';

const ROLLBACK = resolve(process.cwd(), 'prisma/rollbacks/20260101000084_quality_forms.sql');
const MIGRATION = resolve(process.cwd(), 'prisma/migrations/20260101000084_quality_forms/migration.sql');
// 93 rolls back first (its requests are a status 84's check doesn't know), and is put back last.
const ROLLBACK_94 = resolve(process.cwd(), 'prisma/rollbacks/20260101000094_inspection_requests.sql');
const MIGRATION_94 = resolve(process.cwd(), 'prisma/migrations/20260101000094_inspection_requests/migration.sql');
class LookedOnly extends Error {}
const statements = (file: string) => readFileSync(file, 'utf8').split(/;\s*$/m).map((s) => s.trim()).filter((s) => s.replace(/--.*$/gm, '').trim());

interface Rec { id: string; kind: string; number: string; status: string; title: string; fields: Record<string, unknown>; files: Array<{ fileName: string; signedCopy: boolean }> }
interface Step { id: string; number: string }
interface Plan { id: string; stages: Array<{ steps: Step[] }> }
interface Index { id: string; items: Array<{ key: string; name: string; fixed: string | null; applicable: boolean; defaultSection: string | null; defaultKinds: string[] }> }
interface ApiErrorBody { error: { code: string; message: string } }

async function onePagePdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]);
  return Buffer.from(await doc.save());
}

describe('Quality forms over real HTTP', () => {
  const run = runId();
  const projectNumber = `AFRI-${parseInt(run, 16) + 19}`;
  const job = projectNumber.slice(5);
  let server: TestServer;
  let admin: ReturnType<typeof client>;
  let quality: ReturnType<typeof client>;
  let qualityToken: string;
  let workshop: ReturnType<typeof client>;
  let workshopToken: string;
  let plan: Plan;
  const step = (n: string) => plan.stages.flatMap((s) => s.steps).find((s) => s.number === n)!;
  const record = (api: ReturnType<typeof client>, body: Record<string, unknown>) => api<Rec & ApiErrorBody>('POST', `/projects/${projectNumber}/quality-records`, body);
  const signedCopy = (token: string, id: string, data: Buffer) => fetch(`http://127.0.0.1:${server.port}/api/v1/quality-records/${id}/signed-copy`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent('signed.pdf') }, body: new Uint8Array(data),
  });
  const print = (id: string) => fetch(`http://127.0.0.1:${server.port}/api/v1/quality-records/${id}/print`, { headers: { authorization: `Bearer ${qualityToken}` } });
  const parts = [{ partNo: 'AFRI-05CB-032-1C-000', name: 'Secondary Manifold', features: [
    { feature: 'Overall Length', nominal: '1045', tolerance: '±1', instrument: 'Measuring Tape', instrumentId: 'AFRI-MT-001' },
    { feature: 'Hole Distance', nominal: '7', tolerance: '±1', instrument: 'Vernier Caliper', instrumentId: 'AFRI-VC-001' },
  ] }];

  async function user(label: string, roles: string[]) {
    const email = `it-qf-${label}-${run}@example.test`;
    const password = `It-${run}-qf`;
    expect((await admin('POST', '/users', { email, name: `${label} ${run}`, password, roleNames: roles, mustChangePassword: false })).status).toBe(201);
    const token = await login(server.port, email, password);
    return { api: client(server.port, token), token };
  }

  beforeAll(async () => {
    server = await startServer();
    admin = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    ({ api: quality, token: qualityToken } = await user('quality', ['QUALITY_ENGINEER']));
    ({ api: workshop, token: workshopToken } = await user('workshop', ['WORKSHOP_MANAGER']));
    expect((await admin('POST', '/projects', { projectNumber, name: `Manifold ${run}`, client: 'Northam Platinum', status: 'ACTIVE' })).status).toBe(201);
    const made = await quality<Plan>('POST', `/projects/${projectNumber}/quality-plans`, { item: 'Hot Air Distribution Outlet Manifold', quantity: '90', clientOrderNumber: '4500606170', drawingNumber: 'AFRI-05CB-032-D002' });
    expect((await quality('PATCH', `/quality-plans/${made.body.id}`, { stages: [
      { name: 'Workshop Fabrication', steps: [{ description: 'Quality Checks', workshopCheck: 'S', qualityCheck: 'C' }, { description: 'Final Inspection', workshopCheck: 'S', qualityCheck: 'V' }] },
    ] })).status).toBe(200);
    expect((await workshop('POST', `/quality-plans/${made.body.id}/approve`)).status).toBe(200);
    plan = (await quality<Plan>('GET', `/quality-plans/${made.body.id}`)).body;
  });

  afterAll(async () => {
    await prisma.dataPack.deleteMany({ where: { projectNumber } });
    await prisma.qualityRecord.updateMany({ where: { projectNumber }, data: { inspectionRequestId: null } });
    await prisma.dataPackIndex.deleteMany({ where: { projectNumber } });
    await prisma.qualityRecord.deleteMany({ where: { projectNumber } });
    await prisma.qualityPlan.deleteMany({ where: { projectNumber } });
    await server?.close();
  });

  let report: Rec;

  it('prepares a Dimensional Inspection Report from a request for inspection, numbered as the paper one', async () => {
    // ADR-063: the Workshop Manager asks for the inspection; its items are the report's parts.
    const proposedDate = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const request = (await record(workshop, { kind: 'INSPECTION_REQUEST', stepId: step('1.1').id, fields: {
      items: [{ itemNo: 'AFRI-05CB-032-1C-000', description: 'Secondary Manifold' }, { itemNo: 'AFRI-05CB-032-1C-001', description: 'Nozzle' }],
      inspectionTypes: ['DIMENSIONAL'], proposedDate,
    } })).body;
    expect(request.number).toBe(`RFI-${job}-001`);
    expect((await record(quality, { kind: 'INSPECTION_REPORT', fields: { variant: 'EXTERNAL' } })).body.error.message).toContain('request for inspection');
    // Malformed rows are refused as such, not a server error.
    expect((await record(quality, { kind: 'INSPECTION_REPORT', inspectionRequestId: request.id, fields: { parts: [{ features: ['A'] }] } })).status).toBe(400);
    // Blank rows are kept, printed empty for the floor to fill in (ADR-059).
    const res = await record(quality, { kind: 'INSPECTION_REPORT', inspectionRequestId: request.id, fields: { variant: 'EXTERNAL', inspectionDate: '2026-09-29', parts: [...parts, { features: [{ feature: '' }, { feature: '' }] }] } });
    expect(res.status).toBe(201);
    report = res.body;
    expect(report).toMatchObject({ number: `AFRI-02A-${job}-06-05-07-01`, status: 'OPEN', title: 'External dimensional inspection, AFRI-05CB-032-D002' });
    expect(report.fields).toMatchObject({ drawingNumber: 'AFRI-05CB-032-D002', description: 'Hot Air Distribution Outlet Manifold', qualityEngineer: `quality ${run}` });
    expect((report.fields.parts as Array<{ features: Array<{ feature: string }> }>)[1]!.features.map((f) => f.feature)).toEqual(['', '']);
    const sheet = await print(report.id);
    expect(sheet.status).toBe(200);
    expect(sheet.headers.get('content-type')).toBe('application/pdf');
    expect(Buffer.from(await sheet.arrayBuffer()).subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  it('closes an external report on submitting its readings, with no signed copy (ADR-064)', async () => {
    expect((await signedCopy(workshopToken, report.id, await onePagePdf())).status).toBe(400);
    const given = { parts: [
      { features: [{ feature: 'Overall Length', nominal: '1045', tolerance: '±1', measured: '1045.5' }, { feature: 'Hole Distance', nominal: '7', tolerance: '±1', measured: '7.2' }] },
      { features: [{ feature: 'Bore', nominal: '50', tolerance: '±0.5', measured: '51' }, { feature: '' }] },
    ] };
    expect((await workshop('POST', `/quality-records/${report.id}/actions`, { action: 'SUBMIT', data: given })).status).toBe(403);
    const closed = await quality<Rec>('POST', `/quality-records/${report.id}/actions`, { action: 'SUBMIT', data: given });
    expect(closed.body).toMatchObject({ status: 'CLOSED', fields: { disposition: 'REJECTED' } });
    const decided = closed.body.fields.parts as Array<{ disposition: string; ncrRef?: string | null }>;
    expect(decided.map((p) => p.disposition)).toEqual(['ACCEPTED', 'REJECTED']);
    expect(decided[1]!.ncrRef).toMatch(/^NCR-/);
    // Done, it is no longer edited.
    expect((await quality('PATCH', `/quality-records/${report.id}`, { fields: { description: 'Changed after approval' } })).status).toBe(409);
  });

  let coc: Rec;

  it('prints the Certificate of Conformance and takes its signed copy', async () => {
    coc = (await record(quality, { kind: 'COC', stepId: step('1.2').id })).body;
    expect(coc.number).toBe(`AFRI-COC-${job}`);
    // Read to the end: a PDF left unread holds the response open, and the server's close waits for it.
    const cocPdf = await print(coc.id);
    expect(cocPdf.status).toBe(200);
    expect(Buffer.from(await cocPdf.arrayBuffer()).subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const doc = (await record(quality, { kind: 'DOCUMENT', section: 'PICTURE', title: 'Photo' })).body;
    expect((await signedCopy(qualityToken, doc.id, await onePagePdf())).status).toBe(400);
    expect((await print(doc.id)).status).toBe(400);
  });

  it('puts the signed forms in the data pack, and a form not yet signed is a gap that holds the pack back', async () => {
    const drafted = (await quality<Index>('POST', `/projects/${projectNumber}/data-pack-index`, {})).body;
    const items = drafted.items.map((i) => ({ ...i, applicable: !!i.fixed || ['Inspection Reports', 'Certificate of Conformance'].includes(i.name) }));
    expect((await quality('PATCH', `/data-pack-indexes/${drafted.id}`, { items })).status).toBe(200);
    // The COC not signed yet still counts as filed under its item: the index is signed off (ADR-082).
    expect((await quality('POST', `/data-pack-indexes/${drafted.id}/sign-offs`, {})).status).toBe(201);
    // The NCR the rejected part raised is closed here, its own steps tested in quality-records: the plan and the pack wait on it.
    await prisma.qualityRecord.updateMany({ where: { projectNumber, kind: 'NCR' }, data: { status: 'CLOSED' } });
    await signWholePlan(plan as unknown as Parameters<typeof signWholePlan>[0], { A: workshop, B: quality, C: quality });
    const over = await quality<{ items: Array<{ name: string; records: Array<{ number: string }> }>; gaps: string[] }>('GET', `/projects/${projectNumber}/data-pack`);
    expect(over.body.items.find((i) => i.name === 'Inspection Reports')?.records.map((r) => r.number)).toEqual([report.number]);
    expect(over.body.gaps).toEqual([`${coc.number}: signed copy not uploaded`]);
    // Not generated while it is missing (ADR-082): an unsigned form never goes in, not even as a draft (ADR-078).
    const held = await quality<ApiErrorBody & { error: { details: { gaps: string[] } } }>('POST', `/projects/${projectNumber}/data-packs`, {});
    expect(held.status).toBe(409);
    expect(held.body.error.details.gaps).toEqual([`${coc.number}: signed copy not uploaded`]);
    expect((await signedCopy(qualityToken, coc.id, await onePagePdf())).status).toBe(201);
    expect((await quality<{ gaps: string[] }>('GET', `/projects/${projectNumber}/data-pack`)).body.gaps).toEqual([]);
    // Signed, it goes in as its signed copy alone, behind its divider, never the unsigned page it was printed from:
    // cover, the index's divider and page, the plan's divider and page, the report's divider and the report signed on
    // screen, the COC's divider and its signed copy.
    type Generated = { pageCount: number; sections: Array<{ label: string; records: string[] }> };
    const signed = (await quality<Generated>('POST', `/projects/${projectNumber}/data-packs`, {})).body;
    expect(signed.sections.find((x) => x.label === 'Certificate of Conformance')?.records).toEqual([coc.number]);
    expect(signed.pageCount).toBe(9);
  });

  it('rolls migration 84 back and forward again, inside a transaction it then undoes', async () => {
    const column = async (db: Pick<typeof prisma, '$queryRaw'>) =>
      (await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'quality_files' AND column_name = 'signed_copy'`)[0]!.n;
    const attempt = prisma.$transaction(async (tx) => {
      for (const s of statements(ROLLBACK_94)) await tx.$executeRawUnsafe(s);
      for (const s of statements(ROLLBACK)) await tx.$executeRawUnsafe(s);
      expect(await column(tx)).toBe(0);
      expect(await tx.qualityRecord.count({ where: { projectNumber, kind: 'INSPECTION_REPORT' } })).toBe(0);
      for (const s of statements(ROLLBACK)) await tx.$executeRawUnsafe(s);
      for (const s of statements(MIGRATION)) await tx.$executeRawUnsafe(s);
      for (const s of statements(MIGRATION_94)) await tx.$executeRawUnsafe(s);
      expect(await column(tx)).toBe(1);
      throw new LookedOnly();
    }, { timeout: 30_000 });
    await expect(attempt).rejects.toBeInstanceOf(LookedOnly);
    expect(await column(prisma)).toBe(1);
  });
});
