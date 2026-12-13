/**
 * Server-authoritative orchestration for `competition-api` and room settlement.
 *
 * Pure TypeScript over `CompetitionStore` & `RoomStore` (no Deno / DOM globals).
 */
import {
  getOnlineBotById,
  isCompetitionKind,
  OnlineBotMatchLaunchInfo,
  OnlineCompetitionMatch,
  OnlineCompetitionSnapshot,
  OnlineCompetitionState,
  OnlineLeagueBotSelection,
  parseCompetitionConfig,
  parseLeagueBotSelections,
} from './engine/competition-protocol.ts';
import { isUuid, normalizeRoomCode } from './engine/protocol.ts';
import {
  applyMatchResultToCompetition,
  buildLeagueBotParticipants,
  createHumanParticipant,
  humanParticipantId,
  maxLeagueParticipantsForConfig,
  sanitizeCompetitionName,
  simulateEloBotRoundInState,
  startRoundRobinLeagueState,
  startTournamentState,
  toCompetitionSnapshot,
  toCompetitionSummary,
} from './competition-logic.ts';
import type { CompetitionRow, CompetitionStore } from './competition-store.ts';
import {
  generateRoomCode,
  RoomServiceError,
  sanitizeDisplayName,
  teamOfSeat,
  type RandomBytes,
} from './room-logic.ts';
import type { RoomCompetitionSettlement } from './room-service.ts';
import type { RoomRow, RoomSeatRow, RoomStore } from './room-store.ts';

export interface CompetitionServiceDeps {
  readonly competitionStore: CompetitionStore;
  readonly roomStore: RoomStore;
  readonly randomBytes: RandomBytes;
  readonly generateId: () => string;
  readonly now: () => string;
}

const MAX_CODE_ATTEMPTS = 12;
const MAX_COMMIT_ATTEMPTS = 4;

function asRecord(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new RoomServiceError('INVALID_REQUEST', 'El cuerpo debe ser un objeto JSON');
  }
  return body as Record<string, unknown>;
}

function requireCompetitionId(req: Record<string, unknown>): string {
  if (!isUuid(req.competitionId)) {
    throw new RoomServiceError('INVALID_REQUEST', 'competitionId inválido');
  }
  return req.competitionId.toLowerCase();
}

async function loadCompetition(store: CompetitionStore, id: string): Promise<CompetitionRow> {
  const row = await store.findCompetitionById(id);
  if (!row) {
    throw new RoomServiceError('ROOM_NOT_FOUND', 'La competencia no existe');
  }
  return row;
}

function requireCompetitionMember(row: CompetitionRow, userId: string) {
  const myId = humanParticipantId(userId);
  const participant = row.state.participants.find((p) => p.id === myId);
  if (!participant) {
    throw new RoomServiceError('UNAUTHORIZED', 'No pertenecés a este torneo o liga', {
      httpStatus: 403,
    });
  }
  return participant;
}

function requireCompetitionHost(row: CompetitionRow, userId: string): void {
  if (row.host_user_id.toLowerCase() !== userId.toLowerCase()) {
    throw new RoomServiceError('UNAUTHORIZED', 'Sólo el anfitrión puede realizar esta acción', {
      httpStatus: 403,
    });
  }
}

function findMatchLocation(
  state: OnlineCompetitionState,
  matchId: string,
): { readonly source: 'round'; readonly match: OnlineCompetitionMatch; readonly roundLabel: string } |
  { readonly source: 'active'; readonly match: OnlineCompetitionMatch; readonly roundLabel: string } |
  { readonly source: 'recent'; readonly match: OnlineCompetitionMatch; readonly roundLabel: string } |
  null {
  for (const round of state.rounds) {
    const found = round.matches.find((m) => m.id === matchId);
    if (found) {
      return { source: 'round', match: found, roundLabel: round.label };
    }
  }
  const active = state.activeMatches.find((m) => m.id === matchId);
  if (active) {
    return { source: 'active', match: active, roundLabel: 'Desafío ELO' };
  }
  const recent = state.recentMatches.find((m) => m.id === matchId);
  if (recent) {
    return { source: 'recent', match: recent, roundLabel: 'Desafío ELO' };
  }
  return null;
}

async function createLinkedRoom(
  deps: CompetitionServiceDeps,
  input: {
    readonly competitionId: string;
    readonly competitionMatchId: string;
    readonly targetScore: 15 | 30;
    readonly withFlor: boolean;
    readonly hostUserId: string;
    readonly hostDisplayName: string;
    readonly allowedUserIds: readonly [string, string];
  },
): Promise<{ readonly roomId: string; readonly roomCode: string }> {
  const roomId = deps.generateId();
  const config = {
    playerCount: 2 as const,
    targetScore: input.targetScore,
    withFlor: input.withFlor,
  };

  for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt += 1) {
    const code = generateRoomCode(deps.randomBytes);
    const outcome = deps.roomStore.createCompetitionRoom
      ? await deps.roomStore.createCompetitionRoom({
          roomId,
          code,
          config,
          hostUserId: input.hostUserId,
          hostDisplayName: input.hostDisplayName,
          competitionId: input.competitionId,
          competitionMatchId: input.competitionMatchId,
          allowedUserIds: input.allowedUserIds,
        })
      : await deps.roomStore.createRoomWithHost({
          roomId,
          code,
          config,
          hostUserId: input.hostUserId,
          hostDisplayName: input.hostDisplayName,
        });
    if (outcome === 'ok') {
      return { roomId, roomCode: code };
    }
  }
  throw new RoomServiceError('INTERNAL_ERROR', 'No se pudo generar un código de mesa');
}

function resolveRoomSettlementValues(
  match: OnlineCompetitionMatch,
  settlement: RoomCompetitionSettlement,
): {
  readonly scoreA: number;
  readonly scoreB: number;
  readonly handsPlayed: number;
  readonly winnerId: string;
  readonly settledBy: 'room' | 'abandon';
} | null {
  if (!match.playerAId || !match.playerBId) {
    return null;
  }
  const seatA = settlement.seats.find((s) => humanParticipantId(s.user_id) === match.playerAId);
  const seatB = settlement.seats.find((s) => humanParticipantId(s.user_id) === match.playerBId);
  if (!seatA || !seatB) {
    return null;
  }

  const teamA = teamOfSeat(seatA.seat_id);
  const teamB = teamOfSeat(seatB.seat_id);
  const handsPlayed = Math.max(1, settlement.state.handNumber);

  if (settlement.status === 'FINISHED' && settlement.state.matchWinner !== null) {
    const winnerId =
      settlement.state.matchWinner === teamA ? match.playerAId : match.playerBId;
    return {
      scoreA: settlement.state.teams[teamA].score,
      scoreB: settlement.state.teams[teamB].score,
      handsPlayed,
      winnerId,
      settledBy: 'room',
    };
  }

  if (settlement.status === 'ABANDONED' && settlement.abandonedBySeatId !== undefined) {
    const leaverTeam = teamOfSeat(settlement.abandonedBySeatId);
    const winnerTeam = leaverTeam === 0 ? 1 : 0;
    const winnerId = winnerTeam === teamA ? match.playerAId : match.playerBId;
    const targetScore = settlement.state.config.targetScore;
    const rawScoreA = settlement.state.teams[teamA].score;
    const rawScoreB = settlement.state.teams[teamB].score;
    return {
      scoreA: teamA === winnerTeam ? targetScore : Math.min(rawScoreA, targetScore - 1),
      scoreB: teamB === winnerTeam ? targetScore : Math.min(rawScoreB, targetScore - 1),
      handsPlayed,
      winnerId,
      settledBy: 'abandon',
    };
  }

  return null;
}

export async function settleCompetitionMatchFromRoom(
  deps: {
    readonly competitionStore: CompetitionStore;
    readonly randomBytes: RandomBytes;
    readonly now: () => string;
  },
  settlement: RoomCompetitionSettlement,
): Promise<CompetitionRow | null> {
  for (let attempt = 0; attempt < MAX_COMMIT_ATTEMPTS; attempt += 1) {
    const row = await deps.competitionStore.findCompetitionById(settlement.competitionId);
    if (!row) {
      return null;
    }
    const loc = findMatchLocation(row.state, settlement.matchId);
    if (!loc || loc.match.status === 'completed') {
      return row;
    }
    const values = resolveRoomSettlementValues(loc.match, settlement);
    if (!values) {
      return row;
    }
    const applied = applyMatchResultToCompetition(
      row,
      {
        matchId: settlement.matchId,
        ...values,
      },
      deps.randomBytes,
      deps.now(),
    );
    if (!applied.changed) {
      return row;
    }
    const commit = await deps.competitionStore.commitCompetition({
      id: row.id,
      expectedVersion: row.version,
      status: applied.status,
      state: applied.state,
    });
    if (commit.ok) {
      return (await deps.competitionStore.findCompetitionById(row.id)) ?? {
        ...row,
        status: applied.status,
        state: applied.state,
        version: commit.version,
      };
    }
  }
  return deps.competitionStore.findCompetitionById(settlement.competitionId);
}

/**
 * Self-heals if a competition room reached FINISHED/ABANDONED while the match
 * in `competitions.state` stayed `in_progress`.
 */
async function reconcileActiveRoomMatches(
  deps: CompetitionServiceDeps,
  row: CompetitionRow,
): Promise<CompetitionRow> {
  if (row.status !== 'ACTIVE') {
    return row;
  }
  const inProgressWithRooms: OnlineCompetitionMatch[] = [
    ...row.state.rounds.flatMap((r) => r.matches),
    ...row.state.activeMatches,
  ].filter((m) => m.status === 'in_progress' && m.roomId !== null);

  let latest = row;
  for (const match of inProgressWithRooms) {
    if (!match.roomId) continue;
    const room: RoomRow | null = await deps.roomStore.findRoomById(match.roomId);
    if (!room || (room.status !== 'FINISHED' && room.status !== 'ABANDONED') || !room.full_state) {
      continue;
    }
    const seats: readonly RoomSeatRow[] = await deps.roomStore.listSeats(room.id);
    let abandonedBySeatId: number | undefined;
    if (room.status === 'ABANDONED') {
      if (
        typeof room.abandoned_by_seat_id === 'number' &&
        Number.isInteger(room.abandoned_by_seat_id) &&
        room.abandoned_by_seat_id >= 0 &&
        room.abandoned_by_seat_id <= 5
      ) {
        abandonedBySeatId = room.abandoned_by_seat_id;
      } else {
        const disconnected = seats.find((s) => !s.connected);
        abandonedBySeatId = disconnected?.seat_id ?? 0;
      }
    }
    const settled = await settleCompetitionMatchFromRoom(deps, {
      competitionId: latest.id,
      matchId: match.id,
      roomId: room.id,
      seats,
      state: room.full_state,
      status: room.status,
      ...(abandonedBySeatId !== undefined ? { abandonedBySeatId } : {}),
    });
    if (settled) {
      latest = settled;
    }
  }
  return latest;
}

// ---------------------------------------------------------------------------
// API Operations
// ---------------------------------------------------------------------------

async function handleCreate(
  deps: CompetitionServiceDeps,
  userId: string,
  req: Record<string, unknown>,
): Promise<{ readonly competition: OnlineCompetitionSnapshot }> {
  if (!isCompetitionKind(req.kind)) {
    throw new RoomServiceError('INVALID_REQUEST', 'kind debe ser tournament o league');
  }
  const config = parseCompetitionConfig(req.kind, req.config);
  if (!config) {
    throw new RoomServiceError('INVALID_REQUEST', 'Configuración de competencia inválida');
  }
  const fallbackName = req.kind === 'tournament' ? 'Copa de Amigos' : 'Liga de Amigos';
  const name = sanitizeCompetitionName(req.name, fallbackName);
  const hostDisplayName = sanitizeDisplayName(req.displayName, 'Anfitrión');
  const nowIso = deps.now();
  const hostParticipant = createHumanParticipant(userId, hostDisplayName, nowIso);

  let participants = [hostParticipant];
  let status: CompetitionRow['status'] = 'WAITING';

  if (req.kind === 'league') {
    const maxTotal = maxLeagueParticipantsForConfig(config);
    const botSelections = parseLeagueBotSelections(req.bots, maxTotal - 1);
    if (!botSelections) {
      throw new RoomServiceError('INVALID_REQUEST', 'Selección de bots inválida');
    }
    participants = buildLeagueBotParticipants(
      botSelections,
      participants,
      false,
      maxTotal,
      nowIso,
    );
    status = (config.leagueFormat ?? 'elo') === 'elo' ? 'ACTIVE' : 'WAITING';
  }

  const initialState: OnlineCompetitionState = {
    participants,
    rounds: [],
    activeMatches: [],
    recentMatches: [],
    championId: null,
    championName: null,
  };

  const id = deps.generateId();
  for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt += 1) {
    const code = generateRoomCode(deps.randomBytes);
    const outcome = await deps.competitionStore.createCompetition({
      id,
      code,
      kind: req.kind,
      status,
      name,
      config,
      hostUserId: userId,
      hostDisplayName,
      state: initialState,
    });
    if (outcome === 'ok') {
      const created = await loadCompetition(deps.competitionStore, id);
      return { competition: toCompetitionSnapshot(created) };
    }
  }
  throw new RoomServiceError('INTERNAL_ERROR', 'No se pudo generar un código libre');
}

async function handleJoin(
  deps: CompetitionServiceDeps,
  userId: string,
  req: Record<string, unknown>,
): Promise<{ readonly competition: OnlineCompetitionSnapshot }> {
  const code = normalizeRoomCode(req.code);
  if (!code) {
    throw new RoomServiceError('INVALID_REQUEST', 'Código de competencia inválido');
  }

  const found = await deps.competitionStore.findCompetitionByCode(code);
  if (!found) {
    throw new RoomServiceError('ROOM_NOT_FOUND', 'No existe un torneo o liga con ese código');
  }

  for (let attempt = 0; attempt < MAX_COMMIT_ATTEMPTS; attempt += 1) {
    const row = attempt === 0 ? found : await loadCompetition(deps.competitionStore, found.id);
    const myId = humanParticipantId(userId);
    const existing = row.state.participants.find((p) => p.id === myId);
    if (existing) {
      return { competition: toCompetitionSnapshot(await reconcileActiveRoomMatches(deps, row)) };
    }

    if (row.status === 'FINISHED') {
      throw new RoomServiceError('ROOM_NOT_ACTIVE', 'Esta competencia ya finalizó');
    }
    if (row.kind === 'tournament' && row.status !== 'WAITING') {
      throw new RoomServiceError('ROOM_NOT_ACTIVE', 'El torneo ya comenzó');
    }
    if (
      row.kind === 'league' &&
      (row.config.leagueFormat ?? 'elo') === 'round_robin' &&
      row.status !== 'WAITING'
    ) {
      throw new RoomServiceError('ROOM_NOT_ACTIVE', 'El fixture de la liga ya comenzó');
    }

    const humans = row.state.participants.filter((p) => !p.isBot);
    if (row.kind === 'tournament') {
      const maxHumans = row.config.size ?? 8;
      if (humans.length >= maxHumans) {
        throw new RoomServiceError('ROOM_FULL', 'El torneo ya alcanzó el cupo máximo');
      }
    } else {
      const maxTotal = maxLeagueParticipantsForConfig(row.config);
      if (row.state.participants.length >= maxTotal) {
        throw new RoomServiceError('ROOM_FULL', `La liga alcanzó el máximo de ${maxTotal} participantes`);
      }
    }

    const nowIso = deps.now();
    const displayName = sanitizeDisplayName(req.displayName, `Jugador ${humans.length + 1}`);
    const newHuman = createHumanParticipant(userId, displayName, nowIso);
    const nextState: OnlineCompetitionState = {
      ...row.state,
      participants: [...row.state.participants, newHuman],
    };

    const commit = await deps.competitionStore.commitCompetition({
      id: row.id,
      expectedVersion: row.version,
      status: row.status,
      state: nextState,
      addMember: { userId, displayName },
    });
    if (commit.ok) {
      const updated = await loadCompetition(deps.competitionStore, row.id);
      return { competition: toCompetitionSnapshot(updated) };
    }
  }
  throw new RoomServiceError('VERSION_CONFLICT', 'La competencia cambió rápido, reintentá');
}

async function handleGet(
  deps: CompetitionServiceDeps,
  userId: string,
  req: Record<string, unknown>,
): Promise<{ readonly competition: OnlineCompetitionSnapshot }> {
  let row: CompetitionRow | null = null;
  if (isUuid(req.competitionId)) {
    row = await deps.competitionStore.findCompetitionById(req.competitionId.toLowerCase());
  } else {
    const code = normalizeRoomCode(req.code);
    if (code) {
      row = await deps.competitionStore.findCompetitionByCode(code);
    }
  }
  if (!row) {
    throw new RoomServiceError('ROOM_NOT_FOUND', 'La competencia no existe');
  }
  requireCompetitionMember(row, userId);
  const reconciled = await reconcileActiveRoomMatches(deps, row);
  return { competition: toCompetitionSnapshot(reconciled) };
}

async function handleListMine(deps: CompetitionServiceDeps, userId: string) {
  const rows = await deps.competitionStore.listCompetitionsForUser(userId, 20);
  return { competitions: rows.map(toCompetitionSummary) };
}

async function handleUpdateBots(
  deps: CompetitionServiceDeps,
  userId: string,
  req: Record<string, unknown>,
): Promise<{ readonly competition: OnlineCompetitionSnapshot }> {
  const competitionId = requireCompetitionId(req);

  for (let attempt = 0; attempt < MAX_COMMIT_ATTEMPTS; attempt += 1) {
    const row = await loadCompetition(deps.competitionStore, competitionId);
    requireCompetitionMember(row, userId);
    requireCompetitionHost(row, userId);

    if (row.kind !== 'league') {
      throw new RoomServiceError('INVALID_REQUEST', 'Sólo las ligas permiten editar bots manualmente');
    }
    if (row.status === 'FINISHED') {
      throw new RoomServiceError('ROOM_NOT_ACTIVE', 'La liga ya finalizó');
    }
    const format = row.config.leagueFormat ?? 'elo';
    if (format === 'round_robin' && row.status !== 'WAITING') {
      throw new RoomServiceError(
        'ROOM_NOT_ACTIVE',
        'No se pueden cambiar los participantes después de iniciar el fixture',
      );
    }

    const maxTotal = maxLeagueParticipantsForConfig(row.config);
    const selections: OnlineLeagueBotSelection[] | null = parseLeagueBotSelections(req.bots, maxTotal);
    if (!selections) {
      throw new RoomServiceError('INVALID_REQUEST', 'Lista de bots inválida');
    }

    const nextParticipants = buildLeagueBotParticipants(
      selections,
      row.state.participants,
      format === 'elo' && row.status === 'ACTIVE',
      maxTotal,
      deps.now(),
    );

    const nextState: OnlineCompetitionState = {
      ...row.state,
      participants: nextParticipants,
    };

    const commit = await deps.competitionStore.commitCompetition({
      id: row.id,
      expectedVersion: row.version,
      status: row.status,
      state: nextState,
    });
    if (commit.ok) {
      const updated = await loadCompetition(deps.competitionStore, row.id);
      return { competition: toCompetitionSnapshot(updated) };
    }
  }
  throw new RoomServiceError('VERSION_CONFLICT', 'La liga cambió rápido, reintentá');
}

async function handleStart(
  deps: CompetitionServiceDeps,
  userId: string,
  req: Record<string, unknown>,
): Promise<{ readonly competition: OnlineCompetitionSnapshot }> {
  const competitionId = requireCompetitionId(req);

  for (let attempt = 0; attempt < MAX_COMMIT_ATTEMPTS; attempt += 1) {
    const row = await loadCompetition(deps.competitionStore, competitionId);
    requireCompetitionMember(row, userId);
    requireCompetitionHost(row, userId);

    if (row.status !== 'WAITING') {
      return { competition: toCompetitionSnapshot(row) };
    }

    const nowIso = deps.now();
    const nextState =
      row.kind === 'tournament'
        ? startTournamentState(row.state, row.config, deps.randomBytes, nowIso)
        : startRoundRobinLeagueState(row.state, row.config, deps.randomBytes, nowIso);

    const nextStatus: CompetitionRow['status'] = nextState.championId ? 'FINISHED' : 'ACTIVE';

    const commit = await deps.competitionStore.commitCompetition({
      id: row.id,
      expectedVersion: row.version,
      status: nextStatus,
      state: nextState,
    });
    if (commit.ok) {
      const updated = await loadCompetition(deps.competitionStore, row.id);
      return { competition: toCompetitionSnapshot(updated) };
    }
  }
  throw new RoomServiceError('VERSION_CONFLICT', 'No se pudo iniciar por conflicto de versión');
}

async function handleOpenMatchRoom(
  deps: CompetitionServiceDeps,
  userId: string,
  req: Record<string, unknown>,
) {
  const competitionId = requireCompetitionId(req);
  if (typeof req.matchId !== 'string' || !req.matchId) {
    throw new RoomServiceError('INVALID_REQUEST', 'matchId requerido');
  }
  const matchId = req.matchId;

  for (let attempt = 0; attempt < MAX_COMMIT_ATTEMPTS; attempt += 1) {
    const row = await loadCompetition(deps.competitionStore, competitionId);
    const caller = requireCompetitionMember(row, userId);
    if (row.status !== 'ACTIVE') {
      throw new RoomServiceError('ROOM_NOT_ACTIVE', 'La competencia no está activa');
    }

    const loc = findMatchLocation(row.state, matchId);
    if (!loc || loc.source === 'recent') {
      throw new RoomServiceError('INVALID_REQUEST', 'Cruce no disponible');
    }
    const match = loc.match;
    if (match.status === 'completed') {
      throw new RoomServiceError('ROOM_NOT_ACTIVE', 'Este cruce ya finalizó');
    }
    if (!match.playerAId || !match.playerBId) {
      throw new RoomServiceError('INVALID_REQUEST', 'El cruce todavía espera rival');
    }
    if (caller.id !== match.playerAId && caller.id !== match.playerBId) {
      throw new RoomServiceError('UNAUTHORIZED', 'No formás parte de este cruce', { httpStatus: 403 });
    }

    const pA = row.state.participants.find((p) => p.id === match.playerAId);
    const pB = row.state.participants.find((p) => p.id === match.playerBId);
    if (!pA || !pB || pA.isBot || pB.isBot || !pA.userId || !pB.userId) {
      throw new RoomServiceError('INVALID_REQUEST', 'Este cruce involucra un bot');
    }

    // Idempotent if room already created and open
    if (match.roomId && match.roomCode) {
      const existingRoom = await deps.roomStore.findRoomById(match.roomId);
      if (existingRoom && (existingRoom.status === 'WAITING' || existingRoom.status === 'PLAYING')) {
        return {
          competition: toCompetitionSnapshot(row),
          match,
          roomId: existingRoom.id,
          roomCode: existingRoom.code,
        };
      }
    }

    if (match.status !== 'ready' && match.status !== 'in_progress') {
      throw new RoomServiceError('INVALID_REQUEST', 'El cruce no está listo todavía');
    }

    const createdRoom = await createLinkedRoom(deps, {
      competitionId: row.id,
      competitionMatchId: match.id,
      targetScore: row.config.targetScore,
      withFlor: row.config.withFlor,
      hostUserId: userId,
      hostDisplayName: caller.displayName,
      allowedUserIds: [pA.userId, pB.userId],
    });

    const nowIso = deps.now();
    const updatedMatch: OnlineCompetitionMatch = {
      ...match,
      status: 'in_progress',
      roomId: createdRoom.roomId,
      roomCode: createdRoom.roomCode,
      startedByUserId: userId,
      updatedAt: nowIso,
    };

    const nextState: OnlineCompetitionState =
      loc.source === 'round'
        ? {
            ...row.state,
            rounds: row.state.rounds.map((r) =>
              r.roundIndex !== match.roundIndex
                ? r
                : {
                    ...r,
                    matches: r.matches.map((m) => (m.id === match.id ? updatedMatch : m)),
                  },
            ),
          }
        : {
            ...row.state,
            activeMatches: row.state.activeMatches.map((m) =>
              m.id === match.id ? updatedMatch : m,
            ),
          };

    const commit = await deps.competitionStore.commitCompetition({
      id: row.id,
      expectedVersion: row.version,
      status: row.status,
      state: nextState,
    });
    if (commit.ok) {
      const updated = await loadCompetition(deps.competitionStore, row.id);
      return {
        competition: toCompetitionSnapshot(updated),
        match: updatedMatch,
        roomId: createdRoom.roomId,
        roomCode: createdRoom.roomCode,
      };
    }
  }
  throw new RoomServiceError('VERSION_CONFLICT', 'No se pudo abrir la mesa, reintentá');
}

async function handleCreateChallenge(
  deps: CompetitionServiceDeps,
  userId: string,
  req: Record<string, unknown>,
) {
  const competitionId = requireCompetitionId(req);
  if (typeof req.opponentParticipantId !== 'string' || !req.opponentParticipantId) {
    throw new RoomServiceError('INVALID_REQUEST', 'opponentParticipantId requerido');
  }
  const oppId = req.opponentParticipantId;

  for (let attempt = 0; attempt < MAX_COMMIT_ATTEMPTS; attempt += 1) {
    const row = await loadCompetition(deps.competitionStore, competitionId);
    const caller = requireCompetitionMember(row, userId);

    if (row.kind !== 'league' || (row.config.leagueFormat ?? 'elo') !== 'elo') {
      throw new RoomServiceError('INVALID_REQUEST', 'Los desafíos directos sólo aplican a ligas ELO abiertas');
    }
    if (row.status !== 'ACTIVE') {
      throw new RoomServiceError('ROOM_NOT_ACTIVE', 'La liga no está activa');
    }
    if (oppId === caller.id) {
      throw new RoomServiceError('INVALID_REQUEST', 'No podés desafiarte a vos mismo');
    }
    const opponent = row.state.participants.find((p) => p.id === oppId);
    if (!opponent || opponent.isBot || !opponent.userId) {
      throw new RoomServiceError('INVALID_REQUEST', 'Rival humano no encontrado en la liga');
    }

    // Reuse existing open challenge between the same pair if still valid
    const existing = row.state.activeMatches.find(
      (m) =>
        (m.playerAId === caller.id && m.playerBId === opponent.id) ||
        (m.playerAId === opponent.id && m.playerBId === caller.id),
    );
    if (existing && existing.roomId && existing.roomCode) {
      const existingRoom = await deps.roomStore.findRoomById(existing.roomId);
      if (existingRoom && (existingRoom.status === 'WAITING' || existingRoom.status === 'PLAYING')) {
        return {
          competition: toCompetitionSnapshot(row),
          match: existing,
          roomId: existingRoom.id,
          roomCode: existingRoom.code,
        };
      }
    }

    const matchId = `elo_pvp_${deps.generateId().slice(0, 12)}`;
    const createdRoom = await createLinkedRoom(deps, {
      competitionId: row.id,
      competitionMatchId: matchId,
      targetScore: row.config.targetScore,
      withFlor: row.config.withFlor,
      hostUserId: userId,
      hostDisplayName: caller.displayName,
      allowedUserIds: [userId, opponent.userId],
    });

    const nowIso = deps.now();
    const newMatch: OnlineCompetitionMatch = {
      id: matchId,
      roundIndex: 0,
      matchIndex: 0,
      playerAId: caller.id,
      playerBId: opponent.id,
      status: 'in_progress',
      roomId: createdRoom.roomId,
      roomCode: createdRoom.roomCode,
      startedByUserId: userId,
      scoreA: null,
      scoreB: null,
      handsPlayed: null,
      winnerId: null,
      eloDeltaA: null,
      eloDeltaB: null,
      settledBy: null,
      updatedAt: nowIso,
    };

    const nextState: OnlineCompetitionState = {
      ...row.state,
      activeMatches: [
        ...row.state.activeMatches.filter((m) => m.id !== existing?.id),
        newMatch,
      ],
    };

    const commit = await deps.competitionStore.commitCompetition({
      id: row.id,
      expectedVersion: row.version,
      status: row.status,
      state: nextState,
    });
    if (commit.ok) {
      const updated = await loadCompetition(deps.competitionStore, row.id);
      return {
        competition: toCompetitionSnapshot(updated),
        match: newMatch,
        roomId: createdRoom.roomId,
        roomCode: createdRoom.roomCode,
      };
    }
  }
  throw new RoomServiceError('VERSION_CONFLICT', 'No se pudo crear el desafío, reintentá');
}

async function handleCancelChallenge(
  deps: CompetitionServiceDeps,
  userId: string,
  req: Record<string, unknown>,
): Promise<{ readonly competition: OnlineCompetitionSnapshot }> {
  const competitionId = requireCompetitionId(req);
  if (typeof req.matchId !== 'string' || !req.matchId) {
    throw new RoomServiceError('INVALID_REQUEST', 'matchId requerido');
  }

  for (let attempt = 0; attempt < MAX_COMMIT_ATTEMPTS; attempt += 1) {
    const row = await loadCompetition(deps.competitionStore, competitionId);
    const caller = requireCompetitionMember(row, userId);
    const active = row.state.activeMatches.find((m) => m.id === req.matchId);
    if (!active) {
      return { competition: toCompetitionSnapshot(row) };
    }
    const isHost = row.host_user_id.toLowerCase() === userId.toLowerCase();
    const isInvolved = active.playerAId === caller.id || active.playerBId === caller.id;
    if (!isHost && !isInvolved) {
      throw new RoomServiceError('UNAUTHORIZED', 'No podés cancelar este desafío', { httpStatus: 403 });
    }
    if (active.roomId) {
      const room = await deps.roomStore.findRoomById(active.roomId);
      if (room && room.status === 'PLAYING') {
        throw new RoomServiceError('ROOM_NOT_ACTIVE', 'La partida ya está en juego en la mesa');
      }
      if (room && room.status === 'WAITING') {
        const roomCommit = await deps.roomStore.commitRoom({
          roomId: room.id,
          expectedVersion: room.version,
          status: 'ABANDONED',
          fullState: null,
          views: [],
          resetSignals: false,
          actor: { userId, connected: false },
        });
        if (!roomCommit.ok) {
          continue;
        }
      }
    }

    const commit = await deps.competitionStore.commitCompetition({
      id: row.id,
      expectedVersion: row.version,
      status: row.status,
      state: {
        ...row.state,
        activeMatches: row.state.activeMatches.filter((m) => m.id !== active.id),
      },
    });
    if (commit.ok) {
      const updated = await loadCompetition(deps.competitionStore, row.id);
      return { competition: toCompetitionSnapshot(updated) };
    }
  }
  throw new RoomServiceError('VERSION_CONFLICT', 'Reintentá cancelar el desafío');
}

async function handleStartBotMatch(
  deps: CompetitionServiceDeps,
  userId: string,
  req: Record<string, unknown>,
): Promise<{
  readonly competition: OnlineCompetitionSnapshot;
  readonly launch: OnlineBotMatchLaunchInfo;
}> {
  const competitionId = requireCompetitionId(req);

  for (let attempt = 0; attempt < MAX_COMMIT_ATTEMPTS; attempt += 1) {
    const row = await loadCompetition(deps.competitionStore, competitionId);
    const caller = requireCompetitionMember(row, userId);
    if (row.status !== 'ACTIVE') {
      throw new RoomServiceError('ROOM_NOT_ACTIVE', 'La competencia no está activa');
    }

    const nowIso = deps.now();

    if (typeof req.matchId === 'string' && req.matchId.length > 0) {
      const loc = findMatchLocation(row.state, req.matchId);
      if (!loc || loc.source === 'recent') {
        throw new RoomServiceError('INVALID_REQUEST', 'Cruce contra bot no disponible');
      }
      const match = loc.match;
      if (match.status === 'completed') {
        throw new RoomServiceError('ROOM_NOT_ACTIVE', 'El cruce ya terminó');
      }
      if (caller.id !== match.playerAId && caller.id !== match.playerBId) {
        throw new RoomServiceError('UNAUTHORIZED', 'No formás parte de este cruce', { httpStatus: 403 });
      }
      const oppId = match.playerAId === caller.id ? match.playerBId : match.playerAId;
      const bot = row.state.participants.find((p) => p.id === oppId);
      if (!bot || !bot.isBot || !bot.botId || !bot.difficulty || !bot.personality) {
        throw new RoomServiceError('INVALID_REQUEST', 'Este cruce es contra un jugador humano');
      }
      if (match.status !== 'ready' && match.startedByUserId !== userId) {
        throw new RoomServiceError('INVALID_REQUEST', 'El cruce no está disponible');
      }

      const updatedMatch: OnlineCompetitionMatch = {
        ...match,
        status: 'in_progress',
        startedByUserId: userId,
        updatedAt: nowIso,
      };
      const nextState: OnlineCompetitionState =
        loc.source === 'round'
          ? {
              ...row.state,
              rounds: row.state.rounds.map((r) =>
                r.roundIndex !== match.roundIndex
                  ? r
                  : {
                      ...r,
                      matches: r.matches.map((m) => (m.id === match.id ? updatedMatch : m)),
                    },
              ),
            }
          : {
              ...row.state,
              activeMatches: row.state.activeMatches.map((m) =>
                m.id === match.id ? updatedMatch : m,
              ),
            };

      const commit = await deps.competitionStore.commitCompetition({
        id: row.id,
        expectedVersion: row.version,
        status: row.status,
        state: nextState,
      });
      if (commit.ok) {
        const updated = await loadCompetition(deps.competitionStore, row.id);
        return {
          competition: toCompetitionSnapshot(updated),
          launch: {
            matchId: updatedMatch.id,
            competitionId: row.id,
            competitionKind: row.kind,
            competitionName: row.name,
            roundLabel: loc.roundLabel,
            targetScore: row.config.targetScore,
            withFlor: row.config.withFlor,
            bot: {
              participantId: bot.id,
              botId: bot.botId,
              displayName: bot.displayName,
              difficulty: row.kind === 'tournament' ? 'leyenda' : bot.difficulty,
              personality: bot.personality,
              elo: bot.elo,
            },
          },
        };
      }
      continue;
    }

    // Ad-hoc bot match in active ELO league
    if (row.kind !== 'league' || (row.config.leagueFormat ?? 'elo') !== 'elo') {
      throw new RoomServiceError('INVALID_REQUEST', 'matchId requerido para este formato');
    }
    if (typeof req.botParticipantId !== 'string' || !req.botParticipantId) {
      throw new RoomServiceError('INVALID_REQUEST', 'botParticipantId requerido');
    }
    const bot = row.state.participants.find((p) => p.id === req.botParticipantId && p.isBot);
    if (!bot || !bot.botId || !bot.difficulty || !bot.personality) {
      throw new RoomServiceError('INVALID_REQUEST', 'Bot no encontrado en la liga');
    }
    const preset = getOnlineBotById(bot.botId);
    if (!preset) {
      throw new RoomServiceError('INVALID_REQUEST', 'Bot desconocido');
    }

    const reusable = row.state.activeMatches.find(
      (m) =>
        m.status === 'in_progress' &&
        m.playerAId === caller.id &&
        m.playerBId === bot.id &&
        m.startedByUserId === userId,
    );
    if (reusable) {
      return {
        competition: toCompetitionSnapshot(row),
        launch: {
          matchId: reusable.id,
          competitionId: row.id,
          competitionKind: row.kind,
          competitionName: row.name,
          roundLabel: 'Partido de Liga ELO',
          targetScore: row.config.targetScore,
          withFlor: row.config.withFlor,
          bot: {
            participantId: bot.id,
            botId: bot.botId,
            displayName: bot.displayName,
            difficulty: bot.difficulty,
            personality: bot.personality,
            elo: bot.elo,
          },
        },
      };
    }

    const matchId = `elo_bot_${deps.generateId().slice(0, 12)}`;
    const newMatch: OnlineCompetitionMatch = {
      id: matchId,
      roundIndex: 0,
      matchIndex: 0,
      playerAId: caller.id,
      playerBId: bot.id,
      status: 'in_progress',
      roomId: null,
      roomCode: null,
      startedByUserId: userId,
      scoreA: null,
      scoreB: null,
      handsPlayed: null,
      winnerId: null,
      eloDeltaA: null,
      eloDeltaB: null,
      settledBy: null,
      updatedAt: nowIso,
    };

    const commit = await deps.competitionStore.commitCompetition({
      id: row.id,
      expectedVersion: row.version,
      status: row.status,
      state: {
        ...row.state,
        activeMatches: [...row.state.activeMatches, newMatch],
      },
    });
    if (commit.ok) {
      const updated = await loadCompetition(deps.competitionStore, row.id);
      return {
        competition: toCompetitionSnapshot(updated),
        launch: {
          matchId,
          competitionId: row.id,
          competitionKind: row.kind,
          competitionName: row.name,
          roundLabel: 'Partido de Liga ELO',
          targetScore: row.config.targetScore,
          withFlor: row.config.withFlor,
          bot: {
            participantId: bot.id,
            botId: bot.botId,
            displayName: bot.displayName,
            difficulty: bot.difficulty,
            personality: bot.personality,
            elo: bot.elo,
          },
        },
      };
    }
  }
  throw new RoomServiceError('VERSION_CONFLICT', 'No se pudo iniciar el cruce contra el bot');
}

async function handleReportBotMatch(
  deps: CompetitionServiceDeps,
  userId: string,
  req: Record<string, unknown>,
) {
  const competitionId = requireCompetitionId(req);
  if (typeof req.matchId !== 'string' || !req.matchId) {
    throw new RoomServiceError('INVALID_REQUEST', 'matchId inválido');
  }
  const { playerScore, botScore, handsPlayed } = req;
  if (
    typeof playerScore !== 'number' ||
    typeof botScore !== 'number' ||
    typeof handsPlayed !== 'number' ||
    !Number.isInteger(playerScore) ||
    !Number.isInteger(botScore) ||
    !Number.isInteger(handsPlayed) ||
    handsPlayed < 1 ||
    handsPlayed > 300
  ) {
    throw new RoomServiceError('INVALID_REQUEST', 'Marcador o manos jugadas inválidas');
  }

  for (let attempt = 0; attempt < MAX_COMMIT_ATTEMPTS; attempt += 1) {
    const row = await loadCompetition(deps.competitionStore, competitionId);
    const caller = requireCompetitionMember(row, userId);
    const target = row.config.targetScore;
    const validScore =
      (playerScore === target && botScore >= 0 && botScore < target) ||
      (botScore === target && playerScore >= 0 && playerScore < target);
    if (!validScore) {
      throw new RoomServiceError(
        'INVALID_REQUEST',
        `El ganador debe alcanzar exactamente ${target} puntos`,
      );
    }

    const loc = findMatchLocation(row.state, req.matchId);
    if (!loc) {
      throw new RoomServiceError('INVALID_REQUEST', 'Cruce contra bot no encontrado');
    }
    const match = loc.match;
    if (caller.id !== match.playerAId && caller.id !== match.playerBId) {
      throw new RoomServiceError('UNAUTHORIZED', 'No formás parte de este cruce', { httpStatus: 403 });
    }
    if (match.status === 'completed') {
      return {
        competition: toCompetitionSnapshot(row),
        match,
      };
    }
    if (match.status !== 'in_progress' || match.startedByUserId !== userId) {
      throw new RoomServiceError('INVALID_REQUEST', 'Este cruce contra bot no fue iniciado por vos');
    }

    const oppId = match.playerAId === caller.id ? match.playerBId : match.playerAId;
    const bot = row.state.participants.find((p) => p.id === oppId);
    if (!bot || !bot.isBot) {
      throw new RoomServiceError('INVALID_REQUEST', 'Sólo se reportan cruces contra bots por esta vía');
    }

    const callerIsA = match.playerAId === caller.id;
    const scoreA = callerIsA ? playerScore : botScore;
    const scoreB = callerIsA ? botScore : playerScore;
    const winnerId = playerScore === target ? caller.id : bot.id;

    const applied = applyMatchResultToCompetition(
      row,
      {
        matchId: match.id,
        scoreA,
        scoreB,
        handsPlayed,
        winnerId,
        settledBy: 'bot_match',
      },
      deps.randomBytes,
      deps.now(),
    );

    const commit = await deps.competitionStore.commitCompetition({
      id: row.id,
      expectedVersion: row.version,
      status: applied.status,
      state: applied.state,
    });
    if (commit.ok) {
      const updated = await loadCompetition(deps.competitionStore, row.id);
      return {
        competition: toCompetitionSnapshot(updated),
        match: applied.settledMatch,
      };
    }
  }
  throw new RoomServiceError('VERSION_CONFLICT', 'No se pudo registrar el resultado, reintentá');
}

async function handleSimulateBotRound(
  deps: CompetitionServiceDeps,
  userId: string,
  req: Record<string, unknown>,
) {
  const competitionId = requireCompetitionId(req);

  for (let attempt = 0; attempt < MAX_COMMIT_ATTEMPTS; attempt += 1) {
    const row = await loadCompetition(deps.competitionStore, competitionId);
    requireCompetitionMember(row, userId);
    requireCompetitionHost(row, userId);

    if (row.kind !== 'league' || (row.config.leagueFormat ?? 'elo') !== 'elo') {
      throw new RoomServiceError(
        'INVALID_REQUEST',
        'Simular fecha manual sólo aplica a ligas ELO abiertas',
      );
    }
    if (row.status !== 'ACTIVE') {
      throw new RoomServiceError('ROOM_NOT_ACTIVE', 'La liga no está activa');
    }

    const simulated = simulateEloBotRoundInState(row, deps.generateId, deps.randomBytes, deps.now());
    const commit = await deps.competitionStore.commitCompetition({
      id: row.id,
      expectedVersion: row.version,
      status: row.status,
      state: simulated.state,
    });
    if (commit.ok) {
      const updated = await loadCompetition(deps.competitionStore, row.id);
      return {
        competition: toCompetitionSnapshot(updated),
        simulatedCount: simulated.simulatedCount,
      };
    }
  }
  throw new RoomServiceError('VERSION_CONFLICT', 'No se pudo simular la fecha de bots');
}

async function handleLeave(
  deps: CompetitionServiceDeps,
  userId: string,
  req: Record<string, unknown>,
) {
  const competitionId = requireCompetitionId(req);

  for (let attempt = 0; attempt < MAX_COMMIT_ATTEMPTS; attempt += 1) {
    const row = await loadCompetition(deps.competitionStore, competitionId);
    const caller = requireCompetitionMember(row, userId);

    const canLeave =
      row.status === 'WAITING' ||
      (row.kind === 'league' && (row.config.leagueFormat ?? 'elo') === 'elo' && row.status === 'ACTIVE');
    if (!canLeave) {
      throw new RoomServiceError(
        'ROOM_NOT_ACTIVE',
        'No podés salir mientras el cuadro o fixture está en curso',
      );
    }

    const remainingHumans = row.state.participants.filter(
      (p) => !p.isBot && p.id !== caller.id,
    );
    if (remainingHumans.length === 0) {
      const deleted = await deps.competitionStore.deleteCompetition(row.id, row.version);
      if (deleted) {
        return { competitionId: row.id, deleted: true, competition: null };
      }
      continue;
    }

    const nextHostUserId =
      row.host_user_id.toLowerCase() === userId.toLowerCase()
        ? remainingHumans[0]!.userId!
        : row.host_user_id;

    const commit = await deps.competitionStore.commitCompetition({
      id: row.id,
      expectedVersion: row.version,
      status: row.status,
      hostUserId: nextHostUserId,
      removeMemberUserId: userId,
      state: {
        ...row.state,
        participants: row.state.participants.filter((p) => p.id !== caller.id),
        activeMatches: row.state.activeMatches.filter(
          (m) => m.playerAId !== caller.id && m.playerBId !== caller.id,
        ),
      },
    });
    if (commit.ok) {
      const updated = await loadCompetition(deps.competitionStore, row.id);
      return {
        competitionId: row.id,
        deleted: false,
        competition: toCompetitionSnapshot(updated),
      };
    }
  }
  throw new RoomServiceError('VERSION_CONFLICT', 'No se pudo salir, reintentá');
}

export async function handleCompetitionRequest(
  deps: CompetitionServiceDeps,
  userId: string,
  body: unknown,
): Promise<unknown> {
  const req = asRecord(body);
  switch (req.op) {
    case 'create':
      return handleCreate(deps, userId, req);
    case 'join':
      return handleJoin(deps, userId, req);
    case 'get':
      return handleGet(deps, userId, req);
    case 'list_mine':
      return handleListMine(deps, userId);
    case 'update_bots':
      return handleUpdateBots(deps, userId, req);
    case 'start':
      return handleStart(deps, userId, req);
    case 'open_match_room':
      return handleOpenMatchRoom(deps, userId, req);
    case 'create_challenge':
      return handleCreateChallenge(deps, userId, req);
    case 'cancel_challenge':
      return handleCancelChallenge(deps, userId, req);
    case 'start_bot_match':
      return handleStartBotMatch(deps, userId, req);
    case 'report_bot_match':
      return handleReportBotMatch(deps, userId, req);
    case 'simulate_bot_round':
      return handleSimulateBotRound(deps, userId, req);
    case 'leave':
      return handleLeave(deps, userId, req);
    default:
      throw new RoomServiceError('INVALID_REQUEST', 'Operación de competencia desconocida');
  }
}
