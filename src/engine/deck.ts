import { ALL_CARDS } from './cards.js';
import { nextFloat } from './rng.js';
import { Card } from './types.js';

export function createDeck(): readonly Card[] {
  return ALL_CARDS.slice();
}

/**
 * Fisher-Yates shuffle backed by pure Mulberry32 state transitions.
 */
export function shuffleDeck(
  cards: readonly Card[],
  rngState: number,
): { readonly deck: readonly Card[]; readonly nextRngState: number } {
  const copy = cards.slice();
  let state = rngState >>> 0;

  for (let i = copy.length - 1; i > 0; i -= 1) {
    const step = nextFloat(state);
    state = step.nextState;
    const j = Math.floor(step.value * (i + 1));
    const current = copy[i]!;
    const target = copy[j]!;
    copy[i] = target;
    copy[j] = current;
  }

  return { deck: copy, nextRngState: state };
}

/**
 * Deals 3 unique cards per seat from a deterministically shuffled 40-card deck.
 */
export function dealHands(
  seatCount: number,
  rngState: number,
): {
  readonly hands: readonly (readonly [Card, Card, Card])[];
  readonly nextRngState: number;
} {
  const { deck, nextRngState } = shuffleDeck(createDeck(), rngState);
  const hands: Array<readonly [Card, Card, Card]> = [];

  for (let seat = 0; seat < seatCount; seat += 1) {
    const base = seat * 3;
    const c0 = deck[base];
    const c1 = deck[base + 1];
    const c2 = deck[base + 2];
    if (!c0 || !c1 || !c2) {
      throw new Error(`Not enough cards to deal to seat ${seat}`);
    }
    hands.push([c0, c1, c2]);
  }

  return { hands, nextRngState };
}
