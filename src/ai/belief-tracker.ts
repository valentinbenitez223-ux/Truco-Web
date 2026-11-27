import { PlayerObservation, SeatId } from '../engine/index.js';
import {
  CARD_HI_BIT,
  CARD_LO_BIT,
  CARD_STRENGTH,
  cardIdToIndex,
  getHandTable,
  TOTAL_HANDS,
} from './hand-table.js';
import { PublicAiEvent } from './types.js';

export interface BeliefBuildOptions {
  readonly oppSeatId: SeatId;
  readonly currentHandEvents: readonly PublicAiEvent[];
  readonly estimatedOppBluffRate: number;
  readonly applySoftConstraints: boolean;
}

export interface BeliefDistribution {
  readonly count: number;
  readonly handIndices: Uint16Array;
  readonly weights: Float32Array;
  readonly cdf: Float32Array;
  readonly oppPlayedLo: number;
  readonly oppPlayedHi: number;
  getEnvidoWinProb(myScore: number, iAmMano: boolean): number;
  getFlorWinProb(myFlorScore: number, iAmMano: boolean): number;
  getExpectedRemainingPower(): number;
  sampleHandIndex(rng: () => number): number;
  extractRemainingCardIndices(handIdx: number): number[];
}

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function extractCurrentHandEvents(
  allEvents: readonly PublicAiEvent[],
  handNumber: number,
): readonly PublicAiEvent[] {
  let startIdx = 0;
  for (let i = allEvents.length - 1; i >= 0; i -= 1) {
    const ev = allEvents[i]!;
    if (ev.type === 'HAND_STARTED' && ev.handNumber === handNumber) {
      startIdx = i;
      break;
    }
  }
  return allEvents.slice(startIdx);
}

/**
 * Computes the opponent's upper-bound score when they declared "Son buenas".
 */
function inferSonBuenasUpperBound(
  obs: PlayerObservation,
  handEvents: readonly PublicAiEvent[],
  oppSeatId: SeatId,
  kind: 'ENVIDO' | 'FLOR',
): number | null {
  const scoreEventType = kind === 'ENVIDO' ? 'ENVIDO_SCORE_DECLARED' : 'FLOR_SCORE_DECLARED';
  const sonBuenasType = kind === 'ENVIDO' ? 'ENVIDO_SON_BUENAS' : 'FLOR_SON_BUENAS';

  let runningBest = -1;
  for (const ev of handEvents) {
    if (ev.type === scoreEventType) {
      if (ev.score > runningBest) {
        runningBest = ev.score;
      }
    } else if (ev.type === sonBuenasType && ev.seatId === oppSeatId) {
      return runningBest >= 0 ? runningBest : null;
    }
  }

  // Fallback directly from PublicSeatView when historical events are absent.
  let maxDeclared = -1;
  for (const s of obs.seats) {
    const val = kind === 'ENVIDO' ? s.declaredEnvido : s.declaredFlor;
    if (val !== null && val > maxDeclared) {
      maxDeclared = val;
    }
  }
  return maxDeclared >= 0 ? maxDeclared : null;
}

/**
 * Checks whether opponent proved they had NO Flor during trick 0 in withFlor mode.
 */
function inferNoFlorProven(
  obs: PlayerObservation,
  handEvents: readonly PublicAiEvent[],
  oppSeatId: SeatId,
): boolean {
  if (!obs.config.withFlor) {
    return false;
  }
  const oppSeat = obs.seats[oppSeatId];
  if (!oppSeat || oppSeat.hasDeclaredFlor) {
    return false;
  }
  if (oppSeat.cardsPlayed.length > 0) {
    return true;
  }
  // In trick 0, calling/accepting/rejecting Envido or calling/accepting Truco locks if undeclared Flor.
  let trickAtEvent = 0;
  for (const ev of handEvents) {
    if (ev.type === 'TRICK_RESOLVED') {
      trickAtEvent = Math.min(2, ev.trickIndex + 1);
    }
    if (trickAtEvent !== 0) {
      continue;
    }
    if (
      (ev.type === 'ENVIDO_CALLED' ||
        ev.type === 'ENVIDO_ACCEPTED' ||
        ev.type === 'ENVIDO_REJECTED' ||
        ev.type === 'TRUCO_CALLED' ||
        ev.type === 'TRUCO_ACCEPTED') &&
      ev.seatId === oppSeatId
    ) {
      return true;
    }
  }
  return false;
}

interface SoftEvidence {
  readonly envidoCalls: readonly ('ENVIDO' | 'REAL_ENVIDO' | 'FALTA_ENVIDO')[];
  readonly acceptedEnvido: boolean;
  readonly rejectedEnvido: boolean;
  readonly trucoCalls: readonly (1 | 2 | 3)[];
  readonly acceptedTruco: boolean;
}

function collectSoftEvidence(
  handEvents: readonly PublicAiEvent[],
  oppSeatId: SeatId,
): SoftEvidence {
  const envidoCalls: ('ENVIDO' | 'REAL_ENVIDO' | 'FALTA_ENVIDO')[] = [];
  let acceptedEnvido = false;
  let rejectedEnvido = false;
  const trucoCalls: (1 | 2 | 3)[] = [];
  let acceptedTruco = false;

  for (const ev of handEvents) {
    if (ev.type === 'ENVIDO_CALLED' && ev.seatId === oppSeatId) {
      envidoCalls.push(ev.call);
    } else if (ev.type === 'ENVIDO_ACCEPTED' && ev.seatId === oppSeatId) {
      acceptedEnvido = true;
    } else if (ev.type === 'ENVIDO_REJECTED' && ev.seatId === oppSeatId) {
      rejectedEnvido = true;
    } else if (ev.type === 'TRUCO_CALLED' && ev.seatId === oppSeatId) {
      trucoCalls.push(ev.level);
    } else if (ev.type === 'TRUCO_ACCEPTED' && ev.seatId === oppSeatId) {
      acceptedTruco = true;
    }
  }

  return { envidoCalls, acceptedEnvido, rejectedEnvido, trucoCalls, acceptedTruco };
}

/**
 * Builds the Bayesian posterior distribution over all compatible 3-card initial rival hands
 * in < 1 ms using precomputed bitwise masks and soft likelihoods with bluff floors.
 */
export function buildBeliefDistribution(
  obs: PlayerObservation,
  options: BeliefBuildOptions,
): BeliefDistribution {
  const table = getHandTable();
  const oppSeat = obs.seats[options.oppSeatId];
  const viewerSeat = obs.seats[obs.viewerSeatId];
  if (!oppSeat || !viewerSeat) {
    throw new Error(`Invalid seatId in BeliefTracker: ${options.oppSeatId}`);
  }

  const handEvents = extractCurrentHandEvents(options.currentHandEvents, obs.handNumber);

  // Build exclusion bitmask (all cards seen except oppSeat's own played cards).
  let exclLo = 0;
  let exclHi = 0;

  for (const card of obs.myHand) {
    const idx = cardIdToIndex(card.id);
    exclLo = (exclLo | CARD_LO_BIT[idx]!) >>> 0;
    exclHi = exclHi | CARD_HI_BIT[idx]!;
  }
  for (const seat of obs.seats) {
    if (seat.seatId === options.oppSeatId) {
      continue;
    }
    for (const card of seat.cardsPlayed) {
      const idx = cardIdToIndex(card.id);
      exclLo = (exclLo | CARD_LO_BIT[idx]!) >>> 0;
      exclHi = exclHi | CARD_HI_BIT[idx]!;
    }
  }

  // Must-contain bitmask: cards already played by the target opponent.
  let mustLo = 0;
  let mustHi = 0;
  for (const card of oppSeat.cardsPlayed) {
    const idx = cardIdToIndex(card.id);
    mustLo = (mustLo | CARD_LO_BIT[idx]!) >>> 0;
    mustHi = mustHi | CARD_HI_BIT[idx]!;
  }
  const mustLoU = mustLo >>> 0;

  // Hard constraints from declared points, "Son buenas", and Flor absence.
  const exactEnvido = oppSeat.declaredEnvido;
  const exactFlor = oppSeat.declaredFlor;
  const mustHaveFlor = oppSeat.hasDeclaredFlor;
  const mustNotHaveFlor = inferNoFlorProven(obs, handEvents, options.oppSeatId);

  const envidoUpper =
    oppSeat.saidSonBuenas && exactEnvido === null
      ? inferSonBuenasUpperBound(obs, handEvents, options.oppSeatId, 'ENVIDO')
      : null;
  const florUpper =
    oppSeat.saidSonBuenas && oppSeat.hasDeclaredFlor && exactFlor === null
      ? inferSonBuenasUpperBound(obs, handEvents, options.oppSeatId, 'FLOR')
      : null;

  const softEvidence = options.applySoftConstraints
    ? collectSoftEvidence(handEvents, options.oppSeatId)
    : null;
  const bluffFloor = clamp(options.estimatedOppBluffRate * 0.85, 0.08, 0.45);
  const hasSoftRules =
    softEvidence !== null &&
    (softEvidence.envidoCalls.length > 0 ||
      softEvidence.acceptedEnvido ||
      softEvidence.rejectedEnvido ||
      softEvidence.trucoCalls.length > 0 ||
      softEvidence.acceptedTruco);

  const rawIndices = new Uint16Array(TOTAL_HANDS);
  const rawWeights = new Float32Array(TOTAL_HANDS);
  let count = 0;
  let totalWeight = 0;

  for (let h = 0; h < TOTAL_HANDS; h += 1) {
    const lo = table.loMask[h]!;
    const hi = table.hiMask[h]!;

    if (((lo & exclLo) >>> 0) !== 0 || (hi & exclHi) !== 0) {
      continue;
    }
    if (((lo & mustLoU) >>> 0) !== mustLoU || (hi & mustHi) !== mustHi) {
      continue;
    }

    const env = table.envidoScore[h]!;
    if (exactEnvido !== null && env !== exactEnvido) {
      continue;
    }
    if (envidoUpper !== null && env > envidoUpper) {
      continue;
    }

    const hf = table.hasFlor[h]!;
    if (mustHaveFlor && hf === 0) {
      continue;
    }
    if (mustNotHaveFlor && hf === 1) {
      continue;
    }
    const fl = table.florScore[h]!;
    if (exactFlor !== null && fl !== exactFlor) {
      continue;
    }
    if (florUpper !== null && fl > florUpper) {
      continue;
    }

    let w = 1.0;
    if (hasSoftRules && softEvidence) {
      for (const call of softEvidence.envidoCalls) {
        const center = call === 'FALTA_ENVIDO' ? 29.5 : call === 'REAL_ENVIDO' ? 27.5 : 25.5;
        const like = sigmoid((env - center) * 0.55);
        w *= bluffFloor + (1 - bluffFloor) * like;
      }
      if (softEvidence.acceptedEnvido) {
        const like = sigmoid((env - 25.0) * 0.6);
        w *= 0.16 + 0.84 * like;
      }
      if (softEvidence.rejectedEnvido) {
        const foldLike = 1 - sigmoid((env - 27.0) * 0.65);
        w *= 0.1 + 0.9 * foldLike;
      }
      if (softEvidence.trucoCalls.length > 0 || softEvidence.acceptedTruco) {
        const power = table.trucoPower[h]!;
        let trucoCenter = 0.46;
        if (softEvidence.trucoCalls.includes(3)) {
          trucoCenter = 0.62;
        } else if (softEvidence.trucoCalls.includes(2)) {
          trucoCenter = 0.54;
        }
        const like = sigmoid((power - trucoCenter) * 6.5);
        w *= bluffFloor + (1 - bluffFloor) * like;
      }
    }

    rawIndices[count] = h;
    rawWeights[count] = w;
    totalWeight += w;
    count += 1;
  }

  // Defensive fallback if hard+soft produced 0 weight (never happen under normal rules).
  if (count === 0) {
    // Relax soft + SonBuenas/Flor heuristic edge if an unexpected state occurred, preserving physical card masks.
    for (let h = 0; h < TOTAL_HANDS; h += 1) {
      const lo = table.loMask[h]!;
      const hi = table.hiMask[h]!;
      if (((lo & exclLo) >>> 0) !== 0 || (hi & exclHi) !== 0) {
        continue;
      }
      if (((lo & mustLoU) >>> 0) !== mustLoU || (hi & mustHi) !== mustHi) {
        continue;
      }
      rawIndices[count] = h;
      rawWeights[count] = 1.0;
      totalWeight += 1.0;
      count += 1;
    }
  }

  const handIndices = rawIndices.slice(0, count);
  const weights = new Float32Array(count);
  const cdf = new Float32Array(count);

  if (totalWeight <= 0) {
    const uniform = 1 / Math.max(1, count);
    let acc = 0;
    for (let i = 0; i < count; i += 1) {
      weights[i] = uniform;
      acc += uniform;
      cdf[i] = acc;
    }
  } else {
    let acc = 0;
    const invTotal = 1 / totalWeight;
    for (let i = 0; i < count; i += 1) {
      const norm = rawWeights[i]! * invTotal;
      weights[i] = norm;
      acc += norm;
      cdf[i] = acc;
    }
  }
  if (count > 0) {
    cdf[count - 1] = 1.0;
  }

  return {
    count,
    handIndices,
    weights,
    cdf,
    oppPlayedLo: mustLoU,
    oppPlayedHi: mustHi,

    getEnvidoWinProb(myScore: number, iAmMano: boolean): number {
      let winProb = 0;
      for (let i = 0; i < count; i += 1) {
        const oppEnv = table.envidoScore[handIndices[i]!]!;
        if (myScore > oppEnv || (myScore === oppEnv && iAmMano)) {
          winProb += weights[i]!;
        }
      }
      return winProb;
    },

    getFlorWinProb(myFlorScore: number, iAmMano: boolean): number {
      let florWeight = 0;
      let winWeight = 0;
      for (let i = 0; i < count; i += 1) {
        const h = handIndices[i]!;
        if (table.hasFlor[h] === 1) {
          const w = weights[i]!;
          florWeight += w;
          const oppFl = table.florScore[h]!;
          if (myFlorScore > oppFl || (myFlorScore === oppFl && iAmMano)) {
            winWeight += w;
          }
        }
      }
      if (florWeight <= 0) {
        return 1.0;
      }
      return winWeight / florWeight;
    },

    getExpectedRemainingPower(): number {
      let sum = 0;
      for (let i = 0; i < count; i += 1) {
        const h = handIndices[i]!;
        const c0 = table.c0[h]!;
        const c1 = table.c1[h]!;
        const c2 = table.c2[h]!;
        let remSum = 0;
        let remCount = 0;
        if (
          ((CARD_LO_BIT[c0]! & mustLoU) >>> 0) === 0 &&
          (CARD_HI_BIT[c0]! & mustHi) === 0
        ) {
          remSum += CARD_STRENGTH[c0]!;
          remCount += 1;
        }
        if (
          ((CARD_LO_BIT[c1]! & mustLoU) >>> 0) === 0 &&
          (CARD_HI_BIT[c1]! & mustHi) === 0
        ) {
          remSum += CARD_STRENGTH[c1]!;
          remCount += 1;
        }
        if (
          ((CARD_LO_BIT[c2]! & mustLoU) >>> 0) === 0 &&
          (CARD_HI_BIT[c2]! & mustHi) === 0
        ) {
          remSum += CARD_STRENGTH[c2]!;
          remCount += 1;
        }
        const avgStr = remCount > 0 ? remSum / (remCount * 14) : 0.35;
        sum += weights[i]! * avgStr;
      }
      return sum;
    },

    sampleHandIndex(rng: () => number): number {
      if (count <= 1) {
        return handIndices[0] ?? 0;
      }
      const r = rng();
      let lo = 0;
      let hi = count - 1;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (cdf[mid]! < r) {
          lo = mid + 1;
        } else {
          hi = mid;
        }
      }
      return handIndices[lo]!;
    },

    extractRemainingCardIndices(handIdx: number): number[] {
      const rem: number[] = [];
      const c0 = table.c0[handIdx]!;
      const c1 = table.c1[handIdx]!;
      const c2 = table.c2[handIdx]!;
      if (
        ((CARD_LO_BIT[c0]! & mustLoU) >>> 0) === 0 &&
        (CARD_HI_BIT[c0]! & mustHi) === 0
      ) {
        rem.push(c0);
      }
      if (
        ((CARD_LO_BIT[c1]! & mustLoU) >>> 0) === 0 &&
        (CARD_HI_BIT[c1]! & mustHi) === 0
      ) {
        rem.push(c1);
      }
      if (
        ((CARD_LO_BIT[c2]! & mustLoU) >>> 0) === 0 &&
        (CARD_HI_BIT[c2]! & mustHi) === 0
      ) {
        rem.push(c2);
      }
      return rem;
    },
  };
}
