-- ADR-070: the data pack index signed off in the system. The Quality Engineer
-- signs off as Afrinov Quality, which locks the draft; then the Workshop
-- Manager, or the Director standing in, signs off as Afrinov Workshop, which
-- signs it. Two different people. Each sign-off keeps the signer's name and
-- role as they were, an optional remark, and a SHA-256 of the items they saw.
-- The Workshop Manager may send a draft back, saying what to change, which
-- takes back Quality's sign-off. A signed copy uploaded (ADR-053) still signs
-- an index, for a client who asks for one signed on paper.

-- A signed or superseded index has its whole signed copy, or, signed off in
-- the system, none at all (its sign-offs are the record); a draft has none.
ALTER TABLE "data_pack_indexes" DROP CONSTRAINT "data_pack_indexes_signed_check";
ALTER TABLE "data_pack_indexes" ADD CONSTRAINT "data_pack_indexes_signed_check" CHECK (
  ("status" = 'DRAFT' AND "signed_data" IS NULL AND "signed_uploaded_at" IS NULL AND "signed_file_name" IS NULL
   AND "signed_content_type" IS NULL AND "signed_size" IS NULL AND "signed_uploaded_by_id" IS NULL)
  OR ("status" <> 'DRAFT' AND "signed_data" IS NOT NULL AND "signed_uploaded_at" IS NOT NULL AND "signed_file_name" IS NOT NULL
      AND "signed_uploaded_by_id" IS NOT NULL AND "signed_size" IS NOT NULL AND "signed_size" > 0 AND "signed_size" <= 10485760
      AND "signed_content_type" IS NOT NULL AND "signed_content_type" IN ('application/pdf', 'image/jpeg', 'image/png'))
  OR ("status" <> 'DRAFT' AND "signed_data" IS NULL AND "signed_uploaded_at" IS NULL AND "signed_file_name" IS NULL
   AND "signed_content_type" IS NULL AND "signed_size" IS NULL AND "signed_uploaded_by_id" IS NULL));

ALTER TABLE "data_pack_indexes" ADD COLUMN "sent_back_note" TEXT;
ALTER TABLE "data_pack_indexes" ADD COLUMN "sent_back_by_id" TEXT;
ALTER TABLE "data_pack_indexes" ADD COLUMN "sent_back_at" TIMESTAMP(3);
ALTER TABLE "data_pack_indexes" ADD CONSTRAINT "data_pack_indexes_sent_back_note_check" CHECK ("sent_back_note" IS NULL OR char_length(btrim("sent_back_note")) BETWEEN 1 AND 1000);
-- Sent back with what to change and when, both or neither.
ALTER TABLE "data_pack_indexes" ADD CONSTRAINT "data_pack_indexes_sent_back_pair_check" CHECK (("sent_back_note" IS NULL) = ("sent_back_at" IS NULL));
ALTER TABLE "data_pack_indexes" ADD CONSTRAINT "data_pack_indexes_sent_back_by_id_fkey" FOREIGN KEY ("sent_back_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "data_pack_index_sign_offs" (
    "id" TEXT NOT NULL,
    "index_id" TEXT NOT NULL,
    "party" TEXT NOT NULL,
    "signed_by_id" TEXT NOT NULL,
    "signer_name" TEXT NOT NULL,
    "signer_role" TEXT NOT NULL,
    "remark" TEXT,
    "items_hash" TEXT NOT NULL,
    "signed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "data_pack_index_sign_offs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "data_pack_index_sign_offs_party_check" CHECK ("party" IN ('QUALITY', 'WORKSHOP')),
    CONSTRAINT "data_pack_index_sign_offs_role_check" CHECK (
      ("party" = 'QUALITY' AND "signer_role" = 'QUALITY_ENGINEER')
      OR ("party" = 'WORKSHOP' AND "signer_role" IN ('WORKSHOP_MANAGER', 'DIRECTOR'))
    ),
    CONSTRAINT "data_pack_index_sign_offs_remark_check" CHECK ("remark" IS NULL OR char_length(btrim("remark")) BETWEEN 1 AND 500),
    CONSTRAINT "data_pack_index_sign_offs_hash_check" CHECK ("items_hash" ~ '^[0-9a-f]{64}$')
);

-- CreateIndex: one sign-off per index and party.
CREATE UNIQUE INDEX "data_pack_index_sign_offs_index_id_party_key" ON "data_pack_index_sign_offs"("index_id", "party");

-- CreateIndex
CREATE INDEX "data_pack_index_sign_offs_signed_by_id_idx" ON "data_pack_index_sign_offs"("signed_by_id");

-- AddForeignKey
ALTER TABLE "data_pack_index_sign_offs" ADD CONSTRAINT "data_pack_index_sign_offs_index_id_fkey" FOREIGN KEY ("index_id") REFERENCES "data_pack_indexes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_pack_index_sign_offs" ADD CONSTRAINT "data_pack_index_sign_offs_signed_by_id_fkey" FOREIGN KEY ("signed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
