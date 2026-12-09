import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isObject, pseudonym, redactResponse, type Json } from './redact.js';

const endpoint = 'https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl';
const views = ['mSettings', 'mTeam', 'mRoster', 'mMatchup'];
const fixtureDir = resolve('services/api/src/providers/__fixtures__/espn');
const outDir = resolve('experiments/espn-probe/out');
const positiveInteger = /^[1-9][0-9]*$/;

function shape(value: Json | undefined): Record<string, string[]> {
  const types = new Map<string, Set<string>>();
  function record(item: Json | undefined, path: string) {
    const type = item === null ? 'null' : Array.isArray(item) ? 'array' : typeof item;
    const seen = types.get(path) ?? new Set<string>();
    seen.add(type);
    types.set(path, seen);
    if (Array.isArray(item)) {
      for (const entry of item) record(entry, path + '[]');
    } else if (isObject(item)) {
      for (const [key, field] of Object.entries(item)) record(field, path + '.' + key);
    }
  }
  record(value, '$');
  return Object.fromEntries(
    [...types]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([path, seen]) => [path, [...seen].sort()]),
  );
}

function rosterSlots(body: Json) {
  const slots: {
    path: string;
    lineupSlotId: number | string;
    playerId: Json;
    defaultPositionId: Json;
    starterInferred: boolean | null;
  }[] = [];

  function visit(value: Json, path: string) {
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, path + '[' + index + ']'));
    } else if (isObject(value)) {
      const slot = value['lineupSlotId'];
      if (
        (typeof slot === 'number' || typeof slot === 'string') &&
        /\.entries\[\d+\]$/.test(path)
      ) {
        const poolEntry = value['playerPoolEntry'];
        const player = isObject(poolEntry) ? poolEntry['player'] : undefined;
        const position = isObject(player) ? player['defaultPositionId'] : undefined;
        const slotNumber = Number(slot);
        let starterInferred: boolean | null = null;
        if (slotNumber === 20 || slotNumber === 21) starterInferred = false;
        if (
          (Number.isInteger(slotNumber) && slotNumber >= 0 && slotNumber <= 19) ||
          slotNumber === 23
        ) {
          starterInferred = true;
        }
        slots.push({
          path,
          lineupSlotId: slot,
          playerId: value['playerId'] ?? (isObject(player) ? player['id'] : null) ?? null,
          defaultPositionId: position ?? null,
          starterInferred,
        });
      }
      for (const [key, field] of Object.entries(value)) visit(field, path + '.' + key);
    }
  }
  visit(body, '$');
  return slots;
}

function describe(body: Json) {
  const league = isObject(body) ? body : {};
  const schedule = league['schedule'];
  return {
    topLevelKeys: Object.keys(league).sort(),
    teamsShape: shape(league['teams']),
    rosterSlots: rosterSlots(body),
    scheduleShape: shape(schedule),
    pairings: Array.isArray(schedule)
      ? schedule.filter(isObject).map((matchup) => {
          const home = matchup['home'];
          const away = matchup['away'];
          return {
            id: matchup['id'] ?? null,
            matchupPeriodId: matchup['matchupPeriodId'] ?? null,
            homeTeamId: isObject(home) ? (home['teamId'] ?? null) : null,
            awayTeamId: isObject(away) ? (away['teamId'] ?? null) : null,
          };
        })
      : [],
  };
}

async function probe(season: string, week: string, leagueIds: string[]) {
  await Promise.all([mkdir(fixtureDir, { recursive: true }), mkdir(outDir, { recursive: true })]);
  const summary = [
    '# ESPN league probe',
    '',
    'Season ' + season + ', scoring period ' + week + '.',
    '',
    'Starter inference treats slots 20 and 21 as non-starting, and 0–19 and 23 as starting. ' +
      'All other slots are unknown. Position IDs are the separate ESPN player default-position codes.',
  ];
  let readableLeagues = 0;
  let requestFailures = 0;

  for (const leagueId of leagueIds) {
    const alias = pseudonym(leagueId);
    let readable = false;
    for (const requestedViews of [...views.map((view) => [view]), views]) {
      const label = requestedViews.length === 1 ? requestedViews[0] : 'combined';
      const filename = [season, 'week' + week, alias, label].join('-') + '.json';
      const url = new URL(endpoint + '/seasons/' + season + '/segments/0/leagues/' + leagueId);
      url.searchParams.set('scoringPeriodId', week);
      for (const view of requestedViews) url.searchParams.append('view', view);

      summary.push('', '## ' + alias + ' / ' + label, '');
      let response: Response;
      let raw: string;
      try {
        response = await fetch(url, {
          method: 'GET',
          credentials: 'omit',
          redirect: 'manual',
          headers: { accept: 'application/json' },
          signal: AbortSignal.timeout(30_000),
        });
      } catch {
        requestFailures++;
        summary.push('Request failed before an HTTP response was available.');
        continue;
      }
      summary.push('HTTP ' + response.status + '.');
      try {
        raw = await response.text();
      } catch {
        requestFailures++;
        summary.push('Response body could not be read.');
        continue;
      }
      let parsed: Json;
      let bodyFormat: 'json' | 'text' | 'empty';
      try {
        parsed = JSON.parse(raw) as Json;
        bodyFormat = 'json';
      } catch {
        parsed = raw || null;
        bodyFormat = raw ? 'text' : 'empty';
      }

      const body = redactResponse(parsed, leagueId);
      await writeFile(
        resolve(fixtureDir, filename),
        JSON.stringify({ status: response.status, bodyFormat, body }, null, 2) + '\n',
      );
      summary.push(
        '',
        'Fixture `' + filename + '`.',
        '',
        '```json',
        JSON.stringify(describe(body), null, 2),
        '```',
      );
      readable ||=
        response.ok &&
        bodyFormat === 'json' &&
        isObject(parsed) &&
        String(parsed['id']) === leagueId;
    }
    if (readable) readableLeagues++;
  }
  summary.push(
    '',
    'Leagues with an HTTP-successful JSON response identifying the requested league in at least one view: ' +
      readableLeagues +
      ' / ' +
      leagueIds.length +
      '.',
    '',
  );
  await writeFile(resolve(outDir, 'summary.md'), summary.join('\n'));
  if (requestFailures) process.exitCode = 1;
  console.log('Wrote the probe summary to experiments/espn-probe/out/summary.md.');
}

async function main() {
  const usage =
    'Usage: pnpm exec tsx experiments/espn-probe/probe.ts --season YEAR --week WEEK LEAGUE_ID [LEAGUE_ID ...]';
  let args;
  try {
    args = parseArgs({
      options: { season: { type: 'string' }, week: { type: 'string' } },
      allowPositionals: true,
    });
  } catch {
    console.error(usage);
    process.exitCode = 1;
    return;
  }
  const { season, week } = args.values;
  if (
    !season ||
    !/^\d{4}$/.test(season) ||
    Number(season) < 2018 ||
    !week ||
    !positiveInteger.test(week) ||
    !args.positionals.length ||
    args.positionals.some((id) => !positiveInteger.test(id))
  ) {
    console.error(usage);
    process.exitCode = 1;
    return;
  }
  await probe(season, week, [...new Set(args.positionals)]);
}

void main().catch(() => {
  console.error('The probe could not complete. Check that the output directories are writable.');
  process.exitCode = 1;
});
