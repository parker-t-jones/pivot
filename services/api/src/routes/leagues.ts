import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { FREE_MAX_LEAGUES, FREE_MAX_MANUAL_LINEUP_SLOTS } from '@pivot/shared';
import '../plugins/services.js';
import { requireUser } from '../plugins/auth.js';
import { demoAccountFixed, userIsDemo } from '../lib/demoAccount.js';
import { DEMO_LEAGUE_ID, demoLeague, demoLineupResponse } from '../lib/demoFixture.js';
import { ApiError, throwAsAccountNotFoundIfMissingRow } from '../lib/errors.js';
import { deriveLeagueSyncState } from '../lib/league-sync-state.js';
import { getCurrentNflState } from '../lib/nfl-state.js';
import { getOwnedLeagueOrThrow } from '../lib/get-owned-league.js';
import { assertStartedPlayersKept } from '../lib/lineupKickoffLock.js';
import { carryManualLineupForward, markManualLineupWeek } from '../lib/manualLineupCarry.js';
import {
  buildLineupResponse,
  getLineupSyncContext,
  rebuildUserLineupCache,
  refreshLineupCache,
  syncLeagueLineup,
} from '../lib/lineup-sync.js';
import { deleteLeagueStakes, writeThroughLeagueStakes } from '../lib/stakesWriteThrough.js';
import { onLeagueConnected, onLeagueDisconnected } from '../lib/watched-leagues.js';
import { espnEnabled } from '../providers/espn-client.js';
import { espnProvider, sleeperProvider } from '../providers/index.js';

const SLOT_TYPES = ['starter', 'bench', 'flex', 'idp'] as const;

async function assertCanConnectLeague(
  supabase: Parameters<typeof getOwnedLeagueOrThrow>[0],
  userId: string,
): Promise<{ subscriptionTier: string }> {
  const { data: userRow, error: userError } = await supabase
    .from('users')
    .select('subscription_tier')
    .eq('id', userId)
    .single();
  if (userError) throwAsAccountNotFoundIfMissingRow(userError);

  if (userRow.subscription_tier === 'pro') {
    return { subscriptionTier: userRow.subscription_tier };
  }

  const { count, error: countError } = await supabase
    .from('leagues')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId);
  if (countError) throw countError;

  if ((count ?? 0) >= FREE_MAX_LEAGUES) {
    throw new ApiError(
      403,
      'league_limit_free',
      `Free accounts can connect up to ${FREE_MAX_LEAGUES} leagues. Upgrade to Pro for unlimited leagues.`,
    );
  }

  return { subscriptionTier: userRow.subscription_tier };
}

function leagueSummary(league: {
  id: string;
  platform: string;
  name: string;
  sport: string;
  season_year: number;
  last_synced_at: string | null;
}) {
  return {
    league_id: league.id,
    platform: league.platform,
    name: league.name,
    sport: league.sport,
    season_year: league.season_year,
    last_synced_at: league.last_synced_at,
  };
}

export interface LeaguesRoutesOptions {
  /** Clock for the manual-lineup kickoff lock. Tests pin it. */
  now?: () => Date;
}

const leaguesRoutes: FastifyPluginAsyncZod<LeaguesRoutesOptions> = async (fastify, opts) => {
  const now = opts.now ?? (() => new Date());
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.addHook('preHandler', async (request) => {
    if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') {
      return;
    }
    const user = requireUser(request);
    if (await userIsDemo(fastify.supabase, user.id)) throw demoAccountFixed();
  });

  fastify.get('/leagues', async (request) => {
    const user = requireUser(request);
    if (await userIsDemo(fastify.supabase, user.id)) {
      const nfl = await getCurrentNflState(fastify);
      const season = Number(nfl.season);
      return {
        leagues: [
          {
            ...demoLeague(Number.isInteger(season) ? season : new Date().getFullYear()),
            sync_state: 'ok',
            last_sync_error_code: null,
          },
        ],
      };
    }
    const { data, error } = await fastify.supabase
      .from('leagues')
      .select('*')
      .eq('user_id', requireUser(request).id)
      .order('created_at', { ascending: true });
    if (error) throw error;

    const at = now().getTime();
    return {
      leagues: (data ?? []).map((league) => ({
        ...leagueSummary(league),
        sync_state: deriveLeagueSyncState(league, at),
        last_sync_error_code: league.last_sync_error_code,
      })),
    };
  });

  fastify.post(
    '/leagues/sleeper',
    {
      schema: {
        body: z.object({
          sleeper_username: z.string().min(1),
          league_id: z.string().min(1),
        }),
      },
    },
    async (request, reply) => {
      const { sleeper_username, league_id } = request.body;
      const connection = await sleeperProvider.resolveLeagueConnection(sleeper_username, league_id);
      const userId = requireUser(request).id;

      return reply.status(201).send(await connect(userId, 'sleeper', connection));
    },
  );

  async function espnSeason(userId: string) {
    if (!espnEnabled(userId)) throw new ApiError(404, 'feature_disabled', 'ESPN is unavailable.');
    return Number((await getCurrentNflState(fastify)).season);
  }
  const numericId = z.string().regex(/^[1-9]\d{0,15}$/);
  fastify.get(
    '/espn/leagues/:leagueId/teams',
    { schema: { params: z.object({ leagueId: numericId }) } },
    async (request) => {
      return espnProvider.listTeams(
        request.params.leagueId,
        await espnSeason(requireUser(request).id),
      );
    },
  );
  fastify.post(
    '/leagues/espn',
    { schema: { body: z.object({ league_id: numericId, team_id: numericId }).strict() } },
    async (request, reply) => {
      const userId = requireUser(request).id;
      const { league_id, team_id } = request.body;
      const connection = await espnProvider.resolveLeagueConnection(
        league_id,
        team_id,
        await espnSeason(userId),
      );
      return reply.status(201).send(await connect(userId, 'espn', connection));
    },
  );
  async function connect(
    userId: string,
    platform: 'sleeper' | 'espn',
    connection: Awaited<ReturnType<typeof espnProvider.resolveLeagueConnection>>,
  ) {
    // Select-then-update/insert — not upsert/onConflict. The uniqueness backstop is a
    // *partial* unique index (WHERE external_league_id IS NOT NULL), which Postgres cannot
    // match via supabase-js's column-only onConflict string (42P10).
    const { data: existing, error: existingError } = await fastify.supabase
      .from('leagues')
      .select('*')
      .eq('user_id', userId)
      .eq('platform', platform)
      .eq('external_league_id', connection.externalLeagueId)
      .maybeSingle();
    if (existingError) throw existingError;

    const { data: userRow, error: userTierError } = await fastify.supabase
      .from('users')
      .select('subscription_tier')
      .eq('id', userId)
      .single();
    if (userTierError) throwAsAccountNotFoundIfMissingRow(userTierError);
    const subscriptionTier = userRow.subscription_tier;

    let league = existing;
    if (league) {
      const { data: updated, error: updateError } = await fastify.supabase
        .from('leagues')
        .update({
          name: connection.name,
          season_year: connection.seasonYear,
          external_owner_id: connection.externalOwnerId,
          external_roster_id: connection.externalRosterId,
        })
        .eq('id', league.id)
        .select('*')
        .single();
      if (updateError) throw updateError;
      league = updated;
    } else {
      await assertCanConnectLeague(fastify.supabase, userId);
      const { data: inserted, error: insertError } = await fastify.supabase
        .from('leagues')
        .insert({
          user_id: userId,
          platform,
          external_league_id: connection.externalLeagueId,
          external_owner_id: connection.externalOwnerId,
          external_roster_id: connection.externalRosterId,
          name: connection.name,
          sport: 'nfl',
          season_year: connection.seasonYear,
        })
        .select('*')
        .single();

      if (insertError) {
        // Race: concurrent connect slipped past the SELECT and hit the partial unique index.
        if (insertError.code === '23505') {
          const { data: raced, error: racedError } = await fastify.supabase
            .from('leagues')
            .select('*')
            .eq('user_id', userId)
            .eq('platform', platform)
            .eq('external_league_id', connection.externalLeagueId)
            .single();
          if (racedError) throw racedError;
          league = raced;
        } else {
          throw insertError;
        }
      } else {
        league = inserted;
      }
    }

    // Same guarded sync as POST /leagues/:id/sync (roster fallback when display_phase is
    // off/pre). Best-effort wrap so connect still 201s on transient provider failures.
    try {
      const syncContext = await getLineupSyncContext({
        supabase: fastify.supabase,
        lineupCache: fastify.lineupCache,
        nflStateSource: fastify.nflStateSource,
      });
      await syncLeagueLineup(
        { supabase: fastify.supabase, lineupCache: fastify.lineupCache },
        league,
        { week: syncContext.week, displayPhase: syncContext.displayPhase },
      );
    } catch (syncError) {
      fastify.log.warn({ err: syncError, leagueId: league.id }, 'Initial league sync failed');
    }

    await onLeagueConnected(fastify.supabase, userId, league.id, subscriptionTier);

    return leagueSummary(league);
  }

  fastify.post(
    '/leagues/manual',
    {
      schema: {
        body: z.object({
          name: z.string().min(1),
          season_year: z.coerce.number().int(),
        }),
      },
    },
    async (request, reply) => {
      const { name, season_year } = request.body;
      const userId = requireUser(request).id;
      const { subscriptionTier } = await assertCanConnectLeague(fastify.supabase, userId);
      const { data: league, error } = await fastify.supabase
        .from('leagues')
        .insert({
          user_id: userId,
          platform: 'manual',
          name,
          sport: 'nfl',
          season_year,
        })
        .select('*')
        .single();
      if (error) throw error;

      await onLeagueConnected(fastify.supabase, userId, league.id, subscriptionTier);

      return reply.status(201).send(leagueSummary(league));
    },
  );

  fastify.delete(
    '/leagues/:id',
    { schema: { params: z.object({ id: z.string().uuid() }) } },
    async (request, reply) => {
      const league = await getOwnedLeagueOrThrow(
        fastify.supabase,
        requireUser(request).id,
        request.params.id,
      );
      const userId = league.user_id;
      const { error } = await fastify.supabase.from('leagues').delete().eq('id', league.id);
      if (error) throw error;

      await deleteLeagueStakes(fastify.supabase, userId, league.id);
      await onLeagueDisconnected(fastify.supabase, userId, league.id);
      try {
        const syncContext = await getLineupSyncContext({
          supabase: fastify.supabase,
          lineupCache: fastify.lineupCache,
          nflStateSource: fastify.nflStateSource,
        });
        await rebuildUserLineupCache(
          { supabase: fastify.supabase, lineupCache: fastify.lineupCache },
          userId,
          syncContext.week,
        );
      } catch (rebuildError) {
        fastify.log.warn({ err: rebuildError, userId }, 'Cache rebuild after disconnect failed');
      }

      return reply.status(204).send();
    },
  );

  /** Rename a manual league (Settings). Sleeper names stay provider-owned. */
  fastify.patch(
    '/leagues/:id',
    {
      schema: {
        params: z.object({ id: z.string().uuid() }),
        body: z.object({ name: z.string().min(1) }),
      },
    },
    async (request) => {
      const league = await getOwnedLeagueOrThrow(
        fastify.supabase,
        requireUser(request).id,
        request.params.id,
      );
      if (league.platform !== 'manual') {
        throw new ApiError(
          400,
          'manual_league_only',
          'Only manual leagues can be renamed — Sleeper league names come from Sleeper.',
        );
      }

      const name = request.body.name.trim();
      if (name.length === 0) {
        throw new ApiError(400, 'validation_error', 'League name cannot be empty.');
      }

      const { data: updated, error } = await fastify.supabase
        .from('leagues')
        .update({ name })
        .eq('id', league.id)
        .select('*')
        .single();
      if (error) throw error;

      return leagueSummary(updated);
    },
  );

  fastify.post(
    '/leagues/:id/sync',
    { schema: { params: z.object({ id: z.string().uuid() }) } },
    async (request) => {
      const league = await getOwnedLeagueOrThrow(
        fastify.supabase,
        requireUser(request).id,
        request.params.id,
      );
      const syncContext = await getLineupSyncContext({
        supabase: fastify.supabase,
        lineupCache: fastify.lineupCache,
        nflStateSource: fastify.nflStateSource,
      });
      const result = await syncLeagueLineup(
        { supabase: fastify.supabase, lineupCache: fastify.lineupCache },
        league,
        { week: syncContext.week, displayPhase: syncContext.displayPhase },
      );
      return {
        league_id: league.id,
        week: result.week,
        slot_count: result.slotCount,
        lineup_source: result.lineupSource,
      };
    },
  );

  fastify.get(
    '/leagues/:id/teams',
    { schema: { params: z.object({ id: z.string().uuid() }) } },
    async (request) => {
      const user = requireUser(request);
      const league = await getOwnedLeagueOrThrow(fastify.supabase, user.id, request.params.id);
      const notFound = () =>
        new ApiError(
          404,
          'league_snapshot_not_found',
          'No team snapshot is available for this league.',
        );
      if (!league.external_league_id) throw notFound();

      const { week } = await getCurrentNflState(fastify);
      const { data: snapshot, error } = await fastify.supabase
        .from('fantasy_league_snapshots')
        .select(
          'matchups, fantasy_league_teams(external_team_id, name, owner_external_id, owner_display_name, starters)',
        )
        .eq('platform', league.platform)
        .eq('external_league_id', league.external_league_id)
        .eq('season_year', league.season_year)
        .eq('week', week)
        .order('external_team_id', { referencedTable: 'fantasy_league_teams' })
        .maybeSingle();
      if (error) throw error;
      if (!snapshot) throw notFound();

      return {
        league_id: league.id,
        week,
        teams: snapshot.fantasy_league_teams.map((team) => ({
          ...team,
          is_my_team: team.external_team_id === league.external_roster_id,
        })),
        matchups: snapshot.matchups,
      };
    },
  );

  fastify.get(
    '/leagues/:id/lineup',
    {
      schema: {
        params: z.object({ id: z.string().uuid() }),
        querystring: z.object({ week: z.coerce.number().int().positive().optional() }),
      },
    },
    async (request) => {
      const user = requireUser(request);
      if (await userIsDemo(fastify.supabase, user.id)) {
        if (request.params.id !== DEMO_LEAGUE_ID) {
          throw new ApiError(
            404,
            'league_not_found',
            `No league found with id "${request.params.id}".`,
          );
        }
        const nfl = await getCurrentNflState(fastify);
        return demoLineupResponse(request.query.week ?? nfl.week);
      }
      const league = await getOwnedLeagueOrThrow(fastify.supabase, user.id, request.params.id);
      const syncContext = await getLineupSyncContext({
        supabase: fastify.supabase,
        lineupCache: fastify.lineupCache,
        nflStateSource: fastify.nflStateSource,
      });
      const week = request.query.week ?? syncContext.week;
      if (league.platform === 'manual' && week === syncContext.week) {
        // A new NFL week starts with last week's manual lineup. Best effort: a failed carry
        // still returns whatever this week holds, and the lineup worker retries.
        try {
          if (await carryManualLineupForward(fastify.supabase, league, week)) {
            await writeThroughLeagueStakes(fastify.supabase, league.id, week);
            await refreshLineupCache(
              { supabase: fastify.supabase, lineupCache: fastify.lineupCache },
              league,
              week,
            );
          }
        } catch (carryError) {
          request.log.warn({ err: carryError, leagueId: league.id }, 'Manual lineup carry failed');
        }
      }
      return await buildLineupResponse(
        fastify.supabase,
        league,
        week,
        syncContext.regularSeasonStart,
      );
    },
  );

  fastify.put(
    '/leagues/:id/lineup',
    {
      schema: {
        params: z.object({ id: z.string().uuid() }),
        body: z.object({
          week: z.coerce.number().int().positive(),
          slots: z.array(
            z.object({
              player_id: z.string().uuid(),
              slot_type: z.enum(SLOT_TYPES),
              position_in_lineup: z.string().min(1),
              is_star: z.boolean().optional().default(false),
            }),
          ),
        }),
      },
    },
    async (request) => {
      const league = await getOwnedLeagueOrThrow(
        fastify.supabase,
        requireUser(request).id,
        request.params.id,
      );
      if (league.platform !== 'manual') {
        throw new ApiError(
          400,
          'manual_lineup_only',
          'Only manual leagues accept a direct lineup PUT — Sleeper leagues sync from Sleeper.',
        );
      }

      const { week, slots } = request.body;

      const { data: userRow, error: tierError } = await fastify.supabase
        .from('users')
        .select('subscription_tier')
        .eq('id', requireUser(request).id)
        .single();
      if (tierError) throwAsAccountNotFoundIfMissingRow(tierError);
      if (userRow.subscription_tier !== 'pro' && slots.length > FREE_MAX_MANUAL_LINEUP_SLOTS) {
        throw new ApiError(
          403,
          'manual_lineup_limit_free',
          `Free accounts can have up to ${FREE_MAX_MANUAL_LINEUP_SLOTS} players on a manual lineup. Upgrade to Pro for unlimited roster size.`,
        );
      }

      const playerIds = slots.map((slot) => slot.player_id);
      const duplicatePlayerIds = playerIds.filter((id, index) => playerIds.indexOf(id) !== index);
      if (duplicatePlayerIds.length > 0) {
        throw new ApiError(
          400,
          'duplicate_player_in_lineup',
          'A player can only occupy one lineup slot.',
          {
            player_ids: [...new Set(duplicatePlayerIds)],
          },
        );
      }

      if (playerIds.length > 0) {
        const { data: knownPlayers, error: knownPlayersError } = await fastify.supabase
          .from('players')
          .select('id')
          .in('id', playerIds);
        if (knownPlayersError) throw knownPlayersError;

        const knownPlayerIds = new Set((knownPlayers ?? []).map((p) => p.id));
        const unknownPlayerIds = playerIds.filter((id) => !knownPlayerIds.has(id));
        if (unknownPlayerIds.length > 0) {
          throw new ApiError(400, 'unknown_player_id', 'One or more players do not exist.', {
            player_ids: unknownPlayerIds,
          });
        }
      }

      // Carry last week's lineup in first, so a player whose game has started this week stays
      // locked even if this is the week's first edit.
      await carryManualLineupForward(fastify.supabase, league, week);

      await assertStartedPlayersKept(fastify.supabase, {
        leagueId: league.id,
        season: league.season_year,
        week,
        nextPlayerIds: playerIds,
        now: now(),
      });

      const { error: deleteError } = await fastify.supabase
        .from('lineup_slots')
        .delete()
        .eq('league_id', league.id)
        .eq('week', week);
      if (deleteError) throw deleteError;

      if (slots.length > 0) {
        const { error: insertError } = await fastify.supabase.from('lineup_slots').insert(
          slots.map((slot) => ({
            league_id: league.id,
            week,
            player_id: slot.player_id,
            slot_type: slot.slot_type,
            position_in_lineup: slot.position_in_lineup,
            is_star: slot.is_star,
          })),
        );
        if (insertError) throw insertError;
      }
      await markManualLineupWeek(fastify.supabase, league, week);

      await writeThroughLeagueStakes(fastify.supabase, league.id, week);
      await refreshLineupCache(
        { supabase: fastify.supabase, lineupCache: fastify.lineupCache },
        league,
        week,
        { lineupSource: 'matchup' },
      );

      const syncContext = await getLineupSyncContext({
        supabase: fastify.supabase,
        lineupCache: fastify.lineupCache,
        nflStateSource: fastify.nflStateSource,
      });
      return await buildLineupResponse(
        fastify.supabase,
        league,
        week,
        syncContext.regularSeasonStart,
      );
    },
  );

  fastify.post(
    '/leagues/:id/stars',
    {
      schema: {
        params: z.object({ id: z.string().uuid() }),
        body: z.object({
          week: z.coerce.number().int().positive(),
          player_id: z.string().uuid(),
          is_star: z.boolean(),
        }),
      },
    },
    async (request) => {
      const league = await getOwnedLeagueOrThrow(
        fastify.supabase,
        requireUser(request).id,
        request.params.id,
      );
      const { week, player_id, is_star } = request.body;

      const { data, error } = await fastify.supabase
        .from('lineup_slots')
        .update({ is_star })
        .eq('league_id', league.id)
        .eq('week', week)
        .eq('player_id', player_id)
        .select('id')
        .single();
      if (error || !data) {
        throw new ApiError(
          404,
          'lineup_slot_not_found',
          'No lineup slot found for that player/week.',
        );
      }

      await writeThroughLeagueStakes(fastify.supabase, league.id, week);
      await refreshLineupCache(
        { supabase: fastify.supabase, lineupCache: fastify.lineupCache },
        league,
        week,
      );

      return { week, player_id, is_star };
    },
  );
};

export default leaguesRoutes;
