-- A signer sends an order back to its buyer or the store with a reason (ADR-095).
-- What the order shows until it is submitted again; the audit log keeps every one.
-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "return_reason" TEXT,
ADD COLUMN     "returned_at" TIMESTAMP(3),
ADD COLUMN     "returned_by_id" TEXT;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_returned_by_id_fkey" FOREIGN KEY ("returned_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Sent back is a time and a reason together, and the reason says something.
-- (Who did it may go: their account can be deleted.)
ALTER TABLE "purchase_orders"
  ADD CONSTRAINT "purchase_orders_returned_check" CHECK (
    ("returned_at" IS NULL AND "return_reason" IS NULL)
    OR ("returned_at" IS NOT NULL AND "return_reason" IS NOT NULL AND "return_reason" ~ '[^[:space:]]'));

-- Settings shows the row's description, and the seed never rewrites a row.
UPDATE "settings"
SET "description" = 'Allow cancelling purchase orders once submitted, before delivery. A draft can always be cancelled, unless it was approved before and then sent back.'
WHERE "key" = 'purchaseOrders.allowCancellation';
