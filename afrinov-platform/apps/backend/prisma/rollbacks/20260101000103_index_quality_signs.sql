-- Rollback of 20260101000103_index_quality_signs.
--
-- An index signed by Afrinov Quality alone (no Workshop sign-off, no signed
-- copy uploaded) is a draft again, awaiting the Workshop as under ADR-071, and
-- the latest index it superseded on that project is signed again. This also
-- returns to draft any index signed by Quality alone after migration 103, as
-- the code it goes back to signs only with the Workshop. No stock data is
-- touched.

CREATE TEMP TABLE "quality_only_signed" ON COMMIT DROP AS
SELECT i."id", i."project_number", i."revision"
FROM "data_pack_indexes" i
WHERE i."status" = 'SIGNED' AND i."signed_uploaded_at" IS NULL
  AND EXISTS (SELECT 1 FROM "data_pack_index_sign_offs" o WHERE o."index_id" = i."id" AND o."party" = 'QUALITY')
  AND NOT EXISTS (SELECT 1 FROM "data_pack_index_sign_offs" o WHERE o."index_id" = i."id" AND o."party" = 'WORKSHOP');

UPDATE "data_pack_indexes" SET "status" = 'DRAFT', "updated_at" = CURRENT_TIMESTAMP
WHERE "id" IN (SELECT "id" FROM "quality_only_signed");

UPDATE "data_pack_indexes" AS p SET "status" = 'SIGNED', "updated_at" = CURRENT_TIMESTAMP
FROM "quality_only_signed" q
WHERE p."project_number" = q."project_number" AND p."status" = 'SUPERSEDED'
  AND p."revision" = (
    SELECT max(x."revision") FROM "data_pack_indexes" x
    WHERE x."project_number" = q."project_number" AND x."status" = 'SUPERSEDED' AND x."revision" < q."revision"
  );
