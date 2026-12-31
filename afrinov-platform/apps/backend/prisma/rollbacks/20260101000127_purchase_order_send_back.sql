-- Rollback of 20260101000127_purchase_order_send_back (ADR-095).
--
-- Drops who sent an order back, when and why. An order sent back stays a
-- draft, and its Activity (the audit log) keeps the reason. No stock data is
-- touched.
--
-- Roll back (from apps/backend, with DATABASE_URL set as for a deploy):
--
--   npx prisma db execute --file prisma/rollbacks/20260101000127_purchase_order_send_back.sql
--
-- Safe to run twice. integration/purchase-order-send-back.real-http.test.ts
-- runs it inside a transaction it then undoes.
ALTER TABLE "purchase_orders" DROP CONSTRAINT IF EXISTS "purchase_orders_returned_by_id_fkey";
ALTER TABLE "purchase_orders" DROP COLUMN IF EXISTS "return_reason";
ALTER TABLE "purchase_orders" DROP COLUMN IF EXISTS "returned_at";
ALTER TABLE "purchase_orders" DROP COLUMN IF EXISTS "returned_by_id";
