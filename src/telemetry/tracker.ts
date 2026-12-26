import type { AppEventBus } from '../events/app-events.js';
import type { KeyValueStorageLike } from '../config/remoteTraits.js';
import { getSupabaseClient } from '../transport/supabase-client.js';
import { parseSupabaseEnv } from '../ui/online-url.js';

export const TELEMETRY_QUEUE_STORAGE_KEY = 'truco_telemetry_queue_v1';
export const TELEMETRY_LAST_CLOSE_STORAGE_KEY = 'truco_telemetry_last_close_ts_v1';
export const TELEMETRY_MAX_BUFFER = 50;
export const TELEMETRY_BATCH_SIZE = 10;
export const TELEMETRY_FLUSH_INTERVAL_MS = 20_000;
export const TELEMETRY_MAX_PAYLOAD_BYTES = 4096;
export const TELEMETRY_KEEPALIVE_MAX_BYTES = 56 * 1024;
export const TELEMETRY_RETURN_WINDOW_MS = 15 * 60 * 1000;

export type TelemetryPlatform = 'web' | 'pwa' | 'capacitor';

export type TelemetryEventName =
  | 'session_start'
  | 'match_start'
  | 'match_end'
  | 'rematch_click'
  | 'return_within_15m'
  | 'dda_adjustment'
  | 'churn_rescue_triggered'
  | 'ad_offer_shown'
  | 'ad_started'
  | 'ad_completed'
  | 'ad_dismissed'
  | 'ad_failed';

export interface TelemetryEventRecord {
  readonly id: string;
  readonly user_id: string | null;
  readonly session_id: string;
  readonly event_name: TelemetryEventName;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly client_ts: string;
}

export type TelemetryFlushResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly retryable: boolean; readonly status?: number };

export type TelemetryTransport = (
  batch: readonly TelemetryEventRecord[],
  options: { readonly keepalive: boolean },
) => Promise<TelemetryFlushResult>;

export interface TelemetryDocumentLike {
  readonly visibilityState: string;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface TelemetryWindowLike {
  readonly innerWidth?: number;
  readonly Capacitor?: { readonly isNativePlatform?: () => boolean } | unknown;
  matchMedia?: (query: string) => { readonly matches: boolean };
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface TelemetryNavigatorLike {
  readonly onLine?: boolean;
  readonly language?: string;
  readonly standalone?: boolean;
}

export interface TelemetryTrackerOptions {
  readonly storage?: KeyValueStorageLike | null;
  readonly eventBus?: AppEventBus | null;
  readonly transport?: TelemetryTransport | null;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
  readonly isOnline?: () => boolean;
  readonly getSessionId?: () => string;
  readonly maxBufferSize?: number;
  readonly batchSize?: number;
  readonly flushIntervalMs?: number;
  readonly documentRef?: TelemetryDocumentLike | null;
  readonly windowRef?: TelemetryWindowLike | null;
  readonly navigatorRef?: TelemetryNavigatorLike | null;
}

export interface TelemetryTracker {
  readonly sessionId: string;
  start(): void;
  track(eventName: TelemetryEventName, payload?: Record<string, unknown>): TelemetryEventRecord;
  flush(options?: { readonly keepalive?: boolean }): Promise<void>;
  getQueue(): readonly TelemetryEventRecord[];
  dispose(): void;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_EVENT_NAMES = new Set<string>([
  'session_start',
  'match_start',
  'match_end',
  'rematch_click',
  'return_within_15m',
  'dda_adjustment',
  'churn_rescue_triggered',
  'ad_offer_shown',
  'ad_started',
  'ad_completed',
  'ad_dismissed',
  'ad_failed',
]);

const textEncoder = new TextEncoder();

function byteLength(text: string): number {
  return textEncoder.encode(text).byteLength;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function generateUuidV4(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // Fallback below
  }
  const bytes = new Uint8Array(16);
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < 16; i += 1) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
  } catch {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function sanitizeTelemetryPayload(
  raw: unknown,
  maxBytes = TELEMETRY_MAX_PAYLOAD_BYTES,
): Readonly<Record<string, unknown>> {
  if (!isRecord(raw)) {
    return {};
  }

  let normalized: Record<string, unknown>;
  try {
    const serialized = JSON.stringify(raw);
    if (serialized === undefined) {
      return {};
    }
    if (byteLength(serialized) <= maxBytes) {
      return JSON.parse(serialized) as Record<string, unknown>;
    }
    normalized = JSON.parse(serialized) as Record<string, unknown>;
  } catch {
    return {};
  }

  const keys = Object.keys(normalized);
  const trimmed: Record<string, unknown> = { ...normalized };
  for (let i = keys.length - 1; i >= 0; i -= 1) {
    const key = keys[i]!;
    delete trimmed[key];
    trimmed._truncated = true;
    try {
      if (byteLength(JSON.stringify(trimmed)) <= maxBytes) {
        return trimmed;
      }
    } catch {
      return { _truncated: true };
    }
  }

  return { _truncated: true };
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
    // Fallback below
  }
  return createMemoryStorage();
}

function safeGetItem(
  primary: KeyValueStorageLike | null,
  fallback: KeyValueStorageLike,
  key: string,
): string | null {
  if (primary) {
    try {
      return primary.getItem(key);
    } catch {
      // Fall through to memory storage
    }
  }
  return fallback.getItem(key);
}

function safeSetItem(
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
      // Fall through to memory storage
    }
  }
  fallback.setItem(key, value);
}

function safeRemoveItem(
  primary: KeyValueStorageLike | null,
  fallback: KeyValueStorageLike,
  key: string,
): void {
  if (primary) {
    try {
      primary.removeItem(key);
    } catch {
      // Ignore private-mode errors
    }
  }
  fallback.removeItem(key);
}

function isValidPersistedEvent(item: unknown): item is TelemetryEventRecord {
  if (!isRecord(item)) {
    return false;
  }
  if (typeof item.id !== 'string' || !UUID_REGEX.test(item.id)) {
    return false;
  }
  if (item.user_id !== null && typeof item.user_id !== 'string') {
    return false;
  }
  if (typeof item.session_id !== 'string' || item.session_id.length < 8) {
    return false;
  }
  if (typeof item.event_name !== 'string' || !VALID_EVENT_NAMES.has(item.event_name)) {
    return false;
  }
  if (!isRecord(item.payload)) {
    return false;
  }
  if (typeof item.client_ts !== 'string' || item.client_ts.length === 0) {
    return false;
  }
  return true;
}

export function detectTelemetryPlatform(
  windowRef?: TelemetryWindowLike | null,
  navigatorRef?: TelemetryNavigatorLike | null,
): TelemetryPlatform {
  const win =
    windowRef !== undefined
      ? windowRef
      : typeof window !== 'undefined'
        ? (window as unknown as TelemetryWindowLike)
        : null;
  const nav =
    navigatorRef !== undefined
      ? navigatorRef
      : typeof navigator !== 'undefined'
        ? (navigator as unknown as TelemetryNavigatorLike)
        : null;

  if (win && win.Capacitor !== undefined) {
    const cap = win.Capacitor as { isNativePlatform?: () => boolean };
    if (typeof cap?.isNativePlatform === 'function') {
      try {
        if (cap.isNativePlatform()) {
          return 'capacitor';
        }
      } catch {
        // Ignore bridge errors
      }
    } else if (cap) {
      return 'capacitor';
    }
  }

  if (nav && nav.standalone === true) {
    return 'pwa';
  }

  if (win && typeof win.matchMedia === 'function') {
    try {
      if (win.matchMedia('(display-mode: standalone)').matches) {
        return 'pwa';
      }
    } catch {
      // Ignore matchMedia errors
    }
  }

  return 'web';
}

function defaultSupabaseTelemetryTransport(fetchImpl?: typeof fetch): TelemetryTransport {
  let cachedAuth: { readonly userId: string; readonly accessToken: string } | null = null;
  let authRefreshInFlight: Promise<void> | null = null;

  function refreshCachedAuthPassively(): void {
    if (authRefreshInFlight) {
      return;
    }
    const client = getSupabaseClient();
    if (!client) {
      return;
    }
    authRefreshInFlight = client.auth
      .getSession()
      .then((res) => {
        const session = res.data?.session;
        if (
          session &&
          typeof session.access_token === 'string' &&
          session.access_token.length > 0 &&
          typeof session.user?.id === 'string' &&
          session.user.id.length > 0
        ) {
          cachedAuth = {
            userId: session.user.id.toLowerCase(),
            accessToken: session.access_token,
          };
        } else {
          cachedAuth = null;
        }
      })
      .catch(() => {
        // Keep anonymous mode silently
      })
      .finally(() => {
        authRefreshInFlight = null;
      });
  }

  return async (batch, options) => {
    const env = parseSupabaseEnv();
    const doFetch = fetchImpl ?? (typeof fetch === 'function' ? fetch : null);
    if (!env || !doFetch) {
      return { ok: false, retryable: true };
    }

    refreshCachedAuthPassively();
    const activeAuth = cachedAuth;
    const bearer = activeAuth?.accessToken ?? env.anonKey;
    const rows = batch.map((item) => ({
      ...item,
      user_id: activeAuth ? activeAuth.userId : null,
    }));

    try {
      const response = await doFetch(`${env.url}/rest/v1/telemetry_events`, {
        method: 'POST',
        headers: {
          apikey: env.anonKey,
          Authorization: `Bearer ${bearer}`,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        },
        body: JSON.stringify(rows),
        keepalive: options.keepalive,
      });

      if (response.ok) {
        return { ok: true };
      }

      // Retry transient/rate-limit errors; drop permanently rejected 4xx batches
      const retryable = response.status === 429 || response.status >= 500;
      return { ok: false, retryable, status: response.status };
    } catch {
      return { ok: false, retryable: true };
    }
  };
}

function selectBatchForKeepalive(
  events: readonly TelemetryEventRecord[],
  maxBytes: number,
): { readonly batch: TelemetryEventRecord[]; readonly count: number } {
  const batch: TelemetryEventRecord[] = [];
  for (let i = 0; i < events.length; i += 1) {
    const candidate = events[i]!;
    const next = [...batch, candidate];
    if (byteLength(JSON.stringify(next)) > maxBytes && batch.length > 0) {
      break;
    }
    batch.push(candidate);
  }
  return { batch, count: batch.length };
}

export function createTelemetryTracker(
  options: TelemetryTrackerOptions = {},
): TelemetryTracker {
  const memoryFallback = createMemoryStorage();
  const storage = options.storage !== undefined ? options.storage : resolveDefaultStorage();
  const eventBus = options.eventBus ?? null;
  const now = options.now ?? (() => Date.now());
  const maxBufferSize = Math.max(1, options.maxBufferSize ?? TELEMETRY_MAX_BUFFER);
  const batchSize = Math.max(1, options.batchSize ?? TELEMETRY_BATCH_SIZE);
  const flushIntervalMs = Math.max(1_000, options.flushIntervalMs ?? TELEMETRY_FLUSH_INTERVAL_MS);

  const documentRef =
    options.documentRef !== undefined
      ? options.documentRef
      : typeof document !== 'undefined'
        ? (document as unknown as TelemetryDocumentLike)
        : null;
  const windowRef =
    options.windowRef !== undefined
      ? options.windowRef
      : typeof window !== 'undefined'
        ? (window as unknown as TelemetryWindowLike)
        : null;
  const navigatorRef =
    options.navigatorRef !== undefined
      ? options.navigatorRef
      : typeof navigator !== 'undefined'
        ? (navigator as unknown as TelemetryNavigatorLike)
        : null;

  const isOnline =
    options.isOnline ??
    (() => (navigatorRef && typeof navigatorRef.onLine === 'boolean' ? navigatorRef.onLine : true));

  const transport: TelemetryTransport | null =
    options.transport !== undefined
      ? options.transport
      : defaultSupabaseTelemetryTransport(options.fetchImpl);

  const sessionId = options.getSessionId ? options.getSessionId() : generateUuidV4();

  let queue: TelemetryEventRecord[] = loadQueue();
  let started = false;
  let disposed = false;
  let flushIntervalId: ReturnType<typeof setInterval> | null = null;
  let flushInFlight: Promise<void> | null = null;
  let unsubscribers: Array<() => void> = [];

  function loadQueue(): TelemetryEventRecord[] {
    const raw = safeGetItem(storage, memoryFallback, TELEMETRY_QUEUE_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) {
        return [];
      }
      return parsed.filter(isValidPersistedEvent).slice(-maxBufferSize);
    } catch {
      return [];
    }
  }

  function persistQueue(): void {
    safeSetItem(storage, memoryFallback, TELEMETRY_QUEUE_STORAGE_KEY, JSON.stringify(queue));
  }

  function trimQueue(): void {
    if (queue.length > maxBufferSize) {
      queue = queue.slice(-maxBufferSize);
    }
  }

  function track(
    eventName: TelemetryEventName,
    payload: Record<string, unknown> = {},
  ): TelemetryEventRecord {
    const record: TelemetryEventRecord = {
      id: generateUuidV4(),
      user_id: null,
      session_id: sessionId,
      event_name: eventName,
      payload: sanitizeTelemetryPayload(payload),
      client_ts: new Date(now()).toISOString(),
    };

    if (disposed) {
      return record;
    }

    queue.push(record);
    trimQueue();
    persistQueue();

    if (queue.length >= batchSize) {
      void flush({ keepalive: false });
    }

    return record;
  }

  async function sendBatch(
    batch: readonly TelemetryEventRecord[],
    keepalive: boolean,
  ): Promise<void> {
    if (!transport || batch.length === 0) {
      return;
    }

    let result: TelemetryFlushResult;
    try {
      result = await transport(batch, { keepalive });
    } catch {
      result = { ok: false, retryable: true };
    }

    if (!result.ok && result.retryable) {
      queue = [...batch, ...queue];
      trimQueue();
      persistQueue();
    }
  }

  async function flush(flushOptions?: { readonly keepalive?: boolean }): Promise<void> {
    const keepalive = flushOptions?.keepalive === true;
    if (queue.length === 0 || !isOnline() || !transport) {
      return;
    }

    if (!keepalive && flushInFlight) {
      return flushInFlight;
    }

    let batch: TelemetryEventRecord[];
    if (keepalive) {
      const candidates = queue.slice(0, batchSize);
      const selected = selectBatchForKeepalive(candidates, TELEMETRY_KEEPALIVE_MAX_BYTES);
      batch = selected.batch;
      queue = queue.slice(selected.count);
    } else {
      batch = queue.slice(0, batchSize);
      queue = queue.slice(batch.length);
    }

    persistQueue();

    const sendPromise = sendBatch(batch, keepalive);
    if (!keepalive) {
      flushInFlight = sendPromise.finally(() => {
        flushInFlight = null;
      });
      await flushInFlight;
    } else {
      await sendPromise;
    }
  }

  function recordSessionCloseAndFlush(): void {
    safeSetItem(storage, memoryFallback, TELEMETRY_LAST_CLOSE_STORAGE_KEY, String(now()));
    void flush({ keepalive: true });
  }

  const handleVisibilityChange = (): void => {
    if (documentRef?.visibilityState === 'hidden') {
      recordSessionCloseAndFlush();
    }
  };

  const handlePageHide = (): void => {
    recordSessionCloseAndFlush();
  };

  function evaluateReturnWithin15m(): void {
    const rawLastClose = safeGetItem(storage, memoryFallback, TELEMETRY_LAST_CLOSE_STORAGE_KEY);
    if (!rawLastClose) {
      return;
    }
    safeRemoveItem(storage, memoryFallback, TELEMETRY_LAST_CLOSE_STORAGE_KEY);
    const lastCloseTs = Number(rawLastClose);
    if (!Number.isFinite(lastCloseTs) || lastCloseTs <= 0) {
      return;
    }
    const elapsedMs = now() - lastCloseTs;
    if (elapsedMs >= 0 && elapsedMs <= TELEMETRY_RETURN_WINDOW_MS) {
      track('return_within_15m', {
        elapsed_sec: Math.round(elapsedMs / 1000),
      });
    }
  }

  function start(): void {
    if (started || disposed) {
      return;
    }
    started = true;

    const platform = detectTelemetryPlatform(windowRef, navigatorRef);
    const screenWidth =
      windowRef && typeof windowRef.innerWidth === 'number' && Number.isFinite(windowRef.innerWidth)
        ? Math.max(0, Math.round(windowRef.innerWidth))
        : 0;
    const language =
      navigatorRef && typeof navigatorRef.language === 'string' && navigatorRef.language.trim()
        ? navigatorRef.language.trim()
        : 'unknown';

    track('session_start', {
      platform,
      screen_width: screenWidth,
      language,
    });

    evaluateReturnWithin15m();

    flushIntervalId = setInterval(() => {
      void flush({ keepalive: false });
    }, flushIntervalMs);

    if (documentRef) {
      documentRef.addEventListener('visibilitychange', handleVisibilityChange);
    }
    if (windowRef) {
      windowRef.addEventListener('pagehide', handlePageHide);
    }

    if (eventBus) {
      unsubscribers.push(
        eventBus.on('match:start', (payload) => {
          track('match_start', {
            mode: payload.mode,
            bot_tier: payload.botTier,
            player_count: payload.playerCount,
            target_score: payload.targetScore,
            with_flor: payload.withFlor,
          });
        }),
      );
      unsubscribers.push(
        eventBus.on('match:end', (payload) => {
          track('match_end', {
            mode: payload.mode,
            bot_tier: payload.botTier,
            resultado: payload.result,
            margen_puntos: payload.scoreMargin,
            duracion_seg: payload.durationSec,
            racha_actual: payload.currentStreak,
          });
        }),
      );
      unsubscribers.push(
        eventBus.on('rematch:click', (payload) => {
          track('rematch_click', {
            mode: payload.mode,
            source: payload.source,
          });
        }),
      );
      unsubscribers.push(
        eventBus.on('dda:adjustment', (payload) => {
          track('dda_adjustment', {
            base_tier: payload.baseTier,
            effective_tier: payload.effectiveTier,
            reason: payload.reason,
          });
        }),
      );
      unsubscribers.push(
        eventBus.on('churn:rescue_triggered', (payload) => {
          track('churn_rescue_triggered', {
            suppress_interstitials: payload.suppressInterstitials,
            grant_free_second_chance: payload.grantFreeSecondChance,
            reason: payload.reason,
            current_loss_streak: payload.currentLossStreak,
            inactive_days: payload.inactiveDays,
          });
        }),
      );
      unsubscribers.push(
        eventBus.on('ad:offer_shown', (payload) => {
          track('ad_offer_shown', {
            placement: payload.placement,
            format: payload.format,
          });
        }),
      );
      unsubscribers.push(
        eventBus.on('ad:started', (payload) => {
          track('ad_started', {
            placement: payload.placement,
            format: payload.format,
            provider: payload.provider,
          });
        }),
      );
      unsubscribers.push(
        eventBus.on('ad:completed', (payload) => {
          track('ad_completed', {
            placement: payload.placement,
            format: payload.format,
            provider: payload.provider,
            ...(payload.ecpmEstimate !== undefined ? { ecpm_estimate: payload.ecpmEstimate } : {}),
          });
        }),
      );
      unsubscribers.push(
        eventBus.on('ad:dismissed', (payload) => {
          track('ad_dismissed', {
            placement: payload.placement,
            format: payload.format,
            provider: payload.provider,
          });
        }),
      );
      unsubscribers.push(
        eventBus.on('ad:failed', (payload) => {
          track('ad_failed', {
            placement: payload.placement,
            format: payload.format,
            provider: payload.provider,
            reason: payload.reason,
          });
        }),
      );
    }
  }

  function getQueue(): readonly TelemetryEventRecord[] {
    return queue.slice();
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    if (flushIntervalId !== null) {
      clearInterval(flushIntervalId);
      flushIntervalId = null;
    }
    if (documentRef) {
      documentRef.removeEventListener('visibilitychange', handleVisibilityChange);
    }
    if (windowRef) {
      windowRef.removeEventListener('pagehide', handlePageHide);
    }
    for (const unsub of unsubscribers) {
      unsub();
    }
    unsubscribers = [];
  }

  return {
    sessionId,
    start,
    track,
    flush,
    getQueue,
    dispose,
  };
}
