import { parse } from 'csv-parse/sync';

const url = 'https://raw.githubusercontent.com/dynastyprocess/data/master/files/db_playerids.csv';
const providers = ['espn_id', 'yahoo_id'] as const;
type Provider = (typeof providers)[number];
export type PlayerIds = Record<Provider | 'sleeper_id', string | null>;

function normalize(value: string | undefined): string | null {
  const id = value?.trim().replace(/\.0$/, '');
  return id && /^[1-9]\d*$/.test(id) ? id : null;
}

export function parsePlayerIds(csv: string) {
  const records: Record<string, string>[] = parse(csv, {
    columns: true,
    bom: true,
    skip_empty_lines: true,
  });
  const first = records[0];
  if (!first || !['sleeper_id', ...providers].every((key) => Object.hasOwn(first, key))) {
    throw new Error('Missing DynastyProcess player ID columns or data');
  }
  const ids = new Map<string, Pick<PlayerIds, Provider>>();
  for (const record of records) {
    const sleeper = normalize(record['sleeper_id']);
    if (sleeper)
      ids.set(sleeper, {
        espn_id: normalize(record['espn_id']),
        yahoo_id: normalize(record['yahoo_id']),
      });
  }
  return ids;
}

export async function downloadPlayerIds() {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return parsePlayerIds(await response.text());
  } catch (error) {
    console.warn('DynastyProcess ID map unavailable. Seeding from Sleeper alone.', error);
    return new Map<string, Pick<PlayerIds, Provider>>();
  }
}

export function mergePlayerIds<T extends PlayerIds & { sleeper_id: string }>(
  players: readonly T[],
  ids: ReturnType<typeof parsePlayerIds>,
  stored: readonly PlayerIds[] = [],
) {
  const rows = players.map((player) => ({ ...player }));
  const warnings: string[] = [];
  const coverage = providers.map((provider) => {
    // Reserve all Sleeper values before considering fills, even across upsert batches.
    const owners = new Map<string, string | null>();
    let before = 0;
    let duplicates = 0;
    for (const row of rows) {
      const id = row[provider];
      if (!id) continue;
      before++;
      if (owners.has(id)) duplicates++;
      owners.set(id, row.sleeper_id);
    }
    // A stored ID may be reused by its sole owner on a repeat seed.
    for (const row of stored) {
      const id = row[provider];
      if (!id) continue;
      if (!owners.has(id)) owners.set(id, row.sleeper_id);
      else if (owners.get(id) !== row.sleeper_id) owners.set(id, null);
    }
    let added = 0;
    for (const row of rows) {
      if (row[provider] !== null) continue;
      const id = ids.get(row.sleeper_id)?.[provider];
      if (!id) continue;
      if (owners.has(id) && owners.get(id) !== row.sleeper_id) {
        warnings.push(
          `Skipping DynastyProcess ${provider}=${id} for sleeper_id=${row.sleeper_id}: already held by another player`,
        );
        continue;
      }
      owners.set(id, row.sleeper_id);
      row[provider] = id;
      added++;
    }
    return { provider, before, after: before + added, added, duplicates };
  });
  return { rows, warnings, coverage };
}
