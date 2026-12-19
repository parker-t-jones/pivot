import { ScrollView } from 'react-native';
import type { LeagueTeams } from '../lib/leagues';
import { ListRow } from './ListRow';

export function LeagueTeamPicker({
  teams,
  onSelect,
}: {
  teams: LeagueTeams['teams'];
  onSelect: (id: string) => void;
}) {
  return (
    <ScrollView>
      {teams.map((team) => (
        <ListRow
          key={team.team_id}
          title={team.name}
          {...(team.owner_display_name ? { subtitle: team.owner_display_name } : {})}
          onPress={() => onSelect(team.team_id)}
        />
      ))}
    </ScrollView>
  );
}
