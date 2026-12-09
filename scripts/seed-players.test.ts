import { describe, expect, it } from 'vitest';
import {
  buildDefensePlayerRows,
  isEligibleSleeperPlayer,
  resolveTeamAbbreviation,
  toPlayerRow,
  espnIdOf,
  type SleeperPlayer,
} from './seed-players.js';

function makePlayer(overrides: Partial<SleeperPlayer> = {}): SleeperPlayer {
  return {
    player_id: '4046',
    first_name: 'Patrick',
    last_name: 'Mahomes',
    position: 'QB',
    team: 'KC',
    active: true,
    number: 15,
    ...overrides,
  };
}

describe('resolveTeamAbbreviation', () => {
  it('maps LA to LAR', () => {
    expect(resolveTeamAbbreviation('LA')).toBe('LAR');
  });

  it('maps WAS and WSH to WAS', () => {
    expect(resolveTeamAbbreviation('WAS')).toBe('WAS');
    expect(resolveTeamAbbreviation('WSH')).toBe('WAS');
  });

  it('maps JAX and JAC to JAX', () => {
    expect(resolveTeamAbbreviation('JAX')).toBe('JAX');
    expect(resolveTeamAbbreviation('JAC')).toBe('JAX');
  });

  it('drops defunct codes', () => {
    expect(resolveTeamAbbreviation('OAK')).toBeNull();
    expect(resolveTeamAbbreviation('SD')).toBeNull();
    expect(resolveTeamAbbreviation('STL')).toBeNull();
  });

  it('passes through unmapped codes unchanged', () => {
    expect(resolveTeamAbbreviation('KC')).toBe('KC');
    expect(resolveTeamAbbreviation('IND')).toBe('IND');
  });
});

describe('isEligibleSleeperPlayer', () => {
  it('accepts an active fantasy-relevant player with a team', () => {
    expect(isEligibleSleeperPlayer(makePlayer())).toBe(true);
  });

  it('rejects inactive players', () => {
    expect(isEligibleSleeperPlayer(makePlayer({ active: false }))).toBe(false);
  });

  it('rejects free agents (no team)', () => {
    expect(isEligibleSleeperPlayer(makePlayer({ team: null }))).toBe(false);
  });

  it('rejects IDP and other out-of-scope positions', () => {
    for (const position of ['LB', 'DB', 'DL', 'OL', 'P', 'LS']) {
      expect(isEligibleSleeperPlayer(makePlayer({ position }))).toBe(false);
    }
  });

  it('rejects DEF entries from the dump (synthesized separately)', () => {
    expect(isEligibleSleeperPlayer(makePlayer({ position: 'DEF', team: 'KC' }))).toBe(false);
  });

  it("accepts Travis Hunter's record as WR", () => {
    const hunter = makePlayer({
      player_id: '12530',
      first_name: 'Travis',
      last_name: 'Hunter',
      position: 'DB',
      fantasy_positions: ['DB', 'WR'],
      team: 'JAX',
      active: true,
      number: 12,
    });
    expect(isEligibleSleeperPlayer(hunter)).toBe(true);
    expect(toPlayerRow(hunter, new Map([['JAX', 'team-jax-uuid']]))).toMatchObject({
      sleeper_id: '12530',
      first_name: 'Travis',
      last_name: 'Hunter',
      position: 'WR',
      team_id: 'team-jax-uuid',
    });
  });

  it('stores a fullback as RB when fantasy_positions includes RB', () => {
    const fullback = makePlayer({
      position: 'FB',
      fantasy_positions: ['RB'],
      team: 'SF',
    });
    expect(isEligibleSleeperPlayer(fullback)).toBe(true);
    expect(toPlayerRow(fullback, new Map([['SF', 'team-sf-uuid']]))?.position).toBe('RB');
  });

  it('rejects a pure DB with no offensive fantasy position', () => {
    expect(isEligibleSleeperPlayer(makePlayer({ position: 'DB', fantasy_positions: ['DB'] }))).toBe(
      false,
    );
  });

  it('falls back to the primary position when fantasy_positions is missing', () => {
    const receiver = makePlayer({ position: 'WR', team: 'KC' });
    expect(receiver.fantasy_positions).toBeUndefined();
    expect(isEligibleSleeperPlayer(receiver)).toBe(true);
    expect(toPlayerRow(receiver, new Map([['KC', 'team-kc-uuid']]))?.position).toBe('WR');

    expect(isEligibleSleeperPlayer(makePlayer({ position: 'DB', team: 'JAX' }))).toBe(false);
  });

  it('rejects players with a null position', () => {
    expect(isEligibleSleeperPlayer(makePlayer({ position: null }))).toBe(false);
  });
});

describe('toPlayerRow', () => {
  const teamIdByAbbreviation = new Map([
    ['KC', 'team-kc-uuid'],
    ['LAR', 'team-lar-uuid'],
  ]);

  it('builds a row for an eligible player on a directly-mapped team', () => {
    const row = toPlayerRow(makePlayer(), teamIdByAbbreviation);
    expect(row).toEqual({
      sleeper_id: '4046',
      first_name: 'Patrick',
      last_name: 'Mahomes',
      position: 'QB',
      team_id: 'team-kc-uuid',
      active: true,
      jersey_number: 15,
      espn_id: null,
      yahoo_id: null,
    });
  });

  it("stores Sleeper's ESPN id as a string", () => {
    expect(toPlayerRow(makePlayer({ espn_id: 3139477 }), teamIdByAbbreviation)?.espn_id).toBe(
      '3139477',
    );
    expect(toPlayerRow(makePlayer({ espn_id: '3139477' }), teamIdByAbbreviation)?.espn_id).toBe(
      '3139477',
    );
  });

  it('normalizes a Yahoo ID from the Sleeper dump and drops invalid values', () => {
    expect(toPlayerRow(makePlayer({ yahoo_id: 123 }), teamIdByAbbreviation)?.yahoo_id).toBe('123');
    expect(toPlayerRow(makePlayer({ yahoo_id: ' 123 ' }), teamIdByAbbreviation)?.yahoo_id).toBe(
      '123',
    );
    expect(toPlayerRow(makePlayer({ yahoo_id: 0 }), teamIdByAbbreviation)?.yahoo_id).toBeNull();
  });

  it('resolves through the team abbreviation override map', () => {
    const row = toPlayerRow(makePlayer({ team: 'LA' }), teamIdByAbbreviation);
    expect(row?.team_id).toBe('team-lar-uuid');
  });

  it('returns null for a defunct team code', () => {
    expect(toPlayerRow(makePlayer({ team: 'OAK' }), teamIdByAbbreviation)).toBeNull();
  });

  it('returns null when the resolved team is not in the lookup map', () => {
    expect(toPlayerRow(makePlayer({ team: 'BUF' }), teamIdByAbbreviation)).toBeNull();
  });

  it('defaults missing names to empty strings and missing jersey number to null', () => {
    const row = toPlayerRow(
      makePlayer({ first_name: null, last_name: null, number: null }),
      teamIdByAbbreviation,
    );
    expect(row).toMatchObject({ first_name: '', last_name: '', jersey_number: null });
  });
});

describe('espnIdOf', () => {
  it('keeps positive whole numbers and drops anything else', () => {
    expect(espnIdOf({ espn_id: 42 })).toBe('42');
    expect(espnIdOf({ espn_id: ' 42 ' })).toBe('42');
    for (const espn_id of [null, undefined, '', '0', 'abc', -3, 1.5]) {
      expect(espnIdOf({ espn_id })).toBeNull();
    }
  });
});

describe('buildDefensePlayerRows', () => {
  it('synthesizes one DEF row per team using the team abbreviation as sleeper_id', () => {
    const teams = [
      { id: 'team-ind-uuid', abbreviation: 'IND' },
      { id: 'team-kc-uuid', abbreviation: 'KC' },
    ];
    expect(buildDefensePlayerRows(teams)).toEqual([
      {
        sleeper_id: 'IND',
        first_name: '',
        last_name: 'Defense',
        position: 'DEF',
        team_id: 'team-ind-uuid',
        active: true,
        jersey_number: null,
        espn_id: null,
        yahoo_id: null,
      },
      {
        sleeper_id: 'KC',
        first_name: '',
        last_name: 'Defense',
        position: 'DEF',
        team_id: 'team-kc-uuid',
        active: true,
        jersey_number: null,
        espn_id: null,
        yahoo_id: null,
      },
    ]);
  });
});
