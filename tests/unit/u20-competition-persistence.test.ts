import { describe, expect, it } from 'vitest';
import { createMatch, DEFAULT_RULES_CONFIG } from '../../src/engine/index.js';
import {
  BOT_ROSTER_SEEDS,
  COMPETITION_SCHEMA_VERSION,
  createInitialLeagueState,
  createTournament,
  getHumanParticipant,
  getParticipantById,
  INITIAL_HUMAN_ELO,
  LEGACY_LEAGUE_PARTICIPANTS,
  recordRankedMatchResult,
  TOTAL_LEAGUE_PARTICIPANTS,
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
  migrateLeagueState,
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
    expect(exported.payload.league?.participants).toHaveLength(TOTAL_LEAGUE_PARTICIPANTS);
    expect(exported.payload.activeTournament?.size).toBe(16);
    for (const p of exported.payload.league?.participants ?? []) {
      expect('bio' in p).toBe(false);
    }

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
    expect(fallbackLeague.participants).toHaveLength(64);
    expect(fallbackLeague.h2h).toEqual({});
  });

  it('migrates legacy 32-player IndexedDB LeagueState and v1 backups to 64 players without losing progress or persisting bio', async () => {
    const now = 1700000050000;
    const legacy32Participants = [
      {
        schemaVersion: COMPETITION_SCHEMA_VERSION,
        playerId: 'human-legacy-1',
        isHuman: true,
        displayName: 'Viejo Campeón',
        botConfig: null,
        baseElo: INITIAL_HUMAN_ELO,
        elo: 1345,
        peakElo: 1380,
        lastEloDelta: 14,
        matchesPlayed: 12,
        wins: 9,
        losses: 3,
        currentStreak: 4,
        tournamentsWon: 2,
        updatedAt: now,
        bio: ['campo residual indebido'],
      },
      ...BOT_ROSTER_SEEDS.slice(0, 31).map((seed, idx) => ({
        schemaVersion: COMPETITION_SCHEMA_VERSION,
        playerId: seed.id,
        isHuman: false,
        displayName: idx === 0 ? 'Alias Antiguo' : seed.name,
        botConfig: {
          difficulty: seed.difficulty,
          personality: seed.personality,
        },
        baseElo: seed.baseElo,
        elo: seed.baseElo + (idx === 10 ? 45 : 0),
        peakElo: seed.baseElo + (idx === 10 ? 60 : 0),
        lastEloDelta: idx === 10 ? 12 : 0,
        matchesPlayed: idx === 10 ? 4 : 0,
        wins: idx === 10 ? 3 : 0,
        losses: idx === 10 ? 1 : 0,
        currentStreak: idx === 10 ? 2 : 0,
        tournamentsWon: idx === 30 ? 1 : 0,
        updatedAt: now,
      })),
    ];
    expect(legacy32Participants).toHaveLength(LEGACY_LEAGUE_PARTICIPANTS);

    const legacyLeagueRaw = {
      schemaVersion: COMPETITION_SCHEMA_VERSION,
      seasonNumber: 1,
      playerId: 'human-legacy-1',
      humanDisplayName: 'Viejo Campeón',
      participants: legacy32Participants,
      recentOpponentIds: ['bot_14'],
      nextOpponentId: 'bot_14',
      matchdayNumber: 13,
      recentResults: [],
      processedMatchIds: ['old-match-1'],
      rngState: 98765,
      updatedAt: now,
      // No h2h field in legacy 32-player format!
    };

    const directMigrated = migrateLeagueState(legacyLeagueRaw, now + 1000);
    expect(directMigrated).not.toBeNull();
    expect(directMigrated!.participants).toHaveLength(64);
    expect(directMigrated!.h2h).toEqual({});
    expect(directMigrated!.matchdayNumber).toBe(13);
    expect(getHumanParticipant(directMigrated!).elo).toBe(1345);
    expect(getHumanParticipant(directMigrated!).tournamentsWon).toBe(2);
    expect('bio' in getHumanParticipant(directMigrated!)).toBe(false);
    // Preserves bot progress while hydrating static displayName from roster
    expect(getParticipantById(directMigrated!, 'bot_01')!.displayName).toBe('Chicho del Bajo');
    expect(getParticipantById(directMigrated!, 'bot_11')!.elo).toBe(1160);
    expect(getParticipantById(directMigrated!, 'bot_31')!.tournamentsWon).toBe(1);
    expect(getParticipantById(directMigrated!, 'bot_63')!.displayName).toBe('Don Jacinto Ortiz');
    expect(getParticipantById(directMigrated!, 'bot_63')!.elo).toBe(1890);

    // Loading via IndexedDB adapter upgrades legacy league and writes back the 64-player state
    const adapter = createMemoryStorageAdapter();
    await adapter.putLeagueState(legacyLeagueRaw as never);
    const loaded = await loadOrCreateLeagueState(adapter, 1, now + 2000);
    expect(loaded.participants).toHaveLength(64);
    expect(getHumanParticipant(loaded).elo).toBe(1345);
    const persistedAfter = (await adapter.getLeagueState()) as { participants: unknown[] };
    expect(persistedAfter.participants).toHaveLength(64);

    // Importing a v1 JSON backup containing a legacy 32-player league upgrades cleanly
    const legacyBackupJson = JSON.stringify({
      schemaVersion: STORAGE_SCHEMA_VERSION,
      exportedAt: new Date(now).toISOString(),
      preferences: DEFAULT_PREFERENCES,
      stats: {
        schemaVersion: STORAGE_SCHEMA_VERSION,
        matchesPlayed: 0,
        wins: 0,
        losses: 0,
        currentStreak: 0,
        bestStreak: 0,
        pointsByCategory: { envido: 0, flor: 0, truco: 0 },
        byDifficulty: {
          muy_facil: { played: 0, wins: 0, losses: 0 },
          facil: { played: 0, wins: 0, losses: 0 },
          normal: { played: 0, wins: 0, losses: 0 },
          dificil: { played: 0, wins: 0, losses: 0 },
          experto: { played: 0, wins: 0, losses: 0 },
        },
        recordedMatchIds: [],
      },
      matchHistory: [],
      league: legacyLeagueRaw,
    });
    const backupTarget = createMemoryStorageAdapter();
    const res = await importBackupJson(backupTarget, legacyBackupJson);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.payload.league?.participants).toHaveLength(64);
      expect(res.payload.league?.h2h).toEqual({});
    }
    const restored = await loadOrCreateLeagueState(backupTarget, 1);
    expect(restored.participants).toHaveLength(64);
    expect(getHumanParticipant(restored).elo).toBe(1345);
  });
});
