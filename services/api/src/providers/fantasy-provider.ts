import type { LeaguePlatform } from '@pivot/shared';
import type { RosterMappingSlot } from './roster-mapping.js';

/** Normalized lineup slot, agnostic of which platform it came from. */
export type NormalizedLineupSlot = RosterMappingSlot;

export type ExternalPlayerIdKind = 'sleeper' | 'espn' | 'yahoo';

/** User lineup plus opponent starters from the same platform response. */
export interface FetchedLineup {
  slots: NormalizedLineupSlot[];
  opponentSlots: NormalizedLineupSlot[];
  /** Fantasy team name for the paired roster. Null when there is no opponent. */
  opponentTeamName?: string | null;
}

export interface FetchLineupInput {
  externalLeagueId: string;
  seasonYear?: number;
  externalRosterId: string;
  week: number;
}

export interface FetchRosterPlayersInput {
  externalLeagueId: string;
  seasonYear?: number;
  externalRosterId: string;
}

export type FetchLeagueSnapshotInput = Pick<
  FetchLineupInput,
  'externalLeagueId' | 'week' | 'seasonYear'
>;

export interface LeagueSnapshot {
  teams: {
    externalTeamId: string;
    name: string;
    ownerExternalId: string | null;
    ownerDisplayName: string | null;
  }[];
  matchups: { matchupId: string; teamIds: [string, string] }[];
  starters: Record<string, NormalizedLineupSlot[]>;
}

/**
 * Swap-ready boundary for fantasy platforms (PLAN.md Section 2). `SleeperProvider` and
 * `ManualProvider` implement this in v1; public ESPN is gated by FEATURE_ESPN. Yahoo/NFL Fantasy providers slot in later
 * without touching callers (routes, lineup sync worker).
 */
export interface FantasyProvider {
  readonly platform: LeaguePlatform;

  /** ID namespace for both matchup slots and static roster IDs. Null for manual leagues. */
  readonly externalIdKind: ExternalPlayerIdKind | null;

  /** False for platforms with no external source to sync from (e.g. manual leagues). */
  supportsSync(): boolean;

  /** Fetches every team and its weekly starters and matchup, when available. */
  fetchLeagueSnapshot?(input: FetchLeagueSnapshotInput): Promise<LeagueSnapshot>;

  /** Fetches and normalizes a league roster's lineup for a given week (matchup-scoped). */
  fetchLineup(input: FetchLineupInput): Promise<FetchedLineup>;

  /**
   * Static roster external player IDs (no week / starter scoping). Used when
   * `display_phase` is `'off'`/`'pre'` — matchups don't exist yet.
   */
  fetchRosterPlayers(input: FetchRosterPlayersInput): Promise<string[]>;
}
