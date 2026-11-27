export const SW_RELOAD_COOLDOWN_MS = 10_000;
export const SW_LAST_RELOAD_KEY = 'truco_sw_last_reload_ts';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface ReloadGuardInput {
  readonly hadControllerAtLoad: boolean;
  readonly alreadyReloading: boolean;
  readonly lastReloadTs: number | null;
  readonly nowMs: number;
  readonly cooldownMs?: number;
}

export interface ReloadGuardDecision {
  readonly allowReload: boolean;
  readonly reason:
    | 'ok'
    | 'no_initial_controller'
    | 'already_reloading'
    | 'cooldown_active';
}

/**
 * Evaluates the 3 mandatory controllerchange guards to prevent reload loops:
 * 1) Ignore first-ever install when no controller existed at page load.
 * 2) Allow at most one reload per runtime lifecycle.
 * 3) Enforce a 10s sessionStorage cooldown across reloads.
 */
export function shouldReloadOnControllerChange(input: ReloadGuardInput): ReloadGuardDecision {
  if (!input.hadControllerAtLoad) {
    return { allowReload: false, reason: 'no_initial_controller' };
  }
  if (input.alreadyReloading) {
    return { allowReload: false, reason: 'already_reloading' };
  }
  const cooldownMs = input.cooldownMs ?? SW_RELOAD_COOLDOWN_MS;
  if (
    input.lastReloadTs !== null &&
    Number.isFinite(input.lastReloadTs) &&
    input.nowMs >= input.lastReloadTs &&
    input.nowMs - input.lastReloadTs < cooldownMs
  ) {
    return { allowReload: false, reason: 'cooldown_active' };
  }
  return { allowReload: true, reason: 'ok' };
}

export interface ControllerChangeHandlerOptions {
  readonly hadControllerAtLoad: boolean;
  readonly storage: StorageLike | null;
  readonly now: () => number;
  readonly reload: () => void;
  readonly cooldownMs?: number;
}

function readLastReloadTs(storage: StorageLike | null): number | null {
  if (!storage) {
    return null;
  }
  try {
    const raw = storage.getItem(SW_LAST_RELOAD_KEY);
    if (!raw) {
      return null;
    }
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeLastReloadTs(storage: StorageLike | null, ts: number): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(SW_LAST_RELOAD_KEY, String(ts));
  } catch {
    // Tolerate Safari private mode / disabled sessionStorage
  }
}

export function createControllerChangeHandler(
  options: ControllerChangeHandlerOptions,
): () => ReloadGuardDecision {
  let reloading = false;

  return (): ReloadGuardDecision => {
    const nowMs = options.now();
    const lastReloadTs = readLastReloadTs(options.storage);
    const decision = shouldReloadOnControllerChange({
      hadControllerAtLoad: options.hadControllerAtLoad,
      alreadyReloading: reloading,
      lastReloadTs,
      nowMs,
      cooldownMs: options.cooldownMs,
    });

    if (!decision.allowReload) {
      return decision;
    }

    reloading = true;
    writeLastReloadTs(options.storage, nowMs);
    options.reload();
    return decision;
  };
}

export interface PlatformDetectionSignals {
  readonly userAgent: string;
  readonly maxTouchPoints: number;
  readonly matchMediaStandalone: boolean;
  readonly navigatorStandalone: boolean;
}

export interface InstallPlatformInfo {
  readonly isIos: boolean;
  readonly isIosSafari: boolean;
  readonly isAndroid: boolean;
  readonly isStandalone: boolean;
  readonly canShowIosGuide: boolean;
}

/**
 * Pure platform detector distinguishing Safari iOS (including iPadOS desktop UA)
 * from third-party iOS browsers, Android, and installed standalone sessions.
 */
export function detectInstallPlatform(signals: PlatformDetectionSignals): InstallPlatformInfo {
  const ua = signals.userAgent;
  const isClassicIos = /iPhone|iPad|iPod/i.test(ua);
  const isIpadOsDesktop = /Macintosh/i.test(ua) && signals.maxTouchPoints > 1;
  const isIos = isClassicIos || isIpadOsDesktop;

  const isNonSafariIos = /CriOS|FxiOS|EdgiOS|OPiOS|YaBrowser/i.test(ua);
  const hasSafariToken = /Safari/i.test(ua);
  const isIosSafari = isIos && hasSafariToken && !isNonSafariIos;

  const isAndroid = /Android/i.test(ua);
  const isStandalone = signals.matchMediaStandalone || signals.navigatorStandalone;

  return {
    isIos,
    isIosSafari,
    isAndroid,
    isStandalone,
    canShowIosGuide: isIosSafari && !isStandalone,
  };
}
