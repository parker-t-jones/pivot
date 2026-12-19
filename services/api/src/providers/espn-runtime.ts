import { Redis as UpstashRedis } from '@upstash/redis';
import type { Redis } from 'ioredis';
import type { Env } from '../env.js';
import { TcpUsageCounter, UpstashUsageCounter } from '../lib/slipImport/quota.js';
import { configureEspnCounter, configureEspnClaims, espnEnabled } from './espn-client.js';

export function configureEspn(env: Env, redis?: Redis) {
  if (!espnEnabled()) return;
  if (redis) {
    configureEspnCounter(new TcpUsageCounter(redis));
    configureEspnClaims((key) => redis.setnx(key, '1'));
  } else if (
    env.CACHE_DRIVER === 'redis' &&
    env.UPSTASH_REDIS_REST_URL &&
    env.UPSTASH_REDIS_REST_TOKEN
  ) {
    const rest = new UpstashRedis({
      url: env.UPSTASH_REDIS_REST_URL,
      token: env.UPSTASH_REDIS_REST_TOKEN,
    });
    configureEspnCounter(new UpstashUsageCounter(rest));
    configureEspnClaims((key) => rest.setnx(key, '1'));
  }
}
