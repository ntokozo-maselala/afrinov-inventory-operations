-- Rollback of 20260101000109_week_days_setting (ADR-074).
--
-- A week shows all seven days again. Roll back the code that reads the setting
-- with it.

DELETE FROM "settings" WHERE "key" = 'projects.weekDays';
