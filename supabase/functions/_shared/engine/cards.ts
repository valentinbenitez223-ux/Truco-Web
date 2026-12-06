import { Card, CardId, Rank, Suit } from './types.ts';

export const SUITS: readonly Suit[] = ['espada', 'basto', 'oro', 'copa'];

export const RANKS: readonly Rank[] = [1, 2, 3, 4, 5, 6, 7, 10, 11, 12];

export function createCard(rank: Rank, suit: Suit): Card {
  return {
    id: `${rank}_${suit}`,
    suit,
    rank,
  };
}

export const ALL_CARDS: readonly Card[] = SUITS.flatMap((suit) =>
  RANKS.map((rank) => createCard(rank, suit)),
);

const CARD_BY_ID = new Map<CardId, Card>(ALL_CARDS.map((card) => [card.id, card]));

export function getCardById(id: CardId): Card {
  const card = CARD_BY_ID.get(id);
  if (!card) {
    throw new Error(`Unknown card id: ${id}`);
  }
  return card;
}

/**
 * Returns the 1..14 Truco hierarchy strength for any Spanish 40-card deck card.
 */
export function getTrucoStrength(card: Card): number {
  if (card.rank === 1) {
    if (card.suit === 'espada') return 14;
    if (card.suit === 'basto') return 13;
    return 8;
  }
  if (card.rank === 7) {
    if (card.suit === 'espada') return 12;
    if (card.suit === 'oro') return 11;
    return 4;
  }
  switch (card.rank) {
    case 3:
      return 10;
    case 2:
      return 9;
    case 12:
      return 7;
    case 11:
      return 6;
    case 10:
      return 5;
    case 6:
      return 3;
    case 5:
      return 2;
    case 4:
      return 1;
  }
}

/**
 * Returns the numeric point value used in Envido and Flor (1..7 -> rank; 10,11,12 -> 0).
 */
export function getEnvidoCardValue(card: Card): number {
  return card.rank <= 7 ? card.rank : 0;
}

/**
 * Compares two cards by Truco strength: 1 if a > b, -1 if a < b, 0 if parda.
 */
export function compareCards(a: Card, b: Card): -1 | 0 | 1 {
  const sa = getTrucoStrength(a);
  const sb = getTrucoStrength(b);
  if (sa > sb) return 1;
  if (sa < sb) return -1;
  return 0;
}
