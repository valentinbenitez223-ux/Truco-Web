import { Card, PlayerObservation, SeatId } from '../engine/index.ts';
import {
  CARD_HI_BIT,
  CARD_LO_BIT,
  CARD_STRENGTH,
  cardIdToIndex,
  getHandTable,
  TOTAL_HANDS,
} from './hand-table.ts';
import { PublicAiEvent } from './types.ts';

export interface BeliefBuildOptions {
  readonly oppSeatId: SeatId;
  readonly currentHandEvents: readonly PublicAiEvent[];
  readonly estimatedOppBluffRate: number;
  readonly estimatedOppTrucoBluffRate?: number;
  readonly estimatedOppEnvidoBluffRate?: number;
  readonly estimatedOppTrucoCallRate?: number;
  readonly estimatedOppEnvidoCallRate?: number;
  readonly estimatedOppEnvidoCallMean?: number;
  readonly estimatedOppEarlyTrucoBluffRate?: number;
  readonly estimatedOppLateTrucoBluffRate?: number;
  readonly applySoftConstraints: boolean;
  readonly deepInference?: boolean;
  readonly extraDeadCards?: readonly Card[];
}

export interface RepresentativeHandSlice {
  readonly handIndices: Uint16Array;
  readonly weights: Float32Array;
  readonly count: number;
}

export interface BeliefDistribution {
  readonly count: number;
  readonly handIndices: Uint16Array;
  readonly weights: Float32Array;
  readonly cdf: Float32Array;
  readonly oppPlayedLo: number;
  readonly oppPlayedHi: number;
  readonly oppPassedEnvido: 'NONE' | 'MANO' | 'PIE';
  getEnvidoWinProb(myScore: number, iAmMano: boolean): number;
  getFlorWinProb(myFlorScore: number, iAmMano: boolean): number;
  getExpectedRemainingPower(): number;
  getCardProbability(cardIdx: number): number;
  getRepresentativeHands(maxHands: number): RepresentativeHandSlice;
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
 * Strictly aligned with engine rules: in 1v1 Mano always declares first, so anyone
 * saying "Son buenas" speaks after the leader and loses ties -> env <= bestDeclared.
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
  readonly trucoCallTrickIndex: 0 | 1 | 2 | null;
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
  let trickAtEvent: 0 | 1 | 2 = 0;
  let trucoCallTrickIndex: 0 | 1 | 2 | null = null;

  for (const ev of handEvents) {
    if (ev.type === 'TRICK_RESOLVED') {
      trickAtEvent = Math.min(2, ev.trickIndex + 1) as 0 | 1 | 2;
    } else if (ev.type === 'ENVIDO_CALLED' && ev.seatId === oppSeatId) {
      envidoCalls.push(ev.call);
    } else if (ev.type === 'ENVIDO_ACCEPTED' && ev.seatId === oppSeatId) {
      acceptedEnvido = true;
    } else if (ev.type === 'ENVIDO_REJECTED' && ev.seatId === oppSeatId) {
      rejectedEnvido = true;
    } else if (ev.type === 'TRUCO_CALLED' && ev.seatId === oppSeatId) {
      trucoCalls.push(ev.level);
      trucoCallTrickIndex = trickAtEvent;
    } else if (ev.type === 'TRUCO_ACCEPTED' && ev.seatId === oppSeatId) {
      acceptedTruco = true;
    }
  }

  return {
    envidoCalls,
    acceptedEnvido,
    rejectedEnvido,
    trucoCalls,
    acceptedTruco,
    trucoCallTrickIndex,
  };
}

/**
 * Detects whether the rival explicitly bypassed a legal Envido opportunity during Trick 0
 * ("negative inference" without falsely equating pass with 0% high-Envido probability).
 */
function detectOppPassedEnvido(
  obs: PlayerObservation,
  handEvents: readonly PublicAiEvent[],
  oppSeatId: SeatId,
): 'NONE' | 'MANO' | 'PIE' {
  const oppSeat = obs.seats[oppSeatId];
  if (!oppSeat || oppSeat.declaredEnvido !== null || oppSeat.hasDeclaredFlor) {
    return 'NONE';
  }

  let evTrick = 0;
  let envidoOrFlorClosed = false;
  let viewerCalledTrucoT0 = false;
  let passed: 'NONE' | 'MANO' | 'PIE' = 'NONE';

  for (const ev of handEvents) {
    if (
      ev.type === 'ENVIDO_CALLED' ||
      ev.type === 'ENVIDO_ACCEPTED' ||
      ev.type === 'ENVIDO_REJECTED' ||
      ev.type === 'ENVIDO_CANCELLED_BY_FLOR' ||
      ev.type === 'FLOR_DECLARED' ||
      ev.type === 'FLOR_ACCEPTED' ||
      ev.type === 'FLOR_ACHICO'
    ) {
      envidoOrFlorClosed = true;
      continue;
    }
    if (ev.type === 'TRICK_RESOLVED') {
      evTrick = Math.min(2, ev.trickIndex + 1);
      continue;
    }
    if (envidoOrFlorClosed || evTrick !== 0) {
      continue;
    }
    if (ev.type === 'CARD_PLAYED' && ev.seatId === oppSeatId) {
      passed = oppSeatId === obs.manoSeatId ? 'MANO' : 'PIE';
    } else if (ev.type === 'TRUCO_CALLED' && ev.seatId !== oppSeatId) {
      viewerCalledTrucoT0 = true;
    } else if (
      viewerCalledTrucoT0 &&
      (ev.type === 'TRUCO_ACCEPTED' || ev.type === 'TRUCO_CALLED') &&
      ev.seatId === oppSeatId
    ) {
      passed = 'PIE';
    }
  }

  if (
    passed === 'NONE' &&
    oppSeat.cardsPlayed.length > 0 &&
    obs.envido.chain.length === 0 &&
    obs.envido.pendingCallerSeatId === null &&
    obs.envido.winnerTeam === null &&
    obs.flor.declaredSeatIds.length === 0
  ) {
    passed = oppSeatId === obs.manoSeatId ? 'MANO' : 'PIE';
  }

  return passed;
}

function computeTrick0PlayPatternLikelihood(
  c0: number,
  c1: number,
  c2: number,
  oppT0Idx: number,
  oppS0: number,
  oppWasMano: boolean,
  myS0: number | null,
): number {
  let rA = c0;
  let rB = c1;
  if (c0 === oppT0Idx) {
    rA = c1;
    rB = c2;
  } else if (c1 === oppT0Idx) {
    rA = c0;
    rB = c2;
  }
  const sA = CARD_STRENGTH[rA]!;
  const sB = CARD_STRENGTH[rB]!;
  const remHi = sA >= sB ? sA : sB;
  const remLo = sA >= sB ? sB : sA;

  if (!oppWasMano && myS0 !== null) {
    // Rival was Pie reacting to our Trick 0 card `myS0`
    if (oppS0 > myS0) {
      // Won 1st: rational players win with cheapest strict winner unless preserving trap/suit
      if ((sA > myS0 && sA < oppS0) || (sB > myS0 && sB < oppS0)) {
        return 0.38;
      }
      if (oppS0 >= 11 && remHi <= myS0) {
        return 1.14;
      }
      return 1.0;
    }
    if (oppS0 === myS0) {
      // Tied 1st (parda táctica): slightly higher posterior weight with strong backup
      let m = remHi >= 11 ? 1.3 : remHi >= 9 ? 1.13 : remHi <= 6 ? 0.72 : 1.0;
      if (remHi < 10 && ((sA > myS0 && sA <= Math.min(9, myS0 + 2)) || (sB > myS0 && sB <= Math.min(9, myS0 + 2)))) {
        m *= 0.74;
      }
      return m;
    }
    // Lost 1st (`oppS0 < myS0`): unlikely to pass up a cheap winner (`<=10`) unless weak or slow-playing a brava
    if (
      remHi < 11 &&
      ((sA > myS0 && sA <= Math.min(10, myS0 + 3)) || (sB > myS0 && sB <= Math.min(10, myS0 + 3)))
    ) {
      return 0.38;
    }
    if (remHi >= 11 && remLo <= 5 && oppS0 <= 5) {
      return 1.18;
    }
    if (remHi < myS0) {
      return 1.18;
    }
    return 1.0;
  }

  // Rival was Mano leading Trick 0 with `oppS0`
  if (oppS0 <= 5) {
    if (remHi >= 11 && remLo <= 6) return 1.18;
    if (remHi <= 7) return 1.1;
    if (remHi >= 8 && remLo >= 7) return 0.66;
  } else if (oppS0 >= 12) {
    if (remHi >= 9) return 1.2;
    if (remHi <= 7) return 0.68;
  } else if (oppS0 >= 11) {
    if (remHi >= 8 && remHi <= 10 && remLo <= 7) return 0.74;
    if (remHi >= 11) return 1.15;
  }
  return 1.0;
}

function computeRemainingPowerForHand(
  c0: number,
  c1: number,
  c2: number,
  mustLoU: number,
  mustHi: number,
): number {
  let remSum = 0;
  let remMax = 0;
  let remCount = 0;

  if (((CARD_LO_BIT[c0]! & mustLoU) >>> 0) === 0 && (CARD_HI_BIT[c0]! & mustHi) === 0) {
    const s = CARD_STRENGTH[c0]!;
    remSum += s;
    if (s > remMax) remMax = s;
    remCount += 1;
  }
  if (((CARD_LO_BIT[c1]! & mustLoU) >>> 0) === 0 && (CARD_HI_BIT[c1]! & mustHi) === 0) {
    const s = CARD_STRENGTH[c1]!;
    remSum += s;
    if (s > remMax) remMax = s;
    remCount += 1;
  }
  if (((CARD_LO_BIT[c2]! & mustLoU) >>> 0) === 0 && (CARD_HI_BIT[c2]! & mustHi) === 0) {
    const s = CARD_STRENGTH[c2]!;
    remSum += s;
    if (s > remMax) remMax = s;
    remCount += 1;
  }

  if (remCount === 0) return 0.35;
  const avgNorm = remSum / (remCount * 14);
  const maxNorm = remMax / 14;
  const bravaBonus = remMax >= 13 ? 0.08 : remMax >= 11 ? 0.04 : 0;
  return clamp(0.45 * avgNorm + 0.55 * maxNorm + bravaBonus, 0.05, 1.0);
}

/**
 * Builds the Bayesian posterior distribution over all compatible 3-card initial rival hands
 * in < 1 ms using precomputed bitwise masks and bluff/style-calibrated soft likelihoods.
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
  if (options.extraDeadCards) {
    for (const card of options.extraDeadCards) {
      const idx = cardIdToIndex(card.id);
      exclLo = (exclLo | CARD_LO_BIT[idx]!) >>> 0;
      exclHi = exclHi | CARD_HI_BIT[idx]!;
    }
  }

  let mustLo = 0;
  let mustHi = 0;
  for (const card of oppSeat.cardsPlayed) {
    const idx = cardIdToIndex(card.id);
    mustLo = (mustLo | CARD_LO_BIT[idx]!) >>> 0;
    mustHi = mustHi | CARD_HI_BIT[idx]!;
  }
  const mustLoU = mustLo >>> 0;
  const oppHasPlayed = oppSeat.cardsPlayed.length > 0;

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
  const deepInference = options.deepInference === true;
  const oppPassedEnvido = deepInference
    ? detectOppPassedEnvido(obs, handEvents, options.oppSeatId)
    : 'NONE';

  const baseTrucoBluff = options.estimatedOppTrucoBluffRate ?? options.estimatedOppBluffRate;
  const trucoBluff =
    deepInference && softEvidence?.trucoCallTrickIndex === 0 && options.estimatedOppEarlyTrucoBluffRate !== undefined
      ? Math.max(options.estimatedOppEarlyTrucoBluffRate, baseTrucoBluff * 0.95)
      : deepInference &&
          softEvidence?.trucoCallTrickIndex === 2 &&
          options.estimatedOppLateTrucoBluffRate !== undefined
        ? Math.max(options.estimatedOppLateTrucoBluffRate, baseTrucoBluff * 0.95)
        : baseTrucoBluff;
  const envidoBluff = options.estimatedOppEnvidoBluffRate ?? options.estimatedOppBluffRate;
  const trucoCallRate = options.estimatedOppTrucoCallRate ?? 0.38;
  const envidoCallRate = options.estimatedOppEnvidoCallRate ?? 0.3;
  const envidoCallMean = options.estimatedOppEnvidoCallMean ?? 27.8;

  const envidoMeanShift = clamp((envidoCallMean - 27.8) * 0.55, -2.5, 2.5);
  const envidoBluffFloor = deepInference
    ? clamp(
        Math.max(envidoBluff * 0.85, (envidoCallRate - 0.45) * 1.15),
        0.05,
        0.78,
      )
    : clamp(
        Math.max(envidoBluff, (envidoCallRate - 0.42) * 1.15) * 1.05,
        0.06,
        0.78,
      );
  const trucoBluffFloor = clamp(
    Math.max(trucoBluff, (trucoCallRate - 0.45) * 1.15) * 1.05,
    0.06,
    0.82,
  );

  const oppScore = obs.teams[oppSeat.teamId].score;
  const applyNegativeEnvido =
    deepInference &&
    oppPassedEnvido !== 'NONE' &&
    exactEnvido === null &&
    envidoUpper === null &&
    !mustHaveFlor;
  const negScoreBuf = oppScore >= obs.config.targetScore - 2 ? 0.05 : 0;
  const negCallScale = clamp((envidoCallRate - 0.15) / 0.35, 0.35, 1.35);
  const negFloor =
    oppPassedEnvido === 'PIE'
      ? clamp(0.11 - (negCallScale - 0.8) * 0.04 + negScoreBuf, 0.06, 0.22)
      : clamp(0.18 - (negCallScale - 0.8) * 0.05 + negScoreBuf, 0.1, 0.3);
  const negCenter = oppPassedEnvido === 'PIE' ? 25.0 : 26.2;
  const negSlope = oppPassedEnvido === 'PIE' ? 0.72 : 0.65;

  const trick0 = obs.tricks[0];
  const oppT0Play = deepInference
    ? trick0?.plays.find((p) => p.seatId === options.oppSeatId)
    : undefined;
  const viewerT0Play = deepInference
    ? trick0?.plays.find((p) => p.seatId === obs.viewerSeatId)
    : undefined;
  const oppT0Idx = oppT0Play ? cardIdToIndex(oppT0Play.card.id) : -1;
  const oppT0Str = oppT0Idx >= 0 ? CARD_STRENGTH[oppT0Idx]! : 0;
  const oppWasMano = options.oppSeatId === obs.manoSeatId;
  const viewerT0Str = viewerT0Play ? CARD_STRENGTH[cardIdToIndex(viewerT0Play.card.id)]! : null;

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
    if (applyNegativeEnvido) {
      const passLike = 1 - sigmoid((env - negCenter) * negSlope);
      w *= negFloor + (1 - negFloor) * passLike;
    }
    if (oppT0Idx >= 0) {
      w *= computeTrick0PlayPatternLikelihood(
        table.c0[h]!,
        table.c1[h]!,
        table.c2[h]!,
        oppT0Idx,
        oppT0Str,
        oppWasMano,
        viewerT0Str,
      );
    }
    if (hasSoftRules && softEvidence) {
      for (const call of softEvidence.envidoCalls) {
        const baseCenter = deepInference
          ? call === 'FALTA_ENVIDO'
            ? 30.0
            : call === 'REAL_ENVIDO'
              ? 28.0
              : 26.2
          : call === 'FALTA_ENVIDO'
            ? 29.5
            : call === 'REAL_ENVIDO'
              ? 27.5
              : 25.5;
        const center = baseCenter + envidoMeanShift;
        const like = sigmoid((env - center) * (deepInference ? 0.72 : 0.55));
        w *= envidoBluffFloor + (1 - envidoBluffFloor) * like;
      }
      if (softEvidence.acceptedEnvido) {
        const like = sigmoid((env - 25.0) * 0.6);
        const acceptFloor = clamp(0.14 + envidoBluffFloor * 0.25, 0.14, 0.42);
        w *= acceptFloor + (1 - acceptFloor) * like;
      }
      if (softEvidence.rejectedEnvido) {
        const foldLike = 1 - sigmoid((env - 27.0) * 0.65);
        w *= 0.1 + 0.9 * foldLike;
      }
      if (softEvidence.trucoCalls.length > 0 || softEvidence.acceptedTruco) {
        const basePower = table.trucoPower[h]!;
        const effPower = oppHasPlayed
          ? 0.35 * basePower +
            0.65 *
              computeRemainingPowerForHand(
                table.c0[h]!,
                table.c1[h]!,
                table.c2[h]!,
                mustLoU,
                mustHi,
              )
          : basePower;
        let trucoCenter = 0.46;
        if (softEvidence.trucoCalls.includes(3)) {
          trucoCenter = 0.62;
        } else if (softEvidence.trucoCalls.includes(2)) {
          trucoCenter = 0.54;
        }
        const like = sigmoid((effPower - trucoCenter) * 6.5);
        w *= trucoBluffFloor + (1 - trucoBluffFloor) * like;
      }
    }

    rawIndices[count] = h;
    rawWeights[count] = w;
    totalWeight += w;
    count += 1;
  }

  if (count === 0) {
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
    oppPassedEnvido,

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

    getCardProbability(cardIdx: number): number {
      const bitLo = CARD_LO_BIT[cardIdx]!;
      const bitHi = CARD_HI_BIT[cardIdx]!;
      let prob = 0;
      for (let i = 0; i < count; i += 1) {
        const h = handIndices[i]!;
        if (((table.loMask[h]! & bitLo) >>> 0) !== 0 || (table.hiMask[h]! & bitHi) !== 0) {
          prob += weights[i]!;
        }
      }
      return prob;
    },

    getRepresentativeHands(maxHands: number): RepresentativeHandSlice {
      if (count <= maxHands) {
        return { handIndices, weights, count };
      }

      const positions = new Int32Array(count);
      for (let i = 0; i < count; i += 1) {
        positions[i] = i;
      }
      // Deterministic descending weight order (tie-break by hand index ascending)
      positions.sort((a, b) => {
        const dw = weights[b]! - weights[a]!;
        if (dw !== 0) return dw > 0 ? 1 : -1;
        return handIndices[a]! - handIndices[b]!;
      });

      const topK = Math.min(80, Math.floor(maxHands * 0.67));
      const restK = Math.max(0, maxHands - topK);

      const selectedMap = new Map<number, number>();
      let selectedSum = 0;
      for (let i = 0; i < topK; i += 1) {
        const pos = positions[i]!;
        const h = handIndices[pos]!;
        const w = weights[pos]!;
        selectedMap.set(h, w);
        selectedSum += w;
      }

      if (restK > 0) {
        const restPositions = positions.slice(topK);
        // Order rest canonically by handIndices ascending for deterministic quantile lookup
        restPositions.sort((a, b) => handIndices[a]! - handIndices[b]!);

        let restTotal = 0;
        const restCdf = new Float64Array(restPositions.length);
        for (let i = 0; i < restPositions.length; i += 1) {
          restTotal += weights[restPositions[i]!]!;
          restCdf[i] = restTotal;
        }

        if (restTotal > 0) {
          const massPerQuantile = restTotal / restK;
          for (let j = 0; j < restK; j += 1) {
            const target = ((j + 0.5) / restK) * restTotal;
            let lo = 0;
            let hi = restPositions.length - 1;
            while (lo < hi) {
              const mid = (lo + hi) >>> 1;
              if (restCdf[mid]! < target) {
                lo = mid + 1;
              } else {
                hi = mid;
              }
            }
            const pos = restPositions[lo]!;
            const h = handIndices[pos]!;
            selectedMap.set(h, (selectedMap.get(h) ?? 0) + massPerQuantile);
            selectedSum += massPerQuantile;
          }
        }
      }

      const outCount = selectedMap.size;
      const outIndices = new Uint16Array(outCount);
      const outWeights = new Float32Array(outCount);
      const invSum = selectedSum > 0 ? 1 / selectedSum : 1 / Math.max(1, outCount);
      let idx = 0;
      for (const [h, w] of selectedMap.entries()) {
        outIndices[idx] = h;
        outWeights[idx] = selectedSum > 0 ? w * invSum : invSum;
        idx += 1;
      }
      return { handIndices: outIndices, weights: outWeights, count: outCount };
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
