import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { TeamBadge } from './TeamBadge';
import { FILLED_BUTTON_RECIPE } from '../lib/controlRecipes';
import {
  bindStakeUndoCommit,
  getStakeUndoState,
  hideStake,
  subscribeStakeUndo,
} from '../lib/stakeUndoStore';
import { fonts } from '../lib/fonts';
import { KICKOFF_TBD, kickoffIsSet } from '../lib/kickoffTime';
import { slotLabel } from '../lib/lineupOrder';
import type { LineupSlot } from '../lib/leagues';
import type { LiveGame, ScheduleGame } from '../lib/schedule';
import { theme } from '../lib/theme';
import { pickEyebrow, pickText } from '../lib/pickCard';
import { orderPicks } from '../lib/pickOrder';
import {
  isLegacyPick,
  legStateLabel,
  parlaySummaryLine,
  pickProgressLine,
} from '../lib/pickProgressLine';
import { stakeTeams, type ManualStake } from '../lib/stakes';
import { watchPickLabel } from '../lib/watchPicks';
import { isBenchSlot } from '../lib/weekCardModel';
import { webPressState } from '../lib/webPress';
import {
  watchlistPlayerRow,
  watchlistStakeRow,
  type WatchlistTableRow,
} from '../lib/watchlistTable';
import { useSwitching } from '../contexts/SwitchingContext';
import { useUpgradeSheet } from '../contexts/UpgradeSheetContext';
import { DemoEditingBanner } from './DemoEditingBanner';
import { FantasyLeagueCard } from './FantasyLeagueCard';
import { PrimaryButton } from './PrimaryButton';
import { StreamLinkControl } from './StreamLinkControl';
import { TextButton } from './TextButton';
import type { WatchlistDesktopProps } from './WatchlistDesktop';
import { WatchlistFilters } from './WatchlistFilters';

/**
 * Laptop watchlist. The phone list stays in `lineup.tsx` and is what iOS renders.
 * Switch uses `switchToGame`, which opens the https URL in the click on web.
 */
export function WatchlistDesktop({
  week,
  weekCard,
  filter,
  onFilter,
  onAddStake,
  starterSlots,
  benchSlots,
  opponentSlots,
  showOpponent = false,
  opponentTeamName = null,
  opponentNote = null,
  stakes,
  pools,
  weekGames,
  liveGames,
  now,
  timeZone,
  refreshing,
  onRefresh,
  topInset,
  bottomInset,
  onWatchOpponent,
  onRemoveStake,
  betPrompt,
  extras,
  editsLocked = false,
  leagueCards = [],
  isLeagueExpanded = () => false,
  onToggleLeague = () => undefined,
  onSeeFullLineup = () => undefined,
  lineupEdit = null,
}: WatchlistDesktopProps) {
  const { switchToGame } = useSwitching();
  const { openUpgrade } = useUpgradeSheet();
  const games = weekGames ?? [];
  const lineupRows = useMemo(
    () => [
      ...starterSlots.map((slot) => playerRow(slot, games, liveGames, now, timeZone, false)),
      ...benchSlots.map((slot) => playerRow(slot, games, liveGames, now, timeZone, true)),
    ],
    [benchSlots, games, liveGames, now, starterSlots, timeZone],
  );
  const opponentRows = useMemo(
    () =>
      opponentSlots
        .filter((slot) => !isBenchSlot(slot))
        .map((slot) => opponentPlayerRow(slot, games, liveGames, now, timeZone)),
    [games, liveGames, now, opponentSlots, timeZone],
  );
  // One table: live, then upcoming by kickoff, then finals at the bottom (issue #14).
  const betRows = useMemo(() => {
    const poolIds = new Set(pools.map((stake) => stake.id));
    return orderPicks([...stakes, ...pools], games, liveGames).map((stake) =>
      stakeRow(stake, poolIds.has(stake.id) ? 'POOL' : 'BET', games, liveGames, now, timeZone),
    );
  }, [games, liveGames, now, pools, stakes, timeZone]);
  const removable = useMemo(() => {
    const byId = new Map<string, ManualStake>();
    for (const stake of [...stakes, ...pools]) byId.set(stake.id, stake);
    return byId;
  }, [pools, stakes]);
  const removal = useSyncExternalStore(subscribeStakeUndo, getStakeUndoState, getStakeUndoState);
  const removableRef = useRef(removable);
  removableRef.current = removable;
  const onRemoveRef = useRef(onRemoveStake);
  onRemoveRef.current = onRemoveStake;

  useEffect(() => {
    // Bind only. Cleanup must not flush: this table remounts on a loading
    // flash, and that used to send the DELETE and tear down the toast.
    bindStakeUndoCommit((id) => {
      const stake = removableRef.current.get(id);
      if (!stake) return;
      return onRemoveRef.current(stake);
    });
  }, []);

  const visibleBets = betRows.filter((row) => !removal.hiddenIds.includes(row.id));
  const opponentName = opponentTeamName?.trim() ?? '';
  const showLineup = lineupRows.length > 0;
  const showBets = betRows.length > 0 || betPrompt != null;
  const showEmpty = !showLineup && !showOpponent && !showBets && leagueCards.length === 0;

  const openRow = (row: WatchlistTableRow) => {
    if (!row.live || !row.gameId || !row.deepLinkUrl) return;
    const source = games.find((game) => game.game_id === row.gameId);
    switchToGame({
      gameId: row.gameId,
      deepLinkUrl: row.deepLinkUrl,
      label: row.switchLabel,
      awayNickname: source?.away_team_name,
      homeNickname: source?.home_team_name,
      broadcasts: source?.broadcasts,
    });
  };

  return (
    <View style={styles.screen}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.content,
          { paddingTop: topInset, paddingBottom: bottomInset },
        ]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={theme.colors.accent}
          />
        }
      >
        <View style={styles.header}>
          <View style={styles.headerCopy}>
            <Text maxFontSizeMultiplier={theme.fontScaleCaps.dense} style={styles.eyebrow}>
              {week == null ? 'WEEK' : `WEEK ${week}`}
            </Text>
            <Text maxFontSizeMultiplier={theme.fontScaleCaps.title} style={styles.title}>
              Watchlist
            </Text>
          </View>
          <View style={styles.addWrap}>
            <PrimaryButton disabled={editsLocked} label="Add a pick" onPress={onAddStake} />
          </View>
        </View>
        {editsLocked ? <DemoEditingBanner /> : null}
        <View style={styles.stripRow}>
          <Text style={styles.strip}>Fantasy {weekCard.fantasy.value}</Text>
          <Text style={styles.strip}>·</Text>
          <Pressable
            accessibilityLabel={`Opponent, ${weekCard.opponent.value}`}
            accessibilityRole="button"
            accessibilityState={{
              disabled: editsLocked || weekCard.opponent.toggleable !== true,
            }}
            disabled={editsLocked || weekCard.opponent.toggleable !== true}
            onPress={() => onWatchOpponent(weekCard.opponent.value === 'Off')}
          >
            <Text
              style={[
                styles.strip,
                weekCard.opponent.toggleable === true && styles.stripToggle,
                weekCard.opponent.muted && styles.stripMuted,
              ]}
            >
              Opponent {weekCard.opponent.value}
            </Text>
          </Pressable>
          <Text style={styles.strip}>·</Text>
          <Text style={styles.strip}>
            {weekCard.bets.strip ?? `${weekCard.bets.label} ${weekCard.bets.value}`}
          </Text>
          {weekCard.bets.upgrade ? (
            <TextButton label="Upgrade" onPress={() => openUpgrade()} size="small" />
          ) : null}
          <Text style={styles.strip}>·</Text>
          <Text style={styles.strip}>
            {weekCard.pools.label} {weekCard.pools.value}
          </Text>
        </View>
        <WatchlistFilters onChange={onFilter} value={filter} />
        {extras}
        {leagueCards.map(({ model, starters }) => (
          <FantasyLeagueCard
            expanded={isLeagueExpanded(model.leagueId)}
            key={model.leagueId}
            model={model}
            onSeeFullLineup={() => onSeeFullLineup(model.leagueId)}
            onToggle={() => onToggleLeague(model.leagueId)}
          >
            <SectionTable
              editsLocked={editsLocked}
              onOpen={openRow}
              removable={removable}
              rows={starters.map((slot) => playerRow(slot, games, liveGames, now, timeZone, false))}
              testID={`watchlist-league-${model.leagueId}`}
            />
          </FantasyLeagueCard>
        ))}
        {lineupEdit ? lineupEdit.panel : null}
        {showLineup ? (
          <SectionTable
            editActionsFor={lineupEdit?.actionsFor}
            editsLocked={editsLocked}
            onOpen={openRow}
            removable={removable}
            rows={lineupRows}
            testID="watchlist-lineup"
          />
        ) : null}
        {showOpponent ? (
          <View style={styles.opponentBlock} testID="watchlist-opponent">
            <Text style={styles.eyebrow}>OPPONENT</Text>
            {opponentName.length > 0 ? (
              <Text style={styles.opponentTeam}>{`vs. ${opponentName}`}</Text>
            ) : null}
            {opponentNote ? <Text style={styles.empty}>{opponentNote}</Text> : null}
            {opponentRows.length > 0 ? (
              <SectionTable
                editsLocked={editsLocked}
                onOpen={openRow}
                removable={removable}
                rows={opponentRows}
                testID="watchlist-opponent-table"
              />
            ) : null}
          </View>
        ) : null}
        {showBets ? (
          <SectionTable
            betPrompt={betPrompt}
            editsLocked={editsLocked}
            onAddStake={onAddStake}
            onOpen={openRow}
            removable={removable}
            rows={visibleBets}
            testID="watchlist-table"
          />
        ) : null}
        {showEmpty ? (
          <SectionTable
            editsLocked={editsLocked}
            onOpen={openRow}
            removable={removable}
            rows={[]}
            testID="watchlist-table"
          />
        ) : null}
      </ScrollView>
    </View>
  );
}

type DesktopRow = WatchlistTableRow & {
  muted: boolean;
  quiet?: boolean;
  /** Pick rows: type eyebrow (SPREAD, TOTAL, …) above the pick, which is in accent. */
  eyebrow?: string;
};

function TableHead({ editing = false }: { editing?: boolean }) {
  return (
    <View style={styles.head}>
      <Text style={[styles.headCell, styles.slotCol]}>Slot</Text>
      <Text style={[styles.headCell, styles.playerCol]}>Pick</Text>
      <Text style={[styles.headCell, styles.gameCol]}>Game</Text>
      <Text style={[styles.headCell, styles.networkCol]}>Network</Text>
      <Text style={[styles.headCell, styles.statusCol]}>Status</Text>
      <Text style={[styles.headCell, styles.actionCol, editing && styles.actionColEditing]}> </Text>
    </View>
  );
}

function SectionTable({
  testID,
  rows,
  onOpen,
  removable,
  editsLocked,
  betPrompt = null,
  onAddStake,
  editActionsFor,
}: {
  testID: string;
  rows: readonly DesktopRow[];
  onOpen: (row: DesktopRow) => void;
  removable: ReadonlyMap<string, ManualStake>;
  editsLocked: boolean;
  betPrompt?: string | null;
  onAddStake?: () => void;
  /** Lineup edit mode: the action cell for a row, by row id (the slot id). */
  editActionsFor?: ((rowId: string) => ReactNode) | undefined;
}) {
  return (
    <View style={styles.table} testID={testID}>
      <TableHead editing={editActionsFor !== undefined} />
      {rows.length === 0 && !betPrompt ? (
        <Text style={styles.empty}>Nothing in this view yet.</Text>
      ) : (
        rows.map((row) => (
          <TableRow
            editActions={editActionsFor ? editActionsFor(row.id) : undefined}
            key={row.id}
            onOpen={() => onOpen(row)}
            onRemove={
              row.quiet === true || editsLocked || !removable.has(row.id)
                ? null
                : () => hideStake(row.id)
            }
            removalsLocked={editsLocked}
            row={row}
          />
        ))
      )}
      {betPrompt && onAddStake ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: editsLocked }}
          disabled={editsLocked}
          onPress={onAddStake}
          style={styles.promptRow}
        >
          <Text style={styles.prompt}>{betPrompt}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function TableRow({
  row,
  onOpen,
  onRemove,
  removalsLocked = false,
  editActions,
}: {
  row: DesktopRow;
  onOpen: () => void;
  onRemove: (() => void) | null;
  removalsLocked?: boolean;
  /** Lineup edit mode replaces Switch / Remove with these. */
  editActions?: ReactNode;
}) {
  const quiet = row.quiet === true;
  const canOpen = !quiet && Boolean(row.live && row.deepLinkUrl);
  const teams =
    row.awayTeam && row.homeTeam
      ? { away: row.awayTeam, home: row.homeTeam }
      : row.gameId
        ? matchupTeams(row.switchLabel)
        : null;
  const rowRef = useRef<View>(null);
  const [pointerInside, setPointerInside] = useState(false);
  const [rowFocused, setRowFocused] = useState(false);
  const [removeFocused, setRemoveFocused] = useState(false);
  const showRemove = removalsLocked || pointerInside || rowFocused || removeFocused;
  const rowHot = pointerInside || rowFocused;

  useEffect(() => {
    const node = rowRef.current as unknown as HTMLElement | null;
    node?.setAttribute('data-hovered', pointerInside ? '1' : '0');
  }, [pointerInside]);

  // mouseenter / mouseleave ignore children. Pressable hover does not: a nested
  // Pressable locks the parent hover, which used to hide Remove and start again.
  const rowPointer = {
    onMouseEnter: () => setPointerInside(true),
    onMouseLeave: () => setPointerInside(false),
  };

  return (
    <Pressable
      {...rowPointer}
      onBlur={(event) => {
        const next = (event.nativeEvent as { relatedTarget?: EventTarget | null }).relatedTarget;
        const host = rowRef.current as unknown as Node | null;
        if (host != null && next instanceof Node && host.contains(next)) return;
        setRowFocused(false);
      }}
      onFocus={() => setRowFocused(true)}
      onPress={canOpen ? onOpen : undefined}
      ref={rowRef}
      style={(state) => {
        const { pressed, focused } = webPressState(state);
        return [
          styles.row,
          (rowHot || focused) && styles.rowHover,
          pressed && canOpen && styles.rowPressed,
          focused && canOpen && styles.rowFocused,
        ];
      }}
      testID="watchlist-row"
    >
      <Text numberOfLines={1} style={[styles.slot, styles.slotCol]}>
        {row.slot}
      </Text>
      <View style={styles.playerCol}>
        {row.eyebrow ? (
          <Text numberOfLines={1} style={styles.pickEyebrow}>
            {row.eyebrow}
          </Text>
        ) : null}
        <Text
          numberOfLines={1}
          style={[
            styles.name,
            row.muted && styles.nameMuted,
            row.eyebrow != null && styles.pickName,
            row.eyebrow != null && row.statusMuted && styles.pickNameFinal,
          ]}
          testID={row.eyebrow != null ? 'watchlist-pick' : undefined}
        >
          {row.name}
        </Text>
        {row.meta.length > 0 ? (
          // A parlay's meta lists its legs, so give it room.
          <Text numberOfLines={row.eyebrow === 'PARLAY' ? 3 : 1} style={styles.meta}>
            {row.meta}
          </Text>
        ) : null}
      </View>
      <View style={[styles.gameCell, styles.gameCol]}>
        {row.awayTeam && row.homeTeam ? (
          <View style={styles.matchup}>
            <TeamBadge abbr={row.awayTeam} size="sm" />
            <Text style={styles.at}>@</Text>
            <TeamBadge abbr={row.homeTeam} size="sm" />
          </View>
        ) : (
          <Text numberOfLines={1} style={[styles.game, styles.gameText]}>
            {row.game}
          </Text>
        )}
        {row.gameId && teams && !quiet ? (
          <StreamLinkControl away={teams.away} gameId={row.gameId} home={teams.home} />
        ) : null}
      </View>
      <Text numberOfLines={1} style={[styles.network, styles.networkCol]}>
        {row.network}
      </Text>
      <Text
        numberOfLines={1}
        style={[
          styles.status,
          row.statusMuted && styles.statusMuted,
          row.live && styles.statusLive,
          styles.statusCol,
        ]}
      >
        {row.status}
      </Text>
      <View style={[styles.actionCol, editActions !== undefined && styles.actionColEditing]}>
        {editActions !== undefined ? (
          editActions
        ) : quiet ? null : row.live && row.deepLinkUrl ? (
          <Pressable
            accessibilityRole="button"
            onPress={onOpen}
            style={(state) => {
              const { pressed, hovered, focused } = webPressState(state);
              return [
                styles.switchButton,
                hovered && styles.switchHover,
                pressed && styles.switchPressed,
                focused && styles.rowFocused,
              ];
            }}
          >
            <Text style={styles.switchLabel}>{row.watchLabel ?? 'Switch'}</Text>
          </Pressable>
        ) : onRemove ? (
          <Pressable
            accessibilityLabel="Remove"
            accessibilityRole="button"
            accessibilityState={{ disabled: removalsLocked }}
            disabled={removalsLocked}
            onBlur={() => setRemoveFocused(false)}
            onFocus={() => setRemoveFocused(true)}
            onPress={onRemove}
            pointerEvents={showRemove ? 'auto' : 'none'}
            style={[
              styles.removeHit,
              !showRemove && styles.removeHidden,
              removalsLocked && styles.removeLocked,
            ]}
          >
            <Text style={styles.removeLabel}>Remove</Text>
          </Pressable>
        ) : null}
      </View>
    </Pressable>
  );
}

function matchupTeams(label: string): { away: string; home: string } {
  const [away = '', home = ''] = label.split(' @ ');
  return { away: away.trim(), home: home.trim() };
}

function playerRow(
  slot: LineupSlot,
  weekGames: readonly ScheduleGame[],
  liveGames: readonly LiveGame[],
  now: Date,
  timeZone: string,
  muted: boolean,
): DesktopRow {
  return {
    ...watchlistPlayerRow({
      id: slot.slot_id,
      slot: slotLabel(slot.position_in_lineup),
      name: playerDisplayName(slot),
      meta: rosterMeta(slot),
      teamAbbr: slot.player.team?.abbreviation ?? '',
      weekGames,
      liveGames,
      now,
      timeZone,
    }),
    muted,
  };
}

function opponentPlayerRow(
  slot: LineupSlot,
  weekGames: readonly ScheduleGame[],
  liveGames: readonly LiveGame[],
  now: Date,
  timeZone: string,
): DesktopRow {
  return {
    ...playerRow(slot, weekGames, liveGames, now, timeZone, true),
    slot: 'OPP',
    quiet: true,
  };
}

function stakeRow(
  stake: ManualStake,
  slot: string,
  weekGames: readonly ScheduleGame[],
  liveGames: readonly LiveGame[],
  now: Date,
  timeZone: string,
): DesktopRow {
  const game = stake.game;
  const matchup = game ? `${game.away_team} @ ${game.home_team}` : '';
  const kickoff = stakeKickoff(stake);
  return {
    ...watchlistStakeRow({
      id: stake.id,
      slot,
      name: pickText(stake, stakeTeams(stake)),
      meta: stakeMeta(stake),
      gameId: stake.game_id,
      matchup,
      kickoff,
      weekGames,
      liveGames,
      now,
      timeZone,
    }),
    muted: false,
    eyebrow: pickEyebrow(stake.condition.type, stake.subject.type),
  };
}

/**
 * Props and quarter/half lines: the progress line. A parlay: its summary, then every leg, so
 * one table row shows the whole slip.
 */
function stakeMeta(stake: ManualStake): string {
  if (stake.legs && stake.legs.length > 0) {
    const legs = stake.legs.map((leg) => {
      const state = legStateLabel(leg.progress);
      const label = watchPickLabel(leg);
      return state ? `${label} (${state})` : label;
    });
    return [parlaySummaryLine(stake.summary), ...legs]
      .filter((part): part is string => part != null && part.length > 0)
      .join(' · ');
  }
  return isLegacyPick(stake) ? '' : (pickProgressLine(stake) ?? '');
}

function stakeKickoff(stake: ManualStake): string {
  if (!stake.game) return '';
  if (!kickoffIsSet(stake.game)) return KICKOFF_TBD;
  const when = new Date(stake.game.scheduled_start);
  if (Number.isNaN(when.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(when);
}

function playerDisplayName(slot: LineupSlot): string {
  const person = `${slot.player.first_name} ${slot.player.last_name}`.trim();
  if (slot.player.position.trim().toUpperCase() !== 'DEF') return person;
  const teamName = slot.player.team?.name.trim() ?? '';
  if (teamName.length > 0) return teamName;
  const abbreviation = slot.player.team?.abbreviation.trim() ?? '';
  return abbreviation.length > 0 ? abbreviation : person;
}

function rosterMeta(slot: LineupSlot): string {
  const team = slot.player.team?.abbreviation ?? '';
  const position = slot.player.position;
  if (team.length > 0 && position.length > 0) return `${team} · ${position}`;
  return team.length > 0 ? team : position;
}

const styles = StyleSheet.create({
  at: {
    color: theme.colors.textTertiary,
    fontSize: theme.type.small.size,
  },
  matchup: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.spacing.sm,
  },
  prompt: {
    color: theme.colors.accent,
    fontSize: theme.type.smallStrong.size,
    fontWeight: theme.type.smallStrong.weight,
  },
  promptRow: {
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.md,
  },
  removeHidden: {
    opacity: 0,
  },
  removeLocked: {
    opacity: theme.opacity.disabled,
  },
  removeHit: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: theme.spacing.sm,
  },
  removeLabel: {
    color: theme.colors.danger,
    fontSize: theme.type.smallStrong.size,
    fontWeight: theme.type.smallStrong.weight,
  },
  stripMuted: {
    color: theme.colors.textTertiary,
  },
  stripToggle: {
    color: theme.colors.textPrimary,
  },
  actionCol: {
    alignItems: 'flex-end',
    width: 88,
  },
  // Swap + Remove, or "Locked · in game", need more room than one button.
  actionColEditing: {
    width: 160,
  },
  addWrap: {
    alignSelf: 'center',
    width: 160,
  },
  content: {
    gap: theme.spacing.lg,
    paddingHorizontal: theme.spacing.xl,
  },
  empty: {
    color: theme.colors.textSecondary,
    fontSize: theme.type.body.size,
    padding: theme.spacing.lg,
  },
  eyebrow: {
    color: theme.colors.brass,
    fontFamily: theme.type.eyebrow.fontFamily,
    fontSize: theme.type.eyebrow.size,
    letterSpacing: theme.type.eyebrow.letterSpacing,
  },
  opponentBlock: {
    gap: theme.spacing.sm,
  },
  opponentTeam: {
    color: theme.colors.textPrimary,
    fontSize: theme.type.body.size,
  },
  game: {
    color: theme.colors.textSecondary,
    fontFamily: fonts.monoMedium,
    fontSize: theme.type.ticker.size,
  },
  gameCell: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.spacing.sm,
  },
  gameText: {
    flexShrink: 1,
  },
  gameCol: {
    flex: 1.3,
    minWidth: 0,
  },
  head: {
    borderBottomColor: theme.colors.wellBorder,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: theme.spacing.md,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
  },
  headCell: {
    color: theme.colors.brass,
    fontFamily: theme.type.eyebrow.fontFamily,
    fontSize: theme.type.eyebrow.size,
    letterSpacing: theme.type.eyebrow.letterSpacing,
    textTransform: 'uppercase',
  },
  header: {
    alignItems: 'flex-end',
    flexDirection: 'row',
    gap: theme.spacing.lg,
    justifyContent: 'space-between',
  },
  headerCopy: {
    flexShrink: 1,
    gap: theme.spacing.xs,
  },
  hint: {
    color: theme.colors.textSecondary,
    fontSize: theme.type.caption.size,
  },
  meta: {
    color: theme.colors.textTertiary,
    fontSize: theme.type.caption.size,
  },
  name: {
    color: theme.colors.textPrimary,
    fontFamily: fonts.sansSemiBold,
    fontSize: theme.type.body.size,
  },
  nameMuted: {
    color: theme.colors.textSecondary,
  },
  pickEyebrow: {
    color: theme.colors.brass,
    fontFamily: theme.type.eyebrow.fontFamily,
    fontSize: theme.type.eyebrow.size,
    letterSpacing: theme.type.eyebrow.letterSpacing,
  },
  pickName: {
    color: theme.colors.accent,
  },
  pickNameFinal: {
    color: theme.colors.textTertiary,
  },
  network: {
    color: theme.colors.textSecondary,
    fontFamily: fonts.monoMedium,
    fontSize: theme.type.ticker.size,
  },
  networkCol: {
    width: 72,
  },
  opponent: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  opponentLabel: {
    color: theme.colors.textSecondary,
    fontSize: theme.type.small.size,
  },
  playerCol: {
    flex: 1.4,
    gap: 2,
    minWidth: 0,
  },
  row: {
    alignItems: 'center',
    borderBottomColor: theme.colors.rowDivider,
    borderBottomWidth: StyleSheet.hairlineWidth,
    cursor: 'pointer',
    flexDirection: 'row',
    gap: theme.spacing.md,
    minHeight: 56,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
  },
  rowFocused: {
    borderColor: theme.colors.accent,
    borderWidth: theme.effects.panelBorderWidth,
  },
  rowHover: {
    backgroundColor: theme.colors.surface,
  },
  rowPressed: {
    backgroundColor: theme.colors.surfaceRaised,
  },
  screen: {
    backgroundColor: theme.colors.background,
    flex: 1,
  },
  scroll: {
    flex: 1,
  },
  slot: {
    color: theme.colors.brass,
    fontFamily: theme.type.eyebrow.fontFamily,
    fontSize: theme.type.eyebrow.size,
    letterSpacing: theme.type.eyebrow.letterSpacing,
  },
  slotCol: {
    width: 52,
  },
  status: {
    color: theme.colors.textSecondary,
    fontFamily: fonts.monoMedium,
    fontSize: theme.type.ticker.size,
  },
  statusMuted: {
    color: theme.colors.textTertiary,
  },
  statusCol: {
    width: 148,
  },
  statusLive: {
    color: theme.colors.flare,
  },
  strip: {
    color: theme.colors.textSecondary,
    fontSize: theme.type.small.size,
    lineHeight: theme.type.small.lineHeight,
  },
  stripRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  switchButton: {
    ...FILLED_BUTTON_RECIPE,
    backgroundColor: theme.colors.accent,
    cursor: 'pointer',
    paddingVertical: theme.spacing.sm,
  },
  switchHover: {
    backgroundColor: theme.colors.accentPressed,
  },
  switchLabel: {
    color: theme.colors.onAccent,
    fontFamily: fonts.sansSemiBold,
    fontSize: theme.type.smallStrong.size,
    textAlign: 'center',
  },
  switchPressed: {
    opacity: theme.opacity.disabled,
  },
  table: {
    backgroundColor: theme.colors.well,
    borderColor: theme.colors.wellBorder,
    borderRadius: theme.radii.lg,
    borderWidth: theme.effects.panelBorderWidth,
    overflow: 'hidden',
  },
  title: {
    color: theme.colors.textPrimary,
    fontFamily: fonts.monoBold,
    fontSize: theme.type.title.size,
    letterSpacing: theme.type.title.letterSpacing,
  },
});
