-- Rollback of 20260101000118_hand_copies_append_only.
--
-- Takes away the triggers that keep the hand-signed scans of a plan only added, and
-- puts the plan link back as migration 116 made it (a plan with a scan can't be
-- deleted). The scans themselves are kept. No stock data is touched.
--
-- Roll back (from apps/backend, with DATABASE_URL set as for a deploy):
--
--   npx prisma db execute --file prisma/rollbacks/20260101000118_hand_copies_append_only.sql
--
-- Safe to run twice. integration/quality-plans.real-http.test.ts runs it
-- inside a transaction it then undoes.

DROP TRIGGER IF EXISTS "quality_plan_hand_copies_no_truncate" ON "quality_plan_hand_copies";
DROP FUNCTION IF EXISTS "quality_plan_hand_copies_no_truncate"();
DROP TRIGGER IF EXISTS "quality_plan_hand_copies_append_only" ON "quality_plan_hand_copies";
DROP FUNCTION IF EXISTS "quality_plan_hand_copies_append_only"();
ALTER TABLE "quality_plan_hand_copies" DROP CONSTRAINT IF EXISTS "quality_plan_hand_copies_plan_id_fkey";
ALTER TABLE "quality_plan_hand_copies" ADD CONSTRAINT "quality_plan_hand_copies_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "quality_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
