import { describe, expect, it } from 'vitest';
import { applyAction } from '../../src/engine/index.js';
import { c, runActions, setupControlledMatch } from './helpers.js';

describe('U-11: GO_TO_MAZO en 1.ª baza, tras Envido, en 2.ª baza y ante Truco pendiente', () => {
  const hands = [
    [c(1, 'espada'), c(5, 'basto'), c(4, 'copa')],
    [c(7, 'oro'), c(6, 'oro'), c(4, 'basto')],
  ] as const;

  it('otorga 2 pts en 1.ª baza con mazoPrimeraValeDos=true y 1 pt con false', () => {
    const resTrue = applyAction(
      setupControlledMatch({ config: { mazoPrimeraValeDos: true }, hands }),
      { type: 'GO_TO_MAZO', seatId: 0 },
    );
    expect(resTrue.state.teams[1].score).toBe(2);
    expect(resTrue.events).toContainEqual({
      type: 'WENT_TO_MAZO',
      seatId: 0,
      points: 2,
      winnerTeam: 1,
    });

    const resFalse = applyAction(
      setupControlledMatch({ config: { mazoPrimeraValeDos: false }, hands }),
      { type: 'GO_TO_MAZO', seatId: 0 },
    );
    expect(resFalse.state.teams[1].score).toBe(1);
  });

  it('otorga 1 pt en 1.ª baza si el Envido ya fue resuelto', () => {
    const afterEnvido = runActions(setupControlledMatch({ hands }), [
      { type: 'CALL_ENVIDO', seatId: 0 },
      { type: 'REJECT_ENVIDO', seatId: 1 },
    ]).state;
    const mazo = applyAction(afterEnvido, { type: 'GO_TO_MAZO', seatId: 0 }).state;
    // Equipo 0 ganó 1 del Envido; Equipo 1 gana 1 del mazo
    expect(mazo.teams[0].score).toBe(1);
    expect(mazo.teams[1].score).toBe(1);
  });

  it('otorga el valor del Truco aceptado en 2.ª baza', () => {
    const state = runActions(setupControlledMatch({ hands }), [
      { type: 'CALL_TRUCO', seatId: 0 },
      { type: 'ACCEPT_TRUCO', seatId: 1 },
      { type: 'PLAY_CARD', seatId: 0, cardId: c(1, 'espada').id },
      { type: 'PLAY_CARD', seatId: 1, cardId: c(7, 'oro').id },
      { type: 'GO_TO_MAZO', seatId: 0 },
    ]).state;
    expect(state.trickIndex).toBe(1);
    expect(state.teams[1].score).toBe(2);
  });

  it('equivale a REJECT_TRUCO cuando hay un canto de Truco pendiente', () => {
    const state = runActions(setupControlledMatch({ hands }), [
      { type: 'CALL_TRUCO', seatId: 0 },
      { type: 'CALL_RETRUCO', seatId: 1 },
      { type: 'GO_TO_MAZO', seatId: 0 },
    ]).state;
    expect(state.teams[1].score).toBe(2);
    expect(state.phase).toBe('HAND_OVER');
  });

  it('cierra el partido de inmediato (MATCH_OVER) si GO_TO_MAZO alcanza targetScore', () => {
    const state = applyAction(
      setupControlledMatch({ scores: [29, 29], hands }),
      { type: 'GO_TO_MAZO', seatId: 0 },
    );
    expect(state.state.phase).toBe('MATCH_OVER');
    expect(state.state.matchWinner).toBe(1);
    expect(state.state.teams[1].score).toBe(30);
  });
});
