/**
 * Lazy-only Supabase client for Online Tournaments & Leagues (`competition-api` + Realtime).
 *
 * MUST ONLY be imported via dynamic import (`online-session.ts`) so the offline
 * startup bundle keeps `@supabase/supabase-js` out of `dist/assets/index-*.js`.
 */
import {
  COMPETITION_FUNCTION_NAME,
  type CompetitionApiOp,
  type CompetitionApiRequest,
  type CompetitionApiResponseMap,
  type CompetitionApiResult,
  type CompetitionCreateRequest,
  type OnlineCompetitionConfig,
  type OnlineCompetitionSnapshot,
  type OnlineCompetitionState,
  type OnlineLeagueBotSelection,
} from './competition-protocol.js';
import type { RoomErrorPayload } from './protocol.js';
import { ensureAnonymousSession, getSupabaseClient } from './supabase-client.js';
import type {
  OnlineConnectionState,
  RealtimeChannelLike,
  RealtimePostgresPayloadLike,
  SupabaseClientLike,
} from './supabase-transport.js';

export interface SupabaseCompetitionClientOptions {
  readonly client?: SupabaseClientLike | null;
  readonly visibilityTarget?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> | null;
  readonly networkTarget?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> | null;
  readonly getVisibilityState?: () => DocumentVisibilityState;
}

export interface CompetitionWatchHandlers {
  readonly onUpdate: (snapshot: OnlineCompetitionSnapshot) => void;
  readonly onConnectionStatus?: (state: OnlineConnectionState) => void;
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

function extractErrorPayload(raw: unknown): RoomErrorPayload | null {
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

export function parseCompetitionDbRow(raw: unknown): OnlineCompetitionSnapshot | null {
  if (!isRecord(raw)) {
    return null;
  }
  if (
    typeof raw.id !== 'string' ||
    typeof raw.code !== 'string' ||
    (raw.kind !== 'tournament' && raw.kind !== 'league') ||
    (raw.status !== 'WAITING' && raw.status !== 'ACTIVE' && raw.status !== 'FINISHED') ||
    typeof raw.name !== 'string' ||
    !isRecord(raw.config) ||
    typeof raw.host_user_id !== 'string' ||
    !isRecord(raw.state) ||
    typeof raw.version !== 'number'
  ) {
    return null;
  }

  return {
    id: raw.id.toLowerCase(),
    code: raw.code.toUpperCase(),
    kind: raw.kind,
    status: raw.status,
    name: raw.name,
    config: raw.config as unknown as OnlineCompetitionConfig,
    hostUserId: raw.host_user_id.toLowerCase(),
    version: raw.version,
    state: raw.state as unknown as OnlineCompetitionState,
    createdAt: typeof raw.created_at === 'string' ? raw.created_at : '',
    updatedAt: typeof raw.updated_at === 'string' ? raw.updated_at : '',
  };
}

export class SupabaseCompetitionClient {
  private readonly client: SupabaseClientLike | null;
  private readonly visibilityTarget: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> | null;
  private readonly networkTarget: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> | null;
  private readonly getVisibilityState: () => DocumentVisibilityState;

  private userId: string | null = null;
  private watchedCompetitionId: string | null = null;
  private currentVersion = -1;
  private channel: RealtimeChannelLike | null = null;
  private lifecycleAttached = false;
  private watchHandlers: CompetitionWatchHandlers | null = null;
  private inflightResync: Promise<void> | null = null;
  private disposed = false;

  public constructor(options: SupabaseCompetitionClientOptions = {}) {
    this.client =
      options.client !== undefined ? options.client : (getSupabaseClient() as SupabaseClientLike | null);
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

  public getUserId(): string | null {
    return this.userId;
  }

  public getCurrentVersion(): number {
    return this.currentVersion;
  }

  public async ensureUserId(): Promise<string | null> {
    if (this.userId) {
      return this.userId;
    }
    if (!this.client) {
      return null;
    }
    try {
      const session = await ensureAnonymousSession(this.client);
      this.userId = session.userId.toLowerCase();
      return this.userId;
    } catch {
      return null;
    }
  }

  public createCompetition(
    req: Omit<CompetitionCreateRequest, 'op'>,
  ): Promise<CompetitionApiResult<'create'>> {
    return this.invoke('create', { op: 'create', ...req });
  }

  public joinCompetition(code: string, displayName: string): Promise<CompetitionApiResult<'join'>> {
    return this.invoke('join', { op: 'join', code, displayName });
  }

  public getCompetition(params: {
    readonly competitionId?: string;
    readonly code?: string;
  }): Promise<CompetitionApiResult<'get'>> {
    return this.invoke('get', { op: 'get', ...params });
  }

  public listMyCompetitions(): Promise<CompetitionApiResult<'list_mine'>> {
    return this.invoke('list_mine', { op: 'list_mine' });
  }

  public updateLeagueBots(
    competitionId: string,
    bots: readonly OnlineLeagueBotSelection[],
  ): Promise<CompetitionApiResult<'update_bots'>> {
    return this.invoke('update_bots', { op: 'update_bots', competitionId, bots });
  }

  public startCompetition(competitionId: string): Promise<CompetitionApiResult<'start'>> {
    return this.invoke('start', { op: 'start', competitionId });
  }

  public openMatchRoom(
    competitionId: string,
    matchId: string,
  ): Promise<CompetitionApiResult<'open_match_room'>> {
    return this.invoke('open_match_room', { op: 'open_match_room', competitionId, matchId });
  }

  public createChallenge(
    competitionId: string,
    opponentParticipantId: string,
  ): Promise<CompetitionApiResult<'create_challenge'>> {
    return this.invoke('create_challenge', {
      op: 'create_challenge',
      competitionId,
      opponentParticipantId,
    });
  }

  public cancelChallenge(
    competitionId: string,
    matchId: string,
  ): Promise<CompetitionApiResult<'cancel_challenge'>> {
    return this.invoke('cancel_challenge', { op: 'cancel_challenge', competitionId, matchId });
  }

  public startBotMatch(
    competitionId: string,
    target: { readonly matchId?: string; readonly botParticipantId?: string },
  ): Promise<CompetitionApiResult<'start_bot_match'>> {
    return this.invoke('start_bot_match', { op: 'start_bot_match', competitionId, ...target });
  }

  public reportBotMatch(
    competitionId: string,
    matchId: string,
    playerScore: number,
    botScore: number,
    handsPlayed: number,
  ): Promise<CompetitionApiResult<'report_bot_match'>> {
    return this.invoke('report_bot_match', {
      op: 'report_bot_match',
      competitionId,
      matchId,
      playerScore,
      botScore,
      handsPlayed,
    });
  }

  public simulateBotRound(
    competitionId: string,
  ): Promise<CompetitionApiResult<'simulate_bot_round'>> {
    return this.invoke('simulate_bot_round', { op: 'simulate_bot_round', competitionId });
  }

  public leaveCompetition(competitionId: string): Promise<CompetitionApiResult<'leave'>> {
    return this.invoke('leave', { op: 'leave', competitionId });
  }

  public applyIncomingSnapshot(snapshot: OnlineCompetitionSnapshot): boolean {
    const id = snapshot.id.toLowerCase();
    if (this.watchedCompetitionId && this.watchedCompetitionId !== id) {
      this.currentVersion = -1;
    }
    if (this.watchedCompetitionId === id && snapshot.version <= this.currentVersion) {
      return false;
    }
    this.watchedCompetitionId = id;
    this.currentVersion = snapshot.version;
    return true;
  }

  public watchCompetition(
    competitionId: string,
    initialVersion: number,
    handlers: CompetitionWatchHandlers,
  ): void {
    const targetId = competitionId.toLowerCase();
    if (this.watchedCompetitionId === targetId && this.channel) {
      if (initialVersion > this.currentVersion) {
        this.currentVersion = initialVersion;
      }
      this.watchHandlers = handlers;
      return;
    }

    this.unwatch();
    if (this.disposed || !this.client) {
      return;
    }

    this.watchedCompetitionId = targetId;
    this.currentVersion = initialVersion;
    this.watchHandlers = handlers;

    const ch = this.client
      .channel(`truco-comp:${targetId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'competitions',
          filter: `id=eq.${targetId}`,
        },
        (payload: RealtimePostgresPayloadLike) => {
          if (this.disposed || this.watchedCompetitionId !== targetId) {
            return;
          }
          const parsed = parseCompetitionDbRow(payload.new);
          if (!parsed || parsed.id !== targetId) {
            return;
          }
          if (parsed.version <= this.currentVersion) {
            return;
          }
          this.currentVersion = parsed.version;
          this.watchHandlers?.onUpdate(parsed);
        },
      );

    ch.subscribe((status, err) => {
      if (this.disposed || this.watchedCompetitionId !== targetId) {
        return;
      }
      if (status === 'SUBSCRIBED') {
        this.watchHandlers?.onConnectionStatus?.({ connected: true, reconnecting: false });
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        this.watchHandlers?.onConnectionStatus?.({
          connected: false,
          reconnecting: true,
          error: err?.message,
        });
      }
    });

    this.channel = ch;
    this.attachLifecycleListeners();
  }

  public async resync(): Promise<void> {
    if (this.disposed || !this.watchedCompetitionId) {
      return;
    }
    if (this.inflightResync) {
      return this.inflightResync;
    }
    const targetId = this.watchedCompetitionId;
    this.inflightResync = (async () => {
      const res = await this.getCompetition({ competitionId: targetId });
      if (this.disposed || this.watchedCompetitionId !== targetId) {
        return;
      }
      if (res.ok) {
        this.watchHandlers?.onConnectionStatus?.({ connected: true, reconnecting: false });
        if (res.data.competition.version > this.currentVersion) {
          this.currentVersion = res.data.competition.version;
          this.watchHandlers?.onUpdate(res.data.competition);
        }
      } else {
        this.watchHandlers?.onConnectionStatus?.({
          connected: false,
          reconnecting: true,
          error: res.error.message,
        });
      }
    })().finally(() => {
      this.inflightResync = null;
    });
    return this.inflightResync;
  }

  public unwatch(): void {
    this.detachLifecycleListeners();
    if (this.channel) {
      const ch = this.channel;
      this.channel = null;
      if (this.client?.removeChannel) {
        void this.client.removeChannel(ch);
      } else if (ch.unsubscribe) {
        void ch.unsubscribe();
      }
    }
    this.watchedCompetitionId = null;
    this.currentVersion = -1;
    this.watchHandlers = null;
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.unwatch();
  }

  private readonly handleVisibilityChange = (): void => {
    if (this.disposed || !this.watchedCompetitionId) {
      return;
    }
    if (this.getVisibilityState() === 'visible') {
      void this.resync();
    }
  };

  private readonly handleNetworkOnline = (): void => {
    if (this.disposed || !this.watchedCompetitionId) {
      return;
    }
    void this.resync();
  };

  private attachLifecycleListeners(): void {
    if (this.lifecycleAttached) {
      return;
    }
    this.lifecycleAttached = true;
    this.visibilityTarget?.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.networkTarget?.addEventListener('online', this.handleNetworkOnline);
  }

  private detachLifecycleListeners(): void {
    if (!this.lifecycleAttached) {
      return;
    }
    this.lifecycleAttached = false;
    this.visibilityTarget?.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.networkTarget?.removeEventListener('online', this.handleNetworkOnline);
  }

  private async invoke<Op extends CompetitionApiOp>(
    _op: Op,
    body: Extract<CompetitionApiRequest, { op: Op }>,
  ): Promise<CompetitionApiResult<Op>> {
    if (this.disposed) {
      return { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Client disposed' } };
    }
    if (!this.client) {
      return {
        ok: false,
        error: { code: 'UNAUTHORIZED', message: 'El modo online no está configurado.' },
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
      invokeRes = await this.client.functions.invoke(COMPETITION_FUNCTION_NAME, {
        body,
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch (err) {
      return {
        ok: false,
        error: {
          code: 'INTERNAL_ERROR',
          message: err instanceof Error ? err.message : 'Error de red con competencias online.',
        },
      };
    }

    if (invokeRes.error) {
      const decoded = await this.decodeInvokeError(invokeRes.error, invokeRes.data);
      return { ok: false, error: decoded };
    }

    if (isRecord(invokeRes.data)) {
      if (invokeRes.data.ok === true && 'data' in invokeRes.data) {
        return {
          ok: true,
          data: invokeRes.data.data as CompetitionApiResponseMap[Op],
        };
      }
      const errPayload = extractErrorPayload(invokeRes.data);
      if (errPayload) {
        return { ok: false, error: errPayload };
      }
    }

    return {
      ok: false,
      error: { code: 'INTERNAL_ERROR', message: 'Respuesta inesperada del servidor.' },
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
          const parsed = extractErrorPayload(jsonBody);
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
            const parsed = extractErrorPayload(JSON.parse(txt));
            if (parsed) {
              return parsed;
            }
          }
        } catch {
          // Ignore invalid JSON context
        }
      }
      const direct = extractErrorPayload(error);
      if (direct) {
        return direct;
      }
    }
    const fromData = extractErrorPayload(fallbackData);
    if (fromData) {
      return fromData;
    }
    return {
      code: 'INTERNAL_ERROR',
      message:
        error instanceof Error
          ? error.message
          : 'Error de conexión con la competencia online.',
    };
  }
}
