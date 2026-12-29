-- The Project Manager's role (ADR-093; Role Access and Permissions, Phase 4).
-- On its own, as Postgres can't use a new enum value in the transaction that
-- adds it; the next migration adds the role and its permissions.
ALTER TYPE "RoleName" ADD VALUE IF NOT EXISTS 'PROJECT_MANAGER';
