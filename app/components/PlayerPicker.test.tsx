// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PlayerPicker } from './PlayerPicker';

vi.mock('react-native', () => import('react-native-web'));
vi.mock('../lib/fonts', () => ({
  fonts: {
    monoBold: 'system',
    monoMedium: 'system',
    monoSemiBold: 'system',
    sansBold: 'system',
    sansSemiBold: 'system',
    teamNickname: 'system',
  },
}));
vi.mock('../lib/players', () => ({
  searchPlayers: vi.fn(async () => []),
}));

describe('player picker roster names', () => {
  let root: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it('shows a team defense with its team instead of a bare "Defense"', () => {
    act(() => {
      root.render(
        <PlayerPicker
          errorMessage={null}
          isSaving={false}
          onAdd={() => undefined}
          onRemove={() => undefined}
          onSave={() => undefined}
          roster={[
            {
              player_id: 'p1',
              first_name: 'Josh',
              last_name: 'Allen',
              position: 'QB',
              team: { teamId: 't1', abbreviation: 'BUF', name: 'Buffalo Bills' },
            },
            {
              player_id: 'p2',
              first_name: '',
              last_name: 'Defense',
              position: 'DEF',
              team: { teamId: 't2', abbreviation: 'PHI', name: 'Philadelphia Eagles' },
            },
          ]}
        />,
      );
    });
    const text = host.textContent ?? '';
    expect(text).toContain('Josh Allen (QB)');
    expect(text).toContain('Eagles D/ST (DEF)');
    expect(text).not.toContain(' Defense (DEF)');
  });
});
