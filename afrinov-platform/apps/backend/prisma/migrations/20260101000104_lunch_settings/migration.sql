-- Lunch is a setting (ADR-073, amended 2026-12-09): when it starts and how long
-- it is, taken off clocked time for job cards and hours for pay. It was 12:00
-- for an hour in the code, so the rows start there and nothing changes until
-- an Admin changes them. A day approved before keeps the lunch it was judged by.
--
-- Rolled back by prisma/rollbacks/20260101000104_lunch_settings.sql.

INSERT INTO "settings" ("key", "value", "type", "category", "description", "is_editable", "updated_at") VALUES
  ('projects.lunchFrom', '"12:00"', 'string', 'projects',
   'When lunch starts on a working day, as HH:MM. Lunch is taken off clocked time, only as far as someone was at work through it.', true, CURRENT_TIMESTAMP),
  ('projects.lunchMinutes', '60', 'number', 'projects',
   'How long lunch is, in minutes, from Lunch starts. 0 takes none off. A day already approved keeps the lunch it was approved with.', true, CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;
