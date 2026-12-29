// Real-HTTP + real-database tests for the data pack index (ADR-053): the
// built-in default (AFRI-1404's index, not edited in the app), a project's
// index drafted from it and edited for the job, printed, signed by uploading the stamped scan,
// revised; records filed under its items; signed off in the system by the
// Quality Engineer alone (ADR-071, ADR-077); and the rollbacks of migrations
// 82, 99, 111, 113 and 115.
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';
import { DataPackIndexService } from '../src/modules/quality/data-pack-index.service.js';

const ROLLBACK = resolve(process.cwd(), 'prisma/rollbacks/20260101000082_data_pack_index.sql');
const MIGRATION = resolve(process.cwd(), 'prisma/migrations/20260101000082_data_pack_index/migration.sql');
const ROLLBACK_99 = resolve(process.cwd(), 'prisma/rollbacks/20260101000099_index_sign_offs.sql');
const MIGRATION_99 = resolve(process.cwd(), 'prisma/migrations/20260101000099_index_sign_offs/migration.sql');
const ROLLBACK_111 = resolve(process.cwd(), 'prisma/rollbacks/20260101000111_index_template_names.sql');
const MIGRATION_111 = resolve(process.cwd(), 'prisma/migrations/20260101000111_index_template_names/migration.sql');
const ROLLBACK_113 = resolve(process.cwd(), 'prisma/rollbacks/20260101000113_index_quality_signs.sql');
const MIGRATION_113 = resolve(process.cwd(), 'prisma/migrations/20260101000113_index_quality_signs/migration.sql');
const ROLLBACK_115 = resolve(process.cwd(), 'prisma/rollbacks/20260101000115_document_sections.sql');
const MIGRATION_115 = resolve(process.cwd(), 'prisma/migrations/20260101000115_document_sections/migration.sql');
class LookedOnly extends Error {}
const statements = (file: string) => readFileSync(file, 'utf8').split(/;\s*$/m).map((s) => s.trim()).filter((s) => s.replace(/--.*$/gm, '').trim());

interface Item { key: string; name: string; fixed: string | null; applicable: boolean; defaultSection: string | null; defaultKinds: string[] }
interface SignOff { by: { id: string; name: string }; role: string; roleLabel: string; initialAndSurname: string; at: string; remark: string | null }
interface Index {
  id: string; number: string; revision: number; status: string; items: Item[]; signedCopy: { fileName: string; contentType: string } | null;
  signOffs: Partial<Record<'QUALITY' | 'WORKSHOP', SignOff>>; signedIn: 'SYSTEM' | 'PAPER' | null;
}
interface TemplateItem { name: string; fixed: string | null; defaultSection: string | null; defaultKinds: string[] }
interface ApiErrorBody { error: { code: string; message: string } }

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

describe('Data pack index over real HTTP', () => {
  const run = runId();
  const projectNumber = `AFRI-${parseInt(run, 16) + 17}`;
  const job = projectNumber.slice(5);
  let server: TestServer;
  let admin: ReturnType<typeof client>;
  let quality: ReturnType<typeof client>;
  let qualityToken: string;
  let workshop: ReturnType<typeof client>;
  let storeman: ReturnType<typeof client>;
  let director: ReturnType<typeof client>;
  let both: ReturnType<typeof client>;
  let template: TemplateItem[];
  let index: Index;
  let added: { code: string; label: string; position: number; active: boolean } | undefined;
  const upload = (id: string, data: Buffer, token = qualityToken) => fetch(`http://127.0.0.1:${server.port}/api/v1/data-pack-indexes/${id}/signed-copy`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent('Index signed and stamped.pdf') }, body: new Uint8Array(data),
  });

  async function user(label: string, roles: string[]) {
    const email = `it-dpi-${label}-${run}@example.test`;
    const password = `It-${run}-dpi`;
    expect((await admin('POST', '/users', { email, name: `${label} ${run}`, password, roleNames: roles, mustChangePassword: false })).status).toBe(201);
    const token = await login(server.port, email, password);
    return { api: client(server.port, token), token };
  }

  beforeAll(async () => {
    server = await startServer();
    admin = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    ({ api: quality, token: qualityToken } = await user('quality', ['QUALITY_ENGINEER']));
    ({ api: workshop } = await user('workshop', ['WORKSHOP_MANAGER']));
    ({ api: storeman } = await user('storeman', ['STORE_CONTROLLER']));
    ({ api: director } = await user('director', ['DIRECTOR']));
    // A Quality Engineer who is also the Workshop Manager: signs as the Quality Engineer.
    ({ api: both } = await user('both', ['QUALITY_ENGINEER', 'WORKSHOP_MANAGER']));
    expect((await admin('POST', '/projects', { projectNumber, name: `Manifold ${run}`, status: 'ACTIVE' })).status).toBe(201);
    template = await prisma.dataPackIndexTemplateItem.findMany({ orderBy: { position: 'asc' }, select: { name: true, fixed: true, defaultSection: true, defaultKinds: true } });
  });

  /** Sections the stand-in test adds, deleted with this run's own. */
  const standInSections: string[] = [];

  afterAll(async () => {
    await prisma.qualityRecord.deleteMany({ where: { projectNumber } });
    await prisma.dataPackIndex.deleteMany({ where: { projectNumber } });
    // Sections are never deleted in the app; this run's own goes, so suites don't share it.
    if (added) await prisma.qualityDocumentSection.deleteMany({ where: { code: added.code } });
    if (standInSections.length) await prisma.qualityDocumentSection.deleteMany({ where: { code: { in: standInSections } } });
    await server?.close();
  });

  it("starts from AFRI-1404's index, built in and no longer edited in the app", async () => {
    expect(template.map((t) => t.name)).toEqual([
      'Index', 'QCP – Quality Control Plan', 'Drawings', 'Material Certificate', 'Welder Qualifications', 'Dye Penetrant Test',
      'Pickle and passivate', 'Final Assembly', 'Concession, Non-Conformance and Technical Query Reports', 'Inspection Reports', 'Certificate of Conformance',
    ]);
    // Named for all three kinds filed under it (migration 111), so a client reading the index sees NCRs are in the pack.
    expect(template.find((t) => t.name === 'Concession, Non-Conformance and Technical Query Reports')?.defaultKinds).toEqual(['CONCESSION', 'NCR', 'TECHNICAL_QUERY']);
    // Pickling records reach their item by section (migrations 110 and 111).
    expect(template.find((t) => t.name === 'Pickle and passivate')?.defaultSection).toBe('PICKLING');
    expect((await quality('GET', '/data-pack-index-template')).status).toBe(404);
    expect((await quality('PUT', '/data-pack-index-template', { items: template })).status).toBe(404);
  });

  it("drafts a project's index from the template, numbered for the job", async () => {
    expect((await workshop('POST', `/projects/${projectNumber}/data-pack-index`, {})).status).toBe(403);
    const res = await quality<Index>('POST', `/projects/${projectNumber}/data-pack-index`, {});
    expect(res.status).toBe(201);
    index = res.body;
    expect(index).toMatchObject({ number: `AFRI-02A-${job}-06-05-01`, revision: 0, status: 'DRAFT', signedCopy: null });
    expect(index.items.map((i) => i.name)).toEqual(template.map((t) => t.name));
    expect(index.items.every((i) => i.applicable)).toBe(true);
    expect((await quality('POST', `/projects/${projectNumber}/data-pack-index`, {})).status).toBe(409);
  });

  it("doesn't draft an index taking a retired section from the default (ADR-080)", async () => {
    // The app refuses to retire a section the default names (below); here it is retired underneath, in a
    // transaction then undone, for the project's first index to meet it.
    const other = `AFRI-${parseInt(run, 16) + 18}`;
    const qualityId = (await prisma.user.findUniqueOrThrow({ where: { email: `it-dpi-quality-${run}@example.test` }, select: { id: true } })).id;
    const attempt = prisma.$transaction(async (tx) => {
      await tx.project.create({ data: { projectNumber: other, name: `Retired ${run}`, status: 'ACTIVE' } });
      await tx.qualityDocumentSection.update({ where: { code: 'DRAWING' }, data: { active: false, retiredAt: new Date() } });
      await expect(DataPackIndexService.create(other, qualityId, tx)).rejects.toThrow(/which is retired: restore it/);
      throw new LookedOnly();
    }, { timeout: 30_000 });
    await expect(attempt).rejects.toBeInstanceOf(LookedOnly);
    expect((await prisma.qualityDocumentSection.findUniqueOrThrow({ where: { code: 'DRAWING' } })).active).toBe(true);
  });

  it('is edited for the job: renamed, items added and marked not applicable, keys kept', async () => {
    const pickle = index.items.find((i) => i.name === 'Pickle and passivate')!;
    const items = index.items
      .filter((i) => i.name !== 'Pictures')
      .map((i) => (i.name === 'Welder Qualifications' ? { ...i, applicable: false } : i.name === 'Pickle and passivate' ? { ...i, name: 'Pickle and passivate report' } : i));
    items.splice(8, 0, { key: null as unknown as string, name: 'Hydrostatic test', fixed: null, applicable: true, defaultSection: null, defaultKinds: [] });
    const res = await quality<Index>('PATCH', `/data-pack-indexes/${index.id}`, { items });
    expect(res.status).toBe(200);
    expect(res.body.items.find((i) => i.name === 'Pickle and passivate report')?.key).toBe(pickle.key);
    expect(res.body.items.find((i) => i.name === 'Welder Qualifications')?.applicable).toBe(false);
    expect(res.body.items[8]).toMatchObject({ name: 'Hydrostatic test', applicable: true });
    index = res.body;
    expect((await storeman('GET', `/projects/${projectNumber}/data-pack-index`)).status).toBe(403);
    expect((await workshop('GET', `/projects/${projectNumber}/data-pack-index`)).status).toBe(200);
  });

  it('files a document under an item of the index, taking its section (ADR-080)', async () => {
    const hydro = index.items.find((i) => i.name === 'Hydrostatic test')!;
    const test = await quality<{ id: string; indexItemKey: string | null; section: string }>('POST', `/projects/${projectNumber}/quality-records`, { kind: 'DOCUMENT', section: 'TEST', title: 'Hydrostatic test certificate', indexItemKey: hydro.key });
    expect(test.status).toBe(201);
    // The item has no section of its own: the document goes in Other, whatever section was sent.
    expect(test.body).toMatchObject({ indexItemKey: hydro.key, section: 'OTHER' });
    expect((await quality('POST', `/projects/${projectNumber}/quality-records`, { kind: 'DOCUMENT', section: 'TEST', title: 'x', indexItemKey: 'nope' })).status).toBe(400);
    // With an index, a section alone is not enough: the document is filed under one of its items.
    const bySection = await quality<ApiErrorBody>('POST', `/projects/${projectNumber}/quality-records`, { kind: 'DOCUMENT', section: 'TEST', title: 'x' });
    expect(bySection.status).toBe(400);
    expect(bySection.body.error.message).toContain('index item');
    // Nothing is filed under an item marked not applicable: it would be left out of the pack.
    const welders = index.items.find((i) => i.name === 'Welder Qualifications')!;
    const notApplicable = await quality<ApiErrorBody>('POST', `/projects/${projectNumber}/quality-records`, { kind: 'DOCUMENT', section: 'WELDING', title: 'x', indexItemKey: welders.key });
    expect(notApplicable.status).toBe(400);
    expect(notApplicable.body.error.message).toContain('not applicable');
    // Under Final Assembly, whose default section is the test reports.
    const finalAssembly = index.items.find((i) => i.name === 'Final Assembly')!;
    const assembly = (await quality<{ id: string; number: string; section: string }>('POST', `/projects/${projectNumber}/quality-records`, { kind: 'DOCUMENT', title: 'Final assembly photographs', indexItemKey: finalAssembly.key })).body;
    expect(assembly.section).toBe(finalAssembly.defaultSection);
    const photo = (await quality<{ id: string }>('POST', `/projects/${projectNumber}/quality-records`, { kind: 'DOCUMENT', title: 'Final product photo', indexItemKey: hydro.key })).body;
    const overview = await quality<{ items: Array<{ name: string; records: Array<{ number: string }> }>; outside: Array<{ title: string }> }>('GET', `/projects/${projectNumber}/data-pack`);
    expect(overview.body.items.find((i) => i.name === 'Hydrostatic test')?.records).toHaveLength(2);
    expect(overview.body.items.find((i) => i.name === 'Final Assembly')?.records.map((r) => r.number)).toEqual([assembly.number]);
    expect(overview.body.outside).toEqual([]);
    const moved = await workshop<{ indexItemKey: string }>('PATCH', `/quality-records/${photo.id}/index-item`, { indexItemKey: finalAssembly.key });
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ indexItemKey: finalAssembly.key, section: finalAssembly.defaultSection });
    expect((await storeman('PATCH', `/quality-records/${photo.id}/index-item`, { indexItemKey: null })).status).toBe(403);

    // An item with records filed under it stays on the index, and the Index and QCP items stay what they are.
    const withoutHydro = index.items.filter((i) => i.key !== hydro.key);
    const removing = await quality<ApiErrorBody>('PATCH', `/data-pack-indexes/${index.id}`, { items: withoutHydro });
    expect(removing.status).toBe(409);
    expect(removing.body.error.message).toContain('filed under it');
    const reclassed = index.items.map((i) => (i.fixed === 'QCP' ? { ...i, fixed: null } : i));
    expect((await quality('PATCH', `/data-pack-indexes/${index.id}`, { items: reclassed })).body).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ fixed: 'QCP' })]) });
    const newFixed = [...index.items, { key: null, name: 'Another plan', fixed: 'QCP', applicable: true, defaultSection: null, defaultKinds: [] }];
    expect((await quality('PATCH', `/data-pack-indexes/${index.id}`, { items: newFixed })).status).toBe(400);
  });

  it("prints on Afrinov's form, and is signed by uploading the stamped scan", async () => {
    const printed = await fetch(`http://127.0.0.1:${server.port}/api/v1/data-pack-indexes/${index.id}/print`, { headers: { authorization: `Bearer ${qualityToken}` } });
    expect(printed.status).toBe(200);
    expect(printed.headers.get('content-type')).toBe('application/pdf');
    expect(Buffer.from(await printed.arrayBuffer()).subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect((await upload(index.id, Buffer.from('not a scan'))).status).toBe(400);
    // ADR-083: not signed, on paper or in the system, while an applicable item has nothing filed under it.
    const early = await upload(index.id, PDF);
    expect(early.status).toBe(409);
    const refused = (await early.json()) as ApiErrorBody & { error: { details?: { items?: string[] } } };
    expect(refused.error.message).toContain('Nothing is filed under Drawings');
    expect(refused.error.details?.items).toEqual(expect.arrayContaining(['Drawings', 'Certificate of Conformance']));
    expect(refused.error.details?.items).not.toContain('Final Assembly');
    expect((await quality('POST', `/data-pack-indexes/${index.id}/sign-offs`, {})).status).toBe(409);
    // Items this job has nothing for are marked not applicable; then it is signed.
    const overview = await quality<{ items: Array<{ key: string; fixed: string | null; records: unknown[] }> }>('GET', `/projects/${projectNumber}/data-pack`);
    const empty = new Set(overview.body.items.filter((i) => !i.fixed && i.records.length === 0).map((i) => i.key));
    index = (await quality<Index>('PATCH', `/data-pack-indexes/${index.id}`, { items: index.items.map((i) => (empty.has(i.key) ? { ...i, applicable: false } : i)) })).body;
    const signed = await upload(index.id, PDF);
    expect(signed.status).toBe(200);
    expect(await signed.json()).toMatchObject({ status: 'SIGNED', signedCopy: { fileName: 'Index signed and stamped.pdf', contentType: 'application/pdf' } });
    const copy = await fetch(`http://127.0.0.1:${server.port}/api/v1/data-pack-indexes/${index.id}/signed-copy`, { headers: { authorization: `Bearer ${qualityToken}` } });
    expect(Buffer.from(await copy.arrayBuffer()).equals(PDF)).toBe(true);
    const edit = await quality<ApiErrorBody>('PATCH', `/data-pack-indexes/${index.id}`, { items: index.items });
    expect(edit.status).toBe(409);
    expect(edit.body.error.message).toContain('new revision');
  });

  it('changes after signing only by a revision, which supersedes it once signed', async () => {
    const rev = await quality<Index>('POST', `/data-pack-indexes/${index.id}/revisions`, {});
    expect(rev.status).toBe(201);
    expect(rev.body).toMatchObject({ revision: 1, status: 'DRAFT', signedCopy: null });
    expect(rev.body.items.map((i) => i.key)).toEqual(index.items.map((i) => i.key));
    expect((await quality('POST', `/data-pack-indexes/${index.id}/revisions`, {})).status).toBe(409);
    expect((await upload(rev.body.id, PDF)).status).toBe(200);
    const all = await quality<{ signed: Index; draft: Index | null; revisions: Array<{ revision: number; status: string }> }>('GET', `/projects/${projectNumber}/data-pack-index`);
    expect(all.body.signed.revision).toBe(1);
    expect(all.body.draft).toBeNull();
    expect(all.body.revisions.map((r) => [r.revision, r.status])).toEqual([[1, 'SIGNED'], [0, 'SUPERSEDED']]);
    // Only a draft is printed for signing.
    const printOf = (id: string) => fetch(`http://127.0.0.1:${server.port}/api/v1/data-pack-indexes/${id}/print`, { headers: { authorization: `Bearer ${qualityToken}` } });
    expect((await printOf(rev.body.id)).status).toBe(409);
    expect((await printOf(index.id)).status).toBe(409);
  });

  it('is signed off in the system by the Quality Engineer alone, which signs it (ADR-077)', async () => {
    const signed = (await quality<{ signed: Index }>('GET', `/projects/${projectNumber}/data-pack-index`)).body.signed;
    const rev = (await quality<Index>('POST', `/data-pack-indexes/${signed.id}/revisions`, {})).body;
    expect(rev).toMatchObject({ revision: 2, status: 'DRAFT', signOffs: {}, signedIn: null });
    const sign = (api: ReturnType<typeof client>, body: Record<string, unknown>) => api<Index & ApiErrorBody>('POST', `/data-pack-indexes/${rev.id}/sign-offs`, body);

    // Not the Workshop Manager or anyone else (the Director only standing in, ADR-094); and there is no Afrinov Workshop row to sign any more.
    for (const api of [workshop, storeman]) expect((await sign(api, { party: 'QUALITY' })).status).toBe(403);
    expect((await sign(quality, { party: 'WORKSHOP' })).status).toBe(400);
    expect((await sign(director, { party: 'WORKSHOP' })).status).toBe(400);
    // No send-back, take-back or waiting list any more.
    expect((await workshop('POST', `/data-pack-indexes/${rev.id}/send-back`, { note: 'x' })).status).toBe(404);
    expect((await quality('DELETE', `/data-pack-indexes/${rev.id}/sign-offs/QUALITY`)).status).toBe(404);

    // The Quality Engineer's sign-off signs it, and supersedes Rev 1; party may be left out.
    const q = await sign(both, { remark: 'Items agreed with the client' });
    expect(q.status).toBe(201);
    expect(q.body).toMatchObject({
      status: 'SIGNED', signedIn: 'SYSTEM', signedCopy: null,
      signOffs: { QUALITY: { role: 'QUALITY_ENGINEER', roleLabel: 'Quality Engineer', initialAndSurname: 'B. ' + run, remark: 'Items agreed with the client' } },
    });
    expect(q.body.signOffs.WORKSHOP).toBeUndefined();
    const all = await quality<{ signed: Index; draft: Index | null; revisions: Array<{ revision: number; status: string; signedAt: string | null }> }>('GET', `/projects/${projectNumber}/data-pack-index`);
    expect(all.body.signed.revision).toBe(2);
    expect(all.body.draft).toBeNull();
    expect(all.body.revisions.map((r) => [r.revision, r.status])).toEqual([[2, 'SIGNED'], [1, 'SUPERSEDED'], [0, 'SUPERSEDED']]);
    expect(all.body.revisions[0]!.signedAt).toBe(q.body.signOffs.QUALITY!.at);
    // Signed: not signed off again, nor edited.
    expect((await sign(quality, {})).status).toBe(409);
    expect((await quality('PATCH', `/data-pack-indexes/${rev.id}`, { items: rev.items })).status).toBe(409);

    // Printed with the sign-off; there is no scan to download.
    const printed = await fetch(`http://127.0.0.1:${server.port}/api/v1/data-pack-indexes/${rev.id}/print`, { headers: { authorization: `Bearer ${qualityToken}` } });
    expect(printed.status).toBe(200);
    expect(Buffer.from(await printed.arrayBuffer()).subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect((await fetch(`http://127.0.0.1:${server.port}/api/v1/data-pack-indexes/${rev.id}/signed-copy`, { headers: { authorization: `Bearer ${qualityToken}` } })).status).toBe(404);

    // It kept the SHA-256 of the items signed off, and is in the audit log.
    const rows = await prisma.dataPackIndexSignOff.findMany({ where: { indexId: rev.id } });
    expect(rows.map((r) => r.party)).toEqual(['QUALITY']);
    expect(rows[0]!.itemsHash).toMatch(/^[0-9a-f]{64}$/);
    const actions = (await prisma.auditLogEntry.findMany({ where: { entityType: 'DataPackIndex', entityId: rev.id }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { action: true } })).map((a) => a.action);
    expect(actions).toEqual(['REVISE', 'SIGN_OFF']);
  });

  it('rolls migration 113 back and forward again, inside a transaction it then undoes', async () => {
    const statuses = async (db: Pick<typeof prisma, '$queryRaw'>) =>
      (await db.$queryRaw<Array<{ revision: number; status: string }>>`SELECT revision, status::text AS status FROM data_pack_indexes WHERE project_number = ${projectNumber} ORDER BY revision DESC`).map((r) => `${r.revision} ${r.status}`);
    expect(await statuses(prisma)).toEqual(['2 SIGNED', '1 SUPERSEDED', '0 SUPERSEDED']);
    const attempt = prisma.$transaction(async (tx) => {
      // Rev 2 was signed by Quality alone: a draft again awaiting the Workshop, and Rev 1 signed again.
      for (const s of statements(ROLLBACK_113)) await tx.$executeRawUnsafe(s);
      expect(await statuses(tx)).toEqual(['2 DRAFT', '1 SIGNED', '0 SUPERSEDED']);
      // The migration signs the draft Quality had signed off, superseding Rev 1.
      for (const s of statements(MIGRATION_113)) await tx.$executeRawUnsafe(s);
      expect(await statuses(tx)).toEqual(['2 SIGNED', '1 SUPERSEDED', '0 SUPERSEDED']);
      // Had Rev 1 been signed by neither the Workshop nor a signed copy, the rollback passes over it to Rev 0.
      await tx.$executeRaw`UPDATE data_pack_indexes SET signed_data = NULL, signed_uploaded_at = NULL, signed_file_name = NULL, signed_content_type = NULL, signed_size = NULL, signed_uploaded_by_id = NULL WHERE project_number = ${projectNumber} AND revision = 1`;
      for (const s of statements(ROLLBACK_113)) await tx.$executeRawUnsafe(s);
      expect(await statuses(tx)).toEqual(['2 DRAFT', '1 SUPERSEDED', '0 SIGNED']);
      throw new LookedOnly();
    }, { timeout: 30_000 });
    await expect(attempt).rejects.toBeInstanceOf(LookedOnly);
    expect(await statuses(prisma)).toEqual(['2 SIGNED', '1 SUPERSEDED', '0 SUPERSEDED']);
  });

  it('is still signed on paper for a client who asks (ADR-071)', async () => {
    const signed = (await quality<{ signed: Index }>('GET', `/projects/${projectNumber}/data-pack-index`)).body.signed;
    const rev = (await quality<Index>('POST', `/data-pack-indexes/${signed.id}/revisions`, {})).body;
    const paper = await upload(rev.id, PDF);
    expect(paper.status).toBe(200);
    expect(await paper.json()).toMatchObject({ revision: 3, status: 'SIGNED', signedIn: 'PAPER', signOffs: {} });
    expect(await prisma.dataPackIndexSignOff.count({ where: { indexId: rev.id } })).toBe(0);
  });

  it('rolls migration 111 back and forward again, inside a transaction it then undoes', async () => {
    const named = async (db: Pick<typeof prisma, '$queryRaw'>) =>
      (await db.$queryRaw<Array<{ name: string }>>`SELECT name FROM data_pack_index_template_items WHERE position = 9`)[0]!.name;
    const pickling = async (db: Pick<typeof prisma, '$queryRaw'>) =>
      (await db.$queryRaw<Array<{ s: string | null }>>`SELECT default_section::text AS s FROM data_pack_index_template_items WHERE position = 7`)[0]!.s;
    const attempt = prisma.$transaction(async (tx) => {
      for (const s of statements(ROLLBACK_111)) await tx.$executeRawUnsafe(s);
      expect(await named(tx)).toBe('Concession Report');
      expect(await pickling(tx)).toBeNull();
      for (const s of statements(ROLLBACK_111)) await tx.$executeRawUnsafe(s);
      for (const s of statements(MIGRATION_111)) await tx.$executeRawUnsafe(s);
      expect(await named(tx)).toBe('Concession, Non-Conformance and Technical Query Reports');
      expect(await pickling(tx)).toBe('PICKLING');
      throw new LookedOnly();
    }, { timeout: 30_000 });
    await expect(attempt).rejects.toBeInstanceOf(LookedOnly);
    expect(await named(prisma)).toBe('Concession, Non-Conformance and Technical Query Reports');
  });

  it('rolls migration 99 back and forward again, inside a transaction it then undoes', async () => {
    const has = async (db: Pick<typeof prisma, '$queryRaw'>) =>
      (await db.$queryRaw<Array<{ n: number }>>`SELECT (SELECT count(*) FROM pg_tables WHERE tablename = 'data_pack_index_sign_offs') + (SELECT count(*) FROM information_schema.columns WHERE table_name = 'data_pack_indexes' AND column_name = 'sent_back_note') AS n`)[0]!.n;
    const attempt = prisma.$transaction(async (tx) => {
      for (const s of statements(ROLLBACK_99)) await tx.$executeRawUnsafe(s);
      expect(Number(await has(tx))).toBe(0);
      for (const s of statements(ROLLBACK_99)) await tx.$executeRawUnsafe(s);
      for (const s of statements(MIGRATION_99)) await tx.$executeRawUnsafe(s);
      expect(Number(await has(tx))).toBe(2);
      throw new LookedOnly();
    }, { timeout: 30_000 });
    await expect(attempt).rejects.toBeInstanceOf(LookedOnly);
    expect(Number(await has(prisma))).toBe(2);
  });

  it('rolls migration 82 back and forward again, inside a transaction it then undoes', async () => {
    const tables = async (db: Pick<typeof prisma, '$queryRaw'>) =>
      (await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM pg_tables WHERE tablename IN ('data_pack_indexes', 'data_pack_index_template_items')`)[0]!.n;
    const attempt = prisma.$transaction(async (tx) => {
      for (const s of statements(ROLLBACK_115)) await tx.$executeRawUnsafe(s);
      for (const s of statements(ROLLBACK_113)) await tx.$executeRawUnsafe(s);
      for (const s of statements(ROLLBACK_111)) await tx.$executeRawUnsafe(s);
      for (const s of statements(ROLLBACK_99)) await tx.$executeRawUnsafe(s);
      for (const s of statements(ROLLBACK)) await tx.$executeRawUnsafe(s);
      expect(await tables(tx)).toBe(0);
      for (const s of statements(ROLLBACK)) await tx.$executeRawUnsafe(s);
      for (const s of statements(MIGRATION)) await tx.$executeRawUnsafe(s);
      expect(await tables(tx)).toBe(2);
      throw new LookedOnly();
    }, { timeout: 30_000 });
    await expect(attempt).rejects.toBeInstanceOf(LookedOnly);
    expect(await tables(prisma)).toBe(2);
  });

  it('keeps one list of sections for every project, added while filing and retired, never deleted (ADR-080)', async () => {
    type Section = { code: string; label: string; position: number; active: boolean };
    const listed = await workshop<Section[]>('GET', '/quality-document-sections');
    expect(listed.status).toBe(200);
    expect(listed.body.slice(0, 11).map((s) => s.code)).toEqual(['DRAWING', 'MATERIAL_CERTIFICATE', 'WELDING', 'NDE', 'PICKLING', 'INSPECTION', 'STRESS_RELIEF', 'TEST', 'CLIENT_SIGNED', 'PICTURE', 'OTHER']);
    // Only names: anyone signed in reads them (a project's manager files without a quality permission).
    expect((await storeman('GET', '/quality-document-sections')).status).toBe(200);
    // Whoever files documents adds one; the same name however spelt is refused, naming the one there.
    const label = `Hardness reports ${run}`;
    const made = await workshop<Section>('POST', '/quality-document-sections', { label });
    expect(made.status).toBe(201);
    added = made.body;
    expect(added).toMatchObject({ code: `HARDNESS_REPORTS_${run.toUpperCase()}`, label, active: true, position: Math.max(...listed.body.map((s) => s.position)) + 1 });
    const again = await quality<ApiErrorBody & { error: { details: { code: string } } }>('POST', '/quality-document-sections', { label: `  hardness REPORTS   ${run} ` });
    expect(again.status).toBe(409);
    expect(again.body.error.details.code).toBe(added.code);
    expect((await storeman('POST', '/quality-document-sections', { label: 'Mine' })).status).toBe(403);
    expect((await admin('POST', '/quality-document-sections', { label: `Admin ${run}` })).status).toBe(403);
    // Kept by the Quality Engineer: renamed, moved, retired and restored; Other always stays.
    expect((await workshop('PATCH', `/quality-document-sections/${added.code}`, { active: false })).status).toBe(403);
    expect((await quality('PATCH', '/quality-document-sections/OTHER', { active: false })).status).toBe(409);
    // A section the default index names comes back on every new index: it stays too.
    const kept = await quality<ApiErrorBody>('PATCH', '/quality-document-sections/DRAWING', { active: false });
    expect(kept.status).toBe(409);
    expect(kept.body.error.message).toContain('default data pack index');
    expect((await quality('PATCH', `/quality-document-sections/${added.code}`, { label: 'drawings' })).status).toBe(409);
    const moved = await quality<Section>('PATCH', `/quality-document-sections/${added.code}`, { position: 4 });
    expect(moved.body.position).toBe(4);
    const order = (await quality<Section[]>('GET', '/quality-document-sections')).body.map((s) => s.code);
    expect(order.slice(0, 5)).toEqual(['DRAWING', 'MATERIAL_CERTIFICATE', 'WELDING', added.code, 'NDE']);
    expect((await quality<Section>('PATCH', `/quality-document-sections/${added.code}`, { active: false })).body.active).toBe(false);
    // A retired section isn't newly chosen as an item's default; restored, it is.
    const draft = (await quality<Index>('POST', `/data-pack-indexes/${(await quality<{ signed: Index }>('GET', `/projects/${projectNumber}/data-pack-index`)).body.signed.id}/revisions`, {})).body;
    const withHardness = [...draft.items, { key: null, name: 'Hardness', fixed: null, applicable: true, defaultSection: added.code, defaultKinds: [] }];
    const refused = await quality<ApiErrorBody>('PATCH', `/data-pack-indexes/${draft.id}`, { items: withHardness });
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toContain('retired');
    expect((await quality('PATCH', `/data-pack-indexes/${draft.id}`, { items: [...draft.items, { key: null, name: 'Unknown', fixed: null, applicable: true, defaultSection: 'NO_SUCH_SECTION', defaultKinds: [] }] })).status).toBe(400);
    expect((await quality<Section>('PATCH', `/quality-document-sections/${added.code}`, { active: true })).body.active).toBe(true);
    const saved = await quality<Index>('PATCH', `/data-pack-indexes/${draft.id}`, { items: withHardness });
    expect(saved.status).toBe(200);
    // Filed under the new item, a document takes its section.
    const hardness = saved.body.items.find((i) => i.name === 'Hardness')!;
    const doc = await workshop<{ section: string }>('POST', `/projects/${projectNumber}/quality-records`, { kind: 'DOCUMENT', title: 'Hardness survey', indexItemKey: hardness.key });
    expect(doc.body.section).toBe(added.code);
    // Retired once something names it, it stays on the item and the record.
    await quality('PATCH', `/quality-document-sections/${added.code}`, { active: false });
    expect((await quality('PATCH', `/data-pack-indexes/${draft.id}`, { items: saved.body.items })).status).toBe(200);
    expect((await quality<Section[]>('GET', '/quality-document-sections')).body.find((s) => s.code === added!.code)?.active).toBe(false);
    await prisma.qualityRecord.deleteMany({ where: { projectNumber, section: added.code } });
    await prisma.dataPackIndex.update({ where: { id: draft.id }, data: { items: draft.items as unknown as object } });
  });

  it('rolls migration 115 back and forward again, inside a transaction it then undoes', async () => {
    const sectionType = async (db: Pick<typeof prisma, '$queryRaw'>) =>
      (await db.$queryRaw<Array<{ t: string }>>`SELECT data_type AS t FROM information_schema.columns WHERE table_name = 'quality_records' AND column_name = 'section'`)[0]!.t;
    const doc = (await quality<{ id: string }>('POST', `/projects/${projectNumber}/quality-records`, { kind: 'DOCUMENT', title: 'Hardness survey', indexItemKey: index.items.find((i) => i.name === 'Hydrostatic test')!.key })).body;
    const attempt = prisma.$transaction(async (tx) => {
      await tx.$executeRaw`UPDATE quality_document_sections SET active = true, retired_at = NULL WHERE code = ${added!.code}`;
      await tx.$executeRaw`UPDATE quality_records SET section = ${added!.code} WHERE id = ${doc.id}`;
      // The records' constraint triggers are deferred (migration 87): fired now, so the column can change.
      await tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
      for (const s of statements(ROLLBACK_115)) await tx.$executeRawUnsafe(s);
      // Back to the fixed type: a section added since goes to Other.
      expect(await sectionType(tx)).toBe('USER-DEFINED');
      expect((await tx.$queryRaw<Array<{ s: string }>>`SELECT section::text AS s FROM quality_records WHERE id = ${doc.id}`)[0]!.s).toBe('OTHER');
      for (const s of statements(MIGRATION_115)) await tx.$executeRawUnsafe(s);
      expect(await sectionType(tx)).toBe('text');
      expect((await tx.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM quality_document_sections`)[0]!.n).toBe(11);
      throw new LookedOnly();
    }, { timeout: 30_000 });
    await expect(attempt).rejects.toBeInstanceOf(LookedOnly);
    expect(await sectionType(prisma)).toBe('text');
  });

  // Last, so the counts above don't see what it adds.
  it('lets the Director sign off an index and add a section standing in for Quality, and records it (ADR-094)', async () => {
    type Section = { code: string; label: string; position: number; active: boolean };
    const now = (await quality<{ signed: Index; draft: Index | null }>('GET', `/projects/${projectNumber}/data-pack-index`)).body;
    const draft = now.draft ?? (await quality<Index>('POST', `/data-pack-indexes/${now.signed.id}/revisions`, {})).body;
    const signed = await director<Index & ApiErrorBody>('POST', `/data-pack-indexes/${draft.id}/sign-offs`, { party: 'QUALITY' });
    expect(signed.status).toBe(201);
    expect(signed.body).toMatchObject({ status: 'SIGNED', signedIn: 'SYSTEM', signOffs: { QUALITY: { role: 'DIRECTOR', roleLabel: 'Director' } } });
    const entry = await prisma.auditLogEntry.findFirst({ where: { entityType: 'DataPackIndex', entityId: draft.id, action: 'SIGN_OFF' }, select: { after: true } });
    expect(entry?.after).toMatchObject({ party: 'QUALITY', role: 'DIRECTOR', standingIn: true });

    const section = await director<Section>('POST', '/quality-document-sections', { label: `Director ${run}` });
    expect(section.status).toBe(201);
    standInSections.push(section.body.code);
    const made = await prisma.auditLogEntry.findFirst({ where: { entityType: 'QualityDocumentSection', entityId: section.body.code, action: 'CREATE' }, select: { after: true } });
    expect(made?.after).toMatchObject({ standingIn: true });
    // The Workshop Manager adds one in their own role: no stand-in.
    const own = await workshop<Section>('POST', '/quality-document-sections', { label: `Workshop ${run}` });
    expect(own.status).toBe(201);
    standInSections.push(own.body.code);
    const ownEntry = await prisma.auditLogEntry.findFirst({ where: { entityType: 'QualityDocumentSection', entityId: own.body.code, action: 'CREATE' }, select: { after: true } });
    expect(ownEntry?.after).not.toHaveProperty('standingIn');
    const kept = await director<Section>('PATCH', `/quality-document-sections/${section.body.code}`, { active: false });
    expect(kept.status).toBe(200);
    const update = await prisma.auditLogEntry.findFirst({ where: { entityType: 'QualityDocumentSection', entityId: section.body.code, action: 'UPDATE' }, select: { after: true } });
    expect(update?.after).toMatchObject({ active: false, standingIn: true });
  });
});
