/**
 * Pure wire protocol and helpers for online room chat, voice notes, and WebRTC voice signaling.
 * Zero DOM / Node / Supabase runtime dependencies.
 */
import type { SeatId } from '../engine/index.js';

export const CHAT_MESSAGE_MAX_LENGTH = 280;
export const CHAT_HISTORY_LIMIT = 60;
export const VOICE_NOTE_MAX_DURATION_MS = 25_000;
export const VOICE_NOTE_MIN_DURATION_MS = 450;
export const VOICE_NOTE_MAX_BYTES = 384 * 1024;
export const VOICE_REQUEST_TIMEOUT_MS = 35_000;

export const QUICK_CHAT_PHRASES = [
  '¡Buena!',
  '¡Qué mano!',
  '¿Tenés o chamuyás?',
  '¡Dale!',
  '👏',
  '😂',
] as const;

export type RoomChatKind = 'text' | 'audio' | 'system';

export interface RoomChatMessage {
  readonly id: string;
  readonly roomId: string;
  readonly seatId: SeatId;
  readonly userId: string;
  readonly senderName: string;
  readonly kind: RoomChatKind;
  readonly body: string | null;
  readonly audioMime: string | null;
  readonly audioDurationMs: number | null;
  readonly audioSizeBytes: number | null;
  readonly audioWaveform: readonly number[] | null;
  readonly createdAt: string;
}

export type VoiceCallPhase =
  | 'idle'
  | 'requesting_outgoing'
  | 'ringing_incoming'
  | 'connecting'
  | 'active';

export type VoicePeerConnectionStatus =
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'failed';

export interface VoiceParticipant {
  readonly userId: string;
  readonly seatId: SeatId;
  readonly displayName: string;
  readonly muted: boolean;
  readonly speaking: boolean;
  readonly connectionState: VoicePeerConnectionStatus;
}

export interface RtcSessionDescriptionPayload {
  readonly type: 'offer' | 'answer';
  readonly sdp?: string;
}

export interface RtcIceCandidatePayload {
  readonly candidate?: string;
  readonly sdpMid?: string | null;
  readonly sdpMLineIndex?: number | null;
  readonly usernameFragment?: string | null;
}

export type CommsBroadcastEvent =
  | {
      readonly type: 'voice_request';
      readonly callId: string;
      readonly fromUserId: string;
      readonly fromSeatId: SeatId;
      readonly fromName: string;
      readonly sentAt: string;
    }
  | {
      readonly type: 'voice_accept';
      readonly callId: string;
      readonly fromUserId: string;
      readonly fromSeatId: SeatId;
      readonly fromName: string;
    }
  | {
      readonly type: 'voice_decline';
      readonly callId: string;
      readonly fromUserId: string;
      readonly fromSeatId: SeatId;
      readonly fromName: string;
      readonly reason?: 'declined' | 'busy' | 'unsupported';
    }
  | {
      readonly type: 'voice_cancel';
      readonly callId: string;
      readonly fromUserId: string;
    }
  | {
      readonly type: 'voice_leave';
      readonly callId: string;
      readonly fromUserId: string;
      readonly fromSeatId: SeatId;
      readonly fromName: string;
    }
  | {
      readonly type: 'voice_mute_state';
      readonly callId: string;
      readonly fromUserId: string;
      readonly muted: boolean;
    }
  | {
      readonly type: 'rtc_offer';
      readonly callId: string;
      readonly fromUserId: string;
      readonly toUserId: string;
      readonly sdp: { readonly type: 'offer'; readonly sdp?: string };
    }
  | {
      readonly type: 'rtc_answer';
      readonly callId: string;
      readonly fromUserId: string;
      readonly toUserId: string;
      readonly sdp: { readonly type: 'answer'; readonly sdp?: string };
    }
  | {
      readonly type: 'rtc_ice';
      readonly callId: string;
      readonly fromUserId: string;
      readonly toUserId: string;
      readonly candidate: RtcIceCandidatePayload;
    }
  | {
      readonly type: 'chat_activity';
      readonly fromUserId: string;
      readonly fromSeatId: SeatId;
      readonly fromName: string;
      readonly activity: 'typing' | 'recording' | 'idle';
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asSeatId(value: unknown): SeatId | null {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 5) {
    return null;
  }
  return value as SeatId;
}

function asNonEmptyString(value: unknown, maxLen: number): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen) {
    return null;
  }
  return trimmed;
}

export function sanitizeChatText(raw: string): string {
  const withoutControls = raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\r\n?|\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return withoutControls.slice(0, CHAT_MESSAGE_MAX_LENGTH).trim();
}

export function sanitizeAudioMime(raw: string): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const normalized = raw.trim().replace(/[\s"]+/g, '').toLowerCase();
  if (!normalized) {
    return null;
  }
  return /^audio\/(webm|mp4|ogg|mpeg|wav|aac|x-m4a)(;codecs=[a-z0-9.,_-]{1,40})?$/.test(normalized)
    ? normalized
    : null;
}

export function normalizeWaveform(samples: readonly number[], bars = 20): number[] {
  const count = Math.max(1, Math.min(40, Math.floor(bars)));
  if (samples.length === 0) {
    return Array.from({ length: count }, (_, idx) => {
      const wave = Math.sin((idx + 1) * 0.65) * 0.5 + 0.5;
      return Math.round(16 + wave * 34);
    });
  }

  const out: number[] = [];
  for (let b = 0; b < count; b += 1) {
    const start = Math.floor((b * samples.length) / count);
    const end = Math.max(start + 1, Math.floor(((b + 1) * samples.length) / count));
    let sum = 0;
    let peak = 0;
    let valid = 0;
    for (let i = start; i < end && i < samples.length; i += 1) {
      const s = samples[i];
      if (typeof s === 'number' && Number.isFinite(s) && s >= 0) {
        const clamped = Math.min(1, s);
        sum += clamped;
        if (clamped > peak) {
          peak = clamped;
        }
        valid += 1;
      }
    }
    const level = valid > 0 ? peak * 0.65 + (sum / valid) * 0.35 : 0;
    out.push(Math.max(8, Math.min(100, Math.round(8 + level * 92))));
  }
  return out;
}

export function parseRoomChatMessageRow(raw: unknown): RoomChatMessage | null {
  if (!isRecord(raw)) {
    return null;
  }
  const id = asNonEmptyString(raw.id, 128)?.toLowerCase() ?? null;
  const roomId = asNonEmptyString(raw.room_id ?? raw.roomId, 128)?.toLowerCase() ?? null;
  const userId = asNonEmptyString(raw.user_id ?? raw.userId, 128)?.toLowerCase() ?? null;
  const seatId = asSeatId(raw.seat_id ?? raw.seatId);
  const senderName = sanitizeChatText(
    typeof (raw.sender_name ?? raw.senderName) === 'string'
      ? String(raw.sender_name ?? raw.senderName)
      : '',
  ).slice(0, 24);
  const kind = raw.kind;
  const createdAt = asNonEmptyString(raw.created_at ?? raw.createdAt, 80);

  if (!id || !roomId || !userId || seatId === null || !senderName || !createdAt) {
    return null;
  }

  if (kind === 'text') {
    const rawBody = raw.body;
    const body = typeof rawBody === 'string' ? sanitizeChatText(rawBody) : '';
    if (!body) {
      return null;
    }
    return {
      id,
      roomId,
      seatId,
      userId,
      senderName,
      kind: 'text',
      body,
      audioMime: null,
      audioDurationMs: null,
      audioSizeBytes: null,
      audioWaveform: null,
      createdAt,
    };
  }

  if (kind === 'audio') {
    const rawMime = raw.audio_mime ?? raw.audioMime;
    const audioMime = typeof rawMime === 'string' ? sanitizeAudioMime(rawMime) : null;
    const duration = raw.audio_duration_ms ?? raw.audioDurationMs;
    const size = raw.audio_size_bytes ?? raw.audioSizeBytes;
    const rawWave = raw.audio_waveform ?? raw.audioWaveform;
    if (
      !audioMime ||
      typeof duration !== 'number' ||
      !Number.isFinite(duration) ||
      duration < 300 ||
      duration > 30_000 ||
      typeof size !== 'number' ||
      !Number.isFinite(size) ||
      size < 1 ||
      size > VOICE_NOTE_MAX_BYTES + 16_384
    ) {
      return null;
    }
    let audioWaveform: number[] | null = null;
    if (Array.isArray(rawWave) && rawWave.length > 0 && rawWave.length <= 40) {
      audioWaveform = rawWave.map((n) =>
        typeof n === 'number' && Number.isFinite(n)
          ? Math.max(8, Math.min(100, Math.round(n)))
          : 20,
      );
    }
    return {
      id,
      roomId,
      seatId,
      userId,
      senderName,
      kind: 'audio',
      body: null,
      audioMime,
      audioDurationMs: Math.round(duration),
      audioSizeBytes: Math.round(size),
      audioWaveform,
      createdAt,
    };
  }

  if (kind === 'system') {
    const body = typeof raw.body === 'string' ? sanitizeChatText(raw.body) : '';
    if (!body) {
      return null;
    }
    return {
      id,
      roomId,
      seatId,
      userId,
      senderName,
      kind: 'system',
      body,
      audioMime: null,
      audioDurationMs: null,
      audioSizeBytes: null,
      audioWaveform: null,
      createdAt,
    };
  }

  return null;
}

export function parseCommsBroadcastEvent(raw: unknown): CommsBroadcastEvent | null {
  const unwrapped = isRecord(raw) && isRecord(raw.payload) ? raw.payload : raw;
  if (!isRecord(unwrapped) || typeof unwrapped.type !== 'string') {
    return null;
  }

  const fromUserId = asNonEmptyString(unwrapped.fromUserId, 128)?.toLowerCase() ?? null;
  if (!fromUserId) {
    return null;
  }

  switch (unwrapped.type) {
    case 'voice_request': {
      const callId = asNonEmptyString(unwrapped.callId, 128);
      const fromSeatId = asSeatId(unwrapped.fromSeatId);
      const fromName = sanitizeChatText(String(unwrapped.fromName ?? '')).slice(0, 24);
      const sentAt = asNonEmptyString(unwrapped.sentAt, 80);
      if (!callId || fromSeatId === null || !fromName || !sentAt) {
        return null;
      }
      return {
        type: 'voice_request',
        callId,
        fromUserId,
        fromSeatId,
        fromName,
        sentAt,
      };
    }
    case 'voice_accept': {
      const callId = asNonEmptyString(unwrapped.callId, 128);
      const fromSeatId = asSeatId(unwrapped.fromSeatId);
      const fromName = sanitizeChatText(String(unwrapped.fromName ?? '')).slice(0, 24);
      if (!callId || fromSeatId === null || !fromName) {
        return null;
      }
      return {
        type: 'voice_accept',
        callId,
        fromUserId,
        fromSeatId,
        fromName,
      };
    }
    case 'voice_decline': {
      const callId = asNonEmptyString(unwrapped.callId, 128);
      const fromSeatId = asSeatId(unwrapped.fromSeatId);
      const fromName = sanitizeChatText(String(unwrapped.fromName ?? '')).slice(0, 24);
      if (!callId || fromSeatId === null || !fromName) {
        return null;
      }
      const reason =
        unwrapped.reason === 'declined' ||
        unwrapped.reason === 'busy' ||
        unwrapped.reason === 'unsupported'
          ? unwrapped.reason
          : undefined;
      return {
        type: 'voice_decline',
        callId,
        fromUserId,
        fromSeatId,
        fromName,
        ...(reason ? { reason } : {}),
      };
    }
    case 'voice_cancel': {
      const callId = asNonEmptyString(unwrapped.callId, 128);
      if (!callId) {
        return null;
      }
      return { type: 'voice_cancel', callId, fromUserId };
    }
    case 'voice_leave': {
      const callId = asNonEmptyString(unwrapped.callId, 128);
      const fromSeatId = asSeatId(unwrapped.fromSeatId);
      const fromName = sanitizeChatText(String(unwrapped.fromName ?? '')).slice(0, 24);
      if (!callId || fromSeatId === null || !fromName) {
        return null;
      }
      return {
        type: 'voice_leave',
        callId,
        fromUserId,
        fromSeatId,
        fromName,
      };
    }
    case 'voice_mute_state': {
      const callId = asNonEmptyString(unwrapped.callId, 128);
      if (!callId || typeof unwrapped.muted !== 'boolean') {
        return null;
      }
      return {
        type: 'voice_mute_state',
        callId,
        fromUserId,
        muted: unwrapped.muted,
      };
    }
    case 'rtc_offer': {
      const callId = asNonEmptyString(unwrapped.callId, 128);
      const toUserId = asNonEmptyString(unwrapped.toUserId, 128)?.toLowerCase() ?? null;
      if (!callId || !toUserId || !isRecord(unwrapped.sdp) || unwrapped.sdp.type !== 'offer') {
        return null;
      }
      const sdpStr = typeof unwrapped.sdp.sdp === 'string' ? unwrapped.sdp.sdp : undefined;
      return {
        type: 'rtc_offer',
        callId,
        fromUserId,
        toUserId,
        sdp: sdpStr !== undefined ? { type: 'offer', sdp: sdpStr } : { type: 'offer' },
      };
    }
    case 'rtc_answer': {
      const callId = asNonEmptyString(unwrapped.callId, 128);
      const toUserId = asNonEmptyString(unwrapped.toUserId, 128)?.toLowerCase() ?? null;
      if (!callId || !toUserId || !isRecord(unwrapped.sdp) || unwrapped.sdp.type !== 'answer') {
        return null;
      }
      const sdpStr = typeof unwrapped.sdp.sdp === 'string' ? unwrapped.sdp.sdp : undefined;
      return {
        type: 'rtc_answer',
        callId,
        fromUserId,
        toUserId,
        sdp: sdpStr !== undefined ? { type: 'answer', sdp: sdpStr } : { type: 'answer' },
      };
    }
    case 'rtc_ice': {
      const callId = asNonEmptyString(unwrapped.callId, 128);
      const toUserId = asNonEmptyString(unwrapped.toUserId, 128)?.toLowerCase() ?? null;
      if (!callId || !toUserId || !isRecord(unwrapped.candidate)) {
        return null;
      }
      const c = unwrapped.candidate;
      return {
        type: 'rtc_ice',
        callId,
        fromUserId,
        toUserId,
        candidate: {
          ...(typeof c.candidate === 'string' ? { candidate: c.candidate } : {}),
          ...(typeof c.sdpMid === 'string' || c.sdpMid === null ? { sdpMid: c.sdpMid } : {}),
          ...(typeof c.sdpMLineIndex === 'number' || c.sdpMLineIndex === null
            ? { sdpMLineIndex: c.sdpMLineIndex }
            : {}),
          ...(typeof c.usernameFragment === 'string' || c.usernameFragment === null
            ? { usernameFragment: c.usernameFragment }
            : {}),
        },
      };
    }
    case 'chat_activity': {
      const fromSeatId = asSeatId(unwrapped.fromSeatId);
      const fromName = sanitizeChatText(String(unwrapped.fromName ?? '')).slice(0, 24);
      const activity = unwrapped.activity;
      if (
        fromSeatId === null ||
        !fromName ||
        (activity !== 'typing' && activity !== 'recording' && activity !== 'idle')
      ) {
        return null;
      }
      return {
        type: 'chat_activity',
        fromUserId,
        fromSeatId,
        fromName,
        activity,
      };
    }
    default:
      return null;
  }
}

export function isInitiatorPeer(localUserId: string, remoteUserId: string): boolean {
  return localUserId.trim().toLowerCase() < remoteUserId.trim().toLowerCase();
}

export function formatAudioDuration(ms: number): string {
  const safeMs = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const totalSec = Math.max(0, Math.round(safeMs / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs < 10 ? `0${secs}` : String(secs)}`;
}

export function formatChatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const hh = date.getHours();
  const mm = date.getMinutes();
  return `${hh < 10 ? `0${hh}` : String(hh)}:${mm < 10 ? `0${mm}` : String(mm)}`;
}

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (bytes.length === 0) {
    return '';
  }
  const g = globalThis as { btoa?: (s: string) => string };
  if (typeof g.btoa === 'function') {
    const chunkSize = 0x8000;
    const chunks: string[] = [];
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const sub = bytes.subarray(i, i + chunkSize);
      chunks.push(String.fromCharCode(...sub));
    }
    return g.btoa(chunks.join(''));
  }

  let result = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1] ?? 0;
    const b2 = bytes[i + 2] ?? 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    result += B64_ALPHABET.charAt((triplet >> 18) & 63);
    result += B64_ALPHABET.charAt((triplet >> 12) & 63);
    result += i + 1 < bytes.length ? B64_ALPHABET.charAt((triplet >> 6) & 63) : '=';
    result += i + 2 < bytes.length ? B64_ALPHABET.charAt(triplet & 63) : '=';
  }
  return result;
}

export function base64ToUint8Array(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  if (!clean) {
    return new Uint8Array(0);
  }
  const g = globalThis as { atob?: (s: string) => string };
  if (typeof g.atob === 'function') {
    const bin = g.atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const outLen = Math.max(0, (clean.length * 3) / 4 - padding);
  const out = new Uint8Array(outLen);
  let outIdx = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = B64_ALPHABET.indexOf(clean.charAt(i));
    const c1 = B64_ALPHABET.indexOf(clean.charAt(i + 1));
    const c2 = clean.charAt(i + 2) === '=' ? 0 : B64_ALPHABET.indexOf(clean.charAt(i + 2));
    const c3 = clean.charAt(i + 3) === '=' ? 0 : B64_ALPHABET.indexOf(clean.charAt(i + 3));
    const val = ((c0 & 63) << 18) | ((c1 & 63) << 12) | ((c2 & 63) << 6) | (c3 & 63);
    if (outIdx < outLen) out[outIdx++] = (val >> 16) & 0xff;
    if (outIdx < outLen) out[outIdx++] = (val >> 8) & 0xff;
    if (outIdx < outLen) out[outIdx++] = val & 0xff;
  }
  return out;
}
