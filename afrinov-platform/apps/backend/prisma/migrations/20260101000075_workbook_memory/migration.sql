-- What the platform keeps of the stock workbook it replaced (ADR-048).
--
--  - materials.pack_size / pack_label: an item kept in a measured unit but
--    counted in packs (a 5 l tin kept in l, pack size 5, label "tin"), so the
--    import turns 1.5 tins into 7.5 l instead of refusing part of a tin.
--  - material_codes: each item's workbook Product IDs and the names it had, in
--    place of the free text the import wrote into description.
--  - location_aliases: each spelling of a place and the one location it means,
--    read by the import before it suggests a place for a spelling.
--  - data_exceptions: every default the import applied (negative stock taken
--    as 0, the first of two prices, an item put in "To be placed"), kept until
--    someone confirms it or fixes it.
--
-- Forward-only and additive: two nullable columns and three new tables; no
-- existing row changes. The checks below are ones Prisma can't describe.
-- Rollback: prisma/rollbacks/20260101000075_workbook_memory.sql.

-- AlterTable
ALTER TABLE "materials" ADD COLUMN     "pack_label" TEXT,
ADD COLUMN     "pack_size" DECIMAL(18,4);

-- CreateTable
CREATE TABLE "material_codes" (
    "id" TEXT NOT NULL,
    "material_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name_as_written" TEXT,
    "source" TEXT NOT NULL,
    "import_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "material_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "location_aliases" (
    "id" TEXT NOT NULL,
    "alias" TEXT NOT NULL,
    "location_id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "import_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "location_aliases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_exceptions" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "material_id" TEXT,
    "location_id" TEXT,
    "sheet" TEXT,
    "row" INTEGER,
    "product_id" TEXT,
    "item_name" TEXT,
    "detail" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "import_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMP(3),
    "resolved_by_id" TEXT,
    "resolution_note" TEXT,

    CONSTRAINT "data_exceptions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "material_codes_code_idx" ON "material_codes"("code");

-- CreateIndex
CREATE UNIQUE INDEX "material_codes_material_id_code_key" ON "material_codes"("material_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "location_aliases_alias_key" ON "location_aliases"("alias");

-- CreateIndex
CREATE INDEX "location_aliases_location_id_idx" ON "location_aliases"("location_id");

-- CreateIndex
CREATE INDEX "data_exceptions_status_idx" ON "data_exceptions"("status");

-- CreateIndex
CREATE INDEX "data_exceptions_material_id_idx" ON "data_exceptions"("material_id");

-- CreateIndex
CREATE INDEX "data_exceptions_import_id_idx" ON "data_exceptions"("import_id");

-- AddForeignKey
ALTER TABLE "material_codes" ADD CONSTRAINT "material_codes_material_id_fkey" FOREIGN KEY ("material_id") REFERENCES "materials"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "location_aliases" ADD CONSTRAINT "location_aliases_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_exceptions" ADD CONSTRAINT "data_exceptions_material_id_fkey" FOREIGN KEY ("material_id") REFERENCES "materials"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_exceptions" ADD CONSTRAINT "data_exceptions_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_exceptions" ADD CONSTRAINT "data_exceptions_resolved_by_id_fkey" FOREIGN KEY ("resolved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Checks (ADR-048).
ALTER TABLE "materials" ADD CONSTRAINT "materials_pack_size_positive" CHECK ("pack_size" IS NULL OR "pack_size" > 0);
ALTER TABLE "materials" ADD CONSTRAINT "materials_pack_size_with_label" CHECK (("pack_size" IS NULL) = ("pack_label" IS NULL));
ALTER TABLE "materials" ADD CONSTRAINT "materials_pack_label_not_blank" CHECK ("pack_label" IS NULL OR btrim("pack_label") <> '');
ALTER TABLE "material_codes" ADD CONSTRAINT "material_codes_code_not_blank" CHECK (btrim("code") <> '');
ALTER TABLE "location_aliases" ADD CONSTRAINT "location_aliases_alias_not_blank" CHECK (btrim("alias") <> '');
ALTER TABLE "data_exceptions" ADD CONSTRAINT "data_exceptions_status_check" CHECK ("status" IN ('OPEN', 'CONFIRMED', 'FIXED'));
ALTER TABLE "data_exceptions" ADD CONSTRAINT "data_exceptions_resolved_when_closed" CHECK (("status" = 'OPEN') = ("resolved_at" IS NULL));
