import { describe, expect, it } from 'vitest';
import { createMatch, DEFAULT_RULES_CONFIG } from '../../src/engine/index.js';
import {
  createInitialLeagueState,
  createTournament,
  getHumanParticipant,
  recordRankedMatchResult,
  updateHumanDisplayName,
} from '../../src/competition/index.js';
import {
  ActiveMatchSnapshot,
  createMemoryStorageAdapter,
  DB_VERSION,
  DEFAULT_PREFERENCES,
  exportBackupJson,
  importBackupJson,
  loadActiveMatchSnapshot,
  loadActiveTournament,
  loadOrCreateLeagueState,
  recordFinishedMatch,
  saveActiveMatchSnapshot,
  saveActiveTournament,
  saveLeagueState,
  STORAGE_SCHEMA_VERSION,
} from '../../src/storage/index.js';

describe('U-20: Competition persistence (IDB v2 schema, snapshots & v1.0 backup compatibility)', () => {
  it('stores/loads LeagueState, TournamentState, and competitive ActiveMatchSnapshot context', async () => {
    expect(DB_VERSION).toBe(2);
    const adapter = createMemoryStorageAdapter();

    const initialLeague = await loadOrCreateLeagueState(adapter, 123, 1700000000000);
    const renamed = updateHumanDisplayName(initialLeague, 'Campeón Sur', 1700000001000);
    const afterMatch = recordRankedMatchResult(renamed, {
      matchId: 'm-ranked-1',
      opponentId: renamed.nextOpponentId,
      playerScore: 15,
      opponentScore: 11,
      playerWon: true,
      targetScore: 15,
      nowMs: 1700000005000,
    }).league;
    await saveLeagueState(adapter, afterMatch);

    const { tournament } = createTournament(afterMatch, {
      size: 8,
      targetScore: 15,
      withFlor: false,
      seed: 99,
      nowMs: 1700000006000,
    });
    await saveActiveTournament(adapter, tournament);

    const reloadedLeague = await loadOrCreateLeagueState(adapter, 999, 1700000010000);
    const reloadedTournament = await loadActiveTournament(adapter);

    expect(reloadedLeague.humanDisplayName).toBe('Campeón Sur');
    expect(getHumanParticipant(reloadedLeague).elo).toBe(getHumanParticipant(afterMatch).elo);
    expect(reloadedTournament?.tournamentId).toBe(tournament.tournamentId);

    // ActiveMatchSnapshot with matchContext preserves ranked/tournament metadata
    const { state } = createMatch({ ...DEFAULT_RULES_CONFIG, targetScore: 15 }, 42);
    const snap: ActiveMatchSnapshot = {
      schemaVersion: STORAGE_SCHEMA_VERSION,
      matchId: 'm-ctx-1',
      savedAt: 1700000007000,
      startedAt: 1700000006500,
      wasInTable: true,
      matchState: state,
      publicAiEvents: [],
      rival: { difficulty: 'dificil', personality: 'estratega', speed: 'fast' },
      handScoreBreakdown: { flor: [0, 0], envido: [0, 0], truco: [0, 0], mazo: [0, 0], hand: [0, 0], details: [] },
      matchScoreBreakdown: { flor: [0, 0], envido: [0, 0], truco: [0, 0], mazo: [0, 0], hand: [0, 0], handsPlayed: 1 },
      eventLogs: [],
      eventSeq: 0,
      botRngState: 7,
      aiTurnCounter: 0,
      matchSeed: 42,
      matchContext: {
        mode: 'tournament',
        opponentId: 'bot_21',
        opponentName: 'Don Aurelio',
        opponentEloAtStart: 1360,
        playerEloAtStart: getHumanParticipant(afterMatch).elo,
        tournamentId: tournament.tournamentId,
        tournamentSize: 8,
        roundIndex: 0,
        matchIndex: 0,
        roundLabel: 'Cuartos de Final',
      },
    };
    await saveActiveMatchSnapshot(adapter, snap);
    const loadedSnap = await loadActiveMatchSnapshot(adapter);
    expect(loadedSnap?.matchContext?.mode).toBe('tournament');
    expect(loadedSnap?.matchContext?.opponentName).toBe('Don Aurelio');
  });

  it('round-trips competitive backup and remains 100% compatible with legacy v1.0 backups', async () => {
    const adapter = createMemoryStorageAdapter();
    const league = updateHumanDisplayName(
      createInitialLeagueState(42, 1700000000000),
      'Don Tango',
      1700000001000,
    );
    await saveLeagueState(adapter, league);
    const { tournament } = createTournament(league, {
      size: 16,
      targetScore: 30,
      withFlor: true,
      seed: 55,
      nowMs: 1700000002000,
    });
    await saveActiveTournament(adapter, tournament);
    await recordFinishedMatch(adapter, {
      id: 'hist-1',
      finishedAt: 1700000003000,
      durationMs: 30000,
      difficulty: 'normal',
      personality: 'equilibrado',
      playerScore: 15,
      aiScore: 12,
      winner: 0,
      rules: { ...DEFAULT_PREFERENCES.rules, targetScore: 15 },
      handsPlayed: 6,
      pointsByCategory: { envido: 2, flor: 0, truco: 13 },
    });

    const exported = await exportBackupJson(adapter);
    expect(exported.payload.league?.humanDisplayName).toBe('Don Tango');
    expect(exported.payload.activeTournament?.size).toBe(16);

    const target = createMemoryStorageAdapter();
    const importRes = await importBackupJson(target, exported.json);
    expect(importRes.ok).toBe(true);
    expect((await loadOrCreateLeagueState(target, 1)).humanDisplayName).toBe('Don Tango');
    expect((await loadActiveTournament(target))?.size).toBe(16);

    // Simulate legacy v1.0 JSON without league or activeTournament properties
    const parsedLegacy = JSON.parse(exported.json) as Record<string, unknown>;
    delete parsedLegacy.league;
    delete parsedLegacy.activeTournament;
    const legacyTarget = createMemoryStorageAdapter();
    const legacyImport = await importBackupJson(legacyTarget, JSON.stringify(parsedLegacy));
    expect(legacyImport.ok).toBe(true);
    const fallbackLeague = await loadOrCreateLeagueState(legacyTarget, 777);
    expect(fallbackLeague.participants).toHaveLength(32);
  });
});
