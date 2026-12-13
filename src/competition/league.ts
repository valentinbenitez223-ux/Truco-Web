import { nextFloat } from '../engine/index.js';
import { calculateMatchEloChange, getDivisionForElo, MIN_ELO } from './elo.js';
import { simulateBotVsBotMatch } from './match-simulator.js';
import {
  createInitialParticipants,
  generateDeterministicPlayerId,
  hydrateParticipantDisplayName,
  sanitizeDisplayName,
} from './roster.js';
import {
  COMPETITION_SCHEMA_VERSION,
  CompetitivePostMatchReport,
  H2HMap,
  LeagueParticipant,
  LeagueState,
  PlayerRivalries,
  RankedMatchSummary,
  RivalryEntry,
} from './types.js';

const MAX_RECENT_RESULTS = 15;
const MAX_PROCESSED_IDS = 100;

export function makeH2HKey(
  id1: string,
  id2: string,
): { readonly key: string; readonly firstId: string; readonly secondId: string } {
  if (id1 < id2) {
    return { key: `${id1}|${id2}`, firstId: id1, secondId: id2 };
  }
  return { key: `${id2}|${id1}`, firstId: id2, secondId: id1 };
}

export function recordH2HResult(
  h2h: H2HMap,
  playerAId: string,
  playerBId: string,
  winnerId: string,
): H2HMap {
  if (playerAId === playerBId || (winnerId !== playerAId && winnerId !== playerBId)) {
    return h2h;
  }
  const { key, firstId } = makeH2HKey(playerAId, playerBId);
  const existing = h2h[key] ?? { a: 0, b: 0 };
  const winnerIsFirst = winnerId === firstId;
  return {
    ...h2h,
    [key]: {
      a: existing.a + (winnerIsFirst ? 1 : 0),
      b: existing.b + (winnerIsFirst ? 0 : 1),
    },
  };
}

export function getH2HRecord(
  h2h: H2HMap,
  playerId: string,
  opponentId: string,
): { readonly wins: number; readonly losses: number } {
  if (playerId === opponentId) {
    return { wins: 0, losses: 0 };
  }
  const { key, firstId } = makeH2HKey(playerId, opponentId);
  const rec = h2h[key];
  if (!rec) {
    return { wins: 0, losses: 0 };
  }
  return playerId === firstId
    ? { wins: rec.a, losses: rec.b }
    : { wins: rec.b, losses: rec.a };
}

function isBetterRivalry(candidate: RivalryEntry, currentBest: RivalryEntry | null): boolean {
  if (!currentBest) return true;
  if (candidate.netDiff !== currentBest.netDiff) {
    return candidate.netDiff > currentBest.netDiff;
  }
  if (candidate.totalMatches !== currentBest.totalMatches) {
    return candidate.totalMatches > currentBest.totalMatches;
  }
  if (candidate.opponentElo !== currentBest.opponentElo) {
    return candidate.opponentElo > currentBest.opponentElo;
  }
  return candidate.opponentId.localeCompare(currentBest.opponentId) < 0;
}

/**
 * Computes direct rivalries ("lo tiene de padre" and "lo tiene de hijo") for any
 * participant in the 64-player league using the canonical sparse H2H matrix.
 * Requires net difference >= 2; otherwise returns null.
 */
export function getRivalries(
  playerId: string,
  h2h: H2HMap,
  participants: readonly LeagueParticipant[],
): PlayerRivalries {
  const byId = new Map<string, LeagueParticipant>(
    participants.map((p) => [p.playerId, p]),
  );

  let bestPadre: RivalryEntry | null = null;
  let bestHijo: RivalryEntry | null = null;

  for (const [key, rec] of Object.entries(h2h)) {
    const sep = key.indexOf('|');
    if (sep <= 0 || sep >= key.length - 1) continue;
    const idA = key.slice(0, sep);
    const idB = key.slice(sep + 1);

    let opponentId: string;
    let wins: number;
    let losses: number;
    if (idA === playerId) {
      opponentId = idB;
      wins = rec.a;
      losses = rec.b;
    } else if (idB === playerId) {
      opponentId = idA;
      wins = rec.b;
      losses = rec.a;
    } else {
      continue;
    }

    const opp = byId.get(opponentId);
    if (!opp) continue;

    const totalMatches = wins + losses;
    const disadvantage = losses - wins;
    if (disadvantage >= 2) {
      const entry: RivalryEntry = {
        opponentId,
        opponentName: hydrateParticipantDisplayName(opp),
        opponentElo: opp.elo,
        wins,
        losses,
        totalMatches,
        netDiff: disadvantage,
      };
      if (isBetterRivalry(entry, bestPadre)) {
        bestPadre = entry;
      }
    }

    const advantage = wins - losses;
    if (advantage >= 2) {
      const entry: RivalryEntry = {
        opponentId,
        opponentName: hydrateParticipantDisplayName(opp),
        opponentElo: opp.elo,
        wins,
        losses,
        totalMatches,
        netDiff: advantage,
      };
      if (isBetterRivalry(entry, bestHijo)) {
        bestHijo = entry;
      }
    }
  }

  return { padre: bestPadre, hijo: bestHijo };
}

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
    h2h: {},
    lastOpponentByPlayerId: {},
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
      h2h: recordH2HResult(league.h2h, playerAId, playerBId, winnerId),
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

function moderateBackgroundBotParticipant(
  before: LeagueParticipant,
  after: LeagueParticipant,
): LeagueParticipant {
  const rawDelta = after.elo - before.elo;
  if (rawDelta === 0) {
    return after;
  }
  const deviation = before.elo - before.baseElo;
  const absDev = Math.abs(deviation);
  if (absDev < 50) {
    return after;
  }
  const pullMag = Math.min(8, Math.floor((absDev - 40) * 0.02));
  if (pullMag <= 0) {
    return after;
  }
  const pull = deviation > 0 ? -pullMag : pullMag;
  const adjustedDelta =
    rawDelta > 0 ? Math.max(1, rawDelta + pull) : Math.min(-1, rawDelta + pull);
  const nextElo = Math.max(MIN_ELO, before.elo + adjustedDelta);
  return {
    ...after,
    elo: nextElo,
    peakElo: Math.max(before.peakElo, nextElo),
    lastEloDelta: nextElo - before.elo,
  };
}

/**
 * Records a completed Ranked match for the human player, updates Elos & H2H,
 * simulates a full matchday of 31 simultaneous AI-vs-AI matches across the remaining 62 bots
 * (paired by close Elo while avoiding consecutive rematches), and picks the next opponent.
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

  // Simulate full matchday (31 simultaneous AI-vs-AI matches across all 62 remaining bots)
  let curRng = league.rngState;
  let curH2h = afterMain.league.h2h;
  const prevLastOpp = league.lastOpponentByPlayerId ?? {};
  const nextLastOpp: Record<string, string> = {
    ...prevLastOpp,
    [league.playerId]: input.opponentId,
    [input.opponentId]: league.playerId,
  };

  const unpairedBots = afterMain.league.participants
    .filter((p) => !p.isHuman && p.playerId !== input.opponentId)
    .sort((a, b) => a.elo - b.elo || a.playerId.localeCompare(b.playerId));

  const updates = new Map<string, LeagueParticipant>();
  let simulatedCount = 0;

  while (unpairedBots.length >= 2) {
    const botA = unpairedBots.shift()!;
    const avoidId = prevLastOpp[botA.playerId];
    const nonRematchIndices: number[] = [];
    for (let i = 0; i < unpairedBots.length; i += 1) {
      if (unpairedBots[i]!.playerId !== avoidId) {
        nonRematchIndices.push(i);
        if (nonRematchIndices.length >= 2) break;
      }
    }

    let chosenIdx = 0;
    if (nonRematchIndices.length === 1) {
      chosenIdx = nonRematchIndices[0]!;
    } else if (nonRematchIndices.length >= 2) {
      const idx0 = nonRematchIndices[0]!;
      const idx1 = nonRematchIndices[1]!;
      const diff0 = Math.abs(unpairedBots[idx0]!.elo - botA.elo);
      const diff1 = Math.abs(unpairedBots[idx1]!.elo - botA.elo);
      if (diff1 - diff0 <= 90) {
        const step = nextFloat(curRng);
        curRng = step.nextState;
        chosenIdx = step.value < 0.65 ? idx0 : idx1;
      } else {
        chosenIdx = idx0;
      }
    }

    const [botB] = unpairedBots.splice(chosenIdx, 1);
    if (!botB) {
      continue;
    }

    const simRes = simulateBotVsBotMatch(botA, botB, input.targetScore, curRng, input.nowMs);
    curRng = simRes.nextRngState;
    updates.set(
      simRes.updatedA.playerId,
      moderateBackgroundBotParticipant(botA, simRes.updatedA),
    );
    updates.set(
      simRes.updatedB.playerId,
      moderateBackgroundBotParticipant(botB, simRes.updatedB),
    );
    curH2h = recordH2HResult(curH2h, botA.playerId, botB.playerId, simRes.winnerId);
    nextLastOpp[botA.playerId] = botB.playerId;
    nextLastOpp[botB.playerId] = botA.playerId;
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
    h2h: curH2h,
    lastOpponentByPlayerId: nextLastOpp,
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
