-- Whoever changed what a purchase order is signed for doesn't sign it (ADR-096).
-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "changed_by_ids" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- The orders still open take theirs from the audit log: every change of money or
-- signed terms since the last approval. A change logged in the same millisecond
-- as the approval counts, as which came first isn't known. An order approved by
-- submitting it with approval switched off (PO_SUBMIT_AUTO_APPROVE) was signed by
-- nobody, so that is no approval here. Orders past signing need none.
UPDATE "purchase_orders" po
SET "changed_by_ids" = c.ids
FROM (
  SELECT a."entity_id", array_agg(DISTINCT a."actor_id") AS ids
  FROM "audit_log_entries" a
  WHERE a."entity_type" = 'PurchaseOrder' AND a."action" = 'UPDATE' AND a."actor_id" IS NOT NULL
    AND a."after" ?| ARRAY['unitPrices', 'discounts', 'vatRate',
      'paymentTerms', 'paymentMilestone', 'settlementDiscount', 'penaltiesApply', 'projectNumber',
      'deliveryMethod', 'deliveryTo', 'deliveryAddress', 'deliveryCountry', 'shippingTerms']
    AND a."created_at" >= COALESCE((
      SELECT max(p."created_at") FROM "audit_log_entries" p
      WHERE p."entity_type" = 'PurchaseOrder' AND p."entity_id" = a."entity_id" AND p."action" = 'PO_APPROVE'), '-infinity')
  GROUP BY a."entity_id"
) c
WHERE c."entity_id" = po."id" AND po."status" IN ('DRAFT', 'PENDING_APPROVAL', 'APPROVED');
