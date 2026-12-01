-- The data pack index (ADR-052): a default template, each project's index and its
-- signed copy, the index item a record is filed under, and the index a pack used.

-- CreateEnum
CREATE TYPE "DataPackIndexStatus" AS ENUM ('DRAFT', 'SIGNED', 'SUPERSEDED');

-- AlterTable
ALTER TABLE "data_packs" ADD COLUMN     "index_id" TEXT;

-- AlterTable
ALTER TABLE "quality_records" ADD COLUMN     "index_item_key" TEXT;

-- CreateTable
CREATE TABLE "data_pack_index_template_items" (
    "id" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "fixed" TEXT,
    "default_section" "QualityDocumentSection",
    "default_kinds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updated_by_id" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "data_pack_index_template_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "data_pack_index_template_items_check" CHECK ("position" >= 1 AND ("fixed" IS NULL OR "fixed" IN ('INDEX', 'QCP')))
);

-- CreateTable
CREATE TABLE "data_pack_indexes" (
    "id" TEXT NOT NULL,
    "project_number" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "status" "DataPackIndexStatus" NOT NULL DEFAULT 'DRAFT',
    "items" JSONB NOT NULL,
    "created_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "signed_file_name" TEXT,
    "signed_content_type" TEXT,
    "signed_size" INTEGER,
    "signed_data" BYTEA,
    "signed_uploaded_by_id" TEXT,
    "signed_uploaded_at" TIMESTAMP(3),

    CONSTRAINT "data_pack_indexes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "data_pack_indexes_revision_check" CHECK ("revision" >= 0),
    -- A signed or superseded index has its signed copy; a draft has none.
    CONSTRAINT "data_pack_indexes_signed_check" CHECK (
      ("status" = 'DRAFT' AND "signed_data" IS NULL AND "signed_uploaded_at" IS NULL)
      OR ("status" <> 'DRAFT' AND "signed_data" IS NOT NULL AND "signed_uploaded_at" IS NOT NULL AND "signed_file_name" IS NOT NULL
          AND "signed_size" > 0 AND "signed_size" <= 10485760 AND "signed_content_type" IN ('application/pdf', 'image/jpeg', 'image/png')))
);

-- CreateIndex
CREATE UNIQUE INDEX "data_pack_index_template_items_position_key" ON "data_pack_index_template_items"("position");

-- CreateIndex
CREATE UNIQUE INDEX "data_pack_indexes_project_number_revision_key" ON "data_pack_indexes"("project_number", "revision");

-- One draft and one signed index per project at most: a revision is drafted
-- beside the signed index and supersedes it once signed.
CREATE UNIQUE INDEX "data_pack_indexes_one_draft_key" ON "data_pack_indexes"("project_number") WHERE "status" = 'DRAFT';
CREATE UNIQUE INDEX "data_pack_indexes_one_signed_key" ON "data_pack_indexes"("project_number") WHERE "status" = 'SIGNED';

-- AddForeignKey
ALTER TABLE "data_packs" ADD CONSTRAINT "data_packs_index_id_fkey" FOREIGN KEY ("index_id") REFERENCES "data_pack_indexes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_pack_index_template_items" ADD CONSTRAINT "data_pack_index_template_items_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_pack_indexes" ADD CONSTRAINT "data_pack_indexes_project_number_fkey" FOREIGN KEY ("project_number") REFERENCES "projects"("project_number") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_pack_indexes" ADD CONSTRAINT "data_pack_indexes_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_pack_indexes" ADD CONSTRAINT "data_pack_indexes_signed_uploaded_by_id_fkey" FOREIGN KEY ("signed_uploaded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- The default index, as AFRI-1404's (AFRI-02A-0000-06-05-01 Index.docx): the
-- Quality Engineer changes it under Quality; each project's index starts from it.
INSERT INTO "data_pack_index_template_items" ("id", "position", "name", "fixed", "default_section", "default_kinds", "updated_at")
SELECT gen_random_uuid()::text, v.position, v.name, v.fixed, v.section::"QualityDocumentSection", v.kinds, CURRENT_TIMESTAMP
FROM (VALUES
  (1, 'Index', 'INDEX', NULL, ARRAY[]::text[]),
  (2, 'QCP – Quality Control Plan', 'QCP', NULL, ARRAY[]::text[]),
  (3, 'Drawings', NULL, 'DRAWING', ARRAY[]::text[]),
  (4, 'Material Certificate', NULL, 'MATERIAL_CERTIFICATE', ARRAY[]::text[]),
  (5, 'Welder Qualifications', NULL, 'WELDING', ARRAY[]::text[]),
  (6, 'Dye Penetrant Test', NULL, 'NDE', ARRAY[]::text[]),
  (7, 'Pickle and passivate', NULL, NULL, ARRAY[]::text[]),
  (8, 'Final Assembly', NULL, 'TEST', ARRAY[]::text[]),
  (9, 'Concession Report', NULL, NULL, ARRAY['CONCESSION', 'NCR', 'TECHNICAL_QUERY']),
  (10, 'Inspection Reports', NULL, 'INSPECTION', ARRAY[]::text[]),
  (11, 'Certificate of Conformance', NULL, NULL, ARRAY['COC'])
) AS v(position, name, fixed, section, kinds)
WHERE NOT EXISTS (SELECT 1 FROM "data_pack_index_template_items");
