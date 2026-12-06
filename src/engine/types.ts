export type Suit = 'espada' | 'basto' | 'oro' | 'copa';

export type Rank = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 10 | 11 | 12;

export type CardId = `${Rank}_${Suit}`;

export interface Card {
  readonly id: CardId;
  readonly suit: Suit;
  readonly rank: Rank;
}

export type TeamId = 0 | 1;

export type SeatId = number;

export type FaltaEnvidoMode =
  | 'estandar_malas_partido'
  | 'siempre_al_puntero'
  | 'dos_faltas_litoral';

export type FlorScoringMode = 'standard_ar_1v1' | 'acumulativa_casi';

export type TrucoResponderMode = 'captain_seat_0' | 'team_pie';

export interface RulesConfig {
  readonly targetScore: 15 | 30;
  readonly withFlor: boolean;
  readonly faltaEnvidoMode: FaltaEnvidoMode;
  readonly mazoPrimeraValeDos: boolean;
  readonly florScoringMode: FlorScoringMode;
  readonly allowTrucoOnFourInThird: boolean;
  readonly playerCount: 2 | 4 | 6;
  readonly picaPicaEnabled?: boolean;
  readonly isPicaPicaDuel?: boolean;
  readonly trucoResponderMode?: TrucoResponderMode;
}

export type HandMode = 'REDONDO' | 'PICA_PICA';

export type ScoreReason = 'FLOR' | 'ENVIDO' | 'TRUCO' | 'MAZO' | 'HAND';

export interface PicaPicaScoreEntry {
  readonly teamId: TeamId;
  readonly points: number;
  readonly reason: ScoreReason;
}

export interface PicaPicaDuelSummary {
  readonly duelIndex: 0 | 1 | 2;
  readonly seatA: SeatId;
  readonly seatB: SeatId;
  readonly pointsTeam0: number;
  readonly pointsTeam1: number;
  readonly completed: boolean;
  readonly scoreBreakdown?: readonly PicaPicaScoreEntry[];
}

export interface PicaPicaObservationView {
  readonly activeDuelIndex: 0 | 1 | 2;
  readonly duelPair: readonly [SeatId, SeatId];
  readonly duelManoSeatId: SeatId;
  readonly summaries: readonly [
    PicaPicaDuelSummary,
    PicaPicaDuelSummary,
    PicaPicaDuelSummary,
  ];
}

export const DEFAULT_RULES_CONFIG: Readonly<RulesConfig> = {
  targetScore: 30,
  withFlor: false,
  faltaEnvidoMode: 'estandar_malas_partido',
  mazoPrimeraValeDos: true,
  florScoringMode: 'standard_ar_1v1',
  allowTrucoOnFourInThird: false,
  playerCount: 2,
  trucoResponderMode: 'captain_seat_0',
};

/**
 * Thrown whenever an action violates the rules, turn order, or current phase.
 */
export class IllegalActionError extends Error {
  public readonly code: string;

  public constructor(code: string, message: string) {
    super(message);
    this.name = 'IllegalActionError';
    this.code = code;
  }
}

export interface TeamState {
  readonly id: TeamId;
  readonly score: number;
}

export interface SeatState {
  readonly seatId: SeatId;
  readonly teamId: TeamId;
  readonly initialHand: readonly [Card, Card, Card];
  readonly hand: readonly Card[];
  readonly cardsPlayed: readonly Card[];
  readonly hasDeclaredFlor: boolean;
  readonly declaredEnvido: number | null;
  readonly declaredFlor: number | null;
  readonly saidSonBuenas: boolean;
  readonly hasFolded: boolean;
}

export interface TrickPlay {
  readonly seatId: SeatId;
  readonly card: Card;
}

export type TrickOutcome = TeamId | 'TIE';

export interface TrickState {
  readonly plays: readonly TrickPlay[];
  readonly winnerTeam: TrickOutcome | null;
  readonly winnerSeatId: SeatId | null;
}

export type EnvidoCall = 'ENVIDO' | 'REAL_ENVIDO' | 'FALTA_ENVIDO';

export type EnvidoStatus =
  | 'OPEN'
  | 'PENDING'
  | 'RESOLVED'
  | 'CLOSED'
  | 'CANCELLED_BY_FLOR';

export interface EnvidoState {
  readonly status: EnvidoStatus;
  readonly chain: readonly EnvidoCall[];
  readonly pendingCallerSeatId: SeatId | null;
  readonly pendingResponderSeatId: SeatId | null;
  readonly winnerTeam: TeamId | null;
  readonly pointsAwarded: number;
}

export type FlorLevel = 'NONE' | 'FLOR' | 'CONTRAFLOR' | 'CONTRAFLOR_RESTO';

export type FlorStatus = 'OPEN' | 'PENDING' | 'RESOLVED' | 'CLOSED';

export interface FlorState {
  readonly status: FlorStatus;
  readonly level: FlorLevel;
  readonly cameFromContraflor: boolean;
  readonly declaredSeatIds: readonly SeatId[];
  readonly pendingCallerSeatId: SeatId | null;
  readonly pendingResponderSeatId: SeatId | null;
  readonly winnerTeam: TeamId | null;
  readonly pointsAwarded: number;
}

export type TrucoLevel = 0 | 1 | 2 | 3;

export interface TrucoState {
  readonly level: TrucoLevel;
  readonly pendingLevel: 1 | 2 | 3 | null;
  readonly quieroOwner: TeamId | null;
  readonly pendingCallerSeatId: SeatId | null;
  readonly pendingResponderSeatId: SeatId | null;
  readonly suspendedByEnvidoOrFlor: boolean;
}

export type MatchPhase =
  | 'PLAYING'
  | 'AWAITING_ENVIDO_RESPONSE'
  | 'AWAITING_FLOR_RESPONSE'
  | 'AWAITING_TRUCO_RESPONSE'
  | 'HAND_OVER'
  | 'MATCH_OVER';

export interface PicaPicaState {
  readonly activeDuelIndex: 0 | 1 | 2;
  readonly duels: readonly [MatchState, MatchState, MatchState];
  readonly summaries: readonly [
    PicaPicaDuelSummary,
    PicaPicaDuelSummary,
    PicaPicaDuelSummary,
  ];
}

export interface MatchState {
  readonly config: RulesConfig;
  readonly rngState: number;
  readonly phase: MatchPhase;
  readonly matchWinner: TeamId | null;
  readonly handWinner: TeamId | null;
  readonly handNumber: number;
  readonly handMode?: HandMode;
  readonly picaPica?: PicaPicaState | null;
  readonly teams: readonly [TeamState, TeamState];
  readonly seats: readonly SeatState[];
  readonly manoSeatId: SeatId;
  readonly playTurnSeatId: SeatId;
  readonly activeSeatId: SeatId | null;
  readonly trickIndex: 0 | 1 | 2;
  readonly tricks: readonly TrickState[];
  readonly envido: EnvidoState;
  readonly flor: FlorState;
  readonly truco: TrucoState;
}

export type Action =
  | { readonly type: 'PLAY_CARD'; readonly seatId: SeatId; readonly cardId: CardId }
  | { readonly type: 'CALL_ENVIDO'; readonly seatId: SeatId }
  | { readonly type: 'CALL_REAL_ENVIDO'; readonly seatId: SeatId }
  | { readonly type: 'CALL_FALTA_ENVIDO'; readonly seatId: SeatId }
  | { readonly type: 'ACCEPT_ENVIDO'; readonly seatId: SeatId }
  | { readonly type: 'REJECT_ENVIDO'; readonly seatId: SeatId }
  | { readonly type: 'DECLARE_FLOR'; readonly seatId: SeatId }
  | { readonly type: 'CON_FLOR_QUIERO'; readonly seatId: SeatId }
  | { readonly type: 'CON_FLOR_ME_ACHICO'; readonly seatId: SeatId }
  | { readonly type: 'CONTRAFLOR'; readonly seatId: SeatId }
  | { readonly type: 'CONTRAFLOR_RESTO'; readonly seatId: SeatId }
  | { readonly type: 'CALL_TRUCO'; readonly seatId: SeatId }
  | { readonly type: 'CALL_RETRUCO'; readonly seatId: SeatId }
  | { readonly type: 'CALL_VALE_CUATRO'; readonly seatId: SeatId }
  | { readonly type: 'ACCEPT_TRUCO'; readonly seatId: SeatId }
  | { readonly type: 'REJECT_TRUCO'; readonly seatId: SeatId }
  | { readonly type: 'GO_TO_MAZO'; readonly seatId: SeatId }
  | { readonly type: 'START_NEXT_HAND' };

export type DomainEvent =
  | { readonly type: 'MATCH_STARTED'; readonly config: RulesConfig; readonly manoSeatId: SeatId }
  | { readonly type: 'HAND_STARTED'; readonly handNumber: number; readonly manoSeatId: SeatId }
  | { readonly type: 'CARD_PLAYED'; readonly seatId: SeatId; readonly card: Card; readonly trickIndex: 0 | 1 | 2 }
  | {
      readonly type: 'TRICK_RESOLVED';
      readonly trickIndex: 0 | 1 | 2;
      readonly winnerTeam: TrickOutcome;
      readonly winnerSeatId: SeatId | null;
    }
  | { readonly type: 'ENVIDO_CALLED'; readonly seatId: SeatId; readonly call: EnvidoCall; readonly chain: readonly EnvidoCall[] }
  | { readonly type: 'ENVIDO_ACCEPTED'; readonly seatId: SeatId; readonly points: number; readonly winnerTeam: TeamId }
  | { readonly type: 'ENVIDO_REJECTED'; readonly seatId: SeatId; readonly points: number; readonly winnerTeam: TeamId }
  | { readonly type: 'ENVIDO_SCORE_DECLARED'; readonly seatId: SeatId; readonly score: number }
  | { readonly type: 'ENVIDO_SON_BUENAS'; readonly seatId: SeatId }
  | { readonly type: 'ENVIDO_CANCELLED_BY_FLOR'; readonly bySeatId: SeatId }
  | { readonly type: 'FLOR_DECLARED'; readonly seatId: SeatId }
  | { readonly type: 'FLOR_ESCALATED'; readonly seatId: SeatId; readonly level: FlorLevel }
  | { readonly type: 'FLOR_ACCEPTED'; readonly seatId: SeatId; readonly points: number; readonly winnerTeam: TeamId }
  | { readonly type: 'FLOR_ACHICO'; readonly seatId: SeatId; readonly points: number; readonly winnerTeam: TeamId }
  | { readonly type: 'FLOR_SCORE_DECLARED'; readonly seatId: SeatId; readonly score: number }
  | { readonly type: 'FLOR_SON_BUENAS'; readonly seatId: SeatId }
  | { readonly type: 'TRUCO_CALLED'; readonly seatId: SeatId; readonly level: 1 | 2 | 3 }
  | { readonly type: 'TRUCO_SUSPENDED'; readonly by: 'ENVIDO' | 'FLOR' }
  | { readonly type: 'TRUCO_RESUMED'; readonly pendingLevel: 1 | 2 | 3; readonly responderSeatId: SeatId }
  | { readonly type: 'TRUCO_ACCEPTED'; readonly seatId: SeatId; readonly level: 1 | 2 | 3; readonly quieroOwner: TeamId }
  | { readonly type: 'TRUCO_REJECTED'; readonly seatId: SeatId; readonly points: number; readonly winnerTeam: TeamId }
  | { readonly type: 'WENT_TO_MAZO'; readonly seatId: SeatId; readonly points: number; readonly winnerTeam: TeamId }
  | {
      readonly type: 'POINTS_AWARDED';
      readonly teamId: TeamId;
      readonly points: number;
      readonly reason: 'FLOR' | 'ENVIDO' | 'TRUCO' | 'MAZO' | 'HAND';
      readonly newScore: number;
    }
  | { readonly type: 'HAND_ENDED'; readonly handNumber: number; readonly winnerTeam: TeamId; readonly points: number }
  | { readonly type: 'MATCH_ENDED'; readonly winnerTeam: TeamId; readonly scores: readonly [number, number] };

export interface PublicSeatView {
  readonly seatId: SeatId;
  readonly teamId: TeamId;
  readonly cardsRemaining: number;
  readonly cardsPlayed: readonly Card[];
  readonly hasDeclaredFlor: boolean;
  readonly declaredEnvido: number | null;
  readonly declaredFlor: number | null;
  readonly saidSonBuenas: boolean;
  readonly hasFolded: boolean;
}

export interface PlayerObservation {
  readonly viewerSeatId: SeatId;
  readonly viewerTeamId: TeamId;
  readonly config: RulesConfig;
  readonly phase: MatchPhase;
  readonly matchWinner: TeamId | null;
  readonly handWinner: TeamId | null;
  readonly handNumber: number;
  readonly handMode?: HandMode;
  readonly picaPica?: PicaPicaObservationView | null;
  readonly teams: readonly [TeamState, TeamState];
  readonly manoSeatId: SeatId;
  readonly activeSeatId: SeatId | null;
  readonly trickIndex: 0 | 1 | 2;
  readonly myHand: readonly Card[];
  readonly seats: readonly PublicSeatView[];
  readonly tricks: readonly TrickState[];
  readonly envido: EnvidoState;
  readonly flor: FlorState;
  readonly truco: TrucoState;
  readonly legalActions: readonly Action[];
}

export interface TransitionResult {
  readonly state: MatchState;
  readonly events: readonly DomainEvent[];
}
