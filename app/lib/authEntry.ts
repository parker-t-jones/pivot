/** Auth screens the root layout may open after a sign-out, in place of Welcome. */
export type AuthEntryHref = '/(auth)/welcome' | '/(auth)/sign-up' | '/(auth)/sign-in';

let pendingAuthEntry: AuthEntryHref | null = null;

/**
 * Set just before a sign-out, read once by the root layout when it sends the visitor to the auth
 * group. Lets "Sign up" in the demo bar land on Sign up instead of Welcome without racing the
 * root redirect. Kept apart from the Supabase client so the root layout does not import it.
 */
export function setPendingAuthEntry(next: AuthEntryHref | null): void {
  pendingAuthEntry = next;
}

export function takePendingAuthEntry(): AuthEntryHref | null {
  const next = pendingAuthEntry;
  pendingAuthEntry = null;
  return next;
}
