import { afterEach, describe, expect, it, vi } from 'vitest';
import banditMigrationSql from '../../supabase/migrations/0006_bandit_experiments.sql?raw';
import {
  type BanditArm,
  computeBanditReward,
  createInMemoryBanditStore,
  sampleBeta,
  sampleGamma,
} from '../../supabase/functions/_shared/bandit-logic.ts';
import {
  type AssignArmResponse,
  handleBanditRequest,
  type ReportOutcomeResponse,
} from '../../supabase/functions/_shared/bandit-service.ts';
import {
  BANDIT_ASSIGN_TIMEOUT_MS,
  BANDIT_EVALUATION_WINDOW_MS,
  BANDIT_STORAGE_KEY,
  createBanditClient,
} from '../../src/config/banditClient.js';
import { DEFAULT_TRAIT_CONFIG, type KeyValueStorageLike } from '../../src/config/remoteTraits.js';
import { createAppEventBus } from '../../src/events/app-events.js';

function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createMemoryStorage(): KeyValueStorageLike & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getItem(key: string): string | null {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      store.set(key, value);
    },
    removeItem(key: string): void {
      store.delete(key);
    },
  };
}

const BASE_ARMS: readonly BanditArm[] = [
  {
    id: 'interstitial_cadence',
    arm_id: 'every_1',
    config: { interstitialEveryNMatches: 1 },
    alpha: 1,
    beta: 1,
    impressions: 0,
    active: true,
  },
  {
    id: 'interstitial_cadence',
    arm_id: 'every_2',
    config: { interstitialEveryNMatches: 2 },
    alpha: 1,
    beta: 1,
    impressions: 0,
    active: true,
  },
  {
    id: 'interstitial_cadence',
    arm_id: 'every_3',
    config: { interstitialEveryNMatches: 3 },
    alpha: 1,
    beta: 1,
    impressions: 0,
    active: true,
  },
  {
    id: 'interstitial_cadence',
    arm_id: 'none',
    config: { interstitialEveryNMatches: 0 },
    alpha: 1,
    beta: 1,
    impressions: 0,
    active: true,
  },
];

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Multi-Armed Bandit — Thompson Sampling (Marsaglia-Tsang) & Idempotency', () => {
  it('samples valid Gamma/Beta values matching analytical mean across alpha < 1, = 1, > 1', () => {
    const rng = createSeededRng(20261225);

    // Gamma(shape < 1) must stay positive and finite
    for (let i = 0; i < 200; i += 1) {
      const g = sampleGamma(0.35, rng);
      expect(Number.isFinite(g)).toBe(true);
      expect(g).toBeGreaterThan(0);
    }

    // Beta(alpha, beta) empirical mean must converge close to alpha / (alpha + beta)
    const cases: ReadonlyArray<readonly [number, number]> = [
      [0.5, 0.5],
      [1, 1],
      [8, 2],
      [2, 6],
    ];

    for (const [a, b] of cases) {
      let sum = 0;
      const n = 2000;
      for (let i = 0; i < n; i += 1) {
        const val = sampleBeta(a, b, rng);
        expect(val).toBeGreaterThanOrEqual(0);
        expect(val).toBeLessThanOrEqual(1);
        sum += val;
      }
      const empiricalMean = sum / n;
      const expectedMean = a / (a + b);
      expect(Math.abs(empiricalMean - expectedMean)).toBeLessThan(0.03);
    }
  });

  it('converges toward the arm with highest composite reward in 1000 simulated iterations', async () => {
    const rng = createSeededRng(424242);
    const store = createInMemoryBanditStore(BASE_ARMS);

    // True reward probabilities: reward = 0.4 * ad + 0.6 * retention
    const trueProbs: Readonly<Record<string, { pAd: number; pRet: number }>> = {
      every_1: { pAd: 0.7, pRet: 0.15 }, // E = 0.28 + 0.09 = 0.37 (too aggressive)
      every_2: { pAd: 0.85, pRet: 0.85 }, // E = 0.34 + 0.51 = 0.85 (OPTIMAL)
      every_3: { pAd: 0.4, pRet: 0.65 }, // E = 0.16 + 0.39 = 0.55
      none: { pAd: 0.0, pRet: 0.7 }, // E = 0.00 + 0.42 = 0.42
    };

    const totalPulls = new Map<string, number>();
    const latePulls = new Map<string, number>();
    const totalIterations = 1000;

    for (let i = 0; i < totalIterations; i += 1) {
      const sessionId = `sim_session_${String(i).padStart(4, '0')}`;
      const assigned = (await handleBanditRequest(
        { store, rng },
        {
          action: 'assign_arm',
          experiment_id: 'interstitial_cadence',
          session_id: sessionId,
        },
      )) as AssignArmResponse;

      totalPulls.set(assigned.arm_id, (totalPulls.get(assigned.arm_id) ?? 0) + 1);
      if (i >= 700) {
        latePulls.set(assigned.arm_id, (latePulls.get(assigned.arm_id) ?? 0) + 1);
      }

      const probs = trueProbs[assigned.arm_id]!;
      const adCompleted = rng() < probs.pAd;
      const stayed15m = rng() < probs.pRet;

      await handleBanditRequest(
        { store, rng },
        {
          action: 'report_outcome',
          assignment_id: assigned.assignment_id,
          ad_completed: adCompleted,
          stayed_or_returned_15m: stayed15m,
        },
      );
    }

    const optimalArm = store.getArm('interstitial_cadence', 'every_2')!;
    const optimalLate = latePulls.get('every_2') ?? 0;

    // Optimal arm should clearly dominate total pulls and especially the last 300 iterations
    expect(totalPulls.get('every_2') ?? 0).toBeGreaterThan(totalPulls.get('every_1') ?? 0);
    expect(totalPulls.get('every_2') ?? 0).toBeGreaterThan(totalPulls.get('every_3') ?? 0);
    expect(totalPulls.get('every_2') ?? 0).toBeGreaterThan(totalPulls.get('none') ?? 0);
    expect(optimalLate).toBeGreaterThan(200);

    const posteriorMean = optimalArm.alpha / (optimalArm.alpha + optimalArm.beta);
    expect(Math.abs(posteriorMean - 0.85)).toBeLessThan(0.08);
  });

  it('maintains session consistency on repeated assign_arm calls', async () => {
    const store = createInMemoryBanditStore(BASE_ARMS);
    const rng = createSeededRng(777);

    const first = (await handleBanditRequest(
      { store, rng },
      { action: 'assign_arm', experiment_id: 'interstitial_cadence', session_id: 'sess_abc12345' },
    )) as AssignArmResponse;

    const second = (await handleBanditRequest(
      { store, rng },
      { action: 'assign_arm', experiment_id: 'interstitial_cadence', session_id: 'sess_abc12345' },
    )) as AssignArmResponse;

    expect(first.reused).toBe(false);
    expect(second.reused).toBe(true);
    expect(second.assignment_id).toBe(first.assignment_id);
    expect(second.arm_id).toBe(first.arm_id);
    expect(second.config).toEqual(first.config);
  });

  it('enforces exact composite reward formula and strict idempotency on duplicate report_outcome', async () => {
    expect(computeBanditReward(false, false)).toBe(0);
    expect(computeBanditReward(true, false)).toBe(0.4);
    expect(computeBanditReward(false, true)).toBe(0.6);
    expect(computeBanditReward(true, true)).toBe(1);

    const store = createInMemoryBanditStore(BASE_ARMS);
    const rng = createSeededRng(99);

    const assigned = (await handleBanditRequest(
      { store, rng },
      { action: 'assign_arm', experiment_id: 'interstitial_cadence', session_id: 'sess_idem_001' },
    )) as AssignArmResponse;

    const firstReport = (await handleBanditRequest(
      { store, rng },
      {
        action: 'report_outcome',
        assignment_id: assigned.assignment_id,
        ad_completed: true,
        stayed_or_returned_15m: false,
      },
    )) as ReportOutcomeResponse;

    expect(firstReport.applied).toBe(true);
    expect(firstReport.duplicate).toBe(false);
    expect(firstReport.reward).toBe(0.4);
    expect(firstReport.alpha).toBeCloseTo(1.4, 6);
    expect(firstReport.beta).toBeCloseTo(1.6, 6);
    expect(firstReport.impressions).toBe(1);

    // Duplicate call with same assignment_id must NOT alter alpha, beta, or impressions
    const secondReport = (await handleBanditRequest(
      { store, rng },
      {
        action: 'report_outcome',
        assignment_id: assigned.assignment_id,
        ad_completed: true,
        stayed_or_returned_15m: true,
      },
    )) as ReportOutcomeResponse;

    expect(secondReport.applied).toBe(false);
    expect(secondReport.duplicate).toBe(true);
    expect(secondReport.alpha).toBeCloseTo(1.4, 6);
    expect(secondReport.beta).toBeCloseTo(1.6, 6);
    expect(secondReport.impressions).toBe(1);

    const armAfter = store.getArm('interstitial_cadence', assigned.arm_id)!;
    expect(armAfter.alpha).toBeCloseTo(1.4, 6);
    expect(armAfter.beta).toBeCloseTo(1.6, 6);
    expect(armAfter.impressions).toBe(1);
  });

  it('banditClient falls back to remoteTraits offline or on 1500ms timeout and overrides only experiment keys', async () => {
    // 1. Offline fallback
    const offlineClient = createBanditClient({
      sessionId: 'sess_offline_01',
      traitsManager: { getTraits: () => DEFAULT_TRAIT_CONFIG },
      storage: createMemoryStorage(),
      endpointUrl: 'https://example.supabase.co/functions/v1/bandit',
      isOnline: () => false,
    });
    await offlineClient.start();
    expect(offlineClient.getEffectiveTraits()).toEqual(DEFAULT_TRAIT_CONFIG);
    offlineClient.dispose();

    // 2. Timeout fallback (1500ms)
    vi.useFakeTimers();
    const hangingFetch = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        }),
    );
    const timeoutClient = createBanditClient({
      sessionId: 'sess_timeout_01',
      traitsManager: { getTraits: () => DEFAULT_TRAIT_CONFIG },
      experiments: ['interstitial_cadence'],
      storage: createMemoryStorage(),
      endpointUrl: 'https://example.supabase.co/functions/v1/bandit',
      fetchImpl: hangingFetch as unknown as typeof fetch,
      timeoutMs: BANDIT_ASSIGN_TIMEOUT_MS,
      isOnline: () => true,
    });
    const startPromise = timeoutClient.start();
    await vi.advanceTimersByTimeAsync(BANDIT_ASSIGN_TIMEOUT_MS + 10);
    await startPromise;
    expect(timeoutClient.getEffectiveTraits()).toEqual(DEFAULT_TRAIT_CONFIG);
    timeoutClient.dispose();
    vi.useRealTimers();

    // 3. Successful assignment overrides only its own keys & reports outcome once
    const bus = createAppEventBus();
    const storage = createMemoryStorage();
    const sentBodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      sentBodies.push(parsed);
      if (parsed.action === 'assign_arm') {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              assignment_id: '11111111-1111-4111-8111-111111111111',
              experiment_id: 'interstitial_cadence',
              arm_id: 'every_3',
              config: { interstitialEveryNMatches: 3, ignoredUnknownKey: 999 },
              reused: false,
            },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          data: { applied: true, duplicate: false },
        }),
        { status: 200 },
      );
    });

    const client = createBanditClient({
      sessionId: 'sess_live_001',
      traitsManager: { getTraits: () => DEFAULT_TRAIT_CONFIG },
      experiments: ['interstitial_cadence'],
      eventBus: bus,
      storage,
      endpointUrl: 'https://example.supabase.co/functions/v1/bandit',
      fetchImpl: fetchMock as unknown as typeof fetch,
      isOnline: () => true,
    });

    await client.start();
    const effective = client.getEffectiveTraits();
    expect(effective.interstitialEveryNMatches).toBe(3);
    // All other remoteTraits remain untouched
    expect(effective.enablePveDda).toBe(DEFAULT_TRAIT_CONFIG.enablePveDda);
    expect(effective.churnRescueLossStreak).toBe(DEFAULT_TRAIT_CONFIG.churnRescueLossStreak);
    expect(effective.tournamentSecondChanceEnabled).toBe(
      DEFAULT_TRAIT_CONFIG.tournamentSecondChanceEnabled,
    );
    expect((effective as unknown as Record<string, unknown>).ignoredUnknownKey).toBeUndefined();

    // Complete ad + finish match + start next match -> triggers single-shot outcome report
    bus.emit('ad:completed', {
      placement: 'match_over_quick_pve',
      format: 'interstitial',
      provider: 'mock',
    });
    bus.emit('match:end', {
      mode: 'pve',
      botTier: 'normal',
      matchId: 'm_1',
      result: 'win',
      playerScore: 15,
      opponentScore: 10,
      scoreMargin: 5,
      durationSec: 120,
      currentStreak: 1,
    });
    bus.emit('match:start', {
      mode: 'pve',
      botTier: 'normal',
      matchId: 'm_2',
      playerCount: 2,
      targetScore: 15,
      withFlor: false,
    });
    // Starting another match must NOT send a duplicate report
    bus.emit('match:start', {
      mode: 'pve',
      botTier: 'normal',
      matchId: 'm_3',
      playerCount: 2,
      targetScore: 15,
      withFlor: false,
    });

    await Promise.resolve();
    await Promise.resolve();

    const reports = sentBodies.filter((b) => b.action === 'report_outcome');
    expect(reports).toHaveLength(1);
    expect(reports[0]).toEqual({
      action: 'report_outcome',
      assignment_id: '11111111-1111-4111-8111-111111111111',
      ad_completed: true,
      stayed_or_returned_15m: true,
    });

    client.dispose();
  });

  it('reports previous session unreported assignments on return within 15m window', async () => {
    const storage = createMemoryStorage();
    const nowMs = 1_700_000_000_000;
    storage.setItem(
      BANDIT_STORAGE_KEY,
      JSON.stringify({
        interstitial_cadence: {
          assignmentId: '22222222-2222-4222-8222-222222222222',
          experimentId: 'interstitial_cadence',
          sessionId: 'prev_session_99',
          armId: 'every_2',
          config: { interstitialEveryNMatches: 2 },
          assignedAtMs: nowMs - (BANDIT_EVALUATION_WINDOW_MS - 60_000),
          adCompleted: false,
          finishedAnyMatch: true,
          reported: false,
        },
      }),
    );

    const sent: Array<Record<string, unknown>> = [];
    const client = createBanditClient({
      sessionId: 'next_session_99',
      traitsManager: { getTraits: () => DEFAULT_TRAIT_CONFIG },
      experiments: [],
      storage,
      endpointUrl: 'https://example.supabase.co/functions/v1/bandit',
      now: () => nowMs,
      isOnline: () => true,
      fetchImpl: vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        sent.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return new Response(JSON.stringify({ ok: true, data: { applied: true } }), { status: 200 });
      }) as unknown as typeof fetch,
    });

    await client.start();
    expect(sent).toEqual([
      {
        action: 'report_outcome',
        assignment_id: '22222222-2222-4222-8222-222222222222',
        ad_completed: false,
        stayed_or_returned_15m: true,
      },
    ]);
    client.dispose();
  });

  it('defines strict composite PK, session uniqueness, RLS, and idempotent reward guard in migration SQL', () => {
    expect(banditMigrationSql).toContain('create table if not exists public.bandit_experiments');
    expect(banditMigrationSql).toContain('primary key (id, arm_id)');
    expect(banditMigrationSql).toContain('create table if not exists public.bandit_assignments');
    expect(banditMigrationSql).toContain('unique (experiment_id, session_id)');
    expect(banditMigrationSql).toContain('alter table public.bandit_experiments enable row level security');
    expect(banditMigrationSql).toContain('alter table public.bandit_assignments enable row level security');
    expect(banditMigrationSql).toContain('and a.reward_logged = false');
    expect(banditMigrationSql).toContain('revoke all on function public.truco_bandit_report_outcome');
  });
});
