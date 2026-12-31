import { Action, SeatId } from '../engine/index.js';
import { AiRuntimeMode, BotSpeed, DifficultyId, PersonalityId } from '../ai/types.js';

export type ScreenId =
  | 'setup'
  | 'ranked'
  | 'tournaments'
  | 'online'
  | 'settings'
  | 'tournament'
  | 'table'
  | 'match_over'
  | 'scorer'
  | 'learn'
  | 'roguelike';

export type SetupTab = 'quick' | 'ranked' | 'tournaments';

export type AcademyTab = 'tutorials' | 'rules' | 'ranks';

export type RulesSubTab = 'hierarchy' | 'envido' | 'calls';

export type LearnTab = RulesSubTab;

export type QuickPersonalityMode = 'aleatoria' | PersonalityId;

export interface TutorialCoachPrompt {
  readonly handNumber: number;
  readonly totalHands: number;
  readonly topic: string;
  readonly message: string;
  readonly nudge: string | null;
  readonly highlightCardId: string | null;
  readonly highlightActionType: string | null;
  readonly isHandOverStep: boolean;
  readonly isFinalHand: boolean;
  readonly allowedHumanActions: readonly Action[];
}

export interface ShowdownBannerState {
  readonly summaryText: string | null;
  readonly tone: 'envido' | 'flor';
  readonly canSkip: boolean;
}

export type ActiveModal =
  | 'none'
  | 'quick_match'
  | 'player_profile'
  | 'help'
  | 'settings'
  | 'scoreboard'
  | 'mazo_confirm'
  | 'stats'
  | 'ios_install';

export interface UiSettings {
  readonly highContrast: boolean;
  readonly speed: BotSpeed;
  readonly difficulty: DifficultyId;
  readonly personality: PersonalityId;
  readonly quickPersonality: QuickPersonalityMode;
  readonly soundEnabled: boolean;
  readonly soundVolume: number;
  readonly rivalBanterEnabled: boolean;
}

export type { AiRuntimeMode };

export type LogTone = 'neutral' | 'envido' | 'flor' | 'truco' | 'score' | 'winner';

export interface EventLogEntry {
  readonly id: number;
  readonly handNumber: number;
  readonly text: string;
  readonly tone: LogTone;
}

export interface SpeechBubble {
  readonly seatId: SeatId;
  readonly text: string;
  readonly flavorText?: string;
  readonly tone: 'envido' | 'flor' | 'truco' | 'mazo' | 'neutral';
  readonly seq: number;
}

export interface OpponentThinkingState {
  readonly active: boolean;
  readonly text: string | null;
}

export interface HandScoreBreakdown {
  readonly flor: [number, number];
  readonly envido: [number, number];
  readonly truco: [number, number];
  readonly mazo: [number, number];
  readonly hand: [number, number];
  readonly details: string[];
}

export interface MatchScoreBreakdown {
  readonly flor: [number, number];
  readonly envido: [number, number];
  readonly truco: [number, number];
  readonly mazo: [number, number];
  readonly hand: [number, number];
  readonly handsPlayed: number;
}

export interface TableAnimationHints {
  readonly lastPlayedCardKey: string | null;
  readonly freshOppBubbleSeq: number | null;
  readonly freshPlayerBubbleSeq: number | null;
  readonly prevScores: readonly [number, number];
}

export type CalloutTone = 'envido' | 'flor' | 'truco' | 'accept' | 'reject' | 'neutral';

export interface CalloutCue {
  readonly text: string;
  readonly tone: CalloutTone;
  readonly heavy: boolean;
  readonly seq: number;
}

export interface AnimationCue {
  readonly dealTriggered: boolean;
  readonly playedCard: {
    readonly key: string;
    readonly seatId: SeatId;
    readonly cardId: string;
    readonly wasDragged?: boolean;
  } | null;
  readonly resolvedTrick: {
    readonly trickIndex: 0 | 1 | 2;
    readonly outcome: 'you' | 'ia' | 'parda';
  } | null;
  readonly callout: CalloutCue | null;
}

export type BackupFeedback = {
  readonly kind: 'success' | 'error';
  readonly message: string;
} | null;
