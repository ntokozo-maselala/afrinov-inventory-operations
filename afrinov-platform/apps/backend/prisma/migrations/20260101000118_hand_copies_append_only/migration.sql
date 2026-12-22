-- The scans of a plan signed by hand are only added (ADR-085): the latest is the plan
-- as signed, and the ones before it stay as they were uploaded. As for the step
-- send-backs (migrations 112 and 114), a row trigger refuses an UPDATE, and a DELETE
-- while the plan is still there, and a statement trigger refuses a TRUNCATE. A scan
-- goes only with its plan, which now takes its scans with it.
ALTER TABLE "quality_plan_hand_copies" DROP CONSTRAINT "quality_plan_hand_copies_plan_id_fkey";
ALTER TABLE "quality_plan_hand_copies" ADD CONSTRAINT "quality_plan_hand_copies_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "quality_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION "quality_plan_hand_copies_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF TG_OP = 'UPDATE' OR EXISTS (SELECT 1 FROM "quality_plans" WHERE "id" = OLD."plan_id") THEN RAISE EXCEPTION 'quality_plan_hand_copies rows are only added' USING ERRCODE = '23514'; END IF; RETURN OLD; END $$;

CREATE TRIGGER "quality_plan_hand_copies_append_only"
  BEFORE UPDATE OR DELETE ON "quality_plan_hand_copies"
  FOR EACH ROW EXECUTE FUNCTION "quality_plan_hand_copies_append_only"();

CREATE OR REPLACE FUNCTION "quality_plan_hand_copies_no_truncate"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'quality_plan_hand_copies rows are only added' USING ERRCODE = '23514'; END $$;

CREATE TRIGGER "quality_plan_hand_copies_no_truncate"
  BEFORE TRUNCATE ON "quality_plan_hand_copies"
  FOR EACH STATEMENT EXECUTE FUNCTION "quality_plan_hand_copies_no_truncate"();
