/**
 * Pure Thompson Sampling Multi-Armed Bandit logic (Marsaglia-Tsang Gamma/Beta sampler).
 * Zero Deno globals so it runs identically in Deno Edge Functions and Vitest.
 */

export interface BanditArm {
  readonly id: string;
  readonly arm_id: string;
  readonly config: Readonly<Record<string, unknown>>;
  readonly alpha: number;
  readonly beta: number;
  readonly impressions: number;
  readonly active: boolean;
}

export interface BanditAssignmentRow {
  readonly id: string;
  readonly session_id: string;
  readonly experiment_id: string;
  readonly arm_id: string;
  readonly config: Readonly<Record<string, unknown>>;
  readonly assigned_at: string;
  readonly reward_logged: boolean;
}

export interface UpsertAssignmentOutcome {
  readonly assignment: BanditAssignmentRow;
  readonly reused: boolean;
}

export interface BanditOutcomeResult {
  readonly applied: boolean;
  readonly assignment_id: string;
  readonly experiment_id: string;
  readonly arm_id: string;
  readonly alpha: number;
  readonly beta: number;
  readonly impressions: number;
}

export interface BanditStore {
  findAssignment(experimentId: string, sessionId: string): Promise<BanditAssignmentRow | null>;
  listActiveArms(experimentId: string): Promise<readonly BanditArm[]>;
  upsertAssignment(
    experimentId: string,
    sessionId: string,
    armId: string,
  ): Promise<UpsertAssignmentOutcome>;
  reportOutcome(assignmentId: string, reward: number): Promise<BanditOutcomeResult | null>;
}

/**
 * Composite reward normalized to [0, 1], prioritizing 15m retention (0.6)
 * over ad completion aggressiveness (0.4).
 */
export function computeBanditReward(
  adCompleted: boolean,
  stayedOrReturned15m: boolean,
): number {
  const adPart = adCompleted ? 0.4 : 0;
  const retentionPart = stayedOrReturned15m ? 0.6 : 0;
  const total = adPart + retentionPart;
  return Math.max(0, Math.min(1, Number(total.toFixed(6))));
}

function clampOpenUnit(u: number): number {
  if (!Number.isFinite(u) || u <= 1e-12) {
    return 1e-12;
  }
  if (u >= 1 - 1e-12) {
    return 1 - 1e-12;
  }
  return u;
}

/**
 * Box-Muller standard normal sampler N(0, 1).
 */
export function sampleStandardNormal(rng: () => number = Math.random): number {
  const u1 = clampOpenUnit(rng());
  const u2 = clampOpenUnit(rng());
  return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
}

/**
 * Gamma(shape, scale = 1) sampler using Marsaglia-Tsang (2000).
 * For 0 < shape < 1, applies the standard boost Gamma(shape + 1) * U^(1/shape).
 */
export function sampleGamma(shape: number, rng: () => number = Math.random): number {
  const k = Number.isFinite(shape) && shape > 0 ? shape : 1;

  if (k < 1) {
    const boosted = sampleGamma(k + 1, rng);
    const u = clampOpenUnit(rng());
    return boosted * Math.pow(u, 1 / k);
  }

  const d = k - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);

  for (let iter = 0; iter < 10_000; iter += 1) {
    let x: number;
    let v: number;
    do {
      x = sampleStandardNormal(rng);
      v = 1 + c * x;
    } while (v <= 0);

    v = v * v * v;
    const u = clampOpenUnit(rng());
    const x2 = x * x;

    if (u < 1 - 0.0331 * x2 * x2) {
      return d * v;
    }
    if (Math.log(u) < 0.5 * x2 + d * (1 - v + Math.log(v))) {
      return d * v;
    }
  }

  // Extremely improbable fallback: return distribution mean
  return k;
}

/**
 * Beta(alpha, beta) sampler in (0, 1) via normalized independent Gamma draws.
 */
export function sampleBeta(
  alpha: number,
  beta: number,
  rng: () => number = Math.random,
): number {
  const a = Number.isFinite(alpha) && alpha > 0 ? alpha : 1;
  const b = Number.isFinite(beta) && beta > 0 ? beta : 1;
  const x = sampleGamma(a, rng);
  const y = sampleGamma(b, rng);
  const sum = x + y;
  if (sum <= 0 || !Number.isFinite(sum)) {
    return a / (a + b);
  }
  return Math.max(0, Math.min(1, x / sum));
}

/**
 * Selects the winning active arm via Thompson Sampling (highest Beta sample).
 */
export function selectThompsonSamplingArm(
  arms: readonly BanditArm[],
  rng: () => number = Math.random,
): BanditArm | null {
  const activeArms = arms.filter((arm) => arm.active);
  if (activeArms.length === 0) {
    return null;
  }

  let bestArm = activeArms[0]!;
  let bestSample = sampleBeta(bestArm.alpha, bestArm.beta, rng);

  for (let i = 1; i < activeArms.length; i += 1) {
    const candidate = activeArms[i]!;
    const sample = sampleBeta(candidate.alpha, candidate.beta, rng);
    if (sample > bestSample) {
      bestSample = sample;
      bestArm = candidate;
    }
  }

  return bestArm;
}

/**
 * In-memory atomic BanditStore mirroring the SQL RPC semantics for deterministic unit tests.
 */
export function createInMemoryBanditStore(
  initialArms: readonly BanditArm[],
  generateId?: () => string,
  now?: () => string,
): BanditStore & { getArms(): readonly BanditArm[]; getArm(experimentId: string, armId: string): BanditArm | null } {
  const armMap = new Map<string, BanditArm>();
  for (const arm of initialArms) {
    armMap.set(`${arm.id}::${arm.arm_id}`, { ...arm });
  }
  const assignmentByKey = new Map<string, BanditAssignmentRow>();
  const assignmentById = new Map<string, BanditAssignmentRow>();
  let idSeq = 0;

  const makeId =
    generateId ??
    (() => {
      idSeq += 1;
      const hex = idSeq.toString(16).padStart(12, '0');
      return `00000000-0000-4000-8000-${hex}`;
    });
  const getNow = now ?? (() => new Date().toISOString());

  return {
    async findAssignment(experimentId: string, sessionId: string): Promise<BanditAssignmentRow | null> {
      return assignmentByKey.get(`${experimentId}::${sessionId}`) ?? null;
    },

    async listActiveArms(experimentId: string): Promise<readonly BanditArm[]> {
      const out: BanditArm[] = [];
      for (const arm of armMap.values()) {
        if (arm.id === experimentId && arm.active) {
          out.push({ ...arm });
        }
      }
      return out;
    },

    async upsertAssignment(
      experimentId: string,
      sessionId: string,
      armId: string,
    ): Promise<UpsertAssignmentOutcome> {
      const key = `${experimentId}::${sessionId}`;
      const existing = assignmentByKey.get(key);
      if (existing) {
        return { assignment: existing, reused: true };
      }
      const arm = armMap.get(`${experimentId}::${armId}`);
      if (!arm) {
        throw new Error(`Arm not found: ${experimentId}/${armId}`);
      }
      const created: BanditAssignmentRow = {
        id: makeId(),
        session_id: sessionId,
        experiment_id: experimentId,
        arm_id: armId,
        config: { ...arm.config },
        assigned_at: getNow(),
        reward_logged: false,
      };
      assignmentByKey.set(key, created);
      assignmentById.set(created.id, created);
      return { assignment: created, reused: false };
    },

    async reportOutcome(assignmentId: string, reward: number): Promise<BanditOutcomeResult | null> {
      if (!Number.isFinite(reward) || reward < 0 || reward > 1) {
        throw new Error('INVALID_BANDIT_REWARD');
      }
      const assignment = assignmentById.get(assignmentId);
      if (!assignment) {
        return null;
      }
      const armKey = `${assignment.experiment_id}::${assignment.arm_id}`;
      const arm = armMap.get(armKey);
      if (!arm) {
        return null;
      }
      if (assignment.reward_logged) {
        return {
          applied: false,
          assignment_id: assignment.id,
          experiment_id: arm.id,
          arm_id: arm.arm_id,
          alpha: arm.alpha,
          beta: arm.beta,
          impressions: arm.impressions,
        };
      }

      const updatedAssignment: BanditAssignmentRow = {
        ...assignment,
        reward_logged: true,
      };
      assignmentById.set(assignment.id, updatedAssignment);
      assignmentByKey.set(`${assignment.experiment_id}::${assignment.session_id}`, updatedAssignment);

      const updatedArm: BanditArm = {
        ...arm,
        alpha: arm.alpha + reward,
        beta: arm.beta + (1 - reward),
        impressions: arm.impressions + 1,
      };
      armMap.set(armKey, updatedArm);

      return {
        applied: true,
        assignment_id: assignment.id,
        experiment_id: updatedArm.id,
        arm_id: updatedArm.arm_id,
        alpha: updatedArm.alpha,
        beta: updatedArm.beta,
        impressions: updatedArm.impressions,
      };
    },

    getArms(): readonly BanditArm[] {
      return Array.from(armMap.values(), (a) => ({ ...a }));
    },

    getArm(experimentId: string, armId: string): BanditArm | null {
      const arm = armMap.get(`${experimentId}::${armId}`);
      return arm ? { ...arm } : null;
    },
  };
}
