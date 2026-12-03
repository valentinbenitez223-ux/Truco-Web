import { isDifficultyId, isPersonalityId } from '../ai/public-meta.js';
import {
  ActiveMatchContext,
  BOT_ROSTER_SEEDS,
  COMPETITION_SCHEMA_VERSION,
  createInitialLeagueState,
  createParticipantFromSeed,
  getBotRosterSeed,
  H2HMap,
  H2HRecord,
  LEGACY_LEAGUE_PARTICIPANTS,
  LeagueParticipant,
  LeagueState,
  MIN_ELO,
  sanitizeDisplayName,
  TOTAL_LEAGUE_PARTICIPANTS,
  TournamentState,
} from '../competition/index.js';
import { TrucoStorageAdapter } from './db.js';

const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function hasUnsafeObjectKey(record: Record<string, unknown>): boolean {
  for (const key of Object.getOwnPropertyNames(record)) {
    if (FORBIDDEN_OBJECT_KEYS.has(key)) {
      return true;
    }
  }
  return false;
}

function isSafeKeyToken(token: string): boolean {
  return token.length > 0 && !FORBIDDEN_OBJECT_KEYS.has(token);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    return false;
  }
  return !hasUnsafeObjectKey(value as Record<string, unknown>);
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
    !isSafeKeyToken(raw.playerId.trim()) ||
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

export function isValidH2HMap(raw: unknown): raw is H2HMap {
  if (!isRecord(raw)) {
    return false;
  }
  for (const key of Object.getOwnPropertyNames(raw)) {
    if (!isSafeKeyToken(key)) {
      return false;
    }
    const val = raw[key];
    const sep = key.indexOf('|');
    if (sep <= 0 || sep >= key.length - 1) {
      return false;
    }
    const idA = key.slice(0, sep);
    const idB = key.slice(sep + 1);
    if (!isSafeKeyToken(idA) || !isSafeKeyToken(idB) || idA >= idB) {
      return false;
    }
    if (!isRecord(val) || !isNonNegSafeInt(val.a) || !isNonNegSafeInt(val.b)) {
      return false;
    }
  }
  return true;
}

function isValidLastOpponentMap(raw: unknown): raw is Readonly<Record<string, string>> {
  if (raw === undefined) {
    return true;
  }
  if (!isRecord(raw)) {
    return false;
  }
  for (const key of Object.getOwnPropertyNames(raw)) {
    if (!isSafeKeyToken(key)) {
      return false;
    }
    const val = raw[key];
    if (typeof val !== 'string' || val.trim().length === 0 || !isSafeKeyToken(val.trim())) {
      return false;
    }
  }
  return true;
}

function hasValidLeagueScalars(raw: Record<string, unknown>): boolean {
  return (
    raw.schemaVersion === COMPETITION_SCHEMA_VERSION &&
    isNonNegSafeInt(raw.seasonNumber) &&
    typeof raw.playerId === 'string' &&
    raw.playerId.trim().length > 0 &&
    typeof raw.humanDisplayName === 'string' &&
    raw.humanDisplayName.trim().length > 0 &&
    typeof raw.nextOpponentId === 'string' &&
    raw.nextOpponentId.trim().length > 0 &&
    isNonNegSafeInt(raw.matchdayNumber) &&
    typeof raw.rngState === 'number' &&
    Number.isFinite(raw.rngState) &&
    typeof raw.updatedAt === 'number' &&
    Number.isFinite(raw.updatedAt) &&
    Array.isArray(raw.recentOpponentIds) &&
    raw.recentOpponentIds.every((id) => typeof id === 'string') &&
    Array.isArray(raw.processedMatchIds) &&
    raw.processedMatchIds.every((id) => typeof id === 'string') &&
    Array.isArray(raw.recentResults)
  );
}

/**
 * Normalizes and upgrades a persisted 32-player (legacy/backup v1) or 64-player LeagueState:
 * preserves all human/bot progress, appends missing bot_32..bot_63 participants,
 * initializes sparse H2H map if absent, and strips any accidental static bio fields.
 */
export function migrateLeagueState(
  raw: unknown,
  nowMs: number = Date.now(),
): LeagueState | null {
  if (!isRecord(raw) || !hasValidLeagueScalars(raw)) {
    return null;
  }

  if (
    !Array.isArray(raw.participants) ||
    (raw.participants.length !== TOTAL_LEAGUE_PARTICIPANTS &&
      raw.participants.length !== LEGACY_LEAGUE_PARTICIPANTS) ||
    !raw.participants.every(isValidLeagueParticipant)
  ) {
    return null;
  }

  const seenIds = new Set<string>();
  let humanCount = 0;
  for (const p of raw.participants) {
    if (seenIds.has(p.playerId)) {
      return null;
    }
    seenIds.add(p.playerId);
    if (p.isHuman) {
      humanCount += 1;
    }
  }
  if (humanCount !== 1) {
    return null;
  }

  if (raw.h2h !== undefined && !isValidH2HMap(raw.h2h)) {
    return null;
  }
  if (!isValidLastOpponentMap(raw.lastOpponentByPlayerId)) {
    return null;
  }

  const cleanParticipants: LeagueParticipant[] = raw.participants.map((p) => {
    if (p.isHuman) {
      return {
        schemaVersion: COMPETITION_SCHEMA_VERSION,
        playerId: p.playerId,
        isHuman: true,
        displayName: sanitizeDisplayName(p.displayName),
        botConfig: null,
        baseElo: p.baseElo,
        elo: p.elo,
        peakElo: p.peakElo,
        lastEloDelta: p.lastEloDelta,
        matchesPlayed: p.matchesPlayed,
        wins: p.wins,
        losses: p.losses,
        currentStreak: p.currentStreak,
        tournamentsWon: p.tournamentsWon,
        updatedAt: p.updatedAt,
      };
    }

    const seed = getBotRosterSeed(p.playerId);
    return {
      schemaVersion: COMPETITION_SCHEMA_VERSION,
      playerId: p.playerId,
      isHuman: false,
      displayName: seed ? seed.name : sanitizeDisplayName(p.displayName),
      botConfig: seed
        ? { difficulty: seed.difficulty, personality: seed.personality }
        : p.botConfig,
      baseElo: seed ? seed.baseElo : p.baseElo,
      elo: p.elo,
      peakElo: p.peakElo,
      lastEloDelta: p.lastEloDelta,
      matchesPlayed: p.matchesPlayed,
      wins: p.wins,
      losses: p.losses,
      currentStreak: p.currentStreak,
      tournamentsWon: p.tournamentsWon,
      updatedAt: p.updatedAt,
    };
  });

  for (const seed of BOT_ROSTER_SEEDS) {
    if (!seenIds.has(seed.id)) {
      seenIds.add(seed.id);
      cleanParticipants.push(createParticipantFromSeed(seed, nowMs));
    }
  }

  if (cleanParticipants.length !== TOTAL_LEAGUE_PARTICIPANTS) {
    return null;
  }

  const nextOppId = raw.nextOpponentId as string;
  if (!cleanParticipants.some((p) => p.playerId === nextOppId && !p.isHuman)) {
    return null;
  }

  const cleanH2h: Record<string, H2HRecord> = {};
  if (raw.h2h !== undefined) {
    const rawH2h = raw.h2h as H2HMap;
    for (const k of Object.getOwnPropertyNames(rawH2h)) {
      if (!isSafeKeyToken(k)) {
        return null;
      }
      const v = rawH2h[k]!;
      Object.defineProperty(cleanH2h, k, {
        value: { a: v.a, b: v.b },
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }

  const cleanLastOpp: Record<string, string> = {};
  if (raw.lastOpponentByPlayerId !== undefined) {
    const rawLastOpp = raw.lastOpponentByPlayerId as Readonly<Record<string, string>>;
    for (const k of Object.getOwnPropertyNames(rawLastOpp)) {
      if (!isSafeKeyToken(k)) {
        return null;
      }
      const v = rawLastOpp[k]!;
      Object.defineProperty(cleanLastOpp, k, {
        value: v,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }

  return {
    schemaVersion: COMPETITION_SCHEMA_VERSION,
    seasonNumber: raw.seasonNumber as number,
    playerId: raw.playerId as string,
    humanDisplayName: sanitizeDisplayName(raw.humanDisplayName as string),
    participants: cleanParticipants,
    h2h: cleanH2h,
    lastOpponentByPlayerId: cleanLastOpp,
    recentOpponentIds: (raw.recentOpponentIds as readonly string[]).slice(),
    nextOpponentId: nextOppId,
    matchdayNumber: raw.matchdayNumber as number,
    recentResults: (raw.recentResults as LeagueState['recentResults']).slice(),
    processedMatchIds: (raw.processedMatchIds as readonly string[]).slice(),
    rngState: raw.rngState as number,
    updatedAt: raw.updatedAt as number,
  };
}

export function isValidLeagueState(raw: unknown): raw is LeagueState {
  if (!isRecord(raw) || !hasValidLeagueScalars(raw)) {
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

  if (!isValidH2HMap(raw.h2h)) {
    return false;
  }
  if (!isValidLastOpponentMap(raw.lastOpponentByPlayerId)) {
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
    const migrated = migrateLeagueState(raw, nowMs);
    if (migrated) {
      if (!isValidLeagueState(raw)) {
        try {
          await adapter.putLeagueState(migrated);
        } catch {
          // Tolerate restricted/private storage
        }
      }
      return migrated;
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
