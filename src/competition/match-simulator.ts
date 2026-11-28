import { nextFloat } from '../engine/index.js';
import { calculateMatchEloChange, expectedScore } from './elo.js';
import { LeagueParticipant } from './types.js';

export interface SimulatedMatchOutcome {
  readonly updatedA: LeagueParticipant;
  readonly updatedB: LeagueParticipant;
  readonly winnerId: string;
  readonly scoreA: number;
  readonly scoreB: number;
  readonly handsPlayed: number;
  readonly eloDeltaA: number;
  readonly eloDeltaB: number;
  readonly nextRngState: number;
}

/**
 * Instantly simulates an AI-vs-AI match in < 1 ms using Mulberry32 (`nextFloat`)
 * and Elo win expectation, generating realistic Truco scores for 15 or 30 pts.
 */
export function simulateBotVsBotMatch(
  botA: LeagueParticipant,
  botB: LeagueParticipant,
  targetScore: 15 | 30,
  rngState: number,
  nowMs: number,
): SimulatedMatchOutcome {
  const s1 = nextFloat(rngState);
  const s2 = nextFloat(s1.nextState);
  const s3 = nextFloat(s2.nextState);

  const pA = expectedScore(botA.elo, botB.elo);
  const aWins = s1.value < pA;

  const winnerParticipant = aWins ? botA : botB;
  const loserParticipant = aWins ? botB : botA;

  const eloGap = Math.max(-400, Math.min(600, winnerParticipant.elo - loserParticipant.elo));
  const meanRatio = Math.max(0.28, Math.min(0.86, 0.76 - eloGap / 1150));
  const triangularJitter = (s2.value + s3.value - 1) * 0.2;
  const minLoserScore = targetScore === 15 ? 3 : 6;
  const rawLoserScore = Math.round(targetScore * (meanRatio + triangularJitter));
  const loserScore = Math.max(minLoserScore, Math.min(targetScore - 1, rawLoserScore));

  const scoreA = aWins ? targetScore : loserScore;
  const scoreB = aWins ? loserScore : targetScore;
  const handsPlayed = Math.max(3, Math.round((scoreA + scoreB) / 3.8));

  const eloChange = calculateMatchEloChange(
    botA.elo,
    botA.matchesPlayed,
    botB.elo,
    botB.matchesPlayed,
    aWins ? 'A' : 'B',
  );

  const updatedA: LeagueParticipant = {
    ...botA,
    elo: eloChange.newEloA,
    peakElo: Math.max(botA.peakElo, eloChange.newEloA),
    lastEloDelta: eloChange.deltaA,
    matchesPlayed: botA.matchesPlayed + 1,
    wins: botA.wins + (aWins ? 1 : 0),
    losses: botA.losses + (aWins ? 0 : 1),
    currentStreak: aWins ? botA.currentStreak + 1 : 0,
    updatedAt: nowMs,
  };

  const updatedB: LeagueParticipant = {
    ...botB,
    elo: eloChange.newEloB,
    peakElo: Math.max(botB.peakElo, eloChange.newEloB),
    lastEloDelta: eloChange.deltaB,
    matchesPlayed: botB.matchesPlayed + 1,
    wins: botB.wins + (aWins ? 0 : 1),
    losses: botB.losses + (aWins ? 1 : 0),
    currentStreak: aWins ? 0 : botB.currentStreak + 1,
    updatedAt: nowMs,
  };

  return {
    updatedA,
    updatedB,
    winnerId: winnerParticipant.playerId,
    scoreA,
    scoreB,
    handsPlayed,
    eloDeltaA: eloChange.deltaA,
    eloDeltaB: eloChange.deltaB,
    nextRngState: s3.nextState,
  };
}
