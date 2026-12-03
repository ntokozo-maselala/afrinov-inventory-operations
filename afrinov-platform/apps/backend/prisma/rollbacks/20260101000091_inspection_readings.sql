-- Rollback of 20260101000091_inspection_readings (ADR-062).
--
-- Sends every inspection report waiting for review or approval (PENDING) back
-- to OPEN, its readings kept in its fields, and puts back the status check as
-- migration 90 left it. No stock data is touched.
--
-- Roll back (from apps/backend, with DATABASE_URL set as for a deploy):
--
--   npx prisma db execute --file prisma/rollbacks/20260101000091_inspection_readings.sql
--
-- Roll this back first, before 90, 88, 86, 85, 84, 83, 81, 80, 79 and 76.
-- Prisma still lists the migration as applied afterwards, so put it back with
-- its own script before running a version that has it:
--
--   npx prisma db execute --file prisma/migrations/20260101000091_inspection_readings/migration.sql
--
-- Safe to run twice. integration/inspection-readings.real-http.test.ts runs it
-- inside a transaction it then undoes.
-- The constraint triggers of migrations 86 and 90 are checked as the rows change, not at commit:
-- the table can't be altered with their checks still waiting.
SET CONSTRAINTS ALL IMMEDIATE;
UPDATE "quality_records" SET "status" = 'OPEN' WHERE "kind"::text = 'INSPECTION_REPORT' AND "status"::text = 'PENDING';
ALTER TABLE "quality_records" DROP CONSTRAINT IF EXISTS "quality_records_status_check";
ALTER TABLE "quality_records" ADD CONSTRAINT "quality_records_status_check" CHECK ("status" = 'WITHDRAWN'
  OR ("kind" = 'NCR' AND "status" IN ('OPEN', 'CORRECTED', 'CLOSED'))
  OR ("kind" = 'CONCESSION' AND "status" IN ('PENDING', 'APPROVED', 'REJECTED'))
  OR ("kind" = 'TECHNICAL_QUERY' AND "status" IN ('OPEN', 'ANSWERED', 'CLOSED'))
  OR ("kind" = 'COC' AND "status" = 'ISSUED')
  OR ("kind" = 'DOCUMENT' AND "status" = 'FILED')
  OR ("kind" = 'INSPECTION_REPORT' AND "status" IN ('OPEN', 'CLOSED'))
  OR ("kind" = 'INSPECTION_REQUEST' AND "status" IN ('OPEN', 'CLOSED')));
