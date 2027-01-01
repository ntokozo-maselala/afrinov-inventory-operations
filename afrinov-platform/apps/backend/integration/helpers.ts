// Shared plumbing for the real-HTTP integration suites: boot a real server on
// an ephemeral port, log in over HTTP, and call the API as a given user.
//
// Every suite runs against the same seeded database and leaves its rows behind
// (the ledger is append-only), so suites create their own materials,
// locations and suppliers with a per-run suffix instead of relying on seed
// data that other suites might move.
import { randomBytes } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import type { FastifyInstance } from 'fastify';
import { buildServer, type BuildServerOptions } from '../src/server.js';
import { prisma } from '../src/shared/db.js';

export const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@afrinov.local';

export function requireAdminPassword(): string {
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!password?.trim()) {
    throw new Error(
      'SEED_ADMIN_PASSWORD is required for the real-HTTP integration suites. ' +
        'Seed the database with that value before running this config.',
    );
  }
  return password;
}

/**
 * An item made inactive before it had to be clear first, holding what it holds:
 * the API refuses this now, so it is written straight to the database, with the
 * status record such an item has.
 */
export async function retireAsBefore(materialId: string): Promise<void> {
  const admin = await prisma.user.findUniqueOrThrow({ where: { email: ADMIN_EMAIL } });
  await prisma.material.update({ where: { id: materialId }, data: { active: false } });
  await prisma.materialStatusChange.create({ data: { materialId, active: false, actorId: admin.id } });
}

/** Short random suffix that keeps this run's rows apart from earlier runs. */
export function runId(): string {
  return randomBytes(4).toString('hex');
}

export interface TestServer {
  app: FastifyInstance;
  port: number;
  close: () => Promise<void>;
}

export async function startServer(opts: BuildServerOptions = {}): Promise<TestServer> {
  // Adjustments post at once, as most suites set up stock with them; the
  // write-off approval suite switches approval on for its own tests.
  await prisma.setting.update({ where: { key: 'inventory.requireWriteOffApproval' }, data: { value: false } });
  const app = await buildServer(opts);
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address();
  const port = typeof addr === 'object' && addr !== null ? addr.port : 0;
  return { app, port, close: () => app.close() };
}

export interface ApiResponse<T> {
  status: number;
  body: T;
  headers: Headers;
}

/** Calls the API over a real socket. `token` is sent as a bearer token. */
export function client(port: number, token?: string) {
  return async function call<T = unknown>(method: string, path: string, body?: unknown, extraHeaders?: Record<string, string>): Promise<ApiResponse<T>> {
    const headers: Record<string, string> = {};
    // Bytes go as they are, as a file is uploaded; anything else as JSON.
    const raw = body instanceof Uint8Array;
    if (body !== undefined) headers['content-type'] = raw ? 'application/octet-stream' : 'application/json';
    if (token) headers.authorization = `Bearer ${token}`;
    if (extraHeaders) Object.assign(headers, extraHeaders);
    const res = await fetch(`http://127.0.0.1:${port}/api/v1${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : raw ? new Uint8Array(body) : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as T, headers: res.headers };
  };
}

/**
 * Signs in a second admin, made for the run, who signs as the Procurement
 * Manager. Nobody signs an order they raised, so an order the bootstrap admin
 * raises is signed by this one.
 */
export async function secondAdmin(port: number, api: ReturnType<typeof client>, run: string): Promise<ReturnType<typeof client>> {
  const email = `it-checker-${run}@afrinov.local`;
  const password = `It-${run}-checker`;
  const made = await api('POST', '/users', { email, name: `IT Checker ${run}`, password, roleNames: ['ADMIN', 'PROCUREMENT_MANAGER'], mustChangePassword: false });
  if (made.status !== 201) throw new Error(`Creating the second admin failed with ${made.status}: ${JSON.stringify(made.body)}`);
  return client(port, await login(port, email, password));
}

export async function login(port: number, email: string, password: string): Promise<string> {
  const res = await client(port)<{ token: string }>('POST', '/auth/login', { email, password });
  if (res.status !== 200) {
    throw new Error(`Login as ${email} failed with ${res.status}: ${JSON.stringify(res.body)}`);
  }
  return res.body.token;
}

/**
 * ADR-002 invariant: the stored balance for a (material, location, project
 * held for) equals the sum of its ledger transactions. Stores stock unless a
 * project is given. Read straight from the database so the check does not
 * depend on the API code under test.
 */
export async function ledgerAndBalance(materialId: string, locationId: string, heldForProject: string | null = null): Promise<{ ledger: string; balance: string }> {
  const [agg, row] = await Promise.all([
    prisma.inventoryTransaction.aggregate({ where: { materialId, locationId, heldForProject }, _sum: { quantity: true } }),
    prisma.inventoryBalance.findUnique({ where: { materialId_locationId_heldForProject: { materialId, locationId, heldForProject: heldForProject ?? '' } } }),
  ]);
  return {
    ledger: (agg._sum.quantity ?? 0).toString(),
    balance: (row?.quantity ?? 0).toString(),
  };
}

export { prisma };

/**
 * Runs requests so they truly overlap, instead of hoping two quick local
 * requests happen to (ADR-047). It holds the ledger table in EXCLUSIVE mode,
 * which lets reads through but no insert, starts every request, waits until
 * PostgreSQL shows each one waiting on a lock, then lets go. By then each has
 * either read its balance or is queued behind the balance lock, and none has
 * written: the window a missing or misplaced lock would leave open is held
 * wide open. Without the balance lock both read the same balance; with it,
 * the second waits and reads what the first left.
 *
 * Every request must reach a ledger write (or a lock before one); a request
 * refused earlier never waits, and the helper fails after 15 seconds.
 */
export async function overlapping<T>(requests: Array<() => Promise<T>>): Promise<T[]> {
  let started: Array<Promise<T>> = [];
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`LOCK TABLE inventory_transactions IN EXCLUSIVE MODE`;
    const [{ pid: holder } = { pid: 0 }] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
    started = requests.map((request) => request());
    // A request that fails is reported by Promise.all below, not as unhandled.
    const settled: string[] = [];
    started.forEach((p, i) => p.then(
      (res) => { settled.push(`#${i} answered ${JSON.stringify(res).slice(0, 200)}`); },
      (err: unknown) => { settled.push(`#${i} threw ${String(err)}`); },
    ));
    const deadline = Date.now() + 15_000;
    for (;;) {
      // Polled outside the transaction: inside one, pg_stat_activity is a
      // snapshot taken on first read and never refreshed. Counted are only the
      // sessions queued behind this table lock, directly or behind a request
      // that is (a second request waits on the first one's balance lock), so
      // a lock wait elsewhere in the database can't let go too early.
      const [row] = await prisma.$queryRaw<Array<{ waiting: number }>>`
        WITH RECURSIVE behind(pid) AS (
          SELECT a.pid FROM pg_stat_activity a WHERE ${holder}::int = ANY(pg_blocking_pids(a.pid))
          UNION
          SELECT a.pid FROM pg_stat_activity a JOIN behind b ON b.pid = ANY(pg_blocking_pids(a.pid))
        )
        SELECT count(*)::int AS waiting FROM behind`;
      if ((row?.waiting ?? 0) >= requests.length) break;
      if (Date.now() > deadline) {
        throw new Error(`Only ${row?.waiting ?? 0} of ${requests.length} requests reached a lock. ${settled.join('; ') || 'None answered.'}`);
      }
      await new Promise((r) => setTimeout(r, 20));
    }
  }, { timeout: 20_000, maxWait: 5_000 });
  return Promise.all(started);
}

/**
 * Gives the seeded admin the Procurement Manager's role, so a test can sign its
 * small orders with the one client: Admin alone doesn't sign (po-approval.ts).
 */
export async function letAdminSign(api: ReturnType<typeof client>): Promise<void> {
  const users = await api<Array<{ id: string; email: string }>>('GET', '/users');
  const admin = users.body.find((u) => u.email === ADMIN_EMAIL)!;
  const updated = await api('PATCH', `/users/${admin.id}`, { roleNames: ['ADMIN', 'PROCUREMENT_MANAGER'] });
  if (updated.status !== 200) throw new Error(`Could not give the admin a signing role: ${updated.status}`);
}

/**
 * Receives everything an order still owes on Receive stock, in one posted
 * goods receipt, as the store books a delivery. The receive-all route this
 * replaces is retired (system audit D3). Returns the response to the receipt.
 */
export async function receiveOutstanding(
  call: ReturnType<typeof client>, orderId: string, locationId: string,
): Promise<ApiResponse<{ id: string; status: string; error?: { code: string; message: string } }>> {
  const order = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: orderId }, include: { lines: { orderBy: { lineNo: 'asc' } } } });
  const lines = order.lines
    .filter((l) => l.orderedQty.gt(l.receivedQty))
    .map((l) => ({ materialId: l.materialId, locationId, quantity: Number(l.orderedQty.minus(l.receivedQty)), purchaseOrderLineId: l.id }));
  return call('POST', '/goods-receipts', { purchaseOrderId: orderId, supplierId: order.supplierId, deliveryRef: `DN-${orderId.slice(0, 8)}`, lines, post: true });
}

/**
 * Signs in a Workshop Manager made for the run, who approves project issues
 * (ADR-043). Made once per run and reused.
 */
const workshopManagers = new Map<string, ReturnType<typeof client>>();
export async function workshopManager(port: number, api: ReturnType<typeof client>, run: string): Promise<ReturnType<typeof client>> {
  const known = workshopManagers.get(`${port}:${run}`);
  if (known) return known;
  const email = `it-workshop-${run}@afrinov.local`;
  const password = `It-${run}-workshop`;
  const made = await api('POST', '/users', { email, name: `IT Workshop Manager ${run}`, password, roleNames: ['WORKSHOP_MANAGER'], mustChangePassword: false });
  if (made.status !== 201) throw new Error(`Creating the Workshop Manager failed with ${made.status}: ${JSON.stringify(made.body)}`);
  const wm = client(port, await login(port, email, password));
  workshopManagers.set(`${port}:${run}`, wm);
  return wm;
}

/**
 * Issues project material as the counter now does (ADR-043): the storeman
 * asks, and the Workshop Manager approves in full. Each line takes the stock
 * held for the project. Returns the approval's response (issueId and
 * transactionIds), or the request's when it is refused.
 */
export async function issueToProject(
  storeman: ReturnType<typeof client>, approver: ReturnType<typeof client>,
  body: { recipientId: string; projectNumber: string; lines: Array<{ materialId: string; locationId: string; quantity: number | string }> },
): Promise<ApiResponse<{ id?: string; issueId: string; transactionIds: string[]; error?: { code: string; message: string } }>> {
  const asked = await storeman<{ requestId: string; error?: { code: string; message: string } }>('POST', '/issue-requests', body);
  if (asked.status !== 202) return asked as unknown as ApiResponse<{ issueId: string; transactionIds: string[]; error?: { code: string; message: string } }>;
  return approver('POST', `/issue-requests/${asked.body.requestId}/approve`, {});
}

/** A client's person (ADR-061): the CLIENT role alone, given these projects, signed in. */
export async function clientPerson(port: number, api: ReturnType<typeof client>, label: string, projectNumbers: string[]): Promise<{ api: ReturnType<typeof client>; id: string; token: string }> {
  const email = `it-client-${label}@example.test`;
  const password = `It-${label}-client`;
  const made = await api<{ id: string }>('POST', '/users', { email, name: `Client ${label}`, password, roleNames: ['CLIENT'], clientProjects: projectNumbers, phone: '011 555 0100', mustChangePassword: false });
  if (made.status !== 201) throw new Error(`Creating the client's person failed with ${made.status}: ${JSON.stringify(made.body)}`);
  const token = await login(port, email, password);
  return { api: client(port, token), id: made.body.id, token };
}

type PlanToSign = {
  id: string;
  stages: Array<{ steps: Array<{
    id: string; number?: string; verificationDocument?: string | null; workshopCheck: string | null; qualityCheck: string | null; clientCheck: string | null;
    signOffs?: Partial<Record<'A' | 'B' | 'C', unknown>>; records?: Array<{ evidence?: boolean }>;
  }> }>;
};

/** A blank one-page PDF, as a filed document's file. */
export async function tinyPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]);
  return doc.save();
}

/**
 * Where a document is filed (ADR-080): under the index item taking that section, else the first item open to records,
 * when the project has an index; in the section itself before it has one.
 */
export async function filedIn(api: ReturnType<typeof client>, projectNumber: string, section: string): Promise<{ section: string } | { indexItemKey: string }> {
  const res = await api<{ draft: IndexItems | null; signed: IndexItems | null }>('GET', `/projects/${projectNumber}/data-pack-index`);
  const items = (res.status === 200 ? res.body.draft ?? res.body.signed : null)?.items;
  if (!items) return { section };
  const open = items.filter((i) => !i.fixed && i.applicable);
  const item = open.find((i) => i.defaultSection === section) ?? open[0];
  if (!item) throw new Error(`${projectNumber}'s index has no item to file under`);
  return { indexItemKey: item.key };
}
type IndexItems = { items: Array<{ key: string; fixed: string | null; applicable: boolean; defaultSection: string | null }> };

/**
 * Files a document of the step's verification document on it, with a file, as the Workshop Manager does before
 * signing column A (ADR-075). Returns the record's id.
 */
export async function fileEvidence(api: ReturnType<typeof client>, projectNumber: string, step: { id: string; number?: string; verificationDocument?: string | null }): Promise<string> {
  const made = await api<{ id: string }>('POST', `/projects/${projectNumber}/quality-records`, { kind: 'DOCUMENT', ...(await filedIn(api, projectNumber, 'OTHER')), title: `${step.verificationDocument ?? 'Record'} for step ${step.number ?? ''}`.trim(), stepId: step.id });
  if (made.status !== 201) throw new Error(`Filing evidence for step ${step.id} failed with ${made.status}: ${JSON.stringify(made.body)}`);
  const up = await api('POST', `/quality-records/${made.body.id}/files`, await tinyPdf(), { 'x-file-name': 'evidence.pdf' });
  if (up.status !== 201) throw new Error(`Uploading evidence for step ${step.id} failed with ${up.status}: ${JSON.stringify(up.body)}`);
  return made.body.id;
}

/**
 * Clears every column the plan in force asks for and isn't cleared yet (ADR-061): A by the Workshop Manager, B by
 * the Quality Engineer, C by the client's person. A step that names its verification document and has no record of it
 * gets one first, filed by A's signer (ADR-075). Returns the plan as the last sign-off answered.
 */
export async function signWholePlan<T>(given: Pick<PlanToSign, 'id'>, signers: Record<'A' | 'B' | 'C', ReturnType<typeof client>>): Promise<T> {
  // As it stands now: the plan given may be from before records were filed or columns signed.
  const read = await signers.A<PlanToSign & { projectNumber: string }>('GET', `/quality-plans/${given.id}`);
  if (read.status !== 200) throw new Error(`Reading plan ${given.id} failed with ${read.status}`);
  const plan = read.body;
  let last: unknown = plan;
  const column = { A: 'workshopCheck', B: 'qualityCheck', C: 'clientCheck' } as const;
  for (const step of plan.stages.flatMap((s) => s.steps)) {
    const unsigned = (['A', 'B', 'C'] as const).some((p) => step[column[p]] !== null && !step.signOffs?.[p]);
    if (unsigned && step.verificationDocument?.trim() && !step.records?.some((r) => r.evidence)) {
      await fileEvidence(signers.A, plan.projectNumber, step);
    }
    for (const party of ['A', 'B', 'C'] as const) {
      if (step[column[party]] === null || step.signOffs?.[party]) continue;
      const res = await signers[party]('POST', `/quality-plan-steps/${step.id}/sign-offs`, { party });
      if (res.status !== 201) throw new Error(`Signing step ${step.id} column ${party} failed with ${res.status}: ${JSON.stringify(res.body)}`);
      last = res.body;
    }
  }
  return last as T;
}
