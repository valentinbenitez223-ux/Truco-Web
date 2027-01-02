import { describe, expect, it } from 'vitest';
import {
  createMemoryStorageAdapter,
  DEFAULT_PREFERENCES,
  exportBackupJson,
  formatBackupFilename,
  importBackupJson,
  loadMatchHistory,
  loadPreferences,
  loadStats,
  MAX_MATCH_HISTORY,
  recordFinishedMatch,
  savePreferences,
  validateBackupPayload,
} from '../../src/storage/index.js';

describe('U-14: Backup export/import and strict validation', () => {
  it('exports valid JSON with truco-respaldo-YYYY-MM-DD.json filename and restores cleanly', async () => {
    const adapter = createMemoryStorageAdapter();
    await savePreferences(adapter, {
      ...DEFAULT_PREFERENCES,
      difficulty: 'experto',
      personality: 'estratega',
      speed: 'fast',
      soundEnabled: false,
      soundVolume: 0.4,
      highContrast: true,
    });

    await recordFinishedMatch(adapter, {
      id: 'match-1',
      finishedAt: 1700000000000,
      durationMs: 95000,
      difficulty: 'experto',
      personality: 'estratega',
      playerScore: 15,
      aiScore: 9,
      winner: 0,
      rules: { ...DEFAULT_PREFERENCES.rules, targetScore: 15 },
      handsPlayed: 6,
      pointsByCategory: { envido: 4, flor: 0, truco: 11 },
    });

    const fixedDate = new Date(2026, 10, 7, 12, 0, 0);
    expect(formatBackupFilename(fixedDate)).toBe('truco-respaldo-2026-11-07.json');

    const exported = await exportBackupJson(adapter, fixedDate);
    expect(exported.filename).toBe('truco-respaldo-2026-11-07.json');
    expect(exported.payload.schemaVersion).toBe(1);
    expect(exported.payload.matchHistory).toHaveLength(1);
    expect(exported.payload.stats.wins).toBe(1);

    // Import into a fresh storage adapter
    const freshAdapter = createMemoryStorageAdapter();
    const importRes = await importBackupJson(freshAdapter, exported.json);
    expect(importRes.ok).toBe(true);

    const restoredPrefs = await loadPreferences(freshAdapter);
    const restoredStats = await loadStats(freshAdapter);
    const restoredHistory = await loadMatchHistory(freshAdapter);

    expect(restoredPrefs.difficulty).toBe('experto');
    expect(restoredPrefs.soundEnabled).toBe(false);
    expect(restoredPrefs.soundVolume).toBe(0.4);
    expect(restoredPrefs.highContrast).toBe(true);
    expect(restoredStats.matchesPlayed).toBe(1);
    expect(restoredStats.wins).toBe(1);
    expect(restoredStats.pointsByCategory).toEqual({ envido: 4, flor: 0, truco: 11 });
    expect(restoredHistory).toHaveLength(1);
    expect(restoredHistory[0]?.id).toBe('match-1');
  });

  it('rejects malformed or out-of-range backup JSON without corrupting existing data', async () => {
    const adapter = createMemoryStorageAdapter();
    await savePreferences(adapter, { ...DEFAULT_PREFERENCES, difficulty: 'dificil' });
    await recordFinishedMatch(adapter, {
      id: 'existing-1',
      finishedAt: 1700000001000,
      durationMs: 42000,
      difficulty: 'dificil',
      personality: 'agresivo',
      playerScore: 30,
      aiScore: 22,
      winner: 0,
      rules: DEFAULT_PREFERENCES.rules,
      handsPlayed: 11,
      pointsByCategory: { envido: 8, flor: 3, truco: 19 },
    });

    const validExport = await exportBackupJson(adapter);
    const validObj = JSON.parse(validExport.json) as Record<string, unknown>;

    const invalidInputs: string[] = [
      '{not-json',
      '[]',
      JSON.stringify({ ...validObj, schemaVersion: 99 }),
      JSON.stringify({ ...validObj, exportedAt: 'not-a-date' }),
      JSON.stringify({
        ...validObj,
        preferences: { ...(validObj.preferences as object), soundVolume: 1.5 },
      }),
      JSON.stringify({
        ...validObj,
        preferences: { ...(validObj.preferences as object), difficulty: 'imposible' },
      }),
      JSON.stringify({
        ...validObj,
        stats: { ...(validObj.stats as object), wins: 5, losses: 5, matchesPlayed: 2 },
      }),
      JSON.stringify({
        ...validObj,
        stats: { ...(validObj.stats as object), currentStreak: 4, bestStreak: 2 },
      }),
      JSON.stringify({
        ...validObj,
        matchHistory: Array.from({ length: MAX_MATCH_HISTORY + 1 }, (_, i) => ({
          ...(validObj.matchHistory as object[])[0],
          id: `dup-${i}`,
        })),
      }),
      JSON.stringify({
        ...validObj,
        matchHistory: [
          (validObj.matchHistory as object[])[0],
          (validObj.matchHistory as object[])[0],
        ],
      }),
    ];

    for (const badJson of invalidInputs) {
      const res = await importBackupJson(adapter, badJson);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.length).toBeGreaterThan(5);
      }
    }

    // Existing data must remain untouched
    const prefsAfter = await loadPreferences(adapter);
    const statsAfter = await loadStats(adapter);
    const historyAfter = await loadMatchHistory(adapter);
    expect(prefsAfter.difficulty).toBe('dificil');
    expect(statsAfter.matchesPlayed).toBe(1);
    expect(historyAfter).toHaveLength(1);
    expect(historyAfter[0]?.id).toBe('existing-1');

    expect(validateBackupPayload(null).ok).toBe(false);
  });

  it('preserves optional opponentName across backup export/import while accepting legacy entries without it', async () => {
    const adapter = createMemoryStorageAdapter();
    await recordFinishedMatch(adapter, {
      id: 'named-1',
      finishedAt: 1700000010000,
      durationMs: 31000,
      difficulty: 'leyenda',
      personality: 'estratega',
      opponentName: 'Don Jacinto Ortiz',
      playerScore: 15,
      aiScore: 12,
      winner: 0,
      rules: DEFAULT_PREFERENCES.rules,
      handsPlayed: 6,
      pointsByCategory: { envido: 2, flor: 0, truco: 13 },
    });

    const exported = await exportBackupJson(adapter);
    expect(exported.payload.matchHistory[0]?.opponentName).toBe('Don Jacinto Ortiz');

    const freshAdapter = createMemoryStorageAdapter();
    expect((await importBackupJson(freshAdapter, exported.json)).ok).toBe(true);
    const loaded = await loadMatchHistory(freshAdapter);
    expect(loaded[0]?.opponentName).toBe('Don Jacinto Ortiz');

    const invalidOpp = JSON.stringify({
      ...exported.payload,
      matchHistory: [{ ...exported.payload.matchHistory[0], opponentName: 123 }],
    });
    expect(validateBackupPayload(JSON.parse(invalidOpp)).ok).toBe(false);
  });
});
