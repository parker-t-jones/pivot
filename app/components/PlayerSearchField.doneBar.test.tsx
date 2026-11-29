// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PlayerSearchField } from './PlayerSearchField';

// react-native-web has no InputAccessoryView, so stand in a plain View and report iOS. The DOM
// still shows whether the Done bar renders and whether tapping it releases the field.
vi.mock('react-native', async () => {
  const web = await import('react-native-web');
  return {
    ...web,
    InputAccessoryView: web.View,
    Platform: {
      ...web.Platform,
      OS: 'ios',
      select: (options: Record<string, unknown>) => options.ios ?? options.default,
    },
  };
});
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

function doneButton(host: HTMLElement): HTMLElement | null {
  return host.querySelector('[aria-label="Done"]');
}

describe('player search field Done bar on iOS', () => {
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

  it('closes the keyboard from the Done bar, which needs no empty space on screen', () => {
    act(() => {
      root.render(<PlayerSearchField onSelect={() => undefined} />);
    });
    const field = host.querySelector('input');
    const done = doneButton(host);
    if (!field || !done) throw new Error('search field or Done bar did not render');

    act(() => field.focus());
    expect(document.activeElement).toBe(field);

    act(() => done.click());
    expect(document.activeElement).not.toBe(field);
  });
});
