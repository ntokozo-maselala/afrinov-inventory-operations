-- Rollback of 20260101000121_time_stand_ins (ADR-090).
--
-- Time decisions no longer keep who stood in. Roll back the code that writes
-- and shows it with it.

ALTER TABLE "job_cards" DROP COLUMN IF EXISTS "decided_stand_in";
ALTER TABLE "timesheet_events" DROP COLUMN IF EXISTS "stand_in";
ALTER TABLE "timesheets" DROP COLUMN IF EXISTS "decided_stand_in";
