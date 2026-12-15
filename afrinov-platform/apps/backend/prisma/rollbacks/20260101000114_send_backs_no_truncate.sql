-- Rollback of 20260101000114_send_backs_no_truncate.
--
-- Takes away the statement trigger that refuses a TRUNCATE of the step
-- send-backs; the row trigger of migration 112 stays. No stock data is touched.

DROP TRIGGER IF EXISTS "quality_step_send_backs_no_truncate" ON "quality_step_send_backs";
DROP FUNCTION IF EXISTS "quality_step_send_backs_no_truncate"();
