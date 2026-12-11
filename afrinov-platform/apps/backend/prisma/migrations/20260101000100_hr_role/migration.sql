-- HR's role (ADR-073): loads clock times from the clocking system. On its own,
-- as Postgres can't use a new enum value in the transaction that adds it; the
-- next migration grants it its permissions.
ALTER TYPE "RoleName" ADD VALUE IF NOT EXISTS 'HR';
