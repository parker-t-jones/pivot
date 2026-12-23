/** Shown in place of a clock time while the league has not set one. */
export const KICKOFF_TBD = 'TBD';

/**
 * False only when the API says the kickoff time is not set, in which case `scheduled_start` is a
 * placeholder at midnight Eastern. Payloads without the field have a real time.
 */
export function kickoffIsSet(game: { kickoff_confirmed?: boolean | undefined }): boolean {
  return game.kickoff_confirmed !== false;
}
