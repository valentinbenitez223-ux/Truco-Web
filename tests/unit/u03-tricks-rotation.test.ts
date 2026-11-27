import { describe, expect, it } from 'vitest';
import { applyAction, Card, createMatch, resolveTrickWinner } from '../../src/engine/index.js';
import { c, setupControlledMatch } from './helpers.js';

type Outcome = 'M' | 'P' | 'T';

function makeCardsForOutcomes(outcomes: readonly Outcome[]): {
  mano: readonly [Card, Card, Card];
  pie: readonly [Card, Card, Card];
} {
  // Use distinct strengths per trick so outcomes are unambiguous.
  const highM = [c(1, 'espada'), c(1, 'basto'), c(7, 'espada')] as const;
  const lowM = [c(4, 'espada'), c(4, 'basto'), c(4, 'oro')] as const;
  const highP = [c(7, 'oro'), c(3, 'espada'), c(3, 'basto')] as const;
  const lowP = [c(5, 'espada'), c(5, 'basto'), c(5, 'oro')] as const;
  const tieM = [c(6, 'espada'), c(10, 'espada'), c(11, 'espada')] as const;
  const tieP = [c(6, 'copa'), c(10, 'copa'), c(11, 'copa')] as const;

  const mano: Card[] = [];
  const pie: Card[] = [];

  for (let i = 0; i < 3; i += 1) {
    const out = outcomes[i] ?? 'T';
    if (out === 'M') {
      mano.push(highM[i]!);
      pie.push(lowP[i]!);
    } else if (out === 'P') {
      mano.push(lowM[i]!);
      pie.push(highP[i]!);
    } else {
      mano.push(tieM[i]!);
      pie.push(tieP[i]!);
    }
  }

  return {
    mano: [mano[0]!, mano[1]!, mano[2]!],
    pie: [pie[0]!, pie[1]!, pie[2]!],
  };
}

describe('U-03: Las 15 rutas terminales de bazas y pardas + rotación de mano', () => {
  const cases: ReadonlyArray<{ route: readonly Outcome[]; expectedWinner: 'M' | 'P' }> = [
    // Cierre en 2 bazas (6 rutas)
    { route: ['M', 'M'], expectedWinner: 'M' },
    { route: ['P', 'P'], expectedWinner: 'P' },
    { route: ['M', 'T'], expectedWinner: 'M' },
    { route: ['P', 'T'], expectedWinner: 'P' },
    { route: ['T', 'M'], expectedWinner: 'M' },
    { route: ['T', 'P'], expectedWinner: 'P' },
    // Cierre en 3 bazas (9 rutas)
    { route: ['M', 'P', 'M'], expectedWinner: 'M' },
    { route: ['M', 'P', 'P'], expectedWinner: 'P' },
    { route: ['M', 'P', 'T'], expectedWinner: 'M' },
    { route: ['P', 'M', 'M'], expectedWinner: 'M' },
    { route: ['P', 'M', 'P'], expectedWinner: 'P' },
    { route: ['P', 'M', 'T'], expectedWinner: 'P' },
    { route: ['T', 'T', 'M'], expectedWinner: 'M' },
    { route: ['T', 'T', 'P'], expectedWinner: 'P' },
    { route: ['T', 'T', 'T'], expectedWinner: 'M' },
  ];

  it.each(cases)('resuelve correctamente la ruta $route -> $expectedWinner', ({ route, expectedWinner }) => {
    const { mano, pie } = makeCardsForOutcomes(route);
    let state = setupControlledMatch({ hands: [mano, pie], manoSeatId: 0 });

    for (let t = 0; t < route.length; t += 1) {
      const lead = state.activeSeatId!;
      // Verify who opens trick 1 and 2
      if (t === 0) {
        expect(lead).toBe(0);
      } else {
        const prev = route[t - 1]!;
        const expectedLead = prev === 'P' ? 1 : 0; // Mano leads if Mano won or previous was TIE
        expect(lead).toBe(expectedLead);
      }

      const firstCard = lead === 0 ? mano[t]! : pie[t]!;
      state = applyAction(state, { type: 'PLAY_CARD', seatId: lead, cardId: firstCard.id }).state;

      const second = state.activeSeatId!;
      const secondCard = second === 0 ? mano[t]! : pie[t]!;
      state = applyAction(state, { type: 'PLAY_CARD', seatId: second, cardId: secondCard.id }).state;
    }

    const expectedTeam = expectedWinner === 'M' ? 0 : 1;
    expect(state.phase).toBe('HAND_OVER');
    expect(state.handWinner).toBe(expectedTeam);
    expect(state.tricks).toHaveLength(route.length);
    expect(state.teams[expectedTeam].score).toBe(1);
  });

  it('rota obligatoriamente el rol de mano tras cada mano', () => {
    const { mano, pie } = makeCardsForOutcomes(['M', 'M']);
    let state = setupControlledMatch({ hands: [mano, pie], manoSeatId: 0 });

    // Finish hand 1 (M-M)
    state = applyAction(state, { type: 'PLAY_CARD', seatId: 0, cardId: mano[0].id }).state;
    state = applyAction(state, { type: 'PLAY_CARD', seatId: 1, cardId: pie[0].id }).state;
    state = applyAction(state, { type: 'PLAY_CARD', seatId: 0, cardId: mano[1].id }).state;
    state = applyAction(state, { type: 'PLAY_CARD', seatId: 1, cardId: pie[1].id }).state;

    expect(state.phase).toBe('HAND_OVER');
    const hand2 = applyAction(state, { type: 'START_NEXT_HAND' }).state;
    expect(hand2.handNumber).toBe(2);
    expect(hand2.manoSeatId).toBe(1);
    expect(hand2.activeSeatId).toBe(1);

    // Finish hand 2 with quick mazo and verify rotation back to 0
    const hand2Over = applyAction(hand2, { type: 'GO_TO_MAZO', seatId: 1 }).state;
    expect(hand2Over.phase).toBe('HAND_OVER');
    const hand3 = applyAction(hand2Over, { type: 'START_NEXT_HAND' }).state;
    expect(hand3.handNumber).toBe(3);
    expect(hand3.manoSeatId).toBe(0);
    expect(hand3.activeSeatId).toBe(0);
  });

  it('soporta estructura 2v2 (4 asientos) y desempate entre compañeros de equipo', () => {
    const { state } = createMatch({ playerCount: 4 }, 99);
    expect(state.seats).toHaveLength(4);
    expect(state.seats.map((s) => s.teamId)).toEqual([0, 1, 0, 1]);

    // Compañeros (asientos 0 y 2, equipo 0) empatan la mayor carta: gana el equipo 0
    const res = resolveTrickWinner(
      [
        { seatId: 0, card: c(3, 'espada') },
        { seatId: 1, card: c(2, 'oro') },
        { seatId: 2, card: c(3, 'copa') },
        { seatId: 3, card: c(4, 'basto') },
      ],
      state.seats,
    );
    expect(res.winnerTeam).toBe(0);
    expect(res.winnerSeatId).toBe(0);

    expect(() => resolveTrickWinner([], state.seats)).toThrow();
  });
});
