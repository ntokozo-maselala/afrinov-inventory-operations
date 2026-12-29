-- Rollback of 20260101000125_project_manager_permissions (ADR-093).
--
-- Deletes the Project Manager's role and its permissions, and takes
-- manage:project_schedule back from the Workshop Manager. No project is
-- touched: its manager stays named, with the rights being named gives.
--
-- Anyone whose only role was PROJECT_MANAGER is left with no role at all: give
-- them another first. Who holds it:
--
--   SELECT u."id", u."email", u."name" FROM "users" u
--   JOIN "user_roles" ur ON ur."user_id" = u."id"
--   JOIN "roles" r ON r."id" = ur."role_id" WHERE r."name"::text = 'PROJECT_MANAGER';
--
-- The PROJECT_MANAGER value of "RoleName" (migration 124) stays, as Postgres
-- can't remove an enum value; unused, it does nothing. A version with ADR-093
-- names a manager only from the Project Manager, Director and Admin roles:
-- roll the code back too, or only those two are offered.
--
-- Roll back (from apps/backend, with DATABASE_URL set as for a deploy):
--
--   npx prisma db execute --file prisma/rollbacks/20260101000125_project_manager_permissions.sql
--
-- Prisma still lists the migration as applied afterwards, so put it back with
-- its own script before running a version that has it:
--
--   npx prisma db execute --file prisma/migrations/20260101000125_project_manager_permissions/migration.sql
--
-- Safe to run twice. integration/project-manager-role.real-http.test.ts runs
-- it inside a transaction it then undoes.
DELETE FROM "role_permissions"
WHERE "role_id" IN (SELECT "id" FROM "roles" WHERE "name"::text = 'PROJECT_MANAGER')
   OR ("role_id" IN (SELECT "id" FROM "roles" WHERE "name"::text = 'WORKSHOP_MANAGER')
       AND "permission_id" IN (SELECT "id" FROM "permissions" WHERE "code" = 'manage:project_schedule'));
DELETE FROM "user_roles" WHERE "role_id" IN (SELECT "id" FROM "roles" WHERE "name"::text = 'PROJECT_MANAGER');
DELETE FROM "roles" WHERE "name"::text = 'PROJECT_MANAGER';
