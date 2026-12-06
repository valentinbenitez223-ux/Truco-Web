/**
 * Pure server-side rules for Online Tournaments (4/8/16 + Leyenda bots)
 * and Online Leagues (ELO abierta & Round-Robin fixture).
 *
 * Zero Deno / DOM / Node globals: deterministic randomness enters via `RandomBytes`.
 */
import { createMulberry32 } from './engine/index.ts';
import {
  COMPETITION_NAME_MAX_LENGTH,
  getOnlineBotById,
  MAX_RECENT_LEAGUE_MATCHES,
  ONLINE_INITIAL_HUMAN_ELO,
  ONLINE_LEAGUE_MAX_PARTICIPANTS_ELO,
  ONLINE_LEAGUE_MAX_PARTICIPANTS_RR,
  OnlineBotDifficulty,
  OnlineBotPreset,
  OnlineCompetitionConfig,
  OnlineCompetitionMatch,
  OnlineCompetitionParticipant,
  OnlineCompetitionRound,
  OnlineCompetitionSnapshot,
  OnlineCompetitionState,
  OnlineCompetitionSummary,
  OnlineLeagueBotSelection,
  OnlineLeagueFormat,
  OnlineTournamentSize,
  pickTournamentLeyendaBots,
} from './engine/competition-protocol.ts';
import type { CompetitionRow } from './competition-store.ts';
import { RoomServiceError, sanitizeDisplayName, seedFromRandomBytes, type RandomBytes } from './room-logic.ts';

export const MIN_ONLINE_ELO = 600;

const INVISIBLE_CHARS_REGEX =
  /[\u0000-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u2028-\u202E\u2060-\u2069\uFEFF]/g;

export function humanParticipantId(userId: string): string {
  return `u:${userId.toLowerCase()}`;
}

export function botParticipantId(botId: string): string {
  return `b:${botId}`;
}

export function sanitizeCompetitionName(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') {
    return fallback;
  }
  const cleaned = raw
    .normalize('NFKC')
    .replace(/<[^>]*>?/g, ' ')
    .replace(INVISIBLE_CHARS_REGEX, '')
    .replace(/[<>&"'`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const clipped = Array.from(cleaned).slice(0, COMPETITION_NAME_MAX_LENGTH).join('').trim();
  return clipped.length > 0 ? clipped : fallback;
}

export function expectedEloScore(eloA: number, eloB: number): number {
  return 1 / (1 + Math.pow(10, (eloB - eloA) / 400));
}

export function getEloKFactor(elo: number, matchesPlayed: number): number {
  if (matchesPlayed < 15) {
    return 32;
  }
  if (elo >= 1650) {
    return 16;
  }
  return 24;
}

export function calculateOnlineEloChange(
  eloA: number,
  matchesA: number,
  eloB: number,
  matchesB: number,
  winner: 'A' | 'B',
): { readonly newEloA: number; readonly newEloB: number; readonly deltaA: number; readonly deltaB: number } {
  const scoreA = winner === 'A' ? 1 : 0;
  const scoreB = 1 - scoreA;
  const expA = expectedEloScore(eloA, eloB);
  const expB = 1 - expA;

  const kA = getEloKFactor(eloA, matchesA);
  const kB = getEloKFactor(eloB, matchesB);

  let rawDeltaA = Math.round(kA * (scoreA - expA));
  let rawDeltaB = Math.round(kB * (scoreB - expB));

  if (winner === 'A') {
    if (rawDeltaA < 1) rawDeltaA = 1;
    if (rawDeltaB > -1) rawDeltaB = -1;
  } else {
    if (rawDeltaB < 1) rawDeltaB = 1;
    if (rawDeltaA > -1) rawDeltaA = -1;
  }

  const newEloA = Math.max(MIN_ONLINE_ELO, eloA + rawDeltaA);
  const newEloB = Math.max(MIN_ONLINE_ELO, eloB + rawDeltaB);

  return {
    newEloA,
    newEloB,
    deltaA: newEloA - eloA,
    deltaB: newEloB - eloB,
  };
}

export function createHumanParticipant(
  userId: string,
  displayName: string,
  joinedAt: string,
): OnlineCompetitionParticipant {
  return {
    id: humanParticipantId(userId),
    userId: userId.toLowerCase(),
    botId: null,
    isBot: false,
    displayName: sanitizeDisplayName(displayName, 'Jugador'),
    difficulty: null,
    personality: null,
    elo: ONLINE_INITIAL_HUMAN_ELO,
    lastEloDelta: 0,
    matchesPlayed: 0,
    wins: 0,
    losses: 0,
    pointsFor: 0,
    pointsAgainst: 0,
    currentStreak: 0,
    seed: null,
    joinedAt,
  };
}

export function createBotParticipant(
  preset: OnlineBotPreset,
  joinedAt: string,
  difficultyOverride?: OnlineBotDifficulty,
): OnlineCompetitionParticipant {
  const difficulty = difficultyOverride ?? preset.difficulty;
  return {
    id: botParticipantId(preset.id),
    userId: null,
    botId: preset.id,
    isBot: true,
    displayName: preset.name,
    difficulty,
    personality: preset.personality,
    elo: preset.baseElo,
    lastEloDelta: 0,
    matchesPlayed: 0,
    wins: 0,
    losses: 0,
    pointsFor: 0,
    pointsAgainst: 0,
    currentStreak: 0,
    seed: null,
    joinedAt,
  };
}

export function simulateBotVsBotOutcome(
  botA: OnlineCompetitionParticipant,
  botB: OnlineCompetitionParticipant,
  targetScore: 15 | 30,
  randomBytes: RandomBytes,
): {
  readonly scoreA: number;
  readonly scoreB: number;
  readonly handsPlayed: number;
  readonly winnerId: string;
} {
  const rng = createMulberry32(seedFromRandomBytes(randomBytes) || 1);
  const r1 = rng();
  const r2 = rng();
  const r3 = rng();

  const pA = expectedEloScore(botA.elo, botB.elo);
  const aWins = r1 < pA;

  const winnerParticipant = aWins ? botA : botB;
  const loserParticipant = aWins ? botB : botA;

  const eloGap = Math.max(-400, Math.min(600, winnerParticipant.elo - loserParticipant.elo));
  const meanRatio = Math.max(0.28, Math.min(0.86, 0.76 - eloGap / 1150));
  const triangularJitter = (r2 + r3 - 1) * 0.2;
  const minLoserScore = targetScore === 15 ? 3 : 6;
  const rawLoserScore = Math.round(targetScore * (meanRatio + triangularJitter));
  const loserScore = Math.max(minLoserScore, Math.min(targetScore - 1, rawLoserScore));

  const scoreA = aWins ? targetScore : loserScore;
  const scoreB = aWins ? loserScore : targetScore;
  const handsPlayed = Math.max(3, Math.round((scoreA + scoreB) / 3.8));

  return {
    scoreA,
    scoreB,
    handsPlayed,
    winnerId: winnerParticipant.id,
  };
}

// ---------------------------------------------------------------------------
// Tournament bracket helpers (4 / 8 / 16)
// ---------------------------------------------------------------------------

export function buildBitReversalOrder(size: OnlineTournamentSize): readonly number[] {
  if (size === 4) {
    return [0, 2, 1, 3];
  }
  if (size === 8) {
    return [0, 4, 2, 6, 1, 5, 3, 7];
  }
  return [0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15];
}

function roundMetaForTournament(
  totalRounds: number,
  roundIndex: number,
): { readonly label: string; readonly shortLabel: string } {
  const fromFinal = totalRounds - 1 - roundIndex;
  switch (fromFinal) {
    case 0:
      return { label: 'Final', shortLabel: 'Final' };
    case 1:
      return { label: 'Semifinales', shortLabel: 'Semi' };
    case 2:
      return { label: 'Cuartos de Final', shortLabel: 'Cuartos' };
    default:
      return { label: 'Octavos de Final', shortLabel: 'Octavos' };
  }
}

export interface MatchSettlementInput {
  readonly matchId: string;
  readonly scoreA: number;
  readonly scoreB: number;
  readonly handsPlayed: number;
  readonly winnerId: string;
  readonly settledBy: 'room' | 'bot_match' | 'sim' | 'abandon';
}

function findParticipant(
  participants: readonly OnlineCompetitionParticipant[],
  id: string | null,
): OnlineCompetitionParticipant | undefined {
  return id ? participants.find((p) => p.id === id) : undefined;
}

function updateParticipantStatsAfterMatch(
  participants: readonly OnlineCompetitionParticipant[],
  playerAId: string,
  playerBId: string,
  winnerId: string,
  scoreA: number,
  scoreB: number,
): {
  readonly participants: OnlineCompetitionParticipant[];
  readonly eloDeltaA: number;
  readonly eloDeltaB: number;
} {
  const pA = findParticipant(participants, playerAId);
  const pB = findParticipant(participants, playerBId);
  if (!pA || !pB) {
    throw new RoomServiceError('INTERNAL_ERROR', 'Participantes del cruce inexistentes');
  }

  const aWon = winnerId === pA.id;
  const eloChange = calculateOnlineEloChange(
    pA.elo,
    pA.matchesPlayed,
    pB.elo,
    pB.matchesPlayed,
    aWon ? 'A' : 'B',
  );

  const next = participants.map((p) => {
    if (p.id === pA.id) {
      return {
        ...p,
        elo: eloChange.newEloA,
        lastEloDelta: eloChange.deltaA,
        matchesPlayed: p.matchesPlayed + 1,
        wins: p.wins + (aWon ? 1 : 0),
        losses: p.losses + (aWon ? 0 : 1),
        pointsFor: p.pointsFor + scoreA,
        pointsAgainst: p.pointsAgainst + scoreB,
        currentStreak: aWon ? p.currentStreak + 1 : 0,
      };
    }
    if (p.id === pB.id) {
      return {
        ...p,
        elo: eloChange.newEloB,
        lastEloDelta: eloChange.deltaB,
        matchesPlayed: p.matchesPlayed + 1,
        wins: p.wins + (aWon ? 0 : 1),
        losses: p.losses + (aWon ? 1 : 0),
        pointsFor: p.pointsFor + scoreB,
        pointsAgainst: p.pointsAgainst + scoreA,
        currentStreak: aWon ? 0 : p.currentStreak + 1,
      };
    }
    return p;
  });

  return {
    participants: next,
    eloDeltaA: eloChange.deltaA,
    eloDeltaB: eloChange.deltaB,
  };
}

function settleTournamentMatchInState(
  state: OnlineCompetitionState,
  settlement: MatchSettlementInput,
  nowIso: string,
): { readonly state: OnlineCompetitionState; readonly changed: boolean } {
  let targetRoundIdx = -1;
  let targetMatchIdx = -1;
  let targetMatch: OnlineCompetitionMatch | null = null;

  for (let r = 0; r < state.rounds.length; r += 1) {
    const matches = state.rounds[r]!.matches;
    for (let m = 0; m < matches.length; m += 1) {
      if (matches[m]!.id === settlement.matchId) {
        targetRoundIdx = r;
        targetMatchIdx = m;
        targetMatch = matches[m]!;
        break;
      }
    }
    if (targetMatch) {
      break;
    }
  }

  if (!targetMatch) {
    throw new RoomServiceError('INVALID_REQUEST', 'Cruce de torneo no encontrado');
  }
  if (targetMatch.status === 'completed') {
    return { state, changed: false };
  }
  if (!targetMatch.playerAId || !targetMatch.playerBId) {
    throw new RoomServiceError('INVALID_REQUEST', 'El cruce todavía espera rival');
  }
  if (settlement.winnerId !== targetMatch.playerAId && settlement.winnerId !== targetMatch.playerBId) {
    throw new RoomServiceError('INVALID_REQUEST', 'Ganador inválido para este cruce');
  }

  const statRes = updateParticipantStatsAfterMatch(
    state.participants,
    targetMatch.playerAId,
    targetMatch.playerBId,
    settlement.winnerId,
    settlement.scoreA,
    settlement.scoreB,
  );

  const roundsCopy: {
    roundIndex: number;
    label: string;
    shortLabel: string;
    matches: OnlineCompetitionMatch[];
  }[] = state.rounds.map((r) => ({
    ...r,
    matches: r.matches.map((m) => ({ ...m })),
  }));

  roundsCopy[targetRoundIdx]!.matches[targetMatchIdx] = {
    ...targetMatch,
    status: 'completed',
    scoreA: settlement.scoreA,
    scoreB: settlement.scoreB,
    handsPlayed: settlement.handsPlayed,
    winnerId: settlement.winnerId,
    eloDeltaA: statRes.eloDeltaA,
    eloDeltaB: statRes.eloDeltaB,
    settledBy: settlement.settledBy,
    updatedAt: nowIso,
  };

  let championId = state.championId;
  let championName = state.championName;

  if (targetRoundIdx + 1 < roundsCopy.length) {
    const nextRound = roundsCopy[targetRoundIdx + 1]!;
    const nextMatchIndex = Math.floor(targetMatchIdx / 2);
    const prevSlot = nextRound.matches[nextMatchIndex]!;
    const placeInA = targetMatchIdx % 2 === 0;
    const updatedNext: OnlineCompetitionMatch = {
      ...prevSlot,
      playerAId: placeInA ? settlement.winnerId : prevSlot.playerAId,
      playerBId: !placeInA ? settlement.winnerId : prevSlot.playerBId,
      updatedAt: nowIso,
    };
    const bothFilled = Boolean(updatedNext.playerAId && updatedNext.playerBId);
    nextRound.matches[nextMatchIndex] = {
      ...updatedNext,
      status: bothFilled && updatedNext.status === 'waiting' ? 'ready' : updatedNext.status,
    };
  } else {
    championId = settlement.winnerId;
    championName = findParticipant(statRes.participants, settlement.winnerId)?.displayName ?? null;
  }

  return {
    changed: true,
    state: {
      ...state,
      participants: statRes.participants,
      rounds: roundsCopy,
      championId,
      championName,
    },
  };
}

function autoSimulateReadyTournamentBotMatches(
  state: OnlineCompetitionState,
  targetScore: 15 | 30,
  randomBytes: RandomBytes,
  nowIso: string,
): OnlineCompetitionState {
  let current = state;
  for (;;) {
    let simulatedOne = false;
    for (const round of current.rounds) {
      for (const match of round.matches) {
        if (match.status !== 'ready' || !match.playerAId || !match.playerBId) {
          continue;
        }
        const pA = findParticipant(current.participants, match.playerAId);
        const pB = findParticipant(current.participants, match.playerBId);
        if (!pA || !pB || !pA.isBot || !pB.isBot) {
          continue;
        }
        const outcome = simulateBotVsBotOutcome(pA, pB, targetScore, randomBytes);
        const res = settleTournamentMatchInState(
          current,
          {
            matchId: match.id,
            scoreA: outcome.scoreA,
            scoreB: outcome.scoreB,
            handsPlayed: outcome.handsPlayed,
            winnerId: outcome.winnerId,
            settledBy: 'sim',
          },
          nowIso,
        );
        current = res.state;
        simulatedOne = true;
        break;
      }
      if (simulatedOne) {
        break;
      }
    }
    if (!simulatedOne) {
      break;
    }
  }
  return current;
}

export function startTournamentState(
  state: OnlineCompetitionState,
  config: OnlineCompetitionConfig,
  randomBytes: RandomBytes,
  nowIso: string,
): OnlineCompetitionState {
  const size = config.size ?? 8;
  const humans = state.participants.filter((p) => !p.isBot);
  if (humans.length === 0) {
    throw new RoomServiceError('INVALID_REQUEST', 'Se necesita al menos un jugador para iniciar');
  }
  if (humans.length > size) {
    throw new RoomServiceError('INVALID_REQUEST', `Hay más jugadores que el cupo de ${size}`);
  }

  const missingBots = size - humans.length;
  const pickedBots = pickTournamentLeyendaBots(missingBots);
  if (pickedBots.length < missingBots) {
    throw new RoomServiceError('INTERNAL_ERROR', 'No hay suficientes bots disponibles');
  }

  const botParticipants = pickedBots.map((preset) =>
    createBotParticipant(preset, nowIso, 'leyenda'),
  );

  const orderedSlots: (OnlineCompetitionParticipant | null)[] = Array.from(
    { length: size },
    () => null,
  );
  const placementOrder = buildBitReversalOrder(size);

  for (let i = 0; i < humans.length; i += 1) {
    const slotIdx = placementOrder[i]!;
    orderedSlots[slotIdx] = humans[i]!;
  }

  let botCursor = 0;
  for (let i = 0; i < size; i += 1) {
    const slotIdx = placementOrder[i]!;
    if (!orderedSlots[slotIdx]) {
      orderedSlots[slotIdx] = botParticipants[botCursor]!;
      botCursor += 1;
    }
  }

  const seededParticipants: OnlineCompetitionParticipant[] = orderedSlots.map((p, idx) => ({
    ...p!,
    seed: idx + 1,
  }));

  const totalRounds = Math.log2(size);
  const rounds: OnlineCompetitionRound[] = [];

  for (let r = 0; r < totalRounds; r += 1) {
    const meta = roundMetaForTournament(totalRounds, r);
    const matchCount = size >> (r + 1);
    const matches: OnlineCompetitionMatch[] = [];
    for (let m = 0; m < matchCount; m += 1) {
      const playerAId = r === 0 ? seededParticipants[m * 2]!.id : null;
      const playerBId = r === 0 ? seededParticipants[m * 2 + 1]!.id : null;
      matches.push({
        id: `t_r${r}_m${m}`,
        roundIndex: r,
        matchIndex: m,
        playerAId,
        playerBId,
        status: r === 0 ? 'ready' : 'waiting',
        roomId: null,
        roomCode: null,
        startedByUserId: null,
        scoreA: null,
        scoreB: null,
        handsPlayed: null,
        winnerId: null,
        eloDeltaA: null,
        eloDeltaB: null,
        settledBy: null,
        updatedAt: nowIso,
      });
    }
    rounds.push({
      roundIndex: r,
      label: meta.label,
      shortLabel: meta.shortLabel,
      matches,
    });
  }

  const initialState: OnlineCompetitionState = {
    participants: seededParticipants,
    rounds,
    activeMatches: [],
    recentMatches: [],
    championId: null,
    championName: null,
  };

  return autoSimulateReadyTournamentBotMatches(
    initialState,
    config.targetScore,
    randomBytes,
    nowIso,
  );
}

// ---------------------------------------------------------------------------
// League helpers (ELO abierta & Round-Robin Fixture)
// ---------------------------------------------------------------------------

export function sortLeagueStandings(
  participants: readonly OnlineCompetitionParticipant[],
  format: OnlineLeagueFormat,
): OnlineCompetitionParticipant[] {
  return participants.slice().sort((a, b) => {
    if (format === 'round_robin') {
      const ptsDiff = b.wins * 3 - a.wins * 3;
      if (ptsDiff !== 0) return ptsDiff;
      const diffA = a.pointsFor - a.pointsAgainst;
      const diffB = b.pointsFor - b.pointsAgainst;
      if (diffB !== diffA) return diffB - diffA;
      if (b.pointsFor !== a.pointsFor) return b.pointsFor - a.pointsFor;
    }
    if (b.elo !== a.elo) return b.elo - a.elo;
    if (b.wins !== a.wins) return b.wins - a.wins;
    const diffA = a.pointsFor - a.pointsAgainst;
    const diffB = b.pointsFor - b.pointsAgainst;
    if (diffB !== diffA) return diffB - diffA;
    if (a.joinedAt !== b.joinedAt) return a.joinedAt < b.joinedAt ? -1 : 1;
    return a.id.localeCompare(b.id);
  });
}

export function buildLeagueBotParticipants(
  selections: readonly OnlineLeagueBotSelection[],
  existingParticipants: readonly OnlineCompetitionParticipant[],
  isActiveElo: boolean,
  maxParticipants: number,
  nowIso: string,
): OnlineCompetitionParticipant[] {
  const existingHumans = existingParticipants.filter((p) => !p.isBot);
  const existingBotsByBotId = new Map<string, OnlineCompetitionParticipant>();
  for (const p of existingParticipants) {
    if (p.isBot && p.botId) {
      existingBotsByBotId.set(p.botId, p);
    }
  }

  const nextBotIds = new Set<string>();
  const nextBots: OnlineCompetitionParticipant[] = [];

  // Preserve bots that already played in an active ELO league
  if (isActiveElo) {
    for (const p of existingParticipants) {
      if (!p.isBot || !p.botId || p.matchesPlayed === 0) {
        continue;
      }
      const override = selections.find((s) => s.botId === p.botId)?.difficulty;
      nextBotIds.add(p.botId);
      nextBots.push(override ? { ...p, difficulty: override } : p);
    }
  }

  for (const sel of selections) {
    if (nextBotIds.has(sel.botId)) {
      continue;
    }
    const preset = getOnlineBotById(sel.botId);
    if (!preset) {
      throw new RoomServiceError('INVALID_REQUEST', `Bot desconocido: ${sel.botId}`);
    }
    const existing = existingBotsByBotId.get(sel.botId);
    if (existing) {
      nextBotIds.add(sel.botId);
      nextBots.push(sel.difficulty ? { ...existing, difficulty: sel.difficulty } : existing);
    } else {
      nextBotIds.add(sel.botId);
      nextBots.push(createBotParticipant(preset, nowIso, sel.difficulty));
    }
  }

  const combined = [...existingHumans, ...nextBots];
  if (combined.length > maxParticipants) {
    throw new RoomServiceError(
      'INVALID_REQUEST',
      `El máximo de participantes para esta liga es ${maxParticipants}`,
    );
  }
  return combined;
}

export function generateBergerSchedule(
  participantIds: readonly string[],
): (readonly [string, string])[][] {
  const pool: (string | null)[] = participantIds.slice();
  if (pool.length % 2 === 1) {
    pool.push(null);
  }
  const n = pool.length;
  if (n < 2) {
    return [];
  }
  const roundsCount = n - 1;
  const fixed = pool[0]!;
  const rotating = pool.slice(1);
  const schedule: (readonly [string, string])[][] = [];

  for (let r = 0; r < roundsCount; r += 1) {
    const circle = [fixed, ...rotating];
    const pairings: (readonly [string, string])[] = [];
    for (let i = 0; i < n / 2; i += 1) {
      const a = circle[i] ?? null;
      const b = circle[n - 1 - i] ?? null;
      if (a && b) {
        pairings.push([a, b]);
      }
    }
    schedule.push(pairings);
    const last = rotating.pop();
    if (last !== undefined) {
      rotating.unshift(last);
    }
  }
  return schedule;
}

function autoSimulateEligibleRoundRobinBotMatches(
  state: OnlineCompetitionState,
  targetScore: 15 | 30,
  randomBytes: RandomBytes,
  nowIso: string,
): OnlineCompetitionState {
  let current = state;
  const roundsCopy: {
    roundIndex: number;
    label: string;
    shortLabel: string;
    matches: OnlineCompetitionMatch[];
  }[] = current.rounds.map((r) => ({
    ...r,
    matches: r.matches.map((m) => ({ ...m })),
  }));

  for (let r = 0; r < roundsCopy.length; r += 1) {
    const round = roundsCopy[r]!;
    const prevRoundAllComplete =
      r === 0 || roundsCopy[r - 1]!.matches.every((m) => m.status === 'completed');
    const thisRoundHasCompletedOrActive = round.matches.some(
      (m) => m.status === 'completed' || m.status === 'in_progress',
    );
    if (!prevRoundAllComplete && !thisRoundHasCompletedOrActive) {
      break;
    }

    for (let m = 0; m < round.matches.length; m += 1) {
      const match = round.matches[m]!;
      if (match.status !== 'ready' || !match.playerAId || !match.playerBId) {
        continue;
      }
      const pA = findParticipant(current.participants, match.playerAId);
      const pB = findParticipant(current.participants, match.playerBId);
      if (!pA || !pB || !pA.isBot || !pB.isBot) {
        continue;
      }
      const outcome = simulateBotVsBotOutcome(pA, pB, targetScore, randomBytes);
      const statRes = updateParticipantStatsAfterMatch(
        current.participants,
        match.playerAId,
        match.playerBId,
        outcome.winnerId,
        outcome.scoreA,
        outcome.scoreB,
      );
      round.matches[m] = {
        ...match,
        status: 'completed',
        scoreA: outcome.scoreA,
        scoreB: outcome.scoreB,
        handsPlayed: outcome.handsPlayed,
        winnerId: outcome.winnerId,
        eloDeltaA: statRes.eloDeltaA,
        eloDeltaB: statRes.eloDeltaB,
        settledBy: 'sim',
        updatedAt: nowIso,
      };
      current = {
        ...current,
        participants: statRes.participants,
        rounds: roundsCopy,
      };
    }
  }

  const allCompleted =
    roundsCopy.length > 0 &&
    roundsCopy.every((r) => r.matches.every((m) => m.status === 'completed'));

  if (allCompleted) {
    const top = sortLeagueStandings(current.participants, 'round_robin')[0] ?? null;
    return {
      ...current,
      rounds: roundsCopy,
      championId: top?.id ?? null,
      championName: top?.displayName ?? null,
    };
  }

  return {
    ...current,
    rounds: roundsCopy,
  };
}

export function startRoundRobinLeagueState(
  state: OnlineCompetitionState,
  config: OnlineCompetitionConfig,
  randomBytes: RandomBytes,
  nowIso: string,
): OnlineCompetitionState {
  if (state.participants.length < 2) {
    throw new RoomServiceError(
      'INVALID_REQUEST',
      'Se necesitan al menos 2 participantes para armar el fixture',
    );
  }
  if (state.participants.length > ONLINE_LEAGUE_MAX_PARTICIPANTS_RR) {
    throw new RoomServiceError(
      'INVALID_REQUEST',
      `El fixture admite hasta ${ONLINE_LEAGUE_MAX_PARTICIPANTS_RR} participantes`,
    );
  }

  const schedule = generateBergerSchedule(state.participants.map((p) => p.id));
  const rounds: OnlineCompetitionRound[] = schedule.map((pairings, r) => ({
    roundIndex: r,
    label: `Fecha ${r + 1}`,
    shortLabel: `F${r + 1}`,
    matches: pairings.map(([playerAId, playerBId], m) => ({
      id: `l_r${r}_m${m}`,
      roundIndex: r,
      matchIndex: m,
      playerAId,
      playerBId,
      status: 'ready',
      roomId: null,
      roomCode: null,
      startedByUserId: null,
      scoreA: null,
      scoreB: null,
      handsPlayed: null,
      winnerId: null,
      eloDeltaA: null,
      eloDeltaB: null,
      settledBy: null,
      updatedAt: nowIso,
    })),
  }));

  const initial: OnlineCompetitionState = {
    ...state,
    rounds,
    activeMatches: [],
    recentMatches: [],
    championId: null,
    championName: null,
  };

  return autoSimulateEligibleRoundRobinBotMatches(
    initial,
    config.targetScore,
    randomBytes,
    nowIso,
  );
}

// ---------------------------------------------------------------------------
// Unified Match Settlement (called from room-service or report_bot_match)
// ---------------------------------------------------------------------------

export function applyMatchResultToCompetition(
  row: CompetitionRow,
  settlement: MatchSettlementInput,
  randomBytes: RandomBytes,
  nowIso: string,
): {
  readonly status: CompetitionRow['status'];
  readonly state: OnlineCompetitionState;
  readonly settledMatch: OnlineCompetitionMatch;
  readonly changed: boolean;
} {
  if (row.kind === 'tournament') {
    const res = settleTournamentMatchInState(row.state, settlement, nowIso);
    if (!res.changed) {
      const existing =
        res.state.rounds.flatMap((r) => r.matches).find((m) => m.id === settlement.matchId)!;
      return {
        status: row.status,
        state: row.state,
        settledMatch: existing,
        changed: false,
      };
    }
    const simulated = autoSimulateReadyTournamentBotMatches(
      res.state,
      row.config.targetScore,
      randomBytes,
      nowIso,
    );
    const settledMatch = simulated.rounds
      .flatMap((r) => r.matches)
      .find((m) => m.id === settlement.matchId)!;
    const isFinished = Boolean(simulated.championId);
    return {
      status: isFinished ? 'FINISHED' : 'ACTIVE',
      state: simulated,
      settledMatch,
      changed: true,
    };
  }

  const leagueFormat = row.config.leagueFormat ?? 'elo';
  if (leagueFormat === 'round_robin') {
    const existingCompleted = row.state.rounds
      .flatMap((r) => r.matches)
      .find((m) => m.id === settlement.matchId && m.status === 'completed');
    if (existingCompleted) {
      return {
        status: row.status,
        state: row.state,
        settledMatch: existingCompleted,
        changed: false,
      };
    }

    let foundMatch: OnlineCompetitionMatch | null = null;
    let targetR = -1;
    let targetM = -1;
    for (let r = 0; r < row.state.rounds.length; r += 1) {
      const matches = row.state.rounds[r]!.matches;
      for (let m = 0; m < matches.length; m += 1) {
        if (matches[m]!.id === settlement.matchId) {
          targetR = r;
          targetM = m;
          foundMatch = matches[m]!;
          break;
        }
      }
      if (foundMatch) break;
    }

    if (!foundMatch || !foundMatch.playerAId || !foundMatch.playerBId) {
      throw new RoomServiceError('INVALID_REQUEST', 'Cruce de fixture no encontrado');
    }

    const statRes = updateParticipantStatsAfterMatch(
      row.state.participants,
      foundMatch.playerAId,
      foundMatch.playerBId,
      settlement.winnerId,
      settlement.scoreA,
      settlement.scoreB,
    );

    const roundsCopy = row.state.rounds.map((r, rIdx) =>
      rIdx !== targetR
        ? r
        : {
            ...r,
            matches: r.matches.map((m, mIdx) =>
              mIdx !== targetM
                ? m
                : {
                    ...m,
                    status: 'completed' as const,
                    scoreA: settlement.scoreA,
                    scoreB: settlement.scoreB,
                    handsPlayed: settlement.handsPlayed,
                    winnerId: settlement.winnerId,
                    eloDeltaA: statRes.eloDeltaA,
                    eloDeltaB: statRes.eloDeltaB,
                    settledBy: settlement.settledBy,
                    updatedAt: nowIso,
                  },
            ),
          },
    );

    const updated = autoSimulateEligibleRoundRobinBotMatches(
      {
        ...row.state,
        participants: statRes.participants,
        rounds: roundsCopy,
      },
      row.config.targetScore,
      randomBytes,
      nowIso,
    );

    const settledMatch = updated.rounds
      .flatMap((r) => r.matches)
      .find((m) => m.id === settlement.matchId)!;

    return {
      status: updated.championId ? 'FINISHED' : 'ACTIVE',
      state: updated,
      settledMatch,
      changed: true,
    };
  }

  // ELO open league
  const alreadyRecent = row.state.recentMatches.find((m) => m.id === settlement.matchId);
  if (alreadyRecent) {
    return {
      status: row.status,
      state: row.state,
      settledMatch: alreadyRecent,
      changed: false,
    };
  }

  const active = row.state.activeMatches.find((m) => m.id === settlement.matchId);
  if (!active || !active.playerAId || !active.playerBId) {
    throw new RoomServiceError('INVALID_REQUEST', 'Cruce de liga ELO no encontrado');
  }

  const statRes = updateParticipantStatsAfterMatch(
    row.state.participants,
    active.playerAId,
    active.playerBId,
    settlement.winnerId,
    settlement.scoreA,
    settlement.scoreB,
  );

  const settledMatch: OnlineCompetitionMatch = {
    ...active,
    status: 'completed',
    scoreA: settlement.scoreA,
    scoreB: settlement.scoreB,
    handsPlayed: settlement.handsPlayed,
    winnerId: settlement.winnerId,
    eloDeltaA: statRes.eloDeltaA,
    eloDeltaB: statRes.eloDeltaB,
    settledBy: settlement.settledBy,
    updatedAt: nowIso,
  };

  return {
    status: row.status,
    changed: true,
    settledMatch,
    state: {
      ...row.state,
      participants: statRes.participants,
      activeMatches: row.state.activeMatches.filter((m) => m.id !== active.id),
      recentMatches: [settledMatch, ...row.state.recentMatches].slice(0, MAX_RECENT_LEAGUE_MATCHES),
    },
  };
}

export function simulateEloBotRoundInState(
  row: CompetitionRow,
  generateId: () => string,
  randomBytes: RandomBytes,
  nowIso: string,
): { readonly state: OnlineCompetitionState; readonly simulatedCount: number } {
  const bots = row.state.participants.filter((p) => p.isBot);
  if (bots.length < 2) {
    throw new RoomServiceError('INVALID_REQUEST', 'Se necesitan al menos 2 bots en la liga');
  }

  const rng = createMulberry32(seedFromRandomBytes(randomBytes) || 1);
  const shuffled = bots.slice();
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = shuffled[i]!;
    shuffled[i] = shuffled[j]!;
    shuffled[j] = tmp;
  }

  let currentParticipants = row.state.participants;
  const newMatches: OnlineCompetitionMatch[] = [];

  for (let i = 0; i + 1 < shuffled.length; i += 2) {
    const botA = findParticipant(currentParticipants, shuffled[i]!.id)!;
    const botB = findParticipant(currentParticipants, shuffled[i + 1]!.id)!;
    const outcome = simulateBotVsBotOutcome(
      botA,
      botB,
      row.config.targetScore,
      randomBytes,
    );
    const statRes = updateParticipantStatsAfterMatch(
      currentParticipants,
      botA.id,
      botB.id,
      outcome.winnerId,
      outcome.scoreA,
      outcome.scoreB,
    );
    currentParticipants = statRes.participants;
    newMatches.push({
      id: `elo_sim_${generateId().slice(0, 8)}`,
      roundIndex: 0,
      matchIndex: newMatches.length,
      playerAId: botA.id,
      playerBId: botB.id,
      status: 'completed',
      roomId: null,
      roomCode: null,
      startedByUserId: null,
      scoreA: outcome.scoreA,
      scoreB: outcome.scoreB,
      handsPlayed: outcome.handsPlayed,
      winnerId: outcome.winnerId,
      eloDeltaA: statRes.eloDeltaA,
      eloDeltaB: statRes.eloDeltaB,
      settledBy: 'sim',
      updatedAt: nowIso,
    });
  }

  return {
    simulatedCount: newMatches.length,
    state: {
      ...row.state,
      participants: currentParticipants,
      recentMatches: [...newMatches, ...row.state.recentMatches].slice(0, MAX_RECENT_LEAGUE_MATCHES),
    },
  };
}

export function maxLeagueParticipantsForConfig(config: OnlineCompetitionConfig): number {
  return (config.leagueFormat ?? 'elo') === 'round_robin'
    ? ONLINE_LEAGUE_MAX_PARTICIPANTS_RR
    : ONLINE_LEAGUE_MAX_PARTICIPANTS_ELO;
}

export function toCompetitionSnapshot(row: CompetitionRow): OnlineCompetitionSnapshot {
  return {
    id: row.id,
    code: row.code,
    kind: row.kind,
    status: row.status,
    name: row.name,
    config: row.config,
    hostUserId: row.host_user_id,
    version: row.version,
    state: row.state,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function toCompetitionSummary(row: CompetitionRow): OnlineCompetitionSummary {
  const humanCount = row.state.participants.filter((p) => !p.isBot).length;
  const botCount = row.state.participants.length - humanCount;
  return {
    id: row.id,
    code: row.code,
    kind: row.kind,
    status: row.status,
    name: row.name,
    config: row.config,
    hostUserId: row.host_user_id,
    participantCount: row.state.participants.length,
    humanCount,
    botCount,
    updatedAt: row.updated_at,
  };
}
