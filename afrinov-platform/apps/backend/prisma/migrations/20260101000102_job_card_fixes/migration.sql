-- Job cards, put right after their first days in use (ADR-073, amended
-- 2026-12-08): work added to a card by the person, on a job or a workshop
-- activity; a day off marked as one; and leave, sickness and absence from HR.
--
-- Rolled back by prisma/rollbacks/20260101000102_job_card_fixes.sql.

-- CreateEnum
CREATE TYPE "AbsenceKind" AS ENUM ('LEAVE', 'SICK', 'ABSENT');

-- AlterTable
ALTER TABLE "job_cards" ADD COLUMN     "day_off" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "job_card_lines" ADD COLUMN     "activity_id" TEXT,
ADD COLUMN     "added" BOOLEAN NOT NULL DEFAULT false,
ALTER COLUMN "step_id" DROP NOT NULL;

-- CreateTable
CREATE TABLE "absences" (
    "id" TEXT NOT NULL,
    "recipient_id" TEXT NOT NULL,
    "work_date" DATE NOT NULL,
    "kind" "AbsenceKind" NOT NULL,
    "marked_by_id" TEXT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "absences_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "absences_work_date_idx" ON "absences"("work_date");

-- CreateIndex
CREATE UNIQUE INDEX "absences_recipient_id_work_date_key" ON "absences"("recipient_id", "work_date");

-- CreateIndex
CREATE INDEX "job_card_lines_activity_id_idx" ON "job_card_lines"("activity_id");

-- CreateIndex
CREATE UNIQUE INDEX "job_card_lines_card_id_activity_id_key" ON "job_card_lines"("card_id", "activity_id");

-- AddForeignKey
ALTER TABLE "job_card_lines" ADD CONSTRAINT "job_card_lines_activity_id_fkey" FOREIGN KEY ("activity_id") REFERENCES "work_activities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "absences" ADD CONSTRAINT "absences_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "recipients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "absences" ADD CONSTRAINT "absences_marked_by_id_fkey" FOREIGN KEY ("marked_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── What the database holds besides Prisma's schema ───────────────────────
ALTER TABLE "job_card_lines" ADD CONSTRAINT "job_card_lines_target_check" CHECK (("step_id" IS NULL) <> ("activity_id" IS NULL));

-- A card started for a day off had only lines with nothing planned.
UPDATE "job_cards" c SET "day_off" = true
WHERE EXISTS (SELECT 1 FROM "job_card_lines" l WHERE l."card_id" = c."id")
  AND NOT EXISTS (SELECT 1 FROM "job_card_lines" l WHERE l."card_id" = c."id" AND l."planned_minutes" > 0);

UPDATE "settings" SET "description" = 'The day job cards start, as YYYY-MM-DD. From then on, every worker and contractor with a trade gets a job card each working morning, and their timesheet is filled in beside it. Leave blank to record days by hand, on Job cards under Days without a card.'
WHERE "key" = 'projects.jobCardsFrom';
