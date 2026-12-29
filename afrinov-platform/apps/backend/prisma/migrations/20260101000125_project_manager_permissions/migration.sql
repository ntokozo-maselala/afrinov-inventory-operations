-- The Project Manager's role (ADR-093; Role Access and Permissions, Phase 4;
-- owner, 28 Dec 2026). Across every project they set projects up, see who is
-- busy, follow every order with its prices, and see quality and reports. A
-- project's budget, schedule, work, closing and handover stay with being named
-- its manager. They approve nothing: the Workshop Manager keeps time, project
-- issues and quality plans.
--
-- The Workshop Manager stands in for an absent Project Manager: any project's
-- schedule and work (manage:project_schedule), not its money or closing. The
-- Director already holds it (migration 123).
--
-- A project's manager is named only from the Project Manager, Director and
-- Admin roles from now on (ProjectService). Managers named before keep their
-- projects: npm run check:project-managers lists them, to settle one by one.
--
-- Rolled back by prisma/rollbacks/20260101000125_project_manager_permissions.sql.

INSERT INTO "roles" ("id", "name", "description")
SELECT gen_random_uuid()::text, 'PROJECT_MANAGER', 'PROJECT_MANAGER role'
WHERE NOT EXISTS (SELECT 1 FROM "roles" r WHERE r."name"::text = 'PROJECT_MANAGER');

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "roles" r, "permissions" p
WHERE (r."name"::text = 'PROJECT_MANAGER'
       AND p."code" IN ('manage:projects', 'view:workload', 'view:purchase_order', 'view:quality', 'view:reports'))
   OR (r."name"::text = 'WORKSHOP_MANAGER' AND p."code" = 'manage:project_schedule')
ON CONFLICT DO NOTHING;
