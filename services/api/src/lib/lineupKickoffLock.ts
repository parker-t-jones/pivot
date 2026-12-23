import { ApiError } from './errors.js';
import { gameHasKickedOff } from './kickoff.js';
import type { SupabaseServiceClient } from './supabase.js';

interface WeekGame {
  home_team_id: string;
  away_team_id: string;
  status: string;
  scheduled_start: string;
  kickoff_confirmed?: boolean;
}

/**
 * Manual lineups: a player whose game has kicked off stays on the week's lineup until the
 * week rolls over. Otherwise a free user could swap started players out and keep tracking
 * new ones under the player cap. Adding a player is allowed until his game ends, so a late
 * add mid-game works, but a player whose game is already final can't be added that week.
 * Moving a player between slots and removing one whose game has not started are allowed.
 */
export async function assertStartedPlayersKept(
  supabase: SupabaseServiceClient,
  input: {
    leagueId: string;
    season: number;
    week: number;
    nextPlayerIds: readonly string[];
    now: Date;
  },
): Promise<void> {
  const { data: current, error: currentError } = await supabase
    .from('lineup_slots')
    .select('player_id')
    .eq('league_id', input.leagueId)
    .eq('week', input.week);
  if (currentError) throw currentError;

  const currentIds = new Set(
    ((current ?? []) as { player_id: string }[]).map((slot) => slot.player_id),
  );
  const kept = new Set(input.nextPlayerIds);
  const removed = [...currentIds].filter((id) => !kept.has(id));
  const added = [...kept].filter((id) => !currentIds.has(id));
  if (removed.length === 0 && added.length === 0) return;

  const { data: players, error: playersError } = await supabase
    .from('players')
    .select('id, team_id')
    .in('id', [...removed, ...added]);
  if (playersError) throw playersError;

  const { data: games, error: gamesError } = await supabase
    .from('games')
    .select('home_team_id, away_team_id, status, scheduled_start, kickoff_confirmed')
    .eq('season_year', input.season)
    .eq('week', input.week)
    .eq('season_type', 'regular');
  if (gamesError) throw gamesError;

  const startedTeams = new Set<string>();
  const finishedTeams = new Set<string>();
  for (const game of (games ?? []) as WeekGame[]) {
    if (game.status === 'final') {
      finishedTeams.add(game.home_team_id);
      finishedTeams.add(game.away_team_id);
    }
    if (!gameHasKickedOff(game, input.now)) continue;
    startedTeams.add(game.home_team_id);
    startedTeams.add(game.away_team_id);
  }

  const teamOf = new Map(
    ((players ?? []) as { id: string; team_id: string | null }[]).map((player) => [
      player.id,
      player.team_id,
    ]),
  );
  const inTeams = (ids: readonly string[], teams: ReadonlySet<string>) =>
    ids.filter((id) => {
      const team = teamOf.get(id);
      return team != null && teams.has(team);
    });

  const finishedAdds = inTeams(added, finishedTeams);
  if (finishedAdds.length > 0) {
    throw new ApiError(
      409,
      'lineup_player_final',
      finishedAdds.length === 1
        ? "This player's game is over this week, so he can't be added."
        : "These players' games are over this week, so they can't be added.",
      { player_ids: finishedAdds },
    );
  }

  const locked = inTeams(removed, startedTeams);
  if (locked.length > 0) {
    throw new ApiError(
      409,
      'lineup_player_locked',
      locked.length === 1
        ? 'This player is locked because the game has started.'
        : 'These players are locked because their games have started.',
      { player_ids: locked },
    );
  }
}
