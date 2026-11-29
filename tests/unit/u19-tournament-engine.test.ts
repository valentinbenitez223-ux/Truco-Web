import { describe, expect, it } from 'vitest';
import {
  buildCanonicalBracketOrder,
  createInitialLeagueState,
  createTournament,
  getCurrentHumanTournamentMatch,
  getHumanParticipant,
  getTournamentPlacementBonus,
  recordPlayerTournamentMatch,
  simulateBotVsBotMatch,
  simulateRemainingTournament,
  TournamentSize,
} from '../../src/competition/index.js';

describe('U-19: Tournament Engine (8, 16, 32), seeding, simulation & bonuses', () => {
  it('builds balanced brackets with exact rounds and match counts for sizes 8, 16, and 32', () => {
    const league = createInitialLeagueState(123, 1700000000000);
    const expected: { size: TournamentSize; rounds: number; r0Matches: number }[] = [
      { size: 8, rounds: 3, r0Matches: 4 },
      { size: 16, rounds: 4, r0Matches: 8 },
      { size: 32, rounds: 5, r0Matches: 16 },
    ];

    for (const spec of expected) {
      const order = buildCanonicalBracketOrder(spec.size);
      expect(order).toHaveLength(spec.size);
      // Seed #1 in first half, Seed #2 in second half
      expect(order.indexOf(1)).toBeLessThan(spec.size / 2);
      expect(order.indexOf(2)).toBeGreaterThanOrEqual(spec.size / 2);

      const { tournament } = createTournament(league, {
        size: spec.size,
        targetScore: 30,
        withFlor: false,
        seed: 99,
        nowMs: 1700000001000,
      });
      expect(tournament.rounds).toHaveLength(spec.rounds);
      expect(tournament.rounds[0]!.matches).toHaveLength(spec.r0Matches);
      // Verify unique entrants = exact spec.size (prevents Copa 32 overflow in 64-player league)
      const round0Ids = tournament.rounds[0]!.matches.flatMap((m) => [m.playerAId, m.playerBId]);
      expect(round0Ids).toHaveLength(spec.size);
      expect(new Set(round0Ids).size).toBe(spec.size);
      expect(tournament.rounds[spec.rounds - 1]!.matches).toHaveLength(1);
      expect(getCurrentHumanTournamentMatch(tournament)).not.toBeNull();
    }
  });

  it('simulates deterministic AI-vs-AI matches with valid scores', () => {
    const league = createInitialLeagueState(55, 1700000000000);
    const botA = league.participants[1]!;
    const botB = league.participants[25]!;

    const sim1 = simulateBotVsBotMatch(botA, botB, 15, 777, 1700000005000);
    const sim2 = simulateBotVsBotMatch(botA, botB, 15, 777, 1700000005000);
    expect(sim1).toEqual(sim2);
    expect(Math.max(sim1.scoreA, sim1.scoreB)).toBe(15);
    expect(Math.min(sim1.scoreA, sim1.scoreB)).toBeLessThan(15);
    expect(sim1.handsPlayed).toBeGreaterThanOrEqual(3);
  });

  it('advances human to Champion and credits exact tournament Elo bonuses without duplication', () => {
    for (const size of [8, 16, 32] as const) {
      const league0 = createInitialLeagueState(300 + size, 1700000000000);
      let { tournament, league } = createTournament(league0, {
        size,
        targetScore: 15,
        withFlor: false,
        seed: 500 + size,
        nowMs: 1700000001000,
      });

      const roundsCount = tournament.rounds.length;
      for (let r = 0; r < roundsCount; r += 1) {
        const current = getCurrentHumanTournamentMatch(tournament);
        expect(current).not.toBeNull();
        const res = recordPlayerTournamentMatch(tournament, league, {
          matchId: `t-${size}-r${r}`,
          playerScore: 15,
          opponentScore: 10,
          playerWon: true,
          handsPlayed: 6,
          nowMs: 1700000010000 + r * 1000,
        });
        tournament = res.tournament;
        league = res.league;

        // Every match in the completed round must have valid scores
        for (const m of tournament.rounds[r]!.matches) {
          expect(m.status).toBe('completed');
          expect(m.winnerId).not.toBeNull();
          expect(Math.max(m.scoreA!, m.scoreB!)).toBe(15);
        }
      }

      expect(tournament.status).toBe('completed');
      expect(tournament.championId).toBe(league.playerId);
      expect(tournament.humanPlacement).toBe('champion');
      const expectedBonus = getTournamentPlacementBonus(size, 'champion');
      expect(tournament.humanBonusElo).toBe(expectedBonus);
      expect(tournament.humanBonusCredited).toBe(true);
      expect(getHumanParticipant(league).tournamentsWon).toBe(1);

      // Every completed bracket match (size - 1 matches) recorded into league.h2h
      const totalH2hMatches = Object.values(league.h2h).reduce(
        (acc, rec) => acc + rec.a + rec.b,
        0,
      );
      expect(totalH2hMatches).toBe(size - 1);
    }
  });

  it('handles early human elimination, credits placement bonus once, and simulates remaining bracket to Champion', () => {
    const league0 = createInitialLeagueState(888, 1700000000000);
    const created = createTournament(league0, {
      size: 16,
      targetScore: 30,
      withFlor: true,
      seed: 999,
      nowMs: 1700000001000,
    });
    let tournament = created.tournament;
    let league = created.league;

    // Win Octavos & Cuartos, then lose Semifinal
    for (let r = 0; r < 2; r += 1) {
      const res = recordPlayerTournamentMatch(tournament, league, {
        matchId: `elim-win-${r}`,
        playerScore: 30,
        opponentScore: 24,
        playerWon: true,
        handsPlayed: 11,
        nowMs: 1700000005000 + r * 1000,
      });
      tournament = res.tournament;
      league = res.league;
    }

    const sfLoss = recordPlayerTournamentMatch(tournament, league, {
      matchId: 'elim-loss-sf',
      playerScore: 22,
      opponentScore: 30,
      playerWon: false,
      handsPlayed: 12,
      nowMs: 1700000015000,
    });
    tournament = sfLoss.tournament;
    league = sfLoss.league;

    expect(tournament.status).toBe('eliminated_pending');
    expect(tournament.humanPlacement).toBe('semifinal');
    expect(tournament.humanBonusElo).toBe(10); // 16-player SF bonus = +10
    expect(tournament.humanBonusCredited).toBe(true);
    const eloBeforeSimRest = getHumanParticipant(league).elo;

    const finished = simulateRemainingTournament(tournament, league, 1700000020000);
    expect(finished.tournament.status).toBe('completed');
    expect(finished.tournament.championId).not.toBeNull();
    expect(finished.tournament.championId).not.toBe(league.playerId);
    // Final match has valid completed score
    const finalMatch =
      finished.tournament.rounds[finished.tournament.rounds.length - 1]!.matches[0]!;
    expect(finalMatch.status).toBe('completed');
    expect(Math.max(finalMatch.scoreA!, finalMatch.scoreB!)).toBe(30);
    // Human Elo must not be double-credited
    expect(getHumanParticipant(finished.league).elo).toBe(eloBeforeSimRest);
    // Remaining bot matches recorded into h2h and champion got tournamentsWon incremented
    const champ = finished.league.participants.find(
      (p) => p.playerId === finished.tournament.championId,
    )!;
    expect(champ.tournamentsWon).toBe(1);
    const totalH2hMatches = Object.values(finished.league.h2h).reduce(
      (acc, rec) => acc + rec.a + rec.b,
      0,
    );
    expect(totalH2hMatches).toBe(15);
  });
});
