import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createRemoteTraitsManager,
  DEFAULT_TRAIT_CONFIG,
  KeyValueStorageLike,
  mergeRemoteTraitRows,
  REMOTE_TRAITS_STORAGE_KEY,
  REMOTE_TRAITS_TTL_MS,
  RemoteTraitRow,
  resetRemoteTraitsForTests,
  sanitizeTraitConfig,
} from '../../src/config/remoteTraits.js';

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
  resetRemoteTraitsForTests();
  vi.restoreAllMocks();
});

describe('remoteTraits — Remote Config with SWR offline-safe cache', () => {
  it('returns DEFAULT_TRAIT_CONFIG when offline with no cache', async () => {
    const storage = createMemoryStorage();
    const fetcher = vi.fn(async () => null);
    const manager = createRemoteTraitsManager({
      storage,
      fetcher,
      isOnline: () => false,
    });

    expect(manager.getTraits()).toEqual(DEFAULT_TRAIT_CONFIG);
    expect(manager.getTrait('interstitialEveryNMatches')).toBe(2);
    expect(manager.getTrait('enablePveDda')).toBe(true);
    expect(manager.getTrait('churnRescueLossStreak')).toBe(3);
    expect(manager.getTrait('churnRescueInactiveDays')).toBe(3);
    expect(manager.getTrait('tournamentSecondChanceEnabled')).toBe(true);
    expect(manager.isStale()).toBe(true);

    const revalidated = await manager.revalidate();
    expect(revalidated).toEqual(DEFAULT_TRAIT_CONFIG);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('falls back to defaults when fetcher throws or returns null', async () => {
    const storage = createMemoryStorage();
    const failingFetcher = vi.fn(async () => {
      throw new Error('Network down');
    });
    const manager = createRemoteTraitsManager({
      storage,
      fetcher: failingFetcher,
      isOnline: () => true,
    });

    const result = await manager.revalidate();
    expect(result).toEqual(DEFAULT_TRAIT_CONFIG);
    expect(failingFetcher).toHaveBeenCalledTimes(1);
    expect(storage.store.has(REMOTE_TRAITS_STORAGE_KEY)).toBe(false);
  });

  it('serves fresh cached traits within 15-minute TTL without refetching', async () => {
    const storage = createMemoryStorage();
    let nowMs = 1_700_000_000_000;
    const rows: RemoteTraitRow[] = [
      { key: 'interstitialEveryNMatches', value: 5, enabled: true },
      { key: 'enablePveDda', value: false, enabled: true },
    ];
    const fetcher = vi.fn(async () => rows);

    const manager1 = createRemoteTraitsManager({
      storage,
      fetcher,
      ttlMs: REMOTE_TRAITS_TTL_MS,
      now: () => nowMs,
      isOnline: () => true,
    });

    await manager1.revalidate();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(manager1.getTrait('interstitialEveryNMatches')).toBe(5);
    expect(manager1.getTrait('enablePveDda')).toBe(false);

    // Reload from persisted localStorage cache 10 minutes later (fresh)
    nowMs += 10 * 60 * 1000;
    const fetcher2 = vi.fn(async () => []);
    const manager2 = createRemoteTraitsManager({
      storage,
      fetcher: fetcher2,
      ttlMs: REMOTE_TRAITS_TTL_MS,
      now: () => nowMs,
      isOnline: () => true,
    });

    expect(manager2.isStale()).toBe(false);
    expect(manager2.getTrait('interstitialEveryNMatches')).toBe(5);
    expect(manager2.getTrait('enablePveDda')).toBe(false);
    await manager2.revalidate();
    expect(fetcher2).not.toHaveBeenCalled();
  });

  it('uses stale-while-revalidate: returns stale cache immediately and refreshes in background', async () => {
    const storage = createMemoryStorage();
    let nowMs = 1_700_000_000_000;
    storage.setItem(
      REMOTE_TRAITS_STORAGE_KEY,
      JSON.stringify({
        schemaVersion: 1,
        fetchedAt: nowMs,
        traits: {
          ...DEFAULT_TRAIT_CONFIG,
          interstitialEveryNMatches: 4,
          churnRescueLossStreak: 6,
        },
      }),
    );

    // Advance past 15-minute TTL
    nowMs += REMOTE_TRAITS_TTL_MS + 1;

    let resolveFetch!: (rows: RemoteTraitRow[]) => void;
    const fetcher = vi.fn(
      () =>
        new Promise<RemoteTraitRow[]>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const updates: Array<Readonly<typeof DEFAULT_TRAIT_CONFIG>> = [];
    const manager = createRemoteTraitsManager({
      storage,
      fetcher,
      ttlMs: REMOTE_TRAITS_TTL_MS,
      now: () => nowMs,
      isOnline: () => true,
    });
    const unsubscribe = manager.subscribe((traits) => updates.push(traits));

    // Must return stale cached values synchronously while triggering background fetch
    const immediate = manager.getTraits();
    expect(immediate.interstitialEveryNMatches).toBe(4);
    expect(immediate.churnRescueLossStreak).toBe(6);
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Calling getTraits() again while in-flight deduplicates network requests
    expect(manager.getTraits().interstitialEveryNMatches).toBe(4);
    expect(fetcher).toHaveBeenCalledTimes(1);

    resolveFetch([
      { key: 'interstitialEveryNMatches', value: 1, enabled: true },
      { key: 'churnRescueLossStreak', value: 2, enabled: true },
      { key: 'tournamentSecondChanceEnabled', value: false, enabled: true },
    ]);

    // Flush microtasks
    await Promise.resolve();
    await Promise.resolve();

    expect(manager.getTrait('interstitialEveryNMatches')).toBe(1);
    expect(manager.getTrait('churnRescueLossStreak')).toBe(2);
    expect(manager.getTrait('tournamentSecondChanceEnabled')).toBe(false);
    expect(updates).toHaveLength(1);
    expect(updates[0]?.interstitialEveryNMatches).toBe(1);
    expect(manager.isStale()).toBe(false);

    unsubscribe();
  });

  it('preserves stale cached values when offline or when refresh fails', async () => {
    const storage = createMemoryStorage();
    let nowMs = 1_700_000_000_000;
    storage.setItem(
      REMOTE_TRAITS_STORAGE_KEY,
      JSON.stringify({
        schemaVersion: 1,
        fetchedAt: nowMs,
        traits: {
          ...DEFAULT_TRAIT_CONFIG,
          churnRescueInactiveDays: 7,
        },
      }),
    );

    nowMs += REMOTE_TRAITS_TTL_MS + 5_000;
    const manager = createRemoteTraitsManager({
      storage,
      fetcher: async () => {
        throw new Error('Offline timeout');
      },
      ttlMs: REMOTE_TRAITS_TTL_MS,
      now: () => nowMs,
      isOnline: () => true,
    });

    const refreshed = await manager.revalidate();
    expect(refreshed.churnRescueInactiveDays).toBe(7);
    expect(manager.getTrait('churnRescueInactiveDays')).toBe(7);
  });

  it('sanitizes invalid types, out-of-range numbers, unknown keys, and disabled rows', () => {
    const merged = mergeRemoteTraitRows([
      { key: 'interstitialEveryNMatches', value: -3, enabled: true },
      { key: 'enablePveDda', value: 'yes', enabled: true },
      { key: 'churnRescueLossStreak', value: 4, enabled: false },
      { key: 'churnRescueInactiveDays', value: 14, enabled: true },
      { key: 'tournamentSecondChanceEnabled', value: false, enabled: true },
      { key: 'unknownTrait', value: 999, enabled: true },
    ]);

    expect(merged).toEqual({
      interstitialEveryNMatches: DEFAULT_TRAIT_CONFIG.interstitialEveryNMatches,
      enablePveDda: DEFAULT_TRAIT_CONFIG.enablePveDda,
      churnRescueLossStreak: DEFAULT_TRAIT_CONFIG.churnRescueLossStreak,
      churnRescueInactiveDays: 14,
      tournamentSecondChanceEnabled: false,
    });

    expect(sanitizeTraitConfig('corrupted')).toEqual(DEFAULT_TRAIT_CONFIG);
    expect(sanitizeTraitConfig({ churnRescueLossStreak: 3.5, interstitialEveryNMatches: 999 })).toEqual(
      DEFAULT_TRAIT_CONFIG,
    );
  });

  it('tolerates corrupted JSON and throwing localStorage cleanly', async () => {
    const corruptStorage = createMemoryStorage();
    corruptStorage.setItem(REMOTE_TRAITS_STORAGE_KEY, '{not-json');
    const managerCorrupt = createRemoteTraitsManager({
      storage: corruptStorage,
      fetcher: async () => null,
      isOnline: () => false,
    });
    expect(managerCorrupt.getTraits()).toEqual(DEFAULT_TRAIT_CONFIG);

    const throwingManager = createRemoteTraitsManager({
      storage: createThrowingStorage(),
      fetcher: async () => [{ key: 'enablePveDda', value: false, enabled: true }],
      isOnline: () => true,
    });
    expect(throwingManager.getTraits()).toEqual(DEFAULT_TRAIT_CONFIG);
    await throwingManager.revalidate();
    expect(throwingManager.getTrait('enablePveDda')).toBe(false);
    throwingManager.clearCache();
    expect(throwingManager.getTrait('enablePveDda')).toBe(true);
  });
});
