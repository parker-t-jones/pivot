import { StyleSheet, Text, View } from 'react-native';

import { ErrorState } from './ErrorState';
import { PlayerSearchField } from './PlayerSearchField';
import { TextButton } from './TextButton';
import type { LineupSlot } from '../lib/leagues';
import { canAdd, canRemove, lockLabel, swapPositionMatches } from '../lib/manualLineupEdit';
import { playerDisplayName } from '../lib/playerName';
import type { InlineLineupEdit } from '../lib/useInlineLineupEdit';
import { theme } from '../lib/theme';

/**
 * The edit-mode strip above a manual lineup on the Watchlist: the undo line, any error, and
 * either the player search (adding or swapping) or an "Add player" button.
 */
export function InlineLineupPanel({
  edit,
  rosterIds,
  disabled = false,
}: {
  edit: InlineLineupEdit;
  rosterIds: ReadonlySet<string>;
  disabled?: boolean;
}) {
  const { mode } = edit;
  const swapPosition = mode?.kind === 'swap' ? mode.slot.player.position : null;
  return (
    <View style={styles.panel} testID="inline-lineup-panel">
      {edit.undo ? (
        <View style={styles.undoRow} testID="inline-lineup-undo">
          <Text style={styles.undoText}>{edit.undo.message}</Text>
          <TextButton
            disabled={edit.saving}
            label="Undo"
            onPress={edit.undoLast}
            size="smallStrong"
          />
        </View>
      ) : null}
      {edit.error ? <ErrorState message={edit.error} /> : null}
      {mode ? (
        <View style={styles.searchBlock}>
          <View style={styles.searchHeader}>
            <Text style={styles.searchTitle}>
              {mode.kind === 'swap'
                ? `Swap out ${playerDisplayName(mode.slot.player)} (${mode.slot.player.position})`
                : 'Add a player'}
            </Text>
            <TextButton label="Cancel" onPress={edit.cancel} size="smallStrong" tone="muted" />
          </View>
          <PlayerSearchField
            describe={(player) => {
              const team = player.team?.abbreviation ?? 'FA';
              const base = `${player.position} · ${team}`;
              if (swapPosition != null && !swapPositionMatches(swapPosition, player.position)) {
                return { subtitle: `${base} · Swap needs a ${swapPosition}`, disabled: true };
              }
              if (!canAdd(edit.lockForTeam(player.team?.abbreviation))) {
                return { subtitle: `${base} · Game over`, disabled: true };
              }
              return { subtitle: base, disabled: edit.saving };
            }}
            hide={(player) => rosterIds.has(player.player_id)}
            onSelect={edit.pick}
            refocusAfterSelect={false}
            virtualized={false}
          />
        </View>
      ) : (
        <View style={styles.addRow}>
          <TextButton
            disabled={disabled || edit.saving}
            label="Add player"
            onPress={edit.startAdd}
            size="smallStrong"
          />
        </View>
      )}
    </View>
  );
}

/** Swap and Remove for one lineup row, or why the row is locked. */
export function LineupRowActions({
  edit,
  slot,
  disabled = false,
}: {
  edit: InlineLineupEdit;
  slot: LineupSlot;
  disabled?: boolean;
}) {
  const lock = edit.lockFor(slot);
  if (!canRemove(lock)) {
    return (
      <Text numberOfLines={1} style={styles.locked} testID="lineup-row-locked">
        {lockLabel(lock)}
      </Text>
    );
  }
  const busy = disabled || edit.saving;
  return (
    <View style={styles.actions} testID="lineup-row-actions">
      <TextButton
        disabled={busy}
        hitArea="slop"
        label="Swap"
        onPress={() => edit.startSwap(slot)}
        size="smallStrong"
      />
      <TextButton
        disabled={busy}
        hitArea="slop"
        label="Remove"
        onPress={() => edit.remove(slot)}
        size="smallStrong"
        tone="danger"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  actions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.spacing.md,
    justifyContent: 'flex-end',
  },
  addRow: {
    flexDirection: 'row',
  },
  locked: {
    color: theme.colors.textTertiary,
    fontSize: theme.type.caption.size,
    textAlign: 'right',
  },
  panel: {
    gap: theme.spacing.md,
  },
  searchBlock: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.wellBorder,
    borderRadius: theme.radii.md,
    borderWidth: StyleSheet.hairlineWidth,
    gap: theme.spacing.md,
    padding: theme.spacing.lg,
  },
  searchHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  searchTitle: {
    color: theme.colors.textPrimary,
    fontSize: theme.type.smallStrong.size,
    fontWeight: theme.type.smallStrong.weight,
  },
  undoRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.spacing.md,
  },
  undoText: {
    color: theme.colors.textSecondary,
    fontSize: theme.type.small.size,
  },
});
