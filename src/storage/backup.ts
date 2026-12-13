import { DEFAULT_RULES_CONFIG, RulesConfig } from '../engine/index.js';
import { DIFFICULTY_ORDER, isDifficultyId, isPersonalityId } from '../ai/public-meta.js';
import { DifficultyId } from '../ai/types.js';
import { LeagueState, TournamentState } from '../competition/types.js';
import {
  hasUnsafeObjectKey,
  isValidTournamentState,
  migrateLeagueState,
} from './competition-storage.js';
import { TrucoStorageAdapter } from './db.js';
import {
  isBotSpeed,
  isFaltaEnvidoMode,
  isFlorScoringMode,
  isPlayerCount,
  isTrucoResponderMode,
  loadPreferences,
  writeThemeMirror,
} from './preferences.js';
import { loadMatchHistory, loadStats } from './stats.js';
import {
  BackupPayload,
  DifficultyStats,
  MAX_MATCH_HISTORY,
  MAX_RECORDED_MATCH_IDS,
  MatchHistoryEntry,
  PointsByCategory,
  STORAGE_SCHEMA_VERSION,
  StatsSummary,
  UserPreferences,
} from './types.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    return false;
  }
  return !hasUnsafeObjectKey(value as Record<string, unknown>);
}

function isNonNegSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function validateRulesConfig(raw: unknown): RulesConfig | null {
  if (!isRecord(raw)) {
    return null;
  }
  if (
    (raw.targetScore !== 15 && raw.targetScore !== 30) ||
    typeof raw.withFlor !== 'boolean' ||
    !isFaltaEnvidoMode(raw.faltaEnvidoMode) ||
    typeof raw.mazoPrimeraValeDos !== 'boolean' ||
    !isFlorScoringMode(raw.florScoringMode) ||
    typeof raw.allowTrucoOnFourInThird !== 'boolean' ||
    (raw.playerCount !== 2 && raw.playerCount !== 4 && raw.playerCount !== 6) ||
    (raw.trucoResponderMode !== undefined && !isTrucoResponderMode(raw.trucoResponderMode))
  ) {
    return null;
  }
  return {
    targetScore: raw.targetScore,
    withFlor: raw.withFlor,
    faltaEnvidoMode: raw.faltaEnvidoMode,
    mazoPrimeraValeDos: raw.mazoPrimeraValeDos,
    florScoringMode: raw.florScoringMode,
    allowTrucoOnFourInThird: raw.allowTrucoOnFourInThird,
    playerCount: raw.playerCount,
    trucoResponderMode: isTrucoResponderMode(raw.trucoResponderMode)
      ? raw.trucoResponderMode
      : (DEFAULT_RULES_CONFIG.trucoResponderMode ?? 'captain_seat_0'),
  };
}

function validatePreferences(raw: unknown): UserPreferences | null {
  if (!isRecord(raw) || raw.schemaVersion !== STORAGE_SCHEMA_VERSION) {
    return null;
  }
  const rules = validateRulesConfig(raw.rules);
  if (!rules) {
    return null;
  }
  if (typeof raw.difficulty !== 'string' || !isDifficultyId(raw.difficulty)) {
    return null;
  }
  if (typeof raw.personality !== 'string' || !isPersonalityId(raw.personality)) {
    return null;
  }
  if (!isBotSpeed(raw.speed)) {
    return null;
  }
  if (typeof raw.soundEnabled !== 'boolean' || typeof raw.highContrast !== 'boolean') {
    return null;
  }
  if (
    typeof raw.soundVolume !== 'number' ||
    !Number.isFinite(raw.soundVolume) ||
    raw.soundVolume < 0 ||
    raw.soundVolume > 1
  ) {
    return null;
  }
  if (raw.quickMatchPlayerCount !== undefined && !isPlayerCount(raw.quickMatchPlayerCount)) {
    return null;
  }

  return {
    schemaVersion: STORAGE_SCHEMA_VERSION,
    rules,
    difficulty: raw.difficulty,
    personality: raw.personality,
    speed: raw.speed,
    soundEnabled: raw.soundEnabled,
    soundVolume: raw.soundVolume,
    highContrast: raw.highContrast,
    quickMatchPlayerCount: isPlayerCount(raw.quickMatchPlayerCount)
      ? raw.quickMatchPlayerCount
      : 2,
  };
}

function validatePointsByCategory(raw: unknown): PointsByCategory | null {
  if (!isRecord(raw)) {
    return null;
  }
  if (
    !isNonNegSafeInt(raw.envido) ||
    !isNonNegSafeInt(raw.flor) ||
    !isNonNegSafeInt(raw.truco)
  ) {
    return null;
  }
  return {
    envido: raw.envido,
    flor: raw.flor,
    truco: raw.truco,
  };
}

function validateStats(raw: unknown): StatsSummary | null {
  if (!isRecord(raw) || raw.schemaVersion !== STORAGE_SCHEMA_VERSION) {
    return null;
  }
  if (
    !isNonNegSafeInt(raw.matchesPlayed) ||
    !isNonNegSafeInt(raw.wins) ||
    !isNonNegSafeInt(raw.losses) ||
    !isNonNegSafeInt(raw.currentStreak) ||
    !isNonNegSafeInt(raw.bestStreak)
  ) {
    return null;
  }
  if (raw.wins + raw.losses !== raw.matchesPlayed || raw.bestStreak < raw.currentStreak) {
    return null;
  }
  const pointsByCategory = validatePointsByCategory(raw.pointsByCategory);
  if (!pointsByCategory || !isRecord(raw.byDifficulty)) {
    return null;
  }

  const byDifficulty = {} as Record<DifficultyId, DifficultyStats>;
  for (const diff of DIFFICULTY_ORDER) {
    const entry = raw.byDifficulty[diff];
    if ((diff === 'gran_maestro' || diff === 'leyenda') && entry === undefined) {
      byDifficulty[diff] = { played: 0, wins: 0, losses: 0 };
      continue;
    }
    if (
      !isRecord(entry) ||
      !isNonNegSafeInt(entry.played) ||
      !isNonNegSafeInt(entry.wins) ||
      !isNonNegSafeInt(entry.losses) ||
      entry.wins + entry.losses !== entry.played
    ) {
      return null;
    }
    byDifficulty[diff] = {
      played: entry.played,
      wins: entry.wins,
      losses: entry.losses,
    };
  }

  if (
    !Array.isArray(raw.recordedMatchIds) ||
    !raw.recordedMatchIds.every((id) => typeof id === 'string' && id.trim().length > 0)
  ) {
    return null;
  }

  return {
    schemaVersion: STORAGE_SCHEMA_VERSION,
    matchesPlayed: raw.matchesPlayed,
    wins: raw.wins,
    losses: raw.losses,
    currentStreak: raw.currentStreak,
    bestStreak: raw.bestStreak,
    pointsByCategory,
    byDifficulty,
    recordedMatchIds: raw.recordedMatchIds.slice(-MAX_RECORDED_MATCH_IDS),
  };
}

function validateHistoryEntry(raw: unknown): MatchHistoryEntry | null {
  if (!isRecord(raw)) {
    return null;
  }
  if (typeof raw.id !== 'string' || raw.id.trim().length === 0) {
    return null;
  }
  if (typeof raw.finishedAt !== 'number' || !Number.isFinite(raw.finishedAt) || raw.finishedAt <= 0) {
    return null;
  }
  if (!isNonNegSafeInt(raw.durationMs)) {
    return null;
  }
  if (typeof raw.difficulty !== 'string' || !isDifficultyId(raw.difficulty)) {
    return null;
  }
  if (typeof raw.personality !== 'string' || !isPersonalityId(raw.personality)) {
    return null;
  }
  if (
    !isNonNegSafeInt(raw.playerScore) ||
    raw.playerScore > 60 ||
    !isNonNegSafeInt(raw.aiScore) ||
    raw.aiScore > 60
  ) {
    return null;
  }
  if (raw.winner !== 0 && raw.winner !== 1) {
    return null;
  }
  const rules = validateRulesConfig(raw.rules);
  if (!rules) {
    return null;
  }
  if (!isNonNegSafeInt(raw.handsPlayed) || raw.handsPlayed < 1) {
    return null;
  }
  const pointsByCategory = validatePointsByCategory(raw.pointsByCategory);
  if (!pointsByCategory) {
    return null;
  }
  let opponentName: string | undefined;
  if (raw.opponentName !== undefined) {
    if (typeof raw.opponentName !== 'string') {
      return null;
    }
    const trimmed = raw.opponentName.trim();
    if (trimmed.length === 0 || trimmed.length > 64) {
      return null;
    }
    opponentName = trimmed;
  }

  return {
    id: raw.id,
    finishedAt: raw.finishedAt,
    durationMs: raw.durationMs,
    difficulty: raw.difficulty,
    personality: raw.personality,
    ...(opponentName ? { opponentName } : {}),
    playerScore: raw.playerScore,
    aiScore: raw.aiScore,
    winner: raw.winner,
    rules,
    handsPlayed: raw.handsPlayed,
    pointsByCategory,
  };
}

export type BackupValidationResult =
  | { readonly ok: true; readonly data: BackupPayload }
  | { readonly ok: false; readonly error: string };

/**
 * Strictly validates an unknown parsed JSON value against BackupPayload v1 (+ optional competition fields).
 */
export function validateBackupPayload(raw: unknown): BackupValidationResult {
  if (!isRecord(raw)) {
    return { ok: false, error: 'El respaldo debe ser un objeto JSON válido.' };
  }
  if (raw.schemaVersion !== STORAGE_SCHEMA_VERSION) {
    return {
      ok: false,
      error: 'Versión de respaldo incompatible o ausente (se esperaba schemaVersion: 1).',
    };
  }
  if (typeof raw.exportedAt !== 'string' || Number.isNaN(Date.parse(raw.exportedAt))) {
    return { ok: false, error: 'La fecha de exportación (exportedAt) es inválida.' };
  }

  const preferences = validatePreferences(raw.preferences);
  if (!preferences) {
    return { ok: false, error: 'Las preferencias del respaldo contienen valores inválidos.' };
  }

  const stats = validateStats(raw.stats);
  if (!stats) {
    return { ok: false, error: 'Las estadísticas del respaldo están corruptas o inconsistentes.' };
  }

  if (!Array.isArray(raw.matchHistory)) {
    return { ok: false, error: 'El historial de partidas (matchHistory) debe ser una lista.' };
  }
  if (raw.matchHistory.length > MAX_MATCH_HISTORY) {
    return {
      ok: false,
      error: `El historial supera el máximo permitido de ${MAX_MATCH_HISTORY} partidas.`,
    };
  }

  const matchHistory: MatchHistoryEntry[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < raw.matchHistory.length; i += 1) {
    const valid = validateHistoryEntry(raw.matchHistory[i]);
    if (!valid) {
      return {
        ok: false,
        error: `La partida #${i + 1} del historial tiene datos inválidos.`,
      };
    }
    if (seenIds.has(valid.id)) {
      return {
        ok: false,
        error: `El historial contiene identificadores duplicados (${valid.id}).`,
      };
    }
    seenIds.add(valid.id);
    matchHistory.push(valid);
  }

  let league: LeagueState | undefined;
  if (raw.league !== undefined) {
    const migratedLeague = migrateLeagueState(raw.league);
    if (!migratedLeague) {
      return { ok: false, error: 'La tabla de Ranking del respaldo contiene datos inválidos.' };
    }
    league = migratedLeague;
  }

  let activeTournament: TournamentState | null | undefined;
  if (raw.activeTournament !== undefined) {
    if (raw.activeTournament === null) {
      activeTournament = null;
    } else if (isValidTournamentState(raw.activeTournament)) {
      activeTournament = raw.activeTournament;
    } else {
      return { ok: false, error: 'El torneo del respaldo contiene datos inválidos.' };
    }
  }

  return {
    ok: true,
    data: {
      schemaVersion: STORAGE_SCHEMA_VERSION,
      exportedAt: raw.exportedAt,
      preferences,
      stats,
      matchHistory,
      ...(league !== undefined ? { league } : {}),
      ...(activeTournament !== undefined ? { activeTournament } : {}),
    },
  };
}

export function formatBackupFilename(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `truco-respaldo-${year}-${month}-${day}.json`;
}

export async function exportBackupJson(
  adapter: TrucoStorageAdapter,
  now: Date = new Date(),
): Promise<{ filename: string; json: string; payload: BackupPayload }> {
  const [preferences, stats, matchHistory, rawLeague, rawTournament] = await Promise.all([
    loadPreferences(adapter),
    loadStats(adapter),
    loadMatchHistory(adapter),
    adapter.getLeagueState().catch(() => null),
    adapter.getActiveTournament().catch(() => null),
  ]);

  const league = migrateLeagueState(rawLeague, now.getTime()) ?? undefined;
  const activeTournament =
    rawTournament === null
      ? undefined
      : isValidTournamentState(rawTournament)
        ? rawTournament
        : undefined;

  const payload: BackupPayload = {
    schemaVersion: STORAGE_SCHEMA_VERSION,
    exportedAt: now.toISOString(),
    preferences,
    stats,
    matchHistory: matchHistory.slice(0, MAX_MATCH_HISTORY),
    ...(league !== undefined ? { league } : {}),
    ...(activeTournament !== undefined ? { activeTournament } : {}),
  };

  return {
    filename: formatBackupFilename(now),
    json: JSON.stringify(payload, null, 2),
    payload,
  };
}

export function triggerBackupDownload(filename: string, json: string): void {
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  globalThis.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

export type BackupImportResult =
  | { readonly ok: true; readonly payload: BackupPayload }
  | { readonly ok: false; readonly error: string };

/**
 * Parses and validates a JSON backup string strictly before overwriting IndexedDB.
 */
export async function importBackupJson(
  adapter: TrucoStorageAdapter,
  rawText: string,
): Promise<BackupImportResult> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      error: 'El archivo no contiene JSON válido.',
    };
  }

  const validation = validateBackupPayload(parsed);
  if (!validation.ok) {
    return validation;
  }

  try {
    await adapter.replaceBackupData(validation.data);
    writeThemeMirror(validation.data.preferences.highContrast);
    return { ok: true, payload: validation.data };
  } catch {
    return {
      ok: false,
      error: 'No se pudo guardar el respaldo en el almacenamiento local.',
    };
  }
}
