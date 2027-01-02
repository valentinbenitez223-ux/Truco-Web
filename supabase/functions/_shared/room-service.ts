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
  isRoomBotDifficulty,
  isTeamId,
  isUuid,
  MAX_TEAM_SIGNALS_KEPT,
  normalizeRoomCode,
  parseAction,
  parseRoomConfig,
  RoomActionResponse,
  RoomBotDifficulty,
  RoomBotPersonality,
  RoomBotsResponse,
  RoomCreateResponse,
  RoomJoinResponse,
  RoomLeaveResponse,
  RoomSignalResponse,
  RoomStatus,
  RoomTeamSignal,
} from './engine/protocol.ts';
import {
  advanceBotTurns,
  applyRoomAction,
  botSyntheticUserId,
  buildAbandonEvents,
  buildInitialBotTeamSignalsForHand,
  buildSeatViews,
  buildTeamSignal,
  defaultDisplayName,
  didHandChange,
  generateRoomCode,
  pickSeat,
  RandomBytes,
  resolveBotForSeat,
  roomStatusForState,
  RoomServiceError,
  sanitizeDisplayName,
  seedFromRandomBytes,
  signalRecipientSeats,
  startRoomMatch,
  teamOfSeat,
  TeamSignalsByTeam,
  toLobbySnapshot,
  toSeatViewPayload,
} from './room-logic.ts';
import type {
  RemoveRoomBotOutcome,
  RoomRow,
  RoomSeatRow,
  RoomStore,
  SetRoomBotOutcome,
} from './room-store.ts';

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

function requireSeatIdInRange(rawSeatId: unknown, playerCount: number): SeatId {
  if (
    typeof rawSeatId !== 'number' ||
    !Number.isInteger(rawSeatId) ||
    rawSeatId < 0 ||
    rawSeatId >= playerCount
  ) {
    throw new RoomServiceError('INVALID_REQUEST', 'seatId inválido para esta mesa');
  }
  return rawSeatId as SeatId;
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
  const seat = seats.find((s) => s.user_id === userId && !s.is_bot);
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

async function loadCurrentSignalsByTeam(
  store: RoomStore,
  roomId: string,
  seats: readonly RoomSeatRow[],
): Promise<TeamSignalsByTeam> {
  const team0Seat = seats.find((s) => teamOfSeat(s.seat_id) === 0);
  const team1Seat = seats.find((s) => teamOfSeat(s.seat_id) === 1);
  const [view0, view1] = await Promise.all([
    team0Seat ? store.getSeatView(roomId, team0Seat.seat_id) : Promise.resolve(null),
    team1Seat ? store.getSeatView(roomId, team1Seat.seat_id) : Promise.resolve(null),
  ]);
  const out: Partial<Record<TeamId, readonly RoomTeamSignal[]>> = {};
  if (view0 && view0.team_signals.length > 0) {
    out[0] = view0.team_signals;
  }
  if (view1 && view1.team_signals.length > 0) {
    out[1] = view1.team_signals;
  }
  return out;
}

async function executeStartRoomMatch(
  deps: RoomServiceDeps,
  room: RoomRow,
  seats: readonly RoomSeatRow[],
): Promise<boolean> {
  const seed = seedFromRandomBytes(deps.randomBytes);
  const { state, events } = startRoomMatch(room.config, seed);
  const hasBots = seats.some((s) => Boolean(s.is_bot));
  let finalState = state;
  let finalEvents = events;
  let initialSignals: TeamSignalsByTeam | undefined;

  if (hasBots) {
    const botSignals = buildInitialBotTeamSignalsForHand(state, seats, deps.now(), seed);
    initialSignals = botSignals;
    const botTurnSeed = seedFromRandomBytes(deps.randomBytes);
    const advanced = advanceBotTurns(state, events, seats, botTurnSeed, botSignals);
    finalState = advanced.state;
    finalEvents = advanced.events;
  }

  const commit = await deps.store.commitRoom({
    roomId: room.id,
    expectedVersion: room.version,
    status: roomStatusForState(finalState),
    fullState: finalState,
    views: buildSeatViews(finalState, finalEvents, seats, initialSignals),
    resetSignals: true,
  });
  return commit.ok;
}

/**
 * Starts the match once every seat is taken in all-human rooms. Rooms with at least
 * one bot stay in `WAITING` so the host explicitly triggers `start_match`.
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
    if (seats.some((s) => Boolean(s.is_bot))) {
      return;
    }
    if (await executeStartRoomMatch(deps, room, seats)) {
      return;
    }
  }
}

function mapSetBotOutcome(outcome: SetRoomBotOutcome): void {
  switch (outcome) {
    case 'ok':
      return;
    case 'human_occupied':
      throw new RoomServiceError('ROOM_FULL', 'Esa silla está ocupada por un jugador');
    case 'bots_not_allowed':
      throw new RoomServiceError(
        'INVALID_REQUEST',
        'Los bots por silla sólo están disponibles en mesas 2 vs 2 y 3 vs 3',
      );
    case 'room_not_waiting':
      throw new RoomServiceError('ROOM_NOT_ACTIVE', 'La partida ya comenzó');
    case 'room_not_found':
      throw new RoomServiceError('ROOM_NOT_FOUND', 'La sala no existe');
  }
}

function mapRemoveBotOutcome(outcome: RemoveRoomBotOutcome): void {
  switch (outcome) {
    case 'ok':
      return;
    case 'human_occupied':
      throw new RoomServiceError('INVALID_REQUEST', 'No podés quitar a un jugador humano');
    case 'room_not_waiting':
      throw new RoomServiceError('ROOM_NOT_ACTIVE', 'La partida ya comenzó');
    case 'room_not_found':
      throw new RoomServiceError('ROOM_NOT_FOUND', 'La sala no existe');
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

  const resolvedInitialBots: Array<{
    readonly seatId: SeatId;
    readonly botId: string;
    readonly displayName: string;
    readonly difficulty: RoomBotDifficulty;
    readonly personality: RoomBotPersonality;
  }> = [];

  if (req.initialBots !== undefined) {
    if (!Array.isArray(req.initialBots)) {
      throw new RoomServiceError('INVALID_REQUEST', 'initialBots debe ser una lista');
    }
    if (req.initialBots.length > 0 && config.playerCount <= 2) {
      throw new RoomServiceError(
        'INVALID_REQUEST',
        'Los bots por silla sólo están disponibles en mesas 2 vs 2 y 3 vs 3',
      );
    }
    const seenSeats = new Set<number>();
    const virtualSeats: Array<Pick<RoomSeatRow, 'seat_id' | 'is_bot' | 'bot_id'>> = [];
    for (const rawItem of req.initialBots) {
      const item = asRecord(rawItem);
      const seatId = item.seatId;
      if (
        typeof seatId !== 'number' ||
        !Number.isInteger(seatId) ||
        seatId < 1 ||
        seatId >= config.playerCount
      ) {
        throw new RoomServiceError('INVALID_REQUEST', 'seatId inválido en initialBots');
      }
      if (seenSeats.has(seatId)) {
        throw new RoomServiceError('INVALID_REQUEST', 'seatId duplicado en initialBots');
      }
      seenSeats.add(seatId);
      if (!isRoomBotDifficulty(item.difficulty)) {
        throw new RoomServiceError('INVALID_REQUEST', 'Dificultad de bot inválida');
      }
      if (item.botId !== undefined && item.botId !== null && typeof item.botId !== 'string') {
        throw new RoomServiceError('INVALID_REQUEST', 'botId inválido');
      }
      const resolved = resolveBotForSeat(
        item.difficulty,
        typeof item.botId === 'string' ? item.botId : undefined,
        virtualSeats,
        seatId as SeatId,
        deps.randomBytes,
      );
      resolvedInitialBots.push({
        seatId: seatId as SeatId,
        ...resolved,
      });
      virtualSeats.push({
        seat_id: seatId as SeatId,
        is_bot: true,
        bot_id: resolved.botId,
      });
    }
  }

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
      for (const bot of resolvedInitialBots) {
        const botOutcome = await deps.store.setRoomBot({
          roomId,
          seatId: bot.seatId,
          botUserId: botSyntheticUserId(bot.seatId),
          displayName: bot.displayName,
          botId: bot.botId,
          difficulty: bot.difficulty,
          personality: bot.personality,
        });
        mapSetBotOutcome(botOutcome);
      }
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
    const mine = seats.find((s) => s.user_id === userId && !s.is_bot);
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
// room-bots
// ---------------------------------------------------------------------------

export const manageRoomBots: RoomHandler<RoomBotsResponse> = async (deps, userId, body) => {
  const req = asRecord(body);
  const roomId = requireRoomId(req);
  const op = req.op;
  if (
    op !== 'set_bot' &&
    op !== 'fill_bots' &&
    op !== 'remove_bot' &&
    op !== 'clear_bots' &&
    op !== 'start_match'
  ) {
    throw new RoomServiceError('INVALID_REQUEST', 'Operación de bots inválida');
  }

  const room = await loadRoom(deps.store, roomId);
  const { seats, seat } = await requireMembership(deps.store, room, userId);

  if (room.host_user_id !== userId) {
    throw new RoomServiceError(
      'UNAUTHORIZED',
      'Sólo el anfitrión de la sala puede configurar los bots o iniciar la partida',
      { httpStatus: 403 },
    );
  }
  if (room.config.playerCount <= 2) {
    throw new RoomServiceError(
      'INVALID_REQUEST',
      'Los bots por silla sólo están disponibles en mesas 2 vs 2 y 3 vs 3',
    );
  }
  if (room.competition_id) {
    throw new RoomServiceError(
      'INVALID_REQUEST',
      'No se pueden agregar bots en salas privadas de torneo o liga',
    );
  }
  if (room.status !== 'WAITING') {
    throw new RoomServiceError('ROOM_NOT_ACTIVE', `La sala está en estado ${room.status}`);
  }

  switch (op) {
    case 'set_bot': {
      const seatId = requireSeatIdInRange(req.seatId, room.config.playerCount);
      if (!isRoomBotDifficulty(req.difficulty)) {
        throw new RoomServiceError('INVALID_REQUEST', 'Dificultad de bot inválida');
      }
      if (req.botId !== undefined && req.botId !== null && typeof req.botId !== 'string') {
        throw new RoomServiceError('INVALID_REQUEST', 'botId inválido');
      }
      const occupant = seats.find((s) => s.seat_id === seatId);
      if (occupant && !occupant.is_bot) {
        throw new RoomServiceError('ROOM_FULL', 'Esa silla está ocupada por un jugador');
      }
      const resolved = resolveBotForSeat(
        req.difficulty,
        typeof req.botId === 'string' ? req.botId : undefined,
        seats,
        seatId,
        deps.randomBytes,
      );
      const outcome = await deps.store.setRoomBot({
        roomId,
        seatId,
        botUserId: botSyntheticUserId(seatId),
        displayName: resolved.displayName,
        botId: resolved.botId,
        difficulty: resolved.difficulty,
        personality: resolved.personality,
      });
      mapSetBotOutcome(outcome);
      const updatedRoom = await loadRoom(deps.store, roomId);
      const updatedSeats = await deps.store.listSeats(roomId);
      return { room: toLobbySnapshot(updatedRoom, updatedSeats), view: null };
    }

    case 'fill_bots': {
      if (!isRoomBotDifficulty(req.difficulty)) {
        throw new RoomServiceError('INVALID_REQUEST', 'Dificultad de bot inválida');
      }
      let teamFilter: TeamId | undefined;
      if (req.teamId !== undefined && req.teamId !== null) {
        if (!isTeamId(req.teamId)) {
          throw new RoomServiceError('INVALID_REQUEST', 'teamId inválido');
        }
        teamFilter = req.teamId;
      }

      const currentSeats = seats.slice();
      const occupiedSeatIds = new Set(currentSeats.map((s) => s.seat_id));
      for (let seatId = 0; seatId < room.config.playerCount; seatId += 1) {
        if (occupiedSeatIds.has(seatId)) {
          continue;
        }
        if (teamFilter !== undefined && teamOfSeat(seatId) !== teamFilter) {
          continue;
        }
        const resolved = resolveBotForSeat(
          req.difficulty,
          undefined,
          currentSeats,
          seatId as SeatId,
          deps.randomBytes,
        );
        const outcome = await deps.store.setRoomBot({
          roomId,
          seatId: seatId as SeatId,
          botUserId: botSyntheticUserId(seatId as SeatId),
          displayName: resolved.displayName,
          botId: resolved.botId,
          difficulty: resolved.difficulty,
          personality: resolved.personality,
        });
        if (outcome === 'ok') {
          currentSeats.push({
            room_id: roomId,
            seat_id: seatId as SeatId,
            user_id: botSyntheticUserId(seatId as SeatId),
            display_name: resolved.displayName,
            connected: true,
            last_seen_at: deps.now(),
            is_bot: true,
            bot_id: resolved.botId,
            bot_difficulty: resolved.difficulty,
            bot_personality: resolved.personality,
          });
        } else if (outcome !== 'human_occupied') {
          mapSetBotOutcome(outcome);
        }
      }
      const updatedRoom = await loadRoom(deps.store, roomId);
      const updatedSeats = await deps.store.listSeats(roomId);
      return { room: toLobbySnapshot(updatedRoom, updatedSeats), view: null };
    }

    case 'remove_bot': {
      const seatId = requireSeatIdInRange(req.seatId, room.config.playerCount);
      const outcome = await deps.store.removeRoomBot(roomId, seatId);
      mapRemoveBotOutcome(outcome);
      const updatedRoom = await loadRoom(deps.store, roomId);
      const updatedSeats = await deps.store.listSeats(roomId);
      return { room: toLobbySnapshot(updatedRoom, updatedSeats), view: null };
    }

    case 'clear_bots': {
      const outcome = await deps.store.removeRoomBot(roomId, null);
      mapRemoveBotOutcome(outcome);
      const updatedRoom = await loadRoom(deps.store, roomId);
      const updatedSeats = await deps.store.listSeats(roomId);
      return { room: toLobbySnapshot(updatedRoom, updatedSeats), view: null };
    }

    case 'start_match': {
      for (let attempt = 0; attempt < MAX_START_ATTEMPTS; attempt += 1) {
        const latestRoom = attempt === 0 ? room : await loadRoom(deps.store, roomId);
        if (latestRoom.status !== 'WAITING') {
          throw new RoomServiceError(
            'ROOM_NOT_ACTIVE',
            `La sala está en estado ${latestRoom.status}`,
          );
        }
        const latestSeats = await deps.store.listSeats(roomId);
        if (latestSeats.length < latestRoom.config.playerCount) {
          throw new RoomServiceError(
            'INVALID_REQUEST',
            'Faltan jugadores o bots para completar la mesa',
          );
        }
        const committed = await executeStartRoomMatch(deps, latestRoom, latestSeats);
        if (committed) {
          const updatedRoom = await loadRoom(deps.store, roomId);
          const updatedSeats = await deps.store.listSeats(roomId);
          const viewRow = await deps.store.getSeatView(roomId, seat.seat_id);
          return {
            room: toLobbySnapshot(updatedRoom, updatedSeats),
            view: viewRow ? toSeatViewPayload(viewRow) : null,
          };
        }
      }
      throw new RoomServiceError('VERSION_CONFLICT', 'La sala cambió al iniciar, reintentá');
    }
  }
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
    const hasBots = seats.some((s) => Boolean(s.is_bot));
    const handChanged = didHandChange(state, result.state);

    let finalState = result.state;
    let finalEvents = result.events;
    let nextSignalsByTeam: TeamSignalsByTeam | undefined;

    if (hasBots) {
      let signalsForBots: TeamSignalsByTeam;
      if (handChanged) {
        const signalSeed = seedFromRandomBytes(deps.randomBytes);
        signalsForBots = buildInitialBotTeamSignalsForHand(
          result.state,
          seats,
          deps.now(),
          signalSeed,
        );
        nextSignalsByTeam = signalsForBots;
      } else if (room.config.playerCount > 2 && result.state.handMode !== 'PICA_PICA') {
        signalsForBots = await loadCurrentSignalsByTeam(deps.store, roomId, seats);
      } else {
        signalsForBots = {};
      }

      const botTurnSeed = seedFromRandomBytes(deps.randomBytes);
      const advanced = advanceBotTurns(
        result.state,
        result.events,
        seats,
        botTurnSeed,
        signalsForBots,
      );
      finalState = advanced.state;
      finalEvents = advanced.events;
    }

    const views = buildSeatViews(finalState, finalEvents, seats, nextSignalsByTeam);
    const status = roomStatusForState(finalState);
    const commit = await deps.store.commitRoom({
      roomId,
      expectedVersion: room.version,
      status,
      fullState: finalState,
      views,
      resetSignals: handChanged,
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
            state: finalState,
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
        ...(own.team_signals && own.team_signals.length > 0 ? { teamSignals: own.team_signals } : {}),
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
        abandonedBySeatId: seat.seat_id,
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
