-- Rollback of 20260101000130_purchase_order_line_no.
--
-- Drops the line numbers, and puts the plain index back. Nothing else is lost,
-- but the order of each order's lines is: applying the migration again numbers
-- them from the RFQ, or as they are stored.
--
-- Roll back (from apps/backend, with DATABASE_URL set as for a deploy):
--
--   npx prisma db execute --file prisma/rollbacks/20260101000130_purchase_order_line_no.sql
--
-- Prisma still lists the migration as applied afterwards, and `migrate deploy`
-- skips it. Before deploying a version that uses line numbers again, apply it by
-- hand, or every read of an order fails:
--
--   npx prisma db execute --file prisma/migrations/20260101000130_purchase_order_line_no/migration.sql
--
-- Safe to run twice. integration/purchase-order-line-order.real-http.test.ts
-- runs it inside a transaction it then undoes.
CREATE INDEX IF NOT EXISTS "purchase_order_lines_purchase_order_id_idx" ON "purchase_order_lines"("purchase_order_id");
ALTER TABLE "purchase_order_lines" DROP COLUMN IF EXISTS "line_no";
