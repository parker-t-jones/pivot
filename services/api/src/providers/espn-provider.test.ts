import { readFileSync } from 'node:fs';
import { it, expect, vi, afterEach } from 'vitest';
import { EspnProvider } from './espn-provider.js';
import type { EspnLeague } from './espn-client.js';

function fixture(name: string) {
  return JSON.parse(
    readFileSync(new URL('./__fixtures__/espn/espn-' + name + '.json', import.meta.url), 'utf8'),
  ) as { status: number; body: EspnLeague };
}
const input = { externalLeagueId: '123', externalRosterId: '1', seasonYear: 2026, week: 14 };
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
function replay() {
  const { body } = fixture('public-league-week14');
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(body)),
  );
  return body;
}
it('replays every verified slot and keeps bench and IR out of starters and opponents', async () => {
  const body = replay();
  const log = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  const warn = vi.fn();
  const provider = new EspnProvider(warn);
  const snapshot = await provider.fetchLeagueSnapshot(input);
  expect(snapshot.teams).toHaveLength(12);
  expect(snapshot.matchups).toHaveLength(6);
  const seen = new Set<number>();
  const labels: Record<number, string> = {
    0: 'QB',
    2: 'RB',
    3: 'FLEX',
    4: 'WR',
    5: 'FLEX',
    6: 'TE',
    17: 'K',
    20: 'BN',
    21: 'IR',
  };
  for (const match of body.schedule)
    for (const side of [match.home, match.away]) {
      if (!side?.rosterForCurrentScoringPeriod) throw Error('Missing fixture roster');
      const externalRosterId = String(side.teamId);
      const lineup = await provider.fetchLineup({ ...input, externalRosterId });
      expect(lineup.opponentSlots.length).toBeGreaterThan(0);
      expect(lineup.opponentSlots.some((s) => s.slotType === 'bench')).toBe(false);
      for (const entry of side.rosterForCurrentScoringPeriod.entries) {
        const id = entry.lineupSlotId;
        seen.add(id);
        const slot = lineup.slots.find((s) => s.externalPlayerId === String(entry.playerId));
        if (id === 16) expect(slot).toBeUndefined();
        else
          expect(slot).toMatchObject({
            positionInLineup: labels[id],
            slotType: [20, 21].includes(id) ? 'bench' : [3, 5].includes(id) ? 'flex' : 'starter',
          });
      }
      expect(snapshot.starters[externalRosterId]).toEqual(
        lineup.slots.filter((s) => s.slotType !== 'bench'),
      );
    }
  expect(seen.size).toBe(10);
  expect(log).toHaveBeenCalledWith(expect.stringContaining('D/ST'), '123');
  expect(warn).not.toHaveBeenCalled();
  const roster = await provider.fetchRosterPlayers(input);
  expect(roster).toEqual(
    body.teams
      .find((t) => t.id === 1)
      ?.roster?.entries.filter((e) => ![16, 20, 21].includes(e.lineupSlotId))
      .map((e) => String(e.playerId)),
  );
});
it('keeps an unknown QB slot as flex and reports once per league and slot', async () => {
  const body = replay();
  const side = body.schedule[0]?.home;
  const qb = side?.rosterForCurrentScoringPeriod?.entries.find((e) => e.lineupSlotId === 0);
  if (!qb) throw Error('Missing QB');
  qb.lineupSlotId = 23;
  const warn = vi.fn();
  const provider = new EspnProvider(warn);
  for (let i = 0; i < 2; i++) {
    const snapshot = await provider.fetchLeagueSnapshot(input);
    expect(snapshot.starters[String(side?.teamId)]).toContainEqual({
      slotType: 'flex',
      positionInLineup: 'FLEX',
      externalPlayerId: String(qb.playerId),
    });
  }
  expect(warn).toHaveBeenCalledExactlyOnceWith(expect.any(String), { leagueId: '123', slotId: 23 });
  await provider.fetchLeagueSnapshot({ ...input, externalLeagueId: '456' });
  expect(warn).toHaveBeenCalledTimes(2);
});
it('maps the private fixture without sending credentials', async () => {
  const { body, status } = fixture('private-league-401');
  const request = vi.fn(async () => Response.json(body, { status }));
  vi.stubGlobal('fetch', request);
  await expect(new EspnProvider().fetchLineup(input)).rejects.toMatchObject({
    statusCode: 403,
    code: 'espn_league_private',
  });
  expect(request).toHaveBeenCalledWith(
    expect.any(URL),
    expect.objectContaining({ credentials: 'omit' }),
  );
});
