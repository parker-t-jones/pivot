import { getFantasyProvider } from '../providers/index.js';
import { ApiError } from './errors.js';

export const LINEUP_POLL_INTERVAL_MS = 5 * 60 * 1000;
export const DAILY_SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000;

export function leagueSyncErrorCode(error: unknown): string {
  if (error instanceof ApiError && /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(error.code)) {
    return error.code === 'sleeper_api_error' ? 'provider_unreachable' : error.code;
  }
  return 'sync_failed';
}

interface LeagueSyncRow {
  user_id?: string;
  platform: string;
  lineup_source: string | null;
  last_synced_at: string | null;
  last_sync_error_code: string | null;
}

export function deriveLeagueSyncState(league: LeagueSyncRow, now: number) {
  const code = league.last_sync_error_code;
  if (code === 'needs_reauth') return 'needs_reauth';
  if (code) return 'error';
  if (!getFantasyProvider(league.platform, league.user_id)?.supportsSync()) return 'ok';

  // The stored source tells us which cadence produced the lineup, including on an API cold start.
  const interval =
    league.lineup_source === 'roster_fallback' ? DAILY_SYNC_INTERVAL_MS : LINEUP_POLL_INTERVAL_MS;
  if (!league.last_synced_at || now - Date.parse(league.last_synced_at) > 2 * interval) {
    return 'stale';
  }
  return 'ok';
}
