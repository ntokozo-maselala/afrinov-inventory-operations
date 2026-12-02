-- Project Control (ADR-060): a project's budget from the Sales RFQ the client
-- took, crews with planned hours on schedule steps, each worker's day recorded
-- and approved with its overtime, and the at-risk flag. Only adds: no existing
-- row changes.
--
-- Rolled back by prisma/rollbacks/20260101000089_project_control.sql.

-- CreateEnum
CREATE TYPE "TimesheetStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'RETURNED', 'APPROVED');

-- CreateEnum
CREATE TYPE "TimesheetEventKind" AS ENUM ('RECORDED', 'CHANGED', 'SUBMITTED', 'RETURNED', 'APPROVED', 'REOPENED');

-- AlterEnum

-- AlterTable
ALTER TABLE "project_schedules" ADD COLUMN     "at_risk_at" TIMESTAMP(3),
ADD COLUMN     "at_risk_by_id" TEXT,
ADD COLUMN     "at_risk_reason" TEXT;

-- AlterTable
ALTER TABLE "recipients" ADD COLUMN     "labour_rate_id" TEXT;

-- CreateTable
CREATE TABLE "project_budgets" (
    "id" TEXT NOT NULL,
    "project_number" TEXT NOT NULL,
    "sales_rfq_id" TEXT NOT NULL,
    "client_order_ref" TEXT,
    "labour_cost" DECIMAL(18,2) NOT NULL,
    "material_cost" DECIMAL(18,2) NOT NULL,
    "other_cost" DECIMAL(18,2) NOT NULL,
    "delivery_cost" DECIMAL(18,2) NOT NULL,
    "revenue_ex_vat" DECIMAL(18,2) NOT NULL,
    "accepted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "accepted_by_id" TEXT NOT NULL,
    "superseded_at" TIMESTAMP(3),
    "superseded_by_id" TEXT,
    "superseded_reason" TEXT,

    CONSTRAINT "project_budgets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_budget_labour" (
    "id" TEXT NOT NULL,
    "budget_id" TEXT NOT NULL,
    "labour_rate_id" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "hours" DECIMAL(10,2) NOT NULL,
    "cost" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "project_budget_labour_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_step_crew" (
    "id" TEXT NOT NULL,
    "step_id" TEXT NOT NULL,
    "recipient_id" TEXT NOT NULL,
    "planned_hours" DECIMAL(7,2) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "project_step_crew_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_activities" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "work_activities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "timesheets" (
    "id" TEXT NOT NULL,
    "recipient_id" TEXT NOT NULL,
    "work_date" DATE NOT NULL,
    "status" "TimesheetStatus" NOT NULL DEFAULT 'DRAFT',
    "clock_in" TIMESTAMP(3) NOT NULL,
    "clock_out" TIMESTAMP(3),
    "note" TEXT,
    "recorded_by_id" TEXT NOT NULL,
    "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "submitted_by_id" TEXT,
    "submitted_at" TIMESTAMP(3),
    "decided_by_id" TEXT,
    "decided_at" TIMESTAMP(3),
    "return_reason" TEXT,
    "rules" JSONB,

    CONSTRAINT "timesheets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "time_entries" (
    "id" TEXT NOT NULL,
    "timesheet_id" TEXT NOT NULL,
    "starts_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3) NOT NULL,
    "minutes" INTEGER NOT NULL,
    "step_id" TEXT,
    "activity_id" TEXT,
    "note" TEXT,
    "ordinary_minutes" INTEGER NOT NULL,
    "weekday_overtime_minutes" INTEGER NOT NULL,
    "saturday_minutes" INTEGER NOT NULL,
    "sunday_minutes" INTEGER NOT NULL,
    "holiday_minutes" INTEGER NOT NULL,
    "labour_rate_id" TEXT NOT NULL,
    "hourly_rate" DECIMAL(18,2) NOT NULL,
    "cost" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "time_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "timesheet_events" (
    "id" TEXT NOT NULL,
    "timesheet_id" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "kind" "TimesheetEventKind" NOT NULL,
    "actor_id" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "from_status" "TimesheetStatus",
    "to_status" "TimesheetStatus" NOT NULL,
    "reason" TEXT,
    "snapshot" JSONB NOT NULL,

    CONSTRAINT "timesheet_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "project_budgets_sales_rfq_id_key" ON "project_budgets"("sales_rfq_id");

-- CreateIndex
CREATE INDEX "project_budgets_project_number_idx" ON "project_budgets"("project_number");

-- CreateIndex
CREATE UNIQUE INDEX "project_budget_labour_budget_id_labour_rate_id_key" ON "project_budget_labour"("budget_id", "labour_rate_id");

-- CreateIndex
CREATE INDEX "project_step_crew_recipient_id_idx" ON "project_step_crew"("recipient_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_step_crew_step_id_recipient_id_key" ON "project_step_crew"("step_id", "recipient_id");

-- CreateIndex
CREATE UNIQUE INDEX "work_activities_name_key" ON "work_activities"("name");

-- CreateIndex
CREATE INDEX "timesheets_work_date_idx" ON "timesheets"("work_date");

-- CreateIndex
CREATE INDEX "timesheets_status_idx" ON "timesheets"("status");

-- CreateIndex
CREATE UNIQUE INDEX "timesheets_recipient_id_work_date_key" ON "timesheets"("recipient_id", "work_date");

-- CreateIndex
CREATE INDEX "time_entries_timesheet_id_idx" ON "time_entries"("timesheet_id");

-- CreateIndex
CREATE INDEX "time_entries_step_id_starts_at_idx" ON "time_entries"("step_id", "starts_at");

-- CreateIndex
CREATE INDEX "time_entries_activity_id_idx" ON "time_entries"("activity_id");

-- CreateIndex
CREATE INDEX "timesheet_events_actor_id_idx" ON "timesheet_events"("actor_id");

-- CreateIndex
CREATE UNIQUE INDEX "timesheet_events_timesheet_id_seq_key" ON "timesheet_events"("timesheet_id", "seq");

-- AddForeignKey
ALTER TABLE "project_schedules" ADD CONSTRAINT "project_schedules_at_risk_by_id_fkey" FOREIGN KEY ("at_risk_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_budgets" ADD CONSTRAINT "project_budgets_project_number_fkey" FOREIGN KEY ("project_number") REFERENCES "projects"("project_number") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "project_budgets" ADD CONSTRAINT "project_budgets_sales_rfq_id_fkey" FOREIGN KEY ("sales_rfq_id") REFERENCES "sales_rfqs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_budgets" ADD CONSTRAINT "project_budgets_accepted_by_id_fkey" FOREIGN KEY ("accepted_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_budgets" ADD CONSTRAINT "project_budgets_superseded_by_id_fkey" FOREIGN KEY ("superseded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_budget_labour" ADD CONSTRAINT "project_budget_labour_budget_id_fkey" FOREIGN KEY ("budget_id") REFERENCES "project_budgets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_budget_labour" ADD CONSTRAINT "project_budget_labour_labour_rate_id_fkey" FOREIGN KEY ("labour_rate_id") REFERENCES "labour_rates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_step_crew" ADD CONSTRAINT "project_step_crew_step_id_fkey" FOREIGN KEY ("step_id") REFERENCES "project_steps"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_step_crew" ADD CONSTRAINT "project_step_crew_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "recipients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timesheets" ADD CONSTRAINT "timesheets_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "recipients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timesheets" ADD CONSTRAINT "timesheets_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timesheets" ADD CONSTRAINT "timesheets_submitted_by_id_fkey" FOREIGN KEY ("submitted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timesheets" ADD CONSTRAINT "timesheets_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_timesheet_id_fkey" FOREIGN KEY ("timesheet_id") REFERENCES "timesheets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_step_id_fkey" FOREIGN KEY ("step_id") REFERENCES "project_steps"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_activity_id_fkey" FOREIGN KEY ("activity_id") REFERENCES "work_activities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_labour_rate_id_fkey" FOREIGN KEY ("labour_rate_id") REFERENCES "labour_rates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timesheet_events" ADD CONSTRAINT "timesheet_events_timesheet_id_fkey" FOREIGN KEY ("timesheet_id") REFERENCES "timesheets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timesheet_events" ADD CONSTRAINT "timesheet_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recipients" ADD CONSTRAINT "recipients_labour_rate_id_fkey" FOREIGN KEY ("labour_rate_id") REFERENCES "labour_rates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ── What the database holds besides Prisma's schema ───────────────────────

-- One current budget per project; a superseded one stays, with why.
CREATE UNIQUE INDEX "project_budgets_one_current_key" ON "project_budgets"("project_number") WHERE "superseded_at" IS NULL;
ALTER TABLE "project_budgets"
  ADD CONSTRAINT "project_budgets_amounts_check" CHECK (
    "labour_cost" >= 0 AND "material_cost" >= 0 AND "other_cost" >= 0 AND "delivery_cost" >= 0 AND "revenue_ex_vat" >= 0),
  ADD CONSTRAINT "project_budgets_superseded_check" CHECK (
    ("superseded_at" IS NULL AND "superseded_by_id" IS NULL AND "superseded_reason" IS NULL)
    OR ("superseded_at" IS NOT NULL AND "superseded_by_id" IS NOT NULL AND length(btrim("superseded_reason")) > 0));
ALTER TABLE "project_budget_labour"
  ADD CONSTRAINT "project_budget_labour_amounts_check" CHECK ("hours" >= 0 AND "cost" >= 0);

ALTER TABLE "project_step_crew"
  ADD CONSTRAINT "project_step_crew_hours_check" CHECK ("planned_hours" > 0);

ALTER TABLE "project_schedules"
  ADD CONSTRAINT "project_schedules_at_risk_check" CHECK (
    ("at_risk_reason" IS NULL AND "at_risk_at" IS NULL AND "at_risk_by_id" IS NULL)
    OR ("at_risk_reason" IS NOT NULL AND length(btrim("at_risk_reason")) > 0 AND "at_risk_at" IS NOT NULL));

-- A shift lasts under a day, and a day sent on has its clock-out.
ALTER TABLE "timesheets"
  ADD CONSTRAINT "timesheets_clock_check" CHECK (
    "clock_out" IS NULL OR ("clock_out" > "clock_in" AND "clock_out" <= "clock_in" + interval '24 hours')),
  ADD CONSTRAINT "timesheets_submitted_check" CHECK ("status" IN ('DRAFT', 'RETURNED') OR "clock_out" IS NOT NULL),
  ADD CONSTRAINT "timesheets_returned_check" CHECK ("status" <> 'RETURNED' OR length(btrim("return_reason")) > 0);

-- An entry is on a step or an activity, never both; its minutes are its times
-- in whole minutes, and its categories add up to them.
ALTER TABLE "time_entries"
  ADD CONSTRAINT "time_entries_target_check" CHECK (("step_id" IS NULL) <> ("activity_id" IS NULL)),
  ADD CONSTRAINT "time_entries_times_check" CHECK (
    "ends_at" > "starts_at" AND "ends_at" <= "starts_at" + interval '24 hours'
    AND "minutes" * 60 = extract(epoch FROM ("ends_at" - "starts_at"))),
  ADD CONSTRAINT "time_entries_split_check" CHECK (
    "ordinary_minutes" >= 0 AND "weekday_overtime_minutes" >= 0 AND "saturday_minutes" >= 0
    AND "sunday_minutes" >= 0 AND "holiday_minutes" >= 0
    AND "ordinary_minutes" + "weekday_overtime_minutes" + "saturday_minutes" + "sunday_minutes" + "holiday_minutes" = "minutes"),
  ADD CONSTRAINT "time_entries_money_check" CHECK ("hourly_rate" >= 0 AND "cost" >= 0);

ALTER TABLE "timesheet_events"
  ADD CONSTRAINT "timesheet_events_seq_check" CHECK ("seq" >= 1);

-- ── The workshop's own activities, kept by the Workshop Manager ───────────
INSERT INTO "work_activities" ("id", "name", "updated_at") VALUES
  (gen_random_uuid()::text, 'Workshop general', CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Maintenance', CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Cleaning and housekeeping', CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Training', CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Waiting for material or instructions', CURRENT_TIMESTAMP)
ON CONFLICT ("name") DO NOTHING;

-- ── Rights ────────────────────────────────────────────────────────────────
INSERT INTO "roles" ("id", "name", "description")
SELECT gen_random_uuid()::text, 'TIMEKEEPER', 'TIMEKEEPER role'
WHERE NOT EXISTS (SELECT 1 FROM "roles" r WHERE r."name"::text = 'TIMEKEEPER');

INSERT INTO "permissions" ("id", "code", "description")
VALUES
  (gen_random_uuid()::text, 'view:project_budget', 'view:project_budget'),
  (gen_random_uuid()::text, 'accept:project_budget', 'accept:project_budget'),
  (gen_random_uuid()::text, 'record:time', 'record:time'),
  (gen_random_uuid()::text, 'approve:time', 'approve:time'),
  (gen_random_uuid()::text, 'view:time', 'view:time')
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "roles" r, "permissions" p
WHERE (r."name"::text = 'ADMIN' AND p."code" IN ('view:project_budget', 'accept:project_budget', 'record:time', 'approve:time', 'view:time'))
   OR (r."name"::text IN ('DIRECTOR', 'CEO') AND p."code" IN ('view:project_budget', 'view:time'))
   OR (r."name"::text IN ('SALES', 'DIRECTOR') AND p."code" = 'accept:project_budget')
   OR (r."name"::text = 'WORKSHOP_MANAGER' AND p."code" IN ('record:time', 'approve:time', 'view:time'))
   OR (r."name"::text = 'DIRECTOR' AND p."code" = 'approve:time')
   OR (r."name"::text = 'TIMEKEEPER' AND p."code" IN ('record:time', 'view:time', 'view:reports'))
ON CONFLICT DO NOTHING;

-- ── Settings (the Projects section) ───────────────────────────────────────
INSERT INTO "settings" ("key", "value", "type", "category", "description", "is_editable", "updated_at") VALUES
  ('projects.hoursPerDay', '8', 'number', 'projects',
   'Hours in an ordinary working day. A person''s capacity in a month is its working days (Monday to Friday, less closed days) times this. Planned hours above it show as overload.', true, CURRENT_TIMESTAMP),
  ('projects.ordinaryDayStart', '"07:00"', 'string', 'projects',
   'When ordinary time starts on a weekday, as HH:MM. Time worked on a weekday before it is overtime.', true, CURRENT_TIMESTAMP),
  ('projects.overtimeFrom', '"17:00"', 'string', 'projects',
   'When weekday overtime starts, as HH:MM. Time worked on a weekday from then on is overtime.', true, CURRENT_TIMESTAMP),
  ('projects.overtimeUntil', '"24:00"', 'string', 'projects',
   'The latest weekday overtime runs to, as HH:MM (24:00 is midnight). A day with time after it, or past midnight, needs a note before it is submitted.', true, CURRENT_TIMESTAMP),
  ('projects.weekdayOvertimeRate', '1.5', 'number', 'projects',
   'What an hour of weekday overtime costs a project, as a multiple of the trade''s hourly rate.', true, CURRENT_TIMESTAMP),
  ('projects.saturdayRate', '1.5', 'number', 'projects',
   'What an hour on a Saturday costs a project, as a multiple of the trade''s hourly rate. Every Saturday hour is overtime.', true, CURRENT_TIMESTAMP),
  ('projects.sundayRate', '2', 'number', 'projects',
   'What an hour on a Sunday costs a project, as a multiple of the trade''s hourly rate. Every Sunday hour is overtime.', true, CURRENT_TIMESTAMP),
  ('projects.publicHolidayRate', '2', 'number', 'projects',
   'What an hour on a public holiday costs a project, as a multiple of the trade''s hourly rate. The days are listed in Public holidays.', true, CURRENT_TIMESTAMP),
  ('projects.publicHolidays', '""', 'string', 'projects',
   'Public holidays, one per line as YYYY-MM-DD with an optional note after it. Time worked on them is overtime at the public holiday rate. List them in Closed days too, for working-day counts.', true, CURRENT_TIMESTAMP),
  ('projects.dailyOvertimeLimit', '3', 'number', 'projects',
   'Overtime hours in one day above which the day is flagged for whoever approves it. The Basic Conditions of Employment Act allows 3.', true, CURRENT_TIMESTAMP),
  ('projects.weeklyOvertimeLimit', '10', 'number', 'projects',
   'Overtime hours in one week, Monday to Sunday, above which the day is flagged for whoever approves it. The Basic Conditions of Employment Act allows 10.', true, CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;
