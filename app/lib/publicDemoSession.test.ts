import { afterEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({
  signInWithPassword: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock('./supabase', () => ({ supabase: { auth } }));

const lineup = vi.hoisted(() => ({ clearRememberedWatchlist: vi.fn() }));
vi.mock('./lineupLoading', () => lineup);

import { signInToPublicDemo, signOutOfPublicDemo, takePendingAuthEntry } from './publicDemoSession';

const CREDS = { email: 'demo-web@pivot-sports.app', password: 'public-demo-password' };

afterEach(() => {
  vi.clearAllMocks();
  takePendingAuthEntry();
});

describe('signInToPublicDemo', () => {
  it('signs in with the configured credentials and reports failure without details', async () => {
    auth.signInWithPassword.mockResolvedValueOnce({ error: null });
    expect(await signInToPublicDemo(CREDS)).toEqual({ ok: true });
    expect(auth.signInWithPassword).toHaveBeenCalledWith(CREDS);

    auth.signInWithPassword.mockResolvedValueOnce({ error: { message: 'Invalid login' } });
    expect(await signInToPublicDemo(CREDS)).toEqual({ ok: false });
  });
});

describe('signOutOfPublicDemo', () => {
  it('signs out this browser only, so other visitors keep their demo sessions', async () => {
    auth.signOut.mockResolvedValueOnce({ error: null });
    expect(await signOutOfPublicDemo()).toBe(true);
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(lineup.clearRememberedWatchlist).toHaveBeenCalledTimes(1);
  });

  it('hands the root layout the auth screen to open, once', async () => {
    auth.signOut.mockImplementationOnce(async () => {
      // The root layout reads it while sign-out is still running (onAuthStateChange).
      expect(takePendingAuthEntry()).toBe('/(auth)/sign-up');
      return { error: null };
    });
    expect(await signOutOfPublicDemo('/(auth)/sign-up')).toBe(true);
    expect(takePendingAuthEntry()).toBeNull();
  });

  it('reports a failed sign-out and leaves nothing pending, so no one is sent to Welcome', async () => {
    auth.signOut.mockResolvedValueOnce({ error: { message: 'Failed to fetch' } });
    expect(await signOutOfPublicDemo('/(auth)/sign-up')).toBe(false);
    expect(takePendingAuthEntry()).toBeNull();
    expect(lineup.clearRememberedWatchlist).not.toHaveBeenCalled();
  });
});
