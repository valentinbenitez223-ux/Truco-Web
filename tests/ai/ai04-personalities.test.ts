import { describe, expect, it } from 'vitest';
import {
  applyAction,
  calculateEnvidoPoints,
  createMatch,
  getTrucoStrength,
  toPlayerObservation,
} from '../../src/engine/index.js';
import {
  createAiAgent,
  PersonalityId,
  PublicAiEvent,
  toPublicAiEvents,
} from '../../src/ai/index.js';

interface PersonalityStats {
  readonly hands: number;
  readonly bluffs: number;
  readonly trucoCalls: number;
  readonly bluffRate: number;
  readonly trucoCallRate: number;
}

function measurePersonality(personality: PersonalityId, targetHands: number): PersonalityStats {
  const testAgent = createAiAgent({ difficulty: 'dificil', personality });
  const baselineOpp = createAiAgent({ difficulty: 'normal', personality: 'equilibrado' });

  let handsPlayed = 0;
  let bluffs = 0;
  let trucoCalls = 0;
  let matchIdx = 0;

  while (handsPlayed < targetHands) {
    matchIdx += 1;
    const seed = (50000 + matchIdx * 131) >>> 0;
    const init = createMatch({ targetScore: 30, withFlor: false, playerCount: 2 }, seed);
    let state = init.state;
    const history: PublicAiEvent[] = [...toPublicAiEvents(init.events)];

    let steps = 0;
    let bluffedThisHand = false;
    let calledTrucoThisHand = false;

    while (state.phase !== 'MATCH_OVER' && handsPlayed < targetHands && steps < 400) {
      steps += 1;
      if (state.phase === 'HAND_OVER') {
        handsPlayed += 1;
        bluffedThisHand = false;
        calledTrucoThisHand = false;
        const res = applyAction(state, { type: 'START_NEXT_HAND' });
        state = res.state;
        history.push(...toPublicAiEvents(res.events));
        continue;
      }

      const seatId = state.activeSeatId!;
      const obs = toPlayerObservation(state, seatId);
      const agent = seatId === 0 ? testAgent : baselineOpp;
      const action = agent.decide(obs, {
        seed: (seed ^ Math.imul(steps, 0x9e3779b9)) >>> 0,
        matchHistoryEvents: history,
        deadlineMs: Number.POSITIVE_INFINITY,
      });

      if (seatId === 0) {
        if (
          action.type === 'CALL_TRUCO' ||
          action.type === 'CALL_RETRUCO' ||
          action.type === 'CALL_VALE_CUATRO'
        ) {
          if (!calledTrucoThisHand) {
            trucoCalls += 1;
            calledTrucoThisHand = true;
          }
          const maxStr = Math.max(...state.seats[0]!.initialHand.map(getTrucoStrength));
          const avgStr =
            state.seats[0]!.initialHand.reduce((acc, c) => acc + getTrucoStrength(c), 0) / 3;
          if (maxStr <= 7 && avgStr <= 5.5 && !bluffedThisHand) {
            bluffs += 1;
            bluffedThisHand = true;
          }
        } else if (
          action.type === 'CALL_ENVIDO' ||
          action.type === 'CALL_REAL_ENVIDO' ||
          action.type === 'CALL_FALTA_ENVIDO'
        ) {
          const env = calculateEnvidoPoints(state.seats[0]!.initialHand);
          if (env <= 23 && !bluffedThisHand) {
            bluffs += 1;
            bluffedThisHand = true;
          }
        }
      }

      const res = applyAction(state, action);
      state = res.state;
      history.push(...toPublicAiEvents(res.events));
      if (state.phase === 'MATCH_OVER') {
        handsPlayed += 1;
      }
    }
  }

  return {
    hands: handsPlayed,
    bluffs,
    trucoCalls,
    bluffRate: bluffs / handsPlayed,
    trucoCallRate: trucoCalls / handsPlayed,
  };
}

describe('AI-04: Diferenciación estadística de personalidades en Nivel 4 (1.000 manos)', () => {
  it('bluffer >= 2.5× bluffRate de conservador y agresivo >= 1.4× trucoCalls de conservador', () => {
    const conservador = measurePersonality('conservador', 1000);
    const bluffer = measurePersonality('bluffer', 1000);
    const agresivo = measurePersonality('agresivo', 1000);

    expect(conservador.hands).toBeGreaterThanOrEqual(1000);
    expect(bluffer.hands).toBeGreaterThanOrEqual(1000);
    expect(agresivo.hands).toBeGreaterThanOrEqual(1000);

    expect(bluffer.bluffRate).toBeGreaterThanOrEqual(conservador.bluffRate * 2.5);
    expect(agresivo.trucoCallRate).toBeGreaterThanOrEqual(conservador.trucoCallRate * 1.4);
  }, 120000);
});
