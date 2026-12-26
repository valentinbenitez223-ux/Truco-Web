import { afterEach, describe, expect, it, vi } from 'vitest';
import type { KeyValueStorageLike } from '../../src/config/remoteTraits.js';
import { createAppEventBus } from '../../src/events/app-events.js';
import {
  createTelemetryTracker,
  detectTelemetryPlatform,
  sanitizeTelemetryPayload,
  TELEMETRY_BATCH_SIZE,
  TELEMETRY_FLUSH_INTERVAL_MS,
  TELEMETRY_LAST_CLOSE_STORAGE_KEY,
  TELEMETRY_MAX_BUFFER,
  TELEMETRY_MAX_PAYLOAD_BYTES,
  TELEMETRY_QUEUE_STORAGE_KEY,
  TelemetryDocumentLike,
  TelemetryEventRecord,
  TelemetryFlushResult,
  TelemetryTransport,
  TelemetryWindowLike,
} from '../../src/telemetry/tracker.js';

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

function createMockDocument(): TelemetryDocumentLike & {
  visibilityState: string;
  triggerVisibility(state: string): void;
  listenerCount(): number;
} {
  const listeners = new Map<string, Set<() => void>>();
  return {
    visibilityState: 'visible',
    addEventListener(type: string, listener: () => void): void {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(listener);
    },
    removeEventListener(type: string, listener: () => void): void {
      listeners.get(type)?.delete(listener);
    },
    triggerVisibility(state: string): void {
      this.visibilityState = state;
      for (const fn of Array.from(listeners.get('visibilitychange') ?? [])) {
        fn();
      }
    },
    listenerCount(): number {
      let total = 0;
      for (const set of listeners.values()) {
        total += set.size;
      }
      return total;
    },
  };
}

function createMockWindow(overrides: Partial<TelemetryWindowLike> = {}): TelemetryWindowLike & {
  triggerPageHide(): void;
  listenerCount(): number;
} {
  const listeners = new Map<string, Set<() => void>>();
  return {
    innerWidth: 390,
    ...overrides,
    addEventListener(type: string, listener: () => void): void {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(listener);
    },
    removeEventListener(type: string, listener: () => void): void {
      listeners.get(type)?.delete(listener);
    },
    triggerPageHide(): void {
      for (const fn of Array.from(listeners.get('pagehide') ?? [])) {
        fn();
      }
    },
    listenerCount(): number {
      let total = 0;
      for (const set of listeners.values()) {
        total += set.size;
      }
      return total;
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('telemetry tracker — queue, batch flush, buffer limit, and EventBus hooks', () => {
  it('enqueues events, persists to localStorage, and hydrates on reload', () => {
    const storage = createMemoryStorage();
    const transport = vi.fn<TelemetryTransport>(async () => ({ ok: true }));

    const tracker1 = createTelemetryTracker({
      storage,
      transport,
      isOnline: () => false,
      now: () => 1_700_000_000_000,
    });

    tracker1.track('match_start', { mode: 'pve', bot_tier: 'normal' });
    tracker1.track('rematch_click', { mode: 'pve' });

    expect(tracker1.getQueue()).toHaveLength(2);
    expect(storage.store.has(TELEMETRY_QUEUE_STORAGE_KEY)).toBe(true);

    const tracker2 = createTelemetryTracker({
      storage,
      transport,
      isOnline: () => false,
    });
    const hydrated = tracker2.getQueue();
    expect(hydrated).toHaveLength(2);
    expect(hydrated[0]?.event_name).toBe('match_start');
    expect(hydrated[1]?.event_name).toBe('rematch_click');

    tracker1.dispose();
    tracker2.dispose();
  });

  it('caps the persistent buffer at 50 events dropping oldest first', () => {
    const storage = createMemoryStorage();
    const transport = vi.fn<TelemetryTransport>(async () => ({ ok: true }));
    const tracker = createTelemetryTracker({
      storage,
      transport,
      isOnline: () => false,
    });

    for (let i = 0; i < 65; i += 1) {
      tracker.track('rematch_click', { seq: i });
    }

    const queue = tracker.getQueue();
    expect(queue).toHaveLength(TELEMETRY_MAX_BUFFER);
    expect(queue[0]?.payload.seq).toBe(15);
    expect(queue[TELEMETRY_MAX_BUFFER - 1]?.payload.seq).toBe(64);
    expect(transport).not.toHaveBeenCalled();

    tracker.dispose();
  });

  it('flushes automatically in batches when reaching 10 events', async () => {
    const storage = createMemoryStorage();
    const sent: Array<{ batch: readonly TelemetryEventRecord[]; keepalive: boolean }> = [];
    const transport = vi.fn<TelemetryTransport>(async (batch, opts) => {
      sent.push({ batch, keepalive: opts.keepalive });
      return { ok: true };
    });

    const tracker = createTelemetryTracker({
      storage,
      transport,
      isOnline: () => true,
    });

    for (let i = 0; i < TELEMETRY_BATCH_SIZE - 1; i += 1) {
      tracker.track('rematch_click', { seq: i });
    }
    expect(transport).not.toHaveBeenCalled();
    expect(tracker.getQueue()).toHaveLength(9);

    tracker.track('rematch_click', { seq: 9 });
    await Promise.resolve();
    await Promise.resolve();

    expect(transport).toHaveBeenCalledTimes(1);
    expect(sent[0]?.batch).toHaveLength(TELEMETRY_BATCH_SIZE);
    expect(sent[0]?.keepalive).toBe(false);
    expect(tracker.getQueue()).toHaveLength(0);

    tracker.dispose();
  });

  it('flushes periodically every 20 seconds', async () => {
    vi.useFakeTimers();
    const storage = createMemoryStorage();
    const doc = createMockDocument();
    const win = createMockWindow();
    const transport = vi.fn<TelemetryTransport>(async () => ({ ok: true }));

    const tracker = createTelemetryTracker({
      storage,
      transport,
      documentRef: doc,
      windowRef: win,
      navigatorRef: { onLine: true, language: 'es-AR' },
      isOnline: () => true,
    });

    tracker.start();
    expect(tracker.getQueue()).toHaveLength(1);
    expect(transport).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(TELEMETRY_FLUSH_INTERVAL_MS);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(tracker.getQueue()).toHaveLength(0);

    tracker.dispose();
  });

  it('flushes with keepalive=true and records close timestamp on visibilitychange hidden', async () => {
    const storage = createMemoryStorage();
    const doc = createMockDocument();
    const win = createMockWindow();
    let nowMs = 1_700_000_100_000;
    const calls: Array<{ size: number; keepalive: boolean }> = [];
    const transport = vi.fn<TelemetryTransport>(async (batch, opts) => {
      calls.push({ size: batch.length, keepalive: opts.keepalive });
      return { ok: true };
    });

    const tracker = createTelemetryTracker({
      storage,
      transport,
      documentRef: doc,
      windowRef: win,
      navigatorRef: { onLine: true, language: 'es-AR' },
      now: () => nowMs,
      isOnline: () => true,
    });

    tracker.start();
    nowMs += 5_000;
    doc.triggerVisibility('hidden');
    await Promise.resolve();
    await Promise.resolve();

    expect(calls).toEqual([{ size: 1, keepalive: true }]);
    expect(storage.store.get(TELEMETRY_LAST_CLOSE_STORAGE_KEY)).toBe(String(nowMs));
    expect(tracker.getQueue()).toHaveLength(0);

    tracker.dispose();
    expect(doc.listenerCount()).toBe(0);
    expect(win.listenerCount()).toBe(0);
  });

  it('retains retryable failed batches (5xx/network) and drops permanent 4xx batches', async () => {
    const storage = createMemoryStorage();
    let nextResult: TelemetryFlushResult = { ok: false, retryable: true, status: 503 };
    const transport = vi.fn<TelemetryTransport>(async () => nextResult);

    const tracker = createTelemetryTracker({
      storage,
      transport,
      isOnline: () => true,
    });

    tracker.track('match_start', { mode: 'pve' });
    await tracker.flush();
    expect(tracker.getQueue()).toHaveLength(1);

    nextResult = { ok: false, retryable: false, status: 400 };
    await tracker.flush();
    expect(tracker.getQueue()).toHaveLength(0);

    tracker.dispose();
  });

  it('truncates oversized payloads to stay within the 4 KB DB limit', () => {
    const huge = {
      okKey: 'small',
      bigBlob: 'x'.repeat(TELEMETRY_MAX_PAYLOAD_BYTES + 2000),
    };
    const sanitized = sanitizeTelemetryPayload(huge);
    const bytes = new TextEncoder().encode(JSON.stringify(sanitized)).byteLength;
    expect(bytes).toBeLessThanOrEqual(TELEMETRY_MAX_PAYLOAD_BYTES);
    expect(sanitized._truncated).toBe(true);
    expect(sanitized.okKey).toBe('small');
  });

  it('tracks session_start, return_within_15m, match_start, match_end, and rematch_click via EventBus', async () => {
    const storage = createMemoryStorage();
    const doc = createMockDocument();
    const win = createMockWindow({
      innerWidth: 412,
      matchMedia: () => ({ matches: true }),
    });
    const bus = createAppEventBus();
    let nowMs = 1_700_000_000_000;

    // Simulate closing the app 5 minutes ago
    storage.setItem(TELEMETRY_LAST_CLOSE_STORAGE_KEY, String(nowMs - 5 * 60 * 1000));

    const tracker = createTelemetryTracker({
      storage,
      eventBus: bus,
      transport: null,
      documentRef: doc,
      windowRef: win,
      navigatorRef: { onLine: false, language: 'es-AR' },
      now: () => nowMs,
      isOnline: () => false,
    });

    tracker.start();

    bus.emit('match:start', {
      mode: 'tournament',
      botTier: 'dificil',
      matchId: 'm_1',
      playerCount: 2,
      targetScore: 30,
      withFlor: false,
    });
    bus.emit('match:end', {
      mode: 'tournament',
      botTier: 'dificil',
      matchId: 'm_1',
      result: 'win',
      playerScore: 30,
      opponentScore: 18,
      scoreMargin: 12,
      durationSec: 245,
      currentStreak: 4,
    });
    bus.emit('rematch:click', {
      mode: 'pve',
      source: 'match_over',
    });

    const events = tracker.getQueue();
    expect(events.map((e) => e.event_name)).toEqual([
      'session_start',
      'return_within_15m',
      'match_start',
      'match_end',
      'rematch_click',
    ]);

    expect(events[0]?.payload).toEqual({
      platform: 'pwa',
      screen_width: 412,
      language: 'es-AR',
    });
    expect(events[1]?.payload).toEqual({ elapsed_sec: 300 });
    expect(events[2]?.payload).toEqual({
      mode: 'tournament',
      bot_tier: 'dificil',
      player_count: 2,
      target_score: 30,
      with_flor: false,
    });
    expect(events[3]?.payload).toEqual({
      mode: 'tournament',
      bot_tier: 'dificil',
      resultado: 'win',
      margen_puntos: 12,
      duracion_seg: 245,
      racha_actual: 4,
    });
    expect(events[4]?.payload).toEqual({
      mode: 'pve',
      source: 'match_over',
    });

    // Previous close timestamp consumed once
    expect(storage.store.has(TELEMETRY_LAST_CLOSE_STORAGE_KEY)).toBe(false);

    // After dispose, EventBus emissions no longer enqueue
    tracker.dispose();
    bus.emit('rematch:click', { mode: 'pve', source: 'match_over' });
    expect(tracker.getQueue()).toHaveLength(5);
  });

  it('does not emit return_within_15m when returning after more than 15 minutes', () => {
    const storage = createMemoryStorage();
    const nowMs = 1_700_000_000_000;
    storage.setItem(TELEMETRY_LAST_CLOSE_STORAGE_KEY, String(nowMs - 16 * 60 * 1000));

    const tracker = createTelemetryTracker({
      storage,
      transport: null,
      isOnline: () => false,
      now: () => nowMs,
      documentRef: createMockDocument(),
      windowRef: createMockWindow(),
      navigatorRef: { onLine: false, language: 'es-AR' },
    });

    tracker.start();
    expect(tracker.getQueue().map((e) => e.event_name)).toEqual(['session_start']);
    tracker.dispose();
  });

  it('detects capacitor, pwa, and web platforms and tolerates throwing storage', () => {
    expect(
      detectTelemetryPlatform(
        createMockWindow({ Capacitor: { isNativePlatform: () => true } }),
        {},
      ),
    ).toBe('capacitor');
    expect(
      detectTelemetryPlatform(
        createMockWindow({ matchMedia: () => ({ matches: true }) }),
        {},
      ),
    ).toBe('pwa');
    expect(detectTelemetryPlatform(createMockWindow(), { standalone: true })).toBe('pwa');
    expect(
      detectTelemetryPlatform(
        createMockWindow({ matchMedia: () => ({ matches: false }) }),
        {},
      ),
    ).toBe('web');

    const tracker = createTelemetryTracker({
      storage: createThrowingStorage(),
      transport: null,
      isOnline: () => false,
    });
    tracker.track('rematch_click', { ok: true });
    expect(tracker.getQueue()).toHaveLength(1);
    tracker.dispose();
  });
});
