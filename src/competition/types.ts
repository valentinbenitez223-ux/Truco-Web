import { DifficultyId, PersonalityId } from '../ai/types.js';

export const COMPETITION_SCHEMA_VERSION = 1 as const;

export type CompetitiveMode = 'quick' | 'ranked' | 'tournament';

export type DivisionId =
  | 'bronce'
  | 'plata'
  | 'oro'
  | 'platino'
  | 'diamante'
  | 'leyenda';

export interface DivisionSpec {
  readonly id: DivisionId;
  readonly name: string;
  readonly subtitle: string;
  readonly minElo: number;
  readonly maxElo: number | null;
  readonly badgeSymbol: string;
}

export type TournamentSize = 8 | 16 | 32;

export type TournamentPlacement =
  | 'champion'
  | 'runner_up'
  | 'semifinal'
  | 'quarterfinal'
  | 'participant';

export interface BotIdentityConfig {
  readonly difficulty: DifficultyId;
  readonly personality: PersonalityId;
}

export interface H2HRecord {
  readonly a: number;
  readonly b: number;
}

export type H2HMap = Readonly<Record<string, H2HRecord>>;

export interface RivalryEntry {
  readonly opponentId: string;
  readonly opponentName: string;
  readonly opponentElo: number;
  readonly wins: number;
  readonly losses: number;
  readonly totalMatches: number;
  readonly netDiff: number;
}

export interface PlayerRivalries {
  readonly padre: RivalryEntry | null;
  readonly hijo: RivalryEntry | null;
}

export interface LeagueParticipant {
  readonly schemaVersion: typeof COMPETITION_SCHEMA_VERSION;
  readonly playerId: string;
  readonly isHuman: boolean;
  readonly displayName: string;
  readonly botConfig: BotIdentityConfig | null;
  readonly baseElo: number;
  readonly elo: number;
  readonly peakElo: number;
  readonly lastEloDelta: number;
  readonly matchesPlayed: number;
  readonly wins: number;
  readonly losses: number;
  readonly currentStreak: number;
  readonly tournamentsWon: number;
  readonly updatedAt: number;
}

export interface RankedMatchSummary {
  readonly matchId: string;
  readonly finishedAt: number;
  readonly opponentId: string;
  readonly opponentName: string;
  readonly playerScore: number;
  readonly opponentScore: number;
  readonly won: boolean;
  readonly eloBefore: number;
  readonly eloAfter: number;
  readonly eloDelta: number;
  readonly rankBefore: number;
  readonly rankAfter: number;
  readonly backgroundMatchesSimulated: number;
}

export interface LeagueState {
  readonly schemaVersion: typeof COMPETITION_SCHEMA_VERSION;
  readonly seasonNumber: number;
  readonly playerId: string;
  readonly humanDisplayName: string;
  readonly participants: readonly LeagueParticipant[];
  readonly h2h: H2HMap;
  readonly lastOpponentByPlayerId?: Readonly<Record<string, string>>;
  readonly recentOpponentIds: readonly string[];
  readonly nextOpponentId: string;
  readonly matchdayNumber: number;
  readonly recentResults: readonly RankedMatchSummary[];
  readonly processedMatchIds: readonly string[];
  readonly rngState: number;
  readonly updatedAt: number;
}

export interface BracketMatchSlot {
  readonly id: string;
  readonly roundIndex: number;
  readonly matchIndex: number;
  readonly playerAId: string | null;
  readonly playerAName: string;
  readonly playerASeed: number | null;
  readonly playerAEloAtMatch: number | null;
  readonly playerAIsHuman: boolean;
  readonly playerBId: string | null;
  readonly playerBName: string;
  readonly playerBSeed: number | null;
  readonly playerBEloAtMatch: number | null;
  readonly playerBIsHuman: boolean;
  readonly status: 'waiting' | 'ready' | 'completed';
  readonly scoreA: number | null;
  readonly scoreB: number | null;
  readonly handsPlayed: number | null;
  readonly winnerId: string | null;
  readonly eloDeltaA: number | null;
  readonly eloDeltaB: number | null;
}

export interface TournamentRound {
  readonly roundIndex: number;
  readonly label: string;
  readonly shortLabel: string;
  readonly matches: readonly BracketMatchSlot[];
}

export interface TournamentState {
  readonly schemaVersion: typeof COMPETITION_SCHEMA_VERSION;
  readonly tournamentId: string;
  readonly name: string;
  readonly size: TournamentSize;
  readonly targetScore: 15 | 30;
  readonly withFlor: boolean;
  readonly status: 'in_progress' | 'eliminated_pending' | 'completed';
  readonly currentRoundIndex: number;
  readonly rounds: readonly TournamentRound[];
  readonly humanPlayerId: string;
  readonly humanEliminatedRound: number | null;
  readonly humanPlacement: TournamentPlacement | null;
  readonly humanBonusElo: number;
  readonly humanBonusCredited: boolean;
  readonly secondChanceUsed?: boolean;
  readonly championId: string | null;
  readonly championName: string | null;
  readonly processedMatchIds: readonly string[];
  readonly rngState: number;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface ActiveMatchContext {
  readonly mode: CompetitiveMode;
  readonly opponentId?: string;
  readonly opponentName?: string;
  readonly opponentEloAtStart?: number;
  readonly playerEloAtStart?: number;
  readonly tournamentId?: string;
  readonly tournamentSize?: TournamentSize;
  readonly roundIndex?: number;
  readonly matchIndex?: number;
  readonly roundLabel?: string;
}

export interface CompetitivePostMatchReport {
  readonly mode: 'ranked' | 'tournament';
  readonly opponentName: string;
  readonly eloBefore: number;
  readonly eloAfter: number;
  readonly matchEloDelta: number;
  readonly bonusEloDelta: number;
  readonly totalEloDelta: number;
  readonly divisionAfter: DivisionSpec;
  readonly rankBefore: number;
  readonly rankAfter: number;
  readonly backgroundSimulatedCount: number;
  readonly tournamentOutcome?: 'advanced' | 'champion' | 'eliminated';
  readonly nextRoundLabel?: string;
  readonly tournamentSize?: TournamentSize;
}
