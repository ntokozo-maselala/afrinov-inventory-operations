-- A plan signed by hand (ADR-084). Beside the plan signed in the system, column by
-- column (ADR-061), a plan may be signed on paper: built on screen, printed with its
-- clearance columns blank, signed on the floor, and its scan uploaded. The system's
-- plan stays (the roadmap for filing, and where a client may still sign and remark),
-- and both go in the data pack. The way is chosen per plan; a revision takes it over.
CREATE TYPE "QualityPlanSigning" AS ENUM ('SYSTEM', 'HAND');

ALTER TABLE "quality_plans" ADD COLUMN "signing" "QualityPlanSigning" NOT NULL DEFAULT 'SYSTEM';

-- The scans of a plan signed by hand: only added; the latest is the plan as signed.
CREATE TABLE "quality_plan_hand_copies" (
    "id" TEXT NOT NULL,
    "plan_id" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "uploaded_by_id" TEXT NOT NULL,
    "uploaded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quality_plan_hand_copies_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "quality_plan_hand_copies_type_check" CHECK ("content_type" IN ('application/pdf', 'image/jpeg', 'image/png')),
    CONSTRAINT "quality_plan_hand_copies_size_check" CHECK ("size" > 0 AND "size" <= 10485760)
);

CREATE INDEX "quality_plan_hand_copies_plan_id_uploaded_at_idx" ON "quality_plan_hand_copies"("plan_id", "uploaded_at");

ALTER TABLE "quality_plan_hand_copies" ADD CONSTRAINT "quality_plan_hand_copies_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "quality_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "quality_plan_hand_copies" ADD CONSTRAINT "quality_plan_hand_copies_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
