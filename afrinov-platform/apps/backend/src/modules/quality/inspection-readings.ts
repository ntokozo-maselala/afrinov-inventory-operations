// A Dimensional Inspection Report's readings, entered on screen (ADR-062).
//
// Each row's tolerance is read into limits where it can be (±2, +0.5/-0,
// 1036-1040, min 5, max 7): a reading is then IN or OUT by itself. A row whose
// limits can't be read, or whose reading isn't a number (e.g. "OK"), takes the
// Quality Engineer's PASS or FAIL instead. A part with any row OUT or FAIL is
// rejected, and an NCR is raised for it. The same rules are in the frontend
// (src/lib/inspection.ts), so the screen shows what the server will decide.

export type RowResult = 'IN' | 'OUT' | 'PASS' | 'FAIL';
export interface Limits { lower: number; upper: number }

/** A number as the floor writes it: 1038, 7.5, 7,5, -0.2. Null if it isn't one. */
export function numberOf(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const t = value.trim().replace(',', '.');
  return /^[-+]?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}

const N = String.raw`(\d+(?:[.,]\d+)?)`;

/** The limits a row's nominal and tolerance give, or null when they can't be read. */
export function limitsOf(nominal: unknown, tolerance: unknown): Limits | null {
  const nom = numberOf(nominal);
  const t = typeof tolerance === 'string' ? tolerance.trim().replace(/\s+/g, '').replace(/^\+\/-|^\+-|^-\+/, '±').replace(/–|—/g, '-').toLowerCase() : '';
  if (!t) return null;
  const n = (s: string) => Number(s.replace(',', '.'));
  let m: RegExpMatchArray | null;
  if ((m = t.match(new RegExp(`^±${N}$`))) && nom !== null) return { lower: nom - n(m[1]!), upper: nom + n(m[1]!) };
  if ((m = t.match(new RegExp(`^\\+${N}/-${N}$`))) && nom !== null) return { lower: nom - n(m[2]!), upper: nom + n(m[1]!) };
  if ((m = t.match(new RegExp(`^-${N}/\\+${N}$`))) && nom !== null) return { lower: nom - n(m[1]!), upper: nom + n(m[2]!) };
  if ((m = t.match(new RegExp(`^${N}(?:-|to)${N}$`)))) { const a = n(m[1]!); const b = n(m[2]!); return { lower: Math.min(a, b), upper: Math.max(a, b) }; }
  if ((m = t.match(new RegExp(`^(?:min|>=|≥)${N}$`)))) return { lower: n(m[1]!), upper: Number.POSITIVE_INFINITY };
  if ((m = t.match(new RegExp(`^(?:max|<=|≤)${N}$`)))) return { lower: Number.NEGATIVE_INFINITY, upper: n(m[1]!) };
  return null;
}

/** IN or OUT for a reading within readable limits; null when the Quality Engineer must judge it (PASS or FAIL). */
export function autoResult(row: { nominal?: unknown; tolerance?: unknown; measured?: unknown }): 'IN' | 'OUT' | null {
  const limits = limitsOf(row.nominal, row.tolerance);
  const value = numberOf(row.measured);
  if (!limits || value === null) return null;
  const eps = 1e-9;
  return value >= limits.lower - eps && value <= limits.upper + eps ? 'IN' : 'OUT';
}

/** A row's result: its own IN or OUT when it can be worked out, else the Quality Engineer's PASS or FAIL, else null. */
export function resultOf(row: { nominal?: unknown; tolerance?: unknown; measured?: unknown; judged?: unknown }): RowResult | null {
  if (row.measured === undefined || row.measured === null || String(row.measured).trim() === '') return null;
  return autoResult(row) ?? (row.judged === 'PASS' || row.judged === 'FAIL' ? row.judged : null);
}

export const failed = (r: RowResult | null) => r === 'OUT' || r === 'FAIL';

/** The signatures of an internal sheet, in order (ADR-062); an external sheet has the Quality Engineer's only. */
export type ReportSignature = 'CREATED' | 'REVIEWED' | 'APPROVED';
export const SIGNATURE_LABEL: Record<ReportSignature, string> = { CREATED: 'Created by', REVIEWED: 'Reviewed by', APPROVED: 'Approved by' };
export interface Signed { byId: string; by: string; at: string }
export type Signatures = Partial<Record<ReportSignature, Signed>>;
export const signaturesOf = (fields: unknown): Signatures => (((fields ?? {}) as Record<string, unknown>).signatures ?? {}) as Signatures;
