import { describe, expect, it } from 'vitest';
import {
  ALL_CARDS,
  applyAction,
  Card,
  CardId,
  createMatch,
  getLegalActions,
  MatchState,
  PlayerObservation,
  toPlayerObservation,
} from '../../src/engine/index.js';
import {
  buildBeliefDistribution,
  buildEffectiveStrengthLookup,
  buildOpponentModel,
  cardIdToIndex,
  computeBlockerContext,
  createAiAgent,
  getHandTable,
  PublicAiEvent,
  toPublicAiEvents,
} from '../../src/ai/index.js';

function card(id: CardId): Card {
  const found = ALL_CARDS.find((c) => c.id === id);
  if (!found) throw new Error(`Unknown cardId: ${id}`);
  return found;
}

function makeFixedMatch(
  seat0Cards: readonly [CardId, CardId, CardId],
  seat1Cards: readonly [CardId, CardId, CardId],
  scores: readonly [number, number] = [0, 0],
): { state: MatchState; history: PublicAiEvent[] } {
  const init = createMatch({ targetScore: 30, withFlor: false, playerCount: 2 }, 313);
  const s0 = seat0Cards.map(card);
  const s1 = seat1Cards.map(card);

  const state: MatchState = {
    ...init.state,
    teams: [
      { id: 0, score: scores[0] },
      { id: 1, score: scores[1] },
    ],
    seats: [
      {
        ...init.state.seats[0]!,
        initialHand: [s0[0]!, s0[1]!, s0[2]!] as const,
        hand: s0,
      },
      {
        ...init.state.seats[1]!,
        initialHand: [s1[0]!, s1[1]!, s1[2]!] as const,
        hand: s1,
      },
    ],
  };
  return { state, history: [...toPublicAiEvents(init.events)] };
}

function step(
  cur: { state: MatchState; history: PublicAiEvent[] },
  action: Parameters<typeof applyAction>[1],
): { state: MatchState; history: PublicAiEvent[] } {
  const res = applyAction(cur.state, action);
  return {
    state: res.state,
    history: [...cur.history, ...toPublicAiEvents(res.events)],
  };
}

function computeHighEnvidoMass(
  belief: ReturnType<typeof buildBeliefDistribution>,
  threshold: number,
): number {
  const table = getHandTable();
  let sum = 0;
  for (let i = 0; i < belief.count; i += 1) {
    if (table.envidoScore[belief.handIndices[i]!]! >= threshold) {
      sum += belief.weights[i]!;
    }
  }
  return sum;
}

describe('AI-08: Lectura combinatoria, bloqueadores, modelo situacional y latencia L6/L7', () => {
  it('C1 (Envido 25 + 3 de Copa): concentra posterior en 2_copa, conserva hipótesis con 3_copa suelta y descarta imposibles al 0%', () => {
    const table = getHandTable();
    // Seat 0 holds 6 Envido (`6_basto` single), Seat 1 holds 25 (`5_oro + 12_oro`) -> Seat 1 declares exact 25!
    let match = makeFixedMatch(['4_espada', '6_basto', '1_oro'], ['3_copa', '5_oro', '12_oro']);
    match = step(match, { type: 'CALL_ENVIDO', seatId: 0 });
    match = step(match, { type: 'ACCEPT_ENVIDO', seatId: 1 });
    // Trick 0: seat 0 plays 4_espada, seat 1 plays 3_copa
    match = step(match, { type: 'PLAY_CARD', seatId: 0, cardId: '4_espada' });
    match = step(match, { type: 'PLAY_CARD', seatId: 1, cardId: '3_copa' });

    const obs1 = toPlayerObservation(match.state, 0);
    const belief1 = buildBeliefDistribution(obs1, {
      oppSeatId: 1,
      currentHandEvents: match.history,
      estimatedOppBluffRate: 0.16,
      applySoftConstraints: true,
      deepInference: true,
    });

    const twoCopaIdx = cardIdToIndex('2_copa');
    const threeCopaIdx = cardIdToIndex('3_copa');
    const sevenCopaIdx = cardIdToIndex('7_copa');
    const fiveOroIdx = cardIdToIndex('5_oro');
    const twelveOroIdx = cardIdToIndex('12_oro');

    // Every hand in support must have exact Envido 25 and exclude seen/impossible cards
    for (let i = 0; i < belief1.count; i += 1) {
      const h = belief1.handIndices[i]!;
      expect(table.envidoScore[h]).toBe(25);
    }
    expect(belief1.getCardProbability(sevenCopaIdx)).toBe(0);
    expect(belief1.getCardProbability(cardIdToIndex('4_espada'))).toBe(0);

    // Hypothesis (a): 3_copa + 2_copa form the 25
    const pTwoCopa = belief1.getCardProbability(twoCopaIdx);
    expect(pTwoCopa).toBeGreaterThan(0.15);

    // Hypothesis (b): 3_copa is the loose 3rd card (e.g. {3_copa, 5_oro, 12_oro})
    let looseThirdMass = 0;
    let targetTupleWeight = 0;
    for (let i = 0; i < belief1.count; i += 1) {
      const h = belief1.handIndices[i]!;
      const c0 = table.c0[h]!;
      const c1 = table.c1[h]!;
      const c2 = table.c2[h]!;
      const hasTwoCopa = c0 === twoCopaIdx || c1 === twoCopaIdx || c2 === twoCopaIdx;
      if (!hasTwoCopa) {
        looseThirdMass += belief1.weights[i]!;
      }
      const cards = [c0, c1, c2];
      if (cards.includes(threeCopaIdx) && cards.includes(fiveOroIdx) && cards.includes(twelveOroIdx)) {
        targetTupleWeight = belief1.weights[i]!;
      }
    }
    expect(looseThirdMass).toBeGreaterThan(0.25);
    expect(targetTupleWeight).toBeGreaterThan(0);

    // Trick 1: rival won Trick 0 (3_copa > 4_espada) and leads 5_oro -> posterior collapses cleanly to ONLY {2_copa, 10_oro, 11_oro, 12_oro}
    match = step(match, { type: 'PLAY_CARD', seatId: 1, cardId: '5_oro' });
    const obs2 = toPlayerObservation(match.state, 0);
    const belief2 = buildBeliefDistribution(obs2, {
      oppSeatId: 1,
      currentHandEvents: match.history,
      estimatedOppBluffRate: 0.16,
      applySoftConstraints: true,
      deepInference: true,
    });

    expect(belief2.count).toBe(4);
    expect(belief2.getCardProbability(cardIdToIndex('6_oro'))).toBe(0);
    const pFourCandidates =
      belief2.getCardProbability(twoCopaIdx) +
      belief2.getCardProbability(cardIdToIndex('10_oro')) +
      belief2.getCardProbability(cardIdToIndex('11_oro')) +
      belief2.getCardProbability(cardIdToIndex('12_oro'));
    expect(pFourCandidates).toBeGreaterThan(0.999);
  });

  it('C2 (Envido 25 + 5 de Oro): multiplica probabilidad de figuras de Oro y guía presión táctica en L6/L7', () => {
    // Baseline: 5_oro played on Trick 0 without Envido declared (Seat 0 holds Envido 6 so Seat 1's 25 is declared strictly)
    let noEnvMatch = makeFixedMatch(['1_espada', '2_basto', '6_copa'], ['5_oro', '10_oro', '4_copa']);
    noEnvMatch = step(noEnvMatch, { type: 'PLAY_CARD', seatId: 0, cardId: '6_copa' });
    noEnvMatch = step(noEnvMatch, { type: 'PLAY_CARD', seatId: 1, cardId: '5_oro' });
    const baseBelief = buildBeliefDistribution(toPlayerObservation(noEnvMatch.state, 0), {
      oppSeatId: 1,
      currentHandEvents: noEnvMatch.history,
      estimatedOppBluffRate: 0.16,
      applySoftConstraints: true,
      deepInference: true,
    });
    const baseOroFigs =
      baseBelief.getCardProbability(cardIdToIndex('10_oro')) +
      baseBelief.getCardProbability(cardIdToIndex('11_oro')) +
      baseBelief.getCardProbability(cardIdToIndex('12_oro'));

    // With Envido 25 declared and 5_oro played (Seat 0 had 6, Seat 1 declared 25)
    let envMatch = makeFixedMatch(['1_espada', '2_basto', '6_copa'], ['5_oro', '10_oro', '6_basto']);
    envMatch = step(envMatch, { type: 'CALL_ENVIDO', seatId: 0 });
    envMatch = step(envMatch, { type: 'ACCEPT_ENVIDO', seatId: 1 });
    envMatch = step(envMatch, { type: 'PLAY_CARD', seatId: 0, cardId: '6_copa' });
    envMatch = step(envMatch, { type: 'PLAY_CARD', seatId: 1, cardId: '5_oro' });
    // After Trick 0 (6_copa won), Trick 1: Seat 0 plays 2_basto, Seat 1 plays 6_basto? Better: Seat 0 leads 6_copa -> Seat 1 played 5_oro (lost),
    // Wait: let Seat 0 play 4_espada (rank 4, str 1) so Seat 1's 5_oro wins Trick 0 and leads 6_basto in Trick 1!
    let pressMatch = makeFixedMatch(['1_espada', '2_basto', '4_espada'], ['5_oro', '10_oro', '6_basto']);
    // Note: 1_espada + 4_espada = 25 (Mano wins ties!), so give Seat 0 '4_copa' instead of '4_espada'!
    pressMatch = makeFixedMatch(['1_espada', '2_basto', '4_copa'], ['5_oro', '10_oro', '6_basto']);
    pressMatch = step(pressMatch, { type: 'CALL_ENVIDO', seatId: 0 });
    pressMatch = step(pressMatch, { type: 'ACCEPT_ENVIDO', seatId: 1 });
    pressMatch = step(pressMatch, { type: 'PLAY_CARD', seatId: 0, cardId: '4_copa' });
    pressMatch = step(pressMatch, { type: 'PLAY_CARD', seatId: 1, cardId: '5_oro' });

    const obsAfter5Oro = toPlayerObservation(pressMatch.state, 0);
    const cond5Oro = buildBeliefDistribution(obsAfter5Oro, {
      oppSeatId: 1,
      currentHandEvents: pressMatch.history,
      estimatedOppBluffRate: 0.16,
      applySoftConstraints: true,
      deepInference: true,
    });
    const figsAfter5Oro =
      cond5Oro.getCardProbability(cardIdToIndex('10_oro')) +
      cond5Oro.getCardProbability(cardIdToIndex('11_oro')) +
      cond5Oro.getCardProbability(cardIdToIndex('12_oro'));
    expect(figsAfter5Oro).toBeGreaterThan(0.35);
    expect(figsAfter5Oro).toBeGreaterThan(baseOroFigs * 3);

    // Trick 1: Rival (Seat 1) leads 6_basto -> cannot form 25 with 6_basto, so last card must be oro figure (~100%)
    pressMatch = step(pressMatch, { type: 'PLAY_CARD', seatId: 1, cardId: '6_basto' });
    const obsT1 = toPlayerObservation(pressMatch.state, 0);
    const condBelief = buildBeliefDistribution(obsT1, {
      oppSeatId: 1,
      currentHandEvents: pressMatch.history,
      estimatedOppBluffRate: 0.16,
      applySoftConstraints: true,
      deepInference: true,
    });
    const condOroFigs =
      condBelief.getCardProbability(cardIdToIndex('10_oro')) +
      condBelief.getCardProbability(cardIdToIndex('11_oro')) +
      condBelief.getCardProbability(cardIdToIndex('12_oro'));

    expect(condOroFigs).toBeGreaterThan(0.99);

    for (const diff of ['gran_maestro', 'leyenda'] as const) {
      const agent = createAiAgent({ difficulty: diff, personality: 'equilibrado' });
      const act = agent.decide(obsT1, {
        seed: 8002,
        matchHistoryEvents: pressMatch.history,
        deadlineMs: Number.POSITIVE_INFINITY,
      });
      // Dominating rival's 10_oro/11_oro/12_oro with [1_espada, 2_basto]: presses Truco or plays 2_basto economically
      expect(
        act.type === 'CALL_TRUCO' || (act.type === 'PLAY_CARD' && act.cardId === '2_basto'),
      ).toBe(true);
    }
    void envMatch;
  });

  it('C3 (Inferencia negativa): pasar Envido atenúa manos >= 28 sin llevarlas a 0% y no altera L5', () => {
    let base = makeFixedMatch(['4_espada', '10_copa', '7_basto'], ['5_copa', '11_oro', '6_basto']);
    base = step(base, { type: 'PLAY_CARD', seatId: 0, cardId: '4_espada' });

    // Prior on Trick 0 before seeing whether opp acts vs after opp (Mano=0) bypassed Envido
    const obsManoPassed = toPlayerObservation(base.state, 1);
    const legacyBeliefMano = buildBeliefDistribution(obsManoPassed, {
      oppSeatId: 0,
      currentHandEvents: base.history,
      estimatedOppBluffRate: 0.16,
      estimatedOppEnvidoCallRate: 0.4,
      applySoftConstraints: true,
      deepInference: false,
    });
    const deepBeliefMano = buildBeliefDistribution(obsManoPassed, {
      oppSeatId: 0,
      currentHandEvents: base.history,
      estimatedOppBluffRate: 0.16,
      estimatedOppEnvidoCallRate: 0.4,
      applySoftConstraints: true,
      deepInference: true,
    });

    const legHighMano = computeHighEnvidoMass(legacyBeliefMano, 28);
    const deepHighMano = computeHighEnvidoMass(deepBeliefMano, 28);
    expect(deepBeliefMano.oppPassedEnvido).toBe('MANO');
    expect(deepHighMano).toBeLessThan(legHighMano * 0.85);
    expect(deepHighMano).toBeGreaterThan(0.01); // Never 0% (slow-play safe)

    // Pie (seat 1) also plays Trick 0 without calling Envido -> stronger attenuation for Pie closing Envido
    const afterPie = step(base, { type: 'PLAY_CARD', seatId: 1, cardId: '5_copa' });
    const obsPiePassed = toPlayerObservation(afterPie.state, 0);
    const legacyBeliefPie = buildBeliefDistribution(obsPiePassed, {
      oppSeatId: 1,
      currentHandEvents: afterPie.history,
      estimatedOppBluffRate: 0.16,
      estimatedOppEnvidoCallRate: 0.4,
      applySoftConstraints: true,
      deepInference: false,
    });
    const deepBeliefPie = buildBeliefDistribution(obsPiePassed, {
      oppSeatId: 1,
      currentHandEvents: afterPie.history,
      estimatedOppBluffRate: 0.16,
      estimatedOppEnvidoCallRate: 0.4,
      applySoftConstraints: true,
      deepInference: true,
    });

    const legHighPie = computeHighEnvidoMass(legacyBeliefPie, 28);
    const deepHighPie = computeHighEnvidoMass(deepBeliefPie, 28);
    expect(deepBeliefPie.oppPassedEnvido).toBe('PIE');
    expect(deepHighPie).toBeLessThan(legHighPie * 0.65);
    expect(deepHighPie).toBeGreaterThan(0.008);
  });

  it('C4 (Teoría de bloqueadores): card removal detecta bravas bloqueadas e influye en decisiones de Leyenda', () => {
    const heavyBlockers = makeFixedMatch(['1_espada', '7_espada', '3_basto'], ['12_copa', '11_oro', '6_basto']);
    const lightBlockers = makeFixedMatch(['4_copa', '5_basto', '6_oro'], ['12_copa', '11_oro', '6_basto']);

    const heavyCtx = computeBlockerContext(toPlayerObservation(heavyBlockers.state, 0));
    const lightCtx = computeBlockerContext(toPlayerObservation(lightBlockers.state, 0));

    expect(heavyCtx.myTopBravaBlockers).toBe(2);
    expect(heavyCtx.myThreeBlockers).toBe(1);
    expect(heavyCtx.unseenTopBravas).toBe(2);
    expect(heavyCtx.blockerPressureScore).toBeGreaterThan(lightCtx.blockerPressureScore + 0.5);

    // Compare defense/pressure in Trick 2 with dead vs live bravas:
    // Seat 0 holds [4_basto] in Trick 2 after losing Trick 1 and winning Trick 2 -> responds to rival Truco
    // Case A: top bravas (1_espada, 1_basto, 7_espada) already seen/dead vs Case B: weak cards seen
    const makeTrick2FacingTruco = (
      held: CardId,
      seen0: CardId,
      oppSeen0: CardId,
      seen1: CardId,
      oppSeen1: CardId,
    ) => {
      const m = makeFixedMatch([seen0, seen1, held], [oppSeen0, oppSeen1, '11_copa']);
      const st: MatchState = {
        ...m.state,
        handNumber: 2,
        trickIndex: 2,
        phase: 'AWAITING_TRUCO_RESPONSE',
        activeSeatId: 0,
        playTurnSeatId: 1,
        envido: { ...m.state.envido, status: 'CLOSED' },
        truco: {
          level: 0,
          pendingLevel: 1,
          quieroOwner: null,
          pendingCallerSeatId: 1,
          pendingResponderSeatId: 0,
          suspendedByEnvidoOrFlor: false,
        },
        tricks: [
          { plays: [{ seatId: 0, card: card(seen0) }, { seatId: 1, card: card(oppSeen0) }], winnerTeam: 0, winnerSeatId: 0 },
          { plays: [{ seatId: 0, card: card(seen1) }, { seatId: 1, card: card(oppSeen1) }], winnerTeam: 1, winnerSeatId: 1 },
          { plays: [], winnerTeam: null, winnerSeatId: null },
        ],
        seats: [
          { ...m.state.seats[0]!, hand: [card(held)], cardsPlayed: [card(seen0), card(seen1)] },
          { ...m.state.seats[1]!, hand: [card('11_copa')], cardsPlayed: [card(oppSeen0), card(oppSeen1)] },
        ],
      };
      const hist: PublicAiEvent[] = [
        { type: 'MATCH_STARTED', manoSeatId: 0, targetScore: 30, withFlor: false },
        { type: 'HAND_STARTED', handNumber: 2, manoSeatId: 0 },
        { type: 'CARD_PLAYED', seatId: 0, card: card(seen0), trickIndex: 0 },
        { type: 'CARD_PLAYED', seatId: 1, card: card(oppSeen0), trickIndex: 0 },
        { type: 'TRICK_RESOLVED', trickIndex: 0, winnerTeam: 0, winnerSeatId: 0 },
        { type: 'CARD_PLAYED', seatId: 0, card: card(seen1), trickIndex: 1 },
        { type: 'CARD_PLAYED', seatId: 1, card: card(oppSeen1), trickIndex: 1 },
        { type: 'TRICK_RESOLVED', trickIndex: 1, winnerTeam: 1, winnerSeatId: 1 },
        { type: 'TRUCO_CALLED', seatId: 1, level: 1 },
      ];
      return { obs: toPlayerObservation(st, 0), hist };
    };

    // Dead bravas: 1_espada, 1_basto, 7_espada, 7_oro already spent on Tricks 1-2 -> 3_espada becomes effective nuts (1.0)
    const deadBravasSpot = makeTrick2FacingTruco('3_espada', '1_espada', '1_basto', '7_oro', '7_espada');
    const liveBravasSpot = makeTrick2FacingTruco('6_espada', '10_basto', '4_copa', '4_basto', '5_oro');

    const ctxDead = computeBlockerContext(deadBravasSpot.obs);
    const ctxLive = computeBlockerContext(liveBravasSpot.obs);
    expect(ctxDead.deadTopBravas).toBe(4);
    expect(ctxDead.unseenTopBravas).toBe(0);
    expect(ctxLive.unseenTopBravas).toBe(4);

    // Effective strength lookup marks 3_espada as absolute nuts (1.0) once 4 bravas are dead
    const effDead = buildEffectiveStrengthLookup(ctxDead.mySeenLo, ctxDead.mySeenHi);
    const effLive = buildEffectiveStrengthLookup(ctxLive.mySeenLo, ctxLive.mySeenHi);
    expect(effDead[10]).toBe(1.0);
    expect(effLive[10]).toBeLessThan(0.95);

    const leyenda = createAiAgent({ difficulty: 'leyenda', personality: 'equilibrado' });
    const actDead = leyenda.decide(deadBravasSpot.obs, {
      seed: 8004,
      matchHistoryEvents: deadBravasSpot.hist,
      deadlineMs: Number.POSITIVE_INFINITY,
    });
    const actLive = leyenda.decide(liveBravasSpot.obs, {
      seed: 8004,
      matchHistoryEvents: liveBravasSpot.hist,
      deadlineMs: Number.POSITIVE_INFINITY,
    });
    expect(actLive).toEqual({ type: 'REJECT_TRUCO', seatId: 0 });
    expect(actDead).toEqual({ type: 'CALL_RETRUCO', seatId: 0 });
  });

  it('C5 (Modelo situacional y Zero-Cheating): separa faroles Baza 1 vs Baza 3, folds Retruco y cumple AI-01 en L6/L7', () => {
    const buildBluffByTrick = (trickIdx: 0 | 2, count: number): PublicAiEvent[] => {
      const evs: PublicAiEvent[] = [
        { type: 'MATCH_STARTED', manoSeatId: 0, targetScore: 30, withFlor: false },
      ];
      for (let h = 1; h <= count; h += 1) {
        evs.push({ type: 'HAND_STARTED', handNumber: h, manoSeatId: 0 });
        if (trickIdx === 0) {
          evs.push(
            { type: 'TRUCO_CALLED', seatId: 1, level: 1 },
            { type: 'TRUCO_ACCEPTED', seatId: 0, level: 1, quieroOwner: 0 },
            { type: 'CARD_PLAYED', seatId: 0, card: card('12_oro'), trickIndex: 0 },
            { type: 'CARD_PLAYED', seatId: 1, card: card('4_copa'), trickIndex: 0 },
            { type: 'TRICK_RESOLVED', trickIndex: 0, winnerTeam: 0, winnerSeatId: 0 },
            { type: 'CARD_PLAYED', seatId: 0, card: card('11_espada'), trickIndex: 1 },
            { type: 'CARD_PLAYED', seatId: 1, card: card('5_basto'), trickIndex: 1 },
            { type: 'TRICK_RESOLVED', trickIndex: 1, winnerTeam: 0, winnerSeatId: 0 },
          );
        } else {
          evs.push(
            { type: 'CARD_PLAYED', seatId: 0, card: card('12_oro'), trickIndex: 0 },
            { type: 'CARD_PLAYED', seatId: 1, card: card('4_copa'), trickIndex: 0 },
            { type: 'TRICK_RESOLVED', trickIndex: 0, winnerTeam: 0, winnerSeatId: 0 },
            { type: 'CARD_PLAYED', seatId: 0, card: card('5_oro'), trickIndex: 1 },
            { type: 'CARD_PLAYED', seatId: 1, card: card('6_copa'), trickIndex: 1 },
            { type: 'TRICK_RESOLVED', trickIndex: 1, winnerTeam: 1, winnerSeatId: 1 },
            { type: 'TRUCO_CALLED', seatId: 1, level: 1 },
            { type: 'TRUCO_ACCEPTED', seatId: 0, level: 1, quieroOwner: 0 },
            { type: 'CARD_PLAYED', seatId: 1, card: card('4_oro'), trickIndex: 2 },
            { type: 'CARD_PLAYED', seatId: 0, card: card('11_espada'), trickIndex: 2 },
            { type: 'TRICK_RESOLVED', trickIndex: 2, winnerTeam: 0, winnerSeatId: 0 },
          );
        }
        evs.push(
          { type: 'POINTS_AWARDED', teamId: 0, points: 2, reason: 'TRUCO', newScore: h * 2 },
          { type: 'HAND_ENDED', handNumber: h, winnerTeam: 0, points: 2 },
        );
      }
      return evs;
    };

    const earlyModel = buildOpponentModel(buildBluffByTrick(0, 5), 0, 0, 1.0);
    const lateModel = buildOpponentModel(buildBluffByTrick(2, 5), 0, 0, 1.0);
    const singleHandModel = buildOpponentModel(buildBluffByTrick(0, 1), 0, 0, 1.0);

    expect(earlyModel.earlyTrucoBluffRate).toBeGreaterThan(lateModel.earlyTrucoBluffRate + 0.15);
    expect(lateModel.lateTrucoBluffRate).toBeGreaterThan(earlyModel.lateTrucoBluffRate + 0.15);
    // Gradual adaptation: 1 isolated bluff hand must not spike to extreme
    expect(singleHandModel.earlyTrucoBluffRate).toBeLessThan(0.4);

    // Escalation vs simple Truco fold rate
    const escFolderEvents: PublicAiEvent[] = [
      { type: 'MATCH_STARTED', manoSeatId: 0, targetScore: 30, withFlor: false },
    ];
    for (let h = 1; h <= 5; h += 1) {
      escFolderEvents.push(
        { type: 'HAND_STARTED', handNumber: h, manoSeatId: 0 },
        { type: 'TRUCO_CALLED', seatId: 0, level: 1 },
        { type: 'TRUCO_ACCEPTED', seatId: 1, level: 1, quieroOwner: 1 },
        { type: 'TRUCO_CALLED', seatId: 0, level: 2 },
        { type: 'TRUCO_REJECTED', seatId: 1, points: 2, winnerTeam: 0 },
        { type: 'POINTS_AWARDED', teamId: 0, points: 2, reason: 'TRUCO', newScore: h * 2 },
        { type: 'HAND_ENDED', handNumber: h, winnerTeam: 0, points: 2 },
      );
    }
    const escModel = buildOpponentModel(escFolderEvents, 0, 0, 1.0);
    expect(escModel.escalatedTrucoFoldRate).toBeGreaterThan(escModel.simpleTrucoFoldRate + 0.15);

    // Zero-Cheating twin invariance check for L6 & L7 across 40 diverse game states
    const highCards = ['1_espada', '1_basto', '7_espada', '7_oro', '3_espada', '3_oro'] as const;
    const lowCards = ['4_copa', '4_oro', '5_copa', '5_basto', '6_copa', '6_oro'] as const;
    const samples: { obsA: PlayerObservation; obsB: PlayerObservation; history: PublicAiEvent[]; seed: number }[] = [];

    for (let m = 1; m <= 40; m += 1) {
      const init = createMatch({ withFlor: m % 3 === 0, targetScore: 30 }, m * 313 + 7);
      let state = init.state;
      let hist: PublicAiEvent[] = [...toPublicAiEvents(init.events)];
      let steps = 0;
      while (state.phase === 'PLAYING' && steps < m % 4) {
        const legActs = getLegalActions(state);
        const leg =
          legActs.find((a) => a.type === 'DECLARE_FLOR') ??
          legActs.find((a) => a.type === 'PLAY_CARD') ??
          legActs[0]!;
        const res = applyAction(state, leg);
        state = res.state;
        hist = [...hist, ...toPublicAiEvents(res.events)];
        steps += 1;
      }
      if (state.phase === 'HAND_OVER' || state.phase === 'MATCH_OVER' || state.activeSeatId === null) {
        continue;
      }
      const viewer = state.activeSeatId;
      const opp = viewer === 0 ? 1 : 0;
      const excluded = new Set<string>([
        ...state.seats[viewer]!.initialHand.map((c) => c.id),
        ...state.seats[opp]!.cardsPlayed.map((c) => c.id),
      ]);
      const remCount = state.seats[opp]!.hand.length;
      const pickCards = (pool: readonly CardId[]): Card[] => {
        const picked: Card[] = [];
        for (const id of pool) {
          if (picked.length >= remCount) break;
          if (!excluded.has(id)) picked.push(card(id));
        }
        for (const c of ALL_CARDS) {
          if (picked.length >= remCount) break;
          if (!excluded.has(c.id) && !picked.some((p) => p.id === c.id)) picked.push(c);
        }
        return picked;
      };
      const highRem = pickCards(highCards);
      const lowRem = pickCards(lowCards);
      const makeTwin = (rem: Card[], rngState: number): MatchState => ({
        ...state,
        rngState,
        seats: state.seats.map((s) =>
          s.seatId === opp
            ? { ...s, hand: rem, initialHand: [...s.cardsPlayed, ...rem] as [Card, Card, Card] }
            : s,
        ),
      });
      const obsA = toPlayerObservation(makeTwin(highRem, 0x12345678), viewer);
      const obsB = toPlayerObservation(makeTwin(lowRem, 0x87654321), viewer);
      expect(obsA).toEqual(obsB);
      if (obsA.legalActions.length > 1) {
        samples.push({ obsA, obsB, history: hist, seed: m * 97 });
      }
    }

    expect(samples.length).toBeGreaterThanOrEqual(25);
    for (const difficulty of ['gran_maestro', 'leyenda'] as const) {
      const agent = createAiAgent({ difficulty, personality: 'equilibrado' });
      for (const s of samples) {
        const a1 = agent.decide(s.obsA, {
          seed: s.seed,
          matchHistoryEvents: s.history,
          deadlineMs: Number.POSITIVE_INFINITY,
        });
        const a2 = agent.decide(s.obsB, {
          seed: s.seed,
          matchHistoryEvents: s.history,
          deadlineMs: Number.POSITIVE_INFINITY,
        });
        expect(a1).toEqual(a2);
      }
    }
  }, 60000);

  it('C6 (Presupuesto de latencia): L6 p95 <= 240 ms y L7 p95 <= 350 ms en decisiones reales', () => {
    getHandTable();
    const gm = createAiAgent({ difficulty: 'gran_maestro', personality: 'equilibrado' });
    const legend = createAiAgent({ difficulty: 'leyenda', personality: 'equilibrado' });
    const fastRef = createAiAgent({ difficulty: 'experto', personality: 'equilibrado' });

    const samples: { obs: PlayerObservation; history: PublicAiEvent[]; seed: number }[] = [];
    let matchSeed = 500;
    while (samples.length < 120 && matchSeed < 700) {
      matchSeed += 1;
      const init = createMatch({ targetScore: 30, withFlor: matchSeed % 4 === 0 }, matchSeed);
      let state = init.state;
      const history: PublicAiEvent[] = [...toPublicAiEvents(init.events)];
      let steps = 0;
      while (state.phase !== 'MATCH_OVER' && samples.length < 120 && steps < 200) {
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
        if (obs.legalActions.length > 1 && steps % 3 === 0) {
          samples.push({ obs, history: history.slice(), seed: turnSeed });
        }
        const act = fastRef.decide(obs, { seed: turnSeed, matchHistoryEvents: history });
        const res = applyAction(state, act);
        state = res.state;
        history.push(...toPublicAiEvents(res.events));
      }
    }

    expect(samples.length).toBe(120);

    const timeLevel = (agent: ReturnType<typeof createAiAgent>): number => {
      const timings: number[] = [];
      for (const s of samples) {
        const t0 = performance.now();
        agent.decide(s.obs, { seed: s.seed, matchHistoryEvents: s.history });
        timings.push(performance.now() - t0);
      }
      timings.sort((a, b) => a - b);
      return timings[Math.floor(timings.length * 0.95)]!;
    };

    const gmP95 = timeLevel(gm);
    const legendP95 = timeLevel(legend);

    expect(gmP95).toBeLessThanOrEqual(240);
    expect(legendP95).toBeLessThanOrEqual(350);
  }, 120000);
});
