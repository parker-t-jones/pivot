export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      fantasy_league_snapshots: {
        Row: {
          external_league_id: string
          matchups: Json
          platform: string
          season_year: number
          week: number
        }
        Insert: {
          external_league_id: string
          matchups: Json
          platform: string
          season_year: number
          week: number
        }
        Update: {
          external_league_id?: string
          matchups?: Json
          platform?: string
          season_year?: number
          week?: number
        }
        Relationships: []
      }
      fantasy_league_teams: {
        Row: {
          external_league_id: string
          external_team_id: string
          name: string
          owner_display_name: string | null
          owner_external_id: string | null
          platform: string
          season_year: number
          starters: Json
          week: number
        }
        Insert: {
          external_league_id: string
          external_team_id: string
          name: string
          owner_display_name?: string | null
          owner_external_id?: string | null
          platform: string
          season_year: number
          starters: Json
          week: number
        }
        Update: {
          external_league_id?: string
          external_team_id?: string
          name?: string
          owner_display_name?: string | null
          owner_external_id?: string | null
          platform?: string
          season_year?: number
          starters?: Json
          week?: number
        }
        Relationships: [
          {
            foreignKeyName: "fantasy_league_teams_platform_external_league_id_season_ye_fkey"
            columns: ["platform", "external_league_id", "season_year", "week"]
            isOneToOne: false
            referencedRelation: "fantasy_league_snapshots"
            referencedColumns: [
              "platform",
              "external_league_id",
              "season_year",
              "week",
            ]
          },
        ]
      }
      flag_events: {
        Row: {
          delivered_at: string | null
          event_type: string
          fired_at: string
          game_id: string
          id: string
          priority_score: number
          push_attempts: number
          push_last_error: string | null
          push_next_attempt_at: string | null
          push_payload: Json | null
          push_status: string | null
          reasons: Json
          triggering_play_id: string | null
          user_action: string | null
          user_id: string
        }
        Insert: {
          delivered_at?: string | null
          event_type: string
          fired_at: string
          game_id: string
          id?: string
          priority_score: number
          push_attempts?: number
          push_last_error?: string | null
          push_next_attempt_at?: string | null
          push_payload?: Json | null
          push_status?: string | null
          reasons: Json
          triggering_play_id?: string | null
          user_action?: string | null
          user_id: string
        }
        Update: {
          delivered_at?: string | null
          event_type?: string
          fired_at?: string
          game_id?: string
          id?: string
          priority_score?: number
          push_attempts?: number
          push_last_error?: string | null
          push_next_attempt_at?: string | null
          push_payload?: Json | null
          push_status?: string | null
          reasons?: Json
          triggering_play_id?: string | null
          user_action?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "flag_events_game_id_fkey"
            columns: ["game_id"]
            isOneToOne: false
            referencedRelation: "games"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "flag_events_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      game_airings: {
        Row: {
          espn_media_name: string
          espn_type: string | null
          fetched_at: string
          game_id: string
          id: string
          market: string
          network: string
          source: string
        }
        Insert: {
          espn_media_name: string
          espn_type?: string | null
          fetched_at?: string
          game_id: string
          id?: string
          market: string
          network: string
          source: string
        }
        Update: {
          espn_media_name?: string
          espn_type?: string | null
          fetched_at?: string
          game_id?: string
          id?: string
          market?: string
          network?: string
          source?: string
        }
        Relationships: [
          {
            foreignKeyName: "game_airings_game_id_fkey"
            columns: ["game_id"]
            isOneToOne: false
            referencedRelation: "games"
            referencedColumns: ["id"]
          },
        ]
      }
      games: {
        Row: {
          away_score: number | null
          away_team_id: string
          home_score: number | null
          home_team_id: string
          id: string
          kickoff_confirmed: boolean
          scheduled_start: string
          season_type: string
          season_year: number
          sportradar_id: string | null
          status: string
          venue: string | null
          week: number
        }
        Insert: {
          away_score?: number | null
          away_team_id: string
          home_score?: number | null
          home_team_id: string
          id?: string
          kickoff_confirmed?: boolean
          scheduled_start: string
          season_type: string
          season_year: number
          sportradar_id?: string | null
          status: string
          venue?: string | null
          week: number
        }
        Update: {
          away_score?: number | null
          away_team_id?: string
          home_score?: number | null
          home_team_id?: string
          id?: string
          kickoff_confirmed?: boolean
          scheduled_start?: string
          season_type?: string
          season_year?: number
          sportradar_id?: string | null
          status?: string
          venue?: string | null
          week?: number
        }
        Relationships: [
          {
            foreignKeyName: "games_away_team_id_fkey"
            columns: ["away_team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "games_home_team_id_fkey"
            columns: ["home_team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      leagues: {
        Row: {
          created_at: string
          external_league_id: string | null
          external_owner_id: string | null
          external_roster_id: string | null
          fallback_roster: Json | null
          id: string
          last_sync_attempt_at: string | null
          last_sync_error_code: string | null
          last_synced_at: string | null
          lineup_source: string | null
          manual_lineup_week: number | null
          name: string
          platform: string
          season_year: number
          sport: string
          user_id: string
        }
        Insert: {
          created_at?: string
          external_league_id?: string | null
          external_owner_id?: string | null
          external_roster_id?: string | null
          fallback_roster?: Json | null
          id?: string
          last_sync_attempt_at?: string | null
          last_sync_error_code?: string | null
          last_synced_at?: string | null
          lineup_source?: string | null
          manual_lineup_week?: number | null
          name: string
          platform: string
          season_year: number
          sport?: string
          user_id: string
        }
        Update: {
          created_at?: string
          external_league_id?: string | null
          external_owner_id?: string | null
          external_roster_id?: string | null
          fallback_roster?: Json | null
          id?: string
          last_sync_attempt_at?: string | null
          last_sync_error_code?: string | null
          last_synced_at?: string | null
          lineup_source?: string | null
          manual_lineup_week?: number | null
          name?: string
          platform?: string
          season_year?: number
          sport?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "leagues_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      lineup_slots: {
        Row: {
          created_at: string
          id: string
          is_star: boolean
          league_id: string
          player_id: string
          position_in_lineup: string
          slot_type: string
          week: number
        }
        Insert: {
          created_at?: string
          id?: string
          is_star?: boolean
          league_id: string
          player_id: string
          position_in_lineup: string
          slot_type: string
          week: number
        }
        Update: {
          created_at?: string
          id?: string
          is_star?: boolean
          league_id?: string
          player_id?: string
          position_in_lineup?: string
          slot_type?: string
          week?: number
        }
        Relationships: [
          {
            foreignKeyName: "lineup_slots_league_id_fkey"
            columns: ["league_id"]
            isOneToOne: false
            referencedRelation: "leagues"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lineup_slots_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
        ]
      }
      pick_slips: {
        Row: {
          created_at: string
          id: string
          kind: string
          result: string | null
          season: number
          settled_at: string | null
          source: string
          user_id: string
          week: number
        }
        Insert: {
          created_at?: string
          id?: string
          kind?: string
          result?: string | null
          season: number
          settled_at?: string | null
          source?: string
          user_id: string
          week: number
        }
        Update: {
          created_at?: string
          id?: string
          kind?: string
          result?: string | null
          season?: number
          settled_at?: string | null
          source?: string
          user_id?: string
          week?: number
        }
        Relationships: [
          {
            foreignKeyName: "pick_slips_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      players: {
        Row: {
          active: boolean
          espn_id: string | null
          first_name: string
          id: string
          jersey_number: number | null
          last_name: string
          position: string
          sleeper_id: string | null
          sportradar_id: string | null
          team_id: string
          yahoo_id: string | null
        }
        Insert: {
          active?: boolean
          espn_id?: string | null
          first_name: string
          id?: string
          jersey_number?: number | null
          last_name: string
          position: string
          sleeper_id?: string | null
          sportradar_id?: string | null
          team_id: string
          yahoo_id?: string | null
        }
        Update: {
          active?: boolean
          espn_id?: string | null
          first_name?: string
          id?: string
          jersey_number?: number | null
          last_name?: string
          position?: string
          sleeper_id?: string | null
          sportradar_id?: string | null
          team_id?: string
          yahoo_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "players_team_id_fkey"
            columns: ["team_id"]
            isOneToOne: false
            referencedRelation: "teams"
            referencedColumns: ["id"]
          },
        ]
      }
      prime_event_gti: {
        Row: {
          game_id: string
          gti: string
          updated_at: string
        }
        Insert: {
          game_id: string
          gti: string
          updated_at?: string
        }
        Update: {
          game_id?: string
          gti?: string
          updated_at?: string
        }
        Relationships: []
      }
      stake_spent_slots: {
        Row: {
          created_at: string
          game_id: string
          season: number
          slot_kind: string
          slots: number
          stake_id: string
          user_id: string
          week: number
        }
        Insert: {
          created_at?: string
          game_id: string
          season: number
          slot_kind?: string
          slots?: number
          stake_id: string
          user_id: string
          week: number
        }
        Update: {
          created_at?: string
          game_id?: string
          season?: number
          slot_kind?: string
          slots?: number
          stake_id?: string
          user_id?: string
          week?: number
        }
        Relationships: [
          {
            foreignKeyName: "stake_spent_slots_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      stake_trigger_log: {
        Row: {
          code: string
          drive_key: string
          fired_at: string
          id: string
          kind: string
          stake_id: string
        }
        Insert: {
          code: string
          drive_key: string
          fired_at: string
          id?: string
          kind: string
          stake_id: string
        }
        Update: {
          code?: string
          drive_key?: string
          fired_at?: string
          id?: string
          kind?: string
          stake_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "stake_trigger_log_stake_id_fkey"
            columns: ["stake_id"]
            isOneToOne: false
            referencedRelation: "stakes"
            referencedColumns: ["id"]
          },
        ]
      }
      stakes: {
        Row: {
          condition: Json
          created_at: string
          game_id: string
          id: string
          /** Fantasy team name for OPPONENT_ROSTERED rows. Display only. */
          opponent_team_name: string | null
          /** Final result, written by the runner at game final. */
          result: string | null
          result_value: number | null
          season: number
          /** Lineup slot string (`RB1`, `FLEX`). Display only; null on ROSTERED rows. */
          slot_label: string | null
          /** Index in that week's opponent starters. Display only; null on ROSTERED rows. */
          slot_index: number | null
          settled_at: string | null
          /** Parlay this row is a leg of. */
          slip_id: string | null
          source: string
          source_ref: string | null
          subject: Json
          user_id: string
          week: number
          weight: number
        }
        Insert: {
          condition: Json
          created_at?: string
          game_id: string
          id?: string
          opponent_team_name?: string | null
          result?: string | null
          result_value?: number | null
          season: number
          settled_at?: string | null
          slip_id?: string | null
          slot_label?: string | null
          slot_index?: number | null
          source: string
          source_ref?: string | null
          subject: Json
          user_id: string
          week: number
          weight?: number
        }
        Update: {
          condition?: Json
          created_at?: string
          game_id?: string
          id?: string
          opponent_team_name?: string | null
          result?: string | null
          result_value?: number | null
          season?: number
          settled_at?: string | null
          slip_id?: string | null
          slot_label?: string | null
          slot_index?: number | null
          source?: string
          source_ref?: string | null
          subject?: Json
          user_id?: string
          week?: number
          weight?: number
        }
        Relationships: [
          {
            foreignKeyName: "stakes_slip_id_fkey"
            columns: ["slip_id"]
            isOneToOne: false
            referencedRelation: "pick_slips"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stakes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      teams: {
        Row: {
          abbreviation: string
          city: string
          conference: string
          division: string
          id: string
          name: string
          primary_color: string
          secondary_color: string
          sportradar_id: string | null
        }
        Insert: {
          abbreviation: string
          city: string
          conference: string
          division: string
          id?: string
          name: string
          primary_color: string
          secondary_color: string
          sportradar_id?: string | null
        }
        Update: {
          abbreviation?: string
          city?: string
          conference?: string
          division?: string
          id?: string
          name?: string
          primary_color?: string
          secondary_color?: string
          sportradar_id?: string | null
        }
        Relationships: []
      }
      user_app_presence: {
        Row: {
          detected_at: string
          has_subscription: boolean
          id: string
          service: string
          user_id: string
        }
        Insert: {
          detected_at?: string
          has_subscription: boolean
          id?: string
          service: string
          user_id: string
        }
        Update: {
          detected_at?: string
          has_subscription?: boolean
          id?: string
          service?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_app_presence_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      user_game_links: {
        Row: {
          created_at: string
          game_id: string
          updated_at: string
          url: string
          user_id: string
        }
        Insert: {
          created_at?: string
          game_id: string
          updated_at?: string
          url: string
          user_id: string
        }
        Update: {
          created_at?: string
          game_id?: string
          updated_at?: string
          url?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_game_links_game_id_fkey"
            columns: ["game_id"]
            isOneToOne: false
            referencedRelation: "games"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_game_links_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      web_push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          device_id: string
          endpoint: string
          last_success_at: string | null
          p256dh: string
          user_agent: string | null
          user_id: string
        }
        Insert: {
          auth: string
          created_at?: string
          device_id: string
          endpoint: string
          last_success_at?: string | null
          p256dh: string
          user_agent?: string | null
          user_id: string
        }
        Update: {
          auth?: string
          created_at?: string
          device_id?: string
          endpoint?: string
          last_success_at?: string | null
          p256dh?: string
          user_agent?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "web_push_subscriptions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      users: {
        Row: {
          created_at: string
          email: string
          expo_push_device_id: string | null
          expo_push_token: string | null
          id: string
          is_demo: boolean
          is_public_demo: boolean
          preferences: Json
          subscription_tier: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          email: string
          expo_push_device_id?: string | null
          expo_push_token?: string | null
          id: string
          is_demo?: boolean
          is_public_demo?: boolean
          preferences?: Json
          subscription_tier?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          email?: string
          expo_push_device_id?: string | null
          expo_push_token?: string | null
          id?: string
          is_demo?: boolean
          is_public_demo?: boolean
          preferences?: Json
          subscription_tier?: string
          updated_at?: string
        }
        Relationships: []
      }
      viewing_sessions: {
        Row: {
          device_info: Json
          last_updated_at: string
          primary_game_id: string | null
          primary_priority_score: number | null
          primary_source: string | null
          started_at: string
          thumbnail_game_ids: string[]
          user_id: string
        }
        Insert: {
          device_info?: Json
          last_updated_at?: string
          primary_game_id?: string | null
          primary_priority_score?: number | null
          primary_source?: string | null
          started_at?: string
          thumbnail_game_ids?: string[]
          user_id: string
        }
        Update: {
          device_info?: Json
          last_updated_at?: string
          primary_game_id?: string | null
          primary_priority_score?: number | null
          primary_source?: string | null
          started_at?: string
          thumbnail_game_ids?: string[]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "viewing_sessions_primary_game_id_fkey"
            columns: ["primary_game_id"]
            isOneToOne: false
            referencedRelation: "games"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "viewing_sessions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      is_valid_airing_network: { Args: { s: string }; Returns: boolean }
      is_valid_flag_event_type: { Args: { t: string }; Returns: boolean }
      is_valid_flag_user_action: { Args: { a: string }; Returns: boolean }
      is_valid_league_platform: { Args: { p: string }; Returns: boolean }
      is_valid_lineup_source: { Args: { s: string }; Returns: boolean }
      is_valid_slot_type: { Args: { s: string }; Returns: boolean }
      is_valid_user_service: { Args: { s: string }; Returns: boolean }
      is_valid_viewing_session_source: { Args: { s: string }; Returns: boolean }
      replace_fantasy_league_snapshot: {
        Args: {
          p_external_league_id: string
          p_matchups: Json
          p_platform: string
          p_season_year: number
          p_teams: Json
          p_week: number
        }
        Returns: undefined
      }
      search_players: {
        Args: { filter_position?: string; q: string }
        Returns: {
          first_name: string
          id: string
          last_name: string
          position: string
          team_abbreviation: string
          team_id: string
          team_name: string
        }[]
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {},
  },
} as const

