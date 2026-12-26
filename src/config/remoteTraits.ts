import { getSupabaseClient } from '../transport/supabase-client.js';

export interface TraitConfig {
  readonly interstitialEveryNMatches: number;
  readonly enablePveDda: boolean;
  readonly churnRescueLossStreak: number;
  readonly churnRescueInactiveDays: number;
  readonly tournamentSecondChanceEnabled: boolean;
}

export const DEFAULT_TRAIT_CONFIG: Readonly<TraitConfig> = Object.freeze({
  interstitialEveryNMatches: 2,
  enablePveDda: true,
  churnRescueLossStreak: 3,
  churnRescueInactiveDays: 3,
  tournamentSecondChanceEnabled: true,
});

export const REMOTE_TRAITS_STORAGE_KEY = 'truco_remote_traits_cache_v1';
export const REMOTE_TRAITS_TTL_MS = 15 * 60 * 1000;
const REMOTE_TRAITS_CACHE_SCHEMA_VERSION = 1;

export interface KeyValueStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface RemoteTraitRow {
  readonly key: string;
  readonly value: unknown;
  readonly enabled: boolean;
  readonly updated_at?: string | null;
}

export type RemoteTraitsFetcher = () => Promise<readonly RemoteTraitRow[] | null>;

export interface RemoteTraitsManagerOptions {
  readonly storage?: KeyValueStorageLike | null;
  readonly fetcher?: RemoteTraitsFetcher;
  readonly ttlMs?: number;
  readonly storageKey?: string;
  readonly now?: () => number;
  readonly isOnline?: () => boolean;
}

export interface RemoteTraitsManager {
  getTraits(): Readonly<TraitConfig>;
  getTrait<K extends keyof TraitConfig>(key: K): TraitConfig[K];
  revalidate(force?: boolean): Promise<Readonly<TraitConfig>>;
  refreshInBackground(): void;
  isStale(): boolean;
  subscribe(listener: (traits: Readonly<TraitConfig>) => void): () => void;
  clearCache(): void;
}

interface PersistedTraitsCache {
  readonly schemaVersion: number;
  readonly fetchedAt: number;
  readonly traits: TraitConfig;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeBoundedInt(
  raw: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || !Number.isInteger(raw)) {
    return fallback;
  }
  if (raw < min || raw > max) {
    return fallback;
  }
  return raw;
}

function sanitizeBoolean(raw: unknown, fallback: boolean): boolean {
  return typeof raw === 'boolean' ? raw : fallback;
}

export function sanitizeTraitConfig(raw: unknown): Readonly<TraitConfig> {
  if (!isRecord(raw)) {
    return { ...DEFAULT_TRAIT_CONFIG };
  }
  return Object.freeze({
    interstitialEveryNMatches: sanitizeBoundedInt(
      raw.interstitialEveryNMatches,
      DEFAULT_TRAIT_CONFIG.interstitialEveryNMatches,
      0,
      100,
    ),
    enablePveDda: sanitizeBoolean(raw.enablePveDda, DEFAULT_TRAIT_CONFIG.enablePveDda),
    churnRescueLossStreak: sanitizeBoundedInt(
      raw.churnRescueLossStreak,
      DEFAULT_TRAIT_CONFIG.churnRescueLossStreak,
      1,
      50,
    ),
    churnRescueInactiveDays: sanitizeBoundedInt(
      raw.churnRescueInactiveDays,
      DEFAULT_TRAIT_CONFIG.churnRescueInactiveDays,
      1,
      365,
    ),
    tournamentSecondChanceEnabled: sanitizeBoolean(
      raw.tournamentSecondChanceEnabled,
      DEFAULT_TRAIT_CONFIG.tournamentSecondChanceEnabled,
    ),
  });
}

export function mergeRemoteTraitRows(rows: readonly RemoteTraitRow[]): Readonly<TraitConfig> {
  const draft: Record<string, unknown> = {};
  for (const row of rows) {
    if (!row || row.enabled !== true || typeof row.key !== 'string') {
      continue;
    }
    switch (row.key) {
      case 'interstitialEveryNMatches':
      case 'enablePveDda':
      case 'churnRescueLossStreak':
      case 'churnRescueInactiveDays':
      case 'tournamentSecondChanceEnabled':
        draft[row.key] = row.value;
        break;
      default:
        break;
    }
  }
  return sanitizeTraitConfig(draft);
}

function traitsEqual(a: TraitConfig, b: TraitConfig): boolean {
  return (
    a.interstitialEveryNMatches === b.interstitialEveryNMatches &&
    a.enablePveDda === b.enablePveDda &&
    a.churnRescueLossStreak === b.churnRescueLossStreak &&
    a.churnRescueInactiveDays === b.churnRescueInactiveDays &&
    a.tournamentSecondChanceEnabled === b.tournamentSecondChanceEnabled
  );
}

function resolveDefaultStorage(): KeyValueStorageLike | null {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage;
    }
  } catch {
    // Restricted storage / Safari Private Mode
  }
  return null;
}

function safeGetItem(storage: KeyValueStorageLike | null, key: string): string | null {
  if (!storage) {
    return null;
  }
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetItem(storage: KeyValueStorageLike | null, key: string, value: string): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(key, value);
  } catch {
    // Ignore quota or private-mode errors
  }
}

function safeRemoveItem(storage: KeyValueStorageLike | null, key: string): void {
  if (!storage) {
    return;
  }
  try {
    storage.removeItem(key);
  } catch {
    // Ignore private-mode errors
  }
}

function defaultIsOnline(): boolean {
  if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
    return navigator.onLine;
  }
  return true;
}

async function defaultSupabaseTraitsFetcher(): Promise<readonly RemoteTraitRow[] | null> {
  if (!defaultIsOnline()) {
    return null;
  }
  try {
    const client = getSupabaseClient();
    if (!client) {
      return null;
    }
    const { data, error } = await client
      .from('remote_traits')
      .select('key, value, enabled, updated_at')
      .eq('enabled', true);
    if (error || !Array.isArray(data)) {
      return null;
    }
    return data as readonly RemoteTraitRow[];
  } catch {
    return null;
  }
}

function readPersistedCache(
  storage: KeyValueStorageLike | null,
  storageKey: string,
): PersistedTraitsCache | null {
  const raw = safeGetItem(storage, storageKey);
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed)) {
      return null;
    }
    if (parsed.schemaVersion !== REMOTE_TRAITS_CACHE_SCHEMA_VERSION) {
      return null;
    }
    if (typeof parsed.fetchedAt !== 'number' || !Number.isFinite(parsed.fetchedAt) || parsed.fetchedAt < 0) {
      return null;
    }
    return {
      schemaVersion: REMOTE_TRAITS_CACHE_SCHEMA_VERSION,
      fetchedAt: parsed.fetchedAt,
      traits: sanitizeTraitConfig(parsed.traits),
    };
  } catch {
    return null;
  }
}

export function createRemoteTraitsManager(
  options: RemoteTraitsManagerOptions = {},
): RemoteTraitsManager {
  const storage = options.storage !== undefined ? options.storage : resolveDefaultStorage();
  const fetcher = options.fetcher ?? defaultSupabaseTraitsFetcher;
  const ttlMs = options.ttlMs ?? REMOTE_TRAITS_TTL_MS;
  const storageKey = options.storageKey ?? REMOTE_TRAITS_STORAGE_KEY;
  const now = options.now ?? (() => Date.now());
  const isOnline = options.isOnline ?? defaultIsOnline;

  const listeners = new Set<(traits: Readonly<TraitConfig>) => void>();

  let cacheLoaded = false;
  let currentTraits: Readonly<TraitConfig> = { ...DEFAULT_TRAIT_CONFIG };
  let lastFetchedAt: number | null = null;
  let inflightPromise: Promise<Readonly<TraitConfig>> | null = null;

  function ensureLoaded(): void {
    if (cacheLoaded) {
      return;
    }
    cacheLoaded = true;
    const persisted = readPersistedCache(storage, storageKey);
    if (persisted) {
      currentTraits = persisted.traits;
      lastFetchedAt = persisted.fetchedAt;
    }
  }

  function isStale(): boolean {
    ensureLoaded();
    if (lastFetchedAt === null) {
      return true;
    }
    const elapsed = now() - lastFetchedAt;
    return elapsed < 0 || elapsed >= ttlMs;
  }

  function notify(nextTraits: Readonly<TraitConfig>): void {
    for (const listener of Array.from(listeners)) {
      try {
        listener(nextTraits);
      } catch {
        // Ignore listener errors
      }
    }
  }

  async function revalidate(force = false): Promise<Readonly<TraitConfig>> {
    ensureLoaded();
    if (!force && !isStale()) {
      return currentTraits;
    }
    if (!isOnline()) {
      return currentTraits;
    }
    if (inflightPromise) {
      return inflightPromise;
    }

    inflightPromise = (async () => {
      try {
        const rows = await fetcher();
        if (!Array.isArray(rows)) {
          return currentTraits;
        }
        const prevTraits = currentTraits;
        const nextTraits = mergeRemoteTraitRows(rows);
        const fetchedAt = now();
        currentTraits = nextTraits;
        lastFetchedAt = fetchedAt;

        const payload: PersistedTraitsCache = {
          schemaVersion: REMOTE_TRAITS_CACHE_SCHEMA_VERSION,
          fetchedAt,
          traits: nextTraits,
        };
        safeSetItem(storage, storageKey, JSON.stringify(payload));

        if (!traitsEqual(prevTraits, nextTraits)) {
          notify(nextTraits);
        }
        return nextTraits;
      } catch {
        return currentTraits;
      } finally {
        inflightPromise = null;
      }
    })();

    return inflightPromise;
  }

  function refreshInBackground(): void {
    void revalidate(false);
  }

  function getTraits(): Readonly<TraitConfig> {
    ensureLoaded();
    if (isStale() && isOnline()) {
      refreshInBackground();
    }
    return currentTraits;
  }

  function getTrait<K extends keyof TraitConfig>(key: K): TraitConfig[K] {
    return getTraits()[key];
  }

  function subscribe(listener: (traits: Readonly<TraitConfig>) => void): () => void {
    listeners.add(listener);
    let active = true;
    return () => {
      if (!active) {
        return;
      }
      active = false;
      listeners.delete(listener);
    };
  }

  function clearCache(): void {
    cacheLoaded = true;
    currentTraits = { ...DEFAULT_TRAIT_CONFIG };
    lastFetchedAt = null;
    safeRemoveItem(storage, storageKey);
  }

  return {
    getTraits,
    getTrait,
    revalidate,
    refreshInBackground,
    isStale,
    subscribe,
    clearCache,
  };
}

let defaultManager: RemoteTraitsManager | null = null;

export function getRemoteTraitsManager(): RemoteTraitsManager {
  if (!defaultManager) {
    defaultManager = createRemoteTraitsManager();
  }
  return defaultManager;
}

export function getTraits(): Readonly<TraitConfig> {
  return getRemoteTraitsManager().getTraits();
}

export function getTrait<K extends keyof TraitConfig>(key: K): TraitConfig[K] {
  return getRemoteTraitsManager().getTrait(key);
}

export function resetRemoteTraitsForTests(): void {
  defaultManager = null;
}
