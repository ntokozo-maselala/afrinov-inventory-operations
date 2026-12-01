-- ADR-055: a quality plan is approved by the Workshop Manager (or the Director
-- standing in), who may also send a draft back with a note on what to change.
-- The latest send-back is kept on the plan; every one is in the audit log.

ALTER TABLE "quality_plans" ADD COLUMN "sent_back_note" TEXT;
ALTER TABLE "quality_plans" ADD COLUMN "sent_back_by_id" TEXT;
ALTER TABLE "quality_plans" ADD COLUMN "sent_back_at" TIMESTAMP(3);

ALTER TABLE "quality_plans" ADD CONSTRAINT "quality_plans_sent_back_by_id_fkey" FOREIGN KEY ("sent_back_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A send-back has its note and time together.
ALTER TABLE "quality_plans" ADD CONSTRAINT "quality_plans_sent_back_check"
  CHECK (("sent_back_note" IS NULL) = ("sent_back_at" IS NULL));
