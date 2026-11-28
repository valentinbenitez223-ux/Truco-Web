import { describe, expect, it } from 'vitest';
import {
  ALL_CARDS,
  applyAction,
  Card,
  CardId,
  createMatch,
  MatchState,
  TeamId,
  toPlayerObservation,
} from '../../src/engine/index.js';
import {
  buildBeliefDistribution,
  buildOpponentModel,
  cardIdToIndex,
  createAiAgent,
  PublicAiEvent,
  toPublicAiEvents,
} from '../../src/ai/index.js';

function card(id: CardId): Card {
  const found = ALL_CARDS.find((c) => c.id === id);
  if (!found) throw new Error(`Unknown cardId: ${id}`);
  return found;
}

function makeFixedHandMatch(
  seat0Cards: readonly [CardId, CardId, CardId],
  seat1Cards: readonly [CardId, CardId, CardId],
  scores: readonly [number, number] = [0, 0],
): { state: MatchState; history: PublicAiEvent[] } {
  const init = createMatch({ targetScore: 30, withFlor: false, playerCount: 2 }, 101);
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

function buildBlufferTrucoHistory(mySeatId: 0 | 1 = 0): PublicAiEvent[] {
  const oppSeatId = mySeatId === 0 ? 1 : 0;
  const events: PublicAiEvent[] = [
    { type: 'MATCH_STARTED', manoSeatId: 0, targetScore: 30, withFlor: false },
  ];

  for (let h = 1; h <= 4; h += 1) {
    events.push(
      { type: 'HAND_STARTED', handNumber: h, manoSeatId: (h % 2) as 0 | 1 },
      { type: 'TRUCO_CALLED', seatId: oppSeatId, level: 1 },
      { type: 'TRUCO_ACCEPTED', seatId: mySeatId, level: 1, quieroOwner: mySeatId as TeamId },
      { type: 'CARD_PLAYED', seatId: oppSeatId, card: card('4_copa'), trickIndex: 0 },
      { type: 'CARD_PLAYED', seatId: mySeatId, card: card('12_oro'), trickIndex: 0 },
      { type: 'TRICK_RESOLVED', trickIndex: 0, winnerTeam: mySeatId, winnerSeatId: mySeatId },
      { type: 'CARD_PLAYED', seatId: oppSeatId, card: card('5_basto'), trickIndex: 1 },
      { type: 'CARD_PLAYED', seatId: mySeatId, card: card('11_espada'), trickIndex: 1 },
      { type: 'TRICK_RESOLVED', trickIndex: 1, winnerTeam: mySeatId, winnerSeatId: mySeatId },
      { type: 'POINTS_AWARDED', teamId: mySeatId, points: 2, reason: 'TRUCO', newScore: h * 2 },
      { type: 'HAND_ENDED', handNumber: h, winnerTeam: mySeatId, points: 2 },
    );
  }
  return events;
}

function buildNitFolderHistory(mySeatId: 0 | 1 = 0): PublicAiEvent[] {
  const oppSeatId = mySeatId === 0 ? 1 : 0;
  const events: PublicAiEvent[] = [
    { type: 'MATCH_STARTED', manoSeatId: 0, targetScore: 30, withFlor: false },
  ];

  for (let h = 1; h <= 4; h += 1) {
    events.push(
      { type: 'HAND_STARTED', handNumber: h, manoSeatId: (h % 2) as 0 | 1 },
      { type: 'ENVIDO_CALLED', seatId: mySeatId, call: 'ENVIDO', chain: ['ENVIDO'] },
      { type: 'ENVIDO_REJECTED', seatId: oppSeatId, points: 1, winnerTeam: mySeatId },
      { type: 'TRUCO_CALLED', seatId: mySeatId, level: 1 },
      { type: 'TRUCO_REJECTED', seatId: oppSeatId, points: 1, winnerTeam: mySeatId },
      { type: 'POINTS_AWARDED', teamId: mySeatId, points: 2, reason: 'TRUCO', newScore: h * 2 },
      { type: 'HAND_ENDED', handNumber: h, winnerTeam: mySeatId, points: 2 },
    );
  }
  return events;
}

describe('AI-06: Examen de IQ Táctico de Truco Argentino (T1–T8)', () => {
  const levelsToCheck = ['normal', 'dificil', 'experto'] as const;

  it('T1 (Parda táctica en 1.ª): Pie [1E, 12O, 4B] frente a 12C emparda con 12O para definir con 1E en 2.ª', () => {
    let match = makeFixedHandMatch(['12_copa', '6_oro', '4_copa'], ['1_espada', '12_oro', '4_basto']);
    match = step(match, { type: 'CALL_TRUCO', seatId: 0 });
    match = step(match, { type: 'ACCEPT_TRUCO', seatId: 1 });
    // Now AI (seat 1) holds quieroOwner=1 (can raise Retruco — wait: we want card choice only, so rival calls Retruco or Truco owned by team 0):
    // Let's have seat 1 call Truco and seat 0 accept, then seat 0 plays 12_copa!
    let cardMatch = makeFixedHandMatch(['12_copa', '6_oro', '4_copa'], ['1_espada', '12_oro', '4_basto']);
    cardMatch = step(cardMatch, { type: 'PLAY_CARD', seatId: 0, cardId: '12_copa' });
    cardMatch = step(cardMatch, { type: 'CALL_TRUCO', seatId: 1 });
    cardMatch = step(cardMatch, { type: 'ACCEPT_TRUCO', seatId: 0 });
    // Now truco.level === 1, quieroOwner === 0 (team 0 owns Retruco), turn is seat 1 PLAY_CARD!

    const obs = toPlayerObservation(cardMatch.state, 1);
    for (const difficulty of levelsToCheck) {
      const agent = createAiAgent({ difficulty, personality: 'equilibrado' });
      const act = agent.decide(obs, {
        seed: 7001,
        matchHistoryEvents: cardMatch.history,
        deadlineMs: Number.POSITIVE_INFINITY,
      });
      expect(act).toEqual({ type: 'PLAY_CARD', seatId: 1, cardId: '12_oro' });
    }
    void match;
  });

  it('T2 (Cero sobre-matado): Pie [1E, 3O, 5C] frente a 4E elige 5C sin quemar 1E ni 3O', () => {
    let match = makeFixedHandMatch(['4_espada', '7_copa', '6_copa'], ['1_espada', '3_oro', '5_copa']);
    match = step(match, { type: 'PLAY_CARD', seatId: 0, cardId: '4_espada' });
    match = step(match, { type: 'CALL_TRUCO', seatId: 1 });
    match = step(match, { type: 'ACCEPT_TRUCO', seatId: 0 });

    const obs = toPlayerObservation(match.state, 1);
    for (const difficulty of levelsToCheck) {
      const agent = createAiAgent({ difficulty, personality: 'equilibrado' });
      const act = agent.decide(obs, {
        seed: 7002,
        matchHistoryEvents: match.history,
        deadlineMs: Number.POSITIVE_INFINITY,
      });
      expect(act).toEqual({ type: 'PLAY_CARD', seatId: 1, cardId: '5_copa' });
    }
  });

  it('T3 (Lectura Envido 33 → carta muerta): tras 33 y 7E jugado, P(6E) > 90% y experto la explota', () => {
    // Rival (seat 1) tiene [7E, 6E, 4C] -> Envido = 33. IA (seat 0) tiene [1O, 2C, 5B] -> Envido = 5.
    let match = makeFixedHandMatch(['1_oro', '2_copa', '5_basto'], ['7_espada', '6_espada', '4_copa']);
    match = step(match, { type: 'CALL_ENVIDO', seatId: 0 });
    match = step(match, { type: 'ACCEPT_ENVIDO', seatId: 1 });
    // Trick 0: AI plays 5_basto, rival wins with 7_espada
    match = step(match, { type: 'PLAY_CARD', seatId: 0, cardId: '5_basto' });
    match = step(match, { type: 'PLAY_CARD', seatId: 1, cardId: '7_espada' });
    // Trick 1: rival leads 4_copa, AI (with [1O, 2C]) checks BeliefTracker
    match = step(match, { type: 'PLAY_CARD', seatId: 1, cardId: '4_copa' });

    const obs = toPlayerObservation(match.state, 0);
    const belief = buildBeliefDistribution(obs, {
      oppSeatId: 1,
      currentHandEvents: match.history,
      estimatedOppBluffRate: 0.16,
      applySoftConstraints: true,
    });

    const pSixEspada = belief.getCardProbability(cardIdToIndex('6_espada'));
    expect(pSixEspada).toBeGreaterThan(0.9);

    // Conociendo que al rival solo le queda 6E (fuerza 3), experto presiona con Truco o gana económicamente con 1_oro (str 8)
    const expert = createAiAgent({ difficulty: 'experto', personality: 'equilibrado' });
    const act = expert.decide(obs, {
      seed: 7003,
      matchHistoryEvents: match.history,
      deadlineMs: Number.POSITIVE_INFINITY,
    });
    expect(['CALL_TRUCO', 'PLAY_CARD']).toContain(act.type);
    if (act.type === 'PLAY_CARD') {
      expect(act.cardId).toBe('1_oro');
    }
  });

  it('T4 (Defensa de 2.ª tras ganar 1.ª): con [7E, 4C] frente a 1B descarta 4C y reserva 7E para 3.ª', () => {
    const base = makeFixedHandMatch(['7_espada', '4_copa', '1_oro'], ['1_basto', '10_oro', '5_basto']);
    // Estado válido donde seat 0 ganó 1.ª baza (1_oro vs 5_basto) y en 2.ª baza enfrenta 1_basto en mesa
    const s0Rem = [card('7_espada'), card('4_copa')];
    const s1Rem = [card('10_oro')];
    const state: MatchState = {
      ...base.state,
      trickIndex: 1,
      playTurnSeatId: 0,
      activeSeatId: 0,
      envido: { ...base.state.envido, status: 'CLOSED' },
      truco: {
        level: 1,
        pendingLevel: null,
        quieroOwner: 1,
        pendingCallerSeatId: null,
        pendingResponderSeatId: null,
        suspendedByEnvidoOrFlor: false,
      },
      tricks: [
        {
          plays: [
            { seatId: 0, card: card('1_oro') },
            { seatId: 1, card: card('5_basto') },
          ],
          winnerTeam: 0,
          winnerSeatId: 0,
        },
        {
          plays: [{ seatId: 1, card: card('1_basto') }],
          winnerTeam: null,
          winnerSeatId: null,
        },
        { plays: [], winnerTeam: null, winnerSeatId: null },
      ],
      seats: [
        {
          ...base.state.seats[0]!,
          hand: s0Rem,
          cardsPlayed: [card('1_oro')],
        },
        {
          ...base.state.seats[1]!,
          hand: s1Rem,
          cardsPlayed: [card('5_basto'), card('1_basto')],
        },
      ],
    };

    const history: PublicAiEvent[] = [
      ...base.history,
      { type: 'CARD_PLAYED', seatId: 0, card: card('1_oro'), trickIndex: 0 },
      { type: 'CARD_PLAYED', seatId: 1, card: card('5_basto'), trickIndex: 0 },
      { type: 'TRICK_RESOLVED', trickIndex: 0, winnerTeam: 0, winnerSeatId: 0 },
      { type: 'CARD_PLAYED', seatId: 1, card: card('1_basto'), trickIndex: 1 },
    ];

    const obs = toPlayerObservation(state, 0);
    for (const difficulty of levelsToCheck) {
      const agent = createAiAgent({ difficulty, personality: 'equilibrado' });
      const act = agent.decide(obs, {
        seed: 7004,
        matchHistoryEvents: history,
        deadlineMs: Number.POSITIVE_INFINITY,
      });
      expect(act).toEqual({ type: 'PLAY_CARD', seatId: 0, cardId: '4_copa' });
    }
  });

  it('T5 (Falta Envido ganando 28–12 a 30): Mano con 29 cierra con Falta (vale 2) y nunca se achica', () => {
    // (a) Mano con 29 en 28–12 elige CALL_FALTA_ENVIDO para cerrar con riesgo tope de 2 tantos
    const m1 = makeFixedHandMatch(['7_espada', '2_espada', '11_copa'], ['10_oro', '11_basto', '4_copa'], [28, 12]);
    const expert = createAiAgent({ difficulty: 'experto', personality: 'equilibrado' });
    const obs1 = toPlayerObservation(m1.state, 0);
    const openAct = expert.decide(obs1, {
      seed: 7005,
      matchHistoryEvents: m1.history,
      deadlineMs: Number.POSITIVE_INFINITY,
    });
    expect(openAct).toEqual({ type: 'CALL_FALTA_ENVIDO', seatId: 0 });

    // (b) Frente a FALTA_ENVIDO rival en 28–12 con 29, jamás rechaza (incluso con personalidad conservadora)
    let m2 = makeFixedHandMatch(['10_oro', '11_basto', '4_copa'], ['7_espada', '2_espada', '12_copa'], [12, 28]);
    m2 = step(m2, { type: 'CALL_FALTA_ENVIDO', seatId: 0 });
    const obs2 = toPlayerObservation(m2.state, 1);
    const conservative = createAiAgent({ difficulty: 'experto', personality: 'conservador' });
    const respAct = conservative.decide(obs2, {
      seed: 7006,
      matchHistoryEvents: m2.history,
      deadlineMs: Number.POSITIVE_INFINITY,
    });
    expect(respAct).toEqual({ type: 'ACCEPT_ENVIDO', seatId: 1 });
  });

  it('T6 (Utilidad asimétrica con rival en 29): presiona con Truco agresivamente sin regalar la mano pasivo', () => {
    let match = makeFixedHandMatch(
      ['10_oro', '5_basto', '1_oro'],
      ['1_espada', '4_copa', '6_basto'],
      [18, 29],
    );
    // Avanza a trick 1 tras perder 1.ª o dividir
    match = step(match, { type: 'PLAY_CARD', seatId: 0, cardId: '1_oro' });
    match = step(match, { type: 'PLAY_CARD', seatId: 1, cardId: '4_copa' });
    // Mano ganó 1.ª -> en 2.ª con [10_oro, 5_basto] y rival en 29, llamar Truco es freeroll puro
    const obs = toPlayerObservation(match.state, 0);
    const expert = createAiAgent({ difficulty: 'experto', personality: 'equilibrado' });
    const act = expert.decide(obs, {
      seed: 7007,
      matchHistoryEvents: match.history,
      deadlineMs: Number.POSITIVE_INFINITY,
    });
    expect(act).toEqual({ type: 'CALL_TRUCO', seatId: 0 });
  });

  it('T7 (Adaptación rápida anti-farolero): 4 manos de bluffs elevan observedBluffRate y cambian fold a hero-call', () => {
    const blufferHist = buildBlufferTrucoHistory(0);
    const modelBluffer = buildOpponentModel(blufferHist, 0, 0, 1.0);
    expect(modelBluffer.observedBluffRate).toBeGreaterThanOrEqual(0.45);
    expect(modelBluffer.observedTrucoBluffRate).toBeGreaterThanOrEqual(0.5);

    // Mano 5 en 3.ª baza: Rival ganó 1.ª (10_espada vs 4_oro, winOnTie=false), IA ganó 2.ª (11_basto vs 5_copa).
    // IA queda con carta chica-media [7_basto] (fuerza 4) y rival canta Truco en 3.ª.
    const base = makeFixedHandMatch(['4_oro', '11_basto', '7_basto'], ['10_espada', '5_copa', '6_basto']);
    const state: MatchState = {
      ...base.state,
      handNumber: 5,
      trickIndex: 2,
      playTurnSeatId: 1,
      activeSeatId: 0,
      phase: 'AWAITING_TRUCO_RESPONSE',
      envido: { ...base.state.envido, status: 'CLOSED' },
      truco: {
        level: 0,
        pendingLevel: 1,
        quieroOwner: null,
        pendingCallerSeatId: 1,
        pendingResponderSeatId: 0,
        suspendedByEnvidoOrFlor: false,
      },
      tricks: [
        {
          plays: [
            { seatId: 0, card: card('4_oro') },
            { seatId: 1, card: card('10_espada') },
          ],
          winnerTeam: 1,
          winnerSeatId: 1,
        },
        {
          plays: [
            { seatId: 1, card: card('5_copa') },
            { seatId: 0, card: card('11_basto') },
          ],
          winnerTeam: 0,
          winnerSeatId: 0,
        },
        { plays: [], winnerTeam: null, winnerSeatId: null },
      ],
      seats: [
        {
          ...base.state.seats[0]!,
          hand: [card('7_basto')],
          cardsPlayed: [card('4_oro'), card('11_basto')],
        },
        {
          ...base.state.seats[1]!,
          hand: [card('6_basto')],
          cardsPlayed: [card('10_espada'), card('5_copa')],
        },
      ],
    };

    const currentHandEvents: PublicAiEvent[] = [
      { type: 'HAND_STARTED', handNumber: 5, manoSeatId: 0 },
      { type: 'CARD_PLAYED', seatId: 0, card: card('4_oro'), trickIndex: 0 },
      { type: 'CARD_PLAYED', seatId: 1, card: card('10_espada'), trickIndex: 0 },
      { type: 'TRICK_RESOLVED', trickIndex: 0, winnerTeam: 1, winnerSeatId: 1 },
      { type: 'CARD_PLAYED', seatId: 1, card: card('5_copa'), trickIndex: 1 },
      { type: 'CARD_PLAYED', seatId: 0, card: card('11_basto'), trickIndex: 1 },
      { type: 'TRICK_RESOLVED', trickIndex: 1, winnerTeam: 0, winnerSeatId: 0 },
      { type: 'TRUCO_CALLED', seatId: 1, level: 1 },
    ];

    const obs = toPlayerObservation(state, 0);
    const expert = createAiAgent({ difficulty: 'experto', personality: 'equilibrado' });

    // Contra rival neutro rechaza o juega muy cerrado; contra farolero confirmado paga (ACCEPT_TRUCO)
    const neutralHistory: PublicAiEvent[] = [
      { type: 'MATCH_STARTED', manoSeatId: 0, targetScore: 30, withFlor: false },
      ...currentHandEvents,
    ];
    const vsNeutral = expert.decide(obs, {
      seed: 7008,
      matchHistoryEvents: neutralHistory,
      deadlineMs: Number.POSITIVE_INFINITY,
    });
    const vsBluffer = expert.decide(obs, {
      seed: 7008,
      matchHistoryEvents: [...blufferHist, ...currentHandEvents],
      deadlineMs: Number.POSITIVE_INFINITY,
    });

    expect(vsNeutral.type).toBe('REJECT_TRUCO');
    expect(vsBluffer.type).toBe('ACCEPT_TRUCO');
  });

  it('T8 (Castigo al rival ultra-conservador): 4 manos de folds elevan semi-bluff de Truco en 2.ª', () => {
    const nitHist = buildNitFolderHistory(0);
    const modelNit = buildOpponentModel(nitHist, 0, 0, 1.0);
    expect(modelNit.trucoFoldRate).toBeGreaterThanOrEqual(0.6);

    // Mano 5 en 2.ª baza tras ganar 1.ª, IA tiene cartas mediocres-medias [1_copa, 4_copa]
    const base = makeFixedHandMatch(['11_basto', '1_copa', '4_copa'], ['4_oro', '10_espada', '1_espada']);
    const state: MatchState = {
      ...base.state,
      handNumber: 5,
      trickIndex: 1,
      playTurnSeatId: 0,
      activeSeatId: 0,
      phase: 'PLAYING',
      envido: { ...base.state.envido, status: 'CLOSED' },
      tricks: [
        {
          plays: [
            { seatId: 0, card: card('11_basto') },
            { seatId: 1, card: card('4_oro') },
          ],
          winnerTeam: 0,
          winnerSeatId: 0,
        },
        { plays: [], winnerTeam: null, winnerSeatId: null },
        { plays: [], winnerTeam: null, winnerSeatId: null },
      ],
      seats: [
        {
          ...base.state.seats[0]!,
          hand: [card('1_copa'), card('4_copa')],
          cardsPlayed: [card('11_basto')],
        },
        {
          ...base.state.seats[1]!,
          hand: [card('10_espada'), card('1_espada')],
          cardsPlayed: [card('4_oro')],
        },
      ],
    };

    const currentHandEvents: PublicAiEvent[] = [
      { type: 'HAND_STARTED', handNumber: 5, manoSeatId: 0 },
      { type: 'CARD_PLAYED', seatId: 0, card: card('11_basto'), trickIndex: 0 },
      { type: 'CARD_PLAYED', seatId: 1, card: card('4_oro'), trickIndex: 0 },
      { type: 'TRICK_RESOLVED', trickIndex: 0, winnerTeam: 0, winnerSeatId: 0 },
    ];

    const obs = toPlayerObservation(state, 0);
    const expert = createAiAgent({ difficulty: 'experto', personality: 'equilibrado' });

    const neutralHistory: PublicAiEvent[] = [
      { type: 'MATCH_STARTED', manoSeatId: 0, targetScore: 30, withFlor: false },
      ...currentHandEvents,
    ];
    const vsNeutral = expert.decide(obs, {
      seed: 7009,
      matchHistoryEvents: neutralHistory,
      deadlineMs: Number.POSITIVE_INFINITY,
    });
    const vsNit = expert.decide(obs, {
      seed: 7009,
      matchHistoryEvents: [...nitHist, ...currentHandEvents],
      deadlineMs: Number.POSITIVE_INFINITY,
    });

    expect(vsNeutral.type).toBe('PLAY_CARD');
    expect(vsNit).toEqual({ type: 'CALL_TRUCO', seatId: 0 });
  });
});
