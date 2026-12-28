-- The Procurement Manager does all of Procurement (Role Access and Permissions,
-- Phase 2; owner, 28 Dec 2026). They keep signing orders, and now hold the
-- buyer's permissions too: raising, submitting, cancelling and closing project
-- orders and RFQs, suppliers, adding an item from an order line, unit costs and
-- projects. They raise Stores orders (order:stores_stock) and see deliveries
-- (view:goods_receipt), but don't book stock in: receive:inventory stays with
-- the store and the buyer.
--
-- Nobody signs an order they raised (po-approval.ts): one the Procurement
-- Manager raises is signed by the CEO or the Workshop Manager standing in, a
-- Stores order by the Workshop Manager.
--
-- Rolled back by prisma/rollbacks/20260101000122_procurement_manager_buys.sql.

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "roles" r, "permissions" p
WHERE r."name"::text = 'PROCUREMENT_MANAGER'
  AND p."code" IN (
    'create:material', 'edit:unit_cost', 'create:supplier', 'edit:supplier',
    'create:purchase_order', 'submit:purchase_order', 'cancel:purchase_order', 'close:purchase_order',
    'order:stores_stock', 'view:goods_receipt', 'manage:projects'
  )
ON CONFLICT DO NOTHING;
