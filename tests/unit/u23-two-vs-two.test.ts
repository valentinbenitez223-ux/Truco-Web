import { describe, expect, it } from 'vitest';
import {
  Action,
  DomainEvent,
  IllegalActionError,
  MatchState,
  RulesConfig,
  applyAction,
  createMatch,
  getLegalActions,
  toPlayerObservation,
} from '../../src/engine/index.js';
import {
  DIFFICULTY_ORDER,
  PERSONALITY_ORDER,
  computePartnerInitialSignals,
  createAiAgent,
  decideTeamAction,
  getDifficultySpec,
  resolveEffectivePersonality,
} from '../../src/ai/index.js';
import { c, Hand3, runActions } from './helpers.js';

function setupControlled4pMatch(options: {
  config?: Partial<RulesConfig>;
  hands: readonly [Hand3, Hand3, Hand3, Hand3];
  scores?: readonly [number, number];
  manoSeatId?: 0 | 1 | 2 | 3;
  seed?: number;
}): MatchState {
  const { state } = createMatch({ playerCount: 4, ...options.config }, options.seed ?? 777);
  const manoSeatId = options.manoSeatId ?? 0;
  const scores = options.scores ?? [0, 0];

  return {
    ...state,
    manoSeatId,
    playTurnSeatId: manoSeatId,
    activeSeatId: manoSeatId,
    teams: [
      { id: 0, score: scores[0] },
      { id: 1, score: scores[1] },
    ],
    seats: state.seats.map((seat, idx) => {
      const cards = options.hands[idx as 0 | 1 | 2 | 3];
      return {
        ...seat,
        initialHand: cards,
        hand: cards.slice(),
      };
    }),
  };
}

describe('U-23: Modo 2 vs 2 (Motor ASART + IA Cooperativa de Parejas)', () => {
  it('asigna equipos alternados (0,2 vs 1,3), orden antihorario y rota manoSeatId en 4 asientos', () => {
    const { state } = createMatch({ playerCount: 4, withFlor: false, targetScore: 15 }, 101);
    expect(state.seats).toHaveLength(4);
    expect(state.seats.map((s) => s.teamId)).toEqual([0, 1, 0, 1]);
    expect(state.manoSeatId).toBe(0);
    expect(state.activeSeatId).toBe(0);

    // First 4 plays advance counterclockwise 0 -> 1 -> 2 -> 3
    let cur = state;
    const playedOrder: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      const seat = cur.activeSeatId!;
      playedOrder.push(seat);
      const card = cur.seats[seat]!.hand[0]!;
      cur = applyAction(cur, { type: 'PLAY_CARD', seatId: seat, cardId: card.id }).state;
    }
    expect(playedOrder).toEqual([0, 1, 2, 3]);

    // First GO_TO_MAZO folds only active seat; hand ends once teammate also folds
    const firstFoldSeat = cur.activeSeatId!;
    const foldingTeam = cur.seats[firstFoldSeat]!.teamId;
    cur = applyAction(cur, { type: 'GO_TO_MAZO', seatId: firstFoldSeat }).state;
    expect(cur.phase).toBe('PLAYING');
    expect(cur.seats[firstFoldSeat]?.hasFolded).toBe(true);

    while (cur.phase !== 'HAND_OVER' && cur.phase !== 'MATCH_OVER') {
      const s = cur.activeSeatId!;
      if (cur.seats[s]!.teamId === foldingTeam) {
        cur = applyAction(cur, { type: 'GO_TO_MAZO', seatId: s }).state;
      } else {
        const legal = getLegalActions(cur);
        const play = legal.find((a) => a.type === 'PLAY_CARD') ?? legal[0]!;
        cur = applyAction(cur, play).state;
      }
    }
    expect(cur.phase).toBe('HAND_OVER');

    const next = applyAction(cur, { type: 'START_NEXT_HAND' }).state;
    expect(next.manoSeatId).toBe(1);
    expect(next.activeSeatId).toBe(1);
  });

  it('aplica la regla ASART del Pie para cantar y responder Envido en 2 vs 2', () => {
    const state = setupControlled4pMatch({
      config: { withFlor: false },
      manoSeatId: 0, // Pies: seat 2 (Team 0) y seat 3 (Team 1)
      hands: [
        [c(4, 'espada'), c(5, 'copa'), c(6, 'basto')],
        [c(5, 'espada'), c(6, 'copa'), c(7, 'basto')],
        [c(7, 'oro'), c(6, 'oro'), c(4, 'copa')], // Pie Equipo 0: Envido 33
        [c(7, 'espada'), c(5, 'espada'), c(4, 'oro')], // Pie Equipo 1: Envido 32
      ],
    });

    // Seat 0 (Mano, non-Pie) and Seat 1 (non-Pie) CANNOT call Envido
    expect(getLegalActions(state).some((a) => a.type === 'CALL_ENVIDO')).toBe(false);
    expect(() => applyAction(state, { type: 'CALL_ENVIDO', seatId: 0 })).toThrow(IllegalActionError);

    let cur = applyAction(state, { type: 'PLAY_CARD', seatId: 0, cardId: c(4, 'espada').id }).state;
    expect(cur.activeSeatId).toBe(1);
    expect(getLegalActions(cur).some((a) => a.type === 'CALL_ENVIDO')).toBe(false);
    expect(() => applyAction(cur, { type: 'CALL_ENVIDO', seatId: 1 })).toThrow(IllegalActionError);

    // Seat 2 (Pie Team 0) CAN call Envido, and response routes directly to Seat 3 (Pie Team 1)
    cur = applyAction(cur, { type: 'PLAY_CARD', seatId: 1, cardId: c(5, 'espada').id }).state;
    expect(cur.activeSeatId).toBe(2);
    expect(getLegalActions(cur).some((a) => a.type === 'CALL_ENVIDO')).toBe(true);

    const called = applyAction(cur, { type: 'CALL_ENVIDO', seatId: 2 }).state;
    expect(called.phase).toBe('AWAITING_ENVIDO_RESPONSE');
    expect(called.activeSeatId).toBe(3);

    const accepted = applyAction(called, { type: 'ACCEPT_ENVIDO', seatId: 3 });
    expect(accepted.state.teams[0].score).toBe(2);
    expect(accepted.state.envido.status).toBe('RESOLVED');
  });

  it('solo el Pie puede interrumpir Truco con Envido en primera baza', () => {
    // manoSeatId = 0 -> seat 1 is NOT Pie (offset 1) -> cannot interrupt Truco from seat 0 with Envido
    const nonPieCase = setupControlled4pMatch({
      config: { withFlor: false },
      manoSeatId: 0,
      hands: [
        [c(1, 'espada'), c(5, 'copa'), c(6, 'basto')],
        [c(7, 'oro'), c(6, 'oro'), c(4, 'basto')],
        [c(4, 'espada'), c(5, 'oro'), c(7, 'copa')],
        [c(4, 'copa'), c(5, 'basto'), c(6, 'espada')],
      ],
    });
    const afterTrucoNonPie = applyAction(nonPieCase, { type: 'CALL_TRUCO', seatId: 0 }).state;
    expect(afterTrucoNonPie.activeSeatId).toBe(1);
    expect(getLegalActions(afterTrucoNonPie).some((a) => a.type === 'CALL_ENVIDO')).toBe(false);

    // manoSeatId = 2 -> Pies are seat 0 (offset 2) and seat 1 (offset 3) -> seat 1 CAN interrupt Truco from seat 0
    const pieCase = setupControlled4pMatch({
      config: { withFlor: false },
      manoSeatId: 2,
      hands: [
        [c(1, 'espada'), c(5, 'copa'), c(6, 'basto')],
        [c(7, 'oro'), c(6, 'oro'), c(4, 'basto')],
        [c(4, 'espada'), c(5, 'oro'), c(7, 'copa')],
        [c(4, 'copa'), c(5, 'basto'), c(6, 'espada')],
      ],
    });
    const s2Play = applyAction(pieCase, { type: 'PLAY_CARD', seatId: 2, cardId: c(4, 'espada').id }).state;
    const s3Play = applyAction(s2Play, { type: 'PLAY_CARD', seatId: 3, cardId: c(4, 'copa').id }).state;
    expect(s3Play.activeSeatId).toBe(0);

    const afterTrucoPie = applyAction(s3Play, { type: 'CALL_TRUCO', seatId: 0 }).state;
    expect(afterTrucoPie.activeSeatId).toBe(1);
    expect(getLegalActions(afterTrucoPie).some((a) => a.type === 'CALL_ENVIDO')).toBe(true);
  });

  it('soporta Flor múltiple (cada asiento canta en su turno y acumula 3 pts por Flor participante) sin bloquear PLAY_CARD tras resolver', () => {
    const sameTeamFlor = setupControlled4pMatch({
      config: { withFlor: true },
      manoSeatId: 0,
      hands: [
        [c(7, 'espada'), c(6, 'espada'), c(5, 'espada')], // Flor 38
        [c(1, 'oro'), c(2, 'basto'), c(4, 'copa')],
        [c(7, 'oro'), c(6, 'oro'), c(4, 'oro')], // Flor 37 (compañero)
        [c(3, 'basto'), c(5, 'copa'), c(6, 'basto')],
      ],
    });

    // Sin rivales con Flor: cada asiento declara su Flor en su turno real (3 + 3 = 6), sin pre-cantar al compañero
    let cur = applyAction(sameTeamFlor, { type: 'DECLARE_FLOR', seatId: 0 }).state;
    expect(cur.teams[0].score).toBe(3);
    expect(cur.seats[2]?.hasDeclaredFlor).toBe(false);
    expect(cur.flor.status).toBe('RESOLVED');
    cur = applyAction(cur, { type: 'PLAY_CARD', seatId: 0, cardId: c(7, 'espada').id }).state;
    cur = applyAction(cur, { type: 'PLAY_CARD', seatId: 1, cardId: c(1, 'oro').id }).state;
    expect(cur.activeSeatId).toBe(2);
    expect(getLegalActions(cur).some((a) => a.type === 'DECLARE_FLOR')).toBe(true);
    expect(getLegalActions(cur).some((a) => a.type === 'PLAY_CARD')).toBe(false);
    cur = applyAction(cur, { type: 'DECLARE_FLOR', seatId: 2 }).state;
    expect(cur.teams[0].score).toBe(6);
    expect(getLegalActions(cur).some((a) => a.type === 'PLAY_CARD')).toBe(true);
    cur = applyAction(cur, { type: 'PLAY_CARD', seatId: 2, cardId: c(7, 'oro').id }).state;
    expect(cur.tricks[0]?.plays).toHaveLength(3);

    // Opposing Flor showdown 2v1 with Team 0 (38, 27) vs Team 1 (34): base 4 + 3*(3-2) = 7 pts
    const oppFlor = setupControlled4pMatch({
      config: { withFlor: true, florScoringMode: 'standard_ar_1v1' },
      manoSeatId: 0,
      hands: [
        [c(7, 'espada'), c(6, 'espada'), c(5, 'espada')], // 38
        [c(4, 'copa'), c(5, 'basto'), c(6, 'oro')],
        [c(1, 'copa'), c(2, 'copa'), c(4, 'copa')], // 27
        [c(7, 'basto'), c(6, 'basto'), c(1, 'basto')], // 34
      ],
    });
    const declared = applyAction(oppFlor, { type: 'DECLARE_FLOR', seatId: 0 }).state;
    expect(declared.activeSeatId).toBe(3);
    expect(declared.seats[2]?.hasDeclaredFlor).toBe(false);
    const wanted = applyAction(declared, { type: 'CON_FLOR_QUIERO', seatId: 3 });
    expect(wanted.state.flor.status).toBe('RESOLVED');
    expect(wanted.state.teams[0].score).toBe(7);
    expect(wanted.state.activeSeatId).toBe(0);
    expect(getLegalActions(wanted.state).some((a) => a.type === 'PLAY_CARD')).toBe(true);
  });

  it('comparte quieroOwner por equipo en Truco y dispara MATCH_OVER inmediato al llegar a targetScore', () => {
    const state = setupControlled4pMatch({
      config: { targetScore: 15, withFlor: false },
      scores: [13, 12],
      manoSeatId: 0,
      hands: [
        [c(1, 'espada'), c(2, 'oro'), c(4, 'copa')],
        [c(7, 'oro'), c(5, 'basto'), c(6, 'copa')],
        [c(1, 'basto'), c(3, 'copa'), c(4, 'oro')],
        [c(7, 'espada'), c(12, 'espada'), c(5, 'oro')],
      ],
    });

    const trucoRes = runActions(state, [
      { type: 'CALL_TRUCO', seatId: 0 },
      { type: 'ACCEPT_TRUCO', seatId: 1 },
      { type: 'PLAY_CARD', seatId: 0, cardId: c(1, 'espada').id },
      { type: 'PLAY_CARD', seatId: 1, cardId: c(7, 'oro').id },
      { type: 'PLAY_CARD', seatId: 2, cardId: c(1, 'basto').id },
    ]);
    // Team 1 holds quieroOwner, so seat 3 CAN raise Retruco
    expect(trucoRes.state.truco.quieroOwner).toBe(1);
    expect(trucoRes.state.activeSeatId).toBe(3);
    expect(getLegalActions(trucoRes.state).some((a) => a.type === 'CALL_RETRUCO')).toBe(true);

    // Seat 3 calls Retruco, seat 0 rejects -> Team 1 gets +2 -> 14 pts; or if Seat 3 calls Retruco and wins? Check rejection = 2 pts:
    const retruco = applyAction(trucoRes.state, { type: 'CALL_RETRUCO', seatId: 3 }).state;
    const acceptedRet = applyAction(retruco, { type: 'ACCEPT_TRUCO', seatId: 0 }).state;
    const play3 = applyAction(acceptedRet, { type: 'PLAY_CARD', seatId: 3, cardId: c(7, 'espada').id }).state;
    // Team 0 won trick 0, so trick 1 starts at seat 0 -> Team 0 wins hand via trick 1? Let's win trick 1 for Team 0 (+3 pts -> 16 >= 15)
    const endHand = runActions(play3, [
      { type: 'PLAY_CARD', seatId: 0, cardId: c(2, 'oro').id },
      { type: 'PLAY_CARD', seatId: 1, cardId: c(5, 'basto').id },
      { type: 'PLAY_CARD', seatId: 2, cardId: c(3, 'copa').id },
      { type: 'PLAY_CARD', seatId: 3, cardId: c(12, 'espada').id },
    ]);
    expect(endHand.state.phase).toBe('MATCH_OVER');
    expect(endHand.state.matchWinner).toBe(0);
    expect(endHand.state.teams[0].score).toBe(15); // clamped at targetScore 15
  });

  it('100 partidas completas 2 vs 2 de IA cooperativa finalizan sin errores ilegales', () => {
    for (let i = 0; i < 100; i += 1) {
      const difficulty = DIFFICULTY_ORDER[i % DIFFICULTY_ORDER.length]!;
      const personality = PERSONALITY_ORDER[i % PERSONALITY_ORDER.length]!;
      const withFlor = i % 2 === 0;
      const agent = createAiAgent({ difficulty, personality });

      let { state } = createMatch(
        { playerCount: 4, targetScore: 15, withFlor },
        1000 + i,
      );

      let safetySteps = 0;
      let handSignals: Record<number, readonly string[]> = {};
      let lastHand = 0;

      while (state.phase !== 'MATCH_OVER' && safetySteps < 500) {
        safetySteps += 1;

        if (state.handNumber !== lastHand) {
          lastHand = state.handNumber;
          handSignals = {
            0: computePartnerInitialSignals(toPlayerObservation(state, 0).myHand, state.config, i * 13 + lastHand),
            1: computePartnerInitialSignals(toPlayerObservation(state, 1).myHand, state.config, i * 17 + lastHand),
            2: computePartnerInitialSignals(toPlayerObservation(state, 2).myHand, state.config, i * 23 + lastHand),
            3: computePartnerInitialSignals(toPlayerObservation(state, 3).myHand, state.config, i * 29 + lastHand),
          };
        }

        let action: Action;
        if (state.phase === 'HAND_OVER') {
          action = { type: 'START_NEXT_HAND' };
        } else {
          const seat = state.activeSeatId!;
          const partnerSeat = (seat + 2) % 4;
          const obs = toPlayerObservation(state, seat);
          action = agent.decide(obs, {
            matchHistoryEvents: [],
            seed: (i * 97 + safetySteps) >>> 0,
            partnerSignals: handSignals[partnerSeat] as never,
          });
          const legalCheck = getLegalActions(state).some(
            (a) => JSON.stringify(a) === JSON.stringify(action),
          );
          expect(legalCheck).toBe(true);
        }

        const step = applyAction(state, action);
        const events: readonly DomainEvent[] = step.events;
        expect(events.length).toBeGreaterThan(0);
        state = step.state;
      }

      expect(state.phase).toBe('MATCH_OVER');
      expect(state.matchWinner === 0 || state.matchWinner === 1).toBe(true);
    }
  }, 15000);

  it('IA cooperativa descarta la menor cuando su compañero lidera con ventaja y gana con la carta más barata ante rival', () => {
    // 1. Partner (seat 0) already played 1 de Espada (strength 14), rival (seat 1) played 7 de Copa (strength 4)
    const duckState = setupControlled4pMatch({
      config: { withFlor: false },
      manoSeatId: 0,
      hands: [
        [c(1, 'espada'), c(5, 'copa'), c(6, 'basto')],
        [c(7, 'copa'), c(10, 'basto'), c(4, 'oro')],
        [c(1, 'basto'), c(2, 'oro'), c(4, 'copa')],
        [c(12, 'espada'), c(11, 'oro'), c(5, 'basto')],
      ],
    });
    const afterPlays = runActions(duckState, [
      { type: 'CALL_TRUCO', seatId: 0 },
      { type: 'ACCEPT_TRUCO', seatId: 1 },
      { type: 'PLAY_CARD', seatId: 0, cardId: c(1, 'espada').id },
      { type: 'PLAY_CARD', seatId: 1, cardId: c(7, 'copa').id },
    ]).state;

    const spec = getDifficultySpec('experto');
    const profile = resolveEffectivePersonality('equilibrado', 1, 1);
    const duckObs = toPlayerObservation(afterPlays, 2);
    const duckChoice = decideTeamAction(
      duckObs,
      { matchHistoryEvents: [], seed: 42, partnerSignals: [] },
      spec,
      profile,
    );
    expect(duckChoice).toEqual({
      type: 'PLAY_CARD',
      seatId: 2,
      cardId: c(4, 'copa').id,
    });

    // 2. Rival (seat 1) leads 11 de Copa (strength 6), partner (seat 0) played 4 de Basto (strength 1).
    // Seat 2 has [1 de Espada (14), 12 de Oro (7), 5 de Basto (2)] -> should win cleanly with cheapest winner 12 de Oro
    const beatState = setupControlled4pMatch({
      config: { withFlor: false },
      manoSeatId: 0,
      hands: [
        [c(4, 'basto'), c(5, 'copa'), c(6, 'basto')],
        [c(11, 'copa'), c(10, 'basto'), c(4, 'oro')],
        [c(1, 'espada'), c(12, 'oro'), c(5, 'basto')],
        [c(12, 'espada'), c(11, 'oro'), c(7, 'copa')],
      ],
    });
    const beforeBeat = runActions(beatState, [
      { type: 'CALL_TRUCO', seatId: 0 },
      { type: 'ACCEPT_TRUCO', seatId: 1 },
      { type: 'PLAY_CARD', seatId: 0, cardId: c(4, 'basto').id },
      { type: 'PLAY_CARD', seatId: 1, cardId: c(11, 'copa').id },
    ]).state;
    const beatObs = toPlayerObservation(beforeBeat, 2);
    const beatChoice = decideTeamAction(
      beatObs,
      { matchHistoryEvents: [], seed: 42, partnerSignals: [] },
      spec,
      profile,
    );
    expect(beatChoice).toEqual({
      type: 'PLAY_CARD',
      seatId: 2,
      cardId: c(12, 'oro').id,
    });
  });

  it('cumple Zero-Cheating estricto y aprovecha partnerSignals en decisiones del equipo', () => {
    const stateA = setupControlled4pMatch({
      config: { withFlor: false },
      manoSeatId: 0,
      hands: [
        [c(1, 'espada'), c(7, 'oro'), c(4, 'copa')],
        [c(10, 'basto'), c(11, 'copa'), c(5, 'oro')],
        [c(12, 'espada'), c(10, 'oro'), c(6, 'basto')],
        [c(4, 'espada'), c(5, 'basto'), c(6, 'copa')],
      ],
    });
    // Swap rival hands completely (same visible state to seat 2)
    const stateB = setupControlled4pMatch({
      config: { withFlor: false },
      manoSeatId: 0,
      hands: [
        [c(1, 'espada'), c(7, 'oro'), c(4, 'copa')],
        [c(1, 'basto'), c(3, 'oro'), c(2, 'espada')],
        [c(12, 'espada'), c(10, 'oro'), c(6, 'basto')],
        [c(7, 'espada'), c(3, 'basto'), c(3, 'copa')],
      ],
    });

    const playTwoCards = (s: MatchState): MatchState =>
      runActions(s, [
        { type: 'PLAY_CARD', seatId: 0, cardId: s.seats[0]!.hand[0]!.id },
        { type: 'PLAY_CARD', seatId: 1, cardId: s.seats[1]!.hand[0]!.id },
      ]).state;

    const obsA = toPlayerObservation(playTwoCards(stateA), 2);
    const obsB = toPlayerObservation(playTwoCards(stateB), 2);
    //Wait: seat 1 played different visible card in stateA vs stateB if we let seat 1 play different card, so make trick 0 identical at seat 0/1 and change remaining hidden cards of 1 & 3!
    const stateA2 = setupControlled4pMatch({
      config: { withFlor: false },
      manoSeatId: 0,
      hands: [
        [c(12, 'copa'), c(7, 'oro'), c(4, 'copa')],
        [c(4, 'basto'), c(11, 'copa'), c(5, 'oro')],
        [c(12, 'espada'), c(10, 'oro'), c(6, 'basto')],
        [c(4, 'espada'), c(5, 'basto'), c(6, 'copa')],
      ],
    });
    const stateB2 = setupControlled4pMatch({
      config: { withFlor: false },
      manoSeatId: 0,
      hands: [
        [c(12, 'copa'), c(7, 'oro'), c(4, 'copa')],
        [c(4, 'basto'), c(1, 'basto'), c(7, 'espada')], // same played card, stronger hidden cards
        [c(12, 'espada'), c(10, 'oro'), c(6, 'basto')],
        [c(4, 'espada'), c(3, 'espada'), c(3, 'oro')],
      ],
    });
    void obsA;
    void obsB;

    const visA = toPlayerObservation(playTwoCards(stateA2), 2);
    const visB = toPlayerObservation(playTwoCards(stateB2), 2);
    const spec = getDifficultySpec('experto');
    const profile = resolveEffectivePersonality('equilibrado', 1, 1);

    const decA = decideTeamAction(
      visA,
      { matchHistoryEvents: [], seed: 123, partnerSignals: ['ancho_espada'] },
      spec,
      profile,
    );
    const decB = decideTeamAction(
      visB,
      { matchHistoryEvents: [], seed: 123, partnerSignals: ['ancho_espada'] },
      spec,
      profile,
    );
    expect(decA).toEqual(decB);

    const pendingTrucoState = runActions(stateA2, [
      { type: 'PLAY_CARD', seatId: 0, cardId: c(12, 'copa').id },
      { type: 'CALL_TRUCO', seatId: 1 },
    ]).state;
    // En equipos, cualquier Truco rival enruta siempre al capitán humano (Asiento 0)
    expect(pendingTrucoState.activeSeatId).toBe(0);

    const botResponderState = applyAction(stateA2, { type: 'CALL_TRUCO', seatId: 0 }).state;
    expect(botResponderState.activeSeatId).toBe(1);
    const respObs = toPlayerObservation(botResponderState, 1);

    const noSignalAction = decideTeamAction(
      respObs,
      { matchHistoryEvents: [], seed: 55, partnerSignals: ['ciego'] },
      spec,
      profile,
    );
    const strongPartnerAction = decideTeamAction(
      respObs,
      {
        matchHistoryEvents: [],
        seed: 55,
        partnerSignals: ['ancho_espada', 'ancho_basto'],
      },
      spec,
      profile,
    );
    expect(noSignalAction.type).toBe('REJECT_TRUCO');
    expect(strongPartnerAction.type).not.toBe('REJECT_TRUCO');
  });
});
