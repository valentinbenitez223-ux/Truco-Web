export const ACTIVE_ONLINE_ROOM_STORAGE_KEY = 'truco_active_online_room';
export const ACTIVE_ONLINE_COMPETITION_STORAGE_KEY = 'truco_active_online_competition';

const PLACEHOLDER_URL = 'https://your-project-ref.supabase.co';
const PLACEHOLDER_KEY = 'your-supabase-anon-key';
const ROOM_CODE_REGEX = /^[A-HJ-NP-Z2-9]{4}$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface SupabaseEnvConfig {
  readonly url: string;
  readonly anonKey: string;
}

export interface SavedOnlineRoomSession {
  readonly roomCode: string;
  readonly roomId: string;
}

export interface SavedOnlineCompetitionSession {
  readonly kind: 'tournament' | 'league';
  readonly id: string;
  readonly code: string;
}

export type SessionStorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function parseSupabaseEnv(
  envOverride?: Readonly<Record<string, unknown>>,
): SupabaseEnvConfig | null {
  const rawUrl = envOverride
    ? envOverride.VITE_SUPABASE_URL
    : typeof import.meta !== 'undefined' && import.meta.env
      ? import.meta.env.VITE_SUPABASE_URL
      : undefined;
  const rawKey = envOverride
    ? envOverride.VITE_SUPABASE_ANON_KEY
    : typeof import.meta !== 'undefined' && import.meta.env
      ? import.meta.env.VITE_SUPABASE_ANON_KEY
      : undefined;

  if (typeof rawUrl !== 'string' || typeof rawKey !== 'string') {
    return null;
  }

  const url = rawUrl.trim().replace(/\/+$/, '');
  const anonKey = rawKey.trim();
  if (!url || !anonKey || url === PLACEHOLDER_URL || anonKey === PLACEHOLDER_KEY) {
    return null;
  }

  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
  } catch {
    return null;
  }

  return { url, anonKey };
}

export function hasSupabaseEnvConfigured(
  envOverride?: Readonly<Record<string, unknown>>,
): boolean {
  return parseSupabaseEnv(envOverride) !== null;
}

function parseCodeQueryParam(search: string, paramName: string): string | null {
  if (typeof search !== 'string') {
    return null;
  }
  const trimmed = search.trim();
  if (!trimmed) {
    return null;
  }
  const qIndex = trimmed.indexOf('?');
  const queryStr = qIndex >= 0 ? trimmed.slice(qIndex + 1) : trimmed;
  if (!queryStr) {
    return null;
  }
  const params = new URLSearchParams(queryStr);
  const raw = params.get(paramName);
  if (!raw) {
    return null;
  }
  const normalized = raw.trim().toUpperCase();
  return ROOM_CODE_REGEX.test(normalized) ? normalized : null;
}

export function parseSalaQueryParam(search: string): string | null {
  return parseCodeQueryParam(search, 'sala');
}

export function parseTorneoQueryParam(search: string): string | null {
  return parseCodeQueryParam(search, 'torneo');
}

export function parseLigaQueryParam(search: string): string | null {
  return parseCodeQueryParam(search, 'liga');
}

export function sanitizeRoomCodeDraft(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-HJ-NP-Z2-9]/g, '')
    .slice(0, 4);
}

function resolveSessionStorage(
  storage?: SessionStorageLike | null,
): SessionStorageLike | null {
  if (storage !== undefined) {
    return storage;
  }
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

export function readSavedOnlineRoomSession(
  storage?: SessionStorageLike | null,
): SavedOnlineRoomSession | null {
  const store = resolveSessionStorage(storage);
  if (!store) {
    return null;
  }
  try {
    const raw = store.getItem(ACTIVE_ONLINE_ROOM_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object') {
      return null;
    }
    const roomCode =
      typeof parsed.roomCode === 'string' ? parsed.roomCode.trim().toUpperCase() : '';
    const roomId = typeof parsed.roomId === 'string' ? parsed.roomId.trim().toLowerCase() : '';
    if (!ROOM_CODE_REGEX.test(roomCode) || !UUID_REGEX.test(roomId)) {
      return null;
    }
    return { roomCode, roomId };
  } catch {
    return null;
  }
}

export function writeSavedOnlineRoomSession(
  session: SavedOnlineRoomSession,
  storage?: SessionStorageLike | null,
): void {
  const store = resolveSessionStorage(storage);
  if (!store) {
    return;
  }
  const roomCode = session.roomCode.trim().toUpperCase();
  const roomId = session.roomId.trim().toLowerCase();
  if (!ROOM_CODE_REGEX.test(roomCode) || !UUID_REGEX.test(roomId)) {
    return;
  }
  try {
    store.setItem(ACTIVE_ONLINE_ROOM_STORAGE_KEY, JSON.stringify({ roomCode, roomId }));
  } catch {
    // Ignore storage quota or private mode errors cleanly
  }
}

export function clearSavedOnlineRoomSession(storage?: SessionStorageLike | null): void {
  const store = resolveSessionStorage(storage);
  if (!store) {
    return;
  }
  try {
    store.removeItem(ACTIVE_ONLINE_ROOM_STORAGE_KEY);
  } catch {
    // Ignore private mode errors cleanly
  }
}

export function readSavedOnlineCompetition(
  storage?: SessionStorageLike | null,
): SavedOnlineCompetitionSession | null {
  const store = resolveSessionStorage(storage);
  if (!store) {
    return null;
  }
  try {
    const raw = store.getItem(ACTIVE_ONLINE_COMPETITION_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object') {
      return null;
    }
    const kind = parsed.kind === 'tournament' || parsed.kind === 'league' ? parsed.kind : null;
    const id = typeof parsed.id === 'string' ? parsed.id.trim().toLowerCase() : '';
    const code = typeof parsed.code === 'string' ? parsed.code.trim().toUpperCase() : '';
    if (!kind || !UUID_REGEX.test(id) || !ROOM_CODE_REGEX.test(code)) {
      return null;
    }
    return { kind, id, code };
  } catch {
    return null;
  }
}

export function writeSavedOnlineCompetition(
  session: SavedOnlineCompetitionSession,
  storage?: SessionStorageLike | null,
): void {
  const store = resolveSessionStorage(storage);
  if (!store) {
    return;
  }
  const id = session.id.trim().toLowerCase();
  const code = session.code.trim().toUpperCase();
  if (!UUID_REGEX.test(id) || !ROOM_CODE_REGEX.test(code)) {
    return;
  }
  try {
    store.setItem(
      ACTIVE_ONLINE_COMPETITION_STORAGE_KEY,
      JSON.stringify({ kind: session.kind, id, code }),
    );
  } catch {
    // Ignore storage quota or private mode errors cleanly
  }
}

export function clearSavedOnlineCompetition(storage?: SessionStorageLike | null): void {
  const store = resolveSessionStorage(storage);
  if (!store) {
    return;
  }
  try {
    store.removeItem(ACTIVE_ONLINE_COMPETITION_STORAGE_KEY);
  } catch {
    // Ignore private mode errors cleanly
  }
}

export function stripOnlineQueryParamsFromUrl(): void {
  if (typeof window === 'undefined' || !window.history || typeof window.history.replaceState !== 'function') {
    return;
  }
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('sala') && !url.searchParams.has('torneo') && !url.searchParams.has('liga')) {
      return;
    }
    url.searchParams.delete('sala');
    url.searchParams.delete('torneo');
    url.searchParams.delete('liga');
    const nextSearch = url.searchParams.toString();
    const nextUrl = `${url.pathname}${nextSearch ? `?${nextSearch}` : ''}${url.hash}`;
    window.history.replaceState(null, '', nextUrl);
  } catch {
    // Ignore invalid URL environments in tests
  }
}

export function stripSalaQueryParamFromUrl(): void {
  stripOnlineQueryParamsFromUrl();
}

export function buildRoomShareUrl(
  roomCode: string,
  loc?: { readonly origin: string; readonly pathname: string },
): string {
  const targetLoc =
    loc ??
    (typeof window !== 'undefined' && window.location
      ? { origin: window.location.origin, pathname: window.location.pathname }
      : { origin: 'https://truco.app', pathname: '/' });
  return `${targetLoc.origin}${targetLoc.pathname}?sala=${encodeURIComponent(roomCode.trim().toUpperCase())}`;
}

export function buildCompetitionShareUrl(
  kind: 'tournament' | 'league',
  code: string,
  loc?: { readonly origin: string; readonly pathname: string },
): string {
  const targetLoc =
    loc ??
    (typeof window !== 'undefined' && window.location
      ? { origin: window.location.origin, pathname: window.location.pathname }
      : { origin: 'https://truco.app', pathname: '/' });
  const param = kind === 'tournament' ? 'torneo' : 'liga';
  return `${targetLoc.origin}${targetLoc.pathname}?${param}=${encodeURIComponent(code.trim().toUpperCase())}`;
}
