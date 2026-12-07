/**
 * Wire protocol shared by the PWA client and the Supabase Edge Functions
 * (`room-create`, `room-join`, `room-action`, `room-signal`, `room-leave`, `room-bots`).
 *
 * IMPORTANT: this file is synced verbatim (only `.js` -> `.ts` import extensions)
 * into `supabase/functions/_shared/engine/protocol.ts` by
 * `npm run sync:supabase-engine`. It must therefore import ONLY from
 * `../engine/*.js` and stay free of DOM / Node / Deno APIs.
 */
import type {
  Action,
  CardId,
  DomainEvent,
  PlayerObservation,
  SeatId,
  TeamId,
} from '../engine/index.ts';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Room code alphabet without ambiguous glyphs (no O/0/I/1). 32 symbols. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 4;
export const DISPLAY_NAME_MAX_LENGTH = 24;
/** Max team signals one seat may emit per hand (anti-spam). */
export const MAX_SIGNALS_PER_SEAT_PER_HAND = 3;
/** Max signals kept per `room_seat_views.team_signals` row. */
export const MAX_TEAM_SIGNALS_KEPT = 24;

export const ROOM_FUNCTION_NAMES = [
  'room-create',
  'room-join',
  'room-action',
  'room-signal',
  'room-leave',
  'room-bots',
] as const;
export type RoomFunctionName = (typeof ROOM_FUNCTION_NAMES)[number];

// ---------------------------------------------------------------------------
// Domain types
// ---------------------------------------------------------------------------

export type RoomStatus = 'WAITING' | 'PLAYING' | 'FINISHED' | 'ABANDONED';

export type RoomPlayerCount = 2 | 4 | 6;

/** Client-selectable room configuration (everything else is server-defined). */
export interface RoomConfig {
  readonly playerCount: RoomPlayerCount;
  readonly targetScore: 15 | 30;
  readonly withFlor: boolean;
}

/** Mirrors `TeamSignalId` from `src/ai/types.ts` (kept in sync by unit tests). */
export type RoomTeamSignalId =
  | 'ancho_espada'
  | 'ancho_basto'
  | 'siete_espada'
  | 'siete_oro'
  | 'tres'
  | 'dos'
  | 'ciego'
  | 'buen_envido';

export const ROOM_TEAM_SIGNAL_IDS: readonly RoomTeamSignalId[] = [
  'ancho_espada',
  'ancho_basto',
  'siete_espada',
  'siete_oro',
  'tres',
  'dos',
  'ciego',
  'buen_envido',
];

export interface RoomTeamSignal {
  readonly seatId: SeatId;
  readonly teamId: TeamId;
  readonly signal: RoomTeamSignalId;
  readonly handNumber: number;
  readonly sentAt: string;
}

/** Transport-level events that the engine does not model (room lifecycle). */
export type RoomSystemEvent = {
  readonly type: 'ROOM_ABANDONED';
  readonly bySeatId: SeatId;
  readonly winnerTeam: TeamId;
};

export type RoomEvent = DomainEvent | RoomSystemEvent;

export type RoomBotDifficulty =
  | 'muy_facil'
  | 'facil'
  | 'normal'
  | 'dificil'
  | 'experto'
  | 'gran_maestro'
  | 'leyenda';

export const ROOM_BOT_DIFFICULTIES: readonly RoomBotDifficulty[] = [
  'muy_facil',
  'facil',
  'normal',
  'dificil',
  'experto',
  'gran_maestro',
  'leyenda',
];

export type RoomBotPersonality =
  | 'equilibrado'
  | 'conservador'
  | 'agresivo'
  | 'estratega'
  | 'bluffer'
  | 'impredecible';

export const ROOM_BOT_PERSONALITIES: readonly RoomBotPersonality[] = [
  'equilibrado',
  'conservador',
  'agresivo',
  'estratega',
  'bluffer',
  'impredecible',
];

export interface RoomSeatInfo {
  readonly seatId: SeatId;
  readonly teamId: TeamId;
  readonly displayName: string;
  readonly connected: boolean;
  readonly isHost: boolean;
  readonly isBot?: boolean;
  readonly botId?: string | null;
  readonly botDifficulty?: RoomBotDifficulty | null;
  readonly botPersonality?: RoomBotPersonality | null;
}

export interface RoomLobbySnapshot {
  readonly roomId: string;
  readonly code: string;
  readonly status: RoomStatus;
  readonly config: RoomConfig;
  readonly version: number;
  readonly seats: readonly RoomSeatInfo[];
}

/** Exactly what one seat is allowed to know (mirrors a `room_seat_views` row). */
export interface RoomSeatViewPayload {
  readonly roomId: string;
  readonly seatId: SeatId;
  readonly version: number;
  readonly observation: PlayerObservation;
  readonly lastEvents: readonly RoomEvent[];
  readonly teamSignals: readonly RoomTeamSignal[];
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

export interface RoomInitialBotSeat {
  readonly seatId: SeatId;
  readonly difficulty: RoomBotDifficulty;
  readonly botId?: string;
}

export interface RoomCreateRequest {
  readonly config: RoomConfig;
  readonly displayName: string;
  readonly initialBots?: readonly RoomInitialBotSeat[];
}

export interface RoomJoinRequest {
  readonly code: string;
  readonly displayName: string;
  /** Optional team preference (only honoured in 2v2 / 3v3). */
  readonly preferredTeam?: TeamId;
}

export interface RoomActionRequest {
  readonly roomId: string;
  readonly action: Action;
  /**
   * Version the client based its decision on. When present the server answers
   * `VERSION_CONFLICT` if the room moved on. When absent the server retries
   * against the freshest state (re-validating legality each time).
   */
  readonly expectedVersion?: number;
}

export interface RoomSignalRequest {
  readonly roomId: string;
  readonly signal: RoomTeamSignalId;
}

export interface RoomLeaveRequest {
  readonly roomId: string;
}

export type RoomBotsRequest =
  | {
      readonly op: 'set_bot';
      readonly roomId: string;
      readonly seatId: SeatId;
      readonly difficulty: RoomBotDifficulty;
      readonly botId?: string;
    }
  | {
      readonly op: 'fill_bots';
      readonly roomId: string;
      readonly difficulty: RoomBotDifficulty;
      readonly teamId?: TeamId;
    }
  | {
      readonly op: 'remove_bot';
      readonly roomId: string;
      readonly seatId: SeatId;
    }
  | {
      readonly op: 'clear_bots';
      readonly roomId: string;
    }
  | {
      readonly op: 'start_match';
      readonly roomId: string;
    };

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

export interface RoomCreateResponse {
  readonly room: RoomLobbySnapshot;
  readonly seatId: SeatId;
}

export interface RoomJoinResponse {
  readonly room: RoomLobbySnapshot;
  readonly seatId: SeatId;
  readonly reconnected: boolean;
  /** Own seat view once the match has started, otherwise `null`. */
  readonly view: RoomSeatViewPayload | null;
}

export interface RoomActionResponse {
  readonly roomId: string;
  readonly status: RoomStatus;
  readonly version: number;
  readonly observation: PlayerObservation;
  readonly events: readonly RoomEvent[];
  readonly teamSignals?: readonly RoomTeamSignal[];
}

export interface RoomSignalResponse {
  readonly signal: RoomTeamSignal;
  readonly recipientSeatIds: readonly SeatId[];
}

export type RoomLeaveOutcome =
  | 'LEFT_LOBBY'
  | 'ROOM_CLOSED'
  | 'MATCH_ABANDONED'
  | 'ALREADY_CLOSED';

export interface RoomLeaveResponse {
  readonly roomId: string;
  readonly status: RoomStatus;
  readonly outcome: RoomLeaveOutcome;
}

export interface RoomBotsResponse {
  readonly room: RoomLobbySnapshot;
  readonly view: RoomSeatViewPayload | null;
}

export interface RoomRequestMap {
  readonly 'room-create': RoomCreateRequest;
  readonly 'room-join': RoomJoinRequest;
  readonly 'room-action': RoomActionRequest;
  readonly 'room-signal': RoomSignalRequest;
  readonly 'room-leave': RoomLeaveRequest;
  readonly 'room-bots': RoomBotsRequest;
}

export interface RoomResponseMap {
  readonly 'room-create': RoomCreateResponse;
  readonly 'room-join': RoomJoinResponse;
  readonly 'room-action': RoomActionResponse;
  readonly 'room-signal': RoomSignalResponse;
  readonly 'room-leave': RoomLeaveResponse;
  readonly 'room-bots': RoomBotsResponse;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export type RoomErrorCode =
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'VERSION_CONFLICT'
  | 'ILLEGAL_ACTION'
  | 'NOT_YOUR_TURN'
  | 'UNAUTHORIZED'
  | 'INVALID_REQUEST'
  | 'ROOM_NOT_ACTIVE'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR';

export const ROOM_ERROR_HTTP_STATUS: Readonly<Record<RoomErrorCode, number>> = {
  ROOM_NOT_FOUND: 404,
  ROOM_FULL: 409,
  VERSION_CONFLICT: 409,
  ILLEGAL_ACTION: 422,
  NOT_YOUR_TURN: 409,
  UNAUTHORIZED: 401,
  INVALID_REQUEST: 400,
  ROOM_NOT_ACTIVE: 409,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
};

export interface RoomErrorPayload {
  readonly code: RoomErrorCode;
  readonly message: string;
  /** Present on `VERSION_CONFLICT` so the client can resync. */
  readonly currentVersion?: number;
}

export type RoomResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: RoomErrorPayload };

export type RoomFunctionResult<F extends RoomFunctionName> = RoomResult<RoomResponseMap[F]>;

// ---------------------------------------------------------------------------
// Runtime guards (pure, shared by client and server)
// ---------------------------------------------------------------------------

const ROOM_CODE_REGEX = /^[A-HJ-NP-Z2-9]{4}$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CARD_ID_REGEX = /^(1|2|3|4|5|6|7|10|11|12)_(espada|basto|oro|copa)$/;

const SEATED_ACTION_TYPES: ReadonlySet<string> = /* @__PURE__ */ new Set([
  'PLAY_CARD',
  'CALL_ENVIDO',
  'CALL_REAL_ENVIDO',
  'CALL_FALTA_ENVIDO',
  'ACCEPT_ENVIDO',
  'REJECT_ENVIDO',
  'DECLARE_FLOR',
  'CON_FLOR_QUIERO',
  'CON_FLOR_ME_ACHICO',
  'CONTRAFLOR',
  'CONTRAFLOR_RESTO',
  'CALL_TRUCO',
  'CALL_RETRUCO',
  'CALL_VALE_CUATRO',
  'ACCEPT_TRUCO',
  'REJECT_TRUCO',
  'GO_TO_MAZO',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isTeamId(value: unknown): value is TeamId {
  return value === 0 || value === 1;
}

export function isRoomTeamSignalId(value: unknown): value is RoomTeamSignalId {
  return typeof value === 'string' && (ROOM_TEAM_SIGNAL_IDS as readonly string[]).includes(value);
}

export function isRoomBotDifficulty(value: unknown): value is RoomBotDifficulty {
  return typeof value === 'string' && (ROOM_BOT_DIFFICULTIES as readonly string[]).includes(value);
}

export function isRoomBotPersonality(value: unknown): value is RoomBotPersonality {
  return typeof value === 'string' && (ROOM_BOT_PERSONALITIES as readonly string[]).includes(value);
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value);
}

/** Uppercases/trims a user-typed code and validates the 4-symbol alphabet. */
export function normalizeRoomCode(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const code = value.trim().toUpperCase();
  return ROOM_CODE_REGEX.test(code) ? code : null;
}

export function parseRoomConfig(value: unknown): RoomConfig | null {
  if (!isRecord(value)) {
    return null;
  }
  const { playerCount, targetScore, withFlor } = value;
  if (playerCount !== 2 && playerCount !== 4 && playerCount !== 6) {
    return null;
  }
  if (targetScore !== 15 && targetScore !== 30) {
    return null;
  }
  if (typeof withFlor !== 'boolean') {
    return null;
  }
  return { playerCount, targetScore, withFlor };
}

/**
 * Parses an untrusted JSON value into a clean engine `Action`
 * (unknown properties are dropped so legality comparison stays exact).
 */
export function parseAction(value: unknown): Action | null {
  if (!isRecord(value) || typeof value.type !== 'string') {
    return null;
  }
  if (value.type === 'START_NEXT_HAND') {
    return { type: 'START_NEXT_HAND' };
  }
  if (!SEATED_ACTION_TYPES.has(value.type)) {
    return null;
  }
  const seatId = value.seatId;
  if (typeof seatId !== 'number' || !Number.isInteger(seatId) || seatId < 0 || seatId > 5) {
    return null;
  }
  if (value.type === 'PLAY_CARD') {
    if (typeof value.cardId !== 'string' || !CARD_ID_REGEX.test(value.cardId)) {
      return null;
    }
    return { type: 'PLAY_CARD', seatId, cardId: value.cardId as CardId };
  }
  return { type: value.type, seatId } as Action;
}
