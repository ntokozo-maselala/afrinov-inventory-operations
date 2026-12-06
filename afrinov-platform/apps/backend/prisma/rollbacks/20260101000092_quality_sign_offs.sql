-- Rollback of 20260101000092_quality_sign_offs (ADR-061).
--
-- Drops the plans' sign-offs and the client project access, the users'
-- telephones and the CLIENT role's row (its users keep signing in with no
-- role); puts back migration 86's empty table for signed copies. Sign-offs
-- given since are lost: print the plans first. The "RoleName" value CLIENT
-- (migration 91) stays, as Postgres can't remove an enum value. No stock data
-- is touched. Roll this back first, before 87, 86, 85, 84, 82, 81, 80 and 77.
--
-- Roll back (from apps/backend, with DATABASE_URL set as for a deploy):
--
--   npx prisma db execute --file prisma/rollbacks/20260101000092_quality_sign_offs.sql
--
-- Prisma still lists the migration as applied afterwards, so put it back with
-- its own script before running a version that has it:
--
--   npx prisma db execute --file prisma/migrations/20260101000092_quality_sign_offs/migration.sql
--
-- Safe to run twice. integration/quality-plans.real-http.test.ts runs it
-- inside a transaction it then undoes.
DROP TABLE IF EXISTS "quality_plan_sign_offs";
DROP TABLE IF EXISTS "client_project_access";
DROP TYPE IF EXISTS "QualityParty";
DELETE FROM "user_roles" WHERE "role_id" IN (SELECT "id" FROM "roles" WHERE "name"::text = 'CLIENT');
DELETE FROM "roles" WHERE "name"::text = 'CLIENT';
ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "users_phone_check";
ALTER TABLE "users" DROP COLUMN IF EXISTS "phone";
CREATE TABLE IF NOT EXISTS "quality_plan_signed_copies" (
    "plan_id" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "uploaded_by_id" TEXT NOT NULL,
    "uploaded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "quality_plan_signed_copies_pkey" PRIMARY KEY ("plan_id"),
    CONSTRAINT "quality_plan_signed_copies_size_check" CHECK ("size" > 0 AND "size" <= 10485760),
    CONSTRAINT "quality_plan_signed_copies_type_check" CHECK ("content_type" IN ('application/pdf', 'image/jpeg', 'image/png')),
    CONSTRAINT "quality_plan_signed_copies_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "quality_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "quality_plan_signed_copies_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
