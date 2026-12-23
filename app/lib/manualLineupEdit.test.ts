import { describe, expect, it } from 'vitest';

import type { LineupSlot } from './leagues';
import {
  addToRoster,
  canAdd,
  canRemove,
  editLockForTeam,
  lockLabel,
  lockedRemoveMessage,
  removeFromRoster,
  rosterFromSlots,
  slotPlayerName,
  swapInRoster,
  swapPositionMatches,
} from './manualLineupEdit';

const NOW = new Date('2026-12-06T18:30:00Z'); // Sun 1:30 PM ET

function game(
  away: string,
  home: string,
  status: string,
  start: string,
): { status: string; scheduled_start: string; home_team: string; away_team: string } {
  return { away_team: away, home_team: home, status, scheduled_start: start };
}

const WEEK = [
  game('KC', 'LAR', 'final', '2026-12-04T01:15:00Z'),
  game('JAX', 'CHI', 'in_progress', '2026-12-06T18:00:00Z'),
  game('BUF', 'NE', 'scheduled', '2026-12-06T21:25:00Z'),
  // Kickoff passed but the runner has not marked it live yet: still counts as started.
  game('GB', 'NO', 'scheduled', '2026-12-06T18:00:00Z'),
];

function slot(
  id: string,
  position: string,
  team: string | null,
  first = 'P',
  last = id,
): LineupSlot {
  return {
    slot_id: `slot-${id}`,
    slot_type: 'starter',
    position_in_lineup: position,
    is_star: false,
    player: {
      player_id: id,
      first_name: first,
      last_name: last,
      position,
      team: team ? { teamId: `t-${team}`, abbreviation: team, name: team } : null,
    },
  };
}

describe('editLockForTeam', () => {
  it('locks a finished game completely', () => {
    expect(editLockForTeam('KC', WEEK, NOW)).toBe('final');
    expect(editLockForTeam('lar', WEEK, NOW)).toBe('final');
  });

  it('marks a live game, or one past kickoff, as started', () => {
    expect(editLockForTeam('CHI', WEEK, NOW)).toBe('started');
    expect(editLockForTeam('GB', WEEK, NOW)).toBe('started');
  });

  it('leaves upcoming games, byes, free agents and an unloaded slate open', () => {
    expect(editLockForTeam('BUF', WEEK, NOW)).toBe('open');
    expect(editLockForTeam('NYJ', WEEK, NOW)).toBe('open');
    expect(editLockForTeam(null, WEEK, NOW)).toBe('open');
    expect(editLockForTeam('KC', null, NOW)).toBe('open');
  });
});

describe('the edit rules', () => {
  it('adds until the game ends and removes only before kickoff', () => {
    expect(canAdd('open')).toBe(true);
    expect(canAdd('started')).toBe(true);
    expect(canAdd('final')).toBe(false);
    expect(canRemove('open')).toBe(true);
    expect(canRemove('started')).toBe(false);
    expect(canRemove('final')).toBe(false);
  });

  it('labels locked rows and explains a refused removal in a full sentence', () => {
    expect(lockLabel('open')).toBeNull();
    expect(lockLabel('started')).toBe('Locked · in game');
    expect(lockLabel('final')).toBe('Locked · final');
    expect(lockedRemoveMessage('Travis Kelce', 'final')).toMatch(/game is over/);
    expect(lockedRemoveMessage('Travis Kelce', 'started')).toMatch(/game has started/);
  });
});

describe('roster edits', () => {
  const roster = rosterFromSlots([
    slot('a', 'QB', 'BUF'),
    slot('b', 'WR', 'DET'),
    slot('a', 'QB', 'BUF'),
  ]);

  it('builds one entry per player', () => {
    expect(roster).toEqual([
      { player_id: 'a', position: 'QB' },
      { player_id: 'b', position: 'WR' },
    ]);
  });

  it('removes, adds without duplicates, and swaps in place', () => {
    expect(removeFromRoster(roster, 'a')).toEqual([{ player_id: 'b', position: 'WR' }]);
    expect(addToRoster(roster, { player_id: 'c', position: 'TE' })).toHaveLength(3);
    expect(addToRoster(roster, { player_id: 'a', position: 'QB' })).toHaveLength(2);
    expect(swapInRoster(roster, 'b', { player_id: 'c', position: 'WR' })).toEqual([
      { player_id: 'a', position: 'QB' },
      { player_id: 'c', position: 'WR' },
    ]);
  });

  it('keeps swaps inside a position', () => {
    expect(swapPositionMatches('WR', 'wr')).toBe(true);
    expect(swapPositionMatches('WR', 'RB')).toBe(false);
  });

  it('names a defense by its team', () => {
    expect(slotPlayerName(slot('d', 'DEF', 'GB', '', 'Defense'))).toBe('Packers D/ST');
  });
});

describe('editLockForTeam with no kickoff time set', () => {
  it('stays open past the midnight placeholder, and locks once the game is live', () => {
    const tbd = {
      status: 'scheduled',
      scheduled_start: '2026-12-06T05:00:00Z',
      kickoff_confirmed: false,
      away_team: 'TB',
      home_team: 'ATL',
    };
    expect(editLockForTeam('TB', [tbd], NOW)).toBe('open');
    expect(editLockForTeam('TB', [{ ...tbd, kickoff_confirmed: true }], NOW)).toBe('started');
    expect(editLockForTeam('TB', [{ ...tbd, status: 'in_progress' }], NOW)).toBe('started');
  });
});
