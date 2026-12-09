SELECT
  count(*) AS fantasy_players,
  count(espn_id) AS espn_players,
  round(100.0 * count(espn_id) / nullif(count(*), 0), 2) AS espn_percent,
  count(yahoo_id) AS yahoo_players,
  round(100.0 * count(yahoo_id) / nullif(count(*), 0), 2) AS yahoo_percent
FROM public.players
WHERE position IN ('QB', 'RB', 'WR', 'TE', 'K');
