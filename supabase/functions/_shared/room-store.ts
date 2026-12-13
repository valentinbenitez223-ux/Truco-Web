/**
 * Persistence contract for multiplayer rooms (pure TypeScript, no Deno/DOM).
 *
 * The production implementation is `supabase-room-store.ts` (supabase-js +
 * the SQL functions in `supabase/migrations/0001_truco_multiplayer.sql`).
 * Unit tests use an in-memory implementation with identical semantics.
 */
import type { MatchState, PlayerObservation, SeatId } from './engine/index.ts';
import type {
  RoomBotDifficulty,
  RoomBotPersonality,
  RoomConfig,
  RoomEvent,
  RoomStatus,
  RoomTeamSignal,
} from './engine/protocol.ts';

/** Row of `public.rooms` (never exposed to clients: RLS has zero policies). */
export interface RoomRow {
  readonly id: string;
  readonly code: string;
  readonly status: RoomStatus;
  readonly config: RoomConfig;
  readonly full_state: MatchState | null;
  readonly version: number;
  readonly host_user_id: string;
  readonly abandoned_by_seat_id?: SeatId | null;
  readonly competition_id?: string | null;
  readonly competition_match_id?: string | null;
  readonly allowed_user_ids?: readonly string[] | null;
  readonly created_at: string;
  readonly updated_at: string;
}

/** Row of `public.room_seats` (readable only by members of the same room). */
export interface RoomSeatRow {
  readonly room_id: string;
  readonly seat_id: SeatId;
  readonly user_id: string;
  readonly display_name: string;
  readonly connected: boolean;
  readonly last_seen_at: string;
  readonly is_bot?: boolean;
  readonly bot_id?: string | null;
  readonly bot_difficulty?: RoomBotDifficulty | null;
  readonly bot_personality?: RoomBotPersonality | null;
}

/** Row of `public.room_seat_views` (readable only when auth.uid() = user_id). */
export interface RoomSeatViewRow {
  readonly room_id: string;
  readonly seat_id: SeatId;
  readonly user_id: string;
  readonly version: number;
  readonly observation: PlayerObservation;
  readonly last_events: readonly RoomEvent[];
  readonly team_signals: readonly RoomTeamSignal[];
  readonly updated_at: string;
}

/** One per-seat projection to upsert atomically together with `rooms.full_state`. */
export interface SeatViewWrite {
  readonly seat_id: SeatId;
  readonly user_id: string;
  readonly observation: PlayerObservation;
  readonly last_events: readonly RoomEvent[];
  readonly team_signals?: readonly RoomTeamSignal[];
}

export interface CreateRoomInput {
  readonly roomId: string;
  readonly code: string;
  readonly config: RoomConfig;
  readonly hostUserId: string;
  readonly hostDisplayName: string;
}

export interface CreateCompetitionRoomInput extends CreateRoomInput {
  readonly competitionId: string;
  readonly competitionMatchId: string;
  readonly allowedUserIds: readonly string[];
}

export type CreateRoomOutcome = 'ok' | 'code_taken';

export interface JoinSeatInput {
  readonly roomId: string;
  readonly seatId: SeatId;
  readonly userId: string;
  readonly displayName: string;
}

export type JoinSeatOutcome =
  | 'ok'
  | 'seat_taken'
  | 'already_seated'
  | 'room_full'
  | 'room_not_waiting'
  | 'room_not_found';

export interface SetRoomBotInput {
  readonly roomId: string;
  readonly seatId: SeatId;
  readonly botUserId: string;
  readonly displayName: string;
  readonly botId: string;
  readonly difficulty: RoomBotDifficulty;
  readonly personality: RoomBotPersonality;
}

export type SetRoomBotOutcome =
  | 'ok'
  | 'human_occupied'
  | 'bots_not_allowed'
  | 'room_not_waiting'
  | 'room_not_found';

export type RemoveRoomBotOutcome =
  | 'ok'
  | 'human_occupied'
  | 'room_not_waiting'
  | 'room_not_found';

export interface LeaveLobbyOutcome {
  readonly status: RoomStatus;
  readonly version: number;
  readonly removed: boolean;
}

export interface CommitRoomInput {
  readonly roomId: string;
  /** Optimistic lock: `UPDATE rooms ... WHERE id = $1 AND version = $2`. */
  readonly expectedVersion: number;
  readonly status: RoomStatus;
  readonly fullState: MatchState | null;
  readonly views: readonly SeatViewWrite[];
  /** Clears `team_signals` (e.g. a new hand started). */
  readonly resetSignals: boolean;
  /** Optional presence update for the acting seat. */
  readonly actor?: { readonly userId: string; readonly connected: boolean };
  /** Seat that caused transition to `ABANDONED`, if any. */
  readonly abandonedBySeatId?: SeatId | null;
}

export type CommitRoomOutcome =
  | { readonly ok: true; readonly version: number }
  | { readonly ok: false };

export interface AppendTeamSignalInput {
  readonly roomId: string;
  readonly senderSeatId: SeatId;
  /** Teammates (including the sender). The SQL layer re-enforces `seat_id % 2`. */
  readonly recipientSeatIds: readonly SeatId[];
  readonly signal: RoomTeamSignal;
  readonly maxKept: number;
}

export interface RoomStore {
  createRoomWithHost(input: CreateRoomInput): Promise<CreateRoomOutcome>;
  createCompetitionRoom?(input: CreateCompetitionRoomInput): Promise<CreateRoomOutcome>;
  findRoomByCode(code: string): Promise<RoomRow | null>;
  findRoomById(roomId: string): Promise<RoomRow | null>;
  listSeats(roomId: string): Promise<readonly RoomSeatRow[]>;
  /** Atomic seat claim (locks the room row, bumps `rooms.version`). */
  joinSeat(input: JoinSeatInput): Promise<JoinSeatOutcome>;
  /** Atomic bot assignment/update in 2v2/3v3 waiting lobby. */
  setRoomBot(input: SetRoomBotInput): Promise<SetRoomBotOutcome>;
  /** Atomic removal of one bot seat or all bots in waiting lobby. */
  removeRoomBot(roomId: string, seatId?: SeatId | null): Promise<RemoveRoomBotOutcome>;
  setSeatConnection(roomId: string, userId: string, connected: boolean): Promise<void>;
  /** Atomic lobby exit: frees the seat, transfers host, abandons empty rooms. */
  leaveLobby(roomId: string, userId: string): Promise<LeaveLobbyOutcome>;
  /** Atomic CAS on `rooms.version` + upsert of every `room_seat_views` row. */
  commitRoom(input: CommitRoomInput): Promise<CommitRoomOutcome>;
  getSeatView(roomId: string, seatId: SeatId): Promise<RoomSeatViewRow | null>;
  /** Appends a team signal to teammates' rows only. Returns rows updated. */
  appendTeamSignal(input: AppendTeamSignalInput): Promise<number>;
}
