// What a supplier's page adds up from their orders (F21-4): quantities are
// totalled per unit, never across units, so 200 discs and 25 kg of wire read
// "200 each · 25 kg", not 225. The sum is orderUnits' own, exact in
// ten-thousandths, so every order display adds up the same way.
import { unitTotals, unitTotalsText, type LineQty } from './orderUnits';

export interface OrderLineQty {
  orderedQty: string;
  receivedQty: string;
  material: { unitOfMeasure?: string | null };
}

/** Each unit's total of the lines' ordered or received quantity, in the order the units first appear. */
export function totalsByUnit(lines: readonly OrderLineQty[], field: LineQty): Array<{ unit: string; total: string }> {
  return unitTotals(lines, field).map((t) => ({ unit: t.unit, total: t.qty }));
}

/** "700 each · 25 kg", or "0" when there are no lines. */
export function totalsText(lines: readonly OrderLineQty[], field: LineQty): string {
  return lines.length ? unitTotalsText(lines, field) : '0';
}
