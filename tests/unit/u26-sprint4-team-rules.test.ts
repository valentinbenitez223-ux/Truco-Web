import { describe, expect, it } from 'vitest';
import {
  Action,
  applyAction,
  createMatch,
  getFirstActiveSeatFrom,
  getLegalActions,
  getOpposingTeamPieSeat,
  getTrucoResponderSeat,
  MatchState,
  RulesConfig,
  SeatState,
  toPlayerObservation,
} from '../../src/engine/index.js';
import {
  createFastSimFromObservation,
  stepFastSim,
  trimPublicAiEvents,
} from '../../src/ai/index.js';
import {
  createMemoryStorageAdapter,
  DEFAULT_PREFERENCES,
  exportBackupJson,
  importBackupJson,
  loadPreferences,
  savePreferences,
} from '../../src/storage/index.js';
import { TutorialController } from '../../src/tutorial/index.js';
import { escapeHtml } from '../../src/ui/html-escape.js';
import { c, Hand3, runActions } from './helpers.js';

function setupControlledTeamMatch(options: {
  playerCount: 2 | 4 | 6;
  config?: Partial<RulesConfig>;
  hands: readonly Hand3[];
  scores?: readonly [number, number];
  manoSeatId?: number;
  seed?: number;
}): MatchState {
  const { state } = createMatch(
    { playerCount: options.playerCount, ...options.config },
    options.seed ?? 4242,
  );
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
      const cards = options.hands[idx]!;
      return {
        ...seat,
        initialHand: cards,
        hand: cards.slice(),
      };
    }),
  };
}

describe('U-26: Reglas ASART de equipo e higiene Sprint 4', () => {
  describe('1. Flor acumulativa (1v1, 2v1, 2v2, 3v0, 3v1) y sin auto-canto anticipado', () => {
    it('mantiene retrocompatibilidad 100% en 1v1 (3, achique=3, quiero=4, contraflor=6, resto)', () => {
      // Unopposed 1v1 = 3
      const sUnopp = setupControlledTeamMatch({
        playerCount: 2,
        config: { withFlor: true, targetScore: 30 },
        hands: [
          [c(7, 'espada'), c(6, 'espada'), c(5, 'espada')],
          [c(1, 'oro'), c(2, 'basto'), c(4, 'copa')],
        ],
      });
      const rUnopp = applyAction(sUnopp, { type: 'DECLARE_FLOR', seatId: 0 }).state;
      expect(rUnopp.teams[0].score).toBe(3);

      // Opposed 1v1: achique=3, quiero=4, contraflor accepted=6, contraflor rejected=4
      const sOpp = setupControlledTeamMatch({
        playerCount: 2,
        config: { withFlor: true, targetScore: 30, faltaEnvidoMode: 'siempre_al_puntero' },
        scores: [20, 10],
        hands: [
          [c(7, 'espada'), c(6, 'espada'), c(5, 'espada')], // Flor 38
          [c(7, 'oro'), c(6, 'oro'), c(4, 'oro')], // Flor 37
        ],
      });
      const dec1 = applyAction(sOpp, { type: 'DECLARE_FLOR', seatId: 0 }).state;
      expect(applyAction(dec1, { type: 'CON_FLOR_ME_ACHICO', seatId: 1 }).state.teams[0].score).toBe(23);
      expect(applyAction(dec1, { type: 'CON_FLOR_QUIERO', seatId: 1 }).state.teams[0].score).toBe(24);

      const cf = applyAction(dec1, { type: 'CONTRAFLOR', seatId: 1 }).state;
      expect(applyAction(cf, { type: 'CON_FLOR_ME_ACHICO', seatId: 0 }).state.teams[1].score).toBe(14);
      expect(applyAction(cf, { type: 'CON_FLOR_QUIERO', seatId: 0 }).state.teams[0].score).toBe(26);

      // Contraflor al resto 1v1: directa rechazada = 4; aceptada exact resto = 30 - 20 = 10 -> MATCH_OVER
      const cfr = applyAction(dec1, { type: 'CONTRAFLOR_RESTO', seatId: 1 }).state;
      const cfrRej = applyAction(cfr, { type: 'CON_FLOR_ME_ACHICO', seatId: 0 }).state;
      expect(cfrRej.teams[1].score).toBe(14);
      const cfrAcc = applyAction(cfr, { type: 'CON_FLOR_QUIERO', seatId: 0 }).state;
      expect(cfrAcc.teams[0].score).toBe(30);
      expect(cfrAcc.phase).toBe('MATCH_OVER');

      // Contraflor -> Contraflor al resto rechazada = 6 pts
      const cfrViaCf = applyAction(cf, { type: 'CONTRAFLOR_RESTO', seatId: 0 }).state;
      expect(applyAction(cfrViaCf, { type: 'CON_FLOR_ME_ACHICO', seatId: 1 }).state.teams[0].score).toBe(26);
    });

    it('soporta 2v1 y 2v2 acumulativos en achique, quiero, contraflor y contraflor al resto sin auto-declarar al compañero antes de su turno', () => {
      // 2v1: Seat 0 (Flor 38), Seat 1 (sin Flor), Seat 2 (Flor 27), Seat 3 (Flor 38)
      const s2v1 = setupControlledTeamMatch({
        playerCount: 4,
        config: { withFlor: true, targetScore: 30, faltaEnvidoMode: 'siempre_al_puntero' },
        scores: [5, 18],
        hands: [
          [c(7, 'espada'), c(6, 'espada'), c(5, 'espada')], // 38
          [c(1, 'oro'), c(2, 'basto'), c(4, 'copa')],
          [c(1, 'copa'), c(2, 'copa'), c(4, 'copa')], // 27
          [c(7, 'basto'), c(6, 'basto'), c(5, 'basto')], // 38 (loses tie to Mano Seat 0)
        ],
      });

      const afterDecl0 = applyAction(s2v1, { type: 'DECLARE_FLOR', seatId: 0 }).state;
      expect(afterDecl0.phase).toBe('AWAITING_FLOR_RESPONSE');
      expect(afterDecl0.activeSeatId).toBe(3);
      // CRÍTICO: Seat 2 NO debe haberse auto-declarado antes del turno del rival
      expect(afterDecl0.seats[2]?.hasDeclaredFlor).toBe(false);
      expect(afterDecl0.flor.declaredSeatIds).toEqual([0]);

      // Achique vs FLOR (3 participantes = base 3 + 3 = 6)
      const achique2v1 = applyAction(afterDecl0, { type: 'CON_FLOR_ME_ACHICO', seatId: 3 }).state;
      expect(achique2v1.teams[0].score).toBe(5 + 6);
      expect(achique2v1.seats[2]?.hasDeclaredFlor).toBe(true);

      // Quiero (3 participantes = 4 + 3 = 7)
      const quiero2v1 = applyAction(afterDecl0, { type: 'CON_FLOR_QUIERO', seatId: 3 }).state;
      expect(quiero2v1.teams[0].score).toBe(5 + 7);

      // Contraflor aceptada (6 + 3 = 9) / rechazada (4 + 3 = 7)
      const cf2v1 = applyAction(afterDecl0, { type: 'CONTRAFLOR', seatId: 3 }).state;
      const cfRej2v1 = applyAction(cf2v1, { type: 'CON_FLOR_ME_ACHICO', seatId: 0 }).state;
      expect(cfRej2v1.teams[1].score).toBe(18 + 7);
      const cfAcc2v1 = applyAction(cf2v1, { type: 'CON_FLOR_QUIERO', seatId: 0 }).state;
      expect(cfAcc2v1.teams[0].score).toBe(5 + 9);

      // Contraflor al resto: directa rechazada = 4 + 3 = 7; aceptada = cálculo intacto de resto (30 - 18 = 12)
      const cfr2v1 = applyAction(afterDecl0, { type: 'CONTRAFLOR_RESTO', seatId: 3 }).state;
      const cfrRej2v1 = applyAction(cfr2v1, { type: 'CON_FLOR_ME_ACHICO', seatId: 0 }).state;
      expect(cfrRej2v1.teams[1].score).toBe(18 + 7);
      const cfrAcc2v1 = applyAction(cfr2v1, { type: 'CON_FLOR_QUIERO', seatId: 0 }).state;
      expect(cfrAcc2v1.teams[0].score).toBe(5 + 12);

      // Contraflor -> Contraflor al resto rechazada = 6 + 3 = 9
      const cfrViaCf2v1 = applyAction(cf2v1, { type: 'CONTRAFLOR_RESTO', seatId: 0 }).state;
      expect(applyAction(cfrViaCf2v1, { type: 'CON_FLOR_ME_ACHICO', seatId: 3 }).state.teams[0].score).toBe(5 + 9);

      // 2v2: las 4 manos tienen Flor -> quiero = 4 + 3*(4-2) = 10; contraflor = 6 + 6 = 12
      const s2v2 = setupControlledTeamMatch({
        playerCount: 4,
        config: { withFlor: true, targetScore: 30 },
        hands: [
          [c(7, 'espada'), c(6, 'espada'), c(5, 'espada')], // 38
          [c(4, 'oro'), c(5, 'oro'), c(10, 'oro')], // 29
          [c(1, 'copa'), c(2, 'copa'), c(4, 'copa')], // 27
          [c(7, 'basto'), c(6, 'basto'), c(4, 'basto')], // 37
        ],
      });
      const d0 = applyAction(s2v2, { type: 'DECLARE_FLOR', seatId: 0 }).state;
      expect(applyAction(d0, { type: 'CON_FLOR_QUIERO', seatId: 1 }).state.teams[0].score).toBe(10);
      const d0Cf = applyAction(d0, { type: 'CONTRAFLOR', seatId: 1 }).state;
      expect(applyAction(d0Cf, { type: 'CON_FLOR_QUIERO', seatId: 0 }).state.teams[0].score).toBe(12);
    });

    it('en 3v3: 3v0 acredita 3 por turno hasta 9 pts y 3v1 suma base + 3*(4-2) pts; Flor acumulada cierra MATCH_OVER al instante', () => {
      // 3v0: Team 0 (0, 2, 4) tienen Flor, Team 1 no tiene
      const s3v0 = setupControlledTeamMatch({
        playerCount: 6,
        config: { withFlor: true, targetScore: 30 },
        hands: [
          [c(7, 'espada'), c(6, 'espada'), c(5, 'espada')], // 0 Flor
          [c(1, 'oro'), c(2, 'basto'), c(4, 'copa')], // 1
          [c(7, 'oro'), c(6, 'oro'), c(5, 'oro')], // 2 Flor
          [c(10, 'basto'), c(11, 'copa'), c(12, 'oro')], // 3
          [c(7, 'copa'), c(6, 'copa'), c(4, 'copa')], // 4 Flor
          [c(10, 'espada'), c(11, 'basto'), c(12, 'copa')], // 5
        ],
      });

      let cur = applyAction(s3v0, { type: 'DECLARE_FLOR', seatId: 0 }).state;
      expect(cur.teams[0].score).toBe(3);
      expect(cur.seats[2]?.hasDeclaredFlor).toBe(false);
      expect(cur.seats[4]?.hasDeclaredFlor).toBe(false);

      cur = applyAction(cur, { type: 'PLAY_CARD', seatId: 0, cardId: c(7, 'espada').id }).state;
      cur = applyAction(cur, { type: 'PLAY_CARD', seatId: 1, cardId: c(1, 'oro').id }).state;
      expect(cur.activeSeatId).toBe(2);
      expect(getLegalActions(cur).some((a) => a.type === 'DECLARE_FLOR')).toBe(true);
      cur = applyAction(cur, { type: 'DECLARE_FLOR', seatId: 2 }).state;
      expect(cur.teams[0].score).toBe(6);

      cur = applyAction(cur, { type: 'PLAY_CARD', seatId: 2, cardId: c(7, 'oro').id }).state;
      cur = applyAction(cur, { type: 'PLAY_CARD', seatId: 3, cardId: c(10, 'basto').id }).state;
      expect(cur.activeSeatId).toBe(4);
      cur = applyAction(cur, { type: 'DECLARE_FLOR', seatId: 4 }).state;
      expect(cur.teams[0].score).toBe(9);

      // 3v1: Team 0 (0,2,4) vs Seat 3 (34) + targetScore 15 inmediato con [6, 0] + 10 -> 15
      const s3v1 = setupControlledTeamMatch({
        playerCount: 6,
        config: { withFlor: true, targetScore: 15 },
        scores: [6, 0],
        hands: [
          [c(7, 'espada'), c(6, 'espada'), c(5, 'espada')], // 0 Flor 38
          [c(1, 'oro'), c(2, 'basto'), c(4, 'copa')], // 1
          [c(7, 'oro'), c(6, 'oro'), c(5, 'oro')], // 2 Flor 38
          [c(7, 'basto'), c(6, 'basto'), c(1, 'basto')], // 3 Flor 34
          [c(7, 'copa'), c(6, 'copa'), c(4, 'copa')], // 4 Flor 37
          [c(10, 'espada'), c(11, 'basto'), c(12, 'oro')], // 5
        ],
      });
      const d3v1 = applyAction(s3v1, { type: 'DECLARE_FLOR', seatId: 0 }).state;
      const ach3v1 = applyAction(d3v1, { type: 'CON_FLOR_ME_ACHICO', seatId: 3 }).state;
      // 6 + (4 + 3*(4-2)) = 16 -> clamped 15 -> MATCH_OVER
      expect(ach3v1.teams[0].score).toBe(15);
      expect(ach3v1.phase).toBe('MATCH_OVER');

      // También verificamos quiero y contraflor en 3v1 desde [0, 0] a 30
      const s3v1Full = setupControlledTeamMatch({
        playerCount: 6,
        config: { withFlor: true, targetScore: 30 },
        hands: [
          [c(7, 'espada'), c(6, 'espada'), c(5, 'espada')],
          [c(1, 'oro'), c(2, 'basto'), c(4, 'copa')],
          [c(7, 'oro'), c(6, 'oro'), c(5, 'oro')],
          [c(7, 'basto'), c(6, 'basto'), c(1, 'basto')],
          [c(7, 'copa'), c(6, 'copa'), c(4, 'copa')],
          [c(10, 'espada'), c(11, 'basto'), c(12, 'oro')],
        ],
      });
      const baseD = applyAction(s3v1Full, { type: 'DECLARE_FLOR', seatId: 0 }).state;
      expect(applyAction(baseD, { type: 'CON_FLOR_QUIERO', seatId: 3 }).state.teams[0].score).toBe(10);
      const cfD = applyAction(baseD, { type: 'CONTRAFLOR', seatId: 3 }).state;
      expect(applyAction(cfD, { type: 'CON_FLOR_QUIERO', seatId: 0 }).state.teams[0].score).toBe(12);
    });

    it('si un compañero con Flor ya se plegó al mazo, no cuenta ni en la respuesta ni en el acumulado', () => {
      const s = setupControlledTeamMatch({
        playerCount: 4,
        config: { withFlor: true, targetScore: 30 },
        manoSeatId: 0,
        hands: [
          [c(1, 'espada'), c(4, 'oro'), c(5, 'copa')], // 0 sin Flor
          [c(7, 'basto'), c(6, 'basto'), c(5, 'basto')], // 1 con Flor
          [c(7, 'oro'), c(6, 'oro'), c(5, 'oro')], // 2 compañero con Flor (se va al mazo)
          [c(7, 'copa'), c(6, 'copa'), c(5, 'copa')], // 3 rival con Flor
        ],
      });

      const cur = runActions(s, [
        { type: 'PLAY_CARD', seatId: 0, cardId: c(1, 'espada').id },
        { type: 'GO_TO_MAZO', seatId: 1 }, // seat 1 plegado -> queda oculto su flor
        { type: 'GO_TO_MAZO', seatId: 2 }, // seat 2 plegado antes del showdown
      ]).state;

      // Seat 3 declara Flor; Seat 1 y Seat 2 plegados no deben contar -> 3v0 (1 flor) = 3 pts
      const after3 = applyAction(cur, { type: 'DECLARE_FLOR', seatId: 3 }).state;
      expect(after3.flor.status).toBe('RESOLVED');
      expect(after3.teams[1].score).toBe(3);
    });
  });

  describe('2. Mazo individual (hasFolded) y Capitán humano en 2v2 y 3v3', () => {
    it('en 2v2: GO_TO_MAZO pliega solo al asiento actual, limpia su mano, expone hasFolded, lo saltea y termina al plegarse todo el equipo', () => {
      const s = setupControlledTeamMatch({
        playerCount: 4,
        config: { withFlor: false, targetScore: 15 },
        manoSeatId: 0,
        hands: [
          [c(4, 'espada'), c(5, 'copa'), c(6, 'basto')], // 0
          [c(1, 'espada'), c(2, 'oro'), c(3, 'basto')], // 1
          [c(12, 'espada'), c(11, 'oro'), c(10, 'copa')], // 2
          [c(4, 'oro'), c(5, 'basto'), c(6, 'copa')], // 3
        ],
      });

      const fold0 = applyAction(s, { type: 'GO_TO_MAZO', seatId: 0 });
      expect(fold0.state.phase).toBe('PLAYING');
      expect(fold0.state.seats[0]?.hasFolded).toBe(true);
      expect(fold0.state.seats[0]?.hand).toEqual([]);
      expect(fold0.state.activeSeatId).toBe(1);
      expect(fold0.events.some((e) => e.type === 'WENT_TO_MAZO' && e.points === 0)).toBe(true);

      const obs2 = toPlayerObservation(fold0.state, 2);
      expect(obs2.seats[0]?.hasFolded).toBe(true);
      expect(obs2.seats[0]?.cardsRemaining).toBe(0);

      // Juegan 1, 2, 3 -> termina baza 0 con 3 cartas (salteando a seat 0)
      const afterTrick0 = runActions(fold0.state, [
        { type: 'PLAY_CARD', seatId: 1, cardId: c(2, 'oro').id },
        { type: 'PLAY_CARD', seatId: 2, cardId: c(12, 'espada').id },
        { type: 'PLAY_CARD', seatId: 3, cardId: c(4, 'oro').id },
      ]).state;

      // Seat 1 ganó baza 0 (2 de Oro > 12 y 4), luego juega baza 1 y turno salta de 1 directo a 2 (saltea a 0)
      const nextTurn = applyAction(afterTrick0, {
        type: 'PLAY_CARD',
        seatId: 1,
        cardId: c(1, 'espada').id,
      }).state;
      expect(nextTurn.activeSeatId).toBe(2);

      // Si Seat 2 también va al mazo, todo Equipo 0 queda plegado -> HAND_OVER
      const endHand = applyAction(nextTurn, { type: 'GO_TO_MAZO', seatId: 2 });
      expect(endHand.state.phase).toBe('HAND_OVER');
      expect(endHand.state.handWinner).toBe(1);
      expect(endHand.events.some((e) => e.type === 'HAND_ENDED' && e.winnerTeam === 1)).toBe(true);
    });

    it('completa la baza al instante si se pliega el último asiento activo sin jugar y desempata parda sin Mano plegado', () => {
      // Último asiento de la baza se pliega en lugar de jugar carta -> cierra la baza inmediatamente
      const sLastFold = setupControlledTeamMatch({
        playerCount: 4,
        config: { withFlor: false },
        manoSeatId: 0,
        hands: [
          [c(4, 'espada'), c(5, 'copa'), c(6, 'basto')],
          [c(4, 'copa'), c(5, 'oro'), c(6, 'espada')],
          [c(12, 'espada'), c(11, 'oro'), c(10, 'copa')],
          [c(7, 'copa'), c(5, 'basto'), c(6, 'copa')],
        ],
      });

      const after3Plays = runActions(sLastFold, [
        { type: 'PLAY_CARD', seatId: 0, cardId: c(4, 'espada').id },
        { type: 'PLAY_CARD', seatId: 1, cardId: c(4, 'copa').id },
        { type: 'PLAY_CARD', seatId: 2, cardId: c(12, 'espada').id },
      ]).state;
      expect(after3Plays.activeSeatId).toBe(3);

      // Seat 3 va al mazo -> como 0, 1, 2 ya jugaron en baza 0 y Seat 3 ahora está plegado, completa baza 0
      const afterFold3 = applyAction(after3Plays, { type: 'GO_TO_MAZO', seatId: 3 }).state;
      expect(afterFold3.trickIndex).toBe(1);
      expect(afterFold3.tricks[0]?.winnerSeatId).toBe(2);
      expect(afterFold3.activeSeatId).toBe(2);

      // Parda con Mano plegado en baza 0: cede salida al siguiente activo (Seat 1)
      const sParda = setupControlledTeamMatch({
        playerCount: 4,
        config: { withFlor: false },
        manoSeatId: 0,
        hands: [
          [c(4, 'espada'), c(5, 'copa'), c(6, 'basto')],
          [c(12, 'copa'), c(5, 'oro'), c(6, 'espada')],
          [c(12, 'basto'), c(11, 'oro'), c(10, 'copa')],
          [c(7, 'copa'), c(5, 'basto'), c(6, 'copa')],
        ],
      });
      const pardaNext = runActions(sParda, [
        { type: 'GO_TO_MAZO', seatId: 0 }, // Mano se va al mazo
        { type: 'PLAY_CARD', seatId: 1, cardId: c(12, 'copa').id },
        { type: 'PLAY_CARD', seatId: 2, cardId: c(12, 'basto').id }, // empate equipo 1 vs equipo 0
        { type: 'PLAY_CARD', seatId: 3, cardId: c(7, 'copa').id },
      ]).state;
      expect(pardaNext.tricks[0]?.winnerTeam).toBe('TIE');
      expect(pardaNext.activeSeatId).toBe(1); // saltea al Mano (0) plegado y sale 1
    });

    it('Envido omite puntajes de asientos plegados y enruta al Pie rival activo', () => {
      const sEnvFallback = setupControlledTeamMatch({
        playerCount: 4,
        config: { withFlor: false },
        manoSeatId: 3, // Pies: seat 1 (Team 1) y seat 2 (Team 0)
        hands: [
          [c(1, 'oro'), c(10, 'copa'), c(11, 'basto')], // 0
          [c(7, 'basto'), c(6, 'basto'), c(5, 'basto')], // 1 (Pie 1 -> 33, se va al mazo)
          [c(7, 'oro'), c(6, 'oro'), c(4, 'oro')], // 2 (Pie 0 -> 33)
          [c(5, 'copa'), c(6, 'copa'), c(4, 'espada')], // 3 (Team 1 activo -> 31)
        ],
      });
      const beforeCall = runActions(sEnvFallback, [
        { type: 'PLAY_CARD', seatId: 3, cardId: c(4, 'espada').id },
        { type: 'PLAY_CARD', seatId: 0, cardId: c(1, 'oro').id },
        { type: 'GO_TO_MAZO', seatId: 1 }, // Pie 1 (seat 1) se va al mazo -> fallback activo en Team 1 es seat 3
      ]).state;
      const envCalled = applyAction(beforeCall, { type: 'CALL_ENVIDO', seatId: 2 }).state;
      expect(envCalled.activeSeatId).toBe(3); // enruta al rival activo (Seat 3) porque Seat 1 plegó
      const envAccepted = applyAction(envCalled, { type: 'ACCEPT_ENVIDO', seatId: 3 }).state;
      // Team 0 (33) > Team 1 (Seat 3: 31, Seat 1 plegado con 33 ignorado!)
      expect(envAccepted.teams[0].score).toBe(2);
    });

    it('en 2v2 y 3v3: rival CALL_TRUCO / RETRUCO / VALE_CUATRO enruta siempre al Asiento 0 incluso si Asiento 0 se plegó al mazo', () => {
      for (const playerCount of [4, 6] as const) {
        const hands: Hand3[] = Array.from({ length: playerCount }, () => [
          c(4, 'espada'),
          c(5, 'copa'),
          c(6, 'basto'),
        ]);
        const base = setupControlledTeamMatch({
          playerCount,
          config: { withFlor: false, allowTrucoOnFourInThird: false },
          manoSeatId: 0,
          hands,
        });

        // Seat 0 se pliega en Baza 0, pero quedan compañeros activos (2, y 4 en 3v3)
        const afterFold0 = applyAction(base, { type: 'GO_TO_MAZO', seatId: 0 }).state;
        expect(afterFold0.seats[0]?.hasFolded).toBe(true);
        expect(afterFold0.activeSeatId).toBe(1);

        // Seat 1 (rival) canta Truco -> responde Seat 0 (Capitán humano) aunque esté plegado!
        const truco = applyAction(afterFold0, { type: 'CALL_TRUCO', seatId: 1 }).state;
        expect(truco.phase).toBe('AWAITING_TRUCO_RESPONSE');
        expect(truco.activeSeatId).toBe(0);
        expect(truco.truco.pendingResponderSeatId).toBe(0);

        const legalSeat0 = getLegalActions(truco);
        expect(legalSeat0.some((a) => a.type === 'ACCEPT_TRUCO' && a.seatId === 0)).toBe(true);
        expect(legalSeat0.some((a) => a.type === 'REJECT_TRUCO' && a.seatId === 0)).toBe(true);
        expect(legalSeat0.some((a) => a.type === 'CALL_RETRUCO' && a.seatId === 0)).toBe(true);

        // Capitán humano (Seat 0) sube a Retruco -> pasa a Seat 1; Seat 1 sube a Vale Cuatro -> vuelve a Seat 0!
        const retruco = applyAction(truco, { type: 'CALL_RETRUCO', seatId: 0 }).state;
        expect(retruco.activeSeatId).toBe(1);
        const valeCuatro = applyAction(retruco, { type: 'CALL_VALE_CUATRO', seatId: 1 }).state;
        expect(valeCuatro.activeSeatId).toBe(0);

        // Aceptar retoma playTurnSeatId activo (Seat 1, salteando Seat 0 plegado)
        const acceptedVc = applyAction(valeCuatro, { type: 'ACCEPT_TRUCO', seatId: 0 }).state;
        expect(acceptedVc.phase).toBe('PLAYING');
        expect(acceptedVc.activeSeatId).toBe(1);
        expect(acceptedVc.truco.level).toBe(3);
      }

      // Verificar cobertura de fallback cuando hay un compañero con 4 en 3ra pero Asiento 0 está plegado
      const s4In3 = setupControlledTeamMatch({
        playerCount: 4,
        config: { withFlor: false, allowTrucoOnFourInThird: false },
        manoSeatId: 0,
        hands: [
          [c(1, 'espada'), c(1, 'basto'), c(4, 'espada')],
          [c(7, 'espada'), c(5, 'copa'), c(12, 'espada')],
          [c(3, 'espada'), c(2, 'oro'), c(5, 'oro')],
          [c(6, 'espada'), c(6, 'oro'), c(5, 'basto')],
        ],
      });
      const foldedAtTrick2 = runActions(s4In3, [
        { type: 'GO_TO_MAZO', seatId: 0 },
        { type: 'PLAY_CARD', seatId: 1, cardId: c(7, 'espada').id },
        { type: 'PLAY_CARD', seatId: 2, cardId: c(3, 'espada').id },
        { type: 'PLAY_CARD', seatId: 3, cardId: c(6, 'espada').id },
        // Seat 1 ganó Baza 0 -> sale Seat 1 en Baza 1; Seat 2 (2 de Oro) gana Baza 1 -> sale Seat 2 en Baza 2
        { type: 'PLAY_CARD', seatId: 1, cardId: c(5, 'copa').id },
        { type: 'PLAY_CARD', seatId: 2, cardId: c(2, 'oro').id },
        { type: 'PLAY_CARD', seatId: 3, cardId: c(6, 'oro').id },
        { type: 'PLAY_CARD', seatId: 2, cardId: c(5, 'oro').id },
        { type: 'CALL_TRUCO', seatId: 3 },
      ]).state;
      // Seat 0 está plegado (hand vacío): puede aceptar/rechazar y subir sin quedar falsamente bloqueado
      expect(foldedAtTrick2.trickIndex).toBe(2);
      expect(foldedAtTrick2.activeSeatId).toBe(0);
      expect(getLegalActions(foldedAtTrick2).some((a) => a.type === 'CALL_RETRUCO')).toBe(true);
    });

    it('en 3v3: GO_TO_MAZO individual saltea plegados en ronda de 6 y cierra mano recién al plegarse los 3 compañeros', () => {
      const s = setupControlledTeamMatch({
        playerCount: 6,
        config: { withFlor: false, targetScore: 30 },
        manoSeatId: 0,
        hands: [
          [c(4, 'espada'), c(5, 'copa'), c(6, 'basto')], // 0 (Team 0)
          [c(1, 'espada'), c(2, 'oro'), c(3, 'basto')], // 1 (Team 1)
          [c(12, 'espada'), c(11, 'oro'), c(10, 'copa')], // 2 (Team 0)
          [c(4, 'oro'), c(5, 'basto'), c(6, 'copa')], // 3 (Team 1)
          [c(7, 'oro'), c(7, 'copa'), c(11, 'espada')], // 4 (Team 0)
          [c(10, 'oro'), c(11, 'basto'), c(12, 'copa')], // 5 (Team 1)
        ],
      });

      const fold0 = applyAction(s, { type: 'GO_TO_MAZO', seatId: 0 }).state;
      expect(fold0.phase).toBe('PLAYING');
      expect(fold0.seats[0]?.hasFolded).toBe(true);
      expect(fold0.activeSeatId).toBe(1);

      // 1 juega -> 2 se pliega (quedan activos 4 en Equipo 0 -> sigue PLAYING!)
      const p1 = applyAction(fold0, { type: 'PLAY_CARD', seatId: 1, cardId: c(1, 'espada').id }).state;
      expect(p1.activeSeatId).toBe(2);
      const fold2 = applyAction(p1, { type: 'GO_TO_MAZO', seatId: 2 }).state;
      expect(fold2.phase).toBe('PLAYING');
      expect(fold2.seats[2]?.hasFolded).toBe(true);
      expect(fold2.activeSeatId).toBe(3);

      // 3 juega -> 4 (último de Equipo 0) se pliega -> HAND_OVER
      const p3 = applyAction(fold2, { type: 'PLAY_CARD', seatId: 3, cardId: c(4, 'oro').id }).state;
      expect(p3.activeSeatId).toBe(4);
      const fold4 = applyAction(p3, { type: 'GO_TO_MAZO', seatId: 4 }).state;
      expect(fold4.phase).toBe('HAND_OVER');
      expect(fold4.handWinner).toBe(1);
    });

    it('ejercita helpers de desempate en scoring cuando todos están plegados (cobertura defensiva)', () => {
      const dummyHand = [c(1, 'espada'), c(2, 'oro'), c(3, 'copa')] as const;
      const allFoldedSeats: SeatState[] = [0, 1, 2, 3].map((seatId) => ({
        seatId,
        teamId: (seatId % 2) as 0 | 1,
        initialHand: dummyHand,
        hand: [],
        cardsPlayed: [],
        declaredEnvido: null,
        declaredFlor: null,
        saidSonBuenas: false,
        envidoPoints: null,
        hasDeclaredFlor: false,
        hasFolded: true,
      }));
      expect(getFirstActiveSeatFrom(2, allFoldedSeats)).toBe(2);
      expect(getOpposingTeamPieSeat(0, 0, allFoldedSeats)).toBe(1);
      expect(getTrucoResponderSeat(0, allFoldedSeats)).toBe(1);
      expect(getTrucoResponderSeat(1, allFoldedSeats)).toBe(0);
    });
  });

  describe('3. Sincronización de IA (fast-sim, trimPublicAiEvents) e higiene Sprint 4', () => {
    it('fast-sim respeta hasFolded, cierre de baza al plegarse y Capitán humano', () => {
      const base = setupControlledTeamMatch({
        playerCount: 4,
        config: { withFlor: false },
        manoSeatId: 0,
        hands: [
          [c(4, 'espada'), c(5, 'copa'), c(6, 'basto')],
          [c(7, 'espada'), c(7, 'oro'), c(5, 'oro')],
          [c(12, 'espada'), c(11, 'oro'), c(10, 'copa')],
          [c(6, 'oro'), c(6, 'copa'), c(4, 'basto')],
        ],
      });

      const afterFold0AndPlay = runActions(base, [
        { type: 'GO_TO_MAZO', seatId: 0 },
        { type: 'PLAY_CARD', seatId: 1, cardId: c(7, 'espada').id },
      ]).state;

      const obs2 = toPlayerObservation(afterFold0AndPlay, 2);
      const sampled = new Map<number, readonly number[]>([
        [0, []],
        [1, [12, 23]],
        [3, [14, 15, 31]],
      ]);
      const sim = createFastSimFromObservation(obs2, sampled);
      expect(sim.folded).toEqual([true, false, false, false]);

      // Seat 2 juega y Seat 3 se va al mazo -> completa baza en fast-sim
      stepFastSim(sim, { kind: 'PLAY', cardIdx: sim.hands[2]![0]! });
      expect(sim.activeSeatId).toBe(3);
      stepFastSim(sim, { kind: 'MAZO' });
      expect(sim.trickIndex).toBe(1);
      // Seat 1 jugó 7 de espada (str 12) > Seat 2 12 de espada (str 7) -> gana y sale Seat 1
      expect(sim.activeSeatId).toBe(1);

      // Seat 1 canta Truco -> fast-sim enruta al Capitán humano (Seat 0) aunque folded[0] === true
      stepFastSim(sim, { kind: 'CALL_TRUCO', level: 1 });
      expect(sim.phase).toBe('AWAITING_TRUCO_RESPONSE');
      expect(sim.activeSeatId).toBe(0);
    });

    it('trimPublicAiEvents recorta partidas largas a las últimas manos manteniendo POINTS_AWARDED previos', () => {
      expect(trimPublicAiEvents([], 10)).toEqual([]);

      const events = Array.from({ length: 15 }, (_, idx) => {
        const handNumber = idx + 1;
        return [
          { type: 'HAND_STARTED' as const, handNumber, manoSeatId: idx % 2 },
          {
            type: 'POINTS_AWARDED' as const,
            teamId: (idx % 2) as 0 | 1,
            points: 2,
            newScore: handNumber,
            reason: 'HAND' as const,
          },
        ];
      }).flat();

      const trimmed = trimPublicAiEvents(events, 4);
      const handStarts = trimmed.filter((e) => e.type === 'HAND_STARTED');
      expect(handStarts).toHaveLength(4);
      expect(handStarts[0]).toEqual({ type: 'HAND_STARTED', handNumber: 12, manoSeatId: 1 });
      // Preserva últimos POINTS_AWARDED previos al corte para no perder el score acumulado en opponent-model
      expect(trimmed[0]?.type).toBe('POINTS_AWARDED');
      expect(trimmed[1]?.type).toBe('POINTS_AWARDED');
    });

    it('persiste quickMatchPlayerCount en preferencias y respaldo manteniendo compatibilidad legacy', async () => {
      const adapter = createMemoryStorageAdapter();
      await savePreferences(adapter, {
        ...DEFAULT_PREFERENCES,
        quickMatchPlayerCount: 6,
      });
      const loaded = await loadPreferences(adapter);
      expect(loaded.quickMatchPlayerCount).toBe(6);

      const exported = await exportBackupJson(adapter);
      expect(exported.payload.preferences.quickMatchPlayerCount).toBe(6);

      const fresh = createMemoryStorageAdapter();
      const imp = await importBackupJson(fresh, exported.json);
      expect(imp.ok).toBe(true);
      expect((await loadPreferences(fresh)).quickMatchPlayerCount).toBe(6);

      // Backup legacy sin quickMatchPlayerCount debe importar limpiamente con default 2
      const legacyParsed = JSON.parse(exported.json) as {
        preferences: Record<string, unknown>;
      };
      delete legacyParsed.preferences.quickMatchPlayerCount;
      const legacyAdapter = createMemoryStorageAdapter();
      const legacyImp = await importBackupJson(legacyAdapter, JSON.stringify(legacyParsed));
      expect(legacyImp.ok).toBe(true);
      expect((await loadPreferences(legacyAdapter)).quickMatchPlayerCount).toBe(2);
    });

    it('escapeHtml centralizado escapa caracteres críticos y TutorialController expone allowedHumanActions', () => {
      expect(escapeHtml(`<a href="x&y">'test'</a>`)).toBe(
        '&lt;a href=&quot;x&amp;y&quot;&gt;&#39;test&#39;&lt;/a&gt;',
      );

      const tut = new TutorialController();
      tut.start();
      // En Mano 1 inicial, el rival (manoSeatId=1) juega primero, luego al turno humano solo se permite 3_oro
      const stepBot = tut.stepScriptedBot();
      expect(stepBot).not.toBeNull();
      const prompt = tut.getCoachPrompt();
      const expectedAction: Action = { type: 'PLAY_CARD', seatId: 0, cardId: '3_oro' };
      expect(prompt.allowedHumanActions).toEqual([expectedAction]);
    });
  });
});
