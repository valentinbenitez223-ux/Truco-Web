import { describe, expect, it, vi } from 'vitest';
import { createMatch, DEFAULT_RULES_CONFIG, toPlayerObservation } from '../../src/engine/index.js';
import type {
  OnlineCompetitionConfig,
  OnlineCompetitionSnapshot,
  OnlineCompetitionState,
} from '../../src/transport/competition-protocol.js';
import { SupabaseCompetitionClient } from '../../src/transport/supabase-competition-client.js';
import type {
  RealtimeChannelLike,
  RealtimePostgresPayloadLike,
  SelectFilterBuilderLike,
  SupabaseClientLike,
} from '../../src/transport/supabase-transport.js';
import { createEmptyStats } from '../../src/storage/index.js';
import { renderMatchOverView } from '../../src/ui/match-over-view.js';
import type { OnlineCompetitionUiState } from '../../src/ui/online-competition-view.js';
import { renderOnlineLobbyView } from '../../src/ui/online-lobby-view.js';
import {
  buildCompetitionShareUrl,
  clearSavedOnlineCompetition,
  parseLigaQueryParam,
  parseTorneoQueryParam,
  readSavedOnlineCompetition,
  SessionStorageLike,
  stripOnlineQueryParamsFromUrl,
  writeSavedOnlineCompetition,
} from '../../src/ui/online-url.js';

const COMP_ID = '22222222-3333-4444-8555-666666666666';
const HOST_UID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const FRIEND_UID = 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff';
const TOKEN = 'jwt-comp-999';

function createMemoryStorage(): SessionStorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

function createFakeContainer(): HTMLElement {
  return {
    innerHTML: '',
    querySelector: () => null,
    querySelectorAll: () => [],
  } as unknown as HTMLElement;
}

function makeCompetitionSnapshot(
  kind: 'tournament' | 'league',
  overrides?: Partial<OnlineCompetitionSnapshot>,
): OnlineCompetitionSnapshot {
  const config: OnlineCompetitionConfig =
    kind === 'tournament'
      ? { targetScore: 30, withFlor: false, size: 8 }
      : { targetScore: 30, withFlor: false, leagueFormat: 'elo' };

  const state: OnlineCompetitionState = {
    participants: [
      {
        id: `u:${HOST_UID}`,
        userId: HOST_UID,
        botId: null,
        displayName: 'Valen',
        isBot: false,
        difficulty: null,
        personality: null,
        elo: 1100,
        wins: 1,
        losses: 0,
        pointsFor: 30,
        pointsAgainst: 18,
        matchesPlayed: 1,
        currentStreak: 1,
        lastEloDelta: 16,
        seed: 1,
        joinedAt: '2026-12-06T00:00:00.000Z',
      },
      {
        id: `u:${FRIEND_UID}`,
        userId: FRIEND_UID,
        botId: null,
        displayName: '<Ana><script>alert(1)</script>',
        isBot: false,
        difficulty: null,
        personality: null,
        elo: 1084,
        wins: 0,
        losses: 1,
        pointsFor: 18,
        pointsAgainst: 30,
        matchesPlayed: 1,
        currentStreak: 0,
        lastEloDelta: -16,
        seed: 2,
        joinedAt: '2026-12-06T00:01:00.000Z',
      },
    ],
    rounds: [],
    activeMatches: [],
    recentMatches: [],
    championId: null,
    championName: null,
  };

  return {
    id: COMP_ID,
    code: 'COPA',
    kind,
    status: kind === 'tournament' ? 'WAITING' : 'ACTIVE',
    name: kind === 'tournament' ? 'Copa <Amigos>' : 'Liga <Amigos>',
    config,
    hostUserId: HOST_UID,
    version: 3,
    state,
    createdAt: '2026-12-06T00:00:00.000Z',
    updatedAt: '2026-12-06T00:02:00.000Z',
    ...overrides,
  };
}

function createMockCompClientHarness() {
  const invokeCalls: Array<{ fnName: string; body: unknown; headers?: Record<string, string> }> = [];
  let invokeHandler: (
    body: unknown,
    headers?: Record<string, string>,
  ) => Promise<{ data: unknown; error: unknown }> = async () => ({
    data: { ok: false, error: { code: 'ROOM_NOT_FOUND', message: 'not mocked' } },
    error: null,
  });
  let channelFilter = '';
  let callback: ((payload: RealtimePostgresPayloadLike) => void) | null = null;

  const client: SupabaseClientLike = {
    auth: {
      async getSession() {
        return {
          data: {
            session: {
              access_token: TOKEN,
              expires_at: Math.floor(Date.now() / 1000) + 3600,
              user: { id: HOST_UID },
            },
          },
          error: null,
        };
      },
      async signInAnonymously() {
        return {
          data: { session: { access_token: TOKEN, user: { id: HOST_UID } }, user: { id: HOST_UID } },
          error: null,
        };
      },
    },
    realtime: { setAuth() {} },
    functions: {
      async invoke(fnName, opts) {
        invokeCalls.push({ fnName, body: opts?.body, headers: opts?.headers });
        return invokeHandler(opts?.body, opts?.headers);
      },
    },
    from() {
      const builder: SelectFilterBuilderLike = {
        eq() {
          return builder;
        },
        order() {
          return Promise.resolve({ data: [], error: null });
        },
        maybeSingle() {
          return Promise.resolve({ data: null, error: null });
        },
      };
      return { select: () => builder };
    },
    channel(): RealtimeChannelLike {
      const ch: RealtimeChannelLike = {
        on(_type, filter, cb) {
          channelFilter = filter.filter ?? '';
          callback = cb;
          return ch;
        },
        subscribe(cb) {
          cb?.('SUBSCRIBED');
          return ch;
        },
        async unsubscribe() {
          return 'ok';
        },
      };
      return ch;
    },
    async removeChannel() {
      return 'ok';
    },
  };

  return {
    client,
    invokeCalls,
    getChannelFilter: () => channelFilter,
    setInvokeHandler(fn: typeof invokeHandler) {
      invokeHandler = fn;
    },
    emitCompetitionRow(row: {
      id: string;
      code: string;
      kind: 'tournament' | 'league';
      status: 'WAITING' | 'ACTIVE' | 'FINISHED';
      name: string;
      config: OnlineCompetitionConfig;
      host_user_id: string;
      version: number;
      state: OnlineCompetitionState;
    }) {
      callback?.({ eventType: 'UPDATE', new: row });
    },
  };
}

function makeBaseCompState(overrides?: Partial<OnlineCompetitionUiState>): OnlineCompetitionUiState {
  return {
    section: 'tournament',
    subTab: 'create',
    playerName: 'Valen',
    userId: HOST_UID,
    myCompetitions: [],
    activeSnapshot: null,
    tournamentDraft: { name: '', size: 8, targetScore: 30, withFlor: false },
    leagueDraft: {
      name: '',
      format: 'elo',
      targetScore: 30,
      withFlor: false,
      botsMode: 'none',
      selectedBots: [],
      quickDifficulty: 'leyenda',
      searchQuery: '',
      filterDifficulty: 'all',
    },
    editingLeagueBots: false,
    editBotsSelection: [],
    joinCode: '',
    selectedTournamentRound: 0,
    selectedLeagueTab: 'standings',
    selectedLeagueRound: 0,
    leagueMyMatchesOnly: false,
    isBusy: false,
    busyLabel: null,
    errorMessage: null,
    copyFeedback: null,
    ...overrides,
  };
}

function makeLobbyCallbacks() {
  return {
    onBack: vi.fn(),
    onSelectSection: vi.fn(),
    onSelectTab: vi.fn(),
    onChangePlayerName: vi.fn(),
    onChangeCreateConfig: vi.fn(),
    onCreateRoom: vi.fn(),
    onChangeJoinCode: vi.fn(),
    onSelectPreferredTeam: vi.fn(),
    onJoinRoom: vi.fn(),
    onLeaveRoom: vi.fn(),
    onCopyFeedback: vi.fn(),
    competitionCallbacks: {
      onSelectSubTab: vi.fn(),
      onChangePlayerName: vi.fn(),
      onChangeJoinCode: vi.fn(),
      onChangeTournamentDraft: vi.fn(),
      onChangeLeagueDraft: vi.fn(),
      onQuickAddBots: vi.fn(),
      onToggleBotSelection: vi.fn(),
      onClearBotsSelection: vi.fn(),
      onCreateTournament: vi.fn(),
      onCreateLeague: vi.fn(),
      onJoinCompetition: vi.fn(),
      onOpenCompetitionSummary: vi.fn(),
      onCloseActiveCompetition: vi.fn(),
      onCopyShareLink: vi.fn(),
      onShareNative: vi.fn(),
      onStartCompetition: vi.fn(),
      onLeaveCompetition: vi.fn(),
      onSelectTournamentRound: vi.fn(),
      onOpenMatchRoom: vi.fn(),
      onJoinExistingMatchRoom: vi.fn(),
      onStartBotMatch: vi.fn(),
      onSelectLeagueTab: vi.fn(),
      onSelectLeagueRound: vi.fn(),
      onToggleLeagueMyMatchesOnly: vi.fn(),
      onToggleEditingLeagueBots: vi.fn(),
      onSaveLeagueBots: vi.fn(),
      onCreateChallenge: vi.fn(),
      onCancelChallenge: vi.fn(),
      onSimulateBotRound: vi.fn(),
    },
  };
}

describe('U30 — SupabaseCompetitionClient, Deep-Links & Online Competition UI', () => {
  it('parses ?torneo / ?liga deep-links, builds share URLs, strips query params, and persists competition session', () => {
    expect(parseTorneoQueryParam('?torneo=cp48')).toBe('CP48');
    expect(parseTorneoQueryParam('?torneo=copa')).toBeNull();
    expect(parseTorneoQueryParam('?liga=cp48')).toBeNull();
    expect(parseLigaQueryParam('?liga=trk4')).toBe('TRK4');
    expect(parseLigaQueryParam('?torneo=trk4')).toBeNull();

    expect(
      buildCompetitionShareUrl('tournament', 'trk4', {
        origin: 'https://trucoweb.vercel.app',
        pathname: '/',
      }),
    ).toBe('https://trucoweb.vercel.app/?torneo=TRK4');

    expect(
      buildCompetitionShareUrl('league', 'lg29', {
        origin: 'https://trucoweb.vercel.app',
        pathname: '/',
      }),
    ).toBe('https://trucoweb.vercel.app/?liga=LG29');

    const prevWindow = (globalThis as { window?: unknown }).window;
    const replaceState = vi.fn();
    (globalThis as { window?: unknown }).window = {
      location: { href: 'https://trucoweb.vercel.app/?torneo=CP48&seed=123' },
      history: { replaceState },
    };
    try {
      stripOnlineQueryParamsFromUrl();
      expect(replaceState).toHaveBeenCalledWith(null, '', '/?seed=123');
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    }

    const storage = createMemoryStorage();
    writeSavedOnlineCompetition({ kind: 'tournament', id: COMP_ID, code: 'cp48' }, storage);
    expect(readSavedOnlineCompetition(storage)).toEqual({
      kind: 'tournament',
      id: COMP_ID,
      code: 'CP48',
    });
    clearSavedOnlineCompetition(storage);
    expect(readSavedOnlineCompetition(storage)).toBeNull();
  });

  it('sends Bearer JWT to competition-api, filters stale Realtime versions, and resyncs on visibilitychange / online', async () => {
    const harness = createMockCompClientHarness();
    const initialSnap = makeCompetitionSnapshot('tournament', { version: 3 });
    const newerSnap = makeCompetitionSnapshot('tournament', { version: 5, status: 'ACTIVE' });

    let nextGetSnap = newerSnap;
    harness.setInvokeHandler(async () => ({
      data: { ok: true, data: { competition: nextGetSnap } },
      error: null,
    }));

    const visTarget = new EventTarget();
    const netTarget = new EventTarget();
    let visState: DocumentVisibilityState = 'visible';

    const client = new SupabaseCompetitionClient({
      client: harness.client,
      visibilityTarget: visTarget,
      networkTarget: netTarget,
      getVisibilityState: () => visState,
    });

    await client.getCompetition({ competitionId: COMP_ID });
    expect(harness.invokeCalls[0]?.fnName).toBe('competition-api');
    expect(harness.invokeCalls[0]?.headers?.Authorization).toBe(`Bearer ${TOKEN}`);

    const updates: OnlineCompetitionSnapshot[] = [];
    client.watchCompetition(COMP_ID, initialSnap.version, {
      onUpdate: (snap) => updates.push(snap),
    });
    expect(harness.getChannelFilter()).toBe(`id=eq.${COMP_ID}`);

    // Stale version <= 3 MUST be ignored
    harness.emitCompetitionRow({
      id: COMP_ID,
      code: 'COPA',
      kind: 'tournament',
      status: 'WAITING',
      name: 'Old',
      config: initialSnap.config,
      host_user_id: HOST_UID,
      version: 2,
      state: initialSnap.state,
    });
    expect(updates).toHaveLength(0);

    // Version 4 > 3 MUST emit
    harness.emitCompetitionRow({
      id: COMP_ID,
      code: 'COPA',
      kind: 'tournament',
      status: 'WAITING',
      name: 'Fresh 4',
      config: initialSnap.config,
      host_user_id: HOST_UID,
      version: 4,
      state: initialSnap.state,
    });
    expect(updates).toHaveLength(1);
    expect(updates[0]?.version).toBe(4);

    // visibilitychange when visible triggers resync & emits version 5
    nextGetSnap = newerSnap;
    visTarget.dispatchEvent(new Event('visibilitychange'));
    await new Promise((r) => setTimeout(r, 15));
    expect(updates).toHaveLength(2);
    expect(updates[1]?.version).toBe(5);

    // online triggers resync cleanly even when hidden
    visState = 'hidden';
    nextGetSnap = makeCompetitionSnapshot('tournament', { version: 6, status: 'FINISHED' });
    netTarget.dispatchEvent(new Event('online'));
    await new Promise((r) => setTimeout(r, 15));
    expect(updates).toHaveLength(3);
    expect(updates[2]?.version).toBe(6);

    client.dispose();
  });

  it('renders Mesa|Torneo|Liga switcher, tournament waiting + Leyenda auto-fill copy, league custom 63-bot picker, and XSS-safe names', () => {
    const container = createFakeContainer();
    const cbs = makeLobbyCallbacks();

    // 1. Tournament Create Hub (size 4 / 8 / 16)
    renderOnlineLobbyView(
      container,
      {
        section: 'tournament',
        tab: 'create',
        playerName: 'Valen',
        createConfig: { playerCount: 2, targetScore: 30, withFlor: false },
        joinCode: '',
        preferredTeam: null,
        lobbySnapshot: null,
        viewerSeatId: 0,
        isBusy: false,
        busyLabel: null,
        errorMessage: null,
        copyFeedback: null,
        isOffline: false,
        isConfigured: true,
        connectionStatus: 'idle',
        competitionState: makeBaseCompState({ section: 'tournament' }),
      },
      cbs,
    );

    expect(container.innerHTML).toContain('data-testid="online-section-room"');
    expect(container.innerHTML).toContain('data-testid="online-section-tournament"');
    expect(container.innerHTML).toContain('data-testid="online-section-league"');
    expect(container.innerHTML).toContain('data-testid="online-tourn-size-4"');
    expect(container.innerHTML).toContain('data-testid="online-tourn-size-8"');
    expect(container.innerHTML).toContain('data-testid="online-tourn-size-16"');
    expect(container.innerHTML).toContain('Leyenda');

    // 2. Waiting tournament shows 2 of 8 + 6 Leyenda bots auto-fill note + escapes XSS
    const waitingTourn = makeCompetitionSnapshot('tournament');
    renderOnlineLobbyView(
      container,
      {
        section: 'tournament',
        tab: 'create',
        playerName: 'Valen',
        createConfig: { playerCount: 2, targetScore: 30, withFlor: false },
        joinCode: '',
        preferredTeam: null,
        lobbySnapshot: null,
        viewerSeatId: 0,
        isBusy: false,
        busyLabel: null,
        errorMessage: null,
        copyFeedback: null,
        isOffline: false,
        isConfigured: true,
        connectionStatus: 'connected',
        competitionState: makeBaseCompState({
          section: 'tournament',
          activeSnapshot: waitingTourn,
        }),
      },
      cbs,
    );

    expect(container.innerHTML).not.toContain('<script>');
    expect(container.innerHTML).toContain('&lt;Ana&gt;&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(container.innerHTML).toContain('Al iniciar se sumarán 6 bots Leyenda');
    expect(container.innerHTML).toContain('+6 bots Leyenda');

    // 3. League hub with 'Elegir bots' custom picker + 63 bots listed
    renderOnlineLobbyView(
      container,
      {
        section: 'league',
        tab: 'create',
        playerName: 'Valen',
        createConfig: { playerCount: 2, targetScore: 30, withFlor: false },
        joinCode: '',
        preferredTeam: null,
        lobbySnapshot: null,
        viewerSeatId: 0,
        isBusy: false,
        busyLabel: null,
        errorMessage: null,
        copyFeedback: null,
        isOffline: false,
        isConfigured: true,
        connectionStatus: 'idle',
        competitionState: makeBaseCompState({
          section: 'league',
          leagueDraft: {
            name: 'Mi Liga',
            format: 'elo',
            targetScore: 30,
            withFlor: false,
            botsMode: 'custom',
            selectedBots: [{ botId: 'bot_63', difficulty: 'leyenda' }],
            quickDifficulty: 'leyenda',
            searchQuery: '',
            filterDifficulty: 'all',
          },
        }),
      },
      cbs,
    );

    expect(container.innerHTML).toContain('data-testid="league-bots-none"');
    expect(container.innerHTML).toContain('data-testid="league-bots-suggested"');
    expect(container.innerHTML).toContain('data-testid="comp-bot-picker"');
    expect(container.innerHTML.match(/class="comp-bot-catalog-row /g) ?? []).toHaveLength(63);

    // 4. Match-over renders competition-specific return CTAs, escaped name, and retry sync UI
    const { state } = createMatch({ ...DEFAULT_RULES_CONFIG, playerCount: 2 }, 7);
    const finishedObs = { ...toPlayerObservation(state, 0), matchWinner: 0 as const };
    renderMatchOverView(
      container,
      finishedObs,
      { handsPlayed: 4, hand: [10, 4], truco: [6, 2], envido: [2, 0], flor: [0, 0], mazo: [0, 0] },
      createEmptyStats(),
      { onRematch: vi.fn(), onOpenStats: vi.fn(), onBackToMenu: vi.fn() },
      null,
      true,
      null,
      0,
      {
        roomCode: null,
        rivalLabel: 'Don Jacinto Ortiz · 1890 Elo',
        onBackToOnlineLobby: vi.fn(),
        competitionKind: 'tournament',
        competitionName: 'Copa <Amigos>',
        syncStatus: 'error',
        syncErrorMessage: 'Sin señal',
        onRetrySync: vi.fn(),
      },
    );

    expect(container.innerHTML).toContain('Volver al torneo');
    expect(container.innerHTML).toContain('data-testid="retry-comp-sync-btn"');
    expect(container.innerHTML).toContain('Sin señal');
    expect(container.innerHTML).toContain('Copa &lt;Amigos&gt;');
  });
});
