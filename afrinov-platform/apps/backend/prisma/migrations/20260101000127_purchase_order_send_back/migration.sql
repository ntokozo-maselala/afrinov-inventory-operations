-- A signer sends an order back to its buyer or the store with a reason (ADR-095).
-- What the order shows until it is submitted again; the audit log keeps every one.
-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "return_reason" TEXT,
ADD COLUMN     "returned_at" TIMESTAMP(3),
ADD COLUMN     "returned_by_id" TEXT;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_returned_by_id_fkey" FOREIGN KEY ("returned_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
