-- Rollback of 20260101000077_quality_plans (ADR-049).
--
-- Drops the Quality Control Plans and their steps, and takes the quality
-- permissions off every role. No stock data is touched. Needed only when
-- rolling the application back to a version before Quality Control; the older
-- version never reads these tables, so leaving them in place is also safe.
-- Plans drafted since are lost: export or print them first.
--
-- The QUALITY_ENGINEER value of "RoleName" (migration 76) stays, as Postgres
-- can't remove an enum value; the role row stays too, with no permissions, so
-- users holding it keep signing in.
--
-- Roll back every later quality migration first, newest first: 87, 86, 85,
-- 84, 82, 81, 80 (83 only adds an enum value, which 80's rollback drops with
-- its type: see there). Signed copies, packs (data_packs.plan_id) and records hang on
-- these plans and steps, so this script stops on them otherwise.
--
-- Roll back (from apps/backend, with DATABASE_URL set as for a deploy):
--
--   npx prisma db execute --file prisma/rollbacks/20260101000077_quality_plans.sql
--
-- Prisma still lists the migration as applied afterwards, so put it back with
-- its own script before running a version that has it:
--
--   npx prisma db execute --file prisma/migrations/20260101000077_quality_plans/migration.sql
--
-- Safe to run twice. integration/quality-plans.real-http.test.ts runs it
-- inside a transaction it then undoes.
DELETE FROM "role_permissions"
WHERE "permission_id" IN (SELECT "id" FROM "permissions" WHERE "code" IN ('view:quality', 'manage:quality', 'contribute:quality'));
-- The Quality Engineer's view of reports was granted here too; the permission itself is older and stays.
DELETE FROM "role_permissions"
WHERE "role_id" IN (SELECT "id" FROM "roles" WHERE "name"::text = 'QUALITY_ENGINEER')
  AND "permission_id" IN (SELECT "id" FROM "permissions" WHERE "code" = 'view:reports');
DELETE FROM "permissions" WHERE "code" IN ('view:quality', 'manage:quality', 'contribute:quality');
DROP TABLE IF EXISTS "quality_plan_steps";
DROP TABLE IF EXISTS "quality_plans";
DROP TYPE IF EXISTS "QualityCheck";
DROP TYPE IF EXISTS "QualityPlanStatus";
