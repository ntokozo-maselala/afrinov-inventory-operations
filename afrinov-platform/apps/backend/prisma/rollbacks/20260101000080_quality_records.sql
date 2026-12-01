-- Rollback of 20260101000080_quality_records (ADR-051).
--
-- Drops the quality records, their history and their files. Plans stay. No
-- stock data is touched.
-- Needed only when rolling the application back to a version before quality
-- records; the older version never reads them, so leaving them is also safe.
-- Records and files added since are lost: download them first.
--
-- Roll back (from apps/backend, with DATABASE_URL set as for a deploy):
--
--   npx prisma db execute --file prisma/rollbacks/20260101000080_quality_records.sql
--
-- Roll back 87, 86, 85, 84, 82 and 81 first (82's default index uses the
-- document sections, and packs list records), and this before 76. Migration
-- 83 has no rollback of its own: it only adds INSPECTION_REPORT to
-- "QualityRecordKind", which this script drops with the type. When putting 80
-- back, run 83's script straight after it, as Prisma still lists 83 applied:
--
--   npx prisma db execute --file prisma/migrations/20260101000083_inspection_report_kind/migration.sql Prisma still lists the migration as
-- applied afterwards, so put it back with its own script before running a
-- version that has it:
--
--   npx prisma db execute --file prisma/migrations/20260101000080_quality_records/migration.sql
--
-- Safe to run twice. integration/quality-records.real-http.test.ts runs it
-- inside a transaction it then undoes.
DROP TABLE IF EXISTS "quality_files";
DROP TABLE IF EXISTS "quality_record_events";
DROP TABLE IF EXISTS "quality_records";
DROP TYPE IF EXISTS "QualityDocumentSection";
DROP TYPE IF EXISTS "QualityRecordStatus";
DROP TYPE IF EXISTS "QualityRecordKind";
