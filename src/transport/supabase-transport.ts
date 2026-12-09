import type { DomainEvent, PlayerObservation, SeatId, TeamId } from '../engine/index.js';
import {
  clearSavedOnlineRoomSession,
  parseSalaQueryParam,
  readSavedOnlineRoomSession,
  type SessionStorageLike,
  writeSavedOnlineRoomSession,
} from '../ui/online-url.js';
import {
  isRoomBotDifficulty,
  isRoomBotPersonality,
  isRoomTeamSignalId,
  normalizeRoomCode,
  type RoomActionRequest,
  type RoomBotDifficulty,
  type RoomBotPersonality,
  type RoomBotsRequest,
  type RoomBotsResponse,
  type RoomCreateRequest,
  type RoomCreateResponse,
  type RoomErrorPayload,
  type RoomEvent,
  type RoomFunctionName,
  type RoomFunctionResult,
  type RoomJoinRequest,
  type RoomJoinResponse,
  type RoomLeaveResponse,
  type RoomLobbySnapshot,
  type RoomRequestMap,
  type RoomResult,
  type RoomSeatInfo,
  type RoomSeatViewPayload,
  type RoomSignalRequest,
  type RoomTeamSignal,
} from './protocol.js';
import {
  ensureAnonymousSession,
  getSupabaseClient,
  isOnlineConfigured,
  resetSupabaseClientForTests,
  type SupabaseAuthLike,
} from './supabase-client.js';
import type {
  ActionDispatchResult,
  MatchTransport,
  PlayerAction,
  TeamSignalType,
  TransportUpdate,
} from './types.js';

export {
  ensureAnonymousSession,
  getSupabaseClient,
  isOnlineConfigured,
  parseSalaQueryParam,
  resetSupabaseClientForTests,
};

export interface RealtimePostgresPayloadLike {
  readonly eventType?: string;
  readonly new?: Record<string, unknown>;
  readonly old?: Record<string, unknown>;
}

export interface RealtimeChannelLike {
  on(
    type: 'postgres_changes',
    filter: {
      event: '*';
      schema: string;
      table: string;
      filter?: string;
    },
    callback: (payload: RealtimePostgresPayloadLike) => void,
  ): this;
  subscribe(callback?: (status: string, err?: Error) => void): this;
  unsubscribe?(): Promise<unknown>;
}

export interface SelectQueryBuilderLike {
  select(columns: string): SelectFilterBuilderLike;
}

export interface SelectFilterBuilderLike {
  eq(column: string, value: string | number | boolean): SelectFilterBuilderLike;
  order(
    column: string,
    options?: { ascending?: boolean },
  ): PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;
  maybeSingle(): PromiseLike<{ data: unknown | null; error: { message: string } | null }>;
}

export interface SupabaseClientLike {
  readonly auth: SupabaseAuthLike;
  readonly functions: {
    invoke(
      functionName: string,
      options?: {
        body?: unknown;
        headers?: Record<string, string>;
      },
    ): Promise<{ data: unknown; error: unknown }>;
  };
  from(table: string): SelectQueryBuilderLike;
  channel(name: string): RealtimeChannelLike;
  removeChannel?(channel: RealtimeChannelLike): Promise<unknown>;
  readonly realtime?: {
    setAuth?: (token: string | null) => unknown;
  };
}

export interface RoomSeatDbRow {
  readonly room_id: string;
  readonly seat_id: number;
  readonly user_id: string;
  readonly display_name: string;
  readonly connected: boolean;
  readonly is_bot?: boolean;
  readonly bot_id?: string | null;
  readonly bot_difficulty?: RoomBotDifficulty | null;
  readonly bot_personality?: RoomBotPersonality | null;
}

export interface RoomSeatViewDbRow {
  readonly room_id: string;
  readonly seat_id: number;
  readonly user_id: string;
  readonly version: number;
  readonly observation: PlayerObservation;
  readonly last_events?: readonly RoomEvent[];
  readonly team_signals?: readonly RoomTeamSignal[];
}

export interface RoomAbandonedInfo {
  readonly bySeatId: SeatId;
  readonly byName: string;
  readonly winnerTeam: TeamId;
}

export interface OnlineConnectionState {
  readonly connected: boolean;
  readonly reconnecting: boolean;
  readonly error?: string;
}

export interface SupabaseMatchTransportOptions {
  readonly client?: SupabaseClientLike | null;
  readonly sessionStorage?: SessionStorageLike | null;
  readonly visibilityTarget?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> | null;
  readonly networkTarget?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> | null;
  readonly getVisibilityState?: () => DocumentVisibilityState;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRoomErrorPayload(value: unknown): value is RoomErrorPayload {
  return (
    isRecord(value) &&
    typeof value.code === 'string' &&
    typeof value.message === 'string'
  );
}

function extractRoomErrorPayload(raw: unknown): RoomErrorPayload | null {
  if (!isRecord(raw)) {
    return null;
  }
  if (raw.ok === false && isRoomErrorPayload(raw.error)) {
    return raw.error;
  }
  if (isRoomErrorPayload(raw)) {
    return raw;
  }
  return null;
}

function isDomainEvent(event: RoomEvent): event is DomainEvent {
  return event.type !== 'ROOM_ABANDONED';
}

function teamOfSeat(seatId: SeatId): TeamId {
  return ((((seatId % 2) + 2) % 2) as TeamId);
}

function buildSignalKey(sig: RoomTeamSignal): string {
  return `${sig.handNumber}:${sig.seatId}:${sig.signal}:${sig.sentAt}`;
}

function parseSeatViewDbRow(raw: unknown): RoomSeatViewDbRow | null {
  if (!isRecord(raw)) {
    return null;
  }
  if (
    typeof raw.room_id !== 'string' ||
    typeof raw.seat_id !== 'number' ||
    typeof raw.version !== 'number' ||
    !isRecord(raw.observation)
  ) {
    return null;
  }
  const userId = typeof raw.user_id === 'string' ? raw.user_id.toLowerCase() : '';
  const lastEvents = Array.isArray(raw.last_events) ? (raw.last_events as RoomEvent[]) : [];
  const teamSignals = Array.isArray(raw.team_signals)
    ? (raw.team_signals as RoomTeamSignal[])
    : [];

  return {
    room_id: raw.room_id.toLowerCase(),
    seat_id: raw.seat_id,
    user_id: userId,
    version: raw.version,
    observation: raw.observation as unknown as PlayerObservation,
    last_events: lastEvents,
    team_signals: teamSignals,
  };
}

function parseSeatDbRow(raw: unknown): RoomSeatDbRow | null {
  if (!isRecord(raw)) {
    return null;
  }
  if (
    typeof raw.room_id !== 'string' ||
    typeof raw.seat_id !== 'number' ||
    typeof raw.user_id !== 'string' ||
    typeof raw.display_name !== 'string'
  ) {
    return null;
  }
  const isBot = typeof raw.is_bot === 'boolean' ? raw.is_bot : false;
  const botId = typeof raw.bot_id === 'string' ? raw.bot_id : null;
  const botDifficulty = isRoomBotDifficulty(raw.bot_difficulty) ? raw.bot_difficulty : null;
  const botPersonality = isRoomBotPersonality(raw.bot_personality) ? raw.bot_personality : null;
  return {
    room_id: raw.room_id.toLowerCase(),
    seat_id: raw.seat_id,
    user_id: raw.user_id.toLowerCase(),
    display_name: raw.display_name,
    connected: isBot ? true : typeof raw.connected === 'boolean' ? raw.connected : true,
    ...(isBot
      ? {
          is_bot: true,
          bot_id: botId,
          bot_difficulty: botDifficulty,
          bot_personality: botPersonality,
        }
      : {}),
  };
}

function seatDbRowToSeatInfo(row: RoomSeatDbRow, isHostSeat: boolean): RoomSeatInfo {
  const isBot = Boolean(row.is_bot);
  return {
    seatId: row.seat_id,
    teamId: teamOfSeat(row.seat_id),
    displayName: row.display_name,
    connected: isBot ? true : row.connected,
    isHost: !isBot && isHostSeat,
    ...(isBot
      ? {
          isBot: true,
          botId: row.bot_id ?? null,
          botDifficulty: row.bot_difficulty ?? null,
          botPersonality: row.bot_personality ?? null,
        }
      : {}),
  };
}

export class SupabaseMatchTransport implements MatchTransport {
  public readonly kind = 'remote' as const;

  private readonly client: SupabaseClientLike | null;
  private readonly sessionStorage: SessionStorageLike | null | undefined;
  private readonly visibilityTarget: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> | null;
  private readonly networkTarget: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> | null;
  private readonly getVisibilityState: () => DocumentVisibilityState;

  private viewerSeatId: SeatId = 0;
  private userId: string | null = null;
  private roomId: string | null = null;
  private roomCode: string | null = null;
  private currentVersion = 0;
  private observation: PlayerObservation | null = null;
  private lobbySnapshot: RoomLobbySnapshot | null = null;
  private hostSeatId: SeatId = 0;
  private seatsBySeatId = new Map<number, RoomSeatInfo>();
  private seatNames: Record<number, string> = {};
  private abandonedInfo: RoomAbandonedInfo | null = null;
  private connectionState: OnlineConnectionState = { connected: false, reconnecting: false };

  private readonly listeners = new Set<(update: TransportUpdate) => void>();
  private readonly lobbyListeners = new Set<(snapshot: RoomLobbySnapshot | null) => void>();
  private readonly seenSignalKeys = new Set<string>();

  private channel: RealtimeChannelLike | null = null;
  private lifecycleAttached = false;
  private inflightResync: Promise<void> | null = null;
  private resyncPendingAfterInflight = false;
  private lobbyFullCheckTimerId: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  public constructor(options: SupabaseMatchTransportOptions = {}) {
    this.client =
      options.client !== undefined ? options.client : (getSupabaseClient() as SupabaseClientLike | null);
    this.sessionStorage = options.sessionStorage;
    this.visibilityTarget =
      options.visibilityTarget !== undefined
        ? options.visibilityTarget
        : typeof document !== 'undefined'
          ? document
          : null;
    this.networkTarget =
      options.networkTarget !== undefined
        ? options.networkTarget
        : typeof window !== 'undefined'
          ? window
          : null;
    this.getVisibilityState =
      options.getVisibilityState ??
      (() => (typeof document !== 'undefined' ? document.visibilityState : 'visible'));
  }

  public getViewerSeatId(): SeatId {
    return this.viewerSeatId;
  }

  public getObservation(): PlayerObservation | null {
    return this.observation;
  }

  public getSeatNames(): Record<number, string> {
    return { ...this.seatNames };
  }

  public getLobbySnapshot(): RoomLobbySnapshot | null {
    return this.lobbySnapshot;
  }

  public getRoomId(): string | null {
    return this.roomId;
  }

  public getUserId(): string | null {
    return this.userId;
  }

  public getClient(): SupabaseClientLike | null {
    return this.client;
  }

  public getRoomCode(): string | null {
    return this.roomCode;
  }

  public getCurrentVersion(): number {
    return this.currentVersion;
  }

  public getConnectionState(): OnlineConnectionState {
    return this.connectionState;
  }

  public getAbandonedInfo(): RoomAbandonedInfo | null {
    return this.abandonedInfo;
  }

  public subscribe(listener: (update: TransportUpdate) => void): () => void {
    if (this.disposed) {
      return () => undefined;
    }
    this.listeners.add(listener);
    let active = true;
    return () => {
      if (!active) {
        return;
      }
      active = false;
      this.listeners.delete(listener);
    };
  }

  public subscribeLobby(listener: (snapshot: RoomLobbySnapshot | null) => void): () => void {
    if (this.disposed) {
      return () => undefined;
    }
    this.lobbyListeners.add(listener);
    let active = true;
    return () => {
      if (!active) {
        return;
      }
      active = false;
      this.lobbyListeners.delete(listener);
    };
  }

  public async createRoom(req: RoomCreateRequest): Promise<RoomResult<RoomCreateResponse>> {
    if (this.disposed) {
      return { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Transport disposed' } };
    }
    const res = await this.invokeFunction('room-create', req);
    if (!res.ok) {
      return res;
    }
    this.applyEnteredRoomSnapshot(res.data.room, res.data.seatId);
    writeSavedOnlineRoomSession(
      { roomCode: res.data.room.code, roomId: res.data.room.roomId },
      this.sessionStorage,
    );
    if (this.userId) {
      this.attachRealtimeAndLifecycle(res.data.room.roomId, this.userId);
    }
    this.notifyLobby(this.lobbySnapshot);
    return res;
  }

  public async joinRoom(req: RoomJoinRequest): Promise<RoomResult<RoomJoinResponse>> {
    if (this.disposed) {
      return { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Transport disposed' } };
    }
    const res = await this.invokeFunction('room-join', req);
    if (!res.ok) {
      const normalized = normalizeRoomCode(req.code);
      const saved = readSavedOnlineRoomSession(this.sessionStorage);
      if (
        saved &&
        normalized &&
        saved.roomCode === normalized &&
        (res.error.code === 'ROOM_NOT_FOUND' ||
          res.error.code === 'ROOM_NOT_ACTIVE' ||
          res.error.code === 'ROOM_FULL')
      ) {
        clearSavedOnlineRoomSession(this.sessionStorage);
      }
      return res;
    }

    this.applyEnteredRoomSnapshot(res.data.room, res.data.seatId);
    if (res.data.room.status === 'WAITING' || res.data.room.status === 'PLAYING') {
      writeSavedOnlineRoomSession(
        { roomCode: res.data.room.code, roomId: res.data.room.roomId },
        this.sessionStorage,
      );
    } else {
      clearSavedOnlineRoomSession(this.sessionStorage);
    }

    if (this.userId) {
      this.attachRealtimeAndLifecycle(res.data.room.roomId, this.userId);
    }
    this.notifyLobby(this.lobbySnapshot);

    if (res.data.view) {
      this.applySeatViewPayload(res.data.view, res.data.reconnected ? 'restore' : 'init');
    }
    return res;
  }

  public async manageBots(req: RoomBotsRequest): Promise<RoomResult<RoomBotsResponse>> {
    if (this.disposed) {
      return { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Transport disposed' } };
    }
    const res = await this.invokeFunction('room-bots', req);
    if (!res.ok) {
      return res;
    }
    this.syncLobbySnapshotFromServer(res.data.room);
    this.notifyLobby(this.lobbySnapshot);
    if (res.data.view) {
      this.applySeatViewPayload(res.data.view, 'init');
    }
    return res;
  }

  public async dispatchAction(action: PlayerAction): Promise<ActionDispatchResult> {
    if (this.disposed || !this.roomId) {
      return {
        accepted: false,
        observation: this.observation,
        events: [],
        error: this.disposed ? 'Transport disposed' : 'No hay una sala activa',
      };
    }

    const requestBody: RoomActionRequest = {
      roomId: this.roomId,
      action,
      ...(this.currentVersion > 0 ? { expectedVersion: this.currentVersion } : {}),
    };

    const res = await this.invokeFunction('room-action', requestBody);
    if (!res.ok) {
      if (res.error.code === 'VERSION_CONFLICT' || res.error.code === 'ROOM_NOT_ACTIVE') {
        await this.resync();
      }
      return {
        accepted: false,
        observation: this.observation,
        events: [],
        error: res.error.message,
      };
    }

    const { status, version, observation, events, teamSignals } = res.data;
    this.syncLobbyStatus(status);

    if (version > this.currentVersion) {
      const domainEvents = this.processRoomEvents(events);
      this.currentVersion = version;
      this.observation = observation;
      this.clearSessionIfTerminalStatus(status, observation);
      this.notify({
        type: 'STATE_SYNC',
        observation: this.observation,
        events: domainEvents,
        source: 'action',
      });
      if (teamSignals && teamSignals.length > 0) {
        this.emitNewTeamSignals(teamSignals, this.observation.handNumber);
      }
      return {
        accepted: true,
        observation: this.observation,
        events: domainEvents,
      };
    }

    this.clearSessionIfTerminalStatus(status, this.observation);
    return {
      accepted: true,
      observation: this.observation,
      events: [],
    };
  }

  public async sendTeamSignal(signal: TeamSignalType): Promise<void> {
    if (
      this.disposed ||
      !this.roomId ||
      !this.observation ||
      this.observation.config.playerCount <= 2 ||
      this.observation.phase === 'MATCH_OVER' ||
      this.observation.handMode === 'PICA_PICA'
    ) {
      return;
    }
    const req: RoomSignalRequest = { roomId: this.roomId, signal };
    const res = await this.invokeFunction('room-signal', req);
    if (!res.ok) {
      return;
    }
    const sig = res.data.signal;
    const key = buildSignalKey(sig);
    if (!this.seenSignalKeys.has(key)) {
      this.seenSignalKeys.add(key);
      this.notify({
        type: 'TEAM_SIGNAL',
        payload: {
          seatId: sig.seatId,
          teamId: sig.teamId,
          signal: sig.signal,
          handNumber: sig.handNumber,
        },
      });
    }
  }

  public async leaveRoom(): Promise<RoomResult<RoomLeaveResponse>> {
    const activeRoomId = this.roomId;
    clearSavedOnlineRoomSession(this.sessionStorage);
    this.detachRealtimeAndLifecycle();
    this.roomId = null;
    this.roomCode = null;
    this.lobbySnapshot = null;
    this.observation = null;
    this.currentVersion = 0;
    this.seatsBySeatId.clear();
    this.seatNames = {};
    this.abandonedInfo = null;
    this.seenSignalKeys.clear();
    this.setConnectionState({ connected: false, reconnecting: false });
    this.notifyLobby(null);

    if (!activeRoomId) {
      return {
        ok: true,
        data: {
          roomId: '',
          status: 'ABANDONED',
          outcome: 'ALREADY_CLOSED',
        },
      };
    }

    return this.invokeFunction('room-leave', { roomId: activeRoomId });
  }

  public async resync(): Promise<void> {
    if (this.disposed || !this.client || !this.roomId) {
      return;
    }
    if (this.inflightResync) {
      this.resyncPendingAfterInflight = true;
      return this.inflightResync;
    }

    const executeResync = async (): Promise<void> => {
      if (this.disposed || !this.client || !this.roomId) {
        return;
      }
      const targetRoomId = this.roomId;
      let userId: string;
      try {
        const session = await ensureAnonymousSession(this.client);
        userId = session.userId.toLowerCase();
        this.userId = userId;
      } catch (err) {
        this.setConnectionState({
          connected: false,
          reconnecting: true,
          error: err instanceof Error ? err.message : 'Error de autenticación',
        });
        return;
      }

      if (this.disposed || this.roomId !== targetRoomId) {
        return;
      }

      const [seatsRes, viewRes] = await Promise.all([
        this.client
          .from('room_seats')
          .select('*')
          .eq('room_id', targetRoomId)
          .order('seat_id', { ascending: true }),
        this.client
          .from('room_seat_views')
          .select('*')
          .eq('room_id', targetRoomId)
          .eq('user_id', userId)
          .maybeSingle(),
      ]);

      if (this.disposed || this.roomId !== targetRoomId) {
        return;
      }

      if (!seatsRes.error && Array.isArray(seatsRes.data)) {
        const parsedSeats = seatsRes.data
          .map(parseSeatDbRow)
          .filter((row): row is RoomSeatDbRow => row !== null);
        if (parsedSeats.length > 0) {
          this.replaceSeatsFromDb(parsedSeats);
        }
      }

      if (!viewRes.error && viewRes.data) {
        const parsedView = parseSeatViewDbRow(viewRes.data);
        if (parsedView && parsedView.room_id === targetRoomId) {
          this.handleSeatViewDbRow(parsedView, 'remote');
        }
      }

      if (!seatsRes.error || !viewRes.error) {
        this.setConnectionState({ connected: true, reconnecting: false });
      } else {
        this.setConnectionState({
          connected: false,
          reconnecting: true,
          error: viewRes.error?.message ?? seatsRes.error?.message,
        });
      }
    };

    this.inflightResync = executeResync().finally(async () => {
      this.inflightResync = null;
      if (this.resyncPendingAfterInflight && !this.disposed && this.roomId) {
        this.resyncPendingAfterInflight = false;
        await this.resync();
      }
    });
    return this.inflightResync;
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.detachRealtimeAndLifecycle();
    this.listeners.clear();
    this.lobbyListeners.clear();
    this.seatsBySeatId.clear();
    this.seenSignalKeys.clear();
    this.observation = null;
    this.lobbySnapshot = null;
  }

  private async invokeFunction<F extends RoomFunctionName>(
    fnName: F,
    body: RoomRequestMap[F],
  ): Promise<RoomFunctionResult<F>> {
    if (!this.client) {
      return {
        ok: false,
        error: {
          code: 'UNAUTHORIZED',
          message: 'El modo online no está configurado.',
        },
      };
    }

    let token: string;
    try {
      const session = await ensureAnonymousSession(this.client);
      this.userId = session.userId.toLowerCase();
      token = session.accessToken;
    } catch (err) {
      return {
        ok: false,
        error: {
          code: 'UNAUTHORIZED',
          message: err instanceof Error ? err.message : 'No se pudo autenticar la sesión.',
        },
      };
    }

    let invokeRes: { data: unknown; error: unknown };
    try {
      invokeRes = await this.client.functions.invoke(fnName, {
        body,
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch (err) {
      return {
        ok: false,
        error: {
          code: 'INTERNAL_ERROR',
          message: err instanceof Error ? err.message : 'Error de red al contactar la sala.',
        },
      };
    }

    if (invokeRes.error) {
      const parsedFromContext = await this.decodeInvokeError(invokeRes.error, invokeRes.data);
      return { ok: false, error: parsedFromContext };
    }

    if (isRecord(invokeRes.data)) {
      if (invokeRes.data.ok === true && 'data' in invokeRes.data) {
        return {
          ok: true,
          data: invokeRes.data.data as RoomFunctionResult<F> extends { ok: true; data: infer D }
            ? D
            : never,
        };
      }
      const errPayload = extractRoomErrorPayload(invokeRes.data);
      if (errPayload) {
        return { ok: false, error: errPayload };
      }
    }

    return {
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Respuesta inesperada del servidor.',
      },
    };
  }

  private async decodeInvokeError(error: unknown, fallbackData: unknown): Promise<RoomErrorPayload> {
    if (isRecord(error)) {
      const context = error.context as
        | { json?: () => Promise<unknown>; text?: () => Promise<string> }
        | undefined;
      if (context && typeof context.json === 'function') {
        try {
          const jsonBody = await context.json();
          const parsed = extractRoomErrorPayload(jsonBody);
          if (parsed) {
            return parsed;
          }
        } catch {
          // Try text fallback below
        }
      }
      if (context && typeof context.text === 'function') {
        try {
          const txt = await context.text();
          if (txt) {
            const parsed = extractRoomErrorPayload(JSON.parse(txt));
            if (parsed) {
              return parsed;
            }
          }
        } catch {
          // Ignore invalid JSON context
        }
      }
      const directErr = extractRoomErrorPayload(error);
      if (directErr) {
        return directErr;
      }
    }

    const fromData = extractRoomErrorPayload(fallbackData);
    if (fromData) {
      return fromData;
    }

    const msg =
      error instanceof Error
        ? error.message
        : isRecord(error) && typeof error.message === 'string'
          ? error.message
          : 'Error de conexión con la sala.';

    return {
      code: 'INTERNAL_ERROR',
      message: msg,
    };
  }

  private syncLobbySnapshotFromServer(snapshot: RoomLobbySnapshot): void {
    this.roomId = snapshot.roomId.toLowerCase();
    this.roomCode = snapshot.code;
    this.lobbySnapshot = snapshot;
    this.hostSeatId = snapshot.seats.find((s) => s.isHost && !s.isBot)?.seatId ?? 0;
    this.seatsBySeatId.clear();
    const names: Record<number, string> = {};
    for (const seat of snapshot.seats) {
      this.seatsBySeatId.set(seat.seatId, seat);
      names[seat.seatId] = seat.displayName;
    }
    this.seatNames = names;
  }

  private applyEnteredRoomSnapshot(snapshot: RoomLobbySnapshot, seatId: SeatId): void {
    this.viewerSeatId = seatId;
    this.currentVersion = 0;
    this.observation = null;
    this.abandonedInfo = null;
    this.seenSignalKeys.clear();
    this.syncLobbySnapshotFromServer(snapshot);
  }

  private replaceSeatsFromDb(rows: readonly RoomSeatDbRow[]): void {
    if (rows.length === 0) {
      return;
    }
    if (!rows.some((r) => !r.is_bot && r.seat_id === this.hostSeatId)) {
      const firstHuman = rows.find((r) => !r.is_bot);
      if (firstHuman) {
        this.hostSeatId = firstHuman.seat_id;
      }
    }
    this.seatsBySeatId.clear();
    const names: Record<number, string> = {};
    for (const row of rows) {
      const seatInfo = seatDbRowToSeatInfo(row, row.seat_id === this.hostSeatId);
      this.seatsBySeatId.set(row.seat_id, seatInfo);
      names[row.seat_id] = row.display_name;
    }
    this.seatNames = names;
    this.rebuildLobbySnapshotSeats();
  }

  private handleSeatChangePayload(payload: RealtimePostgresPayloadLike): void {
    const eventType = (payload.eventType ?? '').toUpperCase();
    if (eventType === 'DELETE') {
      const oldRow = payload.old;
      const oldSeatId = oldRow && typeof oldRow.seat_id === 'number' ? oldRow.seat_id : null;
      if (oldSeatId !== null) {
        this.seatsBySeatId.delete(oldSeatId);
        const nextNames = { ...this.seatNames };
        delete nextNames[oldSeatId];
        this.seatNames = nextNames;
        if (oldSeatId === this.hostSeatId) {
          const nextHost = Array.from(this.seatsBySeatId.values())
            .filter((s) => !s.isBot)
            .map((s) => s.seatId)
            .sort((a, b) => a - b)[0];
          if (nextHost !== undefined) {
            this.hostSeatId = nextHost;
          }
        }
        this.rebuildLobbySnapshotSeats();
      }
      return;
    }

    const row = parseSeatDbRow(payload.new);
    if (!row || row.room_id !== this.roomId) {
      return;
    }
    const existing = this.seatsBySeatId.get(row.seat_id);
    const isHost = !row.is_bot && (existing?.isHost ?? row.seat_id === this.hostSeatId);
    const seatInfo = seatDbRowToSeatInfo(row, isHost);
    this.seatsBySeatId.set(row.seat_id, seatInfo);
    this.seatNames = { ...this.seatNames, [row.seat_id]: row.display_name };
    this.rebuildLobbySnapshotSeats();

    const hasAnyBot = Array.from(this.seatsBySeatId.values()).some((s) => Boolean(s.isBot));
    if (
      !hasAnyBot &&
      this.lobbySnapshot &&
      this.lobbySnapshot.status === 'WAITING' &&
      this.seatsBySeatId.size >= this.lobbySnapshot.config.playerCount &&
      this.observation === null &&
      this.lobbyFullCheckTimerId === null
    ) {
      this.lobbyFullCheckTimerId = setTimeout(() => {
        this.lobbyFullCheckTimerId = null;
        if (!this.disposed && this.roomId && this.observation === null) {
          void this.resync();
        }
      }, 350);
    }
  }

  private rebuildLobbySnapshotSeats(): void {
    if (!this.lobbySnapshot) {
      return;
    }
    const sortedSeats = Array.from(this.seatsBySeatId.values())
      .sort((a, b) => a.seatId - b.seatId)
      .map((s) => ({
        ...s,
        isHost: !s.isBot && s.seatId === this.hostSeatId,
      }));
    this.lobbySnapshot = {
      ...this.lobbySnapshot,
      seats: sortedSeats,
    };
    this.notifyLobby(this.lobbySnapshot);
  }

  private syncLobbyStatus(nextStatus: RoomLobbySnapshot['status']): void {
    if (!this.lobbySnapshot || this.lobbySnapshot.status === nextStatus) {
      return;
    }
    this.lobbySnapshot = {
      ...this.lobbySnapshot,
      status: nextStatus,
    };
    this.notifyLobby(this.lobbySnapshot);
  }

  private applySeatViewPayload(
    payload: RoomSeatViewPayload,
    source: 'init' | 'remote' | 'restore',
  ): void {
    this.handleSeatViewDbRow(
      {
        room_id: payload.roomId.toLowerCase(),
        seat_id: payload.seatId,
        user_id: this.userId ?? '',
        version: payload.version,
        observation: payload.observation,
        last_events: payload.lastEvents,
        team_signals: payload.teamSignals,
      },
      source,
    );
  }

  private handleSeatViewDbRow(
    row: RoomSeatViewDbRow,
    source: 'init' | 'remote' | 'restore',
  ): void {
    if (this.roomId && row.room_id !== this.roomId) {
      return;
    }
    if (this.userId && row.user_id && row.user_id !== this.userId) {
      return;
    }

    if (row.version < this.currentVersion) {
      return;
    }

    if (row.version === this.currentVersion) {
      // Version did not advance: ignore state rollback, but deliver any newly appended team signals.
      this.emitNewTeamSignals(row.team_signals ?? [], row.observation.handNumber);
      return;
    }

    const wasInitial = this.observation === null;
    this.currentVersion = row.version;
    this.viewerSeatId = row.seat_id;
    this.observation = row.observation;

    if (this.lobbyFullCheckTimerId !== null) {
      clearTimeout(this.lobbyFullCheckTimerId);
      this.lobbyFullCheckTimerId = null;
    }

    const domainEvents = this.processRoomEvents(row.last_events ?? []);
    if (this.abandonedInfo) {
      this.syncLobbyStatus('ABANDONED');
      clearSavedOnlineRoomSession(this.sessionStorage);
    } else if (row.observation.phase === 'MATCH_OVER') {
      this.syncLobbyStatus('FINISHED');
      clearSavedOnlineRoomSession(this.sessionStorage);
    } else if (this.lobbySnapshot?.status === 'WAITING') {
      this.syncLobbyStatus('PLAYING');
    }

    this.notify({
      type: 'STATE_SYNC',
      observation: this.observation,
      events: domainEvents,
      source: wasInitial && source === 'remote' ? 'init' : source,
    });

    this.emitNewTeamSignals(row.team_signals ?? [], row.observation.handNumber);
  }

  private processRoomEvents(events: readonly RoomEvent[]): DomainEvent[] {
    const domainEvents: DomainEvent[] = [];
    for (const ev of events) {
      if (isDomainEvent(ev)) {
        domainEvents.push(ev);
      } else if (ev.type === 'ROOM_ABANDONED') {
        const byName = this.seatNames[ev.bySeatId]?.trim() || `Jugador ${ev.bySeatId + 1}`;
        this.abandonedInfo = {
          bySeatId: ev.bySeatId,
          byName,
          winnerTeam: ev.winnerTeam,
        };
        clearSavedOnlineRoomSession(this.sessionStorage);
      }
    }
    return domainEvents;
  }

  private emitNewTeamSignals(signals: readonly RoomTeamSignal[], activeHandNumber: number): void {
    for (const sig of signals) {
      if (!isRoomTeamSignalId(sig.signal) || sig.handNumber !== activeHandNumber) {
        continue;
      }
      const key = buildSignalKey(sig);
      if (this.seenSignalKeys.has(key)) {
        continue;
      }
      this.seenSignalKeys.add(key);
      this.notify({
        type: 'TEAM_SIGNAL',
        payload: {
          seatId: sig.seatId,
          teamId: sig.teamId,
          signal: sig.signal,
          handNumber: sig.handNumber,
        },
      });
    }
  }

  private clearSessionIfTerminalStatus(
    status: RoomLobbySnapshot['status'],
    obs: PlayerObservation | null,
  ): void {
    if (status === 'FINISHED' || status === 'ABANDONED' || obs?.phase === 'MATCH_OVER') {
      clearSavedOnlineRoomSession(this.sessionStorage);
    }
  }

  private attachRealtimeAndLifecycle(roomId: string, userId: string): void {
    this.detachRealtimeAndLifecycle();
    if (!this.client || this.disposed) {
      return;
    }

    const ch = this.client
      .channel(`truco-room:${roomId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'room_seat_views',
          filter: `room_id=eq.${roomId},user_id=eq.${userId}`,
        },
        (payload) => {
          if (this.disposed || this.roomId !== roomId) {
            return;
          }
          const parsed = parseSeatViewDbRow(payload.new);
          if (parsed) {
            this.handleSeatViewDbRow(parsed, 'remote');
          }
        },
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'room_seats',
          filter: `room_id=eq.${roomId}`,
        },
        (payload) => {
          if (this.disposed || this.roomId !== roomId) {
            return;
          }
          this.handleSeatChangePayload(payload);
        },
      );

    ch.subscribe((status, err) => {
      if (this.disposed || this.roomId !== roomId) {
        return;
      }
      if (status === 'SUBSCRIBED') {
        this.setConnectionState({ connected: true, reconnecting: false });
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        this.setConnectionState({
          connected: false,
          reconnecting: true,
          error: err?.message,
        });
      }
    });

    this.channel = ch;
    this.attachLifecycleListeners();
  }

  private attachLifecycleListeners(): void {
    if (this.lifecycleAttached) {
      return;
    }
    this.lifecycleAttached = true;
    this.visibilityTarget?.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.networkTarget?.addEventListener('online', this.handleNetworkOnline);
    this.networkTarget?.addEventListener('offline', this.handleNetworkOffline);
  }

  private detachRealtimeAndLifecycle(): void {
    if (this.lobbyFullCheckTimerId !== null) {
      clearTimeout(this.lobbyFullCheckTimerId);
      this.lobbyFullCheckTimerId = null;
    }
    if (this.lifecycleAttached) {
      this.lifecycleAttached = false;
      this.visibilityTarget?.removeEventListener('visibilitychange', this.handleVisibilityChange);
      this.networkTarget?.removeEventListener('online', this.handleNetworkOnline);
      this.networkTarget?.removeEventListener('offline', this.handleNetworkOffline);
    }
    const oldChannel = this.channel;
    this.channel = null;
    if (oldChannel) {
      if (this.client?.removeChannel) {
        void this.client.removeChannel(oldChannel).catch(() => undefined);
      } else if (typeof oldChannel.unsubscribe === 'function') {
        void oldChannel.unsubscribe().catch(() => undefined);
      }
    }
  }

  private readonly handleVisibilityChange = (): void => {
    if (this.disposed || !this.roomId) {
      return;
    }
    if (this.getVisibilityState() === 'visible') {
      void this.resync();
    }
  };

  private readonly handleNetworkOnline = (): void => {
    if (this.disposed || !this.roomId) {
      return;
    }
    this.setConnectionState({ connected: false, reconnecting: true });
    void this.resync();
  };

  private readonly handleNetworkOffline = (): void => {
    if (this.disposed || !this.roomId) {
      return;
    }
    this.setConnectionState({ connected: false, reconnecting: true });
  };

  private setConnectionState(next: OnlineConnectionState): void {
    const unchanged =
      this.connectionState.connected === next.connected &&
      this.connectionState.reconnecting === next.reconnecting &&
      this.connectionState.error === next.error;
    if (unchanged) {
      return;
    }
    this.connectionState = next;
    this.notify({
      type: 'CONNECTION_STATUS',
      connected: next.connected,
      reconnecting: next.reconnecting,
      ...(next.error ? { error: next.error } : {}),
    });
  }

  private notify(update: TransportUpdate): void {
    for (const listener of Array.from(this.listeners)) {
      listener(update);
    }
  }

  private notifyLobby(snapshot: RoomLobbySnapshot | null): void {
    for (const listener of Array.from(this.lobbyListeners)) {
      listener(snapshot);
    }
  }
}
