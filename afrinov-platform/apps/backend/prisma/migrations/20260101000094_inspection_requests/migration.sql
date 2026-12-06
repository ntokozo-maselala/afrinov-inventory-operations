-- ADR-063: the Request for Inspection (FORM-AFRI-QAS-008). The Workshop
-- Manager asks Quality to inspect a step of the plan in force; the Quality
-- Engineer prepares the Dimensional Inspection Report from the request, its
-- parts being the request's items; the request is OPEN until that report is
-- closed, then CLOSED. The step's Quality and client clearances wait for it.
--
-- A report names the request it was prepared from; one report at a time per
-- request (a withdrawn one doesn't count); the request is of the report's own
-- project, checked at commit as migration 87 checks a record's step.
--
-- Each function is written on one line, so a semicolon ends a line only where a
-- statement ends and the rollback tests can split this script into statements.

-- AlterTable
ALTER TABLE "quality_records" ADD COLUMN "inspection_request_id" TEXT;

-- AddForeignKey
ALTER TABLE "quality_records" ADD CONSTRAINT "quality_records_inspection_request_id_fkey" FOREIGN KEY ("inspection_request_id") REFERENCES "quality_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateIndex
CREATE INDEX "quality_records_inspection_request_id_idx" ON "quality_records"("inspection_request_id");

-- Only an inspection report is prepared from a request.
ALTER TABLE "quality_records" ADD CONSTRAINT "quality_records_inspection_request_check" CHECK ("inspection_request_id" IS NULL OR "kind" = 'INSPECTION_REPORT');

-- One report at a time per request.
CREATE UNIQUE INDEX "quality_records_one_report_per_request_key" ON "quality_records"("inspection_request_id") WHERE "status" <> 'WITHDRAWN';

-- Each kind moves through its own statuses; a request is OPEN, then CLOSED.
ALTER TABLE "quality_records" DROP CONSTRAINT "quality_records_status_check";
ALTER TABLE "quality_records" ADD CONSTRAINT "quality_records_status_check" CHECK ("status" = 'WITHDRAWN'
  OR ("kind" = 'NCR' AND "status" IN ('OPEN', 'CORRECTED', 'CLOSED'))
  OR ("kind" = 'CONCESSION' AND "status" IN ('PENDING', 'APPROVED', 'REJECTED'))
  OR ("kind" = 'TECHNICAL_QUERY' AND "status" IN ('OPEN', 'ANSWERED', 'CLOSED'))
  OR ("kind" = 'COC' AND "status" = 'ISSUED')
  OR ("kind" = 'DOCUMENT' AND "status" = 'FILED')
  OR ("kind" = 'INSPECTION_REPORT' AND "status" IN ('OPEN', 'CLOSED'))
  OR ("kind" = 'INSPECTION_REQUEST' AND "status" IN ('OPEN', 'CLOSED')));

-- A report's request is a request of the report's own project (read again at commit: the rows as they stand then).
CREATE OR REPLACE FUNCTION "quality_record_inspection_request_check"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF EXISTS (SELECT 1 FROM "quality_records" r JOIN "quality_records" q ON q."id" = r."inspection_request_id" WHERE r."id" = NEW."id" AND (q."project_number" <> r."project_number" OR q."kind" <> 'INSPECTION_REQUEST')) THEN RAISE EXCEPTION 'quality record % is prepared from a record that is not a request for inspection of its project', NEW."id" USING ERRCODE = '23514'; END IF; RETURN NULL; END $$;

CREATE CONSTRAINT TRIGGER "quality_records_inspection_request"
  AFTER INSERT OR UPDATE ON "quality_records"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "quality_record_inspection_request_check"();
