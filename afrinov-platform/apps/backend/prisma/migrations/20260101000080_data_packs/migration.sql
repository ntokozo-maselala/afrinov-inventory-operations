-- A project's data pack: each version generated, with its index, gaps and PDF (ADR-051).

-- CreateEnum
CREATE TYPE "DataPackStatus" AS ENUM ('DRAFT', 'APPROVED', 'SUPERSEDED');

-- CreateTable
CREATE TABLE "data_packs" (
    "id" TEXT NOT NULL,
    "project_number" TEXT NOT NULL,
    "plan_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "DataPackStatus" NOT NULL DEFAULT 'DRAFT',
    "sections" JSONB NOT NULL,
    "gaps" JSONB NOT NULL DEFAULT '[]',
    "page_count" INTEGER NOT NULL,
    "size" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "generated_by_id" TEXT NOT NULL,
    "generated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approved_by_id" TEXT,
    "approved_at" TIMESTAMP(3),

    CONSTRAINT "data_packs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "data_packs_version_check" CHECK ("version" >= 1 AND "page_count" >= 1 AND "size" > 0),
    -- An approved or superseded pack says when it was approved; a draft has no approval.
    CONSTRAINT "data_packs_approval_check" CHECK (
      ("status" = 'DRAFT' AND "approved_by_id" IS NULL AND "approved_at" IS NULL)
      OR ("status" <> 'DRAFT' AND "approved_at" IS NOT NULL))
);

-- CreateIndex
CREATE UNIQUE INDEX "data_packs_project_number_version_key" ON "data_packs"("project_number", "version");

-- One approved pack per project at most: a later approval supersedes it.
CREATE UNIQUE INDEX "data_packs_one_approved_key" ON "data_packs"("project_number") WHERE "status" = 'APPROVED';

-- AddForeignKey
ALTER TABLE "data_packs" ADD CONSTRAINT "data_packs_project_number_fkey" FOREIGN KEY ("project_number") REFERENCES "projects"("project_number") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_packs" ADD CONSTRAINT "data_packs_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "quality_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_packs" ADD CONSTRAINT "data_packs_generated_by_id_fkey" FOREIGN KEY ("generated_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_packs" ADD CONSTRAINT "data_packs_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

