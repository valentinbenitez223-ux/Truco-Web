import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createMatch,
  DEFAULT_RULES_CONFIG,
  PlayerObservation,
  SeatId,
  toPlayerObservation,
} from '../../src/engine/index.js';
import { createInitialLeagueState } from '../../src/competition/index.js';
import { PwaUiState } from '../../src/pwa/register-sw.js';
import type { RoomLobbySnapshot, RoomTeamSignal } from '../../src/transport/protocol.js';
import {
  ensureAnonymousSession,
  getSupabaseClient,
  isOnlineConfigured,
  resetSupabaseClientForTests,
} from '../../src/transport/supabase-client.js';
import {
  RealtimeChannelLike,
  RealtimePostgresPayloadLike,
  RoomSeatDbRow,
  RoomSeatViewDbRow,
  SelectFilterBuilderLike,
  SupabaseClientLike,
  SupabaseMatchTransport,
} from '../../src/transport/supabase-transport.js';
import type { TransportUpdate } from '../../src/transport/types.js';
import {
  ACTIVE_ONLINE_ROOM_STORAGE_KEY,
  clearSavedOnlineRoomSession,
  hasSupabaseEnvConfigured,
  parseSalaQueryParam,
  readSavedOnlineRoomSession,
  sanitizeRoomCodeDraft,
  SessionStorageLike,
  writeSavedOnlineRoomSession,
} from '../../src/ui/online-url.js';
import { createEmptyStats } from '../../src/storage/index.js';
import { formatDomainEvents, formatPendingBanner } from '../../src/ui/event-formatter.js';
import { renderMatchOverView } from '../../src/ui/match-over-view.js';
import { ModalCallbacks, renderModal } from '../../src/ui/modals.js';
import { renderMainMenuView } from '../../src/ui/setup-view.js';
import { renderTableView, TableCallbacks } from '../../src/ui/table-view.js';
import type {
  HandScoreBreakdown,
  MatchScoreBreakdown,
  TableAnimationHints,
  UiSettings,
} from '../../src/ui/types.js';

const ROOM_ID = '11111111-2222-4333-8444-555555555555';
const USER_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const TOKEN = 'jwt-test-123';

function createMemoryStorage(): SessionStorageLike & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getItem(key: string): string | null {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      store.set(key, value);
    },
    removeItem(key: string): void {
      store.delete(key);
    },
  };
}

function makeObservation(playerCount: 2 | 4 = 2, seed = 42, viewerSeatId: SeatId = 0): PlayerObservation {
  const { state } = createMatch({ ...DEFAULT_RULES_CONFIG, playerCount }, seed);
  return toPlayerObservation(state, viewerSeatId);
}

interface MockChannelRecord {
  readonly name: string;
  readonly subscriptions: Array<{
    readonly table: string;
    readonly filter?: string;
    readonly callback: (payload: RealtimePostgresPayloadLike) => void;
  }>;
  statusCallback?: (status: string, err?: Error) => void;
}

interface SelectQueryTrace {
  readonly table: string;
  readonly eqs: Array<{ readonly column: string; readonly value: string | number | boolean }>;
}

interface MockSupabaseHarness {
  readonly client: SupabaseClientLike;
  readonly channels: MockChannelRecord[];
  readonly invokeCalls: Array<{
    readonly fnName: string;
    readonly body: unknown;
    readonly headers: Record<string, string> | undefined;
  }>;
  readonly selectQueries: SelectQueryTrace[];
  readonly setAuthTokens: Array<string | null>;
  setInvokeHandler(
    fnName: string,
    handler: (body: unknown, headers: Record<string, string> | undefined) => Promise<{ data: unknown; error: unknown }>,
  ): void;
  setSeatsRows(rows: readonly RoomSeatDbRow[]): void;
  setSeatViewRow(row: RoomSeatViewDbRow | null): void;
  emitSeatViewChange(row: RoomSeatViewDbRow, eventType?: string): void;
  emitSeatChange(row: RoomSeatDbRow, eventType?: string): void;
  emitChannelStatus(status: string, err?: Error): void;
}

function createMockSupabaseHarness(): MockSupabaseHarness {
  const channels: MockChannelRecord[] = [];
  const invokeCalls: MockSupabaseHarness['invokeCalls'] = [];
  const selectQueries: SelectQueryTrace[] = [];
  const setAuthTokens: Array<string | null> = [];
  const handlers = new Map<
    string,
    (body: unknown, headers: Record<string, string> | undefined) => Promise<{ data: unknown; error: unknown }>
  >();

  let seatsRows: readonly RoomSeatDbRow[] = [];
  let seatViewRow: RoomSeatViewDbRow | null = null;

  const client: SupabaseClientLike = {
    auth: {
      async getSession() {
        return {
          data: {
            session: {
              access_token: TOKEN,
              expires_at: Math.floor(Date.now() / 1000) + 3600,
              user: { id: USER_ID },
            },
          },
          error: null,
        };
      },
      async signInAnonymously() {
        return {
          data: {
            session: {
              access_token: TOKEN,
              user: { id: USER_ID },
            },
            user: { id: USER_ID },
          },
          error: null,
        };
      },
    },
    realtime: {
      setAuth(token: string | null) {
        setAuthTokens.push(token);
      },
    },
    functions: {
      async invoke(fnName, options) {
        invokeCalls.push({ fnName, body: options?.body, headers: options?.headers });
        const handler = handlers.get(fnName);
        if (!handler) {
          throw new Error(`Unexpected function invoke: ${fnName}`);
        }
        return handler(options?.body, options?.headers);
      },
    },
    from(table: string) {
      return {
        select(_columns: string) {
          const eqs: SelectQueryTrace['eqs'] = [];
          const builder: SelectFilterBuilderLike = {
            eq(column, value) {
              eqs.push({ column, value });
              return builder;
            },
            order(_column, _opts) {
              selectQueries.push({ table, eqs: [...eqs] });
              const data = table === 'room_seats' ? [...seatsRows] : [];
              return Promise.resolve({ data, error: null });
            },
            maybeSingle() {
              selectQueries.push({ table, eqs: [...eqs] });
              const data = table === 'room_seat_views' ? seatViewRow : null;
              return Promise.resolve({ data, error: null });
            },
          };
          return builder;
        },
      };
    },
    channel(name: string): RealtimeChannelLike {
      const record: MockChannelRecord = { name, subscriptions: [] };
      channels.push(record);
      const ch: RealtimeChannelLike = {
        on(_type, filter, callback) {
          record.subscriptions.push({
            table: filter.table,
            filter: filter.filter,
            callback,
          });
          return ch;
        },
        subscribe(cb) {
          record.statusCallback = cb;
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
    channels,
    invokeCalls,
    selectQueries,
    setAuthTokens,
    setInvokeHandler(fnName, handler) {
      handlers.set(fnName, handler);
    },
    setSeatsRows(rows) {
      seatsRows = rows;
    },
    setSeatViewRow(row) {
      seatViewRow = row;
    },
    emitSeatViewChange(row, eventType = 'UPDATE') {
      const ch = channels[channels.length - 1];
      const sub = ch?.subscriptions.find((s) => s.table === 'room_seat_views');
      sub?.callback({ eventType, new: row as unknown as Record<string, unknown> });
    },
    emitSeatChange(row, eventType = 'INSERT') {
      const ch = channels[channels.length - 1];
      const sub = ch?.subscriptions.find((s) => s.table === 'room_seats');
      sub?.callback({ eventType, new: row as unknown as Record<string, unknown> });
    },
    emitChannelStatus(status, err) {
      const ch = channels[channels.length - 1];
      ch?.statusCallback?.(status, err);
    },
  };
}

function makeLobbySnapshot(
  playerCount: 2 | 4 = 2,
  seatsCount = 1,
  status: RoomLobbySnapshot['status'] = 'WAITING',
): RoomLobbySnapshot {
  const seats = Array.from({ length: seatsCount }, (_, seatId) => ({
    seatId,
    teamId: (seatId % 2) as 0 | 1,
    displayName: seatId === 0 ? 'Valen' : `Amigo ${seatId + 1}`,
    connected: true,
    isHost: seatId === 0,
  }));
  return {
    roomId: ROOM_ID,
    code: 'TRK4',
    status,
    config: { playerCount, targetScore: 30, withFlor: false },
    version: status === 'WAITING' ? 0 : 1,
    seats,
  };
}

function makeSettings(): UiSettings {
  return {
    highContrast: false,
    speed: 'normal',
    difficulty: 'normal',
    personality: 'equilibrado',
    quickPersonality: 'equilibrado',
    soundEnabled: true,
    soundVolume: 0.7,
    rivalBanterEnabled: true,
  };
}

function makePwaState(isOffline: boolean): PwaUiState {
  return {
    isOffline,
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
  };
}

describe('u28 — Supabase online transport, URL deep-link y degradación offline', () => {
  beforeEach(() => {
    resetSupabaseClientForTests();
  });

  afterEach(() => {
    resetSupabaseClientForTests();
    vi.restoreAllMocks();
  });

  it('degrada limpio sin variables de entorno o con placeholders de .env.example y deshabilita el acceso en Menú', () => {
    expect(isOnlineConfigured({})).toBe(false);
    expect(hasSupabaseEnvConfigured({})).toBe(false);
    expect(
      isOnlineConfigured({
        VITE_SUPABASE_URL: 'https://your-project-ref.supabase.co',
        VITE_SUPABASE_ANON_KEY: 'your-supabase-anon-key',
      }),
    ).toBe(false);
    expect(
      isOnlineConfigured({
        VITE_SUPABASE_URL: 'ftp://invalid.supabase.co',
        VITE_SUPABASE_ANON_KEY: 'anon-key',
      }),
    ).toBe(false);
    expect(getSupabaseClient({})).toBeNull();
    expect(
      isOnlineConfigured({
        VITE_SUPABASE_URL: 'https://demo-truco.supabase.co/',
        VITE_SUPABASE_ANON_KEY: 'sb-anon-123',
      }),
    ).toBe(true);

    const container = { innerHTML: '', querySelector: () => null } as unknown as HTMLElement;
    const league = createInitialLeagueState(77, 1000, 'Valen');
    const noopCallbacks = {
      onOpenQuickMatch: () => undefined,
      onOpenOnline: () => undefined,
      onOpenRanked: () => undefined,
      onOpenTournaments: () => undefined,
      onOpenAcademia: () => undefined,
      onOpenRanks: () => undefined,
      onOpenScorer: () => undefined,
      onOpenSettings: () => undefined,
      onOpenStats: () => undefined,
      onResumeMatch: () => undefined,
      onChangePlayerName: () => undefined,
    };

    renderMainMenuView(container, makeSettings(), null, makePwaState(false), league, null, noopCallbacks, {
      enabled: false,
      disabledReason: 'Servidor online no configurado',
    });
    expect(container.innerHTML).toContain('data-testid="menu-online-btn"');
    expect(container.innerHTML).toContain('aria-disabled="true"');
    expect(container.innerHTML).toContain('data-testid="menu-online-disabled-reason"');
    expect(container.innerHTML).toContain('Servidor online no configurado');

    renderMainMenuView(container, makeSettings(), null, makePwaState(true), league, null, noopCallbacks, {
      enabled: false,
      disabledReason: 'Sin conexión · Requiere internet',
    });
    expect(container.innerHTML).toContain('Sin conexión · Requiere internet');

    renderMainMenuView(container, makeSettings(), null, makePwaState(false), league, null, noopCallbacks, {
      enabled: true,
    });
    expect(container.innerHTML).toContain('Jugar con amigos');
    expect(container.innerHTML).not.toContain('menu-online-disabled-reason');
  });

  it('parsea ?sala=ABCD válidamente y rechaza códigos ambiguos o malformados', () => {
    expect(parseSalaQueryParam('?sala=trk4')).toBe('TRK4');
    expect(parseSalaQueryParam('?seed=99&sala=AbCd')).toBe('ABCD');
    expect(parseSalaQueryParam('https://truco.app/?sala=xyz9')).toBe('XYZ9');
    expect(parseSalaQueryParam('?sala=O0I1')).toBeNull();
    expect(parseSalaQueryParam('?sala=AB')).toBeNull();
    expect(parseSalaQueryParam('?sala=TRK45')).toBeNull();
    expect(parseSalaQueryParam('')).toBeNull();
    expect(sanitizeRoomCodeDraft('o0a b!29z')).toBe('AB29');
  });

  it('reutiliza sesión anónima existente o llama signInAnonymously + realtime.setAuth cuando falta sesión', async () => {
    const setAuthCalls: Array<string | null> = [];
    const signInMock = vi.fn(async () => ({
      data: { session: { access_token: 'anon-jwt', user: { id: USER_ID } } },
      error: null,
    }));

    const existingSessionClient = {
      auth: {
        getSession: vi.fn(async () => ({
          data: {
            session: {
              access_token: 'persisted-jwt',
              expires_at: Math.floor(Date.now() / 1000) + 3600,
              user: { id: USER_ID },
            },
          },
          error: null,
        })),
        signInAnonymously: signInMock,
      },
      realtime: {
        setAuth: (t: string | null) => setAuthCalls.push(t),
      },
    };

    const s1 = await ensureAnonymousSession(existingSessionClient);
    expect(s1).toEqual({ userId: USER_ID, accessToken: 'persisted-jwt' });
    expect(signInMock).not.toHaveBeenCalled();
    expect(setAuthCalls).toEqual(['persisted-jwt']);

    const coldClient = {
      auth: {
        getSession: vi.fn(async () => ({ data: { session: null }, error: null })),
        signInAnonymously: signInMock,
      },
      realtime: {
        setAuth: (t: string | null) => setAuthCalls.push(t),
      },
    };

    const s2 = await ensureAnonymousSession(coldClient);
    expect(s2).toEqual({ userId: USER_ID, accessToken: 'anon-jwt' });
    expect(signInMock).toHaveBeenCalledTimes(1);
    expect(setAuthCalls).toEqual(['persisted-jwt', 'anon-jwt']);
  });

  it('persiste { roomCode, roomId } en sessionStorage, filtra versiones antiguas/iguales y solo avanza versiones > currentVersion', async () => {
    const harness = createMockSupabaseHarness();
    const storage = createMemoryStorage();
    const obsV5 = makeObservation(2, 100);
    const obsV3 = makeObservation(2, 101);
    const obsV6 = makeObservation(2, 102);

    harness.setInvokeHandler('room-create', async () => ({
      data: {
        ok: true,
        data: {
          room: makeLobbySnapshot(2, 1, 'WAITING'),
          seatId: 0,
        },
      },
      error: null,
    }));
    harness.setInvokeHandler('room-leave', async () => ({
      data: {
        ok: true,
        data: { roomId: ROOM_ID, status: 'ABANDONED', outcome: 'ROOM_CLOSED' },
      },
      error: null,
    }));

    const transport = new SupabaseMatchTransport({
      client: harness.client,
      sessionStorage: storage,
      visibilityTarget: null,
      networkTarget: null,
    });

    const updates: TransportUpdate[] = [];
    transport.subscribe((u) => updates.push(u));

    const createRes = await transport.createRoom({
      config: { playerCount: 2, targetScore: 30, withFlor: false },
      displayName: 'Valen',
    });
    expect(createRes.ok).toBe(true);
    expect(harness.invokeCalls[0]).toEqual({
      fnName: 'room-create',
      body: { config: { playerCount: 2, targetScore: 30, withFlor: false }, displayName: 'Valen' },
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
    expect(readSavedOnlineRoomSession(storage)).toEqual({ roomCode: 'TRK4', roomId: ROOM_ID });
    expect(JSON.parse(storage.getItem(ACTIVE_ONLINE_ROOM_STORAGE_KEY)!)).toEqual({
      roomCode: 'TRK4',
      roomId: ROOM_ID,
    });

    // Verify Realtime filters match room_id & user_id
    expect(harness.channels[0]?.subscriptions.map((s) => ({ table: s.table, filter: s.filter }))).toEqual([
      { table: 'room_seat_views', filter: `room_id=eq.${ROOM_ID},user_id=eq.${USER_ID}` },
      { table: 'room_seats', filter: `room_id=eq.${ROOM_ID}` },
    ]);

    // Advance initial state to v5
    harness.emitSeatViewChange({
      room_id: ROOM_ID,
      seat_id: 0,
      user_id: USER_ID,
      version: 5,
      observation: obsV5,
      last_events: [],
      team_signals: [],
    });
    expect(transport.getCurrentVersion()).toBe(5);
    expect(transport.getObservation()).toBe(obsV5);

    const stateSyncCountAfterV5 = updates.filter((u) => u.type === 'STATE_SYNC').length;
    expect(stateSyncCountAfterV5).toBe(1);

    // Out-of-order stale v3 must be ignored completely
    harness.emitSeatViewChange({
      room_id: ROOM_ID,
      seat_id: 0,
      user_id: USER_ID,
      version: 3,
      observation: obsV3,
      last_events: [],
      team_signals: [],
    });
    expect(transport.getCurrentVersion()).toBe(5);
    expect(transport.getObservation()).toBe(obsV5);
    expect(updates.filter((u) => u.type === 'STATE_SYNC').length).toBe(1);

    // Duplicate version 5 does NOT rollback observation, but delivers new team_signal once
    const sig: RoomTeamSignal = {
      seatId: 2,
      teamId: 0,
      signal: 'ancho_espada',
      handNumber: obsV5.handNumber,
      sentAt: '2026-12-06T00:00:01Z',
    };
    harness.emitSeatViewChange({
      room_id: ROOM_ID,
      seat_id: 0,
      user_id: USER_ID,
      version: 5,
      observation: obsV3,
      last_events: [],
      team_signals: [sig],
    });
    expect(transport.getObservation()).toBe(obsV5);
    expect(updates.filter((u) => u.type === 'STATE_SYNC').length).toBe(1);
    expect(updates.filter((u) => u.type === 'TEAM_SIGNAL')).toHaveLength(1);

    // Monotonic v6 advances state
    harness.emitSeatViewChange({
      room_id: ROOM_ID,
      seat_id: 0,
      user_id: USER_ID,
      version: 6,
      observation: obsV6,
      last_events: [],
      team_signals: [sig],
    });
    expect(transport.getCurrentVersion()).toBe(6);
    expect(transport.getObservation()).toBe(obsV6);
    expect(updates.filter((u) => u.type === 'STATE_SYNC').length).toBe(2);
    // Repeated signal in v6 was deduplicated
    expect(updates.filter((u) => u.type === 'TEAM_SIGNAL')).toHaveLength(1);

    // leaveRoom clears sessionStorage and invokes room-leave
    const leaveRes = await transport.leaveRoom();
    expect(leaveRes.ok).toBe(true);
    expect(readSavedOnlineRoomSession(storage)).toBeNull();
    expect(harness.invokeCalls.some((c) => c.fnName === 'room-leave')).toBe(true);
    transport.dispose();
  });

  it('resincroniza haciendo SELECT directo en visibilitychange (visible) y evento online', async () => {
    const harness = createMockSupabaseHarness();
    const visibilityTarget = new EventTarget();
    const networkTarget = new EventTarget();
    let visState: DocumentVisibilityState = 'hidden';

    const obsV1 = makeObservation(2, 200);
    const obsV2 = makeObservation(2, 201);
    const obsV3 = makeObservation(2, 202);

    harness.setInvokeHandler('room-join', async () => ({
      data: {
        ok: true,
        data: {
          room: makeLobbySnapshot(2, 2, 'PLAYING'),
          seatId: 0,
          reconnected: false,
          view: {
            roomId: ROOM_ID,
            seatId: 0,
            version: 1,
            observation: obsV1,
            lastEvents: [],
            teamSignals: [],
          },
        },
      },
      error: null,
    }));

    const transport = new SupabaseMatchTransport({
      client: harness.client,
      sessionStorage: createMemoryStorage(),
      visibilityTarget,
      networkTarget,
      getVisibilityState: () => visState,
    });

    await transport.joinRoom({ code: 'TRK4', displayName: 'Valen' });
    expect(transport.getCurrentVersion()).toBe(1);
    expect(harness.selectQueries).toHaveLength(0);

    // Backgrounding ('hidden') must NOT trigger SELECT
    visState = 'hidden';
    visibilityTarget.dispatchEvent(new Event('visibilitychange'));
    await Promise.resolve();
    expect(harness.selectQueries).toHaveLength(0);

    // Returning to foreground ('visible') must trigger SELECT on room_seats & room_seat_views
    harness.setSeatsRows([
      { room_id: ROOM_ID, seat_id: 0, user_id: USER_ID, display_name: 'Valen', connected: true },
      { room_id: ROOM_ID, seat_id: 1, user_id: 'bbbb', display_name: 'Sofi', connected: true },
    ]);
    harness.setSeatViewRow({
      room_id: ROOM_ID,
      seat_id: 0,
      user_id: USER_ID,
      version: 2,
      observation: obsV2,
      last_events: [],
      team_signals: [],
    });

    visState = 'visible';
    visibilityTarget.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(transport.getCurrentVersion()).toBe(2));

    expect(transport.getObservation()).toBe(obsV2);
    expect(transport.getSeatNames()).toEqual({ 0: 'Valen', 1: 'Sofi' });
    expect(harness.selectQueries).toContainEqual({
      table: 'room_seats',
      eqs: [{ column: 'room_id', value: ROOM_ID }],
    });
    expect(harness.selectQueries).toContainEqual({
      table: 'room_seat_views',
      eqs: [
        { column: 'room_id', value: ROOM_ID },
        { column: 'user_id', value: USER_ID },
      ],
    });

    // 'online' event triggers another SELECT resync
    harness.setSeatViewRow({
      room_id: ROOM_ID,
      seat_id: 0,
      user_id: USER_ID,
      version: 3,
      observation: obsV3,
      last_events: [],
      team_signals: [],
    });
    networkTarget.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(transport.getCurrentVersion()).toBe(3));
    expect(transport.getObservation()).toBe(obsV3);

    transport.dispose();
  });

  it('maneja 409 VERSION_CONFLICT (FunctionsHttpError y payload directo) ejecutando resync() automático', async () => {
    const harness = createMockSupabaseHarness();
    const obsV1 = makeObservation(2, 300);
    const obsV2 = makeObservation(2, 301);
    const obsV3 = makeObservation(2, 302);

    harness.setInvokeHandler('room-join', async () => ({
      data: {
        ok: true,
        data: {
          room: makeLobbySnapshot(2, 2, 'PLAYING'),
          seatId: 0,
          reconnected: false,
          view: {
            roomId: ROOM_ID,
            seatId: 0,
            version: 1,
            observation: obsV1,
            lastEvents: [],
            teamSignals: [],
          },
        },
      },
      error: null,
    }));

    const transport = new SupabaseMatchTransport({
      client: harness.client,
      sessionStorage: createMemoryStorage(),
      visibilityTarget: null,
      networkTarget: null,
    });
    await transport.joinRoom({ code: 'TRK4', displayName: 'Valen' });

    // Case 1: FunctionsHttpError with HTTP 409 Response context
    harness.setSeatsRows([
      { room_id: ROOM_ID, seat_id: 0, user_id: USER_ID, display_name: 'Valen', connected: true },
      { room_id: ROOM_ID, seat_id: 1, user_id: 'bbbb', display_name: 'Nico', connected: true },
    ]);
    harness.setSeatViewRow({
      room_id: ROOM_ID,
      seat_id: 0,
      user_id: USER_ID,
      version: 2,
      observation: obsV2,
      last_events: [],
      team_signals: [],
    });
    harness.setInvokeHandler('room-action', async () => ({
      data: null,
      error: {
        message: 'Edge Function returned a non-2xx status code',
        context: new Response(
          JSON.stringify({
            ok: false,
            error: { code: 'VERSION_CONFLICT', message: 'La mesa avanzó a la versión 2.' },
          }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        ),
      },
    }));

    const res1 = await transport.dispatchAction({ type: 'CALL_TRUCO', seatId: 0 });
    expect(res1.accepted).toBe(false);
    expect(res1.error).toBe('La mesa avanzó a la versión 2.');
    expect(res1.observation).toBe(obsV2);
    expect(transport.getCurrentVersion()).toBe(2);

    // Case 2: Direct error payload { ok: false, error: { code: 'VERSION_CONFLICT', ... } }
    harness.setSeatViewRow({
      room_id: ROOM_ID,
      seat_id: 0,
      user_id: USER_ID,
      version: 3,
      observation: obsV3,
      last_events: [],
      team_signals: [],
    });
    harness.setInvokeHandler('room-action', async () => ({
      data: {
        ok: false,
        error: { code: 'VERSION_CONFLICT', message: 'Conflicto directo de versión.' },
      },
      error: null,
    }));

    const res2 = await transport.dispatchAction({ type: 'CALL_ENVIDO', seatId: 0 });
    expect(res2.accepted).toBe(false);
    expect(res2.error).toBe('Conflicto directo de versión.');
    expect(res2.observation).toBe(obsV3);
    expect(transport.getCurrentVersion()).toBe(3);

    transport.dispose();
  });

  it('envía señas vía room-signal sin duplicar y registra ROOM_ABANDONED limpiando sessionStorage', async () => {
    const harness = createMockSupabaseHarness();
    const storage = createMemoryStorage();
    const obs4 = makeObservation(4, 500);

    harness.setInvokeHandler('room-join', async () => ({
      data: {
        ok: true,
        data: {
          room: makeLobbySnapshot(4, 4, 'PLAYING'),
          seatId: 0,
          reconnected: false,
          view: {
            roomId: ROOM_ID,
            seatId: 0,
            version: 1,
            observation: obs4,
            lastEvents: [],
            teamSignals: [],
          },
        },
      },
      error: null,
    }));

    const sentSignal: RoomTeamSignal = {
      seatId: 0,
      teamId: 0,
      signal: 'ancho_basto',
      handNumber: obs4.handNumber,
      sentAt: '2026-12-06T00:00:02Z',
    };
    harness.setInvokeHandler('room-signal', async () => ({
      data: { ok: true, data: { signal: sentSignal } },
      error: null,
    }));

    const transport = new SupabaseMatchTransport({
      client: harness.client,
      sessionStorage: storage,
      visibilityTarget: null,
      networkTarget: null,
    });

    const updates: TransportUpdate[] = [];
    transport.subscribe((u) => updates.push(u));

    await transport.joinRoom({ code: 'TRK4', displayName: 'Valen' });
    expect(readSavedOnlineRoomSession(storage)).toEqual({ roomCode: 'TRK4', roomId: ROOM_ID });

    await transport.sendTeamSignal('ancho_basto');
    expect(harness.invokeCalls.some((c) => c.fnName === 'room-signal')).toBe(true);
    expect(updates.filter((u) => u.type === 'TEAM_SIGNAL')).toHaveLength(1);

    // Same signal coming back on Realtime is deduplicated
    harness.emitSeatViewChange({
      room_id: ROOM_ID,
      seat_id: 0,
      user_id: USER_ID,
      version: 2,
      observation: obs4,
      last_events: [],
      team_signals: [sentSignal],
    });
    expect(updates.filter((u) => u.type === 'TEAM_SIGNAL')).toHaveLength(1);

    // Opponent seat abandons match
    harness.emitSeatViewChange({
      room_id: ROOM_ID,
      seat_id: 0,
      user_id: USER_ID,
      version: 3,
      observation: { ...obs4, phase: 'MATCH_OVER', matchWinner: 0 },
      last_events: [{ type: 'ROOM_ABANDONED', bySeatId: 1, winnerTeam: 0 }],
      team_signals: [],
    });

    expect(transport.getAbandonedInfo()).toEqual({
      bySeatId: 1,
      byName: 'Amigo 2',
      winnerTeam: 0,
    });
    expect(readSavedOnlineRoomSession(storage)).toBeNull();

    // Direct helper coverage for clearSavedOnlineRoomSession / writeSavedOnlineRoomSession
    writeSavedOnlineRoomSession({ roomCode: 'TRK4', roomId: ROOM_ID }, storage);
    expect(readSavedOnlineRoomSession(storage)).toEqual({ roomCode: 'TRK4', roomId: ROOM_ID });
    clearSavedOnlineRoomSession(storage);
    expect(readSavedOnlineRoomSession(storage)).toBeNull();

    transport.dispose();
  });
});

describe('u28 — etiquetas 1v1 online sin textos de IA', () => {
  function createFakeContainer(): HTMLElement {
    return {
      innerHTML: '',
      querySelector: () => null,
      querySelectorAll: () => [],
    } as unknown as HTMLElement;
  }

  function makeTableCallbacks(): TableCallbacks {
    return {
      onAction: () => undefined,
      onOpenMazoConfirm: () => undefined,
      onToggleMute: () => undefined,
      onOpenHelp: () => undefined,
      onOpenSettings: () => undefined,
      onOpenScoreboard: () => undefined,
    };
  }

  function makeModalCallbacks(): ModalCallbacks {
    return {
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
    };
  }

  const EMPTY_HAND_BREAKDOWN: HandScoreBreakdown = {
    flor: [0, 0],
    envido: [0, 0],
    truco: [0, 3],
    mazo: [0, 0],
    hand: [0, 3],
    details: [],
  };

  const ANIM_HINTS: TableAnimationHints = {
    lastPlayedCardKey: null,
    freshOppBubbleSeq: null,
    freshPlayerBubbleSeq: null,
    prevScores: [0, 0],
  };

  const ONLINE_UI_STATE = {
    roomCode: 'TRK4',
    connectionStatus: 'connected' as const,
    isSubmittingAction: false,
    abandoned: null,
  };

  it('usa el nombre real del rival en 1v1 online (mesa, baza, Retruco, Ganó y turno) sin textos IA', () => {
    const base = makeObservation(2, 91);
    const seatNames = { 0: 'Valen', 1: 'Santi' };
    const handOverObs: PlayerObservation = {
      ...base,
      phase: 'HAND_OVER',
      handWinner: 1,
      activeSeatId: null,
      teams: [
        { id: 0, score: 1 },
        { id: 1, score: 3 },
      ],
      truco: {
        level: 2,
        pendingLevel: null,
        quieroOwner: 1,
        pendingCallerSeatId: null,
        pendingResponderSeatId: null,
        suspendedByEnvidoOrFlor: false,
      },
      tricks: [{ plays: [], winnerTeam: 1, winnerSeatId: 1 }],
    };

    const container = createFakeContainer();
    renderTableView(
      container,
      handOverObs,
      [],
      EMPTY_HAND_BREAKDOWN,
      null,
      null,
      'Santi',
      'fallback',
      true,
      false,
      0,
      ANIM_HINTS,
      makeTableCallbacks(),
      null,
      { active: false, text: null },
      null,
      null,
      undefined,
      false,
      0,
      seatNames,
      ONLINE_UI_STATE,
    );

    expect(container.innerHTML).toContain('Ganó Santi');
    expect(container.innerHTML).toContain('Quiero: Santi');
    expect(container.innerHTML).toContain('trick-badge is-ia">Santi<');
    expect(container.innerHTML).toContain('Santi');
    expect(container.innerHTML).not.toContain('Ganó la IA');
    expect(container.innerHTML).not.toContain('Quiero: IA');
    expect(container.innerHTML).not.toContain('>IA<');
    expect(container.innerHTML).not.toContain('Turno de la IA');

    const playingObs: PlayerObservation = {
      ...base,
      phase: 'PLAYING',
      activeSeatId: 1,
    };
    renderTableView(
      container,
      playingObs,
      [],
      EMPTY_HAND_BREAKDOWN,
      null,
      null,
      'Santi',
      'fallback',
      true,
      false,
      0,
      ANIM_HINTS,
      makeTableCallbacks(),
      null,
      { active: false, text: null },
      null,
      null,
      undefined,
      false,
      0,
      seatNames,
      ONLINE_UI_STATE,
    );

    expect(container.innerHTML).toContain('Turno de Santi…');
    expect(container.innerHTML).not.toContain('Turno de la IA');
  });

  it('normaliza a "Rival" cuando el oponente online mantiene el apodo por defecto "Vos"', () => {
    const base = makeObservation(2, 92);
    const seatNames = { 0: 'Valen', 1: 'Vos' };
    const handOverObs: PlayerObservation = {
      ...base,
      phase: 'HAND_OVER',
      handWinner: 1,
      activeSeatId: null,
      truco: {
        level: 1,
        pendingLevel: null,
        quieroOwner: 1,
        pendingCallerSeatId: null,
        pendingResponderSeatId: null,
        suspendedByEnvidoOrFlor: false,
      },
      tricks: [{ plays: [], winnerTeam: 1, winnerSeatId: 1 }],
    };

    const container = createFakeContainer();
    renderTableView(
      container,
      handOverObs,
      [],
      EMPTY_HAND_BREAKDOWN,
      null,
      null,
      'Rival',
      'fallback',
      true,
      false,
      0,
      ANIM_HINTS,
      makeTableCallbacks(),
      null,
      { active: false, text: null },
      null,
      null,
      undefined,
      false,
      0,
      seatNames,
      ONLINE_UI_STATE,
    );

    expect(container.innerHTML).toContain('Ganó el rival');
    expect(container.innerHTML).toContain('Quiero: Rival');
    expect(container.innerHTML).toContain('trick-badge is-ia">Rival<');
    expect(container.innerHTML).not.toContain('Ganó la IA');
    expect(container.innerHTML).not.toContain('>IA<');
    expect(container.innerHTML).not.toMatch(/opp-top-zone[\s\S]*?<span class="seat-name">Vos<\/span>/);

    const playingObs: PlayerObservation = {
      ...base,
      phase: 'PLAYING',
      activeSeatId: 1,
    };
    renderTableView(
      container,
      playingObs,
      [],
      EMPTY_HAND_BREAKDOWN,
      null,
      null,
      'Rival',
      'fallback',
      true,
      false,
      0,
      ANIM_HINTS,
      makeTableCallbacks(),
      null,
      { active: false, text: null },
      null,
      null,
      undefined,
      false,
      0,
      seatNames,
      ONLINE_UI_STATE,
    );

    expect(container.innerHTML).toContain('Turno del rival…');
    expect(container.innerHTML).not.toContain('Turno de la IA');

    const pendingObs: PlayerObservation = {
      ...base,
      phase: 'AWAITING_TRUCO_RESPONSE',
      activeSeatId: 1,
      truco: {
        level: 0,
        pendingLevel: 1,
        quieroOwner: null,
        pendingCallerSeatId: 0,
        pendingResponderSeatId: 1,
        suspendedByEnvidoOrFlor: false,
      },
    };
    expect(formatPendingBanner(pendingObs, 0, undefined, true)).toBe('Truco — Responde el rival');
  });

  it('formatea eventos de dominio en 1v1 online usando el nombre real del rival sin IA', () => {
    const nextId = { value: 0 };
    const formatted = formatDomainEvents(
      [
        { type: 'ENVIDO_ACCEPTED', seatId: 1, points: 2, winnerTeam: 1 },
        { type: 'TRUCO_REJECTED', seatId: 0, points: 2, winnerTeam: 1 },
        { type: 'HAND_ENDED', handNumber: 1, winnerTeam: 1, points: 2 },
      ],
      1,
      nextId,
      2,
      0,
      { 0: 'Valen', 1: 'Santi' },
    );

    const texts = formatted.logEntries.map((entry) => entry.text).join('\n');
    expect(texts).toContain('Santi');
    expect(texts).toContain('Envido querido: +2 para Santi.');
    expect(texts).toContain('Valen rechazó el Truco (+2 para Santi).');
    expect(texts).toContain('Fin de mano 1: ganó Santi (+2).');
    expect(texts).not.toMatch(/\bIA\b/);
  });

  it('omite textos "IA" y escapa HTML en MatchOverView y Modal de Tanteador online 1v1', () => {
    const base = makeObservation(2, 93);
    const matchOverObs: PlayerObservation = {
      ...base,
      phase: 'MATCH_OVER',
      matchWinner: 1,
      teams: [
        { id: 0, score: 12 },
        { id: 1, score: 30 },
      ],
    };
    const breakdown: MatchScoreBreakdown = {
      flor: [0, 0],
      envido: [2, 6],
      truco: [10, 18],
      mazo: [0, 0],
      hand: [0, 6],
      handsPlayed: 8,
    };

    const matchOverContainer = createFakeContainer();
    renderMatchOverView(
      matchOverContainer,
      matchOverObs,
      breakdown,
      createEmptyStats(),
      {
        onRematch: () => undefined,
        onOpenStats: () => undefined,
        onBackToMenu: () => undefined,
      },
      null,
      true,
      null,
      0,
      {
        roomCode: 'TRK4',
        rivalLabel: 'Vos',
        onBackToOnlineLobby: () => undefined,
      },
    );

    expect(matchOverContainer.innerHTML).toContain('Rival');
    expect(matchOverContainer.innerHTML).not.toContain('>IA<');

    const scoreboardContainer = createFakeContainer();
    renderModal(
      scoreboardContainer,
      'scoreboard',
      makeSettings(),
      matchOverObs,
      [{ id: 1, handNumber: 1, text: 'Fin de mano 1: ganó Santi (+3).', tone: 'winner' }],
      makePwaState(false),
      makeModalCallbacks(),
      'quick',
      'Santi',
      DEFAULT_RULES_CONFIG,
      30,
      undefined,
      [],
      2,
      false,
      undefined,
      0,
      true,
      { 0: 'Valen', 1: 'Santi' },
    );

    expect(scoreboardContainer.innerHTML).toContain('Santi');
    expect(scoreboardContainer.innerHTML).toContain('+3 Santi');
    expect(scoreboardContainer.innerHTML).not.toContain('>IA<');

    const xssScoreboardContainer = createFakeContainer();
    renderModal(
      xssScoreboardContainer,
      'scoreboard',
      makeSettings(),
      matchOverObs,
      [],
      makePwaState(false),
      makeModalCallbacks(),
      'quick',
      '<Ana>',
      DEFAULT_RULES_CONFIG,
      30,
      undefined,
      [],
      2,
      false,
      undefined,
      0,
      true,
      { 0: 'Valen', 1: '<Ana>' },
    );

    expect(xssScoreboardContainer.innerHTML).toContain('&lt;Ana&gt;');
    expect(xssScoreboardContainer.innerHTML).not.toContain('<Ana>');
    expect(xssScoreboardContainer.innerHTML).not.toContain('>IA<');
  });
});

