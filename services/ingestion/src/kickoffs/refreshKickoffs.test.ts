import { describe, expect, it, vi } from 'vitest';
import type { EspnFetchResult, EspnScoreboardWeek } from '../espn/espnClient.js';
import { espnScoreboardSchema, type EspnScoreboard } from '../espn/espnTypes.js';
import {
  kickoffFromEvent,
  refreshKickoffs,
  type Kickoff,
  type KickoffStore,
  type StoredKickoff,
} from './refreshKickoffs.js';

const WEEK_16: EspnScoreboardWeek = { seasonYear: 2026, seasonType: 'regular', week: 16 };
const WEEK_17: EspnScoreboardWeek = { ...WEEK_16, week: 17 };

function board(...events: { id: string; date?: string; timeValid?: boolean }[]) {
  const data: EspnScoreboard = espnScoreboardSchema.parse({
    events: events.map(({ id, date, timeValid }) => ({ id, date, competitions: [{ timeValid }] })),
  });
  return { ok: true, data } satisfies EspnFetchResult<EspnScoreboard>;
}

function fakeStore(weeks: EspnScoreboardWeek[], games: Record<string, StoredKickoff>) {
  const writes: { gameId: string; kickoff: Kickoff }[] = [];
  const store: KickoffStore = {
    upcomingWeeks: () => Promise.resolve(weeks),
    scheduledByExternalId: (ids) =>
      Promise.resolve(
        new Map(
          ids.flatMap((id) => {
            const game = games[id];
            return game ? [[id, game] as const] : [];
          }),
        ),
      ),
    setKickoff: (gameId, kickoff) => {
      writes.push({ gameId, kickoff });
      return Promise.resolve();
    },
  };
  return { store, writes };
}

const PLACEHOLDER = '2026-12-27T05:00:00+00:00';

describe('refreshKickoffs', () => {
  it('replaces a midnight placeholder with the time ESPN now has (CIN @ IND, Week 16)', async () => {
    const { store, writes } = fakeStore([WEEK_16], {
      'seed:espn:401873145': { gameId: 'cin-ind', scheduledStart: PLACEHOLDER, confirmed: false },
    });
    const result = await refreshKickoffs({
      scoreboard: {
        getScoreboard: () =>
          Promise.resolve(board({ id: '401873145', date: '2026-12-26T21:30Z', timeValid: true })),
      },
      store,
      log: vi.fn(),
    });
    expect(writes).toEqual([
      {
        gameId: 'cin-ind',
        kickoff: { scheduledStart: '2026-12-26T21:30:00.000Z', confirmed: true },
      },
    ]);
    expect(result).toEqual({ weeks: 1, failedWeeks: 0, updated: 1 });
  });

  it('marks a game ESPN has no time for as unconfirmed', async () => {
    const { store, writes } = fakeStore([WEEK_17], {
      'seed:espn:1': { gameId: 'g', scheduledStart: '2027-01-03T05:00:00+00:00', confirmed: true },
    });
    await refreshKickoffs({
      scoreboard: {
        getScoreboard: () =>
          Promise.resolve(board({ id: '1', date: '2027-01-03T05:00Z', timeValid: false })),
      },
      store,
      log: vi.fn(),
    });
    expect(writes[0]?.kickoff.confirmed).toBe(false);
  });

  it('writes nothing when the time already matches, whatever the ISO spelling', async () => {
    const { store, writes } = fakeStore([WEEK_16], {
      'seed:espn:1': { gameId: 'g', scheduledStart: '2026-12-27T18:00:00+00:00', confirmed: true },
    });
    await refreshKickoffs({
      scoreboard: {
        getScoreboard: () =>
          Promise.resolve(board({ id: '1', date: '2026-12-27T18:00Z', timeValid: true })),
      },
      store,
      log: vi.fn(),
    });
    expect(writes).toEqual([]);
  });

  it('skips games the store does not return: not seeded, live, or final', async () => {
    const { store, writes } = fakeStore([WEEK_16], {});
    await refreshKickoffs({
      scoreboard: {
        getScoreboard: () =>
          Promise.resolve(board({ id: '1', date: '2026-12-27T18:00Z', timeValid: true })),
      },
      store,
      log: vi.fn(),
    });
    expect(writes).toEqual([]);
  });

  it('refreshes the other weeks when one scoreboard fails', async () => {
    const { store, writes } = fakeStore([WEEK_16, WEEK_17], {
      'seed:espn:17': { gameId: 'g17', scheduledStart: PLACEHOLDER, confirmed: false },
    });
    const result = await refreshKickoffs({
      scoreboard: {
        getScoreboard: (week) =>
          Promise.resolve(
            week?.week === 16
              ? { ok: false as const, kind: 'http_error' as const, reason: '503' }
              : board({ id: '17', date: '2027-01-02T21:30Z', timeValid: true }),
          ),
      },
      store,
      log: vi.fn(),
    });
    expect(writes.map((write) => write.gameId)).toEqual(['g17']);
    expect(result).toEqual({ weeks: 2, failedWeeks: 1, updated: 1 });
  });
});

describe('kickoffFromEvent', () => {
  it('returns null when ESPN omits timeValid or sends an unreadable date', () => {
    const [noFlag, badDate, noDate] =
      board(
        { id: '1', date: '2026-12-27T18:00Z' },
        { id: '2', date: 'soon', timeValid: true },
        { id: '3', timeValid: true },
      ).data.events ?? [];
    for (const event of [noFlag, badDate, noDate]) {
      expect(event && kickoffFromEvent(event)).toBeNull();
    }
  });
});
