-- Numbers each purchase order's lines, 1, 2, 3, … as entered, as RFQ lines are.
-- Without a number the database returned them in any order, and a line moved
-- once it was changed: the No. column of the printed order could differ from
-- the copy the supplier already had.
ALTER TABLE "purchase_order_lines" ADD COLUMN "line_no" INTEGER;

-- Orders already raised never kept the order of their lines. One awarded from
-- an RFQ takes the RFQ's; the rest keep the order they are stored in, which is
-- how they have been shown until now (ctid is where the row is stored).
WITH numbered AS (
  SELECT l."id", row_number() OVER (
    PARTITION BY l."purchase_order_id"
    ORDER BY (
      SELECT min(rl."line_no") FROM "rfqs" r JOIN "rfq_lines" rl ON rl."rfq_id" = r."id"
      WHERE r."purchase_order_id" = l."purchase_order_id" AND rl."material_id" = l."material_id"
    ) NULLS LAST, l.ctid
  ) AS n
  FROM "purchase_order_lines" l
)
UPDATE "purchase_order_lines" l SET "line_no" = numbered.n FROM numbered WHERE numbered."id" = l."id";

ALTER TABLE "purchase_order_lines" ALTER COLUMN "line_no" SET NOT NULL;

-- The unique index starts with the order, so it does the old index's work too.
CREATE UNIQUE INDEX "purchase_order_lines_purchase_order_id_line_no_key" ON "purchase_order_lines"("purchase_order_id", "line_no");
DROP INDEX "purchase_order_lines_purchase_order_id_idx";
