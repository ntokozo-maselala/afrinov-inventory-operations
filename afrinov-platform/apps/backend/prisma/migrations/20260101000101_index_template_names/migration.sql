-- The built-in index's defaults (migration 82), put right:
-- - the item for concessions, NCRs and technical queries named for all three,
--   not "Concession Report", which hid the NCRs and technical queries filed
--   under it from the client reading the index;
-- - "Pickle and passivate" takes records of the Pickling and passivation
--   section (migration 100); before, nothing could reach it but a record filed
--   under it by hand.
-- Only the default changes: each project's index keeps what it was drafted or
-- signed with, and a new draft takes these. Data only, no schema.

UPDATE "data_pack_index_template_items"
SET "name" = 'Concession, Non-Conformance and Technical Query Reports', "updated_at" = CURRENT_TIMESTAMP
WHERE "name" = 'Concession Report';

UPDATE "data_pack_index_template_items"
SET "default_section" = 'PICKLING', "updated_at" = CURRENT_TIMESTAMP
WHERE "name" = 'Pickle and passivate' AND "default_section" IS NULL;
