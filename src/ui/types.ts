import { SeatId } from '../engine/index.js';
import { BotSpeed } from '../ai/stub-bot.js';

export type ScreenId = 'setup' | 'table' | 'match_over';

export type ActiveModal = 'none' | 'help' | 'settings' | 'scoreboard' | 'mazo_confirm';

export interface UiSettings {
  readonly highContrast: boolean;
  readonly speed: BotSpeed;
}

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
  readonly tone: 'envido' | 'flor' | 'truco' | 'mazo' | 'neutral';
  readonly seq: number;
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
