-- A discount on each quoted price (ADR-098), off the supplier's list price, as
-- purchase order lines have. An award carries it to the order, so the saving
-- isn't lost in a net price typed by hand. Quotes recorded before have none.
-- AlterTable
ALTER TABLE "rfq_quote_prices" ADD COLUMN     "discount_percent" DECIMAL(7,4) NOT NULL DEFAULT 0;
