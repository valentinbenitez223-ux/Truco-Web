import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { parseSupabaseEnv } from '../ui/online-url.js';

export interface AnonymousAuthSession {
  readonly userId: string;
  readonly accessToken: string;
}

export interface SupabaseAuthSessionData {
  readonly access_token?: string;
  readonly expires_at?: number;
  readonly user?: {
    readonly id?: string;
  } | null;
}

export interface SupabaseAuthLike {
  getSession(): Promise<{
    data: { session: SupabaseAuthSessionData | null };
    error: { message: string } | null;
  }>;
  refreshSession?(): Promise<{
    data: { session: SupabaseAuthSessionData | null };
    error: { message: string } | null;
  }>;
  signInAnonymously(): Promise<{
    data: { session: SupabaseAuthSessionData | null; user?: { id?: string } | null };
    error: { message: string } | null;
  }>;
}

export interface SupabaseAuthClientCapable {
  readonly auth: SupabaseAuthLike;
  readonly realtime?: {
    setAuth?: (token: string | null) => unknown;
  };
}

interface SafeStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function createSafeAuthStorage(): SafeStorageLike {
  const memoryFallback = new Map<string, string>();
  return {
    getItem(key: string): string | null {
      try {
        if (typeof localStorage !== 'undefined') {
          return localStorage.getItem(key);
        }
      } catch {
        // Fallback for Safari Private Mode / restricted storage
      }
      return memoryFallback.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(key, value);
          return;
        }
      } catch {
        // Fallback for Safari Private Mode / restricted storage
      }
      memoryFallback.set(key, value);
    },
    removeItem(key: string): void {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.removeItem(key);
          return;
        }
      } catch {
        // Ignore storage errors
      }
      memoryFallback.delete(key);
    },
  };
}

let cachedClient: SupabaseClient | null = null;
let cachedConfigKey: string | null = null;
let inflightSessionPromise: Promise<AnonymousAuthSession> | null = null;

export function isOnlineConfigured(
  envOverride?: Readonly<Record<string, unknown>>,
): boolean {
  return parseSupabaseEnv(envOverride) !== null;
}

export function getSupabaseClient(
  envOverride?: Readonly<Record<string, unknown>>,
): SupabaseClient | null {
  const config = parseSupabaseEnv(envOverride);
  if (!config) {
    return null;
  }
  const key = `${config.url}::${config.anonKey}`;
  if (!cachedClient || cachedConfigKey !== key) {
    cachedClient = createClient(config.url, config.anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        storage: createSafeAuthStorage(),
      },
    });
    cachedConfigKey = key;
  }
  return cachedClient;
}

function extractValidSession(
  session: SupabaseAuthSessionData | null | undefined,
): AnonymousAuthSession | null {
  if (!session || typeof session.access_token !== 'string' || !session.access_token) {
    return null;
  }
  const userId = session.user?.id;
  if (typeof userId !== 'string' || !userId) {
    return null;
  }
  return {
    userId: userId.toLowerCase(),
    accessToken: session.access_token,
  };
}

function isSessionExpiredOrExpiring(session: SupabaseAuthSessionData | null | undefined): boolean {
  if (!session || typeof session.expires_at !== 'number') {
    return false;
  }
  return session.expires_at * 1000 <= Date.now() + 30_000;
}

async function resolveAnonymousSession(
  client: SupabaseAuthClientCapable,
): Promise<AnonymousAuthSession> {
  const current = await client.auth.getSession();
  const existingSession = current.data?.session ?? null;
  const extracted = extractValidSession(existingSession);

  if (extracted) {
    if (!isSessionExpiredOrExpiring(existingSession)) {
      client.realtime?.setAuth?.(extracted.accessToken);
      return extracted;
    }
    if (typeof client.auth.refreshSession === 'function') {
      try {
        const refreshed = await client.auth.refreshSession();
        const refreshedExtracted = extractValidSession(refreshed.data?.session);
        if (refreshedExtracted) {
          client.realtime?.setAuth?.(refreshedExtracted.accessToken);
          return refreshedExtracted;
        }
      } catch {
        // Fall through to fresh anonymous sign-in
      }
    }
  }

  const anonRes = await client.auth.signInAnonymously();
  const anonSession = extractValidSession(anonRes.data?.session);
  if (anonRes.error || !anonSession) {
    throw new Error(
      anonRes.error?.message || 'No se pudo iniciar la sesión anónima en Supabase.',
    );
  }
  client.realtime?.setAuth?.(anonSession.accessToken);
  return anonSession;
}

export async function ensureAnonymousSession(
  clientOverride?: SupabaseAuthClientCapable | null,
): Promise<AnonymousAuthSession> {
  if (clientOverride !== undefined) {
    if (!clientOverride) {
      throw new Error('El modo online no está configurado.');
    }
    return resolveAnonymousSession(clientOverride);
  }

  const client = getSupabaseClient();
  if (!client) {
    throw new Error('El modo online no está configurado.');
  }

  if (!inflightSessionPromise) {
    inflightSessionPromise = resolveAnonymousSession(client).finally(() => {
      inflightSessionPromise = null;
    });
  }
  return inflightSessionPromise;
}

export function resetSupabaseClientForTests(): void {
  cachedClient = null;
  cachedConfigKey = null;
  inflightSessionPromise = null;
}
