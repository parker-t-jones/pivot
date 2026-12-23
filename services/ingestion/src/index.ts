export {
  espnClient,
  type EspnClient,
  type EspnFetchFailure,
  type EspnFetchFailureKind,
  type EspnFetchResult,
  type EspnScoreboardWeek,
} from './espn/espnClient.js';

export {
  espnTypeIdToPlayType,
  ESPN_UNKNOWN_PLAY_TYPE,
  OBSERVED_ESPN_TYPE_IDS,
} from './espn/espnPlayTypeMap.js';

export {
  mapEspnPlay,
  resolveGameContext,
  resolveTeamAbbreviation,
  type EspnGameContext,
} from './espn/mapEspnPlay.js';
export { isSummaryFinal, parseEspnPlayerStats } from './espn/parseEspnPlayerStats.js';
export { translatePlay } from './espn/translatePlay.js';
export { countSummaryPlays, summaryPlayPrefixes } from './espn/summaryPlayPrefixes.js';

export {
  EspnPlaySource,
  summaryPlayIds,
  type EspnPlaySourceOptions,
} from './espn/espnPlaySource.js';

export {
  IngestionError,
  reportShapeFailure,
  ShapeFailureReportThrottle,
  SHAPE_FAILURE_REPORT_WINDOW_MS,
  type ShapeFailureContext,
  type ShapeFailureReportThrottleOptions,
} from './espn/errors.js';

export {
  buildAiringRows,
  espnGameExternalId,
  ingestAirings,
  writeGameAirings,
  type AiringRowsResult,
  type AiringSeedRow,
  type AiringSource,
  type GameAiringsStore,
  type IngestAiringsDeps,
  type IngestAiringsResult,
  type StoredAiringKey,
} from './airings/ingestAirings.js';

export {
  kickoffFromEvent,
  refreshKickoffs,
  type Kickoff,
  type KickoffStore,
  type RefreshKickoffsDeps,
  type RefreshKickoffsResult,
  type StoredKickoff,
} from './kickoffs/refreshKickoffs.js';

export {
  espnSummarySchema,
  type EspnDrive,
  type EspnPlay,
  type EspnPlayType,
  type EspnScoreboard,
  type EspnSummary,
} from './espn/espnTypes.js';
