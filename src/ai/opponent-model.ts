import { getTrucoStrength, SeatId, TeamId } from '../engine/index.js';
import { PublicAiEvent } from './types.js';

export interface OpponentModelStats {
  readonly envidoFoldRate: number;
  readonly trucoFoldRate: number;
  readonly observedBluffRate: number;
  readonly observedTrucoBluffRate: number;
  readonly observedEnvidoBluffRate: number;
  readonly observedEnvidoCallMean: number;
  readonly trailingAggression: number;
  readonly envidoCallRate: number;
  readonly trucoCallRate: number;
  readonly sampleHands: number;
}

const NEUTRAL_MODEL: OpponentModelStats = {
  envidoFoldRate: 0.36,
  trucoFoldRate: 0.32,
  observedBluffRate: 0.16,
  observedTrucoBluffRate: 0.16,
  observedEnvidoBluffRate: 0.14,
  observedEnvidoCallMean: 27.8,
  trailingAggression: 1.0,
  envidoCallRate: 0.3,
  trucoCallRate: 0.38,
  sampleHands: 0,
};

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

interface HandRecord {
  wasTrailing: boolean;
  oppCalledEnvido: boolean;
  oppCalledTruco: boolean;
  envidoAccepted: boolean;
  envidoRejected: boolean;
  trucoAccepted: boolean;
  trucoRejected: boolean;
  oppWentToMazo: boolean;
  weFoldedTruco: boolean;
  handEnded: boolean;
  oppCardsShown: number;
  oppMaxCardStrength: number;
  lastWinningEnvido: number;
  oppDeclaredEnvidoWhenCaller: number | null;
  oppSaidSonBuenasWhenCaller: boolean;
  sonBuenasLeaderScore: number;
}

function createEmptyHandRecord(wasTrailing: boolean): HandRecord {
  return {
    wasTrailing,
    oppCalledEnvido: false,
    oppCalledTruco: false,
    envidoAccepted: false,
    envidoRejected: false,
    trucoAccepted: false,
    trucoRejected: false,
    oppWentToMazo: false,
    weFoldedTruco: false,
    handEnded: false,
    oppCardsShown: 0,
    oppMaxCardStrength: 0,
    lastWinningEnvido: -1,
    oppDeclaredEnvidoWhenCaller: null,
    oppSaidSonBuenasWhenCaller: false,
    sonBuenasLeaderScore: -1,
  };
}

/**
 * Estimates opponent tendencies strictly from public match events over the last 8 hands
 * with exponential recency decay (w_k = 0.76^k) and low prior inertia for fast 15/30-pt adaptation.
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

  let myScore = 0;
  let oppScore = 0;
  const hands: HandRecord[] = [];
  let current: HandRecord | null = null;

  for (let i = 0; i < publicEvents.length; i += 1) {
    const ev = publicEvents[i]!;
    if (ev.type === 'POINTS_AWARDED') {
      if (ev.teamId === myTeamId) {
        myScore = ev.newScore;
      } else {
        oppScore = ev.newScore;
      }
      continue;
    }

    if (ev.type === 'HAND_STARTED') {
      current = createEmptyHandRecord(oppScore + 3 <= myScore);
      hands.push(current);
      continue;
    }

    if (!current) {
      if (
        ev.type === 'MATCH_STARTED' ||
        ev.type === 'HAND_ENDED' ||
        ev.type === 'MATCH_ENDED'
      ) {
        continue;
      }
      current = createEmptyHandRecord(oppScore + 3 <= myScore);
      hands.push(current);
    }

    switch (ev.type) {
      case 'CARD_PLAYED':
        if (ev.seatId !== mySeatId) {
          current.oppCardsShown += 1;
          const s = getTrucoStrength(ev.card);
          if (s > current.oppMaxCardStrength) {
            current.oppMaxCardStrength = s;
          }
        }
        break;

      case 'ENVIDO_CALLED':
        if (ev.seatId !== mySeatId) {
          current.oppCalledEnvido = true;
        }
        break;

      case 'ENVIDO_ACCEPTED':
        if (ev.seatId !== mySeatId) {
          current.envidoAccepted = true;
        }
        break;

      case 'ENVIDO_REJECTED':
        if (ev.seatId !== mySeatId) {
          current.envidoRejected = true;
        }
        break;

      case 'ENVIDO_SCORE_DECLARED':
        if (ev.score > current.lastWinningEnvido) {
          current.lastWinningEnvido = ev.score;
        }
        if (ev.seatId !== mySeatId && current.oppCalledEnvido) {
          current.oppDeclaredEnvidoWhenCaller = ev.score;
        }
        break;

      case 'ENVIDO_SON_BUENAS':
        if (ev.seatId !== mySeatId && current.oppCalledEnvido && current.lastWinningEnvido >= 0) {
          current.oppSaidSonBuenasWhenCaller = true;
          current.sonBuenasLeaderScore = current.lastWinningEnvido;
        }
        break;

      case 'TRUCO_CALLED':
        if (ev.seatId !== mySeatId) {
          current.oppCalledTruco = true;
        }
        break;

      case 'TRUCO_ACCEPTED':
        if (ev.seatId !== mySeatId) {
          current.trucoAccepted = true;
        }
        break;

      case 'TRUCO_REJECTED':
        if (ev.seatId !== mySeatId) {
          current.trucoRejected = true;
        } else {
          current.weFoldedTruco = true;
        }
        break;

      case 'WENT_TO_MAZO':
        if (ev.seatId !== mySeatId) {
          current.oppWentToMazo = true;
          current.handEnded = true;
        } else {
          current.weFoldedTruco = true;
        }
        break;

      case 'HAND_ENDED':
      case 'MATCH_ENDED':
        current.handEnded = true;
        break;
    }
  }

  if (hands.length === 0) {
    return NEUTRAL_MODEL;
  }

  const recentHands = hands.length > 8 ? hands.slice(hands.length - 8) : hands;
  const handsCount = recentHands.length;

  let envidoAccepts = 0;
  let envidoFolds = 0;
  let trucoAccepts = 0;
  let trucoFolds = 0;
  let envidoCallHands = 0;
  let trucoCallHands = 0;
  let totalHandWeight = 0;

  let trucoBluffDenom = 0;
  let trucoBluffNumer = 0;
  let envidoBluffDenom = 0;
  let envidoBluffNumer = 0;
  let envidoCallScoreSum = 0;
  let envidoCallScoreWeight = 0;

  let trailingWeight = 0;
  let trailingAggCalls = 0;
  let evenWeight = 0;
  let evenAggCalls = 0;

  for (let idx = 0; idx < recentHands.length; idx += 1) {
    const r = recentHands[idx]!;
    const k = recentHands.length - 1 - idx;
    const hw = Math.pow(0.76, k);
    totalHandWeight += hw;

    if (r.envidoAccepted) envidoAccepts += hw;
    if (r.envidoRejected) envidoFolds += hw;
    if (r.trucoAccepted) trucoAccepts += hw;
    if (r.trucoRejected) {
      trucoFolds += hw;
    } else if (r.oppWentToMazo) {
      trucoFolds += hw * 0.85;
    }

    if (r.oppCalledEnvido) envidoCallHands += hw;
    if (r.oppCalledTruco) trucoCallHands += hw;

    if (r.handEnded && r.oppCalledTruco && !r.weFoldedTruco && r.oppCardsShown >= 1) {
      trucoBluffDenom += hw;
      if (r.oppMaxCardStrength <= 5) {
        trucoBluffNumer += 1.0 * hw;
      } else if (r.oppMaxCardStrength <= 7) {
        trucoBluffNumer += 0.85 * hw;
      } else if (r.oppMaxCardStrength === 8) {
        trucoBluffNumer += 0.25 * hw;
      }
    }

    if (r.oppDeclaredEnvidoWhenCaller !== null) {
      const sc = r.oppDeclaredEnvidoWhenCaller;
      envidoCallScoreSum += hw * sc;
      envidoCallScoreWeight += hw;
      envidoBluffDenom += hw;
      if (sc <= 22) {
        envidoBluffNumer += 1.0 * hw;
      } else if (sc <= 24) {
        envidoBluffNumer += 0.7 * hw;
      } else if (sc === 25) {
        envidoBluffNumer += 0.25 * hw;
      }
    } else if (r.oppSaidSonBuenasWhenCaller && r.sonBuenasLeaderScore >= 0) {
      const estScore = Math.max(18, r.sonBuenasLeaderScore - 3);
      envidoCallScoreSum += hw * estScore;
      envidoCallScoreWeight += hw * 0.7;
      envidoBluffDenom += hw;
      if (r.sonBuenasLeaderScore <= 25) {
        envidoBluffNumer += 1.0 * hw;
      } else if (r.sonBuenasLeaderScore <= 27) {
        envidoBluffNumer += 0.55 * hw;
      } else if (r.sonBuenasLeaderScore === 28) {
        envidoBluffNumer += 0.25 * hw;
      }
    }

    if (r.wasTrailing) {
      trailingWeight += hw;
      if (r.oppCalledEnvido || r.oppCalledTruco) trailingAggCalls += hw;
    } else {
      evenWeight += hw;
      if (r.oppCalledEnvido || r.oppCalledTruco) evenAggCalls += hw;
    }
  }

  const w = clamp(adaptationWeight, 0.25, 1.5);
  const priorK = 2.0 / w;

  const envidoFoldRate = clamp(
    (envidoFolds + priorK * NEUTRAL_MODEL.envidoFoldRate) / (envidoFolds + envidoAccepts + priorK),
    0.08,
    0.85,
  );

  const trucoFoldRate = clamp(
    (trucoFolds + priorK * NEUTRAL_MODEL.trucoFoldRate) / (trucoFolds + trucoAccepts + priorK),
    0.08,
    0.85,
  );

  const envidoCallRate = clamp(
    (envidoCallHands + priorK * NEUTRAL_MODEL.envidoCallRate) / (totalHandWeight + priorK),
    0.08,
    0.92,
  );

  const trucoCallRate = clamp(
    (trucoCallHands + priorK * NEUTRAL_MODEL.trucoCallRate) / (totalHandWeight + priorK),
    0.08,
    0.92,
  );

  const meanPriorK = 2.2 / w;
  const observedEnvidoCallMean = clamp(
    (envidoCallScoreSum + meanPriorK * NEUTRAL_MODEL.observedEnvidoCallMean) /
      (envidoCallScoreWeight + meanPriorK),
    21.0,
    32.0,
  );

  let observedTrucoBluffRate = clamp(
    (trucoBluffNumer + priorK * NEUTRAL_MODEL.observedTrucoBluffRate) / (trucoBluffDenom + priorK),
    0.04,
    0.78,
  );
  let observedEnvidoBluffRate = clamp(
    (envidoBluffNumer + priorK * NEUTRAL_MODEL.observedEnvidoBluffRate) / (envidoBluffDenom + priorK),
    0.04,
    0.75,
  );

  // Frequency-based bluff floor: nobody legitimately holds value Truco/Envido >60% of hands.
  if (handsCount >= 3 && trucoCallRate > 0.6) {
    observedTrucoBluffRate = Math.max(
      observedTrucoBluffRate,
      clamp((trucoCallRate - 0.48) * 0.9, 0.04, 0.78),
    );
  }
  if (handsCount >= 3 && envidoCallRate > 0.55) {
    observedEnvidoBluffRate = Math.max(
      observedEnvidoBluffRate,
      clamp((envidoCallRate - 0.45) * 0.85, 0.04, 0.75),
    );
  }

  let observedBluffRate: number;
  if (trucoBluffDenom > 0.25 && envidoBluffDenom <= 0.25) {
    observedBluffRate = clamp(0.8 * observedTrucoBluffRate + 0.2 * observedEnvidoBluffRate, 0.04, 0.75);
  } else if (envidoBluffDenom > 0.25 && trucoBluffDenom <= 0.25) {
    observedBluffRate = clamp(0.2 * observedTrucoBluffRate + 0.8 * observedEnvidoBluffRate, 0.04, 0.75);
  } else {
    observedBluffRate = clamp(0.55 * observedTrucoBluffRate + 0.45 * observedEnvidoBluffRate, 0.04, 0.75);
  }

  const trailRate = (trailingAggCalls + 1.0 * 0.45) / (trailingWeight + 1.0);
  const evenRate = (evenAggCalls + 1.0 * 0.45) / (evenWeight + 1.0);
  const trailingAggression = clamp(trailRate / Math.max(0.18, evenRate), 0.75, 1.45);

  return {
    envidoFoldRate,
    trucoFoldRate,
    observedBluffRate,
    observedTrucoBluffRate,
    observedEnvidoBluffRate,
    observedEnvidoCallMean,
    trailingAggression,
    envidoCallRate,
    trucoCallRate,
    sampleHands: handsCount,
  };
}
