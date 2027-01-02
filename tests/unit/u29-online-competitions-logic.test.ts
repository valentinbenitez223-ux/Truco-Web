import { describe, expect, it } from 'vitest';
import { BOT_ROSTER_SEEDS } from '../../src/competition/roster.js';
import {
  ONLINE_BOT_CATALOG,
  OnlineCompetitionSnapshot,
  OnlineBotMatchLaunchInfo,
  pickAdditionalBotsForDifficulty,
  pickDefaultLeaguePresetBots,
  pickTournamentLeyendaBots,
} from '../../src/transport/competition-protocol.js';
import { RoomTeamSignal } from '../../src/transport/protocol.js';
import {
  generateBergerSchedule,
  humanParticipantId,
} from '../../supabase/functions/_shared/competition-logic.js';
import {
  CompetitionServiceDeps,
  handleCompetitionRequest,
  settleCompetitionMatchFromRoom,
} from '../../supabase/functions/_shared/competition-service.js';
import {
  CommitCompetitionInput,
  CommitCompetitionOutcome,
  CompetitionRow,
  CompetitionStore,
  CreateCompetitionInput,
} from '../../supabase/functions/_shared/competition-store.js';
import { RandomBytes } from '../../supabase/functions/_shared/room-logic.js';
import {
  joinRoom,
  leaveRoom,
  RoomServiceDeps,
} from '../../supabase/functions/_shared/room-service.js';
import {
  AppendTeamSignalInput,
  CommitRoomInput,
  CommitRoomOutcome,
  CreateCompetitionRoomInput,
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
} from '../../supabase/functions/_shared/room-store.js';
import type { SeatId } from '../../src/engine/index.js';

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

class InMemoryCompetitionStore implements CompetitionStore {
  public readonly competitions = new Map<string, CompetitionRow>();
  private readonly members = new Map<string, Set<string>>();
  private tick = 0;

  private nextIso(): string {
    this.tick += 1;
    const sec = String(this.tick % 60).padStart(2, '0');
    const min = String(Math.floor(this.tick / 60) % 60).padStart(2, '0');
    return `2026-12-06T05:${min}:${sec}.000Z`;
  }

  public async createCompetition(input: CreateCompetitionInput): Promise<'ok' | 'code_taken'> {
    for (const row of this.competitions.values()) {
      if (row.code === input.code) {
        return 'code_taken';
      }
    }
    const ts = this.nextIso();
    this.competitions.set(input.id.toLowerCase(), {
      id: input.id.toLowerCase(),
      code: input.code.toUpperCase(),
      kind: input.kind,
      status: input.status,
      name: input.name,
      config: cloneJson(input.config),
      host_user_id: input.hostUserId.toLowerCase(),
      state: cloneJson(input.state),
      version: 0,
      created_at: ts,
      updated_at: ts,
    });
    this.members.set(input.id.toLowerCase(), new Set([input.hostUserId.toLowerCase()]));
    return 'ok';
  }

  public async findCompetitionByCode(code: string): Promise<CompetitionRow | null> {
    const target = code.toUpperCase();
    for (const row of this.competitions.values()) {
      if (row.code === target) {
        return cloneJson(row);
      }
    }
    return null;
  }

  public async findCompetitionById(id: string): Promise<CompetitionRow | null> {
    const row = this.competitions.get(id.toLowerCase());
    return row ? cloneJson(row) : null;
  }

  public async listCompetitionsForUser(
    userId: string,
    limit: number,
  ): Promise<readonly CompetitionRow[]> {
    const uid = userId.toLowerCase();
    const out: CompetitionRow[] = [];
    for (const row of this.competitions.values()) {
      if (this.members.get(row.id)?.has(uid)) {
        out.push(cloneJson(row));
      }
    }
    return out
      .sort((a, b) => (a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : 0))
      .slice(0, limit);
  }

  public async commitCompetition(input: CommitCompetitionInput): Promise<CommitCompetitionOutcome> {
    const row = this.competitions.get(input.id.toLowerCase());
    if (!row || row.version !== input.expectedVersion) {
      return { ok: false };
    }
    const ts = this.nextIso();
    const nextVersion = row.version + 1;
    this.competitions.set(row.id, {
      ...row,
      status: input.status,
      state: cloneJson(input.state),
      host_user_id: (input.hostUserId ?? row.host_user_id).toLowerCase(),
      version: nextVersion,
      updated_at: ts,
    });
    const set = this.members.get(row.id) ?? new Set<string>();
    if (input.addMember) {
      set.add(input.addMember.userId.toLowerCase());
    }
    if (input.removeMemberUserId) {
      set.delete(input.removeMemberUserId.toLowerCase());
    }
    this.members.set(row.id, set);
    return { ok: true, version: nextVersion };
  }

  public async deleteCompetition(id: string, expectedVersion: number): Promise<boolean> {
    const row = this.competitions.get(id.toLowerCase());
    if (!row || row.version !== expectedVersion) {
      return false;
    }
    this.competitions.delete(id.toLowerCase());
    this.members.delete(id.toLowerCase());
    return true;
  }
}

class InMemoryCompRoomStore implements RoomStore {
  public readonly rooms = new Map<string, RoomRow>();
  private readonly seatsByRoom = new Map<string, RoomSeatRow[]>();
  private readonly viewsByRoom = new Map<string, Map<SeatId, RoomSeatViewRow>>();
  private tick = 0;

  private nextIso(): string {
    this.tick += 1;
    return `2026-12-06T06:${String(Math.floor(this.tick / 60) % 60).padStart(2, '0')}:${String(this.tick % 60).padStart(2, '0')}.000Z`;
  }

  public async createRoomWithHost(input: CreateRoomInput): Promise<CreateRoomOutcome> {
    for (const r of this.rooms.values()) {
      if (r.code === input.code) {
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

  public async createCompetitionRoom(input: CreateCompetitionRoomInput): Promise<CreateRoomOutcome> {
    for (const r of this.rooms.values()) {
      if (r.code === input.code) {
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
      competition_id: input.competitionId,
      competition_match_id: input.competitionMatchId,
      allowed_user_ids: [...input.allowedUserIds],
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
    return cloneJson((this.seatsByRoom.get(roomId) ?? []).slice().sort((a, b) => a.seat_id - b.seat_id));
  }

  public async joinSeat(input: JoinSeatInput): Promise<JoinSeatOutcome> {
    const room = this.rooms.get(input.roomId);
    if (!room) return 'room_not_found';
    if (room.status !== 'WAITING') return 'room_not_waiting';
    const seats = this.seatsByRoom.get(input.roomId) ?? [];
    if (seats.some((s) => s.user_id === input.userId)) return 'already_seated';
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
    });
    this.rooms.set(input.roomId, { ...room, version: room.version + 1, updated_at: ts });
    return 'ok';
  }

  public async setRoomBot(_input: SetRoomBotInput): Promise<SetRoomBotOutcome> {
    return 'bots_not_allowed';
  }

  public async removeRoomBot(
    _roomId: string,
    _seatId?: SeatId | null,
  ): Promise<RemoveRoomBotOutcome> {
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
    if (!room) throw new Error('room not found');
    if (room.status !== 'WAITING') {
      return { status: room.status, version: room.version, removed: false };
    }
    const seats = this.seatsByRoom.get(roomId) ?? [];
    const removedSeat = seats.find((s) => s.user_id === userId && !s.is_bot);
    const remaining = seats.filter((s) => s.user_id !== userId);
    const removed = remaining.length !== seats.length;
    this.seatsByRoom.set(roomId, remaining);
    const ts = this.nextIso();
    const status = remaining.length === 0 ? 'ABANDONED' : room.status;
    const updated: RoomRow = {
      ...room,
      status,
      ...(status === 'ABANDONED'
        ? { abandoned_by_seat_id: removedSeat?.seat_id ?? room.abandoned_by_seat_id ?? null }
        : {}),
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
    const actorSeat = input.actor ? seats.find((s) => s.user_id === input.actor!.userId) : undefined;
    const abandonedBySeatId =
      input.status === 'ABANDONED'
        ? (input.abandonedBySeatId ?? actorSeat?.seat_id ?? room.abandoned_by_seat_id ?? null)
        : room.abandoned_by_seat_id;
    const ts = this.nextIso();
    const nextVersion = room.version + 1;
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
    for (const v of input.views) {
      const prev = viewMap.get(v.seat_id);
      const incomingSignals: readonly RoomTeamSignal[] = v.team_signals ? cloneJson(v.team_signals) : [];
      const prevSignals: readonly RoomTeamSignal[] = prev ? cloneJson(prev.team_signals) : [];
      const nextSignals: RoomTeamSignal[] = input.resetSignals
        ? incomingSignals.slice(-24)
        : incomingSignals.length > 0
          ? [...prevSignals, ...incomingSignals].slice(-24)
          : prevSignals.slice();
      viewMap.set(v.seat_id, {
        room_id: input.roomId,
        seat_id: v.seat_id,
        user_id: v.user_id,
        version: nextVersion,
        observation: cloneJson(v.observation),
        last_events: cloneJson(v.last_events),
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
    if (!viewMap) return 0;
    let count = 0;
    for (const seatId of input.recipientSeatIds) {
      const prev = viewMap.get(seatId);
      if (!prev) continue;
      viewMap.set(seatId, {
        ...prev,
        team_signals: [...prev.team_signals, cloneJson(input.signal)],
      });
      count += 1;
    }
    return count;
  }
}

function makeHarness(seedStart = 17): {
  compStore: InMemoryCompetitionStore;
  roomStore: InMemoryCompRoomStore;
  compDeps: CompetitionServiceDeps;
  roomDeps: RoomServiceDeps;
} {
  const compStore = new InMemoryCompetitionStore();
  const roomStore = new InMemoryCompRoomStore();
  let prng = seedStart >>> 0;
  let idCounter = 0;
  let clockCounter = 0;

  const randomBytes: RandomBytes = (len) => {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i += 1) {
      prng = (Math.imul(prng, 1664525) + 1013904223) >>> 0;
      out[i] = (prng >>> 16) & 0xff;
    }
    return out;
  };
  const generateId = () => {
    idCounter += 1;
    return `11111111-1111-4111-8111-${String(idCounter).padStart(12, '0')}`;
  };
  const now = () => {
    clockCounter += 1;
    const min = String(Math.floor(clockCounter / 60) % 60).padStart(2, '0');
    const sec = String(clockCounter % 60).padStart(2, '0');
    return `2026-12-06T07:${min}:${sec}.000Z`;
  };

  const compDeps: CompetitionServiceDeps = {
    competitionStore: compStore,
    roomStore,
    randomBytes,
    generateId,
    now,
  };
  const roomDeps: RoomServiceDeps = {
    store: roomStore,
    randomBytes,
    generateId,
    now,
    onRoomSettled: async (settlement) => {
      await settleCompetitionMatchFromRoom(compDeps, settlement);
    },
  };
  return { compStore, roomStore, compDeps, roomDeps };
}

function userUuid(n: number): string {
  return `aaaaaaaa-aaaa-4aaa-8aaa-${String(n + 1).padStart(12, '0')}`;
}

async function req<T>(deps: CompetitionServiceDeps, userId: string, body: unknown): Promise<T> {
  return (await handleCompetitionRequest(deps, userId, body)) as T;
}

describe('U29 — Online Tournaments (4/8/16 + Leyenda bots) & Online Leagues (ELO / Round-Robin)', () => {
  it('keeps 100% parity between ONLINE_BOT_CATALOG and offline BOT_ROSTER_SEEDS (63 bots)', () => {
    expect(ONLINE_BOT_CATALOG).toHaveLength(BOT_ROSTER_SEEDS.length);
    expect(ONLINE_BOT_CATALOG).toHaveLength(63);

    for (let i = 0; i < BOT_ROSTER_SEEDS.length; i += 1) {
      const seed = BOT_ROSTER_SEEDS[i]!;
      const catalogBot = ONLINE_BOT_CATALOG[i]!;
      expect(catalogBot).toEqual({
        id: seed.id,
        name: seed.name,
        difficulty: seed.difficulty,
        personality: seed.personality,
        baseElo: seed.baseElo,
      });
    }

    const pickedLeyenda = pickTournamentLeyendaBots(4);
    expect(pickedLeyenda).toHaveLength(4);
    expect(pickedLeyenda.every((b) => b.difficulty === 'leyenda')).toBe(true);

    const preset = pickDefaultLeaguePresetBots();
    expect(preset).toHaveLength(6);

    const extra = pickAdditionalBotsForDifficulty('experto', 3, new Set(['bot_27']));
    expect(extra).toHaveLength(3);
    expect(extra.every((e) => e.difficulty === 'experto')).toBe(true);
    expect(extra.some((e) => e.botId === 'bot_27')).toBe(false);
  });

  it('creates an 8-player tournament, fills 4 empty slots strictly with Leyenda bots, enforces host/private rooms, settles PvP & bot matches until champion', async () => {
    const { compDeps, roomDeps } = makeHarness(101);
    const u0 = userUuid(0);
    const u1 = userUuid(1);
    const u2 = userUuid(2);
    const u3 = userUuid(3);
    const outsider = userUuid(9);

    const created = await req<{ competition: OnlineCompetitionSnapshot }>(compDeps, u0, {
      op: 'create',
      kind: 'tournament',
      name: 'Copa Amigos <script>x</script>',
      displayName: 'Valen',
      config: { size: 8, targetScore: 30, withFlor: false },
    });

    expect(created.competition.status).toBe('WAITING');
    expect(created.competition.config.size).toBe(8);
    expect(created.competition.name).not.toContain('<script>');

    await req(compDeps, u1, { op: 'join', code: created.competition.code, displayName: 'Nico' });
    await req(compDeps, u2, { op: 'join', code: created.competition.code, displayName: 'Seba' });
    await req(compDeps, u3, { op: 'join', code: created.competition.code, displayName: 'Pili' });

    // Non-host cannot start
    await expect(
      req(compDeps, u1, { op: 'start', competitionId: created.competition.id }),
    ).rejects.toMatchObject({ httpStatus: 403 });

    // Host starts -> 4 bots MUST all be difficulty 'leyenda'
    const started = await req<{ competition: OnlineCompetitionSnapshot }>(compDeps, u0, {
      op: 'start',
      competitionId: created.competition.id,
    });
    expect(started.competition.status).toBe('ACTIVE');
    const participants = started.competition.state.participants;
    expect(participants).toHaveLength(8);
    const bots = participants.filter((p) => p.isBot);
    const humans = participants.filter((p) => !p.isBot);
    expect(humans).toHaveLength(4);
    expect(bots).toHaveLength(4);
    expect(bots.every((b) => b.difficulty === 'leyenda')).toBe(true);

    // Bit-reversal pairs each human against a Leyenda bot in QF (round 0)
    const round0 = started.competition.state.rounds[0]!;
    expect(round0.matches).toHaveLength(4);
    for (const m of round0.matches) {
      const pA = participants.find((p) => p.id === m.playerAId)!;
      const pB = participants.find((p) => p.id === m.playerBId)!;
      expect(pA.isBot !== pB.isBot).toBe(true);
    }

    // Play out all 4 QF Human-vs-Bot matches: u0 wins twice, u1 loses once? Let u0 and u1 win so Semifinal is PvP!
    for (const m of round0.matches) {
      const humanId = m.playerAId!.startsWith('u:') ? m.playerAId! : m.playerBId!;
      const userId = humanId.slice(2);
      const launched = await req<{ launch: OnlineBotMatchLaunchInfo }>(compDeps, userId, {
        op: 'start_bot_match',
        competitionId: created.competition.id,
        matchId: m.id,
      });
      expect(launched.launch.bot.difficulty).toBe('leyenda');

      // Outsider cannot report this match
      await expect(
        req(compDeps, outsider, {
          op: 'report_bot_match',
          competitionId: created.competition.id,
          matchId: m.id,
          playerScore: 30,
          botScore: 12,
          handsPlayed: 6,
        }),
      ).rejects.toMatchObject({ httpStatus: 403 });

      const humanShouldWin = m.matchIndex === 0 || m.matchIndex === 1;
      await req(compDeps, userId, {
        op: 'report_bot_match',
        competitionId: created.competition.id,
        matchId: m.id,
        playerScore: humanShouldWin ? 30 : 18,
        botScore: humanShouldWin ? 15 : 30,
        handsPlayed: 7,
      });

      // Duplicate report is idempotent
      const dup = await req<{ competition: OnlineCompetitionSnapshot }>(compDeps, userId, {
        op: 'report_bot_match',
        competitionId: created.competition.id,
        matchId: m.id,
        playerScore: humanShouldWin ? 30 : 18,
        botScore: humanShouldWin ? 15 : 30,
        handsPlayed: 7,
      });
      expect(dup.competition.id).toBe(created.competition.id);
    }

    // Check semifinal & Bot-vs-Bot auto-simulation (bottom half bots meet in Semi 1 and auto-simulate)
    const afterQf = await req<{ competition: OnlineCompetitionSnapshot }>(compDeps, u0, {
      op: 'get',
      competitionId: created.competition.id,
    });
    const semis = afterQf.competition.state.rounds[1]!;
    const botSemi = semis.matches.find((m) => {
      const pA = afterQf.competition.state.participants.find((p) => p.id === m.playerAId);
      const pB = afterQf.competition.state.participants.find((p) => p.id === m.playerBId);
      return pA?.isBot && pB?.isBot;
    });
    expect(botSemi?.status).toBe('completed');
    expect(botSemi?.settledBy).toBe('sim');

    // PvP Semifinal: find human-vs-human match
    const pvpSemi = semis.matches.find((m) => m.playerAId?.startsWith('u:') && m.playerBId?.startsWith('u:'))!;
    expect(pvpSemi.status).toBe('ready');

    const rivalHumanId =
      pvpSemi.playerAId === humanParticipantId(u0) ? pvpSemi.playerBId! : pvpSemi.playerAId!;
    const rivalUserId = rivalHumanId.slice(2);

    const opened = await req<{ roomId: string; roomCode: string }>(compDeps, u0, {
      op: 'open_match_room',
      competitionId: created.competition.id,
      matchId: pvpSemi.id,
    });

    // Private allowed_user_ids blocks outsider u1 from joining PvP room
    await expect(
      joinRoom(roomDeps, u1, { code: opened.roomCode, displayName: 'Intruso' }),
    ).rejects.toMatchObject({ httpStatus: 403 });

    // Assigned rival joins -> room starts -> rival abandons -> onRoomSettled awards win to u0!
    await joinRoom(roomDeps, rivalUserId, { code: opened.roomCode, displayName: 'Seba' });
    await leaveRoom(roomDeps, rivalUserId, { roomId: opened.roomId });

    const beforeFinal = await req<{ competition: OnlineCompetitionSnapshot }>(compDeps, u0, {
      op: 'get',
      competitionId: created.competition.id,
    });
    const finalMatch = beforeFinal.competition.state.rounds[2]!.matches[0]!;
    expect(finalMatch.status).toBe('ready');
    expect(finalMatch.playerAId === humanParticipantId(u0) || finalMatch.playerBId === humanParticipantId(u0)).toBe(true);

    // Settle Final (u0 vs winning Leyenda bot)
    await req(compDeps, u0, {
      op: 'start_bot_match',
      competitionId: created.competition.id,
      matchId: finalMatch.id,
    });
    const finished = await req<{ competition: OnlineCompetitionSnapshot }>(compDeps, u0, {
      op: 'report_bot_match',
      competitionId: created.competition.id,
      matchId: finalMatch.id,
      playerScore: 30,
      botScore: 24,
      handsPlayed: 8,
    });
    expect(finished.competition.status).toBe('FINISHED');
    expect(finished.competition.state.championId).toBe(humanParticipantId(u0));
    expect(finished.competition.state.championName).toBe('Valen');
  });

  it('supports 4-player and 16-player tournaments filling missing places with Leyenda bots', async () => {
    const { compDeps } = makeHarness(202);
    const host = userUuid(0);

    const t4 = await req<{ competition: OnlineCompetitionSnapshot }>(compDeps, host, {
      op: 'create',
      kind: 'tournament',
      name: 'Copa Relámpago 4',
      displayName: 'Host',
      config: { size: 4, targetScore: 15, withFlor: true },
    });
    const started4 = await req<{ competition: OnlineCompetitionSnapshot }>(compDeps, host, {
      op: 'start',
      competitionId: t4.competition.id,
    });
    expect(started4.competition.state.participants.filter((p) => p.isBot)).toHaveLength(3);
    expect(started4.competition.state.participants.filter((p) => p.isBot).every((b) => b.difficulty === 'leyenda')).toBe(true);
    // Semifinal 2 had 2 bots so it should already be completed in startTournamentState
    expect(started4.competition.state.rounds[0]!.matches[1]!.status).toBe('completed');

    const t16 = await req<{ competition: OnlineCompetitionSnapshot }>(compDeps, host, {
      op: 'create',
      kind: 'tournament',
      name: 'Copa Grande 16',
      displayName: 'Host',
      config: { size: 16, targetScore: 30, withFlor: false },
    });
    const started16 = await req<{ competition: OnlineCompetitionSnapshot }>(compDeps, host, {
      op: 'start',
      competitionId: t16.competition.id,
    });
    expect(started16.competition.state.participants).toHaveLength(16);
    expect(started16.competition.state.participants.filter((p) => p.isBot)).toHaveLength(15);
    expect(started16.competition.state.rounds).toHaveLength(4);
    expect(
      started16.competition.state.participants
        .filter((p) => p.isBot)
        .every((b) => b.difficulty === 'leyenda'),
    ).toBe(true);
  });

  it('creates an ELO open league with 0 bots ("dejarlo tal cual") or custom chosen bots, manages challenges, bot matches, and bot simulation', async () => {
    const { compDeps, roomDeps } = makeHarness(303);
    const u0 = userUuid(0);
    const u1 = userUuid(1);

    // 1. Friends-only ELO league (0 bots)
    const emptyBotsLeague = await req<{ competition: OnlineCompetitionSnapshot }>(compDeps, u0, {
      op: 'create',
      kind: 'league',
      name: 'Liga Sólo Amigos',
      displayName: 'Valen',
      config: { leagueFormat: 'elo', targetScore: 30, withFlor: false },
      bots: [],
    });
    expect(emptyBotsLeague.competition.status).toBe('ACTIVE');
    expect(emptyBotsLeague.competition.state.participants).toHaveLength(1);
    expect(emptyBotsLeague.competition.state.participants.every((p) => !p.isBot)).toBe(true);

    // 2. Host can dynamically add custom chosen bots of any difficulty & quantity
    await expect(
      req(compDeps, u1, {
        op: 'update_bots',
        competitionId: emptyBotsLeague.competition.id,
        bots: [{ botId: 'bot_63', difficulty: 'leyenda' }],
      }),
    ).rejects.toMatchObject({ httpStatus: 403 });

    const withCustomBots = await req<{ competition: OnlineCompetitionSnapshot }>(compDeps, u0, {
      op: 'update_bots',
      competitionId: emptyBotsLeague.competition.id,
      bots: [
        { botId: 'bot_63', difficulty: 'leyenda' },
        { botId: 'bot_07', difficulty: 'facil' },
        { botId: 'bot_22', difficulty: 'dificil' },
      ],
    });
    expect(withCustomBots.competition.state.participants.filter((p) => p.isBot)).toHaveLength(3);

    // Friend joins
    await req(compDeps, u1, {
      op: 'join',
      code: emptyBotsLeague.competition.code,
      displayName: 'Mati',
    });

    // Host challenges friend -> private room -> settle via abandon -> updates ELO
    const challenge = await req<{ roomId: string; roomCode: string }>(compDeps, u0, {
      op: 'create_challenge',
      competitionId: emptyBotsLeague.competition.id,
      opponentParticipantId: humanParticipantId(u1),
    });
    await joinRoom(roomDeps, u1, { code: challenge.roomCode, displayName: 'Mati' });
    await leaveRoom(roomDeps, u1, { roomId: challenge.roomId });

    // Human-vs-Bot ELO match
    const botLaunch = await req<{ launch: OnlineBotMatchLaunchInfo }>(compDeps, u0, {
      op: 'start_bot_match',
      competitionId: emptyBotsLeague.competition.id,
      botParticipantId: 'b:bot_63',
    });
    expect(botLaunch.launch.bot.botId).toBe('bot_63');
    const afterBotWin = await req<{ competition: OnlineCompetitionSnapshot }>(compDeps, u0, {
      op: 'report_bot_match',
      competitionId: emptyBotsLeague.competition.id,
      matchId: botLaunch.launch.matchId,
      playerScore: 30,
      botScore: 20,
      handsPlayed: 5,
    });
    const hostStanding = afterBotWin.competition.state.participants.find(
      (p) => p.id === humanParticipantId(u0),
    )!;
    expect(hostStanding.wins).toBe(2);
    expect(hostStanding.elo).toBeGreaterThan(1100);

    // Active bot that has already played (bot_63) cannot be stripped from ELO standings via update_bots
    const afterUpdateAttempt = await req<{ competition: OnlineCompetitionSnapshot }>(compDeps, u0, {
      op: 'update_bots',
      competitionId: emptyBotsLeague.competition.id,
      bots: [{ botId: 'bot_07', difficulty: 'facil' }],
    });
    expect(
      afterUpdateAttempt.competition.state.participants.some((p) => p.botId === 'bot_63'),
    ).toBe(true);
    expect(
      afterUpdateAttempt.competition.state.participants.some((p) => p.botId === 'bot_22'),
    ).toBe(false);

    // Add one more bot so simulate_bot_round has >= 2 bots
    await req(compDeps, u0, {
      op: 'update_bots',
      competitionId: emptyBotsLeague.competition.id,
      bots: [
        { botId: 'bot_63', difficulty: 'leyenda' },
        { botId: 'bot_07', difficulty: 'facil' },
      ],
    });
    const simRes = await req<{ competition: OnlineCompetitionSnapshot; simulatedCount: number }>(
      compDeps,
      u0,
      {
        op: 'simulate_bot_round',
        competitionId: emptyBotsLeague.competition.id,
      },
    );
    expect(simRes.simulatedCount).toBe(1);
    expect(simRes.competition.state.recentMatches.length).toBeGreaterThanOrEqual(3);
  });

  it('builds Berger round-robin schedules for odd and even counts and crowns a fixture champion', async () => {
    const evenRounds = generateBergerSchedule(['a', 'b', 'c', 'd']);
    expect(evenRounds).toHaveLength(3);
    expect(evenRounds.every((r) => r.length === 2)).toBe(true);

    const oddRounds = generateBergerSchedule(['a', 'b', 'c']);
    expect(oddRounds).toHaveLength(3);
    expect(oddRounds.every((r) => r.length === 1)).toBe(true);

    const { compDeps, roomDeps } = makeHarness(404);
    const u0 = userUuid(0);
    const u1 = userUuid(1);

    const rr = await req<{ competition: OnlineCompetitionSnapshot }>(compDeps, u0, {
      op: 'create',
      kind: 'league',
      name: 'Fixture 3 Jugadores',
      displayName: 'Valen',
      config: { leagueFormat: 'round_robin', targetScore: 15, withFlor: true },
      bots: [{ botId: 'bot_07', difficulty: 'normal' }],
    });
    await req(compDeps, u1, { op: 'join', code: rr.competition.code, displayName: 'Nico' });

    const started = await req<{ competition: OnlineCompetitionSnapshot }>(compDeps, u0, {
      op: 'start',
      competitionId: rr.competition.id,
    });
    expect(started.competition.status).toBe('ACTIVE');
    expect(started.competition.state.rounds).toHaveLength(3);

    // Play out all 3 rounds sequentially
    for (let guard = 0; guard < 10; guard += 1) {
      const snapRes = await req<{ competition: OnlineCompetitionSnapshot }>(compDeps, u0, {
        op: 'get',
        competitionId: rr.competition.id,
      });
      if (snapRes.competition.status === 'FINISHED') {
        expect(snapRes.competition.state.championId).toBeTruthy();
        expect(snapRes.competition.state.championName).toBeTruthy();
        return;
      }
      const nextReady = snapRes.competition.state.rounds
        .flatMap((r) => r.matches)
        .find((m) => m.status === 'ready');
      expect(nextReady).toBeDefined();

      const pA = snapRes.competition.state.participants.find((p) => p.id === nextReady!.playerAId)!;
      const pB = snapRes.competition.state.participants.find((p) => p.id === nextReady!.playerBId)!;

      if (pA.isBot || pB.isBot) {
        const human = pA.isBot ? pB : pA;
        await req(compDeps, human.userId!, {
          op: 'start_bot_match',
          competitionId: rr.competition.id,
          matchId: nextReady!.id,
        });
        await req(compDeps, human.userId!, {
          op: 'report_bot_match',
          competitionId: rr.competition.id,
          matchId: nextReady!.id,
          playerScore: 15,
          botScore: 9,
          handsPlayed: 4,
        });
      } else {
        const opened = await req<{ roomId: string; roomCode: string }>(compDeps, pA.userId!, {
          op: 'open_match_room',
          competitionId: rr.competition.id,
          matchId: nextReady!.id,
        });
        await joinRoom(roomDeps, pB.userId!, { code: opened.roomCode, displayName: pB.displayName });
        await leaveRoom(roomDeps, pB.userId!, { roomId: opened.roomId });
      }
    }

    throw new Error('Expected round-robin league to finish');
  });

  it('marks linked WAITING rooms ABANDONED when cancelling a challenge and rejects cancellation once PLAYING', async () => {
    const { compDeps, roomDeps, roomStore } = makeHarness(505);
    const u0 = userUuid(0);
    const u1 = userUuid(1);

    const league = await req<{ competition: OnlineCompetitionSnapshot }>(compDeps, u0, {
      op: 'create',
      kind: 'league',
      name: 'Liga Cancelación',
      displayName: 'Valen',
      config: { leagueFormat: 'elo', targetScore: 30, withFlor: false },
      bots: [],
    });
    await req(compDeps, u1, { op: 'join', code: league.competition.code, displayName: 'Mati' });

    const ch1 = await req<{
      competition: OnlineCompetitionSnapshot;
      match: { id: string };
      roomId: string;
      roomCode: string;
    }>(compDeps, u0, {
      op: 'create_challenge',
      competitionId: league.competition.id,
      opponentParticipantId: humanParticipantId(u1),
    });
    expect(ch1.competition.state.activeMatches).toHaveLength(1);
    expect((await roomStore.findRoomById(ch1.roomId))?.status).toBe('WAITING');

    const cancelled = await req<{ competition: OnlineCompetitionSnapshot }>(compDeps, u0, {
      op: 'cancel_challenge',
      competitionId: league.competition.id,
      matchId: ch1.match.id,
    });
    expect(cancelled.competition.state.activeMatches).toHaveLength(0);
    expect((await roomStore.findRoomById(ch1.roomId))?.status).toBe('ABANDONED');

    const ch2 = await req<{
      match: { id: string };
      roomId: string;
      roomCode: string;
    }>(compDeps, u0, {
      op: 'create_challenge',
      competitionId: league.competition.id,
      opponentParticipantId: humanParticipantId(u1),
    });
    await joinRoom(roomDeps, u1, { code: ch2.roomCode, displayName: 'Mati' });
    expect((await roomStore.findRoomById(ch2.roomId))?.status).toBe('PLAYING');

    await expect(
      req(compDeps, u0, {
        op: 'cancel_challenge',
        competitionId: league.competition.id,
        matchId: ch2.match.id,
      }),
    ).rejects.toMatchObject({ code: 'ROOM_NOT_ACTIVE' });
  });

  it('reconcileActiveRoomMatches prefers room.abandoned_by_seat_id before disconnected-seat fallback', async () => {
    const { compDeps, roomDeps, roomStore } = makeHarness(606);
    const u0 = userUuid(0);
    const u1 = userUuid(1);

    const league = await req<{ competition: OnlineCompetitionSnapshot }>(compDeps, u0, {
      op: 'create',
      kind: 'league',
      name: 'Liga Reconciliación',
      displayName: 'Valen',
      config: { leagueFormat: 'elo', targetScore: 15, withFlor: false },
      bots: [],
    });
    await req(compDeps, u1, { op: 'join', code: league.competition.code, displayName: 'Mati' });

    // Caso 1: seat 0 aparece desconectado, pero abandoned_by_seat_id === 1 -> gana u0 (seat 0)
    const ch1 = await req<{
      match: { id: string };
      roomId: string;
      roomCode: string;
    }>(compDeps, u0, {
      op: 'create_challenge',
      competitionId: league.competition.id,
      opponentParticipantId: humanParticipantId(u1),
    });
    await joinRoom(roomDeps, u1, { code: ch1.roomCode, displayName: 'Mati' });
    const room1 = (await roomStore.findRoomById(ch1.roomId))!;
    expect(room1.status).toBe('PLAYING');

    const commit1 = await roomStore.commitRoom({
      roomId: room1.id,
      expectedVersion: room1.version,
      status: 'ABANDONED',
      fullState: room1.full_state,
      views: [],
      resetSignals: false,
      actor: { userId: u0, connected: false },
      abandonedBySeatId: 1,
    });
    expect(commit1.ok).toBe(true);

    const reconciled1 = await req<{ competition: OnlineCompetitionSnapshot }>(compDeps, u0, {
      op: 'get',
      competitionId: league.competition.id,
    });
    expect(reconciled1.competition.state.activeMatches).toHaveLength(0);
    const match1 = reconciled1.competition.state.recentMatches.find((m) => m.id === ch1.match.id);
    expect(match1).toMatchObject({
      status: 'completed',
      winnerId: humanParticipantId(u0),
      settledBy: 'abandon',
    });

    // Caso 2: sin abandoned_by_seat_id (null), usa el fallback de asiento desconectado
    const ch2 = await req<{
      match: { id: string };
      roomId: string;
      roomCode: string;
    }>(compDeps, u0, {
      op: 'create_challenge',
      competitionId: league.competition.id,
      opponentParticipantId: humanParticipantId(u1),
    });
    await joinRoom(roomDeps, u1, { code: ch2.roomCode, displayName: 'Mati' });
    const room2 = (await roomStore.findRoomById(ch2.roomId))!;
    const commit2 = await roomStore.commitRoom({
      roomId: room2.id,
      expectedVersion: room2.version,
      status: 'ABANDONED',
      fullState: room2.full_state,
      views: [],
      resetSignals: false,
      abandonedBySeatId: null,
    });
    expect(commit2.ok).toBe(true);
    await roomStore.setSeatConnection(room2.id, u1, false);

    const reconciled2 = await req<{ competition: OnlineCompetitionSnapshot }>(compDeps, u0, {
      op: 'get',
      competitionId: league.competition.id,
    });
    const match2 = reconciled2.competition.state.recentMatches.find((m) => m.id === ch2.match.id);
    expect(match2).toMatchObject({
      status: 'completed',
      winnerId: humanParticipantId(u0),
      settledBy: 'abandon',
    });
  });
});
