-- Rollback of 20260101000108_index_quality_signs.
--
-- An index signed by Afrinov Quality alone (no Workshop sign-off, no signed
-- copy uploaded) is a draft again, awaiting the Workshop as under ADR-071, and
-- the latest index before it on that project with a Workshop sign-off or a
-- signed copy uploaded is signed again; one Quality signed alone stays
-- superseded. This also returns to draft any index signed by Quality alone after migration 108, as
-- the code it goes back to signs only with the Workshop. No stock data is
-- touched.

DROP TABLE IF EXISTS pg_temp."quality_only_signed";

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
      AND (x."signed_uploaded_at" IS NOT NULL
        OR EXISTS (SELECT 1 FROM "data_pack_index_sign_offs" w WHERE w."index_id" = x."id" AND w."party" = 'WORKSHOP'))
  );
