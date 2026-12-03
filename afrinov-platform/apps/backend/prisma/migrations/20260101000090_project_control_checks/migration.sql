-- Project Control (ADR-060): tighter checks after review of PR #234.
--
-- A CHECK passes when its expression is NULL, so a superseded budget or a
-- sent-back day with no reason at all slipped past `length(btrim(...)) > 0`.
-- Each now requires the reason outright. A workshop activity's name is unique
-- whatever its case, held by the database as well as the service, so two
-- people adding "Cleaning" and "cleaning" at once can't both succeed.
-- Rollback: prisma/rollbacks/20260101000090_project_control_checks.sql.

ALTER TABLE "project_budgets"
  DROP CONSTRAINT "project_budgets_superseded_check",
  ADD CONSTRAINT "project_budgets_superseded_check" CHECK (
    ("superseded_at" IS NULL AND "superseded_by_id" IS NULL AND "superseded_reason" IS NULL)
    OR ("superseded_at" IS NOT NULL AND "superseded_by_id" IS NOT NULL
        AND "superseded_reason" IS NOT NULL AND length(btrim("superseded_reason")) > 0));

ALTER TABLE "timesheets"
  DROP CONSTRAINT "timesheets_returned_check",
  ADD CONSTRAINT "timesheets_returned_check" CHECK (
    "status" <> 'RETURNED' OR ("return_reason" IS NOT NULL AND length(btrim("return_reason")) > 0));

CREATE UNIQUE INDEX "work_activities_name_ci_key" ON "work_activities" (lower(btrim("name")));
