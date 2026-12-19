import type { FantasyProvider } from './fantasy-provider.js';
import { ManualProvider } from './manual-provider.js';
import { SleeperProvider } from './sleeper-provider.js';

import { EspnProvider } from './espn-provider.js';
import { espnEnabled } from './espn-client.js';
export const espnProvider = new EspnProvider();
const sleeperProvider = new SleeperProvider();
const manualProvider = new ManualProvider();
const providers = new Map<string, FantasyProvider>(
  [sleeperProvider, manualProvider, espnProvider].map((provider) => [provider.platform, provider]),
);

/**
 * Yahoo/NFL Fantasy platforms are recognized by `leagues.platform` but have no provider
 * yet. Takes `string` (not `LeaguePlatform`) because `leagues.platform` is enforced by a
 * Postgres CHECK constraint, not a generated DB enum type — see generated `database.types.ts`.
 */
export function getFantasyProvider(platform: string, userId?: string): FantasyProvider | null {
  if (platform === 'espn' && (!userId || !espnEnabled(userId))) return null;
  return providers.get(platform) ?? null;
}

export function getSyncPlatforms(): string[] {
  return [...providers.values()]
    .filter(
      (provider) => provider.supportsSync() && (provider.platform !== 'espn' || espnEnabled()),
    )
    .map((provider) => provider.platform);
}

export { sleeperProvider, manualProvider };
export type {
  ExternalPlayerIdKind,
  FantasyProvider,
  FetchLineupInput,
  FetchRosterPlayersInput,
  NormalizedLineupSlot,
} from './fantasy-provider.js';
export type { SleeperLeagueConnection } from './sleeper-provider.js';
