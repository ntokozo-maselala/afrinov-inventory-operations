-- Rollback of 20260101000103_clocking_people (ADR-073).
--
-- Forgets who each person in the clocking file is; the clock times stay.

DROP TABLE IF EXISTS "clocking_people";
