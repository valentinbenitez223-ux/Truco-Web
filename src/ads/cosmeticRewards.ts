import type { KeyValueStorageLike } from '../config/remoteTraits.js';

export type CosmeticThemeId = 'bordeaux_club' | 'dorado_criollo';

export interface CosmeticThemeSpec {
  readonly id: CosmeticThemeId;
  readonly label: string;
  readonly offerLabel: string;
}

export const COSMETIC_UNLOCK_DURATION_MS = 60 * 60 * 1000;
export const COSMETIC_PREVIEW_STORAGE_KEY = 'truco_cosmetic_preview_v1';

export const COSMETIC_THEMES: Readonly<Record<CosmeticThemeId, CosmeticThemeSpec>> = {
  bordeaux_club: {
    id: 'bordeaux_club',
    label: 'Paño Club Porteño',
    offerLabel: 'Probar paño Club Porteño (1h)',
  },
  dorado_criollo: {
    id: 'dorado_criollo',
    label: 'Mazo Dorado Criollo',
    offerLabel: 'Probar mazo Dorado Criollo (1h)',
  },
};

export interface ActiveCosmeticUnlock {
  readonly themeId: CosmeticThemeId;
  readonly label: string;
  readonly expiresAt: number;
  readonly remainingMinutes: number;
}

export interface CosmeticPreviewStoreOptions {
  readonly storage?: KeyValueStorageLike | null;
  readonly storageKey?: string;
  readonly now?: () => number;
  readonly durationMs?: number;
}

export interface CosmeticPreviewStore {
  getActive(nowMs?: number): ActiveCosmeticUnlock | null;
  grantTemporaryUnlock(themeId: CosmeticThemeId, nowMs?: number): ActiveCosmeticUnlock;
  getNextOfferTheme(nowMs?: number): CosmeticThemeSpec;
  applyToDocument(doc?: Document | null, nowMs?: number): void;
  clear(): void;
}

interface PersistedCosmeticRecord {
  readonly themeId: CosmeticThemeId;
  readonly expiresAt: number;
}

function isCosmeticThemeId(value: unknown): value is CosmeticThemeId {
  return value === 'bordeaux_club' || value === 'dorado_criollo';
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

function safeRead(storage: KeyValueStorageLike | null, key: string): string | null {
  if (!storage) {
    return null;
  }
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function safeWrite(storage: KeyValueStorageLike | null, key: string, value: string): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(key, value);
  } catch {
    // Ignore quota or private mode errors
  }
}

function safeRemove(storage: KeyValueStorageLike | null, key: string): void {
  if (!storage) {
    return;
  }
  try {
    storage.removeItem(key);
  } catch {
    // Ignore private mode errors
  }
}

export function createCosmeticPreviewStore(
  options: CosmeticPreviewStoreOptions = {},
): CosmeticPreviewStore {
  const storage = options.storage !== undefined ? options.storage : resolveDefaultStorage();
  const storageKey = options.storageKey ?? COSMETIC_PREVIEW_STORAGE_KEY;
  const now = options.now ?? (() => Date.now());
  const durationMs = Math.max(60_000, options.durationMs ?? COSMETIC_UNLOCK_DURATION_MS);

  let memoryRecord: PersistedCosmeticRecord | null = null;
  let loaded = false;

  function ensureLoaded(): void {
    if (loaded) {
      return;
    }
    loaded = true;
    const raw = safeRead(storage, storageKey);
    if (!raw) {
      return;
    }
    try {
      const parsed = JSON.parse(raw) as Partial<PersistedCosmeticRecord> | null;
      if (
        parsed &&
        isCosmeticThemeId(parsed.themeId) &&
        typeof parsed.expiresAt === 'number' &&
        Number.isFinite(parsed.expiresAt)
      ) {
        memoryRecord = { themeId: parsed.themeId, expiresAt: parsed.expiresAt };
      }
    } catch {
      memoryRecord = null;
    }
  }

  function clear(): void {
    loaded = true;
    memoryRecord = null;
    safeRemove(storage, storageKey);
  }

  function getActive(nowMs?: number): ActiveCosmeticUnlock | null {
    ensureLoaded();
    if (!memoryRecord) {
      return null;
    }
    const ts = nowMs ?? now();
    const remainingMs = memoryRecord.expiresAt - ts;
    if (remainingMs <= 0) {
      clear();
      return null;
    }
    const spec = COSMETIC_THEMES[memoryRecord.themeId];
    return {
      themeId: spec.id,
      label: spec.label,
      expiresAt: memoryRecord.expiresAt,
      remainingMinutes: Math.max(1, Math.ceil(remainingMs / 60_000)),
    };
  }

  function grantTemporaryUnlock(themeId: CosmeticThemeId, nowMs?: number): ActiveCosmeticUnlock {
    const ts = nowMs ?? now();
    const expiresAt = ts + durationMs;
    memoryRecord = { themeId, expiresAt };
    loaded = true;
    safeWrite(storage, storageKey, JSON.stringify(memoryRecord));
    const spec = COSMETIC_THEMES[themeId];
    return {
      themeId: spec.id,
      label: spec.label,
      expiresAt,
      remainingMinutes: Math.max(1, Math.ceil(durationMs / 60_000)),
    };
  }

  function getNextOfferTheme(nowMs?: number): CosmeticThemeSpec {
    const active = getActive(nowMs);
    if (active?.themeId === 'bordeaux_club') {
      return COSMETIC_THEMES.dorado_criollo;
    }
    return COSMETIC_THEMES.bordeaux_club;
  }

  function applyToDocument(doc?: Document | null, nowMs?: number): void {
    const targetDoc =
      doc !== undefined ? doc : typeof document !== 'undefined' ? document : null;
    if (!targetDoc?.documentElement) {
      return;
    }
    const active = getActive(nowMs);
    if (active) {
      targetDoc.documentElement.dataset.cosmeticTheme = active.themeId;
    } else {
      delete targetDoc.documentElement.dataset.cosmeticTheme;
    }
  }

  return {
    getActive,
    grantTemporaryUnlock,
    getNextOfferTheme,
    applyToDocument,
    clear,
  };
}
