-- Rollback of 20260101000089_project_control (ADR-060).
--
-- Drops Project Control: budgets, crews, timesheets and their entries and
-- events, the workshop activities, the at-risk flag on schedules and the trade
-- on recipients; takes its five permissions off every role and deletes its
-- settings. No stock data is touched, and nothing an older version reads is
-- changed. Needed only when rolling the application back to a version before
-- Project Control; the older version never reads these tables, so leaving
-- them in place is also safe.
--
-- What is lost: every budget accepted, every crew, every timesheet recorded
-- or approved, and each worker's trade. Export the project reports and the
-- timesheets first.
--
-- The TIMEKEEPER value of "RoleName" (migration 88) stays, as Postgres can't
-- remove an enum value; the role row stays too, with no permissions, so users
-- holding it keep signing in and see nothing of Project Control.
--
-- Roll back (from apps/backend, with DATABASE_URL set as for a deploy):
--
--   npx prisma db execute --file prisma/rollbacks/20260101000089_project_control.sql
--
-- Prisma still lists the migration as applied afterwards, so put it back with
-- its own script before running a version that has it:
--
--   npx prisma db execute --file prisma/migrations/20260101000089_project_control/migration.sql
--
-- Safe to run twice. integration/project-control.real-http.test.ts runs it
-- inside a transaction it then undoes.
DELETE FROM "role_permissions"
WHERE "permission_id" IN (SELECT "id" FROM "permissions" WHERE "code" IN ('view:project_budget', 'accept:project_budget', 'record:time', 'approve:time', 'view:time'));
-- The timekeeper's view of reports was granted here too; the permission itself is older and stays.
DELETE FROM "role_permissions"
WHERE "role_id" IN (SELECT "id" FROM "roles" WHERE "name"::text = 'TIMEKEEPER')
  AND "permission_id" IN (SELECT "id" FROM "permissions" WHERE "code" = 'view:reports');
DELETE FROM "permissions" WHERE "code" IN ('view:project_budget', 'accept:project_budget', 'record:time', 'approve:time', 'view:time');

DELETE FROM "settings" WHERE "key" IN (
  'projects.hoursPerDay', 'projects.ordinaryDayStart', 'projects.overtimeFrom', 'projects.overtimeUntil',
  'projects.weekdayOvertimeRate', 'projects.saturdayRate', 'projects.sundayRate', 'projects.publicHolidayRate',
  'projects.publicHolidays', 'projects.dailyOvertimeLimit', 'projects.weeklyOvertimeLimit');

DROP TABLE IF EXISTS "timesheet_events";
DROP TABLE IF EXISTS "time_entries";
DROP TABLE IF EXISTS "timesheets";
DROP TABLE IF EXISTS "work_activities";
DROP TABLE IF EXISTS "project_step_crew";
DROP TABLE IF EXISTS "project_budget_labour";
DROP TABLE IF EXISTS "project_budgets";
DROP TYPE IF EXISTS "TimesheetEventKind";
DROP TYPE IF EXISTS "TimesheetStatus";

ALTER TABLE "recipients" DROP CONSTRAINT IF EXISTS "recipients_labour_rate_id_fkey";
ALTER TABLE "recipients" DROP COLUMN IF EXISTS "labour_rate_id";
ALTER TABLE "project_schedules" DROP CONSTRAINT IF EXISTS "project_schedules_at_risk_check";
ALTER TABLE "project_schedules" DROP CONSTRAINT IF EXISTS "project_schedules_at_risk_by_id_fkey";
ALTER TABLE "project_schedules" DROP COLUMN IF EXISTS "at_risk_reason";
ALTER TABLE "project_schedules" DROP COLUMN IF EXISTS "at_risk_at";
ALTER TABLE "project_schedules" DROP COLUMN IF EXISTS "at_risk_by_id";
