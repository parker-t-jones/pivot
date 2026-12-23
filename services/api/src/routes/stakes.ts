import type { Json } from '../lib/database.types.js';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { isBetCondition } from '../lib/betIndex.js';
import { demoAccountFixed, userIsDemo } from '../lib/demoAccount.js';
import { demoStakesResponse } from '../lib/demoFixture.js';
import { ApiError, throwAsAccountNotFoundIfMissingRow } from '../lib/errors.js';
import {
  FREE_BET_LIMIT,
  countFreeSlots,
  countsTowardFreeCap,
  slotIdOf,
  spentSlotRows,
} from '../lib/freeSlots.js';
import { gameHasKickedOff } from '../lib/kickoff.js';
import { getCurrentNflState } from '../lib/nfl-state.js';
import { isLegacyPick } from '../lib/pickRows.js';
import { requireUser } from '../plugins/auth.js';
import '../plugins/services.js';

const STAKE_TYPES = ['SPREAD', 'TOTAL_OVER', 'TOTAL_UNDER', 'MONEYLINE', 'SURVIVOR'] as const;
type ManualStakeType = (typeof STAKE_TYPES)[number];

const TEAM_TYPES = new Set<ManualStakeType>(['SPREAD', 'MONEYLINE', 'SURVIVOR']);
const TOTAL_TYPES = new Set<ManualStakeType>(['TOTAL_OVER', 'TOTAL_UNDER']);
const FANTASY_TYPES = new Set(['ROSTERED', 'OPPONENT_ROSTERED']);

const postBody = z.object({
  type: z.enum(STAKE_TYPES),
  gameId: z.string().uuid(),
  teamId: z.string().uuid().optional(),
  line: z.number().finite().optional(),
});

const weekQuery = z.object({
  week: z.coerce.number().int().min(0).optional(),
});

interface GameRow {
  id: string;
  season_year: number;
  week: number;
  season_type: string;
  status: string;
  home_team_id: string;
  away_team_id: string;
  scheduled_start: string;
  kickoff_confirmed?: boolean;
}

interface TeamRow {
  id: string;
  abbreviation: string;
  name: string;
}

interface StakeRow {
  id: string;
  user_id: string;
  season: number;
  week: number;
  game_id: string;
  subject: Json;
  condition: Json;
  source: string;
  weight: number;
  created_at: string;
  slip_id: string | null;
}

const STAKE_COLUMNS =
  'id, user_id, season, week, game_id, subject, condition, source, weight, created_at, slip_id';

function conditionType(condition: Json): string | null {
  if (condition === null || typeof condition !== 'object' || Array.isArray(condition)) return null;
  const type = condition['type'];
  return typeof type === 'string' ? type : null;
}

function conditionLine(condition: Json): number | null {
  if (condition === null || typeof condition !== 'object' || Array.isArray(condition)) return null;
  const line = condition['line'];
  return typeof line === 'number' ? line : null;
}

function isHalfPoint(line: number): boolean {
  const doubled = line * 2;
  return Math.abs(doubled - Math.round(doubled)) < 1e-6;
}

function lineError(type: ManualStakeType, line: number | undefined): boolean {
  if (type === 'MONEYLINE' || type === 'SURVIVOR') return line !== undefined;
  if (line === undefined || !isHalfPoint(line)) return true;
  if (type === 'SPREAD') return Math.abs(line) > 50;
  return line < 10 || line > 100;
}

function subjectsMatch(stored: Json, next: Json): boolean {
  return JSON.stringify(stored) === JSON.stringify(next);
}

function sameStake(
  row: StakeRow,
  type: ManualStakeType,
  subject: Json,
  line: number | undefined,
): boolean {
  if (conditionType(row.condition) !== type) return false;
  if (!subjectsMatch(row.subject, subject)) return false;
  return conditionLine(row.condition) === (line ?? null);
}

function stakeResponse(row: StakeRow) {
  return {
    id: row.id,
    user_id: row.user_id,
    season: row.season,
    week: row.week,
    game_id: row.game_id,
    subject: row.subject,
    condition: row.condition,
    source: row.source,
    weight: row.weight,
    created_at: row.created_at,
  };
}

export interface StakesRoutesOptions {
  /** Clock for the kickoff check. Tests pin it. */
  now?: () => Date;
}

/** Manual spread, total, moneyline, and survivor stakes. Fantasy rows stay on sync. */
const stakesRoutes: FastifyPluginAsyncZod<StakesRoutesOptions> = async (fastify, opts) => {
  const now = opts.now ?? (() => new Date());
  fastify.addHook('preHandler', fastify.authenticate);
  fastify.addHook('preHandler', async (request) => {
    if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') {
      return;
    }
    const user = requireUser(request);
    if (await userIsDemo(fastify.supabase, user.id)) throw demoAccountFixed();
  });

  fastify.post('/stakes', { schema: { body: postBody } }, async (request, reply) => {
    const user = requireUser(request);
    const { type, gameId, teamId, line } = request.body;
    const nfl = await getCurrentNflState(fastify);
    const season = Number(nfl.season);
    if (!Number.isInteger(season)) {
      throw new ApiError(400, 'stake_game_invalid', 'That game is not open for a bet.');
    }

    const { data: game, error: gameError } = await fastify.supabase
      .from('games')
      .select(
        'id, season_year, week, season_type, status, home_team_id, away_team_id, scheduled_start, kickoff_confirmed',
      )
      .eq('id', gameId)
      .maybeSingle();
    if (gameError) throw gameError;
    const row = game as GameRow | null;
    if (
      row === null ||
      row.season_year !== season ||
      row.season_type !== 'regular' ||
      row.status === 'final'
    ) {
      throw new ApiError(400, 'stake_game_invalid', 'That game is not open for a bet.');
    }

    if (TEAM_TYPES.has(type)) {
      if (teamId === undefined || (teamId !== row.home_team_id && teamId !== row.away_team_id)) {
        throw new ApiError(400, 'stake_team_invalid', 'Pick a team in that game.');
      }
    }
    if (lineError(type, line)) {
      throw new ApiError(400, 'stake_line_invalid', 'That line is not valid.');
    }

    const subject: Json = TOTAL_TYPES.has(type)
      ? { type: 'GAME', gameId }
      : { type: 'TEAM', teamId: teamId ?? '' };
    const condition: Json =
      type === 'MONEYLINE'
        ? { type: 'MONEYLINE', side: 'TEAM' }
        : type === 'SURVIVOR'
          ? { type: 'SURVIVOR' }
          : { type, line: line ?? 0 };

    const { data: existing, error: existingError } = await fastify.supabase
      .from('stakes')
      .select(STAKE_COLUMNS)
      .eq('user_id', user.id)
      .eq('season', row.season_year)
      .eq('week', row.week);
    if (existingError) throw existingError;
    const weekRows = (existing ?? []) as StakeRow[];
    // Duplicates are checked against full-game singles only; a leg or a 1H line is not the same pick.
    const owned = weekRows.filter((stake) => isLegacyPick(stake));

    if (
      type === 'SURVIVOR' &&
      owned.some((stake) => conditionType(stake.condition) === 'SURVIVOR')
    ) {
      throw new ApiError(
        409,
        'survivor_pick_exists',
        'A survivor pick already exists for this week.',
      );
    }
    if (owned.some((stake) => sameStake(stake, type, subject, line))) {
      throw new ApiError(409, 'stake_duplicate', 'That stake already exists.');
    }

    const { data: userRow, error: userError } = await fastify.supabase
      .from('users')
      .select('subscription_tier')
      .eq('id', user.id)
      .single();
    if (userError) throwAsAccountNotFoundIfMissingRow(userError);
    const { used: counted } = countFreeSlots(
      weekRows,
      await spentSlotRows(fastify.supabase, user.id, row.season_year, row.week),
    );
    if (
      userRow.subscription_tier !== 'pro' &&
      countsTowardFreeCap(condition) &&
      counted >= FREE_BET_LIMIT
    ) {
      throw new ApiError(
        403,
        'stake_limit_free',
        `Free accounts can track up to ${FREE_BET_LIMIT} bets a week. Upgrade to Pro for unlimited bets.`,
        { limit: FREE_BET_LIMIT },
      );
    }

    const { data: created, error: insertError } = await fastify.supabase
      .from('stakes')
      .insert({
        user_id: user.id,
        season: row.season_year,
        week: row.week,
        game_id: row.id,
        subject,
        condition,
        source: 'MANUAL',
        weight: 1,
      })
      .select(STAKE_COLUMNS)
      .single();
    if (insertError) throw insertError;

    await fastify.lineupCache.addUserBet(row.id, user.id, row.week);
    return reply.status(201).send({ stake: stakeResponse(created as StakeRow) });
  });

  fastify.get('/stakes', { schema: { querystring: weekQuery } }, async (request) => {
    const user = requireUser(request);
    const nfl = await getCurrentNflState(fastify);
    const season = Number(nfl.season);
    const week = request.query.week ?? nfl.week;
    if (await userIsDemo(fastify.supabase, user.id)) {
      return demoStakesResponse(user.id, Number.isInteger(season) ? season : 0, week, new Date());
    }

    const { data, error } = await fastify.supabase
      .from('stakes')
      .select(STAKE_COLUMNS)
      .eq('user_id', user.id)
      .eq('season', season)
      .eq('week', week);
    if (error) throw error;

    const weekRows = (data ?? []) as StakeRow[];
    const slots = countFreeSlots(
      weekRows,
      await spentSlotRows(fastify.supabase, user.id, season, week),
    );
    // Old app builds can only show the pre-props shapes. Props, quarter/half lines, and parlay
    // legs are hidden here and listed by `GET /picks`; their slots fold into free_slots_spent.
    const stakes = weekRows
      .filter((stake) => !FANTASY_TYPES.has(conditionType(stake.condition) ?? ''))
      .filter((stake) => isLegacyPick(stake))
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
    const shownSlots = new Set(
      stakes.flatMap((stake) => {
        const slot = slotIdOf(stake);
        return slot === null ? [] : [slot];
      }),
    ).size;

    const gameIds = [...new Set(stakes.map((stake) => stake.game_id))];
    const gamesById = new Map<string, GameRow>();
    const teamsById = new Map<string, TeamRow>();
    if (gameIds.length > 0) {
      const { data: games, error: gamesError } = await fastify.supabase
        .from('games')
        .select(
          'id, season_year, week, season_type, status, home_team_id, away_team_id, scheduled_start, kickoff_confirmed',
        )
        .in('id', gameIds);
      if (gamesError) throw gamesError;
      for (const game of (games ?? []) as GameRow[]) gamesById.set(game.id, game);

      const teamIds = [
        ...new Set(
          [...gamesById.values()].flatMap((game) => [game.home_team_id, game.away_team_id]),
        ),
      ];
      if (teamIds.length > 0) {
        const { data: teams, error: teamsError } = await fastify.supabase
          .from('teams')
          .select('id, abbreviation, name')
          .in('id', teamIds);
        if (teamsError) throw teamsError;
        for (const team of (teams ?? []) as TeamRow[]) teamsById.set(team.id, team);
      }
    }

    return {
      week,
      free_slots_spent: slots.used - shownSlots,
      stakes: stakes.map((stake) => {
        const game = gamesById.get(stake.game_id);
        const home = game ? teamsById.get(game.home_team_id) : undefined;
        const away = game ? teamsById.get(game.away_team_id) : undefined;
        return {
          ...stakeResponse(stake),
          game: game
            ? {
                scheduled_start: game.scheduled_start,
                kickoff_confirmed: game.kickoff_confirmed ?? true,
                status: game.status,
                home_team_id: game.home_team_id,
                away_team_id: game.away_team_id,
                home_team: home?.abbreviation ?? '',
                away_team: away?.abbreviation ?? '',
                home_team_name: home?.name ?? '',
                away_team_name: away?.name ?? '',
              }
            : null,
        };
      }),
    };
  });

  fastify.delete(
    '/stakes/:id',
    { schema: { params: z.object({ id: z.string().uuid() }) } },
    async (request, reply) => {
      const user = requireUser(request);
      const { data, error } = await fastify.supabase
        .from('stakes')
        .select(STAKE_COLUMNS)
        .eq('id', request.params.id)
        .eq('user_id', user.id)
        .maybeSingle();
      if (error) throw error;
      const stake = data as StakeRow | null;
      if (stake === null) {
        throw new ApiError(404, 'stake_not_found', 'Stake not found.');
      }
      const type = conditionType(stake.condition);
      if (type !== null && FANTASY_TYPES.has(type)) {
        throw new ApiError(403, 'stake_managed_by_sync', 'This stake is managed by league sync.');
      }
      if (stake.slip_id) {
        throw new ApiError(409, 'pick_in_slip', 'Remove the whole parlay instead.');
      }

      // Removing a started pick is allowed, but its free slot stays spent for the week.
      // The spent row is written first: if the delete then fails, the live row still
      // wins in spentSlotRows and nothing is counted twice.
      if (countsTowardFreeCap(stake.condition)) {
        const { data: game, error: gameError } = await fastify.supabase
          .from('games')
          .select('status, scheduled_start, kickoff_confirmed')
          .eq('id', stake.game_id)
          .maybeSingle();
        if (gameError) throw gameError;
        const kickoff = game as Pick<
          GameRow,
          'status' | 'scheduled_start' | 'kickoff_confirmed'
        > | null;
        if (kickoff !== null && gameHasKickedOff(kickoff, now())) {
          const { error: spentError } = await fastify.supabase.from('stake_spent_slots').upsert(
            {
              stake_id: stake.id,
              slots: 1,
              user_id: user.id,
              season: stake.season,
              week: stake.week,
              game_id: stake.game_id,
            },
            { onConflict: 'stake_id', ignoreDuplicates: true },
          );
          if (spentError) throw spentError;
        }
      }

      const { error: deleteError } = await fastify.supabase
        .from('stakes')
        .delete()
        .eq('id', stake.id)
        .eq('user_id', user.id);
      if (deleteError) throw deleteError;

      const { data: rest, error: restError } = await fastify.supabase
        .from('stakes')
        .select('condition')
        .eq('user_id', user.id)
        .eq('game_id', stake.game_id)
        .eq('season', stake.season)
        .eq('week', stake.week);
      if (restError) throw restError;
      const stillBet = ((rest ?? []) as { condition: Json }[]).some((other) =>
        isBetCondition(other.condition),
      );
      if (!stillBet) {
        await fastify.lineupCache.removeUserBet(stake.game_id, user.id, stake.week);
      }
      return reply.status(204).send();
    },
  );
};

export default stakesRoutes;
