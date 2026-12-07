import { Card, PlayerObservation } from '../engine/index.ts';
import {
  CARD_HI_BIT,
  CARD_LO_BIT,
  CARD_STRENGTH,
  cardIdToIndex,
  DECK_SIZE,
} from './hand-table.ts';

export interface BlockerContext {
  readonly publicSeenLo: number;
  readonly publicSeenHi: number;
  readonly mySeenLo: number;
  readonly mySeenHi: number;
  readonly myTopBravaBlockers: number;
  readonly myThreeBlockers: number;
  readonly deadTopBravas: number;
  readonly deadThrees: number;
  readonly unseenTopBravas: number;
  readonly unseenThrees: number;
  readonly blockerPressureScore: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Computes Zero-Cheating Card Removal / Blocker metrics from PlayerObservation.
 * Strictly separates publicly visible table cards (`publicSeen`) from private `myHand`
 * (`mySeen`) so opponent perception modeling never leaks private cards.
 */
export function computeBlockerContext(
  obs: PlayerObservation,
  extraDeadCards?: readonly Card[],
): BlockerContext {
  let publicSeenLo = 0;
  let publicSeenHi = 0;
  let deadTopBravas = 0;
  let deadThrees = 0;

  const markPublicCard = (card: Card): void => {
    const idx = cardIdToIndex(card.id);
    const lo = CARD_LO_BIT[idx]!;
    const hi = CARD_HI_BIT[idx]!;
    if (((publicSeenLo & lo) >>> 0) === 0 && (publicSeenHi & hi) === 0) {
      publicSeenLo = (publicSeenLo | lo) >>> 0;
      publicSeenHi |= hi;
      const str = CARD_STRENGTH[idx]!;
      if (str >= 11) {
        deadTopBravas += 1;
      } else if (str === 10) {
        deadThrees += 1;
      }
    }
  };

  for (const seat of obs.seats) {
    for (const card of seat.cardsPlayed) {
      markPublicCard(card);
    }
  }
  if (extraDeadCards) {
    for (const card of extraDeadCards) {
      markPublicCard(card);
    }
  }

  let mySeenLo = publicSeenLo;
  let mySeenHi = publicSeenHi;
  let myTopBravaBlockers = 0;
  let myThreeBlockers = 0;
  let hasAnchoEspada = false;
  let hasAnchoBasto = false;

  for (const card of obs.myHand) {
    const idx = cardIdToIndex(card.id);
    const lo = CARD_LO_BIT[idx]!;
    const hi = CARD_HI_BIT[idx]!;
    mySeenLo = (mySeenLo | lo) >>> 0;
    mySeenHi |= hi;
    const str = CARD_STRENGTH[idx]!;
    if (str >= 11) {
      myTopBravaBlockers += 1;
      if (str === 14) hasAnchoEspada = true;
      else if (str === 13) hasAnchoBasto = true;
    } else if (str === 10) {
      myThreeBlockers += 1;
    }
  }

  const unseenTopBravas = Math.max(0, 4 - myTopBravaBlockers - deadTopBravas);
  const unseenThrees = Math.max(0, 4 - myThreeBlockers - deadThrees);

  const anchoBonus = (hasAnchoEspada ? 0.08 : 0) + (hasAnchoBasto ? 0.05 : 0);
  const blockerPressureScore = clamp(
    myTopBravaBlockers * 0.24 +
      myThreeBlockers * 0.1 +
      deadTopBravas * 0.12 +
      deadThrees * 0.04 +
      anchoBonus,
    0,
    1,
  );

  return {
    publicSeenLo: publicSeenLo >>> 0,
    publicSeenHi,
    mySeenLo: mySeenLo >>> 0,
    mySeenHi,
    myTopBravaBlockers,
    myThreeBlockers,
    deadTopBravas,
    deadThrees,
    unseenTopBravas,
    unseenThrees,
    blockerPressureScore,
  };
}

/**
 * Builds a 15-element lookup [0..14] mapping base Truco strength (1..14) to its
 * dead-card-adjusted normalized strength in [0, 1].
 * Whenever zero unseen cards remain strictly stronger than `s`, returns `1.0` (effective nuts).
 */
export function buildEffectiveStrengthLookup(seenLo: number, seenHi: number): Float64Array {
  const seenLoU = seenLo >>> 0;
  const unseenByStr = new Uint8Array(15);
  let unseenTotal = 0;

  for (let idx = 0; idx < DECK_SIZE; idx += 1) {
    const lo = CARD_LO_BIT[idx]!;
    const hi = CARD_HI_BIT[idx]!;
    if (((seenLoU & lo) >>> 0) !== 0 || (seenHi & hi) !== 0) {
      continue;
    }
    const s = CARD_STRENGTH[idx]!;
    unseenByStr[s] = (unseenByStr[s] ?? 0) + 1;
    unseenTotal += 1;
  }

  const out = new Float64Array(15);
  let strongerAbove = 0;
  const denom = Math.max(1, unseenTotal);

  for (let s = 14; s >= 1; s -= 1) {
    if (strongerAbove === 0) {
      out[s] = 1.0;
    } else {
      const percentile = 1 - strongerAbove / denom;
      const staticNorm = (s - 1) / 13;
      out[s] = clamp(0.72 * percentile + 0.28 * staticNorm, 0.02, 0.99);
    }
    strongerAbove += unseenByStr[s]!;
  }

  return out;
}

/**
 * Computes the dead-card-adjusted normalized strength [0..1] for a specific card index
 * against a seen-card bitmask (`publicSeen` for rival, `mySeen` for self).
 */
export function getEffectiveNormalizedStrength(
  cardIdx: number,
  seenLo: number,
  seenHi: number,
): number {
  const str = CARD_STRENGTH[cardIdx]!;
  const seenLoU = seenLo >>> 0;
  let unseenTotal = 0;
  let unseenStronger = 0;

  for (let idx = 0; idx < DECK_SIZE; idx += 1) {
    const lo = CARD_LO_BIT[idx]!;
    const hi = CARD_HI_BIT[idx]!;
    if (((seenLoU & lo) >>> 0) !== 0 || (seenHi & hi) !== 0) {
      continue;
    }
    unseenTotal += 1;
    if (CARD_STRENGTH[idx]! > str) {
      unseenStronger += 1;
    }
  }

  if (unseenStronger === 0) {
    return 1.0;
  }
  const percentile = 1 - unseenStronger / Math.max(1, unseenTotal);
  const staticNorm = (str - 1) / 13;
  return clamp(0.72 * percentile + 0.28 * staticNorm, 0.02, 0.99);
}
