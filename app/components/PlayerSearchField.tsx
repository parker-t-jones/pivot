import { useRef, useState } from 'react';
import {
  FlatList,
  InputAccessoryView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { TEXT_BUTTON_HIT_SLOP } from '../lib/controlRecipes';
import { playerDisplayName } from '../lib/playerName';
import { queryAfterSearchReset, searchClearVisible } from '../lib/playerSearch';
import { searchPlayers, type PlayerSearchResult } from '../lib/players';
import { theme } from '../lib/theme';
import { ListRow } from './ListRow';
import { TextButton } from './TextButton';
import { TextField } from './TextField';
import { YardLineLoader } from './YardLineLoader';

export interface PlayerResultRow {
  subtitle: string;
  disabled: boolean;
}

/**
 * Player search box and results, shared by the manual-lineup builder (`PlayerPicker`) and the
 * player-prop step of "Add a pick". Results update as you type, so the keyboard's Search key just
 * puts the keyboard away (otherwise there is no way to close it and reach Save on a small phone).
 * On iOS a Done bar also sits on top of the keyboard. With very large text sizes the roster fills
 * the screen, leaving nothing to tap outside the field, so the bar is the exit that always fits.
 * The clear control keeps the caret on web, and choosing a result empties the query.
 */
export function PlayerSearchField({
  onSelect,
  hide,
  describe,
  virtualized = true,
  refocusAfterSelect = true,
}: {
  onSelect: (player: PlayerSearchResult) => void;
  /** Results to leave out, e.g. players already on the roster. */
  hide?: (player: PlayerSearchResult) => boolean;
  /** Row subtitle and whether the row can be chosen. Defaults to "WR · SF". */
  describe?: (player: PlayerSearchResult) => PlayerResultRow;
  /**
   * `FlatList` with a fixed height (the lineup builder). Off inside a parent `ScrollView`, where
   * a nested list of the same direction warns on native.
   */
  virtualized?: boolean;
  /** The lineup builder keeps searching after an add. A one-player step moves on instead. */
  refocusAfterSelect?: boolean;
}) {
  const inputRef = useRef<TextInput>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlayerSearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);

  const resetQuery = (refocus: boolean) => {
    setQuery(queryAfterSearchReset());
    setResults([]);
    if (refocus) inputRef.current?.focus();
  };

  const onSearch = async (text: string) => {
    setQuery(text);
    if (text.trim().length < 2) {
      setResults([]);
      return;
    }
    setIsSearching(true);
    try {
      setResults(await searchPlayers(text));
    } finally {
      setIsSearching(false);
    }
  };

  const visible = hide ? results.filter((player) => !hide(player)) : results;
  const renderRow = (item: PlayerSearchResult) => {
    const row = describe?.(item) ?? {
      subtitle: `${item.position} · ${item.team?.abbreviation ?? 'FA'}`,
      disabled: false,
    };
    return (
      <ListRow
        disabled={row.disabled}
        key={item.player_id}
        onPress={() => {
          if (row.disabled) return;
          onSelect(item);
          resetQuery(refocusAfterSelect);
        }}
        style={[styles.resultRow, row.disabled && styles.resultDisabled]}
        subtitle={row.subtitle}
        title={playerDisplayName(item)}
      />
    );
  };

  return (
    <>
      <TextField
        inputAccessoryViewID={Platform.OS === 'ios' ? KEYBOARD_BAR_ID : undefined}
        onChangeText={onSearch}
        onSubmitEditing={() => {
          inputRef.current?.blur();
        }}
        placeholder="Search players"
        ref={inputRef}
        returnKeyType="search"
        testID="player-search-field"
        trailing={
          <View pointerEvents="box-none" style={styles.clearSlot}>
            {searchClearVisible(query) ? (
              <Pressable
                accessibilityLabel="Clear search"
                accessibilityRole="button"
                hitSlop={TEXT_BUTTON_HIT_SLOP}
                onPress={() => resetQuery(true)}
                style={styles.clearHit}
                {...webKeepFocus}
              >
                <Text style={styles.clearMark}>×</Text>
              </Pressable>
            ) : null}
          </View>
        }
        value={query}
      />
      {Platform.OS === 'ios' ? (
        <InputAccessoryView nativeID={KEYBOARD_BAR_ID}>
          <View style={styles.keyboardBar}>
            <TextButton hitArea="padding" label="Done" onPress={() => inputRef.current?.blur()} />
          </View>
        </InputAccessoryView>
      ) : null}
      {isSearching ? <YardLineLoader size="section" /> : null}
      {virtualized ? (
        <FlatList
          data={visible}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          keyExtractor={(item) => item.player_id}
          renderItem={({ item }) => renderRow(item)}
          style={styles.resultsList}
        />
      ) : (
        <View testID="player-search-results">{visible.map(renderRow)}</View>
      )}
    </>
  );
}

/** Links the search field to its Done bar. Only one search field is mounted at a time. */
const KEYBOARD_BAR_ID = 'player-search-keyboard-bar';

/**
 * Web blurs an input on mousedown of another control. Cancelling that keeps the
 * caret in the field when the clear button is pressed. Native has no mouse event.
 */
const webKeepFocus =
  Platform.OS === 'web'
    ? {
        onMouseDown: (event: { preventDefault: () => void }) => {
          event.preventDefault();
        },
      }
    : {};

const styles = StyleSheet.create({
  clearHit: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    minWidth: 44,
  },
  clearMark: {
    color: theme.colors.textTertiary,
    fontSize: theme.type.button.size,
    fontWeight: theme.type.button.weight,
  },
  clearSlot: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyboardBar: {
    alignItems: 'flex-end',
    backgroundColor: theme.colors.surface,
    borderTopColor: theme.colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: theme.spacing.lg,
  },
  resultDisabled: {
    opacity: theme.opacity.disabled,
  },
  resultRow: {
    marginBottom: theme.spacing.sm,
  },
  resultsList: {
    maxHeight: 180,
  },
});
