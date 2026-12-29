// Real-HTTP + real-database tests for a project's quality records (ADR-051,
// Quality Control Roadmap phase 4): documents and their files, NCRs from
// raising to closing (and stopping a project being completed while open),
// concessions signed on paper and decided from the signed copy (ADR-058),
// technical queries answered by the Quality Engineer, the
// Certificate of Conformance, records waiting on their deciders, and the
// rollback of migration 80. Steps are signed on paper (ADR-056).
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';

const ROLLBACK = resolve(process.cwd(), 'prisma/rollbacks/20260101000080_quality_records.sql');
const MIGRATION = resolve(process.cwd(), 'prisma/migrations/20260101000080_quality_records/migration.sql');
// Rollbacks run newest first: the index (82) uses the document sections of 80.
const ROLLBACK_82 = resolve(process.cwd(), 'prisma/rollbacks/20260101000082_data_pack_index.sql');
const MIGRATION_82 = resolve(process.cwd(), 'prisma/migrations/20260101000082_data_pack_index/migration.sql');
const ROLLBACK_87 = resolve(process.cwd(), 'prisma/rollbacks/20260101000087_quality_integrity.sql');
const ROLLBACK_99 = resolve(process.cwd(), 'prisma/rollbacks/20260101000099_index_sign_offs.sql');
const MIGRATION_87 = resolve(process.cwd(), 'prisma/migrations/20260101000087_quality_integrity/migration.sql');
class LookedOnly extends Error {}
const statements = (file: string) => readFileSync(file, 'utf8').split(/;\s*$/m).map((s) => s.trim()).filter((s) => s.replace(/--.*$/gm, '').trim());

interface Rec {
  id: string; kind: string; number: string; status: string; title: string; section: string | null; step: { number: string } | null;
  fields: Record<string, unknown>; files: Array<{ id: string; fileName: string; contentType: string; size: number }>;
  events: Array<{ action: string; note: string | null }>;
}
interface Step { id: string; number: string }
interface Plan { id: string; stages: Array<{ steps: Step[] }> }
interface ApiErrorBody { error: { code: string; message: string } }

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);

describe('Quality records over real HTTP', () => {
  const run = runId();
  const projectNumber = `AFRI-${parseInt(run, 16) + 11}`;
  const job = projectNumber.slice(5);
  let server: TestServer;
  let admin: ReturnType<typeof client>;
  let quality: ReturnType<typeof client>;
  let qualityToken: string;
  let workshop: ReturnType<typeof client>;
  let workshopToken: string;
  let storeman: ReturnType<typeof client>;
  let storemanToken: string;
  let engineer: ReturnType<typeof client>;
  let plan: Plan;
  const step = (n: string) => plan.stages.flatMap((s) => s.steps).find((s) => s.number === n)!;
  const record = (api: ReturnType<typeof client>, body: Record<string, unknown>) => api<Rec & ApiErrorBody>('POST', `/projects/${projectNumber}/quality-records`, body);
  const act = (api: ReturnType<typeof client>, id: string, body: Record<string, unknown>) => api<Rec & ApiErrorBody>('POST', `/quality-records/${id}/actions`, body);
  const upload = (token: string, id: string, data: Buffer, name = 'mill cert.pdf') => fetch(`http://127.0.0.1:${server.port}/api/v1/quality-records/${id}/files`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(name) }, body: new Uint8Array(data),
  });

  async function user(label: string, roles: string[]) {
    const email = `it-qr-${label}-${run}@example.test`;
    const password = `It-${run}-qr`;
    expect((await admin('POST', '/users', { email, name: `${label} ${run}`, password, roleNames: roles, mustChangePassword: false })).status).toBe(201);
    const token = await login(server.port, email, password);
    return { api: client(server.port, token), token };
  }

  beforeAll(async () => {
    server = await startServer();
    admin = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    ({ api: quality, token: qualityToken } = await user('quality', ['QUALITY_ENGINEER']));
    ({ api: workshop, token: workshopToken } = await user('workshop', ['WORKSHOP_MANAGER']));
    ({ api: storeman, token: storemanToken } = await user('storeman', ['STORE_CONTROLLER']));
    // A second Quality Engineer, for a concession's Engineering approval (ADR-062).
    ({ api: engineer } = await user('engineer', ['QUALITY_ENGINEER']));
    expect((await admin('POST', '/projects', { projectNumber, name: `Manifold ${run}`, client: 'Northam Platinum', status: 'ACTIVE' })).status).toBe(201);
    const made = await quality<Plan>('POST', `/projects/${projectNumber}/quality-plans`, { item: 'Hot Air Distribution Outlet Manifold', quantity: '90', clientOrderNumber: '4500606170', drawingNumber: 'AFRI-05CB-032-D002' });
    expect(made.status).toBe(201);
    expect((await quality('PATCH', `/quality-plans/${made.body.id}`, { stages: [
      { name: 'Document Review', steps: [{ description: 'Approval of Drawings', workshopCheck: 'R', qualityCheck: 'H' }] },
      { name: 'Material Control', steps: [{ description: 'Traceability', workshopCheck: 'S', qualityCheck: 'C' }] },
      { name: 'Workshop Fabrication', steps: [{ description: 'Final Inspection', workshopCheck: 'H', qualityCheck: 'H' }] },
    ] })).status).toBe(200);
    expect((await workshop('POST', `/quality-plans/${made.body.id}/approve`)).status).toBe(200);
    plan = (await quality<Plan>('GET', `/quality-plans/${made.body.id}`)).body;
  });

  afterAll(async () => {
    await prisma.qualityRecord.deleteMany({ where: { projectNumber } });
    await prisma.qualityPlan.deleteMany({ where: { projectNumber } });
    await server?.close();
  });

  let cert: Rec;

  it('files a document in its data pack section, numbered for the job, with its files', async () => {
    expect((await record(quality, { kind: 'DOCUMENT', title: 'Mill certificate' })).body.error.message).toContain('data pack section');
    expect((await record(storeman, { kind: 'DOCUMENT', section: 'MATERIAL_CERTIFICATE', title: 'x' })).status).toBe(403);
    const res = await record(workshop, { kind: 'DOCUMENT', section: 'MATERIAL_CERTIFICATE', title: 'Mill certificate, 65NB pipe', documentRevision: '1', stepId: step('2.1').id }, );
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ number: `DOC-${job}-001`, status: 'FILED', section: 'MATERIAL_CERTIFICATE', step: { number: '2.1' } });
    cert = res.body;

    const ok = await upload(workshopToken, cert.id, PDF);
    expect(ok.status).toBe(201);
    expect(await ok.json()).toMatchObject({ fileName: 'mill cert.pdf', contentType: 'application/pdf', size: PDF.length });
    expect((await upload(workshopToken, cert.id, PNG, 'photo.png')).status).toBe(201);
    const text = await upload(workshopToken, cert.id, Buffer.from('not a pdf at all'), 'notes.txt');
    expect(text.status).toBe(400);
    expect((await text.json()).error.message).toContain('PDF, JPEG or PNG');
    // Refused before the body is read: a 413, or the connection closed under it.
    const big = await upload(workshopToken, cert.id, Buffer.concat([PDF, Buffer.alloc(10 * 1024 * 1024)])).then((r) => r.status, (e: { cause?: { code?: string } }) => e.cause?.code);
    expect([413, 'ECONNRESET', 'EPIPE']).toContain(big);
    expect((await upload(storemanToken, cert.id, PDF)).status).toBe(403);

    cert = (await quality<Rec>('GET', `/quality-records/${cert.id}`)).body;
    expect(cert.files.map((f) => f.contentType)).toEqual(['application/pdf', 'image/png']);
    const down = await fetch(`http://127.0.0.1:${server.port}/api/v1/quality-files/${cert.files[0]!.id}`, { headers: { authorization: `Bearer ${qualityToken}` } });
    expect(down.status).toBe(200);
    expect(down.headers.get('content-type')).toBe('application/pdf');
    expect(Buffer.from(await down.arrayBuffer()).equals(PDF)).toBe(true);
    expect((await fetch(`http://127.0.0.1:${server.port}/api/v1/quality-files/${cert.files[0]!.id}`, { headers: { authorization: `Bearer ${storemanToken}` } })).status).toBe(403);

    expect((await quality('DELETE', `/quality-files/${cert.files[1]!.id}`)).status).toBe(200);
  });

  it('issues a Certificate of Conformance only by the Quality Engineer, or the Workshop Manager for Quality (ADR-094)', async () => {
    expect((await record(storeman, { kind: 'COC' })).status).toBe(403);
  });

  let ncr: Rec;

  it('raises an NCR on a step, and keeps the project from being completed while it is open', async () => {
    expect((await record(workshop, { kind: 'NCR', fields: { sources: ['MANUFACTURING'] } })).body.error.message).toContain('Describe the non-conformity');
    const res = await record(workshop, { kind: 'NCR', stepId: step('3.1').id, fields: { sources: ['MANUFACTURING'], description: 'Hole distance from top 7 mm instead of 8 mm' } });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ number: `NCR-${job}-001`, status: 'OPEN', step: { number: '3.1' } });
    expect(res.body.fields).toMatchObject({ reportType: 'NON_CONFORMANCE', orderNumber: '4500606170' });
    ncr = res.body;
    const done = await admin<ApiErrorBody>('PATCH', `/projects/${projectNumber}`, { status: 'COMPLETED' });
    expect(done.body.error.message).toContain('1 NCR still open');
  });

  it('corrects an NCR, sends it back unless the action is effective and the originator satisfied, and lets only the Quality Engineer close it', async () => {
    expect((await act(workshop, ncr.id, { action: 'CLOSE', data: { effective: true, satisfied: true } })).status).toBe(409);
    expect((await act(workshop, ncr.id, { action: 'CORRECT', data: {} })).status).toBe(400);
    expect((await act(workshop, ncr.id, { action: 'CORRECT', data: { action: 'Holes re-drilled at 8 mm', byWho: 'D. Mokoena', completedOn: '2026-09-24' } })).body.status).toBe('CORRECTED');
    expect((await act(workshop, ncr.id, { action: 'CLOSE', data: { effective: true, satisfied: true } })).status).toBe(403);
    expect((await act(quality, ncr.id, { action: 'CLOSE', data: { effective: true } })).status).toBe(400);
    const again = await act(quality, ncr.id, { action: 'CLOSE', note: 'Two holes still at 7 mm', data: { effective: false, satisfied: false } });
    expect(again.body.status).toBe('OPEN');
    expect((await act(workshop, ncr.id, { action: 'CORRECT', data: { action: 'All holes re-drilled and checked' } })).body.status).toBe('CORRECTED');
    // Effective, but the originator isn't satisfied: still open.
    expect((await act(quality, ncr.id, { action: 'CLOSE', note: 'Client wants them reamed', data: { effective: true, satisfied: false } })).body.status).toBe('OPEN');
    expect((await act(workshop, ncr.id, { action: 'CORRECT', data: { action: 'Holes reamed to 8 mm H7' } })).body.status).toBe('CORRECTED');
    const closed = await act(quality, ncr.id, { action: 'CLOSE', note: 'Checked on the floor', data: { effective: true, satisfied: true } });
    expect(closed.body.status).toBe('CLOSED');
    expect(closed.body.events.map((e) => e.action)).toEqual(['RAISE', 'CORRECT', 'NOT_EFFECTIVE', 'CORRECT', 'NOT_SATISFIED', 'CORRECT', 'CLOSE']);
  });

  it('approves a concession on screen, row by row: Quality, a second Quality Engineer, the requester, then the release (ADR-062)', async () => {
    // ADR-069: raised by the Quality Engineer; ADR-094: or the Workshop Manager for Quality (director-in-quality), never someone in no Quality role.
    const byWorkshop = await record(admin, { kind: 'CONCESSION', fields: { deviation: 'x', reason: 'y' } });
    expect(byWorkshop.status).toBe(403);
    expect(byWorkshop.body.error.message).toContain('raised by the Quality Engineer');
    const res = await record(quality, { kind: 'CONCESSION', fields: { changes: ['DESIGN', 'MANUFACTURING_PROCESS'], deviation: 'Hole distance from top changed from 8 mm to 7 mm', reason: 'To align the manifold and nozzles' } });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ number: `CR-${job}-001`, status: 'PENDING' });
    expect(res.body.fields).toMatchObject({ effect: 'None', drawingNumber: 'AFRI-05CB-032-D002', supplier: 'Afrinov (Pty) Ltd', description: 'Hot Air Distribution Outlet Manifold' });
    const cr = res.body;
    const approve = (api: ReturnType<typeof client>, as: string) => act(api, cr.id, { action: 'APPROVE', data: { as } });
    // Each waits on its own people: the Quality Engineers, the requester being the one who raised it.
    const waitingOf = async (api: ReturnType<typeof client>) => (await api<Array<{ number: string; waitingFor: string }>>('GET', '/quality-records/waiting')).body.find((w) => w.number === cr.number)?.waitingFor;
    expect(await waitingOf(quality)).toBe('Approval by Afrinov (Quality) or Afrinov (Engineering) or the requester');
    expect(await waitingOf(engineer)).toBe('Approval by Afrinov (Quality) or Afrinov (Engineering)');
    expect(await waitingOf(workshop)).toBeUndefined();
    // No signed copy any more: it is approved on screen.
    const signed = await fetch(`http://127.0.0.1:${server.port}/api/v1/quality-records/${cr.id}/signed-copy`, {
      method: 'POST', headers: { authorization: `Bearer ${workshopToken}`, 'content-type': 'application/octet-stream', 'x-file-name': 'CR signed.pdf' }, body: new Uint8Array(PDF),
    });
    expect(signed.status).toBe(400);

    expect((await approve(quality, 'RELEASE')).status).toBe(403);
    expect((await approve(workshop, 'QUALITY')).status).toBe(403);
    expect((await approve(engineer, 'REQUESTER')).status).toBe(403);
    expect((await approve(workshop, 'REQUESTER')).status).toBe(403);
    expect((await act(quality, cr.id, { action: 'APPROVE', data: { as: 'NOPE' } })).status).toBe(400);
    const q = await approve(quality, 'QUALITY');
    expect(q.status).toBe(200);
    expect((q.body.fields.approvals as Record<string, { by: string }>).QUALITY?.by).toBe(`quality ${run}`);
    // Approved by someone: the form no longer changes.
    expect((await quality('PATCH', `/quality-records/${cr.id}`, { fields: { reason: 'Other' } })).status).toBe(409);
    // Engineering is a second Quality Engineer, never the one who approved Quality.
    const same = await approve(quality, 'ENGINEERING');
    expect(same.status).toBe(403);
    expect(same.body.error.message).toContain('second Quality Engineer');
    // The release waits for the other three.
    const early = await approve(workshop, 'RELEASE');
    expect(early.status).toBe(409);
    expect(early.body.error.message).toContain('once Quality, Engineering and the requester');
    expect((await approve(engineer, 'ENGINEERING')).status).toBe(200);
    expect((await approve(quality, 'REQUESTER')).status).toBe(200);
    expect(await waitingOf(workshop)).toBe('Approval by the Workshop Manager (release)');
    expect(await waitingOf(quality)).toBeUndefined();
    const released = await approve(workshop, 'RELEASE');
    expect(released.body.status).toBe('APPROVED');
    expect(released.body.events.map((e) => e.action).slice(-4)).toEqual(['APPROVE', 'APPROVE', 'APPROVE', 'APPROVE']);
    expect((await approve(workshop, 'RELEASE')).status).toBe(409);
    const sheet = await fetch(`http://127.0.0.1:${server.port}/api/v1/quality-records/${cr.id}/print`, { headers: { authorization: `Bearer ${qualityToken}` } });
    expect(sheet.status).toBe(200);
    expect(sheet.headers.get('content-disposition')).toContain(`${cr.number} Concession Request.pdf`);

    // Rejected, with reasons, by Quality, Engineering or the release; the requester withdraws instead.
    const second = (await record(quality, { kind: 'CONCESSION', fields: { deviation: 'Use 304 instead of 316', reason: 'Stock' } })).body;
    expect((await act(quality, second.id, { action: 'REJECT', data: { as: 'REQUESTER' } })).status).toBe(409);
    expect((await act(engineer, second.id, { action: 'REJECT', data: { as: 'ENGINEERING' } })).status).toBe(400);
    const rejected = await act(engineer, second.id, { action: 'REJECT', note: '316 is specified for the acid duty', data: { as: 'ENGINEERING' } });
    expect(rejected.body.status).toBe('REJECTED');
    expect(rejected.body.fields.rejection).toMatchObject({ as: 'ENGINEERING', reasons: '316 is specified for the acid duty' });
  });

  it('answers and closes a technical query by the Quality Engineer', async () => {
    expect((await record(workshop, { kind: 'TECHNICAL_QUERY', fields: { query: 'x' } })).body.error.message).toContain('title');
    const tq = (await record(workshop, { kind: 'TECHNICAL_QUERY', title: 'Flange rating', fields: { query: 'Drawing shows PN16, order says PN10', proposedSolution: 'Use PN16' } })).body;
    expect(tq).toMatchObject({ number: `TQ-${job}-001`, status: 'OPEN' });
    expect((await act(workshop, tq.id, { action: 'ANSWER', data: { response: 'x' } })).status).toBe(403);
    expect((await act(quality, tq.id, { action: 'ANSWER', data: {} })).status).toBe(400);
    expect((await act(quality, tq.id, { action: 'ANSWER', data: { response: 'PN16 as drawn' } })).body.status).toBe('ANSWERED');
    expect((await act(workshop, tq.id, { action: 'CLOSE' })).status).toBe(403);
    const closed = await act(quality, tq.id, { action: 'CLOSE' });
    expect(closed.body.status).toBe('CLOSED');
    expect(closed.body.fields).toMatchObject({ response: 'PN16 as drawn' });
  });

  it('issues the Certificate of Conformance against the approved plan', async () => {
    const coc = await record(quality, { kind: 'COC', stepId: step('3.1').id });
    expect(coc.status).toBe(201);
    expect(coc.body).toMatchObject({ number: `AFRI-COC-${job}`, status: 'ISSUED', title: 'Certificate of Conformance' });
    expect(coc.body.fields).toMatchObject({ orderNumber: '4500606170', itemDescription: 'Hot Air Distribution Outlet Manifold', quantity: '90', deliveryAddress: 'Northam Platinum', partNumber: null, remarks: null });
    // ADR-068: dated the day it is issued, unless another date is given.
    expect(coc.body.fields.issueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect((await record(quality, { kind: 'COC', fields: { issueDate: '01-07-2016' } })).status).toBe(400);
    // A second certificate for its own scope, with the part and its revision: the scope names it.
    const seals = await record(quality, { kind: 'COC', fields: { issueDate: '2026-12-04', partNumber: 'CH9753 Rev E', remarks: 'Seals inspected as per the BOM, dimensionally and visually found OK' } });
    expect(seals.body.number).toBe(`AFRI-COC-${job}-2`);
    expect(seals.body.title).toBe('Certificate of Conformance, Seals inspected as per the BOM, dimensionally and visually found OK');
    expect(seals.body.fields).toMatchObject({ issueDate: '2026-12-04', partNumber: 'CH9753 Rev E', remarks: 'Seals inspected as per the BOM, dimensionally and visually found OK' });
    expect((await quality('PATCH', `/quality-records/${coc.body.id}`, { title: 'x' })).status).toBe(409);
  });

  it("lists a project's records for those who may see its plan", async () => {
    const list = await quality<Array<{ number: string; kind: string; files: number }>>('GET', `/projects/${projectNumber}/quality-records`);
    expect(list.body.map((r) => r.number)).toEqual([`DOC-${job}-001`, `NCR-${job}-001`, `CR-${job}-001`, `CR-${job}-002`, `TQ-${job}-001`, `AFRI-COC-${job}`, `AFRI-COC-${job}-2`]);
    expect(list.body[0]!.files).toBe(1);
    expect((await quality<unknown[]>('GET', `/projects/${projectNumber}/quality-records?kind=NCR`)).body).toHaveLength(1);
    expect((await storeman('GET', `/projects/${projectNumber}/quality-records`)).status).toBe(403);
  });

  it("keeps a record on its own project's plan in the database itself (migration 87)", async () => {
    // Another project's plan, made and thrown away inside a transaction; the check is forced at once rather than at commit.
    const mine = await prisma.qualityRecord.findFirstOrThrow({ where: { projectNumber }, select: { id: true, createdById: true } });
    const attempt = prisma.$transaction(async (tx) => {
      const elsewhere = await tx.project.create({ data: { projectNumber: `IT-QX-${run}`, name: 'Another job' } });
      const plan = await tx.qualityPlan.create({ data: { projectNumber: elsewhere.projectNumber, revision: 0, item: 'x', createdById: mine.createdById, steps: { create: [{ stageNo: 1, stageName: 'S', position: 1, description: 'D' }] } }, include: { steps: true } });
      await tx.qualityRecord.update({ where: { id: mine.id }, data: { stepId: plan.steps[0]!.id } });
      await tx.$executeRawUnsafe('SET CONSTRAINTS "quality_records_step_project" IMMEDIATE');
    });
    await expect(attempt).rejects.toThrow(/another project/);
  });

  it('rolls migration 87 back and forward again, inside a transaction it then undoes', async () => {
    const triggers = async (db: Pick<typeof prisma, '$queryRaw'>) =>
      (await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM pg_trigger WHERE tgname IN ('quality_records_step_project', 'data_packs_project')`)[0]!.n;
    const attempt = prisma.$transaction(async (tx) => {
      for (const s of statements(ROLLBACK_87)) await tx.$executeRawUnsafe(s);
      expect(await triggers(tx)).toBe(0);
      for (const s of statements(ROLLBACK_87)) await tx.$executeRawUnsafe(s);
      for (const s of statements(MIGRATION_87)) await tx.$executeRawUnsafe(s);
      expect(await triggers(tx)).toBe(2);
      throw new LookedOnly();
    }, { timeout: 30_000 });
    await expect(attempt).rejects.toBeInstanceOf(LookedOnly);
    expect(await triggers(prisma)).toBe(2);
  });

  it('rolls migration 80 back and forward again, inside a transaction it then undoes', async () => {
    const tables = async (db: Pick<typeof prisma, '$queryRaw'>) =>
      (await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM pg_tables WHERE tablename IN ('quality_records', 'quality_record_events', 'quality_files')`)[0]!.n;
    const attempt = prisma.$transaction(async (tx) => {
      for (const s of statements(ROLLBACK_99)) await tx.$executeRawUnsafe(s);
      for (const s of statements(ROLLBACK_87)) await tx.$executeRawUnsafe(s);
      for (const s of statements(ROLLBACK_82)) await tx.$executeRawUnsafe(s);
      for (const s of statements(ROLLBACK)) await tx.$executeRawUnsafe(s);
      expect(await tables(tx)).toBe(0);
      for (const s of statements(ROLLBACK)) await tx.$executeRawUnsafe(s);
      for (const s of statements(MIGRATION)) await tx.$executeRawUnsafe(s);
      for (const s of statements(MIGRATION_82)) await tx.$executeRawUnsafe(s);
      expect(await tables(tx)).toBe(3);
      throw new LookedOnly();
    }, { timeout: 30_000 });
    await expect(attempt).rejects.toBeInstanceOf(LookedOnly);
    expect(await tables(prisma)).toBe(3);
  });
});
