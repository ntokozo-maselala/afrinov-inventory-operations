-- Rollback of 20260101000102_job_card_fixes (ADR-073).
--
-- Drops leave and absences, and the lines of workshop activities on cards. The
-- hours of approved ones stay on their working days.

DROP TABLE IF EXISTS "absences";
DROP TYPE IF EXISTS "AbsenceKind";
DELETE FROM "job_card_lines" WHERE "step_id" IS NULL;
ALTER TABLE "job_card_lines" DROP CONSTRAINT IF EXISTS "job_card_lines_target_check";
ALTER TABLE "job_card_lines" DROP COLUMN IF EXISTS "activity_id", DROP COLUMN IF EXISTS "added", ALTER COLUMN "step_id" SET NOT NULL;
ALTER TABLE "job_cards" DROP COLUMN IF EXISTS "day_off";
UPDATE "settings" SET "description" = 'The day job cards start, as YYYY-MM-DD. From then on, every worker and contractor with a trade gets a job card each working morning, and their timesheet is filled in beside it. Leave blank to keep recording days on Timesheets.'
WHERE "key" = 'projects.jobCardsFrom';
