// Real-HTTP + real-database tests for a project's data pack (ADR-052, built
// from its index, ADR-053): the items and their gaps, generating versions as
// one PDF with the signed index, the plan (as printed, its clearances
// signed in the system, ADR-060) and the filed documents in it, approving
// only from a signed index and plan with no gaps and nothing changed since, and
// the rollback of migration 81.
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, signWholePlan, startServer, type TestServer } from './helpers.js';

const ROLLBACK = resolve(process.cwd(), 'prisma/rollbacks/20260101000081_data_packs.sql');
const MIGRATION = resolve(process.cwd(), 'prisma/migrations/20260101000081_data_packs/migration.sql');
// Rollbacks run newest first: the index (82) is named by packs.
const ROLLBACK_82 = resolve(process.cwd(), 'prisma/rollbacks/20260101000082_data_pack_index.sql');
const ROLLBACK_96 = resolve(process.cwd(), 'prisma/rollbacks/20260101000096_index_sign_offs.sql');
const MIGRATION_82 = resolve(process.cwd(), 'prisma/migrations/20260101000082_data_pack_index/migration.sql');
class LookedOnly extends Error {}
const statements = (file: string) => readFileSync(file, 'utf8').split(/;\s*$/m).map((s) => s.trim()).filter((s) => s.replace(/--.*$/gm, '').trim());

interface Pack { id: string; version: number; status: string; pageCount: number; gaps: string[]; index: { revision: number; signed: boolean } | null; sections: Array<{ label: string; applicable: boolean; records: string[] }> }
interface Item { key: string; name: string; fixed: string | null; applicable: boolean; defaultSection: string | null; defaultKinds: string[] }
interface Index { id: string; revision: number; status: string; items: Item[] }
interface Overview { number: string; index: { id: string; revision: number; status: string } | null; items: Array<{ name: string; applicable: boolean; records: Array<{ number: string }> }>; gaps: string[]; packs: Pack[] }
interface Step { id: string; number: string }
interface Plan { id: string; stages: Array<{ steps: Step[] }> }
interface ApiErrorBody { error: { code: string; message: string } }

async function onePagePdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]);
  return Buffer.from(await doc.save());
}
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');

describe('Data packs over real HTTP', () => {
  const run = runId();
  const projectNumber = `AFRI-${parseInt(run, 16) + 13}`;
  const job = projectNumber.slice(5);
  let server: TestServer;
  let admin: ReturnType<typeof client>;
  let quality: ReturnType<typeof client>;
  let qualityToken: string;
  let workshop: ReturnType<typeof client>;
  let workshopToken: string;
  let storemanToken: string;
  let plan: Plan;
  let index: Index;
  let drawing: { id: string; number: string };
  const step = (n: string) => plan.stages.flatMap((s) => s.steps).find((s) => s.number === n)!;
  const post = (token: string, path: string, data: Buffer, name: string) => fetch(`http://127.0.0.1:${server.port}/api/v1${path}`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(name) }, body: new Uint8Array(data),
  });
  const download = (token: string, id: string) => fetch(`http://127.0.0.1:${server.port}/api/v1/data-packs/${id}/pdf`, { headers: { authorization: `Bearer ${token}` } });
  const generate = () => quality<Pack & ApiErrorBody>('POST', `/projects/${projectNumber}/data-packs`, {});
  /** The index's items with some made applicable or not, by name. */
  const withApplicable = (items: Item[], set: Record<string, boolean>) => items.map((i) => ({ ...i, applicable: set[i.name] ?? i.applicable }));
  /** Saves the draft's items, then signs it: with an uploaded scan, or signed off in the system (ADR-070). */
  async function saveAndSign(draft: Index, items: Item[], inSystem = false) {
    expect((await quality('PATCH', `/data-pack-indexes/${draft.id}`, { items })).status).toBe(200);
    if (inSystem) {
      expect((await quality('POST', `/data-pack-indexes/${draft.id}/sign-offs`, { party: 'QUALITY' })).status).toBe(201);
      expect((await workshop('POST', `/data-pack-indexes/${draft.id}/sign-offs`, { party: 'WORKSHOP' })).status).toBe(201);
    } else {
      expect((await post(qualityToken, `/data-pack-indexes/${draft.id}/signed-copy`, await onePagePdf(), 'Index signed.pdf')).status).toBe(200);
    }
    index = (await quality<{ signed: Index }>('GET', `/projects/${projectNumber}/data-pack-index`)).body.signed!;
  }

  async function user(label: string, roles: string[]) {
    const email = `it-dp-${label}-${run}@example.test`;
    const password = `It-${run}-dp`;
    expect((await admin('POST', '/users', { email, name: `${label} ${run}`, password, roleNames: roles, mustChangePassword: false })).status).toBe(201);
    const token = await login(server.port, email, password);
    return { api: client(server.port, token), token };
  }

  beforeAll(async () => {
    server = await startServer();
    admin = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    ({ api: quality, token: qualityToken } = await user('quality', ['QUALITY_ENGINEER']));
    ({ api: workshop, token: workshopToken } = await user('workshop', ['WORKSHOP_MANAGER']));
    ({ token: storemanToken } = await user('storeman', ['STORE_CONTROLLER']));
    expect((await admin('POST', '/projects', { projectNumber, name: `Manifold ${run}`, client: 'Northam Platinum', status: 'ACTIVE' })).status).toBe(201);
    const made = await quality<Plan>('POST', `/projects/${projectNumber}/quality-plans`, { item: 'Hot Air Distribution Outlet Manifold', quantity: '90', clientOrderNumber: '4500606170' });
    expect((await quality('PATCH', `/quality-plans/${made.body.id}`, { stages: [
      { name: 'Document Review', steps: [{ description: 'Approval of Drawings', dataBook: true, workshopCheck: 'R', qualityCheck: 'H' }] },
      { name: 'Workshop Fabrication', steps: [
        { description: 'Data Pack', workshopCheck: 'H', qualityCheck: 'H' },
        { description: 'Release to Client', workshopCheck: 'S', qualityCheck: 'V' },
      ] },
    ] })).status).toBe(200);
    expect((await workshop('POST', `/quality-plans/${made.body.id}/approve`)).status).toBe(200);
    plan = (await quality<Plan>('GET', `/quality-plans/${made.body.id}`)).body;
  });

  afterAll(async () => {
    await prisma.dataPack.deleteMany({ where: { projectNumber } });
    await prisma.dataPackIndex.deleteMany({ where: { projectNumber } });
    await prisma.qualityRecord.deleteMany({ where: { projectNumber } });
    await prisma.qualityPlan.deleteMany({ where: { projectNumber } });
    await server?.close();
  });

  it('asks for an index before a pack, and holds what the signed index says', async () => {
    const none = await workshop<Overview>('GET', `/projects/${projectNumber}/data-pack`);
    expect(none.body).toMatchObject({ number: `AFRI-02A-${job}-06-05-14`, index: null, gaps: ['There is no data pack index yet: draft it from the template.'] });
    expect((await generate()).status).toBe(409);
    const drafted = await quality<Index>('POST', `/projects/${projectNumber}/data-pack-index`, {});
    expect(drafted.status).toBe(201);
    // Only the drawings apply on this job, for now.
    await saveAndSign(drafted.body, drafted.body.items.map((i) => ({ ...i, applicable: !!i.fixed || i.name === 'Drawings' })));
    const res = await workshop<Overview>('GET', `/projects/${projectNumber}/data-pack`);
    expect(res.body.index).toMatchObject({ revision: 0, status: 'SIGNED' });
    expect(res.body.items.filter((i) => i.applicable).map((i) => i.name)).toEqual(['Index', 'QCP – Quality Control Plan', 'Drawings']);
    expect(res.body.gaps).toEqual([
      'Quality plan Rev 0: 6 of 6 clearances still to sign.',
      'Drawings: nothing filed', '1.1 Approval of Drawings: no record for the data book',
    ]);
  });

  it('files the drawing for the data book step', async () => {
    drawing = (await quality<{ id: string; number: string }>('POST', `/projects/${projectNumber}/quality-records`, { kind: 'DOCUMENT', section: 'DRAWING', title: 'GA drawing AFRI-05CB-032-D002 Rev 0', stepId: step('1.1').id })).body;
    expect((await post(qualityToken, `/quality-records/${drawing.id}/files`, await onePagePdf(), 'D002.pdf')).status).toBe(201);
    expect((await post(workshopToken, `/quality-records/${drawing.id}/files`, PNG, 'photo.png')).status).toBe(201);
    const gaps = (await quality<Overview>('GET', `/projects/${projectNumber}/data-pack`)).body.gaps;
    expect(gaps).toEqual([expect.stringContaining('clearances still to sign')]);
  });

  let v1: Pack;

  it('generates a draft from a revised index not yet signed, with the gaps on it, as one PDF', async () => {
    const rev1 = (await quality<Index>('POST', `/data-pack-indexes/${index.id}/revisions`, {})).body;
    expect(rev1).toMatchObject({ revision: 1, status: 'DRAFT' });
    expect((await quality('PATCH', `/data-pack-indexes/${rev1.id}`, { items: withApplicable(rev1.items, { 'Dye Penetrant Test': true }) })).status).toBe(200);
    expect((await workshop('POST', `/projects/${projectNumber}/data-packs`, {})).status).toBe(403);
    const res = await generate();
    expect(res.status).toBe(201);
    v1 = res.body;
    expect(v1).toMatchObject({ version: 1, status: 'DRAFT', index: { revision: 1, signed: false } });
    expect(v1.gaps).toEqual([expect.stringContaining('Index Rev 1 is not signed off yet'), expect.stringContaining('Quality plan Rev 0: 6 of 6 clearances still to sign'), 'Dye Penetrant Test: nothing filed']);
    expect(v1.sections.find((s) => s.label === 'Drawings')).toMatchObject({ applicable: true, records: [drawing.number] });
    // Cover, the index's divider and its page saying it is not signed, the plan's divider and the plan as printed for signing (one page),
    // the drawings' divider, the drawing's PDF and its photo.
    expect(v1.pageCount).toBe(8);
    const pdf = await download(workshopToken, v1.id);
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    const doc = await PDFDocument.load(new Uint8Array(await pdf.arrayBuffer()));
    expect(doc.getPageCount()).toBe(8);
    expect(doc.getTitle()).toBe(`AFRI-02A-${job}-06-05-14 Data Pack, version 1`);
    expect((await download(storemanToken, v1.id)).status).toBe(403);
    const gapped = await quality<ApiErrorBody>('POST', `/data-packs/${v1.id}/approve`);
    expect(gapped.status).toBe(409);
    expect(gapped.body.error.message).toContain('not signed off yet');
  });

  it('approves only the latest version, from the signed index, with no gaps and nothing changed since', async () => {
    const draft = (await quality<{ draft: Index }>('GET', `/projects/${projectNumber}/data-pack-index`)).body.draft!;
    // Signed off in the system (ADR-070): the pack's index page is the index printed with the sign-offs.
    await saveAndSign(draft, withApplicable(draft.items, { 'Dye Penetrant Test': false }), true);
    expect(index).toMatchObject({ revision: 1, status: 'SIGNED' });
    // Every column the plan asks for signed in the system (ADR-060): no client column on this plan.
    await signWholePlan(plan as unknown as Parameters<typeof signWholePlan>[0], { A: workshop, B: quality, C: quality });
    const v2 = (await generate()).body;
    expect(v2).toMatchObject({ version: 2, gaps: [], index: { revision: 1, signed: true } });
    // The index as signed off and the plan as signed: one page each.
    expect(v2.pageCount).toBe(8);
    expect((await quality('POST', `/data-packs/${v1.id}/approve`)).status).toBe(409);
    expect((await workshop('POST', `/data-packs/${v2.id}/approve`)).status).toBe(403);
    expect((await admin('POST', `/data-packs/${v2.id}/approve`)).status).toBe(403);

    expect((await post(qualityToken, `/quality-records/${drawing.id}/files`, await onePagePdf(), 'D002 Rev 1.pdf')).status).toBe(201);
    const stale = await quality<ApiErrorBody>('POST', `/data-packs/${v2.id}/approve`);
    expect(stale.status).toBe(409);
    expect(stale.body.error.message).toContain('changed since');

    const v3 = (await generate()).body;
    expect(v3.pageCount).toBe(9);
    const ok = await quality<Pack>('POST', `/data-packs/${v3.id}/approve`);
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('APPROVED');
  });

  it('issues the Certificate of Conformance, filed signed', async () => {
    const coc = await quality<{ id: string }>('POST', `/projects/${projectNumber}/quality-records`, { kind: 'COC', stepId: step('2.2').id });
    expect(coc.status).toBe(201);
    // Signed and stamped on paper, the scan back in (ADR-054): the pack holds it in place of the printed page.
    expect((await post(qualityToken, `/quality-records/${coc.body.id}/signed-copy`, await onePagePdf(), 'COC signed.pdf')).status).toBe(201);
  });

  it('supersedes the approved pack when a later version is approved', async () => {
    const rev2 = (await quality<Index>('POST', `/data-pack-indexes/${index.id}/revisions`, {})).body;
    await saveAndSign(rev2, withApplicable(rev2.items, { 'Certificate of Conformance': true }));
    const v4 = (await generate()).body;
    expect(v4.gaps).toEqual([]);
    expect((await quality('POST', `/data-packs/${v4.id}/approve`)).status).toBe(200);
    const all = (await quality<Overview>('GET', `/projects/${projectNumber}/data-pack`)).body.packs;
    expect(all.map((p) => [p.version, p.status])).toEqual([[4, 'APPROVED'], [3, 'SUPERSEDED'], [2, 'DRAFT'], [1, 'DRAFT']]);
  });

  it('rolls migration 81 back and forward again, inside a transaction it then undoes', async () => {
    const table = async (db: Pick<typeof prisma, '$queryRaw'>) =>
      (await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM pg_tables WHERE tablename = 'data_packs'`)[0]!.n;
    const attempt = prisma.$transaction(async (tx) => {
      for (const s of statements(ROLLBACK_96)) await tx.$executeRawUnsafe(s);
      for (const s of statements(ROLLBACK_82)) await tx.$executeRawUnsafe(s);
      for (const s of statements(ROLLBACK)) await tx.$executeRawUnsafe(s);
      expect(await table(tx)).toBe(0);
      for (const s of statements(ROLLBACK)) await tx.$executeRawUnsafe(s);
      for (const s of statements(MIGRATION)) await tx.$executeRawUnsafe(s);
      for (const s of statements(MIGRATION_82)) await tx.$executeRawUnsafe(s);
      expect(await table(tx)).toBe(1);
      throw new LookedOnly();
    }, { timeout: 30_000 });
    await expect(attempt).rejects.toBeInstanceOf(LookedOnly);
    expect(await table(prisma)).toBe(1);
  });
});
