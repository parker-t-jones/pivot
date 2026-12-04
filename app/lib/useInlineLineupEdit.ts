import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { ApiRequestError } from './apiClient';
import { putManualLineup, type LineupSlot } from './leagues';
import {
  addToRoster,
  canAdd,
  canRemove,
  editLockForTeam,
  lockedAddMessage,
  lockedRemoveMessage,
  removeFromRoster,
  rosterFromSlots,
  slotPlayerName,
  swapInRoster,
  type EditLock,
  type LockGame,
  type RosterEntry,
} from './manualLineupEdit';
import { FREE_MAX_MANUAL_LINEUP_SLOTS } from './me';
import { playerDisplayName } from './playerName';
import type { PlayerSearchResult } from './players';
import { promptUpgradeForCapError } from './upgradePrompt';
import { requestWeekGamesRefresh } from './weekGamesRefresh';

/** How long the "Removed X. Undo" line stays up. */
export const UNDO_WINDOW_MS = 8000;

export type InlineEditMode = { kind: 'add' } | { kind: 'swap'; slot: LineupSlot } | null;

export interface InlineLineupEdit {
  mode: InlineEditMode;
  saving: boolean;
  error: string | null;
  /** The last change, with the roster to put back. Null once the window closes. */
  undo: { message: string } | null;
  lockFor: (slot: LineupSlot) => EditLock;
  remove: (slot: LineupSlot) => void;
  startSwap: (slot: LineupSlot) => void;
  startAdd: () => void;
  cancel: () => void;
  pick: (player: PlayerSearchResult) => void;
  undoLast: () => void;
  /** Lock for a search result's team, so search can grey out finished games. */
  lockForTeam: (teamAbbr: string | null | undefined) => EditLock;
}

/**
 * In-place edits for a manual lineup on the Watchlist. Each change is its own
 * `PUT /leagues/:id/lineup`, then `onSaved` reloads the lineup. The server stays the source of
 * truth for locks and the free cap; the client checks first only so it can say why up front.
 */
export function useInlineLineupEdit(input: {
  leagueId: string | null;
  week: number | null;
  slots: readonly LineupSlot[];
  weekGames: readonly LockGame[] | null;
  now: Date;
  isPro: boolean;
  openUpgrade: (code?: string) => void;
  onSaved: () => Promise<void> | void;
}): InlineLineupEdit {
  const { leagueId, week, slots, weekGames, now, isPro, openUpgrade, onSaved } = input;
  const [mode, setMode] = useState<InlineEditMode>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ message: string; roster: RosterEntry[] } | null>(null);
  const roster = useMemo(() => rosterFromSlots(slots), [slots]);
  const savingRef = useRef(false);

  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => setUndo(null), UNDO_WINDOW_MS);
    return () => clearTimeout(timer);
  }, [undo]);

  // A different league or week starts clean.
  useEffect(() => {
    setMode(null);
    setUndo(null);
    setError(null);
  }, [leagueId, week]);

  const lockForTeam = useCallback(
    (teamAbbr: string | null | undefined) => editLockForTeam(teamAbbr, weekGames, now),
    [now, weekGames],
  );
  const lockFor = useCallback(
    (slot: LineupSlot) => lockForTeam(slot.player.team?.abbreviation),
    [lockForTeam],
  );

  const save = useCallback(
    async (next: RosterEntry[], undoMessage: string | null) => {
      if (leagueId == null || week == null || savingRef.current) return;
      savingRef.current = true;
      setSaving(true);
      setError(null);
      const previous = roster;
      try {
        await putManualLineup(leagueId, week, next);
        // Home stays mounted behind the Watchlist tab and only refetches when asked. Without this a
        // player added during his game never showed up on Home until a pull to refresh.
        requestWeekGamesRefresh();
        setMode(null);
        setUndo(undoMessage ? { message: undoMessage, roster: previous } : null);
        await onSaved();
      } catch (caught) {
        if (promptUpgradeForCapError(caught, openUpgrade)) return;
        setError(saveErrorMessage(caught));
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
    },
    [leagueId, onSaved, openUpgrade, roster, week],
  );

  const remove = useCallback(
    (slot: LineupSlot) => {
      const name = slotPlayerName(slot);
      const lock = lockFor(slot);
      if (!canRemove(lock)) {
        setError(lockedRemoveMessage(name, lock));
        return;
      }
      void save(removeFromRoster(roster, slot.player.player_id), `Removed ${name}.`);
    },
    [lockFor, roster, save],
  );

  const startSwap = useCallback(
    (slot: LineupSlot) => {
      const lock = lockFor(slot);
      if (!canRemove(lock)) {
        setError(lockedRemoveMessage(slotPlayerName(slot), lock));
        return;
      }
      setError(null);
      setMode({ kind: 'swap', slot });
    },
    [lockFor],
  );

  const startAdd = useCallback(() => {
    if (!isPro && roster.length >= FREE_MAX_MANUAL_LINEUP_SLOTS) {
      promptUpgradeForCapError(
        new ApiRequestError(
          403,
          'manual_lineup_limit_free',
          `Free accounts can add up to ${FREE_MAX_MANUAL_LINEUP_SLOTS} players. Upgrade to Pro for unlimited.`,
        ),
        openUpgrade,
      );
      return;
    }
    setError(null);
    setMode({ kind: 'add' });
  }, [isPro, openUpgrade, roster.length]);

  const cancel = useCallback(() => {
    setMode(null);
    setError(null);
  }, []);

  const pick = useCallback(
    (player: PlayerSearchResult) => {
      if (!mode) return;
      const name = playerDisplayName(player);
      if (!canAdd(lockForTeam(player.team?.abbreviation))) {
        setError(lockedAddMessage(name));
        return;
      }
      const incoming = { player_id: player.player_id, position: player.position };
      if (mode.kind === 'swap') {
        const outName = slotPlayerName(mode.slot);
        void save(
          swapInRoster(roster, mode.slot.player.player_id, incoming),
          `Swapped ${outName} for ${name}.`,
        );
        return;
      }
      void save(addToRoster(roster, incoming), `Added ${name}.`);
    },
    [lockForTeam, mode, roster, save],
  );

  const undoLast = useCallback(() => {
    if (!undo) return;
    const target = undo.roster;
    setUndo(null);
    void save(target, null);
  }, [save, undo]);

  return {
    mode,
    saving,
    error,
    undo: undo ? { message: undo.message } : null,
    lockFor,
    lockForTeam,
    remove,
    startSwap,
    startAdd,
    cancel,
    pick,
    undoLast,
  };
}

/** Server refusals as full sentences. */
export function saveErrorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) {
    if (error.code === 'lineup_player_locked') {
      return 'That player is locked because his game has started, so the change was not saved.';
    }
    if (error.code === 'demo_account_fixed') {
      return 'The demo account keeps its lineup, so the change was not saved.';
    }
    return error.message;
  }
  return 'Could not save your lineup. Try again.';
}
