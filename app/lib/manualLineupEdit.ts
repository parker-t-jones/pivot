import { kickoffIsSet } from './kickoffTime';
import type { LineupSlot } from './leagues';
import { playerDisplayName } from './playerName';

/** One manual-lineup entry, as `putManualLineup` sends it. */
export interface RosterEntry {
  player_id: string;
  position: string;
}

/** The week-game fields the lock rule reads. */
export interface LockGame {
  status: string;
  scheduled_start: string;
  /** False while the league has not set a time. Older payloads omit it. */
  kickoff_confirmed?: boolean;
  home_team: string;
  away_team: string;
}

/**
 * Where a player's game stands for editing:
 * - `open`: not started (or a bye). The player can be added, swapped out, or removed.
 * - `started`: live, or past kickoff without a final yet. He can be added but not removed.
 * - `final`: the game is over. He is locked: no adding and no removing.
 *
 * Mirrors the server's `assertStartedPlayersKept`, which looks at every game the team has this
 * week and counts a game as started once it is live, final, or past its scheduled start.
 */
export type EditLock = 'open' | 'started' | 'final';

export function editLockForTeam(
  teamAbbr: string | null | undefined,
  weekGames: readonly LockGame[] | null,
  now: Date,
): EditLock {
  const key = (teamAbbr ?? '').trim().toUpperCase();
  if (key.length === 0 || weekGames == null) return 'open';
  const games = weekGames.filter(
    (game) => game.home_team.toUpperCase() === key || game.away_team.toUpperCase() === key,
  );
  if (games.some((game) => game.status === 'final')) return 'final';
  if (games.some((game) => hasKickedOff(game, now))) return 'started';
  return 'open';
}

function hasKickedOff(game: LockGame, now: Date): boolean {
  if (game.status === 'in_progress' || game.status === 'final') return true;
  if (!kickoffIsSet(game)) return false;
  const start = Date.parse(game.scheduled_start);
  return Number.isFinite(start) && start <= now.getTime();
}

/** Swapping a player out is a removal, so both need an open game. */
export function canRemove(lock: EditLock): boolean {
  return lock === 'open';
}

/** Adding is allowed until the player's game ends. */
export function canAdd(lock: EditLock): boolean {
  return lock !== 'final';
}

/** Short row label shown in place of Swap / Remove. */
export function lockLabel(lock: EditLock): string | null {
  if (lock === 'started') return 'Locked · in game';
  if (lock === 'final') return 'Locked · final';
  return null;
}

/** Full sentence for a removal the lock refuses. */
export function lockedRemoveMessage(name: string, lock: EditLock): string {
  return lock === 'final'
    ? `${name}'s game is over, so he stays in your lineup this week.`
    : `${name}'s game has started, so he stays in your lineup until the week ends.`;
}

/** Full sentence for an add the lock refuses. */
export function lockedAddMessage(name: string): string {
  return `${name}'s game is over this week, so he can't be added.`;
}

export function rosterFromSlots(slots: readonly LineupSlot[]): RosterEntry[] {
  const seen = new Set<string>();
  const roster: RosterEntry[] = [];
  for (const slot of slots) {
    if (seen.has(slot.player.player_id)) continue;
    seen.add(slot.player.player_id);
    roster.push({ player_id: slot.player.player_id, position: slot.player.position });
  }
  return roster;
}

export function removeFromRoster(roster: readonly RosterEntry[], playerId: string): RosterEntry[] {
  return roster.filter((entry) => entry.player_id !== playerId);
}

export function addToRoster(roster: readonly RosterEntry[], player: RosterEntry): RosterEntry[] {
  if (roster.some((entry) => entry.player_id === player.player_id)) return [...roster];
  return [...roster, { player_id: player.player_id, position: player.position }];
}

/** The incoming player takes the outgoing player's place in the list. */
export function swapInRoster(
  roster: readonly RosterEntry[],
  outPlayerId: string,
  incoming: RosterEntry,
): RosterEntry[] {
  if (roster.some((entry) => entry.player_id === incoming.player_id)) {
    return removeFromRoster(roster, outPlayerId);
  }
  return roster.map((entry) =>
    entry.player_id === outPlayerId
      ? { player_id: incoming.player_id, position: incoming.position }
      : entry,
  );
}

/** Swaps stay inside a position so the player lands in the same slot. */
export function swapPositionMatches(outPosition: string, inPosition: string): boolean {
  return outPosition.trim().toUpperCase() === inPosition.trim().toUpperCase();
}

export function slotPlayerName(slot: LineupSlot): string {
  return playerDisplayName(slot.player);
}
