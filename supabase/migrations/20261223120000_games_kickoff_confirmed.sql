-- ESPN lists a game whose time is not set yet at midnight Eastern with `timeValid: false`. The
-- August schedule seed stored those placeholders as real kickoffs, so Week 16's TBD games showed
-- 12:00 AM and locked lineups hours early. The runner now refreshes `scheduled_start` from ESPN
-- and writes this column alongside it. While it is false only the date is meaningful: clients
-- show "TBD" and the kickoff lock ignores the clock.

ALTER TABLE public.games
  ADD COLUMN kickoff_confirmed boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN public.games.kickoff_confirmed IS
  'False while the league has not set a kickoff time; scheduled_start is then a placeholder.';

-- No NFL game kicks off at midnight Eastern, so an unplayed one stored there is a placeholder.
UPDATE public.games
SET kickoff_confirmed = false
WHERE status = 'scheduled'
  AND (scheduled_start AT TIME ZONE 'America/New_York')::time = time '00:00';
