-- Rollback of 20260101000126_director_in_quality (ADR-094).
--
-- Takes manage:quality and contribute:quality back from the Director, and
-- drops quality_plans.approved_standing_in: which plans the Director approved
-- standing in is then read only from the audit log (an APPROVE with
-- standingIn), from which the migration fills the column again when it is put
-- back. The index sign-offs' check takes only the Quality Engineer for
-- Quality again, NOT VALID so a sign-off the Director gave stays as it was.
-- Nothing the Director did in Quality is undone.
--
-- Roll back the code with it: the Quality services let the Director stand in
-- for the Quality Engineer and the Workshop Manager (quality-roles.ts), and
-- read the column.
--
-- Roll back (from apps/backend, with DATABASE_URL set as for a deploy):
--
--   npx prisma db execute --file prisma/rollbacks/20260101000126_director_in_quality.sql
--
-- Prisma still lists the migration as applied afterwards, so put it back with
-- its own script before running a version that has it:
--
--   npx prisma db execute --file prisma/migrations/20260101000126_director_in_quality/migration.sql
--
-- Safe to run twice. integration/director-in-quality.real-http.test.ts runs it
-- inside a transaction it then undoes.
DELETE FROM "role_permissions"
WHERE "role_id" IN (SELECT "id" FROM "roles" WHERE "name"::text = 'DIRECTOR')
  AND "permission_id" IN (SELECT "id" FROM "permissions" WHERE "code" IN ('manage:quality', 'contribute:quality'));

ALTER TABLE "quality_plans" DROP COLUMN IF EXISTS "approved_standing_in";

ALTER TABLE "data_pack_index_sign_offs" DROP CONSTRAINT IF EXISTS "data_pack_index_sign_offs_role_check";
ALTER TABLE "data_pack_index_sign_offs" ADD CONSTRAINT "data_pack_index_sign_offs_role_check" CHECK (
  ("party" = 'QUALITY' AND "signer_role" = 'QUALITY_ENGINEER')
  OR ("party" = 'WORKSHOP' AND "signer_role" IN ('WORKSHOP_MANAGER', 'DIRECTOR'))
) NOT VALID;
