import type { SeatId } from '../engine/index.js';
import {
  base64ToUint8Array,
  CHAT_HISTORY_LIMIT,
  type CommsBroadcastEvent,
  formatAudioDuration,
  parseCommsBroadcastEvent,
  parseRoomChatMessageRow,
  type RoomChatMessage,
  sanitizeChatText,
} from '../transport/comms-protocol.js';
import type { RoomSeatInfo } from '../transport/protocol.js';
import type {
  RealtimeChannelLike,
  RealtimePostgresPayloadLike,
  SupabaseClientLike,
} from '../transport/supabase-transport.js';
import {
  isVoiceNoteRecordingSupported,
  OnlineAudioRecorder,
  type RecordedVoiceNote,
} from './online-audio-recorder.js';
import {
  mountOrPatchOnlineCommsView,
  type OnlineCommsAudioPlaybackUi,
  type OnlineCommsPreviewToast,
  type OnlineCommsRecordingUi,
  type OnlineCommsUiState,
} from './online-comms-view.js';
import {
  isRealtimeVoiceSupported,
  OnlineVoiceRtcManager,
  type PeerConnectionLike,
  type VoicePeerIdentity,
  type VoiceRtcSnapshot,
} from './online-voice-rtc.js';

export interface CommsRealtimeChannelLike extends RealtimeChannelLike {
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
  on(
    type: 'broadcast',
    filter: { event: string },
    callback: (payload: unknown) => void,
  ): this;
  send?(args: {
    type: 'broadcast';
    event: string;
    payload: unknown;
  }): Promise<unknown> | unknown;
}

export interface CommsSupabaseClientLike extends SupabaseClientLike {
  channel(name: string, options?: Record<string, unknown>): CommsRealtimeChannelLike;
  rpc?(
    fn: string,
    args?: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: { message: string } | null }>;
}

export interface CommsSummaryState {
  readonly unreadCount: number;
  readonly chatOpen: boolean;
  readonly voiceActive: boolean;
  readonly voiceIncoming: boolean;
}

export interface OnlineCommsAttachParams {
  readonly client: SupabaseClientLike;
  readonly roomId: string;
  readonly roomCode: string;
  readonly userId: string;
  readonly seatId: SeatId;
  readonly displayName: string;
  readonly seats: readonly RoomSeatInfo[];
  readonly screen: string;
}

export interface OnlineCommsControllerOptions {
  readonly getRoot: () => HTMLElement | null;
  readonly onSummaryChange?: (summary: CommsSummaryState) => void;
  readonly createPeerConnection?: (iceServers: RTCIceServer[]) => PeerConnectionLike;
  readonly getUserMedia?: () => Promise<MediaStream>;
  readonly isVoiceSupported?: () => boolean;
  readonly isRecordingSupported?: () => boolean;
}

interface RemoteActivityEntry {
  readonly seatId: SeatId;
  readonly name: string;
  readonly activity: 'typing' | 'recording';
  readonly expiresAtMs: number;
}

const IDLE_VOICE_SNAPSHOT: VoiceRtcSnapshot = {
  phase: 'idle',
  callId: null,
  incomingRequest: null,
  outgoingRequest: null,
  participants: [],
  localMuted: false,
  remoteDeafened: false,
  localSpeaking: false,
  connectedAtMs: null,
  statusNotice: null,
  autoplayBlocked: false,
};

const IDLE_PLAYBACK_UI: OnlineCommsAudioPlaybackUi = {
  messageId: null,
  loadingId: null,
  playing: false,
  currentMs: 0,
  durationMs: 0,
  errorId: null,
};

function areRoomSeatsEqual(a: readonly RoomSeatInfo[], b: readonly RoomSeatInfo[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    const sa = a[i]!;
    const sb = b[i]!;
    const uidA = (sa as { readonly userId?: unknown }).userId;
    const uidB = (sb as { readonly userId?: unknown }).userId;
    if (
      sa.seatId !== sb.seatId ||
      sa.teamId !== sb.teamId ||
      Boolean(sa.isBot) !== Boolean(sb.isBot) ||
      sa.connected !== sb.connected ||
      sa.displayName !== sb.displayName ||
      uidA !== uidB
    ) {
      return false;
    }
  }
  return true;
}

function mapRpcErrorToSpanish(rawMessage: string, kind: 'text' | 'audio'): string {
  const upper = rawMessage.toUpperCase();
  if (upper.includes('RATE_LIMITED')) {
    return 'Estás enviando mensajes muy rápido. Esperá unos segundos.';
  }
  if (upper.includes('ROOM_CLOSED') || upper.includes('ROOM_NOT_FOUND')) {
    return 'La sala ya se cerró.';
  }
  if (upper.includes('NOT_A_MEMBER') || upper.includes('UNAUTHORIZED')) {
    return 'No tenés permiso para enviar mensajes en esta sala.';
  }
  if (upper.includes('INVALID_AUDIO_SIZE') || upper.includes('INVALID_AUDIO_DURATION')) {
    return 'El audio supera los 25 segundos o 384 KB permitidos.';
  }
  return kind === 'audio' ? 'No se pudo enviar la nota de audio.' : 'No se pudo enviar el mensaje.';
}

export class OnlineCommsController {
  private readonly getRoot: () => HTMLElement | null;
  private readonly onSummaryChange?: (summary: CommsSummaryState) => void;
  private readonly createPeerConnection?: (iceServers: RTCIceServer[]) => PeerConnectionLike;
  private readonly getUserMedia?: () => Promise<MediaStream>;
  private readonly isVoiceSupportedFn: () => boolean;
  private readonly isRecordingSupportedFn: () => boolean;

  private client: CommsSupabaseClientLike | null = null;
  private channel: CommsRealtimeChannelLike | null = null;
  private roomId: string | null = null;
  private roomCode = '';
  private userId: string | null = null;
  private seatId: SeatId = 0;
  private displayName = 'Jugador';
  private seats: readonly RoomSeatInfo[] = [];
  private screen = 'online';

  private chatOpen = false;
  private unreadCount = 0;
  private messages: RoomChatMessage[] = [];
  private readonly seenMessageIds = new Set<string>();
  private readonly knownUsersById = new Map<string, { seatId: SeatId; displayName: string }>();
  private sendingText = false;
  private sendingAudio = false;
  private recorder: OnlineAudioRecorder | null = null;
  private recordingState: OnlineCommsRecordingUi = { active: false, elapsedMs: 0, bars: [] };
  private audioPlayback: OnlineCommsAudioPlaybackUi = IDLE_PLAYBACK_UI;
  private playbackAudioEl: HTMLAudioElement | null = null;
  private readonly audioUrlCache = new Map<string, string>();
  private readonly audioFetchPromises = new Map<string, Promise<string>>();

  private readonly remoteActivities = new Map<string, RemoteActivityEntry>();
  private activitySweepTimerId: ReturnType<typeof setInterval> | null = null;
  private lastTypingSentAtMs = 0;
  private typingResetTimerId: ReturnType<typeof setTimeout> | null = null;

  private previewToast: OnlineCommsPreviewToast | null = null;
  private previewToastTimerId: ReturnType<typeof setTimeout> | null = null;
  private errorBanner: string | null = null;

  private voiceManager: OnlineVoiceRtcManager | null = null;
  private voiceSnapshot: VoiceRtcSnapshot = IDLE_VOICE_SNAPSHOT;
  private voiceBarMinimized = false;
  private lastVoiceCallId: string | null = null;
  private voiceCallTimerId: ReturnType<typeof setInterval> | null = null;
  private readonly remoteAudioElements = new Map<string, HTMLAudioElement>();
  private fallbackAudioSink: HTMLElement | null = null;
  private disposed = false;

  public constructor(options: OnlineCommsControllerOptions) {
    this.getRoot = options.getRoot;
    this.onSummaryChange = options.onSummaryChange;
    this.createPeerConnection = options.createPeerConnection;
    this.getUserMedia = options.getUserMedia;
    this.isVoiceSupportedFn = options.isVoiceSupported ?? isRealtimeVoiceSupported;
    this.isRecordingSupportedFn = options.isRecordingSupported ?? isVoiceNoteRecordingSupported;
  }

  public isAttached(): boolean {
    return this.roomId !== null && this.userId !== null;
  }

  public isChatOpen(): boolean {
    return this.chatOpen;
  }

  public getSummary(): CommsSummaryState {
    return {
      unreadCount: this.unreadCount,
      chatOpen: this.chatOpen,
      voiceActive:
        this.voiceSnapshot.phase === 'active' ||
        this.voiceSnapshot.phase === 'connecting' ||
        this.voiceSnapshot.phase === 'requesting_outgoing',
      voiceIncoming: this.voiceSnapshot.phase === 'ringing_incoming',
    };
  }

  public attachRoom(params: OnlineCommsAttachParams): void {
    if (this.disposed) {
      return;
    }
    const normRoomId = params.roomId.trim().toLowerCase();
    const normUserId = params.userId.trim().toLowerCase();
    if (!normRoomId || !normUserId) {
      return;
    }

    if (this.roomId === normRoomId && this.userId === normUserId && this.channel) {
      this.updateRoomContext({
        roomCode: params.roomCode,
        seatId: params.seatId,
        displayName: params.displayName,
        seats: params.seats,
        screen: params.screen,
      });
      return;
    }

    this.detach();

    this.client = params.client as CommsSupabaseClientLike;
    this.roomId = normRoomId;
    this.roomCode = params.roomCode;
    this.userId = normUserId;
    this.seatId = params.seatId;
    this.displayName = sanitizeChatText(params.displayName).slice(0, 24) || 'Jugador';
    this.seats = params.seats;
    this.screen = params.screen;
    this.rememberKnownUser(normUserId, this.seatId, this.displayName);
    this.rememberSeatsWithOptionalUserIds(params.seats);

    this.voiceManager = new OnlineVoiceRtcManager({
      localUserId: normUserId,
      localSeatId: this.seatId,
      localName: this.displayName,
      sendSignal: (ev) => this.sendBroadcast(ev),
      onStateChange: (snapshot) => {
        if (
          snapshot.phase === 'idle' ||
          snapshot.phase === 'ringing_incoming' ||
          (snapshot.callId !== null && snapshot.callId !== this.lastVoiceCallId)
        ) {
          this.voiceBarMinimized = false;
        }
        this.lastVoiceCallId = snapshot.callId;
        this.voiceSnapshot = snapshot;
        this.syncVoiceCallTimer();
        this.renderOverlay();
        this.emitSummary();
      },
      onSystemNotice: (text) => this.appendSystemMessage(text),
      resolvePeerIdentity: (uid) => this.resolveRemotePeerIdentity(uid),
      attachRemoteStream: (uid, stream) => this.attachRemoteVoiceAudio(uid, stream),
      detachRemoteStream: (uid) => this.detachRemoteVoiceAudio(uid),
      setRemoteMuted: (muted) => this.setRemoteVoiceMuted(muted),
      resumeRemoteAudio: () => this.resumeBlockedRemoteVoiceAudio(),
      isSupported: this.isVoiceSupportedFn,
      ...(this.createPeerConnection ? { createPeerConnection: this.createPeerConnection } : {}),
      ...(this.getUserMedia ? { getUserMedia: this.getUserMedia } : {}),
    });
    this.voiceSnapshot = this.voiceManager.getSnapshot();

    const ch = this.client.channel(`truco-comms:${normRoomId}`, {
      config: { broadcast: { self: false, ack: false } },
    });

    ch.on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'room_chat_messages',
        filter: `room_id=eq.${normRoomId}`,
      },
      (payload) => {
        if (this.disposed || this.roomId !== normRoomId) {
          return;
        }
        const eventType = (payload.eventType ?? 'INSERT').toUpperCase();
        if (eventType !== 'INSERT') {
          return;
        }
        const msg = parseRoomChatMessageRow(payload.new);
        if (msg) {
          this.ingestRealtimeMessage(msg, true);
        }
      },
    );

    ch.on('broadcast', { event: 'comms' }, (frame) => {
      if (this.disposed || this.roomId !== normRoomId) {
        return;
      }
      const ev = parseCommsBroadcastEvent(frame);
      if (ev) {
        this.handleBroadcastEvent(ev);
      }
    });

    ch.subscribe();
    this.channel = ch;

    void this.loadHistory(normRoomId);
    this.renderOverlay();
    this.emitSummary();
  }

  public updateRoomContext(patch: {
    readonly roomCode?: string;
    readonly seatId?: SeatId;
    readonly displayName?: string;
    readonly seats?: readonly RoomSeatInfo[];
    readonly screen?: string;
  }): void {
    if (!this.roomId) {
      return;
    }
    let changed = false;
    let seatsChanged = false;
    if (patch.roomCode !== undefined && patch.roomCode !== this.roomCode) {
      this.roomCode = patch.roomCode;
      changed = true;
    }
    if (patch.seatId !== undefined && patch.seatId !== this.seatId) {
      this.seatId = patch.seatId;
      changed = true;
    }
    if (patch.displayName !== undefined) {
      const cleaned = sanitizeChatText(patch.displayName).slice(0, 24) || 'Jugador';
      if (cleaned !== this.displayName) {
        this.displayName = cleaned;
        changed = true;
      }
    }
    if (patch.seats !== undefined) {
      seatsChanged = !areRoomSeatsEqual(this.seats, patch.seats);
      this.seats = patch.seats;
      if (seatsChanged) {
        changed = true;
      }
    }
    if (patch.screen !== undefined && patch.screen !== this.screen) {
      this.screen = patch.screen;
      changed = true;
    }

    if (this.userId) {
      this.rememberKnownUser(this.userId, this.seatId, this.displayName);
    }
    this.voiceManager?.updateIdentity(this.seatId, this.displayName);
    if (patch.seats !== undefined && seatsChanged) {
      this.syncActiveHumanSeats(patch.seats);
    }
    if (changed) {
      this.renderOverlay();
    }
  }

  public setScreen(screen: string): void {
    if (this.screen === screen) {
      return;
    }
    this.screen = screen;
    if (!this.isVisibleScreen(screen) && this.chatOpen) {
      this.chatOpen = false;
      this.emitSummary();
    }
    if (this.roomId) {
      this.renderOverlay();
    }
  }

  public toggleChat(open?: boolean): void {
    if (!this.roomId) {
      return;
    }
    const next = open !== undefined ? open : !this.chatOpen;
    if (this.chatOpen === next) {
      return;
    }
    this.chatOpen = next;
    if (next) {
      this.unreadCount = 0;
      this.clearPreviewToast();
    }
    this.renderOverlay();
    this.emitSummary();
    if (next) {
      const input = this.getRoot()?.querySelector<HTMLInputElement>('[data-testid="online-chat-input"]');
      if (input && typeof window !== 'undefined' && window.innerWidth >= 768) {
        input.focus();
      }
    }
  }

  public setVoiceBarMinimized(minimized: boolean): void {
    if (this.voiceBarMinimized === minimized) {
      return;
    }
    this.voiceBarMinimized = minimized;
    this.renderOverlay();
  }

  public handleEscapeKey(): boolean {
    if (!this.chatOpen) {
      return false;
    }
    this.toggleChat(false);
    return true;
  }

  public async resyncHistory(): Promise<void> {
    if (!this.roomId || this.disposed) {
      return;
    }
    await this.loadHistory(this.roomId);
  }

  public async loadHistory(expectedRoomId: string): Promise<void> {
    const client = this.client;
    if (!client || this.disposed || this.roomId !== expectedRoomId) {
      return;
    }
    try {
      const query = client
        .from('room_chat_messages')
        .select(
          'id, room_id, seat_id, user_id, sender_name, kind, body, audio_mime, audio_duration_ms, audio_size_bytes, audio_waveform, created_at',
        )
        .eq('room_id', expectedRoomId)
        .order('created_at', { ascending: false });

      const queryWithLimit = query as unknown as {
        limit?: (n: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;
      };
      const result =
        typeof queryWithLimit.limit === 'function'
          ? await queryWithLimit.limit(CHAT_HISTORY_LIMIT)
          : await query;

      if (this.disposed || this.roomId !== expectedRoomId || result.error || !Array.isArray(result.data)) {
        return;
      }

      const parsed: RoomChatMessage[] = [];
      for (const row of result.data) {
        const msg = parseRoomChatMessageRow(row);
        if (msg && msg.roomId === expectedRoomId) {
          parsed.push(msg);
        }
      }
      parsed.sort((a, b) => a.createdAt.localeCompare(b.createdAt));

      let added = false;
      for (const msg of parsed) {
        if (
          msg.kind !== 'system' &&
          (this.seats.length === 0 ||
            this.seats.some((s) => s.seatId === msg.seatId && !s.isBot && s.connected))
        ) {
          this.rememberKnownUser(msg.userId, msg.seatId, msg.senderName);
        }
        if (!this.seenMessageIds.has(msg.id)) {
          this.seenMessageIds.add(msg.id);
          this.messages.push(msg);
          added = true;
        }
      }
      if (added) {
        this.messages.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        if (this.messages.length > CHAT_HISTORY_LIMIT) {
          this.messages = this.messages.slice(-CHAT_HISTORY_LIMIT);
        }
        this.renderOverlay();
      }
    } catch {
      // Transient history load failure is tolerated cleanly
    }
  }

  public ingestRealtimeMessage(msg: RoomChatMessage, notifyIfClosed = true): boolean {
    if (this.roomId !== msg.roomId || this.seenMessageIds.has(msg.id)) {
      return false;
    }
    this.seenMessageIds.add(msg.id);
    if (msg.kind !== 'system') {
      this.rememberKnownUser(msg.userId, msg.seatId, msg.senderName);
    }
    this.messages = [...this.messages, msg].slice(-CHAT_HISTORY_LIMIT);
    this.remoteActivities.delete(msg.userId);
    this.syncActivityTimer();

    if (notifyIfClosed && !this.chatOpen && msg.userId !== this.userId && msg.kind !== 'system') {
      this.unreadCount += 1;
      const summary =
        msg.kind === 'audio'
          ? `Nota de audio (${formatAudioDuration(msg.audioDurationMs ?? 0)})`
          : msg.body ?? '';
      this.showPreviewToast(msg.id, msg.senderName, summary);
    }

    this.renderOverlay();
    this.emitSummary();
    return true;
  }

  public async sendTextMessage(rawText: string): Promise<boolean> {
    const clean = sanitizeChatText(rawText);
    if (!clean || this.sendingText || !this.roomId || !this.client || !this.userId) {
      return false;
    }

    this.clearTypingTimerAndSendIdle();
    this.sendingText = true;
    this.errorBanner = null;
    this.renderOverlay();

    try {
      if (typeof this.client.rpc !== 'function') {
        throw new Error('RPC no disponible');
      }
      const res = await this.client.rpc('truco_send_room_chat', {
        p_room_id: this.roomId,
        p_kind: 'text',
        p_body: clean,
      });
      if (this.disposed || !this.roomId) {
        return false;
      }
      if (res.error) {
        this.errorBanner = mapRpcErrorToSpanish(res.error.message, 'text');
        return false;
      }
      const rawRow = Array.isArray(res.data) ? res.data[0] : res.data;
      const parsed = parseRoomChatMessageRow(rawRow);
      if (parsed) {
        this.ingestRealtimeMessage(parsed, false);
      }
      return true;
    } catch (err) {
      if (!this.disposed) {
        const msg = err instanceof Error ? err.message : '';
        this.errorBanner = mapRpcErrorToSpanish(msg, 'text');
      }
      return false;
    } finally {
      if (!this.disposed) {
        this.sendingText = false;
        this.renderOverlay();
      }
    }
  }

  public async startRecording(): Promise<void> {
    if (this.disposed || !this.roomId || this.sendingAudio || this.recordingState.active) {
      return;
    }
    if (
      this.voiceSnapshot.phase === 'active' ||
      this.voiceSnapshot.phase === 'connecting' ||
      this.voiceSnapshot.phase === 'requesting_outgoing'
    ) {
      this.errorBanner = 'Ya estás en chat de voz en vivo. Colgá para grabar una nota de audio.';
      this.renderOverlay();
      return;
    }
    if (!this.isRecordingSupportedFn()) {
      this.errorBanner = 'Tu navegador no soporta grabación de notas de audio.';
      this.renderOverlay();
      return;
    }

    this.stopAudioPlayback();
    this.errorBanner = null;
    if (!this.recorder) {
      this.recorder = new OnlineAudioRecorder();
    }

    this.emitActivity('recording');

    try {
      await this.recorder.start({
        onTick: (elapsedMs, bars) => {
          if (this.disposed) return;
          this.recordingState = { active: true, elapsedMs, bars };
          this.renderOverlay();
        },
        onAutoStop: (note) => {
          if (this.disposed) return;
          this.recordingState = { active: false, elapsedMs: 0, bars: [] };
          this.emitActivity('idle');
          void this.sendAudioNote(note);
        },
        onError: (msg) => {
          if (this.disposed) return;
          this.recordingState = { active: false, elapsedMs: 0, bars: [] };
          this.errorBanner = msg;
          this.emitActivity('idle');
          this.renderOverlay();
        },
      });
      if (!this.disposed && this.recorder.isRecording()) {
        this.recordingState = { active: true, elapsedMs: 0, bars: [] };
        this.renderOverlay();
      }
    } catch (err) {
      this.recordingState = { active: false, elapsedMs: 0, bars: [] };
      this.emitActivity('idle');
      this.errorBanner =
        err instanceof Error ? err.message : 'No se pudo iniciar la grabación de audio.';
      this.renderOverlay();
    }
  }

  public async stopAndSendRecording(): Promise<void> {
    if (!this.recorder || !this.recordingState.active) {
      return;
    }
    this.recordingState = { active: false, elapsedMs: 0, bars: [] };
    this.emitActivity('idle');
    this.renderOverlay();

    try {
      const note = await this.recorder.stopAndExport();
      if (this.disposed) {
        return;
      }
      await this.sendAudioNote(note);
    } catch (err) {
      if (!this.disposed) {
        this.errorBanner =
          err instanceof Error ? err.message : 'No se pudo enviar la nota de audio.';
        this.renderOverlay();
      }
    }
  }

  public cancelRecording(): void {
    this.recorder?.cancel();
    this.recordingState = { active: false, elapsedMs: 0, bars: [] };
    this.emitActivity('idle');
    this.renderOverlay();
  }

  public async sendAudioNote(note: RecordedVoiceNote): Promise<boolean> {
    if (!this.roomId || !this.client || !this.userId || this.sendingAudio) {
      return false;
    }
    this.sendingAudio = true;
    this.errorBanner = null;
    this.renderOverlay();

    try {
      if (typeof this.client.rpc !== 'function') {
        throw new Error('RPC no disponible');
      }
      const res = await this.client.rpc('truco_send_room_chat', {
        p_room_id: this.roomId,
        p_kind: 'audio',
        p_audio_base64: note.base64,
        p_audio_mime: note.mimeType,
        p_audio_duration_ms: note.durationMs,
        p_audio_size_bytes: note.sizeBytes,
        p_audio_waveform: [...note.waveform],
      });
      if (this.disposed || !this.roomId) {
        return false;
      }
      if (res.error) {
        this.errorBanner = mapRpcErrorToSpanish(res.error.message, 'audio');
        return false;
      }
      const rawRow = Array.isArray(res.data) ? res.data[0] : res.data;
      const parsed = parseRoomChatMessageRow(rawRow);
      if (parsed) {
        if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
          this.audioUrlCache.set(parsed.id, URL.createObjectURL(note.blob));
        }
        this.ingestRealtimeMessage(parsed, false);
      }
      return true;
    } catch (err) {
      if (!this.disposed) {
        const msg = err instanceof Error ? err.message : '';
        this.errorBanner = mapRpcErrorToSpanish(msg, 'audio');
      }
      return false;
    } finally {
      if (!this.disposed) {
        this.sendingAudio = false;
        this.renderOverlay();
      }
    }
  }

  public async togglePlayAudio(messageId: string): Promise<void> {
    const msg = this.messages.find((m) => m.id === messageId && m.kind === 'audio');
    if (!msg || !this.client || !this.roomId) {
      return;
    }

    if (this.audioPlayback.messageId === messageId && this.playbackAudioEl) {
      if (this.audioPlayback.playing) {
        this.playbackAudioEl.pause();
        this.audioPlayback = { ...this.audioPlayback, playing: false };
        this.renderOverlay();
      } else {
        try {
          await this.playbackAudioEl.play();
          this.audioPlayback = { ...this.audioPlayback, playing: true, errorId: null };
        } catch {
          this.audioPlayback = { ...this.audioPlayback, playing: false, errorId: messageId };
        }
        this.renderOverlay();
      }
      return;
    }

    this.stopAudioPlayback();
    this.audioPlayback = {
      messageId,
      loadingId: messageId,
      playing: false,
      currentMs: 0,
      durationMs: msg.audioDurationMs ?? 0,
      errorId: null,
    };
    this.renderOverlay();

    try {
      const url = await this.resolveAudioBlobUrl(msg);
      if (this.disposed || this.audioPlayback.messageId !== messageId) {
        return;
      }
      if (typeof Audio === 'undefined') {
        throw new Error('Audio no disponible');
      }
      const audioEl = new Audio(url);
      this.playbackAudioEl = audioEl;
      audioEl.ontimeupdate = () => {
        if (this.disposed || this.audioPlayback.messageId !== messageId) return;
        const dur =
          Number.isFinite(audioEl.duration) && audioEl.duration > 0
            ? Math.round(audioEl.duration * 1000)
            : msg.audioDurationMs ?? this.audioPlayback.durationMs;
        this.audioPlayback = {
          ...this.audioPlayback,
          currentMs: Math.round(audioEl.currentTime * 1000),
          durationMs: dur,
        };
        this.renderOverlay();
      };
      audioEl.onended = () => {
        if (this.disposed || this.audioPlayback.messageId !== messageId) return;
        this.audioPlayback = IDLE_PLAYBACK_UI;
        this.playbackAudioEl = null;
        this.renderOverlay();
      };
      audioEl.onerror = () => {
        if (this.disposed || this.audioPlayback.messageId !== messageId) return;
        this.audioPlayback = {
          messageId: null,
          loadingId: null,
          playing: false,
          currentMs: 0,
          durationMs: 0,
          errorId: messageId,
        };
        this.playbackAudioEl = null;
        this.renderOverlay();
      };

      await audioEl.play();
      if (!this.disposed && this.audioPlayback.messageId === messageId) {
        this.audioPlayback = {
          ...this.audioPlayback,
          loadingId: null,
          playing: true,
          errorId: null,
        };
        this.renderOverlay();
      }
    } catch {
      if (!this.disposed && this.audioPlayback.messageId === messageId) {
        this.audioPlayback = {
          messageId: null,
          loadingId: null,
          playing: false,
          currentMs: 0,
          durationMs: 0,
          errorId: messageId,
        };
        this.playbackAudioEl = null;
        this.renderOverlay();
      }
    }
  }

  public seekAudio(messageId: string, ratio: number): void {
    if (this.audioPlayback.messageId !== messageId || !this.playbackAudioEl) {
      void this.togglePlayAudio(messageId);
      return;
    }
    const clamped = Math.max(0, Math.min(1, ratio));
    const totalSec =
      Number.isFinite(this.playbackAudioEl.duration) && this.playbackAudioEl.duration > 0
        ? this.playbackAudioEl.duration
        : (this.audioPlayback.durationMs || 1000) / 1000;
    this.playbackAudioEl.currentTime = clamped * totalSec;
    this.audioPlayback = {
      ...this.audioPlayback,
      currentMs: Math.round(clamped * totalSec * 1000),
    };
    this.renderOverlay();
  }

  public handleBroadcastEvent(ev: CommsBroadcastEvent): void {
    if (this.disposed) {
      return;
    }
    if (
      ev.type === 'chat_activity' ||
      ev.type === 'voice_request' ||
      ev.type === 'voice_accept' ||
      ev.type === 'voice_decline' ||
      ev.type === 'voice_leave'
    ) {
      this.rememberKnownUser(ev.fromUserId, ev.fromSeatId, ev.fromName);
    }
    if (ev.type === 'chat_activity') {
      if (ev.fromUserId === this.userId) {
        return;
      }
      if (ev.activity === 'idle') {
        this.remoteActivities.delete(ev.fromUserId);
      } else {
        this.remoteActivities.set(ev.fromUserId, {
          seatId: ev.fromSeatId,
          name: ev.fromName,
          activity: ev.activity,
          expiresAtMs: Date.now() + 4500,
        });
      }
      this.syncActivityTimer();
      this.renderOverlay();
      return;
    }
    void this.voiceManager?.handleSignal(ev);
  }

  public detach(): void {
    this.clearTypingTimer();
    this.clearPreviewToast();
    this.clearActivityTimer();
    this.stopVoiceCallTimer();
    this.stopAudioPlayback();

    this.recorder?.dispose();
    this.recorder = null;
    this.recordingState = { active: false, elapsedMs: 0, bars: [] };

    if (this.voiceManager) {
      this.voiceManager.leaveCall(true);
      this.voiceManager.dispose();
      this.voiceManager = null;
    }
    this.voiceSnapshot = IDLE_VOICE_SNAPSHOT;

    for (const el of this.remoteAudioElements.values()) {
      try {
        (el as { srcObject?: unknown }).srcObject = null;
        el.remove();
      } catch {
        // Ignore DOM cleanup failure
      }
    }
    this.remoteAudioElements.clear();
    if (this.fallbackAudioSink) {
      try {
        this.fallbackAudioSink.remove();
      } catch {
        // Ignore DOM cleanup failure
      }
      this.fallbackAudioSink = null;
    }

    for (const url of this.audioUrlCache.values()) {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // Ignore URL cleanup error
        }
      }
    }
    this.audioUrlCache.clear();
    this.audioFetchPromises.clear();

    const oldChannel = this.channel;
    this.channel = null;
    if (oldChannel) {
      if (this.client?.removeChannel) {
        void this.client.removeChannel(oldChannel).catch(() => undefined);
      } else if (typeof oldChannel.unsubscribe === 'function') {
        void oldChannel.unsubscribe().catch(() => undefined);
      }
    }

    this.client = null;
    this.roomId = null;
    this.roomCode = '';
    this.userId = null;
    this.seats = [];
    this.messages = [];
    this.seenMessageIds.clear();
    this.knownUsersById.clear();
    this.remoteActivities.clear();
    this.chatOpen = false;
    this.unreadCount = 0;
    this.sendingText = false;
    this.sendingAudio = false;
    this.errorBanner = null;
    this.voiceBarMinimized = false;
    this.lastVoiceCallId = null;

    const root = this.getRoot();
    if (root) {
      root.innerHTML = '';
      (root as { parentElement?: HTMLElement | null }).parentElement?.removeAttribute?.(
        'data-voice-float',
      );
    }
    this.emitSummary();
  }

  public dispose(): void {
    this.disposed = true;
    this.detach();
  }

  private async resolveAudioBlobUrl(msg: RoomChatMessage): Promise<string> {
    const cached = this.audioUrlCache.get(msg.id);
    if (cached) {
      return cached;
    }
    const inflight = this.audioFetchPromises.get(msg.id);
    if (inflight) {
      return inflight;
    }

    const client = this.client;
    if (!client) {
      throw new Error('Cliente no disponible');
    }

    const promise = (async () => {
      const { data, error } = await client
        .from('room_chat_audio')
        .select('audio_base64')
        .eq('message_id', msg.id)
        .maybeSingle();

      const rec = data as { audio_base64?: unknown } | null;
      if (error || !rec || typeof rec.audio_base64 !== 'string') {
        throw new Error('No se pudo cargar la nota de audio.');
      }

      const bytes = base64ToUint8Array(rec.audio_base64);
      const blob = new Blob([bytes as BlobPart], { type: msg.audioMime ?? 'audio/webm' });
      const url = URL.createObjectURL(blob);
      this.audioUrlCache.set(msg.id, url);
      return url;
    })().finally(() => {
      this.audioFetchPromises.delete(msg.id);
    });

    this.audioFetchPromises.set(msg.id, promise);
    return promise;
  }

  private async sendBroadcast(event: CommsBroadcastEvent): Promise<void> {
    if (!this.channel || typeof this.channel.send !== 'function') {
      return;
    }
    await this.channel.send({
      type: 'broadcast',
      event: 'comms',
      payload: event,
    });
  }

  private handleTypingInput(): void {
    const now = Date.now();
    if (now - this.lastTypingSentAtMs >= 1800) {
      this.lastTypingSentAtMs = now;
      this.emitActivity('typing');
    }
    if (this.typingResetTimerId !== null) {
      clearTimeout(this.typingResetTimerId);
    }
    this.typingResetTimerId = setTimeout(() => {
      this.typingResetTimerId = null;
      this.emitActivity('idle');
    }, 2800);
  }

  private clearTypingTimer(): void {
    if (this.typingResetTimerId !== null) {
      clearTimeout(this.typingResetTimerId);
      this.typingResetTimerId = null;
    }
  }

  private clearTypingTimerAndSendIdle(): void {
    const wasTyping = this.typingResetTimerId !== null;
    this.clearTypingTimer();
    if (wasTyping) {
      this.lastTypingSentAtMs = 0;
      this.emitActivity('idle');
    }
  }

  private emitActivity(activity: 'typing' | 'recording' | 'idle'): void {
    if (!this.userId || !this.roomId) {
      return;
    }
    void this.sendBroadcast({
      type: 'chat_activity',
      fromUserId: this.userId,
      fromSeatId: this.seatId,
      fromName: this.displayName,
      activity,
    });
  }

  private syncActivityTimer(): void {
    if (this.remoteActivities.size === 0) {
      this.clearActivityTimer();
      return;
    }
    if (this.activitySweepTimerId !== null) {
      return;
    }
    this.activitySweepTimerId = setInterval(() => {
      const now = Date.now();
      let changed = false;
      for (const [uid, entry] of this.remoteActivities.entries()) {
        if (entry.expiresAtMs <= now) {
          this.remoteActivities.delete(uid);
          changed = true;
        }
      }
      if (this.remoteActivities.size === 0) {
        this.clearActivityTimer();
      }
      if (changed) {
        this.renderOverlay();
      }
    }, 1000);
  }

  private clearActivityTimer(): void {
    if (this.activitySweepTimerId !== null) {
      clearInterval(this.activitySweepTimerId);
      this.activitySweepTimerId = null;
    }
  }

  private showPreviewToast(id: string, senderName: string, summary: string): void {
    this.clearPreviewToast();
    this.previewToast = { id, senderName, summary };
    this.previewToastTimerId = setTimeout(() => {
      this.previewToastTimerId = null;
      if (!this.disposed && this.previewToast?.id === id) {
        this.previewToast = null;
        this.renderOverlay();
      }
    }, 4500);
  }

  private clearPreviewToast(): void {
    if (this.previewToastTimerId !== null) {
      clearTimeout(this.previewToastTimerId);
      this.previewToastTimerId = null;
    }
    this.previewToast = null;
  }

  private appendSystemMessage(text: string): void {
    if (!this.roomId || !this.userId) {
      return;
    }
    const msg: RoomChatMessage = {
      id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      roomId: this.roomId,
      seatId: this.seatId,
      userId: this.userId,
      senderName: 'Mesa',
      kind: 'system',
      body: sanitizeChatText(text),
      audioMime: null,
      audioDurationMs: null,
      audioSizeBytes: null,
      audioWaveform: null,
      createdAt: new Date().toISOString(),
    };
    this.seenMessageIds.add(msg.id);
    this.messages = [...this.messages, msg].slice(-CHAT_HISTORY_LIMIT);
    this.renderOverlay();
  }

  private syncVoiceCallTimer(): void {
    const activeOrConnecting =
      this.voiceSnapshot.phase === 'active' || this.voiceSnapshot.phase === 'connecting';
    if (!activeOrConnecting) {
      this.stopVoiceCallTimer();
      return;
    }
    if (this.voiceCallTimerId !== null) {
      return;
    }
    this.voiceCallTimerId = setInterval(() => {
      if (!this.disposed && this.voiceSnapshot.phase === 'active') {
        this.renderOverlay();
      }
    }, 1000);
  }

  private stopVoiceCallTimer(): void {
    if (this.voiceCallTimerId !== null) {
      clearInterval(this.voiceCallTimerId);
      this.voiceCallTimerId = null;
    }
  }

  private stopAudioPlayback(): void {
    if (this.playbackAudioEl) {
      try {
        this.playbackAudioEl.pause();
        this.playbackAudioEl.src = '';
      } catch {
        // Ignore audio element stop error
      }
      this.playbackAudioEl = null;
    }
    this.audioPlayback = IDLE_PLAYBACK_UI;
  }

  private rememberKnownUser(userId: string, seatId: SeatId, displayName?: string): void {
    const uid = userId.trim().toLowerCase();
    if (!uid) {
      return;
    }
    if (this.userId && uid !== this.userId && seatId === this.seatId) {
      return;
    }
    for (const [otherUid, info] of this.knownUsersById.entries()) {
      if (otherUid !== uid && info.seatId === seatId) {
        this.knownUsersById.delete(otherUid);
      }
    }
    const existing = this.knownUsersById.get(uid);
    const cleanedName = sanitizeChatText(displayName ?? '').slice(0, 24);
    const resolvedName = cleanedName || existing?.displayName || 'Jugador';
    this.knownUsersById.set(uid, { seatId, displayName: resolvedName });
  }

  private rememberSeatsWithOptionalUserIds(seats: readonly RoomSeatInfo[]): void {
    for (const seat of seats) {
      if (seat.isBot || !seat.connected) {
        continue;
      }
      const maybeUid = (seat as { readonly userId?: unknown }).userId;
      if (typeof maybeUid === 'string' && maybeUid.trim()) {
        this.rememberKnownUser(maybeUid, seat.seatId, seat.displayName);
      }
    }
  }

  private resolveRemotePeerIdentity(userId: string): VoicePeerIdentity | null {
    const uid = userId.trim().toLowerCase();
    if (!uid) {
      return null;
    }

    const known = this.knownUsersById.get(uid);
    if (known) {
      const seat = this.seats.find((s) => s.seatId === known.seatId);
      const seatName = seat ? sanitizeChatText(seat.displayName).slice(0, 24) : '';
      return {
        seatId: known.seatId,
        displayName: seatName || known.displayName,
      };
    }

    const activity = this.remoteActivities.get(uid);
    if (activity) {
      return {
        seatId: activity.seatId,
        displayName: activity.name,
      };
    }

    for (let i = this.messages.length - 1; i >= 0; i -= 1) {
      const msg = this.messages[i]!;
      if (msg.kind !== 'system' && msg.userId === uid) {
        return {
          seatId: msg.seatId,
          displayName: msg.senderName,
        };
      }
    }

    const claimedSeatIds = new Set<SeatId>([this.seatId]);
    for (const [otherUid, info] of this.knownUsersById.entries()) {
      if (otherUid !== uid) {
        claimedSeatIds.add(info.seatId);
      }
    }
    const unclaimedRemoteHumans = this.seats.filter(
      (s) => !s.isBot && s.connected && !claimedSeatIds.has(s.seatId),
    );
    if (unclaimedRemoteHumans.length === 1) {
      const sole = unclaimedRemoteHumans[0]!;
      const cleaned = sanitizeChatText(sole.displayName).slice(0, 24) || 'Jugador';
      return {
        seatId: sole.seatId,
        displayName: cleaned,
      };
    }

    return null;
  }

  private syncActiveHumanSeats(seats: readonly RoomSeatInfo[]): void {
    this.rememberSeatsWithOptionalUserIds(seats);
    const activeHumanSeatIds = new Set<SeatId>();
    const activeHumanUserIds = new Set<string>();
    const claimedActiveSeatIds = new Set<SeatId>();

    for (const seat of seats) {
      if (seat.isBot || !seat.connected) {
        continue;
      }
      activeHumanSeatIds.add(seat.seatId);
      const maybeUid = (seat as { readonly userId?: unknown }).userId;
      if (typeof maybeUid === 'string' && maybeUid.trim()) {
        activeHumanUserIds.add(maybeUid.trim().toLowerCase());
        claimedActiveSeatIds.add(seat.seatId);
      }
    }

    if (this.userId && (activeHumanSeatIds.has(this.seatId) || seats.length === 0)) {
      activeHumanUserIds.add(this.userId);
      claimedActiveSeatIds.add(this.seatId);
    }

    let activitiesChanged = false;
    for (const [uid, info] of Array.from(this.knownUsersById.entries())) {
      if (uid === this.userId) {
        continue;
      }
      if (activeHumanSeatIds.has(info.seatId)) {
        activeHumanUserIds.add(uid);
        claimedActiveSeatIds.add(info.seatId);
      } else {
        this.knownUsersById.delete(uid);
        if (this.remoteActivities.delete(uid)) {
          activitiesChanged = true;
        }
      }
    }
    if (activitiesChanged) {
      this.syncActivityTimer();
    }

    const snap = this.voiceManager?.getSnapshot() ?? this.voiceSnapshot;
    for (const participant of snap.participants) {
      if (
        !this.knownUsersById.has(participant.userId) &&
        !activeHumanUserIds.has(participant.userId) &&
        participant.seatId !== this.seatId &&
        activeHumanSeatIds.has(participant.seatId) &&
        !claimedActiveSeatIds.has(participant.seatId)
      ) {
        activeHumanUserIds.add(participant.userId);
      }
    }
    if (
      snap.incomingRequest &&
      !this.knownUsersById.has(snap.incomingRequest.fromUserId) &&
      !activeHumanUserIds.has(snap.incomingRequest.fromUserId) &&
      snap.incomingRequest.fromSeatId !== this.seatId &&
      activeHumanSeatIds.has(snap.incomingRequest.fromSeatId) &&
      !claimedActiveSeatIds.has(snap.incomingRequest.fromSeatId)
    ) {
      activeHumanUserIds.add(snap.incomingRequest.fromUserId);
    }

    this.voiceManager?.handleHumanSeatsChanged(activeHumanUserIds);
  }

  private ensureRemoteAudioSink(): HTMLElement | null {
    const layerSink =
      this.getRoot()?.querySelector<HTMLElement>('[data-comms-remote-audio-sink]') ?? null;
    if (layerSink) {
      return layerSink;
    }
    if (typeof document !== 'undefined' && typeof document.createElement === 'function' && document.body) {
      if (!this.fallbackAudioSink) {
        const sink = document.createElement('div');
        sink.className = 'online-comms-audio-sink';
        sink.setAttribute('data-comms-fallback-audio-sink', 'true');
        sink.setAttribute('aria-hidden', 'true');
        sink.style.position = 'fixed';
        sink.style.width = '0';
        sink.style.height = '0';
        sink.style.overflow = 'hidden';
        sink.style.pointerEvents = 'none';
        this.fallbackAudioSink = sink;
      }
      if (!this.fallbackAudioSink.parentNode) {
        document.body.appendChild(this.fallbackAudioSink);
      }
      return this.fallbackAudioSink;
    }
    return null;
  }

  private cleanupFallbackAudioSinkIfEmpty(): void {
    if (this.fallbackAudioSink && this.fallbackAudioSink.childNodes.length === 0) {
      try {
        this.fallbackAudioSink.remove();
      } catch {
        // Ignore DOM cleanup error
      }
      this.fallbackAudioSink = null;
    }
  }

  private syncRemoteAudioElementsInDom(): void {
    if (this.remoteAudioElements.size === 0) {
      this.cleanupFallbackAudioSinkIfEmpty();
      return;
    }
    const layerSink =
      this.getRoot()?.querySelector<HTMLElement>('[data-comms-remote-audio-sink]') ?? null;
    const targetSink = layerSink ?? this.ensureRemoteAudioSink();
    if (!targetSink) {
      return;
    }
    for (const audioEl of this.remoteAudioElements.values()) {
      if (audioEl.parentNode !== targetSink) {
        targetSink.appendChild(audioEl);
        if ((audioEl as { srcObject?: unknown }).srcObject && audioEl.paused) {
          void audioEl.play().catch(() => undefined);
        }
      }
    }
    if (layerSink) {
      this.cleanupFallbackAudioSinkIfEmpty();
    }
  }

  private async attachRemoteVoiceAudio(peerUserId: string, stream: MediaStream): Promise<boolean> {
    const sink = this.ensureRemoteAudioSink();
    let audioEl = this.remoteAudioElements.get(peerUserId);
    if (!audioEl && typeof document !== 'undefined' && typeof document.createElement === 'function') {
      audioEl = document.createElement('audio');
      audioEl.autoplay = true;
      audioEl.setAttribute('playsinline', '');
      audioEl.setAttribute('data-voice-peer', peerUserId);
      this.remoteAudioElements.set(peerUserId, audioEl);
    }
    if (!audioEl) {
      return true;
    }
    if (sink && audioEl.parentNode !== sink) {
      sink.appendChild(audioEl);
    }
    (audioEl as { srcObject?: unknown }).srcObject = stream;
    audioEl.muted = this.voiceSnapshot.remoteDeafened;
    try {
      await audioEl.play();
      return true;
    } catch {
      return false;
    }
  }

  private detachRemoteVoiceAudio(peerUserId: string): void {
    const el = this.remoteAudioElements.get(peerUserId);
    if (el) {
      try {
        el.pause();
        (el as { srcObject?: unknown }).srcObject = null;
        el.remove();
      } catch {
        // Ignore audio detach failure
      }
      this.remoteAudioElements.delete(peerUserId);
    }
    this.cleanupFallbackAudioSinkIfEmpty();
  }

  private setRemoteVoiceMuted(muted: boolean): void {
    for (const el of this.remoteAudioElements.values()) {
      el.muted = muted;
    }
  }

  private async resumeBlockedRemoteVoiceAudio(): Promise<boolean> {
    let allOk = true;
    for (const el of this.remoteAudioElements.values()) {
      try {
        await el.play();
      } catch {
        allOk = false;
      }
    }
    return allOk;
  }

  private isVisibleScreen(screen: string): boolean {
    return screen === 'online' || screen === 'table' || screen === 'match_over';
  }

  private buildUiState(): OnlineCommsUiState {
    const humanSeats = this.seats.filter((s) => !s.isBot);
    const humanCount = Math.max(1, humanSeats.length);
    const now = Date.now();
    const activities = Array.from(this.remoteActivities.values())
      .filter((entry) => entry.expiresAtMs > now)
      .map((entry) => ({
        seatId: entry.seatId,
        name: entry.name,
        activity: entry.activity,
      }));

    return {
      visible: this.isAttached() && this.isVisibleScreen(this.screen),
      screen: this.screen,
      roomCode: this.roomCode,
      viewerSeatId: this.seatId,
      viewerUserId: this.userId ?? '',
      humanCount,
      chatOpen: this.chatOpen,
      unreadCount: this.unreadCount,
      messages: this.messages,
      sendingText: this.sendingText,
      sendingAudio: this.sendingAudio,
      recording: this.recordingState,
      audioPlayback: this.audioPlayback,
      remoteActivities: activities,
      previewToast: this.previewToast,
      errorBanner: this.errorBanner,
      voice: this.voiceSnapshot,
      voiceBarMinimized: this.voiceBarMinimized,
      recordingSupported: this.isRecordingSupportedFn(),
      voiceSupported: this.isVoiceSupportedFn(),
    };
  }

  private renderOverlay(): void {
    const root = this.getRoot();
    if (!root || this.disposed) {
      return;
    }
    const state = this.buildUiState();
    mountOrPatchOnlineCommsView(root, state, {
      onToggleChat: (open) => this.toggleChat(open),
      onSendText: (text) => {
        void this.sendTextMessage(text);
      },
      onTypingActivity: () => this.handleTypingInput(),
      onStartRecording: () => {
        void this.startRecording();
      },
      onStopAndSendRecording: () => {
        void this.stopAndSendRecording();
      },
      onCancelRecording: () => this.cancelRecording(),
      onTogglePlayAudio: (msgId) => {
        void this.togglePlayAudio(msgId);
      },
      onSeekAudio: (msgId, ratio) => this.seekAudio(msgId, ratio),
      onRequestVoiceCall: () => {
        if (this.recordingState.active) {
          this.cancelRecording();
        }
        this.stopAudioPlayback();
        const targets = this.seats
          .filter((s) => !s.isBot && s.seatId !== this.seatId)
          .map((s) => s.displayName);
        void this.voiceManager?.requestVoiceCall(targets);
      },
      onCancelVoiceRequest: () => this.voiceManager?.cancelOutgoingRequest(),
      onAcceptVoiceRequest: () => {
        if (this.recordingState.active) {
          this.cancelRecording();
        }
        this.stopAudioPlayback();
        void this.voiceManager?.acceptIncomingRequest();
      },
      onDeclineVoiceRequest: () => this.voiceManager?.declineIncomingRequest(),
      onLeaveVoiceCall: () => this.voiceManager?.leaveCall(true),
      onToggleVoiceMute: () => this.voiceManager?.toggleMute(),
      onToggleVoiceDeafen: () => this.voiceManager?.toggleDeafen(),
      onResumeVoiceAudio: () => {
        void this.voiceManager?.resumeBlockedAudio();
      },
      onToggleVoiceMinimize: (minimized) => {
        this.setVoiceBarMinimized(minimized !== undefined ? minimized : !this.voiceBarMinimized);
      },
      onDismissPreviewToast: () => {
        this.clearPreviewToast();
        this.renderOverlay();
      },
      onDismissError: () => {
        this.errorBanner = null;
        this.renderOverlay();
      },
    });
    this.syncRemoteAudioElementsInDom();
  }

  private emitSummary(): void {
    this.onSummaryChange?.(this.getSummary());
  }
}
