import { describe, expect, it } from 'vitest';
import {
  parseEspnEvent,
  resolveTeamAbbreviation,
  type ScheduleSeasonType,
} from './fetch-nfl-schedule.js';
import { isEasternMidnight, rowsToSeed, toGameSeedRow, type GameSeedRow } from './seed-schedule.js';

describe('resolveTeamAbbreviation', () => {
  it('maps ESPN WSH to WAS', () => {
    expect(resolveTeamAbbreviation('WSH')).toBe('WAS');
  });

  it('passes through abbreviations that already match our teams seed', () => {
    expect(resolveTeamAbbreviation('LAR')).toBe('LAR');
    expect(resolveTeamAbbreviation('KC')).toBe('KC');
  });
});

describe('parseEspnEvent', () => {
  it('builds a schedule record with seed:espn external id and WAS mapping', () => {
    const row = parseEspnEvent(
      {
        id: '401872999',
        date: '2026-09-10T00:20Z',
        competitions: [
          {
            competitors: [
              { homeAway: 'home', team: { abbreviation: 'SEA' } },
              { homeAway: 'away', team: { abbreviation: 'WSH' } },
            ],
            venue: { fullName: 'Lumen Field' },
          },
        ],
      },
      'regular',
      1,
      2026,
    );
    expect(row).toEqual({
      external_id: 'seed:espn:401872999',
      season_year: 2026,
      season_type: 'regular' satisfies ScheduleSeasonType,
      week: 1,
      scheduled_start: '2026-09-10T00:20Z',
      kickoff_confirmed: true,
      home_team: 'SEA',
      away_team: 'WAS',
      venue: 'Lumen Field',
      status: 'scheduled',
    });
  });
});

describe('toGameSeedRow', () => {
  it('resolves team abbreviations to ids', () => {
    const teams = new Map([
      ['SEA', 'team-sea'],
      ['WAS', 'team-was'],
    ]);
    expect(
      toGameSeedRow(
        {
          external_id: 'seed:espn:1',
          season_year: 2026,
          season_type: 'regular',
          week: 1,
          scheduled_start: '2026-09-10T00:20:00Z',
          home_team: 'SEA',
          away_team: 'WAS',
          venue: null,
          status: 'scheduled',
        },
        teams,
      ),
    ).toMatchObject({
      sportradar_id: 'seed:espn:1',
      home_team_id: 'team-sea',
      away_team_id: 'team-was',
      season_type: 'regular',
    });
  });
});

describe('unset kickoff times', () => {
  it('keeps ESPN timeValid: false as an unconfirmed kickoff', () => {
    const row = parseEspnEvent(
      {
        id: '1',
        date: '2026-12-27T05:00Z',
        competitions: [
          {
            timeValid: false,
            competitors: [
              { homeAway: 'home', team: { abbreviation: 'IND' } },
              { homeAway: 'away', team: { abbreviation: 'CIN' } },
            ],
          },
        ],
      },
      'regular',
      16,
      2026,
    );
    expect(row?.kickoff_confirmed).toBe(false);
  });

  it('recognizes midnight Eastern in winter and in daylight time', () => {
    expect(isEasternMidnight('2026-12-27T05:00Z')).toBe(true);
    expect(isEasternMidnight('2026-09-27T04:00Z')).toBe(true);
    expect(isEasternMidnight('2026-12-27T18:00Z')).toBe(false);
    expect(isEasternMidnight('2026-08-07T00:00Z')).toBe(false);
  });
});

describe('rowsToSeed', () => {
  const row = (id: string, kickoff_confirmed = true): GameSeedRow => ({
    sportradar_id: id,
    season_year: 2026,
    season_type: 'regular',
    week: 16,
    scheduled_start: '2026-12-27T18:00Z',
    kickoff_confirmed,
    home_team_id: 'h',
    away_team_id: 'a',
    status: 'scheduled',
    venue: null,
  });

  it('writes new and unplayed games, and never resets a live or final one', () => {
    const kept = rowsToSeed(
      ['new', 'upcoming', 'live', 'final'].map((id) => row(id)),
      [
        { sportradar_id: 'upcoming', status: 'scheduled', kickoff_confirmed: true },
        { sportradar_id: 'live', status: 'in_progress', kickoff_confirmed: true },
        { sportradar_id: 'final', status: 'final', kickoff_confirmed: true },
      ],
    );
    expect(kept.map((r) => r.sportradar_id)).toEqual(['new', 'upcoming']);
  });

  it('never replaces a set time with a placeholder', () => {
    const existing = (kickoff_confirmed: boolean) => [
      { sportradar_id: 'g', status: 'scheduled', kickoff_confirmed },
    ];
    expect(rowsToSeed([row('g', false)], existing(true))).toEqual([]);
    expect(rowsToSeed([row('g', false)], existing(false))).toHaveLength(1);
    expect(rowsToSeed([row('g', true)], existing(false))).toHaveLength(1);
  });
});
