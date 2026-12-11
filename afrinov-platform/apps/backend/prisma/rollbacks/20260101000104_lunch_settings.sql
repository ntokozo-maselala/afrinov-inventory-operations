-- Rollback of 20260101000104_lunch_settings (ADR-073).
--
-- Lunch goes back to 12:00 for an hour, fixed in the code that reads it, so
-- roll back the code with it.

DELETE FROM "settings" WHERE "key" IN ('projects.lunchFrom', 'projects.lunchMinutes');
