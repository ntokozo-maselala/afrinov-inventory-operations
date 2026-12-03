-- Rollback of 20260101000091_inspection_requests (ADR-062).
--
-- Deletes the Requests for Inspection (with their files and history); the
-- inspection reports prepared from them stay, no longer naming a request.
-- Puts back the record status check as migration 84 left it. No stock data is
-- touched. Print the requests first.
--
-- The INSPECTION_REQUEST value of "QualityRecordKind" (migration 90) stays, as
-- Postgres can't remove an enum value.
--
-- Roll back (from apps/backend, with DATABASE_URL set as for a deploy):
--
--   npx prisma db execute --file prisma/rollbacks/20260101000091_inspection_requests.sql
--
-- Roll this back first, before 89, 87, 86, 85, 84, 82, 81, 80 and 77. Prisma
-- still lists the migration as applied afterwards, so put it back with its own
-- script before running a version that has it:
--
--   npx prisma db execute --file prisma/migrations/20260101000091_inspection_requests/migration.sql
--
-- Safe to run twice. integration/inspection-requests.real-http.test.ts runs it
-- inside a transaction it then undoes.
DROP TRIGGER IF EXISTS "quality_records_inspection_request" ON "quality_records";
DROP FUNCTION IF EXISTS "quality_record_inspection_request_check"();
ALTER TABLE "quality_records" DROP COLUMN IF EXISTS "inspection_request_id";
DELETE FROM "quality_records" WHERE "kind"::text = 'INSPECTION_REQUEST';
ALTER TABLE "quality_records" DROP CONSTRAINT IF EXISTS "quality_records_status_check";
ALTER TABLE "quality_records" ADD CONSTRAINT "quality_records_status_check" CHECK ("status" = 'WITHDRAWN'
  OR ("kind" = 'NCR' AND "status" IN ('OPEN', 'CORRECTED', 'CLOSED'))
  OR ("kind" = 'CONCESSION' AND "status" IN ('PENDING', 'APPROVED', 'REJECTED'))
  OR ("kind" = 'TECHNICAL_QUERY' AND "status" IN ('OPEN', 'ANSWERED', 'CLOSED'))
  OR ("kind" = 'COC' AND "status" = 'ISSUED')
  OR ("kind" = 'DOCUMENT' AND "status" = 'FILED')
  OR ("kind" = 'INSPECTION_REPORT' AND "status" IN ('OPEN', 'CLOSED')));
