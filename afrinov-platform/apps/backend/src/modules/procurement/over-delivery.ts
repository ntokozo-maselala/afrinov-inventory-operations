// Over-delivery (system audit A8, ADR-040). A supplier sends 105 of 100: up
// to purchaseOrders.overDeliveryPercent of the ordered quantity may be received
// over what was ordered, each such line with a reason, and the order line then
// shows the extra. At 0% (the default) nothing over the order is received.
import { Prisma } from '@prisma/client';
import { SettingsService } from '../settings/settings.service.js';

export const OVER_DELIVERY_PERCENT = 'purchaseOrders.overDeliveryPercent';

/** The allowance as set now, as a fraction of the ordered quantity (5% -> 0.05). */
export async function overDeliveryShare(tx?: Prisma.TransactionClient): Promise<Prisma.Decimal> {
  const pct = Number(await SettingsService.getValue<number>(OVER_DELIVERY_PERCENT, tx)) || 0;
  return new Prisma.Decimal(Math.min(Math.max(pct, 0), 100)).div(100);
}

/**
 * The most an order line may receive in all: what was ordered, plus the
 * allowance, to 4 places. A counted item's allowance is whole units only
 * (F06-1): 10% of 4 bearings is no extra bearing, not 0.4 of one. What was
 * ordered stays as it is, so an order raised in part-units before the
 * whole-unit rule can still be finished.
 */
export function mostReceivable(orderedQty: Prisma.Decimal, share: Prisma.Decimal, kind: 'COUNTED' | 'MEASURED' = 'MEASURED'): Prisma.Decimal {
  const extra = orderedQty.times(share).toDecimalPlaces(4, Prisma.Decimal.ROUND_DOWN);
  return orderedQty.plus(kind === 'COUNTED' ? extra.toDecimalPlaces(0, Prisma.Decimal.ROUND_DOWN) : extra);
}
