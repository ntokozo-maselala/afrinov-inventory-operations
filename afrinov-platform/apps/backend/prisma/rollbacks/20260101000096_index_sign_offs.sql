-- Rollback of 20260101000096_index_sign_offs (ADR-070).
--
-- Drops the sign-offs given in the system and the send-back notes. An index
-- signed in the system stays SIGNED but loses who signed it: print each one
-- first to keep the names on paper, or upload a signed copy. No stock data is
-- touched.

DROP TABLE IF EXISTS "data_pack_index_sign_offs";
ALTER TABLE "data_pack_indexes" DROP CONSTRAINT IF EXISTS "data_pack_indexes_sent_back_by_id_fkey";
ALTER TABLE "data_pack_indexes" DROP CONSTRAINT IF EXISTS "data_pack_indexes_sent_back_pair_check";
ALTER TABLE "data_pack_indexes" DROP CONSTRAINT IF EXISTS "data_pack_indexes_sent_back_note_check";
ALTER TABLE "data_pack_indexes" DROP COLUMN IF EXISTS "sent_back_at";
ALTER TABLE "data_pack_indexes" DROP COLUMN IF EXISTS "sent_back_by_id";
ALTER TABLE "data_pack_indexes" DROP COLUMN IF EXISTS "sent_back_note";
-- Migration 87's rule again: a signed index has its signed copy. NOT VALID, so
-- an index already signed off in the system doesn't stop the rollback; it is
-- held to the rule from its next change.
ALTER TABLE "data_pack_indexes" DROP CONSTRAINT IF EXISTS "data_pack_indexes_signed_check";
ALTER TABLE "data_pack_indexes" ADD CONSTRAINT "data_pack_indexes_signed_check" CHECK (
  ("status" = 'DRAFT' AND "signed_data" IS NULL AND "signed_uploaded_at" IS NULL AND "signed_file_name" IS NULL
   AND "signed_content_type" IS NULL AND "signed_size" IS NULL AND "signed_uploaded_by_id" IS NULL)
  OR ("status" <> 'DRAFT' AND "signed_data" IS NOT NULL AND "signed_uploaded_at" IS NOT NULL AND "signed_file_name" IS NOT NULL
      AND "signed_uploaded_by_id" IS NOT NULL AND "signed_size" IS NOT NULL AND "signed_size" > 0 AND "signed_size" <= 10485760
      AND "signed_content_type" IS NOT NULL AND "signed_content_type" IN ('application/pdf', 'image/jpeg', 'image/png'))) NOT VALID;
