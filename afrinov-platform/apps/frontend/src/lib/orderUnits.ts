// What an order asks for, unit by unit (F11-3). Litres and pairs are never
// added together: 35 l of oil and 28 pairs of gloves read "35 l · 28 pair",
// not "63 units". Units keep the order of their first line.
import { formatNumber } from './format';

export interface UnitTotal { qty: number; unit: string }

interface LineLike { orderedQty: string | number; material?: { unitOfMeasure?: string | null } | null }

export function unitTotals(lines: readonly LineLike[]): UnitTotal[] {
  const out: UnitTotal[] = [];
  for (const l of lines) {
    const unit = l.material?.unitOfMeasure?.trim() || '—';
    const qty = Number(l.orderedQty);
    const found = out.find((t) => t.unit === unit);
    if (found) found.qty += qty;
    else out.push({ unit, qty });
  }
  // Sums of decimals keep at most the 4 places a measured quantity has.
  return out.map((t) => ({ ...t, qty: Math.round(t.qty * 1e4) / 1e4 }));
}

/** The same as words, for a sentence: "35 l · 28 pair". */
export function unitTotalsText(lines: readonly LineLike[]): string {
  return unitTotals(lines).map((t) => `${formatNumber(t.qty)} ${t.unit}`).join(' · ');
}
