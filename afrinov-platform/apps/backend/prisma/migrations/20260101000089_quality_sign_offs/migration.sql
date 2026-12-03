-- ADR-060 (supersedes ADR-056): the Quality Control Plan in force is signed in
-- the system, step by step and column by column: A by the Workshop Manager, B
-- by the Quality Engineer, C by the client's person, each only where that
-- column has a check. The printed plan shows each signer's initials in the
-- clearance columns, and their name, "Approved", the date and their telephone
-- at the foot. The scan of a plan signed on paper is no longer kept: its table
-- goes (nothing outside this branch has used it).
--
-- Also: a telephone on each user, printed beside their name; the CLIENT role's
-- row; and the projects each client's person may see and sign for.

-- CreateEnum
CREATE TYPE "QualityParty" AS ENUM ('A', 'B', 'C');

-- AlterTable
ALTER TABLE "users" ADD COLUMN "phone" TEXT;
ALTER TABLE "users" ADD CONSTRAINT "users_phone_check" CHECK ("phone" IS NULL OR char_length("phone") BETWEEN 1 AND 30);

-- The role's row (migration 88 added its name).
INSERT INTO "roles" ("id", "name", "description")
SELECT gen_random_uuid()::text, 'CLIENT'::"RoleName", 'CLIENT role'
WHERE NOT EXISTS (SELECT 1 FROM "roles" r WHERE r."name"::text = 'CLIENT');

-- DropTable
ALTER TABLE "quality_plan_signed_copies" DROP CONSTRAINT "quality_plan_signed_copies_plan_id_fkey";
ALTER TABLE "quality_plan_signed_copies" DROP CONSTRAINT "quality_plan_signed_copies_uploaded_by_id_fkey";
DROP TABLE "quality_plan_signed_copies";

-- CreateTable
CREATE TABLE "quality_plan_sign_offs" (
    "id" TEXT NOT NULL,
    "step_id" TEXT NOT NULL,
    "party" "QualityParty" NOT NULL,
    "signed_by_id" TEXT NOT NULL,
    "signed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quality_plan_sign_offs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_project_access" (
    "user_id" TEXT NOT NULL,
    "project_number" TEXT NOT NULL,
    "granted_by_id" TEXT,
    "granted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_project_access_pkey" PRIMARY KEY ("user_id","project_number")
);

-- CreateIndex
CREATE INDEX "quality_plan_sign_offs_signed_by_id_idx" ON "quality_plan_sign_offs"("signed_by_id");

-- CreateIndex: one sign-off per step and column.
CREATE UNIQUE INDEX "quality_plan_sign_offs_step_id_party_key" ON "quality_plan_sign_offs"("step_id", "party");

-- CreateIndex
CREATE INDEX "client_project_access_project_number_idx" ON "client_project_access"("project_number");

-- AddForeignKey
ALTER TABLE "quality_plan_sign_offs" ADD CONSTRAINT "quality_plan_sign_offs_step_id_fkey" FOREIGN KEY ("step_id") REFERENCES "quality_plan_steps"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_plan_sign_offs" ADD CONSTRAINT "quality_plan_sign_offs_signed_by_id_fkey" FOREIGN KEY ("signed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_project_access" ADD CONSTRAINT "client_project_access_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_project_access" ADD CONSTRAINT "client_project_access_project_number_fkey" FOREIGN KEY ("project_number") REFERENCES "projects"("project_number") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_project_access" ADD CONSTRAINT "client_project_access_granted_by_id_fkey" FOREIGN KEY ("granted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
