-- ADR-065: a remark with a clearance. Whoever clears a step's column on the
-- plan in force (A the Workshop Manager, B the Quality Engineer, C the
-- client's person) may add a remark of their own as they sign, optional, up to
-- 500 characters; it goes with the clearance, is taken back with it, and is
-- printed in the plan's Remarks column under the step's own remarks. The
-- step's remarks, written into the plan before approval, are unchanged.

ALTER TABLE "quality_plan_sign_offs" ADD COLUMN "remark" TEXT;
ALTER TABLE "quality_plan_sign_offs" ADD CONSTRAINT "quality_plan_sign_offs_remark_check" CHECK ("remark" IS NULL OR char_length(btrim("remark")) BETWEEN 1 AND 500);
