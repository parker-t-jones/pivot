// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { InlineLineupPanel, LineupRowActions } from './InlineLineupEdit';
import type { LineupSlot } from '../lib/leagues';
import type { EditLock } from '../lib/manualLineupEdit';
import type { InlineLineupEdit } from '../lib/useInlineLineupEdit';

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

const ALLEN: LineupSlot = {
  slot_id: 'slot-allen',
  slot_type: 'starter',
  position_in_lineup: 'QB',
  is_star: false,
  player: {
    player_id: 'allen',
    first_name: 'Josh',
    last_name: 'Allen',
    position: 'QB',
    team: { teamId: 't-BUF', abbreviation: 'BUF', name: 'Buffalo Bills' },
  },
};

function fakeEdit(lock: EditLock, overrides: Partial<InlineLineupEdit> = {}): InlineLineupEdit {
  return {
    mode: null,
    saving: false,
    error: null,
    undo: null,
    lockFor: () => lock,
    lockForTeam: () => lock,
    remove: vi.fn(),
    startSwap: vi.fn(),
    startAdd: vi.fn(),
    cancel: vi.fn(),
    pick: vi.fn(),
    undoLast: vi.fn(),
    ...overrides,
  };
}

function press(host: HTMLElement, label: string) {
  const target = [...host.querySelectorAll('[role="button"]')].find(
    (node) => node.textContent === label,
  );
  if (!target) throw new Error(`No "${label}" button`);
  act(() => {
    (target as HTMLElement).click();
  });
}

describe('inline lineup edit controls', () => {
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

  it('offers Swap and Remove before kickoff', () => {
    const edit = fakeEdit('open');
    act(() => root.render(<LineupRowActions edit={edit} slot={ALLEN} />));
    press(host, 'Remove');
    expect(edit.remove).toHaveBeenCalledWith(ALLEN);
    press(host, 'Swap');
    expect(edit.startSwap).toHaveBeenCalledWith(ALLEN);
  });

  it('shows why a started or finished row is locked, with no Remove', () => {
    act(() => root.render(<LineupRowActions edit={fakeEdit('started')} slot={ALLEN} />));
    expect(host.textContent).toContain('Locked · in game');
    expect(host.textContent).not.toContain('Remove');
    act(() => root.render(<LineupRowActions edit={fakeEdit('final')} slot={ALLEN} />));
    expect(host.textContent).toContain('Locked · final');
  });

  it('shows Undo after a change and the swap search while swapping', () => {
    const edit = fakeEdit('open', { undo: { message: 'Removed Josh Allen.' } });
    act(() => root.render(<InlineLineupPanel edit={edit} rosterIds={new Set()} />));
    expect(host.textContent).toContain('Removed Josh Allen.');
    press(host, 'Undo');
    expect(edit.undoLast).toHaveBeenCalled();

    const swapping = fakeEdit('open', { mode: { kind: 'swap', slot: ALLEN } });
    act(() => root.render(<InlineLineupPanel edit={swapping} rosterIds={new Set()} />));
    expect(host.textContent).toContain('Swap out Josh Allen (QB)');
    expect(host.querySelector('input')).not.toBeNull();
  });
});
