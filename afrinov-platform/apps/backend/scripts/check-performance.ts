// Measures the system against its performance targets (QA-08) and says
// whether it meets them: docs/engineering/QUALITY_GATES.md, "Performance
// targets". Exits 0 when every target is met, 1 when one is missed, 2 when the
// run couldn't start, and 3 when it met every target it measured but didn't
// measure stock writes (a run without --writes): incomplete, not a pass.
//
//   PERF_API_URL=http://127.0.0.1:4000/api/v1 PERF_EMAIL=… PERF_PASSWORD=… \
//     npm run check:performance --workspace=@afrinov/backend
//
// It signs in once as the account given and, by default, only reads: the
// pages people open most, at PERFORMANCE_TARGETS.users people at once, then
// every export once. So a read-only run may be made on production. Use an
// account that sees every page (an Admin), or the pages it may not open count
// as failures. A page or export this deployment doesn't have (procurement
// switched off) is listed as skipped, not counted.
//
// Options:
//   --users N      people at once (default the target, 25)
//   --seconds N    how long the load runs (default 60)
//   --think-ms N   each person's pause between pages (default 2000; 0 for a
//                  stress run, which a production rate limit will throttle)
//   --writes       also post stock adjustments, one request in ten, all on one
//                  new item, as the worst case for its balance lock. Writes
//                  records, so it is refused unless PERF_THROWAWAY_DATABASE=yes
//                  says the API runs on a database that may be thrown away.
import { randomUUID } from 'node:crypto';
import { saDayOf } from '../src/shared/dates.js';
import { PERFORMANCE_TARGETS, judge, type Sample } from '../src/shared/performance-targets.js';

/** The pages people open most: lists, summaries and the Dashboard's figures. */
export const READS = [
  '/materials?limit=50', '/materials/summary', '/reports/current-stock', '/inventory-transactions?limit=50',
  '/inventory-transactions/summary', '/projects', '/purchase-orders?limit=50', '/suppliers?limit=50',
  '/reports/stock-value', '/reports/low-stock', '/slips/unconfirmed/summary', '/job-cards/waiting',
  '/timesheets/waiting', '/quality-plans', '/settings', '/recipients',
];

/** This month so far, in South African days, as Timesheets opens on. */
const today = saDayOf(new Date());
const monthSoFar = `from=${today.slice(0, 8)}01&to=${today}`;

/** Every export, spreadsheet and PDF, as the Reports, Movements and Timesheets pages ask for them. */
export const EXPORTS = [
  // Movements as the page exports them, for a range: one of all time is refused past
  // its row limit (MOVEMENTS_EXPORT_LIMIT) on a system with a working history.
  `/inventory-transactions/export?${monthSoFar}`, '/reports/inventory/export?format=xlsx', '/reports/inventory/export?format=pdf',
  '/reports/consumption/export', '/reports/month-end/export', '/reports/reorder-list/export',
  '/reports/procurement-savings/export?format=xlsx', '/reports/procurement-savings/export?format=pdf',
  `/job-cards/timesheets/export?${monthSoFar}`,
];

/** A whole number, at least `least`. */
function option(name: string, fallback: number, least: number): number {
  const at = process.argv.indexOf(`--${name}`);
  if (at < 0) return fallback;
  const value = Number(process.argv[at + 1]);
  if (!Number.isInteger(value) || value < least) throw new Error(`--${name} needs a whole number of at least ${least}`);
  return value;
}

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

async function main(): Promise<number> {
  const base = required('PERF_API_URL').replace(/\/+$/, '');
  const users = option('users', PERFORMANCE_TARGETS.users, 1);
  const seconds = option('seconds', PERFORMANCE_TARGETS.seconds, 1);
  const thinkMs = option('think-ms', PERFORMANCE_TARGETS.thinkMs, 0);
  const writes = process.argv.includes('--writes');
  if (writes && process.env.PERF_THROWAWAY_DATABASE !== 'yes') {
    throw new Error('--writes posts stock adjustments: set PERF_THROWAWAY_DATABASE=yes only for an API on a database that may be thrown away');
  }

  const signIn = await fetch(`${base}/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: required('PERF_EMAIL'), password: required('PERF_PASSWORD') }),
  });
  if (signIn.status !== 200) throw new Error(`Signing in answered ${signIn.status}`);
  const token = ((await signIn.json()) as { token: string }).token;
  const headers = { authorization: `Bearer ${token}` };

  const samples: Sample[] = [];
  // A request still unanswered after this long, its body included, is recorded as
  // failed (status 0), so an endpoint that hangs can't keep the run going for ever.
  const REQUEST_TIMEOUT_MS = 120_000;
  async function timed(label: string, kind: Sample['kind'], send: (signal: AbortSignal) => Promise<Response>): Promise<number> {
    const started = performance.now();
    let status = 0;
    try {
      const res = await send(AbortSignal.timeout(REQUEST_TIMEOUT_MS));
      await res.arrayBuffer();
      status = res.status;
    } catch {
      status = 0;
    }
    samples.push({ label, kind, ms: performance.now() - started, status });
    return status;
  }
  const post = (path: string, body: unknown, signal?: AbortSignal) => fetch(`${base}${path}`, {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json', 'idempotency-key': randomUUID() }, body: JSON.stringify(body), signal,
  });
  const get = (path: string, signal: AbortSignal) => fetch(`${base}${path}`, { headers, signal });

  // Procurement may be switched off, and then its routes aren't registered: one small
  // read says which, so nothing is asked twice (an export is generated once). Its
  // routes are then skipped and listed, never counted as a pass or a miss.
  const probe = await fetch(`${base}/purchase-orders?limit=1`, { headers });
  // Read whatever the answer, so its connection is free for the load.
  const probeBody = await probe.text();
  const procurementOff = probe.status === 404 && /"Route not found"/.test(probeBody);
  const procurementOnly = (path: string) => path.startsWith('/purchase-orders') || path.startsWith('/reports/procurement-savings');
  const skipped = procurementOff ? [...READS, ...EXPORTS].filter(procurementOnly) : [];
  const reads = READS.filter((path) => !skipped.includes(path));
  const exports = EXPORTS.filter((path) => !skipped.includes(path));

  // One unmeasured read of each page first: a server just started pays a one-off cost
  // on each route's first call, which people using a running system never see. Exports
  // aren't warmed: they are the costly requests, and each is measured once, cold.
  // A warm-up's time isn't counted, but its answer is: a page that fails here fails the run.
  const warmFailed: string[] = [];
  for (const path of reads) {
    let status = 0;
    try {
      const warm = await get(path, AbortSignal.timeout(REQUEST_TIMEOUT_MS));
      await warm.arrayBuffer();
      status = warm.status;
    } catch {
      status = 0;
    }
    if (status === 0 || status >= 400) warmFailed.push(`${path} answered ${status || 'nothing'}`);
  }

  // For --writes: an item of its own with enough stock, priced so its adjustments post at once.
  let stock: { materialId: string; locationId: string } | null = null;
  if (writes) {
    const run = randomUUID().slice(0, 8);
    const location = (await (await post('/locations', { name: `Performance check ${run}`, type: 'RACK' })).json()) as { id: string };
    const material = (await (await post('/materials', { sku: `PERF-${run}`, name: `Performance check ${run}`, category: 'CONSUMABLES', unitOfMeasure: 'each', unitCost: 0.01 })).json()) as { id: string };
    const opening = await post('/inventory-adjustments', { materialId: material.id, locationId: location.id, quantity: 90_000, reasonCode: 'FOUND', reasonNote: 'Performance check opening stock' });
    if (opening.status !== 201) throw new Error(`The check's opening stock answered ${opening.status}`);
    stock = { materialId: material.id, locationId: location.id };
  }

  console.log(`Load: ${users} people at once for ${seconds} s, a page every ${thinkMs} ms each${writes ? ', one request in ten a stock write' : ''}, on ${base}`);
  const until = Date.now() + seconds * 1000;
  const pause = (ms: number) => new Promise((settle) => setTimeout(settle, ms));
  await Promise.all(Array.from({ length: users }, async (_, person) => {
    // Spread the start, as people don't all click in the same instant.
    await pause(Math.random() * thinkMs);
    for (let n = 0; Date.now() < until; n++) {
      if (stock && n % 10 === 9) {
        await timed('POST /inventory-adjustments', 'write', (signal) => post('/inventory-adjustments', { ...stock, quantity: -1, reasonCode: 'DAMAGE', reasonNote: 'Performance check' }, signal));
      } else {
        const path = reads[(person + n) % reads.length]!;
        await timed(path, 'read', (signal) => get(path, signal));
      }
      if (thinkMs) await pause(thinkMs * (0.5 + Math.random()));
    }
  }));

  console.log('Exports, one at a time');
  for (const path of exports) await timed(path, 'export', (signal) => get(path, signal));

  const verdict = judge(samples);
  const line = (r: { label: string; n: number; p50: number; p95: number; max: number; failed: number; measured: number; target: number; ok: boolean }) =>
    `${r.ok ? 'ok  ' : 'MISS'} ${r.label.padEnd(40)} n=${String(r.n).padStart(5)}  p50=${Math.round(r.p50)}  p95=${Math.round(r.p95)}  max=${Math.round(r.max)}  failed=${r.failed}  ${Math.round(r.measured)} ms against ${r.target} ms`;
  for (const r of verdict.rows) console.log(line(r));
  if (verdict.reads) console.log(line(verdict.reads));
  for (const path of skipped) console.log(`skip ${path} (not on this deployment)`);
  for (const failure of warmFailed) console.log(`MISS warm-up: ${failure}`);
  if (!verdict.ok || warmFailed.length) {
    console.log('A performance target is missed: see MISS above.');
    return 1;
  }
  if (!writes) {
    console.log('Incomplete: every page and export measured met its target, but stock writes were not measured. Run with --writes on a stack that may be thrown away.');
    return 3;
  }
  console.log('Every performance target is met.');
  return 0;
}

main().then((code) => process.exit(code), (err: unknown) => {
  console.error(`The check could not run: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(2);
});
