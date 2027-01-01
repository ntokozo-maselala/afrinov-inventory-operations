-- Rollback of 20260101000129_rfq_quote_discount (ADR-098).
--
-- Drops the discounts on quoted prices. A quote that had one would then read at
-- its list price, so this refuses while any is recorded: record those quotes
-- again at their net price first. Orders already raised keep their own discounts.
--
-- Roll back (from apps/backend, with DATABASE_URL set as for a deploy):
--
--   npx prisma db execute --file prisma/rollbacks/20260101000129_rfq_quote_discount.sql
--
-- Safe to run twice. integration/rfqs.real-http.test.ts runs it inside a
-- transaction it then undoes.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'rfq_quote_prices' AND column_name = 'discount_percent') THEN
    IF EXISTS (SELECT 1 FROM "rfq_quote_prices" WHERE "discount_percent" <> 0) THEN
      RAISE EXCEPTION 'Some quotes have a discount. Record them again at their net price before rolling back.';
    END IF;
  END IF;
END $$;
ALTER TABLE "rfq_quote_prices" DROP COLUMN IF EXISTS "discount_percent";
