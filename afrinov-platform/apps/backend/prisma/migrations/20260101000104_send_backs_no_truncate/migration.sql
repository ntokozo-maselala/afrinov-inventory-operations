-- ADR-073: the send-backs of plan steps are only added (migration 102). Its
-- row trigger refuses an UPDATE or a direct DELETE, but row triggers don't fire
-- on TRUNCATE, which would empty the history at once; this statement trigger
-- refuses it too. A step's own deletion still takes its rows (the cascade).
-- No stock data is touched.

-- On one line, as the rollback tests split statements at a line-ending semicolon.
CREATE OR REPLACE FUNCTION "quality_step_send_backs_no_truncate"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'quality_step_send_backs rows are only added' USING ERRCODE = '23514'; END $$;

CREATE TRIGGER "quality_step_send_backs_no_truncate"
  BEFORE TRUNCATE ON "quality_step_send_backs"
  FOR EACH STATEMENT EXECUTE FUNCTION "quality_step_send_backs_no_truncate"();
