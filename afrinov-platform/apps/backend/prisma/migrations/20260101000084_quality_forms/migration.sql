-- Forms printed from the system and signed on paper (ADR-054): the signed copy
-- of a Certificate of Conformance or a Dimensional Inspection Report is a file
-- of its record marked as such; an inspection report is OPEN until it is
-- closed with its disposition; and the default index files inspection reports
-- under Inspection Reports.

-- AlterTable
ALTER TABLE "quality_files" ADD COLUMN "signed_copy" BOOLEAN NOT NULL DEFAULT false;

-- Each kind moves through its own statuses; an inspection report is OPEN, then CLOSED.
ALTER TABLE "quality_records" DROP CONSTRAINT "quality_records_status_check";
ALTER TABLE "quality_records" ADD CONSTRAINT "quality_records_status_check" CHECK ("status" = 'WITHDRAWN'
  OR ("kind" = 'NCR' AND "status" IN ('OPEN', 'CORRECTED', 'CLOSED'))
  OR ("kind" = 'CONCESSION' AND "status" IN ('PENDING', 'APPROVED', 'REJECTED'))
  OR ("kind" = 'TECHNICAL_QUERY' AND "status" IN ('OPEN', 'ANSWERED', 'CLOSED'))
  OR ("kind" = 'COC' AND "status" = 'ISSUED')
  OR ("kind" = 'DOCUMENT' AND "status" = 'FILED')
  OR ("kind" = 'INSPECTION_REPORT' AND "status" IN ('OPEN', 'CLOSED')));

-- The default index's Inspection Reports item takes the reports prepared in the system too.
UPDATE "data_pack_index_template_items"
SET "default_kinds" = array_append("default_kinds", 'INSPECTION_REPORT'), "updated_at" = CURRENT_TIMESTAMP
WHERE "default_section" = 'INSPECTION' AND NOT ('INSPECTION_REPORT' = ANY ("default_kinds"));
