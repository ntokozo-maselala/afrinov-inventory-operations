-- ADR-089: the Water Flow Test Report Sheet, a flow test of water-cooled
-- equipment prepared from a request for inspection that ticks Flow test. On its
-- own, as Postgres can't use a new enum value in the transaction that adds it
-- (migration 120 uses it).
ALTER TYPE "QualityRecordKind" ADD VALUE IF NOT EXISTS 'FLOW_TEST';
