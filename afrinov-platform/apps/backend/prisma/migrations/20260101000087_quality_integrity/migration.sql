-- Quality Control integrity (review of PR #226): what the services already keep
-- to, held by the database too.
--
-- An approved or superseded plan names who approved it as well as when. A
-- signed or superseded data pack index has every piece of its signed copy, and
-- who uploaded it; a draft has none. A quality record's step is on its own project's plan, and a
-- data pack's plan and index are its own project's: checked by constraint
-- triggers at commit, so a project number changed by ON UPDATE CASCADE is seen
-- once every table has it. Prisma doesn't model CHECK constraints or triggers,
-- so they aren't in schema.prisma. Since who approved a plan and who uploaded
-- a signed index are now required, their foreign keys restrict deleting that
-- user instead of setting the column to NULL, which the checks would refuse.
--
-- Each function is written on one line, so a semicolon ends a line only where a
-- statement ends and the rollback tests can split this script into statements.
-- The triggers name no columns, so no later rollback that drops a column (82
-- drops data_packs.index_id) is held up by them; still, roll 87 back first.

-- AlterTable
ALTER TABLE "quality_plans" DROP CONSTRAINT "quality_plans_approval_check";
ALTER TABLE "quality_plans" ADD CONSTRAINT "quality_plans_approval_check" CHECK (
  ("status" = 'DRAFT' AND "approved_by_id" IS NULL AND "approved_at" IS NULL)
  OR ("status" <> 'DRAFT' AND "approved_by_id" IS NOT NULL AND "approved_at" IS NOT NULL));

-- AlterForeignKey
ALTER TABLE "quality_plans" DROP CONSTRAINT "quality_plans_approved_by_id_fkey";
ALTER TABLE "quality_plans" ADD CONSTRAINT "quality_plans_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "data_pack_indexes" DROP CONSTRAINT "data_pack_indexes_signed_check";
ALTER TABLE "data_pack_indexes" ADD CONSTRAINT "data_pack_indexes_signed_check" CHECK (
  ("status" = 'DRAFT' AND "signed_data" IS NULL AND "signed_uploaded_at" IS NULL AND "signed_file_name" IS NULL
   AND "signed_content_type" IS NULL AND "signed_size" IS NULL AND "signed_uploaded_by_id" IS NULL)
  OR ("status" <> 'DRAFT' AND "signed_data" IS NOT NULL AND "signed_uploaded_at" IS NOT NULL AND "signed_file_name" IS NOT NULL
      AND "signed_uploaded_by_id" IS NOT NULL AND "signed_size" IS NOT NULL AND "signed_size" > 0 AND "signed_size" <= 10485760
      AND "signed_content_type" IS NOT NULL AND "signed_content_type" IN ('application/pdf', 'image/jpeg', 'image/png')));

-- AlterForeignKey
ALTER TABLE "data_pack_indexes" DROP CONSTRAINT "data_pack_indexes_signed_uploaded_by_id_fkey";
ALTER TABLE "data_pack_indexes" ADD CONSTRAINT "data_pack_indexes_signed_uploaded_by_id_fkey" FOREIGN KEY ("signed_uploaded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A record's step is on a plan of the record's project (read again at commit: the row as it stands then).
CREATE OR REPLACE FUNCTION "quality_record_step_project_check"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF EXISTS (SELECT 1 FROM "quality_records" r JOIN "quality_plan_steps" s ON s."id" = r."step_id" JOIN "quality_plans" p ON p."id" = s."plan_id" WHERE r."id" = NEW."id" AND p."project_number" <> r."project_number") THEN RAISE EXCEPTION 'quality record % is on a step of another project''s plan', NEW."id" USING ERRCODE = '23514'; END IF; RETURN NULL; END $$;

CREATE CONSTRAINT TRIGGER "quality_records_step_project"
  AFTER INSERT OR UPDATE ON "quality_records"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "quality_record_step_project_check"();

-- A pack's plan and index are of the pack's project.
CREATE OR REPLACE FUNCTION "data_pack_project_check"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF EXISTS (SELECT 1 FROM "data_packs" d JOIN "quality_plans" p ON p."id" = d."plan_id" WHERE d."id" = NEW."id" AND p."project_number" <> d."project_number") OR EXISTS (SELECT 1 FROM "data_packs" d JOIN "data_pack_indexes" i ON i."id" = d."index_id" WHERE d."id" = NEW."id" AND i."project_number" <> d."project_number") THEN RAISE EXCEPTION 'data pack % is built from another project''s plan or index', NEW."id" USING ERRCODE = '23514'; END IF; RETURN NULL; END $$;

CREATE CONSTRAINT TRIGGER "data_packs_project"
  AFTER INSERT OR UPDATE ON "data_packs"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "data_pack_project_check"();
