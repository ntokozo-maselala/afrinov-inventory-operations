-- Rollback of 20260101000108_view_workload (ADR-074, C-5).
--
-- Takes view:workload off every role and deletes it, and deletes the
-- Supervisor's role. No card, timesheet or clock time is touched.
--
-- Anyone whose only role was SUPERVISOR is left with no role at all: give them
-- another first. Who holds it:
--
--   SELECT u."name" FROM "users" u
--   JOIN "user_roles" ur ON ur."user_id" = u."id"
--   JOIN "roles" r ON r."id" = ur."role_id" WHERE r."name"::text = 'SUPERVISOR';
--
-- The SUPERVISOR value of "RoleName" (migration 107) stays, as Postgres can't
-- remove an enum value; unused, it does nothing.
--
-- Roll back (from apps/backend, with DATABASE_URL set as for a deploy):
--
--   npx prisma db execute --file prisma/rollbacks/20260101000108_view_workload.sql
--
-- Prisma still lists the migration as applied afterwards, so put it back with
-- its own script before running a version that has it, or nobody sees who is
-- busy:
--
--   npx prisma db execute --file prisma/migrations/20260101000108_view_workload/migration.sql
--
-- Safe to run twice. integration/who-sees-whom.real-http.test.ts runs it
-- inside a transaction it then undoes.
DELETE FROM "role_permissions"
WHERE "permission_id" IN (SELECT "id" FROM "permissions" WHERE "code" = 'view:workload')
   OR "role_id" IN (SELECT "id" FROM "roles" WHERE "name"::text = 'SUPERVISOR');
DELETE FROM "user_roles" WHERE "role_id" IN (SELECT "id" FROM "roles" WHERE "name"::text = 'SUPERVISOR');
DELETE FROM "roles" WHERE "name"::text = 'SUPERVISOR';
DELETE FROM "permissions" WHERE "code" = 'view:workload';
