import { describe, expect, it } from 'vitest';
import {
  applyAction,
  calculateFlorPoints,
  getLegalActions,
  hasFlor,
  IllegalActionError,
} from '../../src/engine/index.js';
import { c, runActions, setupControlledMatch } from './helpers.js';

describe('U-08: Flor (cálculo, bloqueo obligatorio, anulación de Envido y escaladas)', () => {
  it('calcula correctamente puntajes de Flor en rango 20..38 y detecta Flor', () => {
    const minFlor = [c(10, 'oro'), c(11, 'oro'), c(12, 'oro')] as const;
    const maxFlor = [c(7, 'espada'), c(6, 'espada'), c(5, 'espada')] as const;
    const noFlor = [c(7, 'espada'), c(6, 'espada'), c(5, 'copa')] as const;

    expect(hasFlor(minFlor)).toBe(true);
    expect(calculateFlorPoints(minFlor)).toBe(20);
    expect(hasFlor(maxFlor)).toBe(true);
    expect(calculateFlorPoints(maxFlor)).toBe(38);
    expect(hasFlor(noFlor)).toBe(false);
    expect(() => calculateFlorPoints(noFlor)).toThrow();
  });

  it('bloquea PLAY_CARD, Envido y CALL_TRUCO en 1.ª baza si tiene Flor sin declarar', () => {
    const state = setupControlledMatch({
      config: { withFlor: true },
      hands: [
        [c(7, 'espada'), c(6, 'espada'), c(5, 'espada')], // Flor 38
        [c(1, 'oro'), c(2, 'basto'), c(3, 'copa')],
      ],
    });

    const legalTypes = getLegalActions(state).map((a) => a.type);
    expect(legalTypes).toEqual(['DECLARE_FLOR', 'GO_TO_MAZO']);

    expect(() =>
      applyAction(state, { type: 'PLAY_CARD', seatId: 0, cardId: c(7, 'espada').id }),
    ).toThrow(IllegalActionError);
    expect(() => applyAction(state, { type: 'CALL_ENVIDO', seatId: 0 })).toThrow(IllegalActionError);
    expect(() => applyAction(state, { type: 'CALL_TRUCO', seatId: 0 })).toThrow(IllegalActionError);

    const declared = applyAction(state, { type: 'DECLARE_FLOR', seatId: 0 });
    expect(declared.state.flor.status).toBe('RESOLVED');
    expect(declared.state.teams[0].score).toBe(3); // Flor única = 3 pts
  });

  it('anula un Envido abierto cuando el respondedor tiene Flor', () => {
    const state = setupControlledMatch({
      config: { withFlor: true },
      hands: [
        [c(7, 'espada'), c(6, 'espada'), c(4, 'copa')], // sin Flor
        [c(7, 'oro'), c(5, 'oro'), c(4, 'oro')], // Flor 36
      ],
    });

    const afterEnvido = applyAction(state, { type: 'CALL_ENVIDO', seatId: 0 }).state;
    expect(getLegalActions(afterEnvido).map((a) => a.type)).toEqual(['DECLARE_FLOR']);

    const afterFlor = applyAction(afterEnvido, { type: 'DECLARE_FLOR', seatId: 1 });
    expect(afterFlor.state.envido.status).toBe('CANCELLED_BY_FLOR');
    expect(afterFlor.events).toContainEqual({ type: 'ENVIDO_CANCELLED_BY_FLOR', bySeatId: 1 });
    expect(afterFlor.state.teams[1].score).toBe(3);
  });

  it('resuelve CON_FLOR_QUIERO (standard vs acumulativa), ME_ACHICO, CONTRAFLOR y CONTRAFLOR_RESTO', () => {
    const bothFlorHands = [
      [c(7, 'espada'), c(6, 'espada'), c(5, 'espada')], // 38
      [c(7, 'oro'), c(6, 'oro'), c(5, 'oro')], // 38 (empate -> gana Mano)
    ] as const;

    // CON_FLOR_QUIERO standard_ar_1v1 -> 4 pts, empate gana Mano con FLOR_SON_BUENAS del Pie
    const stdWant = runActions(
      setupControlledMatch({ config: { withFlor: true, florScoringMode: 'standard_ar_1v1' }, hands: bothFlorHands }),
      [
        { type: 'DECLARE_FLOR', seatId: 0 },
        { type: 'CON_FLOR_QUIERO', seatId: 1 },
      ],
    );
    expect(stdWant.state.teams[0].score).toBe(4);
    expect(stdWant.events).toContainEqual({ type: 'FLOR_SON_BUENAS', seatId: 1 });

    // CON_FLOR_QUIERO acumulativa_casi -> 6 pts
    const acumWant = runActions(
      setupControlledMatch({ config: { withFlor: true, florScoringMode: 'acumulativa_casi' }, hands: bothFlorHands }),
      [
        { type: 'DECLARE_FLOR', seatId: 0 },
        { type: 'CON_FLOR_QUIERO', seatId: 1 },
      ],
    );
    expect(acumWant.state.teams[0].score).toBe(6);

    // CON_FLOR_ME_ACHICO ante Flor -> 3 pts
    const achicoFlor = runActions(
      setupControlledMatch({ config: { withFlor: true }, hands: bothFlorHands }),
      [
        { type: 'DECLARE_FLOR', seatId: 0 },
        { type: 'CON_FLOR_ME_ACHICO', seatId: 1 },
      ],
    );
    expect(achicoFlor.state.teams[0].score).toBe(3);

    // CONTRAFLOR -> QUIERO (6 pts) / ME_ACHICO (4 pts)
    const contraWant = runActions(
      setupControlledMatch({ config: { withFlor: true }, hands: bothFlorHands }),
      [
        { type: 'DECLARE_FLOR', seatId: 0 },
        { type: 'CONTRAFLOR', seatId: 1 },
        { type: 'CON_FLOR_QUIERO', seatId: 0 },
      ],
    );
    expect(contraWant.state.teams[0].score).toBe(6);

    const contraAchico = runActions(
      setupControlledMatch({ config: { withFlor: true }, hands: bothFlorHands }),
      [
        { type: 'DECLARE_FLOR', seatId: 0 },
        { type: 'CONTRAFLOR', seatId: 1 },
        { type: 'CON_FLOR_ME_ACHICO', seatId: 0 },
      ],
    );
    expect(contraAchico.state.teams[1].score).toBe(4);

    // CONTRAFLOR_RESTO directo desde Flor -> achico 4 pts; tras CONTRAFLOR -> achico 6 pts
    const restoDirectoAchico = runActions(
      setupControlledMatch({ config: { withFlor: true }, hands: bothFlorHands }),
      [
        { type: 'DECLARE_FLOR', seatId: 0 },
        { type: 'CONTRAFLOR_RESTO', seatId: 1 },
        { type: 'CON_FLOR_ME_ACHICO', seatId: 0 },
      ],
    );
    expect(restoDirectoAchico.state.teams[1].score).toBe(4);

    const restoTrasContraAchico = runActions(
      setupControlledMatch({ config: { withFlor: true }, hands: bothFlorHands }),
      [
        { type: 'DECLARE_FLOR', seatId: 0 },
        { type: 'CONTRAFLOR', seatId: 1 },
        { type: 'CONTRAFLOR_RESTO', seatId: 0 },
        { type: 'CON_FLOR_ME_ACHICO', seatId: 1 },
      ],
    );
    expect(restoTrasContraAchico.state.teams[0].score).toBe(6);

    // CONTRAFLOR_RESTO aceptado en 20-18 -> falta = 30 - 20 = 10 -> gana partido
    const restoAceptado = runActions(
      setupControlledMatch({
        config: { withFlor: true },
        scores: [20, 18],
        hands: bothFlorHands,
      }),
      [
        { type: 'DECLARE_FLOR', seatId: 0 },
        { type: 'CONTRAFLOR_RESTO', seatId: 1 },
        { type: 'CON_FLOR_QUIERO', seatId: 0 },
      ],
    );
    expect(restoAceptado.state.phase).toBe('MATCH_OVER');
    expect(restoAceptado.state.matchWinner).toBe(0);
    expect(restoAceptado.state.teams[0].score).toBe(30);
  });

  it('permite que Flor interrumpa un Truco pendiente en 1.ª baza y regrese al Truco', () => {
    const state = setupControlledMatch({
      config: { withFlor: true },
      hands: [
        [c(1, 'espada'), c(2, 'basto'), c(3, 'copa')],
        [c(7, 'oro'), c(6, 'oro'), c(5, 'oro')],
      ],
    });

    const afterTruco = applyAction(state, { type: 'CALL_TRUCO', seatId: 0 }).state;
    // Pie tiene Flor sin declarar: bloquea ACCEPT_TRUCO hasta DECLARE_FLOR
    expect(() => applyAction(afterTruco, { type: 'ACCEPT_TRUCO', seatId: 1 })).toThrow(IllegalActionError);

    const afterFlor = applyAction(afterTruco, { type: 'DECLARE_FLOR', seatId: 1 });
    expect(afterFlor.state.teams[1].score).toBe(3);
    expect(afterFlor.state.phase).toBe('AWAITING_TRUCO_RESPONSE');
    expect(afterFlor.state.activeSeatId).toBe(1);
    expect(afterFlor.events).toContainEqual({ type: 'TRUCO_SUSPENDED', by: 'FLOR' });
    expect(afterFlor.events).toContainEqual({
      type: 'TRUCO_RESUMED',
      pendingLevel: 1,
      responderSeatId: 1,
    });
  });
});
