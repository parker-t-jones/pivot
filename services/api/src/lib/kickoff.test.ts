import { describe, expect, it } from 'vitest';
import { gameHasKickedOff } from './kickoff.js';

const SUNDAY_MORNING = new Date('2026-12-27T14:00:00Z');
const PLACEHOLDER = '2026-12-27T05:00:00Z';

describe('gameHasKickedOff', () => {
  it('ignores the clock while the kickoff time is not set', () => {
    const game = { status: 'scheduled', scheduled_start: PLACEHOLDER };
    expect(gameHasKickedOff({ ...game, kickoff_confirmed: false }, SUNDAY_MORNING)).toBe(false);
    expect(gameHasKickedOff({ ...game, kickoff_confirmed: true }, SUNDAY_MORNING)).toBe(true);
    expect(gameHasKickedOff(game, SUNDAY_MORNING)).toBe(true);
  });

  it('still counts a live or final game as started', () => {
    for (const status of ['in_progress', 'final']) {
      expect(
        gameHasKickedOff(
          { status, scheduled_start: PLACEHOLDER, kickoff_confirmed: false },
          new Date('2026-12-26T00:00:00Z'),
        ),
      ).toBe(true);
    }
  });
});
