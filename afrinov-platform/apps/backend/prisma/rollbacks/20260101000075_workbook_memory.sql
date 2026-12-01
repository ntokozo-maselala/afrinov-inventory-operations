-- Rollback of 20260101000075_workbook_memory (ADR-048).
--
-- Drops what the platform kept of the stock workbook: the earlier item codes,
-- the spellings of places, the list of defaults to check, and the items' pack
-- sizes. No stock moves: the ledger and balances are untouched, and an item
-- that had a pack keeps its stock in its unit. What is lost is reference only
-- (the codes and spellings stay in the workbook; the open checks would need
-- listing again). Needed only when rolling the application back to a version
-- before this migration; the older version never reads any of it.
--
-- Roll back (from apps/backend, with DATABASE_URL set as for a deploy):
--
--   npx prisma db execute --file prisma/rollbacks/20260101000075_workbook_memory.sql
--
-- Prisma still lists the migration as applied afterwards, so put it back with
-- its own script before running a version that has it:
--
--   npx prisma db execute --file prisma/migrations/20260101000075_workbook_memory/migration.sql
--
-- Safe to run twice. integration/workbook-memory.real-http.test.ts runs it
-- inside a transaction it then undoes.
DROP TABLE IF EXISTS "data_exceptions";
DROP TABLE IF EXISTS "location_aliases";
DROP TABLE IF EXISTS "material_codes";
ALTER TABLE "materials" DROP CONSTRAINT IF EXISTS "materials_pack_label_not_blank";
ALTER TABLE "materials" DROP CONSTRAINT IF EXISTS "materials_pack_size_with_label";
ALTER TABLE "materials" DROP CONSTRAINT IF EXISTS "materials_pack_size_positive";
ALTER TABLE "materials" DROP COLUMN IF EXISTS "pack_label";
ALTER TABLE "materials" DROP COLUMN IF EXISTS "pack_size";
