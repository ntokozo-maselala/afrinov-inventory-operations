-- The Supervisor's role (ADR-074, C-5): sees who is busy and the timesheets,
-- and changes nothing. On its own, as Postgres can't use a new enum value in
-- the transaction that adds it; the next migration grants it its permissions.
ALTER TYPE "RoleName" ADD VALUE IF NOT EXISTS 'SUPERVISOR';
