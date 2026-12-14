-- One reason for a day that runs late, apart from its jobs' reasons, and the
-- time a job card not sent closes as a setting (ADR-074, C-3). It closed at
-- midnight at the end of the next working day in the code, so the setting
-- starts there and nothing changes until an Admin changes it. Nothing already
-- on a card changes.
--
-- Rolled back by prisma/rollbacks/20260101000106_late_reason_and_cut_off.sql.

-- AlterTable
ALTER TABLE "job_cards" ADD COLUMN "late_reason" TEXT;

INSERT INTO "settings" ("key", "value", "type", "category", "description", "is_editable", "updated_at") VALUES
  ('projects.jobCardCutOff', '"24:00"', 'string', 'projects',
   'When a job card not sent closes at zero hours: a time on the next working day, as HH:MM (24:00 is midnight at the end of it). Cards already out keep their deadline.', true, CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;
