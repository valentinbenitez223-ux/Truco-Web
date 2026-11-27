import {
  Action,
  Card,
  createCard,
  createMatch,
  DomainEvent,
  MatchState,
  Rank,
  RulesConfig,
  Suit,
  applyAction,
} from '../../src/engine/index.js';

export function c(rank: Rank, suit: Suit): Card {
  return createCard(rank, suit);
}

export type Hand3 = readonly [Card, Card, Card];

export function setupControlledMatch(options: {
  config?: Partial<RulesConfig>;
  hands: readonly [Hand3, Hand3];
  scores?: readonly [number, number];
  manoSeatId?: 0 | 1;
  seed?: number;
}): MatchState {
  const { state } = createMatch(options.config, options.seed ?? 123);
  const manoSeatId = options.manoSeatId ?? 0;
  const scores = options.scores ?? [0, 0];

  return {
    ...state,
    manoSeatId,
    playTurnSeatId: manoSeatId,
    activeSeatId: manoSeatId,
    teams: [
      { id: 0, score: scores[0] },
      { id: 1, score: scores[1] },
    ],
    seats: state.seats.map((seat, idx) => {
      const cards = options.hands[idx as 0 | 1];
      return {
        ...seat,
        initialHand: cards,
        hand: cards.slice(),
      };
    }),
  };
}

export function runActions(
  initialState: MatchState,
  actions: readonly Action[],
): { readonly state: MatchState; readonly events: readonly DomainEvent[] } {
  let state = initialState;
  const events: DomainEvent[] = [];
  for (const action of actions) {
    const res = applyAction(state, action);
    state = res.state;
    events.push(...res.events);
  }
  return { state, events };
}
