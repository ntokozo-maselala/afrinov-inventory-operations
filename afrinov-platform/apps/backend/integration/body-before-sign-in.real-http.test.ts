// Real-HTTP + real-database tests for what a request that is not signed in can
// do with its body (QA-03, docs/quality-assurance/DEFECT_REGISTER.md).
//
// Most routes check sign-in in a preHandler hook, which Fastify runs after it
// has read and parsed the body, so a bad body is refused (400) before a missing
// sign-in is (401). That order is kept on purpose; these tests hold what makes
// it harmless:
//   - every route but the public ones checks sign-in in its own hooks, and
//     refuses a request that is not signed in;
//   - whatever the body, such a request gets a 4xx in the error envelope, never
//     a 2xx or a 5xx, and writes nothing;
//   - it can make the server read at most the default 1 MB: every route that
//     takes more checks sign-in when the request arrives, before reading it,
//     and refuses a client account there too.
// "Writes nothing" is checked against a hash of every table's rows.
// The last test pins the order itself, so a change to it is a decision, not
// an accident.
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { RouteOptions } from 'fastify';
import { ADMIN_EMAIL, client, clientPerson, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';
import { isProcurementEnabled } from '../src/shared/config.js';

const API = '/api/v1';
const DEFAULT_BODY_LIMIT = 1_000_000;
const NO_ID = '00000000-0000-4000-8000-000000000000';

/**
 * Routes anyone may call: they never check sign-in. The client invite link's two (ADR-086) are for someone with no
 * account yet; the token in the body is the credential, and accepting is on the sign-in rate limit.
 */
const PUBLIC_ROUTES = new Set(['GET /health', 'GET /health/ready', 'POST /auth/login', 'POST /client-invites/preview', 'POST /client-invites/accept']);

type Route = { method: string; url: string; options: RouteOptions };
type Hook = RouteOptions['onRequest'];

function holds(hook: Hook | RouteOptions['preHandler'], fn: unknown): boolean {
  return Array.isArray(hook) ? hook.includes(fn as never) : hook === fn;
}

/** A path for a route, its parameters filled with values that name nothing. */
function pathOf(url: string): string {
  return url.slice(API.length).replace(/:([A-Za-z]+)/g, (_m, name: string) =>
    /date/i.test(name) ? '2026-01-05' : NO_ID);
}

type Sent = { status: number; body: { error?: { code?: string; message?: string; requestId?: string } } | null };

describe('A request that is not signed in, whatever its body (QA-03)', () => {
  const run = runId();
  const routes: Route[] = [];
  let server: TestServer;

  async function send(method: string, path: string, init: { contentType?: string; body?: string | Blob; token?: string } = {}): Promise<Sent> {
    const headers: Record<string, string> = {};
    if (init.contentType) headers['content-type'] = init.contentType;
    if (init.token) headers.authorization = `Bearer ${init.token}`;
    const res = await fetch(`http://127.0.0.1:${server.port}${API}${path}`, { method, headers, body: init.body });
    const text = await res.text();
    let body: Sent['body'] = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = { error: { message: text } }; }
    return { status: res.status, body };
  }

  /** Every table's rows, hashed, so a write of any kind (added, changed or removed) shows. */
  async function footprint(): Promise<Record<string, string>> {
    const tables = await prisma.$queryRaw<Array<{ name: string }>>`
      SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' ORDER BY tablename`;
    expect(tables.length).toBeGreaterThan(50);
    const out: Record<string, string> = {};
    for (const { name } of tables) {
      const quoted = `"${name.replaceAll('"', '""')}"`;
      const [row] = await prisma.$queryRawUnsafe<Array<{ rows: number; hash: string | null }>>(
        `SELECT count(*)::int AS rows, md5(string_agg(md5(t::text), '' ORDER BY md5(t::text))) AS hash FROM ${quoted} t`);
      out[name] = `${row!.rows}:${row!.hash ?? ''}`;
    }
    return out;
  }

  const guarded = () => routes.filter((r) => !PUBLIC_ROUTES.has(`${r.method} ${r.url.slice(API.length)}`));
  const writes = () => guarded().filter((r) => r.method !== 'GET');

  beforeAll(async () => {
    server = await startServer({
      onRoute: (options) => {
        const methods = Array.isArray(options.method) ? options.method : [options.method];
        for (const method of methods) {
          if (method === 'HEAD' || !options.url.startsWith(`${API}/`)) continue;
          routes.push({ method, url: options.url, options });
        }
      },
    });
  });

  afterAll(async () => {
    await server.close();
  });

  it('knows the routes: the public ones exist and every other route was seen', () => {
    const seen = new Set(routes.map((r) => `${r.method} ${r.url.slice(API.length)}`));
    for (const route of PUBLIC_ROUTES) expect(seen, route).toContain(route);
    expect(writes().length).toBeGreaterThan(100);
  });

  it('checks sign-in on every route but the public ones, in the route itself', () => {
    // From outside, a route without the hook can still answer 401, because the
    // permission check refuses a request nobody signed in; but it then skips
    // the account checks (deactivated, signed out, password changed), and a
    // route with no permission check runs its handler. So it is checked here.
    const authenticate = server.app.authenticate;
    const without = guarded()
      .filter((r) => !holds(r.options.onRequest, authenticate) && !holds(r.options.preHandler, authenticate))
      .map((r) => `${r.method} ${r.url}`);
    expect(without).toEqual([]);
  });

  it('lets a route take more than 1 MB only if it checks sign-in before reading the body', () => {
    const authenticate = server.app.authenticate;
    const large = routes.filter((r) => (r.options.bodyLimit ?? DEFAULT_BODY_LIMIT) > DEFAULT_BODY_LIMIT);
    // The slip confirmation (photos) and the quality files, and the RFQ quotation
    // file when procurement is on (it is off with PROCUREMENT_ENABLED=false).
    expect(large.length).toBeGreaterThanOrEqual(isProcurementEnabled() ? 5 : 4);
    for (const route of large) {
      expect(holds(route.options.onRequest, authenticate), `${route.method} ${route.url} reads up to ${route.options.bodyLimit} bytes before sign-in`).toBe(true);
    }
  });

  it('refuses every route but the public ones with 401 when the body is well formed', async () => {
    const before = await footprint();
    const wrong: string[] = [];
    for (const route of guarded()) {
      const path = pathOf(route.url);
      const res = route.method === 'GET'
        ? await send('GET', path)
        : await send(route.method, path, { contentType: 'application/json', body: JSON.stringify({ name: `IT ${run}` }) });
      if (res.status !== 401 || res.body?.error?.code !== 'UNAUTHENTICATED') wrong.push(`${route.method} ${route.url}: ${res.status} ${res.body?.error?.code}`);
    }
    expect(wrong).toEqual([]);
    expect(await footprint()).toEqual(before);
  });

  it('answers a bad body with a 4xx in the error envelope, never a 2xx or 5xx, and writes nothing', async () => {
    const bodies: Array<{ label: string; contentType?: string; body?: string }> = [
      { label: 'malformed JSON', contentType: 'application/json', body: '{"name": ' },
      { label: 'empty JSON', contentType: 'application/json', body: '' },
      { label: 'JSON null', contentType: 'application/json', body: 'null' },
      { label: 'a NUL in JSON', contentType: 'application/json', body: '{"name":"a\\u0000b"}' },
      { label: 'plain text', contentType: 'text/plain', body: 'hello' },
      { label: 'form data', contentType: 'application/x-www-form-urlencoded', body: 'name=x' },
      { label: 'no content type', body: 'hello' },
    ];
    const before = await footprint();
    const wrong: string[] = [];
    const statuses = new Map<number, number>();
    for (const route of writes()) {
      for (const sent of bodies) {
        const res = await send(route.method, pathOf(route.url), sent);
        statuses.set(res.status, (statuses.get(res.status) ?? 0) + 1);
        const error = res.body?.error;
        const fine = res.status >= 400 && res.status < 500 && typeof error?.code === 'string'
          && typeof error.message === 'string' && typeof error.requestId === 'string';
        if (!fine) wrong.push(`${route.method} ${route.url} with ${sent.label}: ${res.status} ${JSON.stringify(res.body)}`);
      }
    }
    expect(wrong).toEqual([]);
    // Only a refusal of the request (400, 415) or of the caller (401).
    expect([...statuses.keys()].every((s) => [400, 401, 415].includes(s)), JSON.stringify([...statuses])).toBe(true);
    expect(await footprint()).toEqual(before);
  });

  it('reads at most 1 MB from a request that is not signed in', async () => {
    const before = await footprint();
    // Over the default limit: refused for its size before sign-in is checked.
    const big = JSON.stringify({ name: 'x'.repeat(DEFAULT_BODY_LIMIT + 10) });
    const tooBig = await send('POST', '/locations', { contentType: 'application/json', body: big });
    expect(tooBig.status).toBe(413);
    expect(tooBig.body?.error?.code).toBe('PAYLOAD_TOO_LARGE');

    // A route that takes more refuses the caller first, whatever the size.
    const eightMb = new Blob([new Uint8Array(8 * 1024 * 1024)]);
    for (const route of routes.filter((r) => (r.options.bodyLimit ?? DEFAULT_BODY_LIMIT) > DEFAULT_BODY_LIMIT)) {
      const contentType = route.url.includes('quote-file') ? 'application/pdf'
        : route.url.includes('confirmation') ? 'application/json' : 'application/octet-stream';
      const res = await send(route.method, pathOf(route.url), { contentType, body: eightMb });
      expect(res.status, `${route.method} ${route.url}`).toBe(401);
      expect(res.body?.error?.code).toBe('UNAUTHENTICATED');
    }
    expect(await footprint()).toEqual(before);
  });

  it('refuses a client account a large route before reading its body', async () => {
    // Signed in, but fenced off every large route (ADR-061): the fence runs in
    // the same onRequest hook, so the 8 MB is never read.
    const admin = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    const project = await prisma.project.findFirst({ where: { active: true }, select: { projectNumber: true } });
    expect(project).not.toBeNull();
    const fenced = await clientPerson(server.port, admin, `qa03-${run}`, [project!.projectNumber]);
    const before = await footprint();
    const large = routes.filter((r) => (r.options.bodyLimit ?? DEFAULT_BODY_LIMIT) > DEFAULT_BODY_LIMIT);
    for (const route of large) {
      const res = await send(route.method, pathOf(route.url), { contentType: 'application/octet-stream', body: new Blob([new Uint8Array(8 * 1024 * 1024)]), token: fenced.token });
      expect(res.status, `${route.method} ${route.url}`).toBe(403);
      expect(res.body?.error?.message).toMatch(/client account/);
    }
    expect(await footprint()).toEqual(before);
  });

  it('pins the order QA-03 records: a 1 MB route reads the body before sign-in, a larger one signs in first', async () => {
    // A token that doesn't verify, to show the body is judged before it is.
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const forged = [part({ alg: 'HS256' }), part({ sub: 'nobody' }), 'not-a-signature'].join('.');
    const malformed = { contentType: 'application/json', body: '{"name": ' };

    // A preHandler route: the bad body first (400), the caller only once the body parses.
    const badBody = await send('POST', '/locations', { ...malformed, token: forged });
    expect(badBody.status).toBe(400);
    expect(badBody.body?.error?.code).toBe('BAD_REQUEST');
    const goodBody = await send('POST', '/locations', { contentType: 'application/json', body: '{}', token: forged });
    expect(goodBody.status).toBe(401);

    // A DELETE sent with a JSON content type and no body, as the first fence sweep did.
    const emptyDelete = await send('DELETE', `/locations/${NO_ID}`, { contentType: 'application/json' });
    expect(emptyDelete.status).toBe(400);
    const plainDelete = await send('DELETE', `/locations/${NO_ID}`);
    expect(plainDelete.status).toBe(401);

    // An onRequest route: the caller first, even with a body it would refuse.
    const upload = routes.find((r) => r.url === `${API}/quality-records/:id/files`);
    expect(upload).toBeDefined();
    const early = await send('POST', pathOf(upload!.url), { ...malformed, token: forged });
    expect(early.status).toBe(401);
  });
});
