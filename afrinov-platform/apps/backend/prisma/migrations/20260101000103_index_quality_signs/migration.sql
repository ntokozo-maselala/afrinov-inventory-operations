-- ADR-075: the data pack index is approved by the Quality Engineer alone.
--
-- Afrinov Quality's sign-off now signs the index. A draft Quality had already
-- signed off under ADR-071, waiting only for the Workshop, is signed by it
-- here, and the index signed before it on that project is superseded, as the
-- app does when it signs one. Workshop sign-offs given before stay on the
-- indexes they signed. Data only; no stock data is touched.

-- First the index each such draft replaces: one signed index per project.
UPDATE "data_pack_indexes" AS s
SET "status" = 'SUPERSEDED', "updated_at" = CURRENT_TIMESTAMP
WHERE s."status" = 'SIGNED'
  AND EXISTS (
    SELECT 1 FROM "data_pack_indexes" d
    JOIN "data_pack_index_sign_offs" o ON o."index_id" = d."id" AND o."party" = 'QUALITY'
    WHERE d."project_number" = s."project_number" AND d."status" = 'DRAFT'
  );

UPDATE "data_pack_indexes" AS d
SET "status" = 'SIGNED', "updated_at" = CURRENT_TIMESTAMP
WHERE d."status" = 'DRAFT'
  AND EXISTS (SELECT 1 FROM "data_pack_index_sign_offs" o WHERE o."index_id" = d."id" AND o."party" = 'QUALITY');
