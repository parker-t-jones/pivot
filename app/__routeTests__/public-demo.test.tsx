// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import DemoLaunchScreen from '../app/demo';
import { PUBLIC_DEMO_BAR_TEXT, PublicDemoBar } from '../components/PublicDemoBar';
import { TRY_DEMO_LABEL, TryDemoButton } from '../components/TryDemoButton';
import { DEMO_LANDING_HREF, DEMO_SIGN_IN_ERROR } from '../lib/publicDemo';
import { DEMO_SIGN_OUT_ERROR, takePendingAuthEntry } from '../lib/publicDemoSession';

vi.mock('react-native', () => import('react-native-web'));

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('expo-router', () => ({
  useRouter: () => router,
  // Stands in for a navigation: the test reads where it would have gone.
  Redirect: ({ href }: { href: string }) => createElement('span', { 'data-redirect': href }),
}));

const session = vi.hoisted(() => ({
  value: { isLoading: false, session: null as { user: { email?: string } } | null },
}));
vi.mock('../contexts/SessionContext', () => ({
  useSession: () => ({ ...session.value, user: session.value.session?.user ?? null }),
}));

const auth = vi.hoisted(() => ({ signInWithPassword: vi.fn(), signOut: vi.fn() }));
vi.mock('../lib/supabase', () => ({ supabase: { auth } }));

const dialogs = vi.hoisted(() => ({ alertAsync: vi.fn(async () => undefined) }));
vi.mock('../lib/confirm', () => dialogs);

const DEMO_EMAIL = 'demo-web@pivot-sports.app';
const DEMO_PASSWORD = 'public-demo-password';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubEnv('EXPO_PUBLIC_DEMO_EMAIL', DEMO_EMAIL);
  vi.stubEnv('EXPO_PUBLIC_DEMO_PASSWORD', DEMO_PASSWORD);
  session.value = { isLoading: false, session: null };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  takePendingAuthEntry();
});

async function render(element: ReactElement) {
  await act(async () => {
    root.render(element);
  });
}

function redirectTarget(): string | null {
  return container.querySelector('[data-redirect]')?.getAttribute('data-redirect') ?? null;
}

async function press(label: string) {
  const button = Array.from(container.querySelectorAll('[role="button"]')).find((el) =>
    el.textContent?.startsWith(label),
  );
  expect(button).toBeDefined();
  await act(async () => {
    button?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

describe('/demo launch', () => {
  it('signs a signed-out visitor into the demo account once, with no form', async () => {
    auth.signInWithPassword.mockResolvedValue({ error: null });
    await render(<DemoLaunchScreen />);
    await render(<DemoLaunchScreen />);

    expect(auth.signInWithPassword).toHaveBeenCalledTimes(1);
    expect(auth.signInWithPassword).toHaveBeenCalledWith({
      email: DEMO_EMAIL,
      password: DEMO_PASSWORD,
    });
    expect(container.textContent).toContain('Opening the demo');
    expect(container.querySelector('input')).toBeNull();
  });

  it('opens the game day once the demo session exists', async () => {
    session.value = { isLoading: false, session: { user: { email: DEMO_EMAIL } } };
    await render(<DemoLaunchScreen />);
    expect(redirectTarget()).toBe(DEMO_LANDING_HREF);
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it('leaves a real signed-in account alone', async () => {
    session.value = { isLoading: false, session: { user: { email: 'parker@example.com' } } };
    await render(<DemoLaunchScreen />);
    expect(redirectTarget()).toBe('/(app)');
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it('shows a retry, without the credentials, when sign-in fails', async () => {
    auth.signInWithPassword.mockResolvedValueOnce({ error: { message: 'Invalid login' } });
    await render(<DemoLaunchScreen />);
    expect(container.textContent).toContain(DEMO_SIGN_IN_ERROR);
    expect(container.textContent).not.toContain(DEMO_PASSWORD);

    auth.signInWithPassword.mockResolvedValueOnce({ error: null });
    await press('Try again');
    expect(auth.signInWithPassword).toHaveBeenCalledTimes(2);
  });

  it('goes to the normal entry point and never signs in when the variables are missing', async () => {
    vi.stubEnv('EXPO_PUBLIC_DEMO_PASSWORD', '');
    await render(<DemoLaunchScreen />);
    expect(redirectTarget()).toBe('/');
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
  });
});

describe('Try the demo button', () => {
  it('opens /demo when the demo is configured', async () => {
    await render(<TryDemoButton />);
    await press(TRY_DEMO_LABEL);
    expect(router.push).toHaveBeenCalledWith('/demo');
  });

  it('renders nothing when the demo is not configured', async () => {
    vi.stubEnv('EXPO_PUBLIC_DEMO_EMAIL', '');
    await render(<TryDemoButton />);
    expect(container.textContent).toBe('');
  });
});

describe('demo bar', () => {
  it('says it is a demo and exits with a local sign-out only', async () => {
    auth.signOut.mockResolvedValue({ error: null });
    await render(<PublicDemoBar />);
    expect(container.textContent).toContain(PUBLIC_DEMO_BAR_TEXT);

    await press('Exit demo');
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('sends Sign up to the sign-up screen after the sign-out', async () => {
    let next: string | null = null;
    auth.signOut.mockImplementationOnce(async () => {
      next = takePendingAuthEntry();
      return { error: null };
    });
    await render(<PublicDemoBar />);
    await press('Sign up');
    expect(next).toBe('/(auth)/sign-up');
  });

  it('tells the visitor when the sign-out fails instead of pretending', async () => {
    auth.signOut.mockResolvedValueOnce({ error: { message: 'Failed to fetch' } });
    await render(<PublicDemoBar />);
    await press('Exit demo');
    expect(dialogs.alertAsync).toHaveBeenCalledWith('Still in the demo', DEMO_SIGN_OUT_ERROR);
  });
});
