import { MatchPhase } from '../engine/index.js';
import { isDifficultyId, isPersonalityId, isTeamSignalId } from '../ai/public-meta.js';
import { isValidActiveMatchContext } from './competition-storage.js';
import { TrucoStorageAdapter } from './db.js';
import { isBotSpeed, isFaltaEnvidoMode, isFlorScoringMode, isTrucoResponderMode } from './preferences.js';
import { ActiveMatchSnapshot, STORAGE_SCHEMA_VERSION } from './types.js';

const VALID_PHASES: ReadonlySet<MatchPhase> = new Set([
  'PLAYING',
  'AWAITING_ENVIDO_RESPONSE',
  'AWAITING_FLOR_RESPONSE',
  'AWAITING_TRUCO_RESPONSE',
  'HAND_OVER',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTuple2Number(value: unknown): value is [number, number] {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === 'number' &&
    Number.isFinite(value[0]) &&
    typeof value[1] === 'number' &&
    Number.isFinite(value[1])
  );
}

function isValidHandBreakdown(raw: unknown): boolean {
  if (!isRecord(raw)) {
    return false;
  }
  return (
    isTuple2Number(raw.flor) &&
    isTuple2Number(raw.envido) &&
    isTuple2Number(raw.truco) &&
    isTuple2Number(raw.mazo) &&
    isTuple2Number(raw.hand) &&
    Array.isArray(raw.details) &&
    raw.details.every((item) => typeof item === 'string')
  );
}

function isValidMatchBreakdown(raw: unknown): boolean {
  if (!isRecord(raw)) {
    return false;
  }
  return (
    isTuple2Number(raw.flor) &&
    isTuple2Number(raw.envido) &&
    isTuple2Number(raw.truco) &&
    isTuple2Number(raw.mazo) &&
    isTuple2Number(raw.hand) &&
    typeof raw.handsPlayed === 'number' &&
    Number.isInteger(raw.handsPlayed) &&
    raw.handsPlayed >= 1
  );
}

function isValidMatchState(raw: unknown): boolean {
  if (!isRecord(raw)) {
    return false;
  }
  if (typeof raw.phase !== 'string' || !VALID_PHASES.has(raw.phase as MatchPhase)) {
    return false;
  }
  if (!isRecord(raw.config)) {
    return false;
  }
  if (
    (raw.config.targetScore !== 15 && raw.config.targetScore !== 30) ||
    typeof raw.config.withFlor !== 'boolean' ||
    !isFaltaEnvidoMode(raw.config.faltaEnvidoMode) ||
    typeof raw.config.mazoPrimeraValeDos !== 'boolean' ||
    !isFlorScoringMode(raw.config.florScoringMode) ||
    typeof raw.config.allowTrucoOnFourInThird !== 'boolean' ||
    (raw.config.playerCount !== 2 && raw.config.playerCount !== 4 && raw.config.playerCount !== 6) ||
    (raw.config.trucoResponderMode !== undefined &&
      !isTrucoResponderMode(raw.config.trucoResponderMode))
  ) {
    return false;
  }
  if (typeof raw.rngState !== 'number' || !Number.isFinite(raw.rngState)) {
    return false;
  }
  if (typeof raw.handNumber !== 'number' || !Number.isInteger(raw.handNumber) || raw.handNumber < 1) {
    return false;
  }
  if (raw.trickIndex !== 0 && raw.trickIndex !== 1 && raw.trickIndex !== 2) {
    return false;
  }
  if (!Array.isArray(raw.teams) || raw.teams.length !== 2) {
    return false;
  }
  for (const team of raw.teams) {
    if (
      !isRecord(team) ||
      (team.id !== 0 && team.id !== 1) ||
      typeof team.score !== 'number' ||
      !Number.isFinite(team.score)
    ) {
      return false;
    }
  }
  if (!Array.isArray(raw.seats) || raw.seats.length !== raw.config.playerCount) {
    return false;
  }
  for (const seat of raw.seats) {
    if (
      !isRecord(seat) ||
      typeof seat.seatId !== 'number' ||
      (seat.teamId !== 0 && seat.teamId !== 1) ||
      !Array.isArray(seat.initialHand) ||
      seat.initialHand.length !== 3 ||
      !Array.isArray(seat.hand) ||
      !Array.isArray(seat.cardsPlayed)
    ) {
      return false;
    }
  }
  if (
    !Array.isArray(raw.tricks) ||
    !isRecord(raw.envido) ||
    !isRecord(raw.flor) ||
    !isRecord(raw.truco)
  ) {
    return false;
  }
  return true;
}

/**
 * Validates structural integrity of a persisted active match snapshot.
 */
export function isValidActiveMatchSnapshot(raw: unknown): raw is ActiveMatchSnapshot {
  if (!isRecord(raw)) {
    return false;
  }
  if (raw.schemaVersion !== STORAGE_SCHEMA_VERSION) {
    return false;
  }
  if (typeof raw.matchId !== 'string' || raw.matchId.trim().length === 0) {
    return false;
  }
  if (
    typeof raw.savedAt !== 'number' ||
    !Number.isFinite(raw.savedAt) ||
    typeof raw.startedAt !== 'number' ||
    !Number.isFinite(raw.startedAt) ||
    typeof raw.wasInTable !== 'boolean'
  ) {
    return false;
  }
  if (!isValidMatchState(raw.matchState)) {
    return false;
  }
  if (!Array.isArray(raw.publicAiEvents) || !Array.isArray(raw.eventLogs)) {
    return false;
  }
  if (
    !isRecord(raw.rival) ||
    typeof raw.rival.difficulty !== 'string' ||
    !isDifficultyId(raw.rival.difficulty) ||
    typeof raw.rival.personality !== 'string' ||
    !isPersonalityId(raw.rival.personality) ||
    !isBotSpeed(raw.rival.speed)
  ) {
    return false;
  }
  if (
    !isValidHandBreakdown(raw.handScoreBreakdown) ||
    !isValidMatchBreakdown(raw.matchScoreBreakdown)
  ) {
    return false;
  }
  if (
    typeof raw.eventSeq !== 'number' ||
    !Number.isInteger(raw.eventSeq) ||
    raw.eventSeq < 0 ||
    typeof raw.botRngState !== 'number' ||
    !Number.isFinite(raw.botRngState) ||
    typeof raw.aiTurnCounter !== 'number' ||
    !Number.isInteger(raw.aiTurnCounter) ||
    raw.aiTurnCounter < 0 ||
    typeof raw.matchSeed !== 'number' ||
    !Number.isFinite(raw.matchSeed)
  ) {
    return false;
  }
  if (raw.matchContext !== undefined && !isValidActiveMatchContext(raw.matchContext)) {
    return false;
  }
  if (raw.teamSignals !== undefined) {
    if (!Array.isArray(raw.teamSignals)) {
      return false;
    }
    for (const sig of raw.teamSignals) {
      if (
        !isRecord(sig) ||
        typeof sig.seatId !== 'number' ||
        !Number.isInteger(sig.seatId) ||
        (sig.teamId !== 0 && sig.teamId !== 1) ||
        typeof sig.signal !== 'string' ||
        !isTeamSignalId(sig.signal) ||
        typeof sig.handNumber !== 'number' ||
        typeof sig.seq !== 'number'
      ) {
        return false;
      }
    }
  }
  return true;
}

export async function loadActiveMatchSnapshot(
  adapter: TrucoStorageAdapter,
): Promise<ActiveMatchSnapshot | null> {
  try {
    const raw = await adapter.getActiveMatch();
    if (!isValidActiveMatchSnapshot(raw)) {
      return null;
    }
    return raw;
  } catch {
    return null;
  }
}

export async function saveActiveMatchSnapshot(
  adapter: TrucoStorageAdapter,
  snapshot: ActiveMatchSnapshot,
): Promise<void> {
  try {
    await adapter.putActiveMatch(snapshot);
  } catch {
    // Tolerate quota/private errors gracefully
  }
}

export async function clearActiveMatchSnapshot(adapter: TrucoStorageAdapter): Promise<void> {
  try {
    await adapter.deleteActiveMatch();
  } catch {
    // Tolerate quota/private errors gracefully
  }
}
