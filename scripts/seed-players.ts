/**
 * Seeds `public.players` from Sleeper's public players dump (Sprint 3).
 *
 * Sportradar ingestion (Sprint 2) is deferred, so this replaces the originally planned
 * Sportradar backfill (PLAN.md Section 11, Sprint 3 note). `sportradar_id` is left NULL
 * and will be populated when Sprint 2 lands.
 *
 * Idempotent: upserts on `sleeper_id`, safe to re-run with `pnpm seed:players`.
 * The lineup worker does not run this seed — refresh it on a schedule outside the worker.
 *
 * A player is eligible when `active` is true, `team` is non-empty, and `fantasy_positions`
 * includes QB, RB, WR, TE, or K. A missing `fantasy_positions` falls back to primary
 * `position`. The stored `position` is the first allowed fantasy position in the order
 * QB, RB, WR, TE, K. Dump rows whose only fantasy position is DEF are skipped; team
 * defenses are synthesized (`buildDefensePlayerRows`).
 *
 * Usage: `pnpm seed:players` from the repo root.
 */
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import type { Position } from '@pivot/shared';
import { downloadPlayerIds, mergePlayerIds, type PlayerIds } from './playerIdMap.js';
import { bootstrapSeedScript, RemoteSafetyError } from './remoteSafety.js';

const SLEEPER_PLAYERS_URL = 'https://api.sleeper.app/v1/players/nfl';

/** Fantasy positions stored on `players`. Order is the storage priority. */
const FANTASY_POSITIONS: readonly Position[] = ['QB', 'RB', 'WR', 'TE', 'K'];

/**
 * Known mismatches between Sleeper's `team` field on individual players and our
 * `teams.abbreviation` seed (Sprint 1). `null` means the code is historical/defunct and
 * should be dropped rather than mapped — it won't appear on an active roster.
 *
 * Kept as a small static const here (not a DB table): it's tiny, unlikely to change
 * mid-season, and version-controlled alongside the script that uses it.
 */
const SLEEPER_TEAM_ABBREVIATION_OVERRIDES: Record<string, string | null> = {
  LA: 'LAR',
  WAS: 'WAS',
  WSH: 'WAS',
  JAX: 'JAX',
  JAC: 'JAX',
  OAK: null,
  SD: null,
  STL: null,
};

export interface SleeperPlayer {
  player_id: string;
  first_name: string | null;
  last_name: string | null;
  position: string | null;
  /** Omitted or null → fall back to primary `position`. */
  fantasy_positions?: string[] | null;
  team: string | null;
  active: boolean;
  number: number | null;
  /** ESPN athlete id; boxscore stats for props are keyed by it. Number or string in the dump. */
  espn_id?: string | number | null;
  yahoo_id?: string | number | null;
}

export type SleeperPlayersResponse = Record<string, SleeperPlayer>;

interface PlayerRow {
  sleeper_id: string;
  first_name: string;
  last_name: string;
  position: Position;
  team_id: string;
  active: boolean;
  jersey_number: number | null;
  espn_id: string | null;
  yahoo_id: string | null;
}

/** Sleeper's `espn_id` as a string, or null when missing or not a positive whole number. */
export function espnIdOf(player: { espn_id?: string | number | null | undefined }): string | null {
  return positiveIntegerId(player.espn_id);
}

function positiveIntegerId(raw: string | number | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  return /^[1-9][0-9]*$/.test(text) ? text : null;
}

/**
 * Resolves a Sleeper team code to one of our `teams.abbreviation` values.
 * Returns `null` for defunct codes that should be dropped.
 */
export function resolveTeamAbbreviation(sleeperTeam: string): string | null {
  if (sleeperTeam in SLEEPER_TEAM_ABBREVIATION_OVERRIDES) {
    return SLEEPER_TEAM_ABBREVIATION_OVERRIDES[sleeperTeam] ?? null;
  }
  return sleeperTeam;
}

/**
 * First QB/RB/WR/TE/K among `fantasy_positions`, scanning in that order.
 * Missing `fantasy_positions` uses primary `position`.
 */
export function storedFantasyPosition(player: SleeperPlayer): Position | null {
  const listed =
    player.fantasy_positions == null
      ? player.position == null
        ? []
        : [player.position]
      : player.fantasy_positions;
  for (const position of FANTASY_POSITIONS) {
    if (listed.includes(position)) return position;
  }
  return null;
}

/**
 * True if a Sleeper player entry should be seeded as a `players` row.
 * Excludes free agents (no team), inactive players, and anyone without a
 * QB/RB/WR/TE/K fantasy position. Team defenses are synthesized separately
 * (`buildDefensePlayerRows`) — a dump row whose fantasy position is only DEF
 * is excluded here.
 */
export function isEligibleSleeperPlayer(player: SleeperPlayer): boolean {
  return (
    player.active === true &&
    player.team !== null &&
    player.team !== '' &&
    storedFantasyPosition(player) !== null
  );
}

export function toPlayerRow(
  player: SleeperPlayer,
  teamIdByAbbreviation: ReadonlyMap<string, string>,
): PlayerRow | null {
  const position = storedFantasyPosition(player);
  if (!position) return null;
  if (!player.team) return null;
  const abbreviation = resolveTeamAbbreviation(player.team);
  if (!abbreviation) return null;
  const teamId = teamIdByAbbreviation.get(abbreviation);
  if (!teamId) return null;

  return {
    sleeper_id: player.player_id,
    first_name: player.first_name ?? '',
    last_name: player.last_name ?? '',
    position,
    team_id: teamId,
    active: true,
    jersey_number: player.number ?? null,
    espn_id: espnIdOf(player),
    yahoo_id: positiveIntegerId(player.yahoo_id),
  };
}

/** One synthesized DEF row per team, per Sprint 3 spec — not sourced from the Sleeper dump. */
export function buildDefensePlayerRows(
  teams: readonly { id: string; abbreviation: string }[],
): PlayerRow[] {
  return teams.map((team) => ({
    sleeper_id: team.abbreviation,
    first_name: '',
    last_name: 'Defense',
    position: 'DEF' as Position,
    team_id: team.id,
    active: true,
    jersey_number: null,
    espn_id: null,
    yahoo_id: null,
  }));
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export async function seedPlayers(): Promise<void> {
  const supabaseUrl = process.env['SUPABASE_URL'];
  const serviceRoleKey = process.env['SUPABASE_SERVICE_ROLE_KEY'];
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      'Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY. Set them in services/api/.env.',
    );
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey);

  console.log(`Fetching teams from ${supabaseUrl}...`);
  const { data: teams, error: teamsError } = await supabase
    .from('teams')
    .select('id, abbreviation');
  if (teamsError) throw teamsError;
  if (!teams || teams.length === 0) {
    throw new Error('No teams found. Run the Sprint 1 teams seed before seeding players.');
  }
  const teamIdByAbbreviation = new Map(teams.map((t) => [t.abbreviation, t.id]));

  console.log(`Fetching player dump from ${SLEEPER_PLAYERS_URL}...`);
  const response = await fetch(SLEEPER_PLAYERS_URL);
  if (!response.ok) {
    throw new Error(`Sleeper players request failed: ${response.status} ${response.statusText}`);
  }
  const sleeperPlayers = (await response.json()) as SleeperPlayersResponse;

  const playerRows: PlayerRow[] = [];
  let skippedInactiveOrFreeAgentOrIneligiblePosition = 0;
  let skippedUnmappedTeam = 0;
  for (const player of Object.values(sleeperPlayers)) {
    if (!isEligibleSleeperPlayer(player)) {
      skippedInactiveOrFreeAgentOrIneligiblePosition++;
      continue;
    }
    const row = toPlayerRow(player, teamIdByAbbreviation);
    if (!row) {
      skippedUnmappedTeam++;
      continue;
    }
    playerRows.push(row);
  }

  const defenseRows = buildDefensePlayerRows(teams);
  const ids = await downloadPlayerIds();
  const stored: PlayerIds[] = [];
  if (ids.size) {
    // Include inactive players and rows outside this seed in the collision check.
    for (;;) {
      const { data, error } = await supabase
        .from('players')
        .select('sleeper_id, espn_id, yahoo_id')
        .order('id')
        .range(stored.length, stored.length + 499);
      if (error) throw error;
      if (!data.length) break;
      stored.push(...data);
    }
  }
  const { rows, warnings, coverage } = mergePlayerIds(playerRows, ids, stored);
  for (const warning of warnings) console.warn(warning);
  const allRows = [...rows, ...defenseRows];

  console.log(
    `Upserting ${allRows.length} players (${playerRows.length} individual, ${defenseRows.length} defenses). ` +
      `Skipped ${skippedInactiveOrFreeAgentOrIneligiblePosition} inactive/free-agent/non-fantasy-position, ` +
      `${skippedUnmappedTeam} with unmapped/defunct team codes.`,
  );

  for (const batch of chunk(allRows, 500)) {
    const { error } = await supabase.from('players').upsert(batch, { onConflict: 'sleeper_id' });
    if (error) throw error;
  }

  const positionCounts: Record<Position, number> = {
    QB: 0,
    RB: 0,
    WR: 0,
    TE: 0,
    K: 0,
    DEF: 0,
  };
  for (const row of allRows) {
    positionCounts[row.position] += 1;
  }
  for (const { provider, before, after, added, duplicates } of coverage) {
    console.log(
      `${provider}: ${before} → ${after} of ${rows.length} fantasy-position players ` +
        `(+${added} from DynastyProcess, ${duplicates} duplicate Sleeper assignments)`,
    );
  }
  console.log('Done.');
  console.log(
    `[seed-players] QB=${positionCounts.QB} RB=${positionCounts.RB} WR=${positionCounts.WR} TE=${positionCounts.TE} K=${positionCounts.K} DEF=${positionCounts.DEF}`,
  );
}

const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    bootstrapSeedScript({ argv: process.argv.slice(2), scriptName: 'seed:players' });
    seedPlayers().catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    });
  } catch (error: unknown) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = error instanceof RemoteSafetyError ? error.exitCode : 1;
  }
}
