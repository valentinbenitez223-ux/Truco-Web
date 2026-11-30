import {
  Action,
  Card,
  DomainEvent,
  EnvidoCall,
  FlorLevel,
  PlayerObservation,
  SeatId,
  TeamId,
  TrickOutcome,
} from '../engine/index.js';

export type BotSpeed = 'normal' | 'fast';

export type DifficultyId =
  | 'muy_facil'
  | 'facil'
  | 'normal'
  | 'dificil'
  | 'experto'
  | 'gran_maestro'
  | 'leyenda';

export type PersonalityId =
  | 'equilibrado'
  | 'conservador'
  | 'agresivo'
  | 'estratega'
  | 'bluffer'
  | 'impredecible';

export type AiRuntimeMode = 'worker' | 'fallback';

export type TeamSignalId =
  | 'ancho_espada'
  | 'ancho_basto'
  | 'siete_espada'
  | 'siete_oro'
  | 'tres'
  | 'dos'
  | 'ciego'
  | 'buen_envido';

export interface TeamSignalSpec {
  readonly id: TeamSignalId;
  readonly label: string;
  readonly shortCard: string;
  readonly gesture: string;
  readonly partnerPhrase: string;
  readonly icon: string;
}

export interface AiAgentConfig {
  readonly difficulty: DifficultyId;
  readonly personality: PersonalityId;
}

/**
 * Strictly whitelisted public event types visible to AI agents.
 * Excludes any raw config/seed or private structures.
 */
export type PublicAiEvent =
  | {
      readonly type: 'MATCH_STARTED';
      readonly manoSeatId: SeatId;
      readonly targetScore: 15 | 30;
      readonly withFlor: boolean;
    }
  | { readonly type: 'HAND_STARTED'; readonly handNumber: number; readonly manoSeatId: SeatId }
  | {
      readonly type: 'CARD_PLAYED';
      readonly seatId: SeatId;
      readonly card: Card;
      readonly trickIndex: 0 | 1 | 2;
    }
  | {
      readonly type: 'TRICK_RESOLVED';
      readonly trickIndex: 0 | 1 | 2;
      readonly winnerTeam: TrickOutcome;
      readonly winnerSeatId: SeatId | null;
    }
  | {
      readonly type: 'ENVIDO_CALLED';
      readonly seatId: SeatId;
      readonly call: EnvidoCall;
      readonly chain: readonly EnvidoCall[];
    }
  | {
      readonly type: 'ENVIDO_ACCEPTED';
      readonly seatId: SeatId;
      readonly points: number;
      readonly winnerTeam: TeamId;
    }
  | {
      readonly type: 'ENVIDO_REJECTED';
      readonly seatId: SeatId;
      readonly points: number;
      readonly winnerTeam: TeamId;
    }
  | { readonly type: 'ENVIDO_SCORE_DECLARED'; readonly seatId: SeatId; readonly score: number }
  | { readonly type: 'ENVIDO_SON_BUENAS'; readonly seatId: SeatId }
  | { readonly type: 'ENVIDO_CANCELLED_BY_FLOR'; readonly bySeatId: SeatId }
  | { readonly type: 'FLOR_DECLARED'; readonly seatId: SeatId }
  | { readonly type: 'FLOR_ESCALATED'; readonly seatId: SeatId; readonly level: FlorLevel }
  | {
      readonly type: 'FLOR_ACCEPTED';
      readonly seatId: SeatId;
      readonly points: number;
      readonly winnerTeam: TeamId;
    }
  | {
      readonly type: 'FLOR_ACHICO';
      readonly seatId: SeatId;
      readonly points: number;
      readonly winnerTeam: TeamId;
    }
  | { readonly type: 'FLOR_SCORE_DECLARED'; readonly seatId: SeatId; readonly score: number }
  | { readonly type: 'FLOR_SON_BUENAS'; readonly seatId: SeatId }
  | { readonly type: 'TRUCO_CALLED'; readonly seatId: SeatId; readonly level: 1 | 2 | 3 }
  | { readonly type: 'TRUCO_SUSPENDED'; readonly by: 'ENVIDO' | 'FLOR' }
  | {
      readonly type: 'TRUCO_RESUMED';
      readonly pendingLevel: 1 | 2 | 3;
      readonly responderSeatId: SeatId;
    }
  | {
      readonly type: 'TRUCO_ACCEPTED';
      readonly seatId: SeatId;
      readonly level: 1 | 2 | 3;
      readonly quieroOwner: TeamId;
    }
  | {
      readonly type: 'TRUCO_REJECTED';
      readonly seatId: SeatId;
      readonly points: number;
      readonly winnerTeam: TeamId;
    }
  | {
      readonly type: 'WENT_TO_MAZO';
      readonly seatId: SeatId;
      readonly points: number;
      readonly winnerTeam: TeamId;
    }
  | {
      readonly type: 'POINTS_AWARDED';
      readonly teamId: TeamId;
      readonly points: number;
      readonly reason: 'FLOR' | 'ENVIDO' | 'TRUCO' | 'MAZO' | 'HAND';
      readonly newScore: number;
    }
  | {
      readonly type: 'HAND_ENDED';
      readonly handNumber: number;
      readonly winnerTeam: TeamId;
      readonly points: number;
    }
  | {
      readonly type: 'MATCH_ENDED';
      readonly winnerTeam: TeamId;
      readonly scores: readonly [number, number];
    };

/**
 * Explicit whitelist sanitizer from engine DomainEvents into PublicAiEvents.
 * Guarantees no private or seed-bearing metadata crosses the AI boundary.
 */
export function toPublicAiEvents(events: readonly DomainEvent[]): readonly PublicAiEvent[] {
  const out: PublicAiEvent[] = [];
  for (const event of events) {
    switch (event.type) {
      case 'MATCH_STARTED':
        out.push({
          type: 'MATCH_STARTED',
          manoSeatId: event.manoSeatId,
          targetScore: event.config.targetScore,
          withFlor: event.config.withFlor,
        });
        break;
      case 'HAND_STARTED':
        out.push({
          type: 'HAND_STARTED',
          handNumber: event.handNumber,
          manoSeatId: event.manoSeatId,
        });
        break;
      case 'CARD_PLAYED':
        out.push({
          type: 'CARD_PLAYED',
          seatId: event.seatId,
          card: { id: event.card.id, suit: event.card.suit, rank: event.card.rank },
          trickIndex: event.trickIndex,
        });
        break;
      case 'TRICK_RESOLVED':
        out.push({
          type: 'TRICK_RESOLVED',
          trickIndex: event.trickIndex,
          winnerTeam: event.winnerTeam,
          winnerSeatId: event.winnerSeatId,
        });
        break;
      case 'ENVIDO_CALLED':
        out.push({
          type: 'ENVIDO_CALLED',
          seatId: event.seatId,
          call: event.call,
          chain: event.chain.slice(),
        });
        break;
      case 'ENVIDO_ACCEPTED':
        out.push({
          type: 'ENVIDO_ACCEPTED',
          seatId: event.seatId,
          points: event.points,
          winnerTeam: event.winnerTeam,
        });
        break;
      case 'ENVIDO_REJECTED':
        out.push({
          type: 'ENVIDO_REJECTED',
          seatId: event.seatId,
          points: event.points,
          winnerTeam: event.winnerTeam,
        });
        break;
      case 'ENVIDO_SCORE_DECLARED':
        out.push({
          type: 'ENVIDO_SCORE_DECLARED',
          seatId: event.seatId,
          score: event.score,
        });
        break;
      case 'ENVIDO_SON_BUENAS':
        out.push({ type: 'ENVIDO_SON_BUENAS', seatId: event.seatId });
        break;
      case 'ENVIDO_CANCELLED_BY_FLOR':
        out.push({ type: 'ENVIDO_CANCELLED_BY_FLOR', bySeatId: event.bySeatId });
        break;
      case 'FLOR_DECLARED':
        out.push({ type: 'FLOR_DECLARED', seatId: event.seatId });
        break;
      case 'FLOR_ESCALATED':
        out.push({ type: 'FLOR_ESCALATED', seatId: event.seatId, level: event.level });
        break;
      case 'FLOR_ACCEPTED':
        out.push({
          type: 'FLOR_ACCEPTED',
          seatId: event.seatId,
          points: event.points,
          winnerTeam: event.winnerTeam,
        });
        break;
      case 'FLOR_ACHICO':
        out.push({
          type: 'FLOR_ACHICO',
          seatId: event.seatId,
          points: event.points,
          winnerTeam: event.winnerTeam,
        });
        break;
      case 'FLOR_SCORE_DECLARED':
        out.push({
          type: 'FLOR_SCORE_DECLARED',
          seatId: event.seatId,
          score: event.score,
        });
        break;
      case 'FLOR_SON_BUENAS':
        out.push({ type: 'FLOR_SON_BUENAS', seatId: event.seatId });
        break;
      case 'TRUCO_CALLED':
        out.push({ type: 'TRUCO_CALLED', seatId: event.seatId, level: event.level });
        break;
      case 'TRUCO_SUSPENDED':
        out.push({ type: 'TRUCO_SUSPENDED', by: event.by });
        break;
      case 'TRUCO_RESUMED':
        out.push({
          type: 'TRUCO_RESUMED',
          pendingLevel: event.pendingLevel,
          responderSeatId: event.responderSeatId,
        });
        break;
      case 'TRUCO_ACCEPTED':
        out.push({
          type: 'TRUCO_ACCEPTED',
          seatId: event.seatId,
          level: event.level,
          quieroOwner: event.quieroOwner,
        });
        break;
      case 'TRUCO_REJECTED':
        out.push({
          type: 'TRUCO_REJECTED',
          seatId: event.seatId,
          points: event.points,
          winnerTeam: event.winnerTeam,
        });
        break;
      case 'WENT_TO_MAZO':
        out.push({
          type: 'WENT_TO_MAZO',
          seatId: event.seatId,
          points: event.points,
          winnerTeam: event.winnerTeam,
        });
        break;
      case 'POINTS_AWARDED':
        out.push({
          type: 'POINTS_AWARDED',
          teamId: event.teamId,
          points: event.points,
          reason: event.reason,
          newScore: event.newScore,
        });
        break;
      case 'HAND_ENDED':
        out.push({
          type: 'HAND_ENDED',
          handNumber: event.handNumber,
          winnerTeam: event.winnerTeam,
          points: event.points,
        });
        break;
      case 'MATCH_ENDED':
        out.push({
          type: 'MATCH_ENDED',
          winnerTeam: event.winnerTeam,
          scores: [event.scores[0], event.scores[1]],
        });
        break;
    }
  }
  return out;
}

export interface AiTurnContext {
  readonly seed: number;
  readonly matchHistoryEvents: readonly PublicAiEvent[];
  readonly deadlineMs?: number;
  readonly partnerSignals?: readonly TeamSignalId[];
}

export interface AiAgent {
  readonly config: AiAgentConfig;
  decide(observation: PlayerObservation, context: AiTurnContext): Action;
}

export interface DifficultySpec {
  readonly id: DifficultyId;
  readonly level: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  readonly name: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly budgetMs: number;
  readonly nominalSims: number;
  readonly minSims: number;
  readonly maxSims: number;
  readonly baseBluffRate: number;
  readonly temperature: number;
  readonly usesIsmcts: boolean;
  readonly usesBeliefTracker: boolean;
  readonly usesOpponentModel: boolean;
  readonly usesExactEndgame: boolean;
  readonly usesDeepInference: boolean;
  readonly usesBlockers: boolean;
  readonly usesSituationalModel: boolean;
  readonly usesEvTraps: boolean;
  readonly exactTrick2Cap: number;
  readonly exactTrick2Sample: number;
}

export interface PersonalityProfile {
  readonly id: PersonalityId;
  readonly name: string;
  readonly description: string;
  readonly aggression: number;
  readonly bluffRate: number;
  readonly callThresholdShift: number;
  readonly riskTolerance: number;
  readonly slowPlayBias: number;
  readonly adaptationWeight: number;
}

export type AiWorkerRequest = {
  readonly type: 'DECIDE';
  readonly requestId: number;
  readonly observation: PlayerObservation;
  readonly config: AiAgentConfig;
  readonly matchHistoryEvents: readonly PublicAiEvent[];
  readonly seed: number;
  readonly partnerSignals?: readonly TeamSignalId[];
};

export type AiWorkerResponse =
  | {
      readonly type: 'DECISION';
      readonly requestId: number;
      readonly action: Action;
      readonly elapsedMs: number;
    }
  | {
      readonly type: 'ERROR';
      readonly requestId: number;
      readonly message: string;
    };
