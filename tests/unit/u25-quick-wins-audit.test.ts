import { describe, expect, it } from 'vitest';
import {
  MatchState,
  RulesConfig,
  TrickState,
  applyAction,
  createMatch,
  createMulberry32,
  toPlayerObservation,
} from '../../src/engine/index.js';
import {
  createAiAgent,
  decideTeamEnvido,
  getDifficultySpec,
  getPartnerSignalBonus,
  normalizePicaPicaDuelFor1v1,
  resolveEffectivePersonality,
  toPublicAiEvents,
} from '../../src/ai/index.js';
import { createInitialLeagueState, sanitizeDisplayName } from '../../src/competition/index.js';
import {
  createMemoryStorageAdapter,
  exportBackupJson,
  importBackupJson,
  isValidH2HMap,
  migrateLeagueState,
  saveLeagueState,
  validateBackupPayload,
} from '../../src/storage/index.js';
import { getVisibleActionButtons } from '../../src/ui/event-formatter.js';
import {
  formatCompactScoreText,
  formatCriolloTeamScore,
  formatUltraCompactScoreText,
} from '../../src/ui/matchsticks-svg.js';
import { isCriticalMazo } from '../../src/ui/modals.js';
import { sanitizeScorerTeamName } from '../../src/ui/scorer-view.js';
import { getTrucoStakeBadge, renderTeamTrickColumn } from '../../src/ui/table-view.js';
import { c, Hand3, runActions } from './helpers.js';

function setupControlledMatch(options: {
  playerCount: 2 | 4 | 6;
  config?: Partial<RulesConfig>;
  hands: readonly Hand3[];
  scores?: readonly [number, number];
  manoSeatId?: number;
  seed?: number;
}): MatchState {
  const { state } = createMatch(
    { playerCount: options.playerCount, ...options.config },
    options.seed ?? 777,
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

describe('U-25: Auditoría Bloque 1 (Quick Wins)', () => {
  it('Punto 1 (XSS & Prototype Pollution): sanitiza nombres y rechaza claves __proto__/constructor/prototype', async () => {
    expect(sanitizeDisplayName('  <svg onload=alert(1)>Gaucho</svg>  ')).toBe(
      'svg onload=alert(1)Gauch',
    );
    expect(sanitizeDisplayName('<><>')).toBe('Vos');
    expect(sanitizeScorerTeamName('<img src=x onerror=1>Los Pibes', 'Nosotros')).toBe(
      'img src=x onerro',
    );
    expect(sanitizeScorerTeamName('<<<>>>', 'Ellos')).toBe('Ellos');

    const adapter = createMemoryStorageAdapter();
    const initialLeague = createInitialLeagueState(12345, 1_700_000_000_000);
    await saveLeagueState(adapter, initialLeague);

    const exported = await exportBackupJson(adapter, new Date(2026, 11, 2));
    const baseLeagueJson = JSON.stringify(exported.payload.league);

    // Inject literal "__proto__" own-property via raw JSON string
    const protoLastOppJson = baseLeagueJson.replace(
      '"lastOpponentByPlayerId":{}',
      '"lastOpponentByPlayerId":{"__proto__":"bot_01"}',
    );
    expect(protoLastOppJson).toContain('"__proto__"');
    const parsedProtoLeague = JSON.parse(protoLastOppJson) as unknown;
    expect(migrateLeagueState(parsedProtoLeague)).toBeNull();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    const constructorH2hJson = baseLeagueJson.replace(
      '"h2h":{}',
      '"h2h":{"bot_01|constructor":{"a":1,"b":0}}',
    );
    expect(constructorH2hJson).toContain('bot_01|constructor');
    expect(migrateLeagueState(JSON.parse(constructorH2hJson))).toBeNull();
    expect(isValidH2HMap(JSON.parse('{ "__proto__|zzz": { "a": 1, "b": 0 } }'))).toBe(false);
    expect(isValidH2HMap(JSON.parse('{ "aaa|prototype": { "a": 1, "b": 0 } }'))).toBe(false);

    // Full backup import rejects prototype-pollution payloads without touching existing data
    const poisonedBackup = exported.json.replace(
      '"exportedAt":',
      '"__proto__": { "polluted": true }, "exportedAt":',
    );
    expect(validateBackupPayload(JSON.parse(poisonedBackup)).ok).toBe(false);
    const importRes = await importBackupJson(adapter, poisonedBackup);
    expect(importRes.ok).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('Punto 2 (Fix 3v3 Comp. 4): clasifica seatId=4 en Equipo 0 (Nosotros) sin marcarlo is-loser al ganar Nos', () => {
    const wonByUsTrick: TrickState = {
      plays: [
        { seatId: 0, card: c(4, 'copa') },
        { seatId: 1, card: c(7, 'copa') },
        { seatId: 2, card: c(5, 'basto') },
        { seatId: 3, card: c(12, 'oro') },
        { seatId: 4, card: c(1, 'espada') },
        { seatId: 5, card: c(3, 'copa') },
      ],
      winnerTeam: 0,
      winnerSeatId: 4,
    };

    const htmlUsWon = renderTeamTrickColumn(wonByUsTrick, 0, false, null, 6, false);
    const slot4Match = htmlUsWon.match(/data-seat-slot="4"[\s\S]*?<\/div>\s*<span class="trick-quad-tag">C4<\/span>/);
    expect(slot4Match).not.toBeNull();
    expect(slot4Match![0]).toContain('is-winner');
    expect(slot4Match![0]).not.toContain('is-loser');
    expect(slot4Match![0]).toContain('aria-label="Comp. 4 jugó 1 de Espada"');

    // Even when seat 0 wins the trick for Team 0, seat 4 (teammate) must NOT have is-loser
    const wonBySeat0Trick: TrickState = {
      ...wonByUsTrick,
      plays: [
        { seatId: 0, card: c(1, 'espada') },
        { seatId: 1, card: c(7, 'copa') },
        { seatId: 2, card: c(5, 'basto') },
        { seatId: 3, card: c(12, 'oro') },
        { seatId: 4, card: c(4, 'copa') },
        { seatId: 5, card: c(3, 'copa') },
      ],
      winnerTeam: 0,
      winnerSeatId: 0,
    };
    const htmlSeat0Won = renderTeamTrickColumn(wonBySeat0Trick, 0, false, null, 6, false);
    const slot4Teammate = htmlSeat0Won.match(
      /data-seat-slot="4"[\s\S]*?<\/div>\s*<span class="trick-quad-tag">C4<\/span>/,
    );
    const slot5Rival = htmlSeat0Won.match(
      /data-seat-slot="5"[\s\S]*?<\/div>\s*<span class="trick-quad-tag">R5<\/span>/,
    );
    expect(slot4Teammate![0]).not.toContain('is-loser');
    expect(slot5Rival![0]).toContain('is-loser');

    // Conversely, when Team 1 wins the trick, seat 4 MUST be marked is-loser
    const wonByThemTrick: TrickState = {
      ...wonBySeat0Trick,
      winnerTeam: 1,
      winnerSeatId: 5,
    };
    const htmlThemWon = renderTeamTrickColumn(wonByThemTrick, 0, false, null, 6, false);
    const slot4Lost = htmlThemWon.match(
      /data-seat-slot="4"[\s\S]*?<\/div>\s*<span class="trick-quad-tag">C4<\/span>/,
    );
    expect(slot4Lost![0]).toContain('is-loser');
  });

  it('Punto 4a (decideTeamEnvido Math.max): Pie con 4 acepta por buen_envido del compañero, y Pie con 28 no alucina 32 ni tira Falta Envido', () => {
    const spec = getDifficultySpec('experto'); // level 5, temperature 0.08
    const profile = resolveEffectivePersonality('equilibrado', 1, 1); // callThresholdShift = 0
    const signalWithBuenEnvido = getPartnerSignalBonus(['buen_envido']);
    expect(signalWithBuenEnvido.partnerEnvidoEstimate).toBe(28.5);

    // Escenario A: Pie (seat 2) tiene solo 4 de Envido [4 copa, 10 oro, 11 basto], rival (seat 3) cantó Envido
    const lowPieState = setupControlledMatch({
      playerCount: 4,
      config: { targetScore: 30, withFlor: false },
      manoSeatId: 0,
      hands: [
        [c(7, 'espada'), c(6, 'espada'), c(12, 'copa')], // Compañero (seat 0): 33 de Envido
        [c(5, 'copa'), c(10, 'espada'), c(12, 'oro')],
        [c(4, 'copa'), c(10, 'oro'), c(11, 'basto')], // Pie propio (seat 2): 4 de Envido
        [c(7, 'oro'), c(5, 'oro'), c(11, 'copa')], // Pie rival (seat 3): 32 de Envido
      ],
    });
    const afterTwoPlays = runActions(lowPieState, [
      { type: 'PLAY_CARD', seatId: 0, cardId: c(12, 'copa').id },
      { type: 'PLAY_CARD', seatId: 1, cardId: c(5, 'copa').id },
      { type: 'PLAY_CARD', seatId: 2, cardId: c(4, 'copa').id },
      { type: 'CALL_ENVIDO', seatId: 3 },
    ]).state;
    // Responder al Envido rival (en 2v2 responde seat 0 o seat 2 según turno; verifiquemos sobre el respondedor con 4 de envido)
    const lowRespState = setupControlledMatch({
      playerCount: 4,
      config: { targetScore: 30, withFlor: false },
      manoSeatId: 1, // Mano=1 -> Pies son seat 3 (equipo 1) y seat 0 (equipo 0)
      hands: [
        [c(4, 'copa'), c(10, 'oro'), c(11, 'basto')], // Seat 0 (Pie equipo 0): 4 de Envido
        [c(5, 'copa'), c(10, 'espada'), c(12, 'oro')],
        [c(7, 'espada'), c(6, 'espada'), c(12, 'copa')], // Seat 2 (compañero): 33 -> señó buen_envido
        [c(7, 'oro'), c(5, 'oro'), c(11, 'copa')],
      ],
    });
    void afterTwoPlays;
    const awaitingEnvidoOnLowPie = runActions(lowPieState, [
      { type: 'PLAY_CARD', seatId: 0, cardId: c(12, 'copa').id },
      { type: 'PLAY_CARD', seatId: 1, cardId: c(5, 'copa').id },
    ]).state;
    // Seat 2 (Pie con 4 de envido) está por actuar en PLAYING: con buen_envido del compañero debe cantar Envido
    const openObs = toPlayerObservation(awaitingEnvidoOnLowPie, 2);
    const openDecision = decideTeamEnvido(
      openObs,
      openObs.legalActions,
      spec,
      profile,
      signalWithBuenEnvido,
      () => 0.5,
    );
    expect(openDecision?.type).toBe('CALL_ENVIDO');

    // Y si el rival (seat 3) abre Envido contra nuestro Pie con 4 (seat 0 con mano=1), con seña buen_envido NO foldea
    const rivalCalledEnvido = runActions(lowRespState, [
      { type: 'PLAY_CARD', seatId: 1, cardId: c(5, 'copa').id },
      { type: 'PLAY_CARD', seatId: 2, cardId: c(12, 'copa').id },
      { type: 'CALL_ENVIDO', seatId: 3 },
    ]).state;
    expect(rivalCalledEnvido.activeSeatId).toBe(0);
    const defendObs = toPlayerObservation(rivalCalledEnvido, 0);
    const withoutSignal = decideTeamEnvido(
      defendObs,
      defendObs.legalActions,
      spec,
      profile,
      getPartnerSignalBonus([]),
      () => 0.5,
    );
    const withSignal = decideTeamEnvido(
      defendObs,
      defendObs.legalActions,
      spec,
      profile,
      signalWithBuenEnvido,
      () => 0.5,
    );
    expect(withoutSignal?.type).toBe('REJECT_ENVIDO');
    expect(['ACCEPT_ENVIDO', 'CALL_ENVIDO']).toContain(withSignal?.type);

    // Escenario B: Pie (seat 2) tiene 28 de Envido [7 copa, 1 copa, 10 basto] + compañero señó buen_envido.
    // Antes (28 + 4 = 32 >= 31.5) mandaba CALL_FALTA_ENVIDO suicida; ahora Math.max(28, 28.5) = 28.5 -> CALL_ENVIDO.
    const pie28State = setupControlledMatch({
      playerCount: 4,
      config: { targetScore: 30, withFlor: false },
      scores: [4, 4],
      manoSeatId: 0,
      hands: [
        [c(7, 'espada'), c(1, 'espada'), c(12, 'copa')], // 28
        [c(5, 'copa'), c(10, 'espada'), c(12, 'oro')],
        [c(7, 'copa'), c(1, 'copa'), c(10, 'basto')], // Pie seat 2: 28 de Envido
        [c(7, 'oro'), c(6, 'oro'), c(11, 'copa')],
      ],
    });
    const pie28Turn = runActions(pie28State, [
      { type: 'PLAY_CARD', seatId: 0, cardId: c(12, 'copa').id },
      { type: 'PLAY_CARD', seatId: 1, cardId: c(5, 'copa').id },
    ]).state;
    const pie28Obs = toPlayerObservation(pie28Turn, 2);
    const rng = createMulberry32(99);
    for (let trial = 0; trial < 30; trial += 1) {
      const dec = decideTeamEnvido(
        pie28Obs,
        pie28Obs.legalActions,
        spec,
        profile,
        signalWithBuenEnvido,
        rng,
      );
      expect(dec?.type).not.toBe('CALL_FALTA_ENVIDO');
      expect(dec?.type).toBe('CALL_ENVIDO');
    }
  });

  it('Punto 4b (PICA_PICA 1v1/ISMCTS): normaliza duelo activo a 2 asientos con cartas muertas previas y mantiene Zero-Cheating', () => {
    // Partida 3v3 en puntaje 6-5: al cerrar Mano 1 (Redondo) e iniciar Mano 2 entra en PICA_PICA
    const hand1 = setupControlledMatch({
      playerCount: 6,
      config: { targetScore: 30, withFlor: false },
      scores: [6, 5],
      manoSeatId: 0,
      hands: [
        [c(1, 'espada'), c(1, 'basto'), c(4, 'copa')],
        [c(4, 'oro'), c(5, 'oro'), c(6, 'oro')],
        [c(7, 'espada'), c(3, 'oro'), c(2, 'copa')],
        [c(4, 'basto'), c(5, 'basto'), c(6, 'basto')],
        [c(7, 'oro'), c(3, 'espada'), c(2, 'oro')],
        [c(4, 'espada'), c(5, 'espada'), c(6, 'espada')],
      ],
    });

    // seat 1 va al mazo o jugamos 2 bazas rápidas para ir a HAND_OVER y abrir Mano 2 (PICA_PICA)
    let cur = hand1;
    const history = [];
    while (cur.phase !== 'HAND_OVER') {
      const s = cur.activeSeatId!;
      const step = applyAction(cur, {
        type: 'PLAY_CARD',
        seatId: s,
        cardId: cur.seats[s]!.hand[0]!.id,
      });
      history.push(...toPublicAiEvents(step.events));
      cur = step.state;
    }
    const nextHandStep = applyAction(cur, { type: 'START_NEXT_HAND' });
    history.push(...toPublicAiEvents(nextHandStep.events));
    let picaState = nextHandStep.state;
    expect(picaState.handMode).toBe('PICA_PICA');
    expect(picaState.picaPica?.activeDuelIndex).toBe(0);

    // Completamos el Duelo 0 (asientos 0 vs 3) jugando cartas para pasar al Duelo 1 (asientos 2 vs 5)
    while (picaState.picaPica?.activeDuelIndex === 0 && picaState.phase !== 'HAND_OVER') {
      const s = picaState.activeSeatId!;
      const step = applyAction(picaState, {
        type: 'PLAY_CARD',
        seatId: s,
        cardId: picaState.seats[s]!.hand[0]!.id,
      });
      history.push(...toPublicAiEvents(step.events));
      picaState = step.state;
    }
    expect(picaState.picaPica?.activeDuelIndex).toBe(1);
    const activeSeat = picaState.activeSeatId!;
    expect([2, 5]).toContain(activeSeat);

    const obsDuel1 = toPlayerObservation(picaState, activeSeat);
    const normalized = normalizePicaPicaDuelFor1v1(obsDuel1, history);
    expect(normalized).not.toBeNull();
    expect(normalized!.localObs.config.playerCount).toBe(2);
    expect(normalized!.localObs.config.isPicaPicaDuel).toBe(true);
    expect(normalized!.localObs.seats).toHaveLength(2);
    expect(normalized!.extraDeadCards.length).toBeGreaterThanOrEqual(4);

    // El agente Experto (ISMCTS + BeliefTracker + EndgameSolver) devuelve una acción global legal para activeSeat
    const agent = createAiAgent({ difficulty: 'experto', personality: 'equilibrado' });
    const chosen = agent.decide(obsDuel1, { seed: 2026, matchHistoryEvents: history });
    expect('seatId' in chosen ? chosen.seatId : activeSeat).toBe(activeSeat);
    expect(
      obsDuel1.legalActions.some((a) => JSON.stringify(a) === JSON.stringify(chosen)),
    ).toBe(true);
  });

  it('Puntos 3 y 5: formato criollo compacto (14M / 3B), chip de Quiero, isCriticalMazo y desdoble F/A', () => {
    expect(formatCriolloTeamScore(0, 30)).toBe('0M');
    expect(formatCriolloTeamScore(14, 30)).toBe('14M');
    expect(formatCriolloTeamScore(15, 30)).toBe('0B');
    expect(formatCriolloTeamScore(18, 30)).toBe('3B');
    expect(
      formatCompactScoreText(
        [
          { id: 0, score: 14 },
          { id: 1, score: 18 },
        ],
        30,
        ['Nosotros', 'Ellos'],
      ),
    ).toBe('Nosotros 14M · Ellos 3B');
    expect(
      formatUltraCompactScoreText(
        [
          { id: 0, score: 14 },
          { id: 1, score: 18 },
        ],
        ['Nosotros', 'Ellos'],
        30,
      ),
    ).toBe('Nos 14M · Ell 3B');

    // Stake + Quiero owner badge + Mazo criticality
    const base1v1 = setupControlledMatch({
      playerCount: 2,
      config: { targetScore: 30, withFlor: false, mazoPrimeraValeDos: true },
      hands: [
        [c(1, 'espada'), c(7, 'oro'), c(4, 'copa')],
        [c(3, 'espada'), c(2, 'basto'), c(5, 'oro')],
      ],
      manoSeatId: 0,
      scores: [10, 12],
    });

    // En 1.ª baza con Envido abierto y mazoPrimeraValeDos -> mazo es crítico (entrega 2 pts)
    expect(isCriticalMazo(toPlayerObservation(base1v1, 0))).toBe(true);

    // Tras cantar Truco (seat 0) y aceptar IA (seat 1 -> quieroOwner = 1), jugamos Baza 1
    const afterBaza1 = runActions(base1v1, [
      { type: 'CALL_TRUCO', seatId: 0 },
      { type: 'ACCEPT_TRUCO', seatId: 1 },
      { type: 'PLAY_CARD', seatId: 0, cardId: c(1, 'espada').id },
      { type: 'PLAY_CARD', seatId: 1, cardId: c(5, 'oro').id },
    ]).state;
    const obsBaza2 = toPlayerObservation(afterBaza1, 0);
    expect(getTrucoStakeBadge(obsBaza2)).toBe('Truco · 2 pts · Quiero: IA');
    // En 2.ª baza con rival en 12/30 (+2 = 14 < 30), Mazo NO es crítico -> doble toque inline sin modal
    expect(isCriticalMazo(obsBaza2)).toBe(false);

    // Pero si el rival está en 28/30 (+2 = 30), Mazo define el partido -> SÍ es crítico
    const matchPointState: MatchState = {
      ...afterBaza1,
      teams: [
        { id: 0, score: 20 },
        { id: 1, score: 28 },
      ],
    };
    expect(isCriticalMazo(toPlayerObservation(matchPointState, 0))).toBe(true);

    // Desdoble de atajos: CALL_FALTA_ENVIDO -> 'F', CONTRAFLOR_RESTO -> 'A'
    const buttons = getVisibleActionButtons([
      { type: 'CALL_FALTA_ENVIDO', seatId: 0 },
      { type: 'CONTRAFLOR_RESTO', seatId: 0 },
    ]);
    expect(buttons.find((b) => b.action.type === 'CALL_FALTA_ENVIDO')?.shortcut).toBe('F');
    expect(buttons.find((b) => b.action.type === 'CONTRAFLOR_RESTO')?.shortcut).toBe('A');
  });
});
