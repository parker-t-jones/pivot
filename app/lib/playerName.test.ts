import { describe, expect, it } from 'vitest';

import { playerDisplayName } from './playerName';

const bills = { abbreviation: 'BUF', name: 'Buffalo Bills' };

describe('playerDisplayName', () => {
  it('names a team defense by its team nickname', () => {
    expect(
      playerDisplayName({ first_name: '', last_name: 'Defense', position: 'DEF', team: bills }),
    ).toBe('Bills D/ST');
  });

  it('accepts the other defense spellings', () => {
    for (const position of ['DST', 'D/ST', 'def']) {
      expect(
        playerDisplayName({ first_name: '', last_name: 'Defense', position, team: bills }),
      ).toBe('Bills D/ST');
    }
  });

  it('falls back to the stored team name for an unknown abbreviation', () => {
    expect(
      playerDisplayName({
        first_name: '',
        last_name: 'Defense',
        position: 'DEF',
        team: { abbreviation: 'XXX', name: 'Expansion' },
      }),
    ).toBe('Expansion D/ST');
  });

  it('never renders a leading space when a defense has no team', () => {
    expect(
      playerDisplayName({ first_name: '', last_name: 'Defense', position: 'DEF', team: null }),
    ).toBe('D/ST');
  });

  it('leaves regular players as first and last name', () => {
    expect(
      playerDisplayName({ first_name: 'Josh', last_name: 'Allen', position: 'QB', team: bills }),
    ).toBe('Josh Allen');
  });
});
