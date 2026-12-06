/**
 * Orchestration of the five room Edge Functions over the `RoomStore` contract.
 *
 * Pure TypeScript (no Deno / DOM globals): randomness, ids and clock are injected,
 * so the exact same code runs in Supabase Edge Functions and in Vitest with an
 * in-memory store. Every handler receives the *verified* `userId` (from
 * `auth.getUser()`) and the untrusted JSON body, and either returns a typed
 * response or throws `RoomServiceError`.
 */
import type { MatchState, SeatId, TeamId } from './engine/index.ts';
import {
  isTeamId,
  isUuid,
  MAX_TEAM_SIGNALS_KEPT,
  normalizeRoomCode,
  parseAction,
  parseRoomConfig,
  RoomActionResponse,
  RoomCreateResponse,
  RoomJoinResponse,
  RoomLeaveResponse,
  RoomSignalResponse,
  RoomStatus,
} from './engine/protocol.ts';
import {
  applyRoomAction,
  buildAbandonEvents,
  buildSeatViews,
  buildTeamSignal,
  defaultDisplayName,
  didHandChange,
  generateRoomCode,
  pickSeat,
  RandomBytes,
  roomStatusForState,
  RoomServiceError,
  sanitizeDisplayName,
  seedFromRandomBytes,
  signalRecipientSeats,
  startRoomMatch,
  toLobbySnapshot,
  toSeatViewPayload,
} from './room-logic.ts';
import type { RoomRow, RoomSeatRow, RoomStore } from './room-store.ts';

export interface RoomCompetitionSettlement {
  readonly competitionId: string;
  readonly matchId: string;
  readonly roomId: string;
  readonly seats: readonly RoomSeatRow[];
  readonly state: MatchState;
  readonly status: Extract<RoomStatus, 'FINISHED' | 'ABANDONED'>;
  readonly abandonedBySeatId?: SeatId;
}

export interface RoomServiceDeps {
  readonly store: RoomStore;
  /** Cryptographically secure bytes in production (`crypto.getRandomValues`). */
  readonly randomBytes: RandomBytes;
  /** UUID generator in production (`crypto.randomUUID`). */
  readonly generateId: () => string;
  /** ISO-8601 timestamp. */
  readonly now: () => string;
  /** Optional hook triggered when a competition-linked room ends or is abandoned. */
  readonly onRoomSettled?: (settlement: RoomCompetitionSettlement) => Promise<void>;
}

export type RoomHandler<R> = (deps: RoomServiceDeps, userId: string, body: unknown) => Promise<R>;

const MAX_CODE_ATTEMPTS = 12;
const MAX_JOIN_ATTEMPTS = 8;
const MAX_START_ATTEMPTS = 3;
const MAX_COMMIT_ATTEMPTS = 3;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function asRecord(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new RoomServiceError('INVALID_REQUEST', 'El cuerpo debe ser un objeto JSON');
  }
  return body as Record<string, unknown>;
}

function requireRoomId(req: Record<string, unknown>): string {
  if (!isUuid(req.roomId)) {
    throw new RoomServiceError('INVALID_REQUEST', 'roomId inválido');
  }
  return req.roomId.toLowerCase();
}

async function loadRoom(store: RoomStore, roomId: string): Promise<RoomRow> {
  const room = await store.findRoomById(roomId);
  if (!room) {
    throw new RoomServiceError('ROOM_NOT_FOUND', 'La sala no existe');
  }
  return room;
}

async function requireMembership(
  store: RoomStore,
  room: RoomRow,
  userId: string,
): Promise<{ readonly seats: readonly RoomSeatRow[]; readonly seat: RoomSeatRow }> {
  const seats = await store.listSeats(room.id);
  const seat = seats.find((s) => s.user_id === userId);
  if (!seat) {
    throw new RoomServiceError('UNAUTHORIZED', 'No pertenecés a esta sala', { httpStatus: 403 });
  }
  return { seats, seat };
}

function requirePlayingState(room: RoomRow) {
  if (room.status !== 'PLAYING') {
    throw new RoomServiceError('ROOM_NOT_ACTIVE', `La sala está en estado ${room.status}`);
  }
  if (!room.full_state) {
    throw new RoomServiceError('INTERNAL_ERROR', 'La sala no tiene estado de partida');
  }
  return room.full_state;
}

async function buildJoinResponse(
  store: RoomStore,
  roomId: string,
  seatId: SeatId,
  reconnected: boolean,
): Promise<RoomJoinResponse> {
  const room = await loadRoom(store, roomId);
  const seats = await store.listSeats(roomId);
  const viewRow = room.status === 'WAITING' ? null : await store.getSeatView(roomId, seatId);
  return {
    room: toLobbySnapshot(room, seats),
    seatId,
    reconnected,
    view: viewRow ? toSeatViewPayload(viewRow) : null,
  };
}

/**
 * Starts the match once every seat is taken. Idempotent and race-safe: the
 * commit is a CAS on `rooms.version`, so only one concurrent joiner wins and the
 * others observe `PLAYING` on re-read.
 */
async function maybeStartMatch(deps: RoomServiceDeps, roomId: string): Promise<void> {
  for (let attempt = 0; attempt < MAX_START_ATTEMPTS; attempt += 1) {
    const room = await deps.store.findRoomById(roomId);
    if (!room || room.status !== 'WAITING') {
      return;
    }
    const seats = await deps.store.listSeats(roomId);
    if (seats.length < room.config.playerCount) {
      return;
    }
    const seed = seedFromRandomBytes(deps.randomBytes);
    const { state, events } = startRoomMatch(room.config, seed);
    const commit = await deps.store.commitRoom({
      roomId,
      expectedVersion: room.version,
      status: 'PLAYING',
      fullState: state,
      views: buildSeatViews(state, events, seats),
      resetSignals: true,
    });
    if (commit.ok) {
      return;
    }
  }
}

// ---------------------------------------------------------------------------
// room-create
// ---------------------------------------------------------------------------

export const createRoom: RoomHandler<RoomCreateResponse> = async (deps, userId, body) => {
  const req = asRecord(body);
  const config = parseRoomConfig(req.config);
  if (!config) {
    throw new RoomServiceError(
      'INVALID_REQUEST',
      'Configuración inválida (playerCount 2|4|6, targetScore 15|30, withFlor boolean)',
    );
  }
  const hostDisplayName = sanitizeDisplayName(req.displayName, defaultDisplayName(0));
  const roomId = deps.generateId();

  for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt += 1) {
    const code = generateRoomCode(deps.randomBytes);
    const outcome = await deps.store.createRoomWithHost({
      roomId,
      code,
      config,
      hostUserId: userId,
      hostDisplayName,
    });
    if (outcome === 'ok') {
      const room = await loadRoom(deps.store, roomId);
      const seats = await deps.store.listSeats(roomId);
      return { room: toLobbySnapshot(room, seats), seatId: 0 };
    }
  }
  throw new RoomServiceError('INTERNAL_ERROR', 'No se pudo generar un código de sala libre');
};

// ---------------------------------------------------------------------------
// room-join
// ---------------------------------------------------------------------------

export const joinRoom: RoomHandler<RoomJoinResponse> = async (deps, userId, body) => {
  const req = asRecord(body);
  const code = normalizeRoomCode(req.code);
  if (!code) {
    throw new RoomServiceError('INVALID_REQUEST', 'Código de sala inválido');
  }
  let preferredTeam: TeamId | undefined;
  if (req.preferredTeam !== undefined && req.preferredTeam !== null) {
    if (!isTeamId(req.preferredTeam)) {
      throw new RoomServiceError('INVALID_REQUEST', 'preferredTeam debe ser 0 o 1');
    }
    preferredTeam = req.preferredTeam;
  }

  const found = await deps.store.findRoomByCode(code);
  if (!found) {
    throw new RoomServiceError('ROOM_NOT_FOUND', 'No existe una sala con ese código');
  }

  for (let attempt = 0; attempt < MAX_JOIN_ATTEMPTS; attempt += 1) {
    const room = attempt === 0 ? found : await loadRoom(deps.store, found.id);
    const seats = await deps.store.listSeats(room.id);

    // Idempotent reconnection: same auth.uid() always gets the same seat back.
    const mine = seats.find((s) => s.user_id === userId);
    if (mine) {
      if (!mine.connected) {
        await deps.store.setSeatConnection(room.id, userId, true);
      }
      if (room.status === 'WAITING') {
        await maybeStartMatch(deps, room.id); // self-heals an interrupted start
      }
      return buildJoinResponse(deps.store, room.id, mine.seat_id, true);
    }

    if (
      room.allowed_user_ids &&
      room.allowed_user_ids.length > 0 &&
      !room.allowed_user_ids.some((id) => id.toLowerCase() === userId.toLowerCase())
    ) {
      throw new RoomServiceError(
        'UNAUTHORIZED',
        'Esta mesa es privada para los jugadores asignados al cruce',
        { httpStatus: 403 },
      );
    }

    if (room.status === 'PLAYING') {
      throw new RoomServiceError('ROOM_FULL', 'La partida ya empezó');
    }
    if (room.status !== 'WAITING') {
      throw new RoomServiceError('ROOM_NOT_ACTIVE', `La sala está en estado ${room.status}`);
    }

    const seatId = pickSeat(
      room.config.playerCount,
      seats.map((s) => s.seat_id),
      preferredTeam,
    );
    if (seatId === null) {
      throw new RoomServiceError('ROOM_FULL', 'La sala está completa');
    }

    const outcome = await deps.store.joinSeat({
      roomId: room.id,
      seatId,
      userId,
      displayName: sanitizeDisplayName(req.displayName, defaultDisplayName(seatId)),
    });

    switch (outcome) {
      case 'ok':
        await maybeStartMatch(deps, room.id);
        return buildJoinResponse(deps.store, room.id, seatId, false);
      case 'room_full':
        throw new RoomServiceError('ROOM_FULL', 'La sala está completa');
      case 'room_not_found':
        throw new RoomServiceError('ROOM_NOT_FOUND', 'La sala no existe');
      case 'seat_taken':
      case 'already_seated':
      case 'room_not_waiting':
        continue; // re-read and decide again (race with another joiner)
    }
  }
  throw new RoomServiceError('VERSION_CONFLICT', 'La sala cambió demasiado rápido, reintentá');
};

// ---------------------------------------------------------------------------
// room-action
// ---------------------------------------------------------------------------

export const submitAction: RoomHandler<RoomActionResponse> = async (deps, userId, body) => {
  const req = asRecord(body);
  const roomId = requireRoomId(req);
  const action = parseAction(req.action);
  if (!action) {
    throw new RoomServiceError('INVALID_REQUEST', 'Acción inválida');
  }
  let expectedVersion: number | undefined;
  if (req.expectedVersion !== undefined && req.expectedVersion !== null) {
    if (
      typeof req.expectedVersion !== 'number' ||
      !Number.isInteger(req.expectedVersion) ||
      req.expectedVersion < 0
    ) {
      throw new RoomServiceError('INVALID_REQUEST', 'expectedVersion inválida');
    }
    expectedVersion = req.expectedVersion;
  }

  for (let attempt = 0; attempt < MAX_COMMIT_ATTEMPTS; attempt += 1) {
    const room = await loadRoom(deps.store, roomId);
    const { seats, seat } = await requireMembership(deps.store, room, userId);
    const state = requirePlayingState(room);
    if (expectedVersion !== undefined && room.version !== expectedVersion) {
      throw new RoomServiceError('VERSION_CONFLICT', 'La sala avanzó; resincronizá', {
        currentVersion: room.version,
      });
    }

    const result = applyRoomAction(state, seat.seat_id, action);
    const views = buildSeatViews(result.state, result.events, seats);
    const status = roomStatusForState(result.state);
    const commit = await deps.store.commitRoom({
      roomId,
      expectedVersion: room.version,
      status,
      fullState: result.state,
      views,
      resetSignals: didHandChange(state, result.state),
      actor: { userId, connected: true },
    });

    if (commit.ok) {
      if (
        status === 'FINISHED' &&
        room.competition_id &&
        room.competition_match_id &&
        deps.onRoomSettled
      ) {
        try {
          await deps.onRoomSettled({
            competitionId: room.competition_id,
            matchId: room.competition_match_id,
            roomId,
            seats,
            state: result.state,
            status: 'FINISHED',
          });
        } catch {
          // Self-healing `get` reconciles if inline settlement fails
        }
      }
      const own = views.find((v) => v.seat_id === seat.seat_id);
      if (!own) {
        throw new RoomServiceError('INTERNAL_ERROR', 'Vista propia inexistente');
      }
      return {
        roomId,
        status,
        version: commit.version,
        observation: own.observation,
        events: own.last_events,
      };
    }

    if (expectedVersion !== undefined) {
      const latest = await deps.store.findRoomById(roomId);
      throw new RoomServiceError('VERSION_CONFLICT', 'Otra acción se aplicó antes; resincronizá', {
        currentVersion: latest?.version ?? room.version + 1,
      });
    }
    // No client version: retry against the freshest state (legality re-validated).
  }
  throw new RoomServiceError('VERSION_CONFLICT', 'Demasiada contención en la sala, reintentá');
};

// ---------------------------------------------------------------------------
// room-signal
// ---------------------------------------------------------------------------

export const sendSignal: RoomHandler<RoomSignalResponse> = async (deps, userId, body) => {
  const req = asRecord(body);
  const roomId = requireRoomId(req);
  const room = await loadRoom(deps.store, roomId);
  const { seat } = await requireMembership(deps.store, room, userId);
  const state = requirePlayingState(room);

  const ownView = await deps.store.getSeatView(roomId, seat.seat_id);
  const signal = buildTeamSignal(state, seat.seat_id, req.signal, deps.now(), ownView?.team_signals ?? []);
  const recipientSeatIds = signalRecipientSeats(room.config.playerCount, seat.seat_id);
  await deps.store.appendTeamSignal({
    roomId,
    senderSeatId: seat.seat_id,
    recipientSeatIds,
    signal,
    maxKept: MAX_TEAM_SIGNALS_KEPT,
  });
  return { signal, recipientSeatIds };
};

// ---------------------------------------------------------------------------
// room-leave
// ---------------------------------------------------------------------------

export const leaveRoom: RoomHandler<RoomLeaveResponse> = async (deps, userId, body) => {
  const req = asRecord(body);
  const roomId = requireRoomId(req);

  for (let attempt = 0; attempt < MAX_COMMIT_ATTEMPTS; attempt += 1) {
    const room = await loadRoom(deps.store, roomId);
    const { seats, seat } = await requireMembership(deps.store, room, userId);

    if (room.status === 'WAITING') {
      const out = await deps.store.leaveLobby(roomId, userId);
      if (out.status === 'PLAYING') {
        continue; // the match started concurrently: handle as an in-game abandonment
      }
      return {
        roomId,
        status: out.status,
        outcome: out.status === 'ABANDONED' ? 'ROOM_CLOSED' : 'LEFT_LOBBY',
      };
    }

    if (room.status === 'PLAYING') {
      const state = requirePlayingState(room);
      const commit = await deps.store.commitRoom({
        roomId,
        expectedVersion: room.version,
        status: 'ABANDONED',
        fullState: state,
        views: buildSeatViews(state, buildAbandonEvents(seat.seat_id), seats),
        resetSignals: false,
        actor: { userId, connected: false },
      });
      if (commit.ok) {
        if (room.competition_id && room.competition_match_id && deps.onRoomSettled) {
          try {
            await deps.onRoomSettled({
              competitionId: room.competition_id,
              matchId: room.competition_match_id,
              roomId,
              seats,
              state,
              status: 'ABANDONED',
              abandonedBySeatId: seat.seat_id,
            });
          } catch {
            // Self-healing `get` reconciles if inline settlement fails
          }
        }
        return { roomId, status: 'ABANDONED', outcome: 'MATCH_ABANDONED' };
      }
      continue;
    }

    // FINISHED / ABANDONED: only presence changes.
    await deps.store.setSeatConnection(roomId, userId, false);
    return { roomId, status: room.status, outcome: 'ALREADY_CLOSED' };
  }
  throw new RoomServiceError('VERSION_CONFLICT', 'La sala cambió demasiado rápido, reintentá');
};
