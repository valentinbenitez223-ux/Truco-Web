import {
  DEFAULT_RULES_CONFIG,
  FaltaEnvidoMode,
  FlorScoringMode,
  RulesConfig,
  TrucoResponderMode,
} from '../engine/index.js';
import {
  DEFAULT_DIFFICULTY,
  DEFAULT_PERSONALITY,
  isDifficultyId,
  isPersonalityId,
} from '../ai/public-meta.js';
import { BotSpeed } from '../ai/types.js';
import { TrucoStorageAdapter } from './db.js';
import {
  STORAGE_SCHEMA_VERSION,
  THEME_STORAGE_KEY,
  UserPreferences,
} from './types.js';

export const DEFAULT_PREFERENCES: UserPreferences = {
  schemaVersion: STORAGE_SCHEMA_VERSION,
  rules: { ...DEFAULT_RULES_CONFIG, playerCount: 2 },
  difficulty: DEFAULT_DIFFICULTY,
  personality: DEFAULT_PERSONALITY,
  speed: 'normal',
  soundEnabled: true,
  soundVolume: 0.75,
  highContrast: false,
  quickMatchPlayerCount: 2,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isFaltaEnvidoMode(value: unknown): value is FaltaEnvidoMode {
  return (
    value === 'estandar_malas_partido' ||
    value === 'siempre_al_puntero' ||
    value === 'dos_faltas_litoral'
  );
}

export function isFlorScoringMode(value: unknown): value is FlorScoringMode {
  return value === 'standard_ar_1v1' || value === 'acumulativa_casi';
}

export function isTrucoResponderMode(value: unknown): value is TrucoResponderMode {
  return value === 'captain_seat_0' || value === 'team_pie';
}

export function isBotSpeed(value: unknown): value is BotSpeed {
  return value === 'normal' || value === 'fast';
}

export function isPlayerCount(value: unknown): value is 2 | 4 | 6 {
  return value === 2 || value === 4 || value === 6;
}

export function sanitizeRulesConfig(raw: unknown): RulesConfig {
  if (!isRecord(raw)) {
    return { ...DEFAULT_PREFERENCES.rules };
  }
  return {
    targetScore: raw.targetScore === 15 || raw.targetScore === 30 ? raw.targetScore : 30,
    withFlor: typeof raw.withFlor === 'boolean' ? raw.withFlor : DEFAULT_RULES_CONFIG.withFlor,
    faltaEnvidoMode: isFaltaEnvidoMode(raw.faltaEnvidoMode)
      ? raw.faltaEnvidoMode
      : DEFAULT_RULES_CONFIG.faltaEnvidoMode,
    mazoPrimeraValeDos:
      typeof raw.mazoPrimeraValeDos === 'boolean'
        ? raw.mazoPrimeraValeDos
        : DEFAULT_RULES_CONFIG.mazoPrimeraValeDos,
    florScoringMode: isFlorScoringMode(raw.florScoringMode)
      ? raw.florScoringMode
      : DEFAULT_RULES_CONFIG.florScoringMode,
    allowTrucoOnFourInThird:
      typeof raw.allowTrucoOnFourInThird === 'boolean'
        ? raw.allowTrucoOnFourInThird
        : DEFAULT_RULES_CONFIG.allowTrucoOnFourInThird,
    playerCount: 2,
    trucoResponderMode: isTrucoResponderMode(raw.trucoResponderMode)
      ? raw.trucoResponderMode
      : (DEFAULT_RULES_CONFIG.trucoResponderMode ?? 'captain_seat_0'),
  };
}

export function sanitizePreferences(raw: unknown): UserPreferences {
  if (!isRecord(raw)) {
    const mirroredContrast = readThemeMirror();
    return {
      ...DEFAULT_PREFERENCES,
      highContrast: mirroredContrast ?? DEFAULT_PREFERENCES.highContrast,
    };
  }

  const volumeRaw =
    typeof raw.soundVolume === 'number' && Number.isFinite(raw.soundVolume)
      ? Math.max(0, Math.min(1, raw.soundVolume))
      : DEFAULT_PREFERENCES.soundVolume;

  return {
    schemaVersion: STORAGE_SCHEMA_VERSION,
    rules: sanitizeRulesConfig(raw.rules),
    difficulty:
      typeof raw.difficulty === 'string' && isDifficultyId(raw.difficulty)
        ? raw.difficulty
        : DEFAULT_PREFERENCES.difficulty,
    personality:
      typeof raw.personality === 'string' && isPersonalityId(raw.personality)
        ? raw.personality
        : DEFAULT_PREFERENCES.personality,
    speed: isBotSpeed(raw.speed) ? raw.speed : DEFAULT_PREFERENCES.speed,
    soundEnabled:
      typeof raw.soundEnabled === 'boolean' ? raw.soundEnabled : DEFAULT_PREFERENCES.soundEnabled,
    soundVolume: volumeRaw,
    highContrast:
      typeof raw.highContrast === 'boolean'
        ? raw.highContrast
        : (readThemeMirror() ?? DEFAULT_PREFERENCES.highContrast),
    quickMatchPlayerCount: isPlayerCount(raw.quickMatchPlayerCount)
      ? raw.quickMatchPlayerCount
      : DEFAULT_PREFERENCES.quickMatchPlayerCount,
  };
}

/**
 * Reads the minimal pre-paint theme mirror from localStorage.
 */
export function readThemeMirror(): boolean | null {
  try {
    if (typeof localStorage === 'undefined') {
      return null;
    }
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'high-contrast') {
      return true;
    }
    if (raw === 'default') {
      return false;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Persists only the minimal theme key (< 100 bytes) to prevent FOUC on reload.
 */
export function writeThemeMirror(highContrast: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(THEME_STORAGE_KEY, highContrast ? 'high-contrast' : 'default');
    }
  } catch {
    // Tolerate Safari Private / storage quota errors
  }
}

export async function loadPreferences(adapter: TrucoStorageAdapter): Promise<UserPreferences> {
  try {
    const raw = await adapter.getPreferences();
    return sanitizePreferences(raw);
  } catch {
    return sanitizePreferences(null);
  }
}

export async function savePreferences(
  adapter: TrucoStorageAdapter,
  prefs: UserPreferences,
): Promise<void> {
  const sanitized = sanitizePreferences(prefs);
  writeThemeMirror(sanitized.highContrast);
  try {
    await adapter.putPreferences(sanitized);
  } catch {
    // Degrade gracefully without interrupting gameplay
  }
}
