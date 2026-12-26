import type { KeyValueStorageLike } from '../config/remoteTraits.js';
import { getSupabaseClient } from '../transport/supabase-client.js';

export type MatchOutcomeMark = 'W' | 'L';

export interface PlayerState {
  readonly totalPveMatches: number;
  readonly recentResults: readonly MatchOutcomeMark[];
  readonly currentLossStreak: number;
  readonly lastActiveAt: number;
  readonly lastFreeRescueDate: string;
  readonly lastLossMargin?: number;
}

export interface PlayerStateSyncAdapter {
  pull(userId: string): Promise<Partial<PlayerState> | null>;
  push(userId: string, state: PlayerState): Promise<void>;
}

export interface PlayerStateStoreOptions {
  readonly storage?: KeyValueStorageLike | null;
  readonly storageKey?: string;
  readonly now?: () => number;
  readonly isOnline?: () => boolean;
  readonly getUserId?: () => Promise<string | null>;
  readonly syncAdapter?: PlayerStateSyncAdapter | null;
}

export interface PveMatchOutcomeInput {
  readonly result: MatchOutcomeMark;
  readonly lossMargin?: number;
  readonly nowMs?: number;
}

export interface PlayerStateStore {
  getState(): Readonly<PlayerState>;
  recordPveMatch(outcome: PveMatchOutcomeInput): Readonly<PlayerState>;
  markFreeRescueUsed(nowMs?: number): Readonly<PlayerState>;
  touchActivity(nowMs?: number): Readonly<PlayerState>;
  syncWithSession(): Promise<Readonly<PlayerState>>;
  reset(nowMs?: number): Readonly<PlayerState>;
}

export const PLAYER_STATE_STORAGE_KEY = 'truco_player_retention_state_v1';
export const PLAYER_STATE_MAX_RECENT_RESULTS = 10;

const DATE_YMD_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toNonNegInt(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return Math.floor(value);
}

function toTimestampMs(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value);
}

function toValidDateYmd(value: unknown): string {
  if (typeof value !== 'string') {
    return '';
  }
  const trimmed = value.trim();
  return DATE_YMD_REGEX.test(trimmed) ? trimmed : '';
}

export function formatDateYmd(timestampMs: number): string {
  const safeMs = Number.isFinite(timestampMs) && timestampMs > 0 ? timestampMs : 0;
  const d = new Date(safeMs);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function createInitialPlayerState(nowMs = 0): Readonly<PlayerState> {
  return Object.freeze({
    totalPveMatches: 0,
    recentResults: Object.freeze([]),
    currentLossStreak: 0,
    lastActiveAt: toTimestampMs(nowMs),
    lastFreeRescueDate: '',
    lastLossMargin: 0,
  });
}

export function sanitizePlayerState(raw: unknown): Readonly<PlayerState> {
  if (!isRecord(raw)) {
    return createInitialPlayerState();
  }

  const recentResults: MatchOutcomeMark[] = Array.isArray(raw.recentResults)
    ? raw.recentResults
        .filter((item): item is MatchOutcomeMark => item === 'W' || item === 'L')
        .slice(-PLAYER_STATE_MAX_RECENT_RESULTS)
    : [];

  return Object.freeze({
    totalPveMatches: toNonNegInt(raw.totalPveMatches),
    recentResults: Object.freeze(recentResults),
    currentLossStreak: toNonNegInt(raw.currentLossStreak),
    lastActiveAt: toTimestampMs(raw.lastActiveAt),
    lastFreeRescueDate: toValidDateYmd(raw.lastFreeRescueDate),
    lastLossMargin: toNonNegInt(raw.lastLossMargin),
  });
}

export function recordPveMatchOutcome(
  state: PlayerState,
  outcome: PveMatchOutcomeInput,
): Readonly<PlayerState> {
  const ts = outcome.nowMs !== undefined ? toTimestampMs(outcome.nowMs) : Date.now();
  const nextRecent = [...state.recentResults, outcome.result].slice(
    -PLAYER_STATE_MAX_RECENT_RESULTS,
  );
  const isWin = outcome.result === 'W';

  return Object.freeze({
    totalPveMatches: state.totalPveMatches + 1,
    recentResults: Object.freeze(nextRecent),
    currentLossStreak: isWin ? 0 : state.currentLossStreak + 1,
    lastActiveAt: ts,
    lastFreeRescueDate: state.lastFreeRescueDate,
    lastLossMargin: isWin ? 0 : Math.max(0, Math.round(outcome.lossMargin ?? 0)),
  });
}

export function markFreeRescueUsed(state: PlayerState, nowMs?: number): Readonly<PlayerState> {
  const ts = nowMs !== undefined ? toTimestampMs(nowMs) : Date.now();
  return Object.freeze({
    ...state,
    recentResults: Object.freeze(state.recentResults.slice(-PLAYER_STATE_MAX_RECENT_RESULTS)),
    lastActiveAt: Math.max(state.lastActiveAt, ts),
    lastFreeRescueDate: formatDateYmd(ts),
  });
}

export function touchPlayerActivity(state: PlayerState, nowMs?: number): Readonly<PlayerState> {
  const ts = nowMs !== undefined ? toTimestampMs(nowMs) : Date.now();
  return Object.freeze({
    ...state,
    recentResults: Object.freeze(state.recentResults.slice(-PLAYER_STATE_MAX_RECENT_RESULTS)),
    lastActiveAt: Math.max(state.lastActiveAt, ts),
  });
}

export function mergePlayerStates(
  local: PlayerState,
  remote: Partial<PlayerState>,
): Readonly<PlayerState> {
  const cleanLocal = sanitizePlayerState(local);
  const cleanRemote = sanitizePlayerState(remote);

  const pickRemote =
    cleanRemote.totalPveMatches > cleanLocal.totalPveMatches ||
    (cleanRemote.totalPveMatches === cleanLocal.totalPveMatches &&
      cleanRemote.lastActiveAt > cleanLocal.lastActiveAt);

  const primary = pickRemote ? cleanRemote : cleanLocal;
  const latestRescueDate =
    cleanRemote.lastFreeRescueDate > cleanLocal.lastFreeRescueDate
      ? cleanRemote.lastFreeRescueDate
      : cleanLocal.lastFreeRescueDate;

  return Object.freeze({
    totalPveMatches: primary.totalPveMatches,
    recentResults: primary.recentResults,
    currentLossStreak: primary.currentLossStreak,
    lastActiveAt: Math.max(cleanLocal.lastActiveAt, cleanRemote.lastActiveAt),
    lastFreeRescueDate: latestRescueDate,
    lastLossMargin: primary.lastLossMargin ?? 0,
  });
}

function createMemoryStorage(): KeyValueStorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function resolveDefaultStorage(): KeyValueStorageLike {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage;
    }
  } catch {
    // Restricted storage / Safari Private Mode
  }
  return createMemoryStorage();
}

function defaultIsOnline(): boolean {
  if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
    return navigator.onLine;
  }
  return true;
}

async function defaultGetUserId(): Promise<string | null> {
  try {
    const client = getSupabaseClient();
    if (!client) {
      return null;
    }
    const { data } = await client.auth.getSession();
    const id = data?.session?.user?.id;
    return typeof id === 'string' && id.length > 0 ? id.toLowerCase() : null;
  } catch {
    return null;
  }
}

function safeRead(
  primary: KeyValueStorageLike | null,
  fallback: KeyValueStorageLike,
  key: string,
): string | null {
  if (primary) {
    try {
      return primary.getItem(key);
    } catch {
      // Fallback to memory storage
    }
  }
  return fallback.getItem(key);
}

function safeWrite(
  primary: KeyValueStorageLike | null,
  fallback: KeyValueStorageLike,
  key: string,
  value: string,
): void {
  if (primary) {
    try {
      primary.setItem(key, value);
      return;
    } catch {
      // Fallback to memory storage
    }
  }
  fallback.setItem(key, value);
}

export function createPlayerStateStore(
  options: PlayerStateStoreOptions = {},
): PlayerStateStore {
  const memoryFallback = createMemoryStorage();
  const storage = options.storage !== undefined ? options.storage : resolveDefaultStorage();
  const storageKey = options.storageKey ?? PLAYER_STATE_STORAGE_KEY;
  const now = options.now ?? (() => Date.now());
  const isOnline = options.isOnline ?? defaultIsOnline;
  const getUserId = options.getUserId ?? defaultGetUserId;
  const syncAdapter = options.syncAdapter ?? null;

  let currentState: Readonly<PlayerState> = loadInitial();
  let syncInFlight: Promise<Readonly<PlayerState>> | null = null;

  function loadInitial(): Readonly<PlayerState> {
    const raw = safeRead(storage, memoryFallback, storageKey);
    if (!raw) {
      return createInitialPlayerState();
    }
    try {
      return sanitizePlayerState(JSON.parse(raw));
    } catch {
      return createInitialPlayerState();
    }
  }

  function persist(state: Readonly<PlayerState>): Readonly<PlayerState> {
    currentState = state;
    safeWrite(storage, memoryFallback, storageKey, JSON.stringify(state));
    return currentState;
  }

  async function syncWithSession(): Promise<Readonly<PlayerState>> {
    if (!syncAdapter || !isOnline()) {
      return currentState;
    }
    if (syncInFlight) {
      return syncInFlight;
    }
    syncInFlight = (async () => {
      try {
        const userId = await getUserId();
        if (!userId) {
          return currentState;
        }
        const remote = await syncAdapter.pull(userId);
        const merged = remote ? mergePlayerStates(currentState, remote) : currentState;
        if (remote) {
          persist(merged);
        }
        await syncAdapter.push(userId, merged);
        return merged;
      } catch {
        return currentState;
      } finally {
        syncInFlight = null;
      }
    })();
    return syncInFlight;
  }

  return {
    getState: () => currentState,
    recordPveMatch: (outcome) =>
      persist(recordPveMatchOutcome(currentState, { ...outcome, nowMs: outcome.nowMs ?? now() })),
    markFreeRescueUsed: (nowMs) => persist(markFreeRescueUsed(currentState, nowMs ?? now())),
    touchActivity: (nowMs) => persist(touchPlayerActivity(currentState, nowMs ?? now())),
    syncWithSession,
    reset: (nowMs) => persist(createInitialPlayerState(nowMs ?? now())),
  };
}
