import { registerSW } from 'virtual:pwa-register';
import {
  createControllerChangeHandler,
  detectInstallPlatform,
  InstallPlatformInfo,
} from './pwa-guards.js';

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: readonly string[];
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export interface PwaUiState {
  readonly isOffline: boolean;
  readonly updateAvailable: boolean;
  readonly offlineReady: boolean;
  readonly canPromptInstall: boolean;
  readonly platform: InstallPlatformInfo;
}

export interface PwaController {
  getState(): PwaUiState;
  subscribe(listener: (state: PwaUiState) => void): () => void;
  applyUpdate(): Promise<void>;
  dismissUpdate(): void;
  dismissOfflineReady(): void;
  promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'>;
  dispose(): void;
}

function readBrowserPlatform(): InstallPlatformInfo {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') {
    return {
      isIos: false,
      isIosSafari: false,
      isAndroid: false,
      isStandalone: false,
      canShowIosGuide: false,
    };
  }
  const nav = navigator as Navigator & { standalone?: boolean };
  const matchStandalone =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(display-mode: standalone)').matches
      : false;
  return detectInstallPlatform({
    userAgent: navigator.userAgent || '',
    maxTouchPoints: navigator.maxTouchPoints || 0,
    matchMediaStandalone: matchStandalone,
    navigatorStandalone: nav.standalone === true,
  });
}

function getSafeSessionStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

export function createPwaController(): PwaController {
  const listeners = new Set<(state: PwaUiState) => void>();
  let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
  let updateSwFn: ((reloadPage?: boolean) => Promise<void>) | null = null;
  let disposed = false;

  let state: PwaUiState = {
    isOffline: typeof navigator !== 'undefined' ? !navigator.onLine : false,
    updateAvailable: false,
    offlineReady: false,
    canPromptInstall: false,
    platform: readBrowserPlatform(),
  };

  const emit = (patch: Partial<PwaUiState>): void => {
    if (disposed) {
      return;
    }
    state = { ...state, ...patch };
    for (const listener of listeners) {
      listener(state);
    }
  };

  const handleOnline = (): void => emit({ isOffline: false });
  const handleOffline = (): void => emit({ isOffline: true });

  const handleBeforeInstallPrompt = (event: Event): void => {
    event.preventDefault();
    deferredInstallPrompt = event as BeforeInstallPromptEvent;
    emit({ canPromptInstall: true });
  };

  const handleAppInstalled = (): void => {
    deferredInstallPrompt = null;
    emit({
      canPromptInstall: false,
      platform: readBrowserPlatform(),
    });
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
  }

  let controllerChangeListener: (() => void) | null = null;

  if (
    import.meta.env.PROD &&
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator
  ) {
    const hadControllerAtLoad = Boolean(navigator.serviceWorker.controller);
    const guardHandler = createControllerChangeHandler({
      hadControllerAtLoad,
      storage: getSafeSessionStorage(),
      now: () => Date.now(),
      reload: () => window.location.reload(),
    });

    controllerChangeListener = () => {
      guardHandler();
    };
    navigator.serviceWorker.addEventListener('controllerchange', controllerChangeListener);

    updateSwFn = registerSW({
      immediate: true,
      onNeedRefresh() {
        emit({ updateAvailable: true });
      },
      onNeedReload() {
        // Reload is handled exclusively by our 3-guard controllerchange handler
      },
      onOfflineReady() {
        emit({ offlineReady: true });
      },
    });
  }

  return {
    getState(): PwaUiState {
      return state;
    },
    subscribe(listener: (next: PwaUiState) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async applyUpdate(): Promise<void> {
      if (!updateSwFn) {
        return;
      }
      // Pass false so vite-plugin-pwa posts SKIP_WAITING without registering an unguarded reload handler;
      // our 3-guard controllerchange handler executes the single safe reload.
      await updateSwFn(false);
    },
    dismissUpdate(): void {
      emit({ updateAvailable: false });
    },
    dismissOfflineReady(): void {
      emit({ offlineReady: false });
    },
    async promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
      if (!deferredInstallPrompt) {
        return 'unavailable';
      }
      const promptEvent = deferredInstallPrompt;
      deferredInstallPrompt = null;
      emit({ canPromptInstall: false });
      try {
        await promptEvent.prompt();
        const choice = await promptEvent.userChoice;
        return choice.outcome;
      } catch {
        return 'dismissed';
      }
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      listeners.clear();
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
        window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
        window.removeEventListener('appinstalled', handleAppInstalled);
      }
      if (
        controllerChangeListener &&
        typeof navigator !== 'undefined' &&
        'serviceWorker' in navigator
      ) {
        navigator.serviceWorker.removeEventListener(
          'controllerchange',
          controllerChangeListener,
        );
      }
    },
  };
}

export function createNoopPwaController(): PwaController {
  const initialState: PwaUiState = {
    isOffline: false,
    updateAvailable: false,
    offlineReady: false,
    canPromptInstall: false,
    platform: {
      isIos: false,
      isIosSafari: false,
      isAndroid: false,
      isStandalone: false,
      canShowIosGuide: false,
    },
  };
  return {
    getState: () => initialState,
    subscribe: () => () => {},
    applyUpdate: async () => undefined,
    dismissUpdate: () => undefined,
    dismissOfflineReady: () => undefined,
    promptInstall: async () => 'unavailable',
    dispose: () => undefined,
  };
}
