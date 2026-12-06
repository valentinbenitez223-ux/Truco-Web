import {
  Action,
  DomainEvent,
  PlayerObservation,
  SeatId,
  TeamId,
} from '../engine/index.js';
import { TeamSignalId } from '../ai/public-meta.js';

export type PlayerAction = Action;
export type TeamSignalType = TeamSignalId;
export type TransportKind = 'local' | 'remote';

export interface ActionDispatchResult {
  readonly accepted: boolean;
  readonly observation: PlayerObservation | null;
  readonly events: readonly DomainEvent[];
  readonly error?: string;
}

export interface TransportTeamSignal {
  readonly seatId: SeatId;
  readonly teamId: TeamId;
  readonly signal: TeamSignalType;
  readonly handNumber: number;
}

export type TransportUpdate =
  | {
      readonly type: 'STATE_SYNC';
      readonly observation: PlayerObservation | null;
      readonly events: readonly DomainEvent[];
      readonly source: 'init' | 'action' | 'remote' | 'restore' | 'reset';
    }
  | {
      readonly type: 'TEAM_SIGNAL';
      readonly payload: TransportTeamSignal;
    }
  | {
      readonly type: 'CONNECTION_STATUS';
      readonly connected: boolean;
      readonly reconnecting?: boolean;
      readonly error?: string;
    };

export interface MatchTransport {
  readonly kind: TransportKind;
  getViewerSeatId(): SeatId;
  getObservation(): PlayerObservation | null;
  getSeatNames(): Record<number, string>;
  dispatchAction(action: PlayerAction): Promise<ActionDispatchResult>;
  sendTeamSignal?(signal: TeamSignalType): Promise<void>;
  subscribe(listener: (update: TransportUpdate) => void): () => void;
  dispose(): void;
}
