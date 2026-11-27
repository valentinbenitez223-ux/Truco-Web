import { describe, expect, it } from 'vitest';
import { applyAction, createMatch, DEFAULT_RULES_CONFIG } from '../../src/engine/index.js';
import {
  ActiveMatchSnapshot,
  clearActiveMatchSnapshot,
  computePlayerPointsByCategory,
  createMemoryStorageAdapter,
  DEFAULT_PREFERENCES,
  loadActiveMatchSnapshot,
  loadMatchHistory,
  loadStats,
  MAX_MATCH_HISTORY,
  recordFinishedMatch,
  saveActiveMatchSnapshot,
  STORAGE_SCHEMA_VERSION,
} from '../../src/storage/index.js';

describe('U-15: Stats idempotency, history cap, and active match snapshots', () => {
  it('updates streaks, difficulty breakdown, human-only points, and stays idempotent per matchId', async () => {
    const adapter = createMemoryStorageAdapter();

    const catPoints = computePlayerPointsByCategory({
      flor: [3, 6],
      envido: [5, 2],
      truco: [4, 3],
      mazo: [2, 0],
      hand: [6, 4],
      handsPlayed: 7,
    });
    expect(catPoints).toEqual({ envido: 5, flor: 3, truco: 12 });

    const entry1 = {
      id: 'match-alpha',
      finishedAt: 1700000010000,
      durationMs: 60000,
      difficulty: 'normal' as const,
      personality: 'equilibrado' as const,
      playerScore: 15,
      aiScore: 10,
      winner: 0 as const,
      rules: { ...DEFAULT_PREFERENCES.rules, targetScore: 15 as const },
      handsPlayed: 6,
      pointsByCategory: catPoints,
    };

    const first = await recordFinishedMatch(adapter, entry1);
    expect(first.recorded).toBe(true);
    expect(first.stats.matchesPlayed).toBe(1);
    expect(first.stats.wins).toBe(1);
    expect(first.stats.currentStreak).toBe(1);
    expect(first.stats.bestStreak).toBe(1);
    expect(first.stats.byDifficulty.normal).toEqual({ played: 1, wins: 1, losses: 0 });
    expect(first.stats.pointsByCategory).toEqual({ envido: 5, flor: 3, truco: 12 });

    // Re-recording same matchId must be a no-op
    const duplicate = await recordFinishedMatch(adapter, entry1);
    expect(duplicate.recorded).toBe(false);
    expect(duplicate.stats.matchesPlayed).toBe(1);
    expect(duplicate.stats.wins).toBe(1);
    expect(await loadMatchHistory(adapter)).toHaveLength(1);

    // Record a loss -> resets currentStreak while preserving bestStreak
    const lossRes = await recordFinishedMatch(adapter, {
      ...entry1,
      id: 'match-beta',
      finishedAt: 1700000020000,
      difficulty: 'experto',
      playerScore: 8,
      aiScore: 15,
      winner: 1,
      pointsByCategory: { envido: 2, flor: 0, truco: 6 },
    });
    expect(lossRes.recorded).toBe(true);
    expect(lossRes.stats.matchesPlayed).toBe(2);
    expect(lossRes.stats.wins).toBe(1);
    expect(lossRes.stats.losses).toBe(1);
    expect(lossRes.stats.currentStreak).toBe(0);
    expect(lossRes.stats.bestStreak).toBe(1);
    expect(lossRes.stats.byDifficulty.experto).toEqual({ played: 1, wins: 0, losses: 1 });
    expect(lossRes.stats.pointsByCategory).toEqual({ envido: 7, flor: 3, truco: 18 });
  });

  it('caps matchHistory at 50 newest entries and clears activeMatch on commit', async () => {
    const adapter = createMemoryStorageAdapter();
    const { state } = createMatch({ ...DEFAULT_RULES_CONFIG, targetScore: 15 }, 7);

    const snapshot: ActiveMatchSnapshot = {
      schemaVersion: STORAGE_SCHEMA_VERSION,
      matchId: 'm-0',
      savedAt: 1700000000000,
      startedAt: 1700000000000,
      wasInTable: true,
      matchState: state,
      publicAiEvents: [],
      rival: { difficulty: 'normal', personality: 'equilibrado', speed: 'fast' },
      handScoreBreakdown: { flor: [0, 0], envido: [0, 0], truco: [0, 0], mazo: [0, 0], hand: [0, 0], details: [] },
      matchScoreBreakdown: { flor: [0, 0], envido: [0, 0], truco: [0, 0], mazo: [0, 0], hand: [0, 0], handsPlayed: 1 },
      eventLogs: [],
      eventSeq: 0,
      botRngState: 123,
      aiTurnCounter: 0,
      matchSeed: 7,
    };
    await saveActiveMatchSnapshot(adapter, snapshot);
    expect(await loadActiveMatchSnapshot(adapter)).not.toBeNull();

    for (let i = 0; i < 60; i += 1) {
      await recordFinishedMatch(adapter, {
        id: `cap-${i}`,
        finishedAt: 1700000000000 + i * 1000,
        durationMs: 10000,
        difficulty: 'facil',
        personality: 'conservador',
        playerScore: 15,
        aiScore: 5,
        winner: 0,
        rules: { ...DEFAULT_PREFERENCES.rules, targetScore: 15 },
        handsPlayed: 4,
        pointsByCategory: { envido: 2, flor: 0, truco: 13 },
      });
    }

    const stats = await loadStats(adapter);
    const history = await loadMatchHistory(adapter);
    expect(stats.matchesPlayed).toBe(60);
    expect(history).toHaveLength(MAX_MATCH_HISTORY);
    expect(history[0]?.id).toBe('cap-59');
    expect(history[MAX_MATCH_HISTORY - 1]?.id).toBe('cap-10');
    expect(await loadActiveMatchSnapshot(adapter)).toBeNull();
  });

  it('validates activeMatch snapshots strictly and rejects corrupted/MATCH_OVER snapshots', async () => {
    const adapter = createMemoryStorageAdapter();
    const { state } = createMatch({ ...DEFAULT_RULES_CONFIG, targetScore: 15 }, 42);
    const seat0Card = state.seats[0]!.hand[0]!;
    const afterPlay = applyAction(state, { type: 'PLAY_CARD', seatId: 0, cardId: seat0Card.id }).state;

    const valid: ActiveMatchSnapshot = {
      schemaVersion: STORAGE_SCHEMA_VERSION,
      matchId: 'snap-1',
      savedAt: 1700000005000,
      startedAt: 1700000000000,
      wasInTable: true,
      matchState: afterPlay,
      publicAiEvents: [],
      rival: { difficulty: 'dificil', personality: 'bluffer', speed: 'normal' },
      handScoreBreakdown: { flor: [0, 0], envido: [0, 0], truco: [0, 0], mazo: [0, 0], hand: [0, 0], details: [] },
      matchScoreBreakdown: { flor: [0, 0], envido: [0, 0], truco: [0, 0], mazo: [0, 0], hand: [0, 0], handsPlayed: 1 },
      eventLogs: [{ id: 1, handNumber: 1, text: 'Mano iniciada', tone: 'neutral' }],
      eventSeq: 1,
      botRngState: 999,
      aiTurnCounter: 1,
      matchSeed: 42,
    };

    await saveActiveMatchSnapshot(adapter, valid);
    const loaded = await loadActiveMatchSnapshot(adapter);
    expect(loaded).not.toBeNull();
    expect(loaded?.matchId).toBe('snap-1');
    expect(loaded?.matchState.tricks[0]?.plays[0]?.card.id).toBe(seat0Card.id);

    // Corrupted schemaVersion must return null
    await adapter.putActiveMatch({ ...valid, schemaVersion: 2 as 1 });
    expect(await loadActiveMatchSnapshot(adapter)).toBeNull();

    // MATCH_OVER snapshot must return null
    await adapter.putActiveMatch({
      ...valid,
      matchState: { ...afterPlay, phase: 'MATCH_OVER' },
    });
    expect(await loadActiveMatchSnapshot(adapter)).toBeNull();

    await clearActiveMatchSnapshot(adapter);
    expect(await loadActiveMatchSnapshot(adapter)).toBeNull();
  });
});
