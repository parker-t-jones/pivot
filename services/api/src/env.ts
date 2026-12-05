import { config as loadEnv } from 'dotenv';
import { z } from 'zod';

loadEnv({ quiet: true });
// Local VAPID keys. Gitignored. Does not override a variable already set by .env or the shell.
loadEnv({ path: '.env.local', quiet: true });

const envSchema = z.object({
  SUPABASE_URL: z.string().url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  SUPABASE_JWT_SECRET: z.string().min(1),
  CACHE_DRIVER: z.enum(['memory', 'redis']).default('memory'),
  UPSTASH_REDIS_REST_URL: z.string().optional(),
  UPSTASH_REDIS_REST_TOKEN: z.string().optional(),
  // Phase 4 / sprint decision #1: the `/v1/realtime` fan-out subscriber needs a persistent TCP
  // connection (`ioredis`) — the REST client above can't hold a `(P)SUBSCRIBE`.
  UPSTASH_REDIS_TCP_URL: z.string().optional(),
  /**
   * ioredis URL for API, worker, and runner (`redis://` locally, Upstash `rediss://` in production).
   * When set, those processes use this TCP client. The Upstash REST URL and token are only the
   * fallback when this is unset.
   */
  REDIS_URL: z.string().min(1).optional(),
  /** Authorization value RevenueCat sends on webhook POSTs (optional until billing is wired). */
  REVENUECAT_WEBHOOK_SECRET: z.string().optional(),
  /** `none` logs and does not hit the network. `expo` constructs `ExpoPushNotifier`. */
  PUSH_DRIVER: z.enum(['expo', 'none']).default('none'),
  /** Optional Expo access token. `expo` still constructs without it. */
  EXPO_ACCESS_TOKEN: z.string().min(1).optional(),
  /** Web Push signing. All three are required together. Missing means iOS-only delivery. */
  VAPID_PUBLIC_KEY: z.string().min(1).optional(),
  VAPID_PRIVATE_KEY: z.string().min(1).optional(),
  VAPID_SUBJECT: z.string().min(1).optional(),
  /**
   * Who sees bets. `off` (the default, also when unset), `all`, or a comma-separated
   * allowlist of user ids. Parsed once at startup; an invalid value is logged and treated as `off`.
   */
  FEATURE_BETS: z.string().optional(),
  /**
   * Claude API key for bet slip screenshot import (#12). Missing means import is off: `/health`
   * reports it disabled and the app hides the button.
   */
  ANTHROPIC_API_KEY: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().min(1).optional(),
  ),
  /** Screenshot imports per user per NFL week, free tier. Bounds the model cost. */
  SLIP_IMPORT_WEEKLY_FREE: z.coerce.number().int().min(0).default(3),
  /** Screenshot imports per user per NFL week, Pro tier. Bounds the model cost. */
  SLIP_IMPORT_WEEKLY_PRO: z.coerce.number().int().min(0).default(10),
  /** Runner outage alerts (ESPN unreachable). Unset means they only go to the logs. */
  SENTRY_DSN: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().url().optional(),
  ),
  PORT: z.coerce.number().int().positive().default(3000),
  /**
   * Extra browser origin allowed to call this API, for local Expo web (`http://localhost:8081`).
   * Production `https://app.pivot-sports.app` is always allowed. Empty means no extra origin.
   */
  WEB_DEV_ORIGIN: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().url().optional(),
  ),
});

export type Env = z.infer<typeof envSchema>;

export function loadAndValidateEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    throw new Error(`Invalid environment configuration:\n${parsed.error.message}`);
  }
  if (parsed.data.CACHE_DRIVER === 'redis' && !parsed.data.REDIS_URL) {
    if (
      !parsed.data.UPSTASH_REDIS_REST_URL ||
      !parsed.data.UPSTASH_REDIS_REST_TOKEN ||
      !parsed.data.UPSTASH_REDIS_TCP_URL
    ) {
      throw new Error(
        'CACHE_DRIVER=redis requires REDIS_URL, or UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN, and UPSTASH_REDIS_TCP_URL.',
      );
    }
  }
  return parsed.data;
}

export const env = loadAndValidateEnv();
