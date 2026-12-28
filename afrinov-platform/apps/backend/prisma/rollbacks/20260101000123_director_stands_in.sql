-- Rollback of 20260101000123_director_stands_in (ADR-092).
--
-- Gives the Director back only what they held before: signing project orders,
-- approving project issues, Sales prices and time, accepting a budget, and
-- seeing orders, Sales RFQs, quality plans, budgets, time, who is busy and
-- reports. Nothing they did while standing in is touched.
--
-- Roll back the code with it: stand-ins.ts names the Director as a stand-in
-- signer on the Procurement Manager's step, which needs approve:stores_order
-- for a Stores order.
--
-- Roll back (from apps/backend, with DATABASE_URL set as for a deploy):
--
--   npx prisma db execute --file prisma/rollbacks/20260101000123_director_stands_in.sql
--
-- Prisma still lists the migration as applied afterwards, so put it back with
-- its own script before running a version that has it:
--
--   npx prisma db execute --file prisma/migrations/20260101000123_director_stands_in/migration.sql
--
-- Safe to run twice. integration/director-stands-in.real-http.test.ts runs it
-- inside a transaction it then undoes.
DELETE FROM "role_permissions"
WHERE "role_id" IN (SELECT "id" FROM "roles" WHERE "name"::text = 'DIRECTOR')
  AND "permission_id" IN (
    SELECT "id" FROM "permissions" WHERE "code" NOT IN (
      'approve:purchase_order', 'approve:project_issue', 'view:purchase_order', 'view:sales_rfq', 'approve:sales_rfq',
      'view:quality', 'view:reports', 'view:project_budget', 'accept:project_budget', 'approve:time', 'view:time', 'view:workload'
    )
  );
