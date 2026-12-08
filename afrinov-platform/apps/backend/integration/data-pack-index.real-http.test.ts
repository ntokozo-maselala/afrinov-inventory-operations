// Real-HTTP + real-database tests for the data pack index (ADR-053): the
// built-in default (AFRI-1404's index, not edited in the app), a project's
// index drafted from it and edited for the job, printed, signed by uploading the stamped scan,
// revised; records filed under its items; signed off in the system, Quality
// then the Workshop (ADR-071); and the rollbacks of migrations 82, 99 and 101.
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';

const ROLLBACK = resolve(process.cwd(), 'prisma/rollbacks/20260101000082_data_pack_index.sql');
const MIGRATION = resolve(process.cwd(), 'prisma/migrations/20260101000082_data_pack_index/migration.sql');
const ROLLBACK_99 = resolve(process.cwd(), 'prisma/rollbacks/20260101000099_index_sign_offs.sql');
const MIGRATION_99 = resolve(process.cwd(), 'prisma/migrations/20260101000099_index_sign_offs/migration.sql');
const ROLLBACK_101 = resolve(process.cwd(), 'prisma/rollbacks/20260101000101_index_template_names.sql');
const MIGRATION_101 = resolve(process.cwd(), 'prisma/migrations/20260101000101_index_template_names/migration.sql');
class LookedOnly extends Error {}
const statements = (file: string) => readFileSync(file, 'utf8').split(/;\s*$/m).map((s) => s.trim()).filter((s) => s.replace(/--.*$/gm, '').trim());

interface Item { key: string; name: string; fixed: string | null; applicable: boolean; defaultSection: string | null; defaultKinds: string[] }
interface SignOff { by: { id: string; name: string }; role: string; roleLabel: string; initialAndSurname: string; at: string; remark: string | null }
interface Index {
  id: string; number: string; revision: number; status: string; items: Item[]; signedCopy: { fileName: string; contentType: string } | null;
  signOffs: Partial<Record<'QUALITY' | 'WORKSHOP', SignOff>>; signedIn: 'SYSTEM' | 'PAPER' | null; sentBack: { note: string; by: { name: string } } | null;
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
    // A Quality Engineer who is also the Workshop Manager: may sign one row, never both.
    ({ api: both } = await user('both', ['QUALITY_ENGINEER', 'WORKSHOP_MANAGER']));
    expect((await admin('POST', '/projects', { projectNumber, name: `Manifold ${run}`, status: 'ACTIVE' })).status).toBe(201);
    template = await prisma.dataPackIndexTemplateItem.findMany({ orderBy: { position: 'asc' }, select: { name: true, fixed: true, defaultSection: true, defaultKinds: true } });
  });

  afterAll(async () => {
    await prisma.qualityRecord.deleteMany({ where: { projectNumber } });
    await prisma.dataPackIndex.deleteMany({ where: { projectNumber } });
    await server?.close();
  });

  it("starts from AFRI-1404's index, built in and no longer edited in the app", async () => {
    expect(template.map((t) => t.name)).toEqual([
      'Index', 'QCP – Quality Control Plan', 'Drawings', 'Material Certificate', 'Welder Qualifications', 'Dye Penetrant Test',
      'Pickle and passivate', 'Final Assembly', 'Concession, Non-Conformance and Technical Query Reports', 'Inspection Reports', 'Certificate of Conformance',
    ]);
    // Named for all three kinds filed under it (migration 101), so a client reading the index sees NCRs are in the pack.
    expect(template.find((t) => t.name === 'Concession, Non-Conformance and Technical Query Reports')?.defaultKinds).toEqual(['CONCESSION', 'NCR', 'TECHNICAL_QUERY']);
    // Pickling records reach their item by section (migrations 100 and 101).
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

  it('files a record under an item of its own, or by its section', async () => {
    const hydro = index.items.find((i) => i.name === 'Hydrostatic test')!;
    const test = await quality<{ id: string; indexItemKey: string | null }>('POST', `/projects/${projectNumber}/quality-records`, { kind: 'DOCUMENT', section: 'TEST', title: 'Hydrostatic test certificate', indexItemKey: hydro.key });
    expect(test.status).toBe(201);
    expect(test.body.indexItemKey).toBe(hydro.key);
    expect((await quality('POST', `/projects/${projectNumber}/quality-records`, { kind: 'DOCUMENT', section: 'TEST', title: 'x', indexItemKey: 'nope' })).status).toBe(400);
    // Nothing is filed under an item marked not applicable: it would be left out of the pack.
    const welders = index.items.find((i) => i.name === 'Welder Qualifications')!;
    const notApplicable = await quality<ApiErrorBody>('POST', `/projects/${projectNumber}/quality-records`, { kind: 'DOCUMENT', section: 'WELDING', title: 'x', indexItemKey: welders.key });
    expect(notApplicable.status).toBe(400);
    expect(notApplicable.body.error.message).toContain('not applicable');
    // By its section: a test document goes under Final Assembly, whose default section it is.
    const assembly = (await quality<{ id: string; number: string }>('POST', `/projects/${projectNumber}/quality-records`, { kind: 'DOCUMENT', section: 'TEST', title: 'Final assembly photographs' })).body;
    const photo = (await quality<{ id: string }>('POST', `/projects/${projectNumber}/quality-records`, { kind: 'DOCUMENT', section: 'PICTURE', title: 'Final product photo' })).body;
    const overview = await quality<{ items: Array<{ name: string; records: Array<{ number: string }> }>; outside: Array<{ title: string }> }>('GET', `/projects/${projectNumber}/data-pack`);
    expect(overview.body.items.find((i) => i.name === 'Hydrostatic test')?.records).toHaveLength(1);
    expect(overview.body.items.find((i) => i.name === 'Final Assembly')?.records.map((r) => r.number)).toEqual([assembly.number]);
    // No item takes pictures on this index: the photo is outside the pack until filed under one.
    expect(overview.body.outside.map((r) => r.title)).toEqual(['Final product photo']);
    const finalAssembly = index.items.find((i) => i.name === 'Final Assembly')!;
    const moved = await workshop<{ indexItemKey: string }>('PATCH', `/quality-records/${photo.id}/index-item`, { indexItemKey: finalAssembly.key });
    expect(moved.status).toBe(200);
    expect(moved.body.indexItemKey).toBe(finalAssembly.key);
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

  it('is signed off in the system: Quality, then the Workshop or the Director, two different people (ADR-071)', async () => {
    const signed = (await quality<{ signed: Index }>('GET', `/projects/${projectNumber}/data-pack-index`)).body.signed;
    const rev = (await quality<Index>('POST', `/data-pack-indexes/${signed.id}/revisions`, {})).body;
    expect(rev).toMatchObject({ revision: 2, status: 'DRAFT', signOffs: {}, signedIn: null });
    const sign = (api: ReturnType<typeof client>, party: string, remark?: string) => api<Index & ApiErrorBody>('POST', `/data-pack-indexes/${rev.id}/sign-offs`, { party, remark });
    const waitingOf = async (api: ReturnType<typeof client>) => (await api<Array<{ id: string; waitingFor: string }>>('GET', '/data-pack-indexes/waiting')).body.find((w) => w.id === rev.id)?.waitingFor;

    // Nothing is before the Workshop, so nothing to send back, until Quality signs it off.
    const unsent = await workshop<ApiErrorBody>('POST', `/data-pack-indexes/${rev.id}/send-back`, { note: 'Too early' });
    expect(unsent.status).toBe(409);
    expect(unsent.body.error.message).toContain('nothing to send back');
    // Quality first, by a Quality Engineer.
    const early = await sign(workshop, 'WORKSHOP');
    expect(early.status).toBe(409);
    expect(early.body.error.message).toContain('signs off first');
    expect((await sign(workshop, 'QUALITY')).status).toBe(403);
    expect((await sign(quality, 'NOBODY')).status).toBe(400);
    const q = await sign(both, 'QUALITY', 'Items agreed with the client');
    expect(q.status).toBe(201);
    expect(q.body.signOffs.QUALITY).toMatchObject({ role: 'QUALITY_ENGINEER', roleLabel: 'Quality Engineer', remark: 'Items agreed with the client' });
    expect(q.body.status).toBe('DRAFT');
    expect((await sign(quality, 'QUALITY')).status).toBe(409);
    // It locks the draft.
    const edit = await quality<ApiErrorBody>('PATCH', `/data-pack-indexes/${rev.id}`, { items: rev.items });
    expect(edit.status).toBe(409);
    expect(edit.body.error.message).toContain('take the sign-off back');
    // Never both rows by one person; only the signer takes theirs back.
    const self = await sign(both, 'WORKSHOP');
    expect(self.status).toBe(403);
    expect(self.body.error.message).toContain('someone else');
    expect((await quality('DELETE', `/data-pack-indexes/${rev.id}/sign-offs/QUALITY`)).status).toBe(403);
    expect(await waitingOf(workshop)).toBe('SIGN_OFF');
    expect(await waitingOf(director)).toBe('SIGN_OFF');
    expect(await waitingOf(both)).toBeUndefined();

    // Sent back with what to change, which takes back Quality's sign-off.
    expect((await quality('POST', `/data-pack-indexes/${rev.id}/send-back`, { note: 'x' })).status).toBe(403);
    expect((await workshop('POST', `/data-pack-indexes/${rev.id}/send-back`, { note: ' ' })).status).toBe(400);
    const back = await workshop<Index>('POST', `/data-pack-indexes/${rev.id}/send-back`, { note: 'Make Welder Qualifications applicable' });
    expect(back.status).toBe(200);
    expect(back.body).toMatchObject({ status: 'DRAFT', signOffs: {}, sentBack: { note: 'Make Welder Qualifications applicable', by: { name: `workshop ${run}` } } });
    expect(await waitingOf(quality)).toBe('CHANGES');
    expect(await waitingOf(workshop)).toBeUndefined();
    const items = rev.items.map((i) => (i.name === 'Welder Qualifications' ? { ...i, applicable: true } : i));
    expect((await quality('PATCH', `/data-pack-indexes/${rev.id}`, { items })).status).toBe(200);
    expect((await sign(quality, 'QUALITY')).body.sentBack).toBeNull();
    expect((await quality('DELETE', `/data-pack-indexes/${rev.id}/sign-offs/QUALITY`)).status).toBe(200);
    expect((await sign(quality, 'QUALITY')).status).toBe(201);

    // The Workshop: the Workshop Manager, or the Director standing in, which signs it.
    expect((await sign(storeman, 'WORKSHOP')).status).toBe(403);
    const w = await sign(director, 'WORKSHOP');
    expect(w.status).toBe(201);
    expect(w.body).toMatchObject({ status: 'SIGNED', signedIn: 'SYSTEM', signedCopy: null, signOffs: { QUALITY: { by: { name: `quality ${run}` } }, WORKSHOP: { role: 'DIRECTOR', roleLabel: 'Director', initialAndSurname: 'D. ' + run } } });
    const all = await quality<{ signed: Index; draft: Index | null; revisions: Array<{ revision: number; status: string; signedAt: string | null }> }>('GET', `/projects/${projectNumber}/data-pack-index`);
    expect(all.body.signed.revision).toBe(2);
    expect(all.body.revisions.map((r) => [r.revision, r.status])).toEqual([[2, 'SIGNED'], [1, 'SUPERSEDED'], [0, 'SUPERSEDED']]);
    expect(all.body.revisions[0]!.signedAt).toBe(w.body.signOffs.WORKSHOP!.at);
    expect((await sign(workshop, 'WORKSHOP')).status).toBe(409);
    expect((await director('DELETE', `/data-pack-indexes/${rev.id}/sign-offs/WORKSHOP`)).status).toBe(409);

    // Printed with the sign-offs; there is no scan to download.
    const printed = await fetch(`http://127.0.0.1:${server.port}/api/v1/data-pack-indexes/${rev.id}/print`, { headers: { authorization: `Bearer ${qualityToken}` } });
    expect(printed.status).toBe(200);
    expect(Buffer.from(await printed.arrayBuffer()).subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect((await fetch(`http://127.0.0.1:${server.port}/api/v1/data-pack-indexes/${rev.id}/signed-copy`, { headers: { authorization: `Bearer ${qualityToken}` } })).status).toBe(404);

    // Both kept the SHA-256 of the items signed off, and every step is in the audit log.
    const rows = await prisma.dataPackIndexSignOff.findMany({ where: { indexId: rev.id }, orderBy: { signedAt: 'asc' } });
    expect(rows.map((r) => r.party)).toEqual(['QUALITY', 'WORKSHOP']);
    expect(rows[0]!.itemsHash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[1]!.itemsHash).toBe(rows[0]!.itemsHash);
    const actions = (await prisma.auditLogEntry.findMany({ where: { entityType: 'DataPackIndex', entityId: rev.id }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { action: true } })).map((a) => a.action);
    expect(actions).toEqual(['REVISE', 'SIGN_OFF', 'SEND_BACK', 'UPDATE', 'SIGN_OFF', 'TAKE_BACK', 'SIGN_OFF', 'SIGN_OFF']);
  });

  it('is still signed on paper for a client who asks, which takes the place of a sign-off begun (ADR-071)', async () => {
    const signed = (await quality<{ signed: Index }>('GET', `/projects/${projectNumber}/data-pack-index`)).body.signed;
    const rev = (await quality<Index>('POST', `/data-pack-indexes/${signed.id}/revisions`, {})).body;
    expect((await quality('POST', `/data-pack-indexes/${rev.id}/sign-offs`, { party: 'QUALITY' })).status).toBe(201);
    const paper = await upload(rev.id, PDF);
    expect(paper.status).toBe(200);
    expect(await paper.json()).toMatchObject({ revision: 3, status: 'SIGNED', signedIn: 'PAPER', signOffs: {} });
    expect(await prisma.dataPackIndexSignOff.count({ where: { indexId: rev.id } })).toBe(0);
    // The sign-off it replaced is kept in the audit log: who, as what, and when.
    const sign = await prisma.auditLogEntry.findFirst({ where: { entityType: 'DataPackIndex', entityId: rev.id, action: 'SIGN' }, select: { after: true } });
    const replaced = (sign!.after as { signOffsReplaced: Array<{ party: string; signerName: string; signerRole: string; signedAt: string }> }).signOffsReplaced;
    expect(replaced).toHaveLength(1);
    expect(replaced[0]).toMatchObject({ party: 'QUALITY', signerName: `quality ${run}`, signerRole: 'QUALITY_ENGINEER' });
    expect(Number.isNaN(Date.parse(replaced[0]!.signedAt))).toBe(false);
  });

  it('rolls migration 101 back and forward again, inside a transaction it then undoes', async () => {
    const named = async (db: Pick<typeof prisma, '$queryRaw'>) =>
      (await db.$queryRaw<Array<{ name: string }>>`SELECT name FROM data_pack_index_template_items WHERE position = 9`)[0]!.name;
    const pickling = async (db: Pick<typeof prisma, '$queryRaw'>) =>
      (await db.$queryRaw<Array<{ s: string | null }>>`SELECT default_section::text AS s FROM data_pack_index_template_items WHERE position = 7`)[0]!.s;
    const attempt = prisma.$transaction(async (tx) => {
      for (const s of statements(ROLLBACK_101)) await tx.$executeRawUnsafe(s);
      expect(await named(tx)).toBe('Concession Report');
      expect(await pickling(tx)).toBeNull();
      for (const s of statements(ROLLBACK_101)) await tx.$executeRawUnsafe(s);
      for (const s of statements(MIGRATION_101)) await tx.$executeRawUnsafe(s);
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
      for (const s of statements(ROLLBACK_101)) await tx.$executeRawUnsafe(s);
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
});
