import { teamName } from './teamColors';
import { isDefensePosition, type TeamRef } from './teamDisplay';

export interface NamedPlayer {
  first_name: string;
  last_name: string;
  position: string;
  team: Pick<TeamRef, 'abbreviation' | 'name'> | null;
}

/**
 * The name a user sees for a player row. Team defense rows are stored with an empty first name
 * and the last name "Defense", so they would read " Defense" with no team. They read
 * "{nickname} D/ST" instead ("Bills D/ST"), matching the Now Active reason chip. With no team
 * attached, a defense falls back to "D/ST".
 */
export function playerDisplayName(player: NamedPlayer): string {
  if (isDefensePosition(player.position)) {
    const abbreviation = player.team?.abbreviation ?? '';
    const nickname = teamName(abbreviation) ?? player.team?.name?.trim() ?? '';
    return nickname ? `${nickname} D/ST` : 'D/ST';
  }
  return `${player.first_name} ${player.last_name}`.trim();
}
