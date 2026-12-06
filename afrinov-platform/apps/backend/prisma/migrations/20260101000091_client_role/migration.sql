-- A client's person (ADR-061): signs column C of the Quality Control Plans of
-- the projects an Admin gives them, and sees nothing else. On its own, as
-- Postgres can't use a new enum value in the transaction that adds it; the next
-- migration adds the role's row. There is no rollback: Postgres can't remove an
-- enum value, and nothing holds it once 88 is rolled back.
ALTER TYPE "RoleName" ADD VALUE IF NOT EXISTS 'CLIENT';
