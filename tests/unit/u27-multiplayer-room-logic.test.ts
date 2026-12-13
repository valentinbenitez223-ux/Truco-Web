import { describe, expect, it } from 'vitest';
import migrationSql from '../../supabase/migrations/0001_truco_multiplayer.sql?raw';
import {
  ALL_CARDS,
  toPlayerObservation,
  type Action,
  type MatchState,
  type SeatId,
} from '../../src/engine/index.js';
import { TEAM_SIGNAL_ORDER } from '../../src/ai/public-meta.js';
import {
  MAX_SIGNALS_PER_SEAT_PER_HAND,
  MAX_TEAM_SIGNALS_KEPT,
  ROOM_TEAM_SIGNAL_IDS,
  type RoomConfig,
  type RoomCreateResponse,
  type RoomErrorPayload,
  type RoomJoinResponse,
  type RoomResult,
} from '../../src/transport/protocol.js';
import { createRoomHttpHandler } from '../../supabase/functions/_shared/http-handler.ts';
import {
  buildRulesConfig,
  defaultDisplayName,
  generateRoomCode,
  pickSeat,
  sanitizeDisplayName,
  type RandomBytes,
} from '../../supabase/functions/_shared/room-logic.ts';
import {
  createRoom,
  joinRoom,
  leaveRoom,
  sendSignal,
  submitAction,
  type RoomServiceDeps,
} from '../../supabase/functions/_shared/room-service.ts';
import type {
  AppendTeamSignalInput,
  CommitRoomInput,
  CommitRoomOutcome,
  CreateRoomInput,
  CreateRoomOutcome,
  JoinSeatInput,
  JoinSeatOutcome,
  LeaveLobbyOutcome,
  RemoveRoomBotOutcome,
  RoomRow,
  RoomSeatRow,
  RoomSeatViewRow,
  RoomStore,
  SetRoomBotInput,
  SetRoomBotOutcome,
} from '../../supabase/functions/_shared/room-store.ts';

// ---------------------------------------------------------------------------
// Faithful In-Memory RoomStore mirroring 0001_truco_multiplayer.sql semantics
// ---------------------------------------------------------------------------

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

class InMemoryRoomStore implements RoomStore {
  public readonly rooms = new Map<string, RoomRow>();
  public readonly seatsByRoom = new Map<string, RoomSeatRow[]>();
  public readonly viewsByRoom = new Map<string, Map<SeatId, RoomSeatViewRow>>();
  public commitHook: (() => void) | null = null;
  private tick = 0;

  private nextIso(): string {
    this.tick += 1;
    return `2026-12-06T03:${String(Math.floor(this.tick / 60) % 60).padStart(2, '0')}:${String(this.tick % 60).padStart(2, '0')}.000Z`;
  }

  public async createRoomWithHost(input: CreateRoomInput): Promise<CreateRoomOutcome> {
    for (const existing of this.rooms.values()) {
      if (existing.code === input.code) {
        return 'code_taken';
      }
    }
    const ts = this.nextIso();
    this.rooms.set(input.roomId, {
      id: input.roomId,
      code: input.code,
      status: 'WAITING',
      config: cloneJson(input.config),
      full_state: null,
      version: 0,
      host_user_id: input.hostUserId,
      created_at: ts,
      updated_at: ts,
    });
    this.seatsByRoom.set(input.roomId, [
      {
        room_id: input.roomId,
        seat_id: 0,
        user_id: input.hostUserId,
        display_name: input.hostDisplayName,
        connected: true,
        last_seen_at: ts,
      },
    ]);
    this.viewsByRoom.set(input.roomId, new Map());
    return 'ok';
  }

  public async findRoomByCode(code: string): Promise<RoomRow | null> {
    for (const room of this.rooms.values()) {
      if (room.code === code) {
        return cloneJson(room);
      }
    }
    return null;
  }

  public async findRoomById(roomId: string): Promise<RoomRow | null> {
    const room = this.rooms.get(roomId);
    return room ? cloneJson(room) : null;
  }

  public async listSeats(roomId: string): Promise<readonly RoomSeatRow[]> {
    const list = this.seatsByRoom.get(roomId) ?? [];
    return cloneJson(list.slice().sort((a, b) => a.seat_id - b.seat_id));
  }

  public async joinSeat(input: JoinSeatInput): Promise<JoinSeatOutcome> {
    const room = this.rooms.get(input.roomId);
    if (!room) {
      return 'room_not_found';
    }
    if (room.status !== 'WAITING') {
      return 'room_not_waiting';
    }
    const seats = this.seatsByRoom.get(input.roomId) ?? [];
    if (seats.some((s) => s.user_id === input.userId)) {
      return 'already_seated';
    }
    if (seats.length >= room.config.playerCount) {
      return 'room_full';
    }
    if (seats.some((s) => s.seat_id === input.seatId)) {
      return 'seat_taken';
    }
    const ts = this.nextIso();
    seats.push({
      room_id: input.roomId,
      seat_id: input.seatId,
      user_id: input.userId,
      display_name: input.displayName,
      connected: true,
      last_seen_at: ts,
    });
    this.rooms.set(input.roomId, {
      ...room,
      version: room.version + 1,
      updated_at: ts,
    });
    return 'ok';
  }

  public async setRoomBot(input: SetRoomBotInput): Promise<SetRoomBotOutcome> {
    const room = this.rooms.get(input.roomId);
    if (!room) {
      return 'room_not_found';
    }
    if (room.status !== 'WAITING') {
      return 'room_not_waiting';
    }
    if (room.config.playerCount <= 2) {
      return 'bots_not_allowed';
    }
    const seats = this.seatsByRoom.get(input.roomId) ?? [];
    const existingIdx = seats.findIndex((s) => s.seat_id === input.seatId);
    const ts = this.nextIso();
    if (existingIdx !== -1) {
      const existing = seats[existingIdx]!;
      if (!existing.is_bot) {
        return 'human_occupied';
      }
      seats[existingIdx] = {
        ...existing,
        user_id: input.botUserId,
        display_name: input.displayName,
        connected: true,
        last_seen_at: ts,
        is_bot: true,
        bot_id: input.botId,
        bot_difficulty: input.difficulty,
        bot_personality: input.personality,
      };
    } else {
      seats.push({
        room_id: input.roomId,
        seat_id: input.seatId,
        user_id: input.botUserId,
        display_name: input.displayName,
        connected: true,
        last_seen_at: ts,
        is_bot: true,
        bot_id: input.botId,
        bot_difficulty: input.difficulty,
        bot_personality: input.personality,
      });
    }
    this.rooms.set(input.roomId, {
      ...room,
      version: room.version + 1,
      updated_at: ts,
    });
    return 'ok';
  }

  public async removeRoomBot(
    roomId: string,
    seatId: SeatId | null = null,
  ): Promise<RemoveRoomBotOutcome> {
    const room = this.rooms.get(roomId);
    if (!room) {
      return 'room_not_found';
    }
    if (room.status !== 'WAITING') {
      return 'room_not_waiting';
    }
    const seats = this.seatsByRoom.get(roomId) ?? [];
    const ts = this.nextIso();
    if (seatId === null) {
      const remaining = seats.filter((s) => !s.is_bot);
      const removedAny = remaining.length !== seats.length;
      this.seatsByRoom.set(roomId, remaining);
      if (removedAny) {
        this.rooms.set(roomId, { ...room, version: room.version + 1, updated_at: ts });
      }
      return 'ok';
    }
    const existing = seats.find((s) => s.seat_id === seatId);
    if (existing && !existing.is_bot) {
      return 'human_occupied';
    }
    const remaining = seats.filter((s) => !(s.seat_id === seatId && s.is_bot));
    const removedAny = remaining.length !== seats.length;
    this.seatsByRoom.set(roomId, remaining);
    if (removedAny) {
      this.rooms.set(roomId, { ...room, version: room.version + 1, updated_at: ts });
    }
    return 'ok';
  }

  public async setSeatConnection(
    roomId: string,
    userId: string,
    connected: boolean,
  ): Promise<void> {
    const seats = this.seatsByRoom.get(roomId);
    if (!seats) {
      return;
    }
    const ts = this.nextIso();
    const idx = seats.findIndex((s) => s.user_id === userId);
    if (idx !== -1) {
      const prev = seats[idx]!;
      seats[idx] = { ...prev, connected, last_seen_at: ts };
    }
  }

  public async leaveLobby(roomId: string, userId: string): Promise<LeaveLobbyOutcome> {
    const room = this.rooms.get(roomId);
    if (!room) {
      throw new Error(`Room ${roomId} not found`);
    }
    if (room.status !== 'WAITING') {
      return { status: room.status, version: room.version, removed: false };
    }
    const seats = this.seatsByRoom.get(roomId) ?? [];
    const removedSeat = seats.find((s) => s.user_id === userId && !s.is_bot);
    const beforeLen = seats.length;
    const remaining = seats
      .filter((s) => !(s.user_id === userId && !s.is_bot))
      .sort((a, b) => a.seat_id - b.seat_id);
    const removed = remaining.length !== beforeLen;
    const remainingHumans = remaining.filter((s) => !s.is_bot);
    const ts = this.nextIso();
    if (remainingHumans.length === 0) {
      this.seatsByRoom.set(roomId, []);
      const updated: RoomRow = {
        ...room,
        status: 'ABANDONED',
        abandoned_by_seat_id: removedSeat?.seat_id ?? room.abandoned_by_seat_id ?? null,
        version: room.version + 1,
        updated_at: ts,
      };
      this.rooms.set(roomId, updated);
      return { status: updated.status, version: updated.version, removed };
    }
    this.seatsByRoom.set(roomId, remaining);
    const nextHost =
      room.host_user_id === userId ? remainingHumans[0]!.user_id : room.host_user_id;
    const updated: RoomRow = {
      ...room,
      host_user_id: nextHost,
      version: room.version + (removed ? 1 : 0),
      updated_at: ts,
    };
    this.rooms.set(roomId, updated);
    return { status: updated.status, version: updated.version, removed };
  }

  public async commitRoom(input: CommitRoomInput): Promise<CommitRoomOutcome> {
    if (this.commitHook) {
      const hook = this.commitHook;
      this.commitHook = null;
      hook();
    }
    const room = this.rooms.get(input.roomId);
    if (!room || room.version !== input.expectedVersion) {
      return { ok: false };
    }
    const seats = this.seatsByRoom.get(input.roomId) ?? [];
    // Mirror SQL owner check: each view must belong to the true owner of that seat.
    for (const view of input.views) {
      const owner = seats.find(
        (s) => s.seat_id === view.seat_id && s.user_id === view.user_id,
      );
      if (!owner) {
        throw new Error(`view owner mismatch for seat ${view.seat_id}`);
      }
    }

    const actorSeat = input.actor ? seats.find((s) => s.user_id === input.actor!.userId) : undefined;
    const abandonedBySeatId =
      input.status === 'ABANDONED'
        ? (input.abandonedBySeatId ?? actorSeat?.seat_id ?? room.abandoned_by_seat_id ?? null)
        : room.abandoned_by_seat_id;
    const nextVersion = room.version + 1;
    const ts = this.nextIso();
    this.rooms.set(input.roomId, {
      ...room,
      status: input.status,
      ...(abandonedBySeatId !== undefined ? { abandoned_by_seat_id: abandonedBySeatId } : {}),
      full_state: cloneJson(input.fullState),
      version: nextVersion,
      updated_at: ts,
    });

    let viewMap = this.viewsByRoom.get(input.roomId);
    if (!viewMap) {
      viewMap = new Map();
      this.viewsByRoom.set(input.roomId, viewMap);
    }
    for (const view of input.views) {
      const prev = viewMap.get(view.seat_id);
      const incomingSignals = view.team_signals ? cloneJson(view.team_signals) : [];
      const prevSignals = prev ? cloneJson(prev.team_signals) : [];
      const nextSignals = input.resetSignals
        ? incomingSignals.slice(-24)
        : incomingSignals.length > 0
          ? [...prevSignals, ...incomingSignals].slice(-24)
          : prevSignals;
      viewMap.set(view.seat_id, {
        room_id: input.roomId,
        seat_id: view.seat_id,
        user_id: view.user_id,
        version: nextVersion,
        observation: cloneJson(view.observation),
        last_events: cloneJson(view.last_events),
        team_signals: nextSignals,
        updated_at: ts,
      });
    }

    if (input.actor) {
      await this.setSeatConnection(input.roomId, input.actor.userId, input.actor.connected);
    }
    return { ok: true, version: nextVersion };
  }

  public async getSeatView(roomId: string, seatId: SeatId): Promise<RoomSeatViewRow | null> {
    const view = this.viewsByRoom.get(roomId)?.get(seatId);
    return view ? cloneJson(view) : null;
  }

  public async appendTeamSignal(input: AppendTeamSignalInput): Promise<number> {
    const viewMap = this.viewsByRoom.get(input.roomId);
    if (!viewMap) {
      return 0;
    }
    const ts = this.nextIso();
    let updated = 0;
    for (const seatId of input.recipientSeatIds) {
      if (seatId % 2 !== input.senderSeatId % 2) {
        continue; // Enforce SQL rule: only same side receives signal
      }
      const existing = viewMap.get(seatId);
      if (!existing) {
        continue;
      }
      const combined = [...existing.team_signals, cloneJson(input.signal)];
      const trimmed = combined.slice(Math.max(0, combined.length - Math.max(input.maxKept, 1)));
      viewMap.set(seatId, {
        ...existing,
        team_signals: trimmed,
        updated_at: ts,
      });
      updated += 1;
    }
    return updated;
  }
}

// Deterministic UUID + byte source
function makeDeps(store: RoomStore, seedStart = 1): RoomServiceDeps {
  let state = seedStart >>> 0;
  let idCounter = 0;
  let clockCounter = 0;

  const randomBytes: RandomBytes = (len) => {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i += 1) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      out[i] = (state >>> 16) & 0xff;
    }
    return out;
  };

  return {
    store,
    randomBytes,
    generateId: () => {
      idCounter += 1;
      const tail = String(idCounter).padStart(12, '0');
      return `11111111-1111-4111-8111-${tail}`;
    },
    now: () => {
      clockCounter += 1;
      return `2026-12-06T04:00:${String(clockCounter % 60).padStart(2, '0')}.000Z`;
    },
  };
}

function userUuid(index: number): string {
  return `aaaaaaaa-aaaa-4aaa-8aaa-${String(index + 1).padStart(12, '0')}`;
}

function assertZeroCheatingViews(store: InMemoryRoomStore, roomId: string): void {
  const room = store.rooms.get(roomId);
  expect(room).toBeDefined();
  const fullState = room?.full_state;
  expect(fullState).not.toBeNull();
  const state = fullState as MatchState;
  const viewMap = store.viewsByRoom.get(roomId);
  expect(viewMap).toBeDefined();
  expect(viewMap!.size).toBe(state.config.playerCount);

  const seats = store.seatsByRoom.get(roomId)!;

  for (let seatId = 0; seatId < state.config.playerCount; seatId += 1) {
    const viewRow = viewMap!.get(seatId)!;
    expect(viewRow).toBeDefined();
    const expectedOwner = seats.find((s) => s.seat_id === seatId)!;
    expect(viewRow.user_id).toBe(expectedOwner.user_id);
    expect(viewRow.version).toBe(room!.version);

    // 1. Exact match with single-source-of-truth engine projection
    const expectedObs = JSON.parse(JSON.stringify(toPlayerObservation(state, seatId)));
    expect(viewRow.observation).toEqual(expectedObs);

    // 2. Serialized view never contains internal/hidden keys
    const serialized = JSON.stringify(viewRow);
    expect(serialized).not.toContain('"rngState"');
    expect(serialized).not.toContain('"initialHand"');
    expect(serialized).not.toContain('"full_state"');
    expect(serialized).not.toContain('"duels"');

    // 3. No rival or undealt unplayed cards exist anywhere inside this player's view
    const visibleToViewer = new Set<string>();
    for (const card of viewRow.observation.myHand) {
      visibleToViewer.add(card.id);
    }
    for (const s of viewRow.observation.seats) {
      for (const card of s.cardsPlayed) {
        visibleToViewer.add(card.id);
      }
    }
    for (const trick of viewRow.observation.tricks) {
      for (const play of trick.plays) {
        visibleToViewer.add(play.card.id);
      }
    }

    const hiddenCards = new Set<string>();
    for (const s of state.seats) {
      if (s.seatId !== seatId) {
        for (const card of s.hand) {
          hiddenCards.add(card.id);
        }
      }
    }
    // Also include undealt cards from the 40-card Spanish deck
    for (const card of ALL_CARDS) {
      if (!visibleToViewer.has(card.id)) {
        hiddenCards.add(card.id);
      }
    }

    for (const hiddenId of hiddenCards) {
      expect(serialized).not.toContain(`"${hiddenId}"`);
    }
  }
}

function chooseTestAction(
  legalActions: readonly Action[],
  handNumber: number,
  currentTrucoLevel: 0 | 1 | 2 | 3,
): Action {
  const startNext = legalActions.find((a) => a.type === 'START_NEXT_HAND');
  if (startNext) {
    return startNext;
  }
  // Accept pending bets so matches progress decisively
  const acceptFlor = legalActions.find((a) => a.type === 'CON_FLOR_QUIERO');
  if (acceptFlor) {
    return acceptFlor;
  }
  const declareFlor = legalActions.find((a) => a.type === 'DECLARE_FLOR');
  if (declareFlor) {
    return declareFlor;
  }
  const acceptEnvido = legalActions.find((a) => a.type === 'ACCEPT_ENVIDO');
  if (acceptEnvido) {
    return acceptEnvido;
  }
  const acceptTruco = legalActions.find((a) => a.type === 'ACCEPT_TRUCO');
  if (acceptTruco) {
    return acceptTruco;
  }
  // Call Truco / Retruco on even hands so 15/30-pt matches finish swiftly and test betting
  if (handNumber % 2 === 1 && currentTrucoLevel === 0) {
    const truco = legalActions.find((a) => a.type === 'CALL_TRUCO');
    if (truco) {
      return truco;
    }
  }
  if (handNumber % 4 === 1 && currentTrucoLevel === 1) {
    const retruco = legalActions.find((a) => a.type === 'CALL_RETRUCO');
    if (retruco) {
      return retruco;
    }
  }
  const playCard = legalActions.find((a) => a.type === 'PLAY_CARD');
  if (playCard) {
    return playCard;
  }
  return legalActions[0]!;
}

// ---------------------------------------------------------------------------
// 1. Static verification of Postgres schema, RLS, Realtime & bridge parity
// ---------------------------------------------------------------------------

describe('Sprint 6 — Schema Postgres, RLS, Realtime y paridad de protocolo', () => {
  it('mantiene paridad exacta entre ROOM_TEAM_SIGNAL_IDS y TEAM_SIGNAL_ORDER de src/ai/', () => {
    expect(ROOM_TEAM_SIGNAL_IDS).toEqual(TEAM_SIGNAL_ORDER);
  });

  it('0001_truco_multiplayer.sql cumple RLS estricto, Realtime sin rooms e índices obligatorios', () => {
    const sql = migrationSql.toLowerCase();

    // RLS habilitado en las 3 tablas
    expect(sql).toContain('alter table public.rooms enable row level security');
    expect(sql).toContain('alter table public.room_seats enable row level security');
    expect(sql).toContain('alter table public.room_seat_views enable row level security');

    // CERO políticas sobre public.rooms
    expect(sql).not.toMatch(/create\s+policy\s+[^;]*\bon\s+public\.rooms\b/);
    expect(sql).toContain('revoke all on table public.rooms from public, anon, authenticated');

    // Políticas estrictas de lectura en room_seats y room_seat_views
    expect(sql).toMatch(/create\s+policy\s+room_seats_select_members[\s\S]*?on\s+public\.room_seats[\s\S]*?for\s+select[\s\S]*?is_room_member/);
    expect(sql).toMatch(/create\s+policy\s+room_seat_views_select_own[\s\S]*?on\s+public\.room_seat_views[\s\S]*?for\s+select[\s\S]*?auth\.uid\(\)\s*\)\s*=\s*user_id/);

    // Realtime únicamente en room_seats y room_seat_views (jamás rooms)
    expect(sql).toContain('alter publication supabase_realtime add table public.room_seats');
    expect(sql).toContain('alter publication supabase_realtime add table public.room_seat_views');
    expect(sql).not.toContain('add table public.rooms');

    // Índices en rooms(code) y rooms(updated_at)
    expect(sql).toMatch(/create\s+index\s+if\s+not\s+exists\s+rooms_code_idx\s+on\s+public\.rooms\s*\(\s*code\s*\)/);
    expect(sql).toMatch(/create\s+index\s+if\s+not\s+exists\s+rooms_updated_at_idx\s+on\s+public\.rooms\s*\(\s*updated_at\s*\)/);
  });

  it('genera códigos de 4 símbolos sin ambiguos O/0/I/1 y sanea nombres sin HTML', () => {
    const store = new InMemoryRoomStore();
    const deps = makeDeps(store, 999);
    for (let i = 0; i < 40; i += 1) {
      const code = generateRoomCode(deps.randomBytes);
      expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}$/);
      expect(code).not.toMatch(/[OI01]/);
    }

    expect(sanitizeDisplayName('<script>alert(1)</script>  Pepe\u202E ', defaultDisplayName(0))).toBe(
      'alert(1) Pepe',
    );
    expect(sanitizeDisplayName('   <b></b>   ', 'Jugador 1')).toBe('Jugador 1');
    expect(sanitizeDisplayName('NombreMuyLargoDeMasDeVeinticuatroCaracteres', 'Jugador 1').length).toBeLessThanOrEqual(24);
  });

  it('asigna asientos con preferencia de equipo en 2v2/3v3 y fallback si está lleno', () => {
    expect(pickSeat(4, [0], 0)).toBe(2);
    expect(pickSeat(4, [0, 2], 0)).toBe(1); // equipo 0 lleno -> cae al menor libre del rival
    expect(pickSeat(6, [0], 1)).toBe(1);
    expect(pickSeat(6, [0, 1, 2], 1)).toBe(3);
    expect(pickSeat(6, [0, 1, 2, 3, 4, 5], 1)).toBeNull();

    const cfg = buildRulesConfig({ playerCount: 4, targetScore: 30, withFlor: true });
    expect(cfg.trucoResponderMode).toBe('team_pie');
    expect(cfg.playerCount).toBe(4);
    expect(cfg.withFlor).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 2. Full lifecycle in 1v1, 2v2 and 3v3 + Zero-Cheating every turn
// ---------------------------------------------------------------------------

describe('Sprint 6 — Ciclo completo de sala 1v1, 2v2 y 3v3 con Zero-Cheating estricto', () => {
  const configs: readonly {
    readonly label: string;
    readonly config: RoomConfig;
    readonly seed: number;
    readonly expectPicaPica: boolean;
  }[] = [
    {
      label: '1v1 (15 pts, sin flor)',
      config: { playerCount: 2, targetScore: 15, withFlor: false },
      seed: 101,
      expectPicaPica: false,
    },
    {
      label: '2v2 (15 pts, con flor)',
      config: { playerCount: 4, targetScore: 15, withFlor: true },
      seed: 202,
      expectPicaPica: false,
    },
    {
      label: '3v3 (30 pts, con Pica-Pica)',
      config: { playerCount: 6, targetScore: 30, withFlor: false },
      seed: 303,
      expectPicaPica: true,
    },
  ];

  for (const scenario of configs) {
    it(`completa crear -> unir -> arrancar -> jugar hasta MATCH_OVER en ${scenario.label}`, async () => {
      const store = new InMemoryRoomStore();
      const deps = makeDeps(store, scenario.seed);
      const n = scenario.config.playerCount;
      const users = Array.from({ length: n }, (_, i) => userUuid(i));

      // 1. Host crea sala -> seat 0, WAITING
      const created = await createRoom(deps, users[0]!, {
        config: scenario.config,
        displayName: `<b>Host</b>`,
      });
      expect(created.seatId).toBe(0);
      expect(created.room.status).toBe('WAITING');
      expect(created.room.code).toMatch(/^[A-HJ-NP-Z2-9]{4}$/);
      expect(created.room.seats).toHaveLength(1);
      expect(created.room.seats[0]?.displayName).toBe('Host');

      const roomId = created.room.roomId;
      const code = created.room.code;

      // 2. Se unen los restantes jugadores (con preferencia de equipo en 2v2/3v3)
      const userBySeat = new Map<SeatId, string>([[0, users[0]!]]);
      for (let idx = 1; idx < n; idx += 1) {
        const preferredTeam = n > 2 ? ((idx % 2) as 0 | 1) : undefined;
        const joined = await joinRoom(deps, users[idx]!, {
          code: code.toLowerCase(), // normaliza minúsculas
          displayName: `Player ${idx + 1}`,
          ...(preferredTeam !== undefined ? { preferredTeam } : {}),
        });
        expect(joined.reconnected).toBe(false);
        userBySeat.set(joined.seatId, users[idx]!);

        if (idx < n - 1) {
          expect(joined.room.status).toBe('WAITING');
          expect(joined.view).toBeNull();
        } else {
          // El jugador N dispara el inicio automático
          expect(joined.room.status).toBe('PLAYING');
          expect(joined.room.seats).toHaveLength(n);
          expect(joined.view).not.toBeNull();
          expect(joined.view!.observation.config.trucoResponderMode).toBe('team_pie');
        }
      }

      // Un jugador extra es rechazado con ROOM_FULL
      await expect(
        joinRoom(deps, userUuid(99), { code, displayName: 'Intruso' }),
      ).rejects.toMatchObject({ code: 'ROOM_FULL' });

      // Zero-Cheating inicial tras repartir
      assertZeroCheatingViews(store, roomId);

      // 3. Jugar manos hasta MATCH_OVER verificando Zero-Cheating en cada paso
      let sawPicaPica = false;
      const seenManos = new Set<number>();
      let steps = 0;

      while (steps < 600) {
        const room = store.rooms.get(roomId)!;
        if (room.status === 'FINISHED') {
          break;
        }
        const state = room.full_state!;
        seenManos.add(state.manoSeatId);
        if (state.handMode === 'PICA_PICA') {
          sawPicaPica = true;
        }

        // Verificar que la vista de cada asiento coincida y que sólo quien tiene turno pueda actuar
        const actingSeatId =
          state.phase === 'HAND_OVER' ? 0 : state.activeSeatId!;
        const actingView = await store.getSeatView(roomId, actingSeatId);
        expect(actingView).not.toBeNull();

        const action = chooseTestAction(
          actingView!.observation.legalActions,
          state.handNumber,
          actingView!.observation.truco.level,
        );

        const actorUid = userBySeat.get(actingSeatId)!;
        const res = await submitAction(deps, actorUid, {
          roomId,
          action,
          expectedVersion: room.version,
        });

        expect(res.observation.viewerSeatId).toBe(actingSeatId);
        expect(JSON.stringify(res.observation)).not.toContain('"rngState"');
        expect(JSON.stringify(res.observation)).not.toContain('"initialHand"');

        assertZeroCheatingViews(store, roomId);
        steps += 1;
      }

      const finalRoom = store.rooms.get(roomId)!;
      expect(finalRoom.status).toBe('FINISHED');
      expect(finalRoom.full_state?.phase).toBe('MATCH_OVER');
      expect(finalRoom.full_state?.matchWinner).not.toBeNull();
      expect(seenManos.size).toBeGreaterThanOrEqual(2); // rotó manoSeatId
      if (scenario.expectPicaPica) {
        expect(sawPicaPica).toBe(true);
      }

      // Acciones tras MATCH_OVER son rechazadas con ROOM_NOT_ACTIVE
      await expect(
        submitAction(deps, users[0]!, {
          roomId,
          action: { type: 'START_NEXT_HAND' },
        }),
      ).rejects.toMatchObject({ code: 'ROOM_NOT_ACTIVE' });
    });
  }
});

// ---------------------------------------------------------------------------
// 3. Isolated team signals (seatId % 2)
// ---------------------------------------------------------------------------

describe('Sprint 6 — Señas de equipo aisladas por bando', () => {
  it('en 2v2 y 3v3 las señas llegan exclusivamente al mismo equipo y se limpian en la siguiente mano', async () => {
    for (const playerCount of [4, 6] as const) {
      const store = new InMemoryRoomStore();
      const deps = makeDeps(store, 55 + playerCount);
      const users = Array.from({ length: playerCount }, (_, i) => userUuid(i));

      const created = await createRoom(deps, users[0]!, {
        config: { playerCount, targetScore: 30, withFlor: false },
        displayName: 'Host',
      });
      const roomId = created.room.roomId;
      for (let i = 1; i < playerCount; i += 1) {
        await joinRoom(deps, users[i]!, {
          code: created.room.code,
          displayName: `J${i + 1}`,
          preferredTeam: (i % 2) as 0 | 1,
        });
      }

      // Equipo 0 (seat 0) envía una seña
      const sig0 = await sendSignal(deps, users[0]!, {
        roomId,
        signal: 'ancho_espada',
      });
      const expectedTeam0 = playerCount === 4 ? [0, 2] : [0, 2, 4];
      const expectedTeam1 = playerCount === 4 ? [1, 3] : [1, 3, 5];
      expect(sig0.recipientSeatIds).toEqual(expectedTeam0);

      for (const s0 of expectedTeam0) {
        const view = await store.getSeatView(roomId, s0);
        expect(view?.team_signals.map((s) => s.signal)).toEqual(['ancho_espada']);
      }
      for (const s1 of expectedTeam1) {
        const view = await store.getSeatView(roomId, s1);
        expect(view?.team_signals).toEqual([]);
      }

      // Equipo 1 (seat 1) envía otra seña -> jamás contamina al equipo 0
      const sig1 = await sendSignal(deps, users[1]!, {
        roomId,
        signal: 'siete_oro',
      });
      expect(sig1.recipientSeatIds).toEqual(expectedTeam1);
      for (const s0 of expectedTeam0) {
        const view = await store.getSeatView(roomId, s0);
        expect(view?.team_signals.map((s) => s.signal)).toEqual(['ancho_espada']);
      }
      for (const s1 of expectedTeam1) {
        const view = await store.getSeatView(roomId, s1);
        expect(view?.team_signals.map((s) => s.signal)).toEqual(['siete_oro']);
      }

      // Rate limit por mano y asiento
      for (let k = 1; k < MAX_SIGNALS_PER_SEAT_PER_HAND; k += 1) {
        await sendSignal(deps, users[0]!, { roomId, signal: 'ciego' });
      }
      await expect(
        sendSignal(deps, users[0]!, { roomId, signal: 'dos' }),
      ).rejects.toMatchObject({ code: 'RATE_LIMITED' });

      // Avanzar a la mano siguiente limpia todas las señas previas
      let guard = 0;
      while (store.rooms.get(roomId)!.full_state!.phase !== 'HAND_OVER' && guard < 40) {
        const st = store.rooms.get(roomId)!.full_state!;
        const actor = st.activeSeatId!;
        const view = (await store.getSeatView(roomId, actor))!;
        const mazo = view.observation.legalActions.find((a) => a.type === 'GO_TO_MAZO');
        const act = mazo ?? chooseTestAction(view.observation.legalActions, st.handNumber, st.truco.level);
        await submitAction(deps, users[actor]!, { roomId, action: act });
        guard += 1;
      }
      expect(store.rooms.get(roomId)!.full_state!.phase).toBe('HAND_OVER');
      await submitAction(deps, users[0]!, {
        roomId,
        action: { type: 'START_NEXT_HAND' },
      });
      for (let s = 0; s < playerCount; s += 1) {
        const view = await store.getSeatView(roomId, s);
        expect(view?.team_signals).toEqual([]);
      }
    }
  });

  it('rechaza señas en 1v1, señas inválidas y recorta historial a MAX_TEAM_SIGNALS_KEPT', async () => {
    const store = new InMemoryRoomStore();
    const deps = makeDeps(store, 777);
    const created = await createRoom(deps, userUuid(0), {
      config: { playerCount: 2, targetScore: 15, withFlor: false },
      displayName: 'A',
    });
    await joinRoom(deps, userUuid(1), { code: created.room.code, displayName: 'B' });

    await expect(
      sendSignal(deps, userUuid(0), { roomId: created.room.roomId, signal: 'ancho_espada' }),
    ).rejects.toMatchObject({ code: 'INVALID_REQUEST' });

    // Caso 2v2: señal desconocida y límite MAX_TEAM_SIGNALS_KEPT en el store
    const store4 = new InMemoryRoomStore();
    const deps4 = makeDeps(store4, 888);
    const room4 = await createRoom(deps4, userUuid(0), {
      config: { playerCount: 4, targetScore: 30, withFlor: false },
      displayName: 'A',
    });
    for (let i = 1; i < 4; i += 1) {
      await joinRoom(deps4, userUuid(i), { code: room4.room.code, displayName: `U${i}` });
    }
    await expect(
      sendSignal(deps4, userUuid(0), { roomId: room4.room.roomId, signal: 'falsa' }),
    ).rejects.toMatchObject({ code: 'INVALID_REQUEST' });

    // Verifica que appendTeamSignal conserve como máximo MAX_TEAM_SIGNALS_KEPT y nunca filtre al rival
    for (let n = 0; n < MAX_TEAM_SIGNALS_KEPT + 5; n += 1) {
      await store4.appendTeamSignal({
        roomId: room4.room.roomId,
        senderSeatId: 0,
        recipientSeatIds: [0, 1, 2, 3], // incluso si se pasaran rivales, SQL/store filtra por % 2
        signal: {
          seatId: 0,
          teamId: 0,
          signal: 'tres',
          handNumber: 1,
          sentAt: `2026-12-06T00:00:${String(n).padStart(2, '0')}Z`,
        },
        maxKept: MAX_TEAM_SIGNALS_KEPT,
      });
    }
    expect((await store4.getSeatView(room4.room.roomId, 0))?.team_signals.length).toBe(
      MAX_TEAM_SIGNALS_KEPT,
    );
    expect((await store4.getSeatView(room4.room.roomId, 1))?.team_signals.length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 4. Optimistic locking, reconnection, leave and HTTP/CORS pipeline
// ---------------------------------------------------------------------------

describe('Sprint 6 — Optimistic locking, reconexión idempotente, leave y capa HTTP', () => {
  it('resuelve acciones concurrentes con expectedVersion -> 409 VERSION_CONFLICT y reintenta sin expectedVersion', async () => {
    const store = new InMemoryRoomStore();
    const deps = makeDeps(store, 42);
    const u0 = userUuid(0);
    const u1 = userUuid(1);

    const created = await createRoom(deps, u0, {
      config: { playerCount: 2, targetScore: 15, withFlor: false },
      displayName: 'Uno',
    });
    const roomId = created.room.roomId;
    const joined = await joinRoom(deps, u1, { code: created.room.code, displayName: 'Dos' });
    const initialVersion = joined.room.version;
    const obs0 = (await store.getSeatView(roomId, 0))!.observation;
    const firstCard = obs0.myHand[0]!;

    // Dos envíos concurrentes con la MISMA expectedVersion (simulando doble tap / carrera)
    const [r1, r2] = await Promise.allSettled([
      submitAction(deps, u0, {
        roomId,
        action: { type: 'PLAY_CARD', seatId: 0, cardId: firstCard.id },
        expectedVersion: initialVersion,
      }),
      submitAction(deps, u0, {
        roomId,
        action: { type: 'CALL_TRUCO', seatId: 0 },
        expectedVersion: initialVersion,
      }),
    ]);

    expect(r1.status).toBe('fulfilled');
    expect(r2.status).toBe('rejected');
    if (r2.status === 'rejected') {
      expect(r2.reason).toMatchObject({
        code: 'VERSION_CONFLICT',
        httpStatus: 409,
        currentVersion: initialVersion + 1,
      });
    }

    // Carrera real en medio del commit (expectedVersion presente vs ausente)
    const currentRoom = (await store.findRoomById(roomId))!;
    store.commitHook = () => {
      // Otro commit incrementó la versión entre lectura y UPDATE ... WHERE version = $2
      const r = store.rooms.get(roomId)!;
      store.rooms.set(roomId, { ...r, version: r.version + 1 });
    };
    await expect(
      submitAction(deps, u1, {
        roomId,
        action: { type: 'CALL_TRUCO', seatId: 1 },
        expectedVersion: currentRoom.version,
      }),
    ).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });

    // Sin expectedVersion, un conflicto puntual en commit reintenta contra el estado fresco y logra aplicar
    const afterHookRoom = (await store.findRoomById(roomId))!;
    store.commitHook = () => {
      const r = store.rooms.get(roomId)!;
      store.rooms.set(roomId, { ...r, version: r.version + 1 });
    };
    const retried = await submitAction(deps, u1, {
      roomId,
      action: { type: 'CALL_TRUCO', seatId: 1 },
    });
    expect(retried.version).toBe(afterHookRoom.version + 2);
    expect(retried.observation.truco.pendingLevel).toBe(1);
  });

  it('reconexión idempotente preserva asiento, restaura connected=true y devuelve vista filtrada', async () => {
    const store = new InMemoryRoomStore();
    const deps = makeDeps(store, 1234);
    const u0 = userUuid(0);
    const u1 = userUuid(1);

    const created = await createRoom(deps, u0, {
      config: { playerCount: 2, targetScore: 30, withFlor: false },
      displayName: 'Host',
    });
    const roomId = created.room.roomId;

    // Reconexión en lobby (WAITING)
    await store.setSeatConnection(roomId, u0, false);
    const reLobby = await joinRoom(deps, u0, { code: created.room.code, displayName: 'OtroNombre' });
    expect(reLobby.reconnected).toBe(true);
    expect(reLobby.seatId).toBe(0);
    expect(reLobby.view).toBeNull();
    expect(reLobby.room.seats[0]?.connected).toBe(true);

    // Arranca partida y se desconecta u1
    await joinRoom(deps, u1, { code: created.room.code, displayName: 'Invitado' });
    await store.setSeatConnection(roomId, u1, false);

    const rePlay = await joinRoom(deps, u1, { code: created.room.code, displayName: 'Invitado' });
    expect(rePlay.reconnected).toBe(true);
    expect(rePlay.seatId).toBe(1);
    expect(rePlay.room.status).toBe('PLAYING');
    expect(rePlay.room.seats[1]?.connected).toBe(true);
    expect(rePlay.view?.observation.viewerSeatId).toBe(1);
    expect(rePlay.view?.observation.myHand).toHaveLength(3);
  });

  it('room-leave transfiere host o cierra sala en WAITING y resuelve abandono controlado en PLAYING', async () => {
    const store = new InMemoryRoomStore();
    const deps = makeDeps(store, 77);
    const u0 = userUuid(0);
    const u1 = userUuid(1);
    const u2 = userUuid(2);
    const u3 = userUuid(3);

    const created = await createRoom(deps, u0, {
      config: { playerCount: 4, targetScore: 15, withFlor: false },
      displayName: 'Host0',
    });
    const roomId = created.room.roomId;
    await joinRoom(deps, u1, { code: created.room.code, displayName: 'Guest1' });

    // Host sale en WAITING -> transfiere host a Guest1
    const left0 = await leaveRoom(deps, u0, { roomId });
    expect(left0.outcome).toBe('LEFT_LOBBY');
    expect(left0.status).toBe('WAITING');
    expect((await store.findRoomById(roomId))?.host_user_id).toBe(u1);

    // Último jugador sale en WAITING -> ROOM_CLOSED (ABANDONED)
    const left1 = await leaveRoom(deps, u1, { roomId });
    expect(left1.outcome).toBe('ROOM_CLOSED');
    expect(left1.status).toBe('ABANDONED');

    // Nueva sala PLAYING: salir provoca abandono controlado y evento ROOM_ABANDONED
    const room2 = await createRoom(deps, u0, {
      config: { playerCount: 4, targetScore: 15, withFlor: false },
      displayName: 'A',
    });
    await joinRoom(deps, u1, { code: room2.room.code, displayName: 'B' });
    await joinRoom(deps, u2, { code: room2.room.code, displayName: 'C' });
    await joinRoom(deps, u3, { code: room2.room.code, displayName: 'D' });

    const abandoned = await leaveRoom(deps, u2, { roomId: room2.room.roomId });
    expect(abandoned.outcome).toBe('MATCH_ABANDONED');
    expect(abandoned.status).toBe('ABANDONED');
    const view1 = await store.getSeatView(room2.room.roomId, 1);
    expect(view1?.last_events).toEqual([{ type: 'ROOM_ABANDONED', bySeatId: 2, winnerTeam: 1 }]);

    // Salir nuevamente cuando ya cerró -> ALREADY_CLOSED
    const already = await leaveRoom(deps, u1, { roomId: room2.room.roomId });
    expect(already.outcome).toBe('ALREADY_CLOSED');
  });

  it('capa HTTP valida CORS, JWT, método POST, errores de autorización/turno/ilegalidad', async () => {
    const store = new InMemoryRoomStore();
    const deps = makeDeps(store, 901);
    const u0 = userUuid(0);
    const u1 = userUuid(1);

    const tokenToUser: Record<string, string> = {
      'tok-0': u0,
      'tok-1': u1,
    };

    const makeHttp = <R,>(fn: Parameters<typeof createRoomHttpHandler<R>>[0]) =>
      createRoomHttpHandler(fn, {
        cors: { allowedOrigins: ['https://truco.example'] },
        verifyJwt: async (jwt) => {
          const id = tokenToUser[jwt];
          return id ? { id } : null;
        },
        createServiceDeps: () => deps,
      });

    const httpCreate = makeHttp(createRoom);
    const httpJoin = makeHttp(joinRoom);
    const httpAction = makeHttp(submitAction);

    // CORS bloqueado para origen extraño
    const badOriginRes = await httpCreate(
      new Request('https://edge.local/room-create', {
        method: 'POST',
        headers: { Origin: 'https://evil.example' },
      }),
    );
    expect(badOriginRes.status).toBe(403);

    // Preflight OPTIONS permitido
    const preflight = await httpCreate(
      new Request('https://edge.local/room-create', {
        method: 'OPTIONS',
        headers: { Origin: 'https://truco.example' },
      }),
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe('https://truco.example');

    // Sin token -> 401
    const noAuth = await httpCreate(
      new Request('https://edge.local/room-create', {
        method: 'POST',
        headers: { Origin: 'https://truco.example' },
        body: '{}',
      }),
    );
    expect(noAuth.status).toBe(401);

    // Crear y unir vía HTTP
    const createRes = await httpCreate(
      new Request('https://edge.local/room-create', {
        method: 'POST',
        headers: {
          Origin: 'https://truco.example',
          Authorization: 'Bearer tok-0',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          config: { playerCount: 2, targetScore: 15, withFlor: false },
          displayName: 'Ana',
        }),
      }),
    );
    expect(createRes.status).toBe(200);
    expect(createRes.headers.get('Cache-Control')).toBe('no-store');
    const createdJson = (await createRes.json()) as RoomResult<RoomCreateResponse>;
    expect(createdJson.ok).toBe(true);
    if (!createdJson.ok) {
      throw new Error('Expected create success');
    }

    const joinRes = await httpJoin(
      new Request('https://edge.local/room-join', {
        method: 'POST',
        headers: {
          Origin: 'https://truco.example',
          Authorization: 'Bearer tok-1',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ code: createdJson.data.room.code, displayName: 'Beto' }),
      }),
    );
    const joinJson = (await joinRes.json()) as RoomResult<RoomJoinResponse>;
    expect(joinRes.status).toBe(200);
    expect(joinJson.ok).toBe(true);

    // Impersonar asiento rival -> 403 UNAUTHORIZED
    const impersonateRes = await httpAction(
      new Request('https://edge.local/room-action', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok-1',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          roomId: createdJson.data.room.roomId,
          action: { type: 'CALL_TRUCO', seatId: 0 },
        }),
      }),
    );
    expect(impersonateRes.status).toBe(403);
    const impersonateJson = (await impersonateRes.json()) as { ok: false; error: RoomErrorPayload };
    expect(impersonateJson.error.code).toBe('UNAUTHORIZED');

    // Actuar fuera de turno -> 409 NOT_YOUR_TURN
    const outOfTurnRes = await httpAction(
      new Request('https://edge.local/room-action', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok-1',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          roomId: createdJson.data.room.roomId,
          action: { type: 'CALL_TRUCO', seatId: 1 },
        }),
      }),
    );
    expect(outOfTurnRes.status).toBe(409);
    const outOfTurnJson = (await outOfTurnRes.json()) as { ok: false; error: RoomErrorPayload };
    expect(outOfTurnJson.error.code).toBe('NOT_YOUR_TURN');

    // Acción ilegal en su propio turno -> 422 ILLEGAL_ACTION
    const illegalRes = await httpAction(
      new Request('https://edge.local/room-action', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok-0',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          roomId: createdJson.data.room.roomId,
          action: { type: 'ACCEPT_TRUCO', seatId: 0 },
        }),
      }),
    );
    expect(illegalRes.status).toBe(422);
    const illegalJson = (await illegalRes.json()) as { ok: false; error: RoomErrorPayload };
    expect(illegalJson.error.code).toBe('ILLEGAL_ACTION');

    // Método GET rechazado -> 405
    const getRes = await httpAction(
      new Request('https://edge.local/room-action', { method: 'GET' }),
    );
    expect(getRes.status).toBe(405);
  });
});
