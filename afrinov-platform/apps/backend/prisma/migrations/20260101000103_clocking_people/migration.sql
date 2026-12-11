-- Who each person in the clocking system's file is here (ADR-073, amended
-- 2026-12-08). A person number alone is not enough: the clocking system has
-- given one number to two people, and two numbers to one person.
--
-- Rolled back by prisma/rollbacks/20260101000103_clocking_people.sql.

-- CreateTable
CREATE TABLE "clocking_people" (
    "id" TEXT NOT NULL,
    "person_no" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "recipient_id" TEXT,
    "set_by_id" TEXT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "clocking_people_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "clocking_people_recipient_id_idx" ON "clocking_people"("recipient_id");

-- CreateIndex
CREATE UNIQUE INDEX "clocking_people_person_no_name_key" ON "clocking_people"("person_no", "name");

-- AddForeignKey
ALTER TABLE "clocking_people" ADD CONSTRAINT "clocking_people_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "recipients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clocking_people" ADD CONSTRAINT "clocking_people_set_by_id_fkey" FOREIGN KEY ("set_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
