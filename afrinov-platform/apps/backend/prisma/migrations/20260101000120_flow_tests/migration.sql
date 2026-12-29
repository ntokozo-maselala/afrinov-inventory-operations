-- ADR-089: a flow test runs as the pressure test does (ADR-084): prepared by
-- the Quality Engineer from a request for inspection that ticks Flow test, one
-- sheet per item; OPEN while its handwritten sheets are entered, PENDING once
-- every item has passed, and CLOSED when its certificate is issued. Its sheets,
-- attempts and certificate are kept in its fields.
--
-- A request may now have a dimensional report, a pressure test and a flow test,
-- one of each kind at a time (the index of migration 97 holds that already).
-- The default data pack index files flow tests under its test reports item.

-- A report prepared from a request is an inspection report, a pressure test or a flow test.
ALTER TABLE "quality_records" DROP CONSTRAINT "quality_records_inspection_request_check";
ALTER TABLE "quality_records" ADD CONSTRAINT "quality_records_inspection_request_check" CHECK ("inspection_request_id" IS NULL OR "kind" IN ('INSPECTION_REPORT', 'CYLINDER_TEST', 'FLOW_TEST'));

-- Each kind moves through its own statuses; a flow test as a pressure test does.
ALTER TABLE "quality_records" DROP CONSTRAINT "quality_records_status_check";
ALTER TABLE "quality_records" ADD CONSTRAINT "quality_records_status_check" CHECK ("status" = 'WITHDRAWN'
  OR ("kind" = 'NCR' AND "status" IN ('OPEN', 'CORRECTED', 'CLOSED'))
  OR ("kind" = 'CONCESSION' AND "status" IN ('PENDING', 'APPROVED', 'REJECTED'))
  OR ("kind" = 'TECHNICAL_QUERY' AND "status" IN ('OPEN', 'ANSWERED', 'CLOSED'))
  OR ("kind" = 'COC' AND "status" = 'ISSUED')
  OR ("kind" = 'DOCUMENT' AND "status" = 'FILED')
  OR ("kind" = 'INSPECTION_REPORT' AND "status" IN ('OPEN', 'PENDING', 'CLOSED'))
  OR ("kind" = 'INSPECTION_REQUEST' AND "status" IN ('OPEN', 'CLOSED'))
  OR ("kind" IN ('CYLINDER_TEST', 'FLOW_TEST') AND "status" IN ('OPEN', 'PENDING', 'CLOSED')));

-- The default index's test reports item takes flow tests too.
UPDATE "data_pack_index_template_items"
SET "default_kinds" = array_append("default_kinds", 'FLOW_TEST'), "updated_at" = CURRENT_TIMESTAMP
WHERE "default_section" = 'TEST' AND NOT ('FLOW_TEST' = ANY ("default_kinds"));
