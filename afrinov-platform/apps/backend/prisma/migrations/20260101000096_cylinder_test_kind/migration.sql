-- The Hydraulic Cylinder Test Report Sheet as a kind of quality record
-- (ADR-065). On its own, as Postgres can't use a new enum value in the
-- transaction that adds it.
ALTER TYPE "QualityRecordKind" ADD VALUE IF NOT EXISTS 'CYLINDER_TEST';
