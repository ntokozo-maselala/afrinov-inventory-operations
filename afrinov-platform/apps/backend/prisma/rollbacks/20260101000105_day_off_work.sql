-- Rollback of 20260101000105_day_off_work (ADR-074).
--
-- Cards already issued stay, with their planned hours. Weekend work given out
-- for days to come is lost: print or note it first.

DROP TABLE IF EXISTS "day_off_work";
