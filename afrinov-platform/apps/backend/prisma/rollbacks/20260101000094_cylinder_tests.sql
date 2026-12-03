-- Rollback of 20260101000094_cylinder_tests (ADR-064).
--
-- Deletes the hydraulic cylinder tests (with their files and history), takes
-- them out of the default index, and puts back the checks and the one report
-- per request as migration 92 left them. A request with both a dimensional
-- report and a cylinder test keeps its dimensional report. No stock data is
-- touched. Print the tests first.
--
-- The CYLINDER_TEST value of "QualityRecordKind" (migration 93) stays, as
-- Postgres can't remove an enum value.
--
-- Roll back (from apps/backend, with DATABASE_URL set as for a deploy):
--
--   npx prisma db execute --file prisma/rollbacks/20260101000094_cylinder_tests.sql
--
-- Roll this back first, before 92, 91, 89, 87, 86, 85, 84, 82, 81, 80 and 77.
-- Prisma still lists the migration as applied afterwards, so put it back with
-- its own script before running a version that has it:
--
--   npx prisma db execute --file prisma/migrations/20260101000094_cylinder_tests/migration.sql
--
-- Safe to run twice. integration/cylinder-tests.real-http.test.ts runs it
-- inside a transaction it then undoes.
DELETE FROM "quality_records" WHERE "kind"::text = 'CYLINDER_TEST';
UPDATE "data_pack_index_template_items" SET "default_kinds" = array_remove("default_kinds", 'CYLINDER_TEST');
ALTER TABLE "quality_records" DROP CONSTRAINT IF EXISTS "quality_records_inspection_request_check";
ALTER TABLE "quality_records" ADD CONSTRAINT "quality_records_inspection_request_check" CHECK ("inspection_request_id" IS NULL OR "kind" = 'INSPECTION_REPORT');
DROP INDEX IF EXISTS "quality_records_one_report_per_request_key";
CREATE UNIQUE INDEX "quality_records_one_report_per_request_key" ON "quality_records"("inspection_request_id") WHERE "status" <> 'WITHDRAWN';
ALTER TABLE "quality_records" DROP CONSTRAINT IF EXISTS "quality_records_status_check";
ALTER TABLE "quality_records" ADD CONSTRAINT "quality_records_status_check" CHECK ("status" = 'WITHDRAWN'
  OR ("kind" = 'NCR' AND "status" IN ('OPEN', 'CORRECTED', 'CLOSED'))
  OR ("kind" = 'CONCESSION' AND "status" IN ('PENDING', 'APPROVED', 'REJECTED'))
  OR ("kind" = 'TECHNICAL_QUERY' AND "status" IN ('OPEN', 'ANSWERED', 'CLOSED'))
  OR ("kind" = 'COC' AND "status" = 'ISSUED')
  OR ("kind" = 'DOCUMENT' AND "status" = 'FILED')
  OR ("kind" = 'INSPECTION_REPORT' AND "status" IN ('OPEN', 'PENDING', 'CLOSED'))
  OR ("kind" = 'INSPECTION_REQUEST' AND "status" IN ('OPEN', 'CLOSED')));
