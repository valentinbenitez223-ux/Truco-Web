import { DIFFICULTY_ORDER, isDifficultyId, isPersonalityId } from '../ai/public-meta.js';
import { DifficultyId } from '../ai/types.js';
import { MatchScoreBreakdown } from '../ui/types.js';
import { TrucoStorageAdapter } from './db.js';
import { sanitizeRulesConfig } from './preferences.js';
import {
  DifficultyStats,
  MAX_MATCH_HISTORY,
  MAX_RECORDED_MATCH_IDS,
  MatchHistoryEntry,
  PointsByCategory,
  STORAGE_SCHEMA_VERSION,
  StatsSummary,
} from './types.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonNegInt(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

export function createEmptyDifficultyStats(): DifficultyStats {
  return { played: 0, wins: 0, losses: 0 };
}

export function createEmptyByDifficulty(): Record<DifficultyId, DifficultyStats> {
  return {
    muy_facil: createEmptyDifficultyStats(),
    facil: createEmptyDifficultyStats(),
    normal: createEmptyDifficultyStats(),
    dificil: createEmptyDifficultyStats(),
    experto: createEmptyDifficultyStats(),
    gran_maestro: createEmptyDifficultyStats(),
    leyenda: createEmptyDifficultyStats(),
  };
}

export function createEmptyStats(): StatsSummary {
  return {
    schemaVersion: STORAGE_SCHEMA_VERSION,
    matchesPlayed: 0,
    wins: 0,
    losses: 0,
    currentStreak: 0,
    bestStreak: 0,
    pointsByCategory: { envido: 0, flor: 0, truco: 0 },
    byDifficulty: createEmptyByDifficulty(),
    recordedMatchIds: [],
  };
}

export function sanitizeStats(raw: unknown): StatsSummary {
  if (!isRecord(raw)) {
    return createEmptyStats();
  }

  const byDifficulty = createEmptyByDifficulty();
  if (isRecord(raw.byDifficulty)) {
    for (const diff of DIFFICULTY_ORDER) {
      const entry = raw.byDifficulty[diff];
      if (isRecord(entry)) {
        const wins = nonNegInt(entry.wins);
        const losses = nonNegInt(entry.losses);
        const played = Math.max(nonNegInt(entry.played), wins + losses);
        byDifficulty[diff] = { played, wins, losses };
      }
    }
  }

  const rawPoints = isRecord(raw.pointsByCategory) ? raw.pointsByCategory : {};
  const wins = nonNegInt(raw.wins);
  const losses = nonNegInt(raw.losses);
  const matchesPlayed = Math.max(nonNegInt(raw.matchesPlayed), wins + losses);
  const currentStreak = nonNegInt(raw.currentStreak);
  const bestStreak = Math.max(nonNegInt(raw.bestStreak), currentStreak);

  const recordedMatchIds = Array.isArray(raw.recordedMatchIds)
    ? raw.recordedMatchIds
        .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        .slice(-MAX_RECORDED_MATCH_IDS)
    : [];

  return {
    schemaVersion: STORAGE_SCHEMA_VERSION,
    matchesPlayed,
    wins,
    losses,
    currentStreak,
    bestStreak,
    pointsByCategory: {
      envido: nonNegInt(rawPoints.envido),
      flor: nonNegInt(rawPoints.flor),
      truco: nonNegInt(rawPoints.truco),
    },
    byDifficulty,
    recordedMatchIds,
  };
}

export function sanitizeMatchHistoryEntry(raw: unknown): MatchHistoryEntry | null {
  if (!isRecord(raw)) {
    return null;
  }
  if (typeof raw.id !== 'string' || raw.id.trim().length === 0) {
    return null;
  }
  if (typeof raw.finishedAt !== 'number' || !Number.isFinite(raw.finishedAt) || raw.finishedAt <= 0) {
    return null;
  }
  if (typeof raw.difficulty !== 'string' || !isDifficultyId(raw.difficulty)) {
    return null;
  }
  if (typeof raw.personality !== 'string' || !isPersonalityId(raw.personality)) {
    return null;
  }
  if (raw.winner !== 0 && raw.winner !== 1) {
    return null;
  }
  const pts = isRecord(raw.pointsByCategory) ? raw.pointsByCategory : {};
  const rawOpponentName =
    typeof raw.opponentName === 'string' ? raw.opponentName.trim().slice(0, 64) : '';
  return {
    id: raw.id,
    finishedAt: raw.finishedAt,
    durationMs: nonNegInt(raw.durationMs),
    difficulty: raw.difficulty,
    personality: raw.personality,
    ...(rawOpponentName ? { opponentName: rawOpponentName } : {}),
    playerScore: nonNegInt(raw.playerScore),
    aiScore: nonNegInt(raw.aiScore),
    winner: raw.winner,
    rules: sanitizeRulesConfig(raw.rules),
    handsPlayed: Math.max(1, nonNegInt(raw.handsPlayed)),
    pointsByCategory: {
      envido: nonNegInt(pts.envido),
      flor: nonNegInt(pts.flor),
      truco: nonNegInt(pts.truco),
    },
  };
}

/**
 * Computes human player (team 0) points per category from a finished match breakdown.
 */
export function computePlayerPointsByCategory(breakdown: MatchScoreBreakdown): PointsByCategory {
  return {
    envido: Math.max(0, breakdown.envido[0]),
    flor: Math.max(0, breakdown.flor[0]),
    truco: Math.max(0, breakdown.truco[0] + breakdown.hand[0] + breakdown.mazo[0]),
  };
}

export async function loadStats(adapter: TrucoStorageAdapter): Promise<StatsSummary> {
  try {
    const raw = await adapter.getStats();
    return sanitizeStats(raw);
  } catch {
    return createEmptyStats();
  }
}

export async function loadMatchHistory(
  adapter: TrucoStorageAdapter,
): Promise<MatchHistoryEntry[]> {
  try {
    const rawList = await adapter.getAllMatchHistory();
    const cleaned: MatchHistoryEntry[] = [];
    for (const item of rawList) {
      const valid = sanitizeMatchHistoryEntry(item);
      if (valid) {
        cleaned.push(valid);
      }
    }
    return cleaned
      .sort((a, b) => b.finishedAt - a.finishedAt || a.id.localeCompare(b.id))
      .slice(0, MAX_MATCH_HISTORY);
  } catch {
    return [];
  }
}

/**
 * Atomically and idempotently records a finished match into stats & matchHistory,
 * trimming history beyond MAX_MATCH_HISTORY (50) and deleting activeMatch.
 */
export async function recordFinishedMatch(
  adapter: TrucoStorageAdapter,
  entry: MatchHistoryEntry,
): Promise<{ recorded: boolean; stats: StatsSummary }> {
  let didRecord = false;
  const updatedStats = await adapter.commitFinishedMatch(entry, (rawStats, existingHistory) => {
    const base = sanitizeStats(rawStats);
    const alreadyInHistory = existingHistory.some((item) => item.id === entry.id);
    const alreadyInIds = base.recordedMatchIds.includes(entry.id);

    if (alreadyInHistory || alreadyInIds) {
      didRecord = false;
      return {
        stats: base,
        shouldInsert: false,
        trimIds: [],
      };
    }

    didRecord = true;
    const playerWon = entry.winner === 0;
    const nextStreak = playerWon ? base.currentStreak + 1 : 0;
    const nextBestStreak = Math.max(base.bestStreak, nextStreak);
    const prevDiff = base.byDifficulty[entry.difficulty];

    const nextStats: StatsSummary = {
      schemaVersion: STORAGE_SCHEMA_VERSION,
      matchesPlayed: base.matchesPlayed + 1,
      wins: base.wins + (playerWon ? 1 : 0),
      losses: base.losses + (playerWon ? 0 : 1),
      currentStreak: nextStreak,
      bestStreak: nextBestStreak,
      pointsByCategory: {
        envido: base.pointsByCategory.envido + entry.pointsByCategory.envido,
        flor: base.pointsByCategory.flor + entry.pointsByCategory.flor,
        truco: base.pointsByCategory.truco + entry.pointsByCategory.truco,
      },
      byDifficulty: {
        ...base.byDifficulty,
        [entry.difficulty]: {
          played: prevDiff.played + 1,
          wins: prevDiff.wins + (playerWon ? 1 : 0),
          losses: prevDiff.losses + (playerWon ? 0 : 1),
        },
      },
      recordedMatchIds: [...base.recordedMatchIds, entry.id].slice(-MAX_RECORDED_MATCH_IDS),
    };

    const combined = [...existingHistory, entry].sort(
      (a, b) => b.finishedAt - a.finishedAt || a.id.localeCompare(b.id),
    );
    const trimIds = combined.slice(MAX_MATCH_HISTORY).map((item) => item.id);

    return {
      stats: nextStats,
      shouldInsert: true,
      trimIds,
    };
  });

  return { recorded: didRecord, stats: updatedStats };
}
