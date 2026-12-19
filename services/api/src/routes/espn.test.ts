import Fastify from 'fastify';
import { validatorCompiler, serializerCompiler } from 'fastify-type-provider-zod';
import { afterEach, it, vi, expect } from 'vitest';
import { apiErrorHandler } from '../lib/errors.js';
import { InMemoryLineupCache } from '../cache/in-memory.js';
import { fakeNflStateSource } from '../lib/nflStateSource.test-helper.js';
import leaguesRoutes from './leagues.js';
vi.mock('../lib/watched-leagues.js', () => ({ onLeagueConnected: vi.fn() }));
vi.mock('../lib/lineup-sync.js', () => ({
  getLineupSyncContext: vi.fn(),
  syncLeagueLineup: vi.fn(),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
const post = {
  method: 'POST',
  url: '/leagues/espn',
  payload: { league_id: '123', team_id: '1' },
} as const;
const url = '/espn/leagues/123/teams';
async function setup(status = 200, count = 0, race = false, existing = false) {
  vi.stubEnv('FEATURE_ESPN', 'u1');
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json(
        { seasonId: 2026, settings: { name: 'League' }, teams: [{ id: 1, name: 'Team' }] },
        { status },
      ),
    ),
  );
  const app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(apiErrorHandler);
  app.decorate('authenticate', async (request) => {
    request.user = { id: 'u1', email: 'test@example.org' };
  });
  app.decorate('lineupCache', new InMemoryLineupCache());
  app.decorate('nflStateSource', fakeNflStateSource());
  const insert = vi.fn(() => ({
    select: () => ({
      single: () => (race ? { error: { code: '23505' } } : { data: { id: 'new' } }),
    }),
  }));
  const update = vi.fn(() => ({
    eq: () => ({ select: () => ({ single: () => ({ data: { id: 'existing' } }) }) }),
  }));
  const db = {
    from: (table: string) => ({
      count,
      update,
      insert,
      select() {
        return this;
      },
      eq() {
        return this;
      },
      maybeSingle: () => ({ data: table === 'leagues' && existing ? { id: 'existing' } : null }),
      single: () => ({
        data:
          table === 'users' ? { subscription_tier: 'free' } : { id: 'existing', platform: 'espn' },
      }),
    }),
  };
  app.decorate('supabase', db as unknown as typeof app.supabase);
  await app.register(leaguesRoutes);
  return { app, insert, update };
}
it('hides both endpoints for users outside the allowlist', async () => {
  const { app } = await setup();
  vi.stubEnv('FEATURE_ESPN', 'u2');
  expect((await app.inject(url)).statusCode).toBe(404);
  expect((await app.inject(post)).statusCode).toBe(404);
  expect(fetch).not.toHaveBeenCalled();
});
it.each([401, 403])('reports private leagues on HTTP %s', async (status) => {
  const { app, insert } = await setup(status);
  for (const result of [await app.inject(url), await app.inject(post)]) {
    expect(result.statusCode).toBe(403);
    expect(result.json().error.code).toBe('espn_league_private');
  }
  expect(insert).not.toHaveBeenCalled();
});
it('enforces the free cap', async () => {
  const { app, insert } = await setup(200, 99);
  const result = await app.inject(post);
  expect(result.statusCode).toBe(403);
  expect(result.json().error.code).toBe('league_limit_free');
  expect(insert).not.toHaveBeenCalled();
});
it('lists teams without writing and recovers a 23505 race', async () => {
  const { app, insert } = await setup(200, 0, true);
  expect((await app.inject(url)).json()).toEqual({
    league: { season: 2026, name: 'League' },
    teams: [{ team_id: '1', name: 'Team', owner_display_name: null }],
  });
  expect(insert).not.toHaveBeenCalled();
  const result = await app.inject(post);
  expect(result.statusCode).toBe(201);
  expect(result.json().league_id).toBe('existing');
  expect(insert).toHaveBeenCalledWith(
    expect.objectContaining({ platform: 'espn', external_roster_id: '1' }),
  );
});
it('updates the selected team on reconnect even at the free cap', async () => {
  const { app, insert, update } = await setup(200, 99, false, true);
  const response = await app.inject(post);
  expect(response.statusCode).toBe(201);
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ external_roster_id: '1' }));
  expect(insert).not.toHaveBeenCalled();
});
it('distinguishes a missing league from a private one', async () => {
  const { app } = await setup(404);
  const response = await app.inject(url);
  expect(response.statusCode).toBe(404);
  expect(response.json().error.code).toBe('espn_league_not_found');
});
