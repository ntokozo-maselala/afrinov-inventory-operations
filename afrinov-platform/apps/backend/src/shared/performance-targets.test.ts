import { describe, it, expect } from 'vitest';
import { PERFORMANCE_TARGETS, judge, percentile, type Sample } from './performance-targets.js';

const read = (label: string, ms: number, status = 200): Sample => ({ label, kind: 'read', ms, status });
const many = (n: number, make: (i: number) => Sample) => Array.from({ length: n }, (_, i) => make(i));

describe('performance targets (QA-08)', () => {
  it('are the ones the owner agreed', () => {
    expect(PERFORMANCE_TARGETS).toEqual({ users: 25, thinkMs: 2_000, seconds: 60, readP95Ms: 500, exportMaxMs: 10_000, writeP95Ms: 1_000 });
  });

  it('takes the nearest-rank percentile', () => {
    const values = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(percentile(values, 95)).toBe(95);
    expect(percentile(values, 50)).toBe(50);
    expect(percentile([7], 95)).toBe(7);
    // Unsorted input: the same values in reverse give the same answers.
    const reversed = [...values].reverse();
    expect(percentile(reversed, 95)).toBe(95);
    expect(percentile(reversed, 50)).toBe(50);
    expect(reversed[0]).toBe(100); // and the caller's array isn't sorted in place
    expect(percentile([], 95)).toBe(0);
  });

  it('passes reads whose p95 is within 500 ms, though a few are slower', () => {
    const v = judge(many(100, (i) => read('/materials', i < 94 ? 120 : 2_000)));
    expect(v.rows[0]).toMatchObject({ p95: 2_000, ok: false });
    const fine = judge(many(100, (i) => read('/materials', i < 95 ? 120 : 2_000)));
    expect(fine.rows[0]).toMatchObject({ p95: 120, max: 2_000, ok: true });
    expect(fine.ok).toBe(true);
  });

  it('fails a run on a single failed request, whatever the timings', () => {
    const v = judge([...many(99, () => read('/projects', 20)), read('/projects', 20, 500)]);
    expect(v.rows[0]).toMatchObject({ failed: 1, ok: false });
    expect(v.ok).toBe(false);
    // A throttled request (429) or no answer at all counts the same.
    expect(judge([read('/projects', 20, 429)]).ok).toBe(false);
    expect(judge([read('/projects', 20, 0)]).ok).toBe(false);
  });

  it('judges each page on its own, and all reads together', () => {
    const v = judge([...many(50, () => read('/materials', 50)), ...many(50, () => read('/reports/current-stock', 900))]);
    expect(v.rows.find((r) => r.label === '/materials')?.ok).toBe(true);
    expect(v.rows.find((r) => r.label === '/reports/current-stock')?.ok).toBe(false);
    expect(v.reads).toMatchObject({ label: 'All reads', n: 100, ok: false });
    expect(v.ok).toBe(false);
  });

  it('holds an export to its slowest answer, and writes to their p95', () => {
    const slowExport = judge([{ label: '/reports/inventory/export', kind: 'export', ms: 10_001, status: 200 }]);
    expect(slowExport.rows[0]).toMatchObject({ measured: 10_001, target: 10_000, ok: false });
    const writes = judge(many(20, (i) => ({ label: 'POST /inventory-adjustments', kind: 'write', ms: i === 19 ? 3_000 : 300, status: 201 })));
    expect(writes.rows[0]).toMatchObject({ measured: 300, target: 1_000, ok: true });
  });

  it('fails a stock write that only waits for approval (202), since nothing posted', () => {
    const waiting = judge(many(20, (i) => ({ label: 'POST /inventory-adjustments', kind: 'write', ms: 50, status: i === 0 ? 202 : 201 })));
    expect(waiting.rows[0]).toMatchObject({ failed: 1, ok: false });
    expect(waiting.ok).toBe(false);
  });

  it('judges a stress run with more samples than a function call takes arguments', () => {
    const v = judge(many(500_000, (i) => read('/materials', i === 0 ? 700 : 50)));
    expect(v.rows[0]).toMatchObject({ n: 500_000, max: 700, p95: 50, ok: true });
  });

  it('fails a run that measured nothing', () => {
    expect(judge([]).ok).toBe(false);
  });
});
