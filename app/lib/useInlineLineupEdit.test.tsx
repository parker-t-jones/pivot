// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import { ApiRequestError } from './apiClient';
import type { LineupSlot } from './leagues';
import { useInlineLineupEdit, type InlineLineupEdit } from './useInlineLineupEdit';

vi.mock('./apiClient', () => ({
  ApiRequestError: class ApiRequestError extends Error {
    constructor(
      readonly status: number,
      readonly code: string,
      message: string,
    ) {
      super(message);
    }
  },
  apiClient: {},
}));

const { putManualLineup, requestWeekGamesRefresh } = vi.hoisted(() => ({
  putManualLineup: vi.fn(),
  requestWeekGamesRefresh: vi.fn(),
}));
vi.mock('./weekGamesRefresh', () => ({ requestWeekGamesRefresh }));
vi.mock('./leagues', () => ({
  putManualLineup: (...args: unknown[]) => putManualLineup(...args),
}));
vi.mock('./upgradePrompt', () => ({
  promptUpgradeForCapError: (error: unknown, openUpgrade: (code?: string) => void) => {
    if (error instanceof ApiRequestError && error.code === 'manual_lineup_limit_free') {
      openUpgrade(error.code);
      return true;
    }
    return false;
  },
}));

const NOW = new Date('2026-12-06T18:30:00Z');
const WEEK = [
  { away_team: 'KC', home_team: 'LAR', status: 'final', scheduled_start: '2026-12-04T01:15:00Z' },
  {
    away_team: 'JAX',
    home_team: 'CHI',
    status: 'in_progress',
    scheduled_start: '2026-12-06T18:00:00Z',
  },
  {
    away_team: 'BUF',
    home_team: 'NE',
    status: 'scheduled',
    scheduled_start: '2026-12-06T21:25:00Z',
  },
];

function slot(id: string, position: string, team: string, last: string): LineupSlot {
  return {
    slot_id: `slot-${id}`,
    slot_type: 'starter',
    position_in_lineup: position,
    is_star: false,
    player: {
      player_id: id,
      first_name: 'Test',
      last_name: last,
      position,
      team: { teamId: `t-${team}`, abbreviation: team, name: team },
    },
  };
}

const ALLEN = slot('allen', 'QB', 'BUF', 'Allen');
const TUTEN = slot('tuten', 'RB', 'JAX', 'Tuten');
const KELCE = slot('kelce', 'TE', 'KC', 'Kelce');
const SLOTS = [ALLEN, TUTEN, KELCE];

describe('useInlineLineupEdit', () => {
  let root: Root;
  let host: HTMLDivElement;
  let edit: InlineLineupEdit;
  let onSaved: Mock<() => void>;
  let openUpgrade: Mock<(code?: string) => void>;

  function Harness({ isPro = true, slots = SLOTS }: { isPro?: boolean; slots?: LineupSlot[] }) {
    edit = useInlineLineupEdit({
      leagueId: 'league-1',
      week: 14,
      slots,
      weekGames: WEEK,
      now: NOW,
      isPro,
      openUpgrade,
      onSaved,
    });
    return null;
  }

  async function flush() {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  beforeEach(() => {
    putManualLineup.mockReset();
    requestWeekGamesRefresh.mockReset();
    putManualLineup.mockResolvedValue({});
    onSaved = vi.fn<() => void>();
    openUpgrade = vi.fn<(code?: string) => void>();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root.render(<Harness />));
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it('removes a player whose game has not started, then offers undo', async () => {
    act(() => edit.remove(ALLEN));
    await flush();
    expect(putManualLineup).toHaveBeenCalledWith('league-1', 14, [
      { player_id: 'tuten', position: 'RB' },
      { player_id: 'kelce', position: 'TE' },
    ]);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(requestWeekGamesRefresh).toHaveBeenCalledTimes(1);
    expect(edit.undo?.message).toBe('Removed Test Allen.');

    act(() => edit.undoLast());
    await flush();
    expect(putManualLineup).toHaveBeenLastCalledWith('league-1', 14, [
      { player_id: 'allen', position: 'QB' },
      { player_id: 'tuten', position: 'RB' },
      { player_id: 'kelce', position: 'TE' },
    ]);
    expect(edit.undo).toBeNull();
  });

  it('refuses to remove or swap out a player whose game has started or ended', () => {
    act(() => edit.remove(TUTEN));
    expect(edit.error).toMatch(/game has started/);
    act(() => edit.startSwap(KELCE));
    expect(edit.error).toMatch(/game is over/);
    expect(edit.mode).toBeNull();
    expect(putManualLineup).not.toHaveBeenCalled();
  });

  it('adds a player whose game is live', async () => {
    act(() => edit.startAdd());
    act(() =>
      edit.pick({
        player_id: 'moore',
        first_name: 'DJ',
        last_name: 'Moore',
        position: 'WR',
        team: { teamId: 't-CHI', abbreviation: 'CHI', name: 'CHI' },
      }),
    );
    await flush();
    expect(putManualLineup).toHaveBeenCalledWith(
      'league-1',
      14,
      expect.arrayContaining([{ player_id: 'moore', position: 'WR' }]),
    );
    expect(edit.mode).toBeNull();
  });

  it('refuses to add a player whose game is over', () => {
    act(() => edit.startAdd());
    act(() =>
      edit.pick({
        player_id: 'rice',
        first_name: 'Rashee',
        last_name: 'Rice',
        position: 'WR',
        team: { teamId: 't-KC', abbreviation: 'KC', name: 'KC' },
      }),
    );
    expect(edit.error).toMatch(/can't be added/);
    expect(putManualLineup).not.toHaveBeenCalled();
  });

  it('swaps a player in place', async () => {
    act(() => edit.startSwap(ALLEN));
    act(() =>
      edit.pick({
        player_id: 'maye',
        first_name: 'Drake',
        last_name: 'Maye',
        position: 'QB',
        team: { teamId: 't-NE', abbreviation: 'NE', name: 'NE' },
      }),
    );
    await flush();
    expect(putManualLineup).toHaveBeenCalledWith('league-1', 14, [
      { player_id: 'maye', position: 'QB' },
      { player_id: 'tuten', position: 'RB' },
      { player_id: 'kelce', position: 'TE' },
    ]);
    expect(edit.undo?.message).toBe('Swapped Test Allen for Drake Maye.');
  });

  it('shows the server refusal as a sentence and keeps the lineup', async () => {
    putManualLineup.mockRejectedValueOnce(
      new ApiRequestError(409, 'lineup_player_locked', 'This player is locked.'),
    );
    act(() => edit.remove(ALLEN));
    await flush();
    expect(edit.error).toMatch(/locked because his game has started/);
    expect(onSaved).not.toHaveBeenCalled();
    expect(requestWeekGamesRefresh).not.toHaveBeenCalled();
    expect(edit.undo).toBeNull();
  });

  it('opens the upgrade prompt instead of search when a free roster is full', () => {
    const full = Array.from({ length: 9 }, (_, index) =>
      slot(`p${index}`, 'WR', 'BUF', `${index}`),
    );
    act(() => root.render(<Harness isPro={false} slots={full} />));
    act(() => edit.startAdd());
    expect(openUpgrade).toHaveBeenCalledWith('manual_lineup_limit_free');
    expect(edit.mode).toBeNull();
  });
});
