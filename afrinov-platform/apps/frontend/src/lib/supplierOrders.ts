// What a supplier's page adds up from their orders (F21-4): quantities are
// totalled per unit, never across units, so 200 discs and 25 kg of wire read
// "200 each · 25 kg", not 225. Summed exactly, in ten-thousandths, as the
// server keeps them (4 decimal places).
import { formatQuantityText } from './format';

export interface OrderLineQty {
  orderedQty: string;
  receivedQty: string;
  material: { unitOfMeasure?: string | null };
}

const SCALE = 10_000n;

/** "12.5" -> 125000n; anything that isn't a plain decimal counts as nought. */
function scaled(text: string): bigint {
  const m = /^(-?)(\d+)(?:\.(\d{1,4}))?\d*$/.exec(text.trim());
  if (!m) return 0n;
  const v = BigInt(m[2]!) * SCALE + BigInt((m[3] ?? '').padEnd(4, '0'));
  return m[1] ? -v : v;
}

function text(v: bigint): string {
  const neg = v < 0n, a = neg ? -v : v;
  const frac = (a % SCALE).toString().padStart(4, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${a / SCALE}${frac ? `.${frac}` : ''}`;
}

/** Each unit's total of the lines' ordered or received quantity, in the order the units first appear. */
export function totalsByUnit(lines: readonly OrderLineQty[], field: 'orderedQty' | 'receivedQty'): Array<{ unit: string; total: string }> {
  const sums = new Map<string, bigint>();
  for (const l of lines) {
    const unit = l.material.unitOfMeasure?.trim() || 'each';
    sums.set(unit, (sums.get(unit) ?? 0n) + scaled(l[field]));
  }
  return [...sums].map(([unit, v]) => ({ unit, total: text(v) }));
}

/** "700 each · 25 kg", or "0" when there are no lines. */
export function totalsText(lines: readonly OrderLineQty[], field: 'orderedQty' | 'receivedQty'): string {
  const t = totalsByUnit(lines, field);
  return t.length ? t.map((x) => `${formatQuantityText(x.total)} ${x.unit}`).join(' · ') : '0';
}
