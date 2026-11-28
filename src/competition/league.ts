import { nextFloat } from '../engine/index.js';
import { calculateMatchEloChange, getDivisionForElo, MIN_ELO } from './elo.js';
import { simulateBotVsBotMatch } from './match-simulator.js';
import {
  createInitialParticipants,
  generateDeterministicPlayerId,
  sanitizeDisplayName,
} from './roster.js';
import {
  COMPETITION_SCHEMA_VERSION,
  CompetitivePostMatchReport,
  LeagueParticipant,
  LeagueState,
  RankedMatchSummary,
} from './types.js';

const MAX_RECENT_RESULTS = 15;
const MAX_PROCESSED_IDS = 100;
const BACKGROUND_MATCHES_PER_MATCHDAY = 4;

export function getSortedStandings(league: LeagueState): LeagueParticipant[] {
  return [...league.participants].sort(
    (a, b) =>
      b.elo - a.elo ||
      b.wins - a.wins ||
      (a.isHuman ? -1 : b.isHuman ? 1 : 0) ||
      a.displayName.localeCompare(b.displayName),
  );
}

export function getParticipantRank(league: LeagueState, playerId: string): number {
  const standings = getSortedStandings(league);
  const idx = standings.findIndex((p) => p.playerId === playerId);
  return idx >= 0 ? idx + 1 : standings.length;
}

export function getHumanParticipant(league: LeagueState): LeagueParticipant {
  const found = league.participants.find((p) => p.playerId === league.playerId || p.isHuman);
  if (!found) {
    throw new Error('Human participant missing from LeagueState');
  }
  return found;
}

export function getParticipantById(
  league: LeagueState,
  playerId: string,
): LeagueParticipant | null {
  return league.participants.find((p) => p.playerId === playerId) ?? null;
}

export function pickRankedOpponent(
  participants: readonly LeagueParticipant[],
  humanElo: number,
  recentOpponentIds: readonly string[],
  rngState: number,
): { readonly opponentId: string; readonly nextRngState: number } {
  const bots = participants.filter((p) => !p.isHuman);
  const recentSet = new Set(recentOpponentIds.slice(-2));

  let pool = bots.filter(
    (b) => !recentSet.has(b.playerId) && Math.abs(b.elo - humanElo) <= 140,
  );
  if (pool.length === 0) {
    pool = bots.filter(
      (b) => !recentSet.has(b.playerId) && Math.abs(b.elo - humanElo) <= 240,
    );
  }
  if (pool.length === 0) {
    const lastOne = recentOpponentIds[recentOpponentIds.length - 1];
    pool = [...bots]
      .filter((b) => b.playerId !== lastOne)
      .sort((a, b) => Math.abs(a.elo - humanElo) - Math.abs(b.elo - humanElo))
      .slice(0, 4);
  }
  if (pool.length === 0) {
    pool = bots;
  }

  // Weight subtly toward closer-Elo opponents inside the window
  const weights = pool.map((b) => 1 / (1 + Math.abs(b.elo - humanElo) / 90));
  let totalWeight = 0;
  for (const w of weights) {
    totalWeight += w;
  }

  const step = nextFloat(rngState);
  let target = step.value * totalWeight;
  for (let i = 0; i < pool.length; i += 1) {
    target -= weights[i]!;
    if (target <= 0) {
      return { opponentId: pool[i]!.playerId, nextRngState: step.nextState };
    }
  }
  return { opponentId: pool[0]!.playerId, nextRngState: step.nextState };
}

export function createInitialLeagueState(
  seed: number,
  nowMs: number,
  displayName = 'Vos',
  explicitPlayerId?: string,
): LeagueState {
  const cleanSeed = seed >>> 0 || 1;
  const playerId = explicitPlayerId ?? generateDeterministicPlayerId(cleanSeed ^ 0x51a7b3);
  const cleanName = sanitizeDisplayName(displayName);
  const participants = createInitialParticipants(playerId, cleanName, nowMs);
  const human = participants[0]!;
  const picked = pickRankedOpponent(participants, human.elo, [], cleanSeed ^ 0x9e3779b9);

  return {
    schemaVersion: COMPETITION_SCHEMA_VERSION,
    seasonNumber: 1,
    playerId,
    humanDisplayName: cleanName,
    participants,
    recentOpponentIds: [],
    nextOpponentId: picked.opponentId,
    matchdayNumber: 1,
    recentResults: [],
    processedMatchIds: [],
    rngState: picked.nextRngState,
    updatedAt: nowMs,
  };
}

export function updateHumanDisplayName(
  league: LeagueState,
  rawName: string,
  nowMs: number,
): LeagueState {
  const cleanName = sanitizeDisplayName(rawName);
  if (cleanName === league.humanDisplayName) {
    return league;
  }
  return {
    ...league,
    humanDisplayName: cleanName,
    participants: league.participants.map((p) =>
      p.isHuman || p.playerId === league.playerId
        ? { ...p, displayName: cleanName, updatedAt: nowMs }
        : p,
    ),
    updatedAt: nowMs,
  };
}

export function applyParticipantMatchToLeague(
  league: LeagueState,
  playerAId: string,
  playerBId: string,
  winnerId: string,
  nowMs: number,
): { readonly league: LeagueState; readonly deltaA: number; readonly deltaB: number } {
  const pA = getParticipantById(league, playerAId);
  const pB = getParticipantById(league, playerBId);
  if (!pA || !pB) {
    return { league, deltaA: 0, deltaB: 0 };
  }
  const aWon = winnerId === playerAId;
  const res = calculateMatchEloChange(
    pA.elo,
    pA.matchesPlayed,
    pB.elo,
    pB.matchesPlayed,
    aWon ? 'A' : 'B',
  );

  const nextParticipants = league.participants.map((p) => {
    if (p.playerId === playerAId) {
      return {
        ...p,
        elo: res.newEloA,
        peakElo: Math.max(p.peakElo, res.newEloA),
        lastEloDelta: res.deltaA,
        matchesPlayed: p.matchesPlayed + 1,
        wins: p.wins + (aWon ? 1 : 0),
        losses: p.losses + (aWon ? 0 : 1),
        currentStreak: aWon ? p.currentStreak + 1 : 0,
        updatedAt: nowMs,
      };
    }
    if (p.playerId === playerBId) {
      return {
        ...p,
        elo: res.newEloB,
        peakElo: Math.max(p.peakElo, res.newEloB),
        lastEloDelta: res.deltaB,
        matchesPlayed: p.matchesPlayed + 1,
        wins: p.wins + (aWon ? 0 : 1),
        losses: p.losses + (aWon ? 1 : 0),
        currentStreak: aWon ? 0 : p.currentStreak + 1,
        updatedAt: nowMs,
      };
    }
    return p;
  });

  return {
    league: {
      ...league,
      participants: nextParticipants,
      updatedAt: nowMs,
    },
    deltaA: res.deltaA,
    deltaB: res.deltaB,
  };
}

export function applyBonusesToLeague(
  league: LeagueState,
  bonuses: readonly {
    readonly playerId: string;
    readonly bonusElo: number;
    readonly wonTitle: boolean;
  }[],
  nowMs: number,
): LeagueState {
  if (bonuses.length === 0) {
    return league;
  }
  const bonusMap = new Map<string, { bonusElo: number; wonTitle: boolean }>();
  for (const item of bonuses) {
    const prev = bonusMap.get(item.playerId);
    if (prev) {
      bonusMap.set(item.playerId, {
        bonusElo: prev.bonusElo + item.bonusElo,
        wonTitle: prev.wonTitle || item.wonTitle,
      });
    } else {
      bonusMap.set(item.playerId, {
        bonusElo: item.bonusElo,
        wonTitle: item.wonTitle,
      });
    }
  }

  return {
    ...league,
    participants: league.participants.map((p) => {
      const b = bonusMap.get(p.playerId);
      if (!b) return p;
      const newElo = Math.max(MIN_ELO, p.elo + b.bonusElo);
      return {
        ...p,
        elo: newElo,
        peakElo: Math.max(p.peakElo, newElo),
        lastEloDelta: p.lastEloDelta + b.bonusElo,
        tournamentsWon: p.tournamentsWon + (b.wonTitle ? 1 : 0),
        updatedAt: nowMs,
      };
    }),
    updatedAt: nowMs,
  };
}

export interface RecordRankedMatchInput {
  readonly matchId: string;
  readonly opponentId: string;
  readonly playerScore: number;
  readonly opponentScore: number;
  readonly playerWon: boolean;
  readonly targetScore: 15 | 30;
  readonly nowMs: number;
}

export interface RecordRankedMatchOutput {
  readonly league: LeagueState;
  readonly report: CompetitivePostMatchReport;
  readonly alreadyProcessed: boolean;
}

/**
 * Records a completed Ranked match for the human player, updates Elos,
 * simulates 4 background AI-vs-AI matches so the league stays alive,
 * and picks the next matched opponent.
 */
export function recordRankedMatchResult(
  league: LeagueState,
  input: RecordRankedMatchInput,
): RecordRankedMatchOutput {
  const humanBefore = getHumanParticipant(league);
  const opponentBefore = getParticipantById(league, input.opponentId);
  const rankBefore = getParticipantRank(league, league.playerId);

  if (league.processedMatchIds.includes(input.matchId)) {
    const existing = league.recentResults.find((r) => r.matchId === input.matchId);
    return {
      league,
      alreadyProcessed: true,
      report: {
        mode: 'ranked',
        opponentName: opponentBefore?.displayName ?? existing?.opponentName ?? 'Rival IA',
        eloBefore: existing?.eloBefore ?? humanBefore.elo,
        eloAfter: humanBefore.elo,
        matchEloDelta: existing?.eloDelta ?? 0,
        bonusEloDelta: 0,
        totalEloDelta: existing?.eloDelta ?? 0,
        divisionAfter: getDivisionForElo(humanBefore.elo),
        rankBefore: existing?.rankBefore ?? rankBefore,
        rankAfter: rankBefore,
        backgroundSimulatedCount: existing?.backgroundMatchesSimulated ?? 0,
      },
    };
  }

  const winnerId = input.playerWon ? league.playerId : input.opponentId;
  const afterMain = applyParticipantMatchToLeague(
    league,
    league.playerId,
    input.opponentId,
    winnerId,
    input.nowMs,
  );

  // Simulate 4 background AI vs AI matches among remaining bots near each other in Elo
  let curRng = league.rngState;
  const availableBots = afterMain.league.participants
    .filter((p) => !p.isHuman && p.playerId !== input.opponentId)
    .sort((a, b) => a.elo - b.elo);

  const usedIds = new Set<string>();
  const updates = new Map<string, LeagueParticipant>();
  let simulatedCount = 0;

  // Deterministic Fisher-Yates shuffle on candidate start offsets
  const candidatePairs: [LeagueParticipant, LeagueParticipant][] = [];
  for (let i = 0; i + 1 < availableBots.length; i += 2) {
    candidatePairs.push([availableBots[i]!, availableBots[i + 1]!]);
  }
  for (let i = candidatePairs.length - 1; i > 0; i -= 1) {
    const step = nextFloat(curRng);
    curRng = step.nextState;
    const j = Math.floor(step.value * (i + 1));
    const tmp = candidatePairs[i]!;
    candidatePairs[i] = candidatePairs[j]!;
    candidatePairs[j] = tmp;
  }

  for (const [botA, botB] of candidatePairs) {
    if (simulatedCount >= BACKGROUND_MATCHES_PER_MATCHDAY) {
      break;
    }
    if (usedIds.has(botA.playerId) || usedIds.has(botB.playerId)) {
      continue;
    }
    usedIds.add(botA.playerId);
    usedIds.add(botB.playerId);
    const simRes = simulateBotVsBotMatch(botA, botB, input.targetScore, curRng, input.nowMs);
    curRng = simRes.nextRngState;
    updates.set(simRes.updatedA.playerId, simRes.updatedA);
    updates.set(simRes.updatedB.playerId, simRes.updatedB);
    simulatedCount += 1;
  }

  const participantsAfterBg = afterMain.league.participants.map(
    (p) => updates.get(p.playerId) ?? p,
  );

  const recentOpponentIds = [...league.recentOpponentIds, input.opponentId].slice(-4);
  const humanAfter = participantsAfterBg.find((p) => p.playerId === league.playerId)!;
  const nextPicked = pickRankedOpponent(
    participantsAfterBg,
    humanAfter.elo,
    recentOpponentIds,
    curRng,
  );
  curRng = nextPicked.nextRngState;

  let nextLeague: LeagueState = {
    ...afterMain.league,
    participants: participantsAfterBg,
    recentOpponentIds,
    nextOpponentId: nextPicked.opponentId,
    matchdayNumber: league.matchdayNumber + 1,
    processedMatchIds: [...league.processedMatchIds, input.matchId].slice(-MAX_PROCESSED_IDS),
    rngState: curRng,
    updatedAt: input.nowMs,
  };

  const rankAfter = getParticipantRank(nextLeague, league.playerId);
  const summary: RankedMatchSummary = {
    matchId: input.matchId,
    finishedAt: input.nowMs,
    opponentId: input.opponentId,
    opponentName: opponentBefore?.displayName ?? 'Rival IA',
    playerScore: input.playerScore,
    opponentScore: input.opponentScore,
    won: input.playerWon,
    eloBefore: humanBefore.elo,
    eloAfter: humanAfter.elo,
    eloDelta: afterMain.deltaA,
    rankBefore,
    rankAfter,
    backgroundMatchesSimulated: simulatedCount,
  };

  nextLeague = {
    ...nextLeague,
    recentResults: [summary, ...league.recentResults].slice(0, MAX_RECENT_RESULTS),
  };

  return {
    league: nextLeague,
    alreadyProcessed: false,
    report: {
      mode: 'ranked',
      opponentName: summary.opponentName,
      eloBefore: humanBefore.elo,
      eloAfter: humanAfter.elo,
      matchEloDelta: afterMain.deltaA,
      bonusEloDelta: 0,
      totalEloDelta: afterMain.deltaA,
      divisionAfter: getDivisionForElo(humanAfter.elo),
      rankBefore,
      rankAfter,
      backgroundSimulatedCount: simulatedCount,
    },
  };
}
