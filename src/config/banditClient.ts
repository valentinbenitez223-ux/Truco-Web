import type { AppEventBus } from '../events/app-events.js';
import { parseSupabaseEnv } from '../ui/online-url.js';
import {
  type KeyValueStorageLike,
  type RemoteTraitsManager,
  sanitizeTraitConfig,
  type TraitConfig,
} from './remoteTraits.js';

export const BANDIT_ASSIGN_TIMEOUT_MS = 1500;
export const BANDIT_STORAGE_KEY = 'truco_bandit_session_assignments_v1';
export const BANDIT_EVALUATION_WINDOW_MS = 15 * 60 * 1000;
export const BANDIT_DEFAULT_EXPERIMENTS = [
  'interstitial_cadence',
  'rewarded_offer_type',
] as const;

export interface BanditAssignment {
  readonly assignmentId: string;
  readonly experimentId: string;
  readonly sessionId: string;
  readonly armId: string;
  readonly config: Readonly<Record<string, unknown>>;
  readonly assignedAtMs: number;
  readonly adCompleted: boolean;
  readonly finishedAnyMatch: boolean;
  readonly reported: boolean;
}

export interface BanditOutcomeInput {
  readonly adCompleted: boolean;
  readonly stayedOrReturned15m: boolean;
}

export interface BanditClientOptions {
  readonly sessionId: string;
  readonly traitsManager: Pick<RemoteTraitsManager, 'getTraits'>;
  readonly experiments?: readonly string[];
  readonly eventBus?: AppEventBus | null;
  readonly storage?: KeyValueStorageLike | null;
  readonly fetchImpl?: typeof fetch;
  readonly endpointUrl?: string | null;
  readonly anonKey?: string | null;
  readonly timeoutMs?: number;
  readonly evaluationWindowMs?: number;
  readonly isOnline?: () => boolean;
  readonly now?: () => number;
}

export interface BanditClient {
  start(): Promise<void>;
  getEffectiveTraits(): Readonly<TraitConfig>;
  getEffectiveTrait<K extends keyof TraitConfig>(key: K): TraitConfig[K];
  getAssignments(): Readonly<Record<string, BanditAssignment>>;
  reportOutcome(
    experimentId: string,
    outcome: BanditOutcomeInput,
  ): Promise<boolean>;
  dispose(): void;
}

const TRAIT_KEYS: ReadonlySet<string> = new Set([
  'interstitialEveryNMatches',
  'enablePveDda',
  'churnRescueLossStreak',
  'churnRescueInactiveDays',
  'tournamentSecondChanceEnabled',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function resolveDefaultStorage(): KeyValueStorageLike | null {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage;
    }
  } catch {
    // Restricted storage / Safari Private Mode
  }
  return null;
}

function safeRead(storage: KeyValueStorageLike | null, key: string): string | null {
  if (!storage) {
    return null;
  }
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function safeWrite(storage: KeyValueStorageLike | null, key: string, value: string): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(key, value);
  } catch {
    // Ignore quota or private mode errors
  }
}

function defaultIsOnline(): boolean {
  if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
    return navigator.onLine;
  }
  return true;
}

function extractValidTraitOverrides(
  config: Readonly<Record<string, unknown>>,
): Partial<TraitConfig> {
  const sanitized = sanitizeTraitConfig(config);
  const patch: Record<string, unknown> = {};
  for (const key of Object.keys(config)) {
    if (TRAIT_KEYS.has(key)) {
      patch[key] = sanitized[key as keyof TraitConfig];
    }
  }
  return patch as Partial<TraitConfig>;
}

function parsePersistedAssignments(raw: string | null): Record<string, BanditAssignment> {
  if (!raw) {
    return {};
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed)) {
      return {};
    }
    const result: Record<string, BanditAssignment> = {};
    for (const [expId, item] of Object.entries(parsed)) {
      if (!isRecord(item)) {
        continue;
      }
      if (
        typeof item.assignmentId === 'string' &&
        typeof item.experimentId === 'string' &&
        typeof item.sessionId === 'string' &&
        typeof item.armId === 'string' &&
        isRecord(item.config) &&
        typeof item.assignedAtMs === 'number' &&
        Number.isFinite(item.assignedAtMs)
      ) {
        result[expId] = {
          assignmentId: item.assignmentId,
          experimentId: item.experimentId,
          sessionId: item.sessionId,
          armId: item.armId,
          config: item.config,
          assignedAtMs: item.assignedAtMs,
          adCompleted: Boolean(item.adCompleted),
          finishedAnyMatch: Boolean(item.finishedAnyMatch),
          reported: Boolean(item.reported),
        };
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function createBanditClient(options: BanditClientOptions): BanditClient {
  const {
    sessionId,
    traitsManager,
    eventBus = null,
  } = options;
  const experiments = options.experiments ?? BANDIT_DEFAULT_EXPERIMENTS;
  const storage = options.storage !== undefined ? options.storage : resolveDefaultStorage();
  const timeoutMs = Math.max(50, options.timeoutMs ?? BANDIT_ASSIGN_TIMEOUT_MS);
  const evaluationWindowMs = Math.max(1_000, options.evaluationWindowMs ?? BANDIT_EVALUATION_WINDOW_MS);
  const isOnline = options.isOnline ?? defaultIsOnline;
  const now = options.now ?? (() => Date.now());

  const env = parseSupabaseEnv();
  const endpointUrl =
    options.endpointUrl !== undefined
      ? options.endpointUrl
      : env
        ? `${env.url}/functions/v1/bandit`
        : null;
  const anonKey = options.anonKey !== undefined ? options.anonKey : (env?.anonKey ?? null);

  let assignments: Record<string, BanditAssignment> = {};
  let evaluationTimerId: ReturnType<typeof setTimeout> | null = null;
  let unsubscribers: Array<() => void> = [];
  let started = false;
  let disposed = false;

  function persistAssignments(): void {
    safeWrite(storage, BANDIT_STORAGE_KEY, JSON.stringify(assignments));
  }

  function resolveFetch(): typeof fetch | null {
    if (options.fetchImpl) {
      return options.fetchImpl;
    }
    return typeof fetch === 'function' ? fetch : null;
  }

  async function postBandit(
    payload: Record<string, unknown>,
    useTimeout: boolean,
  ): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false }> {
    const doFetch = resolveFetch();
    if (!endpointUrl || !doFetch || !isOnline()) {
      return { ok: false };
    }

    const controller =
      useTimeout && typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timerId = controller
      ? globalThis.setTimeout(() => controller.abort(), timeoutMs)
      : null;

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (anonKey) {
        headers.apikey = anonKey;
        headers.Authorization = `Bearer ${anonKey}`;
      }
      const res = await doFetch(endpointUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        ...(controller ? { signal: controller.signal } : {}),
        keepalive: !useTimeout,
      });
      if (!res.ok) {
        return { ok: false };
      }
      const parsed = (await res.json()) as unknown;
      if (!isRecord(parsed) || parsed.ok !== true || !isRecord(parsed.data)) {
        return { ok: false };
      }
      return { ok: true, data: parsed.data };
    } catch {
      return { ok: false };
    } finally {
      if (timerId !== null) {
        globalThis.clearTimeout(timerId);
      }
    }
  }

  async function reportSingleAssignment(
    assignment: BanditAssignment,
    outcome: BanditOutcomeInput,
  ): Promise<boolean> {
    if (assignment.reported) {
      return false;
    }
    const res = await postBandit(
      {
        action: 'report_outcome',
        assignment_id: assignment.assignmentId,
        ad_completed: outcome.adCompleted,
        stayed_or_returned_15m: outcome.stayedOrReturned15m,
      },
      false,
    );
    if (!res.ok) {
      return false;
    }
    return true;
  }

  async function reportOutcome(
    experimentId: string,
    outcome: BanditOutcomeInput,
  ): Promise<boolean> {
    const existing = assignments[experimentId];
    if (!existing || existing.reported) {
      return false;
    }
    // Optimistically lock to guarantee single-shot sends from client
    assignments[experimentId] = { ...existing, reported: true };
    persistAssignments();

    const ok = await reportSingleAssignment(existing, outcome);
    if (!ok) {
      assignments[experimentId] = existing;
      persistAssignments();
      return false;
    }
    return true;
  }

  function flushAllPending(stayedOrReturned15m: boolean): void {
    for (const [expId, assignment] of Object.entries(assignments)) {
      if (!assignment.reported && assignment.sessionId === sessionId) {
        void reportOutcome(expId, {
          adCompleted: assignment.adCompleted,
          stayedOrReturned15m,
        });
      }
    }
  }

  async function evaluatePreviousSessionAssignments(): Promise<void> {
    const persisted = parsePersistedAssignments(safeRead(storage, BANDIT_STORAGE_KEY));
    const currentNow = now();
    const pending: Array<Promise<unknown>> = [];

    for (const item of Object.values(persisted)) {
      if (item.sessionId === sessionId) {
        assignments[item.experimentId] = item;
        continue;
      }
      if (!item.reported) {
        const elapsedMs = currentNow - item.assignedAtMs;
        const returnedWithin15m = elapsedMs >= 0 && elapsedMs <= BANDIT_EVALUATION_WINDOW_MS;
        pending.push(
          reportSingleAssignment(item, {
            adCompleted: item.adCompleted,
            stayedOrReturned15m: returnedWithin15m,
          }),
        );
      }
    }

    if (pending.length > 0) {
      await Promise.allSettled(pending);
    }
  }

  async function fetchExperimentAssignment(experimentId: string): Promise<void> {
    if (assignments[experimentId]?.sessionId === sessionId) {
      return;
    }
    const res = await postBandit(
      {
        action: 'assign_arm',
        experiment_id: experimentId,
        session_id: sessionId,
      },
      true,
    );
    if (!res.ok || disposed) {
      return;
    }

    const { assignment_id, arm_id, config } = res.data;
    if (
      typeof assignment_id !== 'string' ||
      typeof arm_id !== 'string' ||
      !isRecord(config)
    ) {
      return;
    }

    assignments[experimentId] = {
      assignmentId: assignment_id,
      experimentId,
      sessionId,
      armId: arm_id,
      config,
      assignedAtMs: now(),
      adCompleted: false,
      finishedAnyMatch: false,
      reported: false,
    };
    persistAssignments();
  }

  async function start(): Promise<void> {
    if (started || disposed) {
      return;
    }
    started = true;

    if (eventBus) {
      unsubscribers.push(
        eventBus.on('ad:completed', () => {
          let changed = false;
          for (const [expId, assignment] of Object.entries(assignments)) {
            if (!assignment.reported && !assignment.adCompleted) {
              assignments[expId] = { ...assignment, adCompleted: true };
              changed = true;
            }
          }
          if (changed) {
            persistAssignments();
          }
        }),
      );
      unsubscribers.push(
        eventBus.on('match:end', () => {
          let changed = false;
          for (const [expId, assignment] of Object.entries(assignments)) {
            if (!assignment.reported && !assignment.finishedAnyMatch) {
              assignments[expId] = { ...assignment, finishedAnyMatch: true };
              changed = true;
            }
          }
          if (changed) {
            persistAssignments();
          }
        }),
      );
      unsubscribers.push(
        eventBus.on('match:start', () => {
          const hasFinishedMatch = Object.values(assignments).some(
            (a) => a.sessionId === sessionId && a.finishedAnyMatch && !a.reported,
          );
          if (hasFinishedMatch) {
            flushAllPending(true);
          }
        }),
      );
    }

    evaluationTimerId = setTimeout(() => {
      flushAllPending(true);
    }, evaluationWindowMs);

    await evaluatePreviousSessionAssignments();

    if (!isOnline() || !endpointUrl) {
      return;
    }

    await Promise.allSettled(experiments.map((expId) => fetchExperimentAssignment(expId)));
  }

  function getEffectiveTraits(): Readonly<TraitConfig> {
    const base = traitsManager.getTraits();
    let merged: TraitConfig = { ...base };

    for (const assignment of Object.values(assignments)) {
      if (assignment.sessionId !== sessionId) {
        continue;
      }
      const overrides = extractValidTraitOverrides(assignment.config);
      merged = { ...merged, ...overrides };
    }

    return Object.freeze(merged);
  }

  function getEffectiveTrait<K extends keyof TraitConfig>(key: K): TraitConfig[K] {
    return getEffectiveTraits()[key];
  }

  function getAssignments(): Readonly<Record<string, BanditAssignment>> {
    return { ...assignments };
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    if (evaluationTimerId !== null) {
      clearTimeout(evaluationTimerId);
      evaluationTimerId = null;
    }
    for (const unsub of unsubscribers) {
      unsub();
    }
    unsubscribers = [];
  }

  return {
    start,
    getEffectiveTraits,
    getEffectiveTrait,
    getAssignments,
    reportOutcome,
    dispose,
  };
}
