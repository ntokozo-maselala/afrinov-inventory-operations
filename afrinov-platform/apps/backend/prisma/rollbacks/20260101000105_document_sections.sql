-- Rollback of 20260101000105_document_sections.
--
-- Puts the fixed QualityDocumentSection type back. A record naming a section
-- added since (not one of the eleven) goes to OTHER, and a default index item
-- naming one loses it, as the type has no place for them; the sections table
-- then goes. An index's own items (JSON) keep the code they name, which the
-- service of before refuses only when that index is next saved. Done in the
-- column change itself, not by an UPDATE first, so the records' deferred
-- constraint triggers (migration 87) leave no events pending before the ALTER.
-- No stock data is touched.

CREATE TYPE "QualityDocumentSection" AS ENUM ('DRAWING', 'MATERIAL_CERTIFICATE', 'WELDING', 'NDE', 'PICKLING', 'INSPECTION', 'STRESS_RELIEF', 'TEST', 'CLIENT_SIGNED', 'PICTURE', 'OTHER');

ALTER TABLE "quality_records" DROP CONSTRAINT IF EXISTS "quality_records_section_fkey";
ALTER TABLE "data_pack_index_template_items" DROP CONSTRAINT IF EXISTS "data_pack_index_template_items_default_section_fkey";

ALTER TABLE "quality_records" ALTER COLUMN "section" TYPE "QualityDocumentSection" USING (
    CASE WHEN "section" IS NULL THEN NULL
         WHEN "section" IN ('DRAWING', 'MATERIAL_CERTIFICATE', 'WELDING', 'NDE', 'PICKLING', 'INSPECTION', 'STRESS_RELIEF', 'TEST', 'CLIENT_SIGNED', 'PICTURE', 'OTHER') THEN "section"
         ELSE 'OTHER' END
)::"QualityDocumentSection";
ALTER TABLE "data_pack_index_template_items" ALTER COLUMN "default_section" TYPE "QualityDocumentSection" USING (
    CASE WHEN "default_section" IN ('DRAWING', 'MATERIAL_CERTIFICATE', 'WELDING', 'NDE', 'PICKLING', 'INSPECTION', 'STRESS_RELIEF', 'TEST', 'CLIENT_SIGNED', 'PICTURE', 'OTHER') THEN "default_section" END
)::"QualityDocumentSection";

DROP TABLE IF EXISTS "quality_document_sections";
