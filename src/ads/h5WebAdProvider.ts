import type {
  AdAudioController,
  AdProvider,
  InterstitialAdResult,
  RewardedAdResult,
} from './types.js';

export interface H5AdBreakInfo {
  readonly breakType?: string;
  readonly breakName?: string;
  readonly breakFormat?: string;
  readonly breakStatus?:
    | 'notReady'
    | 'timeout'
    | 'invalid'
    | 'error'
    | 'noAdPreloaded'
    | 'frequencyCapped'
    | 'ignored'
    | 'other'
    | 'dismissed'
    | 'viewed'
    | string;
}

export interface H5AdBreakConfig {
  readonly type: 'start' | 'pause' | 'next' | 'browse' | 'reward';
  readonly name: string;
  readonly beforeAd?: () => void;
  readonly afterAd?: () => void;
  readonly beforeReward?: (showAdFn: () => void) => void;
  readonly adDismissed?: () => void;
  readonly adViewed?: () => void;
  readonly adBreakDone?: (placementInfo: H5AdBreakInfo) => void;
}

export interface H5AdConfigOptions {
  readonly preloadAdBreaks?: 'on' | 'auto';
  readonly sound?: 'on' | 'off';
  readonly onReady?: () => void;
}

export interface H5AdWindowLike {
  adBreak?: (config: H5AdBreakConfig) => void;
  adConfig?: (options: H5AdConfigOptions) => void;
}

export interface H5WebAdProviderOptions {
  readonly windowRef?: H5AdWindowLike | null;
  readonly audio?: AdAudioController | null;
  readonly isOnline?: () => boolean;
  readonly timeoutMs?: number;
}

const DEFAULT_AD_BREAK_TIMEOUT_MS = 8_000;

function resolveDefaultWindow(): H5AdWindowLike | null {
  try {
    if (typeof window !== 'undefined') {
      return window as unknown as H5AdWindowLike;
    }
  } catch {
    // Non-browser environment
  }
  return null;
}

function defaultIsOnline(): boolean {
  if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
    return navigator.onLine;
  }
  return true;
}

export function createH5WebAdProvider(options: H5WebAdProviderOptions = {}): AdProvider {
  const windowRef = options.windowRef !== undefined ? options.windowRef : resolveDefaultWindow();
  const audio = options.audio ?? null;
  const isOnline = options.isOnline ?? defaultIsOnline;
  const timeoutMs = Math.max(500, options.timeoutMs ?? DEFAULT_AD_BREAK_TIMEOUT_MS);

  let sdkUnavailable = false;

  function hasAdBreak(): boolean {
    return !sdkUnavailable && typeof windowRef?.adBreak === 'function';
  }

  function createAudioGuard(): {
    readonly pause: () => void;
    readonly resume: () => void;
  } {
    let paused = false;
    let wasEnabled = false;
    return {
      pause(): void {
        if (paused) {
          return;
        }
        paused = true;
        wasEnabled = audio?.isEnabled() ?? false;
        if (wasEnabled) {
          audio?.setEnabled(false);
        }
      },
      resume(): void {
        if (!paused) {
          return;
        }
        paused = false;
        if (wasEnabled) {
          audio?.setEnabled(true);
        }
        wasEnabled = false;
      },
    };
  }

  return {
    name: 'h5_web',

    async init(): Promise<void> {
      if (!isOnline() || !windowRef || typeof windowRef.adConfig !== 'function') {
        if (!windowRef || typeof windowRef.adBreak !== 'function') {
          sdkUnavailable = true;
        }
        return;
      }

      try {
        windowRef.adConfig({
          preloadAdBreaks: 'on',
          sound: audio?.isEnabled() ? 'on' : 'off',
        });
      } catch {
        sdkUnavailable = true;
      }
    },

    isRewardedReady(): boolean {
      return isOnline() && hasAdBreak();
    },

    async showInterstitial(placement: string): Promise<InterstitialAdResult> {
      if (!isOnline()) {
        return { shown: false, reason: 'offline' };
      }
      if (!hasAdBreak()) {
        return { shown: false, reason: 'ad_sdk_unavailable' };
      }

      const audioGuard = createAudioGuard();

      return new Promise<InterstitialAdResult>((resolve) => {
        let settled = false;
        const finish = (result: InterstitialAdResult): void => {
          if (settled) {
            return;
          }
          settled = true;
          globalThis.clearTimeout(timerId);
          audioGuard.resume();
          resolve(result);
        };

        const timerId = globalThis.setTimeout(() => {
          finish({ shown: false, reason: 'timeout' });
        }, timeoutMs);

        try {
          windowRef!.adBreak!({
            type: 'next',
            name: placement,
            beforeAd: () => {
              audioGuard.pause();
            },
            afterAd: () => {
              audioGuard.resume();
            },
            adBreakDone: (info) => {
              const status = info?.breakStatus ?? 'other';
              if (status === 'viewed') {
                finish({ shown: true });
              } else if (status === 'dismissed') {
                finish({ shown: false, reason: 'dismissed' });
              } else {
                finish({ shown: false, reason: status });
              }
            },
          });
        } catch {
          sdkUnavailable = true;
          finish({ shown: false, reason: 'ad_sdk_error' });
        }
      });
    },

    async showRewarded(placement: string): Promise<RewardedAdResult> {
      if (!isOnline()) {
        return { rewarded: false, reason: 'offline' };
      }
      if (!hasAdBreak()) {
        return { rewarded: false, reason: 'ad_sdk_unavailable' };
      }

      const audioGuard = createAudioGuard();
      let rewardedFlag = false;
      let dismissedFlag = false;

      return new Promise<RewardedAdResult>((resolve) => {
        let settled = false;
        const finish = (result: RewardedAdResult): void => {
          if (settled) {
            return;
          }
          settled = true;
          globalThis.clearTimeout(timerId);
          audioGuard.resume();
          resolve(result);
        };

        const timerId = globalThis.setTimeout(() => {
          finish({ rewarded: false, reason: 'timeout' });
        }, timeoutMs);

        try {
          windowRef!.adBreak!({
            type: 'reward',
            name: placement,
            beforeAd: () => {
              audioGuard.pause();
            },
            afterAd: () => {
              audioGuard.resume();
            },
            beforeReward: (showAdFn) => {
              try {
                showAdFn();
              } catch {
                finish({ rewarded: false, reason: 'show_failed' });
              }
            },
            adViewed: () => {
              rewardedFlag = true;
            },
            adDismissed: () => {
              dismissedFlag = true;
            },
            adBreakDone: (info) => {
              const status = info?.breakStatus ?? 'other';
              if (rewardedFlag || status === 'viewed') {
                finish({ rewarded: true });
              } else if (dismissedFlag || status === 'dismissed') {
                finish({ rewarded: false, reason: 'dismissed' });
              } else {
                finish({ rewarded: false, reason: status });
              }
            },
          });
        } catch {
          sdkUnavailable = true;
          finish({ rewarded: false, reason: 'ad_sdk_error' });
        }
      });
    },
  };
}
