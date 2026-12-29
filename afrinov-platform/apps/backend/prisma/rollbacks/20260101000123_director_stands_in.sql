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
-- It takes back only the codes migration 123 gave (every code there was then,
-- less Admin's own, Quality's and what the Director held already), so a code
-- added later, or Quality's from migration 126 (rolled back first), stays.
--
-- Safe to run twice. integration/director-stands-in.real-http.test.ts runs it
-- inside a transaction it then undoes.
DELETE FROM "role_permissions"
WHERE "role_id" IN (SELECT "id" FROM "roles" WHERE "name"::text = 'DIRECTOR')
  AND "permission_id" IN (
    SELECT "id" FROM "permissions" WHERE "code" IN (
      'create:material', 'edit:material', 'edit:unit_cost', 'create:location', 'edit:location', 'delete:location',
      'manage:location_status', 'create:supplier', 'edit:supplier', 'create:purchase_order', 'submit:purchase_order',
      'cancel:purchase_order', 'receive:purchase_order', 'close:purchase_order', 'order:stores_stock', 'approve:stores_order',
      'view:goods_receipt', 'receive:inventory', 'issue:inventory', 'transfer:inventory', 'adjust:inventory', 'approve:write_off',
      'checkout:tool', 'checkin:tool', 'extend:tool_loan', 'view:users', 'manage:projects', 'close:project',
      'manage:project_schedule', 'manage:recipients', 'manage:sales_rfq', 'manage:labour_rates',
      'reverse:inventory_transaction', 'manage:data_exceptions', 'record:time', 'load:clock_times'
    )
  );
