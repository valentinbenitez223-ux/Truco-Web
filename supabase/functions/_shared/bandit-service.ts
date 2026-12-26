/**
 * Pure service logic for the `/functions/v1/bandit` Edge Function.
 * Zero Deno or Web Fetch globals so it compiles under `tsconfig.supabase.json` (ES2022 only)
 * and runs identically in Deno Edge Functions and Vitest.
 */
import {
  type BanditStore,
  computeBanditReward,
  selectThompsonSamplingArm,
} from './bandit-logic.ts';

const EXPERIMENT_ID_REGEX = /^[a-z][a-z0-9_]{0,63}$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class BanditServiceError extends Error {
  public readonly code: string;
  public readonly httpStatus: number;

  public constructor(code: string, message: string, httpStatus = 400) {
    super(message);
    this.name = 'BanditServiceError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export interface BanditServiceDeps {
  readonly store: BanditStore;
  readonly rng?: () => number;
}

export interface AssignArmResponse {
  readonly assignment_id: string;
  readonly experiment_id: string;
  readonly arm_id: string;
  readonly config: Readonly<Record<string, unknown>>;
  readonly reused: boolean;
}

export interface ReportOutcomeResponse {
  readonly applied: boolean;
  readonly duplicate: boolean;
  readonly assignment_id: string;
  readonly reward: number;
  readonly experiment_id: string;
  readonly arm_id: string;
  readonly alpha: number;
  readonly beta: number;
  readonly impressions: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateExperimentId(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new BanditServiceError('INVALID_EXPERIMENT_ID', 'experiment_id inválido', 400);
  }
  const normalized = raw.trim();
  if (!EXPERIMENT_ID_REGEX.test(normalized)) {
    throw new BanditServiceError('INVALID_EXPERIMENT_ID', 'experiment_id inválido', 400);
  }
  return normalized;
}

function validateSessionId(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new BanditServiceError('INVALID_SESSION_ID', 'session_id inválido', 400);
  }
  const normalized = raw.trim();
  if (normalized.length < 8 || normalized.length > 128) {
    throw new BanditServiceError('INVALID_SESSION_ID', 'session_id debe tener entre 8 y 128 caracteres', 400);
  }
  return normalized;
}

export async function handleBanditRequest(
  deps: BanditServiceDeps,
  body: unknown,
): Promise<AssignArmResponse | ReportOutcomeResponse> {
  if (!isRecord(body)) {
    throw new BanditServiceError('INVALID_REQUEST', 'Cuerpo JSON inválido', 400);
  }

  const action = body.action;
  if (action === 'assign_arm') {
    const experimentId = validateExperimentId(body.experiment_id);
    const sessionId = validateSessionId(body.session_id);

    // 1. Session consistency: always return pre-existing assignment for this session
    const existing = await deps.store.findAssignment(experimentId, sessionId);
    if (existing) {
      return {
        assignment_id: existing.id,
        experiment_id: existing.experiment_id,
        arm_id: existing.arm_id,
        config: existing.config,
        reused: true,
      };
    }

    // 2. Sample Beta(alpha, beta) via Marsaglia-Tsang Thompson Sampling among active arms
    const arms = await deps.store.listActiveArms(experimentId);
    const selected = selectThompsonSamplingArm(arms, deps.rng);
    if (!selected) {
      throw new BanditServiceError(
        'EXPERIMENT_NOT_FOUND',
        `No hay brazos activos para el experimento "${experimentId}"`,
        404,
      );
    }

    // 3. Atomic upsert handles concurrent requests for the same (experiment_id, session_id)
    const outcome = await deps.store.upsertAssignment(experimentId, sessionId, selected.arm_id);
    return {
      assignment_id: outcome.assignment.id,
      experiment_id: outcome.assignment.experiment_id,
      arm_id: outcome.assignment.arm_id,
      config: outcome.assignment.config,
      reused: outcome.reused,
    };
  }

  if (action === 'report_outcome') {
    const rawAssignmentId = body.assignment_id;
    if (typeof rawAssignmentId !== 'string' || !UUID_REGEX.test(rawAssignmentId.trim())) {
      throw new BanditServiceError('INVALID_ASSIGNMENT_ID', 'assignment_id UUID inválido', 400);
    }
    if (typeof body.ad_completed !== 'boolean' || typeof body.stayed_or_returned_15m !== 'boolean') {
      throw new BanditServiceError(
        'INVALID_OUTCOME_FLAGS',
        'ad_completed y stayed_or_returned_15m deben ser booleanos',
        400,
      );
    }

    const assignmentId = rawAssignmentId.trim().toLowerCase();
    const reward = computeBanditReward(body.ad_completed, body.stayed_or_returned_15m);
    const result = await deps.store.reportOutcome(assignmentId, reward);

    if (!result) {
      throw new BanditServiceError('ASSIGNMENT_NOT_FOUND', 'Asignación no encontrada', 404);
    }

    return {
      applied: result.applied,
      duplicate: !result.applied,
      assignment_id: result.assignment_id,
      reward,
      experiment_id: result.experiment_id,
      arm_id: result.arm_id,
      alpha: result.alpha,
      beta: result.beta,
      impressions: result.impressions,
    };
  }

  throw new BanditServiceError('UNKNOWN_ACTION', 'Acción inválida (usar assign_arm o report_outcome)', 400);
}
