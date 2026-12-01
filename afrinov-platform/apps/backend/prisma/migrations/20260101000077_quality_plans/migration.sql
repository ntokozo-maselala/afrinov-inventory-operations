-- A project's Quality Control Plan (ADR-049): drafted from the template,
-- approved by the Quality Engineer, changed only by a new revision.

-- CreateEnum
CREATE TYPE "QualityPlanStatus" AS ENUM ('DRAFT', 'APPROVED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "QualityCheck" AS ENUM ('H', 'W', 'R', 'V', 'S', 'C');

-- CreateTable
CREATE TABLE "quality_plans" (
    "id" TEXT NOT NULL,
    "project_number" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "status" "QualityPlanStatus" NOT NULL DEFAULT 'DRAFT',
    "client_order_number" TEXT,
    "item" TEXT NOT NULL,
    "quantity" TEXT,
    "drawing_number" TEXT,
    "drawing_revision" TEXT,
    "revision_note" TEXT,
    "created_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "approved_by_id" TEXT,
    "approved_at" TIMESTAMP(3),

    CONSTRAINT "quality_plans_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "quality_plans_revision_check" CHECK ("revision" >= 0),
    -- An approved or superseded plan says who approved it and when.
    CONSTRAINT "quality_plans_approval_check" CHECK (
      ("status" = 'DRAFT' AND "approved_by_id" IS NULL AND "approved_at" IS NULL)
      OR ("status" <> 'DRAFT' AND "approved_at" IS NOT NULL))
);

-- CreateTable
CREATE TABLE "quality_plan_steps" (
    "id" TEXT NOT NULL,
    "plan_id" TEXT NOT NULL,
    "stage_no" INTEGER NOT NULL,
    "stage_name" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "verification_document" TEXT,
    "data_book" BOOLEAN NOT NULL DEFAULT false,
    "workshop_check" "QualityCheck",
    "quality_check" "QualityCheck",
    "client_check" "QualityCheck",
    "remarks" TEXT,

    CONSTRAINT "quality_plan_steps_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "quality_plan_steps_numbering_check" CHECK ("stage_no" >= 1 AND "position" >= 1)
);

-- CreateIndex
CREATE INDEX "quality_plans_status_idx" ON "quality_plans"("status");

-- CreateIndex
CREATE UNIQUE INDEX "quality_plans_project_number_revision_key" ON "quality_plans"("project_number", "revision");

-- One draft and one approved plan per project at most: a revision is drafted
-- beside the approved plan and supersedes it when approved.
CREATE UNIQUE INDEX "quality_plans_one_draft_key" ON "quality_plans"("project_number") WHERE "status" = 'DRAFT';
CREATE UNIQUE INDEX "quality_plans_one_approved_key" ON "quality_plans"("project_number") WHERE "status" = 'APPROVED';

-- CreateIndex
CREATE UNIQUE INDEX "quality_plan_steps_plan_id_stage_no_position_key" ON "quality_plan_steps"("plan_id", "stage_no", "position");

-- AddForeignKey
ALTER TABLE "quality_plans" ADD CONSTRAINT "quality_plans_project_number_fkey" FOREIGN KEY ("project_number") REFERENCES "projects"("project_number") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_plans" ADD CONSTRAINT "quality_plans_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_plans" ADD CONSTRAINT "quality_plans_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_plan_steps" ADD CONSTRAINT "quality_plan_steps_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "quality_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The Quality Engineer's role and the quality permissions, as an existing
-- database has them without re-running the seed. Seeing a plan: the Quality
-- Engineer, the Workshop Manager, the Director and the CEO (a project's own
-- manager sees its plan without it); drafting: the Quality Engineer
-- (manage:quality) and the Workshop Manager (contribute:quality, which also
-- raises records, ADR-055, ADR-056). Admin holds every permission.
INSERT INTO "roles" ("id", "name", "description")
SELECT gen_random_uuid()::text, 'QUALITY_ENGINEER'::"RoleName", 'QUALITY_ENGINEER role'
WHERE NOT EXISTS (SELECT 1 FROM "roles" r WHERE r."name"::text = 'QUALITY_ENGINEER');

INSERT INTO "permissions" ("id", "code", "description")
VALUES
  (gen_random_uuid()::text, 'view:quality', 'view:quality'),
  (gen_random_uuid()::text, 'manage:quality', 'manage:quality'),
  (gen_random_uuid()::text, 'contribute:quality', 'contribute:quality')
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "roles" r, "permissions" p
WHERE (r."name"::text IN ('ADMIN', 'QUALITY_ENGINEER') AND p."code" IN ('view:quality', 'manage:quality'))
   OR (r."name"::text IN ('WORKSHOP_MANAGER', 'DIRECTOR', 'CEO') AND p."code" = 'view:quality')
   OR (r."name"::text IN ('ADMIN', 'WORKSHOP_MANAGER') AND p."code" = 'contribute:quality')
   OR (r."name"::text = 'QUALITY_ENGINEER' AND p."code" = 'view:reports')
ON CONFLICT DO NOTHING;
