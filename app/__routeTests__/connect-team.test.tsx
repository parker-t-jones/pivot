// @vitest-environment happy-dom
import { ApiRequestError } from '../lib/apiClient';
import { fetchEspnTeams, connectEspnLeague } from '../lib/leagues';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import ConnectTeamScreen from '../app/(app)/connect-team';

vi.mock('react-native', () => import('react-native-web'));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const router = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  back: vi.fn(),
  canGoBack: vi.fn(() => false),
}));
const searchParams = vi.hoisted(() => ({ value: {} as Record<string, string> }));
vi.mock('expo-router', () => ({
  useRouter: () => router,
  useLocalSearchParams: () => searchParams.value,
}));

const leaguesGate = vi.hoisted(() => ({
  deferConnect: vi.fn(),
  refreshLeagues: vi.fn(async () => []),
}));
vi.mock('../contexts/LeaguesGateContext', () => ({
  useLeaguesGate: () => leaguesGate,
}));
vi.mock('../contexts/UpgradeSheetContext', () => ({
  useUpgradeSheet: () => ({ openUpgrade: vi.fn() }),
}));
vi.mock('../lib/apiClient', () => ({
  ApiRequestError: class ApiRequestError extends Error {
    constructor(
      readonly status: number,
      readonly code: string,
      message: string,
    ) {
      super(message);
    }
  },
}));
vi.mock('../lib/leagues', () => ({
  fetchEspnTeams: vi.fn(),
  connectEspnLeague: vi.fn(),
  connectManualLeague: vi.fn(),
  connectSleeperLeague: vi.fn(),
  fetchLineup: vi.fn(),
  fetchSleeperLeagues: vi.fn(),
  putManualLineup: vi.fn(),
}));
vi.mock('../lib/navigateAfterConnect', () => ({
  navigateAfterConnect: vi.fn(),
}));
vi.mock('../lib/upgradePrompt', () => ({
  promptUpgradeForCapError: vi.fn(() => false),
}));

const me = vi.hoisted(() => ({
  fetchMe: vi.fn(),
  patchPreferences: vi.fn(async (patch: unknown) => patch),
}));
vi.mock('../lib/me', () => ({
  fetchMe: me.fetchMe,
  patchPreferences: me.patchPreferences,
  FREE_MAX_MANUAL_LINEUP_SLOTS: 9,
}));

function baseMe(following: string[] = []) {
  return {
    user_id: 'u1',
    email: 'a@b.com',
    subscription_tier: 'free' as const,
    preferences: {
      notificationMode: 'all' as const,
      quietHours: { enabled: false, startHour: 22, endHour: 8, timezone: 'America/New_York' },
      autoSwitch: false,
      watchOpponent: false,
      watchedLeagueIds: [],
      following,
    },
    app_presence: [],
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  searchParams.value = {};
  router.push.mockClear();
  router.replace.mockClear();
  leaguesGate.deferConnect.mockClear();
  leaguesGate.refreshLeagues.mockClear();
  me.fetchMe.mockReset().mockResolvedValue(baseMe());
  me.patchPreferences.mockClear();
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

async function render(params: Record<string, string>) {
  searchParams.value = params;
  await act(async () => {
    root.render(<ConnectTeamScreen />);
  });
}

describe('ConnectTeamScreen — "What are you following?" (#31 step 3)', () => {
  it('asks first during onboarding when following is unanswered, then orders Add your first picks', async () => {
    me.fetchMe.mockResolvedValue(baseMe([]));
    await render({ onboarding: '1' });

    expect(container.textContent).toContain('What are you following?');
    expect(container.textContent).not.toContain('Add your first picks');

    const betsChip = Array.from(container.querySelectorAll('div')).find(
      (el) => el.textContent === 'Bets & props',
    );
    expect(betsChip).toBeDefined();
    await act(async () => {
      betsChip?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    const continueButton = Array.from(container.querySelectorAll('div')).find(
      (el) => el.textContent === 'Continue',
    );
    expect(continueButton).toBeDefined();
    await act(async () => {
      continueButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(me.patchPreferences).toHaveBeenCalledWith({ following: ['bets'] });
    expect(container.textContent).toContain('Add your first picks');
    // "bets" was chosen, so "Add a pick" is ordered ahead of Connect Sleeper / Add manually.
    const text = container.textContent ?? '';
    const pickIndex = text.indexOf('Add a pick');
    const sleeperIndex = text.indexOf('Connect Sleeper');
    const manualIndex = text.indexOf('Add manually');
    expect(pickIndex).toBeGreaterThan(-1);
    expect(pickIndex).toBeLessThan(sleeperIndex);
    expect(sleeperIndex).toBeLessThan(manualIndex);
  });

  it('skips the question when following was already answered', async () => {
    me.fetchMe.mockResolvedValue(baseMe(['fantasy']));
    await render({ onboarding: '1' });

    expect(container.textContent).not.toContain('What are you following?');
    expect(container.textContent).toContain('Add your first picks');
  });

  it('skips the question outside onboarding (Settings / Home State 5)', async () => {
    await render({});

    expect(container.textContent).not.toContain('Connect ESPN');
    expect(container.textContent).not.toContain('What are you following?');
    expect(container.textContent).toContain('Add your first picks');
  });

  it('defaults to the plan order (Connect Sleeper, Add manually, Add a pick) with no selection', async () => {
    await render({});

    const text = container.textContent ?? '';
    const sleeperIndex = text.indexOf('Connect Sleeper');
    const manualIndex = text.indexOf('Add manually');
    const pickIndex = text.indexOf('Add a pick');
    expect(sleeperIndex).toBeLessThan(manualIndex);
    expect(manualIndex).toBeLessThan(pickIndex);
  });
});

async function click(label: string) {
  const button = Array.from(container.querySelectorAll('div'))
    .reverse()
    .find((el) => el.textContent === label);
  if (!button) throw Error('Missing ' + label + ' in ' + container.textContent);
  await act(async () => {
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}
async function findTeams(value: string) {
  me.fetchMe.mockResolvedValue({ ...baseMe(), features: { bets: false, espn: true } });
  await render({});
  await click('Connect ESPN');
  const input = container.querySelector('input');
  if (!input) throw Error('Missing input');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('Find teams');
}
it('extracts the league ID and connects the team selected by name and owner', async () => {
  vi.mocked(fetchEspnTeams).mockResolvedValueOnce({
    league: { name: 'Friends', season: 2026 },
    teams: [{ team_id: '4', name: 'Fourth Down', owner_display_name: 'Sam' }],
  });
  await findTeams('https://fantasy.espn.com/football/league?leagueId=123&teamId=6');
  expect(fetchEspnTeams).toHaveBeenCalledWith('123');
  expect(container.textContent).toContain('Sam');
  await click('Fourth Down');
  expect(connectEspnLeague).toHaveBeenCalledWith('123', '4');
  expect(leaguesGate.refreshLeagues).toHaveBeenCalled();
});
it('explains private leagues and switches to manual entry', async () => {
  vi.mocked(fetchEspnTeams).mockRejectedValueOnce(
    new ApiRequestError(403, 'espn_league_private', 'Private'),
  );
  await findTeams('123');
  expect(container.textContent).toContain('This ESPN league is private');
  await click('Enter lineup manually');
  expect(container.textContent).toContain('Add your team manually');
});
