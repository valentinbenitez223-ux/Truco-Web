import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertClientOnlyRewardScope,
  COSMETIC_UNLOCK_DURATION_MS,
  createAdOrchestrator,
  createCapacitorAdProvider,
  createCosmeticPreviewStore,
  createH5WebAdProvider,
  createMockAdProvider,
  DEFAULT_INTERSTITIAL_COOLDOWN_MS,
  isCapacitorNativePlatform,
  type AdAudioController,
  type AdUiStateSnapshot,
  type H5AdBreakConfig,
} from '../../src/ads/index.js';
import {
  applyFirstRoundSecondChance,
  createInitialLeagueState,
  createTournament,
  getCurrentHumanTournamentMatch,
  recordPlayerTournamentMatch,
} from '../../src/competition/index.js';
import { DEFAULT_TRAIT_CONFIG, type KeyValueStorageLike } from '../../src/config/remoteTraits.js';
import { createAppEventBus } from '../../src/events/app-events.js';
import { createTelemetryTracker } from '../../src/telemetry/tracker.js';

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

function createFakeAudio(initialEnabled = true): AdAudioController & {
  changes: boolean[];
} {
  let enabled = initialEnabled;
  const changes: boolean[] = [];
  return {
    changes,
    isEnabled: () => enabled,
    setEnabled: (next: boolean) => {
      enabled = next;
      changes.push(next);
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('ads layer — providers, AdOrchestrator UX guards, rewards & telemetry', () => {
  it('strictly blocks interstitial and rewarded ads during an active hand or disallowed moment', async () => {
    const provider = createMockAdProvider();
    let uiState: AdUiStateSnapshot = { isHandActive: true, moment: 'active_hand' };

    const orchestrator = createAdOrchestrator({
      provider,
      getUiState: () => uiState,
      getTraits: () => ({ ...DEFAULT_TRAIT_CONFIG, interstitialEveryNMatches: 1 }),
      getChurnRescue: () => ({ suppressInterstitials: false, grantFreeSecondChance: false }),
      isOnline: () => true,
    });

    orchestrator.recordCompletedMatch();
    expect(orchestrator.canOfferRewarded()).toBe(false);
    expect(await orchestrator.tryShowInterstitial('mid_hand')).toEqual({
      shown: false,
      reason: 'active_hand_blocked',
    });
    expect(await orchestrator.requestRewarded('mid_hand', 'local_cosmetic_preview_1h')).toEqual({
      rewarded: false,
      reason: 'active_hand_blocked',
    });

    uiState = { isHandActive: false, moment: 'other' };
    expect(await orchestrator.tryShowInterstitial('settings')).toEqual({
      shown: false,
      reason: 'invalid_moment',
    });
    expect(provider.getHistory()).toHaveLength(0);

    // Allowed pause moments work
    uiState = { isHandActive: false, moment: 'match_over' };
    expect(await orchestrator.tryShowInterstitial('match_over_quick_pve')).toEqual({ shown: true });
    expect(provider.getHistory()).toHaveLength(1);
  });

  it('enforces interstitialEveryNMatches and 180s minimum cooldown', async () => {
    const provider = createMockAdProvider();
    let nowMs = 1_700_000_000_000;

    const orchestrator = createAdOrchestrator({
      provider,
      getUiState: () => ({ isHandActive: false, moment: 'match_over' }),
      getTraits: () => ({ ...DEFAULT_TRAIT_CONFIG, interstitialEveryNMatches: 2 }),
      getChurnRescue: () => ({ suppressInterstitials: false, grantFreeSecondChance: false }),
      isOnline: () => true,
      now: () => nowMs,
      cooldownMs: DEFAULT_INTERSTITIAL_COOLDOWN_MS,
    });

    // Match 1 -> pending counter
    orchestrator.recordCompletedMatch();
    expect(await orchestrator.tryShowInterstitial('match_over')).toEqual({
      shown: false,
      reason: 'match_counter_pending',
    });

    // Match 2 -> shown!
    orchestrator.recordCompletedMatch();
    expect(await orchestrator.tryShowInterstitial('match_over')).toEqual({ shown: true });

    // Matches 3 & 4 within 120s -> blocked by 180s cooldown
    nowMs += 120_000;
    orchestrator.recordCompletedMatch();
    orchestrator.recordCompletedMatch();
    expect(await orchestrator.tryShowInterstitial('match_over')).toEqual({
      shown: false,
      reason: 'cooldown_active',
    });

    // Advance past 180s cooldown -> allowed again
    nowMs += 61_000;
    expect(await orchestrator.tryShowInterstitial('match_over')).toEqual({ shown: true });
  });

  it('suppresses interstitials when churn rescue is active', async () => {
    const provider = createMockAdProvider();
    const orchestrator = createAdOrchestrator({
      provider,
      getUiState: () => ({ isHandActive: false, moment: 'match_over' }),
      getTraits: () => ({ ...DEFAULT_TRAIT_CONFIG, interstitialEveryNMatches: 1 }),
      getChurnRescue: () => ({ suppressInterstitials: true, grantFreeSecondChance: true }),
      isOnline: () => true,
    });

    orchestrator.recordCompletedMatch();
    expect(await orchestrator.tryShowInterstitial('match_over')).toEqual({
      shown: false,
      reason: 'churn_rescue_suppressed',
    });
    expect(provider.getHistory()).toHaveLength(0);
  });

  it('degrades silently when offline or ad SDK throws', async () => {
    const provider = createMockAdProvider();
    const orchestrator = createAdOrchestrator({
      provider,
      getUiState: () => ({ isHandActive: false, moment: 'lobby' }),
      getTraits: () => ({ ...DEFAULT_TRAIT_CONFIG, interstitialEveryNMatches: 1 }),
      getChurnRescue: () => ({ suppressInterstitials: false, grantFreeSecondChance: false }),
      isOnline: () => false,
    });

    orchestrator.recordCompletedMatch();
    expect(orchestrator.canOfferRewarded()).toBe(false);
    expect(await orchestrator.tryShowInterstitial('lobby')).toEqual({
      shown: false,
      reason: 'offline',
    });
    expect(await orchestrator.requestRewarded('lobby', 'local_cosmetic_preview_1h')).toEqual({
      rewarded: false,
      reason: 'offline',
    });
    expect(provider.getHistory()).toHaveLength(0);
  });

  it('H5WebAdProvider pauses audio in beforeAd, resumes in afterAd, and preserves muted state', async () => {
    const audioOn = createFakeAudio(true);
    let lastConfig: H5AdBreakConfig | null = null;
    const windowRef = {
      adConfig: vi.fn(),
      adBreak: vi.fn((cfg: H5AdBreakConfig) => {
        lastConfig = cfg;
        cfg.beforeAd?.();
        cfg.beforeReward?.(() => {
          cfg.adViewed?.();
        });
        cfg.afterAd?.();
        cfg.adBreakDone?.({ breakStatus: 'viewed' });
      }),
    };

    const provider = createH5WebAdProvider({ windowRef, audio: audioOn, isOnline: () => true });
    await provider.init();
    expect(windowRef.adConfig).toHaveBeenCalledTimes(1);
    expect(provider.isRewardedReady()).toBe(true);

    const res = await provider.showRewarded('test_reward');
    expect(res).toEqual({ rewarded: true });
    expect(audioOn.changes).toEqual([false, true]);
    expect(audioOn.isEnabled()).toBe(true);
    expect(lastConfig).not.toBeNull();

    // If user had audio muted, ad must NOT unmute it
    const audioMuted = createFakeAudio(false);
    const mutedProvider = createH5WebAdProvider({
      windowRef,
      audio: audioMuted,
      isOnline: () => true,
    });
    await mutedProvider.showInterstitial('test_next');
    expect(audioMuted.changes).toEqual([]);
    expect(audioMuted.isEnabled()).toBe(false);

    // Missing adBreak degrades cleanly (ad-blocker)
    const blockedProvider = createH5WebAdProvider({ windowRef: {}, isOnline: () => true });
    expect(blockedProvider.isRewardedReady()).toBe(false);
    expect(await blockedProvider.showInterstitial('test')).toEqual({
      shown: false,
      reason: 'ad_sdk_unavailable',
    });

    // Timeout guard when adBreak never calls adBreakDone
    vi.useFakeTimers();
    const hangingProvider = createH5WebAdProvider({
      windowRef: { adBreak: vi.fn() },
      isOnline: () => true,
      timeoutMs: 600,
    });
    const pending = hangingProvider.showInterstitial('hang');
    await vi.advanceTimersByTimeAsync(650);
    expect(await pending).toEqual({ shown: false, reason: 'timeout' });
  });

  it('CapacitorAdProvider detects native platform and safely delegates or stubs', async () => {
    expect(isCapacitorNativePlatform({})).toBe(false);
    expect(
      isCapacitorNativePlatform({ Capacitor: { isNativePlatform: () => true } }),
    ).toBe(true);

    const stubWeb = createCapacitorAdProvider({ windowRef: {} });
    await stubWeb.init();
    expect(stubWeb.isRewardedReady()).toBe(false);
    expect(await stubWeb.showInterstitial('x')).toEqual({
      shown: false,
      reason: 'not_native_platform',
    });

    const nativeUnwired = createCapacitorAdProvider({
      windowRef: { Capacitor: { isNativePlatform: () => true } },
    });
    expect(await nativeUnwired.showRewarded('x')).toEqual({
      rewarded: false,
      reason: 'capacitor_bridge_not_configured',
    });

    const bridge = {
      initialize: vi.fn(async () => undefined),
      isRewardedReady: vi.fn(() => true),
      showInterstitial: vi.fn(async () => ({ shown: true })),
      showRewarded: vi.fn(async () => ({ rewarded: true, ecpmEstimate: 18.4 })),
    };
    const nativeWired = createCapacitorAdProvider({
      windowRef: { Capacitor: { isNativePlatform: () => true } },
      bridge,
    });
    await nativeWired.init();
    expect(bridge.initialize).toHaveBeenCalledTimes(1);
    expect(nativeWired.isRewardedReady()).toBe(true);
    expect(await nativeWired.showRewarded('second_chance')).toEqual({
      rewarded: true,
      ecpmEstimate: 18.4,
    });
  });

  it('handles PvE round-1 second chance, 1h cosmetic preview expiry, and blocks non-SSV online rewards', () => {
    // SSV hard guard: online currency/ranking/online tournaments forbidden on client
    expect(() => assertClientOnlyRewardScope('local_pve_second_chance')).not.toThrow();
    expect(() => assertClientOnlyRewardScope('local_cosmetic_preview_1h')).not.toThrow();
    expect(() => assertClientOnlyRewardScope('online_currency')).toThrow(/SSV/);
    expect(() => assertClientOnlyRewardScope('online_ranking')).toThrow(/SSV/);
    expect(() => assertClientOnlyRewardScope('online_tournament')).toThrow(/SSV/);

    // 1h cosmetic unlock expires automatically
    const storage = createMemoryStorage();
    let nowMs = 1_700_000_000_000;
    const cosmeticStore = createCosmeticPreviewStore({ storage, now: () => nowMs });
    expect(cosmeticStore.getActive()).toBeNull();
    const active = cosmeticStore.grantTemporaryUnlock('bordeaux_club', nowMs);
    expect(active.remainingMinutes).toBe(60);
    expect(cosmeticStore.getNextOfferTheme(nowMs).id).toBe('dorado_criollo');
    nowMs += COSMETIC_UNLOCK_DURATION_MS + 1;
    expect(cosmeticStore.getActive(nowMs)).toBeNull();

    // Tournament round-1 second chance works once and clears opponent from round 2
    const league = createInitialLeagueState(42, nowMs);
    const created = createTournament(league, {
      size: 8,
      targetScore: 15,
      withFlor: false,
      seed: 42,
      nowMs,
    });
    const r0Slot = getCurrentHumanTournamentMatch(created.tournament);
    expect(r0Slot).not.toBeNull();
    const eliminated = recordPlayerTournamentMatch(created.tournament, created.league, {
      matchId: 't_r0',
      playerScore: 8,
      opponentScore: 15,
      playerWon: false,
      handsPlayed: 6,
      nowMs,
    }).tournament;

    expect(eliminated.status).toBe('eliminated_pending');
    expect(eliminated.humanEliminatedRound).toBe(0);

    const revived = applyFirstRoundSecondChance(eliminated, nowMs + 1000);
    expect(revived).not.toBeNull();
    expect(revived?.status).toBe('in_progress');
    expect(revived?.currentRoundIndex).toBe(0);
    expect(revived?.secondChanceUsed).toBe(true);
    expect(getCurrentHumanTournamentMatch(revived!)).not.toBeNull();

    // Second reuse rejected
    expect(applyFirstRoundSecondChance(revived!, nowMs + 2000)).toBeNull();
  });

  it('emits ad_offer_shown, ad_started, ad_completed, ad_dismissed, and ad_failed telemetry events', async () => {
    const bus = createAppEventBus();
    const tracker = createTelemetryTracker({
      storage: createMemoryStorage(),
      eventBus: bus,
      transport: null,
      isOnline: () => false,
    });
    tracker.start();

    const provider = createMockAdProvider({
      rewardedOutcome: 'rewarded',
      interstitialOutcome: 'dismissed',
      ecpmEstimate: 9.75,
    });
    const orchestrator = createAdOrchestrator({
      provider,
      getUiState: () => ({ isHandActive: false, moment: 'lobby' }),
      getTraits: () => ({ ...DEFAULT_TRAIT_CONFIG, interstitialEveryNMatches: 1 }),
      getChurnRescue: () => ({ suppressInterstitials: false, grantFreeSecondChance: false }),
      eventBus: bus,
      isOnline: () => true,
    });

    orchestrator.notifyOfferShown('lobby_cosmetic_preview_1h', 'rewarded');
    await orchestrator.requestRewarded('lobby_cosmetic_preview_1h', 'local_cosmetic_preview_1h');

    orchestrator.recordCompletedMatch();
    await orchestrator.tryShowInterstitial('match_over_quick_pve');

    provider.configure({ rewardedOutcome: 'network_error' });
    await orchestrator.requestRewarded('tournament_r1_second_chance', 'local_pve_second_chance');

    const names = tracker.getQueue().map((e) => e.event_name);
    expect(names).toEqual([
      'session_start',
      'ad_offer_shown',
      'ad_started',
      'ad_completed',
      'ad_started',
      'ad_dismissed',
      'ad_started',
      'ad_failed',
    ]);

    const completed = tracker.getQueue().find((e) => e.event_name === 'ad_completed');
    expect(completed?.payload).toEqual({
      placement: 'lobby_cosmetic_preview_1h',
      format: 'rewarded',
      provider: 'mock',
      ecpm_estimate: 9.75,
    });

    tracker.dispose();
  });
});
