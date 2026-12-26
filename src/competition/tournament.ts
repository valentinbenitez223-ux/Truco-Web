import { nextFloat } from '../engine/index.js';
import { getDivisionForElo, getTournamentPlacementBonus } from './elo.js';
import {
  applyBonusesToLeague,
  applyParticipantMatchToLeague,
  getHumanParticipant,
  getParticipantById,
  getParticipantRank,
  recordH2HResult,
} from './league.js';
import { simulateBotVsBotMatch } from './match-simulator.js';
import {
  BracketMatchSlot,
  COMPETITION_SCHEMA_VERSION,
  CompetitivePostMatchReport,
  LeagueParticipant,
  LeagueState,
  TournamentPlacement,
  TournamentRound,
  TournamentSize,
  TournamentState,
} from './types.js';

export interface CreateTournamentOptions {
  readonly size: TournamentSize;
  readonly targetScore: 15 | 30;
  readonly withFlor: boolean;
  readonly seed: number;
  readonly nowMs: number;
}

export function getRoundDescriptors(
  size: TournamentSize,
): readonly { readonly label: string; readonly shortLabel: string }[] {
  const base: { label: string; shortLabel: string }[] = [
    { label: 'Cuartos de Final', shortLabel: 'Cuartos' },
    { label: 'Semifinal', shortLabel: 'Semis' },
    { label: 'Final', shortLabel: 'Final' },
  ];
  if (size === 16) {
    return [{ label: 'Octavos de Final', shortLabel: 'Octavos' }, ...base];
  }
  if (size === 32) {
    return [
      { label: '16avos de Final', shortLabel: '16avos' },
      { label: 'Octavos de Final', shortLabel: 'Octavos' },
      ...base,
    ];
  }
  return base;
}

/**
 * Generates canonical top-vs-bottom seeded bracket order so Seed #1 and Seed #2
 * only meet in the Final (e.g. [1,8,4,5,2,7,3,6] for size=8).
 */
export function buildCanonicalBracketOrder(size: TournamentSize): number[] {
  let order = [1, 2];
  while (order.length < size) {
    const nextSum = order.length * 2 + 1;
    const expanded: number[] = [];
    for (const seedNum of order) {
      expanded.push(seedNum, nextSum - seedNum);
    }
    order = expanded;
  }
  return order;
}

function selectTournamentParticipants(
  league: LeagueState,
  size: TournamentSize,
  rngState: number,
): { readonly seeded: readonly LeagueParticipant[]; readonly nextRngState: number } {
  const human = getHumanParticipant(league);
  const bots = league.participants.filter((p) => !p.isHuman);
  let curRng = rngState;

  let chosenBots: LeagueParticipant[];
  if (bots.length <= size - 1) {
    chosenBots = [...bots];
  } else {
    const needed = size - 1;
    const sortedByElo = [...bots].sort((a, b) => b.elo - a.elo);
    const prestigeCount = size === 8 ? 2 : size === 16 ? 4 : 8;
    const selected = sortedByElo.slice(0, prestigeCount);
    const chosenIds = new Set(selected.map((b) => b.playerId));

    const remaining = sortedByElo
      .slice(prestigeCount)
      .sort((a, b) => Math.abs(a.elo - human.elo) - Math.abs(b.elo - human.elo));

    const band = remaining.filter((b) => Math.abs(b.elo - human.elo) <= 230);
    const pool = band.length >= needed - prestigeCount ? [...band] : [...remaining];

    // Deterministic weighted sample inside band
    for (let i = pool.length - 1; i > 0; i -= 1) {
      const step = nextFloat(curRng);
      curRng = step.nextState;
      const j = Math.floor(step.value * (i + 1));
      const tmp = pool[i]!;
      pool[i] = pool[j]!;
      pool[j] = tmp;
    }

    for (const bot of pool) {
      if (selected.length >= needed) break;
      if (!chosenIds.has(bot.playerId)) {
        chosenIds.add(bot.playerId);
        selected.push(bot);
      }
    }
    for (const bot of remaining) {
      if (selected.length >= needed) break;
      if (!chosenIds.has(bot.playerId)) {
        chosenIds.add(bot.playerId);
        selected.push(bot);
      }
    }
    chosenBots = selected;
  }

  const allEntrants = [human, ...chosenBots].sort(
    (a, b) =>
      b.elo - a.elo ||
      (a.isHuman ? -1 : b.isHuman ? 1 : 0) ||
      a.displayName.localeCompare(b.displayName),
  );
  return { seeded: allEntrants, nextRngState: curRng };
}

export function createTournament(
  league: LeagueState,
  options: CreateTournamentOptions,
): { readonly tournament: TournamentState; readonly league: LeagueState } {
  const cleanSeed = options.seed >>> 0 || 1;
  const selection = selectTournamentParticipants(league, options.size, cleanSeed);
  const seeded = selection.seeded;
  const bracketOrder = buildCanonicalBracketOrder(options.size);
  const roundDescriptors = getRoundDescriptors(options.size);

  const seedNumById = new Map<string, number>();
  for (let i = 0; i < seeded.length; i += 1) {
    seedNumById.set(seeded[i]!.playerId, i + 1);
  }

  const rounds: TournamentRound[] = [];
  const r0Matches: BracketMatchSlot[] = [];
  for (let i = 0; i < bracketOrder.length; i += 2) {
    const matchIndex = i / 2;
    const pA = seeded[bracketOrder[i]! - 1]!;
    const pB = seeded[bracketOrder[i + 1]! - 1]!;
    r0Matches.push({
      id: `r0_m${matchIndex}`,
      roundIndex: 0,
      matchIndex,
      playerAId: pA.playerId,
      playerAName: pA.displayName,
      playerASeed: seedNumById.get(pA.playerId) ?? null,
      playerAEloAtMatch: pA.elo,
      playerAIsHuman: pA.isHuman,
      playerBId: pB.playerId,
      playerBName: pB.displayName,
      playerBSeed: seedNumById.get(pB.playerId) ?? null,
      playerBEloAtMatch: pB.elo,
      playerBIsHuman: pB.isHuman,
      status: 'ready',
      scoreA: null,
      scoreB: null,
      handsPlayed: null,
      winnerId: null,
      eloDeltaA: null,
      eloDeltaB: null,
    });
  }

  rounds.push({
    roundIndex: 0,
    label: roundDescriptors[0]!.label,
    shortLabel: roundDescriptors[0]!.shortLabel,
    matches: r0Matches,
  });

  let matchCount = r0Matches.length / 2;
  for (let r = 1; r < roundDescriptors.length; r += 1) {
    const matches: BracketMatchSlot[] = [];
    for (let m = 0; m < matchCount; m += 1) {
      matches.push({
        id: `r${r}_m${m}`,
        roundIndex: r,
        matchIndex: m,
        playerAId: null,
        playerAName: 'Por definir',
        playerASeed: null,
        playerAEloAtMatch: null,
        playerAIsHuman: false,
        playerBId: null,
        playerBName: 'Por definir',
        playerBSeed: null,
        playerBEloAtMatch: null,
        playerBIsHuman: false,
        status: 'waiting',
        scoreA: null,
        scoreB: null,
        handsPlayed: null,
        winnerId: null,
        eloDeltaA: null,
        eloDeltaB: null,
      });
    }
    rounds.push({
      roundIndex: r,
      label: roundDescriptors[r]!.label,
      shortLabel: roundDescriptors[r]!.shortLabel,
      matches,
    });
    matchCount /= 2;
  }

  const cupName =
    options.size === 32
      ? 'Gran Copa Criolla 32'
      : options.size === 16
        ? 'Copa Criolla 16'
        : 'Copa Criolla 8';

  const tournament: TournamentState = {
    schemaVersion: COMPETITION_SCHEMA_VERSION,
    tournamentId: `t_${options.nowMs.toString(36)}_${cleanSeed.toString(36)}`,
    name: cupName,
    size: options.size,
    targetScore: options.targetScore,
    withFlor: options.withFlor,
    status: 'in_progress',
    currentRoundIndex: 0,
    rounds,
    humanPlayerId: league.playerId,
    humanEliminatedRound: null,
    humanPlacement: null,
    humanBonusElo: 0,
    humanBonusCredited: false,
    championId: null,
    championName: null,
    processedMatchIds: [],
    rngState: selection.nextRngState,
    createdAt: options.nowMs,
    updatedAt: options.nowMs,
  };

  return { tournament, league };
}

export function getCurrentHumanTournamentMatch(
  tournament: TournamentState,
): BracketMatchSlot | null {
  if (tournament.status !== 'in_progress') {
    return null;
  }
  const round = tournament.rounds[tournament.currentRoundIndex];
  if (!round) {
    return null;
  }
  return (
    round.matches.find(
      (m) =>
        m.status === 'ready' &&
        (m.playerAId === tournament.humanPlayerId || m.playerBId === tournament.humanPlayerId),
    ) ?? null
  );
}

function getPlacementForEliminationRound(
  roundIndex: number,
  totalRounds: number,
): TournamentPlacement {
  const fromEnd = totalRounds - 1 - roundIndex;
  if (fromEnd === 0) return 'runner_up';
  if (fromEnd === 1) return 'semifinal';
  if (fromEnd === 2) return 'quarterfinal';
  return 'participant';
}

function advanceWinnerIntoRound(
  rounds: TournamentRound[],
  nextRoundIndex: number,
  sourceMatchIndex: number,
  winner: LeagueParticipant,
  winnerSeed: number | null,
): void {
  const nextRound = rounds[nextRoundIndex];
  if (!nextRound) return;
  const targetMatchIdx = Math.floor(sourceMatchIndex / 2);
  const isSlotA = sourceMatchIndex % 2 === 0;
  const targetSlot = nextRound.matches[targetMatchIdx]!;

  const updatedSlot: BracketMatchSlot = isSlotA
    ? {
        ...targetSlot,
        playerAId: winner.playerId,
        playerAName: winner.displayName,
        playerASeed: winnerSeed,
        playerAEloAtMatch: winner.elo,
        playerAIsHuman: winner.isHuman,
        status: targetSlot.playerBId !== null ? 'ready' : 'waiting',
      }
    : {
        ...targetSlot,
        playerBId: winner.playerId,
        playerBName: winner.displayName,
        playerBSeed: winnerSeed,
        playerBEloAtMatch: winner.elo,
        playerBIsHuman: winner.isHuman,
        status: targetSlot.playerAId !== null ? 'ready' : 'waiting',
      };

  const nextMatches = nextRound.matches.slice();
  nextMatches[targetMatchIdx] = updatedSlot;
  rounds[nextRoundIndex] = { ...nextRound, matches: nextMatches };
}

function resolveOtherMatchesInRound(
  rounds: TournamentRound[],
  roundIndex: number,
  league: LeagueState,
  targetScore: 15 | 30,
  rngState: number,
  nowMs: number,
): { readonly league: LeagueState; readonly rngState: number } {
  let curLeague = league;
  let curRng = rngState;
  const round = rounds[roundIndex]!;
  const updatedMatches = round.matches.slice();

  for (let m = 0; m < updatedMatches.length; m += 1) {
    const slot = updatedMatches[m]!;
    if (slot.status !== 'ready' || !slot.playerAId || !slot.playerBId) {
      continue;
    }
    const pA = getParticipantById(curLeague, slot.playerAId);
    const pB = getParticipantById(curLeague, slot.playerBId);
    if (!pA || !pB) {
      continue;
    }

    const sim = simulateBotVsBotMatch(pA, pB, targetScore, curRng, nowMs);
    curRng = sim.nextRngState;

    curLeague = {
      ...curLeague,
      participants: curLeague.participants.map((p) => {
        if (p.playerId === sim.updatedA.playerId) return sim.updatedA;
        if (p.playerId === sim.updatedB.playerId) return sim.updatedB;
        return p;
      }),
      h2h: recordH2HResult(curLeague.h2h, pA.playerId, pB.playerId, sim.winnerId),
      updatedAt: nowMs,
    };

    const winner = sim.winnerId === pA.playerId ? sim.updatedA : sim.updatedB;
    const winnerSeed = sim.winnerId === pA.playerId ? slot.playerASeed : slot.playerBSeed;

    updatedMatches[m] = {
      ...slot,
      status: 'completed',
      scoreA: sim.scoreA,
      scoreB: sim.scoreB,
      handsPlayed: sim.handsPlayed,
      winnerId: sim.winnerId,
      eloDeltaA: sim.eloDeltaA,
      eloDeltaB: sim.eloDeltaB,
    };

    if (roundIndex + 1 < rounds.length) {
      advanceWinnerIntoRound(rounds, roundIndex + 1, m, winner, winnerSeed);
    }
  }

  rounds[roundIndex] = { ...round, matches: updatedMatches };
  return { league: curLeague, rngState: curRng };
}

function finalizeTournamentBonuses(
  tournament: TournamentState,
  rounds: readonly TournamentRound[],
  league: LeagueState,
  nowMs: number,
): LeagueState {
  const totalRounds = rounds.length;
  const finalRound = rounds[totalRounds - 1]!;
  const finalMatch = finalRound.matches[0]!;
  if (!finalMatch.winnerId || !finalMatch.playerAId || !finalMatch.playerBId) {
    return league;
  }

  const championId = finalMatch.winnerId;
  const runnerUpId =
    finalMatch.winnerId === finalMatch.playerAId ? finalMatch.playerBId : finalMatch.playerAId;

  const bonuses: { playerId: string; bonusElo: number; wonTitle: boolean }[] = [];

  const pushIfEligible = (
    playerId: string | null,
    placement: TournamentPlacement,
    wonTitle: boolean,
  ): void => {
    if (!playerId) return;
    // Do not double-credit human if their elimination bonus was already credited earlier
    if (playerId === tournament.humanPlayerId && tournament.humanBonusCredited) {
      return;
    }
    const bonusElo = getTournamentPlacementBonus(tournament.size, placement);
    if (bonusElo > 0 || wonTitle) {
      bonuses.push({ playerId, bonusElo, wonTitle });
    }
  };

  pushIfEligible(championId, 'champion', true);
  pushIfEligible(runnerUpId, 'runner_up', false);

  if (totalRounds >= 2) {
    const semiRound = rounds[totalRounds - 2]!;
    for (const m of semiRound.matches) {
      if (m.winnerId) {
        const loserId = m.winnerId === m.playerAId ? m.playerBId : m.playerAId;
        pushIfEligible(loserId, 'semifinal', false);
      }
    }
  }

  if (tournament.size === 32 && totalRounds >= 3) {
    const qfRound = rounds[totalRounds - 3]!;
    for (const m of qfRound.matches) {
      if (m.winnerId) {
        const loserId = m.winnerId === m.playerAId ? m.playerBId : m.playerAId;
        pushIfEligible(loserId, 'quarterfinal', false);
      }
    }
  }

  return applyBonusesToLeague(league, bonuses, nowMs);
}

export interface RecordTournamentMatchInput {
  readonly matchId: string;
  readonly playerScore: number;
  readonly opponentScore: number;
  readonly playerWon: boolean;
  readonly handsPlayed: number;
  readonly nowMs: number;
}

export interface RecordTournamentMatchOutput {
  readonly tournament: TournamentState;
  readonly league: LeagueState;
  readonly report: CompetitivePostMatchReport;
  readonly alreadyProcessed: boolean;
}

export function recordPlayerTournamentMatch(
  tournament: TournamentState,
  league: LeagueState,
  input: RecordTournamentMatchInput,
): RecordTournamentMatchOutput {
  const humanBefore = getHumanParticipant(league);
  const rankBefore = getParticipantRank(league, league.playerId);

  if (tournament.processedMatchIds.includes(input.matchId)) {
    return {
      tournament,
      league,
      alreadyProcessed: true,
      report: {
        mode: 'tournament',
        opponentName: 'Rival de Copa',
        eloBefore: humanBefore.elo,
        eloAfter: humanBefore.elo,
        matchEloDelta: 0,
        bonusEloDelta: 0,
        totalEloDelta: 0,
        divisionAfter: getDivisionForElo(humanBefore.elo),
        rankBefore,
        rankAfter: rankBefore,
        backgroundSimulatedCount: 0,
        tournamentOutcome: tournament.championId === league.playerId ? 'champion' : 'advanced',
        tournamentSize: tournament.size,
      },
    };
  }

  const rIdx = tournament.currentRoundIndex;
  const round = tournament.rounds[rIdx];
  const slot = round?.matches.find(
    (m) =>
      m.status === 'ready' &&
      (m.playerAId === tournament.humanPlayerId || m.playerBId === tournament.humanPlayerId),
  );

  if (!round || !slot || !slot.playerAId || !slot.playerBId) {
    throw new Error('No ready human tournament match found in current round');
  }

  const humanIsA = slot.playerAId === tournament.humanPlayerId;
  const oppId = humanIsA ? slot.playerBId : slot.playerAId;
  const oppName = humanIsA ? slot.playerBName : slot.playerAName;
  const winnerId = input.playerWon ? tournament.humanPlayerId : oppId;

  const eloRes = applyParticipantMatchToLeague(
    league,
    slot.playerAId,
    slot.playerBId,
    winnerId,
    input.nowMs,
  );
  let curLeague = eloRes.league;
  const matchEloDelta = humanIsA ? eloRes.deltaA : eloRes.deltaB;

  const roundsCopy = tournament.rounds.map((r) => ({ ...r, matches: r.matches.slice() }));
  const roundMatches = roundsCopy[rIdx]!.matches.slice();
  const scoreA = humanIsA ? input.playerScore : input.opponentScore;
  const scoreB = humanIsA ? input.opponentScore : input.playerScore;

  roundMatches[slot.matchIndex] = {
    ...slot,
    status: 'completed',
    scoreA,
    scoreB,
    handsPlayed: Math.max(1, input.handsPlayed),
    winnerId,
    eloDeltaA: eloRes.deltaA,
    eloDeltaB: eloRes.deltaB,
  };
  roundsCopy[rIdx] = { ...roundsCopy[rIdx]!, matches: roundMatches };

  const winnerParticipant = getParticipantById(curLeague, winnerId)!;
  const winnerSeed = winnerId === slot.playerAId ? slot.playerASeed : slot.playerBSeed;
  const totalRounds = roundsCopy.length;

  if (rIdx + 1 < totalRounds) {
    advanceWinnerIntoRound(roundsCopy, rIdx + 1, slot.matchIndex, winnerParticipant, winnerSeed);
  }

  // Simulate all other matches of the same round simultaneously
  const otherSim = resolveOtherMatchesInRound(
    roundsCopy,
    rIdx,
    curLeague,
    tournament.targetScore,
    tournament.rngState,
    input.nowMs,
  );
  curLeague = otherSim.league;
  const curRng = otherSim.rngState;

  let nextStatus: TournamentState['status'] = tournament.status;
  let nextRoundIdx = rIdx;
  let humanEliminatedRound = tournament.humanEliminatedRound;
  let humanPlacement = tournament.humanPlacement;
  let humanBonusElo = tournament.humanBonusElo;
  let humanBonusCredited = tournament.humanBonusCredited;
  let championId = tournament.championId;
  let championName = tournament.championName;
  let outcome: 'advanced' | 'champion' | 'eliminated';
  let nextRoundLabel: string | undefined;

  if (input.playerWon) {
    if (rIdx === totalRounds - 1) {
      // Human won the Final!
      nextStatus = 'completed';
      humanPlacement = 'champion';
      humanBonusElo = getTournamentPlacementBonus(tournament.size, 'champion');
      championId = tournament.humanPlayerId;
      championName = getHumanParticipant(curLeague).displayName;

      const draftTournament: TournamentState = {
        ...tournament,
        rounds: roundsCopy,
        humanBonusCredited: false,
      };
      curLeague = finalizeTournamentBonuses(draftTournament, roundsCopy, curLeague, input.nowMs);
      humanBonusCredited = true;
      outcome = 'champion';
    } else {
      nextStatus = 'in_progress';
      nextRoundIdx = rIdx + 1;
      nextRoundLabel = roundsCopy[nextRoundIdx]?.label;
      outcome = 'advanced';
    }
  } else {
    humanEliminatedRound = rIdx;
    humanPlacement = getPlacementForEliminationRound(rIdx, totalRounds);
    humanBonusElo = getTournamentPlacementBonus(tournament.size, humanPlacement);
    outcome = 'eliminated';

    if (rIdx === totalRounds - 1) {
      // Lost in the Final -> opp is Champion
      nextStatus = 'completed';
      championId = oppId;
      championName = oppName;
      const draftTournament: TournamentState = {
        ...tournament,
        rounds: roundsCopy,
        humanBonusCredited: false,
      };
      curLeague = finalizeTournamentBonuses(draftTournament, roundsCopy, curLeague, input.nowMs);
      humanBonusCredited = true;
    } else {
      // Eliminated prior to Final: immediately credit human placement bonus once
      if (humanBonusElo > 0) {
        curLeague = applyBonusesToLeague(
          curLeague,
          [{ playerId: tournament.humanPlayerId, bonusElo: humanBonusElo, wonTitle: false }],
          input.nowMs,
        );
      }
      humanBonusCredited = true;
      nextStatus = 'eliminated_pending';
      nextRoundIdx = rIdx + 1;
    }
  }

  const updatedTournament: TournamentState = {
    ...tournament,
    status: nextStatus,
    currentRoundIndex: nextRoundIdx,
    rounds: roundsCopy,
    humanEliminatedRound,
    humanPlacement,
    humanBonusElo,
    humanBonusCredited,
    championId,
    championName,
    processedMatchIds: [...tournament.processedMatchIds, input.matchId],
    rngState: curRng,
    updatedAt: input.nowMs,
  };

  const humanAfter = getHumanParticipant(curLeague);
  const rankAfter = getParticipantRank(curLeague, curLeague.playerId);

  return {
    tournament: updatedTournament,
    league: curLeague,
    alreadyProcessed: false,
    report: {
      mode: 'tournament',
      opponentName: oppName,
      eloBefore: humanBefore.elo,
      eloAfter: humanAfter.elo,
      matchEloDelta,
      bonusEloDelta: humanAfter.elo - humanBefore.elo - matchEloDelta,
      totalEloDelta: humanAfter.elo - humanBefore.elo,
      divisionAfter: getDivisionForElo(humanAfter.elo),
      rankBefore,
      rankAfter,
      backgroundSimulatedCount: Math.max(0, roundMatches.length - 1),
      tournamentOutcome: outcome,
      nextRoundLabel,
      tournamentSize: tournament.size,
    },
  };
}

/**
 * Simulates all remaining bracket rounds after human elimination until a Champion is crowned.
 */
export function simulateRemainingTournament(
  tournament: TournamentState,
  league: LeagueState,
  nowMs: number,
): { readonly tournament: TournamentState; readonly league: LeagueState } {
  if (tournament.status === 'completed') {
    return { tournament, league };
  }

  const roundsCopy = tournament.rounds.map((r) => ({ ...r, matches: r.matches.slice() }));
  let curLeague = league;
  let curRng = tournament.rngState;

  for (let r = 0; r < roundsCopy.length; r += 1) {
    const hasReady = roundsCopy[r]!.matches.some((m) => m.status === 'ready');
    if (!hasReady) continue;

    const res = resolveOtherMatchesInRound(
      roundsCopy,
      r,
      curLeague,
      tournament.targetScore,
      curRng,
      nowMs,
    );
    curLeague = res.league;
    curRng = res.rngState;
  }

  const finalMatch = roundsCopy[roundsCopy.length - 1]!.matches[0]!;
  curLeague = finalizeTournamentBonuses(tournament, roundsCopy, curLeague, nowMs);

  const champ = finalMatch.winnerId ? getParticipantById(curLeague, finalMatch.winnerId) : null;

  return {
    tournament: {
      ...tournament,
      status: 'completed',
      currentRoundIndex: roundsCopy.length - 1,
      rounds: roundsCopy,
      championId: finalMatch.winnerId,
      championName: champ?.displayName ?? null,
      rngState: curRng,
      updatedAt: nowMs,
    },
    league: curLeague,
  };
}

/**
 * Grants a one-time PvE repechaje ("Segunda oportunidad") after losing in Round 1.
 * Resets the human's round-0 match to 'ready' and clears the opponent's slot in round 1.
 */
export function applyFirstRoundSecondChance(
  tournament: TournamentState,
  nowMs: number,
): TournamentState | null {
  if (
    tournament.status !== 'eliminated_pending' ||
    tournament.humanEliminatedRound !== 0 ||
    tournament.secondChanceUsed === true
  ) {
    return null;
  }

  const r0 = tournament.rounds[0];
  if (!r0) {
    return null;
  }

  const humanSlotIdx = r0.matches.findIndex(
    (m) =>
      m.status === 'completed' &&
      (m.playerAId === tournament.humanPlayerId || m.playerBId === tournament.humanPlayerId),
  );
  if (humanSlotIdx < 0) {
    return null;
  }

  const roundsCopy = tournament.rounds.map((r) => ({ ...r, matches: r.matches.slice() }));
  const r0Matches = roundsCopy[0]!.matches.slice();
  const slot = r0Matches[humanSlotIdx]!;

  r0Matches[humanSlotIdx] = {
    ...slot,
    status: 'ready',
    scoreA: null,
    scoreB: null,
    handsPlayed: null,
    winnerId: null,
    eloDeltaA: null,
    eloDeltaB: null,
  };
  roundsCopy[0] = { ...roundsCopy[0]!, matches: r0Matches };

  if (roundsCopy.length > 1) {
    const r1 = roundsCopy[1]!;
    const r1Matches = r1.matches.slice();
    const targetMatchIdx = Math.floor(slot.matchIndex / 2);
    const isSlotA = slot.matchIndex % 2 === 0;
    const nextSlot = r1Matches[targetMatchIdx];
    if (nextSlot && nextSlot.status !== 'completed') {
      r1Matches[targetMatchIdx] = isSlotA
        ? {
            ...nextSlot,
            playerAId: null,
            playerAName: 'Por definir',
            playerASeed: null,
            playerAEloAtMatch: null,
            playerAIsHuman: false,
            status: 'waiting',
          }
        : {
            ...nextSlot,
            playerBId: null,
            playerBName: 'Por definir',
            playerBSeed: null,
            playerBEloAtMatch: null,
            playerBIsHuman: false,
            status: 'waiting',
          };
      roundsCopy[1] = { ...r1, matches: r1Matches };
    }
  }

  return {
    ...tournament,
    status: 'in_progress',
    currentRoundIndex: 0,
    rounds: roundsCopy,
    humanEliminatedRound: null,
    humanPlacement: null,
    secondChanceUsed: true,
    updatedAt: nowMs,
  };
}
