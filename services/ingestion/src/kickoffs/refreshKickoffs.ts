import type { EspnClient, EspnScoreboardWeek } from '../espn/espnClient.js';
import type { EspnScoreboard } from '../espn/espnTypes.js';
import { espnGameExternalId } from '../airings/ingestAirings.js';

export interface Kickoff {
  /** ISO instant. A placeholder (midnight Eastern) while `confirmed` is false. */
  scheduledStart: string;
  /** False while ESPN has no time for the game (`timeValid: false`). */
  confirmed: boolean;
}

export interface StoredKickoff extends Kickoff {
  gameId: string;
}

/** The `games` reads and writes a kickoff refresh needs. Every method covers unplayed games only. */
export interface KickoffStore {
  /** Distinct weeks with a game still to be played soon. */
  upcomingWeeks(now: Date): Promise<EspnScoreboardWeek[]>;
  /** Unplayed games keyed by `sportradar_id`. A live or final game is left out. */
  scheduledByExternalId(externalIds: readonly string[]): Promise<Map<string, StoredKickoff>>;
  /** Must not touch a game that has gone live since it was read. */
  setKickoff(gameId: string, kickoff: Kickoff): Promise<void>;
}

export interface RefreshKickoffsDeps {
  scoreboard: Pick<EspnClient, 'getScoreboard'>;
  store: KickoffStore;
  now?: () => Date;
  log?: (line: string) => void;
}

export interface RefreshKickoffsResult {
  weeks: number;
  failedWeeks: number;
  updated: number;
}

type ScoreboardEvent = NonNullable<EspnScoreboard['events']>[number];

/** Null when the event has no readable date or does not say whether its time is set. */
export function kickoffFromEvent(event: ScoreboardEvent): Kickoff | null {
  const timeValid = event.competitions?.[0]?.timeValid;
  if (timeValid === undefined || event.date === undefined) return null;
  const at = Date.parse(event.date);
  if (Number.isNaN(at)) return null;
  return { scheduledStart: new Date(at).toISOString(), confirmed: timeValid };
}

function sameKickoff(a: Kickoff, b: Kickoff): boolean {
  return (
    a.confirmed === b.confirmed && Date.parse(a.scheduledStart) === Date.parse(b.scheduledStart)
  );
}

/**
 * Brings unplayed games' kickoffs in line with ESPN, for every week with games coming up: the
 * league sets and flexes late-season times weeks after the schedule was seeded. A week whose
 * scoreboard fails is logged and skipped, so the others still refresh. Never creates games.
 */
export async function refreshKickoffs(deps: RefreshKickoffsDeps): Promise<RefreshKickoffsResult> {
  const log = deps.log ?? console.log;
  const now = deps.now ?? (() => new Date());
  const weeks = await deps.store.upcomingWeeks(now());
  let failedWeeks = 0;
  let updated = 0;

  for (const week of weeks) {
    const board = await deps.scoreboard.getScoreboard(week);
    if (!board.ok) {
      failedWeeks += 1;
      log(`${week.seasonType} week ${week.week} scoreboard failed: ${board.reason}`);
      continue;
    }
    const events = board.data.events ?? [];
    const stored = await deps.store.scheduledByExternalId(
      events.map((event) => espnGameExternalId(event.id)),
    );
    for (const event of events) {
      const current = stored.get(espnGameExternalId(event.id));
      const kickoff = kickoffFromEvent(event);
      if (current === undefined || kickoff === null || sameKickoff(current, kickoff)) continue;
      await deps.store.setKickoff(current.gameId, kickoff);
      updated += 1;
      log(`${event.shortName ?? event.id} moved from ${describe(current)} to ${describe(kickoff)}`);
    }
  }

  return { weeks: weeks.length, failedWeeks, updated };
}

function describe(kickoff: Kickoff): string {
  return kickoff.confirmed ? kickoff.scheduledStart : `${kickoff.scheduledStart} (time TBD)`;
}
