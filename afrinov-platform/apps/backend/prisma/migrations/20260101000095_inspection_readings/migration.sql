-- ADR-064: a Dimensional Inspection Report is measured and signed on screen.
-- The Quality Engineer enters each reading; submitted, an internal report is
-- PENDING until a Quality Engineer reviews it and the Workshop Manager
-- approves it, which CLOSES it; an external report closes on submission. The
-- readings, results and signatures are kept in its fields, so only the status
-- check changes.
ALTER TABLE "quality_records" DROP CONSTRAINT IF EXISTS "quality_records_status_check";
ALTER TABLE "quality_records" ADD CONSTRAINT "quality_records_status_check" CHECK ("status" = 'WITHDRAWN'
  OR ("kind" = 'NCR' AND "status" IN ('OPEN', 'CORRECTED', 'CLOSED'))
  OR ("kind" = 'CONCESSION' AND "status" IN ('PENDING', 'APPROVED', 'REJECTED'))
  OR ("kind" = 'TECHNICAL_QUERY' AND "status" IN ('OPEN', 'ANSWERED', 'CLOSED'))
  OR ("kind" = 'COC' AND "status" = 'ISSUED')
  OR ("kind" = 'DOCUMENT' AND "status" = 'FILED')
  OR ("kind" = 'INSPECTION_REPORT' AND "status" IN ('OPEN', 'PENDING', 'CLOSED'))
  OR ("kind" = 'INSPECTION_REQUEST' AND "status" IN ('OPEN', 'CLOSED')));
