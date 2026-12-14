-- Who sees whom (ADR-074, C-5). Seeing everyone's days becomes a permission of
-- its own, view:workload, apart from the timesheets and clock times behind
-- view:time: HR keeps those and no longer sees who is busy. The Supervisor's
-- role (migration 107) is added with both, and nothing else.
INSERT INTO "roles" ("id", "name", "description")
SELECT gen_random_uuid()::text, 'SUPERVISOR', 'SUPERVISOR role'
WHERE NOT EXISTS (SELECT 1 FROM "roles" r WHERE r."name"::text = 'SUPERVISOR');

INSERT INTO "permissions" ("id", "code", "description")
VALUES (gen_random_uuid()::text, 'view:workload', 'view:workload')
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "roles" r, "permissions" p
WHERE (p."code" = 'view:workload' AND r."name"::text IN ('ADMIN', 'WORKSHOP_MANAGER', 'DIRECTOR', 'CEO', 'TIMEKEEPER', 'SUPERVISOR'))
   OR (p."code" = 'view:time' AND r."name"::text = 'SUPERVISOR')
ON CONFLICT DO NOTHING;
