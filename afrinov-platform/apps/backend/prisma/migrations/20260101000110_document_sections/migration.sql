-- The data pack's document sections become one list for every project (ADR-079),
-- in place of the fixed QualityDocumentSection type: the eleven sections it had,
-- in the same order, and any added since by Quality or the workshop while filing.
-- A section is retired, never deleted, while a record or an index item names it.
-- A record's section and a default index item's section name one by its code;
-- an index's own items (JSON in data_pack_indexes.items) are checked by the service.
CREATE TABLE "quality_document_sections" (
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retired_at" TIMESTAMP(3),

    CONSTRAINT "quality_document_sections_pkey" PRIMARY KEY ("code"),
    CONSTRAINT "quality_document_sections_code_check" CHECK ("code" ~ '^[A-Z][A-Z0-9_]{0,59}$'),
    CONSTRAINT "quality_document_sections_label_check" CHECK (length(btrim("label")) BETWEEN 1 AND 80),
    -- Retired when, and only when, it isn't offered.
    CONSTRAINT "quality_document_sections_retired_check" CHECK ("active" = ("retired_at" IS NULL))
);

-- "Hardness reports" and "hardness Reports " are the same section.
CREATE UNIQUE INDEX "quality_document_sections_label_ci_key" ON "quality_document_sections" (lower(btrim("label")));

INSERT INTO "quality_document_sections" ("code", "label", "position") VALUES
    ('DRAWING', 'Drawings', 1),
    ('MATERIAL_CERTIFICATE', 'Material certificates', 2),
    ('WELDING', 'Welder qualifications, WPS and PQR', 3),
    ('NDE', 'NDE reports and procedures', 4),
    ('PICKLING', 'Pickling and passivation', 5),
    ('INSPECTION', 'Visual and dimensional reports', 6),
    ('STRESS_RELIEF', 'Stress relieve reports', 7),
    ('TEST', 'Trial assembly and test reports', 8),
    ('CLIENT_SIGNED', 'Client signed copies', 9),
    ('PICTURE', 'Pictures', 10),
    ('OTHER', 'Other', 11);

ALTER TABLE "quality_records" ALTER COLUMN "section" TYPE TEXT USING "section"::text;
ALTER TABLE "data_pack_index_template_items" ALTER COLUMN "default_section" TYPE TEXT USING "default_section"::text;

ALTER TABLE "quality_records" ADD CONSTRAINT "quality_records_section_fkey"
    FOREIGN KEY ("section") REFERENCES "quality_document_sections"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "data_pack_index_template_items" ADD CONSTRAINT "data_pack_index_template_items_default_section_fkey"
    FOREIGN KEY ("default_section") REFERENCES "quality_document_sections"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

DROP TYPE "QualityDocumentSection";
