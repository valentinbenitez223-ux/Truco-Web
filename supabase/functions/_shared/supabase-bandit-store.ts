/**
 * Supabase PostgREST / RPC adapter implementing `BanditStore` via `service_role`.
 * Executes atomic assignment upsert and idempotent posterior update RPCs from
 * `supabase/migrations/0006_bandit_experiments.sql`.
 */
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import type {
  BanditArm,
  BanditAssignmentRow,
  BanditOutcomeResult,
  BanditStore,
  UpsertAssignmentOutcome,
} from './bandit-logic.ts';
import { BanditServiceError } from './bandit-service.ts';

function failStore(context: string): never {
  throw new BanditServiceError('INTERNAL_ERROR', `Error de persistencia bandit (${context})`, 500);
}

export function createSupabaseBanditStore(client: SupabaseClient): BanditStore {
  return {
    async findAssignment(
      experimentId: string,
      sessionId: string,
    ): Promise<BanditAssignmentRow | null> {
      const { data, error } = await client
        .from('bandit_assignments')
        .select('id, session_id, experiment_id, arm_id, assigned_at, reward_logged')
        .eq('experiment_id', experimentId)
        .eq('session_id', sessionId)
        .maybeSingle();

      if (error) {
        failStore('findAssignment');
      }
      if (!data) {
        return null;
      }

      const armRes = await client
        .from('bandit_experiments')
        .select('config')
        .eq('id', experimentId)
        .eq('arm_id', String(data.arm_id))
        .maybeSingle();

      if (armRes.error) {
        failStore('findAssignment.config');
      }

      return {
        id: String(data.id),
        session_id: String(data.session_id),
        experiment_id: String(data.experiment_id),
        arm_id: String(data.arm_id),
        config: (armRes.data?.config as Record<string, unknown> | null) ?? {},
        assigned_at: String(data.assigned_at),
        reward_logged: Boolean(data.reward_logged),
      };
    },

    async listActiveArms(experimentId: string): Promise<readonly BanditArm[]> {
      const { data, error } = await client
        .from('bandit_experiments')
        .select('id, arm_id, config, alpha, beta, impressions, active')
        .eq('id', experimentId)
        .eq('active', true);

      if (error || !Array.isArray(data)) {
        failStore('listActiveArms');
      }

      return data.map((row) => ({
        id: String(row.id),
        arm_id: String(row.arm_id),
        config: (row.config as Record<string, unknown> | null) ?? {},
        alpha: Number(row.alpha),
        beta: Number(row.beta),
        impressions: Number(row.impressions),
        active: Boolean(row.active),
      }));
    },

    async upsertAssignment(
      experimentId: string,
      sessionId: string,
      armId: string,
    ): Promise<UpsertAssignmentOutcome> {
      const { data, error } = await client.rpc('truco_bandit_upsert_assignment', {
        p_experiment_id: experimentId,
        p_session_id: sessionId,
        p_arm_id: armId,
      });

      if (error || !Array.isArray(data) || data.length === 0) {
        failStore('truco_bandit_upsert_assignment');
      }

      const row = data[0] as Record<string, unknown>;
      return {
        reused: Boolean(row.reused),
        assignment: {
          id: String(row.assignment_id),
          session_id: sessionId,
          experiment_id: String(row.experiment_id),
          arm_id: String(row.arm_id),
          config: (row.config as Record<string, unknown> | null) ?? {},
          assigned_at: String(row.assigned_at),
          reward_logged: Boolean(row.reward_logged),
        },
      };
    },

    async reportOutcome(
      assignmentId: string,
      reward: number,
    ): Promise<BanditOutcomeResult | null> {
      const { data, error } = await client.rpc('truco_bandit_report_outcome', {
        p_assignment_id: assignmentId,
        p_reward: reward,
      });

      if (error) {
        failStore('truco_bandit_report_outcome');
      }
      if (!Array.isArray(data) || data.length === 0) {
        return null;
      }

      const row = data[0] as Record<string, unknown>;
      return {
        applied: Boolean(row.applied),
        assignment_id: String(row.assignment_id),
        experiment_id: String(row.experiment_id),
        arm_id: String(row.arm_id),
        alpha: Number(row.alpha),
        beta: Number(row.beta),
        impressions: Number(row.impressions),
      };
    },
  };
}
