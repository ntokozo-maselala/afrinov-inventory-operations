-- Rollback of 20260101000098_sign_off_remarks (ADR-066).
--
-- Drops the remarks given with clearances; the clearances themselves stay. No
-- stock data is touched. Print the plans first to keep the remarks on paper.

ALTER TABLE "quality_plan_sign_offs" DROP CONSTRAINT IF EXISTS "quality_plan_sign_offs_remark_check";
ALTER TABLE "quality_plan_sign_offs" DROP COLUMN IF EXISTS "remark";
