import type {
  AdAudioController,
  AdProvider,
  InterstitialAdResult,
  RewardedAdResult,
} from './types.js';

export type MockInterstitialOutcome = 'shown' | 'dismissed' | 'network_error' | 'no_fill';
export type MockRewardedOutcome = 'rewarded' | 'dismissed' | 'network_error' | 'not_ready';

export interface MockAdProviderOptions {
  readonly latencyMs?: number;
  readonly rewardedReady?: boolean;
  readonly interstitialOutcome?: MockInterstitialOutcome;
  readonly rewardedOutcome?: MockRewardedOutcome;
  readonly ecpmEstimate?: number;
  readonly audio?: AdAudioController | null;
}

export interface MockAdCallRecord {
  readonly method: 'init' | 'showInterstitial' | 'showRewarded';
  readonly placement?: string;
}

export interface MockAdProvider extends AdProvider {
  configure(patch: Partial<MockAdProviderOptions>): void;
  getHistory(): readonly MockAdCallRecord[];
  clearHistory(): void;
}

function waitMs(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, ms);
  });
}

export function createMockAdProvider(options: MockAdProviderOptions = {}): MockAdProvider {
  let latencyMs = Math.max(0, options.latencyMs ?? 0);
  let rewardedReady = options.rewardedReady ?? true;
  let interstitialOutcome: MockInterstitialOutcome = options.interstitialOutcome ?? 'shown';
  let rewardedOutcome: MockRewardedOutcome = options.rewardedOutcome ?? 'rewarded';
  let ecpmEstimate = options.ecpmEstimate ?? 12.5;
  const audio = options.audio ?? null;

  const history: MockAdCallRecord[] = [];

  async function runWithAudioPause<T>(fn: () => Promise<T>): Promise<T> {
    const wasEnabled = audio?.isEnabled() ?? false;
    if (wasEnabled) {
      audio?.setEnabled(false);
    }
    try {
      return await fn();
    } finally {
      if (wasEnabled) {
        audio?.setEnabled(true);
      }
    }
  }

  return {
    name: 'mock',

    async init(): Promise<void> {
      history.push({ method: 'init' });
      await waitMs(latencyMs);
    },

    isRewardedReady(): boolean {
      return rewardedReady;
    },

    async showInterstitial(placement: string): Promise<InterstitialAdResult> {
      history.push({ method: 'showInterstitial', placement });
      return runWithAudioPause(async () => {
        await waitMs(latencyMs);
        switch (interstitialOutcome) {
          case 'shown':
            return { shown: true };
          case 'dismissed':
            return { shown: false, reason: 'dismissed' };
          case 'no_fill':
            return { shown: false, reason: 'no_fill' };
          case 'network_error':
            return { shown: false, reason: 'network_error' };
        }
      });
    },

    async showRewarded(placement: string): Promise<RewardedAdResult> {
      history.push({ method: 'showRewarded', placement });
      if (!rewardedReady || rewardedOutcome === 'not_ready') {
        return { rewarded: false, reason: 'not_ready' };
      }
      return runWithAudioPause(async () => {
        await waitMs(latencyMs);
        switch (rewardedOutcome) {
          case 'rewarded':
            return { rewarded: true, ecpmEstimate };
          case 'dismissed':
            return { rewarded: false, reason: 'dismissed' };
          case 'network_error':
            return { rewarded: false, reason: 'network_error' };
          case 'not_ready':
            return { rewarded: false, reason: 'not_ready' };
        }
      });
    },

    configure(patch: Partial<MockAdProviderOptions>): void {
      if (patch.latencyMs !== undefined) {
        latencyMs = Math.max(0, patch.latencyMs);
      }
      if (patch.rewardedReady !== undefined) {
        rewardedReady = patch.rewardedReady;
      }
      if (patch.interstitialOutcome !== undefined) {
        interstitialOutcome = patch.interstitialOutcome;
      }
      if (patch.rewardedOutcome !== undefined) {
        rewardedOutcome = patch.rewardedOutcome;
      }
      if (patch.ecpmEstimate !== undefined) {
        ecpmEstimate = patch.ecpmEstimate;
      }
    },

    getHistory(): readonly MockAdCallRecord[] {
      return history.slice();
    },

    clearHistory(): void {
      history.length = 0;
    },
  };
}
