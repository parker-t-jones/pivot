import { describe, expect, it } from 'vitest';
import {
  boardStakeRefs,
  buildBoardRows,
  buildMyCardGames,
  flattenRows,
  groupWindow,
  isPregameBranch,
  nextKickoff,
  pickFeaturedGame,
  pickPregameHero,
  UP_NEXT_WINDOW_MS,
  type StakeRef,
} from './board';
import type { GameAiring, GameBroadcast } from './gameDisplay';
import { resolveHomeBranch, type HomeBranch, type LineupGameGroup } from './homeState';
import type { ScheduleGame } from './schedule';
import type { ManualStake } from './stakes';
import { flattenParlays } from './watchPicks';
import { AIRING_NETWORKS } from '@pivot/shared/broadcast';

function airing(network: string): GameAiring {
  return { network, market: 'national', market_confidence: 'national' };
}

function game(
  gameId: string,
  scheduledStart: string,
  overrides: Partial<ScheduleGame> = {},
): ScheduleGame {
  return {
    game_id: gameId,
    status: 'scheduled',
    scheduled_start: scheduledStart,
    home_team: 'KC',
    away_team: 'BUF',
    home_team_name: 'Chiefs',
    away_team_name: 'Bills',
    home_team_primary_color: '#E31837',
    home_team_secondary_color: '#FFB81C',
    away_team_primary_color: '#00338D',
    away_team_secondary_color: '#C60C30',
    broadcasts: [],
    airings: [],
    ...overrides,
  };
}

describe('board network column', () => {
  function networkFor(airings: GameAiring[], broadcasts: GameBroadcast[] = []): string | null {
    const [row] = flattenRows(
      buildBoardRows([game('g1', '2026-09-20T17:00:00Z', { airings, broadcasts })], []),
    );
    return row?.network ?? null;
  }

  it('is null when the game has no airings', () => {
    expect(networkFor([])).toBeNull();
  });

  it('labels the ESPN/ABC simulcast ESPN', () => {
    // Week 3 MNF (PHI @ CHI).
    expect(networkFor([airing('espn'), airing('abc')])).toBe('ESPN');
    expect(networkFor([airing('abc'), airing('espn')])).toBe('ESPN');
  });

  it("comes from airings, never from the user's watch options", () => {
    const yttvOnFox: GameBroadcast = {
      service: 'youtube_tv',
      deep_link_url: 'https://tv.youtube.com/live',
      requires_subscription: true,
      user_has_subscription: true,
      typical_lag_seconds: 30,
      preferred: true,
      network: 'fox',
      market_confidence: 'unknown',
    };
    expect(networkFor([], [yttvOnFox])).toBeNull();
    expect(networkFor([airing('fox')], [yttvOnFox])).toBe('FOX');
  });

  it('uses the short board tokens for streaming exclusives', () => {
    expect(networkFor([airing('amazon_prime')])).toBe('PRIME');
    expect(networkFor([airing('nfl_network')])).toBe('NFLN');
    expect(networkFor([airing('paramount_plus')])).toBe('PARAMOUNT+');
  });

  it('ignores a network outside the catalog instead of echoing it', () => {
    expect(networkFor([airing('some_new_network')])).toBeNull();
    expect(networkFor([airing('some_new_network'), airing('nbc')])).toBe('NBC');
  });

  it('labels every airing network without leaking the raw key', () => {
    for (const network of AIRING_NETWORKS) {
      const label = networkFor([airing(network)]);
      expect(label, network).toBeTruthy();
      expect(label, network).not.toBe(network);
    }
  });
});

describe('groupWindow', () => {
  it('splits Sunday into its four broadcast windows', () => {
    expect(groupWindow(new Date('2026-09-20T13:30:00Z'))).toBe('SUNDAY · MORNING'); // 9:30am ET
    expect(groupWindow(new Date('2026-09-20T17:00:00Z'))).toBe('SUNDAY · EARLY'); // 1:00pm ET
    expect(groupWindow(new Date('2026-09-20T20:25:00Z'))).toBe('SUNDAY · LATE'); // 4:25pm ET
    expect(groupWindow(new Date('2026-09-21T00:20:00Z'))).toBe('PRIMETIME'); // 8:20pm ET
  });

  it('puts the Sunday boundaries on the expected side', () => {
    expect(groupWindow(new Date('2026-09-20T16:00:00Z'))).toBe('SUNDAY · EARLY'); // 12:00pm ET
    expect(groupWindow(new Date('2026-09-20T20:00:00Z'))).toBe('SUNDAY · LATE'); // 4:00pm ET
    expect(groupWindow(new Date('2026-09-20T22:59:00Z'))).toBe('SUNDAY · LATE'); // 6:59pm ET
    expect(groupWindow(new Date('2026-09-20T23:00:00Z'))).toBe('PRIMETIME'); // 7:00pm ET
  });

  it('separates Thursday night from a Thanksgiving afternoon kickoff', () => {
    expect(groupWindow(new Date('2026-09-18T00:15:00Z'))).toBe('THURSDAY NIGHT'); // Thu 8:15pm ET
    expect(groupWindow(new Date('2026-11-26T17:30:00Z'))).toBe('THURSDAY'); // Thanksgiving 12:30pm
    expect(groupWindow(new Date('2026-11-27T01:20:00Z'))).toBe('THURSDAY NIGHT'); // Thanksgiving night
  });

  it('labels the other game days', () => {
    expect(groupWindow(new Date('2026-11-27T20:00:00Z'))).toBe('FRIDAY'); // Black Friday 3pm ET
    expect(groupWindow(new Date('2026-12-19T18:00:00Z'))).toBe('SATURDAY'); // 1pm ET
    expect(groupWindow(new Date('2026-09-22T00:15:00Z'))).toBe('MONDAY'); // Mon 8:15pm ET
  });

  it('never returns a blank label for a real week of kickoffs', () => {
    // Regression guard. The first cut read the weekday via `formatToParts`, which Hermes tags
    // `type: 'literal'` rather than `type: 'weekday'`. Every lookup missed, every kickoff got the
    // label '', and the whole slate collapsed into one unlabelled group on device while these
    // tests stayed green under Node.
    const week = [
      '2026-09-18T00:15:00Z', // Thu night
      '2026-09-20T13:30:00Z', // Sun morning (international)
      '2026-09-20T17:00:00Z', // Sun early
      '2026-09-20T20:25:00Z', // Sun late
      '2026-09-21T00:20:00Z', // Sun primetime
      '2026-09-22T00:15:00Z', // Mon night
    ];
    const labels = week.map((iso) => groupWindow(new Date(iso)));
    expect(labels.every((label) => label.length > 0)).toBe(true);
    expect(new Set(labels).size).toBe(week.length);
  });

  it('groups by Eastern time across the DST transition', () => {
    // Both are 1:00pm ET Sunday kickoffs, but the UTC offset differs (EDT vs. EST) because DST
    // ends Nov 1. A naive UTC-hour split would file these in different windows.
    expect(groupWindow(new Date('2026-10-25T17:00:00Z'))).toBe('SUNDAY · EARLY');
    expect(groupWindow(new Date('2026-11-01T18:00:00Z'))).toBe('SUNDAY · EARLY');
  });
});

describe('buildBoardRows', () => {
  const slate: ScheduleGame[] = [
    game('g1', '2026-09-18T00:15:00Z', {
      away_team: 'BUF',
      home_team: 'MIA',
      airings: [airing('amazon_prime')],
    }),
    game('g2', '2026-09-20T17:00:00Z', { away_team: 'NYJ', home_team: 'NE' }),
    game('g10', '2026-09-20T17:00:00Z', { away_team: 'DAL', home_team: 'PHI' }),
    game('g3', '2026-09-20T20:25:00Z', { away_team: 'SF', home_team: 'SEA' }),
    game('g4', '2026-09-22T00:15:00Z', { away_team: 'KC', home_team: 'DEN' }),
  ];

  it('groups the whole slate by window, ordered by first kickoff', () => {
    const groups = buildBoardRows(slate, []);
    expect(groups.map((group) => group.label)).toEqual([
      'THURSDAY NIGHT',
      'SUNDAY · EARLY',
      'SUNDAY · LATE',
      'MONDAY',
    ]);
    expect(flattenRows(groups)).toHaveLength(5);
  });

  it('includes games the user has no stake in', () => {
    const groups = buildBoardRows(slate, [{ gameId: 'g1', teamId: 'MIA' }]);
    const staked = flattenRows(groups).filter((row) => row.stakeCount > 0);
    expect(staked.map((row) => row.gameId)).toEqual(['g1']);
    expect(flattenRows(groups)).toHaveLength(5);
  });

  it('orders same-kickoff games by id, numeric-aware', () => {
    const early = buildBoardRows(slate, []).find((group) => group.label === 'SUNDAY · EARLY');
    expect(early?.rows.map((row) => row.gameId)).toEqual(['g2', 'g10']);
  });

  it('counts stakes per game and stripes the side carrying more of them', () => {
    const refs: StakeRef[] = [
      { gameId: 'g2', teamId: 'NYJ' },
      { gameId: 'g2', teamId: 'NYJ' },
      { gameId: 'g2', teamId: 'NE' },
      { gameId: 'g3', teamId: 'SEA' },
    ];
    const rows = flattenRows(buildBoardRows(slate, refs));
    const g2 = rows.find((row) => row.gameId === 'g2');
    const g3 = rows.find((row) => row.gameId === 'g3');

    expect(g2?.stakeCount).toBe(3);
    expect(g2?.stripeSide).toBe('away');
    expect(g3?.stakeCount).toBe(1);
    expect(g3?.stripeSide).toBe('home');
  });

  it('breaks an even stake split toward home', () => {
    const rows = flattenRows(
      buildBoardRows(slate, [
        { gameId: 'g2', teamId: 'NYJ' },
        { gameId: 'g2', teamId: 'NE' },
      ]),
    );
    expect(rows.find((row) => row.gameId === 'g2')?.stripeSide).toBe('home');
  });

  it('leaves stripeSide null with no stake', () => {
    const rows = flattenRows(buildBoardRows(slate, []));
    expect(rows.every((row) => row.stripeSide === null)).toBe(true);
  });

  it('keeps stake dots on games already played', () => {
    const finished = [game('gf', '2026-09-18T00:15:00Z', { status: 'final', home_team: 'MIA' })];
    const rows = flattenRows(buildBoardRows(finished, [{ gameId: 'gf', teamId: 'MIA' }]));
    expect(rows[0]?.status).toBe('final');
    expect(rows[0]?.stakeCount).toBe(1);
    expect(rows[0]?.stripeSide).toBe('home');
  });

  it('carries team colors and the airing network through to the row', () => {
    const rows = flattenRows(buildBoardRows(slate, []));
    const g1 = rows.find((row) => row.gameId === 'g1');
    expect(g1?.network).toBe('PRIME');
    expect(g1?.awayTeamColor).toBe('#00338D');
    expect(g1?.homeTeamColor).toBe('#E31837');
    expect(rows.find((row) => row.gameId === 'g2')?.network).toBeNull();
  });

  it('skips a game with an unparseable kickoff rather than grouping it as Invalid Date', () => {
    const groups = buildBoardRows([...slate, game('gx', 'not-a-date')], []);
    expect(flattenRows(groups).map((row) => row.gameId)).not.toContain('gx');
    expect(flattenRows(groups)).toHaveLength(5);
  });

  it('returns no groups for an empty slate', () => {
    expect(buildBoardRows([], [])).toEqual([]);
  });
});

describe('pickFeaturedGame', () => {
  const slate: ScheduleGame[] = [
    game('g1', '2026-09-20T17:00:00Z'),
    game('g2', '2026-09-20T17:00:00Z'),
    game('g3', '2026-09-20T20:25:00Z'),
    game('g4', '2026-09-22T00:15:00Z'),
  ];
  const before = new Date('2026-09-20T12:00:00Z');

  function rowsFor(refs: StakeRef[]) {
    return flattenRows(buildBoardRows(slate, refs));
  }

  it('returns null when nothing is staked', () => {
    expect(pickFeaturedGame(rowsFor([]), before)).toBeNull();
  });

  it('picks the game with the most stakes', () => {
    const featured = pickFeaturedGame(
      rowsFor([
        { gameId: 'g1', teamId: 'KC' },
        { gameId: 'g3', teamId: 'KC' },
        { gameId: 'g3', teamId: 'BUF' },
      ]),
      before,
    );
    expect(featured?.gameId).toBe('g3');
  });

  it('breaks a stake tie toward the earlier kickoff', () => {
    const featured = pickFeaturedGame(
      rowsFor([
        { gameId: 'g3', teamId: 'KC' },
        { gameId: 'g1', teamId: 'KC' },
      ]),
      before,
    );
    expect(featured?.gameId).toBe('g1');
  });

  it('breaks a stake-and-kickoff tie by id, deterministically', () => {
    const refs: StakeRef[] = [
      { gameId: 'g2', teamId: 'KC' },
      { gameId: 'g1', teamId: 'KC' },
    ];
    expect(pickFeaturedGame(rowsFor(refs), before)?.gameId).toBe('g1');
    expect(pickFeaturedGame(rowsFor(refs.slice().reverse()), before)?.gameId).toBe('g1');
  });

  it('ignores staked games that have already kicked off', () => {
    const refs: StakeRef[] = [
      { gameId: 'g1', teamId: 'KC' },
      { gameId: 'g1', teamId: 'BUF' },
      { gameId: 'g4', teamId: 'KC' },
    ];
    // Past g1's kickoff: the two-stake game is gone, so the single-stake Monday game wins.
    const featured = pickFeaturedGame(rowsFor(refs), new Date('2026-09-20T18:00:00Z'));
    expect(featured?.gameId).toBe('g4');
  });

  it('returns null once every staked game has kicked off', () => {
    const refs: StakeRef[] = [{ gameId: 'g1', teamId: 'KC' }];
    expect(pickFeaturedGame(rowsFor(refs), new Date('2026-09-23T00:00:00Z'))).toBeNull();
  });
});

describe('pickPregameHero', () => {
  const slate: ScheduleGame[] = [
    game('g1', '2026-09-20T17:00:00Z'),
    game('g2', '2026-09-20T17:00:00Z'),
    game('g3', '2026-09-20T20:25:00Z'),
    game('g4', '2026-09-22T00:15:00Z'),
  ];

  function rowsFor(refs: StakeRef[]) {
    return flattenRows(buildBoardRows(slate, refs));
  }

  it('picks the soonest staked game inside 12 hours, ahead of a bigger later stake', () => {
    const now = new Date('2026-09-20T12:00:00Z');
    expect(slate[0] && now.getTime()).toBeLessThan(
      new Date(slate[2]?.scheduled_start ?? 0).getTime(),
    );
    const choice = pickPregameHero(
      rowsFor([
        { gameId: 'g1', teamId: 'KC' },
        { gameId: 'g3', teamId: 'KC' },
        { gameId: 'g3', teamId: 'BUF' },
      ]),
      now,
    );
    expect(choice).toEqual({ row: expect.objectContaining({ gameId: 'g1' }), kind: 'up_next' });
    expect(new Date(slate[0]?.scheduled_start ?? 0).getTime() - now.getTime()).toBeLessThanOrEqual(
      UP_NEXT_WINDOW_MS,
    );
  });

  it('keeps the biggest stake when every staked kickoff is beyond 12 hours', () => {
    const now = new Date('2026-09-19T12:00:00Z');
    const choice = pickPregameHero(
      rowsFor([
        { gameId: 'g1', teamId: 'KC' },
        { gameId: 'g3', teamId: 'KC' },
        { gameId: 'g3', teamId: 'BUF' },
      ]),
      now,
    );
    expect(choice?.kind).toBe('biggest_stake');
    expect(choice?.row.gameId).toBe('g3');
  });

  it('breaks an up-next kickoff tie by stake count, then game id', () => {
    const now = new Date('2026-09-20T12:00:00Z');
    const moreStakes = pickPregameHero(
      rowsFor([
        { gameId: 'g1', teamId: 'KC' },
        { gameId: 'g2', teamId: 'KC' },
        { gameId: 'g2', teamId: 'BUF' },
      ]),
      now,
    );
    expect(moreStakes?.row.gameId).toBe('g2');
    const sameStake = pickPregameHero(
      rowsFor([
        { gameId: 'g2', teamId: 'BUF' },
        { gameId: 'g1', teamId: 'KC' },
      ]),
      now,
    );
    expect(sameStake?.row.gameId).toBe('g1');
  });

  it('leaves a kicked-off stake out so a live game is not the pre-game hero', () => {
    const now = new Date('2026-09-20T18:00:00Z');
    const choice = pickPregameHero(
      rowsFor([
        { gameId: 'g1', teamId: 'KC' },
        { gameId: 'g1', teamId: 'BUF' },
        { gameId: 'g3', teamId: 'KC' },
      ]),
      now,
    );
    expect(choice?.kind).toBe('up_next');
    expect(choice?.row.gameId).toBe('g3');
  });
});

describe('isPregameBranch', () => {
  it('covers exactly the two branches that share the pre-game view', () => {
    const everyBranch: HomeBranch['branch'][] = [
      'no_leagues',
      'season_idle',
      'state1',
      'state2',
      'state3',
      'state4',
    ];
    expect(everyBranch.filter(isPregameBranch)).toEqual(['state3', 'state4']);
  });

  it('is false before a branch has resolved', () => {
    expect(isPregameBranch(null)).toBe(false);
  });

  it('routes both real pre-game branches to the same view', () => {
    // Same inputs apart from the kickoff: one inside the pre-game window, one with nothing
    // scheduled. `resolveHomeBranch` still distinguishes them; the presentation does not.
    const base = {
      hasLeagues: true,
      displayPhase: 'regular' as const,
      hasFlags: false,
      hasLiveStakeGames: false,
      now: new Date('2026-09-20T12:00:00Z'),
    };
    const inWindow = resolveHomeBranch({
      ...base,
      nextStakeKickoff: new Date('2026-09-20T17:00:00Z'),
    });
    const offDay = resolveHomeBranch({ ...base, nextStakeKickoff: null });

    expect(inWindow.branch).toBe('state3');
    expect(offDay.branch).toBe('state4');
    expect(isPregameBranch(inWindow.branch)).toBe(true);
    expect(isPregameBranch(offDay.branch)).toBe(true);
  });
});

describe('nextKickoff', () => {
  const slate: ScheduleGame[] = [
    game('g1', '2026-09-20T17:00:00Z'),
    game('g2', '2026-09-20T20:25:00Z'),
    game('g3', '2026-09-22T00:15:00Z'),
  ];
  const rows = flattenRows(buildBoardRows(slate, []));

  it('finds the next game to kick off, stake or not', () => {
    expect(nextKickoff(rows, new Date('2026-09-20T12:00:00Z'))?.gameId).toBe('g1');
  });

  it('moves on once a kickoff has passed', () => {
    expect(nextKickoff(rows, new Date('2026-09-20T18:00:00Z'))?.gameId).toBe('g2');
  });

  it('treats a kickoff exactly at now as already started', () => {
    expect(nextKickoff(rows, new Date('2026-09-20T17:00:00Z'))?.gameId).toBe('g2');
  });

  it('returns null when the slate is done', () => {
    expect(nextKickoff(rows, new Date('2026-09-23T00:00:00Z'))).toBeNull();
    expect(nextKickoff([], new Date('2026-09-20T12:00:00Z'))).toBeNull();
  });
});

function lineupGroup(g: ScheduleGame, players: LineupGameGroup['players']): LineupGameGroup {
  return { game: g, players };
}

function starter(
  playerId: string,
  first: string,
  last: string,
  position: string,
  team: string,
): LineupGameGroup['players'][number] {
  return {
    player_id: playerId,
    first_name: first,
    last_name: last,
    position,
    team_abbreviation: team,
  };
}

describe('buildMyCardGames', () => {
  const early = game('g2', '2026-09-21T17:00:00Z', {
    home_team: 'MIA',
    away_team: 'KC',
    airings: [airing('abc')],
  });
  const late = game('g10', '2026-09-21T17:00:00Z', {
    home_team: 'BUF',
    away_team: 'LAC',
    airings: [airing('cbs')],
  });
  const night = game('g1', '2026-09-20T00:15:00Z', {
    home_team: 'GB',
    away_team: 'ATL',
    status: 'final',
    airings: [airing('amazon_prime')],
  });
  const noStake = game('g9', '2026-09-21T20:25:00Z', {
    home_team: 'DAL',
    away_team: 'BAL',
    airings: [airing('nbc')],
  });

  const slate = [early, late, night, noStake];
  const stakeRefs: StakeRef[] = [
    { gameId: 'g2', teamId: 'KC' },
    { gameId: 'g10', teamId: 'BUF' },
    { gameId: 'g1', teamId: 'ATL' },
  ];
  const rows = flattenRows(buildBoardRows(slate, stakeRefs));

  it('excludes games with no rostered starters', () => {
    const groups = [
      lineupGroup(early, [starter('p1', 'Rashee', 'Rice', 'WR', 'KC')]),
      lineupGroup(night, [starter('p2', 'Bijan', 'Robinson', 'RB', 'ATL')]),
    ];
    const card = buildMyCardGames(rows, groups);
    expect(card.map((g) => g.gameId)).toEqual(['g2', 'g1']);
    expect(card.find((g) => g.gameId === 'g9')).toBeUndefined();
    expect(card.find((g) => g.gameId === 'g10')).toBeUndefined();
  });

  it('orders by kickoff, then by game id on a tie', () => {
    // early and late share 17:00Z; g10 must sort after g2 despite arriving later in the slate.
    const groups = [
      lineupGroup(late, [starter('p3', 'Josh', 'Allen', 'QB', 'BUF')]),
      lineupGroup(early, [starter('p1', 'Rashee', 'Rice', 'WR', 'KC')]),
      lineupGroup(night, [starter('p2', 'Bijan', 'Robinson', 'RB', 'ATL')]),
    ];
    expect(buildMyCardGames(rows, groups).map((g) => g.gameId)).toEqual(['g2', 'g10', 'g1']);
  });

  it('puts a live game ahead of an earlier final and a later kickoff', () => {
    const live = game('g3', '2026-09-22T00:15:00Z', {
      status: 'in_progress',
      home_team: 'SF',
      away_team: 'WAS',
    });
    const groups = [
      lineupGroup(night, [starter('p2', 'Bijan', 'Robinson', 'RB', 'ATL')]),
      lineupGroup(early, [starter('p1', 'Rashee', 'Rice', 'WR', 'KC')]),
      lineupGroup(live, [starter('p5', 'George', 'Kittle', 'TE', 'SF')]),
    ];
    const liveRows = flattenRows(buildBoardRows([early, night, live], stakeRefs));
    expect(buildMyCardGames(liveRows, groups).map((g) => g.gameId)).toEqual(['g3', 'g2', 'g1']);
  });

  it('keeps a final game so MY CARD still lists games already played this week', () => {
    const groups = [lineupGroup(night, [starter('p2', 'Bijan', 'Robinson', 'RB', 'ATL')])];
    const card = buildMyCardGames(rows, groups);
    expect(card).toHaveLength(1);
    expect(card[0]?.status).toBe('final');
    expect(card[0]?.network).toBe('PRIME');
  });

  it('carries FANTASY lines and board header fields from the matching row', () => {
    const groups = [
      lineupGroup(early, [
        starter('p1', 'Rashee', 'Rice', 'WR', 'KC'),
        starter('p4', 'Travis', 'Kelce', 'TE', 'KC'),
      ]),
    ];
    const [card] = buildMyCardGames(rows, groups);
    expect(card).toMatchObject({
      gameId: 'g2',
      awayTeamId: 'KC',
      homeTeamId: 'MIA',
      network: 'ABC',
      stripeSide: 'away',
      stakes: [
        { tag: 'FANTASY', label: 'Rashee Rice', value: 'WR' },
        { tag: 'FANTASY', label: 'Travis Kelce', value: 'TE' },
      ],
    });
  });

  it('matches lineupGroups dedupe: one line per player_id, not once per league', () => {
    // groupLineupByGame / listStakePlayersInGame already collapse the same player across
    // leagues by player_id. buildMyCardGames consumes that shape as-is.
    const groups = [lineupGroup(early, [starter('p1', 'Rashee', 'Rice', 'WR', 'KC')])];
    const [card] = buildMyCardGames(rows, groups);
    expect(card?.stakes).toEqual([{ tag: 'FANTASY', label: 'Rashee Rice', value: 'WR' }]);
  });

  it('returns [] when the lineup is empty', () => {
    expect(buildMyCardGames(rows, [])).toEqual([]);
  });

  it('names a team defense "{nickname} D/ST" instead of "Defense"', () => {
    const tnf = game('g20', '2026-10-02T00:15:00Z', {
      home_team: 'CLE',
      away_team: 'PIT',
      home_team_name: 'Browns',
      away_team_name: 'Steelers',
    });
    const snf = game('g21', '2026-10-05T00:20:00Z', {
      home_team: 'CAR',
      away_team: 'DET',
      home_team_name: 'Panthers',
      away_team_name: 'Lions',
    });
    const groups = [
      lineupGroup(tnf, [
        starter('p5', '', 'Defense', 'DEF', 'CLE'),
        starter('p6', 'Jaylen', 'Warren', 'RB', 'PIT'),
      ]),
      lineupGroup(snf, [starter('p7', '', 'Defense', 'DEF', 'DET')]),
    ];
    const card = buildMyCardGames(flattenRows(buildBoardRows([tnf, snf], [])), groups);
    expect(card.flatMap((g) => g.stakes.map((stake) => [stake.label, stake.value]))).toEqual([
      ['Browns D/ST', 'DEF'],
      ['Jaylen Warren', 'RB'],
      ['Lions D/ST', 'DEF'],
    ]);
  });

  it('adds a bet line beside fantasy lines and a card for a bet-only game', () => {
    const fantasy = game('g2', '2026-09-20T17:00:00Z', { away_team: 'NYJ', home_team: 'NE' });
    const betOnly = game('open', '2026-09-21T17:00:00Z', { away_team: 'SEA', home_team: 'DEN' });
    const groups = [lineupGroup(fantasy, [starter('p1', 'Tyrod', 'Taylor', 'QB', 'NYJ')])];
    const rows = flattenRows(
      buildBoardRows(
        [fantasy, betOnly],
        [
          { gameId: 'g2', teamId: 'NYJ' },
          { kind: 'bet', stakeId: 'tot', gameId: 'g2', teamId: '', label: 'Over 44.5' },
          { kind: 'bet', stakeId: 'ml', gameId: 'open', teamId: 'SEA', label: 'SEA ML' },
        ],
      ),
    );
    const card = buildMyCardGames(rows, groups, [
      { kind: 'bet', stakeId: 'tot', gameId: 'g2', teamId: '', label: 'Over 44.5' },
      { kind: 'bet', stakeId: 'ml', gameId: 'open', teamId: 'SEA', label: 'SEA ML' },
    ]);
    const jets = card.find((entry) => entry.gameId === 'g2');
    const openCard = card.find((entry) => entry.gameId === 'open');
    expect(jets?.stripeSide).toBe('away');
    expect(jets?.stakes).toEqual([
      { tag: 'FANTASY', label: 'Tyrod Taylor', value: 'QB' },
      { tag: 'BET', label: 'Over 44.5', value: '' },
    ]);
    expect(openCard?.stripeSide).toBe('away');
    expect(openCard?.stakes).toEqual([{ tag: 'BET', label: 'SEA ML', value: '' }]);
  });
});

function manualStake(
  overrides: Partial<ManualStake> & Pick<ManualStake, 'id' | 'game_id'>,
): ManualStake {
  return {
    season: 2026,
    week: 3,
    source: 'MANUAL',
    weight: 1,
    subject: { type: 'TEAM', teamId: 'away-id' },
    condition: { type: 'MONEYLINE' },
    game: null,
    ...overrides,
  };
}

describe('boardStakeRefs', () => {
  const fantasySlate: ScheduleGame[] = [
    game('g1', '2026-09-18T00:15:00Z', {
      away_team: 'BUF',
      home_team: 'MIA',
      airings: [airing('amazon_prime')],
    }),
    game('g2', '2026-09-20T17:00:00Z', { away_team: 'NYJ', home_team: 'NE' }),
    game('g10', '2026-09-20T17:00:00Z', { away_team: 'DAL', home_team: 'PHI' }),
    game('g3', '2026-09-20T20:25:00Z', { away_team: 'SF', home_team: 'SEA' }),
    game('g4', '2026-09-22T00:15:00Z', { away_team: 'KC', home_team: 'DEN' }),
  ];
  const fantasyRefs: StakeRef[] = [
    { gameId: 'g2', teamId: 'NYJ' },
    { gameId: 'g2', teamId: 'NYJ' },
    { gameId: 'g2', teamId: 'NE' },
    { gameId: 'g3', teamId: 'SEA' },
  ];

  const seaDen = game('sea-den', '2026-09-20T20:25:00Z', {
    away_team: 'SEA',
    home_team: 'DEN',
    away_team_id: 'sea-id',
    home_team_id: 'den-id',
    status: 'final',
  });
  const open = game('open', '2026-09-21T17:00:00Z', {
    away_team: 'SEA',
    home_team: 'DEN',
    away_team_id: 'sea-id',
    home_team_id: 'den-id',
  });

  it('matches today’s board when there are no bets', () => {
    const refs = boardStakeRefs({
      fantasyRefs,
      stakes: [],
      weekGames: fantasySlate,
      liveBets: [],
    });
    expect(refs).toEqual(fantasyRefs);
    expect(buildBoardRows(fantasySlate, refs)).toEqual(buildBoardRows(fantasySlate, fantasyRefs));
  });

  it('makes a moneyline on a game with no fantasy players hero-eligible on that side', () => {
    const now = new Date('2026-09-21T12:00:00Z');
    const refs = boardStakeRefs({
      fantasyRefs: [],
      stakes: [
        manualStake({
          id: 'ml-1',
          game_id: 'open',
          subject: { type: 'TEAM', teamId: 'sea-id' },
          condition: { type: 'MONEYLINE' },
        }),
      ],
      weekGames: [open],
      liveBets: [],
    });
    const rows = flattenRows(buildBoardRows([open], refs));
    expect(refs).toEqual([
      {
        kind: 'bet',
        stakeId: 'ml-1',
        gameId: 'open',
        teamId: 'SEA',
        label: 'SEA ML',
        eyebrow: 'BET',
      },
    ]);
    expect(rows[0]?.stakeCount).toBe(1);
    expect(rows[0]?.stripeSide).toBe('away');
    expect(pickFeaturedGame(rows, now)?.gameId).toBe('open');
  });

  it('leaves a total on neither side', () => {
    const refs = boardStakeRefs({
      fantasyRefs: [],
      stakes: [
        manualStake({
          id: 'tot-1',
          game_id: 'open',
          subject: { type: 'GAME', gameId: 'open' },
          condition: { type: 'TOTAL_OVER', line: 44.5 },
        }),
      ],
      weekGames: [open],
      liveBets: [],
    });
    const rows = flattenRows(buildBoardRows([open], refs));
    expect(refs[0]?.label).toBe('Over 44.5');
    expect(refs[0]?.teamId).toBe('');
    expect(rows[0]?.stakeCount).toBe(1);
    expect(rows[0]?.stripeSide).toBeNull();
  });

  it('drops fantasy-managed stakes and stakes for games off the board', () => {
    const refs = boardStakeRefs({
      fantasyRefs: [],
      stakes: [
        manualStake({
          id: 'rost',
          game_id: 'open',
          condition: { type: 'ROSTERED' },
        }),
        manualStake({
          id: 'opp',
          game_id: 'open',
          condition: { type: 'OPPONENT_ROSTERED' },
        }),
        manualStake({
          id: 'elsewhere',
          game_id: 'not-on-board',
          condition: { type: 'MONEYLINE' },
        }),
      ],
      weekGames: [open, seaDen],
      liveBets: [],
    });
    expect(refs).toEqual([]);
  });

  it('keeps a final on the board and collapses the same stake id to one ref', () => {
    const stake = manualStake({
      id: 'ml-final',
      game_id: 'sea-den',
      subject: { type: 'TEAM', teamId: 'sea-id' },
      condition: { type: 'SURVIVOR' },
    });
    const refs = boardStakeRefs({
      fantasyRefs: [],
      stakes: [stake],
      weekGames: [seaDen],
      liveBets: [{ stake_id: 'ml-final', gameId: 'sea-den', label: 'Survivor · SEA' }],
    });
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({
      stakeId: 'ml-final',
      teamId: 'SEA',
      label: 'Survivor · SEA',
      eyebrow: 'POOL',
    });
    const rows = flattenRows(buildBoardRows([seaDen], refs));
    expect(rows[0]?.status).toBe('final');
    expect(rows[0]?.stakeCount).toBe(1);
    expect(rows[0]?.stripeSide).toBe('away');
  });
});

describe('boardStakeRefs with GET /picks rows', () => {
  const sfSea = game('sf-sea', '2026-11-15T21:25:00Z', {
    away_team: 'SF',
    home_team: 'SEA',
    away_team_id: 'sf-id',
    home_team_id: 'sea-id',
  });
  const bufKc = game('buf-kc', '2026-11-16T01:20:00Z', {
    away_team: 'BUF',
    home_team: 'KC',
    away_team_id: 'buf-id',
    home_team_id: 'kc-id',
  });

  it('labels a prop and each flattened parlay leg with the API label, on its own game', () => {
    const prop = manualStake({
      id: 'prop',
      game_id: 'sf-sea',
      subject: { type: 'PLAYER', teamId: 'sf-id' },
      condition: { type: 'STAT_OVER', line: 60.5 },
      label: 'G. Kittle over 60.5 rec yds',
    });
    const leg = manualStake({
      id: 'leg',
      game_id: 'buf-kc',
      subject: { type: 'TEAM', teamId: 'kc-id' },
      condition: { type: 'MONEYLINE' },
      label: 'KC ML',
    });
    const refs = boardStakeRefs({
      fantasyRefs: [],
      stakes: flattenParlays([
        prop,
        manualStake({
          id: 'slip',
          game_id: 'buf-kc',
          subject: { type: 'SLIP' },
          condition: { type: 'PARLAY' },
          legs: [leg],
        }),
      ]),
      weekGames: [sfSea, bufKc],
      liveBets: [],
    });
    expect(refs.map((ref) => [ref.gameId, ref.label, ref.teamId])).toEqual([
      ['sf-sea', 'G. Kittle over 60.5 rec yds', 'SF'],
      ['buf-kc', 'KC ML', 'KC'],
    ]);
  });
});

describe('games with no kickoff time set', () => {
  // Week 18: ESPN lists these at midnight Eastern until the league sets times.
  const tbd = game('tbd', '2026-12-27T05:00:00Z', { kickoff_confirmed: false });
  const sunday = game('sun', '2026-12-27T18:00:00Z');
  const monday = game('mon', '2026-12-29T01:15:00Z');
  const ref: StakeRef = { gameId: 'tbd', teamId: 'KC' };

  it('sit in their own group after every real window, not under SUNDAY · MORNING', () => {
    const groups = buildBoardRows([tbd, monday, sunday], []);
    expect(groups.map((group) => group.label)).toEqual(['SUNDAY · EARLY', 'MONDAY', 'TIME TBD']);
  });

  it('are never counted down to, and lead the hero only as the top game', () => {
    const now = new Date('2026-12-27T00:00:00Z');
    const rows = flattenRows(buildBoardRows([tbd, sunday], [ref]));
    expect(nextKickoff(rows, now)?.gameId).toBe('sun');
    expect(pickPregameHero(rows, now)).toMatchObject({
      row: { gameId: 'tbd' },
      kind: 'biggest_stake',
    });
  });

  it('keep the flag on YOUR PICKS', () => {
    const rows = flattenRows(buildBoardRows([tbd], [ref]));
    expect(buildMyCardGames(rows, [], [{ ...ref, kind: 'bet', label: 'KC ML' }])[0]).toMatchObject({
      kickoffSet: false,
    });
  });
});
