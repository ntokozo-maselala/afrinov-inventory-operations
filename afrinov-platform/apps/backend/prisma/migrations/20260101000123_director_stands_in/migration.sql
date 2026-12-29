-- The Director stands in for every role (ADR-092; Role Access and Permissions,
-- Phase 3; owner, 28 Dec 2026). They hold every permission but Admin's own,
-- which the owner keeps apart (managing users, settings and the audit log),
-- and Quality's work (manage:quality, contribute:quality), which waits for the
-- quality branch, where the services' role checks are rewritten.
--
-- A permission added later reaches the Director through the seed, which reads
-- permissions.ts; this gives them the codes there are today.
--
-- What the Director does in another role's place is still bound by the rules
-- that bind that role: nobody approves their own work, and two signatures come
-- from two people. Duties kept to a role (stand-ins.ts) name the Director as a
-- stand-in, and the record says so.
--
-- Rolled back by prisma/rollbacks/20260101000123_director_stands_in.sql.

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "roles" r, "permissions" p
WHERE r."name"::text = 'DIRECTOR'
  AND p."code" NOT IN ('manage:users', 'manage:settings', 'view:audit_log', 'manage:quality', 'contribute:quality')
ON CONFLICT DO NOTHING;
