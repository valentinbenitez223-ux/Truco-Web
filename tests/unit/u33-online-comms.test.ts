import { describe, expect, it, vi } from 'vitest';
import {
  base64ToUint8Array,
  CHAT_MESSAGE_MAX_LENGTH,
  type CommsBroadcastEvent,
  formatAudioDuration,
  isInitiatorPeer,
  normalizeWaveform,
  parseCommsBroadcastEvent,
  parseRoomChatMessageRow,
  sanitizeAudioMime,
  sanitizeChatText,
  uint8ArrayToBase64,
} from '../../src/transport/comms-protocol.js';
import { OnlineCommsController } from '../../src/ui/online-comms.js';
import {
  getTableVoiceFloatMode,
  mountOrPatchOnlineCommsView,
  renderOnlineCommsHtml,
  type OnlineCommsUiState,
} from '../../src/ui/online-comms-view.js';
import {
  OnlineVoiceRtcManager,
  type PeerConnectionLike,
  type VoiceRtcSnapshot,
} from '../../src/ui/online-voice-rtc.js';

function createFakeStream(): { stream: MediaStream; tracks: Array<{ enabled: boolean; stopped: boolean; stop: () => void }> } {
  const tracks = [{
    enabled: true,
    stopped: false,
    stop() {
      this.stopped = true;
    },
  }];
  const stream = {
    getTracks: () => tracks,
    getAudioTracks: () => tracks,
  } as unknown as MediaStream;
  return { stream, tracks };
}

class FakePeerConnection implements PeerConnectionLike {
  public connectionState = 'new';
  public iceConnectionState = 'new';
  public signalingState = 'stable';
  public localDescription: { type?: string; sdp?: string } | null = null;
  public remoteDescription: { type?: string; sdp?: string } | null = null;
  public ontrack: ((ev: { streams?: readonly MediaStream[]; track?: MediaStreamTrack }) => void) | null = null;
  public onicecandidate: ((ev: { candidate: RTCIceCandidate | null }) => void) | null = null;
  public onconnectionstatechange: (() => void) | null = null;
  public oniceconnectionstatechange: (() => void) | null = null;
  public addedTracks: unknown[] = [];
  public addedIce: RTCIceCandidateInit[] = [];
  public closed = false;

  public addTrack(track: MediaStreamTrack): unknown {
    this.addedTracks.push(track);
    return {};
  }

  public async createOffer(): Promise<RTCSessionDescriptionInit> {
    return { type: 'offer', sdp: 'fake-offer-sdp' };
  }

  public async createAnswer(): Promise<RTCSessionDescriptionInit> {
    return { type: 'answer', sdp: 'fake-answer-sdp' };
  }

  public async setLocalDescription(description?: RTCSessionDescriptionInit): Promise<void> {
    this.localDescription = description ?? null;
    if (description?.type === 'offer') {
      this.signalingState = 'have-local-offer';
    } else if (description?.type === 'answer') {
      this.signalingState = 'stable';
    }
  }

  public async setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void> {
    this.remoteDescription = description;
    if (description.type === 'offer') {
      this.signalingState = 'have-remote-offer';
    } else if (description.type === 'answer') {
      this.signalingState = 'stable';
    }
  }

  public async addIceCandidate(candidate?: RTCIceCandidateInit | null): Promise<void> {
    if (candidate) {
      this.addedIce.push(candidate);
    }
  }

  public close(): void {
    this.closed = true;
    this.connectionState = 'closed';
  }

  public simulateIceCandidate(cand: string): void {
    this.onicecandidate?.({
      candidate: {
        candidate: cand,
        sdpMid: '0',
        sdpMLineIndex: 0,
      } as RTCIceCandidate,
    });
  }

  public simulateConnected(remoteStream: MediaStream): void {
    this.connectionState = 'connected';
    this.iceConnectionState = 'connected';
    this.ontrack?.({ streams: [remoteStream] });
    this.onconnectionstatechange?.();
  }
}

describe('u33 — Protocolo comms, WebRTC voice manager, controlador y UI segura', () => {
  it('comms-protocol sanitiza textos, normaliza MIME de Safari/Chrome, waveform y base64 round-trip', () => {
    const longInput = `  Hola\u0007\n\n  truco!   ${'x'.repeat(320)} `;
    const cleaned = sanitizeChatText(longInput);
    expect(cleaned.startsWith('Hola truco! ')).toBe(true);
    expect(cleaned.length).toBe(CHAT_MESSAGE_MAX_LENGTH);

    expect(sanitizeAudioMime(' audio/mp4; codecs="mp4a.40.2" ')).toBe('audio/mp4;codecs=mp4a.40.2');
    expect(sanitizeAudioMime('AUDIO/WEBM; codecs=opus')).toBe('audio/webm;codecs=opus');
    expect(sanitizeAudioMime('text/html')).toBeNull();
    expect(sanitizeAudioMime('audio/webm; evil=1')).toBeNull();

    const emptyWave = normalizeWaveform([], 20);
    expect(emptyWave).toHaveLength(20);
    expect(emptyWave.every((n) => n >= 8 && n <= 100)).toBe(true);

    const sampledWave = normalizeWaveform([0, 0.2, 0.5, 0.9, 1.5, 0.1], 20);
    expect(sampledWave).toHaveLength(20);
    expect(Math.max(...sampledWave)).toBe(100);
    expect(Math.min(...sampledWave)).toBeGreaterThanOrEqual(8);

    const binary = new Uint8Array(1024);
    for (let i = 0; i < binary.length; i += 1) {
      binary[i] = (i * 31) & 0xff;
    }
    const b64 = uint8ArrayToBase64(binary);
    expect(base64ToUint8Array(b64)).toEqual(binary);

    expect(isInitiatorPeer('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000b')).toBe(
      true,
    );
    expect(formatAudioDuration(14_600)).toBe('0:15');
    expect(formatAudioDuration(0)).toBe('0:00');
  });

  it('parseRoomChatMessageRow y parseCommsBroadcastEvent validan filas y eventos broadcast', () => {
    const textMsg = parseRoomChatMessageRow({
      id: 'MSG-1',
      room_id: 'ROOM-1',
      seat_id: 1,
      user_id: 'USER-B',
      sender_name: 'Valen\u0007',
      kind: 'text',
      body: '¿Tenés flor?',
      created_at: '2026-12-09T12:00:00.000Z',
    });
    expect(textMsg).toMatchObject({
      id: 'msg-1',
      roomId: 'room-1',
      seatId: 1,
      userId: 'user-b',
      senderName: 'Valen',
      kind: 'text',
      body: '¿Tenés flor?',
    });

    const audioMsg = parseRoomChatMessageRow({
      id: 'msg-2',
      room_id: 'room-1',
      seat_id: 0,
      user_id: 'user-a',
      sender_name: 'Sofi',
      kind: 'audio',
      audio_mime: 'audio/mp4; codecs="mp4a.40.2"',
      audio_duration_ms: 4200,
      audio_size_bytes: 12000,
      audio_waveform: [12, 48, 80],
      created_at: '2026-12-09T12:01:00.000Z',
    });
    expect(audioMsg).toMatchObject({
      kind: 'audio',
      audioMime: 'audio/mp4;codecs=mp4a.40.2',
      audioDurationMs: 4200,
      audioWaveform: [12, 48, 80],
    });

    // Rechaza audio corrupto / fuera de rango
    expect(
      parseRoomChatMessageRow({
        id: 'msg-bad',
        room_id: 'room-1',
        seat_id: 0,
        user_id: 'u',
        sender_name: 'Bad',
        kind: 'audio',
        audio_mime: 'video/mp4',
        audio_duration_ms: 4200,
        audio_size_bytes: 12000,
        created_at: '2026-12-09T12:01:00.000Z',
      }),
    ).toBeNull();

    const wrappedBroadcast = parseCommsBroadcastEvent({
      payload: {
        type: 'voice_request',
        callId: 'c1',
        fromUserId: 'USER-A',
        fromSeatId: 0,
        fromName: 'Seba',
        sentAt: '2026-12-09T12:00:00.000Z',
      },
    });
    expect(wrappedBroadcast).toEqual({
      type: 'voice_request',
      callId: 'c1',
      fromUserId: 'user-a',
      fromSeatId: 0,
      fromName: 'Seba',
      sentAt: '2026-12-09T12:00:00.000Z',
    });
  });

  it('OnlineVoiceRtcManager completa handshake 2 pares con buffering ICE, mute/deafen y hangup limpio', async () => {
    const signalsA: CommsBroadcastEvent[] = [];
    const signalsB: CommsBroadcastEvent[] = [];
    const pcsA = new Map<string, FakePeerConnection>();
    const pcsB = new Map<string, FakePeerConnection>();
    const streamA = createFakeStream();
    const streamB = createFakeStream();
    const remoteAttachedA: string[] = [];
    const remoteAttachedB: string[] = [];
    const deafStatesB: boolean[] = [];

    let snapA: VoiceRtcSnapshot | null = null;
    let snapB: VoiceRtcSnapshot | null = null;

    let mgrA!: OnlineVoiceRtcManager;
    let mgrB!: OnlineVoiceRtcManager;

    mgrA = new OnlineVoiceRtcManager({
      localUserId: '00000000-0000-0000-0000-000000000001',
      localSeatId: 0,
      localName: 'Ana',
      isSupported: () => true,
      getUserMedia: async () => streamA.stream,
      createPeerConnection: () => {
        const pc = new FakePeerConnection();
        pcsA.set(String(pcsA.size), pc);
        return pc;
      },
      attachRemoteStream: (uid) => {
        remoteAttachedA.push(uid);
        return true;
      },
      sendSignal: async (ev) => {
        signalsA.push(ev);
        await mgrB.handleSignal(ev);
      },
      onStateChange: (s) => {
        snapA = s;
      },
    });

    mgrB = new OnlineVoiceRtcManager({
      localUserId: '00000000-0000-0000-0000-000000000002',
      localSeatId: 1,
      localName: 'Beto',
      isSupported: () => true,
      getUserMedia: async () => streamB.stream,
      createPeerConnection: () => {
        const pc = new FakePeerConnection();
        pcsB.set(String(pcsB.size), pc);
        return pc;
      },
      attachRemoteStream: (uid) => {
        remoteAttachedB.push(uid);
        return true;
      },
      setRemoteMuted: (muted) => {
        deafStatesB.push(muted);
      },
      sendSignal: async (ev) => {
        signalsB.push(ev);
        await mgrA.handleSignal(ev);
      },
      onStateChange: (s) => {
        snapB = s;
      },
    });

    const requested = await mgrA.requestVoiceCall(['Beto']);
    expect(requested).toBe(true);
    expect(snapA!.phase).toBe('requesting_outgoing');
    expect(snapB!.phase).toBe('ringing_incoming');
    expect(snapB!.incomingRequest?.fromName).toBe('Ana');

    const accepted = await mgrB.acceptIncomingRequest();
    expect(accepted).toBe(true);

    // Esperar microtasks de offer/answer
    await new Promise((r) => setTimeout(r, 10));

    const pcA = pcsA.get('0')!;
    const pcB = pcsB.get('0')!;
    expect(pcA).toBeDefined();
    expect(pcB).toBeDefined();
    expect(pcA.addedTracks).toHaveLength(1);
    expect(pcB.addedTracks).toHaveLength(1);
    expect(pcA.remoteDescription?.type).toBe('answer');
    expect(pcB.remoteDescription?.type).toBe('offer');

    // Simular ICE candidate llegado antes o después
    pcA.simulateIceCandidate('cand-from-a');
    await new Promise((r) => setTimeout(r, 5));
    expect(pcB.addedIce).toHaveLength(1);

    // Simular conexión P2P establecida y audio entrante
    pcA.simulateConnected(streamB.stream);
    pcB.simulateConnected(streamA.stream);
    expect(snapA!.phase).toBe('active');
    expect(snapB!.phase).toBe('active');
    expect(remoteAttachedA).toEqual(['00000000-0000-0000-0000-000000000002']);
    expect(remoteAttachedB).toEqual(['00000000-0000-0000-0000-000000000001']);

    // Mute y deafen propagan estado correctamente
    expect(mgrA.toggleMute()).toBe(true);
    expect(streamA.tracks[0]!.enabled).toBe(false);
    expect(snapB!.participants[0]?.muted).toBe(true);

    expect(mgrB.toggleDeafen()).toBe(true);
    expect(deafStatesB).toEqual([true]);

    // Colgar limpia tracks, cierra PC y retorna ambos a idle en 1v1
    mgrA.leaveCall(true);
    expect(snapA!.phase).toBe('idle');
    expect(streamA.tracks[0]!.stopped).toBe(true);
    expect(pcA.closed).toBe(true);
    expect(snapB!.phase).toBe('idle');
    expect(streamB.tracks[0]!.stopped).toBe(true);

    mgrA.dispose();
    mgrB.dispose();
  });

  it('OnlineVoiceRtcManager soporta cancelación, rechazo y malla 3 jugadores (2v2/3v3)', async () => {
    const stream1 = createFakeStream();
    const stream2 = createFakeStream();
    const stream3 = createFakeStream();
    const getMedia2 = vi.fn(async () => stream2.stream);

    const hub: OnlineVoiceRtcManager[] = [];
    const dispatch = async (ev: CommsBroadcastEvent): Promise<void> => {
      for (const m of hub) {
        await m.handleSignal(ev);
      }
    };

    let s1!: VoiceRtcSnapshot;
    let s2!: VoiceRtcSnapshot;
    let s3!: VoiceRtcSnapshot;

    const m1 = new OnlineVoiceRtcManager({
      localUserId: '00000000-0000-0000-0000-000000000001',
      localSeatId: 0,
      localName: 'J1',
      isSupported: () => true,
      getUserMedia: async () => stream1.stream,
      createPeerConnection: () => new FakePeerConnection(),
      sendSignal: dispatch,
      onStateChange: (s) => {
        s1 = s;
      },
    });
    const m2 = new OnlineVoiceRtcManager({
      localUserId: '00000000-0000-0000-0000-000000000002',
      localSeatId: 1,
      localName: 'J2',
      isSupported: () => true,
      getUserMedia: getMedia2,
      createPeerConnection: () => new FakePeerConnection(),
      sendSignal: dispatch,
      onStateChange: (s) => {
        s2 = s;
      },
    });
    const m3 = new OnlineVoiceRtcManager({
      localUserId: '00000000-0000-0000-0000-000000000003',
      localSeatId: 2,
      localName: 'J3',
      isSupported: () => true,
      getUserMedia: async () => stream3.stream,
      createPeerConnection: () => new FakePeerConnection(),
      sendSignal: dispatch,
      onStateChange: (s) => {
        s3 = s;
      },
    });
    hub.push(m1, m2, m3);

    // 1. Rechazo sin tocar micrófono en quien rechaza
    await m1.requestVoiceCall(['J2']);
    m2.declineIncomingRequest();
    expect(getMedia2).not.toHaveBeenCalled();
    expect(s1.phase).toBe('idle');
    expect(s1.statusNotice).toContain('J2 rechazó');
    m3.cancelOutgoingRequest();

    // Limpiar si m3 quedó ringing del broadcast anterior
    if (s3.phase === 'ringing_incoming') {
      m3.declineIncomingRequest();
    }

    // 2. Cancelación antes de aceptar
    await m1.requestVoiceCall(['J2', 'J3']);
    expect(s2.phase).toBe('ringing_incoming');
    m1.cancelOutgoingRequest();
    expect(s1.phase).toBe('idle');
    await new Promise((r) => setTimeout(r, 10));
    expect(s2.phase).toBe('idle');
    expect(s3.phase).toBe('idle');

    // 3. Malla 3 jugadores: J1 invita, J2 y J3 aceptan -> todos quedan emparejados
    await m1.requestVoiceCall(['J2', 'J3']);
    await m2.acceptIncomingRequest();
    await m3.acceptIncomingRequest();
    await new Promise((r) => setTimeout(r, 15));

    expect(s1.participants.map((p) => p.userId).sort()).toEqual([
      '00000000-0000-0000-0000-000000000002',
      '00000000-0000-0000-0000-000000000003',
    ]);
    expect(s2.participants.map((p) => p.userId).sort()).toEqual([
      '00000000-0000-0000-0000-000000000001',
      '00000000-0000-0000-0000-000000000003',
    ]);
    expect(s3.participants.map((p) => p.userId).sort()).toEqual([
      '00000000-0000-0000-0000-000000000001',
      '00000000-0000-0000-0000-000000000002',
    ]);

    m1.dispose();
    m2.dispose();
    m3.dispose();
  });

  it('OnlineCommsController carga historial, deduplica Realtime, controla no-leídos y escapa XSS en renderOnlineCommsHtml', async () => {
    const handlers: {
      pg: ((payload: { eventType?: string; new?: Record<string, unknown> }) => void) | null;
    } = { pg: null };
    const rpcCalls: Array<{ fn: string; args?: Record<string, unknown> }> = [];
    const sentBroadcasts: unknown[] = [];

    const historyRow = {
      id: 'm-hist-1',
      room_id: 'room-xyz',
      seat_id: 1,
      user_id: 'user-opp',
      sender_name: 'Rival',
      kind: 'text',
      body: 'Buenas noches',
      created_at: '2026-12-09T12:00:00.000Z',
    };

    const fakeChannel = {
      on(type: string, _filter: unknown, cb: (p: unknown) => void) {
        if (type === 'postgres_changes') {
          handlers.pg = cb as typeof handlers.pg;
        }
        return this;
      },
      subscribe() {
        return this;
      },
      send(args: unknown) {
        sentBroadcasts.push(args);
        return Promise.resolve('ok');
      },
      unsubscribe: () => Promise.resolve('ok'),
    };

    const fakeClient = {
      auth: {} as never,
      channel: () => fakeChannel as never,
      removeChannel: () => Promise.resolve('ok'),
      from: () => ({
        select: () => ({
          eq: () => ({
            order: () => ({
              limit: async () => ({ data: [historyRow], error: null }),
              then: undefined,
            }),
            maybeSingle: async () => ({ data: { audio_base64: 'AAAA' }, error: null }),
          }),
        }),
      }),
      rpc: async (fn: string, args?: Record<string, unknown>) => {
        rpcCalls.push({ fn, args });
        if (args?.p_kind === 'text') {
          // Devuelve en arreglo estilo PostgREST para probar unwrap defensivo
          return {
            data: [
              {
                id: 'm-self-1',
                room_id: 'room-xyz',
                seat_id: 0,
                user_id: 'user-me',
                sender_name: 'Valen',
                kind: 'text',
                body: args.p_body,
                created_at: '2026-12-09T12:02:00.000Z',
              },
            ],
            error: null,
          };
        }
        return {
          data: {
            id: 'm-self-audio',
            room_id: 'room-xyz',
            seat_id: 0,
            user_id: 'user-me',
            sender_name: 'Valen',
            kind: 'audio',
            audio_mime: args?.p_audio_mime,
            audio_duration_ms: args?.p_audio_duration_ms,
            audio_size_bytes: args?.p_audio_size_bytes,
            audio_waveform: args?.p_audio_waveform,
            created_at: '2026-12-09T12:03:00.000Z',
          },
          error: null,
        };
      },
    };

    const rootContainer = { innerHTML: '', querySelector: () => null } as unknown as HTMLElement;
    const summaries: Array<{ unreadCount: number; chatOpen: boolean }> = [];

    const controller = new OnlineCommsController({
      getRoot: () => rootContainer,
      onSummaryChange: (s) => summaries.push({ unreadCount: s.unreadCount, chatOpen: s.chatOpen }),
      isRecordingSupported: () => true,
      isVoiceSupported: () => true,
    });

    controller.attachRoom({
      client: fakeClient as never,
      roomId: 'ROOM-XYZ',
      roomCode: 'AB23',
      userId: 'USER-ME',
      seatId: 0,
      displayName: 'Valen',
      seats: [
        { seatId: 0, teamId: 0, displayName: 'Valen', connected: true, isHost: true },
        { seatId: 1, teamId: 1, displayName: 'Rival', connected: true, isHost: false },
      ],
      screen: 'table',
    });

    await new Promise((r) => setTimeout(r, 10));
    expect(controller.getSummary().unreadCount).toBe(0);

    // Llega mensaje nuevo vía Realtime con chat cerrado -> sube unreadCount a 1
    handlers.pg?.({
      eventType: 'INSERT',
      new: {
        id: 'm-live-1',
        room_id: 'room-xyz',
        seat_id: 1,
        user_id: 'user-opp',
        sender_name: '<script>Rival</script>',
        kind: 'text',
        body: 'Envido!<img src=x onerror=alert(1)>',
        created_at: '2026-12-09T12:01:00.000Z',
      },
    });
    expect(controller.getSummary().unreadCount).toBe(1);

    // Duplicado Realtime no suma doble
    handlers.pg?.({
      eventType: 'INSERT',
      new: {
        id: 'm-live-1',
        room_id: 'room-xyz',
        seat_id: 1,
        user_id: 'user-opp',
        sender_name: '<script>Rival</script>',
        kind: 'text',
        body: 'Envido!<img src=x onerror=alert(1)>',
        created_at: '2026-12-09T12:01:00.000Z',
      },
    });
    expect(controller.getSummary().unreadCount).toBe(1);

    // Abrir chat limpia no-leídos y renderiza markup seguro
    controller.toggleChat(true);
    expect(controller.getSummary().unreadCount).toBe(0);
    expect(rootContainer.innerHTML).toContain('data-testid="online-chat-popup"');
    expect(rootContainer.innerHTML).not.toContain('<script>');
    expect(rootContainer.innerHTML).toContain('&lt;script&gt;Rival&lt;/script&gt;');

    // Enviar texto y audio nota por RPC
    const okText = await controller.sendTextMessage('  ¡Quiero!  ');
    expect(okText).toBe(true);
    expect(rpcCalls[0]).toEqual({
      fn: 'truco_send_room_chat',
      args: { p_room_id: 'room-xyz', p_kind: 'text', p_body: '¡Quiero!' },
    });

    const okAudio = await controller.sendAudioNote({
      blob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/webm' }),
      base64: 'AQIDBA==',
      mimeType: 'audio/webm',
      durationMs: 2400,
      sizeBytes: 4,
      waveform: [15, 50, 90, 40],
    });
    expect(okAudio).toBe(true);
    expect(rpcCalls[1]?.fn).toBe('truco_send_room_chat');
    expect(rpcCalls[1]?.args?.p_kind).toBe('audio');

    // Escape cierra popup cuando está abierto
    expect(controller.handleEscapeKey()).toBe(true);
    expect(controller.isChatOpen()).toBe(false);

    controller.dispose();
  });

  it('renderOnlineCommsHtml incluye burbujas de audio con barras, banner entrante y controles en vivo', () => {
    const sampleState: OnlineCommsUiState = {
      visible: true,
      screen: 'table',
      roomCode: 'KMYJ',
      viewerSeatId: 0,
      viewerUserId: 'u0',
      humanCount: 4,
      chatOpen: true,
      unreadCount: 0,
      messages: [
        {
          id: 'aud-1',
          roomId: 'r1',
          seatId: 2,
          userId: 'u2',
          senderName: 'Compa',
          kind: 'audio',
          body: null,
          audioMime: 'audio/webm',
          audioDurationMs: 5000,
          audioSizeBytes: 8000,
          audioWaveform: [20, 40, 80, 60, 30],
          createdAt: '2026-12-09T12:00:00.000Z',
        },
      ],
      sendingText: false,
      sendingAudio: false,
      recording: { active: false, elapsedMs: 0, bars: [] },
      audioPlayback: {
        messageId: null,
        loadingId: null,
        playing: false,
        currentMs: 0,
        durationMs: 0,
        errorId: null,
      },
      remoteActivities: [{ seatId: 1, name: 'Rival', activity: 'typing' }],
      previewToast: null,
      errorBanner: null,
      voice: {
        phase: 'ringing_incoming',
        callId: 'c1',
        incomingRequest: {
          callId: 'c1',
          fromUserId: 'u1',
          fromSeatId: 1,
          fromName: 'Rival',
          receivedAtMs: Date.now(),
        },
        outgoingRequest: null,
        participants: [],
        localMuted: false,
        remoteDeafened: false,
        localSpeaking: false,
        connectedAtMs: null,
        statusNotice: null,
        autoplayBlocked: false,
      },
      recordingSupported: true,
      voiceSupported: true,
    };

    const html = renderOnlineCommsHtml(sampleState);
    expect(html).toContain('data-testid="chat-audio-play-aud-1"');
    expect(html).toContain('comms-audio-bars');
    expect(html).toContain('data-testid="voice-incoming-banner"');
    expect(html).toContain('data-testid="voice-accept-btn"');
    expect(html).toContain('data-testid="voice-decline-btn"');
    expect(html).toContain('Rival está escribiendo…');
  });

  it('sincroniza data-voice-float en la app-shell y permite minimizar/restaurar la barra de voz en mesa', () => {
    const shellAttrs = new Map<string, string>();
    const fakeShell = {
      setAttribute(name: string, value: string) {
        shellAttrs.set(name, value);
      },
      removeAttribute(name: string) {
        shellAttrs.delete(name);
      },
    } as unknown as HTMLElement;
    const fakeContainer = {
      innerHTML: '',
      parentElement: fakeShell,
      querySelector: () => null,
    } as unknown as HTMLElement;

    const baseState: OnlineCommsUiState = {
      visible: true,
      screen: 'table',
      roomCode: 'P5B7',
      viewerSeatId: 0,
      viewerUserId: 'u0',
      humanCount: 2,
      chatOpen: false,
      unreadCount: 0,
      messages: [],
      sendingText: false,
      sendingAudio: false,
      recording: { active: false, elapsedMs: 0, bars: [] },
      audioPlayback: {
        messageId: null,
        loadingId: null,
        playing: false,
        currentMs: 0,
        durationMs: 0,
        errorId: null,
      },
      remoteActivities: [],
      previewToast: null,
      errorBanner: null,
      voice: {
        phase: 'active',
        callId: 'call-1',
        incomingRequest: null,
        outgoingRequest: null,
        participants: [],
        localMuted: false,
        remoteDeafened: false,
        localSpeaking: false,
        connectedAtMs: Date.now(),
        statusNotice: null,
        autoplayBlocked: false,
      },
      voiceBarMinimized: false,
      recordingSupported: true,
      voiceSupported: true,
    };

    const noopCallbacks = {
      onToggleChat: () => undefined,
      onSendText: () => undefined,
      onTypingActivity: () => undefined,
      onStartRecording: () => undefined,
      onStopAndSendRecording: () => undefined,
      onCancelRecording: () => undefined,
      onTogglePlayAudio: () => undefined,
      onSeekAudio: () => undefined,
      onRequestVoiceCall: () => undefined,
      onCancelVoiceRequest: () => undefined,
      onAcceptVoiceRequest: () => undefined,
      onDeclineVoiceRequest: () => undefined,
      onLeaveVoiceCall: () => undefined,
      onToggleVoiceMute: () => undefined,
      onToggleVoiceDeafen: () => undefined,
      onResumeVoiceAudio: () => undefined,
      onToggleVoiceMinimize: () => undefined,
      onDismissPreviewToast: () => undefined,
      onDismissError: () => undefined,
    };

    // Llamada activa en mesa con chat cerrado -> 'bar' y botón de minimizar en barra flotante
    expect(getTableVoiceFloatMode(baseState)).toBe('bar');
    mountOrPatchOnlineCommsView(fakeContainer, baseState, noopCallbacks);
    expect(shellAttrs.get('data-voice-float')).toBe('bar');
    const activeHtml = renderOnlineCommsHtml(baseState);
    expect(activeHtml).toContain('data-comms-screen="table"');
    expect(activeHtml).toContain('data-testid="voice-floating-pill"');
    expect(activeHtml).toContain('data-testid="voice-minimize-btn"');

    // Al minimizar barra flotante -> se libera la mesa y aparece botón restaurar dentro del popup
    const minimizedClosed: OnlineCommsUiState = { ...baseState, voiceBarMinimized: true };
    expect(getTableVoiceFloatMode(minimizedClosed)).toBe('none');
    mountOrPatchOnlineCommsView(fakeContainer, minimizedClosed, noopCallbacks);
    expect(shellAttrs.has('data-voice-float')).toBe(false);
    expect(renderOnlineCommsHtml(minimizedClosed)).not.toContain('data-testid="voice-floating-pill"');
    expect(renderOnlineCommsHtml({ ...minimizedClosed, chatOpen: true })).toContain(
      'data-testid="voice-restore-btn"',
    );

    // Invitación entrante en mesa -> 'incoming'
    const incomingState: OnlineCommsUiState = {
      ...baseState,
      voice: {
        ...baseState.voice,
        phase: 'ringing_incoming',
        incomingRequest: {
          callId: 'call-2',
          fromUserId: 'u1',
          fromSeatId: 1,
          fromName: 'Rival',
          receivedAtMs: Date.now(),
        },
      },
    };
    expect(getTableVoiceFloatMode(incomingState)).toBe('incoming');
    mountOrPatchOnlineCommsView(fakeContainer, incomingState, noopCallbacks);
    expect(shellAttrs.get('data-voice-float')).toBe('incoming');

    // Con chat abierto o fuera de la pantalla 'table' o invisible -> 'none'
    expect(getTableVoiceFloatMode({ ...incomingState, chatOpen: true })).toBe('none');
    expect(getTableVoiceFloatMode({ ...incomingState, screen: 'online' })).toBe('none');
    mountOrPatchOnlineCommsView(fakeContainer, { ...incomingState, visible: false }, noopCallbacks);
    expect(shellAttrs.has('data-voice-float')).toBe(false);
  });
});
