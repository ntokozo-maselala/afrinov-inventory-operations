-- Rollback of 20260101000112_client_invites (ADR-085).
--
-- Drops the invites to clients and the steps they named. The client accounts
-- made by accepting them stay, with their projects; with no invite left, each
-- may sign every column-C step still unsigned on their projects' plans, as a
-- person given a project by an Admin does (ADR-061). No stock data is touched.
--
-- Roll back (from apps/backend, with DATABASE_URL set as for a deploy):
--
--   npx prisma db execute --file prisma/rollbacks/20260101000112_client_invites.sql
--
-- Safe to run twice. integration/client-invites.real-http.test.ts runs it
-- inside a transaction it then undoes.
DROP TABLE IF EXISTS "quality_plan_client_invite_steps";
DROP TABLE IF EXISTS "quality_plan_client_invites";
