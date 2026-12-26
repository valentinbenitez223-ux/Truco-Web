import type { TraitConfig } from '../config/remoteTraits.js';
import type { AppAdFormat, AppEventBus } from '../events/app-events.js';
import type { ChurnRescueDecision } from '../retention/ddaEngine.js';
import {
  type AdProvider,
  type AdRewardScope,
  type AdUiStateSnapshot,
  assertClientOnlyRewardScope,
  type InterstitialAdResult,
  type RewardedAdResult,
} from './types.js';

export const DEFAULT_INTERSTITIAL_COOLDOWN_MS = 180_000;

export interface AdOrchestratorOptions {
  readonly provider: AdProvider;
  readonly getUiState: () => AdUiStateSnapshot;
  readonly getTraits: () => TraitConfig;
  readonly getChurnRescue: () => ChurnRescueDecision;
  readonly eventBus?: AppEventBus | null;
  readonly isOnline?: () => boolean;
  readonly now?: () => number;
  readonly cooldownMs?: number;
}

export interface AdEligibilityResult {
  readonly allowed: boolean;
  readonly reason?: string;
}

export interface AdOrchestrator {
  init(): Promise<void>;
  recordCompletedMatch(): void;
  getCompletedMatchCount(): number;
  canShowInterstitial(): AdEligibilityResult;
  tryShowInterstitial(placement: string): Promise<InterstitialAdResult>;
  canOfferRewarded(): boolean;
  notifyOfferShown(placement: string, format?: AppAdFormat): void;
  requestRewarded(placement: string, scope: AdRewardScope): Promise<RewardedAdResult>;
}

function defaultIsOnline(): boolean {
  if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
    return navigator.onLine;
  }
  return true;
}

function isAllowedPauseMoment(snapshot: AdUiStateSnapshot): boolean {
  if (snapshot.isHandActive) {
    return false;
  }
  return (
    snapshot.moment === 'match_over' ||
    snapshot.moment === 'tournament_elimination' ||
    snapshot.moment === 'lobby'
  );
}

export function createAdOrchestrator(options: AdOrchestratorOptions): AdOrchestrator {
  const { provider, getUiState, getTraits, getChurnRescue, eventBus = null } = options;
  const isOnline = options.isOnline ?? defaultIsOnline;
  const now = options.now ?? (() => Date.now());
  const cooldownMs = Math.max(0, options.cooldownMs ?? DEFAULT_INTERSTITIAL_COOLDOWN_MS);

  let completedMatchesSinceAd = 0;
  let lastInterstitialShownAt: number | null = null;
  let adInFlight = false;

  async function init(): Promise<void> {
    try {
      await provider.init();
    } catch {
      // Degrade silently when ad SDK fails or is blocked
    }
  }

  function recordCompletedMatch(): void {
    completedMatchesSinceAd += 1;
  }

  function canShowInterstitial(): AdEligibilityResult {
    if (adInFlight) {
      return { allowed: false, reason: 'ad_in_flight' };
    }

    const uiState = getUiState();
    if (uiState.isHandActive || uiState.moment === 'active_hand') {
      return { allowed: false, reason: 'active_hand_blocked' };
    }
    if (!isAllowedPauseMoment(uiState)) {
      return { allowed: false, reason: 'invalid_moment' };
    }
    if (!isOnline()) {
      return { allowed: false, reason: 'offline' };
    }

    const traits = getTraits();
    if (!Number.isFinite(traits.interstitialEveryNMatches) || traits.interstitialEveryNMatches <= 0) {
      return { allowed: false, reason: 'frequency_disabled' };
    }
    if (completedMatchesSinceAd < traits.interstitialEveryNMatches) {
      return { allowed: false, reason: 'match_counter_pending' };
    }

    if (getChurnRescue().suppressInterstitials) {
      return { allowed: false, reason: 'churn_rescue_suppressed' };
    }

    if (lastInterstitialShownAt !== null) {
      const elapsed = now() - lastInterstitialShownAt;
      if (elapsed >= 0 && elapsed < cooldownMs) {
        return { allowed: false, reason: 'cooldown_active' };
      }
    }

    return { allowed: true };
  }

  async function tryShowInterstitial(placement: string): Promise<InterstitialAdResult> {
    const eligibility = canShowInterstitial();
    if (!eligibility.allowed) {
      return { shown: false, reason: eligibility.reason };
    }

    adInFlight = true;
    eventBus?.emit('ad:started', {
      placement,
      format: 'interstitial',
      provider: provider.name,
    });

    try {
      const result = await provider.showInterstitial(placement);
      if (result.shown) {
        completedMatchesSinceAd = 0;
        lastInterstitialShownAt = now();
        eventBus?.emit('ad:completed', {
          placement,
          format: 'interstitial',
          provider: provider.name,
        });
        return result;
      }

      if (result.reason === 'dismissed') {
        eventBus?.emit('ad:dismissed', {
          placement,
          format: 'interstitial',
          provider: provider.name,
        });
      } else {
        eventBus?.emit('ad:failed', {
          placement,
          format: 'interstitial',
          provider: provider.name,
          reason: result.reason ?? 'unknown',
        });
      }
      return result;
    } catch {
      eventBus?.emit('ad:failed', {
        placement,
        format: 'interstitial',
        provider: provider.name,
        reason: 'provider_exception',
      });
      return { shown: false, reason: 'provider_exception' };
    } finally {
      adInFlight = false;
    }
  }

  function canOfferRewarded(): boolean {
    if (adInFlight || !isOnline()) {
      return false;
    }
    const uiState = getUiState();
    if (!isAllowedPauseMoment(uiState)) {
      return false;
    }
    try {
      return provider.isRewardedReady();
    } catch {
      return false;
    }
  }

  function notifyOfferShown(placement: string, format: AppAdFormat = 'rewarded'): void {
    eventBus?.emit('ad:offer_shown', { placement, format });
  }

  async function requestRewarded(
    placement: string,
    scope: AdRewardScope,
  ): Promise<RewardedAdResult> {
    // Hard security boundary: never credit online currency/ranking/online tournaments client-side.
    assertClientOnlyRewardScope(scope);

    if (adInFlight) {
      return { rewarded: false, reason: 'ad_in_flight' };
    }

    const uiState = getUiState();
    if (uiState.isHandActive || uiState.moment === 'active_hand') {
      return { rewarded: false, reason: 'active_hand_blocked' };
    }
    if (!isAllowedPauseMoment(uiState)) {
      return { rewarded: false, reason: 'invalid_moment' };
    }
    if (!isOnline()) {
      return { rewarded: false, reason: 'offline' };
    }

    let ready = false;
    try {
      ready = provider.isRewardedReady();
    } catch {
      ready = false;
    }
    if (!ready) {
      eventBus?.emit('ad:failed', {
        placement,
        format: 'rewarded',
        provider: provider.name,
        reason: 'not_ready',
      });
      return { rewarded: false, reason: 'not_ready' };
    }

    adInFlight = true;
    eventBus?.emit('ad:started', {
      placement,
      format: 'rewarded',
      provider: provider.name,
    });

    try {
      const result = await provider.showRewarded(placement);
      if (result.rewarded) {
        eventBus?.emit('ad:completed', {
          placement,
          format: 'rewarded',
          provider: provider.name,
          ...(result.ecpmEstimate !== undefined ? { ecpmEstimate: result.ecpmEstimate } : {}),
        });
        return result;
      }

      if (result.reason === 'dismissed') {
        eventBus?.emit('ad:dismissed', {
          placement,
          format: 'rewarded',
          provider: provider.name,
        });
      } else {
        eventBus?.emit('ad:failed', {
          placement,
          format: 'rewarded',
          provider: provider.name,
          reason: result.reason ?? 'unknown',
        });
      }
      return result;
    } catch {
      eventBus?.emit('ad:failed', {
        placement,
        format: 'rewarded',
        provider: provider.name,
        reason: 'provider_exception',
      });
      return { rewarded: false, reason: 'provider_exception' };
    } finally {
      adInFlight = false;
    }
  }

  return {
    init,
    recordCompletedMatch,
    getCompletedMatchCount: () => completedMatchesSinceAd,
    canShowInterstitial,
    tryShowInterstitial,
    canOfferRewarded,
    notifyOfferShown,
    requestRewarded,
  };
}
