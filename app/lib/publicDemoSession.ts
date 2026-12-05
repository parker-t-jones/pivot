import { clearRememberedWatchlist } from './lineupLoading';
import type { PublicDemoCredentials } from './publicDemo';
import { supabase } from './supabase';

/** Auth screens the root layout may open after a demo sign-out, in place of Welcome. */
export type AuthEntryHref = '/(auth)/welcome' | '/(auth)/sign-up' | '/(auth)/sign-in';

let pendingAuthEntry: AuthEntryHref | null = null;

/**
 * Read once by the root layout when a sign-out sends it to the auth group. Lets "Sign up" in the
 * demo bar land on Sign up instead of Welcome without racing the root redirect.
 */
export function takePendingAuthEntry(): AuthEntryHref | null {
  const next = pendingAuthEntry;
  pendingAuthEntry = null;
  return next;
}

export async function signInToPublicDemo(
  credentials: PublicDemoCredentials,
): Promise<{ ok: true } | { ok: false }> {
  const { error } = await supabase.auth.signInWithPassword({
    email: credentials.email,
    password: credentials.password,
  });
  return error ? { ok: false } : { ok: true };
}

/**
 * Ends this browser's demo session only.
 *
 * - `scope: 'local'`: the default global sign-out would revoke every other visitor's session,
 *   because they all share this account.
 * - No push cleanup: the API never let the demo register a token or browser subscription, and
 *   `revokeDesktopAlerts` would unsubscribe a real user's alerts that this browser still holds.
 *
 * On success supabase-js has revoked this session's refresh token and removed it from browser
 * storage, so nothing stale is left. It keeps the session when the revoke call fails for any
 * reason other than an already-dead token (offline, say), so this reports failure and the caller
 * tells the visitor to try again instead of pretending they are signed out.
 */
export async function signOutOfPublicDemo(
  next: AuthEntryHref = '/(auth)/welcome',
): Promise<boolean> {
  pendingAuthEntry = next;
  const { error } = await supabase.auth.signOut({ scope: 'local' });
  if (error) {
    pendingAuthEntry = null;
    return false;
  }
  clearRememberedWatchlist();
  return true;
}

export const DEMO_SIGN_OUT_ERROR = 'Could not leave the demo. Check your connection and try again.';
