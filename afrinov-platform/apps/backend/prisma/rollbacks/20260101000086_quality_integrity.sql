-- Rollback of 20260101000086_quality_integrity (review of PR #226).
--
-- Drops the triggers that keep a record's step and a pack's plan and index on
-- their own project, and puts back the plan approval and signed index checks
-- of migrations 76 and 81, with their foreign keys setting the approver or
-- uploader to NULL again. No data changes. Roll this back first, before 85,
-- 84, 83, 81, 80, 79 and 76.
--
-- Roll back (from apps/backend, with DATABASE_URL set as for a deploy):
--
--   npx prisma db execute --file prisma/rollbacks/20260101000086_quality_integrity.sql
--
-- Prisma still lists the migration as applied afterwards, so put it back with
-- its own script before running a version that has it:
--
--   npx prisma db execute --file prisma/migrations/20260101000086_quality_integrity/migration.sql
--
-- Safe to run twice. integration/quality-records.real-http.test.ts runs it
-- inside a transaction it then undoes.
DROP TRIGGER IF EXISTS "quality_records_step_project" ON "quality_records";
DROP FUNCTION IF EXISTS "quality_record_step_project_check"();
DROP TRIGGER IF EXISTS "data_packs_project" ON "data_packs";
DROP FUNCTION IF EXISTS "data_pack_project_check"();
ALTER TABLE "quality_plans" DROP CONSTRAINT IF EXISTS "quality_plans_approval_check";
ALTER TABLE "quality_plans" ADD CONSTRAINT "quality_plans_approval_check" CHECK (
  ("status" = 'DRAFT' AND "approved_by_id" IS NULL AND "approved_at" IS NULL)
  OR ("status" <> 'DRAFT' AND "approved_at" IS NOT NULL));
ALTER TABLE "quality_plans" DROP CONSTRAINT IF EXISTS "quality_plans_approved_by_id_fkey";
ALTER TABLE "quality_plans" ADD CONSTRAINT "quality_plans_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "data_pack_indexes" DROP CONSTRAINT IF EXISTS "data_pack_indexes_signed_uploaded_by_id_fkey";
ALTER TABLE "data_pack_indexes" ADD CONSTRAINT "data_pack_indexes_signed_uploaded_by_id_fkey" FOREIGN KEY ("signed_uploaded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "data_pack_indexes" DROP CONSTRAINT IF EXISTS "data_pack_indexes_signed_check";
ALTER TABLE "data_pack_indexes" ADD CONSTRAINT "data_pack_indexes_signed_check" CHECK (
  ("status" = 'DRAFT' AND "signed_data" IS NULL AND "signed_uploaded_at" IS NULL)
  OR ("status" <> 'DRAFT' AND "signed_data" IS NOT NULL AND "signed_uploaded_at" IS NOT NULL AND "signed_file_name" IS NOT NULL
      AND "signed_size" > 0 AND "signed_size" <= 10485760 AND "signed_content_type" IN ('application/pdf', 'image/jpeg', 'image/png')));
