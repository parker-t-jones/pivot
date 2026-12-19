import { captureWarning } from '@pivot/shared';
import { ApiError } from '../lib/errors.js';
import { firstWarning, readLeague, type EspnLeague } from './espn-client.js';
import type {
  FantasyProvider,
  FetchLineupInput,
  FetchRosterPlayersInput,
  FetchLeagueSnapshotInput,
  LeagueSnapshot,
  NormalizedLineupSlot,
} from './fantasy-provider.js';

type Team = EspnLeague['teams'][number];
const positions: Record<number, string> = {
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
function teamFor(league: EspnLeague, id: string) {
  const team = league.teams.find((t) => String(t.id) === id);
  if (!team)
    throw new ApiError(404, 'espn_team_not_found', 'We could not find that team in this league.');
  return team;
}
function teamsOf(league: EspnLeague) {
  const owners = new Map(league.members.map((m) => [m.id, m.displayName]));
  return league.teams.map((t) => ({
    externalTeamId: String(t.id),
    name: t.name,
    ownerExternalId: t.primaryOwner ?? null,
    ownerDisplayName: owners.get(t.primaryOwner ?? '')?.trim() || null,
  }));
}

export class EspnProvider implements FantasyProvider {
  readonly platform = 'espn';
  readonly externalIdKind = 'espn';
  private warned = new Set<string>();
  constructor(private warn = captureWarning) {}
  supportsSync() {
    return true;
  }
  private async checkSlots(id: string, rosters: Iterable<Team['roster']>) {
    for (const roster of rosters)
      for (const { lineupSlotId: slot } of roster?.entries ?? []) {
        const key = id + ':' + slot;
        if (slot === 16 || positions[slot] || this.warned.has(key)) continue;
        this.warned.add(key);
        try {
          if (await firstWarning(key))
            this.warn('Unknown ESPN lineup slot treated as flex', { leagueId: id, slotId: slot });
        } catch {
          this.warned.delete(key);
          console.warn('[espn-fantasy] Could not report unknown slot', key);
        }
      }
  }
  private slots(id: string, roster: Team['roster']): NormalizedLineupSlot[] {
    const slots: NormalizedLineupSlot[] = [];
    for (const { playerId, lineupSlotId: slot } of roster?.entries ?? []) {
      if (slot === 16) {
        console.info('[espn-fantasy] Dropped D/ST', id);
        continue;
      }
      const position = positions[slot] ?? 'FLEX';
      slots.push({
        externalPlayerId: String(playerId),
        positionInLineup: position,
        slotType: position === 'FLEX' ? 'flex' : slot === 20 || slot === 21 ? 'bench' : 'starter',
      });
    }
    return slots;
  }
  async listTeams(id: string, season: number) {
    const league = await readLeague(id, season);
    return {
      league: { name: league.settings.name, season: league.seasonId },
      teams: teamsOf(league).map((t) => ({
        team_id: t.externalTeamId,
        name: t.name,
        owner_display_name: t.ownerDisplayName,
      })),
    };
  }
  async resolveLeagueConnection(id: string, teamId: string, season: number) {
    const league = await readLeague(id, season);
    const team = teamFor(league, teamId);
    return {
      externalLeagueId: id,
      externalRosterId: String(team.id),
      externalOwnerId: team.primaryOwner ?? null,
      name: league.settings.name,
      seasonYear: league.seasonId,
    };
  }
  async fetchRosterPlayers({
    externalLeagueId: id,
    externalRosterId,
    seasonYear,
  }: FetchRosterPlayersInput) {
    const team = teamFor(await readLeague(id, seasonYear), externalRosterId);
    await this.checkSlots(id, [team.roster]);
    return this.slots(id, team.roster)
      .filter((s) => s.slotType !== 'bench')
      .map((s) => s.externalPlayerId);
  }
  private async weekly({ externalLeagueId: id, week, seasonYear }: FetchLeagueSnapshotInput) {
    const league = await readLeague(id, seasonYear, week);
    const matchups: LeagueSnapshot['matchups'] = [];
    const rosters = new Map(league.teams.map((t) => [String(t.id), t.roster]));
    for (const { home, away, id: matchId, matchupPeriodId } of league.schedule) {
      if (matchupPeriodId !== week) continue;
      for (const side of [home, away])
        if (side?.rosterForCurrentScoringPeriod)
          rosters.set(String(side.teamId), side.rosterForCurrentScoringPeriod);
      if (home && away)
        matchups.push({
          matchupId: String(matchId),
          teamIds: [String(home.teamId), String(away.teamId)],
        });
    }
    await this.checkSlots(id, rosters.values());
    const slots = (team: string) => this.slots(id, rosters.get(team));
    const starters = (team: string) => slots(team).filter((s) => s.slotType !== 'bench');
    return { league, matchups, slots, starters };
  }
  async fetchLineup(input: FetchLineupInput) {
    const { league, matchups, slots, starters } = await this.weekly(input);
    const team = input.externalRosterId;
    teamFor(league, team);
    const opponent = matchups
      .find((m) => m.teamIds.includes(team))
      ?.teamIds.find((t) => t !== team);
    return {
      slots: slots(team),
      opponentSlots: opponent ? starters(opponent) : [],
      opponentTeamName: opponent ? teamFor(league, opponent).name : null,
    };
  }
  async fetchLeagueSnapshot(input: FetchLeagueSnapshotInput): Promise<LeagueSnapshot> {
    const { league, matchups, starters } = await this.weekly(input);
    const teams = teamsOf(league);
    return {
      teams,
      matchups,
      starters: Object.fromEntries(
        teams.map((t) => [t.externalTeamId, starters(t.externalTeamId)]),
      ),
    };
  }
}
