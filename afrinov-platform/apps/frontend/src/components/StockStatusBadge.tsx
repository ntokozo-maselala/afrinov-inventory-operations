import { Badge } from './Badge';
import { percentText, STATUS_LABEL, STATUS_TONE, type StockStatus } from '../lib/stockStatus';

/**
 * URGENT / WARNING / OK / Not set, as the stock workbook's URGENCY column, with the percentage when known.
 * `onLoan` (a tool's, with its unit) is named, as the percentage counts it with what is on hand (F13-10).
 */
export function StockStatusBadge({ status, percent, onLoan }: { status: StockStatus | null | undefined; percent?: number | null; onLoan?: string | null }) {
  if (!status) return null;
  const title = status === 'NOT_SET'
    ? 'No Required Stock is set for this item'
    : percent !== null && percent !== undefined
      ? onLoan ? `${percentText(percent)} of Required Stock, counting ${onLoan} on loan` : `${percentText(percent)} of Required Stock on hand`
      : undefined;
  return <Badge tone={STATUS_TONE[status]} dot title={title}>{STATUS_LABEL[status]}</Badge>;
}
