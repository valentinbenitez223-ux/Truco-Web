import { isDifficultyId, isPersonalityId } from '../ai/index.js';
import {
  ActiveMatchContext,
  COMPETITION_SCHEMA_VERSION,
  createInitialLeagueState,
  LeagueParticipant,
  LeagueState,
  MIN_ELO,
  TOTAL_LEAGUE_PARTICIPANTS,
  TournamentState,
} from '../competition/index.js';
import { TrucoStorageAdapter } from './db.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonNegSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isValidLeagueParticipant(raw: unknown): raw is LeagueParticipant {
  if (!isRecord(raw) || raw.schemaVersion !== COMPETITION_SCHEMA_VERSION) {
    return false;
  }
  if (
    typeof raw.playerId !== 'string' ||
    raw.playerId.trim().length === 0 ||
    typeof raw.isHuman !== 'boolean' ||
    typeof raw.displayName !== 'string' ||
    raw.displayName.trim().length === 0
  ) {
    return false;
  }
  if (raw.isHuman) {
    if (raw.botConfig !== null) return false;
  } else {
    if (
      !isRecord(raw.botConfig) ||
      typeof raw.botConfig.difficulty !== 'string' ||
      !isDifficultyId(raw.botConfig.difficulty) ||
      typeof raw.botConfig.personality !== 'string' ||
      !isPersonalityId(raw.botConfig.personality)
    ) {
      return false;
    }
  }

  if (
    typeof raw.baseElo !== 'number' ||
    !Number.isFinite(raw.baseElo) ||
    typeof raw.elo !== 'number' ||
    !Number.isFinite(raw.elo) ||
    raw.elo < MIN_ELO ||
    typeof raw.peakElo !== 'number' ||
    !Number.isFinite(raw.peakElo) ||
    raw.peakElo < raw.elo ||
    typeof raw.lastEloDelta !== 'number' ||
    !Number.isFinite(raw.lastEloDelta)
  ) {
    return false;
  }

  if (
    !isNonNegSafeInt(raw.matchesPlayed) ||
    !isNonNegSafeInt(raw.wins) ||
    !isNonNegSafeInt(raw.losses) ||
    raw.wins + raw.losses !== raw.matchesPlayed ||
    !isNonNegSafeInt(raw.currentStreak) ||
    !isNonNegSafeInt(raw.tournamentsWon) ||
    typeof raw.updatedAt !== 'number' ||
    !Number.isFinite(raw.updatedAt)
  ) {
    return false;
  }

  return true;
}

export function isValidLeagueState(raw: unknown): raw is LeagueState {
  if (!isRecord(raw) || raw.schemaVersion !== COMPETITION_SCHEMA_VERSION) {
    return false;
  }
  if (
    !isNonNegSafeInt(raw.seasonNumber) ||
    typeof raw.playerId !== 'string' ||
    raw.playerId.trim().length === 0 ||
    typeof raw.humanDisplayName !== 'string' ||
    raw.humanDisplayName.trim().length === 0 ||
    typeof raw.nextOpponentId !== 'string' ||
    raw.nextOpponentId.trim().length === 0 ||
    !isNonNegSafeInt(raw.matchdayNumber) ||
    typeof raw.rngState !== 'number' ||
    !Number.isFinite(raw.rngState) ||
    typeof raw.updatedAt !== 'number' ||
    !Number.isFinite(raw.updatedAt)
  ) {
    return false;
  }

  if (
    !Array.isArray(raw.participants) ||
    raw.participants.length !== TOTAL_LEAGUE_PARTICIPANTS ||
    !raw.participants.every(isValidLeagueParticipant)
  ) {
    return false;
  }

  const humanCount = raw.participants.filter((p) => p.isHuman).length;
  if (humanCount !== 1) {
    return false;
  }
  if (!raw.participants.some((p) => p.playerId === raw.nextOpponentId && !p.isHuman)) {
    return false;
  }

  if (
    !Array.isArray(raw.recentOpponentIds) ||
    !raw.recentOpponentIds.every((id) => typeof id === 'string') ||
    !Array.isArray(raw.processedMatchIds) ||
    !raw.processedMatchIds.every((id) => typeof id === 'string') ||
    !Array.isArray(raw.recentResults)
  ) {
    return false;
  }

  return true;
}

export function isValidTournamentState(raw: unknown): raw is TournamentState {
  if (!isRecord(raw) || raw.schemaVersion !== COMPETITION_SCHEMA_VERSION) {
    return false;
  }
  if (
    typeof raw.tournamentId !== 'string' ||
    raw.tournamentId.trim().length === 0 ||
    typeof raw.name !== 'string' ||
    (raw.size !== 8 && raw.size !== 16 && raw.size !== 32) ||
    (raw.targetScore !== 15 && raw.targetScore !== 30) ||
    typeof raw.withFlor !== 'boolean' ||
    (raw.status !== 'in_progress' &&
      raw.status !== 'eliminated_pending' &&
      raw.status !== 'completed') ||
    !isNonNegSafeInt(raw.currentRoundIndex) ||
    typeof raw.humanPlayerId !== 'string' ||
    typeof raw.humanBonusElo !== 'number' ||
    typeof raw.humanBonusCredited !== 'boolean' ||
    typeof raw.rngState !== 'number' ||
    typeof raw.createdAt !== 'number' ||
    typeof raw.updatedAt !== 'number'
  ) {
    return false;
  }

  const expectedRounds = raw.size === 32 ? 5 : raw.size === 16 ? 4 : 3;
  if (!Array.isArray(raw.rounds) || raw.rounds.length !== expectedRounds) {
    return false;
  }
  for (let r = 0; r < raw.rounds.length; r += 1) {
    const round = raw.rounds[r];
    if (
      !isRecord(round) ||
      round.roundIndex !== r ||
      typeof round.label !== 'string' ||
      typeof round.shortLabel !== 'string' ||
      !Array.isArray(round.matches)
    ) {
      return false;
    }
    for (const slot of round.matches) {
      if (
        !isRecord(slot) ||
        typeof slot.id !== 'string' ||
        (slot.status !== 'waiting' && slot.status !== 'ready' && slot.status !== 'completed')
      ) {
        return false;
      }
    }
  }

  return Array.isArray(raw.processedMatchIds);
}

export function isValidActiveMatchContext(raw: unknown): raw is ActiveMatchContext {
  if (!isRecord(raw)) {
    return false;
  }
  if (raw.mode !== 'quick' && raw.mode !== 'ranked' && raw.mode !== 'tournament') {
    return false;
  }
  if (raw.opponentId !== undefined && typeof raw.opponentId !== 'string') return false;
  if (raw.opponentName !== undefined && typeof raw.opponentName !== 'string') return false;
  if (
    raw.opponentEloAtStart !== undefined &&
    (typeof raw.opponentEloAtStart !== 'number' || !Number.isFinite(raw.opponentEloAtStart))
  ) {
    return false;
  }
  if (
    raw.playerEloAtStart !== undefined &&
    (typeof raw.playerEloAtStart !== 'number' || !Number.isFinite(raw.playerEloAtStart))
  ) {
    return false;
  }
  if (raw.tournamentId !== undefined && typeof raw.tournamentId !== 'string') return false;
  if (
    raw.tournamentSize !== undefined &&
    raw.tournamentSize !== 8 &&
    raw.tournamentSize !== 16 &&
    raw.tournamentSize !== 32
  ) {
    return false;
  }
  if (raw.roundIndex !== undefined && !isNonNegSafeInt(raw.roundIndex)) return false;
  if (raw.matchIndex !== undefined && !isNonNegSafeInt(raw.matchIndex)) return false;
  if (raw.roundLabel !== undefined && typeof raw.roundLabel !== 'string') return false;
  return true;
}

export async function loadOrCreateLeagueState(
  adapter: TrucoStorageAdapter,
  initSeed: number,
  nowMs: number = Date.now(),
): Promise<LeagueState> {
  try {
    const raw = await adapter.getLeagueState();
    if (isValidLeagueState(raw)) {
      return raw;
    }
  } catch {
    // Fall back to fresh league creation
  }
  const fresh = createInitialLeagueState(initSeed, nowMs);
  try {
    await adapter.putLeagueState(fresh);
  } catch {
    // Tolerate restricted/private storage
  }
  return fresh;
}

export async function saveLeagueState(
  adapter: TrucoStorageAdapter,
  league: LeagueState,
): Promise<void> {
  try {
    await adapter.putLeagueState(league);
  } catch {
    // Tolerate quota/private errors gracefully
  }
}

export async function loadActiveTournament(
  adapter: TrucoStorageAdapter,
): Promise<TournamentState | null> {
  try {
    const raw = await adapter.getActiveTournament();
    if (isValidTournamentState(raw)) {
      return raw;
    }
    return null;
  } catch {
    return null;
  }
}

export async function saveActiveTournament(
  adapter: TrucoStorageAdapter,
  tournament: TournamentState | null,
): Promise<void> {
  try {
    await adapter.putActiveTournament(tournament);
  } catch {
    // Tolerate quota/private errors gracefully
  }
}
