import { describe, expect, it, vi } from 'vitest';
import {
  type Action,
  createMatch,
  DEFAULT_RULES_CONFIG,
  type SeatId,
  toPlayerObservation,
} from '../../src/engine/index.js';
import {
  type RoomBotsResponse,
  type RoomCreateResponse,
  type RoomLobbySnapshot,
} from '../../src/transport/protocol.js';
import {
  type SupabaseClientLike,
  SupabaseMatchTransport,
} from '../../src/transport/supabase-transport.js';
import type { TransportUpdate } from '../../src/transport/types.js';
import { renderOnlineLobbyView } from '../../src/ui/online-lobby-view.js';
import { createRoomHttpHandler } from '../../supabase/functions/_shared/http-handler.ts';
import type { RandomBytes } from '../../supabase/functions/_shared/room-logic.ts';
import {
  createRoom,
  joinRoom,
  leaveRoom,
  manageRoomBots,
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

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

class InMemoryBotRoomStore implements RoomStore {
  public readonly rooms = new Map<string, RoomRow>();
  public readonly seatsByRoom = new Map<string, RoomSeatRow[]>();
  public readonly viewsByRoom = new Map<string, Map<SeatId, RoomSeatViewRow>>();
  private tick = 0;

  private nextIso(): string {
    this.tick += 1;
    return `2026-12-07T03:${String(Math.floor(this.tick / 60) % 60).padStart(2, '0')}:${String(this.tick % 60).padStart(2, '0')}.000Z`;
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
        is_bot: false,
        bot_id: null,
        bot_difficulty: null,
        bot_personality: null,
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
    if (!room) return 'room_not_found';
    if (room.status !== 'WAITING') return 'room_not_waiting';
    const seats = this.seatsByRoom.get(input.roomId) ?? [];
    if (seats.some((s) => s.user_id === input.userId && !s.is_bot)) return 'already_seated';
    if (seats.length >= room.config.playerCount) return 'room_full';
    if (seats.some((s) => s.seat_id === input.seatId)) return 'seat_taken';
    const ts = this.nextIso();
    seats.push({
      room_id: input.roomId,
      seat_id: input.seatId,
      user_id: input.userId,
      display_name: input.displayName,
      connected: true,
      last_seen_at: ts,
      is_bot: false,
      bot_id: null,
      bot_difficulty: null,
      bot_personality: null,
    });
    this.rooms.set(input.roomId, { ...room, version: room.version + 1, updated_at: ts });
    return 'ok';
  }

  public async setRoomBot(input: SetRoomBotInput): Promise<SetRoomBotOutcome> {
    const room = this.rooms.get(input.roomId);
    if (!room) return 'room_not_found';
    if (room.status !== 'WAITING') return 'room_not_waiting';
    if (room.config.playerCount <= 2) return 'bots_not_allowed';
    const seats = this.seatsByRoom.get(input.roomId) ?? [];
    const existingIdx = seats.findIndex((s) => s.seat_id === input.seatId);
    const ts = this.nextIso();
    if (existingIdx !== -1) {
      if (!seats[existingIdx]!.is_bot) return 'human_occupied';
      seats[existingIdx] = {
        ...seats[existingIdx]!,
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
    this.rooms.set(input.roomId, { ...room, version: room.version + 1, updated_at: ts });
    return 'ok';
  }

  public async removeRoomBot(
    roomId: string,
    seatId: SeatId | null = null,
  ): Promise<RemoveRoomBotOutcome> {
    const room = this.rooms.get(roomId);
    if (!room) return 'room_not_found';
    if (room.status !== 'WAITING') return 'room_not_waiting';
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
    if (existing && !existing.is_bot) return 'human_occupied';
    const remaining = seats.filter((s) => !(s.seat_id === seatId && s.is_bot));
    const removedAny = remaining.length !== seats.length;
    this.seatsByRoom.set(roomId, remaining);
    if (removedAny) {
      this.rooms.set(roomId, { ...room, version: room.version + 1, updated_at: ts });
    }
    return 'ok';
  }

  public async setSeatConnection(roomId: string, userId: string, connected: boolean): Promise<void> {
    const seats = this.seatsByRoom.get(roomId);
    if (!seats) return;
    const ts = this.nextIso();
    const idx = seats.findIndex((s) => s.user_id === userId);
    if (idx !== -1) {
      seats[idx] = { ...seats[idx]!, connected, last_seen_at: ts };
    }
  }

  public async leaveLobby(roomId: string, userId: string): Promise<LeaveLobbyOutcome> {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error(`Room ${roomId} not found`);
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
    const room = this.rooms.get(input.roomId);
    if (!room || room.version !== input.expectedVersion) {
      return { ok: false };
    }
    const seats = this.seatsByRoom.get(input.roomId) ?? [];
    for (const view of input.views) {
      const owner = seats.find((s) => s.seat_id === view.seat_id && s.user_id === view.user_id);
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
    const row = this.viewsByRoom.get(roomId)?.get(seatId);
    return row ? cloneJson(row) : null;
  }

  public async appendTeamSignal(input: AppendTeamSignalInput): Promise<number> {
    const viewMap = this.viewsByRoom.get(input.roomId);
    if (!viewMap) return 0;
    const ts = this.nextIso();
    let count = 0;
    for (const seatId of input.recipientSeatIds) {
      if (seatId % 2 !== input.senderSeatId % 2) continue;
      const existing = viewMap.get(seatId);
      if (!existing) continue;
      const nextSignals = [...existing.team_signals, cloneJson(input.signal)].slice(-input.maxKept);
      viewMap.set(seatId, { ...existing, team_signals: nextSignals, updated_at: ts });
      count += 1;
    }
    return count;
  }
}

function makeUuid(n: number): string {
  return `aaaaaaaa-bbbb-4ccc-8ddd-${String(n).padStart(12, '0')}`;
}

function makeDeps(store: InMemoryBotRoomStore, seedOffset = 1): RoomServiceDeps {
  let byteCursor = seedOffset;
  let idSeq = 0;
  let clockSeq = 0;
  const randomBytes: RandomBytes = (length: number): Uint8Array => {
    const buf = new Uint8Array(length);
    for (let i = 0; i < length; i += 1) {
      byteCursor = (byteCursor * 73 + 41) & 0xff;
      buf[i] = byteCursor;
    }
    return buf;
  };
  return {
    store,
    randomBytes,
    generateId: () => {
      idSeq += 1;
      return `11111111-2222-4333-8444-${String(idSeq).padStart(12, '0')}`;
    },
    now: () => {
      clockSeq += 1;
      return `2026-12-07T03:00:${String(clockSeq % 60).padStart(2, '0')}.000Z`;
    },
  };
}

function pickSimpleHumanAction(legal: readonly Action[]): Action {
  const playCard = legal.find((a) => a.type === 'PLAY_CARD');
  if (playCard) return playCard;
  const acceptEnv = legal.find((a) => a.type === 'ACCEPT_ENVIDO');
  if (acceptEnv) return acceptEnv;
  const acceptTruco = legal.find((a) => a.type === 'ACCEPT_TRUCO');
  if (acceptTruco) return acceptTruco;
  const flor = legal.find((a) => a.type === 'DECLARE_FLOR');
  if (flor) return flor;
  const quieroFlor = legal.find((a) => a.type === 'CON_FLOR_QUIERO');
  if (quieroFlor) return quieroFlor;
  return legal[0]!;
}

describe('u31 — bots y dificultades autoritativas en salas 2v2 y 3v3', () => {
  it('rechaza bots en 1v1, bloquea no-anfitriones con 403 y protege sillas humanas', async () => {
    const store = new InMemoryBotRoomStore();
    const deps = makeDeps(store);
    const host = makeUuid(1);
    const guest = makeUuid(2);

    await expect(
      createRoom(deps, host, {
        config: { playerCount: 2, targetScore: 30, withFlor: false },
        displayName: 'Host',
        initialBots: [{ seatId: 1, difficulty: 'normal' }],
      }),
    ).rejects.toMatchObject({ code: 'INVALID_REQUEST' });

    const r1 = await createRoom(deps, host, {
      config: { playerCount: 2, targetScore: 15, withFlor: false },
      displayName: 'Host',
    });
    await expect(
      manageRoomBots(deps, host, {
        op: 'fill_bots',
        roomId: r1.room.roomId,
        difficulty: 'dificil',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_REQUEST' });

    const r2 = await createRoom(deps, host, {
      config: { playerCount: 4, targetScore: 15, withFlor: false },
      displayName: 'Host',
    });
    const joinedGuest = await joinRoom(deps, guest, {
      code: r2.room.code,
      displayName: 'Amigo',
    });
    expect(joinedGuest.seatId).toBe(1);

    // Invitado no anfitrión recibe 403 vía HTTP handler
    const handler = createRoomHttpHandler(manageRoomBots, {
      verifyJwt: async (jwt) => ({ id: jwt === 'guest-jwt' ? guest : host }),
      createServiceDeps: () => deps,
    });
    const res403 = await handler(
      new Request('https://example.supabase.co/functions/v1/room-bots', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer guest-jwt',
        },
        body: JSON.stringify({
          op: 'set_bot',
          roomId: r2.room.roomId,
          seatId: 2,
          difficulty: 'leyenda',
        }),
      }),
    );
    expect(res403.status).toBe(403);
    expect(await res403.json()).toMatchObject({ ok: false, error: { code: 'UNAUTHORIZED' } });

    // No permite pisar silla humana (seatId 1)
    await expect(
      manageRoomBots(deps, host, {
        op: 'set_bot',
        roomId: r2.room.roomId,
        seatId: 1,
        difficulty: 'leyenda',
      }),
    ).rejects.toMatchObject({ code: 'ROOM_FULL' });
  });

  it('preasigna bots, permite editar dificultades, no auto-arranca y juega una 2v2 completa hasta MATCH_OVER', async () => {
    const store = new InMemoryBotRoomStore();
    const deps = makeDeps(store, 7);
    const host = makeUuid(10);
    const friend = makeUuid(11);

    const created = await createRoom(deps, host, {
      config: { playerCount: 4, targetScore: 15, withFlor: false },
      displayName: 'Valen',
      initialBots: [
        { seatId: 1, difficulty: 'leyenda', botId: 'bot_63' },
        { seatId: 3, difficulty: 'muy_facil', botId: 'bot_07' },
      ],
    });
    const roomId = created.room.roomId;
    expect(created.room.status).toBe('WAITING');
    expect(created.room.seats).toHaveLength(3);
    expect(created.room.seats.find((s) => s.seatId === 1)).toMatchObject({
      isBot: true,
      botId: 'bot_63',
      displayName: 'Don Jacinto Ortiz',
      botDifficulty: 'leyenda',
    });

    // Host cambia la dificultad del bot de silla 3 a experto
    const edited = await manageRoomBots(deps, host, {
      op: 'set_bot',
      roomId,
      seatId: 3,
      difficulty: 'experto',
      botId: 'bot_07',
    });
    expect(edited.room.seats.find((s) => s.seatId === 3)?.botDifficulty).toBe('experto');

    // Entra el amigo a la única silla libre (#2, Nosotros) -> NO auto-arranca porque hay bots
    const friendJoined = await joinRoom(deps, friend, {
      code: created.room.code,
      displayName: 'Elpijalarga',
    });
    expect(friendJoined.seatId).toBe(2);
    expect(friendJoined.room.status).toBe('WAITING');
    expect(friendJoined.view).toBeNull();

    // Host inicia la partida
    const started = await manageRoomBots(deps, host, { op: 'start_match', roomId });
    expect(started.room.status).toBe('PLAYING');
    expect(started.view).not.toBeNull();
    // Zero-Cheating: nunca se exponen cartas de otros asientos ni rngState
    const rawViewJson = JSON.stringify(started.view);
    expect(rawViewJson).not.toContain('rngState');
    expect(rawViewJson).not.toContain('initialHand');

    const userBySeat = new Map<number, string>([
      [0, host],
      [2, friend],
    ]);

    let sawBotAsMano = false;
    let safety = 0;
    while (safety < 400) {
      safety += 1;
      const room = (await store.findRoomById(roomId))!;
      if (room.status === 'FINISHED') {
        expect(room.full_state?.phase).toBe('MATCH_OVER');
        break;
      }
      const state = room.full_state!;
      if (state.manoSeatId === 1 || state.manoSeatId === 3) {
        sawBotAsMano = true;
      }

      if (state.phase === 'HAND_OVER') {
        await submitAction(deps, host, {
          roomId,
          action: { type: 'START_NEXT_HAND' },
          expectedVersion: room.version,
        });
        continue;
      }

      const activeSeat = state.activeSeatId;
      expect(activeSeat === 0 || activeSeat === 2).toBe(true);
      const actorUid = userBySeat.get(activeSeat!)!;
      const view = (await store.getSeatView(roomId, activeSeat!))!;
      const action = pickSimpleHumanAction(view.observation.legalActions);

      await submitAction(deps, actorUid, {
        roomId,
        action,
        expectedVersion: room.version,
      });
    }

    expect(safety).toBeLessThan(400);
    expect(sawBotAsMano).toBe(true);
    const finalRoom = (await store.findRoomById(roomId))!;
    expect(finalRoom.status).toBe('FINISHED');
  });

  it('genera señas iniciales sólo por bando y entrega señas humanas al compañero bot', async () => {
    const store = new InMemoryBotRoomStore();
    const deps = makeDeps(store, 19);
    const host = makeUuid(20);

    const created = await createRoom(deps, host, {
      config: { playerCount: 4, targetScore: 30, withFlor: false },
      displayName: 'Host',
    });
    const roomId = created.room.roomId;

    const filled = await manageRoomBots(deps, host, {
      op: 'fill_bots',
      roomId,
      difficulty: 'gran_maestro',
    });
    expect(filled.room.seats).toHaveLength(4);
    const started = await manageRoomBots(deps, host, { op: 'start_match', roomId });

    // Las señas en la vista del equipo 0 sólo pertenecen al equipo 0 (nunca filtran equipo 1)
    const team0Signals = started.view!.teamSignals;
    expect(team0Signals.length).toBeGreaterThan(0);
    expect(team0Signals.every((s) => s.teamId === 0)).toBe(true);

    const rivalView = await store.getSeatView(roomId, 1);
    expect(rivalView!.team_signals.every((s) => s.teamId === 1)).toBe(true);

    // Humano (seat 0) envía una seña y luego juega carta; compañero bot (seat 2) recibe la seña y actúa
    await sendSignal(deps, host, { roomId, signal: 'ancho_espada' });
    const ownBefore = (await store.getSeatView(roomId, 0))!;
    expect(ownBefore.team_signals.some((s) => s.seatId === 0 && s.signal === 'ancho_espada')).toBe(
      true,
    );
    const room = (await store.findRoomById(roomId))!;
    const action = pickSimpleHumanAction(ownBefore.observation.legalActions);
    const res = await submitAction(deps, host, {
      roomId,
      action,
      expectedVersion: room.version,
    });
    expect(res.version).toBeGreaterThan(room.version);
    const ownMid = (await store.getSeatView(roomId, 0))!;
    // Las señas mid-hand se preservan
    expect(ownMid.team_signals.some((s) => s.seatId === 0 && s.signal === 'ancho_espada')).toBe(
      true,
    );
  });

  it('completa 3v3 con bots incluyendo PICA_PICA y duelos Bot-vs-Bot automáticos', async () => {
    const store = new InMemoryBotRoomStore();
    const deps = makeDeps(store, 29);
    const host = makeUuid(30);

    const created = await createRoom(deps, host, {
      config: { playerCount: 6, targetScore: 30, withFlor: false },
      displayName: 'Host3v3',
    });
    const roomId = created.room.roomId;

    await manageRoomBots(deps, host, {
      op: 'fill_bots',
      roomId,
      difficulty: 'normal',
    });
    const started = await manageRoomBots(deps, host, { op: 'start_match', roomId });
    expect(started.room.seats).toHaveLength(6);

    let sawPicaPica = false;
    let safety = 0;
    while (safety < 1200) {
      safety += 1;
      const room = (await store.findRoomById(roomId))!;
      if (room.status === 'FINISHED') {
        break;
      }
      const state = room.full_state!;
      if (state.handMode === 'PICA_PICA') {
        sawPicaPica = true;
      }
      if (state.phase === 'HAND_OVER') {
        await submitAction(deps, host, {
          roomId,
          action: { type: 'START_NEXT_HAND' },
          expectedVersion: room.version,
        });
        continue;
      }
      // En 3v3 con 1 humano y 5 bots, cada vez que se detiene debe tocarle a seat 0 (o ya terminó el duelo/mano)
      expect(state.activeSeatId).toBe(0);
      const view = (await store.getSeatView(roomId, 0))!;
      await submitAction(deps, host, {
        roomId,
        action: pickSimpleHumanAction(view.observation.legalActions),
        expectedVersion: room.version,
      });
    }

    expect(safety).toBeLessThan(1200);
    expect(sawPicaPica).toBe(true);
    expect((await store.findRoomById(roomId))!.status).toBe('FINISHED');
  });

  it('leaveRoom transfiere anfitrión sólo a humanos y cierra sala con bots si sale el último humano', async () => {
    const store = new InMemoryBotRoomStore();
    const deps = makeDeps(store);
    const host = makeUuid(40);
    const friend = makeUuid(41);

    const created = await createRoom(deps, host, {
      config: { playerCount: 4, targetScore: 30, withFlor: false },
      displayName: 'Host',
      initialBots: [{ seatId: 1, difficulty: 'facil', botId: 'bot_07' }],
    });
    const roomId = created.room.roomId;
    await manageRoomBots(deps, host, {
      op: 'set_bot',
      roomId,
      seatId: 3,
      difficulty: 'leyenda',
      botId: 'bot_63',
    });
    const friendJoined = await joinRoom(deps, friend, {
      code: created.room.code,
      displayName: 'Invitado',
    });
    expect(friendJoined.seatId).toBe(2);

    // Sale host -> anfitrión pasa a Invitado (seat 2), nunca a bot_07 (seat 1)
    const leave1 = await leaveRoom(deps, host, { roomId });
    expect(leave1.outcome).toBe('LEFT_LOBBY');
    const midRoom = (await store.findRoomById(roomId))!;
    expect(midRoom.host_user_id).toBe(friend);
    expect(midRoom.status).toBe('WAITING');

    // Ahora Invitado también puede administrar bots
    const removed = await manageRoomBots(deps, friend, {
      op: 'remove_bot',
      roomId,
      seatId: 3,
    });
    expect(removed.room.seats.some((s) => s.seatId === 3)).toBe(false);

    // Sale el último humano -> limpia bots restantes y abandona la sala
    const leave2 = await leaveRoom(deps, friend, { roomId });
    expect(leave2.outcome).toBe('ROOM_CLOSED');
    expect(leave2.status).toBe('ABANDONED');
    expect(await store.listSeats(roomId)).toHaveLength(0);
  });

  it('SupabaseMatchTransport.manageBots sincroniza lobbySnapshot/seatNames e inicia partida al recibir view', async () => {
    const updatedLobby: RoomLobbySnapshot = {
      roomId: '11111111-2222-4333-8444-555555555555',
      code: 'KMYJ',
      status: 'WAITING',
      config: { playerCount: 4, targetScore: 30, withFlor: false },
      version: 2,
      seats: [
        { seatId: 0, teamId: 0, displayName: 'Elpijalarga', connected: true, isHost: true },
        {
          seatId: 1,
          teamId: 1,
          displayName: 'Don Jacinto Ortiz',
          connected: true,
          isHost: false,
          isBot: true,
          botId: 'bot_63',
          botDifficulty: 'leyenda',
          botPersonality: 'estratega',
        },
        { seatId: 2, teamId: 0, displayName: 'Valentín', connected: true, isHost: false },
        {
          seatId: 3,
          teamId: 1,
          displayName: 'Cacho Esquina',
          connected: true,
          isHost: false,
          isBot: true,
          botId: 'bot_07',
          botDifficulty: 'facil',
          botPersonality: 'equilibrado',
        },
      ],
    };

    const invokeCalls: Array<{ fnName: string; body: unknown }> = [];
    const client: SupabaseClientLike = {
      auth: {
        async getSession() {
          return {
            data: {
              session: {
                access_token: 'jwt-1',
                expires_at: Math.floor(Date.now() / 1000) + 3600,
                user: { id: makeUuid(1) },
              },
            },
            error: null,
          };
        },
        async signInAnonymously() {
          throw new Error('not needed');
        },
      },
      functions: {
        async invoke(fnName, opts) {
          invokeCalls.push({ fnName, body: opts?.body });
          if (fnName === 'room-create') {
            const res: RoomCreateResponse = {
              room: { ...updatedLobby, seats: [updatedLobby.seats[0]!] },
              seatId: 0,
            };
            return { data: { ok: true, data: res }, error: null };
          }
          if (fnName === 'room-bots') {
            const req = opts?.body as { op?: string };
            if (req.op === 'fill_bots') {
              const res: RoomBotsResponse = { room: updatedLobby, view: null };
              return { data: { ok: true, data: res }, error: null };
            }
            if (req.op === 'start_match') {
              const { state: fakeState } = createMatch(
                {
                  ...DEFAULT_RULES_CONFIG,
                  playerCount: 4,
                  targetScore: 30,
                  withFlor: false,
                  trucoResponderMode: 'team_pie',
                },
                123,
              );
              const fakeObs = toPlayerObservation(fakeState, 0);
              const res: RoomBotsResponse = {
                room: { ...updatedLobby, status: 'PLAYING' },
                view: {
                  roomId: updatedLobby.roomId,
                  seatId: 0,
                  version: 3,
                  observation: fakeObs,
                  lastEvents: [],
                  teamSignals: [],
                },
              };
              return { data: { ok: true, data: res }, error: null };
            }
          }
          return { data: null, error: new Error('unexpected') };
        },
      },
      from() {
        throw new Error('not called');
      },
      channel() {
        return {
          on() {
            return this;
          },
          subscribe() {
            return this;
          },
        };
      },
    };

    const transport = new SupabaseMatchTransport({
      client,
      sessionStorage: null,
      visibilityTarget: null,
      networkTarget: null,
    });
    const lobbyUpdates: Array<RoomLobbySnapshot | null> = [];
    const transportUpdates: TransportUpdate[] = [];
    transport.subscribeLobby((s) => lobbyUpdates.push(s));
    transport.subscribe((u) => transportUpdates.push(u));

    await transport.createRoom({
      config: { playerCount: 4, targetScore: 30, withFlor: false },
      displayName: 'Elpijalarga',
    });

    const fillRes = await transport.manageBots({
      op: 'fill_bots',
      roomId: updatedLobby.roomId,
      difficulty: 'leyenda',
    });
    expect(fillRes.ok).toBe(true);
    expect(invokeCalls.at(-1)?.fnName).toBe('room-bots');
    expect(transport.getSeatNames()[1]).toBe('Don Jacinto Ortiz');
    expect(lobbyUpdates.at(-1)?.seats.find((s) => s.seatId === 1)?.botDifficulty).toBe('leyenda');

    const startRes = await transport.manageBots({
      op: 'start_match',
      roomId: updatedLobby.roomId,
    });
    expect(startRes.ok).toBe(true);
    expect(transport.getObservation()?.phase).toBe('PLAYING');
    expect(transportUpdates.some((u) => u.type === 'STATE_SYNC')).toBe(true);
    transport.dispose();
  });

  it('renderOnlineLobbyView muestra selector de bots en Crear Sala 2v2/3v3 y en Sala de Espera según rol anfitrión/invitado', () => {
    const fakeContainer = {
      innerHTML: '',
      querySelector: () => null,
      querySelectorAll: () => [],
    } as unknown as HTMLElement;

    const baseCallbacks = {
      onBack: vi.fn(),
      onSelectTab: vi.fn(),
      onChangePlayerName: vi.fn(),
      onChangeCreateConfig: vi.fn(),
      onCreateRoom: vi.fn(),
      onChangeJoinCode: vi.fn(),
      onSelectPreferredTeam: vi.fn(),
      onJoinRoom: vi.fn(),
      onLeaveRoom: vi.fn(),
      onCopyFeedback: vi.fn(),
    };

    // 1v1: NO muestra sección de bots al crear
    renderOnlineLobbyView(
      fakeContainer,
      {
        tab: 'create',
        playerName: 'Valen',
        createConfig: { playerCount: 2, targetScore: 30, withFlor: false },
        joinCode: '',
        preferredTeam: null,
        lobbySnapshot: null,
        viewerSeatId: 0,
        isBusy: false,
        busyLabel: null,
        errorMessage: null,
        copyFeedback: null,
        isOffline: false,
        isConfigured: true,
        connectionStatus: 'idle',
      },
      baseCallbacks,
    );
    expect(fakeContainer.innerHTML).not.toContain('online-create-bots-section');

    // 2v2: SÍ muestra sección de bots al crear con catálogo y selector de dificultad
    renderOnlineLobbyView(
      fakeContainer,
      {
        tab: 'create',
        playerName: 'Valen',
        createConfig: { playerCount: 4, targetScore: 30, withFlor: false },
        createInitialBots: [{ seatId: 1, difficulty: 'leyenda', botId: 'bot_63' }],
        createQuickBotDifficulty: 'dificil',
        joinCode: '',
        preferredTeam: null,
        lobbySnapshot: null,
        viewerSeatId: 0,
        isBusy: false,
        busyLabel: null,
        errorMessage: null,
        copyFeedback: null,
        isOffline: false,
        isConfigured: true,
        connectionStatus: 'idle',
      },
      baseCallbacks,
    );
    expect(fakeContainer.innerHTML).toContain('data-testid="online-create-bots-section"');
    expect(fakeContainer.innerHTML).toContain('data-testid="online-draft-bot-id-1"');
    expect(fakeContainer.innerHTML).toContain('data-testid="online-draft-bot-diff-1"');
    expect(fakeContainer.innerHTML).toContain('<optgroup label="Leyenda">');
    expect(fakeContainer.innerHTML).toContain('<optgroup label="Muy fácil">');
    expect(fakeContainer.innerHTML).toContain('Don Jacinto Ortiz');

    // Sala de espera 2v2: Anfitrión ve toolbar, controles por silla, picker y botón Iniciar partida
    const fullLobbyWithBots: RoomLobbySnapshot = {
      roomId: '11111111-2222-4333-8444-555555555555',
      code: 'KMYJ',
      status: 'WAITING',
      config: { playerCount: 4, targetScore: 30, withFlor: false },
      version: 3,
      seats: [
        { seatId: 0, teamId: 0, displayName: 'Elpijalarga', connected: true, isHost: true },
        {
          seatId: 1,
          teamId: 1,
          displayName: 'Don Jacinto Ortiz',
          connected: true,
          isHost: false,
          isBot: true,
          botId: 'bot_63',
          botDifficulty: 'leyenda',
          botPersonality: 'estratega',
        },
        { seatId: 2, teamId: 0, displayName: 'Valentín', connected: true, isHost: false },
        {
          seatId: 3,
          teamId: 1,
          displayName: 'Cacho Esquina',
          connected: true,
          isHost: false,
          isBot: true,
          botId: 'bot_07',
          botDifficulty: 'facil',
          botPersonality: 'equilibrado',
        },
      ],
    };

    renderOnlineLobbyView(
      fakeContainer,
      {
        tab: 'create',
        playerName: 'Elpijalarga',
        createConfig: { playerCount: 4, targetScore: 30, withFlor: false },
        joinCode: '',
        preferredTeam: null,
        lobbySnapshot: fullLobbyWithBots,
        viewerSeatId: 0,
        roomBotPicker: {
          quickDifficulty: 'dificil',
          pickerSeatId: 1,
          pickerDifficulty: 'experto',
          searchQuery: '',
          filterDifficulty: 'all',
        },
        isBusy: false,
        busyLabel: null,
        errorMessage: null,
        copyFeedback: null,
        isOffline: false,
        isConfigured: true,
        connectionStatus: 'connected',
      },
      baseCallbacks,
    );
    expect(fakeContainer.innerHTML).toContain('data-testid="online-waiting-bots-toolbar"');
    expect(fakeContainer.innerHTML).toContain('data-testid="online-seat-bot-diff-1"');
    expect(fakeContainer.innerHTML).toContain('data-testid="online-seat-bot-picker"');
    expect(fakeContainer.innerHTML).toContain('data-testid="online-start-match-btn"');
    expect(fakeContainer.innerHTML).toContain('BOT · Leyenda');

    // Invitado no anfitrión (seat 2): ve insignias de bots y aviso de espera, NO controles de edición ni Iniciar partida
    renderOnlineLobbyView(
      fakeContainer,
      {
        tab: 'join',
        playerName: 'Valentín',
        createConfig: { playerCount: 4, targetScore: 30, withFlor: false },
        joinCode: 'KMYJ',
        preferredTeam: null,
        lobbySnapshot: fullLobbyWithBots,
        viewerSeatId: 2,
        isBusy: false,
        busyLabel: null,
        errorMessage: null,
        copyFeedback: null,
        isOffline: false,
        isConfigured: true,
        connectionStatus: 'connected',
      },
      baseCallbacks,
    );
    expect(fakeContainer.innerHTML).toContain('BOT · Leyenda');
    expect(fakeContainer.innerHTML).toContain('data-testid="online-guest-waiting-host-note"');
    expect(fakeContainer.innerHTML).not.toContain('data-testid="online-waiting-bots-toolbar"');
    expect(fakeContainer.innerHTML).not.toContain('data-testid="online-seat-bot-diff-1"');
    expect(fakeContainer.innerHTML).not.toContain('data-testid="online-start-match-btn"');
  });
});
