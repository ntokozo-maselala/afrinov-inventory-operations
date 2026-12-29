-- Rollback of 20260101000120_flow_tests (ADR-089).
--
-- Deletes the flow tests (with their files and history), takes them out of the
-- default index, and puts back the checks as migration 97 left them. The NCRs
-- a failed flow test raised stay, as NCRs of their own. No stock data is
-- touched. Print the tests and their certificates first.
--
-- The FLOW_TEST value of "QualityRecordKind" (migration 119) stays, as
-- Postgres can't remove an enum value.
--
-- Roll back (from apps/backend, with DATABASE_URL set as for a deploy):
--
--   npx prisma db execute --file prisma/rollbacks/20260101000120_flow_tests.sql
--
-- Roll this back first, before 118. Prisma still lists the migration as applied
-- afterwards, so put it back with its own script before running a version that
-- has it:
--
--   npx prisma db execute --file prisma/migrations/20260101000120_flow_tests/migration.sql
--
-- Safe to run twice. integration/flow-tests.real-http.test.ts runs it inside a
-- transaction it then undoes.
DELETE FROM "quality_records" WHERE "kind"::text = 'FLOW_TEST';
UPDATE "data_pack_index_template_items" SET "default_kinds" = array_remove("default_kinds", 'FLOW_TEST');
ALTER TABLE "quality_records" DROP CONSTRAINT IF EXISTS "quality_records_inspection_request_check";
ALTER TABLE "quality_records" ADD CONSTRAINT "quality_records_inspection_request_check" CHECK ("inspection_request_id" IS NULL OR "kind" IN ('INSPECTION_REPORT', 'CYLINDER_TEST'));
ALTER TABLE "quality_records" DROP CONSTRAINT IF EXISTS "quality_records_status_check";
ALTER TABLE "quality_records" ADD CONSTRAINT "quality_records_status_check" CHECK ("status" = 'WITHDRAWN'
  OR ("kind" = 'NCR' AND "status" IN ('OPEN', 'CORRECTED', 'CLOSED'))
  OR ("kind" = 'CONCESSION' AND "status" IN ('PENDING', 'APPROVED', 'REJECTED'))
  OR ("kind" = 'TECHNICAL_QUERY' AND "status" IN ('OPEN', 'ANSWERED', 'CLOSED'))
  OR ("kind" = 'COC' AND "status" = 'ISSUED')
  OR ("kind" = 'DOCUMENT' AND "status" = 'FILED')
  OR ("kind" = 'INSPECTION_REPORT' AND "status" IN ('OPEN', 'PENDING', 'CLOSED'))
  OR ("kind" = 'INSPECTION_REQUEST' AND "status" IN ('OPEN', 'CLOSED'))
  OR ("kind" = 'CYLINDER_TEST' AND "status" IN ('OPEN', 'PENDING', 'CLOSED')));
