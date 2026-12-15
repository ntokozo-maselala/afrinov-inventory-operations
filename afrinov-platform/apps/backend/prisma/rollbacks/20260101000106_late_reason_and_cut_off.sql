-- Rollback of 20260101000106_late_reason_and_cut_off (ADR-074).
--
-- Cards close at midnight again, fixed in the code that reads it, so roll back
-- the code with it. Late reasons given since are lost from the cards; a day
-- already approved keeps its own in its note.

ALTER TABLE "job_cards" DROP COLUMN IF EXISTS "late_reason";

DELETE FROM "settings" WHERE "key" = 'projects.jobCardCutOff';
