-- ADR-074: a step of the plan in force is signed only with its evidence, B and
-- C after A, and the Quality Engineer may send a step back to the Afrinov
-- Workshop: column A's clearance is taken back with a note of what to put
-- right. Each send-back is kept here as it stood, with the clearance it took
-- back; rows are only added (the app never updates or deletes one, and a
-- trigger refuses it). The rest of the rule is in the service: nothing in the
-- database changes for steps already signed.

-- CreateTable
CREATE TABLE "quality_step_send_backs" (
    "id" TEXT NOT NULL,
    "step_id" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "sent_by_id" TEXT NOT NULL,
    "sent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "signed_by_id" TEXT NOT NULL,
    "signed_at" TIMESTAMP(3) NOT NULL,
    "signed_remark" TEXT,

    CONSTRAINT "quality_step_send_backs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "quality_step_send_backs_note_check" CHECK (char_length(btrim("note")) BETWEEN 1 AND 1000),
    CONSTRAINT "quality_step_send_backs_order_check" CHECK ("signed_at" <= "sent_at")
);

-- CreateIndex
CREATE INDEX "quality_step_send_backs_step_id_sent_at_idx" ON "quality_step_send_backs"("step_id", "sent_at");

-- CreateIndex
CREATE INDEX "quality_step_send_backs_sent_by_id_idx" ON "quality_step_send_backs"("sent_by_id");

-- CreateIndex
CREATE INDEX "quality_step_send_backs_signed_by_id_idx" ON "quality_step_send_backs"("signed_by_id");

-- AddForeignKey
ALTER TABLE "quality_step_send_backs" ADD CONSTRAINT "quality_step_send_backs_step_id_fkey" FOREIGN KEY ("step_id") REFERENCES "quality_plan_steps"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_step_send_backs" ADD CONSTRAINT "quality_step_send_backs_sent_by_id_fkey" FOREIGN KEY ("sent_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_step_send_backs" ADD CONSTRAINT "quality_step_send_backs_signed_by_id_fkey" FOREIGN KEY ("signed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Rows are only added. A draft's steps are replaced when it is saved, and a
-- discarded draft takes its steps with it, so a row goes when its step does
-- (the cascade above, which finds the step already gone): only a direct
-- UPDATE or DELETE is refused.
-- On one line, as the rollback tests split statements at a line-ending semicolon.
CREATE OR REPLACE FUNCTION "quality_step_send_backs_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF TG_OP = 'UPDATE' OR EXISTS (SELECT 1 FROM "quality_plan_steps" WHERE "id" = OLD."step_id") THEN RAISE EXCEPTION 'quality_step_send_backs rows are only added' USING ERRCODE = '23514'; END IF; RETURN OLD; END $$;

CREATE TRIGGER "quality_step_send_backs_append_only"
  BEFORE UPDATE OR DELETE ON "quality_step_send_backs"
  FOR EACH ROW EXECUTE FUNCTION "quality_step_send_backs_append_only"();
