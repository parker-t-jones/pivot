import type { ErrorReporter } from '@pivot/shared';
import type { LineupCacheProvider } from '../cache/index.js';
import { getFantasyProvider, getSyncPlatforms } from '../providers/index.js';
import type { NflStateSource } from './nfl-state.js';
import {
  getLineupSyncContext,
  syncLeagueLineup,
  type SyncLeagueLineupDeps,
} from './lineup-sync.js';
import { carryManualLineups } from './manualLineupWorker.js';
import type { SupabaseServiceClient } from './supabase.js';

import { DAILY_SYNC_INTERVAL_MS } from './league-sync-state.js';

const PLATFORM_FAILURE_ALERT_THRESHOLD = 5;

export interface WorkerCycleDeps {
  supabase: SupabaseServiceClient;
  lineupCache: LineupCacheProvider;
  nflStateSource: NflStateSource;
  errorReporter?: ErrorReporter;
}

export interface WorkerCycleState {
  lastDailySyncAt: number | null;
}

export interface WorkerCycleResult {
  ran: boolean;
  syncedLeagueCount: number;
  failedLeagueCount: number;
  /** Manual leagues carried into the current week this tick. */
  carriedManualLeagueCount: number;
  nextState: WorkerCycleState;
}

/**
 * One polling tick of the lineup sync worker (PLAN.md Section 11 Sprint 3 note).
 * Cadence keys off schedule-derived `display_phase` (same as the fetch guard) — not Sleeper
 * `season_type`:
 *
 * - `display_phase` `'regular'` or `'post'`: sync every tick (caller polls every 5 minutes).
 * - `'off'` / `'pre'`: sync at most once a day (roster fallback path).
 *
 * In `'regular'` / `'post'`, manual lineups are carried into the current week first, so a
 * user's manual lineup persists across weeks without them re-entering it.
 */
export async function runWorkerCycle(
  deps: WorkerCycleDeps,
  state: WorkerCycleState,
  now: number = Date.now(),
): Promise<WorkerCycleResult> {
  const syncContext = await getLineupSyncContext(deps);
  const isActiveSeason =
    syncContext.displayPhase === 'regular' || syncContext.displayPhase === 'post';
  const dueForDailySync =
    state.lastDailySyncAt === null || now - state.lastDailySyncAt >= DAILY_SYNC_INTERVAL_MS;

  if (!isActiveSeason && !dueForDailySync) {
    return {
      ran: false,
      syncedLeagueCount: 0,
      failedLeagueCount: 0,
      carriedManualLeagueCount: 0,
      nextState: state,
    };
  }

  const syncDeps: SyncLeagueLineupDeps = deps;
  let carriedManualLeagueCount = 0;
  if (isActiveSeason) {
    try {
      const carried = await carryManualLineups(syncDeps, syncContext.week);
      carriedManualLeagueCount = carried.carriedLeagueCount;
    } catch (carryError) {
      // External syncs still run; the next tick retries the carry.
      console.error('Manual lineup carry failed:', carryError);
    }
  }

  const { data: leagues, error } = await deps.supabase
    .from('leagues')
    .select('id, user_id, platform, external_league_id, external_roster_id, season_year')
    .in('platform', getSyncPlatforms());
  if (error) throw error;

  let syncedLeagueCount = 0;
  let failedLeagueCount = 0;
  const attemptedSnapshots = new Set<string>();
  const failuresByPlatform = new Map<string, number>();
  for (const league of leagues ?? []) {
    const externalLeagueId = league.external_league_id;
    const provider = getFantasyProvider(league.platform, league.user_id);
    if (!provider) continue;
    const snapshotKey = JSON.stringify([league.platform, externalLeagueId, league.season_year]);
    if (externalLeagueId && provider?.fetchLeagueSnapshot && !attemptedSnapshots.has(snapshotKey)) {
      attemptedSnapshots.add(snapshotKey);
      try {
        const snapshot = await provider.fetchLeagueSnapshot({
          externalLeagueId,
          seasonYear: league.season_year,
          week: syncContext.week,
        });
        const { error: snapshotError } = await deps.supabase.rpc(
          'replace_fantasy_league_snapshot',
          {
            p_platform: league.platform,
            p_external_league_id: externalLeagueId,
            p_season_year: league.season_year,
            p_week: syncContext.week,
            p_matchups: snapshot.matchups,
            p_teams: snapshot.teams.map((team) => ({
              external_team_id: team.externalTeamId,
              name: team.name,
              owner_external_id: team.ownerExternalId,
              owner_display_name: team.ownerDisplayName,
              starters: (snapshot.starters[team.externalTeamId] ?? []).map((slot) => ({ ...slot })),
            })),
          },
        );
        if (snapshotError) throw snapshotError;
      } catch (error_) {
        console.error(
          `Snapshot sync failed for ${league.platform} league ${externalLeagueId}:`,
          error_,
        );
      }
    }

    try {
      await syncLeagueLineup(syncDeps, league, {
        week: syncContext.week,
        displayPhase: syncContext.displayPhase,
      });
      syncedLeagueCount++;
    } catch (error_) {
      failedLeagueCount++;
      failuresByPlatform.set(league.platform, (failuresByPlatform.get(league.platform) ?? 0) + 1);
      console.error(`Lineup sync failed for league ${league.id}:`, error_);
    }
  }

  for (const [platform, failedLeagues] of failuresByPlatform) {
    if (failedLeagues <= PLATFORM_FAILURE_ALERT_THRESHOLD) continue;
    const message = `Lineup sync failed for ${failedLeagues} ${platform} leagues in one cycle.`;
    console.error(`[lineup-sync-worker] ALERT ${message}`);
    deps.errorReporter?.captureException(new Error(message), { platform, failedLeagues });
  }

  return {
    ran: true,
    syncedLeagueCount,
    failedLeagueCount,
    carriedManualLeagueCount,
    nextState: { lastDailySyncAt: isActiveSeason ? state.lastDailySyncAt : now },
  };
}
