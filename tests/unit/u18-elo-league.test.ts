import { describe, expect, it } from 'vitest';
import {
  BOT_ROSTER_SEEDS,
  calculateMatchEloChange,
  createInitialLeagueState,
  DIVISIONS,
  expectedScore,
  getDivisionForElo,
  getDivisionProgress,
  getH2HRecord,
  getHumanParticipant,
  getKFactor,
  getParticipantBio,
  getParticipantById,
  getParticipantDisplayName,
  getRivalries,
  getSortedStandings,
  INITIAL_HUMAN_ELO,
  LeagueParticipant,
  makeH2HKey,
  MIN_ELO,
  pickRankedOpponent,
  recordH2HResult,
  recordRankedMatchResult,
  TOTAL_LEAGUE_PARTICIPANTS,
  updateHumanDisplayName,
} from '../../src/competition/index.js';

describe('U-18: Elo formula, 64-player roster, H2H, matchmaking & full matchday League state', () => {
  it('computes expectedScore, dynamic K-factor, floor 600, and all 6 divisions accurately', () => {
    expect(expectedScore(1200, 1200)).toBeCloseTo(0.5, 6);
    expect(expectedScore(1600, 1200)).toBeGreaterThan(0.9);
    expect(expectedScore(1200, 1600)).toBeLessThan(0.1);

    expect(getKFactor(1100, 0)).toBe(32);
    expect(getKFactor(1400, 14)).toBe(32);
    expect(getKFactor(1400, 15)).toBe(24);
    expect(getKFactor(1650, 25)).toBe(16);

    const floorRes = calculateMatchEloChange(605, 5, 1600, 20, 'B');
    expect(floorRes.newEloA).toBeGreaterThanOrEqual(MIN_ELO);
    expect(floorRes.newEloB).toBeGreaterThan(1600);

    expect(DIVISIONS).toHaveLength(6);
    expect(getDivisionForElo(900).id).toBe('bronce');
    expect(getDivisionForElo(1100).id).toBe('plata');
    expect(getDivisionForElo(1300).id).toBe('oro');
    expect(getDivisionForElo(1500).id).toBe('platino');
    expect(getDivisionForElo(1650).id).toBe('diamante');
    expect(getDivisionForElo(1800).id).toBe('leyenda');

    // Division progress helper uses exact DIVISIONS thresholds
    const pBronce = getDivisionProgress(525);
    expect(pBronce.current.id).toBe('bronce');
    expect(pBronce.next?.id).toBe('plata');
    expect(pBronce.pointsToNext).toBe(525);
    expect(pBronce.progressPercent).toBe(50);

    const pPlata = getDivisionProgress(1100);
    expect(pPlata.current.id).toBe('plata');
    expect(pPlata.next?.id).toBe('oro');
    expect(pPlata.pointsToNext).toBe(125);
    expect(pPlata.progressPercent).toBe(Math.round(((1100 - 1050) / (1225 - 1050)) * 100));

    const pLeyenda = getDivisionProgress(1800);
    expect(pLeyenda.current.id).toBe('leyenda');
    expect(pLeyenda.next).toBeNull();
    expect(pLeyenda.pointsToNext).toBe(0);
    expect(pLeyenda.progressPercent).toBe(100);
  });

  it('creates 64-participant league (human + 63 bots), preserves bot_01..bot_31, keeps bio static only', () => {
    expect(TOTAL_LEAGUE_PARTICIPANTS).toBe(64);
    expect(BOT_ROSTER_SEEDS).toHaveLength(63);

    // Original 31 rivals preserve exact id, name, baseElo, difficulty & personality
    expect(BOT_ROSTER_SEEDS[0]).toMatchObject({
      id: 'bot_01',
      name: 'Chicho del Bajo',
      difficulty: 'muy_facil',
      personality: 'impredecible',
      baseElo: 850,
    });
    expect(BOT_ROSTER_SEEDS[30]).toMatchObject({
      id: 'bot_31',
      name: 'Don Segundo',
      difficulty: 'experto',
      personality: 'equilibrado',
      baseElo: 1740,
    });
    expect(BOT_ROSTER_SEEDS[31]).toMatchObject({
      id: 'bot_32',
      name: 'Pibe Garay',
      difficulty: 'muy_facil',
      personality: 'agresivo',
      baseElo: 835,
    });
    expect(BOT_ROSTER_SEEDS[62]).toMatchObject({
      id: 'bot_63',
      name: 'Don Jacinto Ortiz',
      difficulty: 'leyenda',
      personality: 'estratega',
      baseElo: 1890,
    });

    // All 63 rivals have a static 2-paragraph bio, and upper tiers use gran_maestro & leyenda
    for (const seed of BOT_ROSTER_SEEDS) {
      const bio = getParticipantBio(seed.id);
      expect(bio).not.toBeNull();
      expect(bio).toHaveLength(2);
      expect(bio![0].trim().length).toBeGreaterThan(20);
      expect(bio![1].trim().length).toBeGreaterThan(20);
    }
    expect(BOT_ROSTER_SEEDS.some((s) => s.difficulty === 'gran_maestro')).toBe(true);
    expect(BOT_ROSTER_SEEDS.some((s) => s.difficulty === 'leyenda')).toBe(true);

    const league = createInitialLeagueState(42, 1700000000000);
    expect(league.participants).toHaveLength(64);
    expect(league.h2h).toEqual({});

    // Dynamic participants must never carry bio in persisted LeagueState
    for (const participant of league.participants) {
      expect('bio' in participant).toBe(false);
    }

    const human = getHumanParticipant(league);
    expect(human.elo).toBe(INITIAL_HUMAN_ELO);
    expect(human.displayName).toBe('Vos');

    const standings = getSortedStandings(league);
    expect(standings).toHaveLength(64);
    for (let i = 1; i < standings.length; i += 1) {
      expect(standings[i - 1]!.elo).toBeGreaterThanOrEqual(standings[i]!.elo);
    }

    // First pre-picked opponent must be close to 1100 Elo (within ±140)
    const firstOpp = getParticipantById(league, league.nextOpponentId)!;
    expect(firstOpp.isHuman).toBe(false);
    expect(Math.abs(firstOpp.elo - human.elo)).toBeLessThanOrEqual(140);

    // Matchmaking avoids repeating recent 2 opponents
    const p2 = pickRankedOpponent(
      league.participants,
      1100,
      [firstOpp.playerId, 'bot_11'],
      league.rngState,
    );
    expect(p2.opponentId).not.toBe(firstOpp.playerId);
    expect(p2.opponentId).not.toBe('bot_11');
  });

  it('updates Elos, simulates full 31-match matchday for 62 bots, populates H2H, and avoids consecutive bot rematches', () => {
    let league = createInitialLeagueState(77, 1700000000000);
    league = updateHumanDisplayName(league, '   Don   Matías del Sur Extralargo  ', 1700000001000);
    expect(league.humanDisplayName).toBe('Don Matías del Sur Extra');
    expect(getHumanParticipant(league).displayName).toBe('Don Matías del Sur Extra');

    const oppId = league.nextOpponentId;
    const oppBefore = getParticipantById(league, oppId)!;
    const humanBefore = getHumanParticipant(league);

    const res1 = recordRankedMatchResult(league, {
      matchId: 'ranked-1',
      opponentId: oppId,
      playerScore: 15,
      opponentScore: 9,
      playerWon: true,
      targetScore: 15,
      nowMs: 1700000010000,
    });

    expect(res1.alreadyProcessed).toBe(false);
    expect(res1.report.backgroundSimulatedCount).toBe(31);
    expect(res1.report.eloAfter).toBeGreaterThan(humanBefore.elo);

    const oppAfter = getParticipantById(res1.league, oppId)!;
    expect(oppAfter.elo).toBeLessThan(oppBefore.elo);
    expect(oppAfter.losses).toBe(1);

    // Every participant (human + all 63 bots) played exactly 1 match in Matchday 1
    for (const p of res1.league.participants) {
      expect(p.matchesPlayed).toBe(1);
    }

    // 32 total matches recorded in canonical sparse H2H map (1 human match + 31 bot matches)
    const h2hEntries = Object.entries(res1.league.h2h);
    expect(h2hEntries).toHaveLength(32);
    for (const [key, rec] of h2hEntries) {
      const [idA, idB] = key.split('|');
      expect(idA! < idB!).toBe(true);
      expect(rec.a + rec.b).toBe(1);
    }
    expect(getH2HRecord(res1.league.h2h, res1.league.playerId, oppId)).toEqual({
      wins: 1,
      losses: 0,
    });

    const firstPairByBot = res1.league.lastOpponentByPlayerId ?? {};

    // Matchday 2 simulates another 31 bot matches and avoids immediate bot rematches
    const res2 = recordRankedMatchResult(res1.league, {
      matchId: 'ranked-2',
      opponentId: res1.league.nextOpponentId,
      playerScore: 15,
      opponentScore: 12,
      playerWon: true,
      targetScore: 15,
      nowMs: 1700000020000,
    });
    expect(res2.report.backgroundSimulatedCount).toBe(31);
    const secondPairByBot = res2.league.lastOpponentByPlayerId ?? {};
    let changedOpponents = 0;
    for (const seed of BOT_ROSTER_SEEDS) {
      if (firstPairByBot[seed.id] && secondPairByBot[seed.id] !== firstPairByBot[seed.id]) {
        changedOpponents += 1;
      }
    }
    expect(changedOpponents).toBeGreaterThanOrEqual(58);

    // Re-submitting same matchId is strictly idempotent
    const dup = recordRankedMatchResult(res1.league, {
      matchId: 'ranked-1',
      opponentId: oppId,
      playerScore: 15,
      opponentScore: 9,
      playerWon: true,
      targetScore: 15,
      nowMs: 1700000030000,
    });
    expect(dup.alreadyProcessed).toBe(true);
    expect(dup.league).toBe(res1.league);
  });

  it('computes canonical H2H keys and Padre/Hijo rivalries (>= 2 net diff, tie-breakers, all players)', () => {
    const keyInfo = makeH2HKey('bot_10', 'bot_02');
    expect(keyInfo.key).toBe('bot_02|bot_10');
    expect(makeH2HKey('bot_02', 'bot_10')).toEqual(keyInfo);

    const league = createInitialLeagueState(11, 1700000000000);
    // Manipulate displayName in memory to verify getParticipantDisplayName restores canonical name
    const participants: LeagueParticipant[] = league.participants.map((p) =>
      p.playerId === 'bot_14' ? { ...p, displayName: 'Nombre Viejo' } : p,
    );
    expect(getParticipantDisplayName(participants.find((p) => p.playerId === 'bot_14')!)).toBe(
      'Don Hilario',
    );

    let h2h = league.h2h;
    // Net diff < 2 (1-0) must return null for both Padre and Hijo
    h2h = recordH2HResult(h2h, 'bot_10', 'bot_14', 'bot_10');
    expect(getRivalries('bot_10', h2h, participants)).toEqual({ padre: null, hijo: null });

    // bot_10 reaches 2-0 vs bot_14 -> bot_14 is bot_10's Hijo (diff 2, total 2)
    h2h = recordH2HResult(h2h, 'bot_10', 'bot_14', 'bot_10');
    // bot_10 reaches 3-1 vs bot_15 -> also diff 2, but total 4 > total 2 -> bot_15 wins tie-break!
    h2h = recordH2HResult(h2h, 'bot_10', 'bot_15', 'bot_10');
    h2h = recordH2HResult(h2h, 'bot_10', 'bot_15', 'bot_10');
    h2h = recordH2HResult(h2h, 'bot_10', 'bot_15', 'bot_10');
    h2h = recordH2HResult(h2h, 'bot_10', 'bot_15', 'bot_15');

    // bot_10 loses 0-2 vs bot_20 (1330 Elo) and 0-2 vs bot_25 (1490 Elo) -> same netDiff (2) & total (2), higher Elo (bot_25) wins tie-break!
    h2h = recordH2HResult(h2h, 'bot_10', 'bot_20', 'bot_20');
    h2h = recordH2HResult(h2h, 'bot_10', 'bot_20', 'bot_20');
    h2h = recordH2HResult(h2h, 'bot_10', 'bot_25', 'bot_25');
    h2h = recordH2HResult(h2h, 'bot_10', 'bot_25', 'bot_25');

    const bot10Rivalries = getRivalries('bot_10', h2h, participants);
    expect(bot10Rivalries.hijo?.opponentId).toBe('bot_15');
    expect(bot10Rivalries.hijo?.netDiff).toBe(2);
    expect(bot10Rivalries.hijo?.totalMatches).toBe(4);
    expect(bot10Rivalries.padre?.opponentId).toBe('bot_25');
    expect(bot10Rivalries.padre?.netDiff).toBe(2);

    // Symmetrically, bot_15 sees bot_10 as its Padre
    const bot15Rivalries = getRivalries('bot_15', h2h, participants);
    expect(bot15Rivalries.padre?.opponentId).toBe('bot_10');
    expect(bot15Rivalries.padre?.wins).toBe(1);
    expect(bot15Rivalries.padre?.losses).toBe(3);
  });

  it('keeps background bot Elos dynamic while preventing runaway inflation over 250 matchdays', () => {
    let league = createInitialLeagueState(42, 1_700_000_000_000);
    for (let day = 1; day <= 250; day += 1) {
      league = recordRankedMatchResult(league, {
        matchId: `mod-${day}`,
        opponentId: league.nextOpponentId,
        playerScore: 15,
        opponentScore: 10,
        playerWon: day % 2 === 0,
        targetScore: 15,
        nowMs: 1_700_000_000_000 + day * 1000,
      }).league;
    }
    const bots = getSortedStandings(league).filter((p) => !p.isHuman);
    const meanElo = Math.round(bots.reduce((sum, b) => sum + b.elo, 0) / bots.length);
    const movedBots = bots.filter((b) => b.elo !== b.baseElo).length;

    expect(movedBots).toBeGreaterThanOrEqual(50);
    expect(bots[0]!.elo).toBeLessThan(2200);
    expect(bots[bots.length - 1]!.elo).toBeGreaterThanOrEqual(MIN_ELO);
    expect(meanElo).toBeGreaterThanOrEqual(1280);
    expect(meanElo).toBeLessThanOrEqual(1400);
  }, 15_000);
});
