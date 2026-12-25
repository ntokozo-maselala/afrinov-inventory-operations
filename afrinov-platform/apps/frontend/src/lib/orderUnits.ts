// What an order asks for, unit by unit (F11-3). Litres and pairs are never
// added together: 35 l of oil and 28 pairs of gloves read "35 l · 28 pair",
// not "63 units". Units keep the order of their first line.
import { formatQuantityText } from './format';

/** A total kept as an exact decimal string, as the server sends quantities. */
export interface UnitTotal { qty: string; unit: string }

interface LineLike { orderedQty: string | number; material?: { unitOfMeasure?: string | null } | null }

// A quantity has at most 4 decimal places, so it is added exactly in ten-thousandths,
// never through floating point, which loses digits on a large figure.
const PLACES = 4n, SCALE = 10n ** PLACES;

function toUnits(value: string | number): bigint {
  const text = String(value).trim();
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!m) return BigInt(Math.round(Number(value) * Number(SCALE)) || 0);
  const whole = BigInt(m[2]!) * SCALE + BigInt((m[3] ?? '').slice(0, Number(PLACES)).padEnd(Number(PLACES), '0'));
  return m[1] ? -whole : whole;
}

function fromUnits(n: bigint): string {
  const sign = n < 0n ? '-' : '';
  const abs = n < 0n ? -n : n;
  const frac = (abs % SCALE).toString().padStart(Number(PLACES), '0').replace(/0+$/, '');
  return `${sign}${abs / SCALE}${frac ? `.${frac}` : ''}`;
}

export function unitTotals(lines: readonly LineLike[]): UnitTotal[] {
  const sums = new Map<string, bigint>();
  for (const l of lines) {
    const unit = l.material?.unitOfMeasure?.trim() || '—';
    sums.set(unit, (sums.get(unit) ?? 0n) + toUnits(l.orderedQty));
  }
  return [...sums].map(([unit, n]) => ({ unit, qty: fromUnits(n) }));
}

/** The same as words, for a sentence: "35 l · 28 pair". */
export function unitTotalsText(lines: readonly LineLike[]): string {
  return unitTotals(lines).map((t) => `${formatQuantityText(t.qty)} ${t.unit}`).join(' · ');
}
