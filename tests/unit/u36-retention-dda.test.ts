import { afterEach, describe, expect, it, vi } from 'vitest';
import playerStateSource from '../../src/retention/playerState.ts?raw';
import ddaEngineSource from '../../src/retention/ddaEngine.ts?raw';
import { DEFAULT_TRAIT_CONFIG, type KeyValueStorageLike, type TraitConfig } from '../../src/config/remoteTraits.js';
import { createAppEventBus } from '../../src/events/app-events.js';
import {
  createRetentionCoordinator,
  difficultyToTier,
  evaluateChurnRescue,
  resolveEffectiveBotTier,
  resolveEffectiveBotTierDetailed,
  softenPersonalityForOnboarding,
  tierToDifficulty,
} from '../../src/retention/ddaEngine.js';
import {
  createInitialPlayerState,
  createPlayerStateStore,
  formatDateYmd,
  PLAYER_STATE_MAX_RECENT_RESULTS,
  PLAYER_STATE_STORAGE_KEY,
  type PlayerState,
  recordPveMatchOutcome,
  sanitizePlayerState,
} from '../../src/retention/playerState.js';
import { createTelemetryTracker } from '../../src/telemetry/tracker.js';

const MS_PER_DAY = 86_400_000;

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

function createThrowingStorage(): KeyValueStorageLike {
  return {
    getItem(): string | null {
      throw new Error('SecurityError');
    },
    setItem(): void {
      throw new Error('QuotaExceededError');
    },
    removeItem(): void {
      throw new Error('SecurityError');
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('retention & DDA engine — PvE-only adaptive difficulty & churn rescue', () => {
  it('never alters selectedTier in PvP, ranked, tournament, or when enablePveDda is false', () => {
    const strugglingState: PlayerState = {
      totalPveMatches: 1,
      recentResults: ['L', 'L'],
      currentLossStreak: 5,
      lastActiveAt: 1_700_000_000_000,
      lastFreeRescueDate: '',
      lastLossMargin: 15,
    };

    expect(
      resolveEffectiveBotTier(5, strugglingState, DEFAULT_TRAIT_CONFIG, { mode: 'pvp' }),
    ).toBe(5);
    expect(
      resolveEffectiveBotTier(5, strugglingState, DEFAULT_TRAIT_CONFIG, { mode: 'ranked' }),
    ).toBe(5);
    expect(
      resolveEffectiveBotTier(5, strugglingState, DEFAULT_TRAIT_CONFIG, { mode: 'tournament' }),
    ).toBe(5);

    const disabledTraits: TraitConfig = { ...DEFAULT_TRAIT_CONFIG, enablePveDda: false };
    const detailed = resolveEffectiveBotTierDetailed(5, strugglingState, disabledTraits, {
      mode: 'quick',
    });
    expect(detailed).toEqual({
      baseTier: 5,
      effectiveTier: 5,
      adjusted: false,
      reason: 'dda_disabled',
      capAggressiveness: false,
    });
  });

  it('applies onboarding protection only during first 3 PvE matches on heavy loss or 2-loss streak', () => {
    const heavyLossFirstMatch: PlayerState = {
      totalPveMatches: 1,
      recentResults: ['L'],
      currentLossStreak: 1,
      lastActiveAt: 1_700_000_000_000,
      lastFreeRescueDate: '',
      lastLossMargin: 10,
    };
    const heavyRes = resolveEffectiveBotTierDetailed(
      5,
      heavyLossFirstMatch,
      DEFAULT_TRAIT_CONFIG,
      { mode: 'quick' },
    );
    expect(heavyRes.effectiveTier).toBe(2);
    expect(heavyRes.reason).toBe('onboarding_protection');
    expect(heavyRes.capAggressiveness).toBe(true);
    expect(softenPersonalityForOnboarding('agresivo', heavyRes.capAggressiveness)).toBe(
      'equilibrado',
    );
    expect(softenPersonalityForOnboarding('bluffer', heavyRes.capAggressiveness)).toBe(
      'equilibrado',
    );
    expect(softenPersonalityForOnboarding('conservador', heavyRes.capAggressiveness)).toBe(
      'conservador',
    );

    const twoLossesEarly: PlayerState = {
      totalPveMatches: 2,
      recentResults: ['L', 'L'],
      currentLossStreak: 2,
      lastActiveAt: 1_700_000_000_000,
      lastFreeRescueDate: '',
      lastLossMargin: 3,
    };
    expect(
      resolveEffectiveBotTierDetailed(4, twoLossesEarly, DEFAULT_TRAIT_CONFIG, { mode: 'quick' })
        .reason,
    ).toBe('onboarding_protection');

    const narrowSingleLoss: PlayerState = {
      totalPveMatches: 1,
      recentResults: ['L'],
      currentLossStreak: 1,
      lastActiveAt: 1_700_000_000_000,
      lastFreeRescueDate: '',
      lastLossMargin: 8,
    };
    expect(
      resolveEffectiveBotTierDetailed(4, narrowSingleLoss, DEFAULT_TRAIT_CONFIG, { mode: 'quick' }),
    ).toEqual({
      baseTier: 4,
      effectiveTier: 4,
      adjusted: false,
      reason: 'none',
      capAggressiveness: false,
    });

    // After 3 PvE matches onboarding ends; 2 losses (< churnRescueLossStreak 3) keeps selected tier
    const postOnboarding: PlayerState = {
      ...twoLossesEarly,
      totalPveMatches: 3,
      lastLossMargin: 15,
    };
    expect(
      resolveEffectiveBotTierDetailed(4, postOnboarding, DEFAULT_TRAIT_CONFIG, { mode: 'quick' }),
    ).toEqual({
      baseTier: 4,
      effectiveTier: 4,
      adjusted: false,
      reason: 'none',
      capAggressiveness: false,
    });
  });

  it('drops 1 tier on loss streak rescue (floor at tier 1) and restores base tier after a win', () => {
    const streakState: PlayerState = {
      totalPveMatches: 10,
      recentResults: ['W', 'L', 'L', 'L'],
      currentLossStreak: 3,
      lastActiveAt: 1_700_000_000_000,
      lastFreeRescueDate: '',
      lastLossMargin: 4,
    };

    const res = resolveEffectiveBotTierDetailed(4, streakState, DEFAULT_TRAIT_CONFIG, {
      mode: 'quick',
    });
    expect(res).toEqual({
      baseTier: 4,
      effectiveTier: 3,
      adjusted: true,
      reason: 'loss_streak_rescue',
      capAggressiveness: false,
    });

    // Floor at tier 1
    expect(
      resolveEffectiveBotTier(1, streakState, DEFAULT_TRAIT_CONFIG, { mode: 'quick' }),
    ).toBe(1);
    expect(tierToDifficulty(1)).toBe('muy_facil');
    expect(difficultyToTier('leyenda')).toBe(7);

    // Winning resets loss streak and restores selected tier
    const afterWin = recordPveMatchOutcome(streakState, { result: 'W', nowMs: 1_700_000_050_000 });
    expect(afterWin.currentLossStreak).toBe(0);
    expect(
      resolveEffectiveBotTier(4, afterWin, DEFAULT_TRAIT_CONFIG, { mode: 'quick' }),
    ).toBe(4);
  });

  it('evaluates churn rescue rules and enforces max 1 free second chance per day', () => {
    const nowMs = Date.UTC(2026, 11, 25, 12, 0, 0);
    const today = formatDateYmd(nowMs);

    const healthyState: PlayerState = {
      totalPveMatches: 5,
      recentResults: ['W', 'L', 'W'],
      currentLossStreak: 0,
      lastActiveAt: nowMs - MS_PER_DAY,
      lastFreeRescueDate: '',
    };
    expect(evaluateChurnRescue(healthyState, DEFAULT_TRAIT_CONFIG, nowMs)).toEqual({
      suppressInterstitials: false,
      grantFreeSecondChance: false,
    });

    const inactiveState: PlayerState = {
      ...healthyState,
      lastActiveAt: nowMs - 3 * MS_PER_DAY,
    };
    expect(evaluateChurnRescue(inactiveState, DEFAULT_TRAIT_CONFIG, nowMs)).toEqual({
      suppressInterstitials: true,
      grantFreeSecondChance: true,
    });

    // Already used free rescue today -> suppressInterstitials stays true, grantFreeSecondChance false
    const usedToday: PlayerState = {
      ...inactiveState,
      lastFreeRescueDate: today,
    };
    expect(evaluateChurnRescue(usedToday, DEFAULT_TRAIT_CONFIG, nowMs)).toEqual({
      suppressInterstitials: true,
      grantFreeSecondChance: false,
    });

    // Next day -> eligible again
    expect(evaluateChurnRescue(usedToday, DEFAULT_TRAIT_CONFIG, nowMs + MS_PER_DAY)).toEqual({
      suppressInterstitials: true,
      grantFreeSecondChance: true,
    });

    // Disabled by Remote Config trait
    expect(
      evaluateChurnRescue(inactiveState, {
        ...DEFAULT_TRAIT_CONFIG,
        tournamentSecondChanceEnabled: false,
      }, nowMs),
    ).toEqual({
      suppressInterstitials: true,
      grantFreeSecondChance: false,
    });
  });

  it('maintains circular 10-result buffer, persists safely, and syncs when session exists', async () => {
    const storage = createMemoryStorage();
    let nowMs = Date.UTC(2026, 11, 25, 10, 0, 0);
    const store = createPlayerStateStore({ storage, now: () => nowMs });

    for (let i = 0; i < 15; i += 1) {
      nowMs += 1000;
      store.recordPveMatch({
        result: i % 4 === 0 ? 'W' : 'L',
        lossMargin: 5,
      });
    }

    const s = store.getState();
    expect(s.totalPveMatches).toBe(15);
    expect(s.recentResults).toHaveLength(PLAYER_STATE_MAX_RECENT_RESULTS);
    expect(s.recentResults).toEqual(['L', 'L', 'L', 'W', 'L', 'L', 'L', 'W', 'L', 'L']);
    expect(s.currentLossStreak).toBe(2);
    expect(storage.store.has(PLAYER_STATE_STORAGE_KEY)).toBe(true);

    // Reload from persisted localStorage
    const reloaded = createPlayerStateStore({ storage, now: () => nowMs });
    expect(reloaded.getState()).toEqual(s);

    // Corrupted JSON and throwing storage degrade cleanly
    const corrupt = createMemoryStorage();
    corrupt.setItem(PLAYER_STATE_STORAGE_KEY, '{bad');
    expect(createPlayerStateStore({ storage: corrupt }).getState()).toEqual(
      createInitialPlayerState(),
    );
    const throwingStore = createPlayerStateStore({ storage: createThrowingStorage() });
    throwingStore.recordPveMatch({ result: 'L', lossMargin: 9 });
    expect(throwingStore.getState().totalPveMatches).toBe(1);
    expect(sanitizePlayerState({ totalPveMatches: -5, lastFreeRescueDate: 'invalid' })).toEqual(
      createInitialPlayerState(),
    );

    // Session sync merges remote newer state + latest free rescue date
    const pushSpy = vi.fn(async () => undefined);
    const remoteState: Partial<PlayerState> = {
      totalPveMatches: 20,
      recentResults: ['L', 'L', 'L'],
      currentLossStreak: 3,
      lastActiveAt: nowMs + 5000,
      lastFreeRescueDate: '2026-12-25',
    };
    const syncedStore = createPlayerStateStore({
      storage,
      now: () => nowMs,
      isOnline: () => true,
      getUserId: async () => 'user-123',
      syncAdapter: {
        pull: async () => remoteState,
        push: pushSpy,
      },
    });
    const merged = await syncedStore.syncWithSession();
    expect(merged.totalPveMatches).toBe(20);
    expect(merged.lastFreeRescueDate).toBe('2026-12-25');
    expect(pushSpy).toHaveBeenCalledWith('user-123', merged);
  });

  it('emits dda_adjustment and churn_rescue_triggered telemetry without counting PvP/tournament as PvE', () => {
    const storage = createMemoryStorage();
    const telemetryStorage = createMemoryStorage();
    let nowMs = Date.UTC(2026, 11, 25, 12, 0, 0);

    // Player inactive for 4 days
    storage.setItem(
      PLAYER_STATE_STORAGE_KEY,
      JSON.stringify({
        totalPveMatches: 10,
        recentResults: ['L', 'L'],
        currentLossStreak: 2,
        lastActiveAt: nowMs - 4 * MS_PER_DAY,
        lastFreeRescueDate: '',
        lastLossMargin: 4,
      }),
    );

    const bus = createAppEventBus();
    const playerStateStore = createPlayerStateStore({ storage, now: () => nowMs });
    const tracker = createTelemetryTracker({
      storage: telemetryStorage,
      eventBus: bus,
      transport: null,
      isOnline: () => false,
      now: () => nowMs,
    });
    const coordinator = createRetentionCoordinator({
      playerStateStore,
      traitsManager: { getTraits: () => DEFAULT_TRAIT_CONFIG },
      eventBus: bus,
      now: () => nowMs,
    });

    tracker.start();
    coordinator.start();

    // PvP and tournament losses must NOT change PvE loss streak or totalPveMatches
    bus.emit('match:end', {
      mode: 'pvp',
      botTier: null,
      matchId: null,
      result: 'loss',
      playerScore: 10,
      opponentScore: 30,
      scoreMargin: -20,
      durationSec: 120,
      currentStreak: 0,
    });
    bus.emit('match:end', {
      mode: 'tournament',
      botTier: 'experto',
      matchId: 't_1',
      result: 'loss',
      playerScore: 10,
      opponentScore: 30,
      scoreMargin: -20,
      durationSec: 120,
      currentStreak: 0,
    });
    expect(playerStateStore.getState().totalPveMatches).toBe(10);
    expect(playerStateStore.getState().currentLossStreak).toBe(2);

    // 3rd PvE loss hits churnRescueLossStreak (3) -> triggers rescue & DDA tier reduction
    bus.emit('match:end', {
      mode: 'pve',
      botTier: 'dificil',
      matchId: 'm_3',
      result: 'loss',
      playerScore: 18,
      opponentScore: 30,
      scoreMargin: -12,
      durationSec: 150,
      currentStreak: 0,
    });
    expect(playerStateStore.getState().totalPveMatches).toBe(11);
    expect(playerStateStore.getState().currentLossStreak).toBe(3);

    const resolved = coordinator.resolveQuickPveAi('dificil', 'equilibrado');
    expect(resolved.difficulty).toBe('normal');
    expect(resolved.resolution).toMatchObject({
      baseTier: 4,
      effectiveTier: 3,
      adjusted: true,
      reason: 'loss_streak_rescue',
    });

    const events = tracker.getQueue();
    const ddaEvents = events.filter((e) => e.event_name === 'dda_adjustment');
    expect(ddaEvents).toHaveLength(1);
    expect(ddaEvents[0]?.payload).toEqual({
      base_tier: 4,
      effective_tier: 3,
      reason: 'loss_streak_rescue',
    });

    const rescueEvents = events.filter((e) => e.event_name === 'churn_rescue_triggered');
    expect(rescueEvents.length).toBe(2);
    expect(rescueEvents[0]?.payload.reason).toBe('inactive_return');
    expect(rescueEvents[1]?.payload.reason).toBe('loss_streak');

    // Consuming free second chance enforces daily cap
    coordinator.consumeFreeSecondChance();
    expect(coordinator.getChurnRescueDecision()).toEqual({
      suppressInterstitials: true,
      grantFreeSecondChance: false,
    });

    coordinator.dispose();
    tracker.dispose();
  });

  it('never imports or touches engine deck, shuffle, or RNG modules', () => {
    const sources: ReadonlyArray<readonly [string, string]> = [
      ['src/retention/playerState.ts', playerStateSource],
      ['src/retention/ddaEngine.ts', ddaEngineSource],
    ];
    const forbidden = [
      /['"][^'"]*engine\/[^'"]*['"]/,
      /\bdeck\b/i,
      /\bshuffle\b/i,
      /\brng\b/i,
      /\bMulberry32\b/i,
      /\bcreateMatch\b/,
    ];

    for (const [label, source] of sources) {
      for (const pattern of forbidden) {
        expect(source, `${label} matched forbidden pattern ${pattern}`).not.toMatch(pattern);
      }
    }
  });
});
