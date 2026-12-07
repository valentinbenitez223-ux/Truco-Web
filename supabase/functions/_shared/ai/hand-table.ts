import {
  ALL_CARDS,
  Card,
  CardId,
  getEnvidoCardValue,
  getTrucoStrength,
  Suit,
} from '../engine/index.ts';

export const DECK_SIZE = 40;
export const TOTAL_HANDS = 9880; // C(40, 3)

const SUIT_TO_INDEX: Record<Suit, number> = {
  espada: 0,
  basto: 1,
  oro: 2,
  copa: 3,
};

export interface HandTable {
  readonly c0: Uint8Array;
  readonly c1: Uint8Array;
  readonly c2: Uint8Array;
  readonly loMask: Uint32Array;
  readonly hiMask: Uint16Array;
  readonly envidoScore: Uint8Array;
  readonly hasFlor: Uint8Array;
  readonly florScore: Uint8Array;
  readonly s0: Uint8Array;
  readonly s1: Uint8Array;
  readonly s2: Uint8Array;
  readonly trucoPower: Float32Array;
  readonly staticEnvidoCounts: Uint16Array;
}

export const CARD_STRENGTH = new Uint8Array(DECK_SIZE);
export const CARD_ENVIDO_VAL = new Uint8Array(DECK_SIZE);
export const CARD_SUIT_IDX = new Uint8Array(DECK_SIZE);
export const CARD_RANK = new Uint8Array(DECK_SIZE);
export const CARD_LO_BIT = new Uint32Array(DECK_SIZE);
export const CARD_HI_BIT = new Uint16Array(DECK_SIZE);

const CARD_INDEX_MAP = new Map<CardId, number>();

for (let i = 0; i < ALL_CARDS.length; i += 1) {
  const card = ALL_CARDS[i]!;
  CARD_INDEX_MAP.set(card.id, i);
  CARD_STRENGTH[i] = getTrucoStrength(card);
  CARD_ENVIDO_VAL[i] = getEnvidoCardValue(card);
  CARD_SUIT_IDX[i] = SUIT_TO_INDEX[card.suit];
  CARD_RANK[i] = card.rank;
  if (i < 32) {
    CARD_LO_BIT[i] = (1 << i) >>> 0;
    CARD_HI_BIT[i] = 0;
  } else {
    CARD_LO_BIT[i] = 0;
    CARD_HI_BIT[i] = 1 << (i - 32);
  }
}

export function cardIdToIndex(cardId: CardId): number {
  const idx = CARD_INDEX_MAP.get(cardId);
  if (idx === undefined) {
    throw new Error(`Unknown cardId in hand-table: ${cardId}`);
  }
  return idx;
}

export function indexToCard(idx: number): Card {
  const card = ALL_CARDS[idx];
  if (!card) {
    throw new Error(`Invalid card index: ${idx}`);
  }
  return card;
}

function computeEnvidoFromIndices(a: number, b: number, c: number): number {
  const sa = CARD_SUIT_IDX[a]!;
  const sb = CARD_SUIT_IDX[b]!;
  const sc = CARD_SUIT_IDX[c]!;
  const va = CARD_ENVIDO_VAL[a]!;
  const vb = CARD_ENVIDO_VAL[b]!;
  const vc = CARD_ENVIDO_VAL[c]!;

  if (sa === sb && sb === sc) {
    const minVal = va < vb ? (va < vc ? va : vc) : vb < vc ? vb : vc;
    return 20 + va + vb + vc - minVal;
  }
  if (sa === sb) return 20 + va + vb;
  if (sa === sc) return 20 + va + vc;
  if (sb === sc) return 20 + vb + vc;
  return va > vb ? (va > vc ? va : vc) : vb > vc ? vb : vc;
}

function computeTrucoPowerFromStrengths(high: number, mid: number, low: number): number {
  // Strength 1..14; non-linear weighting emphasizing top two cards and bravas.
  const normHigh = Math.pow(high / 14, 1.32);
  const normMid = Math.pow(mid / 14, 1.25);
  const normLow = Math.pow(low / 14, 1.15);
  const bravaBonus = (high >= 13 ? 0.08 : high >= 11 ? 0.04 : 0) + (mid >= 11 ? 0.05 : 0);
  const raw = normHigh * 0.48 + normMid * 0.36 + normLow * 0.16 + bravaBonus;
  return raw > 1 ? 1 : raw;
}

let cachedTable: HandTable | null = null;

/**
 * Lazily precomputes and caches the compact TypedArray table for all C(40, 3) = 9,880 hands.
 */
export function getHandTable(): HandTable {
  if (cachedTable) {
    return cachedTable;
  }

  const c0 = new Uint8Array(TOTAL_HANDS);
  const c1 = new Uint8Array(TOTAL_HANDS);
  const c2 = new Uint8Array(TOTAL_HANDS);
  const loMask = new Uint32Array(TOTAL_HANDS);
  const hiMask = new Uint16Array(TOTAL_HANDS);
  const envidoScore = new Uint8Array(TOTAL_HANDS);
  const hasFlor = new Uint8Array(TOTAL_HANDS);
  const florScore = new Uint8Array(TOTAL_HANDS);
  const s0 = new Uint8Array(TOTAL_HANDS);
  const s1 = new Uint8Array(TOTAL_HANDS);
  const s2 = new Uint8Array(TOTAL_HANDS);
  const trucoPower = new Float32Array(TOTAL_HANDS);
  const staticEnvidoCounts = new Uint16Array(34);

  let idx = 0;
  for (let i = 0; i < DECK_SIZE - 2; i += 1) {
    const si = CARD_SUIT_IDX[i]!;
    const vi = CARD_ENVIDO_VAL[i]!;
    const sti = CARD_STRENGTH[i]!;
    const loi = CARD_LO_BIT[i]!;
    const hii = CARD_HI_BIT[i]!;

    for (let j = i + 1; j < DECK_SIZE - 1; j += 1) {
      const sj = CARD_SUIT_IDX[j]!;
      const vj = CARD_ENVIDO_VAL[j]!;
      const stj = CARD_STRENGTH[j]!;
      const loij = (loi | CARD_LO_BIT[j]!) >>> 0;
      const hiij = hii | CARD_HI_BIT[j]!;

      for (let k = j + 1; k < DECK_SIZE; k += 1) {
        const sk = CARD_SUIT_IDX[k]!;
        const vk = CARD_ENVIDO_VAL[k]!;
        const stk = CARD_STRENGTH[k]!;

        c0[idx] = i;
        c1[idx] = j;
        c2[idx] = k;
        loMask[idx] = (loij | CARD_LO_BIT[k]!) >>> 0;
        hiMask[idx] = hiij | CARD_HI_BIT[k]!;

        const env = computeEnvidoFromIndices(i, j, k);
        envidoScore[idx] = env;
        staticEnvidoCounts[env] = (staticEnvidoCounts[env] ?? 0) + 1;

        if (si === sj && sj === sk) {
          hasFlor[idx] = 1;
          florScore[idx] = 20 + vi + vj + vk;
        } else {
          hasFlor[idx] = 0;
          florScore[idx] = 0;
        }

        // Sort 3 strengths descending
        let a = sti;
        let b = stj;
        let c = stk;
        if (a < b) {
          const t = a;
          a = b;
          b = t;
        }
        if (b < c) {
          const t = b;
          b = c;
          c = t;
        }
        if (a < b) {
          const t = a;
          a = b;
          b = t;
        }
        s0[idx] = a;
        s1[idx] = b;
        s2[idx] = c;
        trucoPower[idx] = computeTrucoPowerFromStrengths(a, b, c);

        idx += 1;
      }
    }
  }

  cachedTable = {
    c0,
    c1,
    c2,
    loMask,
    hiMask,
    envidoScore,
    hasFlor,
    florScore,
    s0,
    s1,
    s2,
    trucoPower,
    staticEnvidoCounts,
  };
  return cachedTable;
}

/**
 * Exact marginal Envido win probability from the static 40-card universe (used by L3).
 */
export function getStaticEnvidoWinProbability(myScore: number, iAmMano: boolean): number {
  const table = getHandTable();
  let wins = 0;
  for (let score = 0; score <= 33; score += 1) {
    const count = table.staticEnvidoCounts[score] ?? 0;
    if (myScore > score || (myScore === score && iAmMano)) {
      wins += count;
    }
  }
  return wins / TOTAL_HANDS;
}
