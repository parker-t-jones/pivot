import { configureEspn } from './providers/espn-runtime.js';
import {
  createGameStateStore,
  createRealtimeChannels,
  type GameStateStore,
  type RealtimeSubscriber,
} from '@pivot/dispatcher';
import { Redis as UpstashRedis } from '@upstash/redis';
import websocketPlugin from '@fastify/websocket';
import Fastify from 'fastify';
import type { Redis } from 'ioredis';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { createLineupCacheProvider, type LineupCacheProvider } from './cache/index.js';
import type { Env } from './env.js';
import { RUNNER_HEARTBEAT_KEY } from './runner/heartbeat.js';
import { createTcpRedis, tcpGameState } from './runner/tcpRedis.js';
import { registerWebCors } from './lib/cors.js';
import { apiErrorHandler } from './lib/errors.js';
import { createSupabaseServiceClient, type SupabaseServiceClient } from './lib/supabase.js';
import authPlugin from './plugins/auth.js';
import servicesPlugin from './plugins/services.js';
import billingRoutes from './routes/billing.js';
import flagsRoutes from './routes/flags.js';
import gameLinksRoutes from './routes/gameLinks.js';
import gamesRoutes from './routes/games.js';
import healthRoutes from './routes/health.js';
import leaguesRoutes from './routes/leagues.js';
import meRoutes from './routes/me.js';
import playersRoutes from './routes/players.js';
import realtimeRoutes from './routes/realtime.js';
import sessionRoutes from './routes/session.js';
import sleeperRoutes from './routes/sleeper.js';
import stakesRoutes from './routes/stakes.js';
import picksRoutes from './routes/picks.js';
import pickImportRoutes from './routes/pickImport.js';
import {
  InMemoryUsageCounter,
  TcpUsageCounter,
  UpstashUsageCounter,
  type UsageCounter,
} from './lib/slipImport/quota.js';
import {
  AnthropicSlipReader,
  ConfirmingSlipReader,
  SLIP_CONFIRM_MODEL,
  type SlipReader,
} from './lib/slipImport/reader.js';
import { readGamePlayerStats } from './lib/gamePlayerStats.js';
import { sleeperClient } from './providers/sleeper-client.js';
import stateRoutes from './routes/state.js';

export interface BuildServerDeps {
  supabase?: SupabaseServiceClient;
  lineupCache?: LineupCacheProvider;
  gameStateStore?: GameStateStore;
  realtimeSubscriber?: RealtimeSubscriber;
  /** Bet slip import. Defaults to Claude when `ANTHROPIC_API_KEY` is set, else off. */
  slipReader?: SlipReader | null;
  slipImportCounter?: UsageCounter;
}

/** Weekly import counts live in the same Redis as everything else; in memory for local dev. */
function slipImportCounter(env: Env, commandRedis: Redis | undefined): UsageCounter {
  if (commandRedis) return new TcpUsageCounter(commandRedis);
  if (env.CACHE_DRIVER === 'redis' && env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) {
    return new UpstashUsageCounter(
      new UpstashRedis({ url: env.UPSTASH_REDIS_REST_URL, token: env.UPSTASH_REDIS_REST_TOKEN }),
    );
  }
  return new InMemoryUsageCounter();
}

/** Same Redis the runner writes. TCP when this process already has that client; otherwise Upstash REST. */
function runnerKeyReader(
  env: Env,
  commandRedis: { get(key: string): Promise<string | null> } | undefined,
): (key: string) => Promise<string | null> {
  if (commandRedis) {
    return async (key) => commandRedis.get(key);
  }
  if (env.CACHE_DRIVER === 'redis' && env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) {
    const redis = new UpstashRedis({
      url: env.UPSTASH_REDIS_REST_URL,
      token: env.UPSTASH_REDIS_REST_TOKEN,
      // Values are stored as JSON strings by the runner; return them unparsed.
      automaticDeserialization: false,
    });
    return async (key) => {
      const value = await redis.get<string>(key);
      return typeof value === 'string' ? value : null;
    };
  }
  return async () => null;
}

function redisConfig(env: Env) {
  return {
    cacheDriver: env.CACHE_DRIVER,
    upstashRestUrl: env.UPSTASH_REDIS_REST_URL,
    upstashRestToken: env.UPSTASH_REDIS_REST_TOKEN,
    upstashTcpUrl: env.UPSTASH_REDIS_TCP_URL,
    redisUrl: env.REDIS_URL,
  };
}

export async function buildServer(env: Env, deps: BuildServerDeps = {}) {
  const supabase = deps.supabase ?? createSupabaseServiceClient(env);
  const commandRedis =
    env.CACHE_DRIVER === 'redis' && env.REDIS_URL && (!deps.lineupCache || !deps.gameStateStore)
      ? createTcpRedis(env.REDIS_URL, 'api')
      : undefined;
  configureEspn(env, commandRedis);
  const lineupCache = deps.lineupCache ?? createLineupCacheProvider(env, commandRedis);
  const gameStateStore =
    deps.gameStateStore ??
    (commandRedis ? tcpGameState(commandRedis) : createGameStateStore(redisConfig(env)));

  // Only own (and later close) the realtime channels' network connection if the caller didn't
  // inject its own subscriber (tests inject an `InMemoryRealtimeBus`, which needs no teardown).
  let realtimeSubscriber: RealtimeSubscriber;
  let closeRealtimeChannels = async (): Promise<void> => {
    // No owned connection to close — a test/caller injected its own `realtimeSubscriber`.
  };
  if (deps.realtimeSubscriber) {
    realtimeSubscriber = deps.realtimeSubscriber;
  } else {
    const channels = createRealtimeChannels(redisConfig(env));
    realtimeSubscriber = channels.subscriber;
    closeRealtimeChannels = channels.close;
  }

  const readKey = runnerKeyReader(env, commandRedis);

  const fastify = Fastify({ logger: true }).withTypeProvider<ZodTypeProvider>();
  fastify.setValidatorCompiler(validatorCompiler);
  fastify.setSerializerCompiler(serializerCompiler);

  await registerWebCors(fastify, env.WEB_DEV_ORIGIN);

  fastify.setErrorHandler(apiErrorHandler);

  await fastify.register(authPlugin, {
    jwtSecret: env.SUPABASE_JWT_SECRET,
    supabaseUrl: env.SUPABASE_URL,
  });
  await fastify.register(servicesPlugin, {
    supabase,
    lineupCache,
    nflStateSource: sleeperClient,
    gameStateStore,
    realtimeSubscriber,
    readRunnerHeartbeat: () => readKey(RUNNER_HEARTBEAT_KEY),
    readGamePlayerStats: (gameId) => readGamePlayerStats({ get: readKey }, gameId),
  });
  await fastify.register(websocketPlugin);

  await fastify.register(healthRoutes);
  await fastify.register(sleeperRoutes);
  await fastify.register(leaguesRoutes);
  await fastify.register(playersRoutes);
  await fastify.register(flagsRoutes);
  await fastify.register(stateRoutes);
  await fastify.register(gamesRoutes);
  await fastify.register(stakesRoutes);
  await fastify.register(picksRoutes);
  await fastify.register(pickImportRoutes, {
    reader:
      deps.slipReader !== undefined
        ? deps.slipReader
        : env.ANTHROPIC_API_KEY
          ? new ConfirmingSlipReader(
              new AnthropicSlipReader(env.ANTHROPIC_API_KEY),
              new AnthropicSlipReader(env.ANTHROPIC_API_KEY, undefined, SLIP_CONFIRM_MODEL),
            )
          : null,
    counter: deps.slipImportCounter ?? slipImportCounter(env, commandRedis),
    limits: { free: env.SLIP_IMPORT_WEEKLY_FREE, pro: env.SLIP_IMPORT_WEEKLY_PRO },
  });
  await fastify.register(gameLinksRoutes);
  await fastify.register(sessionRoutes);
  await fastify.register(meRoutes);
  await fastify.register(billingRoutes);
  await fastify.register(realtimeRoutes, {});

  fastify.addHook('onClose', async () => {
    await closeRealtimeChannels();
    if (commandRedis) await commandRedis.quit();
  });

  return fastify;
}
