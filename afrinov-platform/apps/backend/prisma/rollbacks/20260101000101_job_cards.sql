-- Rollback of 20260101000101_job_cards (ADR-073).
--
-- Drops the job cards, the clock times and the links between steps. The working
-- days posted from approved cards stay on Timesheets, with their hours and
-- cost. The HR enum value added by migration 100 stays: Postgres can't remove one.

DROP TABLE IF EXISTS "job_card_lines";
DROP TABLE IF EXISTS "job_cards";
DROP TABLE IF EXISTS "clock_times";
DROP TABLE IF EXISTS "project_step_links";
DROP TYPE IF EXISTS "JobCardOutcome";
DROP TYPE IF EXISTS "JobCardStatus";
ALTER TABLE "project_step_crew" DROP COLUMN IF EXISTS "hours_per_day", DROP COLUMN IF EXISTS "left_minutes";
ALTER TABLE "project_steps" DROP COLUMN IF EXISTS "phase", DROP COLUMN IF EXISTS "order_id";
DELETE FROM "role_permissions" WHERE "permission_id" IN (SELECT "id" FROM "permissions" WHERE "code" = 'load:clock_times')
  OR "role_id" IN (SELECT "id" FROM "roles" WHERE "name"::text = 'HR');
DELETE FROM "permissions" WHERE "code" = 'load:clock_times';
DELETE FROM "user_roles" WHERE "role_id" IN (SELECT "id" FROM "roles" WHERE "name"::text = 'HR');
DELETE FROM "roles" WHERE "name"::text = 'HR';
DELETE FROM "settings" WHERE "key" = 'projects.jobCardsFrom';
