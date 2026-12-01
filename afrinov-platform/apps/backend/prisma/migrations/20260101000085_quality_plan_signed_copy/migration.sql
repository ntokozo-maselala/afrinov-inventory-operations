-- ADR-055: a Quality Control Plan is signed on paper, not in the system. Once
-- every step is signed by the Workshop supervisor (A), the Quality Engineer (B)
-- and the client (C), and the plan stamped, the Quality Engineer uploads the
-- scan. One copy per plan, in a table of its own so a plan's file is never read
-- with the plan; a wrong scan is replaced, and every upload is in the audit log.

-- CreateTable
CREATE TABLE "quality_plan_signed_copies" (
    "plan_id" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "uploaded_by_id" TEXT NOT NULL,
    "uploaded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quality_plan_signed_copies_pkey" PRIMARY KEY ("plan_id"),
    CONSTRAINT "quality_plan_signed_copies_size_check" CHECK ("size" > 0 AND "size" <= 10485760),
    CONSTRAINT "quality_plan_signed_copies_type_check" CHECK ("content_type" IN ('application/pdf', 'image/jpeg', 'image/png'))
);

-- AddForeignKey
ALTER TABLE "quality_plan_signed_copies" ADD CONSTRAINT "quality_plan_signed_copies_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "quality_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_plan_signed_copies" ADD CONSTRAINT "quality_plan_signed_copies_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
