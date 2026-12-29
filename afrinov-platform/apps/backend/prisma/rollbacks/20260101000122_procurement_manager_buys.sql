-- Rollback of 20260101000122_procurement_manager_buys.
--
-- Takes the buyer's permissions, Stores orders and deliveries back off the
-- Procurement Manager, who signs orders and sees them as before. Orders,
-- suppliers and items they made stay as they are.
--
-- Roll back (from apps/backend, with DATABASE_URL set as for a deploy):
--
--   npx prisma db execute --file prisma/rollbacks/20260101000122_procurement_manager_buys.sql
--
-- Prisma still lists the migration as applied afterwards, so put it back with
-- its own script before running a version that has it:
--
--   npx prisma db execute --file prisma/migrations/20260101000122_procurement_manager_buys/migration.sql
--
-- Safe to run twice. integration/procurement-manager.real-http.test.ts runs it
-- inside a transaction it then undoes.
DELETE FROM "role_permissions"
WHERE "role_id" IN (SELECT "id" FROM "roles" WHERE "name"::text = 'PROCUREMENT_MANAGER')
  AND "permission_id" IN (
    SELECT "id" FROM "permissions" WHERE "code" IN (
      'create:material', 'edit:unit_cost', 'create:supplier', 'edit:supplier',
      'create:purchase_order', 'submit:purchase_order', 'cancel:purchase_order', 'close:purchase_order',
      'order:stores_stock', 'view:goods_receipt', 'manage:projects'
    )
  );
