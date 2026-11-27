import { describe, expect, it } from 'vitest';
import {
  applyAction,
  createMatch,
  getLegalActions,
  toPlayerObservation,
} from '../../src/engine/index.js';
import { StubBot } from '../../src/ai/stub-bot.js';

describe('U-13: Bot stub Zero-Cheating sobre PlayerObservation', () => {
  it('elige exclusivamente acciones legales y es determinista con igual semilla', () => {
    const botA = new StubBot(12345);
    const botB = new StubBot(12345);

    let stateA = createMatch({ targetScore: 15, withFlor: true }, 99).state;
    let stateB = createMatch({ targetScore: 15, withFlor: true }, 99).state;

    let steps = 0;
    while (stateA.phase !== 'MATCH_OVER' && steps < 250) {
      const seatId = stateA.activeSeatId ?? 0;
      const obsA = toPlayerObservation(stateA, seatId);
      const obsB = toPlayerObservation(stateB, seatId);

      const actionA = botA.chooseAction(obsA);
      const actionB = botB.chooseAction(obsB);

      expect(actionA).toEqual(actionB);
      expect(actionA).not.toBeNull();
      expect(getLegalActions(stateA)).toContainEqual(actionA);

      stateA = applyAction(stateA, actionA!).state;
      stateB = applyAction(stateB, actionB!).state;
      steps += 1;
    }

    expect(stateA.phase).toBe('MATCH_OVER');
    expect(stateB.phase).toBe('MATCH_OVER');
    expect(stateA.teams).toEqual(stateB.teams);
  });

  it('respeta los rangos de demora cosmética normal (550-800ms) y rápida (200ms)', () => {
    const bot = new StubBot(42);
    expect(bot.nextDelayMs('fast')).toBe(200);
    for (let i = 0; i < 40; i += 1) {
      const delay = bot.nextDelayMs('normal');
      expect(delay).toBeGreaterThanOrEqual(550);
      expect(delay).toBeLessThanOrEqual(800);
    }
  });
});
