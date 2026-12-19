import type { UserService } from '@pivot/shared/broadcast';
import type { FollowingOption } from '@pivot/shared/preferences';
import type { AlertTiming } from './alertTiming';
import { apiClient } from './apiClient';
import { noteMeFeatures } from './featureGate';
import { noteServerTier } from './subscriptionPlan';

export interface QuietHours {
  enabled: boolean;
  startHour: number;
  endHour: number;
  timezone: string;
}

export interface Preferences {
  notificationMode: 'all' | 'high_leverage_only' | 'off';
  quietHours: QuietHours;
  autoSwitch: boolean;
  /** Opponent red-zone nudges. Off until the client turns them on. */
  watchOpponent: boolean;
  /** Leagues Home + the engine stake from. Free: at most one. */
  watchedLeagueIds: string[];
  /** Settings → Alert timing. Absent on an older server. */
  alertTiming?: AlertTiming;
  /** Onboarding "What are you following?" (#31). Orders add-paths/filter pills; never gates. */
  following: FollowingOption[];
  /** Coach marks already shown (#32). Absent on an older server. */
  seenCoachMarks?: string[];
}

/** `PATCH /me/preferences` `alertTiming`. A service set to `null` goes back to Same as default. */
export interface AlertTimingPatch {
  defaultDelaySeconds?: number;
  serviceDelaySeconds?: Partial<Record<UserService, number | null>>;
}

export interface AppPresenceEntry {
  service: UserService;
  has_subscription: boolean;
}

/** `GET /me` response (Section 9). `features` is absent on an older server. */
export interface MeResponse {
  user_id: string;
  email: string;
  subscription_tier: 'free' | 'pro';
  preferences: Preferences;
  app_presence: AppPresenceEntry[];
  features?: { bets: boolean; espn?: boolean };
  /** True only for the App Review account. Absent on an older server. */
  is_demo?: boolean;
}

function noteMe(me: MeResponse): void {
  noteMeFeatures(me);
  noteServerTier(me.subscription_tier === 'pro' ? 'pro' : 'free');
}

export async function fetchMe(): Promise<MeResponse> {
  const me = await apiClient.get<MeResponse>('/me');
  noteMe(me);
  return me;
}

export async function patchPreferences(patch: {
  notificationMode?: Preferences['notificationMode'];
  quietHours?: Partial<QuietHours>;
  autoSwitch?: boolean;
  watchOpponent?: boolean;
  watchedLeagueIds?: string[];
  alertTiming?: AlertTimingPatch;
  following?: FollowingOption[];
  seenCoachMarks?: string[];
}): Promise<MeResponse> {
  const me = await apiClient.patch<MeResponse>('/me/preferences', patch);
  noteMe(me);
  return me;
}

export async function setAppPresence(
  services: { service: UserService; has_subscription: boolean }[],
): Promise<{ app_presence: AppPresenceEntry[] }> {
  return await apiClient.post('/me/app-presence', { services });
}

export async function deleteAccount(): Promise<void> {
  await apiClient.delete('/me');
}

/** Reviewer-only. 404 for every other account. */
export async function sendDemoAlert(): Promise<void> {
  await apiClient.post('/me/demo-alert');
}

/** Free-tier caps (mirrored from `@pivot/shared`). */
export const FREE_MAX_LEAGUES = 3;
export const FREE_MAX_WATCHED_LEAGUES = 1;
export const FREE_MAX_MANUAL_LINEUP_SLOTS = 9;
