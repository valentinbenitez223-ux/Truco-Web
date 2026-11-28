import { describe, expect, it } from 'vitest';
import {
  BOT_ROSTER_SEEDS,
  calculateMatchEloChange,
  createInitialLeagueState,
  DIVISIONS,
  expectedScore,
  getDivisionForElo,
  getDivisionProgress,
  getHumanParticipant,
  getKFactor,
  getParticipantById,
  getSortedStandings,
  INITIAL_HUMAN_ELO,
  MIN_ELO,
  pickRankedOpponent,
  recordRankedMatchResult,
  TOTAL_LEAGUE_PARTICIPANTS,
  updateHumanDisplayName,
} from '../../src/competition/index.js';

describe('U-18: Elo formula, 31-bot roster, matchmaking & live League state', () => {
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

  it('creates 32-participant league (human + 31 bots) with sorted standings and close matchmaking', () => {
    expect(BOT_ROSTER_SEEDS).toHaveLength(31);
    const league = createInitialLeagueState(42, 1700000000000);
    expect(league.participants).toHaveLength(TOTAL_LEAGUE_PARTICIPANTS);

    const human = getHumanParticipant(league);
    expect(human.elo).toBe(INITIAL_HUMAN_ELO);
    expect(human.displayName).toBe('Vos');

    const standings = getSortedStandings(league);
    expect(standings).toHaveLength(32);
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

  it('updates Elos, simulates 4 background bot matches per matchday, enforces idempotency, and sanitizes names', () => {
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
    expect(res1.report.backgroundSimulatedCount).toBe(4);
    expect(res1.report.eloAfter).toBeGreaterThan(humanBefore.elo);

    const oppAfter = getParticipantById(res1.league, oppId)!;
    expect(oppAfter.elo).toBeLessThan(oppBefore.elo);
    expect(oppAfter.losses).toBe(1);

    // At least 8 other bots played background matches
    const botsWithMatches = res1.league.participants.filter(
      (p) => !p.isHuman && p.matchesPlayed > 0,
    );
    expect(botsWithMatches.length).toBe(9); // 1 direct rival + 8 background bots

    // Re-submitting same matchId is strictly idempotent
    const dup = recordRankedMatchResult(res1.league, {
      matchId: 'ranked-1',
      opponentId: oppId,
      playerScore: 15,
      opponentScore: 9,
      playerWon: true,
      targetScore: 15,
      nowMs: 1700000020000,
    });
    expect(dup.alreadyProcessed).toBe(true);
    expect(dup.league).toBe(res1.league);
  });
});
