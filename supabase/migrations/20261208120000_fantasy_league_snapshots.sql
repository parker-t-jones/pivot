CREATE TABLE public.fantasy_league_snapshots (
  platform text NOT NULL,
  external_league_id text NOT NULL,
  season_year integer NOT NULL,
  week integer NOT NULL CHECK (week >= 0),
  matchups jsonb NOT NULL,
  PRIMARY KEY (platform, external_league_id, season_year, week)
);

CREATE TABLE public.fantasy_league_teams (
  platform text NOT NULL,
  external_league_id text NOT NULL,
  season_year integer NOT NULL,
  week integer NOT NULL,
  external_team_id text NOT NULL,
  name text NOT NULL,
  owner_external_id text,
  owner_display_name text,
  starters jsonb NOT NULL,
  PRIMARY KEY (platform, external_league_id, season_year, week, external_team_id),
  FOREIGN KEY (platform, external_league_id, season_year, week)
    REFERENCES public.fantasy_league_snapshots (platform, external_league_id, season_year, week)
    ON DELETE CASCADE
);

ALTER TABLE public.fantasy_league_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fantasy_league_teams ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fantasy_league_snapshots, public.fantasy_league_teams
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fantasy_league_snapshots, public.fantasy_league_teams
  TO service_role;

-- Replace a week atomically, including removal of teams absent from the new snapshot.
-- The header upsert locks this key so competing refreshes serialize.
CREATE FUNCTION public.replace_fantasy_league_snapshot(
  p_platform text,
  p_external_league_id text,
  p_season_year integer,
  p_week integer,
  p_matchups jsonb,
  p_teams jsonb
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.fantasy_league_snapshots (platform, external_league_id, season_year, week, matchups)
  VALUES (p_platform, p_external_league_id, p_season_year, p_week, p_matchups)
  ON CONFLICT (platform, external_league_id, season_year, week)
  DO UPDATE SET matchups = EXCLUDED.matchups;

  DELETE FROM public.fantasy_league_teams
  WHERE (platform, external_league_id, season_year, week) =
    (p_platform, p_external_league_id, p_season_year, p_week);

  INSERT INTO public.fantasy_league_teams (
    platform, external_league_id, season_year, week,
    external_team_id, name, owner_external_id, owner_display_name, starters
  )
  SELECT p_platform, p_external_league_id, p_season_year, p_week,
    team.external_team_id, team.name, team.owner_external_id, team.owner_display_name, team.starters
  FROM jsonb_to_recordset(p_teams) AS team (
    external_team_id text, name text, owner_external_id text, owner_display_name text, starters jsonb
  );
END;
$$;

REVOKE ALL ON FUNCTION public.replace_fantasy_league_snapshot(text, text, integer, integer, jsonb, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.replace_fantasy_league_snapshot(text, text, integer, integer, jsonb, jsonb)
  TO service_role;
