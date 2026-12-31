import type {
  BossDefinition,
  BossId,
  DeckTrickDefinition,
  DeckTrickId,
  HandCategory,
  HandCategoryDefinition,
  HandLevels,
  JokerDefinition,
  JokerId,
  Rank,
  RoguelikeCard,
  StageDefinition,
  StageKind,
  Suit,
} from './types.js';

export const SUITS: readonly Suit[] = ['espada', 'basto', 'oro', 'copa'];

export const RANKS: readonly Rank[] = [1, 2, 3, 4, 5, 6, 7, 10, 11, 12];

export const HAND_SIZE = 5;
export const PLAY_CARDS_COUNT = 3;
export const MIN_DISCARD_COUNT = 1;
export const MAX_DISCARD_COUNT = 3;

export const STAGE_HANDS_LIMIT = 4;
export const STAGE_DISCARDS_LIMIT = 2;
export const DON_AURELIO_DISCARDS_LIMIT = 1;

export const MIN_DECK_SIZE = 18;
export const MAX_JOKER_SLOTS = 5;
export const ZORRO_FACE_DOWN_COUNT = 2;

export const GOLD_SEAL_CHIPS = 3;
export const HAND_UPGRADE_COST = 3;
export const BASE_REROLL_COST = 3;
export const MAX_INTEREST_CHIPS = 5;
export const INTEREST_STEP_CHIPS = 5;
export const PULPERIA_BONUS_CHIPS = 3;
export const PULPERIA_MAX_HANDS = 3;

export const TRUCO_THRESHOLD_NUMERATOR = 4;
export const TRUCO_THRESHOLD_DENOMINATOR = 10;

export const SHOP_JOKER_OFFER_COUNT = 2;

export const STAGE_REWARDS: Readonly<Record<StageKind, number>> = {
  CHICA: 4,
  GRANDE: 5,
  JEFE: 7,
};

export const HAND_CATEGORIES: readonly HandCategoryDefinition[] = [
  {
    id: 'TRIO_BRAVO',
    tier: 9,
    name: 'Trío Bravo',
    baseTantos: 120,
    baseMulti: 10,
    levelTantos: 40,
    levelMulti: 3,
  },
  {
    id: 'FLOR_CORRIDA',
    tier: 8,
    name: 'Flor Corrida',
    baseTantos: 85,
    baseMulti: 7,
    levelTantos: 40,
    levelMulti: 3,
  },
  {
    id: 'TRIPLE_PARDA',
    tier: 7,
    name: 'Triple Parda',
    baseTantos: 70,
    baseMulti: 6,
    levelTantos: 40,
    levelMulti: 3,
  },
  {
    id: 'DOBLE_BRAVA',
    tier: 6,
    name: 'Doble Brava',
    baseTantos: 60,
    baseMulti: 5,
    levelTantos: 25,
    levelMulti: 2,
  },
  {
    id: 'FLOR',
    tier: 5,
    name: 'Flor',
    baseTantos: null,
    baseMulti: 3,
    levelTantos: 25,
    levelMulti: 2,
  },
  {
    id: 'ESCALERA_CRIOLLA',
    tier: 4,
    name: 'Escalera Criolla',
    baseTantos: 25,
    baseMulti: 3,
    levelTantos: 25,
    levelMulti: 2,
  },
  {
    id: 'PARDA',
    tier: 3,
    name: 'Parda',
    baseTantos: 35,
    baseMulti: 2,
    levelTantos: 15,
    levelMulti: 1,
  },
  {
    id: 'ENVIDO',
    tier: 2,
    name: 'Envido',
    baseTantos: null,
    baseMulti: 2,
    levelTantos: 15,
    levelMulti: 1,
  },
  {
    id: 'CARTA_SUELTA',
    tier: 1,
    name: 'Carta Suelta',
    baseTantos: 10,
    baseMulti: 1,
    levelTantos: 15,
    levelMulti: 1,
  },
];

export const ALL_HAND_CATEGORIES: readonly HandCategory[] = HAND_CATEGORIES.map(
  (entry) => entry.id,
);

export const HAND_CATEGORY_BY_ID: Readonly<
  Record<HandCategory, HandCategoryDefinition>
> = {
  TRIO_BRAVO: HAND_CATEGORIES[0]!,
  FLOR_CORRIDA: HAND_CATEGORIES[1]!,
  TRIPLE_PARDA: HAND_CATEGORIES[2]!,
  DOBLE_BRAVA: HAND_CATEGORIES[3]!,
  FLOR: HAND_CATEGORIES[4]!,
  ESCALERA_CRIOLLA: HAND_CATEGORIES[5]!,
  PARDA: HAND_CATEGORIES[6]!,
  ENVIDO: HAND_CATEGORIES[7]!,
  CARTA_SUELTA: HAND_CATEGORIES[8]!,
};

export const BOSSES: readonly BossDefinition[] = [
  {
    id: 'maestro_zabala',
    mesa: 1,
    name: 'Maestro Zabala',
    description: 'Jugar cualquier 4 divide Multi por 2.',
  },
  {
    id: 'don_aurelio',
    mesa: 2,
    name: 'Don Aurelio',
    description: 'Solo 1 descarte disponible en esta etapa.',
  },
  {
    id: 'el_zorro_ibarra',
    mesa: 3,
    name: 'El Zorro Ibarra',
    description: '2 cartas de la mano se reparten boca abajo.',
  },
  {
    id: 'comisario_luna',
    mesa: 4,
    name: 'Comisario Luna',
    description: 'Las cartas de Espada aportan 0 de Fuerza Truco.',
  },
  {
    id: 'dona_remedios',
    mesa: 5,
    name: 'Doña Remedios',
    description:
      'Repetir una categoría principal ya jugada en esta etapa puntúa 0.',
  },
  {
    id: 'don_jacinto_ortiz',
    mesa: 6,
    name: 'Don Jacinto Ortiz',
    description:
      'FLOR se evalúa y puntúa como ENVIDO (FLOR_CORRIDA sigue funcionando).',
  },
];

export const BOSS_BY_ID: Readonly<Record<BossId, BossDefinition>> = {
  maestro_zabala: BOSSES[0]!,
  don_aurelio: BOSSES[1]!,
  el_zorro_ibarra: BOSSES[2]!,
  comisario_luna: BOSSES[3]!,
  dona_remedios: BOSSES[4]!,
  don_jacinto_ortiz: BOSSES[5]!,
};

export const STAGES: readonly StageDefinition[] = [
  // Mesa 1
  {
    stageNumber: 1,
    mesa: 1,
    kind: 'CHICA',
    targetScore: 350,
    baseReward: STAGE_REWARDS.CHICA,
    bossId: null,
  },
  {
    stageNumber: 2,
    mesa: 1,
    kind: 'GRANDE',
    targetScore: 450,
    baseReward: STAGE_REWARDS.GRANDE,
    bossId: null,
  },
  {
    stageNumber: 3,
    mesa: 1,
    kind: 'JEFE',
    targetScore: 500,
    baseReward: STAGE_REWARDS.JEFE,
    bossId: 'maestro_zabala',
  },
  // Mesa 2
  {
    stageNumber: 4,
    mesa: 2,
    kind: 'CHICA',
    targetScore: 700,
    baseReward: STAGE_REWARDS.CHICA,
    bossId: null,
  },
  {
    stageNumber: 5,
    mesa: 2,
    kind: 'GRANDE',
    targetScore: 900,
    baseReward: STAGE_REWARDS.GRANDE,
    bossId: null,
  },
  {
    stageNumber: 6,
    mesa: 2,
    kind: 'JEFE',
    targetScore: 1100,
    baseReward: STAGE_REWARDS.JEFE,
    bossId: 'don_aurelio',
  },
  // Mesa 3
  {
    stageNumber: 7,
    mesa: 3,
    kind: 'CHICA',
    targetScore: 1500,
    baseReward: STAGE_REWARDS.CHICA,
    bossId: null,
  },
  {
    stageNumber: 8,
    mesa: 3,
    kind: 'GRANDE',
    targetScore: 2000,
    baseReward: STAGE_REWARDS.GRANDE,
    bossId: null,
  },
  {
    stageNumber: 9,
    mesa: 3,
    kind: 'JEFE',
    targetScore: 2600,
    baseReward: STAGE_REWARDS.JEFE,
    bossId: 'el_zorro_ibarra',
  },
  // Mesa 4
  {
    stageNumber: 10,
    mesa: 4,
    kind: 'CHICA',
    targetScore: 3500,
    baseReward: STAGE_REWARDS.CHICA,
    bossId: null,
  },
  {
    stageNumber: 11,
    mesa: 4,
    kind: 'GRANDE',
    targetScore: 4500,
    baseReward: STAGE_REWARDS.GRANDE,
    bossId: null,
  },
  {
    stageNumber: 12,
    mesa: 4,
    kind: 'JEFE',
    targetScore: 6000,
    baseReward: STAGE_REWARDS.JEFE,
    bossId: 'comisario_luna',
  },
  // Mesa 5
  {
    stageNumber: 13,
    mesa: 5,
    kind: 'CHICA',
    targetScore: 8000,
    baseReward: STAGE_REWARDS.CHICA,
    bossId: null,
  },
  {
    stageNumber: 14,
    mesa: 5,
    kind: 'GRANDE',
    targetScore: 10500,
    baseReward: STAGE_REWARDS.GRANDE,
    bossId: null,
  },
  {
    stageNumber: 15,
    mesa: 5,
    kind: 'JEFE',
    targetScore: 14000,
    baseReward: STAGE_REWARDS.JEFE,
    bossId: 'dona_remedios',
  },
  // Mesa 6
  {
    stageNumber: 16,
    mesa: 6,
    kind: 'CHICA',
    targetScore: 18000,
    baseReward: STAGE_REWARDS.CHICA,
    bossId: null,
  },
  {
    stageNumber: 17,
    mesa: 6,
    kind: 'GRANDE',
    targetScore: 24000,
    baseReward: STAGE_REWARDS.GRANDE,
    bossId: null,
  },
  {
    stageNumber: 18,
    mesa: 6,
    kind: 'JEFE',
    targetScore: 32000,
    baseReward: STAGE_REWARDS.JEFE,
    bossId: 'don_jacinto_ortiz',
  },
];

export const JOKERS: readonly JokerDefinition[] = [
  {
    id: 'mate_amargo',
    name: 'Mate Amargo',
    rarity: 'COMMON',
    cost: 4,
    trigger: 'ON_CARD_PLAYED',
    description: '+12 Tantos por cada carta de Basto jugada.',
  },
  {
    id: 'cuatro_de_copas',
    name: 'Cuatro de Copas',
    rarity: 'COMMON',
    cost: 5,
    trigger: 'ON_CARD_PLAYED',
    description: '+40 Tantos y +4 Multi por cada 4 de Copa jugado.',
  },
  {
    id: 'chacarera',
    name: 'Chacarera',
    rarity: 'COMMON',
    cost: 5,
    trigger: 'ON_CARD_PLAYED',
    description: '+8 Tantos y +1 Ficha por cada carta de Oro jugada.',
  },
  {
    id: 'pulperia',
    name: 'Pulpería',
    rarity: 'COMMON',
    cost: 4,
    trigger: 'ON_STAGE_WIN',
    description: '+3 Fichas al ganar la etapa en 3 bajadas o menos.',
  },
  {
    id: 'mano_de_hierro',
    name: 'Mano de Hierro',
    rarity: 'COMMON',
    cost: 5,
    trigger: 'GLOBAL',
    description: '+3 Multi por cada descarte sin usar restante en la etapa.',
  },
  {
    id: 'mentiroso',
    name: 'Mentiroso',
    rarity: 'COMMON',
    cost: 5,
    trigger: 'GLOBAL',
    description: '+8 Multi si la jugada principal es ENVIDO o PARDA.',
  },
  {
    id: 'envite',
    name: 'Envite',
    rarity: 'RARE',
    cost: 6,
    trigger: 'GLOBAL',
    description:
      'Gana +1 Multi permanente cada vez que jugás FLOR o ESCALERA_CRIOLLA; aplica su +Multi acumulado en cada bajada.',
  },
  {
    id: 'siete_bravo',
    name: 'Siete Bravo',
    rarity: 'RARE',
    cost: 7,
    trigger: 'PASSIVE',
    description: 'Todos los 7 (incluidos Basto y Copa) cuentan como Bravas.',
  },
  {
    id: 'ancho_falso',
    name: 'Ancho Falso',
    rarity: 'RARE',
    cost: 7,
    trigger: 'ON_CARD_PLAYED',
    description: '×1.5 Multi por cada 1 de Oro o 1 de Copa jugado.',
  },
  {
    id: 'parda_la_primera',
    name: 'Parda la Primera',
    rarity: 'RARE',
    cost: 7,
    trigger: 'GLOBAL',
    description:
      '×2 Multi si las 3 cartas jugadas contienen al menos un par del mismo número.',
  },
  {
    id: 'el_payador',
    name: 'El Payador',
    rarity: 'RARE',
    cost: 8,
    trigger: 'GLOBAL',
    description:
      '×1.5 Multi si tenés 15+ Fichas, o ×2.5 Multi si tenés 30+ Fichas.',
  },
  {
    id: 'falta_envido',
    name: 'Falta Envido',
    rarity: 'RARE',
    cost: 8,
    trigger: 'GLOBAL',
    description: '×3 Multi en la última bajada disponible de la etapa.',
  },
];

export const JOKER_BY_ID: Readonly<Record<JokerId, JokerDefinition>> = {
  mate_amargo: JOKERS[0]!,
  cuatro_de_copas: JOKERS[1]!,
  chacarera: JOKERS[2]!,
  pulperia: JOKERS[3]!,
  mano_de_hierro: JOKERS[4]!,
  mentiroso: JOKERS[5]!,
  envite: JOKERS[6]!,
  siete_bravo: JOKERS[7]!,
  ancho_falso: JOKERS[8]!,
  parda_la_primera: JOKERS[9]!,
  el_payador: JOKERS[10]!,
  falta_envido: JOKERS[11]!,
};

export const DECK_TRICKS: readonly DeckTrickDefinition[] = [
  {
    id: 'burn_two',
    name: 'Quemar',
    cost: 4,
    description:
      'Elimina hasta 2 cartas elegidas del mazo (mínimo 18 cartas).',
  },
  {
    id: 'change_suit_two',
    name: 'Cambiar Palo',
    cost: 4,
    description: 'Cambia el palo de hasta 2 cartas elegidas.',
  },
  {
    id: 'apply_seal',
    name: 'Sellar Carta',
    cost: 5,
    description: 'Aplica sello GOLD o MARKED a 1 carta elegida.',
  },
  {
    id: 'duplicate_one',
    name: 'Duplicar',
    cost: 8,
    description: 'Duplica 1 carta elegida con nuevo uid, conservando sello.',
  },
];

export const DECK_TRICK_BY_ID: Readonly<
  Record<DeckTrickId, DeckTrickDefinition>
> = {
  burn_two: DECK_TRICKS[0]!,
  change_suit_two: DECK_TRICKS[1]!,
  apply_seal: DECK_TRICKS[2]!,
  duplicate_one: DECK_TRICKS[3]!,
};

export function createInitialHandLevels(): HandLevels {
  return {
    TRIO_BRAVO: 1,
    FLOR_CORRIDA: 1,
    TRIPLE_PARDA: 1,
    DOBLE_BRAVA: 1,
    FLOR: 1,
    ESCALERA_CRIOLLA: 1,
    PARDA: 1,
    ENVIDO: 1,
    CARTA_SUELTA: 1,
  };
}

/**
 * Builds a fresh 40-card Spanish deck with unique uids `c1`..`c40`.
 */
export function createStandardDeck(): readonly RoguelikeCard[] {
  const cards: RoguelikeCard[] = [];
  let index = 1;
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      cards.push({ uid: `c${index}`, suit, rank });
      index += 1;
    }
  }
  return cards;
}

export function getJokerSellValue(id: JokerId): number {
  return Math.floor(JOKER_BY_ID[id].cost / 2);
}
