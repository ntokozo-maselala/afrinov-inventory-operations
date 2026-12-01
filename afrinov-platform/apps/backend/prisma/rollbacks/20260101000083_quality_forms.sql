-- Rollback of 20260101000083_quality_forms (ADR-053).
--
-- Deletes the Dimensional Inspection Reports prepared in the system (with their
-- files and history) and the signed-copy mark on files: a signed copy stays a
-- file of its record. Puts back the record status check and the default
-- index as before. No stock data is touched. Download the reports first.
--
-- The INSPECTION_REPORT value of "QualityRecordKind" (migration 82) stays, as
-- Postgres can't remove an enum value.
--
-- Roll back (from apps/backend, with DATABASE_URL set as for a deploy):
--
--   npx prisma db execute --file prisma/rollbacks/20260101000083_quality_forms.sql
--
-- Roll back 86, 85 and 84 first, and this before 81, 80, 79 and 76. Prisma still lists the
-- migration as applied afterwards, so put it back with its own script before
-- running a version that has it:
--
--   npx prisma db execute --file prisma/migrations/20260101000083_quality_forms/migration.sql
--
-- Safe to run twice. integration/quality-forms.real-http.test.ts runs it
-- inside a transaction it then undoes.
DELETE FROM "quality_records" WHERE "kind"::text = 'INSPECTION_REPORT';
ALTER TABLE "quality_records" DROP CONSTRAINT IF EXISTS "quality_records_status_check";
ALTER TABLE "quality_records" ADD CONSTRAINT "quality_records_status_check" CHECK ("status" = 'WITHDRAWN'
  OR ("kind" = 'NCR' AND "status" IN ('OPEN', 'CORRECTED', 'CLOSED'))
  OR ("kind" = 'CONCESSION' AND "status" IN ('PENDING', 'APPROVED', 'REJECTED'))
  OR ("kind" = 'TECHNICAL_QUERY' AND "status" IN ('OPEN', 'ANSWERED', 'CLOSED'))
  OR ("kind" = 'COC' AND "status" = 'ISSUED')
  OR ("kind" = 'DOCUMENT' AND "status" = 'FILED'));
UPDATE "data_pack_index_template_items" SET "default_kinds" = array_remove("default_kinds", 'INSPECTION_REPORT');
ALTER TABLE "quality_files" DROP COLUMN IF EXISTS "signed_copy";
