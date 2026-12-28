// The Reference column of a movement, in words a reader uses (F17-2): never the
// record's type name. Kept in step with reference() in the backend's
// modules/inventory/movements-export.ts, which writes the same words to Excel.
import type { MovementRow } from '../api/types';
import { formatDateTime } from './format';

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

type ReferenceRow = Pick<MovementRow, 'type' | 'referenceType' | 'receiptNumber' | 'deliveryRef' | 'returnOf'>;

/** What the Reference column says for a movement, or '' for nothing. */
export function referenceText(m: ReferenceRow): string {
  if (m.receiptNumber) return [m.receiptNumber, m.deliveryRef].filter(Boolean).join(' · ');
  if (m.returnOf) return `${m.type === 'RETURN' ? 'Return of the issue of' : 'Issue of'} ${formatDateTime(m.returnOf.postedAt)}`;
  if (!m.referenceType) return '';
  return REFERENCE_WORDS[m.referenceType] ?? '';
}
