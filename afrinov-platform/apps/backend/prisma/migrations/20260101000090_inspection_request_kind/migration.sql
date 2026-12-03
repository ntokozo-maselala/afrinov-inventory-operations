-- The Request for Inspection (FORM-AFRI-QAS-008) as a kind of quality record
-- (ADR-062). On its own, as Postgres can't use a new enum value in the
-- transaction that adds it.
ALTER TYPE "QualityRecordKind" ADD VALUE IF NOT EXISTS 'INSPECTION_REQUEST';
