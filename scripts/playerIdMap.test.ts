import { afterEach, expect, it, vi } from 'vitest';
import { downloadPlayerIds, mergePlayerIds, parsePlayerIds } from './playerIdMap.js';

const parse = (body: string) => parsePlayerIds('sleeper_id,name,espn_id,yahoo_id\n' + body);
const player = (
  sleeper_id: string,
  espn_id: string | null = null,
  yahoo_id: string | null = null,
) => ({ sleeper_id, espn_id, yahoo_id });

it('joins by normalized Sleeper ID, fills each gap independently and leaves inputs intact', () => {
  const rows = [player('1', '9'), player('2', null, '8'), player('3')];
  const ids = parse('2.0,"Last, First",42.0,99\n1,A,77,66.0\n4,B,1,2');
  expect(mergePlayerIds(rows, ids).rows).toEqual([
    player('1', '9', '66'),
    player('2', '42', '8'),
    player('3'),
  ]);
  expect(rows[0]?.yahoo_id).toBeNull();
});

it('ignores missing or invalid IDs', () => {
  const rows = [player('1'), player('2'), player('3')];
  expect(mergePlayerIds(rows, parse('1,A,NA,\n2,B,,NA\n3,C,0,1.5\nNA,D,1,2')).rows).toEqual(rows);
});

it('reserves later Sleeper values and counts existing duplicate assignments without changing them', () => {
  const rows = [player('1'), player('2', '7', '8'), player('3', '7'), player('4', '7')];
  const result = mergePlayerIds(rows, parse('1,A,7,8'));
  expect(result.rows).toEqual(rows);
  expect(result.warnings).toEqual([
    expect.stringContaining('espn_id=7'),
    expect.stringContaining('yahoo_id=8'),
  ]);
  expect(result.coverage).toEqual([
    { provider: 'espn_id', before: 3, after: 3, added: 0, duplicates: 2 },
    { provider: 'yahoo_id', before: 1, after: 1, added: 0, duplicates: 0 },
  ]);
});

it('skips and reports IDs already filled in this run', () => {
  const result = mergePlayerIds([player('1'), player('2')], parse('1,A,7,8\n2,B,7.0,8'));
  expect(result.rows).toEqual([player('1', '7', '8'), player('2')]);
  expect(result.warnings).toHaveLength(2);
  expect(result.coverage[0]).toMatchObject({ before: 0, after: 1, added: 1, duplicates: 0 });
});

it('allows repeat fills only for the sole stored owner', () => {
  const result = mergePlayerIds([player('1')], parse('1,A,7,8'), [
    player('1', '7', '8'),
    player('9', null, '8'),
  ]);
  expect(result.rows).toEqual([player('1', '7')]);
  expect(result.warnings).toHaveLength(1);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it.each(['network', 'http', 'malformed'])(
  'warns and uses Sleeper alone on %s failure',
  async (failure) => {
    vi.stubGlobal('fetch', async () => {
      if (failure === 'network') throw new Error('offline');
      return new Response('invalid', { status: failure === 'http' ? 503 : 200 });
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const rows = [player('1', '2')];
    expect(mergePlayerIds(rows, await downloadPlayerIds()).rows).toEqual(rows);
    expect(warn).toHaveBeenCalledOnce();
  },
);
