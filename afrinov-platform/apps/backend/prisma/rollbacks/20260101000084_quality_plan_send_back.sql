-- Rollback of 20260101000084_quality_plan_send_back (ADR-054).
--
-- Drops the send-back note kept on quality plans; the audit log keeps every
-- send-back. Who may approve is decided in the code, not the database, so
-- running the older version puts the Quality Engineer back as approver.
-- No stock data is touched.
--
-- Roll back (from apps/backend, with DATABASE_URL set as for a deploy):
--
--   npx prisma db execute --file prisma/rollbacks/20260101000084_quality_plan_send_back.sql
--
-- Roll back 86 and 85 first, then this: 86, 85, 84, 83, 81, 80, 79, 76. Prisma still lists the
-- migration as applied afterwards, so put it back with its own script before
-- running a version that has it:
--
--   npx prisma db execute --file prisma/migrations/20260101000084_quality_plan_send_back/migration.sql

ALTER TABLE "quality_plans" DROP CONSTRAINT IF EXISTS "quality_plans_sent_back_check";
ALTER TABLE "quality_plans" DROP CONSTRAINT IF EXISTS "quality_plans_sent_back_by_id_fkey";
ALTER TABLE "quality_plans" DROP COLUMN IF EXISTS "sent_back_at";
ALTER TABLE "quality_plans" DROP COLUMN IF EXISTS "sent_back_by_id";
ALTER TABLE "quality_plans" DROP COLUMN IF EXISTS "sent_back_note";
