-- Rollback of 20260101000116_plan_signed_by_hand.
--
-- Drops the hand-signed scans and the plan's signing method: every plan is then
-- signed in the system again (ADR-061), and a plan that was cleared by its scan
-- alone shows its clearances still to sign. No stock data is touched.

DROP TABLE IF EXISTS "quality_plan_hand_copies";
ALTER TABLE "quality_plans" DROP COLUMN IF EXISTS "signing";
DROP TYPE IF EXISTS "QualityPlanSigning";
