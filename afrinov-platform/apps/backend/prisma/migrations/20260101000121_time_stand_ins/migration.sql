-- Who stood in on a time decision (ADR-090). The Director may approve a working
-- day or a job card, send one back or reopen it in the Workshop Manager's place;
-- from now on the decision keeps whether they did, as project issues and order
-- signatures already do.
--
-- Null means not known: a decision made before this migration, a step of a day
-- that is no decision (recorded, changed, submitted), or a job card sent back by
-- the clock times rather than by a person. Nothing is filled in for the past:
-- who held which role then isn't kept, so a guess could be wrong.
--
-- Numbered 121, after the 110 to 120 of the open quality branch, so neither has
-- to renumber the other's.
--
-- Rolled back by prisma/rollbacks/20260101000121_time_stand_ins.sql.

ALTER TABLE "timesheets" ADD COLUMN IF NOT EXISTS "decided_stand_in" BOOLEAN;
ALTER TABLE "timesheet_events" ADD COLUMN IF NOT EXISTS "stand_in" BOOLEAN;
ALTER TABLE "job_cards" ADD COLUMN IF NOT EXISTS "decided_stand_in" BOOLEAN;
