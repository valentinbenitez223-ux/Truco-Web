import type { SeatId } from '../engine/index.js';
import {
  type CommsBroadcastEvent,
  isInitiatorPeer,
  type RtcIceCandidatePayload,
  sanitizeChatText,
  VOICE_REQUEST_TIMEOUT_MS,
  type VoiceCallPhase,
  type VoiceParticipant,
  type VoicePeerConnectionStatus,
} from '../transport/comms-protocol.js';

export interface VoiceIncomingRequest {
  readonly callId: string;
  readonly fromUserId: string;
  readonly fromSeatId: SeatId;
  readonly fromName: string;
  readonly receivedAtMs: number;
}

export interface VoiceOutgoingRequest {
  readonly callId: string;
  readonly requestedAtMs: number;
  readonly targetNames: readonly string[];
  readonly expectedTargets: number;
}

export type VoiceRtcParticipant = Omit<VoiceParticipant, 'speaking'>;

export interface VoicePeerIdentity {
  readonly seatId: SeatId;
  readonly displayName: string;
}

export interface VoiceRtcSnapshot {
  readonly phase: VoiceCallPhase;
  readonly callId: string | null;
  readonly incomingRequest: VoiceIncomingRequest | null;
  readonly outgoingRequest: VoiceOutgoingRequest | null;
  readonly participants: readonly VoiceRtcParticipant[];
  readonly localMuted: boolean;
  readonly remoteDeafened: boolean;
  readonly localSpeaking: boolean;
  readonly connectedAtMs: number | null;
  readonly statusNotice: string | null;
  readonly autoplayBlocked: boolean;
}

export interface PeerConnectionLike {
  connectionState: string;
  iceConnectionState?: string;
  signalingState: string;
  localDescription?: { type?: string; sdp?: string } | null;
  remoteDescription?: { type?: string; sdp?: string } | null;
  ontrack: ((ev: { streams?: readonly MediaStream[]; track?: MediaStreamTrack }) => void) | null;
  onicecandidate: ((ev: { candidate: RTCIceCandidate | null }) => void) | null;
  onconnectionstatechange: (() => void) | null;
  oniceconnectionstatechange?: (() => void) | null;
  onnegotiationneeded?: (() => void) | null;
  addTrack(track: MediaStreamTrack, ...streams: MediaStream[]): unknown;
  createOffer(options?: RTCOfferOptions): Promise<RTCSessionDescriptionInit>;
  createAnswer(options?: RTCAnswerOptions): Promise<RTCSessionDescriptionInit>;
  setLocalDescription(description?: RTCSessionDescriptionInit): Promise<void>;
  setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void>;
  addIceCandidate(candidate?: RTCIceCandidateInit | null): Promise<void>;
  restartIce?(): void;
  close(): void;
}

export interface VoiceRtcManagerOptions {
  readonly localUserId: string;
  readonly localSeatId: SeatId;
  readonly localName: string;
  readonly sendSignal: (event: CommsBroadcastEvent) => void | Promise<void>;
  readonly onStateChange: (snapshot: VoiceRtcSnapshot) => void;
  readonly onSystemNotice?: (text: string) => void;
  readonly resolvePeerIdentity?: (userId: string) => VoicePeerIdentity | null | undefined;
  readonly createPeerConnection?: (iceServers: RTCIceServer[]) => PeerConnectionLike;
  readonly getUserMedia?: () => Promise<MediaStream>;
  readonly attachRemoteStream?: (userId: string, stream: MediaStream) => boolean | Promise<boolean>;
  readonly detachRemoteStream?: (userId: string) => void;
  readonly setRemoteMuted?: (muted: boolean) => void;
  readonly resumeRemoteAudio?: () => Promise<boolean>;
  readonly isSupported?: () => boolean;
  readonly iceServers?: RTCIceServer[];
  readonly requestTimeoutMs?: number;
}

interface InternalPeerState {
  readonly userId: string;
  seatId: SeatId;
  displayName: string;
  muted: boolean;
  connectionState: VoicePeerConnectionStatus;
  pc: PeerConnectionLike;
  makingOffer: boolean;
  ignoreOffer: boolean;
  remoteDescSet: boolean;
  iceQueue: RtcIceCandidatePayload[];
  iceRestarted: boolean;
}

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

export function isRealtimeVoiceSupported(): boolean {
  if (typeof navigator === 'undefined') {
    return false;
  }
  const hasRtc = typeof RTCPeerConnection !== 'undefined';
  const hasMic = typeof navigator.mediaDevices?.getUserMedia === 'function';
  return hasRtc && hasMic;
}

export function getDefaultIceServers(envOverride?: Readonly<Record<string, unknown>>): RTCIceServer[] {
  const env =
    envOverride ??
    ((import.meta as unknown as { env?: Readonly<Record<string, unknown>> }).env ?? {});
  const raw = env.VITE_ICE_SERVERS_JSON;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        const valid = parsed.filter(
          (item): item is RTCIceServer =>
            typeof item === 'object' &&
            item !== null &&
            ('urls' in item) &&
            (typeof (item as { urls?: unknown }).urls === 'string' ||
              Array.isArray((item as { urls?: unknown }).urls)),
        );
        if (valid.length > 0) {
          return valid;
        }
      }
    } catch {
      // Fall back to default public STUN servers
    }
  }
  return DEFAULT_ICE_SERVERS.map((s) => ({ ...s }));
}

function generateCallId(): string {
  const g = globalThis as { crypto?: { randomUUID?: () => string } };
  if (typeof g.crypto?.randomUUID === 'function') {
    return g.crypto.randomUUID();
  }
  return `call-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export class OnlineVoiceRtcManager {
  private readonly localUserId: string;
  private localSeatId: SeatId;
  private localName: string;
  private readonly sendSignal: (event: CommsBroadcastEvent) => void | Promise<void>;
  private readonly onStateChange: (snapshot: VoiceRtcSnapshot) => void;
  private readonly onSystemNotice?: (text: string) => void;
  private readonly resolvePeerIdentityFn?: (
    userId: string,
  ) => VoicePeerIdentity | null | undefined;
  private readonly createPeerConnectionFn: (iceServers: RTCIceServer[]) => PeerConnectionLike;
  private readonly getUserMediaFn: () => Promise<MediaStream>;
  private readonly attachRemoteStreamFn?: (
    userId: string,
    stream: MediaStream,
  ) => boolean | Promise<boolean>;
  private readonly detachRemoteStreamFn?: (userId: string) => void;
  private readonly setRemoteMutedFn?: (muted: boolean) => void;
  private readonly resumeRemoteAudioFn?: () => Promise<boolean>;
  private readonly isSupportedFn: () => boolean;
  private readonly iceServers: RTCIceServer[];
  private readonly requestTimeoutMs: number;

  private phase: VoiceCallPhase = 'idle';
  private callId: string | null = null;
  private incomingRequest: VoiceIncomingRequest | null = null;
  private outgoingRequest: VoiceOutgoingRequest | null = null;
  private declinedUserIds = new Set<string>();
  private peers = new Map<string, InternalPeerState>();
  private localStream: MediaStream | null = null;
  private localMuted = false;
  private remoteDeafened = false;
  private localSpeaking = false;
  private connectedAtMs: number | null = null;
  private statusNotice: string | null = null;
  private autoplayBlocked = false;

  private requestTimerId: ReturnType<typeof setTimeout> | null = null;
  private noticeTimerId: ReturnType<typeof setTimeout> | null = null;
  private audioCtx: AudioContext | null = null;
  private speakingTimerId: ReturnType<typeof setInterval> | null = null;
  private disposed = false;

  public constructor(options: VoiceRtcManagerOptions) {
    this.localUserId = options.localUserId.toLowerCase();
    this.localSeatId = options.localSeatId;
    this.localName = sanitizeChatText(options.localName).slice(0, 24) || 'Jugador';
    this.sendSignal = options.sendSignal;
    this.onStateChange = options.onStateChange;
    this.onSystemNotice = options.onSystemNotice;
    this.resolvePeerIdentityFn = options.resolvePeerIdentity;
    this.createPeerConnectionFn =
      options.createPeerConnection ??
      ((iceServers) => new RTCPeerConnection({ iceServers }) as unknown as PeerConnectionLike);
    this.getUserMediaFn =
      options.getUserMedia ??
      (() =>
        navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        }));
    this.attachRemoteStreamFn = options.attachRemoteStream;
    this.detachRemoteStreamFn = options.detachRemoteStream;
    this.setRemoteMutedFn = options.setRemoteMuted;
    this.resumeRemoteAudioFn = options.resumeRemoteAudio;
    this.isSupportedFn = options.isSupported ?? isRealtimeVoiceSupported;
    this.iceServers = options.iceServers ?? getDefaultIceServers();
    this.requestTimeoutMs = options.requestTimeoutMs ?? VOICE_REQUEST_TIMEOUT_MS;
  }

  public updateIdentity(seatId: SeatId, displayName: string): void {
    this.localSeatId = seatId;
    const cleaned = sanitizeChatText(displayName).slice(0, 24);
    if (cleaned) {
      this.localName = cleaned;
    }
  }

  public getSnapshot(): VoiceRtcSnapshot {
    const participants: VoiceRtcParticipant[] = Array.from(this.peers.values()).map((p) => ({
      userId: p.userId,
      seatId: p.seatId,
      displayName: p.displayName,
      muted: p.muted,
      connectionState: p.connectionState,
    }));

    return {
      phase: this.phase,
      callId: this.callId,
      incomingRequest: this.incomingRequest,
      outgoingRequest: this.outgoingRequest,
      participants,
      localMuted: this.localMuted,
      remoteDeafened: this.remoteDeafened,
      localSpeaking: this.localSpeaking,
      connectedAtMs: this.connectedAtMs,
      statusNotice: this.statusNotice,
      autoplayBlocked: this.autoplayBlocked,
    };
  }

  public clearNotice(): void {
    if (this.noticeTimerId !== null) {
      clearTimeout(this.noticeTimerId);
      this.noticeTimerId = null;
    }
    if (this.statusNotice !== null) {
      this.statusNotice = null;
      this.emitState();
    }
  }

  public async requestVoiceCall(targetNames: readonly string[]): Promise<boolean> {
    if (this.disposed) {
      return false;
    }
    if (!this.isSupportedFn()) {
      this.setNotice('Tu navegador no soporta chat de voz WebRTC en tiempo real.');
      return false;
    }
    if (this.phase !== 'idle') {
      return false;
    }

    const ok = await this.acquireMicrophone();
    if (!ok || this.disposed) {
      return false;
    }

    const nextCallId = generateCallId();
    const cleanedTargets = targetNames
      .map((n) => sanitizeChatText(n).slice(0, 24))
      .filter(Boolean);
    this.callId = nextCallId;
    this.phase = 'requesting_outgoing';
    this.incomingRequest = null;
    this.declinedUserIds.clear();
    this.outgoingRequest = {
      callId: nextCallId,
      requestedAtMs: Date.now(),
      targetNames: cleanedTargets,
      expectedTargets: Math.max(1, cleanedTargets.length),
    };
    this.statusNotice = null;
    this.clearRequestTimer();
    this.requestTimerId = setTimeout(() => {
      if (this.disposed || this.phase !== 'requesting_outgoing' || this.callId !== nextCallId) {
        return;
      }
      void this.emitSignal({
        type: 'voice_cancel',
        callId: nextCallId,
        fromUserId: this.localUserId,
      });
      this.resetCallResources();
      this.setNotice('Sin respuesta a la solicitud de voz.');
    }, this.requestTimeoutMs);

    this.emitState();
    await this.emitSignal({
      type: 'voice_request',
      callId: nextCallId,
      fromUserId: this.localUserId,
      fromSeatId: this.localSeatId,
      fromName: this.localName,
      sentAt: new Date().toISOString(),
    });
    return true;
  }

  public cancelOutgoingRequest(): void {
    if (this.phase !== 'requesting_outgoing' || !this.callId) {
      return;
    }
    const oldCallId = this.callId;
    this.resetCallResources();
    this.emitState();
    void this.emitSignal({
      type: 'voice_cancel',
      callId: oldCallId,
      fromUserId: this.localUserId,
    });
  }

  public async acceptIncomingRequest(): Promise<boolean> {
    if (this.disposed || this.phase !== 'ringing_incoming' || !this.incomingRequest) {
      return false;
    }
    if (!this.isSupportedFn()) {
      const req = this.incomingRequest;
      this.incomingRequest = null;
      this.callId = null;
      this.phase = 'idle';
      this.clearRequestTimer();
      this.setNotice('Tu navegador no soporta chat de voz WebRTC.');
      void this.emitSignal({
        type: 'voice_decline',
        callId: req.callId,
        fromUserId: this.localUserId,
        fromSeatId: this.localSeatId,
        fromName: this.localName,
        reason: 'unsupported',
      });
      return false;
    }

    const req = this.incomingRequest;
    const ok = await this.acquireMicrophone();
    if (!ok || this.disposed) {
      return false;
    }

    this.clearRequestTimer();
    this.callId = req.callId;
    this.phase = 'connecting';
    this.incomingRequest = null;
    this.statusNotice = null;
    this.ensurePeer(req.fromUserId, req.fromSeatId, req.fromName, true);
    this.emitState();

    await this.emitSignal({
      type: 'voice_accept',
      callId: req.callId,
      fromUserId: this.localUserId,
      fromSeatId: this.localSeatId,
      fromName: this.localName,
    });
    return true;
  }

  public declineIncomingRequest(): void {
    if (this.phase !== 'ringing_incoming' || !this.incomingRequest) {
      return;
    }
    const req = this.incomingRequest;
    this.clearRequestTimer();
    this.incomingRequest = null;
    this.callId = null;
    this.phase = 'idle';
    this.emitState();
    void this.emitSignal({
      type: 'voice_decline',
      callId: req.callId,
      fromUserId: this.localUserId,
      fromSeatId: this.localSeatId,
      fromName: this.localName,
      reason: 'declined',
    });
  }

  public toggleMute(): boolean {
    this.localMuted = !this.localMuted;
    if (this.localStream) {
      this.localStream.getAudioTracks().forEach((track) => {
        track.enabled = !this.localMuted;
      });
    }
    if (this.localMuted) {
      this.localSpeaking = false;
    }
    if (this.callId && (this.phase === 'connecting' || this.phase === 'active' || this.phase === 'requesting_outgoing')) {
      void this.emitSignal({
        type: 'voice_mute_state',
        callId: this.callId,
        fromUserId: this.localUserId,
        muted: this.localMuted,
      });
    }
    this.emitState();
    return this.localMuted;
  }

  public toggleDeafen(): boolean {
    this.remoteDeafened = !this.remoteDeafened;
    this.setRemoteMutedFn?.(this.remoteDeafened);
    this.emitState();
    return this.remoteDeafened;
  }

  public async resumeBlockedAudio(): Promise<boolean> {
    if (!this.resumeRemoteAudioFn) {
      this.autoplayBlocked = false;
      this.emitState();
      return true;
    }
    const ok = await this.resumeRemoteAudioFn();
    this.autoplayBlocked = !ok;
    this.emitState();
    return ok;
  }

  public leaveCall(broadcast = true): void {
    const oldCallId = this.callId;
    const hadSession = this.phase !== 'idle' || this.peers.size > 0;
    this.resetCallResources();
    if (hadSession) {
      this.emitState();
    }
    if (broadcast && oldCallId) {
      void this.emitSignal({
        type: 'voice_leave',
        callId: oldCallId,
        fromUserId: this.localUserId,
        fromSeatId: this.localSeatId,
        fromName: this.localName,
      });
    }
  }

  public handleHumanSeatsChanged(humanUserIds: ReadonlySet<string>): void {
    if (this.phase === 'idle') {
      return;
    }
    const normalized = new Set(Array.from(humanUserIds, (id) => id.toLowerCase()));
    let changed = false;
    for (const [uid, peer] of this.peers.entries()) {
      if (!normalized.has(uid)) {
        this.closePeer(peer);
        this.peers.delete(uid);
        changed = true;
      }
    }
    if (this.incomingRequest && !normalized.has(this.incomingRequest.fromUserId)) {
      this.clearRequestTimer();
      this.incomingRequest = null;
      if (this.phase === 'ringing_incoming') {
        this.callId = null;
        this.phase = 'idle';
      }
      changed = true;
    }
    if (changed) {
      if ((this.phase === 'active' || this.phase === 'connecting') && this.peers.size === 0) {
        this.resetCallResources();
      }
      this.emitState();
    }
  }

  public async handleSignal(event: CommsBroadcastEvent): Promise<void> {
    if (this.disposed) {
      return;
    }

    switch (event.type) {
      case 'voice_request': {
        if (event.fromUserId === this.localUserId) {
          return;
        }
        if (!this.isSupportedFn()) {
          void this.emitSignal({
            type: 'voice_decline',
            callId: event.callId,
            fromUserId: this.localUserId,
            fromSeatId: this.localSeatId,
            fromName: this.localName,
            reason: 'unsupported',
          });
          return;
        }
        if (this.phase !== 'idle') {
          if (this.callId !== event.callId) {
            void this.emitSignal({
              type: 'voice_decline',
              callId: event.callId,
              fromUserId: this.localUserId,
              fromSeatId: this.localSeatId,
              fromName: this.localName,
              reason: 'busy',
            });
          }
          return;
        }

        this.callId = event.callId;
        this.phase = 'ringing_incoming';
        this.incomingRequest = {
          callId: event.callId,
          fromUserId: event.fromUserId,
          fromSeatId: event.fromSeatId,
          fromName: event.fromName,
          receivedAtMs: Date.now(),
        };
        this.statusNotice = null;
        this.clearRequestTimer();
        this.requestTimerId = setTimeout(() => {
          if (
            this.disposed ||
            this.phase !== 'ringing_incoming' ||
            this.incomingRequest?.callId !== event.callId
          ) {
            return;
          }
          this.incomingRequest = null;
          this.callId = null;
          this.phase = 'idle';
          this.emitState();
        }, this.requestTimeoutMs);
        this.emitState();
        return;
      }

      case 'voice_accept': {
        if (event.fromUserId === this.localUserId || this.callId !== event.callId) {
          return;
        }
        if (
          this.phase !== 'requesting_outgoing' &&
          this.phase !== 'connecting' &&
          this.phase !== 'active'
        ) {
          return;
        }

        const wasAlreadyPeer = this.peers.has(event.fromUserId);
        const wasRequesting = this.phase === 'requesting_outgoing';
        if (wasRequesting) {
          this.clearRequestTimer();
          this.outgoingRequest = null;
          this.phase = 'connecting';
          this.onSystemNotice?.(`${event.fromName} se unió al chat de voz.`);
        } else if (!wasAlreadyPeer) {
          this.onSystemNotice?.(`${event.fromName} se unió al chat de voz.`);
        }

        this.ensurePeer(event.fromUserId, event.fromSeatId, event.fromName, true);
        if (!wasRequesting && !wasAlreadyPeer) {
          // Notify newly accepted peer in 2v2/3v3 rooms so full mesh connects smoothly
          void this.emitSignal({
            type: 'voice_accept',
            callId: event.callId,
            fromUserId: this.localUserId,
            fromSeatId: this.localSeatId,
            fromName: this.localName,
          });
        }
        this.emitState();
        return;
      }

      case 'voice_decline': {
        if (event.fromUserId === this.localUserId || this.callId !== event.callId) {
          return;
        }
        if (this.phase === 'requesting_outgoing') {
          this.declinedUserIds.add(event.fromUserId);
          const expectedTargets = this.outgoingRequest?.expectedTargets ?? 1;
          const reasonMsg =
            event.reason === 'busy'
              ? `${event.fromName} ya está en otra llamada.`
              : event.reason === 'unsupported'
                ? `${event.fromName} no tiene soporte de voz en su navegador.`
                : `${event.fromName} rechazó el chat de voz.`;

          if (this.declinedUserIds.size >= expectedTargets) {
            this.resetCallResources();
            this.setNotice(reasonMsg);
          } else {
            this.setNotice(reasonMsg);
          }
        }
        return;
      }

      case 'voice_cancel': {
        if (event.fromUserId === this.localUserId || this.callId !== event.callId) {
          return;
        }
        if (this.phase === 'ringing_incoming') {
          const fromName = this.incomingRequest?.fromName ?? 'La mesa';
          this.clearRequestTimer();
          this.incomingRequest = null;
          this.callId = null;
          this.phase = 'idle';
          this.setNotice(`${fromName} canceló la solicitud de voz.`);
        }
        return;
      }

      case 'voice_leave': {
        if (event.fromUserId === this.localUserId || this.callId !== event.callId) {
          return;
        }
        const existing = this.peers.get(event.fromUserId);
        if (existing) {
          this.closePeer(existing);
          this.peers.delete(event.fromUserId);
        }
        if ((this.phase === 'active' || this.phase === 'connecting') && this.peers.size === 0) {
          this.resetCallResources();
          this.onSystemNotice?.(`${event.fromName} cerró el chat de voz.`);
          this.setNotice(`${event.fromName} salió del chat de voz.`);
        } else if (existing) {
          this.onSystemNotice?.(`${event.fromName} salió del chat de voz.`);
          this.emitState();
        }
        return;
      }

      case 'voice_mute_state': {
        if (event.fromUserId === this.localUserId || this.callId !== event.callId) {
          return;
        }
        const peer = this.peers.get(event.fromUserId);
        if (peer && peer.muted !== event.muted) {
          peer.muted = event.muted;
          this.emitState();
        }
        return;
      }

      case 'rtc_offer': {
        if (
          event.toUserId !== this.localUserId ||
          this.callId !== event.callId ||
          (this.phase !== 'connecting' && this.phase !== 'active' && this.phase !== 'requesting_outgoing')
        ) {
          return;
        }
        if (this.phase === 'requesting_outgoing') {
          this.clearRequestTimer();
          this.outgoingRequest = null;
          this.phase = 'connecting';
        }
        let peer = this.peers.get(event.fromUserId);
        if (!peer) {
          const resolved = this.resolvePeerIdentityFn?.(event.fromUserId) ?? null;
          const fallbackSeatId = resolved?.seatId ?? ((this.localSeatId === 0 ? 1 : 0) as SeatId);
          const fallbackName = resolved?.displayName ?? 'Contrincante';
          peer = this.ensurePeer(event.fromUserId, fallbackSeatId, fallbackName, false);
        }
        const polite = !isInitiatorPeer(this.localUserId, peer.userId);
        const offerCollision = peer.makingOffer || peer.pc.signalingState !== 'stable';
        peer.ignoreOffer = !polite && offerCollision;
        if (peer.ignoreOffer) {
          return;
        }
        try {
          await peer.pc.setRemoteDescription(event.sdp);
          peer.remoteDescSet = true;
          await this.flushIceQueue(peer);
          const answer = await peer.pc.createAnswer();
          await peer.pc.setLocalDescription(answer);
          const sdp = peer.pc.localDescription?.sdp ?? answer.sdp;
          await this.emitSignal({
            type: 'rtc_answer',
            callId: event.callId,
            fromUserId: this.localUserId,
            toUserId: peer.userId,
            sdp: sdp !== undefined ? { type: 'answer', sdp } : { type: 'answer' },
          });
        } catch {
          this.setNotice('Error al negociar el audio con un jugador.');
        }
        this.emitState();
        return;
      }

      case 'rtc_answer': {
        if (event.toUserId !== this.localUserId || this.callId !== event.callId) {
          return;
        }
        const peer = this.peers.get(event.fromUserId);
        if (!peer) {
          return;
        }
        try {
          await peer.pc.setRemoteDescription(event.sdp);
          peer.remoteDescSet = true;
          await this.flushIceQueue(peer);
        } catch {
          this.setNotice('No se pudo completar la conexión de voz.');
        }
        this.emitState();
        return;
      }

      case 'rtc_ice': {
        if (event.toUserId !== this.localUserId || this.callId !== event.callId) {
          return;
        }
        const peer = this.peers.get(event.fromUserId);
        if (!peer) {
          return;
        }
        if (!peer.remoteDescSet) {
          peer.iceQueue.push(event.candidate);
          return;
        }
        try {
          await peer.pc.addIceCandidate(event.candidate);
        } catch {
          // Ignore stale ICE candidates during glare rollback
        }
        return;
      }

      case 'chat_activity':
        return;
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.clearNotice();
    this.resetCallResources();
  }

  private async acquireMicrophone(): Promise<boolean> {
    if (this.localStream) {
      return true;
    }

    // Prepare speaking monitor AudioContext synchronously inside click/tap gesture (iOS Safari)
    let ctx: AudioContext | null = null;
    try {
      const g = globalThis as unknown as {
        AudioContext?: new () => AudioContext;
        webkitAudioContext?: new () => AudioContext;
      };
      const Ctor = g.AudioContext ?? g.webkitAudioContext;
      if (Ctor) {
        ctx = new Ctor();
        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => undefined);
        }
      }
    } catch {
      ctx = null;
    }

    try {
      const stream = await this.getUserMediaFn();
      if (this.disposed) {
        stream.getTracks().forEach((t) => t.stop());
        if (ctx) void ctx.close().catch(() => undefined);
        return false;
      }
      this.localStream = stream;
      this.localMuted = false;
      stream.getAudioTracks().forEach((t) => {
        t.enabled = true;
      });
      this.startSpeakingMonitor(ctx, stream);
      return true;
    } catch (err) {
      if (ctx) {
        void ctx.close().catch(() => undefined);
      }
      const domErr = err as { name?: string } | null;
      if (domErr?.name === 'NotAllowedError' || domErr?.name === 'PermissionDeniedError') {
        this.setNotice('Permiso de micrófono denegado para el chat de voz.');
      } else if (domErr?.name === 'NotFoundError' || domErr?.name === 'DevicesNotFoundError') {
        this.setNotice('No se detectó ningún micrófono disponible.');
      } else {
        this.setNotice('No se pudo inicializar el micrófono para voz en tiempo real.');
      }
      return false;
    }
  }

  private startSpeakingMonitor(ctx: AudioContext | null, stream: MediaStream): void {
    if (!ctx) {
      return;
    }
    try {
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const data = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      this.audioCtx = ctx;
      this.speakingTimerId = setInterval(() => {
        if (this.disposed || this.localMuted) {
          if (this.localSpeaking) {
            this.localSpeaking = false;
            this.emitState();
          }
          return;
        }
        try {
          analyser.getByteTimeDomainData(data);
          let sumSq = 0;
          for (let i = 0; i < data.length; i += 1) {
            const v = ((data[i] ?? 128) - 128) / 128;
            sumSq += v * v;
          }
          const rms = Math.sqrt(sumSq / Math.max(1, data.length));
          const nextSpeaking = rms > 0.035;
          if (nextSpeaking !== this.localSpeaking) {
            this.localSpeaking = nextSpeaking;
            this.emitState();
          }
        } catch {
          // Ignore analyser errors
        }
      }, 220);
    } catch {
      void ctx.close().catch(() => undefined);
    }
  }

  private ensurePeer(
    remoteUserId: string,
    seatId: SeatId,
    displayName: string,
    allowCreateOffer: boolean,
  ): InternalPeerState {
    const uid = remoteUserId.toLowerCase();
    const existing = this.peers.get(uid);
    if (existing) {
      existing.seatId = seatId;
      existing.displayName = sanitizeChatText(displayName).slice(0, 24) || existing.displayName;
      return existing;
    }

    const pc = this.createPeerConnectionFn(this.iceServers);
    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        pc.addTrack(track, this.localStream);
      }
    }

    const peer: InternalPeerState = {
      userId: uid,
      seatId,
      displayName: sanitizeChatText(displayName).slice(0, 24) || 'Jugador',
      muted: false,
      connectionState: 'connecting',
      pc,
      makingOffer: false,
      ignoreOffer: false,
      remoteDescSet: false,
      iceQueue: [],
      iceRestarted: false,
    };

    pc.onicecandidate = (ev) => {
      if (this.disposed || !ev.candidate || !this.callId) {
        return;
      }
      const c = ev.candidate;
      void this.emitSignal({
        type: 'rtc_ice',
        callId: this.callId,
        fromUserId: this.localUserId,
        toUserId: peer.userId,
        candidate: {
          candidate: c.candidate,
          sdpMid: c.sdpMid,
          sdpMLineIndex: c.sdpMLineIndex,
          usernameFragment: (c as { usernameFragment?: string | null }).usernameFragment ?? null,
        },
      });
    };

    pc.ontrack = (ev) => {
      if (this.disposed) {
        return;
      }
      let stream = ev.streams?.[0] ?? null;
      if (!stream && ev.track && typeof MediaStream !== 'undefined') {
        stream = new MediaStream([ev.track]);
      }
      if (!stream || !this.attachRemoteStreamFn) {
        return;
      }
      const res = this.attachRemoteStreamFn(peer.userId, stream);
      if (res instanceof Promise) {
        void res.then((played) => {
          if (!this.disposed && !played) {
            this.autoplayBlocked = true;
            this.emitState();
          }
        });
      } else if (!res) {
        this.autoplayBlocked = true;
        this.emitState();
      }
    };

    const syncConnection = (): void => {
      if (this.disposed || this.peers.get(uid) !== peer) {
        return;
      }
      const rawState = pc.connectionState || pc.iceConnectionState || 'connecting';
      let mapped: VoicePeerConnectionStatus = 'connecting';
      if (rawState === 'connected' || rawState === 'completed') {
        mapped = 'connected';
      } else if (rawState === 'disconnected') {
        mapped = 'disconnected';
      } else if (rawState === 'failed' || rawState === 'closed') {
        mapped = 'failed';
      }
      peer.connectionState = mapped;

      if (mapped === 'connected') {
        this.phase = 'active';
        if (this.connectedAtMs === null) {
          this.connectedAtMs = Date.now();
        }
      } else if (mapped === 'failed') {
        if (!peer.iceRestarted && isInitiatorPeer(this.localUserId, peer.userId)) {
          peer.iceRestarted = true;
          void this.createAndSendOffer(peer, true);
        } else {
          this.setNotice(`Audio P2P con ${peer.displayName} inestable (STUN limitado).`);
        }
      }
      this.emitState();
    };

    pc.onconnectionstatechange = syncConnection;
    pc.oniceconnectionstatechange = syncConnection;

    this.peers.set(uid, peer);

    if (allowCreateOffer && isInitiatorPeer(this.localUserId, peer.userId)) {
      void this.createAndSendOffer(peer, false);
    }

    return peer;
  }

  private async createAndSendOffer(peer: InternalPeerState, iceRestart: boolean): Promise<void> {
    if (this.disposed || !this.callId || this.peers.get(peer.userId) !== peer) {
      return;
    }
    try {
      peer.makingOffer = true;
      if (iceRestart && typeof peer.pc.restartIce === 'function') {
        peer.pc.restartIce();
      }
      const offer = await peer.pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
      if (this.disposed || !this.callId || this.peers.get(peer.userId) !== peer) {
        return;
      }
      await peer.pc.setLocalDescription(offer);
      const sdp = peer.pc.localDescription?.sdp ?? offer.sdp;
      await this.emitSignal({
        type: 'rtc_offer',
        callId: this.callId,
        fromUserId: this.localUserId,
        toUserId: peer.userId,
        sdp: sdp !== undefined ? { type: 'offer', sdp } : { type: 'offer' },
      });
    } catch {
      this.setNotice('No se pudo enviar la oferta de audio.');
    } finally {
      peer.makingOffer = false;
    }
  }

  private async flushIceQueue(peer: InternalPeerState): Promise<void> {
    while (peer.iceQueue.length > 0 && peer.remoteDescSet && !this.disposed) {
      const next = peer.iceQueue.shift()!;
      try {
        await peer.pc.addIceCandidate(next);
      } catch {
        // Ignore invalid queued candidates
      }
    }
  }

  private closePeer(peer: InternalPeerState): void {
    try {
      peer.pc.ontrack = null;
      peer.pc.onicecandidate = null;
      peer.pc.onconnectionstatechange = null;
      peer.pc.oniceconnectionstatechange = null;
      peer.pc.close();
    } catch {
      // Ignore close errors
    }
    this.detachRemoteStreamFn?.(peer.userId);
  }

  private resetCallResources(): void {
    this.clearRequestTimer();
    for (const peer of this.peers.values()) {
      this.closePeer(peer);
    }
    this.peers.clear();
    if (this.speakingTimerId !== null) {
      clearInterval(this.speakingTimerId);
      this.speakingTimerId = null;
    }
    if (this.audioCtx) {
      const ctx = this.audioCtx;
      this.audioCtx = null;
      try {
        void ctx.close().catch(() => undefined);
      } catch {
        // Ignore close errors
      }
    }
    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      this.localStream = null;
    }
    this.phase = 'idle';
    this.callId = null;
    this.incomingRequest = null;
    this.outgoingRequest = null;
    this.declinedUserIds.clear();
    this.localMuted = false;
    this.remoteDeafened = false;
    this.localSpeaking = false;
    this.connectedAtMs = null;
    this.autoplayBlocked = false;
  }

  private clearRequestTimer(): void {
    if (this.requestTimerId !== null) {
      clearTimeout(this.requestTimerId);
      this.requestTimerId = null;
    }
  }

  private setNotice(message: string): void {
    if (this.noticeTimerId !== null) {
      clearTimeout(this.noticeTimerId);
    }
    this.statusNotice = message;
    this.emitState();
    this.noticeTimerId = setTimeout(() => {
      this.noticeTimerId = null;
      if (!this.disposed && this.statusNotice === message) {
        this.statusNotice = null;
        this.emitState();
      }
    }, 4500);
  }

  private async emitSignal(event: CommsBroadcastEvent): Promise<void> {
    try {
      await this.sendSignal(event);
    } catch {
      // Transport layer ignores transient broadcast failures cleanly
    }
  }

  private emitState(): void {
    if (!this.disposed) {
      this.onStateChange(this.getSnapshot());
    }
  }
}
