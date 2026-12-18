import { createHmac, randomBytes } from 'node:crypto';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/**
 * Builds a keyed pseudonym function. ESPN league IDs are small integers and names are guessable,
 * so an unkeyed hash could be reversed by brute force. HMAC with a secret key keeps aliases stable
 * within one run (so references still line up) but unrecoverable from committed fixtures.
 */
export function createPseudonym(key: Buffer): (value: string | number) => string {
  return (value) =>
    'redacted-' +
    createHmac('sha256', key).update(String(value).toLowerCase()).digest('hex').slice(0, 24);
}

// A fresh key per process, held only in memory: never written to fixtures, logs, or the summary.
export const pseudonym = createPseudonym(randomBytes(32));

export function isObject(value: Json | undefined): value is Record<string, Json> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const safeErrorMessages = new Set([
  'you are not authorized to view this league.',
  'the request has been blocked.',
]);
const ownerFields = /^(?:primaryOwner(?:Id)?|owners?|(?:owner|member)_?Ids?|swid|espn_s2)$/i;
const leagueFields = /^league_?ids?$/i;
const numericSportsFields =
  /^(?:lineupSlotId|defaultPositionId|playerId|teamId|matchupPeriodId|scoringPeriodId|seasonId)$/;
const guid = /^\{?([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\}?$/i;

export function redactResponse(body: Json, leagueId: string): Json {
  function visit(value: Json, path: string[], sensitive = false): Json {
    if (Array.isArray(value)) return value.map((item) => visit(item, path, sensitive));
    if (isObject(value)) {
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => {
          const identifier = guid.exec(key)?.[1];
          const redactedKey = identifier || key === leagueId ? pseudonym(identifier ?? key) : key;
          const isLeagueOrOwner =
            ownerFields.test(key) ||
            leagueFields.test(key) ||
            (key === 'id' && (path.length === 0 || path.at(-1) === 'members'));
          return [redactedKey, visit(item, [...path, key], sensitive || isLeagueOrOwner)];
        }),
      );
    }
    if (typeof value === 'string') {
      // Unknown text can include names or IDs even when ESPN changes the containing field.
      const field = path.at(-1);
      if (!sensitive && field && numericSportsFields.test(field) && /^-?\d+$/.test(value))
        return value;
      if (
        !sensitive &&
        (field === 'message' || field === 'messages') &&
        safeErrorMessages.has(value.toLowerCase())
      )
        return value;
      return pseudonym(guid.exec(value)?.[1] ?? value);
    }
    if ((sensitive || /name$/i.test(path.at(-1) ?? '')) && typeof value === 'number')
      return pseudonym(value);
    return value;
  }
  return visit(body, []);
}
