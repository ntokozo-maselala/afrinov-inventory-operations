// The performance targets (QA-08), agreed by the owner on 19 December 2026,
// and how a run is judged against them. `npm run check:performance` measures;
// this decides. The targets are written out for people in
// docs/engineering/QUALITY_GATES.md ("Performance targets"); change both
// together.

export const PERFORMANCE_TARGETS = {
  /** People using the system at once. */
  users: 25,
  /** How often each opens a page, on average: a person reads before clicking again. */
  thinkMs: 2_000,
  /** How long the load runs. */
  seconds: 60,
  /** Every page read, and all reads together: 95 in 100 answered within this. */
  readP95Ms: 500,
  /** Every export (a spreadsheet or PDF to download), each answered within this. */
  exportMaxMs: 10_000,
  /** Stock writes during the load: 95 in 100 within this, and none refused. */
  writeP95Ms: 1_000,
} as const;

export type SampleKind = 'read' | 'export' | 'write';

/** One timed request. Status 0 is a request that got no answer. */
export interface Sample { label: string; kind: SampleKind; ms: number; status: number }

export interface Row {
  label: string;
  kind: SampleKind;
  n: number;
  p50: number;
  p95: number;
  max: number;
  /** No answer, or an answer of 400 or above; for a stock write, anything but 201 (posted). */
  failed: number;
  /** The figure the target applies to: p95 for reads and writes, the slowest for exports. */
  measured: number;
  target: number;
  ok: boolean;
}

export interface Verdict { rows: Row[]; reads: Row | null; ok: boolean }

/** Nearest-rank percentile: the smallest value at or above p per cent of them. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)]!;
}

// A stock write counts only if it posted: a 202 means it is waiting for approval
// (a write-off threshold), which measures no balance lock and no ledger line.
const failedOf = (s: Sample) => s.status === 0 || s.status >= 400 || (s.kind === 'write' && s.status !== 201);

function rowOf(label: string, kind: SampleKind, samples: Sample[]): Row {
  const ms = samples.map((s) => s.ms);
  const p95 = percentile(ms, 95);
  // Not Math.max(...ms): a stress run can hold more samples than a call takes arguments.
  const max = ms.reduce((a, b) => (b > a ? b : a), 0);
  const failed = samples.filter(failedOf).length;
  const measured = kind === 'export' ? max : p95;
  const target = kind === 'read' ? PERFORMANCE_TARGETS.readP95Ms : kind === 'export' ? PERFORMANCE_TARGETS.exportMaxMs : PERFORMANCE_TARGETS.writeP95Ms;
  return { label, kind, n: samples.length, p50: percentile(ms, 50), p95, max, failed, measured, target, ok: failed === 0 && measured <= target };
}

/**
 * Judges a run: each page, export and write against its target, and all reads
 * together against the read target. Any request that failed fails the run,
 * and so does a run that measured nothing.
 */
export function judge(samples: readonly Sample[]): Verdict {
  const groups = new Map<string, Sample[]>();
  for (const s of samples) {
    const key = `${s.kind} ${s.label}`;
    const group = groups.get(key);
    if (group) group.push(s);
    else groups.set(key, [s]);
  }
  const rows = [...groups.values()].map((g) => rowOf(g[0]!.label, g[0]!.kind, g));
  const readSamples = samples.filter((s) => s.kind === 'read');
  const reads = readSamples.length ? rowOf('All reads', 'read', readSamples) : null;
  const ok = rows.length > 0 && rows.every((r) => r.ok) && (reads?.ok ?? true);
  return { rows, reads, ok };
}
