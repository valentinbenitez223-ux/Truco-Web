import { LeagueState, TournamentState } from '../competition/types.js';
import {
  ACTIVE_MATCH_KEY,
  ACTIVE_TOURNAMENT_KEY,
  ActiveMatchSnapshot,
  BackupPayload,
  DB_NAME,
  DB_VERSION,
  LEAGUE_STATE_KEY,
  MAX_MATCH_HISTORY,
  MatchHistoryEntry,
  PREFERENCES_KEY,
  STATS_KEY,
  STORE_ACTIVE_MATCH,
  STORE_COMPETITION,
  STORE_MATCH_HISTORY,
  STORE_PREFERENCES,
  STORE_STATS,
  StatsSummary,
  UserPreferences,
} from './types.js';

export interface FinishedMatchCommitPlan {
  readonly stats: StatsSummary;
  readonly shouldInsert: boolean;
  readonly trimIds: readonly string[];
}

export type FinishedMatchCommitUpdater = (
  currentStats: unknown | null,
  existingHistory: readonly MatchHistoryEntry[],
) => FinishedMatchCommitPlan;

export interface TrucoStorageAdapter {
  getActiveMatch(): Promise<unknown | null>;
  putActiveMatch(snapshot: ActiveMatchSnapshot): Promise<void>;
  deleteActiveMatch(): Promise<void>;
  getPreferences(): Promise<unknown | null>;
  putPreferences(prefs: UserPreferences): Promise<void>;
  getStats(): Promise<unknown | null>;
  getAllMatchHistory(): Promise<MatchHistoryEntry[]>;
  commitFinishedMatch(
    entry: MatchHistoryEntry,
    updater: FinishedMatchCommitUpdater,
  ): Promise<StatsSummary>;
  getLeagueState(): Promise<unknown | null>;
  putLeagueState(league: LeagueState): Promise<void>;
  getActiveTournament(): Promise<unknown | null>;
  putActiveTournament(tournament: TournamentState | null): Promise<void>;
  replaceBackupData(payload: BackupPayload): Promise<void>;
  isFallbackMemory(): boolean;
  close(): void;
}

function cloneValue<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch {
      // Fallback to JSON clone if structuredClone rejects
    }
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Pure in-memory storage adapter with transactional semantics.
 * Used in strict private browsing / quota failure fallback and unit tests.
 */
export class MemoryStorageAdapter implements TrucoStorageAdapter {
  private activeMatch: ActiveMatchSnapshot | null = null;
  private preferences: UserPreferences | null = null;
  private stats: StatsSummary | null = null;
  private readonly history = new Map<string, MatchHistoryEntry>();
  private leagueState: LeagueState | null = null;
  private activeTournament: TournamentState | null = null;

  public async getActiveMatch(): Promise<unknown | null> {
    return this.activeMatch ? cloneValue(this.activeMatch) : null;
  }

  public async putActiveMatch(snapshot: ActiveMatchSnapshot): Promise<void> {
    this.activeMatch = cloneValue(snapshot);
  }

  public async deleteActiveMatch(): Promise<void> {
    this.activeMatch = null;
  }

  public async getPreferences(): Promise<unknown | null> {
    return this.preferences ? cloneValue(this.preferences) : null;
  }

  public async putPreferences(prefs: UserPreferences): Promise<void> {
    this.preferences = cloneValue(prefs);
  }

  public async getStats(): Promise<unknown | null> {
    return this.stats ? cloneValue(this.stats) : null;
  }

  public async getAllMatchHistory(): Promise<MatchHistoryEntry[]> {
    return Array.from(this.history.values()).map((entry) => cloneValue(entry));
  }

  public async commitFinishedMatch(
    entry: MatchHistoryEntry,
    updater: FinishedMatchCommitUpdater,
  ): Promise<StatsSummary> {
    const existing = Array.from(this.history.values()).map((item) => cloneValue(item));
    const plan = updater(this.stats ? cloneValue(this.stats) : null, existing);
    this.stats = cloneValue(plan.stats);
    if (plan.shouldInsert) {
      this.history.set(entry.id, cloneValue(entry));
    }
    for (const id of plan.trimIds) {
      this.history.delete(id);
    }
    this.activeMatch = null;
    return cloneValue(plan.stats);
  }

  public async getLeagueState(): Promise<unknown | null> {
    return this.leagueState ? cloneValue(this.leagueState) : null;
  }

  public async putLeagueState(league: LeagueState): Promise<void> {
    this.leagueState = cloneValue(league);
  }

  public async getActiveTournament(): Promise<unknown | null> {
    return this.activeTournament ? cloneValue(this.activeTournament) : null;
  }

  public async putActiveTournament(tournament: TournamentState | null): Promise<void> {
    this.activeTournament = tournament ? cloneValue(tournament) : null;
  }

  public async replaceBackupData(payload: BackupPayload): Promise<void> {
    this.preferences = cloneValue(payload.preferences);
    this.stats = cloneValue(payload.stats);
    this.history.clear();
    const sorted = [...payload.matchHistory]
      .sort((a, b) => b.finishedAt - a.finishedAt || a.id.localeCompare(b.id))
      .slice(0, MAX_MATCH_HISTORY);
    for (const entry of sorted) {
      this.history.set(entry.id, cloneValue(entry));
    }
    if (payload.league !== undefined) {
      this.leagueState = cloneValue(payload.league);
    }
    if (payload.activeTournament !== undefined) {
      this.activeTournament = payload.activeTournament
        ? cloneValue(payload.activeTournament)
        : null;
    }
  }

  public isFallbackMemory(): boolean {
    return true;
  }

  public close(): void {
    // Nothing to release
  }
}

export function createMemoryStorageAdapter(): TrucoStorageAdapter {
  return new MemoryStorageAdapter();
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IDB request failed'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('IDB transaction aborted'));
    tx.onerror = () => reject(tx.error ?? new Error('IDB transaction error'));
  });
}

const OPEN_TIMEOUT_MS = 1200;

function isPermanentIdbError(err: unknown): boolean {
  if (typeof err === 'object' && err !== null && 'name' in err) {
    const name = String((err as { readonly name: unknown }).name);
    return name === 'QuotaExceededError' || name === 'SecurityError';
  }
  return false;
}

/**
 * Resilient IndexedDB storage adapter with schema versioning (v1 -> v2) and
 * automatic degradation to MemoryStorageAdapter on Safari Private / quota errors.
 */
export class IndexedDbStorageAdapter implements TrucoStorageAdapter {
  private static readonly MAX_CONSECUTIVE_FAILURES = 3;

  private db: IDBDatabase | null = null;
  private openPromise: Promise<IDBDatabase | null> | null = null;
  private readonly fallback = new MemoryStorageAdapter();
  private degraded = false;
  private consecutiveFailures = 0;

  private async getDb(): Promise<IDBDatabase | null> {
    if (this.degraded) {
      return null;
    }
    if (this.db) {
      return this.db;
    }
    if (this.openPromise) {
      return this.openPromise;
    }
    if (typeof indexedDB === 'undefined') {
      this.degraded = true;
      return null;
    }

    this.openPromise = new Promise<IDBDatabase | null>((resolve) => {
      let settled = false;
      const finish = (db: IDBDatabase | null, permanent = false): void => {
        if (settled) {
          return;
        }
        settled = true;
        globalThis.clearTimeout(timer);
        if (!db) {
          this.db = null;
          this.consecutiveFailures += 1;
          if (
            permanent ||
            this.consecutiveFailures >= IndexedDbStorageAdapter.MAX_CONSECUTIVE_FAILURES
          ) {
            this.degraded = true;
          }
        } else {
          this.db = db;
          this.consecutiveFailures = 0;
        }
        this.openPromise = null;
        resolve(db);
      };

      const timer = globalThis.setTimeout(() => {
        finish(null, false);
      }, OPEN_TIMEOUT_MS);

      try {
        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(STORE_ACTIVE_MATCH)) {
            db.createObjectStore(STORE_ACTIVE_MATCH);
          }
          if (!db.objectStoreNames.contains(STORE_PREFERENCES)) {
            db.createObjectStore(STORE_PREFERENCES);
          }
          if (!db.objectStoreNames.contains(STORE_STATS)) {
            db.createObjectStore(STORE_STATS);
          }
          if (!db.objectStoreNames.contains(STORE_MATCH_HISTORY)) {
            const historyStore = db.createObjectStore(STORE_MATCH_HISTORY, { keyPath: 'id' });
            historyStore.createIndex('finishedAt', 'finishedAt', { unique: false });
          }
          if (!db.objectStoreNames.contains(STORE_COMPETITION)) {
            db.createObjectStore(STORE_COMPETITION);
          }
        };

        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = () => {
            try {
              db.close();
            } catch {
              // Ignore close errors
            }
            if (this.db === db) {
              this.db = null;
            }
          };
          db.onclose = () => {
            if (this.db === db) {
              this.db = null;
            }
          };
          finish(db);
        };

        request.onerror = () => {
          finish(null, isPermanentIdbError(request.error));
        };

        request.onblocked = () => {
          finish(null, false);
        };
      } catch (err) {
        finish(null, isPermanentIdbError(err));
      }
    });

    return this.openPromise;
  }

  private async withDb<T>(
    runDb: (db: IDBDatabase) => Promise<T>,
    runFallback: () => Promise<T>,
  ): Promise<T> {
    const db = await this.getDb();
    if (!db) {
      return runFallback();
    }
    try {
      const res = await runDb(db);
      this.consecutiveFailures = 0;
      return res;
    } catch (err) {
      try {
        db.close();
      } catch {
        // Ignore close errors
      }
      if (this.db === db) {
        this.db = null;
      }
      if (isPermanentIdbError(err)) {
        this.degraded = true;
        return runFallback();
      }

      const retryDb = await this.getDb();
      if (retryDb) {
        try {
          const res = await runDb(retryDb);
          this.consecutiveFailures = 0;
          return res;
        } catch (retryErr) {
          try {
            retryDb.close();
          } catch {
            // Ignore close errors
          }
          if (this.db === retryDb) {
            this.db = null;
          }
          if (isPermanentIdbError(retryErr)) {
            this.degraded = true;
          } else {
            this.consecutiveFailures += 1;
            if (this.consecutiveFailures >= IndexedDbStorageAdapter.MAX_CONSECUTIVE_FAILURES) {
              this.degraded = true;
            }
          }
        }
      }
      return runFallback();
    }
  }

  public async getActiveMatch(): Promise<unknown | null> {
    return this.withDb(
      async (db) => {
        const tx = db.transaction(STORE_ACTIVE_MATCH, 'readonly');
        const store = tx.objectStore(STORE_ACTIVE_MATCH);
        const result = await requestToPromise(store.get(ACTIVE_MATCH_KEY));
        await transactionDone(tx);
        return result ?? null;
      },
      () => this.fallback.getActiveMatch(),
    );
  }

  public async putActiveMatch(snapshot: ActiveMatchSnapshot): Promise<void> {
    await this.withDb(
      async (db) => {
        const tx = db.transaction(STORE_ACTIVE_MATCH, 'readwrite');
        tx.objectStore(STORE_ACTIVE_MATCH).put(snapshot, ACTIVE_MATCH_KEY);
        await transactionDone(tx);
      },
      () => this.fallback.putActiveMatch(snapshot),
    );
  }

  public async deleteActiveMatch(): Promise<void> {
    await this.withDb(
      async (db) => {
        const tx = db.transaction(STORE_ACTIVE_MATCH, 'readwrite');
        tx.objectStore(STORE_ACTIVE_MATCH).delete(ACTIVE_MATCH_KEY);
        await transactionDone(tx);
      },
      () => this.fallback.deleteActiveMatch(),
    );
  }

  public async getPreferences(): Promise<unknown | null> {
    return this.withDb(
      async (db) => {
        const tx = db.transaction(STORE_PREFERENCES, 'readonly');
        const result = await requestToPromise(tx.objectStore(STORE_PREFERENCES).get(PREFERENCES_KEY));
        await transactionDone(tx);
        return result ?? null;
      },
      () => this.fallback.getPreferences(),
    );
  }

  public async putPreferences(prefs: UserPreferences): Promise<void> {
    await this.withDb(
      async (db) => {
        const tx = db.transaction(STORE_PREFERENCES, 'readwrite');
        tx.objectStore(STORE_PREFERENCES).put(prefs, PREFERENCES_KEY);
        await transactionDone(tx);
      },
      () => this.fallback.putPreferences(prefs),
    );
  }

  public async getStats(): Promise<unknown | null> {
    return this.withDb(
      async (db) => {
        const tx = db.transaction(STORE_STATS, 'readonly');
        const result = await requestToPromise(tx.objectStore(STORE_STATS).get(STATS_KEY));
        await transactionDone(tx);
        return result ?? null;
      },
      () => this.fallback.getStats(),
    );
  }

  public async getAllMatchHistory(): Promise<MatchHistoryEntry[]> {
    return this.withDb(
      async (db) => {
        const tx = db.transaction(STORE_MATCH_HISTORY, 'readonly');
        const result = await requestToPromise(tx.objectStore(STORE_MATCH_HISTORY).getAll());
        await transactionDone(tx);
        return Array.isArray(result) ? (result as MatchHistoryEntry[]) : [];
      },
      () => this.fallback.getAllMatchHistory(),
    );
  }

  public async commitFinishedMatch(
    entry: MatchHistoryEntry,
    updater: FinishedMatchCommitUpdater,
  ): Promise<StatsSummary> {
    return this.withDb(
      async (db) => {
        const tx = db.transaction(
          [STORE_STATS, STORE_MATCH_HISTORY, STORE_ACTIVE_MATCH],
          'readwrite',
        );
        const statsStore = tx.objectStore(STORE_STATS);
        const historyStore = tx.objectStore(STORE_MATCH_HISTORY);
        const activeStore = tx.objectStore(STORE_ACTIVE_MATCH);

        const [rawStats, rawHistory] = await Promise.all([
          requestToPromise(statsStore.get(STATS_KEY)),
          requestToPromise(historyStore.getAll()),
        ]);

        const existingHistory = Array.isArray(rawHistory)
          ? (rawHistory as MatchHistoryEntry[])
          : [];
        const plan = updater(rawStats ?? null, existingHistory);

        statsStore.put(plan.stats, STATS_KEY);
        if (plan.shouldInsert) {
          historyStore.put(entry);
        }
        for (const id of plan.trimIds) {
          historyStore.delete(id);
        }
        activeStore.delete(ACTIVE_MATCH_KEY);

        await transactionDone(tx);
        return cloneValue(plan.stats);
      },
      () => this.fallback.commitFinishedMatch(entry, updater),
    );
  }

  public async getLeagueState(): Promise<unknown | null> {
    return this.withDb(
      async (db) => {
        const tx = db.transaction(STORE_COMPETITION, 'readonly');
        const result = await requestToPromise(tx.objectStore(STORE_COMPETITION).get(LEAGUE_STATE_KEY));
        await transactionDone(tx);
        return result ?? null;
      },
      () => this.fallback.getLeagueState(),
    );
  }

  public async putLeagueState(league: LeagueState): Promise<void> {
    await this.withDb(
      async (db) => {
        const tx = db.transaction(STORE_COMPETITION, 'readwrite');
        tx.objectStore(STORE_COMPETITION).put(league, LEAGUE_STATE_KEY);
        await transactionDone(tx);
      },
      () => this.fallback.putLeagueState(league),
    );
  }

  public async getActiveTournament(): Promise<unknown | null> {
    return this.withDb(
      async (db) => {
        const tx = db.transaction(STORE_COMPETITION, 'readonly');
        const result = await requestToPromise(
          tx.objectStore(STORE_COMPETITION).get(ACTIVE_TOURNAMENT_KEY),
        );
        await transactionDone(tx);
        return result ?? null;
      },
      () => this.fallback.getActiveTournament(),
    );
  }

  public async putActiveTournament(tournament: TournamentState | null): Promise<void> {
    await this.withDb(
      async (db) => {
        const tx = db.transaction(STORE_COMPETITION, 'readwrite');
        const store = tx.objectStore(STORE_COMPETITION);
        if (tournament) {
          store.put(tournament, ACTIVE_TOURNAMENT_KEY);
        } else {
          store.delete(ACTIVE_TOURNAMENT_KEY);
        }
        await transactionDone(tx);
      },
      () => this.fallback.putActiveTournament(tournament),
    );
  }

  public async replaceBackupData(payload: BackupPayload): Promise<void> {
    await this.withDb(
      async (db) => {
        const tx = db.transaction(
          [STORE_PREFERENCES, STORE_STATS, STORE_MATCH_HISTORY, STORE_COMPETITION],
          'readwrite',
        );
        const prefsStore = tx.objectStore(STORE_PREFERENCES);
        const statsStore = tx.objectStore(STORE_STATS);
        const historyStore = tx.objectStore(STORE_MATCH_HISTORY);
        const compStore = tx.objectStore(STORE_COMPETITION);

        prefsStore.put(payload.preferences, PREFERENCES_KEY);
        statsStore.put(payload.stats, STATS_KEY);
        historyStore.clear();

        const sorted = [...payload.matchHistory]
          .sort((a, b) => b.finishedAt - a.finishedAt || a.id.localeCompare(b.id))
          .slice(0, MAX_MATCH_HISTORY);
        for (const item of sorted) {
          historyStore.put(item);
        }

        if (payload.league !== undefined) {
          compStore.put(payload.league, LEAGUE_STATE_KEY);
        }
        if (payload.activeTournament !== undefined) {
          if (payload.activeTournament) {
            compStore.put(payload.activeTournament, ACTIVE_TOURNAMENT_KEY);
          } else {
            compStore.delete(ACTIVE_TOURNAMENT_KEY);
          }
        }

        await transactionDone(tx);
      },
      () => this.fallback.replaceBackupData(payload),
    );
  }

  public isFallbackMemory(): boolean {
    return this.degraded;
  }

  public close(): void {
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // Ignore close errors
      }
      this.db = null;
    }
  }
}

export function createIndexedDbStorageAdapter(): TrucoStorageAdapter {
  return new IndexedDbStorageAdapter();
}

/**
 * Requests durable storage permission on supporting browsers (non-blocking).
 */
export function requestPersistentStorage(): void {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      void navigator.storage.persist().catch(() => false);
    }
  } catch {
    // Ignore storage API restrictions
  }
}
