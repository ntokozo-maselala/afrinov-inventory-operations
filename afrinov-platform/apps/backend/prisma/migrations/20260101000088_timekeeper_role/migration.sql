-- The timekeeper's role (ADR-060): records each worker's day for the Workshop
-- Manager to approve. On its own, as Postgres can't use a new enum value in
-- the transaction that adds it; the next migration grants it its permissions.
ALTER TYPE "RoleName" ADD VALUE IF NOT EXISTS 'TIMEKEEPER';
