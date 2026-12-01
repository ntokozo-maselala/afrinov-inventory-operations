// Items counted in packs but kept in a measured unit (ADR-048): a 5 l tin of
// paint is kept in l with pack size 5 and label "tin". Stock and issues stay
// in the unit; these words show what that is in packs, beside it.
import { formatNumber } from './format';

/** "tin" → "tins", "box" → "boxes"; one is one. */
export function packPlural(label: string, count: number): string {
  if (count === 1) return label;
  return /(s|x|z|ch|sh)$/i.test(label) ? `${label}es` : `${label}s`;
}

/** The pack as a phrase: "a tin of 5 l". Null for an item with none. */
export function describePack(unit: string, packSize?: string | number | null, packLabel?: string | null): string | null {
  const size = Number(packSize);
  if (!packLabel || !(size > 0)) return null;
  return `a ${packLabel} of ${formatNumber(size)} ${unit}`;
}

/** How many packs a quantity makes: "1.5 tins" for 7.5 l in 5 l tins. Null for an item with none. */
export function inPacks(quantity: number, packSize?: string | number | null, packLabel?: string | null): string | null {
  const size = Number(packSize);
  if (!packLabel || !(size > 0) || !Number.isFinite(quantity)) return null;
  const packs = Math.round((quantity / size) * 100) / 100;
  return `${formatNumber(packs)} ${packPlural(packLabel, packs)}`;
}
