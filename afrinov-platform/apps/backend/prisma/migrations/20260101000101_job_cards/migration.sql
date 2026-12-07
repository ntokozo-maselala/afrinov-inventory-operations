-- Job cards (ADR-073): a person's work for a day from the plan, with their
-- timesheet beside it; clock times from HR; steps that follow one another.
-- Only adds: no existing row changes, and no card is issued until Settings has
-- a start date.
--
-- Rolled back by prisma/rollbacks/20260101000101_job_cards.sql.

-- CreateEnum
CREATE TYPE "JobCardStatus" AS ENUM ('OPEN', 'SUBMITTED', 'RETURNED', 'APPROVED', 'CLOSED');

-- CreateEnum
CREATE TYPE "JobCardOutcome" AS ENUM ('FINISHED', 'MORE_NEEDED', 'NOT_STARTED');

-- AlterTable
ALTER TABLE "project_steps" ADD COLUMN     "order_id" TEXT,
ADD COLUMN     "phase" TEXT;

-- AlterTable
ALTER TABLE "project_step_crew" ADD COLUMN     "hours_per_day" DECIMAL(4,2),
ADD COLUMN     "left_minutes" INTEGER;

-- CreateTable
CREATE TABLE "project_step_links" (
    "step_id" TEXT NOT NULL,
    "after_id" TEXT NOT NULL,

    CONSTRAINT "project_step_links_pkey" PRIMARY KEY ("step_id","after_id")
);

-- CreateTable
CREATE TABLE "clock_times" (
    "id" TEXT NOT NULL,
    "recipient_id" TEXT NOT NULL,
    "work_date" DATE NOT NULL,
    "clock_in" TIMESTAMP(3) NOT NULL,
    "clock_out" TIMESTAMP(3),
    "loaded_by_id" TEXT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "clock_times_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_cards" (
    "id" TEXT NOT NULL,
    "recipient_id" TEXT NOT NULL,
    "work_date" DATE NOT NULL,
    "status" "JobCardStatus" NOT NULL DEFAULT 'OPEN',
    "day_minutes" INTEGER NOT NULL,
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "due_at" TIMESTAMP(3) NOT NULL,
    "filled_by_id" TEXT,
    "submitted_by_id" TEXT,
    "submitted_at" TIMESTAMP(3),
    "decided_by_id" TEXT,
    "decided_at" TIMESTAMP(3),
    "return_reason" TEXT,
    "timesheet_id" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "job_cards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_card_lines" (
    "id" TEXT NOT NULL,
    "card_id" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "step_id" TEXT NOT NULL,
    "planned_minutes" INTEGER NOT NULL,
    "worked_minutes" INTEGER,
    "outcome" "JobCardOutcome",
    "left_minutes" INTEGER,
    "reason" TEXT,

    CONSTRAINT "job_card_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "project_step_links_after_id_idx" ON "project_step_links"("after_id");

-- CreateIndex
CREATE INDEX "clock_times_work_date_idx" ON "clock_times"("work_date");

-- CreateIndex
CREATE UNIQUE INDEX "clock_times_recipient_id_work_date_key" ON "clock_times"("recipient_id", "work_date");

-- CreateIndex
CREATE UNIQUE INDEX "job_cards_timesheet_id_key" ON "job_cards"("timesheet_id");

-- CreateIndex
CREATE INDEX "job_cards_work_date_idx" ON "job_cards"("work_date");

-- CreateIndex
CREATE INDEX "job_cards_status_due_at_idx" ON "job_cards"("status", "due_at");

-- CreateIndex
CREATE UNIQUE INDEX "job_cards_recipient_id_work_date_key" ON "job_cards"("recipient_id", "work_date");

-- CreateIndex
CREATE INDEX "job_card_lines_step_id_idx" ON "job_card_lines"("step_id");

-- CreateIndex
CREATE UNIQUE INDEX "job_card_lines_card_id_step_id_key" ON "job_card_lines"("card_id", "step_id");

-- CreateIndex
CREATE INDEX "project_steps_order_id_idx" ON "project_steps"("order_id");

-- AddForeignKey
ALTER TABLE "project_steps" ADD CONSTRAINT "project_steps_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "purchase_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_step_links" ADD CONSTRAINT "project_step_links_step_id_fkey" FOREIGN KEY ("step_id") REFERENCES "project_steps"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_step_links" ADD CONSTRAINT "project_step_links_after_id_fkey" FOREIGN KEY ("after_id") REFERENCES "project_steps"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clock_times" ADD CONSTRAINT "clock_times_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "recipients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clock_times" ADD CONSTRAINT "clock_times_loaded_by_id_fkey" FOREIGN KEY ("loaded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_cards" ADD CONSTRAINT "job_cards_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "recipients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_cards" ADD CONSTRAINT "job_cards_filled_by_id_fkey" FOREIGN KEY ("filled_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_cards" ADD CONSTRAINT "job_cards_submitted_by_id_fkey" FOREIGN KEY ("submitted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_cards" ADD CONSTRAINT "job_cards_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_cards" ADD CONSTRAINT "job_cards_timesheet_id_fkey" FOREIGN KEY ("timesheet_id") REFERENCES "timesheets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_card_lines" ADD CONSTRAINT "job_card_lines_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "job_cards"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_card_lines" ADD CONSTRAINT "job_card_lines_step_id_fkey" FOREIGN KEY ("step_id") REFERENCES "project_steps"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── What the database holds besides Prisma's schema ───────────────────────
ALTER TABLE "project_steps" ADD CONSTRAINT "project_steps_phase_check" CHECK ("phase" IS NULL OR length(btrim("phase")) BETWEEN 1 AND 60);
ALTER TABLE "project_step_links" ADD CONSTRAINT "project_step_links_not_self_check" CHECK ("step_id" <> "after_id");
ALTER TABLE "project_step_crew"
  ADD CONSTRAINT "project_step_crew_day_check" CHECK ("hours_per_day" IS NULL OR ("hours_per_day" > 0 AND "hours_per_day" <= 24)),
  ADD CONSTRAINT "project_step_crew_left_check" CHECK ("left_minutes" IS NULL OR "left_minutes" >= 0);
ALTER TABLE "clock_times" ADD CONSTRAINT "clock_times_clock_check" CHECK (
  "clock_out" IS NULL OR ("clock_out" > "clock_in" AND "clock_out" <= "clock_in" + interval '24 hours'));
ALTER TABLE "job_cards"
  ADD CONSTRAINT "job_cards_day_check" CHECK ("day_minutes" > 0 AND "day_minutes" <= 1440),
  ADD CONSTRAINT "job_cards_returned_check" CHECK ("status" <> 'RETURNED' OR ("return_reason" IS NOT NULL AND length(btrim("return_reason")) > 0)),
  ADD CONSTRAINT "job_cards_approved_check" CHECK ("status" <> 'APPROVED' OR ("timesheet_id" IS NOT NULL AND "decided_by_id" IS NOT NULL));
ALTER TABLE "job_card_lines"
  ADD CONSTRAINT "job_card_lines_minutes_check" CHECK (
    "planned_minutes" >= 0 AND ("worked_minutes" IS NULL OR "worked_minutes" BETWEEN 0 AND 1440) AND ("left_minutes" IS NULL OR "left_minutes" >= 0));

-- ── Rights ────────────────────────────────────────────────────────────────
INSERT INTO "roles" ("id", "name", "description")
SELECT gen_random_uuid()::text, 'HR', 'HR role'
WHERE NOT EXISTS (SELECT 1 FROM "roles" r WHERE r."name"::text = 'HR');

INSERT INTO "permissions" ("id", "code", "description")
VALUES (gen_random_uuid()::text, 'load:clock_times', 'load:clock_times')
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "roles" r, "permissions" p
WHERE (r."name"::text IN ('HR', 'ADMIN') AND p."code" = 'load:clock_times')
   OR (r."name"::text = 'HR' AND p."code" = 'view:time')
ON CONFLICT DO NOTHING;

-- ── Setting ───────────────────────────────────────────────────────────────
INSERT INTO "settings" ("key", "value", "type", "category", "description", "is_editable", "updated_at") VALUES
  ('projects.jobCardsFrom', '""', 'string', 'projects',
   'The day job cards start, as YYYY-MM-DD. From then on, every worker and contractor with a trade gets a job card each working morning, and their timesheet is filled in beside it. Leave blank to keep recording days on Timesheets.', true, CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;
