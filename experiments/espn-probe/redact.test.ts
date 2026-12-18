import { describe, expect, it } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import { createPseudonym, pseudonym, redactResponse } from './redact.js';

describe('redactResponse', () => {
  it('pseudonymizes names and matches owner, member, and league references across views', () => {
    const league = '987654';
    const swid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    const owner = '{' + swid.toUpperCase() + '}';
    const token = pseudonym(swid);
    const body = {
      id: Number(league),
      settings: { name: 'Sample League' },
      members: [{ id: owner, firstName: 'Sample', lastName: 'Owner', displayName: 'ExampleUser' }],
      teams: [
        {
          id: 1,
          name: 'Sample Team',
          location: 'Sample City',
          nickname: 'Sample Nickname',
          primaryOwner: owner,
          owners: [swid],
          roster: {
            entries: [
              {
                lineupSlotId: 23,
                playerPoolEntry: {
                  player: {
                    id: 123,
                    fullName: 'Sample Player',
                    defaultPositionId: 2,
                  },
                },
              },
            ],
          },
        },
      ],
      lookup: { [owner]: 1, [league]: true },
    };
    const result = redactResponse(body, league);
    expect(result).toEqual({
      id: pseudonym(league),
      settings: { name: pseudonym(body.settings.name) },
      members: [
        {
          id: token,
          firstName: pseudonym('Sample'),
          lastName: pseudonym('Owner'),
          displayName: pseudonym('ExampleUser'),
        },
      ],
      teams: [
        {
          id: 1,
          name: pseudonym('Sample Team'),
          location: pseudonym('Sample City'),
          nickname: pseudonym('Sample Nickname'),
          primaryOwner: token,
          owners: [token],
          roster: {
            entries: [
              {
                lineupSlotId: 23,
                playerPoolEntry: {
                  player: {
                    id: 123,
                    fullName: pseudonym('Sample Player'),
                    defaultPositionId: 2,
                  },
                },
              },
            ],
          },
        },
      ],
      lookup: { [token]: 1, [pseudonym(league)]: true },
    });
    expect(redactResponse({ leagueId: league, ownerIds: [42], swid }, league)).toEqual({
      leagueId: pseudonym(league),
      ownerIds: [pseudonym(42)],
      swid: token,
    });
  });

  it('retains a known error message and redacts unknown error text and credential-like fields', () => {
    const safe = 'You are not authorized to view this league.';
    const unknown = 'League 987654 belongs to Sample Owner';
    expect(
      redactResponse({ messages: [safe, unknown], espn_s2: 'sample-token' }, '987654'),
    ).toEqual({
      messages: [safe, pseudonym(unknown)],
      espn_s2: pseudonym('sample-token'),
    });
    expect(redactResponse(unknown, '987654')).toBe(pseudonym(unknown));
  });

  it('uses a secret per-run key so aliases cannot be recovered by hashing candidate IDs', () => {
    const league = '123456';
    const unkeyed = 'redacted-' + createHash('sha256').update(league).digest('hex').slice(0, 24);
    expect(pseudonym(league)).not.toBe(unkeyed);
    expect(pseudonym(league)).toBe(pseudonym(league));

    const runA = createPseudonym(randomBytes(32));
    const runB = createPseudonym(randomBytes(32));
    expect(runA(league)).toBe(runA(league));
    expect(runA(league)).not.toBe(runB(league));

    const output = JSON.stringify(redactResponse({ id: Number(league), leagueId: league }, league));
    expect(output).not.toContain(league);
  });
});
