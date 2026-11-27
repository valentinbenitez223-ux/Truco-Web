import { describe, expect, it } from 'vitest';
import { applyAction } from '../../src/engine/index.js';
import { c, runActions, setupControlledMatch } from './helpers.js';

describe('U-09: Interrupción "El Envido está primero" sobre Truco en 1.ª baza', () => {
  it('suspende Truco inicial cuando Pie canta Envido y regresa exactamente a AWAITING_TRUCO_RESPONSE', () => {
    const state = setupControlledMatch({
      hands: [
        [c(1, 'espada'), c(4, 'basto'), c(5, 'copa')], // Envido 5
        [c(7, 'oro'), c(6, 'oro'), c(4, 'espada')], // Envido 33
      ],
    });

    const afterTruco = applyAction(state, { type: 'CALL_TRUCO', seatId: 0 }).state;
    const afterEnvido = applyAction(afterTruco, { type: 'CALL_ENVIDO', seatId: 1 });

    expect(afterEnvido.state.phase).toBe('AWAITING_ENVIDO_RESPONSE');
    expect(afterEnvido.state.truco.suspendedByEnvidoOrFlor).toBe(true);
    expect(afterEnvido.events).toContainEqual({ type: 'TRUCO_SUSPENDED', by: 'ENVIDO' });

    const resolved = applyAction(afterEnvido.state, { type: 'ACCEPT_ENVIDO', seatId: 0 });
    expect(resolved.state.teams[1].score).toBe(2);
    expect(resolved.state.phase).toBe('AWAITING_TRUCO_RESPONSE');
    expect(resolved.state.activeSeatId).toBe(1);
    expect(resolved.state.truco.suspendedByEnvidoOrFlor).toBe(false);
    expect(resolved.events).toContainEqual({
      type: 'TRUCO_RESUMED',
      pendingLevel: 1,
      responderSeatId: 1,
    });
  });

  it('permite que Mano interrumpa Truco con Envido aún después de haber jugado su 1.ª carta (usando initialHand)', () => {
    const manoCards = [c(7, 'espada'), c(6, 'espada'), c(4, 'basto')] as const; // Envido 33
    const pieCards = [c(7, 'oro'), c(5, 'oro'), c(10, 'copa')] as const; // Envido 32

    const state = setupControlledMatch({ hands: [manoCards, pieCards] });

    // Mano juega el 7 de Espada primero (cardsPlayed.length === 1)
    const afterManoCard = applyAction(state, {
      type: 'PLAY_CARD',
      seatId: 0,
      cardId: c(7, 'espada').id,
    }).state;

    // Pie canta Truco antes de jugar su carta
    const afterPieTruco = applyAction(afterManoCard, { type: 'CALL_TRUCO', seatId: 1 }).state;
    expect(afterPieTruco.phase).toBe('AWAITING_TRUCO_RESPONSE');
    expect(afterPieTruco.activeSeatId).toBe(0);

    // Mano responde con Envido aunque ya jugó su 1.ª carta
    const afterManoEnvido = applyAction(afterPieTruco, { type: 'CALL_ENVIDO', seatId: 0 });
    expect(afterManoEnvido.state.phase).toBe('AWAITING_ENVIDO_RESPONSE');
    expect(afterManoEnvido.state.activeSeatId).toBe(1);

    // Pie acepta; el cálculo de Mano usa sus 3 cartas de initialHand (7E + 6E = 33), no solo [6E, 4B]
    const resolved = runActions(afterManoEnvido.state, [{ type: 'ACCEPT_ENVIDO', seatId: 1 }]);
    expect(resolved.state.seats[0]?.declaredEnvido).toBe(33);
    expect(resolved.state.teams[0].score).toBe(2);
    expect(resolved.state.phase).toBe('AWAITING_TRUCO_RESPONSE');
    expect(resolved.state.activeSeatId).toBe(0);
    expect(resolved.state.playTurnSeatId).toBe(1);
  });
});
