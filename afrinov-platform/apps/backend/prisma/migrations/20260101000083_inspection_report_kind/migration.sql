-- The Dimensional Inspection Report as a kind of quality record (ADR-054). On its
-- own, as Postgres can't use a new enum value in the transaction that adds it.
ALTER TYPE "QualityRecordKind" ADD VALUE IF NOT EXISTS 'INSPECTION_REPORT';
