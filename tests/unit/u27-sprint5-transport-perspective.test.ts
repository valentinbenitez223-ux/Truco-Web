import { describe, expect, it } from 'vitest';
import {
  applyAction,
  createMatch,
  getLegalActions,
  getOpposingTeamPieSeat,
  getTrucoResponderSeat,
  MatchState,
  RulesConfig,
  SeatId,
  toPlayerObservation,
} from '../../src/engine/index.js';
import {
  cardIdToIndex,
  createFastSimFromObservation,
  stepFastSim,
} from '../../src/ai/index.js';
import {
  ActiveMatchSnapshot,
  createEmptyStats,
  createMemoryStorageAdapter,
  DEFAULT_PREFERENCES,
  exportBackupJson,
  importBackupJson,
  loadActiveMatchSnapshot,
  loadPreferences,
  sanitizeRulesConfig,
  saveActiveMatchSnapshot,
  savePreferences,
  STORAGE_SCHEMA_VERSION,
  validateBackupPayload,
} from '../../src/storage/index.js';
import {
  LocalMatchTransport,
  MatchTransport,
  TransportUpdate,
} from '../../src/transport/index.js';
import {
  formatDomainEvents,
  formatPendingBanner,
  getSeatActorName,
  getTeamActorName,
} from '../../src/ui/event-formatter.js';
import { renderMatchOverView } from '../../src/ui/match-over-view.js';
import { isCriticalMazo, renderModal } from '../../src/ui/modals.js';
import {
  getOpposingViewerTeamId,
  getRelativeOffset,
  getRelativeScores,
  getRelativeTeams,
  getSeatAtRelativeOffset,
  getTableSeatLayout,
  getViewerTeamId,
} from '../../src/ui/perspective.js';
import { getTrucoStakeBadge, renderTableView } from '../../src/ui/table-view.js';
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
    options.seed ?? 5150,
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

function createStubHtmlContainer(): HTMLElement {
  return {
    innerHTML: '',
    querySelector: () => null,
    querySelectorAll: () => [],
  } as unknown as HTMLElement;
}

function createNoopTableCallbacks() {
  return {
    onAction: () => undefined,
    onPlayCardDrag: () => undefined,
    onOpenMazoConfirm: () => undefined,
    onRequestMazo: () => undefined,
    onAdvanceHandFromFelt: () => undefined,
    onSkipMatchOver: () => undefined,
    onToggleMute: () => undefined,
    onOpenHelp: () => undefined,
    onOpenSettings: () => undefined,
    onOpenScoreboard: () => undefined,
    onSkipShowdown: () => undefined,
    onExitTutorial: () => undefined,
    onToggleSignalsPopover: () => undefined,
    onSendTeamSignal: () => undefined,
  };
}

describe('U-27: Sprint 5 — trucoResponderMode, Perspectiva Relativa y LocalMatchTransport', () => {
  describe('1. Regla configurable trucoResponderMode en engine, fast-sim y storage', () => {
    it('en 2v2 default captain_seat_0 enruta siempre a Seat 0 aunque esté plegado mientras quede compañero activo', () => {
      const base = setupControlledTeamMatch({
        playerCount: 4,
        config: { withFlor: false },
        manoSeatId: 0,
        hands: [
          [c(4, 'espada'), c(5, 'copa'), c(6, 'basto')],
          [c(7, 'oro'), c(10, 'copa'), c(11, 'basto')],
          [c(12, 'espada'), c(3, 'copa'), c(2, 'basto')],
          [c(1, 'espada'), c(1, 'basto'), c(7, 'espada')],
        ],
      });
      expect(base.config.trucoResponderMode).toBe('captain_seat_0');

      const folded0 = applyAction(base, { type: 'GO_TO_MAZO', seatId: 0 }).state;
      expect(folded0.activeSeatId).toBe(1);

      const truco = applyAction(folded0, { type: 'CALL_TRUCO', seatId: 1 }).state;
      expect(truco.phase).toBe('AWAITING_TRUCO_RESPONSE');
      expect(truco.activeSeatId).toBe(0);
      expect(truco.truco.pendingResponderSeatId).toBe(0);

      const retruco = applyAction(truco, { type: 'CALL_RETRUCO', seatId: 0 }).state;
      expect(retruco.activeSeatId).toBe(1);

      const vale4 = applyAction(retruco, { type: 'CALL_VALE_CUATRO', seatId: 1 }).state;
      expect(vale4.activeSeatId).toBe(0);
    });

    it('en 2v2 team_pie enruta al Pie activo defensor, soporta mano rotado y hace fallback si el Pie se plegó', () => {
      const pieBase = setupControlledTeamMatch({
        playerCount: 4,
        config: { withFlor: false, trucoResponderMode: 'team_pie' },
        manoSeatId: 0,
        hands: [
          [c(4, 'espada'), c(5, 'copa'), c(6, 'basto')],
          [c(7, 'oro'), c(10, 'copa'), c(11, 'basto')],
          [c(12, 'espada'), c(3, 'copa'), c(2, 'basto')],
          [c(1, 'espada'), c(1, 'basto'), c(7, 'espada')],
        ],
      });

      // Seat 0 juega, Seat 1 (rival) canta Truco -> responde Seat 2 (Pie Team 0), NO Seat 0
      const afterPlay0 = applyAction(pieBase, { type: 'PLAY_CARD', seatId: 0, cardId: c(4, 'espada').id }).state;
      const trucoToPie0 = applyAction(afterPlay0, { type: 'CALL_TRUCO', seatId: 1 }).state;
      expect(trucoToPie0.phase).toBe('AWAITING_TRUCO_RESPONSE');
      expect(trucoToPie0.activeSeatId).toBe(2);
      expect(trucoToPie0.truco.pendingResponderSeatId).toBe(2);

      // Seat 2 (Pie Team 0) sube a Retruco -> responde Seat 3 (Pie Team 1)
      const retrucoToPie1 = applyAction(trucoToPie0, { type: 'CALL_RETRUCO', seatId: 2 }).state;
      expect(retrucoToPie1.activeSeatId).toBe(3);

      // Seat 3 (Pie Team 1) sube a Vale Cuatro -> responde Seat 2 (Pie Team 0)
      const vale4ToPie0 = applyAction(retrucoToPie1, { type: 'CALL_VALE_CUATRO', seatId: 3 }).state;
      expect(vale4ToPie0.activeSeatId).toBe(2);

      // Con manoSeatId = 2: Pies son Seat 0 (Team 0) y Seat 1 (Team 1)
      const rotated = setupControlledTeamMatch({
        playerCount: 4,
        config: { withFlor: false, trucoResponderMode: 'team_pie' },
        manoSeatId: 2,
        hands: [
          [c(4, 'espada'), c(5, 'copa'), c(6, 'basto')],
          [c(7, 'oro'), c(10, 'copa'), c(11, 'basto')],
          [c(12, 'espada'), c(3, 'copa'), c(2, 'basto')],
          [c(1, 'espada'), c(1, 'basto'), c(7, 'espada')],
        ],
      });
      const rPlay2 = applyAction(rotated, { type: 'PLAY_CARD', seatId: 2, cardId: c(12, 'espada').id }).state;
      const rTruco = applyAction(rPlay2, { type: 'CALL_TRUCO', seatId: 3 }).state;
      expect(rTruco.activeSeatId).toBe(0);
      const rRetruco = applyAction(rTruco, { type: 'CALL_RETRUCO', seatId: 0 }).state;
      expect(rRetruco.activeSeatId).toBe(1);

      // Fallback si el Pie defensor se fue al mazo: mano=0 -> Seat 2 folded -> responde Seat 0
      const foldedPieBase = setupControlledTeamMatch({
        playerCount: 4,
        config: { withFlor: false, trucoResponderMode: 'team_pie' },
        manoSeatId: 0,
        hands: [
          [c(4, 'espada'), c(5, 'copa'), c(6, 'basto')],
          [c(7, 'oro'), c(10, 'copa'), c(11, 'basto')],
          [c(12, 'espada'), c(3, 'copa'), c(2, 'basto')],
          [c(1, 'espada'), c(1, 'basto'), c(7, 'espada')],
        ],
      });
      const afterFold2 = runActions(foldedPieBase, [
        { type: 'PLAY_CARD', seatId: 0, cardId: c(4, 'espada').id },
        { type: 'PLAY_CARD', seatId: 1, cardId: c(7, 'oro').id },
        { type: 'GO_TO_MAZO', seatId: 2 },
      ]).state;
      const trucoFallback = applyAction(afterFold2, { type: 'CALL_TRUCO', seatId: 3 }).state;
      expect(trucoFallback.activeSeatId).toBe(0);
      expect(getOpposingTeamPieSeat(3, 0, afterFold2.seats)).toBe(0);
    });

    it('en 3v3 team_pie enruta a Seat 4 y Seat 5 con fallback al compañero anterior activo si el Pie plegó', () => {
      const sixHands: Hand3[] = [
        [c(4, 'espada'), c(5, 'copa'), c(6, 'basto')],
        [c(4, 'oro'), c(5, 'oro'), c(6, 'oro')],
        [c(7, 'espada'), c(3, 'oro'), c(2, 'copa')],
        [c(4, 'basto'), c(5, 'basto'), c(6, 'copa')],
        [c(7, 'oro'), c(3, 'espada'), c(2, 'oro')],
        [c(1, 'espada'), c(1, 'basto'), c(7, 'basto')],
      ];
      const base3v3 = setupControlledTeamMatch({
        playerCount: 6,
        config: { withFlor: false, trucoResponderMode: 'team_pie' },
        manoSeatId: 0,
        hands: sixHands,
      });

      const afterPlay0 = applyAction(base3v3, { type: 'PLAY_CARD', seatId: 0, cardId: c(4, 'espada').id }).state;
      const truco3v3 = applyAction(afterPlay0, { type: 'CALL_TRUCO', seatId: 1 }).state;
      expect(truco3v3.activeSeatId).toBe(4); // Pie de Team 0
      const retruco3v3 = applyAction(truco3v3, { type: 'CALL_RETRUCO', seatId: 4 }).state;
      expect(retruco3v3.activeSeatId).toBe(5); // Pie de Team 1

      // Si Seat 4 está plegado, Team 1 call enruta al compañero activo anterior más cercano al Pie (Seat 2)
      const seatsWithFolded4 = base3v3.seats.map((s) =>
        s.seatId === 4 ? { ...s, hasFolded: true } : s,
      );
      expect(getTrucoResponderSeat(1, seatsWithFolded4, 0, 'team_pie')).toBe(2);
    });

    it('en 1v1 team_pie y captain_seat_0 son idénticos y cubre llamadas desde ambos asientos', () => {
      const base1v1 = setupControlledTeamMatch({
        playerCount: 2,
        config: { withFlor: false, trucoResponderMode: 'team_pie' },
        manoSeatId: 0,
        hands: [
          [c(1, 'espada'), c(7, 'oro'), c(4, 'copa')],
          [c(1, 'basto'), c(7, 'espada'), c(5, 'oro')],
        ],
      });
      expect(getTrucoResponderSeat(0, base1v1.seats, 0, 'team_pie')).toBe(1);
      expect(getTrucoResponderSeat(1, base1v1.seats, 0, 'team_pie')).toBe(0);
      expect(getTrucoResponderSeat(0, base1v1.seats, 0, 'captain_seat_0')).toBe(1);
      expect(getTrucoResponderSeat(1, base1v1.seats, 0, 'captain_seat_0')).toBe(0);
    });

    it('fast-sim respeta trucoResponderMode team_pie vs captain_seat_0 sin divergencias', () => {
      const pieMatch = setupControlledTeamMatch({
        playerCount: 4,
        config: { withFlor: false, trucoResponderMode: 'team_pie' },
        manoSeatId: 0,
        hands: [
          [c(4, 'espada'), c(5, 'copa'), c(6, 'basto')],
          [c(7, 'oro'), c(10, 'copa'), c(11, 'basto')],
          [c(12, 'espada'), c(3, 'copa'), c(2, 'basto')],
          [c(1, 'espada'), c(1, 'basto'), c(7, 'espada')],
        ],
      });
      const turn1 = applyAction(pieMatch, { type: 'PLAY_CARD', seatId: 0, cardId: c(4, 'espada').id }).state;
      const obsSeat1 = toPlayerObservation(turn1, 1);

      const sampled = new Map<SeatId, readonly number[]>([
        [0, [c(5, 'copa'), c(6, 'basto')].map((card) => cardIdToIndex(card.id))],
        [2, [c(12, 'espada'), c(3, 'copa'), c(2, 'basto')].map((card) => cardIdToIndex(card.id))],
        [3, [c(1, 'espada'), c(1, 'basto'), c(7, 'espada')].map((card) => cardIdToIndex(card.id))],
      ]);

      const simPie = createFastSimFromObservation(obsSeat1, sampled);
      expect(simPie.trucoResponderMode).toBe('team_pie');
      stepFastSim(simPie, { kind: 'CALL_TRUCO', level: 1 });
      expect(simPie.phase).toBe('AWAITING_TRUCO_RESPONSE');
      expect(simPie.activeSeatId).toBe(2);

      // Contra captain_seat_0 en el mismo escenario responde seat 0
      const captainMatch = setupControlledTeamMatch({
        playerCount: 4,
        config: { withFlor: false, trucoResponderMode: 'captain_seat_0' },
        manoSeatId: 0,
        hands: [
          [c(4, 'espada'), c(5, 'copa'), c(6, 'basto')],
          [c(7, 'oro'), c(10, 'copa'), c(11, 'basto')],
          [c(12, 'espada'), c(3, 'copa'), c(2, 'basto')],
          [c(1, 'espada'), c(1, 'basto'), c(7, 'espada')],
        ],
      });
      const capTurn1 = applyAction(captainMatch, { type: 'PLAY_CARD', seatId: 0, cardId: c(4, 'espada').id }).state;
      const simCap = createFastSimFromObservation(toPlayerObservation(capTurn1, 1), sampled);
      expect(simCap.trucoResponderMode).toBe('captain_seat_0');
      stepFastSim(simCap, { kind: 'CALL_TRUCO', level: 1 });
      expect(simCap.activeSeatId).toBe(0);
    });

    it('storage (preferences, backup y snapshots) preserva team_pie, defaultea legacy y rechaza valores inválidos', async () => {
      expect(sanitizeRulesConfig({ trucoResponderMode: 'team_pie' }).trucoResponderMode).toBe('team_pie');
      expect(sanitizeRulesConfig({}).trucoResponderMode).toBe('captain_seat_0');
      expect(sanitizeRulesConfig({ trucoResponderMode: 'invalid' }).trucoResponderMode).toBe('captain_seat_0');

      const adapter = createMemoryStorageAdapter();
      await savePreferences(adapter, {
        ...DEFAULT_PREFERENCES,
        rules: {
          ...DEFAULT_PREFERENCES.rules,
          trucoResponderMode: 'team_pie',
        },
      });
      const loadedPrefs = await loadPreferences(adapter);
      expect(loadedPrefs.rules.trucoResponderMode).toBe('team_pie');

      const exported = await exportBackupJson(adapter, new Date(2026, 11, 5));
      expect(exported.payload.preferences.rules.trucoResponderMode).toBe('team_pie');

      const targetAdapter = createMemoryStorageAdapter();
      const imported = await importBackupJson(targetAdapter, exported.json);
      expect(imported.ok).toBe(true);
      expect((await loadPreferences(targetAdapter)).rules.trucoResponderMode).toBe('team_pie');

      // Legacy backup sin trucoResponderMode sigue siendo válido y defaultea a captain_seat_0
      const legacyPayload = JSON.parse(exported.json) as Record<string, unknown>;
      const legacyPrefs = { ...(legacyPayload.preferences as Record<string, unknown>) };
      const legacyRules = { ...(legacyPrefs.rules as Record<string, unknown>) };
      delete legacyRules.trucoResponderMode;
      legacyPrefs.rules = legacyRules;
      legacyPayload.preferences = legacyPrefs;
      const legacyValidated = validateBackupPayload(legacyPayload);
      expect(legacyValidated.ok).toBe(true);
      if (legacyValidated.ok) {
        expect(legacyValidated.data.preferences.rules.trucoResponderMode).toBe('captain_seat_0');
      }

      // Backup con valor inválido debe fallar validación estricta
      const badPayload = JSON.parse(exported.json) as Record<string, unknown>;
      const badPrefs = { ...(badPayload.preferences as Record<string, unknown>) };
      badPrefs.rules = { ...(badPrefs.rules as Record<string, unknown>), trucoResponderMode: 'otro' };
      badPayload.preferences = badPrefs;
      expect(validateBackupPayload(badPayload).ok).toBe(false);

      // Snapshot con trucoResponderMode 'team_pie' y snapshot inválido
      const { state } = createMatch({ playerCount: 4, trucoResponderMode: 'team_pie' }, 999);
      const validSnap: ActiveMatchSnapshot = {
        schemaVersion: STORAGE_SCHEMA_VERSION,
        matchId: 'snap-team-pie',
        savedAt: 1700000000000,
        startedAt: 1699999990000,
        wasInTable: true,
        matchState: state,
        publicAiEvents: [],
        rival: { difficulty: 'normal', personality: 'equilibrado', speed: 'normal' },
        handScoreBreakdown: { flor: [0, 0], envido: [0, 0], truco: [0, 0], mazo: [0, 0], hand: [0, 0], details: [] },
        matchScoreBreakdown: { flor: [0, 0], envido: [0, 0], truco: [0, 0], mazo: [0, 0], hand: [0, 0], handsPlayed: 1 },
        eventLogs: [],
        eventSeq: 0,
        botRngState: 1,
        aiTurnCounter: 0,
        matchSeed: 999,
      };
      await saveActiveMatchSnapshot(adapter, validSnap);
      const loadedSnap = await loadActiveMatchSnapshot(adapter);
      expect(loadedSnap?.matchState.config.trucoResponderMode).toBe('team_pie');

      await adapter.putActiveMatch({
        ...validSnap,
        matchState: {
          ...state,
          config: {
            ...state.config,
            trucoResponderMode: 'invalido' as unknown as 'captain_seat_0',
          },
        },
      });
      expect(await loadActiveMatchSnapshot(adapter)).toBeNull();
    });
  });

  describe('2. Perspectiva relativa por viewerSeatId en UI y regresión idéntica con seat 0', () => {
    it('perspective.ts calcula equipos, puntajes, offsets y layouts relativos para 1v1, 2v2 y 3v3', () => {
      expect(getViewerTeamId(0)).toBe(0);
      expect(getViewerTeamId(3)).toBe(1);
      expect(getOpposingViewerTeamId(3)).toBe(0);
      expect(getRelativeOffset(0, 3, 6)).toBe(3);
      expect(getSeatAtRelativeOffset(3, 2, 6)).toBe(5);
      expect(getRelativeScores([12, 18], 1)).toEqual([18, 12]);
      expect(
        getRelativeTeams(
          [
            { id: 0, score: 12 },
            { id: 1, score: 18 },
          ],
          1,
        ).map((t) => t.score),
      ).toEqual([18, 12]);

      expect(getTableSeatLayout(2, 1)).toEqual({
        playerCount: 2,
        myTeam: 1,
        oppTeam: 0,
        bottom: 1,
        top: 0,
      });
      expect(getTableSeatLayout(4, 1)).toEqual({
        playerCount: 4,
        myTeam: 1,
        oppTeam: 0,
        bottom: 1,
        west: 2,
        north: 3,
        east: 0,
      });
      expect(getTableSeatLayout(6, 3)).toEqual({
        playerCount: 6,
        myTeam: 1,
        oppTeam: 0,
        bottom: 3,
        sw: 4,
        nw: 5,
        north: 0,
        ne: 1,
        se: 2,
      });
    });

    it('renderTableView mantiene HTML idéntico para viewerSeatId=0/omitted y rota mesa/puntajes cuando viewerSeatId != 0', () => {
      const baseAnimHints = {
        lastPlayedCardKey: null,
        freshOppBubbleSeq: null,
        freshPlayerBubbleSeq: null,
        prevScores: [0, 0] as readonly [number, number],
      };
      const baseHandBreakdown = {
        flor: [0, 0] as [number, number],
        envido: [0, 0] as [number, number],
        truco: [0, 0] as [number, number],
        mazo: [0, 0] as [number, number],
        hand: [0, 0] as [number, number],
        details: [] as string[],
      };
      const callbacks = createNoopTableCallbacks();

      // A. Regresión idéntica 1v1, 2v2, 3v3 cuando viewerSeatId === 0 vs undefined
      for (const playerCount of [2, 4, 6] as const) {
        const hands: Hand3[] = Array.from({ length: playerCount }, (_, idx) => [
          c(idx === 0 ? 1 : 4, 'espada'),
          c(5, 'copa'),
          c(6, 'basto'),
        ]);
        const state = setupControlledTeamMatch({
          playerCount,
          scores: [7, 11],
          manoSeatId: 0,
          hands,
        });
        const obs0 = toPlayerObservation(state, 0);
        const cOmitted = createStubHtmlContainer();
        const cZero = createStubHtmlContainer();

        renderTableView(
          cOmitted,
          obs0,
          [],
          baseHandBreakdown,
          null,
          null,
          'IA · Normal (Equilibrado)',
          'worker',
          true,
          false,
          0,
          baseAnimHints,
          callbacks,
        );
        renderTableView(
          cZero,
          obs0,
          [],
          baseHandBreakdown,
          null,
          null,
          'IA · Normal (Equilibrado)',
          'worker',
          true,
          false,
          0,
          baseAnimHints,
          callbacks,
          null,
          { active: false, text: null },
          null,
          null,
          undefined,
          false,
          0,
        );
        expect(cOmitted.innerHTML).toBe(cZero.innerHTML);
      }

      // B. 1v1 desde viewerSeatId = 1
      const s1v1 = setupControlledTeamMatch({
        playerCount: 2,
        scores: [3, 8],
        manoSeatId: 1,
        hands: [
          [c(4, 'espada'), c(5, 'copa'), c(6, 'basto')],
          [c(1, 'espada'), c(7, 'oro'), c(3, 'copa')],
        ],
      });
      const truco1v1 = runActions(s1v1, [
        { type: 'CALL_TRUCO', seatId: 1 },
        { type: 'ACCEPT_TRUCO', seatId: 0 }, // quieroOwner = 0
      ]).state;
      const obsSeat1_1v1 = toPlayerObservation(truco1v1, 1);
      const cont1v1 = createStubHtmlContainer();
      renderTableView(
        cont1v1,
        obsSeat1_1v1,
        [],
        baseHandBreakdown,
        null,
        null,
        'Rival Online',
        'worker',
        true,
        false,
        0,
        baseAnimHints,
        callbacks,
        null,
        { active: false, text: null },
        null,
        null,
        undefined,
        false,
        1,
        { 0: '<Ana>', 1: 'Beto' },
      );
      expect(cont1v1.innerHTML).toContain('data-viewer-seat-id="1"');
      expect(cont1v1.innerHTML).toContain('Vos 8M · IA 3M');
      expect(cont1v1.innerHTML).toContain('data-testid="opponent-zone"');
      expect(cont1v1.innerHTML).toContain('data-seat-id="0"');
      expect(cont1v1.innerHTML).toContain('data-seat-cards="1"');
      expect(cont1v1.innerHTML).toContain('&lt;Ana&gt;');
      expect(cont1v1.innerHTML).not.toContain('<Ana>');
      expect(cont1v1.innerHTML).toContain('Beto');
      expect(getTrucoStakeBadge(obsSeat1_1v1, 1)).toBe('Truco · 2 pts · Quiero: IA');

      // C. 2v2 desde viewerSeatId = 1 y viewerSeatId = 2
      const s2v2 = setupControlledTeamMatch({
        playerCount: 4,
        scores: [9, 4],
        manoSeatId: 0,
        hands: [
          [c(4, 'espada'), c(5, 'copa'), c(6, 'basto')],
          [c(1, 'espada'), c(7, 'oro'), c(3, 'copa')],
          [c(1, 'basto'), c(7, 'espada'), c(2, 'oro')],
          [c(12, 'copa'), c(11, 'oro'), c(10, 'basto')],
        ],
      });
      const cont2v2Seat1 = createStubHtmlContainer();
      renderTableView(
        cont2v2Seat1,
        toPlayerObservation(s2v2, 1),
        [],
        baseHandBreakdown,
        null,
        null,
        'Mesa 2v2',
        'worker',
        true,
        false,
        0,
        baseAnimHints,
        callbacks,
        null,
        { active: false, text: null },
        null,
        null,
        undefined,
        false,
        1,
      );
      expect(cont2v2Seat1.innerHTML).toContain('Nosotros 4M · Ellos 9M');
      expect(cont2v2Seat1.innerHTML).toMatch(/data-testid="seat-north"\s+data-seat-id="3"/);
      expect(cont2v2Seat1.innerHTML).toMatch(/data-testid="seat-west"\s+data-seat-id="2"/);
      expect(cont2v2Seat1.innerHTML).toMatch(/data-testid="seat-east"\s+data-seat-id="0"/);
      expect(cont2v2Seat1.innerHTML).toContain('data-seat-cards="1"');

      const cont2v2Seat2 = createStubHtmlContainer();
      renderTableView(
        cont2v2Seat2,
        toPlayerObservation(s2v2, 2),
        [],
        baseHandBreakdown,
        null,
        null,
        'Mesa 2v2',
        'worker',
        true,
        false,
        0,
        baseAnimHints,
        callbacks,
        null,
        { active: false, text: null },
        null,
        null,
        undefined,
        false,
        2,
      );
      expect(cont2v2Seat2.innerHTML).toContain('Nosotros 9M · Ellos 4M');
      expect(cont2v2Seat2.innerHTML).toMatch(/data-testid="seat-north"\s+data-seat-id="0"/);
      expect(cont2v2Seat2.innerHTML).toMatch(/data-testid="seat-west"\s+data-seat-id="3"/);
      expect(cont2v2Seat2.innerHTML).toMatch(/data-testid="seat-east"\s+data-seat-id="1"/);

      // D. 3v3 desde viewerSeatId = 3
      const s3v3 = setupControlledTeamMatch({
        playerCount: 6,
        scores: [5, 13],
        manoSeatId: 0,
        hands: Array.from({ length: 6 }, () => [c(4, 'espada'), c(5, 'copa'), c(6, 'basto')]),
      });
      const cont3v3Seat3 = createStubHtmlContainer();
      renderTableView(
        cont3v3Seat3,
        toPlayerObservation(s3v3, 3),
        [],
        baseHandBreakdown,
        null,
        null,
        'Mesa 3v3',
        'worker',
        true,
        false,
        0,
        baseAnimHints,
        callbacks,
        null,
        { active: false, text: null },
        null,
        null,
        undefined,
        false,
        3,
      );
      expect(cont3v3Seat3.innerHTML).toContain('Nosotros 13M · Ellos 5M');
      expect(cont3v3Seat3.innerHTML).toMatch(/data-testid="seat-north"\s+data-seat-id="0"/);
      expect(cont3v3Seat3.innerHTML).toMatch(/data-testid="seat-nw"\s+data-seat-id="5"/);
      expect(cont3v3Seat3.innerHTML).toMatch(/data-testid="seat-ne"\s+data-seat-id="1"/);
      expect(cont3v3Seat3.innerHTML).toMatch(/data-testid="seat-sw"\s+data-seat-id="4"/);
      expect(cont3v3Seat3.innerHTML).toMatch(/data-testid="seat-se"\s+data-seat-id="2"/);
    });

    it('event-formatter, match-over-view y modals orientan textos, ganador y mazo crítico para viewerSeatId != 0', () => {
      // event-formatter
      expect(getTeamActorName(1, 2, 1)).toBe('Vos');
      expect(getTeamActorName(0, 2, 1)).toBe('IA');
      expect(getTeamActorName(1, 4, 3)).toBe('Nosotros');
      expect(getTeamActorName(0, 4, 3)).toBe('Ellos');
      expect(getSeatActorName(2, 4, 2)).toBe('Vos');
      expect(getSeatActorName(0, 4, 2)).toBe('Compañero');
      expect(getSeatActorName(1, 4, 2, { 1: 'Santi' })).toBe('Santi');

      const seq = { value: 0 };
      const formatted = formatDomainEvents(
        [{ type: 'MATCH_ENDED', winnerTeam: 1, scores: [10, 30] }],
        5,
        seq,
        4,
        1,
      );
      expect(formatted.logEntries[0]?.text).toContain('ganó Nosotros (30 a 10)');

      const base2v2 = setupControlledTeamMatch({
        playerCount: 4,
        config: { withFlor: false },
        manoSeatId: 0,
        scores: [29, 12],
        hands: [
          [c(4, 'espada'), c(5, 'copa'), c(6, 'basto')],
          [c(1, 'espada'), c(7, 'oro'), c(3, 'copa')],
          [c(1, 'basto'), c(7, 'espada'), c(2, 'oro')],
          [c(12, 'copa'), c(11, 'oro'), c(10, 'basto')],
        ],
      });
      const trucoStep = applyAction(base2v2, { type: 'CALL_TRUCO', seatId: 0 });
      const callTrucoFrom0 = trucoStep.state;
      const trucoEvFormatted = formatDomainEvents(
        trucoStep.events,
        1,
        seq,
        4,
        1,
        { 0: 'Lucas', 1: 'Sofi' },
      );
      expect(trucoEvFormatted.logEntries[0]?.text).toContain('Lucas cantó Truco.');
      const obsSeat1Pending = toPlayerObservation(callTrucoFrom0, 1);
      expect(formatPendingBanner(obsSeat1Pending, 1, { 0: 'Lucas', 1: 'Sofi' })).toBe(
        'Truco — Tu respuesta',
      );
      expect(
        formatPendingBanner(toPlayerObservation(callTrucoFrom0, 2), 2, { 0: 'Lucas', 1: 'Sofi' }),
      ).toBe('Truco — Responde Sofi');

      // isCriticalMazo desde viewerSeatId = 1: en PLAYING con compañero activo (Seat 3) es false;
      // ante Truco pendiente (+1 pt para Team 0 = 30) es true para Seat 1 y false para Seat 0.
      expect(isCriticalMazo(toPlayerObservation(base2v2, 1), 1)).toBe(false);
      expect(isCriticalMazo(obsSeat1Pending, 1)).toBe(true);
      expect(isCriticalMazo(toPlayerObservation(callTrucoFrom0, 0), 0)).toBe(false);

      // scoreboard modal orientado para viewerSeatId = 1
      const modalCont = createStubHtmlContainer();
      renderModal(
        modalCont,
        'scoreboard',
        {
          highContrast: false,
          speed: 'normal',
          difficulty: 'normal',
          personality: 'equilibrado',
          quickPersonality: 'aleatoria',
          soundEnabled: true,
          soundVolume: 0.8,
          rivalBanterEnabled: true,
        },
        obsSeat1Pending,
        [],
        {
          isOffline: false,
          updateAvailable: false,
          offlineReady: false,
          canPromptInstall: false,
          platform: {
            isIos: false,
            isIosSafari: false,
            isAndroid: false,
            isStandalone: false,
            canShowIosGuide: false,
          },
        },
        {
          onClose: () => undefined,
          onToggleHighContrast: () => undefined,
          onToggleSound: () => undefined,
          onToggleBanter: () => undefined,
          onChangeVolume: () => undefined,
          onChangeSpeed: () => undefined,
          onOpenStats: () => undefined,
          onPromptInstall: () => undefined,
          onOpenIosInstall: () => undefined,
          onPauseToMenu: () => undefined,
          onRestartMatch: () => undefined,
          onAbandonMatch: () => undefined,
          onConfirmMazo: () => undefined,
          onExportBackup: () => undefined,
          onImportBackupFile: () => undefined,
        },
        'quick',
        undefined,
        obsSeat1Pending.config,
        30,
        undefined,
        [],
        4,
        false,
        undefined,
        1,
      );
      expect(modalCont.innerHTML).toContain('Nosotros');
      expect(modalCont.innerHTML).toContain('Ellos');
      expect(modalCont.innerHTML).toMatch(/Nosotros[\s\S]*12[\s\S]*Ellos[\s\S]*29/);

      // match-over-view desde viewerSeatId = 1 cuando Team 1 gana 30 a 14
      const finished1v1Base = setupControlledTeamMatch({
        playerCount: 2,
        scores: [14, 29],
        manoSeatId: 0,
        hands: [
          [c(4, 'espada'), c(5, 'copa'), c(6, 'basto')],
          [c(1, 'espada'), c(7, 'oro'), c(3, 'copa')],
        ],
      });
      const wonBySeat1 = runActions(finished1v1Base, [
        { type: 'PLAY_CARD', seatId: 0, cardId: c(4, 'espada').id },
        { type: 'PLAY_CARD', seatId: 1, cardId: c(1, 'espada').id },
        { type: 'PLAY_CARD', seatId: 1, cardId: c(7, 'oro').id },
        { type: 'PLAY_CARD', seatId: 0, cardId: c(5, 'copa').id },
      ]).state;
      expect(wonBySeat1.phase).toBe('MATCH_OVER');
      expect(wonBySeat1.matchWinner).toBe(1);

      const moWin = createStubHtmlContainer();
      renderMatchOverView(
        moWin,
        toPlayerObservation(wonBySeat1, 1),
        { flor: [0, 0], envido: [0, 0], truco: [0, 0], mazo: [0, 0], hand: [0, 1], handsPlayed: 4 },
        createEmptyStats(),
        { onRematch: () => undefined, onOpenStats: () => undefined, onBackToMenu: () => undefined },
        null,
        true,
        null,
        1,
      );
      expect(moWin.innerHTML).toContain('¡VICTORIA!');
      expect(moWin.innerHTML).toMatch(/Vos<\/span>\s*<strong[^>]*>30<\/strong>/);

      // Si ve seat 0 el mismo resultado, es DERROTA con score 14 a la izquierda
      const moLoss = createStubHtmlContainer();
      renderMatchOverView(
        moLoss,
        toPlayerObservation(wonBySeat1, 0),
        { flor: [0, 0], envido: [0, 0], truco: [0, 0], mazo: [0, 0], hand: [0, 1], handsPlayed: 4 },
        createEmptyStats(),
        { onRematch: () => undefined, onOpenStats: () => undefined, onBackToMenu: () => undefined },
        null,
        true,
        null,
        0,
      );
      expect(moLoss.innerHTML).toContain('DERROTA');
      expect(moLoss.innerHTML).toMatch(/Vos<\/span>\s*<strong[^>]*>14<\/strong>/);
    });
  });

  describe('3. Contrato MatchTransport y LocalMatchTransport', () => {
    it('expone kind local, viewerSeatId, getSeatNames/setSeatNames y observación Zero-Cheating', () => {
      const transport = new LocalMatchTransport({
        viewerSeatId: 2,
        seatNames: { 0: 'Mateo', 2: '  Valen  ' },
      });
      const iface: MatchTransport = transport;
      expect(iface.kind).toBe('local');
      expect(iface.getViewerSeatId()).toBe(2);
      expect(iface.getObservation()).toBeNull();

      transport.startMatch({ playerCount: 4, trucoResponderMode: 'team_pie' }, 1234);
      const obs = iface.getObservation();
      expect(obs).not.toBeNull();
      expect(obs!.viewerSeatId).toBe(2);
      expect(obs!.viewerTeamId).toBe(0);
      expect(obs!.myHand).toHaveLength(3);
      expect('rngState' in (obs as unknown as Record<string, unknown>)).toBe(false);
      expect(obs!.seats.every((s) => !('hand' in (s as unknown as Record<string, unknown>)))).toBe(true);

      const names = iface.getSeatNames();
      expect(names[0]).toBe('Mateo');
      expect(names[2]).toBe('Valen');
      expect(names[1]).toBe('Rival'.slice(0, 0) + 'Este'); // offset 3 relative to seat 2 -> 'Este'
      transport.setSeatNames({ 3: 'Sol' });
      expect(iface.getSeatNames()[3]).toBe('Sol');
      iface.dispose();
    });

    it('dispatchAction válido e ilegal, subscribe/unsubscribe, sendTeamSignal y dispose', async () => {
      const transport = new LocalMatchTransport({ viewerSeatId: 0 });
      const updates: TransportUpdate[] = [];
      const unsubscribe = transport.subscribe((u) => updates.push(u));

      transport.startMatch({ playerCount: 4, withFlor: false }, 4242);
      expect(updates).toHaveLength(1);
      expect(updates[0]?.type).toBe('STATE_SYNC');
      if (updates[0]?.type === 'STATE_SYNC') {
        expect(updates[0].source).toBe('init');
      }

      const obsBefore = transport.getObservation()!;
      const validAction = getLegalActions(transport.getState()!)[0]!;
      const validRes = await transport.dispatchAction(validAction);
      expect(validRes.accepted).toBe(true);
      expect(validRes.observation).not.toBeNull();
      expect(validRes.events.length).toBeGreaterThan(0);
      expect(updates).toHaveLength(2);
      expect(updates[1]?.type).toBe('STATE_SYNC');
      if (updates[1]?.type === 'STATE_SYNC') {
        expect(updates[1].source).toBe('action');
      }

      // Acción ilegal (turno equivocado o START_NEXT_HAND en medio de mano): no muta estado ni notifica
      const stateSnapshotBeforeIllegal = transport.getState();
      const illegalRes = await transport.dispatchAction({ type: 'START_NEXT_HAND' });
      expect(illegalRes.accepted).toBe(false);
      expect(illegalRes.events).toEqual([]);
      expect(illegalRes.error).toBeTruthy();
      expect(transport.getState()).toBe(stateSnapshotBeforeIllegal);
      expect(updates).toHaveLength(2);

      // sendTeamSignal en 2v2 Redondo emite TEAM_SIGNAL
      await transport.sendTeamSignal('ancho_espada');
      expect(updates).toHaveLength(3);
      expect(updates[2]).toEqual({
        type: 'TEAM_SIGNAL',
        payload: {
          seatId: 0,
          teamId: 0,
          signal: 'ancho_espada',
          handNumber: obsBefore.handNumber,
        },
      });

      // Unsubscribe detiene entregas futuras
      unsubscribe();
      await transport.sendTeamSignal('buen_envido');
      expect(updates).toHaveLength(3);

      // En 1v1 sendTeamSignal es no-op
      const u1v1: TransportUpdate[] = [];
      transport.subscribe((u) => u1v1.push(u));
      const { state: s1v1 } = createMatch({ playerCount: 2, withFlor: false }, 777);
      transport.loadState(s1v1, { viewerSeatId: 1, silent: true });
      expect(transport.getViewerSeatId()).toBe(1);
      expect(u1v1).toHaveLength(0);
      await transport.sendTeamSignal('ancho_espada');
      expect(u1v1).toHaveLength(0);

      // loadState con silent: false emite restore / reset
      transport.loadState(s1v1, { viewerSeatId: 0 });
      expect(u1v1[0]?.type).toBe('STATE_SYNC');
      if (u1v1[0]?.type === 'STATE_SYNC') {
        expect(u1v1[0].source).toBe('restore');
      }

      // dispose limpia suscripciones y rechaza dispatchAction
      transport.dispose();
      const afterDispose = await transport.dispatchAction({ type: 'START_NEXT_HAND' });
      expect(afterDispose.accepted).toBe(false);
      expect(afterDispose.error).toBe('Transport disposed');
    });
  });
});
