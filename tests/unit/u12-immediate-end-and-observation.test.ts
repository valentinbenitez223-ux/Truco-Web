import { describe, expect, it } from 'vitest';
import {
  applyAction,
  getLegalActions,
  IllegalActionError,
  toPlayerObservation,
} from '../../src/engine/index.js';
import { c, runActions, setupControlledMatch } from './helpers.js';

describe('U-12: Cierre inmediato en 29-29 y barrera Zero-Cheating toPlayerObservation', () => {
  it('cierra el partido de inmediato (MATCH_OVER) en 29-29 al ganar Envido con Truco suspendido', () => {
    const state = setupControlledMatch({
      scores: [29, 29],
      hands: [
        [c(7, 'espada'), c(6, 'espada'), c(4, 'basto')], // Envido 33
        [c(7, 'oro'), c(6, 'oro'), c(10, 'copa')], // Envido 33 (empate -> Mano gana)
      ],
    });

    const result = runActions(state, [
      { type: 'CALL_TRUCO', seatId: 0 },
      { type: 'CALL_ENVIDO', seatId: 1 },
      { type: 'ACCEPT_ENVIDO', seatId: 0 },
    ]);

    expect(result.state.phase).toBe('MATCH_OVER');
    expect(result.state.matchWinner).toBe(0);
    expect(result.state.teams[0].score).toBe(30);
    expect(result.state.activeSeatId).toBeNull();
    expect(result.events.some((e) => e.type === 'TRUCO_RESUMED')).toBe(false);
    expect(result.events).toContainEqual({
      type: 'MATCH_ENDED',
      winnerTeam: 0,
      scores: [30, 29],
    });

    expect(() => applyAction(result.state, { type: 'ACCEPT_TRUCO', seatId: 1 })).toThrow(
      IllegalActionError,
    );
    expect(getLegalActions(result.state)).toEqual([]);
  });

  it('cierra el partido de inmediato (MATCH_OVER) en 29-29 por Flor y por rechazo de Truco', () => {
    const florEnd = runActions(
      setupControlledMatch({
        config: { withFlor: true },
        scores: [29, 29],
        hands: [
          [c(1, 'espada'), c(2, 'basto'), c(3, 'copa')],
          [c(7, 'oro'), c(6, 'oro'), c(5, 'oro')],
        ],
      }),
      [
        { type: 'CALL_TRUCO', seatId: 0 },
        { type: 'DECLARE_FLOR', seatId: 1 },
      ],
    ).state;
    expect(florEnd.phase).toBe('MATCH_OVER');
    expect(florEnd.matchWinner).toBe(1);

    const trucoRejEnd = runActions(
      setupControlledMatch({
        scores: [29, 29],
        hands: [
          [c(1, 'espada'), c(2, 'basto'), c(3, 'copa')],
          [c(7, 'oro'), c(5, 'basto'), c(4, 'copa')],
        ],
      }),
      [
        { type: 'CALL_TRUCO', seatId: 0 },
        { type: 'REJECT_TRUCO', seatId: 1 },
      ],
    ).state;
    expect(trucoRejEnd.phase).toBe('MATCH_OVER');
    expect(trucoRejEnd.matchWinner).toBe(0);
  });

  it('nunca filtra mano oculta rival, initialHand rival, rngState ni puntaje de "Son buenas"', () => {
    const manoHand = [c(7, 'espada'), c(5, 'espada'), c(4, 'basto')] as const; // 32
    const pieHand = [c(7, 'oro'), c(5, 'oro'), c(12, 'copa')] as const; // 32 (empate -> Pie dice Son buenas)

    const initial = setupControlledMatch({ hands: [manoHand, pieHand] });

    // 1) Observación de Mano antes de jugar: solo ve sus 3 cartas, nunca las del Pie ni rngState
    const obsMano = toPlayerObservation(initial, 0);
    const jsonMano = JSON.stringify(obsMano);

    expect(obsMano.myHand).toHaveLength(3);
    expect(obsMano.seats[1]?.cardsRemaining).toBe(3);
    expect(jsonMano).not.toContain('rngState');
    expect(jsonMano).not.toContain('initialHand');
    for (const rivalCard of pieHand) {
      expect(jsonMano).not.toContain(rivalCard.id);
    }

    // 2) Tras Envido con "Son buenas", el puntaje del Pie (32) no aparece en observación de Mano
    const afterEnvido = runActions(initial, [
      { type: 'CALL_ENVIDO', seatId: 0 },
      { type: 'ACCEPT_ENVIDO', seatId: 1 },
    ]).state;
    const obsManoAfterEnvido = toPlayerObservation(afterEnvido, 0);
    expect(obsManoAfterEnvido.seats[0]?.declaredEnvido).toBe(32);
    expect(obsManoAfterEnvido.seats[1]?.declaredEnvido).toBeNull();
    expect(obsManoAfterEnvido.seats[1]?.saidSonBuenas).toBe(true);

    // 3) Inmutabilidad estricta (Object.freeze profundo)
    expect(Object.isFrozen(obsMano)).toBe(true);
    expect(Object.isFrozen(obsMano.myHand)).toBe(true);
    expect(() => {
      (obsMano.myHand as unknown[]).push(c(1, 'espada'));
    }).toThrow();

    // 4) Observación de Pie cuando es turno de Mano tiene legalActions vacío, y en HAND_OVER expone START_NEXT_HAND
    const obsPie = toPlayerObservation(initial, 1);
    expect(obsPie.legalActions).toEqual([]);

    const handOver = applyAction(initial, { type: 'GO_TO_MAZO', seatId: 0 }).state;
    const obsHandOver = toPlayerObservation(handOver, 1);
    expect(obsHandOver.legalActions).toEqual([{ type: 'START_NEXT_HAND' }]);

    // 5) Seat inválido lanza IllegalActionError
    expect(() => toPlayerObservation(initial, 99)).toThrow(IllegalActionError);
  });
});
