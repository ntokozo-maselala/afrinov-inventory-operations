// The Reference column of a movement, in words a reader uses (F17-2): never the
// record's type name. Word for word as reference() in the backend's
// modules/inventory/movements-export.ts, which writes the same column to Excel:
// a change to one is made to the other.
import type { MovementRow } from '../api/types';
import { formatSaDateTime } from './format';

/** Each kind of record a movement belongs to, in words; blank where another column already says it. */
export const REFERENCE_WORDS: Record<string, string> = {
  StockCount: 'Stock count',
  ToolLoan: 'Tool loan',
  ToolRepair: 'Tool repair',
  OpeningBalance: 'Opening balance',
  MoveToStores: 'Moved to Stores',
  PurchaseOrder: 'Order receipt',
  GoodsReceipt: 'Goods receipt',
  Return: 'Return',
  // The Project column already names it; an item's status change is its own row.
  Project: '',
  MaterialStatusChange: '',
};

/** A kind of record not in the list, in words all the same: SupplierReturn reads "Supplier return", so nothing is hidden. */
export const referenceWords = (type: string): string =>
  REFERENCE_WORDS[type] ?? type.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/(?<= )[A-Z]/g, (c) => c.toLowerCase());

type ReferenceRow = Pick<MovementRow, 'type' | 'referenceType' | 'receiptNumber' | 'supplierName' | 'deliveryRef' | 'returnOf'>;

/** What the Reference column says for a movement, or '' for nothing. */
export function referenceText(m: ReferenceRow): string {
  if (m.receiptNumber) return [m.receiptNumber, m.supplierName, m.deliveryRef].filter(Boolean).join(' · ');
  if (m.returnOf) return `${m.type === 'RETURN' ? 'Return' : 'Mark'} on the issue of ${formatSaDateTime(new Date(m.returnOf.postedAt))} from ${m.returnOf.locationName}`;
  return m.referenceType ? referenceWords(m.referenceType) : '';
}
