import { z } from 'zod';
import { ApiError } from '../lib/errors.js';
import { InMemoryUsageCounter, type UsageCounter } from '../lib/slipImport/quota.js';

const roster = z.object({
  entries: z.array(z.object({ playerId: z.number().int(), lineupSlotId: z.number().int() })),
});
const side = z.object({ teamId: z.number(), rosterForCurrentScoringPeriod: roster.nullish() });
const leagueSchema = z.object({
  seasonId: z.number(),
  settings: z.object({ name: z.string() }),
  members: z.array(z.object({ id: z.string(), displayName: z.string().nullish() })).default([]),
  teams: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      primaryOwner: z.string().nullish(),
      roster: roster.nullish(),
    }),
  ),
  schedule: z
    .array(
      z.object({
        id: z.number(),
        matchupPeriodId: z.number(),
        home: side.nullish(),
        away: side.nullish(),
      }),
    )
    .default([]),
});
export type EspnLeague = z.infer<typeof leagueSchema>;

export function espnEnabled(userId?: string) {
  const ids = (process.env['FEATURE_ESPN'] ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id && id !== 'off');
  return userId === undefined ? ids.length > 0 : ids.includes(userId);
}

let counter: UsageCounter = new InMemoryUsageCounter();
export function configureEspnCounter(shared: UsageCounter) {
  counter = shared;
}

export async function readLeague(id: string, season = new Date().getUTCFullYear(), week?: number) {
  if ((await counter.increment('espn:fantasy:requests', 60)) > 120)
    throw new ApiError(429, 'espn_rate_limit', 'Please try again in a minute.');
  const url = new URL(
    'https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/' +
      season +
      '/segments/0/leagues/' +
      encodeURIComponent(id),
  );
  for (const view of ['mSettings', 'mTeam', 'mRoster', 'mMatchup'])
    url.searchParams.append('view', view);
  if (week) url.searchParams.set('scoringPeriodId', String(week));
  try {
    const response = await fetch(url, {
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    console.info('[espn-fantasy] HTTP', response.status);
    if (response.status === 401 || response.status === 403)
      throw new ApiError(403, 'espn_league_private', 'This ESPN league is private.');
    if (response.status === 404)
      throw new ApiError(404, 'espn_league_not_found', 'We could not find this ESPN league.');
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return leagueSchema.parse(await response.json());
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(
      502,
      'espn_api_error',
      'Pivot could not read the ESPN league. Please try again.',
    );
  }
}

let claim: ((key: string) => Promise<number>) | undefined;
export function configureEspnClaims(fn: (key: string) => Promise<number>) {
  claim = fn;
}
export async function firstWarning(key: string) {
  return !claim || (await claim('espn:fantasy:warning:' + key)) === 1;
}
