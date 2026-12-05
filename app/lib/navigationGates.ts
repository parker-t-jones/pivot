/**
 * Pure navigation-gate decisions for Sprint 10 Phase 4 (PLAN.md Section 10 onboarding order).
 * Unit-tested without React Navigation — layouts call these, then `router.replace` / LoadingState.
 */

export type LeaguesLoadStatus = 'checking' | 'ready' | 'error';

/**
 * Status to publish while `GET /leagues` is in flight.
 *
 * `checking` makes `resolveAppGate` wait, and `(app)/_layout` then swaps the
 * navigator for a full-screen loader. When the fetch finishes the stack mounts
 * again on its default route, Home. A list that is already `ready` with leagues
 * stays `ready` so a pull-to-refresh cannot do that. First load, and a ready
 * list that is empty, still report `checking`.
 */
export function leaguesStatusWhileRefreshing(
  status: LeaguesLoadStatus,
  leagueCount: number,
): LeaguesLoadStatus {
  if (status === 'ready' && leagueCount > 0) return 'ready';
  return 'checking';
}

/**
 * Status after a failed refresh. Pass the status and count from before the
 * request. A list that was already on screen stays `ready`. A failure before
 * any list is loaded is `error`.
 */
export function leaguesStatusAfterRefreshError(
  status: LeaguesLoadStatus,
  leagueCount: number,
): LeaguesLoadStatus {
  if (leaguesStatusWhileRefreshing(status, leagueCount) === 'ready') return 'ready';
  return 'error';
}

/** OS push status from PushPermissionContext, plus its `'checking'` load state. */
export type PushGateStatus = 'checking' | 'undetermined' | 'denied' | 'granted';

/** Screens where the zero-leagues gate must not force a redirect (onboarding / connect in progress). */
export const ZERO_LEAGUES_ALLOWLIST = new Set([
  'connect-team',
  'onboarding-streaming',
  'notifications-permission',
  'onboarding-all-set',
  // Onboarding step 7 (#32): the quick tour, shown before all-set.
  'onboarding-tour',
  'change-password',
  // "Add a pick" (#31 step 4) must work with zero leagues — bets, props and survivor
  // picks aren't tied to a fantasy league.
  'add-stake',
  // Demo game day (#32) is local-only and never reads the caller's leagues.
  'demo-game-day',
]);

/**
 * Recovery lives outside `(app)` and `(auth)`. A recovery link creates a session;
 * `resolveAppGate` would then send a zero-league user to connect-team. The root
 * layout must stay on this segment instead.
 */
export const PASSWORD_RESET_SEGMENT = 'reset-password';

export function isHomeRouteLeaf(routeLeaf: string | undefined): boolean {
  return (
    routeLeaf === undefined ||
    routeLeaf === '(app)' ||
    routeLeaf === '(tabs)' ||
    routeLeaf === 'index'
  );
}

export function isOnZeroLeaguesAllowlist(routeLeaf: string | undefined): boolean {
  return routeLeaf !== undefined && ZERO_LEAGUES_ALLOWLIST.has(routeLeaf);
}

export type AppGateDecision =
  | { action: 'wait' }
  | { action: 'leagues_error' }
  | { action: 'redirect_connect' }
  | { action: 'redirect_notifications' }
  | { action: 'leave_notifications'; destination: 'home' | 'tour' }
  | { action: 'render' };

/**
 * Single ordered decision for `(app)/_layout` — leagues before push; never redirect on leagues error.
 *
 * Order:
 * 1. Wait while leagues or push status is still checking
 * 2. Leagues error → error surface (no redirect)
 * 3. Zero leagues + not deferred + not allowlisted → connect-team
 * 4. On notifications-permission with push answered → leave (tour if onboarding, else Home)
 * 5. Has leagues + undetermined + on Home → notifications catch-all,
 *    only when web push is configured and the prompt is not snoozed
 * 6. Otherwise render the stack
 */
export function resolveAppGate(input: {
  leaguesStatus: LeaguesLoadStatus;
  leagueCount: number;
  connectDeferred: boolean;
  routeLeaf: string | undefined;
  pushStatus: PushGateStatus;
  /** `?onboarding=1` on the notifications-permission screen (onboarding chain). */
  notificationsOnboarding: boolean;
  /**
   * False on web when `EXPO_PUBLIC_VAPID_PUBLIC_KEY` is missing — the same check
   * `enableDesktopAlerts` uses before it returns `unconfigured`. Always true on native.
   * Omitted means configured, so callers that predate this input keep the old redirect.
   */
  webPushConfigured?: boolean;
  /**
   * Web only. True for 7 days after "Not now", or for the session if storage throws.
   * Omitted means not snoozed.
   */
  notifPromptSnoozed?: boolean;
  /**
   * Signed in as the public web demo. It can never register a push subscription (the API refuses
   * it), so the notifications catch-all would be a dead end. Omitted means false.
   */
  publicDemo?: boolean;
}): AppGateDecision {
  if (input.leaguesStatus === 'checking' || input.pushStatus === 'checking') {
    return { action: 'wait' };
  }

  if (input.leaguesStatus === 'error') {
    return { action: 'leagues_error' };
  }

  // leaguesStatus === 'ready'
  if (
    input.leagueCount === 0 &&
    !input.connectDeferred &&
    !isOnZeroLeaguesAllowlist(input.routeLeaf)
  ) {
    return { action: 'redirect_connect' };
  }

  const onPermissionScreen = input.routeLeaf === 'notifications-permission';

  if (onPermissionScreen && input.pushStatus !== 'undetermined') {
    return {
      action: 'leave_notifications',
      destination: input.notificationsOnboarding ? 'tour' : 'home',
    };
  }

  const webPushReady = input.webPushConfigured ?? true;
  const promptSnoozed = input.notifPromptSnoozed ?? false;

  if (
    webPushReady &&
    !promptSnoozed &&
    input.publicDemo !== true &&
    input.leagueCount >= 1 &&
    input.pushStatus === 'undetermined' &&
    !onPermissionScreen &&
    isHomeRouteLeaf(input.routeLeaf)
  ) {
    return { action: 'redirect_notifications' };
  }

  return { action: 'render' };
}

export type RootAuthRedirect = 'wait' | 'redirect_auth' | 'redirect_app' | 'redirect_demo' | 'stay';

/** The public demo's launch route (`app/demo.tsx`). It signs in itself, so the root leaves it. */
export const DEMO_LAUNCH_SEGMENT = 'demo';

/**
 * Root stack decision. `/reset-password` stays put with or without a session so
 * the recovery form is not replaced by welcome or by `(app)` onboarding.
 * `/demo` stays put too, and `?demo=1` anywhere else goes to `/demo` (only when the
 * public demo is configured; the caller folds that into `demoRequested`).
 */
export function resolveRootAuthRedirect(input: {
  isLoading: boolean;
  hasSession: boolean;
  inAuthGroup: boolean;
  devPreview: boolean;
  topSegment: string | undefined;
  /** `?demo=1` on the current URL and the public demo is configured. Omitted means false. */
  demoRequested?: boolean;
}): RootAuthRedirect {
  if (input.topSegment === DEMO_LAUNCH_SEGMENT) return 'stay';
  if (input.demoRequested === true) return 'redirect_demo';
  if (input.isLoading) return 'wait';
  if (input.topSegment === PASSWORD_RESET_SEGMENT) return 'stay';
  if (!input.hasSession && !input.inAuthGroup && !input.devPreview) return 'redirect_auth';
  if (input.hasSession && input.inAuthGroup) return 'redirect_app';
  return 'stay';
}

/** localStorage key written by "Not now" on the web alerts screen. */
export const NOTIF_PROMPT_DISMISS_KEY = 'pivot.notifPrompt.dismissedAt';

/** How long "Not now" keeps the Home redirect from firing again. */
export const NOTIF_PROMPT_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

/** Set when storage throws, so a blocked localStorage cannot redirect in a loop. */
let sessionSnoozed = false;

export function resetNotifPromptSessionForTests(): void {
  sessionSnoozed = false;
}

/**
 * Native is always configured. Web matches `webPush.web.ts`: a missing or empty
 * VAPID public key is unconfigured.
 */
export function webPushConfigured(platform: string, vapidPublicKey: string | undefined): boolean {
  if (platform !== 'web') return true;
  return Boolean(vapidPublicKey);
}

/**
 * Web only. True when `pivot.notifPrompt.dismissedAt` is within the last 7 days.
 * A storage throw snoozes for the rest of this session. Native is always false.
 */
export function readNotifPromptSnoozed(input: {
  platform: string;
  now?: number;
  readItem: (key: string) => string | null;
}): boolean {
  if (input.platform !== 'web') return false;
  if (sessionSnoozed) return true;
  try {
    const raw = input.readItem(NOTIF_PROMPT_DISMISS_KEY);
    if (raw == null || raw.length === 0) return false;
    const dismissedAt = Number(raw);
    if (!Number.isFinite(dismissedAt)) return false;
    const now = input.now ?? Date.now();
    return now - dismissedAt < NOTIF_PROMPT_SNOOZE_MS;
  } catch {
    sessionSnoozed = true;
    return true;
  }
}

/** Web only. Writes the dismiss timestamp. A throw snoozes for the rest of this session. */
export function writeNotifPromptDismissed(input: {
  platform: string;
  now?: number;
  writeItem: (key: string, value: string) => void;
}): void {
  if (input.platform !== 'web') return;
  try {
    input.writeItem(NOTIF_PROMPT_DISMISS_KEY, String(input.now ?? Date.now()));
  } catch {
    sessionSnoozed = true;
  }
}
