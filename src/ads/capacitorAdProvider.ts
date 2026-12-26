import type { AdProvider, InterstitialAdResult, RewardedAdResult } from './types.js';

export interface CapacitorWindowLike {
  readonly Capacitor?: {
    readonly isNativePlatform?: () => boolean;
  } | null;
}

/**
 * Contrato mínimo para conectar @capacitor-community/admob o AppLovin MAX
 * en el shell nativo Android/iOS sin modificar el resto de la aplicación.
 */
export interface CapacitorAdBridge {
  initialize(): Promise<void>;
  isRewardedReady(): boolean;
  showInterstitial(placement: string): Promise<InterstitialAdResult>;
  showRewarded(placement: string): Promise<RewardedAdResult>;
}

export interface CapacitorAdProviderOptions {
  readonly windowRef?: CapacitorWindowLike | null;
  readonly bridge?: CapacitorAdBridge | null;
}

function resolveDefaultWindow(): CapacitorWindowLike | null {
  try {
    if (typeof window !== 'undefined') {
      return window as unknown as CapacitorWindowLike;
    }
  } catch {
    // Non-browser environment
  }
  return null;
}

export function isCapacitorNativePlatform(windowRef?: CapacitorWindowLike | null): boolean {
  const win = windowRef !== undefined ? windowRef : resolveDefaultWindow();
  const cap = win?.Capacitor;
  if (!cap || typeof cap.isNativePlatform !== 'function') {
    return false;
  }
  try {
    return cap.isNativePlatform() === true;
  } catch {
    return false;
  }
}

export function createCapacitorAdProvider(
  options: CapacitorAdProviderOptions = {},
): AdProvider {
  const windowRef = options.windowRef !== undefined ? options.windowRef : resolveDefaultWindow();
  const bridge = options.bridge ?? null;

  let initialized = false;

  return {
    name: 'capacitor_native',

    async init(): Promise<void> {
      if (!isCapacitorNativePlatform(windowRef) || !bridge) {
        return;
      }
      try {
        await bridge.initialize();
        initialized = true;
      } catch {
        initialized = false;
      }
    },

    isRewardedReady(): boolean {
      if (!isCapacitorNativePlatform(windowRef) || !bridge || !initialized) {
        return false;
      }
      try {
        return bridge.isRewardedReady();
      } catch {
        return false;
      }
    },

    async showInterstitial(placement: string): Promise<InterstitialAdResult> {
      if (!isCapacitorNativePlatform(windowRef)) {
        return { shown: false, reason: 'not_native_platform' };
      }
      if (!bridge) {
        return { shown: false, reason: 'capacitor_bridge_not_configured' };
      }
      try {
        return await bridge.showInterstitial(placement);
      } catch {
        return { shown: false, reason: 'native_ad_error' };
      }
    },

    async showRewarded(placement: string): Promise<RewardedAdResult> {
      if (!isCapacitorNativePlatform(windowRef)) {
        return { rewarded: false, reason: 'not_native_platform' };
      }
      if (!bridge) {
        return { rewarded: false, reason: 'capacitor_bridge_not_configured' };
      }
      try {
        return await bridge.showRewarded(placement);
      } catch {
        return { rewarded: false, reason: 'native_ad_error' };
      }
    },
  };
}
