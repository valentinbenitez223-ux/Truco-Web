import { describe, expect, it } from 'vitest';
import {
  applyAction,
  DEFAULT_RULES_CONFIG,
  getLegalActions,
  IllegalActionError,
  toPlayerObservation,
} from '../../src/engine/index.js';
import { createFastSimFromObservation, getFastLegalActions } from '../../src/ai/fast-sim.js';
import { cardIdToIndex } from '../../src/ai/hand-table.js';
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

  it('usa allowTrucoOnFourInThird=false por defecto y bloquea cantarle a un 4 ya jugado en mesa en 3.ª baza', () => {
    expect(DEFAULT_RULES_CONFIG.allowTrucoOnFourInThird).toBe(false);

    // Mano gana 1.ª (1E > 5O), Pie gana 2.ª (6B > 5C), en 3.ª Pie abre jugando un 4 de copa y Mano tiene 1B
    const buildStateAfterOppFourOnTable = (allowTrucoOnFourInThird?: boolean) =>
      runActions(
        setupControlledMatch({
          config:
            allowTrucoOnFourInThird === undefined ? undefined : { allowTrucoOnFourInThird },
          hands: [
            [c(1, 'espada'), c(5, 'copa'), c(1, 'basto')],
            [c(5, 'oro'), c(6, 'basto'), c(4, 'copa')],
          ],
        }),
        [
          { type: 'PLAY_CARD', seatId: 0, cardId: c(1, 'espada').id },
          { type: 'PLAY_CARD', seatId: 1, cardId: c(5, 'oro').id },
          { type: 'PLAY_CARD', seatId: 0, cardId: c(5, 'copa').id },
          { type: 'PLAY_CARD', seatId: 1, cardId: c(6, 'basto').id },
          { type: 'PLAY_CARD', seatId: 1, cardId: c(4, 'copa').id }, // Rival jugó 4 en 3.ª
        ],
      ).state;

    // Por defecto (allowTrucoOnFourInThird=false): Mano NO puede cantarle Truco al 4 en mesa
    const blockedDefault = buildStateAfterOppFourOnTable();
    expect(blockedDefault.trickIndex).toBe(2);
    expect(blockedDefault.activeSeatId).toBe(0);
    expect(getLegalActions(blockedDefault).map((a) => a.type)).not.toContain('CALL_TRUCO');
    expect(() => applyAction(blockedDefault, { type: 'CALL_TRUCO', seatId: 0 })).toThrow(
      IllegalActionError,
    );

    // Paridad exacta en fast-sim
    const simObs = toPlayerObservation(blockedDefault, 0);
    const sim = createFastSimFromObservation(simObs, new Map([[1, []]]));
    expect(getFastLegalActions(sim).some((a) => a.kind === 'CALL_TRUCO')).toBe(false);

    // Tampoco puede subir a Retruco si el rival ya cantó Truco sobre 1B y luego responde ante un 4 en mesa
    const raiseAgainstTableFour = runActions(
      setupControlledMatch({
        config: { allowTrucoOnFourInThird: false },
        hands: [
          [c(1, 'espada'), c(5, 'copa'), c(4, 'copa')],
          [c(5, 'oro'), c(6, 'basto'), c(1, 'basto')],
        ],
      }),
      [
        { type: 'PLAY_CARD', seatId: 0, cardId: c(1, 'espada').id },
        { type: 'PLAY_CARD', seatId: 1, cardId: c(5, 'oro').id },
        { type: 'PLAY_CARD', seatId: 0, cardId: c(5, 'copa').id },
        { type: 'PLAY_CARD', seatId: 1, cardId: c(6, 'basto').id },
        { type: 'CALL_TRUCO', seatId: 1 },
        { type: 'ACCEPT_TRUCO', seatId: 0 }, // Ahora team 0 es quieroOwner
        { type: 'PLAY_CARD', seatId: 1, cardId: c(1, 'basto').id },
      ],
    ).state;
    // Mano tiene 4_copa: bloqueado de subir a Retruco
    expect(getLegalActions(raiseAgainstTableFour).map((a) => a.type)).not.toContain('CALL_RETRUCO');
    const simRaiseObs = toPlayerObservation(raiseAgainstTableFour, 0);
    const simRaise = createFastSimFromObservation(
      simRaiseObs,
      new Map([[1, [cardIdToIndex('1_basto')]]]),
    );
    expect(getFastLegalActions(simRaise).some((a) => a.kind === 'CALL_TRUCO')).toBe(false);

    // Con allowTrucoOnFourInThird=true sí permite cantarle al 4 en mesa
    const allowed = buildStateAfterOppFourOnTable(true);
    expect(getLegalActions(allowed).map((a) => a.type)).toContain('CALL_TRUCO');
    const afterTruco = applyAction(allowed, { type: 'CALL_TRUCO', seatId: 0 }).state;
    expect(afterTruco.truco.pendingLevel).toBe(1);
  });
});
