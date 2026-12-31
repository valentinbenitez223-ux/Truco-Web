import type { Rank, Suit } from '../engine/types.js';

export type { Rank, Suit };

export type CardSeal = 'GOLD' | 'MARKED';

export interface RoguelikeCard {
  readonly uid: string;
  readonly suit: Suit;
  readonly rank: Rank;
  readonly seal?: CardSeal;
}

export type HandCategory =
  | 'TRIO_BRAVO'
  | 'FLOR_CORRIDA'
  | 'TRIPLE_PARDA'
  | 'DOBLE_BRAVA'
  | 'FLOR'
  | 'ESCALERA_CRIOLLA'
  | 'PARDA'
  | 'ENVIDO'
  | 'CARTA_SUELTA';

export interface HandCategoryDefinition {
  readonly id: HandCategory;
  readonly tier: number;
  readonly name: string;
  /** Null when base tantos are computed dynamically from card pips (FLOR / ENVIDO). */
  readonly baseTantos: number | null;
  readonly baseMulti: number;
  readonly levelTantos: number;
  readonly levelMulti: number;
}

export type HandLevels = Readonly<Record<HandCategory, number>>;

export type JokerRarity = 'COMMON' | 'RARE';

export type JokerTriggerType =
  | 'ON_CARD_PLAYED'
  | 'GLOBAL'
  | 'PASSIVE'
  | 'ON_STAGE_WIN';

export type JokerId =
  | 'mate_amargo'
  | 'cuatro_de_copas'
  | 'chacarera'
  | 'pulperia'
  | 'mano_de_hierro'
  | 'mentiroso'
  | 'envite'
  | 'siete_bravo'
  | 'ancho_falso'
  | 'parda_la_primera'
  | 'el_payador'
  | 'falta_envido';

export interface JokerDefinition {
  readonly id: JokerId;
  readonly name: string;
  readonly rarity: JokerRarity;
  readonly cost: number;
  readonly trigger: JokerTriggerType;
  readonly description: string;
}

export interface JokerInstance {
  readonly uid: string;
  readonly id: JokerId;
  readonly accumulatedMulti: number;
}

export type BossId =
  | 'maestro_zabala'
  | 'don_aurelio'
  | 'el_zorro_ibarra'
  | 'comisario_luna'
  | 'dona_remedios'
  | 'don_jacinto_ortiz';

export interface BossDefinition {
  readonly id: BossId;
  readonly mesa: 1 | 2 | 3 | 4 | 5 | 6;
  readonly name: string;
  readonly description: string;
}

export type StageKind = 'CHICA' | 'GRANDE' | 'JEFE';

export interface StageDefinition {
  readonly stageNumber: number;
  readonly mesa: 1 | 2 | 3 | 4 | 5 | 6;
  readonly kind: StageKind;
  readonly targetScore: number;
  readonly baseReward: number;
  readonly bossId: BossId | null;
}

export type DeckTrickId =
  | 'burn_two'
  | 'change_suit_two'
  | 'apply_seal'
  | 'duplicate_one';

export interface DeckTrickDefinition {
  readonly id: DeckTrickId;
  readonly name: string;
  readonly cost: number;
  readonly description: string;
}

export type BossModifierEffect =
  | 'HALVE_MULTI'
  | 'REPEAT_CATEGORY_ZERO'
  | 'FLOR_TO_ENVIDO';

export type ScoreBreakdownStep =
  | {
      readonly type: 'BASE_HAND';
      readonly category: HandCategory;
      readonly level: number;
      readonly baseTantos: number;
      readonly baseMulti: number;
      readonly levelTantos: number;
      readonly levelMulti: number;
      readonly downgradedFromFlor: boolean;
      readonly tantosAfter: number;
      readonly multiAfter: number;
    }
  | {
      readonly type: 'CARD_STRENGTH';
      readonly cardUid: string;
      readonly cardIndex: 0 | 1 | 2;
      readonly retrigger: boolean;
      readonly strengthAdded: number;
      readonly nullifiedByBoss: boolean;
      readonly tantosAfter: number;
      readonly multiAfter: number;
    }
  | {
      readonly type: 'CARD_SEAL';
      readonly cardUid: string;
      readonly cardIndex: 0 | 1 | 2;
      readonly seal: CardSeal;
      readonly retrigger: boolean;
      readonly chipsAdded: number;
      readonly tantosAfter: number;
      readonly multiAfter: number;
    }
  | {
      readonly type: 'CARD_JOKER';
      readonly cardUid: string;
      readonly cardIndex: 0 | 1 | 2;
      readonly jokerUid: string;
      readonly jokerId: JokerId;
      readonly retrigger: boolean;
      readonly tantosDelta: number;
      readonly multiDelta: number;
      readonly multiFactor: number;
      readonly chipsDelta: number;
      readonly tantosAfter: number;
      readonly multiAfter: number;
    }
  | {
      readonly type: 'GLOBAL_JOKER';
      readonly jokerUid: string;
      readonly jokerId: JokerId;
      readonly tantosDelta: number;
      readonly multiDelta: number;
      readonly multiFactor: number;
      readonly newAccumulatedMulti?: number;
      readonly tantosAfter: number;
      readonly multiAfter: number;
    }
  | {
      readonly type: 'BOSS_MODIFIER';
      readonly bossId: BossId;
      readonly effect: BossModifierEffect;
      readonly tantosAfter: number;
      readonly multiAfter: number;
      readonly subtotalAfter?: number;
    }
  | {
      readonly type: 'SUBTOTAL';
      readonly tantos: number;
      readonly multi: number;
      readonly subtotal: number;
    }
  | {
      readonly type: 'TRUCO_BET';
      readonly threshold: number;
      readonly succeeded: boolean;
      readonly subtotalBefore: number;
      readonly finalScore: number;
    };

export interface EvaluateHandInput {
  readonly cards: readonly [RoguelikeCard, RoguelikeCard, RoguelikeCard];
  readonly jokers: readonly JokerInstance[];
  readonly handLevels: HandLevels;
  readonly discardsRemaining: number;
  /** Remaining bajadas BEFORE consuming the current bajada (1 = last available bajada). */
  readonly handsRemaining: number;
  readonly currentChips: number;
  readonly bossId: BossId | null;
  readonly playedCategoriesInStage: readonly HandCategory[];
  readonly trucoActive: boolean;
  readonly stageTarget: number;
}

export interface HandEvaluation {
  readonly category: HandCategory;
  readonly downgradedFromFlor: boolean;
  readonly level: number;
  readonly baseTantos: number;
  readonly baseMulti: number;
  readonly finalTantos: number;
  readonly finalMulti: number;
  readonly subtotal: number;
  readonly finalScore: number;
  readonly chipsEarned: number;
  readonly trucoTriggered: boolean;
  readonly trucoSucceeded: boolean | null;
  readonly trucoThreshold: number | null;
  readonly updatedJokers: readonly JokerInstance[];
  readonly steps: readonly ScoreBreakdownStep[];
}

export interface StageRewardBreakdown {
  readonly baseReward: number;
  readonly unusedHandsBonus: number;
  readonly interest: number;
  readonly pulperiaBonus: number;
  readonly total: number;
}

export interface ShopJokerOffer {
  readonly jokerId: JokerId;
  readonly cost: number;
  readonly purchased: boolean;
}

export interface ShopHandUpgradeOffer {
  readonly category: HandCategory;
  readonly cost: number;
  readonly purchased: boolean;
}

export interface ShopDeckTrickOffer {
  readonly trickId: DeckTrickId;
  readonly cost: number;
  readonly purchased: boolean;
}

export interface ShopState {
  readonly jokers: readonly ShopJokerOffer[];
  readonly handUpgrade: ShopHandUpgradeOffer | null;
  readonly deckTrick: ShopDeckTrickOffer | null;
  readonly rerollCost: number;
  readonly rerollCount: number;
}

export interface StageState {
  readonly stageIndex: number;
  readonly definition: StageDefinition;
  readonly score: number;
  readonly handsRemaining: number;
  readonly handsPlayed: number;
  readonly discardsRemaining: number;
  readonly maxDiscards: number;
  readonly drawPile: readonly RoguelikeCard[];
  readonly hand: readonly RoguelikeCard[];
  readonly discardPile: readonly RoguelikeCard[];
  readonly faceDownCardIds: readonly string[];
  readonly playedCategoriesInStage: readonly HandCategory[];
  readonly trucoUsedInStage: boolean;
  readonly trucoActive: boolean;
  readonly lastEvaluation: HandEvaluation | null;
}

export type RunPhase =
  | 'AWAITING_DRAW'
  | 'PLAYING'
  | 'SHOP'
  | 'RUN_WON'
  | 'RUN_LOST';

export interface RunState {
  readonly schemaVersion: 1;
  readonly seed: number;
  readonly rngState: number;
  readonly phase: RunPhase;
  readonly chips: number;
  readonly nextCardUid: number;
  readonly nextJokerUid: number;
  readonly deck: readonly RoguelikeCard[];
  readonly jokers: readonly JokerInstance[];
  readonly handLevels: HandLevels;
  readonly stage: StageState;
  readonly shop: ShopState | null;
  readonly lastStageReward: StageRewardBreakdown | null;
}

export type DeckTrickParams =
  | {
      readonly trickId: 'burn_two';
      readonly targetCardUids: readonly string[];
    }
  | {
      readonly trickId: 'change_suit_two';
      readonly targetCardUids: readonly string[];
      readonly targetSuit: Suit;
    }
  | {
      readonly trickId: 'apply_seal';
      readonly targetCardUid: string;
      readonly seal: CardSeal;
    }
  | {
      readonly trickId: 'duplicate_one';
      readonly targetCardUid: string;
    };

export type RunAction =
  | { readonly type: 'CALL_TRUCO' }
  | { readonly type: 'DRAW_HAND' }
  | {
      readonly type: 'PLAY_HAND';
      readonly cardUids: readonly [string, string, string];
    }
  | {
      readonly type: 'DISCARD_CARDS';
      readonly cardUids: readonly string[];
    }
  | {
      readonly type: 'BUY_JOKER';
      readonly offerIndex: number;
    }
  | { readonly type: 'BUY_HAND_UPGRADE' }
  | {
      readonly type: 'BUY_DECK_TRICK';
      readonly params: DeckTrickParams;
    }
  | { readonly type: 'REROLL_SHOP' }
  | { readonly type: 'LEAVE_SHOP' }
  | {
      readonly type: 'REORDER_JOKERS';
      readonly orderedJokerUids: readonly string[];
    }
  | {
      readonly type: 'SELL_JOKER';
      readonly jokerUid: string;
    };

/**
 * Thrown whenever a roguelike run action violates rules, phase, or invariants.
 */
export class RoguelikeActionError extends Error {
  public readonly code: string;

  public constructor(code: string, message: string) {
    super(message);
    this.name = 'RoguelikeActionError';
    this.code = code;
  }
}
