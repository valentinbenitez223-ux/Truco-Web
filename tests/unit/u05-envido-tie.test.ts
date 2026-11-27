import { describe, expect, it } from 'vitest';
import { applyAction } from '../../src/engine/index.js';
import { c, setupControlledMatch } from './helpers.js';

describe('U-05: Empate de Envido y evento "Son buenas"', () => {
  it('en empate gana Mano y Pie responde "Son buenas" sin revelar su puntaje', () => {
    const state = setupControlledMatch({
      hands: [
        [c(7, 'espada'), c(5, 'espada'), c(4, 'copa')], // 32
        [c(7, 'oro'), c(5, 'oro'), c(10, 'basto')], // 32
      ],
    });

    const step1 = applyAction(state, { type: 'CALL_ENVIDO', seatId: 0 }).state;
    const step2 = applyAction(step1, { type: 'ACCEPT_ENVIDO', seatId: 1 });

    expect(step2.state.envido.winnerTeam).toBe(0);
    expect(step2.state.teams[0].score).toBe(2);
    expect(step2.state.seats[0]?.declaredEnvido).toBe(32);
    expect(step2.state.seats[1]?.declaredEnvido).toBeNull();
    expect(step2.state.seats[1]?.saidSonBuenas).toBe(true);

    expect(step2.events).toContainEqual({ type: 'ENVIDO_SCORE_DECLARED', seatId: 0, score: 32 });
    expect(step2.events).toContainEqual({ type: 'ENVIDO_SON_BUENAS', seatId: 1 });
  });

  it('cuando Pie supera estrictamente a Mano, declara su puntaje y gana', () => {
    const state = setupControlledMatch({
      hands: [
        [c(6, 'espada'), c(5, 'espada'), c(4, 'copa')], // 31
        [c(7, 'oro'), c(6, 'oro'), c(10, 'basto')], // 33
      ],
    });

    const step1 = applyAction(state, { type: 'CALL_ENVIDO', seatId: 0 }).state;
    const step2 = applyAction(step1, { type: 'ACCEPT_ENVIDO', seatId: 1 });

    expect(step2.state.envido.winnerTeam).toBe(1);
    expect(step2.state.teams[1].score).toBe(2);
    expect(step2.state.seats[0]?.declaredEnvido).toBe(31);
    expect(step2.state.seats[1]?.declaredEnvido).toBe(33);
    expect(step2.state.seats[1]?.saidSonBuenas).toBe(false);
  });
});
