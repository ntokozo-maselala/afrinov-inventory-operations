-- Rollback of 20260101000102_step_send_backs (ADR-073).
--
-- Drops the record of steps sent back to the Afrinov Workshop. The clearances
-- they took back stay taken back (column A is unsigned until signed again);
-- only the note of why, and whose clearance it was, goes. The evidence rule
-- itself is in the service, not the database. No stock data is touched.

DROP TRIGGER IF EXISTS "quality_step_send_backs_append_only" ON "quality_step_send_backs";
DROP FUNCTION IF EXISTS "quality_step_send_backs_append_only"();
DROP TABLE IF EXISTS "quality_step_send_backs";
