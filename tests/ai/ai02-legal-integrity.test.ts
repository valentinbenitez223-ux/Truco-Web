import { describe, expect, it } from 'vitest';
import {
  applyAction,
  createMatch,
  getLegalActions,
  toPlayerObservation,
} from '../../src/engine/index.js';
import {
  createAiAgent,
  DIFFICULTY_ORDER,
  PERSONALITY_ORDER,
  PublicAiEvent,
  toPublicAiEvents,
} from '../../src/ai/index.js';

describe('AI-02: Integridad legal total (500 partidas completas, 0 IllegalActionError, 0 bucles)', () => {
  for (const difficulty of DIFFICULTY_ORDER) {
    it(`completa 100 partidas en nivel ${difficulty} (Sin Flor y Con Flor) usando exclusivamente acciones legales`, async () => {
      for (let matchIdx = 0; matchIdx < 100; matchIdx += 1) {
        if (matchIdx > 0 && matchIdx % 10 === 0) {
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
        const personality0 = PERSONALITY_ORDER[matchIdx % PERSONALITY_ORDER.length]!;
        const personality1 = PERSONALITY_ORDER[(matchIdx + 2) % PERSONALITY_ORDER.length]!;
        const agent0 = createAiAgent({ difficulty, personality: personality0 });
        const agent1 = createAiAgent({ difficulty, personality: personality1 });

        const withFlor = matchIdx % 2 === 1;
        const targetScore: 15 | 30 = matchIdx % 3 === 0 ? 15 : 30;
        const seed = (10000 + matchIdx * 97 + DIFFICULTY_ORDER.indexOf(difficulty) * 1000) >>> 0;

        const init = createMatch({ withFlor, targetScore, playerCount: 2 }, seed);
        let state = init.state;
        const publicHistory: PublicAiEvent[] = [...toPublicAiEvents(init.events)];

        let steps = 0;
        const maxSteps = 450;
        while (state.phase !== 'MATCH_OVER' && steps < maxSteps) {
          steps += 1;
          if (state.phase === 'HAND_OVER') {
            const res = applyAction(state, { type: 'START_NEXT_HAND' });
            state = res.state;
            publicHistory.push(...toPublicAiEvents(res.events));
            continue;
          }

          const seatId = state.activeSeatId!;
          const obs = toPlayerObservation(state, seatId);
          const agent = seatId === 0 ? agent0 : agent1;
          const turnSeed = (seed ^ Math.imul(steps + 1, 0x9e3779b9)) >>> 0;
          const action = agent.decide(obs, {
            seed: turnSeed,
            matchHistoryEvents: publicHistory,
          });

          expect(getLegalActions(state)).toContainEqual(action);

          const res = applyAction(state, action);
          state = res.state;
          publicHistory.push(...toPublicAiEvents(res.events));
        }

        expect(state.phase).toBe('MATCH_OVER');
        expect(steps).toBeLessThan(maxSteps);
      }
    }, 360000);
  }
});
