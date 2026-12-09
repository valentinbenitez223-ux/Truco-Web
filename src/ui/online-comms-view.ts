import type { SeatId } from '../engine/index.js';
import {
  CHAT_MESSAGE_MAX_LENGTH,
  formatAudioDuration,
  formatChatTime,
  normalizeWaveform,
  QUICK_CHAT_PHRASES,
  type RoomChatMessage,
  VOICE_NOTE_MAX_DURATION_MS,
} from '../transport/comms-protocol.js';
import { escapeHtml } from './html-escape.js';
import type { VoiceRtcSnapshot } from './online-voice-rtc.js';

export interface OnlineCommsRecordingUi {
  readonly active: boolean;
  readonly elapsedMs: number;
  readonly bars: readonly number[];
}

export interface OnlineCommsAudioPlaybackUi {
  readonly messageId: string | null;
  readonly loadingId: string | null;
  readonly playing: boolean;
  readonly currentMs: number;
  readonly durationMs: number;
  readonly errorId: string | null;
}

export interface OnlineCommsRemoteActivityUi {
  readonly seatId: SeatId;
  readonly name: string;
  readonly activity: 'typing' | 'recording';
}

export interface OnlineCommsPreviewToast {
  readonly id: string;
  readonly senderName: string;
  readonly summary: string;
}

export interface OnlineCommsUiState {
  readonly visible: boolean;
  readonly screen: string;
  readonly roomCode: string;
  readonly viewerSeatId: SeatId;
  readonly viewerUserId: string;
  readonly humanCount: number;
  readonly chatOpen: boolean;
  readonly unreadCount: number;
  readonly messages: readonly RoomChatMessage[];
  readonly sendingText: boolean;
  readonly sendingAudio: boolean;
  readonly recording: OnlineCommsRecordingUi;
  readonly audioPlayback: OnlineCommsAudioPlaybackUi;
  readonly remoteActivities: readonly OnlineCommsRemoteActivityUi[];
  readonly previewToast: OnlineCommsPreviewToast | null;
  readonly errorBanner: string | null;
  readonly voice: VoiceRtcSnapshot;
  readonly voiceBarMinimized?: boolean;
  readonly recordingSupported: boolean;
  readonly voiceSupported: boolean;
}

export interface OnlineCommsCallbacks {
  readonly onToggleChat: (open: boolean) => void;
  readonly onSendText: (text: string) => void;
  readonly onTypingActivity: () => void;
  readonly onStartRecording: () => void;
  readonly onStopAndSendRecording: () => void;
  readonly onCancelRecording: () => void;
  readonly onTogglePlayAudio: (messageId: string) => void;
  readonly onSeekAudio: (messageId: string, ratio: number) => void;
  readonly onRequestVoiceCall: () => void;
  readonly onCancelVoiceRequest: () => void;
  readonly onAcceptVoiceRequest: () => void;
  readonly onDeclineVoiceRequest: () => void;
  readonly onLeaveVoiceCall: () => void;
  readonly onToggleVoiceMute: () => void;
  readonly onToggleVoiceDeafen: () => void;
  readonly onResumeVoiceAudio: () => void;
  readonly onToggleVoiceMinimize?: (minimized?: boolean) => void;
  readonly onDismissPreviewToast: () => void;
  readonly onDismissError: () => void;
}

interface CommsMountContext {
  callbacks: OnlineCommsCallbacks;
  state: OnlineCommsUiState;
  lastComposerMode: 'idle' | 'recording' | 'sending';
  lastMessageCount: number;
  wasChatOpen: boolean;
}

const MOUNTED_COMMS_CONTEXTS = new WeakMap<Element, CommsMountContext>();

export function renderChatBubbleIconSvg(size = 19): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"></path></svg>`;
}

function renderMicIconSvg(size = 18): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z"></path><path d="M19 10v2a7 7 0 0 1-14 0v-2"></path><line x1="12" y1="19" x2="12" y2="22"></line></svg>`;
}

function renderMicOffIconSvg(size = 16): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="2" y1="2" x2="22" y2="22"></line><path d="M18.89 13.23A7.12 7.12 0 0 0 19 12v-2"></path><path d="M5 10v2a7 7 0 0 0 12 5"></path><path d="M15 9.34V5a3 3 0 0 0-5.68-1.33"></path><path d="M9 9v3a3 3 0 0 0 5.12 2.12"></path><line x1="12" y1="19" x2="12" y2="22"></line></svg>`;
}

function renderPhoneIconSvg(size = 17): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"></path></svg>`;
}

function renderPhoneOffIconSvg(size = 16): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91"></path><line x1="22" y1="2" x2="2" y2="22"></line></svg>`;
}

function renderHeadphonesIconSvg(deafened: boolean, size = 16): string {
  if (deafened) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 18v-6a9 9 0 0 1 15.65-6.08"></path><path d="M21 18v-3"></path><line x1="2" y1="2" x2="22" y2="22"></line></svg>`;
  }
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 18v-6a9 9 0 0 1 18 0v6"></path><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"></path></svg>`;
}

function renderPlayPauseIconSvg(playing: boolean, size = 15): string {
  if (playing) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"></rect><rect x="14" y="4" width="4" height="16" rx="1"></rect></svg>`;
  }
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6,4 20,12 6,20"></polygon></svg>`;
}

function renderSendIconSvg(size = 18): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="22" y1="2" x2="11" y2="13"></line><polygon points="22 2 15 22 11 13 2 9 22 2"></polygon></svg>`;
}

function renderChevronUpIconSvg(size = 14): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="18 15 12 9 6 15"></polyline></svg>`;
}

export function getTableVoiceFloatMode(state: OnlineCommsUiState): 'none' | 'bar' | 'incoming' {
  if (!state.visible || state.chatOpen || state.screen !== 'table') {
    return 'none';
  }
  if (state.voice.phase === 'ringing_incoming' && state.voice.incomingRequest !== null) {
    return 'incoming';
  }
  if (state.voiceBarMinimized) {
    return 'none';
  }
  if (
    state.voice.phase === 'active' ||
    state.voice.phase === 'connecting' ||
    state.voice.phase === 'requesting_outgoing' ||
    Boolean(state.voice.statusNotice)
  ) {
    return 'bar';
  }
  return 'none';
}

function syncAppShellVoiceFloatAttr(container: HTMLElement, state: OnlineCommsUiState): void {
  const shell = (container as { parentElement?: HTMLElement | null }).parentElement ?? null;
  if (!shell || typeof shell.setAttribute !== 'function' || typeof shell.removeAttribute !== 'function') {
    return;
  }
  const mode = getTableVoiceFloatMode(state);
  if (mode === 'none') {
    shell.removeAttribute('data-voice-float');
  } else {
    shell.setAttribute('data-voice-float', mode);
  }
}

function formatCallElapsed(connectedAtMs: number | null): string {
  if (!connectedAtMs) {
    return '0:00';
  }
  const sec = Math.max(0, Math.floor((Date.now() - connectedAtMs) / 1000));
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}:${rem < 10 ? `0${rem}` : String(rem)}`;
}

function buildVoiceHeaderButtonHtml(state: OnlineCommsUiState): string {
  const { voice, humanCount, voiceSupported } = state;
  if (voice.phase === 'active' || voice.phase === 'connecting') {
    const label =
      voice.phase === 'active' ? `En voz · ${formatCallElapsed(voice.connectedAtMs)}` : 'Conectando voz…';
    return `
      <span class="comms-voice-header-badge is-${voice.phase}">
        <span class="comms-voice-live-dot" aria-hidden="true"></span>
        ${escapeHtml(label)}
      </span>
    `;
  }
  if (voice.phase === 'requesting_outgoing') {
    return `
      <button
        type="button"
        class="btn btn-secondary comms-voice-header-btn is-ringing"
        data-testid="online-voice-cancel-header-btn"
        data-comms-action="voice-cancel"
      >
        ${renderPhoneOffIconSvg(14)}
        <span>Cancelar voz</span>
      </button>
    `;
  }
  if (voice.phase === 'ringing_incoming') {
    return `<span class="comms-voice-header-badge is-ringing">Invitación entrante</span>`;
  }
  const disabled = !voiceSupported || humanCount < 2;
  const title = !voiceSupported
    ? 'Tu navegador no soporta chat de voz WebRTC'
    : humanCount < 2
      ? 'Esperá a que se conecte un contrincante humano'
      : 'Enviar solicitud de chat de voz en tiempo real';
  return `
    <button
      type="button"
      class="btn btn-secondary comms-voice-header-btn"
      data-testid="online-voice-call-btn"
      data-comms-action="voice-request"
      title="${escapeHtml(title)}"
      ${disabled ? 'disabled' : ''}
    >
      ${renderPhoneIconSvg(15)}
      <span>Voz en vivo</span>
    </button>
  `;
}

function buildVoiceIncomingBannerHtml(
  voice: VoiceRtcSnapshot,
  insidePopup: boolean,
): string {
  if (voice.phase !== 'ringing_incoming' || !voice.incomingRequest) {
    return '';
  }
  const fromName = escapeHtml(voice.incomingRequest.fromName);
  return `
    <div
      class="comms-voice-incoming-card ${insidePopup ? 'is-inline' : 'is-floating'} art-deco-double"
      data-testid="voice-incoming-banner"
      role="alertdialog"
      aria-label="Solicitud de chat de voz de ${fromName}"
    >
      <div class="comms-voice-incoming-head">
        <span class="comms-voice-ring-icon" aria-hidden="true">${renderPhoneIconSvg(16)}</span>
        <div class="comms-voice-incoming-copy">
          <strong>${fromName}</strong>
          <span>Solicita conversación de voz en tiempo real</span>
        </div>
      </div>
      <div class="comms-voice-incoming-actions">
        <button
          type="button"
          class="btn btn-cta comms-voice-accept-btn"
          data-testid="voice-accept-btn"
          data-comms-action="voice-accept"
        >Aceptar voz</button>
        <button
          type="button"
          class="btn btn-secondary comms-voice-decline-btn"
          data-testid="voice-decline-btn"
          data-comms-action="voice-decline"
        >Rechazar</button>
      </div>
    </div>
  `;
}

function buildVoiceActiveControlsHtml(
  voice: VoiceRtcSnapshot,
  insidePopup: boolean,
  voiceBarMinimized = false,
): string {
  if (voice.phase === 'idle' || voice.phase === 'ringing_incoming') {
    if (voice.statusNotice) {
      return `
        <div class="comms-voice-notice ${insidePopup ? 'is-inline' : 'is-floating'}" data-testid="voice-status-notice" role="status">
          <span>${escapeHtml(voice.statusNotice)}</span>
        </div>
      `;
    }
    return '';
  }

  const restoreBtnHtml =
    insidePopup && voiceBarMinimized
      ? `<button
          type="button"
          class="btn btn-secondary comms-voice-ctrl-btn is-restore"
          data-testid="voice-restore-btn"
          data-comms-action="voice-restore"
          aria-label="Mostrar barra de voz en la mesa"
          title="Mostrar barra de voz en la mesa"
        >Mostrar en mesa</button>`
      : '';

  const minimizeBtnHtml = !insidePopup
    ? `<button
        type="button"
        class="btn btn-secondary comms-voice-ctrl-btn is-minimize"
        data-testid="voice-minimize-btn"
        data-comms-action="voice-minimize"
        aria-label="Ocultar barra de voz de la mesa"
        title="Ocultar barra de voz (seguís en llamada)"
      >${renderChevronUpIconSvg(14)}</button>`
    : '';

  if (voice.phase === 'requesting_outgoing') {
    const targetSummary = voice.outgoingRequest?.targetNames.length
      ? voice.outgoingRequest.targetNames.join(', ')
      : 'contrincantes';
    return `
      <div
        class="${insidePopup ? 'comms-voice-strip' : 'comms-voice-floating-pill'} is-outgoing"
        data-testid="${insidePopup ? 'voice-popup-strip' : 'voice-floating-pill'}"
        role="status"
      >
        <div class="comms-voice-pill-meta">
          <span class="comms-voice-live-dot is-ringing" aria-hidden="true"></span>
          <span>Esperando voz de <strong>${escapeHtml(targetSummary)}</strong>…</span>
        </div>
        <div class="comms-voice-controls-row">
          ${restoreBtnHtml}
          <button
            type="button"
            class="btn btn-secondary comms-voice-ctrl-btn is-hangup"
            data-testid="voice-cancel-btn"
            data-comms-action="voice-cancel"
            aria-label="Cancelar solicitud de voz"
          >${renderPhoneOffIconSvg(15)}<span>Cancelar</span></button>
          ${minimizeBtnHtml}
        </div>
      </div>
    `;
  }

  const participantsHtml =
    insidePopup && voice.participants.length > 0
      ? `<div class="comms-voice-peers">${voice.participants
          .map((p) => {
            const stateCls =
              p.connectionState === 'connected'
                ? 'is-connected'
                : p.connectionState === 'failed'
                  ? 'is-failed'
                  : 'is-connecting';
            const muteLabel = p.muted ? ' (silenciado)' : '';
            return `<span class="comms-voice-peer-chip ${stateCls}">${escapeHtml(p.displayName)}${escapeHtml(muteLabel)}</span>`;
          })
          .join('')}</div>`
      : '';

  const autoplayBtn = voice.autoplayBlocked
    ? `<button type="button" class="btn btn-cta comms-voice-resume-btn" data-testid="voice-resume-audio-btn" data-comms-action="voice-resume">Activar audio</button>`
    : '';

  return `
    <div
      class="${insidePopup ? 'comms-voice-strip' : 'comms-voice-floating-pill'} is-${voice.phase}"
      data-testid="${insidePopup ? 'voice-popup-strip' : 'voice-floating-pill'}"
      role="region"
      aria-label="Controles de chat de voz"
    >
      <div class="comms-voice-pill-meta">
        <span class="comms-voice-live-dot ${voice.localSpeaking ? 'is-speaking' : ''}" aria-hidden="true"></span>
        <span>${voice.phase === 'active' ? `Voz en vivo · ${formatCallElapsed(voice.connectedAtMs)}` : 'Conectando voz…'}</span>
      </div>
      ${participantsHtml}
      ${autoplayBtn}
      <div class="comms-voice-controls-row">
        ${restoreBtnHtml}
        <button
          type="button"
          class="btn btn-secondary comms-voice-ctrl-btn ${voice.localMuted ? 'is-muted' : ''}"
          data-testid="voice-mute-btn"
          data-comms-action="voice-mute"
          aria-pressed="${voice.localMuted ? 'true' : 'false'}"
          aria-label="${voice.localMuted ? 'Activar micrófono' : 'Silenciar micrófono'}"
          title="${voice.localMuted ? 'Activar micrófono' : 'Silenciar micrófono'}"
        >${voice.localMuted ? renderMicOffIconSvg(15) : renderMicIconSvg(15)}<span>${voice.localMuted ? 'Activar' : 'Silenciar'}</span></button>
        <button
          type="button"
          class="btn btn-secondary comms-voice-ctrl-btn ${voice.remoteDeafened ? 'is-deafened' : ''}"
          data-testid="voice-deafen-btn"
          data-comms-action="voice-deafen"
          aria-pressed="${voice.remoteDeafened ? 'true' : 'false'}"
          aria-label="${voice.remoteDeafened ? 'Escuchar mesa' : 'Ensordecer audio entrante'}"
          title="${voice.remoteDeafened ? 'Escuchar mesa' : 'Silenciar audio entrante'}"
        >${renderHeadphonesIconSvg(voice.remoteDeafened, 15)}</button>
        <button
          type="button"
          class="btn btn-danger comms-voice-ctrl-btn is-hangup"
          data-testid="voice-leave-btn"
          data-comms-action="voice-leave"
          aria-label="Colgar chat de voz"
          title="Salir del chat de voz"
        >${renderPhoneOffIconSvg(15)}</button>
        ${minimizeBtnHtml}
      </div>
      ${insidePopup && voice.statusNotice ? `<div class="comms-voice-subnotice">${escapeHtml(voice.statusNotice)}</div>` : ''}
    </div>
  `;
}

function buildFloatingVoiceHtml(state: OnlineCommsUiState): string {
  if (!state.visible || state.chatOpen) {
    return '';
  }
  const incoming = buildVoiceIncomingBannerHtml(state.voice, false);
  if (incoming) {
    return incoming;
  }
  if (state.voiceBarMinimized) {
    return '';
  }
  return buildVoiceActiveControlsHtml(state.voice, false, false);
}

function buildPreviewToastHtml(state: OnlineCommsUiState): string {
  if (!state.visible || state.chatOpen || !state.previewToast) {
    return '';
  }
  if (state.voice.phase === 'ringing_incoming') {
    return '';
  }
  return `
    <div class="comms-preview-toast art-deco-double" data-testid="online-chat-toast" role="status">
      <button type="button" class="comms-preview-toast-body" data-comms-action="open-chat">
        <span class="comms-preview-sender">${escapeHtml(state.previewToast.senderName)}</span>
        <span class="comms-preview-text">${escapeHtml(state.previewToast.summary)}</span>
      </button>
      <button
        type="button"
        class="comms-preview-dismiss"
        data-comms-action="dismiss-toast"
        aria-label="Cerrar notificación de chat"
      >✕</button>
    </div>
  `;
}

function buildFloatingFabHtml(state: OnlineCommsUiState): string {
  if (!state.visible || state.chatOpen || state.screen === 'table') {
    return '';
  }
  const voiceDot =
    state.voice.phase === 'active' || state.voice.phase === 'connecting'
      ? '<span class="comms-fab-voice-dot is-active" aria-hidden="true"></span>'
      : state.voice.phase === 'ringing_incoming'
        ? '<span class="comms-fab-voice-dot is-ringing" aria-hidden="true"></span>'
        : '';
  const unreadBadge =
    state.unreadCount > 0
      ? `<span class="comms-unread-badge" data-testid="online-chat-fab-badge">${state.unreadCount > 99 ? '99+' : state.unreadCount}</span>`
      : '';
  return `
    <button
      type="button"
      class="comms-fab-btn art-deco-double"
      data-testid="online-chat-fab"
      data-comms-action="open-chat"
      aria-label="Abrir chat en vivo de la mesa${state.unreadCount > 0 ? `, ${state.unreadCount} mensajes sin leer` : ''}"
    >
      ${renderChatBubbleIconSvg(19)}
      <span>Chat</span>
      ${voiceDot}
      ${unreadBadge}
    </button>
  `;
}

function renderMessageItemHtml(msg: RoomChatMessage, state: OnlineCommsUiState): string {
  if (msg.kind === 'system') {
    return `
      <div class="comms-msg is-system" data-msg-id="${escapeHtml(msg.id)}">
        <span class="comms-msg-system-pill">${escapeHtml(msg.body ?? '')}</span>
      </div>
    `;
  }

  const isSelf = msg.userId === state.viewerUserId || msg.seatId === state.viewerSeatId;
  const sameTeam = (msg.seatId % 2) === (state.viewerSeatId % 2);
  const roleLabel = isSelf ? 'Vos' : sameTeam ? 'Compañero' : 'Contrincante';
  const timeText = formatChatTime(msg.createdAt);

  if (msg.kind === 'audio') {
    const isCurrent = state.audioPlayback.messageId === msg.id;
    const isLoading = state.audioPlayback.loadingId === msg.id;
    const isPlaying = isCurrent && state.audioPlayback.playing;
    const hasError = state.audioPlayback.errorId === msg.id;
    const totalMs =
      isCurrent && state.audioPlayback.durationMs > 0
        ? state.audioPlayback.durationMs
        : msg.audioDurationMs ?? 1000;
    const progress =
      isCurrent && totalMs > 0
        ? Math.max(0, Math.min(1, state.audioPlayback.currentMs / totalMs))
        : 0;
    const displayMs = isPlaying ? state.audioPlayback.currentMs : msg.audioDurationMs ?? totalMs;
    const bars = msg.audioWaveform?.length ? msg.audioWaveform : normalizeWaveform([], 20);
    const activeBars = Math.round(progress * bars.length);

    const barsHtml = bars
      .map((h, idx) => {
        const playedCls = idx < activeBars ? 'is-played' : '';
        return `<span class="comms-wave-bar ${playedCls}" style="height:${Math.max(14, Math.min(100, h))}%"></span>`;
      })
      .join('');

    return `
      <div class="comms-msg ${isSelf ? 'is-self' : 'is-other'} ${sameTeam ? 'is-us-team' : 'is-rival-team'}" data-msg-id="${escapeHtml(msg.id)}">
        <div class="comms-msg-head">
          <span class="comms-msg-sender">${escapeHtml(msg.senderName)}</span>
          <span class="comms-msg-role">${roleLabel}</span>
          ${timeText ? `<span class="comms-msg-time">${escapeHtml(timeText)}</span>` : ''}
        </div>
        <div class="comms-audio-card ${isPlaying ? 'is-playing' : ''}" data-testid="chat-audio-bubble-${escapeHtml(msg.id)}">
          <button
            type="button"
            class="comms-audio-play-btn"
            data-testid="chat-audio-play-${escapeHtml(msg.id)}"
            data-comms-action="toggle-audio"
            data-message-id="${escapeHtml(msg.id)}"
            aria-label="${isPlaying ? 'Pausar nota de audio' : 'Reproducir nota de audio'}"
          >${isLoading ? '<span class="comms-mini-spinner" aria-hidden="true"></span>' : renderPlayPauseIconSvg(isPlaying, 15)}</button>
          <div class="comms-audio-wave-track" data-comms-action="seek-audio" data-message-id="${escapeHtml(msg.id)}" role="slider" aria-label="Progreso del audio" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(progress * 100)}">
            <div class="comms-audio-bars">${barsHtml}</div>
          </div>
          <span class="comms-audio-dur">${hasError ? 'Error' : escapeHtml(formatAudioDuration(displayMs))}</span>
        </div>
      </div>
    `;
  }

  return `
    <div class="comms-msg ${isSelf ? 'is-self' : 'is-other'} ${sameTeam ? 'is-us-team' : 'is-rival-team'}" data-msg-id="${escapeHtml(msg.id)}">
      <div class="comms-msg-head">
        <span class="comms-msg-sender">${escapeHtml(msg.senderName)}</span>
        <span class="comms-msg-role">${roleLabel}</span>
        ${timeText ? `<span class="comms-msg-time">${escapeHtml(timeText)}</span>` : ''}
      </div>
      <div class="comms-msg-bubble">${escapeHtml(msg.body ?? '')}</div>
    </div>
  `;
}

function buildMessagesListHtml(state: OnlineCommsUiState): string {
  if (state.messages.length === 0) {
    return `
      <div class="comms-empty-state" data-testid="online-chat-empty">
        <p>Sin mensajes todavía.</p>
        <span>Escribí a tus contrincantes, mandá una nota de audio o pedí chat de voz en vivo.</span>
      </div>
    `;
  }
  return state.messages.map((m) => renderMessageItemHtml(m, state)).join('');
}

function buildActivityHtml(state: OnlineCommsUiState): string {
  if (state.remoteActivities.length === 0) {
    return '';
  }
  const first = state.remoteActivities[0]!;
  const label =
    first.activity === 'recording'
      ? `${first.name} está grabando un audio…`
      : `${first.name} está escribiendo…`;
  return `<span class="comms-activity-label" data-testid="online-chat-activity">${escapeHtml(label)}</span>`;
}

function buildVoiceStripHtml(state: OnlineCommsUiState): string {
  const incoming = buildVoiceIncomingBannerHtml(state.voice, true);
  if (incoming) {
    return incoming;
  }
  return buildVoiceActiveControlsHtml(state.voice, true, Boolean(state.voiceBarMinimized));
}

function buildErrorHtml(state: OnlineCommsUiState): string {
  if (!state.errorBanner) {
    return '';
  }
  return `
    <div class="comms-error-bar" data-testid="online-chat-error" role="status">
      <span>${escapeHtml(state.errorBanner)}</span>
      <button type="button" class="comms-error-close" data-comms-action="dismiss-error" aria-label="Cerrar aviso">✕</button>
    </div>
  `;
}

function buildComposerHtml(state: OnlineCommsUiState): string {
  if (state.recording.active) {
    const barsHtml = (state.recording.bars.length > 0 ? state.recording.bars : normalizeWaveform([], 12))
      .map((v) => `<span class="comms-rec-bar" style="height:${Math.max(18, Math.min(100, v))}%"></span>`)
      .join('');
    return `
      <div class="comms-recording-bar" data-testid="online-chat-recording-bar">
        <span class="comms-rec-dot" aria-hidden="true"></span>
        <span class="comms-rec-timer">${escapeHtml(formatAudioDuration(state.recording.elapsedMs))} / ${escapeHtml(formatAudioDuration(VOICE_NOTE_MAX_DURATION_MS))}</span>
        <div class="comms-rec-bars" aria-hidden="true">${barsHtml}</div>
        <button
          type="button"
          class="btn btn-secondary comms-rec-cancel-btn"
          data-testid="chat-record-cancel-btn"
          data-comms-action="record-cancel"
          aria-label="Cancelar nota de audio"
        >Cancelar</button>
        <button
          type="button"
          class="btn btn-cta comms-rec-send-btn"
          data-testid="chat-record-send-btn"
          data-comms-action="record-send"
          aria-label="Enviar nota de audio"
        >${renderSendIconSvg(16)}<span>Enviar</span></button>
      </div>
    `;
  }

  if (state.sendingAudio) {
    return `
      <div class="comms-sending-audio-bar" data-testid="online-chat-sending-audio" role="status">
        <span class="comms-mini-spinner" aria-hidden="true"></span>
        <span>Enviando nota de audio…</span>
      </div>
    `;
  }

  const voiceBusy =
    state.voice.phase === 'active' ||
    state.voice.phase === 'connecting' ||
    state.voice.phase === 'requesting_outgoing';
  const micDisabled = !state.recordingSupported || state.sendingText || voiceBusy;
  const micTitle = voiceBusy
    ? 'Ya estás en chat de voz en vivo'
    : state.recordingSupported
      ? 'Grabar nota de audio (máx. 25s)'
      : 'Tu navegador no soporta grabación de audio';

  return `
    <form class="comms-composer-form" data-testid="online-chat-form">
      <button
        type="button"
        class="btn btn-secondary comms-mic-btn"
        data-testid="chat-record-start-btn"
        data-comms-action="record-start"
        aria-label="${escapeHtml(micTitle)}"
        title="${escapeHtml(micTitle)}"
        ${micDisabled ? 'disabled' : ''}
      >${renderMicIconSvg(18)}</button>
      <label for="online-chat-input-field" class="sr-only">Mensaje para la mesa</label>
      <input
        id="online-chat-input-field"
        type="text"
        maxlength="${CHAT_MESSAGE_MAX_LENGTH}"
        class="comms-text-input"
        data-testid="online-chat-input"
        placeholder="Escribí un mensaje…"
        autocomplete="off"
        enterkeyhint="send"
      />
      <button
        type="submit"
        class="btn btn-cta comms-send-btn"
        data-testid="online-chat-submit-btn"
        aria-label="Enviar mensaje"
        ${state.sendingText ? 'disabled' : ''}
      >${renderSendIconSvg(17)}</button>
    </form>
  `;
}

function buildQuickPhrasesHtml(): string {
  return `
    <div class="comms-quick-row" aria-label="Respuestas rápidas">
      ${QUICK_CHAT_PHRASES.map(
        (phrase) =>
          `<button type="button" class="comms-quick-chip" data-comms-action="quick-phrase" data-phrase="${escapeHtml(phrase)}">${escapeHtml(phrase)}</button>`,
      ).join('')}
    </div>
  `;
}

function buildPopupHtml(state: OnlineCommsUiState): string {
  if (!state.visible || !state.chatOpen) {
    return '';
  }
  return `
    <div class="comms-popup-backdrop" data-comms-action="close-chat"></div>
    <section
      class="comms-popup-card art-deco-double"
      data-testid="online-chat-popup"
      role="dialog"
      aria-label="Chat en vivo de la sala ${escapeHtml(state.roomCode)}"
    >
      <header class="comms-popup-header">
        <div class="comms-popup-title-wrap">
          <strong class="comms-popup-title">Sala ${escapeHtml(state.roomCode)}</strong>
          <span class="comms-popup-presence">${state.humanCount} ${state.humanCount === 1 ? 'en línea' : 'en línea'}</span>
        </div>
        <div class="comms-popup-header-actions">
          <span data-comms-voice-header-slot>${buildVoiceHeaderButtonHtml(state)}</span>
          <button
            type="button"
            class="comms-close-btn"
            data-testid="online-chat-close-btn"
            data-comms-action="close-chat"
            aria-label="Cerrar chat"
          >✕</button>
        </div>
      </header>

      <div class="comms-voice-strip-slot" data-comms-voice-strip-slot>${buildVoiceStripHtml(state)}</div>

      <div class="comms-messages-list" data-comms-messages-list data-testid="online-chat-messages">
        ${buildMessagesListHtml(state)}
      </div>

      <div class="comms-activity-slot" data-comms-activity-slot>${buildActivityHtml(state)}</div>

      ${buildQuickPhrasesHtml()}

      <div class="comms-error-slot" data-comms-error-slot>${buildErrorHtml(state)}</div>

      <div class="comms-composer-slot" data-comms-composer-slot>
        ${buildComposerHtml(state)}
      </div>
    </section>
  `;
}

export function renderOnlineCommsHtml(state: OnlineCommsUiState): string {
  if (!state.visible) {
    return '';
  }
  return `
    <div class="online-comms-layer" data-testid="online-comms-layer" data-comms-screen="${escapeHtml(state.screen)}">
      <div class="online-comms-audio-sink" data-comms-remote-audio-sink aria-hidden="true"></div>
      <div class="online-comms-toast-slot" data-comms-toast-slot>${buildPreviewToastHtml(state)}</div>
      <div class="online-comms-voice-float-slot" data-comms-voice-float-slot>${buildFloatingVoiceHtml(state)}</div>
      <div class="online-comms-fab-slot" data-comms-fab-slot>${buildFloatingFabHtml(state)}</div>
      <div class="online-comms-popup-slot" data-comms-popup-slot>${buildPopupHtml(state)}</div>
    </div>
  `;
}

function getComposerMode(state: OnlineCommsUiState): 'idle' | 'recording' | 'sending' {
  if (state.recording.active) return 'recording';
  if (state.sendingAudio) return 'sending';
  return 'idle';
}

function scrollListToBottom(listEl: Element): void {
  const el = listEl as HTMLElement;
  el.scrollTop = el.scrollHeight;
}

export function mountOrPatchOnlineCommsView(
  container: HTMLElement,
  state: OnlineCommsUiState,
  callbacks: OnlineCommsCallbacks,
): void {
  syncAppShellVoiceFloatAttr(container, state);
  const existingLayer = container.querySelector?.('[data-testid="online-comms-layer"]') ?? null;
  const existingCtx = existingLayer ? MOUNTED_COMMS_CONTEXTS.get(existingLayer) : undefined;

  if (!existingLayer || !existingCtx) {
    if (!state.visible) {
      container.innerHTML = '';
      return;
    }

    container.innerHTML = renderOnlineCommsHtml(state);
    const layer = container.querySelector?.('[data-testid="online-comms-layer"]') ?? null;
    if (!layer) {
      return;
    }

    const ctx: CommsMountContext = {
      callbacks,
      state,
      lastComposerMode: getComposerMode(state),
      lastMessageCount: state.messages.length,
      wasChatOpen: state.chatOpen,
    };
    MOUNTED_COMMS_CONTEXTS.set(layer, ctx);

    const listEl = layer.querySelector('[data-comms-messages-list]');
    if (listEl && state.chatOpen) {
      scrollListToBottom(listEl);
    }

    layer.addEventListener('click', (event) => {
      const target = event.target as Element | null;
      const currentCtx = MOUNTED_COMMS_CONTEXTS.get(layer);
      if (!currentCtx) return;

      const seekEl = target?.closest?.('[data-comms-action="seek-audio"]') as HTMLElement | null;
      if (seekEl) {
        const msgId = seekEl.getAttribute('data-message-id');
        if (msgId && typeof seekEl.getBoundingClientRect === 'function') {
          const rect = seekEl.getBoundingClientRect();
          const clientX = (event as MouseEvent).clientX;
          if (rect.width > 0 && Number.isFinite(clientX)) {
            const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
            currentCtx.callbacks.onSeekAudio(msgId, ratio);
            return;
          }
        }
      }

      const actionEl = target?.closest?.('[data-comms-action]');
      if (!actionEl) return;
      const action = actionEl.getAttribute('data-comms-action');
      switch (action) {
        case 'open-chat':
          currentCtx.callbacks.onToggleChat(true);
          break;
        case 'close-chat':
          currentCtx.callbacks.onToggleChat(false);
          break;
        case 'dismiss-toast':
          currentCtx.callbacks.onDismissPreviewToast();
          break;
        case 'dismiss-error':
          currentCtx.callbacks.onDismissError();
          break;
        case 'voice-request':
          currentCtx.callbacks.onRequestVoiceCall();
          break;
        case 'voice-cancel':
          currentCtx.callbacks.onCancelVoiceRequest();
          break;
        case 'voice-accept':
          currentCtx.callbacks.onAcceptVoiceRequest();
          break;
        case 'voice-decline':
          currentCtx.callbacks.onDeclineVoiceRequest();
          break;
        case 'voice-leave':
          currentCtx.callbacks.onLeaveVoiceCall();
          break;
        case 'voice-mute':
          currentCtx.callbacks.onToggleVoiceMute();
          break;
        case 'voice-deafen':
          currentCtx.callbacks.onToggleVoiceDeafen();
          break;
        case 'voice-resume':
          currentCtx.callbacks.onResumeVoiceAudio();
          break;
        case 'voice-minimize':
          currentCtx.callbacks.onToggleVoiceMinimize?.(true);
          break;
        case 'voice-restore':
          currentCtx.callbacks.onToggleVoiceMinimize?.(false);
          break;
        case 'record-start':
          currentCtx.callbacks.onStartRecording();
          break;
        case 'record-send':
          currentCtx.callbacks.onStopAndSendRecording();
          break;
        case 'record-cancel':
          currentCtx.callbacks.onCancelRecording();
          break;
        case 'toggle-audio': {
          const msgId = actionEl.getAttribute('data-message-id');
          if (msgId) {
            currentCtx.callbacks.onTogglePlayAudio(msgId);
          }
          break;
        }
        case 'quick-phrase': {
          const phrase = actionEl.getAttribute('data-phrase');
          if (phrase) {
            currentCtx.callbacks.onSendText(phrase);
          }
          break;
        }
      }
    });

    layer.addEventListener('submit', (event) => {
      const form = (event.target as Element | null)?.closest?.('[data-testid="online-chat-form"]');
      if (!form) return;
      event.preventDefault();
      const currentCtx = MOUNTED_COMMS_CONTEXTS.get(layer);
      if (!currentCtx) return;
      const input = form.querySelector<HTMLInputElement>('[data-testid="online-chat-input"]');
      if (!input) return;
      const raw = input.value;
      if (!raw.trim()) return;
      input.value = '';
      currentCtx.callbacks.onSendText(raw);
    });

    layer.addEventListener('input', (event) => {
      const input = (event.target as Element | null)?.closest?.('[data-testid="online-chat-input"]');
      if (!input) return;
      const currentCtx = MOUNTED_COMMS_CONTEXTS.get(layer);
      currentCtx?.callbacks.onTypingActivity();
    });

    return;
  }

  existingCtx.callbacks = callbacks;
  existingCtx.state = state;
  existingLayer.setAttribute?.('data-comms-screen', state.screen);

  const toastSlot = existingLayer.querySelector('[data-comms-toast-slot]');
  const voiceFloatSlot = existingLayer.querySelector('[data-comms-voice-float-slot]');
  const fabSlot = existingLayer.querySelector('[data-comms-fab-slot]');
  const popupSlot = existingLayer.querySelector('[data-comms-popup-slot]');

  if (toastSlot) {
    toastSlot.innerHTML = buildPreviewToastHtml(state);
  }
  if (voiceFloatSlot) {
    voiceFloatSlot.innerHTML = buildFloatingVoiceHtml(state);
  }
  if (fabSlot) {
    fabSlot.innerHTML = buildFloatingFabHtml(state);
  }

  if (!state.visible || !state.chatOpen) {
    if (popupSlot && existingCtx.wasChatOpen) {
      popupSlot.innerHTML = '';
    }
    existingCtx.wasChatOpen = false;
    existingCtx.lastComposerMode = getComposerMode(state);
    existingCtx.lastMessageCount = state.messages.length;
    return;
  }

  if (popupSlot && !existingCtx.wasChatOpen) {
    popupSlot.innerHTML = buildPopupHtml(state);
    existingCtx.wasChatOpen = true;
    existingCtx.lastComposerMode = getComposerMode(state);
    existingCtx.lastMessageCount = state.messages.length;
    const listEl = popupSlot.querySelector('[data-comms-messages-list]');
    if (listEl) {
      scrollListToBottom(listEl);
    }
    return;
  }

  if (!popupSlot) {
    return;
  }

  const headerPresence = popupSlot.querySelector('.comms-popup-presence');
  if (headerPresence) {
    headerPresence.textContent = `${state.humanCount} en línea`;
  }

  const voiceHeaderSlot = popupSlot.querySelector('[data-comms-voice-header-slot]');
  if (voiceHeaderSlot) {
    voiceHeaderSlot.innerHTML = buildVoiceHeaderButtonHtml(state);
  }

  const voiceStripSlot = popupSlot.querySelector('[data-comms-voice-strip-slot]');
  if (voiceStripSlot) {
    voiceStripSlot.innerHTML = buildVoiceStripHtml(state);
  }

  const listEl = popupSlot.querySelector('[data-comms-messages-list]');
  if (listEl) {
    const htmlList = listEl as HTMLElement;
    const prevScrollTop = htmlList.scrollTop;
    const distanceFromBottom =
      htmlList.scrollHeight - prevScrollTop - htmlList.clientHeight;
    const nearBottom = distanceFromBottom <= 88;
    const prevCount = existingCtx.lastMessageCount;
    const lastMsg = state.messages[state.messages.length - 1];
    const selfSent =
      state.messages.length > prevCount &&
      lastMsg !== undefined &&
      lastMsg.userId === state.viewerUserId;

    listEl.innerHTML = buildMessagesListHtml(state);
    if (state.messages.length > prevCount && (nearBottom || selfSent)) {
      scrollListToBottom(listEl);
    } else {
      htmlList.scrollTop = prevScrollTop;
    }
  }

  const activitySlot = popupSlot.querySelector('[data-comms-activity-slot]');
  if (activitySlot) {
    activitySlot.innerHTML = buildActivityHtml(state);
  }

  const errorSlot = popupSlot.querySelector('[data-comms-error-slot]');
  if (errorSlot) {
    errorSlot.innerHTML = buildErrorHtml(state);
  }

  const nextComposerMode = getComposerMode(state);
  const composerSlot = popupSlot.querySelector('[data-comms-composer-slot]');
  if (composerSlot) {
    if (nextComposerMode !== existingCtx.lastComposerMode) {
      composerSlot.innerHTML = buildComposerHtml(state);
    } else if (nextComposerMode === 'recording') {
      composerSlot.innerHTML = buildComposerHtml(state);
    } else if (nextComposerMode === 'idle') {
      const submitBtn = composerSlot.querySelector<HTMLButtonElement>('[data-testid="online-chat-submit-btn"]');
      if (submitBtn) {
        submitBtn.disabled = state.sendingText;
      }
      const micBtn = composerSlot.querySelector<HTMLButtonElement>('[data-testid="chat-record-start-btn"]');
      if (micBtn) {
        const voiceBusy =
          state.voice.phase === 'active' ||
          state.voice.phase === 'connecting' ||
          state.voice.phase === 'requesting_outgoing';
        micBtn.disabled = !state.recordingSupported || state.sendingText || voiceBusy;
        const nextTitle = voiceBusy
          ? 'Ya estás en chat de voz en vivo'
          : state.recordingSupported
            ? 'Grabar nota de audio (máx. 25s)'
            : 'Tu navegador no soporta grabación de audio';
        micBtn.title = nextTitle;
        micBtn.setAttribute('aria-label', nextTitle);
      }
    }
  }

  existingCtx.wasChatOpen = true;
  existingCtx.lastComposerMode = nextComposerMode;
  existingCtx.lastMessageCount = state.messages.length;
}
