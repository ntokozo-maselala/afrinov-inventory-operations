-- Invites to a client's person to sign chosen steps of a plan (ADR-086). The
-- Quality Engineer or the Workshop Manager picks steps of the plan in force that
-- have a check in column C and an address, and copies the link the system makes
-- into their own email. Only the token's SHA-256 is kept. Accepting creates a
-- client account (or, for one already, gives it the project) and the person signs
-- only the steps of their invites on the plan in force. A person given a project
-- by an Admin, with no invite, signs column C as before (ADR-061).
-- CreateTable
CREATE TABLE "quality_plan_client_invites" (
    "id" TEXT NOT NULL,
    "plan_id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "invited_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "accepted_at" TIMESTAMP(3),
    "accepted_by_id" TEXT,
    "revoked_at" TIMESTAMP(3),
    "revoked_by_id" TEXT,

    CONSTRAINT "quality_plan_client_invites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quality_plan_client_invite_steps" (
    "invite_id" TEXT NOT NULL,
    "step_id" TEXT NOT NULL,

    CONSTRAINT "quality_plan_client_invite_steps_pkey" PRIMARY KEY ("invite_id","step_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "quality_plan_client_invites_token_hash_key" ON "quality_plan_client_invites"("token_hash");

-- CreateIndex
CREATE INDEX "quality_plan_client_invites_plan_id_idx" ON "quality_plan_client_invites"("plan_id");

-- CreateIndex
CREATE INDEX "quality_plan_client_invites_accepted_by_id_idx" ON "quality_plan_client_invites"("accepted_by_id");

-- CreateIndex
CREATE INDEX "quality_plan_client_invite_steps_step_id_idx" ON "quality_plan_client_invite_steps"("step_id");

-- AddForeignKey
ALTER TABLE "quality_plan_client_invites" ADD CONSTRAINT "quality_plan_client_invites_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "quality_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_plan_client_invites" ADD CONSTRAINT "quality_plan_client_invites_invited_by_id_fkey" FOREIGN KEY ("invited_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_plan_client_invites" ADD CONSTRAINT "quality_plan_client_invites_accepted_by_id_fkey" FOREIGN KEY ("accepted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_plan_client_invites" ADD CONSTRAINT "quality_plan_client_invites_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_plan_client_invite_steps" ADD CONSTRAINT "quality_plan_client_invite_steps_invite_id_fkey" FOREIGN KEY ("invite_id") REFERENCES "quality_plan_client_invites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_plan_client_invite_steps" ADD CONSTRAINT "quality_plan_client_invite_steps_step_id_fkey" FOREIGN KEY ("step_id") REFERENCES "quality_plan_steps"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- An address is kept in lower case; a link lasts until its expiry; whoever
-- accepted an invite has its time of acceptance.
ALTER TABLE "quality_plan_client_invites" ADD CONSTRAINT "quality_plan_client_invites_email_check" CHECK ("email" = lower("email") AND "email" LIKE '%_@_%');
ALTER TABLE "quality_plan_client_invites" ADD CONSTRAINT "quality_plan_client_invites_expiry_check" CHECK ("expires_at" > "sent_at");
ALTER TABLE "quality_plan_client_invites" ADD CONSTRAINT "quality_plan_client_invites_accepted_check" CHECK ("accepted_by_id" IS NULL OR "accepted_at" IS NOT NULL);

-- One invite waiting for an address on a plan: send it again, or revoke it, rather than a second.
CREATE UNIQUE INDEX "quality_plan_client_invites_waiting_key" ON "quality_plan_client_invites"("plan_id", "email") WHERE "accepted_at" IS NULL AND "revoked_at" IS NULL;
