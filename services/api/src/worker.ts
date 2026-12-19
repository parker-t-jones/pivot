import { createTcpRedis } from './runner/tcpRedis.js';
import { configureEspn } from './providers/espn-runtime.js';
import { initSentry } from '@pivot/shared';
import { createLineupCacheProvider } from './cache/index.js';
import { env } from './env.js';
import { LINEUP_POLL_INTERVAL_MS } from './lib/league-sync-state.js';
import { createSupabaseServiceClient } from './lib/supabase.js';
import { sleeperClient } from './providers/sleeper-client.js';
import { runWorkerCycle, type WorkerCycleState } from './lib/worker-cycle.js';
import { memoryCacheRefusal, productionRedisRefusal } from './runner/redisGuard.js';

const memoryBlocked = memoryCacheRefusal({
  cacheDriver: env.CACHE_DRIVER,
  nodeEnv: process.env['NODE_ENV'],
});
if (memoryBlocked !== null) {
  console.error(`[worker] ${memoryBlocked}`);
  process.exit(1);
}

const blocked = productionRedisRefusal({
  urls: [env.REDIS_URL, env.UPSTASH_REDIS_REST_URL, env.UPSTASH_REDIS_TCP_URL],
  productionHost: process.env['PRODUCTION_REDIS_HOST'],
  nodeEnv: process.env['NODE_ENV'],
});
if (blocked !== null) {
  console.error(`[worker] ${blocked}`);
  process.exit(1);
}

const redis =
  env.CACHE_DRIVER === 'redis' && env.REDIS_URL
    ? createTcpRedis(env.REDIS_URL, 'worker')
    : undefined;
configureEspn(env, redis);
const deps = {
  supabase: createSupabaseServiceClient(env),
  lineupCache: createLineupCacheProvider(env, redis),
  nflStateSource: sleeperClient,
  errorReporter: initSentry({
    dsn: env.SENTRY_DSN,
    environment: process.env['NODE_ENV'] ?? 'development',
    serviceName: 'worker',
  }),
};

let state: WorkerCycleState = { lastDailySyncAt: null };
let cycleInFlight = false;

async function tick(): Promise<void> {
  // A sync cycle could in principle outlast the poll interval; skip rather than overlap.
  if (cycleInFlight) return;
  cycleInFlight = true;
  try {
    const result = await runWorkerCycle(deps, state);
    state = result.nextState;
    if (result.ran) {
      console.log(
        `[lineup-sync-worker] synced ${result.syncedLeagueCount} league(s), ` +
          `${result.failedLeagueCount} failed, carried ${result.carriedManualLeagueCount} manual lineup(s).`,
      );
    }
  } catch (error) {
    console.error('[lineup-sync-worker] cycle failed:', error);
  } finally {
    cycleInFlight = false;
  }
}

await tick();
setInterval(tick, LINEUP_POLL_INTERVAL_MS);
