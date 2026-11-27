import { describe, expect, it } from 'vitest';
import { applyAction, getLegalActions, IllegalActionError } from '../../src/engine/index.js';
import { c, runActions, setupControlledMatch } from './helpers.js';

describe('U-10: Propiedad del Quiero, rechazos de Truco y regla del 4 en tercera', () => {
  const sampleHands = [
    [c(1, 'espada'), c(2, 'basto'), c(4, 'copa')],
    [c(7, 'espada'), c(6, 'oro'), c(5, 'copa')],
  ] as const;

  it('restringe Retruco y Vale Cuatro exclusivamente al dueño del Quiero', () => {
    const state = setupControlledMatch({ hands: sampleHands });

    // Mano canta Truco, Pie acepta -> Pie es dueño del Quiero
    const afterAccept = runActions(state, [
      { type: 'CALL_TRUCO', seatId: 0 },
      { type: 'ACCEPT_TRUCO', seatId: 1 },
    ]).state;
    expect(afterAccept.truco.quieroOwner).toBe(1);

    // Mano NO puede cantar Retruco
    expect(() => applyAction(afterAccept, { type: 'CALL_RETRUCO', seatId: 0 })).toThrow(
      IllegalActionError,
    );

    // Avanzamos turno a Pie y Pie SÍ puede cantar Retruco
    const pieTurn = applyAction(afterAccept, {
      type: 'PLAY_CARD',
      seatId: 0,
      cardId: c(1, 'espada').id,
    }).state;
    const afterRetruco = applyAction(pieTurn, { type: 'CALL_RETRUCO', seatId: 1 }).state;
    // Mano acepta Retruco -> ahora Mano es dueño del Quiero
    const afterAcceptRetruco = applyAction(afterRetruco, {
      type: 'ACCEPT_TRUCO',
      seatId: 0,
    }).state;
    expect(afterAcceptRetruco.truco.quieroOwner).toBe(0);

    // Pie NO puede cantar Vale Cuatro
    expect(() =>
      applyAction(afterAcceptRetruco, { type: 'CALL_VALE_CUATRO', seatId: 1 }),
    ).toThrow(IllegalActionError);
  });

  it('otorga 1, 2 y 3 puntos al rechazar Truco, Retruco y Vale Cuatro respectivamente', () => {
    // Rechazo Truco -> 1 pt
    const rejTruco = runActions(setupControlledMatch({ hands: sampleHands }), [
      { type: 'CALL_TRUCO', seatId: 0 },
      { type: 'REJECT_TRUCO', seatId: 1 },
    ]).state;
    expect(rejTruco.teams[0].score).toBe(1);
    expect(rejTruco.phase).toBe('HAND_OVER');

    // Escalada directa Truco -> Retruco -> Rechazo -> 2 pts
    const rejRetruco = runActions(setupControlledMatch({ hands: sampleHands }), [
      { type: 'CALL_TRUCO', seatId: 0 },
      { type: 'CALL_RETRUCO', seatId: 1 },
      { type: 'REJECT_TRUCO', seatId: 0 },
    ]).state;
    expect(rejRetruco.teams[1].score).toBe(2);
    expect(rejRetruco.phase).toBe('HAND_OVER');

    // Escalada directa Truco -> Retruco -> Vale 4 -> Rechazo -> 3 pts
    const rejVale4 = runActions(setupControlledMatch({ hands: sampleHands }), [
      { type: 'CALL_TRUCO', seatId: 0 },
      { type: 'CALL_RETRUCO', seatId: 1 },
      { type: 'CALL_VALE_CUATRO', seatId: 0 },
      { type: 'REJECT_TRUCO', seatId: 1 },
    ]).state;
    expect(rejVale4.teams[0].score).toBe(3);
    expect(rejVale4.phase).toBe('HAND_OVER');
  });

  it('respeta allowTrucoOnFourInThird cuando el jugador solo tiene un 4 en tercera baza', () => {
    const thirdTrickHands = [
      [c(1, 'espada'), c(5, 'basto'), c(4, 'copa')],
      [c(4, 'oro'), c(6, 'oro'), c(7, 'copa')],
    ] as const;

    const toThirdTrick = (allowTrucoOnFourInThird: boolean) =>
      runActions(
        setupControlledMatch({
          config: { allowTrucoOnFourInThird },
          hands: thirdTrickHands,
        }),
        [
          { type: 'PLAY_CARD', seatId: 0, cardId: c(1, 'espada').id }, // Mano gana 1.ª
          { type: 'PLAY_CARD', seatId: 1, cardId: c(4, 'oro').id },
          { type: 'PLAY_CARD', seatId: 0, cardId: c(5, 'basto').id }, // Pie gana 2.ª (6O > 5B)
          { type: 'PLAY_CARD', seatId: 1, cardId: c(6, 'oro').id },
          { type: 'PLAY_CARD', seatId: 1, cardId: c(7, 'copa').id }, // Pie juega en 3.ª, ahora toca a Mano con 4C
        ],
      ).state;

    const blocked = toThirdTrick(false);
    expect(blocked.trickIndex).toBe(2);
    expect(() => applyAction(blocked, { type: 'CALL_TRUCO', seatId: 0 })).toThrow(IllegalActionError);

    const allowed = toThirdTrick(true);
    const called = applyAction(allowed, { type: 'CALL_TRUCO', seatId: 0 }).state;
    expect(called.truco.pendingLevel).toBe(1);

    // Vale Cuatro aceptado: nadie puede volver a subir y en respuesta a Vale 4 no hay subida posible
    const vale4Pending = runActions(setupControlledMatch({ hands: sampleHands }), [
      { type: 'CALL_TRUCO', seatId: 0 },
      { type: 'CALL_RETRUCO', seatId: 1 },
      { type: 'CALL_VALE_CUATRO', seatId: 0 },
    ]).state;
    expect(getLegalActions(vale4Pending).map((a) => a.type)).toEqual([
      'ACCEPT_TRUCO',
      'REJECT_TRUCO',
      'GO_TO_MAZO',
    ]);
    const vale4Accepted = applyAction(vale4Pending, { type: 'ACCEPT_TRUCO', seatId: 1 }).state;
    expect(vale4Accepted.truco.level).toBe(3);
    expect(getLegalActions(vale4Accepted).some((a) => a.type === 'CALL_VALE_CUATRO')).toBe(false);

    // Con allowTrucoOnFourInThird=false, si en 3.ª baza el respondedor solo tiene un 4, no puede subir a Retruco
    const trucoOnFourResponder = runActions(
      setupControlledMatch({
        config: { allowTrucoOnFourInThird: false },
        hands: [
          [c(4, 'oro'), c(6, 'oro'), c(7, 'copa')],
          [c(1, 'espada'), c(5, 'basto'), c(4, 'basto')],
        ],
      }),
      [
        { type: 'PLAY_CARD', seatId: 0, cardId: c(4, 'oro').id }, // Pie gana 1.ª (1E > 4O)
        { type: 'PLAY_CARD', seatId: 1, cardId: c(1, 'espada').id },
        { type: 'PLAY_CARD', seatId: 1, cardId: c(5, 'basto').id }, // Mano gana 2.ª (6O > 5B)
        { type: 'PLAY_CARD', seatId: 0, cardId: c(6, 'oro').id },
        { type: 'CALL_TRUCO', seatId: 0 }, // Mano abre 3.ª cantando Truco; Pie solo tiene 4B
      ],
    ).state;
    expect(trucoOnFourResponder.trickIndex).toBe(2);
    expect(getLegalActions(trucoOnFourResponder).map((a) => a.type)).not.toContain('CALL_RETRUCO');
  });
});
