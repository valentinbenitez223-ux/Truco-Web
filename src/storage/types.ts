import { MatchState, RulesConfig, TeamId } from '../engine/index.js';
import { BotSpeed, DifficultyId, PersonalityId, PublicAiEvent, TeamSignalId } from '../ai/types.js';
import { ActiveMatchContext, LeagueState, TournamentState } from '../competition/types.js';
import { EventLogEntry, HandScoreBreakdown, MatchScoreBreakdown } from '../ui/types.js';

export const DB_NAME = 'truco_criollo_db';
export const DB_VERSION = 2;
export const STORAGE_SCHEMA_VERSION = 1 as const;
export const MAX_MATCH_HISTORY = 50;
export const MAX_RECORDED_MATCH_IDS = 200;
export const THEME_STORAGE_KEY = 'truco_theme';

export const STORE_ACTIVE_MATCH = 'activeMatch';
export const STORE_PREFERENCES = 'preferences';
export const STORE_STATS = 'stats';
export const STORE_MATCH_HISTORY = 'matchHistory';
export const STORE_COMPETITION = 'competition';

export const ACTIVE_MATCH_KEY = 'current';
export const PREFERENCES_KEY = 'user';
export const STATS_KEY = 'summary';
export const LEAGUE_STATE_KEY = 'league';
export const ACTIVE_TOURNAMENT_KEY = 'activeTournament';

export interface UserPreferences {
  readonly schemaVersion: typeof STORAGE_SCHEMA_VERSION;
  readonly rules: RulesConfig;
  readonly difficulty: DifficultyId;
  readonly personality: PersonalityId;
  readonly speed: BotSpeed;
  readonly soundEnabled: boolean;
  readonly soundVolume: number;
  readonly highContrast: boolean;
  readonly quickMatchPlayerCount: 2 | 4 | 6;
}

export interface PointsByCategory {
  readonly envido: number;
  readonly flor: number;
  readonly truco: number;
}

export interface DifficultyStats {
  readonly played: number;
  readonly wins: number;
  readonly losses: number;
}

export interface StatsSummary {
  readonly schemaVersion: typeof STORAGE_SCHEMA_VERSION;
  readonly matchesPlayed: number;
  readonly wins: number;
  readonly losses: number;
  readonly currentStreak: number;
  readonly bestStreak: number;
  readonly pointsByCategory: PointsByCategory;
  readonly byDifficulty: Readonly<Record<DifficultyId, DifficultyStats>>;
  readonly recordedMatchIds: readonly string[];
}

export interface MatchHistoryEntry {
  readonly id: string;
  readonly finishedAt: number;
  readonly durationMs: number;
  readonly difficulty: DifficultyId;
  readonly personality: PersonalityId;
  readonly opponentName?: string;
  readonly playerScore: number;
  readonly aiScore: number;
  readonly winner: TeamId;
  readonly rules: RulesConfig;
  readonly handsPlayed: number;
  readonly pointsByCategory: PointsByCategory;
}

export interface ActiveMatchRivalConfig {
  readonly difficulty: DifficultyId;
  readonly personality: PersonalityId;
  readonly speed: BotSpeed;
}

export interface SnapshotTeamSignal {
  readonly seatId: number;
  readonly teamId: TeamId;
  readonly signal: TeamSignalId;
  readonly handNumber: number;
  readonly seq: number;
}

export interface ActiveMatchSnapshot {
  readonly schemaVersion: typeof STORAGE_SCHEMA_VERSION;
  readonly matchId: string;
  readonly savedAt: number;
  readonly startedAt: number;
  readonly wasInTable: boolean;
  readonly matchState: MatchState;
  readonly publicAiEvents: readonly PublicAiEvent[];
  readonly rival: ActiveMatchRivalConfig;
  readonly handScoreBreakdown: HandScoreBreakdown;
  readonly matchScoreBreakdown: MatchScoreBreakdown;
  readonly eventLogs: readonly EventLogEntry[];
  readonly eventSeq: number;
  readonly botRngState: number;
  readonly aiTurnCounter: number;
  readonly matchSeed: number;
  readonly matchContext?: ActiveMatchContext;
  readonly teamSignals?: readonly SnapshotTeamSignal[];
}

export interface BackupPayload {
  readonly schemaVersion: typeof STORAGE_SCHEMA_VERSION;
  readonly exportedAt: string;
  readonly preferences: UserPreferences;
  readonly stats: StatsSummary;
  readonly matchHistory: readonly MatchHistoryEntry[];
  readonly league?: LeagueState;
  readonly activeTournament?: TournamentState | null;
}
