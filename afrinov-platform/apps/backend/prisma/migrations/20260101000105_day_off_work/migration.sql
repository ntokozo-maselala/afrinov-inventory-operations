-- Work given out for a weekend or other closed day (ADR-074): only the
-- project's manager or an Admin gives it, to people on the step's crew, and
-- their job card goes out that day with it. A new table; nothing else changes.
--
-- Rolled back by prisma/rollbacks/20260101000105_day_off_work.sql.

-- CreateTable
CREATE TABLE "day_off_work" (
    "id" TEXT NOT NULL,
    "step_id" TEXT NOT NULL,
    "recipient_id" TEXT NOT NULL,
    "work_date" DATE NOT NULL,
    "minutes" INTEGER NOT NULL,
    "set_by_id" TEXT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "day_off_work_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "day_off_work_work_date_idx" ON "day_off_work"("work_date");

-- CreateIndex
CREATE UNIQUE INDEX "day_off_work_step_id_recipient_id_work_date_key" ON "day_off_work"("step_id", "recipient_id", "work_date");

-- AddForeignKey
ALTER TABLE "day_off_work" ADD CONSTRAINT "day_off_work_step_id_fkey" FOREIGN KEY ("step_id") REFERENCES "project_steps"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "day_off_work" ADD CONSTRAINT "day_off_work_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "recipients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "day_off_work" ADD CONSTRAINT "day_off_work_set_by_id_fkey" FOREIGN KEY ("set_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── What the database holds besides Prisma's schema ───────────────────────
ALTER TABLE "day_off_work" ADD CONSTRAINT "day_off_work_minutes_check" CHECK ("minutes" > 0 AND "minutes" <= 1440);
