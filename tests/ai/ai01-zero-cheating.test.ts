import { describe, expect, it } from 'vitest';
import {
  ALL_CARDS,
  applyAction,
  Card,
  createMatch,
  createMulberry32,
  getLegalActions,
  MatchState,
  toPlayerObservation,
} from '../../src/engine/index.js';
import {
  createAiAgent,
  createFastSimFromObservation,
  DIFFICULTY_ORDER,
  engineActionToFastAction,
  getFastLegalActions,
  PublicAiEvent,
  stepFastSim,
  toPublicAiEvents,
} from '../../src/ai/index.js';
import { cardIdToIndex } from '../../src/ai/hand-table.js';

const HIGH_EXTREME_ORDER = [
  '1_espada',
  '1_basto',
  '7_espada',
  '7_oro',
  '3_espada',
  '3_basto',
  '3_oro',
  '3_copa',
] as const;

const LOW_EXTREME_ORDER = [
  '4_copa',
  '5_basto',
  '6_oro',
  '4_oro',
  '5_copa',
  '6_basto',
  '4_espada',
  '5_oro',
] as const;

function pickRemainingExtremeCards(
  excludedIds: Set<string>,
  order: readonly string[],
  count: number,
): Card[] {
  const result: Card[] = [];
  for (const id of order) {
    if (result.length >= count) break;
    if (!excludedIds.has(id)) {
      const card = ALL_CARDS.find((c) => c.id === id);
      if (card) result.push(card);
    }
  }
  for (const card of ALL_CARDS) {
    if (result.length >= count) break;
    if (!excludedIds.has(card.id) && !result.some((r) => r.id === card.id)) {
      result.push(card);
    }
  }
  return result;
}

function buildTwinStates(
  baseState: MatchState,
  viewerSeatId: number,
): { readonly twinA: MatchState; readonly twinB: MatchState } {
  const oppSeatId = viewerSeatId === 0 ? 1 : 0;
  const viewerSeat = baseState.seats[viewerSeatId]!;
  const oppSeat = baseState.seats[oppSeatId]!;

  const excluded = new Set<string>();
  for (const c of viewerSeat.initialHand) excluded.add(c.id);
  for (const c of oppSeat.cardsPlayed) excluded.add(c.id);

  const remCount = oppSeat.hand.length;
  const highRem = pickRemainingExtremeCards(excluded, HIGH_EXTREME_ORDER, remCount);
  const lowRem = pickRemainingExtremeCards(excluded, LOW_EXTREME_ORDER, remCount);

  const highInit = [...oppSeat.cardsPlayed, ...highRem] as [Card, Card, Card];
  const lowInit = [...oppSeat.cardsPlayed, ...lowRem] as [Card, Card, Card];

  const makeTwin = (hand: Card[], initialHand: [Card, Card, Card], rngState: number): MatchState => ({
    ...baseState,
    rngState,
    seats: baseState.seats.map((s) =>
      s.seatId === oppSeatId ? { ...s, hand, initialHand } : s,
    ),
  });

  return {
    twinA: makeTwin(highRem, highInit, 0x11111111),
    twinB: makeTwin(lowRem, lowInit, 0xeeeeeeee),
  };
}

describe('AI-01: Zero-Cheating e invariancia estricta sobre PlayerObservation + PublicAiEvents', () => {
  it('toPublicAiEvents filtra campos privados y MATCH_STARTED sin filtrar semillas o config completa', () => {
    const { events } = createMatch({ targetScore: 30, withFlor: true, playerCount: 2 }, 777);
    const sanitized = toPublicAiEvents(events);
    expect(sanitized[0]).toEqual({
      type: 'MATCH_STARTED',
      manoSeatId: 0,
      targetScore: 30,
      withFlor: true,
    });
    expect((sanitized[0] as Record<string, unknown>)['config']).toBeUndefined();
    expect((sanitized[0] as Record<string, unknown>)['seed']).toBeUndefined();
  });

  it('elige exactamente la misma acción ante 200 estados duplicados con manos rivales opuestas en los 5 niveles', () => {
    const rng = createMulberry32(202603);
    const samples: { state: MatchState; history: PublicAiEvent[] }[] = [];

    let matchIdx = 0;
    while (samples.length < 200 && matchIdx < 200) {
      matchIdx += 1;
      const withFlor = matchIdx % 3 === 0;
      const targetScore: 15 | 30 = matchIdx % 2 === 0 ? 30 : 15;
      const init = createMatch({ withFlor, targetScore }, (matchIdx * 7919) >>> 0);
      let state = init.state;
      const history: PublicAiEvent[] = [...toPublicAiEvents(init.events)];

      let steps = 0;
      while (state.phase !== 'MATCH_OVER' && steps < 120 && samples.length < 200) {
        if (state.phase !== 'HAND_OVER' && state.activeSeatId !== null) {
          const legal = getLegalActions(state);
          if (legal.length > 1 && rng() < 0.35) {
            samples.push({ state, history: history.slice() });
          }
          const chosen = legal[Math.floor(rng() * legal.length)]!;
          const res = applyAction(state, chosen);
          state = res.state;
          history.push(...toPublicAiEvents(res.events));
        } else if (state.phase === 'HAND_OVER') {
          const res = applyAction(state, { type: 'START_NEXT_HAND' });
          state = res.state;
          history.push(...toPublicAiEvents(res.events));
        }
        steps += 1;
      }
    }

    expect(samples.length).toBe(200);

    for (const difficulty of DIFFICULTY_ORDER) {
      const agent = createAiAgent({ difficulty, personality: 'equilibrado' });
      for (let i = 0; i < samples.length; i += 1) {
        const { state, history } = samples[i]!;
        const viewerSeatId = state.activeSeatId!;
        const { twinA, twinB } = buildTwinStates(state, viewerSeatId);

        const obsA = toPlayerObservation(twinA, viewerSeatId);
        const obsB = toPlayerObservation(twinB, viewerSeatId);
        expect(obsA).toEqual(obsB);

        const turnSeed = ((i + 1) * 2654435761) >>> 0;
        const actionA = agent.decide(obsA, {
          seed: turnSeed,
          matchHistoryEvents: history,
          deadlineMs: Number.POSITIVE_INFINITY,
        });
        const actionB = agent.decide(obsB, {
          seed: turnSeed,
          matchHistoryEvents: history,
          deadlineMs: Number.POSITIVE_INFINITY,
        });

        expect(actionA).toEqual(actionB);
      }
    }
  }, 120000);

  it('FastSimState mantiene paridad exacta con rules-engine en manos determinizadas de Truco/bazas', () => {
    const rng = createMulberry32(9911);
    let checked = 0;
    let seed = 10;

    while (checked < 40 && seed < 400) {
      seed += 1;
      let state = createMatch({ withFlor: false, targetScore: 30 }, seed).state;
      // Play out without Envido/Flor so FastSim mirrors Truco+trick transitions directly
      while (state.phase === 'PLAYING' && state.handNumber === 1) {
        const viewer = state.activeSeatId!;
        const opp = viewer === 0 ? 1 : 0;
        const obs = toPlayerObservation(state, viewer);
        const oppRem = state.seats[opp]!.hand.map((c) => cardIdToIndex(c.id));
        const remMap = new Map([[opp, oppRem]]);
        const sim = createFastSimFromObservation(obs, remMap);

        const engineLegal = getLegalActions(state).filter(
          (a) =>
            a.type === 'PLAY_CARD' ||
            a.type === 'CALL_TRUCO' ||
            a.type === 'CALL_RETRUCO' ||
            a.type === 'CALL_VALE_CUATRO' ||
            a.type === 'ACCEPT_TRUCO' ||
            a.type === 'REJECT_TRUCO' ||
            a.type === 'GO_TO_MAZO',
        );
        const simLegal = getFastLegalActions(sim);
        expect(simLegal.length).toBe(engineLegal.length);

        const pick = engineLegal[Math.floor(rng() * engineLegal.length)]!;
        const fastPick = engineActionToFastAction(pick)!;
        const nextEngine = applyAction(state, pick).state;
        stepFastSim(sim, fastPick);

        if (nextEngine.phase === 'HAND_OVER' || nextEngine.phase === 'MATCH_OVER') {
          expect(sim.phase).toBe('HAND_OVER');
          expect(sim.handWinner).toBe(nextEngine.handWinner);
          checked += 1;
          break;
        } else {
          expect(sim.trickIndex).toBe(nextEngine.trickIndex);
          expect(sim.activeSeatId).toBe(nextEngine.activeSeatId);
          expect(sim.trucoLevel).toBe(nextEngine.truco.level);
        }

        state = nextEngine;
        if (state.phase === 'AWAITING_ENVIDO_RESPONSE') {
          break;
        }
      }
    }

    expect(checked).toBeGreaterThanOrEqual(30);
  });
});
