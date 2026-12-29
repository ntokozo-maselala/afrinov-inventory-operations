-- The Director in Quality (ADR-094; Role Access and Permissions, Phase 5;
-- owner, 28 Dec 2026). The Director stands in for the Quality Engineer and the
-- Workshop Manager in Quality's role checks, never for the client, so they now
-- hold Quality's work: manage:quality and contribute:quality, held back from
-- them by migration 123 until those checks were rewritten.
--
-- A plan approved by the Director without the Workshop Manager's role is
-- recorded as approved standing in (quality_plans.approved_standing_in); plans
-- approved before are not.
--
-- The Director signs off a data pack index as Afrinov Quality, standing in,
-- and the sign-off keeps their role, so its check takes DIRECTOR for QUALITY.
--
-- What the Director does in Quality is still bound by its rules: nobody
-- approves what they raised or prepared, a concession's Quality and
-- Engineering approvals are two people's, a person signs one column of a
-- plan's step, and column C stays with the client.
--
-- Rolled back by prisma/rollbacks/20260101000126_director_in_quality.sql.

ALTER TABLE "quality_plans" ADD COLUMN IF NOT EXISTS "approved_standing_in" BOOLEAN NOT NULL DEFAULT false;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "roles" r, "permissions" p
WHERE r."name"::text = 'DIRECTOR'
  AND p."code" IN ('manage:quality', 'contribute:quality')
ON CONFLICT DO NOTHING;

ALTER TABLE "data_pack_index_sign_offs" DROP CONSTRAINT IF EXISTS "data_pack_index_sign_offs_role_check";
ALTER TABLE "data_pack_index_sign_offs" ADD CONSTRAINT "data_pack_index_sign_offs_role_check" CHECK (
  ("party" = 'QUALITY' AND "signer_role" IN ('QUALITY_ENGINEER', 'DIRECTOR'))
  OR ("party" = 'WORKSHOP' AND "signer_role" IN ('WORKSHOP_MANAGER', 'DIRECTOR'))
);
