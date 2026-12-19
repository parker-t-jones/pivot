import { espnEnabled } from '../providers/espn-client.js';
import {
  alertDelaySecondsSchema,
  parsePreferences,
  FOLLOWING_OPTIONS,
  FREE_MAX_WATCHED_LEAGUES,
  USER_SERVICES,
  type AlertTiming,
} from '@pivot/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { sendDemoAccountAlert } from '../lib/demoAlert.js';
import { rejectIfDemo, rejectIfPublicDemo } from '../lib/demoAccount.js';
import { DEMO_LEAGUE_ID } from '../lib/demoFixture.js';
import { ApiError, throwAsAccountNotFoundIfMissingRow } from '../lib/errors.js';
import { betsEnabledForUser } from '../lib/features.js';
import { getLineupSyncContext, rebuildUserLineupCache } from '../lib/lineup-sync.js';
import { requireUser } from '../plugins/auth.js';
import '../plugins/services.js';

/**
 * Expo push tokens are either the current `ExponentPushToken[...]` or the legacy `ExpoPushToken[...]`
 * (Sprint 6 Phase 4 spec) — deliberately narrower than `expo-server-sdk`'s own `Expo.isExpoPushToken`,
 * which also accepts a bare UUID (a legacy device-id format this endpoint doesn't want to accept from
 * a client body). Checked here, at the boundary, so a malformed token never reaches `users.expo_push_token`
 * — `deliverFlagEvent` (dispatcher) also validates before send, but failing fast here gives the client an
 * immediate, actionable error instead of a silent push failure minutes later.
 */
const EXPO_PUSH_TOKEN_PATTERN = /^Expo(nent)?PushToken\[.+\]$/;

/** Both real platforms so a genuinely bad value (e.g. `platform: 'web'`) still gets the generic
 *  `validation_error` from schema validation — `'android'` is a real platform this endpoint just
 *  doesn't support yet, so it earns its own `unsupported_platform` code past that gate. */
const PLATFORMS = ['ios', 'android'] as const;

const webPushSubscriptionBody = z.object({
  deviceId: z.string().uuid(),
  endpoint: z
    .string()
    .url()
    .refine((value) => value.startsWith('https://'), {
      message: 'endpoint must be https',
    }),
  p256dh: z.string().min(1),
  auth: z.string().min(1),
  userAgent: z.string().max(512).optional(),
});

const webPushUnsubscribeBody = z.object({
  endpoint: z.string().url(),
});

const registerPushTokenBody = z.object({
  token: z.string().min(1),
  platform: z.enum(PLATFORMS),
  /** Omitted by the current TestFlight build. Stored null, which means device `legacy-ios`. */
  deviceId: z.string().uuid().optional(),
});

interface PushTokenRow {
  expo_push_token: string | null;
}

function pushTokenResponse(row: PushTokenRow | null) {
  return { expo_push_token: row?.expo_push_token ?? null };
}

interface UserRowForMe {
  id: string;
  email: string;
  preferences: unknown;
  subscription_tier: string;
  is_demo?: boolean;
}

interface AppPresenceRow {
  service: string;
  has_subscription: boolean;
}

function meResponse(user: UserRowForMe, appPresence: AppPresenceRow[]) {
  const preferences = parsePreferences(user.preferences);
  return {
    user_id: user.id,
    email: user.email,
    subscription_tier: user.subscription_tier,
    // The fixture league is not a `leagues` row. Serve it as the active lineup without writing.
    preferences:
      user.is_demo === true ? { ...preferences, watchedLeagueIds: [DEMO_LEAGUE_ID] } : preferences,
    app_presence: appPresence.map((row) => ({
      service: row.service,
      has_subscription: row.has_subscription,
    })),
    features: {
      bets: betsEnabledForUser(user.id),
      ...(espnEnabled(user.id) && !user.is_demo ? { espn: true } : {}),
    },
    is_demo: user.is_demo === true,
  };
}

/** Hand-written partial mirror of `preferencesSchema` (zod v4 dropped `.deepPartial()`) — every
 *  field, including `quietHours`'s sub-fields, is optional so a PATCH can touch just one leaf
 *  without the caller needing to resend the whole object. */
const preferencesPatchBody = z.object({
  notificationMode: z.enum(['all', 'high_leverage_only', 'off']).optional(),
  quietHours: z
    .object({
      enabled: z.boolean().optional(),
      startHour: z.number().int().min(0).max(23).optional(),
      endHour: z.number().int().min(0).max(23).optional(),
      timezone: z.string().optional(),
    })
    .optional(),
  autoSwitch: z.boolean().optional(),
  watchOpponent: z.boolean().optional(),
  watchedLeagueIds: z.array(z.string().uuid()).optional(),
  following: z.array(z.enum(FOLLOWING_OPTIONS)).optional(),
  seenCoachMarks: z.array(z.string()).optional(),
  /** Per-service `null` clears that service's override ("Same as default"). */
  alertTiming: z
    .object({
      defaultDelaySeconds: alertDelaySecondsSchema.optional(),
      serviceDelaySeconds: z
        .partialRecord(z.enum(USER_SERVICES), alertDelaySecondsSchema.nullable())
        .optional(),
    })
    .optional(),
});

type AlertTimingPatch = z.infer<typeof preferencesPatchBody>['alertTiming'];

/** Merges an `alertTiming` patch over the stored value. A `null` service entry removes it. */
function mergeAlertTiming(current: AlertTiming, patch: AlertTimingPatch): AlertTiming {
  if (!patch) return current;
  const merged: Partial<Record<string, number | null>> = {
    ...current.serviceDelaySeconds,
    ...patch.serviceDelaySeconds,
  };
  return {
    defaultDelaySeconds: patch.defaultDelaySeconds ?? current.defaultDelaySeconds,
    serviceDelaySeconds: Object.fromEntries(
      Object.entries(merged).filter(
        (entry): entry is [string, number] => typeof entry[1] === 'number',
      ),
    ),
  };
}

const appPresenceBody = z.object({
  services: z
    .array(
      z.object({
        service: z.enum(USER_SERVICES),
        has_subscription: z.boolean(),
      }),
    )
    .min(1),
});

/** PLAN.md Section 9 `POST /me/push-token` / `DELETE /me/push-token`, plus the `GET /me`,
 *  `PATCH /me/preferences`, `POST /me/app-presence`, and `DELETE /me` routes the Section 9 spec
 *  also lists under this same resource — added in Sprint 9 Phase 2 alongside the Settings screen
 *  that's their only client (see report: these four didn't exist at all before this phase, which
 *  is a discovery worth flagging even though it's server work in a phase framed as "client-side"). */
const meRoutes: FastifyPluginAsyncZod = async (fastify) => {
  fastify.addHook('preHandler', fastify.authenticate);

  /** "Get current user + preferences" (Section 9) — also folds in `user_app_presence` so Settings'
   *  Streaming services section and the reason chip/color-flash's "does this user have a
   *  subscription" question (Section 8's `shouldRateLimit`/broadcast ranking already reads this
   *  table server-side; this is the client's own read path for the same rows). */
  fastify.get('/me', async (request) => {
    const user = requireUser(request);

    const { data: userRow, error: userError } = await fastify.supabase
      .from('users')
      .select('id, email, preferences, subscription_tier, is_demo')
      .eq('id', user.id)
      .single();
    if (userError) throwAsAccountNotFoundIfMissingRow(userError);

    const { data: presenceRows, error: presenceError } = await fastify.supabase
      .from('user_app_presence')
      .select('service, has_subscription')
      .eq('user_id', user.id);
    if (presenceError) throw presenceError;

    return meResponse(userRow, presenceRows ?? []);
  });

  /**
   * Partial preferences update — merges the body over the caller's *current* stored preferences
   * (not `preferencesSchema`'s bare defaults) so, e.g., patching `quietHours.enabled` alone doesn't
   * silently reset `notificationMode` to `'all'`. `parsePreferences` re-validates the merged result,
   * which also backfills any key an older stored row predates (Section 7's "every existing row
   * parses to the defaults" invariant, extended to a merge instead of a fresh parse).
   */
  fastify.patch('/me/preferences', { schema: { body: preferencesPatchBody } }, async (request) => {
    const user = requireUser(request);
    await rejectIfDemo(fastify.supabase, user.id);

    const { data: existingRow, error: existingError } = await fastify.supabase
      .from('users')
      .select('preferences, subscription_tier')
      .eq('id', user.id)
      .single();
    if (existingError) throwAsAccountNotFoundIfMissingRow(existingError);

    const current = parsePreferences(existingRow.preferences);
    let nextWatched = request.body.watchedLeagueIds ?? current.watchedLeagueIds;

    if (request.body.watchedLeagueIds !== undefined) {
      const { data: owned, error: ownedError } = await fastify.supabase
        .from('leagues')
        .select('id')
        .eq('user_id', user.id);
      if (ownedError) throw ownedError;
      const ownedIds = new Set((owned ?? []).map((l) => l.id));
      const invalid = request.body.watchedLeagueIds.filter((id) => !ownedIds.has(id));
      if (invalid.length > 0) {
        throw new ApiError(
          400,
          'invalid_watched_league',
          'watchedLeagueIds must refer to leagues you own.',
          { league_ids: invalid },
        );
      }
      nextWatched = request.body.watchedLeagueIds;
      if (
        existingRow.subscription_tier !== 'pro' &&
        nextWatched.length > FREE_MAX_WATCHED_LEAGUES
      ) {
        throw new ApiError(
          403,
          'watched_league_limit_free',
          `Free accounts can watch ${FREE_MAX_WATCHED_LEAGUES} league at a time. Upgrade to Pro to watch multiple.`,
        );
      }
    }

    const merged = parsePreferences({
      ...current,
      ...request.body,
      quietHours: { ...current.quietHours, ...request.body.quietHours },
      alertTiming: mergeAlertTiming(current.alertTiming, request.body.alertTiming),
      watchedLeagueIds: nextWatched,
    });

    const { data, error } = await fastify.supabase
      .from('users')
      .update({ preferences: merged })
      .eq('id', user.id)
      .select('id, email, preferences, subscription_tier')
      .single();
    if (error) throwAsAccountNotFoundIfMissingRow(error);

    if (request.body.watchedLeagueIds !== undefined) {
      try {
        const syncContext = await getLineupSyncContext({
          supabase: fastify.supabase,
          lineupCache: fastify.lineupCache,
          nflStateSource: fastify.nflStateSource,
        });
        await rebuildUserLineupCache(
          { supabase: fastify.supabase, lineupCache: fastify.lineupCache },
          user.id,
          syncContext.week,
        );
      } catch (rebuildError) {
        fastify.log.warn(
          { err: rebuildError, userId: user.id },
          'Cache rebuild after watch change failed',
        );
      }
    }

    const { data: presenceRows, error: presenceError } = await fastify.supabase
      .from('user_app_presence')
      .select('service, has_subscription')
      .eq('user_id', user.id);
    if (presenceError) throw presenceError;

    return meResponse(data, presenceRows ?? []);
  });

  /**
   * Upserts one or more streaming-service presence rows (Settings' "Streaming services" section
   * and onboarding step 4 both write through here) — `service` is constrained to shared
   * `USER_SERVICES`, the same set as the DB's `is_valid_user_service` check, so a bad value (including
   * a network key like `cbs`) fails schema validation before ever reaching Supabase. Bulk (`services: [...]`) rather than one-at-a-time so a user flipping several
   * toggles before leaving the screen costs one round trip, not N.
   */
  fastify.post('/me/app-presence', { schema: { body: appPresenceBody } }, async (request) => {
    const user = requireUser(request);
    await rejectIfDemo(fastify.supabase, user.id);
    const { services } = request.body;

    const { error } = await fastify.supabase.from('user_app_presence').upsert(
      services.map((s) => ({
        user_id: user.id,
        service: s.service,
        has_subscription: s.has_subscription,
      })),
      { onConflict: 'user_id,service' },
    );
    if (error) throw error;

    const { data: presenceRows, error: presenceError } = await fastify.supabase
      .from('user_app_presence')
      .select('service, has_subscription')
      .eq('user_id', user.id);
    if (presenceError) throw presenceError;

    return { app_presence: (presenceRows ?? []).map((row) => ({ ...row })) };
  });

  /**
   * Account deletion (Settings' Account section "danger zone"). Deletes the `auth.users` row via
   * the admin API rather than `public.users` directly — every one of this user's rows (`leagues`
   * and its `lineup_slots`, `flag_events`, `viewing_sessions`, `user_app_presence`, `stakes` and
   * its `stake_trigger_log`, `web_push_subscriptions`, `user_game_links`, `stake_spent_slots`,
   * `pick_slips`, and `public.users` itself) cascades from
   * `public.users.id REFERENCES auth.users (id) ON DELETE CASCADE` (Section 7), which itself
   * cascades from this single admin delete — no manual multi-table cleanup needed. A new table
   * only needs its own `user_id ... ON DELETE CASCADE` to join this list automatically; keep the
   * list current for readers, and keep `accountDeletionCascade.test.ts` (services/api/src/lib/)
   * current for correctness — it is the thing that actually has to stay true.
   */
  fastify.delete('/me', async (request, reply) => {
    const user = requireUser(request);
    await rejectIfDemo(fastify.supabase, user.id);
    const { error } = await fastify.supabase.auth.admin.deleteUser(user.id);
    if (error) {
      throw new ApiError(500, 'account_deletion_failed', error.message);
    }
    // Deliberately detached: Redis outages/retries must never delay or fail account deletion.
    // Postgres remains authoritative; queued events for missing users are dropped by dispatcher.
    void Promise.resolve()
      .then(() => fastify.lineupCache.removeUser(user.id))
      .catch((error: unknown) => request.log.warn({ err: error }, 'Account cache cleanup failed'));
    return reply.status(204).send();
  });

  /** Preflight for the change-password screen. Supabase `updateUser` has no API guard of its own. */
  fastify.post('/me/password-change', async (request, reply) => {
    const user = requireUser(request);
    await rejectIfDemo(fastify.supabase, user.id);
    return reply.status(204).send();
  });

  /** Reviewer-only push for the fixture live game. 404 for every other account. */
  fastify.post('/me/demo-alert', async (request) => {
    const user = requireUser(request);
    await sendDemoAccountAlert({
      supabase: fastify.supabase,
      userId: user.id,
      gameStateStore: fastify.gameStateStore,
      realtimeSubscriber: fastify.realtimeSubscriber,
    });
    return { sent: true };
  });

  /**
   * Register/update the caller's Expo push token (Sprint 6 Phase 4). `platform: 'android'` is
   * rejected with `unsupported_platform` — v1 is iOS-only. `updated_at` is NOT set here: Sprint 1's
   * `users_set_updated_at` trigger bumps it on any row update, including this single-column one
   * (verified against local Supabase — a targeted `expo_push_token`-only `UPDATE` does fire the
   * trigger), so setting it in application code would be redundant.
   */
  fastify.post('/me/push-token', { schema: { body: registerPushTokenBody } }, async (request) => {
    const user = requireUser(request);
    // The reviewer account registers its phone for demo alerts; the shared public demo does not.
    await rejectIfPublicDemo(fastify.supabase, user.id);
    const { token, platform, deviceId } = request.body;

    if (platform !== 'ios') {
      throw new ApiError(
        400,
        'unsupported_platform',
        `Push notifications are not yet supported on "${platform}" — only "ios" is accepted in v1.`,
      );
    }

    if (!EXPO_PUSH_TOKEN_PATTERN.test(token)) {
      throw new ApiError(
        400,
        'invalid_push_token',
        'Token is not a recognized Expo push token — expected "ExponentPushToken[...]" or "ExpoPushToken[...]".',
      );
    }

    const { data, error } = await fastify.supabase
      .from('users')
      .update({ expo_push_token: token, expo_push_device_id: deviceId ?? null })
      .eq('id', user.id)
      .select('expo_push_token')
      .single();
    if (error) throwAsAccountNotFoundIfMissingRow(error);

    return pushTokenResponse(data);
  });

  /** Unregister the caller's push token (called on sign-out, Phase 5) — a stale token left behind on
   *  a signed-out device would otherwise keep receiving pushes for a session that no longer exists. */
  fastify.delete('/me/push-token', async (request) => {
    const user = requireUser(request);

    const { data, error } = await fastify.supabase
      .from('users')
      .update({ expo_push_token: null, expo_push_device_id: null })
      .eq('id', user.id)
      .select('expo_push_token')
      .single();
    if (error) throwAsAccountNotFoundIfMissingRow(error);

    return pushTokenResponse(data);
  });

  /**
   * Upsert one browser Push subscription. The endpoint is unique across users: a browser
   * that signs into a different account moves the row. This does not write `expo_push_token`.
   */
  fastify.post(
    '/me/web-push-subscription',
    { schema: { body: webPushSubscriptionBody } },
    async (request) => {
      const user = requireUser(request);
      // Upsert is by endpoint, so this would also move a real user's browser row onto the demo.
      await rejectIfPublicDemo(fastify.supabase, user.id);
      const { deviceId, endpoint, p256dh, auth, userAgent } = request.body;
      const headerAgent = request.headers['user-agent'];
      const agent =
        userAgent ?? (typeof headerAgent === 'string' ? headerAgent.slice(0, 512) : null);

      const { error } = await fastify.supabase.from('web_push_subscriptions').upsert(
        {
          user_id: user.id,
          device_id: deviceId,
          endpoint,
          p256dh,
          auth,
          user_agent: agent,
        },
        { onConflict: 'endpoint' },
      );
      if (error) throw error;

      return { endpoint, device_id: deviceId };
    },
  );

  /** Drop this browser's subscription only. A web sign-out must not clear the iOS token. */
  fastify.delete(
    '/me/web-push-subscription',
    { schema: { body: webPushUnsubscribeBody } },
    async (request, reply) => {
      const user = requireUser(request);
      const { error } = await fastify.supabase
        .from('web_push_subscriptions')
        .delete()
        .eq('user_id', user.id)
        .eq('endpoint', request.body.endpoint);
      if (error) throw error;
      return reply.status(204).send();
    },
  );
};

export default meRoutes;
