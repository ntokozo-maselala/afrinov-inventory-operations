-- ADR-065: the Hydraulic Cylinder Test Report Sheet. The Quality Engineer
-- prepares it from a request for inspection that asks for a pressure test,
-- one sheet per cylinder (the request's items), enters the stroke and static
-- pressure tests and the final checks, and signs it as verified; it is then
-- PENDING until the Workshop supervisor's release, signed on paper, is
-- uploaded, which CLOSES it. Its sheets, results and signatures are kept in its
-- fields.
--
-- A request may now have one report of each kind it asks for: the
-- dimensional inspection report and the cylinder test. The default data pack
-- index files cylinder tests under its test reports item.

-- A report prepared from a request is an inspection report or a cylinder test.
ALTER TABLE "quality_records" DROP CONSTRAINT "quality_records_inspection_request_check";
ALTER TABLE "quality_records" ADD CONSTRAINT "quality_records_inspection_request_check" CHECK ("inspection_request_id" IS NULL OR "kind" IN ('INSPECTION_REPORT', 'CYLINDER_TEST'));

-- One report of each kind at a time per request.
DROP INDEX "quality_records_one_report_per_request_key";
CREATE UNIQUE INDEX "quality_records_one_report_per_request_key" ON "quality_records"("inspection_request_id", "kind") WHERE "status" <> 'WITHDRAWN';

-- Each kind moves through its own statuses; a cylinder test is OPEN, PENDING once submitted, then CLOSED.
ALTER TABLE "quality_records" DROP CONSTRAINT "quality_records_status_check";
ALTER TABLE "quality_records" ADD CONSTRAINT "quality_records_status_check" CHECK ("status" = 'WITHDRAWN'
  OR ("kind" = 'NCR' AND "status" IN ('OPEN', 'CORRECTED', 'CLOSED'))
  OR ("kind" = 'CONCESSION' AND "status" IN ('PENDING', 'APPROVED', 'REJECTED'))
  OR ("kind" = 'TECHNICAL_QUERY' AND "status" IN ('OPEN', 'ANSWERED', 'CLOSED'))
  OR ("kind" = 'COC' AND "status" = 'ISSUED')
  OR ("kind" = 'DOCUMENT' AND "status" = 'FILED')
  OR ("kind" = 'INSPECTION_REPORT' AND "status" IN ('OPEN', 'PENDING', 'CLOSED'))
  OR ("kind" = 'INSPECTION_REQUEST' AND "status" IN ('OPEN', 'CLOSED'))
  OR ("kind" = 'CYLINDER_TEST' AND "status" IN ('OPEN', 'PENDING', 'CLOSED')));

-- The default index's test reports item takes cylinder tests too.
UPDATE "data_pack_index_template_items"
SET "default_kinds" = array_append("default_kinds", 'CYLINDER_TEST'), "updated_at" = CURRENT_TIMESTAMP
WHERE "default_section" = 'TEST' AND NOT ('CYLINDER_TEST' = ANY ("default_kinds"));
