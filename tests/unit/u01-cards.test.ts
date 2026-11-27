import { describe, expect, it } from 'vitest';
import {
  ALL_CARDS,
  compareCards,
  createCard,
  getCardById,
  getEnvidoCardValue,
  getTrucoStrength,
  Rank,
  Suit,
} from '../../src/engine/index.js';

const EXPECTED_STRENGTH: ReadonlyArray<readonly [Rank, Suit | 'ALL', number]> = [
  [1, 'espada', 14],
  [1, 'basto', 13],
  [7, 'espada', 12],
  [7, 'oro', 11],
  [3, 'ALL', 10],
  [2, 'ALL', 9],
  [1, 'copa', 8],
  [1, 'oro', 8],
  [12, 'ALL', 7],
  [11, 'ALL', 6],
  [10, 'ALL', 5],
  [7, 'copa', 4],
  [7, 'basto', 4],
  [6, 'ALL', 3],
  [5, 'ALL', 2],
  [4, 'ALL', 1],
];

function expectedTier(rank: Rank, suit: Suit): number {
  for (const [r, s, tier] of EXPECTED_STRENGTH) {
    if (r === rank && (s === 'ALL' || s === suit)) {
      return tier;
    }
  }
  throw new Error(`Missing tier for ${rank} ${suit}`);
}

describe('U-01: Baraja española y matriz 40x40 de compareCards', () => {
  it('contiene exactamente 40 cartas sin 8, 9 ni comodines', () => {
    expect(ALL_CARDS).toHaveLength(40);
    const ids = new Set(ALL_CARDS.map((card) => card.id));
    expect(ids.size).toBe(40);
    for (const card of ALL_CARDS) {
      expect([1, 2, 3, 4, 5, 6, 7, 10, 11, 12]).toContain(card.rank);
      expect(getCardById(card.id)).toEqual(card);
    }
  });

  it('verifica la matriz completa 40x40 (1600 pares) de compareCards y los 14 escalones exactos', () => {
    const seenTiers = new Set<number>();

    for (const cardA of ALL_CARDS) {
      const tierA = expectedTier(cardA.rank, cardA.suit);
      seenTiers.add(tierA);
      expect(getTrucoStrength(cardA)).toBe(tierA);

      for (const cardB of ALL_CARDS) {
        const tierB = expectedTier(cardB.rank, cardB.suit);
        const expectedCmp = tierA > tierB ? 1 : tierA < tierB ? -1 : 0;
        expect(compareCards(cardA, cardB)).toBe(expectedCmp);
        expect(compareCards(cardB, cardA)).toBe(expectedCmp === 0 ? 0 : (-expectedCmp as -1 | 1));
      }
    }

    expect(seenTiers.size).toBe(14);
    for (let t = 1; t <= 14; t += 1) {
      expect(seenTiers.has(t)).toBe(true);
    }
  });

  it('asigna el valor correcto de Envido (1..7 -> su número, figuras -> 0)', () => {
    expect(getEnvidoCardValue(createCard(1, 'espada'))).toBe(1);
    expect(getEnvidoCardValue(createCard(7, 'oro'))).toBe(7);
    expect(getEnvidoCardValue(createCard(10, 'copa'))).toBe(0);
    expect(getEnvidoCardValue(createCard(11, 'basto'))).toBe(0);
    expect(getEnvidoCardValue(createCard(12, 'espada'))).toBe(0);
    expect(() => getCardById('9_espada' as never)).toThrow();
  });
});
