import { describe, expect, it } from 'vitest';
import {
  applyAction,
  createMatch,
  PlayerObservation,
  toPlayerObservation,
} from '../../src/engine/index.js';
import {
  createAiAgent,
  getHandTable,
  PublicAiEvent,
  toPublicAiEvents,
} from '../../src/ai/index.js';

describe('AI-05: Presupuesto estricto de latencia en Nivel 5 (experto, 900 sims ISMCTS)', () => {
  it('cumple p95 <= 150 ms y p99 <= 220 ms en 500 decisiones reales', () => {
    // Warm up precomputed hand table once, matching Worker startup
    getHandTable();

    const expert = createAiAgent({ difficulty: 'experto', personality: 'equilibrado' });
    const samples: { obs: PlayerObservation; history: PublicAiEvent[]; seed: number }[] = [];

    let matchSeed = 100;
    while (samples.length < 500 && matchSeed < 500) {
      matchSeed += 1;
      const init = createMatch({ targetScore: 30, withFlor: matchSeed % 4 === 0 }, matchSeed);
      let state = init.state;
      const history: PublicAiEvent[] = [...toPublicAiEvents(init.events)];

      let steps = 0;
      while (state.phase !== 'MATCH_OVER' && samples.length < 500 && steps < 250) {
        steps += 1;
        if (state.phase === 'HAND_OVER') {
          const res = applyAction(state, { type: 'START_NEXT_HAND' });
          state = res.state;
          history.push(...toPublicAiEvents(res.events));
          continue;
        }

        const seatId = state.activeSeatId!;
        const obs = toPlayerObservation(state, seatId);
        const turnSeed = (matchSeed ^ Math.imul(steps, 0x9e3779b9)) >>> 0;

        if (obs.legalActions.length > 1) {
          samples.push({ obs, history: history.slice(), seed: turnSeed });
        }

        const action = expert.decide(obs, { seed: turnSeed, matchHistoryEvents: history });
        const res = applyAction(state, action);
        state = res.state;
        history.push(...toPublicAiEvents(res.events));
      }
    }

    expect(samples.length).toBe(500);

    const timingsMs: number[] = [];
    for (const s of samples) {
      const t0 = performance.now();
      expert.decide(s.obs, { seed: s.seed, matchHistoryEvents: s.history });
      timingsMs.push(performance.now() - t0);
    }

    timingsMs.sort((a, b) => a - b);
    const p95 = timingsMs[Math.floor(timingsMs.length * 0.95)]!;
    const p99 = timingsMs[Math.floor(timingsMs.length * 0.99)]!;

    expect(p95).toBeLessThanOrEqual(150);
    expect(p99).toBeLessThanOrEqual(220);
  }, 60000);
});
