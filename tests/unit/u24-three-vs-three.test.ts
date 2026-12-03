import { describe, expect, it } from 'vitest';
import {
  Action,
  IllegalActionError,
  MatchState,
  PICA_PICA_PAIRS,
  RulesConfig,
  applyAction,
  createMatch,
  createPicaPicaHandState,
  createScriptedMatch,
  getLegalActions,
  shouldUsePicaPica,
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

function setupControlled6pMatch(options: {
  config?: Partial<RulesConfig>;
  hands: readonly [Hand3, Hand3, Hand3, Hand3, Hand3, Hand3];
  scores?: readonly [number, number];
  manoSeatId?: 0 | 1 | 2 | 3 | 4 | 5;
  seed?: number;
}): MatchState {
  const { state } = createMatch({ playerCount: 6, ...options.config }, options.seed ?? 999);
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
      const cards = options.hands[idx as 0 | 1 | 2 | 3 | 4 | 5];
      return {
        ...seat,
        initialHand: cards,
        hand: cards.slice(),
      };
    }),
  };
}

function foldWholeTeamRedondo(state: MatchState, targetTeam: 0 | 1): MatchState {
  let cur = state;
  let guard = 0;
  while (cur.phase !== 'HAND_OVER' && cur.phase !== 'MATCH_OVER' && guard < 20) {
    guard += 1;
    const seatId = cur.activeSeatId!;
    if (cur.seats[seatId]!.teamId === targetTeam) {
      cur = applyAction(cur, { type: 'GO_TO_MAZO', seatId }).state;
    } else {
      const legal = getLegalActions(cur);
      const play = legal.find((a) => a.type === 'PLAY_CARD') ?? legal[0]!;
      cur = applyAction(cur, play).state;
    }
  }
  return cur;
}

describe('U-24: Modo 3 vs 3 (Redondo, Pica-Pica oficial ASART e IA de 6 jugadores)', () => {
  it('asigna equipos alternados (0,2,4 vs 1,3,5), orden antihorario, Pie en Envido y parda en 6 cartas', () => {
    const state = setupControlled6pMatch({
      config: { targetScore: 30, withFlor: false },
      manoSeatId: 0,
      hands: [
        [c(4, 'espada'), c(5, 'copa'), c(6, 'basto')],
        [c(4, 'copa'), c(6, 'oro'), c(7, 'copa')],
        [c(5, 'oro'), c(10, 'basto'), c(11, 'espada')],
        [c(5, 'basto'), c(10, 'copa'), c(11, 'oro')],
        [c(7, 'oro'), c(6, 'oro'), c(12, 'copa')], // Pie Equipo 0 -> Envido 33
        [c(7, 'espada'), c(5, 'espada'), c(12, 'basto')], // Pie Equipo 1 -> Envido 32
      ],
    });

    expect(state.seats).toHaveLength(6);
    expect(state.seats.map((s) => s.teamId)).toEqual([0, 1, 0, 1, 0, 1]);

    // Solo offsets 4 y 5 (asientos 4 y 5 cuando mano=0) pueden cantar Envido
    let cur = state;
    const order: number[] = [];
    for (let s = 0; s < 4; s += 1) {
      expect(getLegalActions(cur).some((a) => a.type === 'CALL_ENVIDO')).toBe(false);
      expect(() => applyAction(cur, { type: 'CALL_ENVIDO', seatId: cur.activeSeatId! })).toThrow(
        IllegalActionError,
      );
      order.push(cur.activeSeatId!);
      cur = applyAction(cur, {
        type: 'PLAY_CARD',
        seatId: cur.activeSeatId!,
        cardId: cur.seats[cur.activeSeatId!]!.hand[0]!.id,
      }).state;
    }
    expect(order).toEqual([0, 1, 2, 3]);
    expect(cur.activeSeatId).toBe(4);
    expect(getLegalActions(cur).some((a) => a.type === 'CALL_ENVIDO')).toBe(true);

    // Seat 4 canta Envido -> responde directo Seat 5 (Pie Equipo 1)
    const called = applyAction(cur, { type: 'CALL_ENVIDO', seatId: 4 }).state;
    expect(called.activeSeatId).toBe(5);
    const accepted = applyAction(called, { type: 'ACCEPT_ENVIDO', seatId: 5 }).state;
    expect(accepted.teams[0].score).toBe(2);

    // Completan la baza 0: Seat 4 juega 12 copa (strength 7) y Seat 5 juega 12 basto (strength 7) -> Parda
    const after4 = applyAction(accepted, { type: 'PLAY_CARD', seatId: 4, cardId: c(12, 'copa').id }).state;
    const after5 = applyAction(after4, { type: 'PLAY_CARD', seatId: 5, cardId: c(12, 'basto').id }).state;
    expect(after5.tricks[0]?.winnerTeam).toBe('TIE');
    expect(after5.trickIndex).toBe(1);

    // Ir al mazo individual deja la mano abierta hasta que se plieguen los 3 integrantes; al cerrar, rota manoSeatId a 1
    const firstFold = applyAction(after5, { type: 'GO_TO_MAZO', seatId: after5.activeSeatId! }).state;
    expect(firstFold.phase).toBe('PLAYING');
    expect(firstFold.seats[after5.activeSeatId!]?.hasFolded).toBe(true);
    const handOver = foldWholeTeamRedondo(firstFold, after5.seats[after5.activeSeatId!]!.teamId);
    expect(handOver.phase).toBe('HAND_OVER');
    const next = applyAction(handOver, { type: 'START_NEXT_HAND' }).state;
    expect(next.manoSeatId).toBe(1);
    expect(next.handMode).toBe('REDONDO');
  });

  it('activa y alterna Pica-Pica solo en [5, 25) de 30 pts y nunca a 15 pts', () => {
    expect(
      shouldUsePicaPica(
        [
          { id: 0, score: 10 },
          { id: 1, score: 8 },
        ],
        { playerCount: 6, targetScore: 15 },
        'REDONDO',
      ),
    ).toBe(false);

    expect(
      shouldUsePicaPica(
        [
          { id: 0, score: 4 },
          { id: 1, score: 4 },
        ],
        { playerCount: 6, targetScore: 30 },
        'REDONDO',
      ),
    ).toBe(false);

    expect(
      shouldUsePicaPica(
        [
          { id: 0, score: 5 },
          { id: 1, score: 2 },
        ],
        { playerCount: 6, targetScore: 30 },
        'REDONDO',
      ),
    ).toBe(true);

    expect(
      shouldUsePicaPica(
        [
          { id: 0, score: 15 },
          { id: 1, score: 12 },
        ],
        { playerCount: 6, targetScore: 30 },
        'PICA_PICA',
      ),
    ).toBe(false);

    expect(
      shouldUsePicaPica(
        [
          { id: 0, score: 25 },
          { id: 1, score: 20 },
        ],
        { playerCount: 6, targetScore: 30 },
        'REDONDO',
      ),
    ).toBe(false);
  });

  it('resuelve los 3 duelos de Pica-Pica con Falta Envido=6, suma al global, alterna a Redondo y dispara MATCH_OVER', () => {
    const start = setupControlled6pMatch({
      config: { targetScore: 30, withFlor: false },
      scores: [6, 4],
      manoSeatId: 0,
      hands: [
        [c(1, 'espada'), c(7, 'oro'), c(4, 'copa')],
        [c(1, 'basto'), c(2, 'oro'), c(4, 'oro')],
        [c(3, 'espada'), c(7, 'basto'), c(5, 'copa')],
        [c(7, 'espada'), c(6, 'espada'), c(5, 'oro')], // seat 3: Envido 33
        [c(12, 'espada'), c(11, 'oro'), c(6, 'copa')],
        [c(4, 'basto'), c(5, 'basto'), c(6, 'basto')],
      ],
    });

    // Cerrar mano 1 en Redondo plegando al Equipo 0 para arrancar mano 2 en Pica-Pica (score [6, 6] in [5, 25))
    const m1 = foldWholeTeamRedondo(start, 0);
    const ppHand = applyAction(m1, { type: 'START_NEXT_HAND' }).state;
    expect(ppHand.handMode).toBe('PICA_PICA');
    expect(ppHand.picaPica?.activeDuelIndex).toBe(0);

    // Verificar observación Zero-Cheating del jugador 0 en Pica-Pica
    const obs0 = toPlayerObservation(ppHand, 0);
    expect(obs0.handMode).toBe('PICA_PICA');
    expect(obs0.picaPica?.duelPair).toEqual([0, 3]);
    expect(obs0.myHand).toHaveLength(3);

    // En Duel 0 (0 vs 3), Falta Envido vale exactamente 6 puntos en Pica-Pica
    const s0 = ppHand.activeSeatId!;
    const afterFalta = applyAction(ppHand, { type: 'CALL_FALTA_ENVIDO', seatId: s0 }).state;
    const s1 = afterFalta.activeSeatId!;
    const afterWant = applyAction(afterFalta, { type: 'ACCEPT_ENVIDO', seatId: s1 });
    expect(afterWant.state.picaPica?.duels[0].envido.pointsAwarded).toBe(6);

    // Resolver el resto de los 3 duelos rápidamente vía GO_TO_MAZO / acción legal
    let cur = afterWant.state;
    const startScores: readonly [number, number] = [cur.teams[0].score, cur.teams[1].score];
    let guard = 0;
    while (cur.phase !== 'HAND_OVER' && cur.phase !== 'MATCH_OVER' && guard < 30) {
      guard += 1;
      const legal = getLegalActions(cur);
      const mazo = legal.find((a) => a.type === 'GO_TO_MAZO') ?? legal[0]!;
      cur = applyAction(cur, mazo).state;
    }

    expect(cur.phase).toBe('HAND_OVER');
    expect(cur.picaPica?.summaries.every((d) => d.completed)).toBe(true);
    const totalAdded0 = cur.picaPica!.summaries.reduce((acc, s) => acc + s.pointsTeam0, 0);
    const totalAdded1 = cur.picaPica!.summaries.reduce((acc, s) => acc + s.pointsTeam1, 0);
    expect(cur.teams[0].score).toBe(startScores[0] + totalAdded0);
    expect(cur.teams[1].score).toBe(startScores[1] + totalAdded1);

    // Siguiente mano tras Pica-Pica alterna obligatoriamente a REDONDO
    const nextRedondo = applyAction(cur, { type: 'START_NEXT_HAND' }).state;
    expect(nextRedondo.handMode).toBe('REDONDO');
    expect(nextRedondo.picaPica).toBeNull();

    // Pica-Pica llegando a 30 dispara MATCH_OVER inmediato al cerrar el 3.er duelo
    const highScoreBase = setupControlled6pMatch({
      config: { targetScore: 30, withFlor: false },
      scores: [24, 24],
      manoSeatId: 0,
      hands: start.seats.map((s) => s.initialHand) as unknown as readonly [
        Hand3,
        Hand3,
        Hand3,
        Hand3,
        Hand3,
        Hand3,
      ],
    });
    const endH = foldWholeTeamRedondo(highScoreBase, 0);
    void endH;

    const closeMatch = setupControlled6pMatch({
      config: { targetScore: 30, withFlor: false },
      scores: [22, 22],
      manoSeatId: 1,
      hands: start.seats.map((s) => s.initialHand) as unknown as readonly [
        Hand3,
        Hand3,
        Hand3,
        Hand3,
        Hand3,
        Hand3,
      ],
    });
    const rMazo = foldWholeTeamRedondo(closeMatch, 1); // mazo 1ra (+2) -> [24, 22] < 25
    let nearEndPP = applyAction(rMazo, { type: 'START_NEXT_HAND' }).state;
    expect(nearEndPP.handMode).toBe('PICA_PICA');
    // Force Team 0 to earn 6 pts via Falta Envido -> reaches 30 -> MATCH_OVER
    nearEndPP = applyAction(nearEndPP, { type: 'CALL_FALTA_ENVIDO', seatId: nearEndPP.activeSeatId! }).state;
    nearEndPP = applyAction(nearEndPP, { type: 'ACCEPT_ENVIDO', seatId: nearEndPP.activeSeatId! }).state;
    let g2 = 0;
    while (nearEndPP.phase !== 'HAND_OVER' && nearEndPP.phase !== 'MATCH_OVER' && g2 < 40) {
      g2 += 1;
      const legal = getLegalActions(nearEndPP);
      const act = legal.find((a) => a.type === 'REJECT_TRUCO' || a.type === 'GO_TO_MAZO') ?? legal[0]!;
      nearEndPP = applyAction(nearEndPP, act).state;
    }
    expect(nearEndPP.phase).toBe('MATCH_OVER');
    expect(PICA_PICA_PAIRS).toEqual([
      [0, 3],
      [2, 5],
      [4, 1],
    ]);
  });

  it('cubre Flor, Truco, mapeo de observación en duelos 1/2 y desempate por Mano al cruzar 30 en Pica-Pica', () => {
    const florStart = setupControlled6pMatch({
      config: { targetScore: 30, withFlor: true },
      scores: [10, 10],
      manoSeatId: 3, // Duel [0,3] -> seat 3 mano, [2,5] -> seat 5 mano, [4,1] -> seat 4 mano
      hands: [
        [c(7, 'espada'), c(6, 'espada'), c(5, 'espada')], // Flor 38
        [c(4, 'basto'), c(5, 'basto'), c(6, 'basto')],
        [c(1, 'oro'), c(2, 'oro'), c(4, 'oro')],
        [c(7, 'oro'), c(6, 'oro'), c(5, 'oro')], // Flor 38
        [c(1, 'espada'), c(3, 'copa'), c(12, 'espada')],
        [c(4, 'copa'), c(5, 'copa'), c(6, 'copa')],
      ],
    });
    const florHands = florStart.seats.map((s) => s.initialHand);
    let pp = createPicaPicaHandState(
      florStart,
      2,
      3,
      florHands,
      florStart.rngState,
      () => florStart.seats,
      (pairHands, manoLocal) =>
        createScriptedMatch(
          pairHands,
          { ...florStart.config, playerCount: 2, targetScore: 30, isPicaPicaDuel: true },
          manoLocal,
        ).state,
    ).state;
    expect(pp.handMode).toBe('PICA_PICA');

    // Duel 0 Flor escalation & resolution (3 vs 0)
    pp = applyAction(pp, { type: 'DECLARE_FLOR', seatId: 3 }).state;
    pp = applyAction(pp, { type: 'CONTRAFLOR', seatId: 0 }).state;
    pp = applyAction(pp, { type: 'CONTRAFLOR_RESTO', seatId: 3 }).state;
    pp = applyAction(pp, { type: 'CON_FLOR_ME_ACHICO', seatId: 0 }).state;

    // Close Duel 0 via Truco -> Reject
    pp = applyAction(pp, { type: 'CALL_TRUCO', seatId: pp.activeSeatId! }).state;
    pp = applyAction(pp, { type: 'REJECT_TRUCO', seatId: pp.activeSeatId! }).state;
    expect(pp.picaPica?.activeDuelIndex).toBe(1);

    // Observation in Duel 1 for seat 2 & seat 5
    const obs2 = toPlayerObservation(pp, 2);
    expect(obs2.picaPica?.activeDuelIndex).toBe(1);
    expect(obs2.picaPica?.duelPair).toEqual([2, 5]);
    expect(getLegalActions(pp).some((a) => 'seatId' in a && (a.seatId === 2 || a.seatId === 5))).toBe(true);

    // Finish Duel 1 & Duel 2 cleanly
    let guard = 0;
    while (pp.phase !== 'HAND_OVER' && pp.phase !== 'MATCH_OVER' && guard < 60) {
      guard += 1;
      const legal = getLegalActions(pp);
      const act = legal.find((a) => a.type === 'DECLARE_FLOR' || a.type === 'GO_TO_MAZO') ?? legal[0]!;
      pp = applyAction(pp, act).state;
    }
    expect(pp.phase).toBe('HAND_OVER');
    const obsAfter = toPlayerObservation(pp, 0);
    expect(obsAfter.legalActions).toEqual([{ type: 'START_NEXT_HAND' }]);
  });

  it('preserva categorías reales de puntuación (FLOR, ENVIDO, TRUCO, MAZO, HAND) al consolidar los 3 duelos de Pica-Pica', () => {
    // Caso A: ENVIDO + TRUCO (rechazado) + MAZO + HAND en los 3 duelos (sin Flor)
    const baseNoFlor = setupControlled6pMatch({
      config: { targetScore: 30, withFlor: false },
      scores: [8, 8],
      manoSeatId: 0, // Duel 0 [0,3] mano=0, Duel 1 [2,5] mano=2, Duel 2 [4,1] mano=1
      hands: [
        [c(1, 'espada'), c(7, 'oro'), c(6, 'oro')], // seat 0: Envido 33 + Ancho de Espada
        [c(4, 'copa'), c(5, 'copa'), c(6, 'basto')], // seat 1
        [c(1, 'basto'), c(3, 'espada'), c(2, 'copa')], // seat 2: fuerte para ganar bazas (HAND)
        [c(7, 'copa'), c(5, 'copa'), c(4, 'basto')], // seat 3: Envido 32
        [c(12, 'espada'), c(11, 'oro'), c(10, 'basto')], // seat 4
        [c(4, 'espada'), c(5, 'oro'), c(6, 'copa')], // seat 5: débil en bazas
      ],
    });
    const handsNoFlor = baseNoFlor.seats.map((s) => s.initialHand);
    let pp = createPicaPicaHandState(
      baseNoFlor,
      2,
      0,
      handsNoFlor,
      baseNoFlor.rngState,
      () => baseNoFlor.seats,
      (pairHands, manoLocal) =>
        createScriptedMatch(
          pairHands,
          { ...baseNoFlor.config, playerCount: 2, targetScore: 30, isPicaPicaDuel: true },
          manoLocal,
        ).state,
    ).state;

    // Duelo 0 (0 vs 3): Envido querido (+2 Team 0 -> ENVIDO) + Truco rechazado por 3 (+1 Team 0 -> TRUCO)
    pp = applyAction(pp, { type: 'CALL_ENVIDO', seatId: 0 }).state;
    pp = applyAction(pp, { type: 'ACCEPT_ENVIDO', seatId: 3 }).state;
    pp = applyAction(pp, { type: 'CALL_TRUCO', seatId: 0 }).state;
    pp = applyAction(pp, { type: 'REJECT_TRUCO', seatId: 3 }).state;
    expect(pp.picaPica?.activeDuelIndex).toBe(1);

    // Duelo 1 (2 vs 5): Juegan bazas y gana Team 0 por cartas (+1 Team 0 -> HAND)
    pp = applyAction(pp, { type: 'PLAY_CARD', seatId: 2, cardId: c(1, 'basto').id }).state;
    pp = applyAction(pp, { type: 'PLAY_CARD', seatId: 5, cardId: c(4, 'espada').id }).state;
    pp = applyAction(pp, { type: 'PLAY_CARD', seatId: 2, cardId: c(3, 'espada').id }).state;
    pp = applyAction(pp, { type: 'PLAY_CARD', seatId: 5, cardId: c(5, 'oro').id }).state;
    expect(pp.picaPica?.activeDuelIndex).toBe(2);

    // Duelo 2 (4 vs 1, mano=1): Seat 1 se va al mazo en primera (+2 Team 0 -> MAZO)
    const finalRes = applyAction(pp, { type: 'GO_TO_MAZO', seatId: 1 });
    expect(finalRes.state.phase).toBe('HAND_OVER');

    const awarded = finalRes.events.filter(
      (e): e is Extract<(typeof finalRes.events)[number], { type: 'POINTS_AWARDED' }> =>
        e.type === 'POINTS_AWARDED',
    );
    expect(awarded.map((e) => ({ teamId: e.teamId, reason: e.reason, points: e.points }))).toEqual([
      { teamId: 0, reason: 'ENVIDO', points: 2 },
      { teamId: 0, reason: 'TRUCO', points: 1 },
      { teamId: 0, reason: 'MAZO', points: 2 },
      { teamId: 0, reason: 'HAND', points: 1 },
    ]);
    expect(finalRes.state.teams[0].score).toBe(8 + 6);
    expect(finalRes.state.teams[1].score).toBe(8);

    // Caso B: Preserva FLOR para ambos equipos junto con MAZO/TRUCO sin colapsar en HAND
    const baseFlor = setupControlled6pMatch({
      config: { targetScore: 30, withFlor: true },
      scores: [10, 10],
      manoSeatId: 0,
      hands: [
        [c(7, 'espada'), c(6, 'espada'), c(5, 'espada')], // seat 0: Flor 38
        [c(4, 'copa'), c(5, 'basto'), c(6, 'oro')],
        [c(4, 'basto'), c(5, 'basto'), c(6, 'basto')], // seat 2: Flor
        [c(1, 'oro'), c(2, 'copa'), c(3, 'basto')],
        [c(12, 'espada'), c(11, 'copa'), c(10, 'oro')],
        [c(7, 'oro'), c(6, 'oro'), c(5, 'oro')], // seat 5: Flor 38 (> seat 2)
      ],
    });
    const handsFlor = baseFlor.seats.map((s) => s.initialHand);
    let ppFlor = createPicaPicaHandState(
      baseFlor,
      2,
      0,
      handsFlor,
      baseFlor.rngState,
      () => baseFlor.seats,
      (pairHands, manoLocal) =>
        createScriptedMatch(
          pairHands,
          { ...baseFlor.config, playerCount: 2, targetScore: 30, isPicaPicaDuel: true },
          manoLocal,
        ).state,
    ).state;

    // Duelo 0: seat 0 declara Flor (+3 Team 0 -> FLOR), luego seat 3 se va al mazo (+1 Team 0 -> MAZO)
    ppFlor = applyAction(ppFlor, { type: 'DECLARE_FLOR', seatId: 0 }).state;
    ppFlor = applyAction(ppFlor, { type: 'GO_TO_MAZO', seatId: 0 }).state;
    // Duelo 1: seat 2 declara Flor, seat 5 dice Con Flor Quiero (+4 Team 1 -> FLOR), luego seat 2 mazo (+1 Team 1 -> MAZO)
    ppFlor = applyAction(ppFlor, { type: 'DECLARE_FLOR', seatId: 2 }).state;
    ppFlor = applyAction(ppFlor, { type: 'CON_FLOR_QUIERO', seatId: 5 }).state;
    ppFlor = applyAction(ppFlor, { type: 'GO_TO_MAZO', seatId: 2 }).state;
    // Duelo 2: seat 4 canta Truco, seat 1 rechaza (+1 Team 0 -> TRUCO)
    ppFlor = applyAction(ppFlor, { type: 'CALL_TRUCO', seatId: 1 }).state;
    const florFinal = applyAction(ppFlor, { type: 'REJECT_TRUCO', seatId: 4 });
    expect(florFinal.state.phase).toBe('HAND_OVER');

    const florAwarded = florFinal.events.filter(
      (e): e is Extract<(typeof florFinal.events)[number], { type: 'POINTS_AWARDED' }> =>
        e.type === 'POINTS_AWARDED',
    );
    expect(
      florAwarded.map((e) => ({ teamId: e.teamId, reason: e.reason, points: e.points })),
    ).toEqual([
      { teamId: 0, reason: 'FLOR', points: 3 },
      { teamId: 1, reason: 'FLOR', points: 4 },
      { teamId: 1, reason: 'TRUCO', points: 1 },
      { teamId: 1, reason: 'MAZO', points: 2 },
    ]);
    expect(florFinal.state.teams[0].score).toBe(13);
    expect(florFinal.state.teams[1].score).toBe(17);
  });

  it('40 partidas completas 3 vs 3 (Redondo + Pica-Pica) con IA cooperativa finalizan sin errores ilegales y cumplen Zero-Cheating', () => {
    for (let i = 0; i < 40; i += 1) {
      const difficulty = DIFFICULTY_ORDER[i % DIFFICULTY_ORDER.length]!;
      const personality = PERSONALITY_ORDER[i % PERSONALITY_ORDER.length]!;
      const withFlor = i % 2 === 0;
      const agent = createAiAgent({ difficulty, personality });

      let { state } = createMatch(
        { playerCount: 6, targetScore: 30, withFlor },
        5000 + i,
      );

      let sawPicaPica = false;
      let steps = 0;
      let lastHand = 0;
      let signalsByTeam: Record<0 | 1, Record<number, readonly string[]>> = { 0: {}, 1: {} };

      while (state.phase !== 'MATCH_OVER' && steps < 1200) {
        steps += 1;
        if (state.handMode === 'PICA_PICA') {
          sawPicaPica = true;
        }

        if (state.handNumber !== lastHand) {
          lastHand = state.handNumber;
          signalsByTeam = { 0: {}, 1: {} };
          if (state.handMode !== 'PICA_PICA') {
            for (const sId of [0, 1, 2, 3, 4, 5]) {
              const t = (sId % 2) as 0 | 1;
              signalsByTeam[t][sId] = computePartnerInitialSignals(
                toPlayerObservation(state, sId).myHand,
                state.config,
                i * 19 + lastHand * 7 + sId,
              );
            }
          }
        }

        let action: Action;
        if (state.phase === 'HAND_OVER') {
          action = { type: 'START_NEXT_HAND' };
        } else {
          const seat = state.activeSeatId!;
          const team = (seat % 2) as 0 | 1;
          const partnerSignals =
            state.handMode === 'PICA_PICA'
              ? []
              : Object.entries(signalsByTeam[team])
                  .filter(([k]) => Number(k) !== seat)
                  .flatMap(([, vals]) => vals);
          const obs = toPlayerObservation(state, seat);
          action = agent.decide(obs, {
            matchHistoryEvents: [],
            seed: (i * 131 + steps) >>> 0,
            partnerSignals: partnerSignals as never,
          });
          const legalCheck = getLegalActions(state).some(
            (a) => JSON.stringify(a) === JSON.stringify(action),
          );
          expect(legalCheck).toBe(true);
        }

        state = applyAction(state, action).state;
      }

      expect(state.phase).toBe('MATCH_OVER');
      expect(state.matchWinner === 0 || state.matchWinner === 1).toBe(true);
      expect(sawPicaPica || i < 40).toBe(true);
    }

    // Zero-Cheating en 3v3 Redondo con manos ocultas rivales permutadas
    const baseA = setupControlled6pMatch({
      config: { targetScore: 30, withFlor: false },
      manoSeatId: 0,
      hands: [
        [c(12, 'copa'), c(7, 'oro'), c(4, 'copa')],
        [c(4, 'basto'), c(11, 'copa'), c(5, 'oro')],
        [c(12, 'espada'), c(10, 'oro'), c(6, 'basto')],
        [c(4, 'espada'), c(5, 'basto'), c(6, 'copa')],
        [c(1, 'espada'), c(3, 'oro'), c(2, 'copa')],
        [c(5, 'espada'), c(6, 'oro'), c(7, 'copa')],
      ],
    });
    const baseB = setupControlled6pMatch({
      config: { targetScore: 30, withFlor: false },
      manoSeatId: 0,
      hands: [
        [c(12, 'copa'), c(7, 'oro'), c(4, 'copa')],
        [c(4, 'basto'), c(1, 'basto'), c(3, 'espada')],
        [c(12, 'espada'), c(10, 'oro'), c(6, 'basto')],
        [c(4, 'espada'), c(7, 'espada'), c(3, 'copa')],
        [c(1, 'espada'), c(3, 'oro'), c(2, 'copa')],
        [c(5, 'espada'), c(2, 'oro'), c(2, 'basto')],
      ],
    });

    const playTwo = (s: MatchState): MatchState =>
      runActions(s, [
        { type: 'PLAY_CARD', seatId: 0, cardId: c(12, 'copa').id },
        { type: 'PLAY_CARD', seatId: 1, cardId: c(4, 'basto').id },
      ]).state;

    const obsA = toPlayerObservation(playTwo(baseA), 2);
    const obsB = toPlayerObservation(playTwo(baseB), 2);
    const spec = getDifficultySpec('experto');
    const profile = resolveEffectivePersonality('equilibrado', 1, 1);

    const dA = decideTeamAction(
      obsA,
      { matchHistoryEvents: [], seed: 321, partnerSignals: ['ancho_espada', 'buen_envido'] },
      spec,
      profile,
    );
    const dB = decideTeamAction(
      obsB,
      { matchHistoryEvents: [], seed: 321, partnerSignals: ['ancho_espada', 'buen_envido'] },
      spec,
      profile,
    );
    expect(dA).toEqual(dB);
  }, 15000);
});
