import {
  type CapacitorAdBridge,
  createCapacitorAdProvider,
  isCapacitorNativePlatform,
} from './capacitorAdProvider.js';
import { createH5WebAdProvider, type H5AdWindowLike } from './h5WebAdProvider.js';
import { createMockAdProvider } from './mockAdProvider.js';
import type { AdAudioController, AdProvider } from './types.js';

export * from './types.js';
export * from './mockAdProvider.js';
export * from './h5WebAdProvider.js';
export * from './capacitorAdProvider.js';
export * from './adOrchestrator.js';
export * from './cosmeticRewards.js';

export interface CreateDefaultAdProviderOptions {
  readonly audio?: AdAudioController | null;
  readonly windowRef?: H5AdWindowLike | null;
  readonly capacitorBridge?: CapacitorAdBridge | null;
  readonly isOnline?: () => boolean;
  readonly useMock?: boolean;
}

export function createDefaultAdProvider(
  options: CreateDefaultAdProviderOptions = {},
): AdProvider {
  if (isCapacitorNativePlatform(options.windowRef as unknown as { Capacitor?: { isNativePlatform?: () => boolean } })) {
    return createCapacitorAdProvider({
      windowRef: options.windowRef as unknown as { Capacitor?: { isNativePlatform?: () => boolean } },
      bridge: options.capacitorBridge ?? null,
    });
  }

  const envMock =
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    String(import.meta.env.VITE_ADS_MOCK ?? '').toLowerCase() === 'true';

  if (options.useMock || envMock) {
    return createMockAdProvider({ audio: options.audio ?? null });
  }

  return createH5WebAdProvider({
    windowRef: options.windowRef,
    audio: options.audio ?? null,
    isOnline: options.isOnline,
  });
}
