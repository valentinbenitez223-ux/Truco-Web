import { SeatId, TeamId } from '../engine/index.js';
import { PublicAiEvent } from './types.js';

export interface OpponentModelStats {
  readonly envidoFoldRate: number;
  readonly trucoFoldRate: number;
  readonly observedBluffRate: number;
  readonly trailingAggression: number;
  readonly envidoCallRate: number;
  readonly trucoCallRate: number;
  readonly sampleHands: number;
}

const NEUTRAL_MODEL: OpponentModelStats = {
  envidoFoldRate: 0.36,
  trucoFoldRate: 0.32,
  observedBluffRate: 0.16,
  trailingAggression: 1.0,
  envidoCallRate: 0.3,
  trucoCallRate: 0.38,
  sampleHands: 0,
};

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Estimates opponent tendencies strictly from public match events in a sliding window
 * (last 16 hands) blended with neutral Bayesian priors.
 */
export function buildOpponentModel(
  publicEvents: readonly PublicAiEvent[],
  mySeatId: SeatId,
  myTeamId: TeamId,
  adaptationWeight: number,
): OpponentModelStats {
  if (adaptationWeight <= 0 || publicEvents.length === 0) {
    return NEUTRAL_MODEL;
  }

  // Locate start of the last 16 hands.
  const handStartIndices: number[] = [];
  for (let i = 0; i < publicEvents.length; i += 1) {
    if (publicEvents[i]!.type === 'HAND_STARTED') {
      handStartIndices.push(i);
    }
  }
  const windowStart =
    handStartIndices.length > 16 ? handStartIndices[handStartIndices.length - 16]! : 0;

  let envidoAccepts = 0;
  let envidoFolds = 0;
  let trucoAccepts = 0;
  let trucoFolds = 0;
  let envidoCallHands = 0;
  let trucoCallHands = 0;
  let bluffSamples = 0;
  let observedBluffs = 0;
  let handsCount = 0;

  let myScore = 0;
  let oppScore = 0;
  let trailingHands = 0;
  let trailingAggCalls = 0;
  let evenHands = 0;
  let evenAggCalls = 0;

  let oppCalledEnvidoThisHand = false;
  let oppCalledTrucoThisHand = false;
  let oppShowedHighCardThisHand = false;
  let oppCardsShownThisHand = 0;
  let trucoEndedByFold = false;
  let lastWinningEnvido = -1;
  let handWasTrailing = false;

  const flushHand = (): void => {
    if (handsCount === 0) return;
    if (oppCalledEnvidoThisHand) envidoCallHands += 1;
    if (oppCalledTrucoThisHand) trucoCallHands += 1;
    // Only count Truco bluff evidence when opponent actually showed >= 2 cards (not when we folded!)
    if (oppCalledTrucoThisHand && !trucoEndedByFold && oppCardsShownThisHand >= 2) {
      bluffSamples += 1;
      if (!oppShowedHighCardThisHand) {
        observedBluffs += 0.7;
      }
    }
    if (handWasTrailing) {
      trailingHands += 1;
      if (oppCalledEnvidoThisHand || oppCalledTrucoThisHand) trailingAggCalls += 1;
    } else {
      evenHands += 1;
      if (oppCalledEnvidoThisHand || oppCalledTrucoThisHand) evenAggCalls += 1;
    }
  };

  for (let i = 0; i < publicEvents.length; i += 1) {
    const ev = publicEvents[i]!;
    if (ev.type === 'POINTS_AWARDED') {
      if (ev.teamId === myTeamId) {
        myScore = ev.newScore;
      } else {
        oppScore = ev.newScore;
      }
    }

    if (i < windowStart) {
      continue;
    }

    switch (ev.type) {
      case 'HAND_STARTED':
        flushHand();
        handsCount += 1;
        oppCalledEnvidoThisHand = false;
        oppCalledTrucoThisHand = false;
        oppShowedHighCardThisHand = false;
        oppCardsShownThisHand = 0;
        trucoEndedByFold = false;
        lastWinningEnvido = -1;
        handWasTrailing = oppScore + 3 <= myScore;
        break;

      case 'CARD_PLAYED':
        if (ev.seatId !== mySeatId) {
          oppCardsShownThisHand += 1;
          const r = ev.card.rank;
          const s = ev.card.suit;
          const isHigh =
            (r === 1 && (s === 'espada' || s === 'basto')) ||
            (r === 7 && (s === 'espada' || s === 'oro')) ||
            r === 3 ||
            r === 2;
          if (isHigh) {
            oppShowedHighCardThisHand = true;
          }
        }
        break;

      case 'TRUCO_REJECTED':
        trucoEndedByFold = true;
        if (ev.seatId !== mySeatId) {
          trucoFolds += 1;
        }
        break;

      case 'WENT_TO_MAZO':
        trucoEndedByFold = true;
        break;

      case 'ENVIDO_CALLED':
        if (ev.seatId !== mySeatId) {
          oppCalledEnvidoThisHand = true;
        }
        break;

      case 'ENVIDO_ACCEPTED':
        if (ev.seatId !== mySeatId) {
          envidoAccepts += 1;
        }
        break;

      case 'ENVIDO_REJECTED':
        if (ev.seatId !== mySeatId) {
          envidoFolds += 1;
        }
        break;

      case 'ENVIDO_SCORE_DECLARED':
        if (ev.score > lastWinningEnvido) {
          lastWinningEnvido = ev.score;
        }
        if (ev.seatId !== mySeatId && oppCalledEnvidoThisHand) {
          bluffSamples += 1;
          if (ev.score < 25) {
            observedBluffs += 1;
          }
        }
        break;

      case 'ENVIDO_SON_BUENAS':
        if (ev.seatId !== mySeatId && oppCalledEnvidoThisHand && lastWinningEnvido >= 0) {
          bluffSamples += 1;
          if (lastWinningEnvido <= 25) {
            observedBluffs += 1;
          } else if (lastWinningEnvido <= 28) {
            observedBluffs += 0.45;
          }
        }
        break;

      case 'TRUCO_CALLED':
        if (ev.seatId !== mySeatId) {
          oppCalledTrucoThisHand = true;
        }
        break;

      case 'TRUCO_ACCEPTED':
        if (ev.seatId !== mySeatId) {
          trucoAccepts += 1;
        }
        break;
    }
  }
  flushHand();

  const w = clamp(adaptationWeight, 0.2, 1.5);
  const priorK = 6 / w;

  const envidoFoldRate = clamp(
    (envidoFolds + priorK * NEUTRAL_MODEL.envidoFoldRate) /
      (envidoFolds + envidoAccepts + priorK),
    0.12,
    0.72,
  );

  const trucoFoldRate = clamp(
    (trucoFolds + priorK * NEUTRAL_MODEL.trucoFoldRate) / (trucoFolds + trucoAccepts + priorK),
    0.1,
    0.68,
  );

  const observedBluffRate = clamp(
    (observedBluffs + priorK * NEUTRAL_MODEL.observedBluffRate) / (bluffSamples + priorK),
    0.05,
    0.55,
  );

  const envidoCallRate = clamp(
    (envidoCallHands + priorK * NEUTRAL_MODEL.envidoCallRate) / (handsCount + priorK),
    0.1,
    0.75,
  );

  const trucoCallRate = clamp(
    (trucoCallHands + priorK * NEUTRAL_MODEL.trucoCallRate) / (handsCount + priorK),
    0.12,
    0.85,
  );

  const trailRate = (trailingAggCalls + 1.5 * 0.5) / (trailingHands + 1.5);
  const evenRate = (evenAggCalls + 1.5 * 0.5) / (evenHands + 1.5);
  const trailingAggression = clamp(trailRate / Math.max(0.18, evenRate), 0.75, 1.45);

  return {
    envidoFoldRate,
    trucoFoldRate,
    observedBluffRate,
    trailingAggression,
    envidoCallRate,
    trucoCallRate,
    sampleHands: handsCount,
  };
}
