-- Rollback of 20260101000106_index_template_names.
--
-- The built-in index's item named "Concession Report" again, and "Pickle and
-- passivate" with no section. Projects' indexes drafted in between keep what
-- they were drafted with. Migration 105's section stays (an enum value can't be
-- dropped). No stock data is touched.

UPDATE "data_pack_index_template_items"
SET "name" = 'Concession Report', "updated_at" = CURRENT_TIMESTAMP
WHERE "name" = 'Concession, Non-Conformance and Technical Query Reports';

UPDATE "data_pack_index_template_items"
SET "default_section" = NULL, "updated_at" = CURRENT_TIMESTAMP
WHERE "name" = 'Pickle and passivate' AND "default_section" = 'PICKLING';
