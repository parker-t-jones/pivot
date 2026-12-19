import { beforeEach, describe, expect, it, vi } from 'vitest';
import { unreachableNflStateSource } from './nflStateSource.test-helper.js';
import type { SupabaseServiceClient } from './supabase.js';

const { getLineupSyncContext } = vi.hoisted(() => ({ getLineupSyncContext: vi.fn() }));
const { syncLeagueLineup } = vi.hoisted(() => ({ syncLeagueLineup: vi.fn() }));

const { carryManualLineups } = vi.hoisted(() => ({ carryManualLineups: vi.fn() }));

vi.mock('./lineup-sync.js', () => ({ getLineupSyncContext, syncLeagueLineup }));
vi.mock('./manualLineupWorker.js', () => ({ carryManualLineups }));

const sleeper = vi.hoisted(() => ({
  getLeague: vi.fn(),
  getLeagueRosters: vi.fn(),
  getLeagueUsers: vi.fn(),
  getLeagueMatchups: vi.fn(),
}));
vi.mock('../providers/sleeper-client.js', () => ({ sleeperClient: sleeper }));

const replaceSnapshot = vi.fn();

const { runWorkerCycle } = await import('./worker-cycle.js');

interface FakeLeagueRow {
  id: string;
  user_id: string;
  platform: string;
  external_league_id: string | null;
  external_roster_id: string | null;
  season_year: number;
}

function makeSupabase(leagues: FakeLeagueRow[]): SupabaseServiceClient {
  return {
    rpc: replaceSnapshot,
    from: () => ({
      select: () => ({
        in: (_column: string, platforms: string[]) =>
          Promise.resolve({
            data: leagues.filter((league) => platforms.includes(league.platform)),
            error: null,
          }),
      }),
    }),
  } as unknown as SupabaseServiceClient;
}

const NOON = new Date('2026-11-15T12:00:00Z').getTime();
const league = (id: string): FakeLeagueRow => ({
  id,
  user_id: `user-${id}`,
  platform: 'sleeper',
  external_league_id: `ext-${id}`,
  external_roster_id: '1',
  season_year: 2026,
});

describe('runWorkerCycle', () => {
  // getLineupSyncContext is mocked, so neither dependency is read.
  const caches = { lineupCache: {} as never, nflStateSource: unreachableNflStateSource };

  beforeEach(() => {
    vi.resetAllMocks();
    sleeper.getLeague.mockResolvedValue({ roster_positions: ['QB', 'FLEX', 'BN'] });
    sleeper.getLeagueRosters.mockResolvedValue([]);
    sleeper.getLeagueUsers.mockResolvedValue([]);
    sleeper.getLeagueMatchups.mockResolvedValue([]);
    replaceSnapshot.mockResolvedValue({ error: null });
    carryManualLineups.mockResolvedValue({ carriedLeagueCount: 0, failedLeagueCount: 0 });
  });

  it('only syncs ESPN snapshots and lineups for allowlisted users', async () => {
    vi.stubEnv('FEATURE_ESPN', 'user-a');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ seasonId: 2026, settings: { name: 'League' }, teams: [] })),
    );
    try {
      getLineupSyncContext.mockResolvedValue({ week: 10, displayPhase: 'regular' });
      const supabase = makeSupabase(['a', 'b'].map((id) => ({ ...league(id), platform: 'espn' })));
      await runWorkerCycle({ ...caches, supabase }, { lastDailySyncAt: NOON }, NOON);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(syncLeagueLineup).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        expect.objectContaining({ id: 'a' }),
        expect.anything(),
      );
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it('syncs every tick when display_phase is regular, regardless of lastDailySyncAt', async () => {
    getLineupSyncContext.mockResolvedValue({
      week: 10,
      displayPhase: 'regular',
      regularSeasonStart: '2026-09-09',
      seasonType: 'regular',
    });
    syncLeagueLineup.mockResolvedValue({ slotCount: 9, lineupSource: 'matchup', week: 10 });
    const supabase = makeSupabase([league('a'), league('b')]);

    const result = await runWorkerCycle({ ...caches, supabase }, { lastDailySyncAt: NOON }, NOON);

    expect(result.ran).toBe(true);
    expect(result.syncedLeagueCount).toBe(2);
    expect(result.failedLeagueCount).toBe(0);
    expect(syncLeagueLineup).toHaveBeenCalledTimes(2);
    expect(syncLeagueLineup).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ id: 'a' }),
      { week: 10, displayPhase: 'regular' },
    );
    expect(result.nextState).toEqual({ lastDailySyncAt: NOON });
  });

  it('fetches and saves one snapshot per external league per cycle for two users', async () => {
    getLineupSyncContext.mockResolvedValue({ week: 10, displayPhase: 'regular' });
    sleeper.getLeagueRosters.mockResolvedValue([
      { roster_id: 1, owner_id: 'owner-1' },
      { roster_id: 2, owner_id: null },
    ]);
    sleeper.getLeagueUsers.mockResolvedValue([
      { user_id: 'owner-1', display_name: 'Pat', metadata: { team_name: 'Pat’s team' } },
    ]);
    sleeper.getLeagueMatchups.mockResolvedValue([
      { roster_id: 1, matchup_id: 3, starters: ['qb', 'flex'], players: ['qb', 'flex', 'bench'] },
      { roster_id: 2, matchup_id: 3, starters: ['0', '0'] },
    ]);
    const first = league('a');
    const second = {
      ...league('b'),
      external_league_id: first.external_league_id,
      external_roster_id: '2',
    };
    const deps = { ...caches, supabase: makeSupabase([first, second]) };

    await runWorkerCycle(deps, { lastDailySyncAt: null }, NOON);

    for (const method of Object.values(sleeper)) expect(method).toHaveBeenCalledTimes(1);
    expect(syncLeagueLineup).toHaveBeenCalledTimes(2);
    expect(replaceSnapshot).toHaveBeenCalledExactlyOnceWith('replace_fantasy_league_snapshot', {
      p_platform: 'sleeper',
      p_external_league_id: first.external_league_id,
      p_season_year: 2026,
      p_week: 10,
      p_matchups: [{ matchupId: '3', teamIds: ['1', '2'] }],
      p_teams: [
        {
          external_team_id: '1',
          name: 'Pat’s team',
          owner_external_id: 'owner-1',
          owner_display_name: 'Pat',
          starters: [
            { externalPlayerId: 'qb', slotType: 'starter', positionInLineup: 'QB' },
            { externalPlayerId: 'flex', slotType: 'flex', positionInLineup: 'FLEX' },
          ],
        },
        {
          external_team_id: '2',
          name: 'Team 2',
          owner_external_id: null,
          owner_display_name: null,
          starters: [],
        },
      ],
    });

    await runWorkerCycle(deps, { lastDailySyncAt: null }, NOON);
    expect(sleeper.getLeagueRosters).toHaveBeenCalledTimes(2);
    expect(replaceSnapshot).toHaveBeenCalledTimes(2);
  });

  it('attempts a failed snapshot only once without blocking either user lineup', async () => {
    getLineupSyncContext.mockResolvedValue({ week: 10, displayPhase: 'regular' });
    sleeper.getLeagueRosters.mockRejectedValue(new Error('Sleeper unavailable'));
    const first = league('a');
    const second = { ...league('b'), external_league_id: first.external_league_id };
    const deps = { ...caches, supabase: makeSupabase([first, second]) };

    const result = await runWorkerCycle(deps, { lastDailySyncAt: null }, NOON);

    expect(sleeper.getLeagueRosters).toHaveBeenCalledTimes(1);
    expect(replaceSnapshot).not.toHaveBeenCalled();
    expect(result.syncedLeagueCount).toBe(2);
  });

  it('syncs when display_phase is post', async () => {
    getLineupSyncContext.mockResolvedValue({
      week: 19,
      displayPhase: 'post',
      regularSeasonStart: '2026-09-09',
      seasonType: 'post',
    });
    syncLeagueLineup.mockResolvedValue({ slotCount: 9, lineupSource: 'matchup', week: 19 });
    const supabase = makeSupabase([league('a')]);

    const result = await runWorkerCycle({ ...caches, supabase }, { lastDailySyncAt: null }, NOON);

    expect(result.ran).toBe(true);
    expect(result.syncedLeagueCount).toBe(1);
  });

  it('runs the first off-season tick even with no prior sync recorded', async () => {
    getLineupSyncContext.mockResolvedValue({
      week: 0,
      displayPhase: 'off',
      regularSeasonStart: '2026-09-09',
      seasonType: 'off',
    });
    syncLeagueLineup.mockResolvedValue({
      slotCount: 12,
      lineupSource: 'roster_fallback',
      week: 0,
    });
    const supabase = makeSupabase([league('a')]);

    const result = await runWorkerCycle({ ...caches, supabase }, { lastDailySyncAt: null }, NOON);

    expect(result.ran).toBe(true);
    expect(result.nextState).toEqual({ lastDailySyncAt: NOON });
    expect(syncLeagueLineup).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      week: 0,
      displayPhase: 'off',
    });
  });

  it('skips an off-season tick within 24h of the last daily sync', async () => {
    getLineupSyncContext.mockResolvedValue({
      week: 0,
      displayPhase: 'off',
      regularSeasonStart: '2026-09-09',
      seasonType: 'off',
    });
    const supabase = makeSupabase([league('a')]);
    const oneHourAgo = NOON - 60 * 60 * 1000;

    const result = await runWorkerCycle(
      { ...caches, supabase },
      { lastDailySyncAt: oneHourAgo },
      NOON,
    );

    expect(result.ran).toBe(false);
    expect(result.syncedLeagueCount).toBe(0);
    expect(syncLeagueLineup).not.toHaveBeenCalled();
    expect(result.nextState).toEqual({ lastDailySyncAt: oneHourAgo });
  });

  it('runs an off-season tick again once 24h have elapsed', async () => {
    getLineupSyncContext.mockResolvedValue({
      week: 0,
      displayPhase: 'off',
      regularSeasonStart: '2026-09-09',
      seasonType: 'off',
    });
    syncLeagueLineup.mockResolvedValue({
      slotCount: 0,
      lineupSource: 'roster_fallback',
      week: 0,
    });
    const supabase = makeSupabase([league('a')]);
    const twentyFiveHoursAgo = NOON - 25 * 60 * 60 * 1000;

    const result = await runWorkerCycle(
      { ...caches, supabase },
      { lastDailySyncAt: twentyFiveHoursAgo },
      NOON,
    );

    expect(result.ran).toBe(true);
    expect(result.nextState).toEqual({ lastDailySyncAt: NOON });
  });

  it('treats display_phase pre the same as off (sync at most daily)', async () => {
    getLineupSyncContext.mockResolvedValue({
      week: 2,
      displayPhase: 'pre',
      regularSeasonStart: '2026-09-09',
      seasonType: 'pre',
    });
    const supabase = makeSupabase([league('a')]);
    const oneHourAgo = NOON - 60 * 60 * 1000;

    const result = await runWorkerCycle(
      { ...caches, supabase },
      { lastDailySyncAt: oneHourAgo },
      NOON,
    );

    expect(result.ran).toBe(false);
  });

  it('keys cadence on display_phase even when Sleeper season_type already says regular', async () => {
    // Sprint 10: Sleeper season_type can run ahead of schedule-derived display_phase.
    getLineupSyncContext.mockResolvedValue({
      week: 1,
      displayPhase: 'pre',
      regularSeasonStart: '2026-09-09',
      seasonType: 'regular',
    });
    const supabase = makeSupabase([league('a')]);
    const oneHourAgo = NOON - 60 * 60 * 1000;

    const result = await runWorkerCycle(
      { ...caches, supabase },
      { lastDailySyncAt: oneHourAgo },
      NOON,
    );

    expect(result.ran).toBe(false);
    expect(syncLeagueLineup).not.toHaveBeenCalled();
  });

  it('continues syncing remaining leagues when one fails, and counts it', async () => {
    getLineupSyncContext.mockResolvedValue({
      week: 10,
      displayPhase: 'regular',
      regularSeasonStart: '2026-09-09',
      seasonType: 'regular',
    });
    syncLeagueLineup
      .mockRejectedValueOnce(new Error('sleeper is down'))
      .mockResolvedValueOnce({ slotCount: 9, lineupSource: 'matchup', week: 10 });
    const supabase = makeSupabase([league('a'), league('b')]);

    const result = await runWorkerCycle({ ...caches, supabase }, { lastDailySyncAt: null }, NOON);

    expect(result.ran).toBe(true);
    expect(result.syncedLeagueCount).toBe(1);
    expect(result.failedLeagueCount).toBe(1);
  });

  it.each([5, 6])('reports only above the threshold (%i failures)', async (count) => {
    getLineupSyncContext.mockResolvedValue({ week: 10, displayPhase: 'regular' });
    syncLeagueLineup.mockRejectedValue(new Error('sleeper is down'));
    const supabase = makeSupabase(
      Array.from({ length: count }, (_, index) => league(String(index))),
    );
    const captureException = vi.fn();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await runWorkerCycle(
        { ...caches, supabase, errorReporter: { captureException } },
        { lastDailySyncAt: null },
        NOON,
      );
      if (count === 6) {
        expect(captureException).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
          platform: 'sleeper',
          failedLeagues: count,
        });
        expect(log).toHaveBeenCalledWith(expect.stringContaining('[lineup-sync-worker] ALERT'));
      } else {
        expect(captureException).not.toHaveBeenCalled();
      }
    } finally {
      log.mockRestore();
    }
  });

  it('carries manual lineups into the current week before syncing Sleeper leagues', async () => {
    getLineupSyncContext.mockResolvedValue({
      week: 11,
      displayPhase: 'regular',
      regularSeasonStart: '2026-09-09',
      seasonType: 'regular',
    });
    const order: string[] = [];
    carryManualLineups.mockImplementation(() => {
      order.push('carry');
      return Promise.resolve({ carriedLeagueCount: 2, failedLeagueCount: 0 });
    });
    syncLeagueLineup.mockImplementation(() => {
      order.push('sync');
      return Promise.resolve({ slotCount: 9, lineupSource: 'matchup', week: 11 });
    });
    const supabase = makeSupabase([league('a')]);

    const result = await runWorkerCycle({ ...caches, supabase }, { lastDailySyncAt: null }, NOON);

    expect(carryManualLineups).toHaveBeenCalledWith(expect.objectContaining({ supabase }), 11);
    expect(order).toEqual(['carry', 'sync']);
    expect(result.carriedManualLeagueCount).toBe(2);
    expect(result.syncedLeagueCount).toBe(1);
  });

  it('still syncs Sleeper leagues when the manual carry fails', async () => {
    getLineupSyncContext.mockResolvedValue({
      week: 11,
      displayPhase: 'regular',
      regularSeasonStart: '2026-09-09',
      seasonType: 'regular',
    });
    carryManualLineups.mockRejectedValue(new Error('db down'));
    syncLeagueLineup.mockResolvedValue({ slotCount: 9, lineupSource: 'matchup', week: 11 });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const supabase = makeSupabase([league('a')]);

    const result = await runWorkerCycle({ ...caches, supabase }, { lastDailySyncAt: null }, NOON);

    expect(result.syncedLeagueCount).toBe(1);
    expect(result.carriedManualLeagueCount).toBe(0);
    errorSpy.mockRestore();
  });

  it('does not carry manual lineups in the off-season', async () => {
    getLineupSyncContext.mockResolvedValue({
      week: 0,
      displayPhase: 'off',
      regularSeasonStart: '2026-09-09',
      seasonType: 'off',
    });
    syncLeagueLineup.mockResolvedValue({ slotCount: 0, lineupSource: 'roster_fallback', week: 0 });
    const supabase = makeSupabase([league('a')]);

    await runWorkerCycle({ ...caches, supabase }, { lastDailySyncAt: null }, NOON);

    expect(carryManualLineups).not.toHaveBeenCalled();
  });
});
