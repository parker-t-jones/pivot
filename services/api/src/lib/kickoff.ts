/**
 * A game has kicked off once the runner marks it live or final, or once its scheduled
 * start has passed. The clock check covers a runner that has not flipped the status yet. It is
 * skipped while the kickoff time is not set: `scheduled_start` is then a midnight placeholder.
 */
export function gameHasKickedOff(
  game: { status: string; scheduled_start: string; kickoff_confirmed?: boolean },
  now: Date,
): boolean {
  if (game.status === 'in_progress' || game.status === 'final') return true;
  if (game.kickoff_confirmed === false) return false;
  const start = Date.parse(game.scheduled_start);
  return Number.isFinite(start) && start <= now.getTime();
}
