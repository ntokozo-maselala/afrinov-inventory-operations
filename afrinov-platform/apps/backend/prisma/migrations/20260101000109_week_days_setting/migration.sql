-- The days a week shows on Job cards (ADR-074, C-6): all seven, as now, or
-- Monday to Friday only. It only hides columns; every total still counts all
-- seven days, so nothing already recorded changes.
--
-- Rolled back by prisma/rollbacks/20260101000109_week_days_setting.sql.

INSERT INTO "settings" ("key", "value", "type", "category", "description", "is_editable", "enum_options", "updated_at") VALUES
  ('projects.weekDays', '"all"', 'enum', 'projects',
   'The days a week shows on Job cards: all seven, or Monday to Friday only. Hours on a hidden day still count in the totals.', true, '["all", "working"]', CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;
