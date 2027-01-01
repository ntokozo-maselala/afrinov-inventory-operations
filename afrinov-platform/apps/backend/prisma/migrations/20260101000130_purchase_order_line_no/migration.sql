-- Numbers each purchase order's lines, 1, 2, 3, … as entered, as RFQ lines are.
-- Without a number the database returned them in any order, and a line moved
-- once it was changed: the No. column of the printed order could differ from
-- the copy the supplier already had.
ALTER TABLE "purchase_order_lines" ADD COLUMN "line_no" INTEGER;

-- Orders already raised never kept the order of their lines. One awarded from
-- an RFQ takes the RFQ's; the rest keep the order they are stored in, which is
-- how they have been shown until now (ctid is where the row is stored).
--
-- An order line never pointed at its RFQ line, so they are paired by item and
-- quantity, neither of which changes once the order is raised. An RFQ may ask
-- for an item twice: lines alike in both are paired in turn, the first stored
-- with the first asked for.
WITH asked AS (
  SELECT r."purchase_order_id", rl."material_id", rl."quantity", rl."line_no",
    row_number() OVER (PARTITION BY rl."rfq_id", rl."material_id", rl."quantity" ORDER BY rl."line_no") AS nth
  FROM "rfqs" r JOIN "rfq_lines" rl ON rl."rfq_id" = r."id"
  WHERE r."purchase_order_id" IS NOT NULL
), ordered AS (
  SELECT l."id", l."purchase_order_id", l."material_id", l."ordered_qty", l.ctid AS stored,
    row_number() OVER (PARTITION BY l."purchase_order_id", l."material_id", l."ordered_qty" ORDER BY l.ctid) AS nth
  FROM "purchase_order_lines" l
), numbered AS (
  SELECT o."id", row_number() OVER (PARTITION BY o."purchase_order_id" ORDER BY a."line_no" NULLS LAST, o.stored) AS n
  FROM ordered o LEFT JOIN asked a ON a."purchase_order_id" = o."purchase_order_id"
    AND a."material_id" = o."material_id" AND a."quantity" = o."ordered_qty" AND a.nth = o.nth
)
UPDATE "purchase_order_lines" l SET "line_no" = numbered.n FROM numbered WHERE numbered."id" = l."id";

ALTER TABLE "purchase_order_lines" ALTER COLUMN "line_no" SET NOT NULL;

-- The unique index starts with the order, so it does the old index's work too.
CREATE UNIQUE INDEX "purchase_order_lines_purchase_order_id_line_no_key" ON "purchase_order_lines"("purchase_order_id", "line_no");
DROP INDEX "purchase_order_lines_purchase_order_id_idx";
