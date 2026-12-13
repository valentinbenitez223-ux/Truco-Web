/**
 * Supabase PostgREST / RPC adapter implementing `RoomStore` via `service_role`.
 *
 * Runs inside Deno Edge Functions (`npm:@supabase/supabase-js@2`).
 * All state mutations pass through the atomic SQL functions defined in
 * `supabase/migrations/0001_truco_multiplayer.sql`.
 */
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import type { SeatId } from './engine/index.ts';
import { RoomServiceError } from './room-logic.ts';
import type {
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
} from './room-store.ts';

function failStore(context: string): never {
  throw new RoomServiceError('INTERNAL_ERROR', `Error de persistencia (${context})`);
}

export function createSupabaseRoomStore(client: SupabaseClient): RoomStore {
  return {
    async createRoomWithHost(input: CreateRoomInput): Promise<CreateRoomOutcome> {
      const { data, error } = await client.rpc('truco_create_room', {
        p_room_id: input.roomId,
        p_code: input.code,
        p_config: input.config,
        p_host_user_id: input.hostUserId,
        p_display_name: input.hostDisplayName,
      });
      if (error || (data !== 'ok' && data !== 'code_taken')) {
        failStore('truco_create_room');
      }
      return data;
    },

    async createCompetitionRoom(input: CreateCompetitionRoomInput): Promise<CreateRoomOutcome> {
      const { data, error } = await client.rpc('truco_create_competition_room', {
        p_room_id: input.roomId,
        p_code: input.code,
        p_config: input.config,
        p_host_user_id: input.hostUserId,
        p_display_name: input.hostDisplayName,
        p_competition_id: input.competitionId,
        p_competition_match_id: input.competitionMatchId,
        p_allowed_user_ids: input.allowedUserIds,
      });
      if (error || (data !== 'ok' && data !== 'code_taken')) {
        failStore('truco_create_competition_room');
      }
      return data;
    },

    async findRoomByCode(code: string): Promise<RoomRow | null> {
      const { data, error } = await client
        .from('rooms')
        .select('*')
        .eq('code', code)
        .maybeSingle();
      if (error) {
        failStore('rooms.select_by_code');
      }
      return (data as RoomRow | null) ?? null;
    },

    async findRoomById(roomId: string): Promise<RoomRow | null> {
      const { data, error } = await client
        .from('rooms')
        .select('*')
        .eq('id', roomId)
        .maybeSingle();
      if (error) {
        failStore('rooms.select_by_id');
      }
      return (data as RoomRow | null) ?? null;
    },

    async listSeats(roomId: string): Promise<readonly RoomSeatRow[]> {
      const { data, error } = await client
        .from('room_seats')
        .select('*')
        .eq('room_id', roomId)
        .order('seat_id', { ascending: true });
      if (error) {
        failStore('room_seats.list');
      }
      return (data as RoomSeatRow[] | null) ?? [];
    },

    async joinSeat(input: JoinSeatInput): Promise<JoinSeatOutcome> {
      const { data, error } = await client.rpc('truco_join_seat', {
        p_room_id: input.roomId,
        p_seat_id: input.seatId,
        p_user_id: input.userId,
        p_display_name: input.displayName,
      });
      if (
        error ||
        (data !== 'ok' &&
          data !== 'seat_taken' &&
          data !== 'already_seated' &&
          data !== 'room_full' &&
          data !== 'room_not_waiting' &&
          data !== 'room_not_found')
      ) {
        failStore('truco_join_seat');
      }
      return data;
    },

    async setRoomBot(input: SetRoomBotInput): Promise<SetRoomBotOutcome> {
      const { data, error } = await client.rpc('truco_set_room_bot', {
        p_room_id: input.roomId,
        p_seat_id: input.seatId,
        p_bot_user_id: input.botUserId,
        p_display_name: input.displayName,
        p_bot_id: input.botId,
        p_bot_difficulty: input.difficulty,
        p_bot_personality: input.personality,
      });
      if (
        error ||
        (data !== 'ok' &&
          data !== 'human_occupied' &&
          data !== 'bots_not_allowed' &&
          data !== 'room_not_waiting' &&
          data !== 'room_not_found')
      ) {
        failStore('truco_set_room_bot');
      }
      return data;
    },

    async removeRoomBot(
      roomId: string,
      seatId: SeatId | null = null,
    ): Promise<RemoveRoomBotOutcome> {
      const { data, error } = await client.rpc('truco_remove_room_bot', {
        p_room_id: roomId,
        p_seat_id: seatId ?? null,
      });
      if (
        error ||
        (data !== 'ok' &&
          data !== 'human_occupied' &&
          data !== 'room_not_waiting' &&
          data !== 'room_not_found')
      ) {
        failStore('truco_remove_room_bot');
      }
      return data;
    },

    async setSeatConnection(roomId: string, userId: string, connected: boolean): Promise<void> {
      const { error } = await client
        .from('room_seats')
        .update({ connected, last_seen_at: new Date().toISOString() })
        .eq('room_id', roomId)
        .eq('user_id', userId);
      if (error) {
        failStore('room_seats.set_connection');
      }
    },

    async leaveLobby(roomId: string, userId: string): Promise<LeaveLobbyOutcome> {
      const { data, error } = await client.rpc('truco_leave_lobby', {
        p_room_id: roomId,
        p_user_id: userId,
      });
      if (error) {
        failStore('truco_leave_lobby');
      }
      if (!data || typeof data !== 'object') {
        throw new RoomServiceError('ROOM_NOT_FOUND', 'La sala no existe');
      }
      return data as LeaveLobbyOutcome;
    },

    async commitRoom(input: CommitRoomInput): Promise<CommitRoomOutcome> {
      const { data, error } = await client.rpc('truco_commit_room', {
        p_room_id: input.roomId,
        p_expected_version: input.expectedVersion,
        p_status: input.status,
        p_full_state: input.fullState,
        p_views: input.views,
        p_reset_signals: input.resetSignals,
        p_actor_user_id: input.actor?.userId ?? null,
        p_actor_connected: input.actor?.connected ?? true,
        p_abandoned_by_seat_id: input.abandonedBySeatId ?? null,
      });
      if (error) {
        failStore('truco_commit_room');
      }
      if (data === null || data === undefined) {
        return { ok: false };
      }
      if (typeof data !== 'number') {
        failStore('truco_commit_room.version');
      }
      return { ok: true, version: data };
    },

    async getSeatView(roomId: string, seatId: SeatId): Promise<RoomSeatViewRow | null> {
      const { data, error } = await client
        .from('room_seat_views')
        .select('*')
        .eq('room_id', roomId)
        .eq('seat_id', seatId)
        .maybeSingle();
      if (error) {
        failStore('room_seat_views.get');
      }
      return (data as RoomSeatViewRow | null) ?? null;
    },

    async appendTeamSignal(input: AppendTeamSignalInput): Promise<number> {
      const { data, error } = await client.rpc('truco_append_team_signal', {
        p_room_id: input.roomId,
        p_sender_seat: input.senderSeatId,
        p_seat_ids: input.recipientSeatIds,
        p_signal: input.signal,
        p_max_kept: input.maxKept,
      });
      if (error || typeof data !== 'number') {
        failStore('truco_append_team_signal');
      }
      return data;
    },
  };
}
