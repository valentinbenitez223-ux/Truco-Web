/**
 * Wire protocol and shared bot catalog for Online Tournaments & Leagues.
 *
 * Synced verbatim (only `.js` -> `.ts` import rewrites) into
 * `supabase/functions/_shared/engine/competition-protocol.ts` by
 * `npm run sync:supabase-engine`.
 *
 * MUST import only from `../engine/*.js` or `./protocol.js` and remain free
 * of DOM / Node / Deno APIs.
 */
import type { RoomResult } from './protocol.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const COMPETITION_FUNCTION_NAME = 'competition-api' as const;
export const COMPETITION_NAME_MAX_LENGTH = 32;
export const ONLINE_TOURNAMENT_SIZES = [4, 8, 16] as const;
export const ONLINE_LEAGUE_FORMATS = ['elo', 'round_robin'] as const;
export const ONLINE_LEAGUE_MAX_PARTICIPANTS_ELO = 32;
export const ONLINE_LEAGUE_MAX_PARTICIPANTS_RR = 16;
export const ONLINE_INITIAL_HUMAN_ELO = 1100;
export const MAX_RECENT_LEAGUE_MATCHES = 30;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type CompetitionKind = 'tournament' | 'league';
export type CompetitionStatus = 'WAITING' | 'ACTIVE' | 'FINISHED';
export type OnlineMatchStatus = 'waiting' | 'ready' | 'in_progress' | 'completed';
export type OnlineTournamentSize = (typeof ONLINE_TOURNAMENT_SIZES)[number];
export type OnlineLeagueFormat = (typeof ONLINE_LEAGUE_FORMATS)[number];

export type OnlineBotDifficulty =
  | 'muy_facil'
  | 'facil'
  | 'normal'
  | 'dificil'
  | 'experto'
  | 'gran_maestro'
  | 'leyenda';

export type OnlineBotPersonality =
  | 'equilibrado'
  | 'conservador'
  | 'agresivo'
  | 'estratega'
  | 'bluffer'
  | 'impredecible';

export interface OnlineBotPreset {
  readonly id: string;
  readonly name: string;
  readonly difficulty: OnlineBotDifficulty;
  readonly personality: OnlineBotPersonality;
  readonly baseElo: number;
}

export interface OnlineLeagueBotSelection {
  readonly botId: string;
  readonly difficulty?: OnlineBotDifficulty;
}

export interface OnlineCompetitionConfig {
  readonly targetScore: 15 | 30;
  readonly withFlor: boolean;
  readonly size?: OnlineTournamentSize;
  readonly leagueFormat?: OnlineLeagueFormat;
}

export interface OnlineCompetitionParticipant {
  readonly id: string;
  readonly userId: string | null;
  readonly botId: string | null;
  readonly isBot: boolean;
  readonly displayName: string;
  readonly difficulty: OnlineBotDifficulty | null;
  readonly personality: OnlineBotPersonality | null;
  readonly elo: number;
  readonly lastEloDelta: number;
  readonly matchesPlayed: number;
  readonly wins: number;
  readonly losses: number;
  readonly pointsFor: number;
  readonly pointsAgainst: number;
  readonly currentStreak: number;
  readonly seed: number | null;
  readonly joinedAt: string;
}

export interface OnlineCompetitionMatch {
  readonly id: string;
  readonly roundIndex: number;
  readonly matchIndex: number;
  readonly playerAId: string | null;
  readonly playerBId: string | null;
  readonly status: OnlineMatchStatus;
  readonly roomId: string | null;
  readonly roomCode: string | null;
  readonly startedByUserId: string | null;
  readonly scoreA: number | null;
  readonly scoreB: number | null;
  readonly handsPlayed: number | null;
  readonly winnerId: string | null;
  readonly eloDeltaA: number | null;
  readonly eloDeltaB: number | null;
  readonly settledBy: 'room' | 'bot_match' | 'sim' | 'abandon' | null;
  readonly updatedAt: string;
}

export interface OnlineCompetitionRound {
  readonly roundIndex: number;
  readonly label: string;
  readonly shortLabel: string;
  readonly matches: readonly OnlineCompetitionMatch[];
}

export interface OnlineCompetitionState {
  readonly participants: readonly OnlineCompetitionParticipant[];
  readonly rounds: readonly OnlineCompetitionRound[];
  readonly activeMatches: readonly OnlineCompetitionMatch[];
  readonly recentMatches: readonly OnlineCompetitionMatch[];
  readonly championId: string | null;
  readonly championName: string | null;
}

export interface OnlineCompetitionSnapshot {
  readonly id: string;
  readonly code: string;
  readonly kind: CompetitionKind;
  readonly status: CompetitionStatus;
  readonly name: string;
  readonly config: OnlineCompetitionConfig;
  readonly hostUserId: string;
  readonly version: number;
  readonly state: OnlineCompetitionState;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface OnlineCompetitionSummary {
  readonly id: string;
  readonly code: string;
  readonly kind: CompetitionKind;
  readonly status: CompetitionStatus;
  readonly name: string;
  readonly config: OnlineCompetitionConfig;
  readonly hostUserId: string;
  readonly participantCount: number;
  readonly humanCount: number;
  readonly botCount: number;
  readonly updatedAt: string;
}

export interface OnlineBotMatchLaunchInfo {
  readonly matchId: string;
  readonly competitionId: string;
  readonly competitionKind: CompetitionKind;
  readonly competitionName: string;
  readonly roundLabel: string;
  readonly targetScore: 15 | 30;
  readonly withFlor: boolean;
  readonly bot: {
    readonly participantId: string;
    readonly botId: string;
    readonly displayName: string;
    readonly difficulty: OnlineBotDifficulty;
    readonly personality: OnlineBotPersonality;
    readonly elo: number;
  };
}

// ---------------------------------------------------------------------------
// 63-Bot Roster Catalog (mirrors `BOT_ROSTER_SEEDS` without flavor bios)
// ---------------------------------------------------------------------------

export const ONLINE_BOT_CATALOG: readonly OnlineBotPreset[] = [
  { id: 'bot_01', name: 'Chicho del Bajo', difficulty: 'muy_facil', personality: 'impredecible', baseElo: 850 },
  { id: 'bot_02', name: 'Tito Vereda', difficulty: 'muy_facil', personality: 'conservador', baseElo: 875 },
  { id: 'bot_03', name: 'Paco Siete', difficulty: 'muy_facil', personality: 'agresivo', baseElo: 900 },
  { id: 'bot_04', name: 'Beto Farol', difficulty: 'muy_facil', personality: 'bluffer', baseElo: 925 },
  { id: 'bot_05', name: 'Lucho Tranquera', difficulty: 'muy_facil', personality: 'equilibrado', baseElo: 955 },
  { id: 'bot_06', name: 'Nando Orilla', difficulty: 'muy_facil', personality: 'estratega', baseElo: 980 },
  { id: 'bot_07', name: 'Cacho Esquina', difficulty: 'facil', personality: 'equilibrado', baseElo: 1020 },
  { id: 'bot_08', name: 'Mingo Estación', difficulty: 'facil', personality: 'conservador', baseElo: 1045 },
  { id: 'bot_09', name: 'Rolo Boliche', difficulty: 'facil', personality: 'bluffer', baseElo: 1070 },
  { id: 'bot_10', name: 'Pocho Almacén', difficulty: 'facil', personality: 'agresivo', baseElo: 1095 },
  { id: 'bot_11', name: 'Fito Mirador', difficulty: 'facil', personality: 'impredecible', baseElo: 1115 },
  { id: 'bot_12', name: 'Tano Mostrador', difficulty: 'facil', personality: 'estratega', baseElo: 1140 },
  { id: 'bot_13', name: 'Rubén Cortada', difficulty: 'facil', personality: 'equilibrado', baseElo: 1160 },
  { id: 'bot_14', name: 'Don Hilario', difficulty: 'normal', personality: 'estratega', baseElo: 1190 },
  { id: 'bot_15', name: 'Vasco Echeverría', difficulty: 'normal', personality: 'agresivo', baseElo: 1215 },
  { id: 'bot_16', name: 'Turco Mansilla', difficulty: 'normal', personality: 'bluffer', baseElo: 1240 },
  { id: 'bot_17', name: 'Clara del Sur', difficulty: 'normal', personality: 'equilibrado', baseElo: 1265 },
  { id: 'bot_18', name: 'Gringo Salvatierra', difficulty: 'normal', personality: 'conservador', baseElo: 1285 },
  { id: 'bot_19', name: 'Lucía Almagro', difficulty: 'normal', personality: 'impredecible', baseElo: 1310 },
  { id: 'bot_20', name: 'Negro Quiroga', difficulty: 'normal', personality: 'estratega', baseElo: 1330 },
  { id: 'bot_21', name: 'Don Aurelio', difficulty: 'dificil', personality: 'conservador', baseElo: 1360 },
  { id: 'bot_22', name: 'Baqueano Sosa', difficulty: 'dificil', personality: 'equilibrado', baseElo: 1390 },
  { id: 'bot_23', name: 'Elena Barracas', difficulty: 'dificil', personality: 'estratega', baseElo: 1425 },
  { id: 'bot_24', name: 'Comisario Luna', difficulty: 'dificil', personality: 'agresivo', baseElo: 1455 },
  { id: 'bot_25', name: 'Martín Pampa', difficulty: 'dificil', personality: 'bluffer', baseElo: 1490 },
  { id: 'bot_26', name: 'Celia Riachuelo', difficulty: 'dificil', personality: 'impredecible', baseElo: 1520 },
  { id: 'bot_27', name: 'Maestro Zabala', difficulty: 'experto', personality: 'estratega', baseElo: 1550 },
  { id: 'bot_28', name: 'Doña Remedios', difficulty: 'experto', personality: 'conservador', baseElo: 1595 },
  { id: 'bot_29', name: 'El Zorro Ibarra', difficulty: 'experto', personality: 'bluffer', baseElo: 1640 },
  { id: 'bot_30', name: 'Doctor Alvear', difficulty: 'experto', personality: 'agresivo', baseElo: 1690 },
  { id: 'bot_31', name: 'Don Segundo', difficulty: 'experto', personality: 'equilibrado', baseElo: 1740 },
  { id: 'bot_32', name: 'Pibe Garay', difficulty: 'muy_facil', personality: 'agresivo', baseElo: 835 },
  { id: 'bot_33', name: 'Beba Quiosco', difficulty: 'muy_facil', personality: 'bluffer', baseElo: 890 },
  { id: 'bot_34', name: 'Seba Galpón', difficulty: 'muy_facil', personality: 'impredecible', baseElo: 940 },
  { id: 'bot_35', name: 'Gordo Muelle', difficulty: 'facil', personality: 'conservador', baseElo: 1035 },
  { id: 'bot_36', name: 'Mecha Boedo', difficulty: 'facil', personality: 'impredecible', baseElo: 1060 },
  { id: 'bot_37', name: 'Pelado Taller', difficulty: 'facil', personality: 'equilibrado', baseElo: 1105 },
  { id: 'bot_38', name: 'Ruso Ferretería', difficulty: 'facil', personality: 'conservador', baseElo: 1150 },
  { id: 'bot_39', name: 'Pampa Roldán', difficulty: 'normal', personality: 'bluffer', baseElo: 1180 },
  { id: 'bot_40', name: 'Gallego Ponce', difficulty: 'normal', personality: 'agresivo', baseElo: 1205 },
  { id: 'bot_41', name: 'Nora Costanera', difficulty: 'normal', personality: 'estratega', baseElo: 1230 },
  { id: 'bot_42', name: 'Polaco Berisso', difficulty: 'normal', personality: 'agresivo', baseElo: 1275 },
  { id: 'bot_43', name: 'Chino Caseros', difficulty: 'normal', personality: 'bluffer', baseElo: 1320 },
  { id: 'bot_44', name: 'Vero Rosario', difficulty: 'dificil', personality: 'impredecible', baseElo: 1345 },
  { id: 'bot_45', name: 'Sargento Vera', difficulty: 'dificil', personality: 'conservador', baseElo: 1380 },
  { id: 'bot_46', name: 'Tucho Córdoba', difficulty: 'dificil', personality: 'impredecible', baseElo: 1410 },
  { id: 'bot_47', name: 'Mabel Recoleta', difficulty: 'dificil', personality: 'equilibrado', baseElo: 1440 },
  { id: 'bot_48', name: 'Cabezón Luján', difficulty: 'dificil', personality: 'agresivo', baseElo: 1475 },
  { id: 'bot_49', name: 'Flaco Mendoza', difficulty: 'dificil', personality: 'bluffer', baseElo: 1505 },
  { id: 'bot_50', name: 'Graciela Tigre', difficulty: 'experto', personality: 'conservador', baseElo: 1535 },
  { id: 'bot_51', name: 'Indio Tucumán', difficulty: 'experto', personality: 'estratega', baseElo: 1565 },
  { id: 'bot_52', name: 'Cuervo Avellaneda', difficulty: 'experto', personality: 'bluffer', baseElo: 1580 },
  { id: 'bot_53', name: 'La Leona Paz', difficulty: 'experto', personality: 'agresivo', baseElo: 1615 },
  { id: 'bot_54', name: 'Profe Domínguez', difficulty: 'gran_maestro', personality: 'estratega', baseElo: 1650 },
  { id: 'bot_55', name: 'Correntino Ruiz', difficulty: 'gran_maestro', personality: 'impredecible', baseElo: 1675 },
  { id: 'bot_56', name: 'Sonia Palermo', difficulty: 'gran_maestro', personality: 'equilibrado', baseElo: 1695 },
  { id: 'bot_57', name: 'Viejo Alcorta', difficulty: 'gran_maestro', personality: 'equilibrado', baseElo: 1715 },
  { id: 'bot_58', name: 'El Zurdo Molina', difficulty: 'gran_maestro', personality: 'impredecible', baseElo: 1730 },
  { id: 'bot_59', name: 'Doña Inés', difficulty: 'gran_maestro', personality: 'conservador', baseElo: 1765 },
  { id: 'bot_60', name: 'Gato Pereyra', difficulty: 'leyenda', personality: 'bluffer', baseElo: 1795 },
  { id: 'bot_61', name: 'Capitán Juárez', difficulty: 'leyenda', personality: 'agresivo', baseElo: 1825 },
  { id: 'bot_62', name: 'Alma Montes', difficulty: 'leyenda', personality: 'equilibrado', baseElo: 1855 },
  { id: 'bot_63', name: 'Don Jacinto Ortiz', difficulty: 'leyenda', personality: 'estratega', baseElo: 1890 },
];

const BOT_BY_ID: ReadonlyMap<string, OnlineBotPreset> = /* @__PURE__ */ new Map(
  ONLINE_BOT_CATALOG.map((bot) => [bot.id, bot]),
);

const ALL_DIFFICULTIES: readonly OnlineBotDifficulty[] = [
  'muy_facil',
  'facil',
  'normal',
  'dificil',
  'experto',
  'gran_maestro',
  'leyenda',
];

export function getOnlineBotById(botId: string): OnlineBotPreset | null {
  return BOT_BY_ID.get(botId) ?? null;
}

/**
 * Picks `count` bots sorted from highest base Elo down and enforces max difficulty (`leyenda`)
 * for auto-filled tournament seats.
 */
export function pickTournamentLeyendaBots(
  count: number,
  excludeBotIds?: ReadonlySet<string>,
): OnlineBotPreset[] {
  if (count <= 0) {
    return [];
  }
  const sorted = ONLINE_BOT_CATALOG.slice().sort((a, b) => b.baseElo - a.baseElo);
  const picked: OnlineBotPreset[] = [];
  for (const bot of sorted) {
    if (excludeBotIds?.has(bot.id)) {
      continue;
    }
    picked.push({
      ...bot,
      difficulty: 'leyenda',
      baseElo: Math.max(1750, bot.baseElo),
    });
    if (picked.length >= count) {
      break;
    }
  }
  return picked;
}

export function pickDefaultLeaguePresetBots(): OnlineLeagueBotSelection[] {
  return [
    { botId: 'bot_07', difficulty: 'facil' },
    { botId: 'bot_16', difficulty: 'normal' },
    { botId: 'bot_22', difficulty: 'dificil' },
    { botId: 'bot_27', difficulty: 'experto' },
    { botId: 'bot_57', difficulty: 'gran_maestro' },
    { botId: 'bot_63', difficulty: 'leyenda' },
  ];
}

export function pickAdditionalBotsForDifficulty(
  difficulty: OnlineBotDifficulty,
  count: number,
  alreadySelectedBotIds: ReadonlySet<string>,
): OnlineLeagueBotSelection[] {
  if (count <= 0) {
    return [];
  }
  const matching = ONLINE_BOT_CATALOG.filter(
    (bot) => bot.difficulty === difficulty && !alreadySelectedBotIds.has(bot.id),
  );
  const remaining = ONLINE_BOT_CATALOG.filter(
    (bot) => bot.difficulty !== difficulty && !alreadySelectedBotIds.has(bot.id),
  );
  const pool = [...matching, ...remaining];
  const added: OnlineLeagueBotSelection[] = [];
  for (const bot of pool) {
    added.push({ botId: bot.id, difficulty });
    if (added.length >= count) {
      break;
    }
  }
  return added;
}

// ---------------------------------------------------------------------------
// API Requests & Responses (`competition-api`)
// ---------------------------------------------------------------------------

export type CompetitionApiOp =
  | 'create'
  | 'join'
  | 'get'
  | 'list_mine'
  | 'update_bots'
  | 'start'
  | 'open_match_room'
  | 'create_challenge'
  | 'cancel_challenge'
  | 'start_bot_match'
  | 'report_bot_match'
  | 'simulate_bot_round'
  | 'leave';

export interface CompetitionCreateRequest {
  readonly op: 'create';
  readonly kind: CompetitionKind;
  readonly name: string;
  readonly displayName: string;
  readonly config: OnlineCompetitionConfig;
  readonly bots?: readonly OnlineLeagueBotSelection[];
}

export interface CompetitionJoinRequest {
  readonly op: 'join';
  readonly code: string;
  readonly displayName: string;
}

export interface CompetitionGetRequest {
  readonly op: 'get';
  readonly competitionId?: string;
  readonly code?: string;
}

export interface CompetitionListMineRequest {
  readonly op: 'list_mine';
}

export interface CompetitionUpdateBotsRequest {
  readonly op: 'update_bots';
  readonly competitionId: string;
  readonly bots: readonly OnlineLeagueBotSelection[];
}

export interface CompetitionStartRequest {
  readonly op: 'start';
  readonly competitionId: string;
}

export interface CompetitionOpenMatchRoomRequest {
  readonly op: 'open_match_room';
  readonly competitionId: string;
  readonly matchId: string;
}

export interface CompetitionCreateChallengeRequest {
  readonly op: 'create_challenge';
  readonly competitionId: string;
  readonly opponentParticipantId: string;
}

export interface CompetitionCancelChallengeRequest {
  readonly op: 'cancel_challenge';
  readonly competitionId: string;
  readonly matchId: string;
}

export interface CompetitionStartBotMatchRequest {
  readonly op: 'start_bot_match';
  readonly competitionId: string;
  readonly matchId?: string;
  readonly botParticipantId?: string;
}

export interface CompetitionReportBotMatchRequest {
  readonly op: 'report_bot_match';
  readonly competitionId: string;
  readonly matchId: string;
  readonly playerScore: number;
  readonly botScore: number;
  readonly handsPlayed: number;
}

export interface CompetitionSimulateBotRoundRequest {
  readonly op: 'simulate_bot_round';
  readonly competitionId: string;
}

export interface CompetitionLeaveRequest {
  readonly op: 'leave';
  readonly competitionId: string;
}

export type CompetitionApiRequest =
  | CompetitionCreateRequest
  | CompetitionJoinRequest
  | CompetitionGetRequest
  | CompetitionListMineRequest
  | CompetitionUpdateBotsRequest
  | CompetitionStartRequest
  | CompetitionOpenMatchRoomRequest
  | CompetitionCreateChallengeRequest
  | CompetitionCancelChallengeRequest
  | CompetitionStartBotMatchRequest
  | CompetitionReportBotMatchRequest
  | CompetitionSimulateBotRoundRequest
  | CompetitionLeaveRequest;

export interface CompetitionSnapshotResponse {
  readonly competition: OnlineCompetitionSnapshot;
}

export interface CompetitionListMineResponse {
  readonly competitions: readonly OnlineCompetitionSummary[];
}

export interface CompetitionOpenMatchRoomResponse {
  readonly competition: OnlineCompetitionSnapshot;
  readonly match: OnlineCompetitionMatch;
  readonly roomId: string;
  readonly roomCode: string;
}

export interface CompetitionStartBotMatchResponse {
  readonly competition: OnlineCompetitionSnapshot;
  readonly launch: OnlineBotMatchLaunchInfo;
}

export interface CompetitionReportBotMatchResponse {
  readonly competition: OnlineCompetitionSnapshot;
  readonly match: OnlineCompetitionMatch;
}

export interface CompetitionSimulateBotRoundResponse {
  readonly competition: OnlineCompetitionSnapshot;
  readonly simulatedCount: number;
}

export interface CompetitionLeaveResponse {
  readonly competitionId: string;
  readonly deleted: boolean;
  readonly competition: OnlineCompetitionSnapshot | null;
}

export interface CompetitionApiResponseMap {
  readonly create: CompetitionSnapshotResponse;
  readonly join: CompetitionSnapshotResponse;
  readonly get: CompetitionSnapshotResponse;
  readonly list_mine: CompetitionListMineResponse;
  readonly update_bots: CompetitionSnapshotResponse;
  readonly start: CompetitionSnapshotResponse;
  readonly open_match_room: CompetitionOpenMatchRoomResponse;
  readonly create_challenge: CompetitionOpenMatchRoomResponse;
  readonly cancel_challenge: CompetitionSnapshotResponse;
  readonly start_bot_match: CompetitionStartBotMatchResponse;
  readonly report_bot_match: CompetitionReportBotMatchResponse;
  readonly simulate_bot_round: CompetitionSimulateBotRoundResponse;
  readonly leave: CompetitionLeaveResponse;
}

export type CompetitionApiResult<Op extends CompetitionApiOp> = RoomResult<
  CompetitionApiResponseMap[Op]
>;

// ---------------------------------------------------------------------------
// Runtime guards & validators (pure, shared by client and server)
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isCompetitionKind(value: unknown): value is CompetitionKind {
  return value === 'tournament' || value === 'league';
}

export function isOnlineTournamentSize(value: unknown): value is OnlineTournamentSize {
  return value === 4 || value === 8 || value === 16;
}

export function isOnlineLeagueFormat(value: unknown): value is OnlineLeagueFormat {
  return value === 'elo' || value === 'round_robin';
}

export function isOnlineBotDifficulty(value: unknown): value is OnlineBotDifficulty {
  return typeof value === 'string' && (ALL_DIFFICULTIES as readonly string[]).includes(value);
}

export function parseCompetitionConfig(
  kind: CompetitionKind,
  value: unknown,
): OnlineCompetitionConfig | null {
  if (!isRecord(value)) {
    return null;
  }
  const { targetScore, withFlor, size, leagueFormat } = value;
  if (targetScore !== 15 && targetScore !== 30) {
    return null;
  }
  if (typeof withFlor !== 'boolean') {
    return null;
  }
  if (kind === 'tournament') {
    if (!isOnlineTournamentSize(size)) {
      return null;
    }
    return { targetScore, withFlor, size };
  }
  const resolvedFormat: OnlineLeagueFormat =
    leagueFormat === undefined ? 'elo' : isOnlineLeagueFormat(leagueFormat) ? leagueFormat : ('' as OnlineLeagueFormat);
  if (!isOnlineLeagueFormat(resolvedFormat)) {
    return null;
  }
  return { targetScore, withFlor, leagueFormat: resolvedFormat };
}

export function parseLeagueBotSelections(
  value: unknown,
  maxBots = ONLINE_LEAGUE_MAX_PARTICIPANTS_ELO,
): OnlineLeagueBotSelection[] | null {
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value) || value.length > maxBots) {
    return null;
  }
  const seen = new Set<string>();
  const parsed: OnlineLeagueBotSelection[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.botId !== 'string') {
      return null;
    }
    const preset = getOnlineBotById(item.botId);
    if (!preset || seen.has(preset.id)) {
      return null;
    }
    if (item.difficulty !== undefined && !isOnlineBotDifficulty(item.difficulty)) {
      return null;
    }
    seen.add(preset.id);
    parsed.push({
      botId: preset.id,
      ...(item.difficulty ? { difficulty: item.difficulty } : {}),
    });
  }
  return parsed;
}
