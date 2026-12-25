import { formatQuantityText } from '../lib/format';
import { unitTotals } from '../lib/orderUnits';

type Lines = Parameters<typeof unitTotals>[0];

/**
 * An order's quantities, one figure per unit (F11-3). The figures are in the
 * number font and each unit in the ordinary one, so "40 l" never reads "40 1" (F11-4).
 */
export function UnitTotals({ lines }: { lines: Lines }) {
  const totals = unitTotals(lines);
  if (totals.length === 0) return <span className="text-surface-300">—</span>;
  return (
    <span className="inline-flex flex-wrap justify-end gap-x-2">
      {totals.map((t) => (
        <span key={t.unit} className="whitespace-nowrap">
          <span className="font-mono">{formatQuantityText(t.qty)}</span> <span className="font-sans text-meta">{t.unit}</span>
        </span>
      ))}
    </span>
  );
}
