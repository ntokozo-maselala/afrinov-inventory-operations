-- Rollback of 20260101000081_data_pack_index (ADR-052).
--
-- Drops the default index, every project's index and its signed copy, the
-- index item a record is filed under and the index a pack was built from.
-- Records, packs and their files stay; the application before this version
-- builds packs from its fixed sections. No stock data is touched. Download a
-- signed index first if it is needed.
--
-- Roll back (from apps/backend, with DATABASE_URL set as for a deploy):
--
--   npx prisma db execute --file prisma/rollbacks/20260101000081_data_pack_index.sql
--
-- Roll back 86, 85, 84 and 83 first, and this before 80, 79 and 76. Prisma still lists the migration
-- as applied afterwards, so put it back with its own script before running a
-- version that has it:
--
--   npx prisma db execute --file prisma/migrations/20260101000081_data_pack_index/migration.sql
--
-- Safe to run twice. integration/data-pack-index.real-http.test.ts runs it
-- inside a transaction it then undoes.
ALTER TABLE "data_packs" DROP CONSTRAINT IF EXISTS "data_packs_index_id_fkey";
ALTER TABLE "data_packs" DROP COLUMN IF EXISTS "index_id";
ALTER TABLE "quality_records" DROP COLUMN IF EXISTS "index_item_key";
DROP TABLE IF EXISTS "data_pack_indexes";
DROP TABLE IF EXISTS "data_pack_index_template_items";
DROP TYPE IF EXISTS "DataPackIndexStatus";
