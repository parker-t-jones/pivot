import { buildGameSummary } from '@pivot/dispatcher';
import type { GameState } from '@pivot/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { loadSubscribedServices, userIsDemo } from '../lib/demoAccount.js';
import {
  demoBroadcastsResponse,
  demoLiveResponse,
  demoWeekResponse,
  isDemoGameId,
} from '../lib/demoFixture.js';
import { ApiError } from '../lib/errors.js';
import { getCurrentNflState } from '../lib/nfl-state.js';
import { deriveDisplayPhaseNow, derivePhaseOpeners } from '../lib/phase-openers.js';
import { loadPrimeGtis } from '../lib/primeEventGti.js';
import { AIRING_COLUMNS, buildWeekWatch } from '../lib/watchOptions.js';
import { requireUser } from '../plugins/auth.js';
import '../plugins/services.js';

interface TeamDisplay {
  abbreviation: string;
  name: string;
  primary_color: string;
  secondary_color: string;
}

function teamFields(home: TeamDisplay | undefined, away: TeamDisplay | undefined) {
  return {
    home_team: home?.abbreviation ?? '',
    away_team: away?.abbreviation ?? '',
    home_team_name: home?.name ?? '',
    away_team_name: away?.name ?? '',
    home_team_primary_color: home?.primary_color ?? '',
    home_team_secondary_color: home?.secondary_color ?? '',
    away_team_primary_color: away?.primary_color ?? '',
    away_team_secondary_color: away?.secondary_color ?? '',
  };
}

function subscribedServicesFrom(rows: { service: string; has_subscription: boolean }[] | null) {
  return new Set((rows ?? []).filter((row) => row.has_subscription).map((row) => row.service));
}

/**
 * `final_score` for a game row: the stored columns once the runner has written them, else the
 * Redis `game_state` score while that key is alive (games finalized before the columns existed,
 * or a write that failed). Null for any game that isn't final, and never an invented 0–0.
 */
export async function finalScoreFor(
  game: { id: string; status: string; home_score: number | null; away_score: number | null },
  gameStates: { getGameState(gameId: string): Promise<GameState | null> },
): Promise<{ home: number; away: number } | null> {
  if (game.status !== 'final') return null;
  if (game.home_score != null && game.away_score != null) {
    return { home: game.home_score, away: game.away_score };
  }
  let state: GameState | null;
  try {
    state = await gameStates.getGameState(game.id);
  } catch {
    // The schedule must not fail because Redis did. The game just shows FINAL without a score.
    return null;
  }
  if (state?.status !== 'final') return null;
  return { home: state.scoreHome, away: state.scoreAway };
}

function urlsByGame(rows: readonly { game_id: string; url: string }[] | null): Map<string, string> {
  const urls = new Map<string, string>();
  for (const row of rows ?? []) {
    if (row.url.length > 0) urls.set(row.game_id, row.url);
  }
  return urls;
}

const gamesRoutes: FastifyPluginAsyncZod = async (fastify) => {
  fastify.addHook('preHandler', fastify.authenticate);

  /**
   * PLAN.md Section 9 `GET /games?week={w}` (Sprint 10) — week's schedule with per-game watch
   * options and airings (`buildWeekWatch`, docs/B1-BROADCAST-DESIGN.md §1.6). Home supplies `week`
   * from `GET /state/nfl`. One `user_app_presence` load and one `user_game_links` load
   * are reused across the whole slate.
   */
  fastify.get(
    '/games',
    {
      schema: {
        querystring: z.object({
          week: z.coerce.number().int().min(0),
        }),
      },
    },
    async (request) => {
      const user = requireUser(request);
      const { week } = request.query;
      if (await userIsDemo(fastify.supabase, user.id)) {
        const services = await loadSubscribedServices(fastify.supabase, user.id);
        return demoWeekResponse(week, services, new Date());
      }

      // Scope week slate by schedule-derived display_phase (not Sleeper season_type, which runs
      // ahead of actual games). During 'off' there is no active phase slate — return empty.
      const nflState = await getCurrentNflState(fastify);
      const openers = await derivePhaseOpeners(fastify.supabase);
      const displayPhase = deriveDisplayPhaseNow(openers, nflState.seasonType);
      if (displayPhase === 'off') {
        return { week, games: [] };
      }
      const seasonType =
        displayPhase === 'post' ? 'post' : displayPhase === 'pre' ? 'pre' : 'regular';

      const { data: gameRows, error: gamesError } = await fastify.supabase
        .from('games')
        .select(
          'id, status, scheduled_start, kickoff_confirmed, home_team_id, away_team_id, home_score, away_score',
        )
        .eq('week', week)
        .eq('season_type', seasonType)
        .order('scheduled_start', { ascending: true });
      if (gamesError) throw gamesError;
      const games = gameRows ?? [];

      if (games.length === 0) {
        return { week, games: [] };
      }

      const teamIds = [...new Set(games.flatMap((g) => [g.home_team_id, g.away_team_id]))];
      const gameIds = games.map((g) => g.id);

      const [teamsResult, airingsResult, presenceResult, savedUrls, primeGtis, finalScores] =
        await Promise.all([
          fastify.supabase
            .from('teams')
            .select('id, abbreviation, name, primary_color, secondary_color')
            .in('id', teamIds),
          fastify.supabase.from('game_airings').select(AIRING_COLUMNS).in('game_id', gameIds),
          // ONE presence load for the whole week — not per game.
          fastify.supabase
            .from('user_app_presence')
            .select('service, has_subscription')
            .eq('user_id', user.id),
          fastify.supabase
            .from('user_game_links')
            .select('game_id, url')
            .eq('user_id', user.id)
            .in('game_id', gameIds),
          loadPrimeGtis(fastify.supabase, gameIds),
          Promise.all(games.map((game) => finalScoreFor(game, fastify.gameStateStore))),
        ]);
      if (teamsResult.error) throw teamsResult.error;
      if (airingsResult.error) throw airingsResult.error;
      if (presenceResult.error) throw presenceResult.error;
      if (savedUrls.error) throw savedUrls.error;

      const teamById = new Map((teamsResult.data ?? []).map((t) => [t.id, t]));
      const watchByGameId = buildWeekWatch(
        games.map((game) => ({
          id: game.id,
          scheduled_start: game.scheduled_start,
          away_team_name: teamById.get(game.away_team_id)?.name ?? '',
          home_team_name: teamById.get(game.home_team_id)?.name ?? '',
        })),
        airingsResult.data ?? [],
        subscribedServicesFrom(presenceResult.data),
        urlsByGame(savedUrls.data),
        primeGtis,
      );

      return {
        week,
        games: games.map((game, index) => {
          const home = teamById.get(game.home_team_id);
          const away = teamById.get(game.away_team_id);
          const watch = watchByGameId.get(game.id);
          return {
            game_id: game.id,
            status: game.status,
            scheduled_start: game.scheduled_start,
            kickoff_confirmed: game.kickoff_confirmed,
            home_team_id: game.home_team_id,
            away_team_id: game.away_team_id,
            ...teamFields(home, away),
            broadcasts: watch?.broadcasts ?? [],
            airings: watch?.airings ?? [],
            destination: watch?.destination ?? { kind: 'legacy' },
            final_score: finalScores[index] ?? null,
          };
        }),
      };
    },
  );

  /**
   * PLAN.md Section 9 `GET /games/live` (Sprint 10) — in-progress games hydrated from Redis
   * `game_state`. Omit (do not degrade) any DB `in_progress` row with no Redis live-state — a wrong
   * zero-score claim is worse than absence in a spoiler-safe app. No broadcasts (use
   * `GET /games/:id/broadcasts` when switching).
   *
   * Registered before `/games/:id/broadcasts` so `live` is never treated as an `:id`.
   */
  fastify.get('/games/live', async (request) => {
    const user = requireUser(request);
    if (await userIsDemo(fastify.supabase, user.id)) {
      return demoLiveResponse(new Date());
    }

    const { data: gameRows, error: gamesError } = await fastify.supabase
      .from('games')
      .select('id, status, scheduled_start, home_team_id, away_team_id')
      .eq('status', 'in_progress')
      .order('scheduled_start', { ascending: true });
    if (gamesError) throw gamesError;
    const candidates = gameRows ?? [];

    if (candidates.length === 0) {
      return { games: [] };
    }

    const teamIds = [...new Set(candidates.flatMap((g) => [g.home_team_id, g.away_team_id]))];
    const { data: teamRows, error: teamsError } = await fastify.supabase
      .from('teams')
      .select('id, abbreviation, name, primary_color, secondary_color')
      .in('id', teamIds);
    if (teamsError) throw teamsError;
    const teamById = new Map((teamRows ?? []).map((t) => [t.id, t]));

    const liveGames: {
      game_id: string;
      status: 'in_progress';
      scheduled_start: string;
      home_team: string;
      away_team: string;
      home_team_name: string;
      away_team_name: string;
      home_team_primary_color: string;
      home_team_secondary_color: string;
      away_team_primary_color: string;
      away_team_secondary_color: string;
      score: { home: number; away: number };
      quarter: number;
      time_remaining_sec: number;
      possession_team: string | null;
      yards_to_endzone: number | null;
      down: number | null;
      distance: number | null;
      in_red_zone: boolean;
    }[] = [];

    for (const game of candidates) {
      const gameState = await fastify.gameStateStore.getGameState(game.id);
      // Omit-not-degrade: no Redis state → skip. Never invent 0–0 / Q0.
      if (!gameState) continue;

      const home = teamById.get(game.home_team_id);
      const away = teamById.get(game.away_team_id);
      const summary = buildGameSummary(gameState, {
        homeTeamAbbreviation: home?.abbreviation ?? '',
        awayTeamAbbreviation: away?.abbreviation ?? '',
        homeTeamName: home?.name ?? '',
        awayTeamName: away?.name ?? '',
        homeTeamPrimaryColor: home?.primary_color ?? '',
        homeTeamSecondaryColor: home?.secondary_color ?? '',
        awayTeamPrimaryColor: away?.primary_color ?? '',
        awayTeamSecondaryColor: away?.secondary_color ?? '',
      });
      liveGames.push({
        game_id: game.id,
        status: 'in_progress',
        scheduled_start: game.scheduled_start,
        ...summary,
      });
    }

    return { games: liveGames };
  });

  /**
   * PLAN.md Section 9 `GET /games/:id/broadcasts` — the game's watch options for the caller: the
   * same `buildWeekWatch` path as `GET /games?week=`, so regional-slate ranking sees the game's
   * whole week. Presentation only; NOT the timing-critical switch recommendation (that's
   * `delivery.ts`).
   *
   * A service counts only when `user_app_presence.has_subscription = true` (a presence row with
   * `has_subscription = false` means the user knows about the service but can't watch it).
   */
  fastify.get(
    '/games/:id/broadcasts',
    { schema: { params: z.object({ id: z.string().uuid() }) } },
    async (request) => {
      const user = requireUser(request);
      const { id: gameId } = request.params;
      if (isDemoGameId(gameId)) {
        if (!(await userIsDemo(fastify.supabase, user.id))) {
          throw new ApiError(404, 'game_not_found', 'No game exists with that id.');
        }
        const services = await loadSubscribedServices(fastify.supabase, user.id);
        const body = demoBroadcastsResponse(gameId, services, new Date());
        if (!body) {
          throw new ApiError(404, 'game_not_found', 'No game exists with that id.');
        }
        return body;
      }

      const { data: game, error: gameError } = await fastify.supabase
        .from('games')
        .select('id, week, season_type')
        .eq('id', gameId)
        .maybeSingle();
      if (gameError) throw gameError;
      if (!game) {
        throw new ApiError(404, 'game_not_found', 'No game exists with that id.');
      }

      const { data: weekGames, error: weekError } = await fastify.supabase
        .from('games')
        .select('id, scheduled_start, home_team_id, away_team_id')
        .eq('week', game.week)
        .eq('season_type', game.season_type)
        .order('scheduled_start', { ascending: true });
      if (weekError) throw weekError;
      const slate = weekGames ?? [];
      const teamIds = [...new Set(slate.flatMap((g) => [g.home_team_id, g.away_team_id]))];

      const slateIds = slate.map((g) => g.id);
      const [airingsResult, presenceResult, teamsResult, savedUrls, primeGtis] = await Promise.all([
        fastify.supabase.from('game_airings').select(AIRING_COLUMNS).in('game_id', slateIds),
        fastify.supabase
          .from('user_app_presence')
          .select('service, has_subscription')
          .eq('user_id', user.id),
        fastify.supabase.from('teams').select('id, name').in('id', teamIds),
        fastify.supabase
          .from('user_game_links')
          .select('game_id, url')
          .eq('user_id', user.id)
          .in('game_id', slateIds),
        loadPrimeGtis(fastify.supabase, slateIds),
      ]);
      if (airingsResult.error) throw airingsResult.error;
      if (presenceResult.error) throw presenceResult.error;
      if (teamsResult.error) throw teamsResult.error;
      if (savedUrls.error) throw savedUrls.error;
      const teamNameById = new Map((teamsResult.data ?? []).map((team) => [team.id, team.name]));

      const watch = buildWeekWatch(
        slate.map((row) => ({
          id: row.id,
          scheduled_start: row.scheduled_start,
          away_team_name: teamNameById.get(row.away_team_id) ?? '',
          home_team_name: teamNameById.get(row.home_team_id) ?? '',
        })),
        airingsResult.data ?? [],
        subscribedServicesFrom(presenceResult.data),
        urlsByGame(savedUrls.data),
        primeGtis,
      ).get(gameId);

      return {
        game_id: gameId,
        broadcasts: watch?.broadcasts ?? [],
        destination: watch?.destination ?? { kind: 'legacy' },
      };
    },
  );
};

export default gamesRoutes;
