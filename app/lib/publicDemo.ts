/**
 * Public web demo (portfolio link → app.pivot-sports.app/demo). Pure decisions only, so they test
 * without React Native. The session side effects live in `publicDemoSession.ts`.
 *
 * The demo account's email and password come from `EXPO_PUBLIC_DEMO_EMAIL` and
 * `EXPO_PUBLIC_DEMO_PASSWORD`, which Expo inlines into the web bundle. That is acceptable only
 * because the account is `is_demo` + `is_public_demo`: the API refuses its writes and a database
 * trigger refuses changes to its login. With either variable missing, or on native, the feature
 * is off and nothing about it renders.
 */

export interface PublicDemoCredentials {
  email: string;
  password: string;
}

/** Where a demo visitor lands: the scripted game day. Its Exit goes to Home's fixture live game. */
export const DEMO_LANDING_HREF = '/(app)/demo-game-day' as const;

/**
 * Web only. Expo inlines `process.env.EXPO_PUBLIC_*` only when written out literally, so the
 * defaults below must stay as plain member expressions.
 */
export function publicDemoCredentials(
  platform: string,
  env: { email: string | undefined; password: string | undefined } = {
    email: process.env.EXPO_PUBLIC_DEMO_EMAIL,
    password: process.env.EXPO_PUBLIC_DEMO_PASSWORD,
  },
): PublicDemoCredentials | null {
  if (platform !== 'web') return null;
  const email = env.email?.trim().toLowerCase() ?? '';
  const password = env.password ?? '';
  if (email.length === 0 || password.length === 0) return null;
  return { email, password };
}

/** True when the signed-in email is the public demo account. Case and spacing do not matter. */
export function isPublicDemoEmail(
  email: string | null | undefined,
  credentials: PublicDemoCredentials | null,
): boolean {
  if (!credentials || !email) return false;
  return email.trim().toLowerCase() === credentials.email;
}

/** `?demo=1` or `?demo=true`. Anything else, including a missing value, is not a demo launch. */
export function isDemoLaunchParam(value: string | string[] | undefined): boolean {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw === undefined) return false;
  const normalized = raw.trim().toLowerCase();
  return normalized === '1' || normalized === 'true';
}

export type DemoLaunchDecision =
  | 'wait'
  /** Feature off: go to the normal entry point. */
  | 'disabled'
  /** A real account is signed in on this browser. Never sign it out for a demo link. */
  | 'keep_real_session'
  /** Already in the demo. */
  | 'open_demo'
  | 'sign_in';

export function resolveDemoLaunch(input: {
  isLoading: boolean;
  credentials: PublicDemoCredentials | null;
  sessionEmail: string | null | undefined;
  hasSession: boolean;
}): DemoLaunchDecision {
  if (!input.credentials) return 'disabled';
  if (input.isLoading) return 'wait';
  if (!input.hasSession) return 'sign_in';
  if (isPublicDemoEmail(input.sessionEmail, input.credentials)) return 'open_demo';
  return 'keep_real_session';
}

/** Copy for a failed demo sign-in. Never echoes the credentials. */
export const DEMO_SIGN_IN_ERROR = 'The demo could not start. Check your connection and try again.';
