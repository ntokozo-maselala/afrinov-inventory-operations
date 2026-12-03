-- Rollback of 20260101000090_project_control_checks (ADR-060).
--
-- Puts back the checks as migration 89 wrote them and drops the
-- case-insensitive index on workshop activities' names. Nothing is lost: the
-- rows are untouched. Run it before the rollback of 89, newest first.
--
--   npx prisma db execute --file prisma/rollbacks/20260101000090_project_control_checks.sql
--
-- Safe to run twice. integration/project-control.real-http.test.ts runs it
-- inside a transaction it then undoes.
DROP INDEX IF EXISTS "work_activities_name_ci_key";

ALTER TABLE "timesheets" DROP CONSTRAINT IF EXISTS "timesheets_returned_check";
ALTER TABLE "timesheets"
  ADD CONSTRAINT "timesheets_returned_check" CHECK ("status" <> 'RETURNED' OR length(btrim("return_reason")) > 0);

ALTER TABLE "project_budgets" DROP CONSTRAINT IF EXISTS "project_budgets_superseded_check";
ALTER TABLE "project_budgets"
  ADD CONSTRAINT "project_budgets_superseded_check" CHECK (
    ("superseded_at" IS NULL AND "superseded_by_id" IS NULL AND "superseded_reason" IS NULL)
    OR ("superseded_at" IS NOT NULL AND "superseded_by_id" IS NOT NULL AND length(btrim("superseded_reason")) > 0));
