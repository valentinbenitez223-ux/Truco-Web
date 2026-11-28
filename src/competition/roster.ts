import { createMulberry32 } from '../engine/index.js';
import { DifficultyId, PersonalityId } from '../ai/types.js';
import { INITIAL_HUMAN_ELO } from './elo.js';
import { COMPETITION_SCHEMA_VERSION, LeagueParticipant } from './types.js';

export interface BotRosterSeed {
  readonly id: string;
  readonly name: string;
  readonly difficulty: DifficultyId;
  readonly personality: PersonalityId;
  readonly baseElo: number;
}

/**
 * 31 original AI rivals with realistic Elo distribution across all 5 difficulty tiers.
 * Combined with the human player, these form an exact 32-player League & Tournament roster.
 */
export const BOT_ROSTER_SEEDS: readonly BotRosterSeed[] = [
  // 6 Novatos (muy_facil: 850 - 980)
  { id: 'bot_01', name: 'Chicho del Bajo', difficulty: 'muy_facil', personality: 'impredecible', baseElo: 850 },
  { id: 'bot_02', name: 'Tito Vereda', difficulty: 'muy_facil', personality: 'conservador', baseElo: 875 },
  { id: 'bot_03', name: 'Paco Siete', difficulty: 'muy_facil', personality: 'agresivo', baseElo: 900 },
  { id: 'bot_04', name: 'Beto Farol', difficulty: 'muy_facil', personality: 'bluffer', baseElo: 925 },
  { id: 'bot_05', name: 'Lucho Tranquera', difficulty: 'muy_facil', personality: 'equilibrado', baseElo: 955 },
  { id: 'bot_06', name: 'Nando Orilla', difficulty: 'muy_facil', personality: 'estratega', baseElo: 980 },

  // 7 Aficionados (facil: 1020 - 1160)
  { id: 'bot_07', name: 'Cacho Esquina', difficulty: 'facil', personality: 'equilibrado', baseElo: 1020 },
  { id: 'bot_08', name: 'Mingo Estación', difficulty: 'facil', personality: 'conservador', baseElo: 1045 },
  { id: 'bot_09', name: 'Rolo Boliche', difficulty: 'facil', personality: 'bluffer', baseElo: 1070 },
  { id: 'bot_10', name: 'Pocho Almacén', difficulty: 'facil', personality: 'agresivo', baseElo: 1095 },
  { id: 'bot_11', name: 'Fito Mirador', difficulty: 'facil', personality: 'impredecible', baseElo: 1115 },
  { id: 'bot_12', name: 'Tano Mostrador', difficulty: 'facil', personality: 'estratega', baseElo: 1140 },
  { id: 'bot_13', name: 'Rubén Cortada', difficulty: 'facil', personality: 'equilibrado', baseElo: 1160 },

  // 7 Parroquianos (normal: 1190 - 1330)
  { id: 'bot_14', name: 'Don Hilario', difficulty: 'normal', personality: 'estratega', baseElo: 1190 },
  { id: 'bot_15', name: 'Vasco Echeverría', difficulty: 'normal', personality: 'agresivo', baseElo: 1215 },
  { id: 'bot_16', name: 'Turco Mansilla', difficulty: 'normal', personality: 'bluffer', baseElo: 1240 },
  { id: 'bot_17', name: 'Clara del Sur', difficulty: 'normal', personality: 'equilibrado', baseElo: 1265 },
  { id: 'bot_18', name: 'Gringo Salvatierra', difficulty: 'normal', personality: 'conservador', baseElo: 1285 },
  { id: 'bot_19', name: 'Lucía Almagro', difficulty: 'normal', personality: 'impredecible', baseElo: 1310 },
  { id: 'bot_20', name: 'Negro Quiroga', difficulty: 'normal', personality: 'estratega', baseElo: 1330 },

  // 6 Baqueanos (dificil: 1360 - 1520)
  { id: 'bot_21', name: 'Don Aurelio', difficulty: 'dificil', personality: 'conservador', baseElo: 1360 },
  { id: 'bot_22', name: 'Baqueano Sosa', difficulty: 'dificil', personality: 'equilibrado', baseElo: 1390 },
  { id: 'bot_23', name: 'Elena Barracas', difficulty: 'dificil', personality: 'estratega', baseElo: 1425 },
  { id: 'bot_24', name: 'Comisario Luna', difficulty: 'dificil', personality: 'agresivo', baseElo: 1455 },
  { id: 'bot_25', name: 'Martín Pampa', difficulty: 'dificil', personality: 'bluffer', baseElo: 1490 },
  { id: 'bot_26', name: 'Celia Riachuelo', difficulty: 'dificil', personality: 'impredecible', baseElo: 1520 },

  // 5 Maestros (experto: 1550 - 1740)
  { id: 'bot_27', name: 'Maestro Zabala', difficulty: 'experto', personality: 'estratega', baseElo: 1550 },
  { id: 'bot_28', name: 'Doña Remedios', difficulty: 'experto', personality: 'conservador', baseElo: 1595 },
  { id: 'bot_29', name: 'El Zorro Ibarra', difficulty: 'experto', personality: 'bluffer', baseElo: 1640 },
  { id: 'bot_30', name: 'Doctor Alvear', difficulty: 'experto', personality: 'agresivo', baseElo: 1690 },
  { id: 'bot_31', name: 'Don Segundo', difficulty: 'experto', personality: 'equilibrado', baseElo: 1740 },
];

export const TOTAL_LEAGUE_PARTICIPANTS = 32;

export function sanitizeDisplayName(raw: string): string {
  const collapsed = raw.trim().replace(/\s+/g, ' ');
  if (collapsed.length === 0) {
    return 'Vos';
  }
  return collapsed.slice(0, 24);
}

/**
 * Generates a deterministic UUID-formatted local identifier without DOM/crypto APIs.
 */
export function generateDeterministicPlayerId(seed: number): string {
  const rng = createMulberry32(seed >>> 0 || 1);
  const hexBlock = (len: number): string => {
    let out = '';
    for (let i = 0; i < len; i += 1) {
      out += Math.floor(rng() * 16).toString(16);
    }
    return out;
  };
  return `${hexBlock(8)}-${hexBlock(4)}-4${hexBlock(3)}-8${hexBlock(3)}-${hexBlock(12)}`;
}

export function createInitialParticipants(
  playerId: string,
  displayName: string,
  nowMs: number,
): LeagueParticipant[] {
  const human: LeagueParticipant = {
    schemaVersion: COMPETITION_SCHEMA_VERSION,
    playerId,
    isHuman: true,
    displayName: sanitizeDisplayName(displayName),
    botConfig: null,
    baseElo: INITIAL_HUMAN_ELO,
    elo: INITIAL_HUMAN_ELO,
    peakElo: INITIAL_HUMAN_ELO,
    lastEloDelta: 0,
    matchesPlayed: 0,
    wins: 0,
    losses: 0,
    currentStreak: 0,
    tournamentsWon: 0,
    updatedAt: nowMs,
  };

  const bots: LeagueParticipant[] = BOT_ROSTER_SEEDS.map((seed) => ({
    schemaVersion: COMPETITION_SCHEMA_VERSION,
    playerId: seed.id,
    isHuman: false,
    displayName: seed.name,
    botConfig: {
      difficulty: seed.difficulty,
      personality: seed.personality,
    },
    baseElo: seed.baseElo,
    elo: seed.baseElo,
    peakElo: seed.baseElo,
    lastEloDelta: 0,
    matchesPlayed: 0,
    wins: 0,
    losses: 0,
    currentStreak: 0,
    tournamentsWon: 0,
    updatedAt: nowMs,
  }));

  return [human, ...bots];
}
