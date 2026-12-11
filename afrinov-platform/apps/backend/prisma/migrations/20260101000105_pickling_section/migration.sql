-- The Pickling and passivation section for quality records: the treatment
-- certificate and its passivation test, filed under the index's "Pickle and
-- passivate" item. On its own, as Postgres can't use a new enum value in the
-- transaction that adds it (migration 106 uses it). Placed after NDE, where
-- pickling falls in the job.
ALTER TYPE "QualityDocumentSection" ADD VALUE IF NOT EXISTS 'PICKLING' AFTER 'NDE';
