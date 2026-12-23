import { groupWindow, type WindowLabel } from '@pivot/shared/broadcast';

export const TIME_TBD_WINDOW = 'TIME TBD';

/** A broadcast window, or the group for games whose kickoff time is not set yet. */
export type GameWindowLabel = WindowLabel | typeof TIME_TBD_WINDOW;

export function gameWindow(kickoff: Date, kickoffSet: boolean): GameWindowLabel {
  return kickoffSet ? groupWindow(kickoff) : TIME_TBD_WINDOW;
}

/** Puts TIME TBD after every real window. Real windows compare equal, for a kickoff tiebreak. */
export function compareWindows(a: GameWindowLabel, b: GameWindowLabel): number {
  return Number(a === TIME_TBD_WINDOW) - Number(b === TIME_TBD_WINDOW);
}
