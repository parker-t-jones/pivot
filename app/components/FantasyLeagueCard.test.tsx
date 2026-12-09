// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  fantasyLeagueCardModel,
  resetLeagueExpansionForTests,
  useLeagueExpansion,
  type FantasyLeagueCardModel,
} from '../lib/fantasyLeagueCard';
import { FantasyLeagueCard } from './FantasyLeagueCard';

const { alertAsync } = vi.hoisted(() => ({ alertAsync: vi.fn() }));
vi.mock('../lib/confirm', () => ({ alertAsync }));
vi.mock('react-native', () => import('react-native-web'));

const MODEL: FantasyLeagueCardModel = {
  leagueId: 'l1',
  eyebrow: 'FANTASY · SLEEPER',
  name: 'Dynasty Bros',
  summary: '9 starters · 2 live now',
};

/** The card wired to the real session memory, the way the Watchlist uses it. */
function Harness({
  onSeeFullLineup,
  children,
  model = MODEL,
}: {
  onSeeFullLineup: () => void;
  children: ReactNode;
  model?: FantasyLeagueCardModel;
}) {
  const expansion = useLeagueExpansion();
  return createElement(FantasyLeagueCard, {
    expanded: expansion.isExpanded(MODEL.leagueId),
    model,
    onSeeFullLineup,
    onToggle: () => expansion.toggle(MODEL.leagueId),
    children,
  });
}

function click(node: Element | null | undefined): void {
  if (!node) throw new Error('missing node');
  act(() => {
    node.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

describe('FantasyLeagueCard', () => {
  let root: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    resetLeagueExpansionForTests();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  function render(onSeeFullLineup = vi.fn(), model = MODEL): void {
    act(() => {
      root.render(
        createElement(Harness, {
          onSeeFullLineup,
          model,
          children: createElement('span', { 'data-testid': 'lineup-row' }, 'Amon-Ra St. Brown'),
        }),
      );
    });
  }

  it('starts collapsed: eyebrow, name, and summary, with no lineup rows', () => {
    render();
    expect(host.textContent).toContain('FANTASY · SLEEPER');
    expect(host.textContent).toContain('Dynasty Bros');
    expect(host.querySelector('[data-testid="fantasy-league-card-summary"]')?.textContent).toBe(
      '9 starters · 2 live now',
    );
    expect(host.querySelector('[data-testid="lineup-row"]')).toBeNull();
    expect(host.textContent).not.toContain('See full lineup');
  });

  it.each([
    ['ok', 'This lineup was updated 3 min ago.'],
    ['error', "We couldn't refresh this lineup."],
    ['needs_reauth', 'This lineup was updated 3 min ago.'],
  ] as const)('renders sync status for %s while collapsed', (syncState, label) => {
    const model = fantasyLeagueCardModel({
      league: {
        league_id: MODEL.leagueId,
        name: MODEL.name,
        platform: 'sleeper',
        sync_state: syncState,
        last_synced_at: '2026-12-08T12:00:00Z',
      },
      now: Date.parse('2026-12-08T12:03:00Z'),
      slots: [],
      liveTeams: new Set(),
    });
    render(vi.fn(), model);

    expect(host.textContent).toContain(label);
    const reconnect = host.querySelector('[aria-label="Reconnect"]');
    if (syncState === 'needs_reauth') {
      expect(host.textContent).toContain('Your league connection expired.');
      click(reconnect);
      expect(alertAsync).toHaveBeenCalledWith(
        'Reconnect',
        'Reconnecting a league is not available yet.',
      );
      expect(host.querySelector('[data-testid="lineup-row"]')).toBeNull();
    } else {
      expect(reconnect).toBeNull();
    }
  });

  it('expands in place on tap, and collapses again', () => {
    render();
    const toggle = host.querySelector('[data-testid="fantasy-league-card-toggle"]');
    click(toggle);
    expect(host.querySelector('[data-testid="lineup-row"]')).not.toBeNull();
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    click(toggle);
    expect(host.querySelector('[data-testid="lineup-row"]')).toBeNull();
  });

  it('remembers the expanded league across a remount (tab switch)', () => {
    render();
    click(host.querySelector('[data-testid="fantasy-league-card-toggle"]'));
    act(() => root.unmount());
    root = createRoot(host);
    render();
    expect(host.querySelector('[data-testid="lineup-row"]')).not.toBeNull();
  });

  it('"See full lineup" hands off to the Fantasy tab', () => {
    const onSeeFullLineup = vi.fn();
    render(onSeeFullLineup);
    click(host.querySelector('[data-testid="fantasy-league-card-toggle"]'));
    const link = Array.from(host.querySelectorAll('[role="button"]')).find(
      (node) => node.textContent === 'See full lineup',
    );
    click(link);
    expect(onSeeFullLineup).toHaveBeenCalledTimes(1);
  });
});
