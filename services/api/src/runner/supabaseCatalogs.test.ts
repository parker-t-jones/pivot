import { describe, expect, it } from 'vitest';
import type { SupabaseServiceClient } from '../lib/supabase.js';
import {
  SupabaseBroadcastCatalog,
  SupabaseGameAiringsStore,
  SupabaseKickoffStore,
} from './supabaseCatalogs.js';

type Row = Record<string, unknown>;

/** Just enough of the query builder for the broadcast catalog: select → eq/in filters → rows. */
function fakeClient(tables: Record<string, Row[]>): SupabaseServiceClient {
  return {
    from(table: string) {
      let rows = tables[table] ?? [];
      const query = {
        select: () => query,
        eq(column: string, value: unknown) {
          rows = rows.filter((row) => row[column] === value);
          return query;
        },
        in(column: string, values: unknown[]) {
          rows = rows.filter((row) => values.includes(row[column]));
          return query;
        },
        maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
        then(resolve: (result: { data: Row[]; error: null }) => unknown) {
          return Promise.resolve({ data: rows, error: null }).then(resolve);
        },
      };
      return query;
    },
  } as unknown as SupabaseServiceClient;
}

function airing(gameId: string, network: string): Row {
  return {
    game_id: gameId,
    network,
    market: 'national',
    espn_media_name: network.toUpperCase(),
    espn_type: 'TV',
  };
}

const TABLES: Record<string, Row[]> = {
  games: [
    { id: 'fox1', week: 3, season_type: 'regular', scheduled_start: '2026-09-27T17:00:00Z' },
    { id: 'fox2', week: 3, season_type: 'regular', scheduled_start: '2026-09-27T17:00:00Z' },
    { id: 'pre3', week: 3, season_type: 'pre', scheduled_start: '2026-08-20T23:00:00Z' },
    { id: 'wk4', week: 4, season_type: 'regular', scheduled_start: '2026-10-04T17:00:00Z' },
  ],
  game_airings: [
    airing('fox1', 'fox'),
    airing('fox2', 'fox'),
    airing('pre3', 'fox'),
    airing('wk4', 'fox'),
    airing('fox1', 'dumont'),
  ],
  user_app_presence: [
    { user_id: 'u1', service: 'youtube_tv', has_subscription: true },
    { user_id: 'u1', service: 'sunday_ticket', has_subscription: false },
    { user_id: 'u2', service: 'peacock', has_subscription: true },
  ],
};

describe('SupabaseBroadcastCatalog', () => {
  const catalog = new SupabaseBroadcastCatalog(fakeClient(TABLES));

  it("loads the game's week and season type with catalog airings only", async () => {
    const week = await catalog.getWeekAirings('fox1');
    expect(week.map((game) => [game.id, game.airings.map((a) => a.network)])).toEqual([
      ['fox1', ['fox']],
      ['fox2', ['fox']],
    ]);
    expect(week[0]?.kickoff).toEqual(new Date('2026-09-27T17:00:00Z'));
  });

  it('returns no week for an unknown game', async () => {
    expect(await catalog.getWeekAirings('missing')).toEqual([]);
  });

  it('counts only services with has_subscription', async () => {
    expect([...(await catalog.getUserSubscribedServices('u1'))]).toEqual(['youtube_tv']);
  });
});

describe('SupabaseGameAiringsStore', () => {
  const store = new SupabaseGameAiringsStore(
    fakeClient({
      games: [
        { id: 'g1', sportradar_id: 'seed:espn:401' },
        { id: 'g2', sportradar_id: 'seed:espn:402' },
      ],
      game_airings: [
        { id: 'a1', game_id: 'g1', network: 'fox', market: 'regional' },
        { id: 'a2', game_id: 'g2', network: 'cbs', market: 'regional' },
      ],
    }),
  );

  it('maps the seeded ESPN external ids that exist to game ids', async () => {
    expect(await store.gameIdsByExternalId(['seed:espn:401', 'seed:espn:999'])).toEqual(
      new Map([['seed:espn:401', 'g1']]),
    );
  });

  it("lists only that game's airing keys", async () => {
    expect((await store.listForGame('g1')).map((row) => row.id)).toEqual(['a1']);
  });
});

describe('SupabaseKickoffStore', () => {
  /** Filters and updates real rows, so a missing `status` guard shows up as a changed game. */
  function gamesClient(rows: Row[]): SupabaseServiceClient {
    return {
      from() {
        const filters: ((row: Row) => boolean)[] = [];
        let patch: Row | null = null;
        const where = (test: (row: Row) => boolean) => {
          filters.push(test);
          return query;
        };
        const query = {
          select: () => query,
          order: () => query,
          update(values: Row) {
            patch = values;
            return query;
          },
          eq: (column: string, value: unknown) => where((row) => row[column] === value),
          in: (column: string, values: unknown[]) => where((row) => values.includes(row[column])),
          gte: (column: string, value: string) => where((row) => String(row[column]) >= value),
          lte: (column: string, value: string) => where((row) => String(row[column]) <= value),
          then(resolve: (result: { data: Row[]; error: null }) => unknown) {
            const data = rows.filter((row) => filters.every((test) => test(row)));
            if (patch) for (const row of data) Object.assign(row, patch);
            return Promise.resolve({ data, error: null }).then(resolve);
          },
        };
        return query;
      },
    } as unknown as SupabaseServiceClient;
  }

  const row = (id: string, week: number, start: string, status = 'scheduled'): Row => ({
    id,
    sportradar_id: `seed:espn:${id}`,
    season_year: 2026,
    season_type: 'regular',
    week,
    status,
    scheduled_start: start,
    kickoff_confirmed: true,
  });

  it('lists each week with an unplayed game in range once', async () => {
    const store = new SupabaseKickoffStore(
      gamesClient([
        row('a', 15, '2026-12-22T01:15:00Z', 'final'),
        row('b', 16, '2026-12-25T01:15:00Z'),
        row('c', 16, '2026-12-27T05:00:00Z'),
        row('d', 17, '2027-01-03T05:00:00Z'),
        row('e', 18, '2027-01-10T05:00:00Z'),
      ]),
    );
    const weeks = await store.upcomingWeeks(new Date('2026-12-23T12:00:00Z'));
    expect(weeks).toEqual([
      { seasonYear: 2026, seasonType: 'regular', week: 16 },
      { seasonYear: 2026, seasonType: 'regular', week: 17 },
    ]);
  });

  it('never reads or moves a live or final game', async () => {
    const rows = [
      row('up', 16, '2026-12-27T05:00:00Z'),
      row('live', 16, '2026-12-25T01:15:00Z', 'in_progress'),
      row('done', 16, '2026-12-25T01:15:00Z', 'final'),
    ];
    const store = new SupabaseKickoffStore(gamesClient(rows));
    const found = await store.scheduledByExternalId(
      ['up', 'live', 'done'].map((id) => `seed:espn:${id}`),
    );
    expect([...found.keys()]).toEqual(['seed:espn:up']);

    const kickoff = { scheduledStart: '2026-12-26T21:30:00.000Z', confirmed: true };
    for (const id of ['up', 'live', 'done']) await store.setKickoff(id, kickoff);
    expect(rows.map((game) => game['scheduled_start'])).toEqual([
      '2026-12-26T21:30:00.000Z',
      '2026-12-25T01:15:00Z',
      '2026-12-25T01:15:00Z',
    ]);
  });
});
