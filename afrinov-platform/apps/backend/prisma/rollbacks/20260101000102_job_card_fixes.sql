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
