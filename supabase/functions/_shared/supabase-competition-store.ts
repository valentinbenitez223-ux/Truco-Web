/**
 * Supabase PostgREST / RPC adapter implementing `CompetitionStore` via `service_role`.
 */
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import type {
  CommitCompetitionInput,
  CommitCompetitionOutcome,
  CompetitionRow,
  CompetitionStore,
  CreateCompetitionInput,
} from './competition-store.ts';
import { RoomServiceError } from './room-logic.ts';

function failStore(context: string): never {
  throw new RoomServiceError('INTERNAL_ERROR', `Error de persistencia (${context})`);
}

export function createSupabaseCompetitionStore(client: SupabaseClient): CompetitionStore {
  return {
    async createCompetition(input: CreateCompetitionInput): Promise<'ok' | 'code_taken'> {
      const { data, error } = await client.rpc('truco_create_competition', {
        p_id: input.id,
        p_code: input.code,
        p_kind: input.kind,
        p_status: input.status,
        p_name: input.name,
        p_config: input.config,
        p_host_user_id: input.hostUserId,
        p_display_name: input.hostDisplayName,
        p_state: input.state,
      });
      if (error || (data !== 'ok' && data !== 'code_taken')) {
        failStore('truco_create_competition');
      }
      return data;
    },

    async findCompetitionByCode(code: string): Promise<CompetitionRow | null> {
      const { data, error } = await client
        .from('competitions')
        .select('*')
        .eq('code', code)
        .maybeSingle();
      if (error) {
        failStore('competitions.select_by_code');
      }
      return (data as CompetitionRow | null) ?? null;
    },

    async findCompetitionById(id: string): Promise<CompetitionRow | null> {
      const { data, error } = await client
        .from('competitions')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (error) {
        failStore('competitions.select_by_id');
      }
      return (data as CompetitionRow | null) ?? null;
    },

    async listCompetitionsForUser(userId: string, limit: number): Promise<readonly CompetitionRow[]> {
      const { data: memberships, error: memError } = await client
        .from('competition_members')
        .select('competition_id')
        .eq('user_id', userId);
      if (memError) {
        failStore('competition_members.list');
      }
      const ids = (memberships ?? [])
        .map((row) => (row as { competition_id?: string }).competition_id)
        .filter((v): v is string => typeof v === 'string' && v.length > 0);
      if (ids.length === 0) {
        return [];
      }
      const { data, error } = await client
        .from('competitions')
        .select('*')
        .in('id', ids)
        .order('updated_at', { ascending: false })
        .limit(limit);
      if (error) {
        failStore('competitions.list_by_ids');
      }
      return (data as CompetitionRow[] | null) ?? [];
    },

    async commitCompetition(input: CommitCompetitionInput): Promise<CommitCompetitionOutcome> {
      const { data, error } = await client.rpc('truco_commit_competition', {
        p_id: input.id,
        p_expected_version: input.expectedVersion,
        p_status: input.status,
        p_state: input.state,
        p_host_user_id: input.hostUserId ?? null,
        p_add_member_user_id: input.addMember?.userId ?? null,
        p_add_member_display_name: input.addMember?.displayName ?? null,
        p_remove_member_user_id: input.removeMemberUserId ?? null,
      });
      if (error) {
        failStore('truco_commit_competition');
      }
      if (data === null || data === undefined) {
        return { ok: false };
      }
      if (typeof data !== 'number') {
        failStore('truco_commit_competition.version');
      }
      return { ok: true, version: data };
    },

    async deleteCompetition(id: string, expectedVersion: number): Promise<boolean> {
      const { data, error } = await client.rpc('truco_delete_competition', {
        p_id: id,
        p_expected_version: expectedVersion,
      });
      if (error || typeof data !== 'boolean') {
        failStore('truco_delete_competition');
      }
      return data;
    },
  };
}
