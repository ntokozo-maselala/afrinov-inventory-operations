-- A discount on each quoted price (ADR-098), off the supplier's list price, as
-- purchase order lines have. An award carries it to the order, so the saving
-- isn't lost in a net price typed by hand. Quotes recorded before have none.
-- AlterTable
ALTER TABLE "rfq_quote_prices" ADD COLUMN     "discount_percent" DECIMAL(7,4) NOT NULL DEFAULT 0;

-- The API checks the range too; outside it a quote's total would be negative or
-- inflated. Prisma can't express a CHECK.
ALTER TABLE "rfq_quote_prices" ADD CONSTRAINT "rfq_quote_prices_discount_percent_range" CHECK ("discount_percent" >= 0 AND "discount_percent" <= 100);
