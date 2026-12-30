// The Data to check list (ADR-048) over real HTTP and a real database: what
// it lists and in what order, the filters and their refusals, closing one once
// (a second close is refused and the first answer stands), the audit of it,
// and who may see and close them (the buyer, the price kinds alone: F22-2).
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';
import { DATA_EXCEPTION_ORDER } from '../src/modules/migration/data-exceptions.js';

interface Row {
  id: string; kind: string; title: string; resolution: string; status: string; detail: string;
  sheet: string | null; row: number | null; material: { id: string; sku: string } | null;
  resolvedBy: { name: string } | null; resolvedAt: string | null; resolutionNote: string | null;
}

describe('data to check over real HTTP', () => {
  const run = runId();
  const source = `IT-DX-${run}`;
  let server: TestServer;
  let api: ReturnType<typeof client>;
  let materialId: string;
  let ids: { negative: string; rack: string; price: string; placed: string };

  beforeAll(async () => {
    server = await startServer();
    api = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    const item = await api<{ id: string }>('POST', '/materials', { sku: `IT-DX-${run}`, name: 'Bucket', category: 'CONSUMABLES', unitOfMeasure: 'each' });
    expect(item.status).toBe(201);
    materialId = item.body.id;
    const make = (kind: string, row: number, detail: string, withItem = false) => prisma.dataException.create({
      data: { kind, sheet: 'Consumables Main', row, detail: `${detail} ${run}`, source, ...(withItem ? { materialId } : {}) },
    });
    ids = {
      price: (await make('PRICE_CONFLICT', 12, 'Prices found: R10, R12; using R10', true)).id,
      negative: (await make('NEGATIVE_STOCK', 30, 'Current Stock -2', true)).id,
      rack: (await make('RACK_WITHOUT_ROOM', 0, '"D-1" has no Located in')).id,
      placed: (await make('ITEM_TO_BE_PLACED', 50, 'No location; imported to "To be placed"', true)).id,
    };
  });

  afterAll(async () => {
    await prisma.dataException.deleteMany({ where: { source } });
    await server?.close();
  });

  const mine = (rows: Row[]) => rows.filter((r) => r.detail.endsWith(run));

  it('lists the open ones by kind, stock first, then prices, then places, each with the dry run\'s words and its item', async () => {
    const res = await api<Row[]>('GET', '/data-exceptions');
    expect(res.status).toBe(200);
    const rows = mine(res.body);
    // Not by code, where ITEM_TO_BE_PLACED would come first (F22-1).
    expect(rows.map((r) => r.kind)).toEqual(['NEGATIVE_STOCK', 'ITEM_TO_BE_PLACED', 'PRICE_CONFLICT', 'RACK_WITHOUT_ROOM']);
    expect(rows[0]).toMatchObject({ status: 'OPEN', title: 'Negative stock', resolution: expect.stringMatching(/go-live count/), sheet: 'Consumables Main', row: 30, material: { id: materialId, sku: `IT-DX-${run}` } });
    expect(rows[3]!.material).toBeNull();

    const one = await api<Row[]>('GET', '/data-exceptions?kind=NEGATIVE_STOCK');
    expect(mine(one.body).map((r) => r.id)).toEqual([ids.negative]);
  });

  it('refuses an unknown status, kind or limit, rather than answer an empty list', async () => {
    expect((await api('GET', '/data-exceptions?status=IGNORED')).status).toBe(400);
    expect((await api('GET', '/data-exceptions?kind=REQUIRED_STOCK_BLANK')).status).toBe(400);
    expect((await api('GET', '/data-exceptions?limit=abc')).status).toBe(400);
    expect((await api('GET', '/data-exceptions?limit=-1')).status).toBe(400);
  });

  it('closes one once, keeps who and when, and refuses a second close so the first answer stands', async () => {
    const before = await api<{ open: number; fixed: number }>('GET', '/data-exceptions/summary');
    const fixed = await api<Row>('PATCH', `/data-exceptions/${ids.negative}`, { status: 'FIXED', note: ' Counted again: 4 on the rack ' });
    expect(fixed.status).toBe(200);
    expect(fixed.body).toMatchObject({ status: 'FIXED', resolutionNote: 'Counted again: 4 on the rack', resolvedBy: { name: expect.any(String) } });
    expect(fixed.body.resolvedAt).not.toBeNull();

    const again = await api<{ error: { code: string; message: string } }>('PATCH', `/data-exceptions/${ids.negative}`, { status: 'CONFIRMED' });
    expect(again.status).toBe(409);
    // The day as the app writes dates, "30 Dec 2026" (F22-5).
    expect(again.body.error).toMatchObject({ code: 'INVALID_STATE', message: expect.stringMatching(/^Already marked fixed by .+ on \d{2} [A-Z][a-z]{2} \d{4}\.$/) });
    expect(await prisma.dataException.findUniqueOrThrow({ where: { id: ids.negative } })).toMatchObject({ status: 'FIXED', resolutionNote: 'Counted again: 4 on the rack' });

    const after = await api<{ open: number; fixed: number; openByKind: Array<{ kind: string; open: number }>; kinds: Array<{ kind: string; open: number; fixed: number }> }>('GET', '/data-exceptions/summary');
    expect(after.body.open).toBe(before.body.open - 1);
    expect(after.body.fixed).toBe(before.body.fixed + 1);
    // Every kind kept, held or not, in the page's order, with its count in each
    // status (F22-6, F22-7): the summary lists the kinds, not the rows.
    expect(after.body.kinds.slice(0, DATA_EXCEPTION_ORDER.length).map((k) => k.kind)).toEqual([...DATA_EXCEPTION_ORDER]);
    expect(after.body.kinds[0]).toMatchObject({ kind: 'NEGATIVE_STOCK', fixed: expect.any(Number) });
    expect(after.body.kinds.find((k) => k.kind === 'NEGATIVE_STOCK')!.fixed).toBeGreaterThan(0);
    expect(mine((await api<Row[]>('GET', '/data-exceptions?status=FIXED')).body).map((r) => r.id)).toEqual([ids.negative]);

    const audit = await prisma.auditLogEntry.findFirstOrThrow({ where: { entityType: 'DataException', entityId: ids.negative } });
    expect(audit).toMatchObject({ action: 'UPDATE', before: { status: 'OPEN' }, after: { status: 'FIXED', resolutionNote: 'Counted again: 4 on the rack' } });
  });

  it('lets one of two closes at the same moment through, and refuses the other', async () => {
    const { id } = await prisma.dataException.create({ data: { kind: 'MISSING_UNIT_PRICE', sheet: 'Consumables Main', row: 40, detail: `No Unit Price ${run}`, source } });
    // Hold the row so both requests queue behind it, then let them go together.
    let started: Array<Promise<{ status: number; body: unknown }>> = [];
    await prisma.$transaction(async (tx) => {
      const [{ pid } = { pid: 0 }] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
      await tx.$queryRaw`SELECT id FROM data_exceptions WHERE id = ${id} FOR UPDATE`;
      started = [api('PATCH', `/data-exceptions/${id}`, { status: 'FIXED' }), api('PATCH', `/data-exceptions/${id}`, { status: 'CONFIRMED' })];
      const deadline = Date.now() + 15_000;
      for (;;) {
        const [row] = await prisma.$queryRaw<Array<{ waiting: number }>>`
          WITH RECURSIVE behind(pid) AS (
            SELECT a.pid FROM pg_stat_activity a WHERE ${pid}::int = ANY(pg_blocking_pids(a.pid))
            UNION
            SELECT a.pid FROM pg_stat_activity a JOIN behind b ON b.pid = ANY(pg_blocking_pids(a.pid))
          )
          SELECT count(*)::int AS waiting FROM behind`;
        if ((row?.waiting ?? 0) >= 2) break;
        if (Date.now() > deadline) throw new Error('Both closes did not reach the row lock');
        await new Promise((r) => setTimeout(r, 20));
      }
    }, { timeout: 20_000 });
    const answers = await Promise.all(started);
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
    expect((answers.find((a) => a.status === 409)!.body as { error: { code: string } }).error.code).toBe('INVALID_STATE');
    const kept = await prisma.dataException.findUniqueOrThrow({ where: { id } });
    expect((answers.find((a) => a.status === 200)!.body as Row).status).toBe(kept.status);
    expect(await prisma.auditLogEntry.count({ where: { entityType: 'DataException', entityId: id } })).toBe(1);
  });

  it('names the query parameter that failed', async () => {
    const twice = await api<{ error: { message: string } }>('GET', '/data-exceptions?kind=NEGATIVE_STOCK&kind=PRICE_CONFLICT');
    expect(twice.status).toBe(400);
    expect(twice.body.error.message).toMatch(/^kind /);
    expect((await api<{ error: { message: string } }>('GET', '/data-exceptions?status=IGNORED')).body.error.message).toMatch(/^status must be one of/);
  });

  it('confirms a default with no note, and refuses a closing it does not know or one that is not there', async () => {
    const confirmed = await api<Row>('PATCH', `/data-exceptions/${ids.price}`, { status: 'CONFIRMED' });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body).toMatchObject({ status: 'CONFIRMED', resolutionNote: null });
    expect((await api('PATCH', `/data-exceptions/${ids.rack}`, { status: 'OPEN' })).status).toBe(400);
    // A long note is named as the problem, not the closing (F22-10).
    const long = await api<{ error: { message: string } }>('PATCH', `/data-exceptions/${ids.rack}`, { status: 'FIXED', note: 'x'.repeat(501) });
    expect(long.status).toBe(400);
    expect(long.body.error.message).toBe('A note is at most 500 characters');
    expect((await api('PATCH', '/data-exceptions/00000000-0000-0000-0000-000000000000', { status: 'FIXED' })).status).toBe(404);
  });

  it('is for the store controller and Admin: others are refused, and nobody without signing in', async () => {
    const make = async (role: string) => {
      const email = `it-dx-${role.toLowerCase()}-${run}@example.com`;
      const password = `dx-${role}-${run}-pass`;
      expect((await api('POST', '/users', { email, name: `IT DX ${role} ${run}`, password, roleNames: [role], mustChangePassword: false })).status).toBe(201);
      return client(server.port, await login(server.port, email, password));
    };
    const store = await make('STORE_CONTROLLER');
    expect((await store('GET', '/data-exceptions/summary')).status).toBe(200);
    expect((await store<Row>('PATCH', `/data-exceptions/${ids.rack}`, { status: 'CONFIRMED' })).status).toBe(200);
    const viewer = await make('VIEWER');
    expect((await viewer('GET', '/data-exceptions')).status).toBe(403);
    expect((await viewer('PATCH', `/data-exceptions/${ids.rack}`, { status: 'FIXED' })).status).toBe(403);
    expect((await client(server.port)('GET', '/data-exceptions')).status).toBe(401);
  });

  it('lets the buyer read and close the price kinds alone, since the prices are theirs to set (F22-2)', async () => {
    const email = `it-dx-buyer-${run}@example.com`;
    const password = `dx-buyer-${run}-pass`;
    expect((await api('POST', '/users', { email, name: `IT DX buyer ${run}`, password, roleNames: ['PROCUREMENT'], mustChangePassword: false })).status).toBe(201);
    const buyer = client(server.port, await login(server.port, email, password));
    const { id: unpriced } = await prisma.dataException.create({ data: { kind: 'MISSING_UNIT_PRICE', sheet: 'Consumables Main', row: 60, detail: `No Unit Price ${run}`, source, materialId } });

    const list = await buyer<Row[]>('GET', '/data-exceptions');
    expect(list.status).toBe(200);
    expect([...new Set(list.body.map((r) => r.kind))].every((k) => ['MISSING_UNIT_PRICE', 'PRICE_CONFLICT'].includes(k))).toBe(true);
    expect(mine(list.body).map((r) => r.id)).toEqual([unpriced]);
    expect((await buyer<Row[]>('GET', '/data-exceptions?kind=NEGATIVE_STOCK')).body).toEqual([]);
    const summary = await buyer<{ kinds: Array<{ kind: string }>; openByKind: Array<{ kind: string }> }>('GET', '/data-exceptions/summary');
    expect(summary.status).toBe(200);
    expect(summary.body.kinds.map((k) => k.kind)).toEqual(['MISSING_UNIT_PRICE', 'PRICE_CONFLICT']);

    // Another kind is not there for them, open or not.
    expect((await buyer('PATCH', `/data-exceptions/${ids.placed}`, { status: 'FIXED' })).status).toBe(404);
    expect((await prisma.dataException.findUniqueOrThrow({ where: { id: ids.placed } })).status).toBe('OPEN');
    const priced = await buyer<Row>('PATCH', `/data-exceptions/${unpriced}`, { status: 'FIXED', note: 'Priced from the last invoice' });
    expect(priced.status).toBe(200);
    expect(priced.body).toMatchObject({ status: 'FIXED', resolvedBy: { name: `IT DX buyer ${run}` } });
  });
});
