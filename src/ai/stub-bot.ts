import { Action, createMulberry32, PlayerObservation } from '../engine/index.js';
import { BotSpeed } from './types.js';

export type { BotSpeed };

const ACTION_WEIGHTS: Record<Action['type'], number> = {
  DECLARE_FLOR: 1000,
  PLAY_CARD: 32,
  CALL_ENVIDO: 10,
  CALL_REAL_ENVIDO: 5,
  CALL_FALTA_ENVIDO: 2,
  CALL_TRUCO: 14,
  CALL_RETRUCO: 10,
  CALL_VALE_CUATRO: 6,
  ACCEPT_ENVIDO: 55,
  ACCEPT_TRUCO: 55,
  CON_FLOR_QUIERO: 55,
  REJECT_ENVIDO: 25,
  REJECT_TRUCO: 25,
  CON_FLOR_ME_ACHICO: 25,
  CONTRAFLOR: 12,
  CONTRAFLOR_RESTO: 6,
  GO_TO_MAZO: 3,
  START_NEXT_HAND: 100,
};

/**
 * Minimal legal stub bot retained for Phase 2 unit test compatibility (U-13).
 * Zero-Cheating compliant: consumes exclusively PlayerObservation and uses Mulberry32.
 */
export class StubBot {
  private readonly rng: () => number;

  public constructor(seed: number) {
    this.rng = createMulberry32(seed >>> 0);
  }

  /**
   * Selects one action strictly from observation.legalActions.
   */
  public chooseAction(observation: PlayerObservation): Action | null {
    const actions = observation.legalActions;
    if (actions.length === 0) {
      return null;
    }

    const florAction = actions.find((action) => action.type === 'DECLARE_FLOR');
    if (florAction) {
      return florAction;
    }

    let totalWeight = 0;
    const weights = new Array<number>(actions.length);
    for (let i = 0; i < actions.length; i += 1) {
      const action = actions[i]!;
      const w = ACTION_WEIGHTS[action.type];
      weights[i] = w;
      totalWeight += w;
    }

    if (totalWeight <= 0) {
      const idx = Math.floor(this.rng() * actions.length);
      return actions[idx] ?? actions[0] ?? null;
    }

    const roll = this.rng() * totalWeight;
    let cumulative = 0;
    for (let i = 0; i < actions.length; i += 1) {
      cumulative += weights[i] ?? 0;
      if (roll < cumulative) {
        return actions[i]!;
      }
    }

    return actions[actions.length - 1]!;
  }

  /**
   * Returns a cosmetic think delay in ms: uniform [550, 800] for normal, 200 for fast.
   */
  public nextDelayMs(speed: BotSpeed): number {
    if (speed === 'fast') {
      return 200;
    }
    return Math.round(550 + this.rng() * 250);
  }
}
