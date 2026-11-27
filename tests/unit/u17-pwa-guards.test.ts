import { describe, expect, it, vi } from 'vitest';
import {
  createControllerChangeHandler,
  detectInstallPlatform,
  shouldReloadOnControllerChange,
  StorageLike,
  SW_LAST_RELOAD_KEY,
  SW_RELOAD_COOLDOWN_MS,
} from '../../src/pwa/pwa-guards.js';

function createMemorySessionStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

describe('U-17: PWA Service Worker controllerchange guards & platform detection', () => {
  it('blocks reload on first install (hadControllerAtLoad === false)', () => {
    const reload = vi.fn();
    const handler = createControllerChangeHandler({
      hadControllerAtLoad: false,
      storage: createMemorySessionStorage(),
      now: () => 50_000,
      reload,
    });

    const res = handler();
    expect(res).toEqual({ allowReload: false, reason: 'no_initial_controller' });
    expect(reload).not.toHaveBeenCalled();
  });

  it('allows only one reload per lifecycle and enforces 10s sessionStorage cooldown', () => {
    const storage = createMemorySessionStorage();
    let clock = 100_000;
    const reload = vi.fn();

    const handler = createControllerChangeHandler({
      hadControllerAtLoad: true,
      storage,
      now: () => clock,
      reload,
    });

    // First valid controllerchange triggers reload and records timestamp
    expect(handler()).toEqual({ allowReload: true, reason: 'ok' });
    expect(reload).toHaveBeenCalledTimes(1);
    expect(storage.getItem(SW_LAST_RELOAD_KEY)).toBe('100000');

    // Second firing in the same runtime lifecycle is blocked by in-memory flag
    clock += 20_000;
    expect(handler()).toEqual({ allowReload: false, reason: 'already_reloading' });
    expect(reload).toHaveBeenCalledTimes(1);

    // Simulated freshly reloaded page within < 10_000 ms is blocked by sessionStorage cooldown
    const reload2 = vi.fn();
    const freshHandlerWithinCooldown = createControllerChangeHandler({
      hadControllerAtLoad: true,
      storage,
      now: () => 100_000 + SW_RELOAD_COOLDOWN_MS - 1,
      reload: reload2,
    });
    expect(freshHandlerWithinCooldown()).toEqual({
      allowReload: false,
      reason: 'cooldown_active',
    });
    expect(reload2).not.toHaveBeenCalled();

    // Once cooldown >= 10_000 ms elapses, reload is allowed again
    const reload3 = vi.fn();
    const freshHandlerAfterCooldown = createControllerChangeHandler({
      hadControllerAtLoad: true,
      storage,
      now: () => 100_000 + SW_RELOAD_COOLDOWN_MS,
      reload: reload3,
    });
    expect(freshHandlerAfterCooldown()).toEqual({ allowReload: true, reason: 'ok' });
    expect(reload3).toHaveBeenCalledTimes(1);
  });

  it('tolerates throwing sessionStorage gracefully without breaking guard evaluation', () => {
    const throwingStorage: StorageLike = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    const reload = vi.fn();
    const handler = createControllerChangeHandler({
      hadControllerAtLoad: true,
      storage: throwingStorage,
      now: () => 50_000,
      reload,
    });
    expect(handler()).toEqual({ allowReload: true, reason: 'ok' });
    expect(reload).toHaveBeenCalledTimes(1);
    expect(
      shouldReloadOnControllerChange({
        hadControllerAtLoad: true,
        alreadyReloading: false,
        lastReloadTs: null,
        nowMs: 50_000,
      }),
    ).toEqual({ allowReload: true, reason: 'ok' });
  });

  it('accurately detects Safari iOS, iPadOS desktop UA, third-party iOS browsers, and standalone mode', () => {
    const iphoneSafari = detectInstallPlatform({
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
      maxTouchPoints: 5,
      matchMediaStandalone: false,
      navigatorStandalone: false,
    });
    expect(iphoneSafari).toEqual({
      isIos: true,
      isIosSafari: true,
      isAndroid: false,
      isStandalone: false,
      canShowIosGuide: true,
    });

    const ipadDesktopUa = detectInstallPlatform({
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
      maxTouchPoints: 5,
      matchMediaStandalone: false,
      navigatorStandalone: false,
    });
    expect(ipadDesktopUa.isIosSafari).toBe(true);
    expect(ipadDesktopUa.canShowIosGuide).toBe(true);

    const iphoneStandalone = detectInstallPlatform({
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
      maxTouchPoints: 5,
      matchMediaStandalone: false,
      navigatorStandalone: true,
    });
    expect(iphoneStandalone.isStandalone).toBe(true);
    expect(iphoneStandalone.canShowIosGuide).toBe(false);

    const chromeOnIos = detectInstallPlatform({
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/125.0.0.0 Mobile/15E148 Safari/604.1',
      maxTouchPoints: 5,
      matchMediaStandalone: false,
      navigatorStandalone: false,
    });
    expect(chromeOnIos.isIos).toBe(true);
    expect(chromeOnIos.isIosSafari).toBe(false);
    expect(chromeOnIos.canShowIosGuide).toBe(false);

    const androidChrome = detectInstallPlatform({
      userAgent:
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36',
      maxTouchPoints: 5,
      matchMediaStandalone: false,
      navigatorStandalone: false,
    });
    expect(androidChrome.isIos).toBe(false);
    expect(androidChrome.isAndroid).toBe(true);
    expect(androidChrome.canShowIosGuide).toBe(false);
  });
});
