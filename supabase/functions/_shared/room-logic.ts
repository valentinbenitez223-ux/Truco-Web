/**
 * Pure multiplayer room rules (Node/Vitest + Deno compatible, no I/O).
 *
 * - Room config -> engine `RulesConfig` (always `trucoResponderMode: 'team_pie'`).
 * - Seat assignment `0..N-1` with optional team preference (`seatId % 2`).
 * - Per-seat projections built ONLY through `toPlayerObservation` (Zero-Cheating).
 * - Server-side action validation (impersonation / turn / legality).
 * - Team signal validation and teammate-only fan-out.
 *
 * Randomness is injected (`randomBytes`) so this module stays deterministic in tests;
 * Edge Functions pass `crypto.getRandomValues`.
 */
import {
  Action,
  applyAction,
  createMatch,
  DEFAULT_RULES_CONFIG,
  getLegalActions,
  IllegalActionError,
  MatchState,
  PlayerObservation,
  RulesConfig,
  SeatId,
  TeamId,
  toPlayerObservation,
  TransitionResult,
} from './engine/index.ts';
import {
  DISPLAY_NAME_MAX_LENGTH,
  isRoomTeamSignalId,
  MAX_SIGNALS_PER_SEAT_PER_HAND,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  ROOM_ERROR_HTTP_STATUS,
  RoomConfig,
  RoomErrorCode,
  RoomErrorPayload,
  RoomEvent,
  RoomLobbySnapshot,
  RoomSeatViewPayload,
  RoomStatus,
  RoomTeamSignal,
} from './engine/protocol.ts';
import type { RoomRow, RoomSeatRow, RoomSeatViewRow, SeatViewWrite } from './room-store.ts';

export type RandomBytes = (length: number) => Uint8Array;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class RoomServiceError extends Error {
  public readonly code: RoomErrorCode;
  public readonly httpStatus: number;
  public readonly currentVersion: number | undefined;

  public constructor(
    code: RoomErrorCode,
    message: string,
    options: { readonly httpStatus?: number; readonly currentVersion?: number } = {},
  ) {
    super(message);
    this.name = 'RoomServiceError';
    this.code = code;
    this.httpStatus = options.httpStatus ?? ROOM_ERROR_HTTP_STATUS[code];
    this.currentVersion = options.currentVersion;
  }

  public toPayload(): RoomErrorPayload {
    return this.currentVersion === undefined
      ? { code: this.code, message: this.message }
      : { code: this.code, message: this.message, currentVersion: this.currentVersion };
  }
}

// ---------------------------------------------------------------------------
// Config, codes, seeds and names
// ---------------------------------------------------------------------------

/** Server-authoritative rules: clients only choose playerCount/targetScore/withFlor. */
export function buildRulesConfig(config: RoomConfig): RulesConfig {
  return {
    ...DEFAULT_RULES_CONFIG,
    playerCount: config.playerCount,
    targetScore: config.targetScore,
    withFlor: config.withFlor,
    trucoResponderMode: 'team_pie',
  };
}

/** 4 symbols from a 32-char alphabet: `byte & 31` is unbiased. */
export function generateRoomCode(randomBytes: RandomBytes): string {
  const bytes = randomBytes(ROOM_CODE_LENGTH);
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
    const byte = bytes[i] ?? 0;
    code += ROOM_CODE_ALPHABET.charAt(byte & 31);
  }
  return code;
}

/** Turns 4 cryptographic bytes into an unsigned 32-bit Mulberry32 seed. */
export function seedFromRandomBytes(randomBytes: RandomBytes): number {
  const b = randomBytes(4);
  return (((b[0] ?? 0) << 24) | ((b[1] ?? 0) << 16) | ((b[2] ?? 0) << 8) | (b[3] ?? 0)) >>> 0;
}

// Control chars, zero-width chars, bidi overrides/isolates and BOM.
const INVISIBLE_CHARS_REGEX =
  /[\u0000-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u2028-\u202E\u2060-\u2069\uFEFF]/g;

/**
 * Plain-text display name: no HTML tags, no HTML-significant characters,
 * no invisible/bidi characters, collapsed whitespace, max 24 code points.
 */
export function sanitizeDisplayName(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') {
    return fallback;
  }
  const cleaned = raw
    .normalize('NFKC')
    .replace(/<[^>]*>?/g, ' ')
    .replace(INVISIBLE_CHARS_REGEX, '')
    .replace(/[<>&"'`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const clipped = Array.from(cleaned).slice(0, DISPLAY_NAME_MAX_LENGTH).join('').trim();
  return clipped.length > 0 ? clipped : fallback;
}

export function defaultDisplayName(seatId: SeatId): string {
  return `Jugador ${seatId + 1}`;
}

// ---------------------------------------------------------------------------
// Seats and teams
// ---------------------------------------------------------------------------

export function teamOfSeat(seatId: SeatId): TeamId {
  return (((seatId % 2) + 2) % 2) as TeamId;
}

/**
 * Lowest free seat in `0..playerCount-1`. In 2v2/3v3 a team preference picks the
 * lowest free seat of that team (`seatId % 2 === team`), falling back to any free seat.
 */
export function pickSeat(
  playerCount: RoomConfig['playerCount'],
  occupiedSeatIds: readonly SeatId[],
  preferredTeam?: TeamId,
): SeatId | null {
  const occupied = new Set(occupiedSeatIds);
  const free: SeatId[] = [];
  for (let seatId = 0; seatId < playerCount; seatId += 1) {
    if (!occupied.has(seatId)) {
      free.push(seatId);
    }
  }
  if (free.length === 0) {
    return null;
  }
  if (playerCount > 2 && preferredTeam !== undefined) {
    const preferred = free.find((seatId) => teamOfSeat(seatId) === preferredTeam);
    if (preferred !== undefined) {
      return preferred;
    }
  }
  return free[0] ?? null;
}

export function toLobbySnapshot(room: RoomRow, seats: readonly RoomSeatRow[]): RoomLobbySnapshot {
  return {
    roomId: room.id,
    code: room.code,
    status: room.status,
    config: { ...room.config },
    version: room.version,
    seats: seats
      .slice()
      .sort((a, b) => a.seat_id - b.seat_id)
      .map((seat) => ({
        seatId: seat.seat_id,
        teamId: teamOfSeat(seat.seat_id),
        displayName: seat.display_name,
        connected: seat.connected,
        isHost: seat.user_id === room.host_user_id,
      })),
  };
}

// ---------------------------------------------------------------------------
// Match lifecycle and per-seat projections (Zero-Cheating)
// ---------------------------------------------------------------------------

export function startRoomMatch(config: RoomConfig, seed: number): TransitionResult {
  return createMatch(buildRulesConfig(config), seed >>> 0);
}

function toPlainJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Observation of ONE seat, produced exclusively by the engine projection. */
export function projectObservation(state: MatchState, seatId: SeatId): PlayerObservation {
  return toPlainJson(toPlayerObservation(state, seatId));
}

/** Domain events are public by construction; copied to plain JSON for persistence. */
export function projectEventsForSeat(events: readonly RoomEvent[]): RoomEvent[] {
  return toPlainJson(events.slice());
}

/** Builds the `N` rows of `room_seat_views` for the current state. */
export function buildSeatViews(
  state: MatchState,
  events: readonly RoomEvent[],
  seats: readonly Pick<RoomSeatRow, 'seat_id' | 'user_id'>[],
): SeatViewWrite[] {
  const views: SeatViewWrite[] = [];
  for (let seatId = 0; seatId < state.config.playerCount; seatId += 1) {
    const seat = seats.find((s) => s.seat_id === seatId);
    if (!seat) {
      throw new RoomServiceError('INTERNAL_ERROR', `Seat ${seatId} has no owner`);
    }
    views.push({
      seat_id: seatId,
      user_id: seat.user_id,
      observation: projectObservation(state, seatId),
      last_events: projectEventsForSeat(events),
    });
  }
  return views;
}

export function toSeatViewPayload(row: RoomSeatViewRow): RoomSeatViewPayload {
  return {
    roomId: row.room_id,
    seatId: row.seat_id,
    version: row.version,
    observation: row.observation,
    lastEvents: row.last_events,
    teamSignals: row.team_signals,
  };
}

export function roomStatusForState(state: MatchState): RoomStatus {
  return state.phase === 'MATCH_OVER' ? 'FINISHED' : 'PLAYING';
}

function actionsMatch(a: Action, b: Action): boolean {
  if (a.type !== b.type) {
    return false;
  }
  const seatA = 'seatId' in a ? a.seatId : undefined;
  const seatB = 'seatId' in b ? b.seatId : undefined;
  const cardA = a.type === 'PLAY_CARD' ? a.cardId : undefined;
  const cardB = b.type === 'PLAY_CARD' ? b.cardId : undefined;
  return seatA === seatB && cardA === cardB;
}

/**
 * Server-side guard before touching the engine:
 * 1. `UNAUTHORIZED` if the action impersonates another seat.
 * 2. `NOT_YOUR_TURN` if the engine offers no action to this seat right now.
 * 3. `ILLEGAL_ACTION` if the seat may act but not with this action.
 */
export function validateRoomAction(state: MatchState, callerSeatId: SeatId, action: Action): void {
  if ('seatId' in action && action.seatId !== callerSeatId) {
    throw new RoomServiceError('UNAUTHORIZED', 'No podés actuar en nombre de otro asiento', {
      httpStatus: 403,
    });
  }
  const legal = getLegalActions(state);
  if (action.type === 'START_NEXT_HAND') {
    if (!legal.some((candidate) => candidate.type === 'START_NEXT_HAND')) {
      throw new RoomServiceError('ILLEGAL_ACTION', 'La mano todavía no terminó');
    }
    return;
  }
  const seatCanAct = legal.some((candidate) => 'seatId' in candidate && candidate.seatId === callerSeatId);
  if (!seatCanAct) {
    throw new RoomServiceError('NOT_YOUR_TURN', 'No es tu turno');
  }
  if (!legal.some((candidate) => actionsMatch(candidate, action))) {
    throw new RoomServiceError('ILLEGAL_ACTION', `La acción ${action.type} no es legal ahora`);
  }
}

/** Validates and applies an action through the single source of truth (`src/engine`). */
export function applyRoomAction(state: MatchState, callerSeatId: SeatId, action: Action): TransitionResult {
  if (state.phase === 'MATCH_OVER') {
    throw new RoomServiceError('ROOM_NOT_ACTIVE', 'La partida ya terminó');
  }
  validateRoomAction(state, callerSeatId, action);
  try {
    return applyAction(state, action);
  } catch (err) {
    if (err instanceof IllegalActionError) {
      throw new RoomServiceError('ILLEGAL_ACTION', err.message);
    }
    throw err;
  }
}

/** Events announcing a controlled abandonment (the leaver's team forfeits). */
export function buildAbandonEvents(leaverSeatId: SeatId): RoomEvent[] {
  return [
    {
      type: 'ROOM_ABANDONED',
      bySeatId: leaverSeatId,
      winnerTeam: teamOfSeat(leaverSeatId) === 0 ? 1 : 0,
    },
  ];
}

export function didHandChange(before: MatchState, after: MatchState): boolean {
  return before.handNumber !== after.handNumber;
}

// ---------------------------------------------------------------------------
// Team signals (exclusive per side: seatId % 2)
// ---------------------------------------------------------------------------

/** Teammates of the sender (including the sender) — never the rival side. */
export function signalRecipientSeats(
  playerCount: RoomConfig['playerCount'],
  senderSeatId: SeatId,
): SeatId[] {
  const team = teamOfSeat(senderSeatId);
  const recipients: SeatId[] = [];
  for (let seatId = 0; seatId < playerCount; seatId += 1) {
    if (teamOfSeat(seatId) === team) {
      recipients.push(seatId);
    }
  }
  return recipients;
}

export function canSeatSeeSignal(viewerSeatId: SeatId, signal: RoomTeamSignal): boolean {
  return teamOfSeat(viewerSeatId) === signal.teamId && teamOfSeat(signal.seatId) === signal.teamId;
}

export function buildTeamSignal(
  state: MatchState,
  senderSeatId: SeatId,
  rawSignal: unknown,
  sentAt: string,
  priorSignals: readonly RoomTeamSignal[],
): RoomTeamSignal {
  if (state.config.playerCount <= 2) {
    throw new RoomServiceError('INVALID_REQUEST', 'Las señas sólo existen en 2v2 y 3v3');
  }
  if (!isRoomTeamSignalId(rawSignal)) {
    throw new RoomServiceError('INVALID_REQUEST', 'Seña desconocida');
  }
  if (state.phase === 'MATCH_OVER') {
    throw new RoomServiceError('ROOM_NOT_ACTIVE', 'La partida ya terminó');
  }
  if (state.handMode === 'PICA_PICA') {
    throw new RoomServiceError('INVALID_REQUEST', 'No hay señas durante el pica-pica');
  }
  const sentThisHand = priorSignals.filter(
    (s) => s.seatId === senderSeatId && s.handNumber === state.handNumber,
  ).length;
  if (sentThisHand >= MAX_SIGNALS_PER_SEAT_PER_HAND) {
    throw new RoomServiceError('RATE_LIMITED', 'Demasiadas señas en esta mano');
  }
  return {
    seatId: senderSeatId,
    teamId: teamOfSeat(senderSeatId),
    signal: rawSignal,
    handNumber: state.handNumber,
    sentAt,
  };
}
