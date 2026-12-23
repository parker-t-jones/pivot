/**
 * Seeds `public.games` from the committed `data/nfl-schedule-YYYY.json` (Sprint 10 Phase 2.5).
 * No network — regenerate the JSON with `pnpm fetch:nfl-schedule` when the slate changes.
 *
 * Only unplayed games are written: a live or final game keeps its status, and a file with no time
 * for a game never replaces a time the database already has.
 *
 * Idempotent: upserts on `sportradar_id` (= schedule `external_id`, e.g. `seed:espn:{id}`) until
 * real Sportradar ids land with Sprint 2 ingestion.
 *
 * Usage: `pnpm seed:schedule` from the repo root (apply migrations first, including season_type).
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import type { NflScheduleFile, ScheduleGameRecord } from './fetch-nfl-schedule.js';
import { bootstrapSeedScript, RemoteSafetyError } from './remoteSafety.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SEASON_YEAR = 2026;
const SCHEDULE_PATH = path.resolve(__dirname, `../data/nfl-schedule-${SEASON_YEAR}.json`);

export interface GameSeedRow {
  sportradar_id: string;
  season_year: number;
  season_type: 'pre' | 'regular' | 'post';
  week: number;
  scheduled_start: string;
  kickoff_confirmed: boolean;
  home_team_id: string;
  away_team_id: string;
  status: string;
  venue: string | null;
}

export function toGameSeedRow(
  game: ScheduleGameRecord,
  teamIdByAbbreviation: ReadonlyMap<string, string>,
): GameSeedRow {
  const homeTeamId = teamIdByAbbreviation.get(game.home_team);
  const awayTeamId = teamIdByAbbreviation.get(game.away_team);
  if (!homeTeamId) {
    throw new Error(`Unknown home team abbreviation: ${game.home_team} (${game.external_id})`);
  }
  if (!awayTeamId) {
    throw new Error(`Unknown away team abbreviation: ${game.away_team} (${game.external_id})`);
  }
  return {
    sportradar_id: game.external_id,
    season_year: game.season_year,
    season_type: game.season_type,
    week: game.week,
    scheduled_start: game.scheduled_start,
    kickoff_confirmed: game.kickoff_confirmed ?? !isEasternMidnight(game.scheduled_start),
    home_team_id: homeTeamId,
    away_team_id: awayTeamId,
    status: game.status,
    venue: game.venue,
  };
}

/** ESPN's placeholder for a game with no time. Files fetched before `kickoff_confirmed` have only this. */
export function isEasternMidnight(iso: string): boolean {
  const time = new Date(iso).toLocaleTimeString('en-US', {
    timeZone: 'America/New_York',
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  });
  return time === '00:00';
}

export interface ExistingGame {
  sportradar_id: string | null;
  status: string;
  kickoff_confirmed: boolean;
}

/** The rows safe to upsert over what the database has. */
export function rowsToSeed(
  rows: readonly GameSeedRow[],
  existing: readonly ExistingGame[],
): GameSeedRow[] {
  const byId = new Map(existing.map((game) => [game.sportradar_id, game]));
  return rows.filter((row) => {
    const current = byId.get(row.sportradar_id);
    if (current === undefined) return true;
    if (current.status !== 'scheduled') return false;
    return row.kickoff_confirmed || !current.kickoff_confirmed;
  });
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export async function seedSchedule(
  schedulePath: string = SCHEDULE_PATH,
): Promise<{ upserted: number; pre: number; regular: number }> {
  const supabaseUrl = process.env['SUPABASE_URL'];
  const serviceRoleKey = process.env['SUPABASE_SERVICE_ROLE_KEY'];
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      'Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY. Set them in services/api/.env.',
    );
  }

  const raw = await readFile(schedulePath, 'utf8');
  const schedule = JSON.parse(raw) as NflScheduleFile;
  if (!Array.isArray(schedule.games) || schedule.games.length === 0) {
    throw new Error(`Schedule file has no games: ${schedulePath}`);
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey);
  const { data: teams, error: teamsError } = await supabase
    .from('teams')
    .select('id, abbreviation');
  if (teamsError) throw teamsError;
  if (!teams || teams.length === 0) {
    throw new Error('No teams found. Run the Sprint 1 teams seed before seeding the schedule.');
  }
  const teamIdByAbbreviation = new Map(teams.map((t) => [t.abbreviation, t.id]));

  const { data: existing, error: existingError } = await supabase
    .from('games')
    .select('sportradar_id, status, kickoff_confirmed')
    .eq('season_year', schedule.season_year);
  if (existingError) throw existingError;

  const allRows = schedule.games.map((g) => toGameSeedRow(g, teamIdByAbbreviation));
  const rows = rowsToSeed(allRows, (existing ?? []) as ExistingGame[]);
  if (rows.length < allRows.length) {
    console.log(`Leaving ${allRows.length - rows.length} played or already-timed games alone.`);
  }
  const pre = rows.filter((r) => r.season_type === 'pre').length;
  const regular = rows.filter((r) => r.season_type === 'regular').length;

  console.log(
    `Upserting ${rows.length} games from ${schedulePath} (${pre} pre, ${regular} regular)...`,
  );

  for (const batch of chunk(rows, 200)) {
    const { error } = await supabase.from('games').upsert(batch, { onConflict: 'sportradar_id' });
    if (error) throw error;
  }

  console.log(`Done. Upserted ${rows.length} games.`);
  return { upserted: rows.length, pre, regular };
}

const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    bootstrapSeedScript({ argv: process.argv.slice(2), scriptName: 'seed:schedule' });
    seedSchedule().catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    });
  } catch (error: unknown) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = error instanceof RemoteSafetyError ? error.exitCode : 1;
  }
}
