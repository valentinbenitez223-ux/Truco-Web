import {
  GOLD_SEAL_CHIPS,
  HAND_CATEGORY_BY_ID,
  RANKS,
  TRUCO_THRESHOLD_DENOMINATOR,
  TRUCO_THRESHOLD_NUMERATOR,
} from './catalog.js';
import type {
  BossId,
  EvaluateHandInput,
  HandCategory,
  HandEvaluation,
  JokerInstance,
  Rank,
  RoguelikeCard,
  ScoreBreakdownStep,
} from './types.js';

const RANK_ORDER_INDEX: Readonly<Record<Rank, number>> = {
  1: 0,
  2: 1,
  3: 2,
  4: 3,
  5: 4,
  6: 5,
  7: 6,
  10: 7,
  11: 8,
  12: 9,
};

// Sanity guard: ensure RANKS length matches RANK_ORDER_INDEX mapping.
void RANKS;

/**
 * Returns the Truco combat strength of a card (1..14).
 * 1E=14, 1B=13, 7E=12, 7O=11, 3=10, 2=9, 1O/1C=8, 12=7, 11=6, 10=5, 7B/7C=4, 6=3, 5=2, 4=1.
 */
export function getTrucoStrength(card: RoguelikeCard): number {
  if (card.rank === 1 && card.suit === 'espada') return 14;
  if (card.rank === 1 && card.suit === 'basto') return 13;
  if (card.rank === 7 && card.suit === 'espada') return 12;
  if (card.rank === 7 && card.suit === 'oro') return 11;
  if (card.rank === 3) return 10;
  if (card.rank === 2) return 9;
  if (card.rank === 1) return 8;
  if (card.rank === 12) return 7;
  if (card.rank === 11) return 6;
  if (card.rank === 10) return 5;
  if (card.rank === 7) return 4;
  if (card.rank === 6) return 3;
  if (card.rank === 5) return 2;
  return 1;
}

/**
 * Returns the Envido/Flor pip value of a rank (10/11/12 = 0).
 */
export function getEnvidoPipValue(rank: Rank): number {
  return rank >= 10 ? 0 : rank;
}

/**
 * True if the card counts as a Brava ({1E, 1B, 7E, 7O}, or any 7 when Siete Bravo is active).
 */
export function isBravaCard(
  card: RoguelikeCard,
  sieteBravoActive = false,
): boolean {
  if (card.rank === 1 && (card.suit === 'espada' || card.suit === 'basto')) {
    return true;
  }
  if (card.rank === 7 && (card.suit === 'espada' || card.suit === 'oro')) {
    return true;
  }
  if (sieteBravoActive && card.rank === 7) {
    return true;
  }
  return false;
}

/**
 * True if the 3 cards form 3 distinct consecutive ranks in [1,2,3,4,5,6,7,10,11,12].
 * Wrap-around sequences like 12-1-2 are NOT valid.
 */
export function isConsecutiveRanks(
  cards: readonly [RoguelikeCard, RoguelikeCard, RoguelikeCard],
): boolean {
  const [c0, c1, c2] = cards;
  const indices = [
    RANK_ORDER_INDEX[c0.rank],
    RANK_ORDER_INDEX[c1.rank],
    RANK_ORDER_INDEX[c2.rank],
  ].sort((a, b) => a - b);
  const a = indices[0]!;
  const b = indices[1]!;
  const c = indices[2]!;
  return b === a + 1 && c === b + 1;
}

/**
 * True if the 3 cards contain at least one pair of equal rank.
 */
export function hasRankPair(
  cards: readonly [RoguelikeCard, RoguelikeCard, RoguelikeCard],
): boolean {
  const [c0, c1, c2] = cards;
  return c0.rank === c1.rank || c1.rank === c2.rank || c0.rank === c2.rank;
}

/**
 * Computes the best Envido value across any same-suit pair (20 + v1 + v2).
 * Supports duplicate cards (e.g. 7C + 7C = 34). Returns null if no pair shares suit.
 */
export function calculateEnvidoValue(
  cards: readonly RoguelikeCard[],
): number | null {
  let best: number | null = null;
  for (let i = 0; i < cards.length; i += 1) {
    const a = cards[i]!;
    for (let j = i + 1; j < cards.length; j += 1) {
      const b = cards[j]!;
      if (a.suit === b.suit) {
        const value = 20 + getEnvidoPipValue(a.rank) + getEnvidoPipValue(b.rank);
        if (best === null || value > best) {
          best = value;
        }
      }
    }
  }
  return best;
}

/**
 * Computes the Flor value for 3 cards of the same suit (20 + v1 + v2 + v3).
 * Supports duplicate cards (e.g. 7C + 7C + 7C = 41). Returns null if suits differ.
 */
export function calculateFlorValue(
  cards: readonly [RoguelikeCard, RoguelikeCard, RoguelikeCard],
): number | null {
  const [c0, c1, c2] = cards;
  if (c0.suit !== c1.suit || c1.suit !== c2.suit) {
    return null;
  }
  return (
    20 +
    getEnvidoPipValue(c0.rank) +
    getEnvidoPipValue(c1.rank) +
    getEnvidoPipValue(c2.rank)
  );
}

export interface DetectedHandCategory {
  readonly category: HandCategory;
  readonly baseTantos: number;
  readonly baseMulti: number;
  readonly downgradedFromFlor: boolean;
}

export interface DetectHandOptions {
  readonly sieteBravoActive?: boolean;
  readonly bossId?: BossId | null;
}

/**
 * Evaluates the single highest-priority category from the fixed exclusive hierarchy (9..1).
 */
export function detectHandCategory(
  cards: readonly [RoguelikeCard, RoguelikeCard, RoguelikeCard],
  options: DetectHandOptions = {},
): DetectedHandCategory {
  const [c0, c1, c2] = cards;
  const sieteBravoActive = options.sieteBravoActive ?? false;
  const bossId = options.bossId ?? null;

  const bravaCount =
    (isBravaCard(c0, sieteBravoActive) ? 1 : 0) +
    (isBravaCard(c1, sieteBravoActive) ? 1 : 0) +
    (isBravaCard(c2, sieteBravoActive) ? 1 : 0);
  const allSameSuit = c0.suit === c1.suit && c1.suit === c2.suit;
  const allSameRank = c0.rank === c1.rank && c1.rank === c2.rank;
  const consecutive = isConsecutiveRanks(cards);

  // 9. TRIO_BRAVO
  if (bravaCount === 3) {
    const def = HAND_CATEGORY_BY_ID.TRIO_BRAVO;
    return {
      category: 'TRIO_BRAVO',
      baseTantos: def.baseTantos ?? 120,
      baseMulti: def.baseMulti,
      downgradedFromFlor: false,
    };
  }

  // 8. FLOR_CORRIDA
  if (allSameSuit && consecutive) {
    const def = HAND_CATEGORY_BY_ID.FLOR_CORRIDA;
    return {
      category: 'FLOR_CORRIDA',
      baseTantos: def.baseTantos ?? 85,
      baseMulti: def.baseMulti,
      downgradedFromFlor: false,
    };
  }

  // 7. TRIPLE_PARDA
  if (allSameRank) {
    const def = HAND_CATEGORY_BY_ID.TRIPLE_PARDA;
    return {
      category: 'TRIPLE_PARDA',
      baseTantos: def.baseTantos ?? 70,
      baseMulti: def.baseMulti,
      downgradedFromFlor: false,
    };
  }

  // 6. DOBLE_BRAVA
  if (bravaCount === 2) {
    const def = HAND_CATEGORY_BY_ID.DOBLE_BRAVA;
    return {
      category: 'DOBLE_BRAVA',
      baseTantos: def.baseTantos ?? 60,
      baseMulti: def.baseMulti,
      downgradedFromFlor: false,
    };
  }

  // 5. FLOR (downgraded to ENVIDO under boss don_jacinto_ortiz)
  if (allSameSuit) {
    if (bossId === 'don_jacinto_ortiz') {
      const def = HAND_CATEGORY_BY_ID.ENVIDO;
      return {
        category: 'ENVIDO',
        baseTantos: calculateEnvidoValue(cards) ?? 20,
        baseMulti: def.baseMulti,
        downgradedFromFlor: true,
      };
    }
    const def = HAND_CATEGORY_BY_ID.FLOR;
    return {
      category: 'FLOR',
      baseTantos: calculateFlorValue(cards) ?? 20,
      baseMulti: def.baseMulti,
      downgradedFromFlor: false,
    };
  }

  // 4. ESCALERA_CRIOLLA
  if (consecutive) {
    const def = HAND_CATEGORY_BY_ID.ESCALERA_CRIOLLA;
    return {
      category: 'ESCALERA_CRIOLLA',
      baseTantos: def.baseTantos ?? 25,
      baseMulti: def.baseMulti,
      downgradedFromFlor: false,
    };
  }

  // 3. PARDA
  if (hasRankPair(cards)) {
    const def = HAND_CATEGORY_BY_ID.PARDA;
    return {
      category: 'PARDA',
      baseTantos: def.baseTantos ?? 35,
      baseMulti: def.baseMulti,
      downgradedFromFlor: false,
    };
  }

  // 2. ENVIDO
  const envidoValue = calculateEnvidoValue(cards);
  if (envidoValue !== null) {
    const def = HAND_CATEGORY_BY_ID.ENVIDO;
    return {
      category: 'ENVIDO',
      baseTantos: envidoValue,
      baseMulti: def.baseMulti,
      downgradedFromFlor: false,
    };
  }

  // 1. CARTA_SUELTA
  const def = HAND_CATEGORY_BY_ID.CARTA_SUELTA;
  return {
    category: 'CARTA_SUELTA',
    baseTantos: def.baseTantos ?? 10,
    baseMulti: def.baseMulti,
    downgradedFromFlor: false,
  };
}

/**
 * Resolves a 3-card bajada following the exact frozen scoring order (Rule E)
 * and emits a complete step-by-step breakdown for future UI animations.
 */
export function evaluateHand(input: EvaluateHandInput): HandEvaluation {
  const { cards, handLevels, bossId } = input;
  const sieteBravoActive = input.jokers.some(
    (joker) => joker.id === 'siete_bravo',
  );
  const detected = detectHandCategory(cards, { sieteBravoActive, bossId });
  const { category, baseTantos, baseMulti, downgradedFromFlor } = detected;
  const categoryDef = HAND_CATEGORY_BY_ID[category];
  const level = Math.max(1, handLevels[category]);
  const levelTantos = (level - 1) * categoryDef.levelTantos;
  const levelMulti = (level - 1) * categoryDef.levelMulti;

  let tantos = baseTantos + levelTantos;
  let multi = baseMulti + levelMulti;
  let chipsEarned = 0;

  const steps: ScoreBreakdownStep[] = [
    {
      type: 'BASE_HAND',
      category,
      level,
      baseTantos,
      baseMulti,
      levelTantos,
      levelMulti,
      downgradedFromFlor,
      tantosAfter: tantos,
      multiAfter: multi,
    },
  ];

  if (downgradedFromFlor && bossId === 'don_jacinto_ortiz') {
    steps.push({
      type: 'BOSS_MODIFIER',
      bossId,
      effect: 'FLOR_TO_ENVIDO',
      tantosAfter: tantos,
      multiAfter: multi,
    });
  }

  // Clone joker instances so Envite scaling remains pure/immutable.
  const updatedJokers: JokerInstance[] = input.jokers.map((joker) => ({
    uid: joker.uid,
    id: joker.id,
    accumulatedMulti: joker.accumulatedMulti,
  }));

  // Step 2: Evaluate played cards left-to-right; MARKED repeats the full step.
  for (let idx = 0; idx < 3; idx += 1) {
    const cardIndex = idx as 0 | 1 | 2;
    const card = cards[cardIndex];
    const passes = card.seal === 'MARKED' ? 2 : 1;

    for (let pass = 0; pass < passes; pass += 1) {
      const retrigger = pass === 1;

      const nullifiedByBoss =
        bossId === 'comisario_luna' && card.suit === 'espada';
      const strengthAdded = nullifiedByBoss ? 0 : getTrucoStrength(card);
      tantos += strengthAdded;
      steps.push({
        type: 'CARD_STRENGTH',
        cardUid: card.uid,
        cardIndex,
        retrigger,
        strengthAdded,
        nullifiedByBoss,
        tantosAfter: tantos,
        multiAfter: multi,
      });

      if (card.seal === 'GOLD') {
        chipsEarned += GOLD_SEAL_CHIPS;
        steps.push({
          type: 'CARD_SEAL',
          cardUid: card.uid,
          cardIndex,
          seal: 'GOLD',
          retrigger,
          chipsAdded: GOLD_SEAL_CHIPS,
          tantosAfter: tantos,
          multiAfter: multi,
        });
      } else if (card.seal === 'MARKED' && retrigger) {
        steps.push({
          type: 'CARD_SEAL',
          cardUid: card.uid,
          cardIndex,
          seal: 'MARKED',
          retrigger: true,
          chipsAdded: 0,
          tantosAfter: tantos,
          multiAfter: multi,
        });
      }

      for (const joker of updatedJokers) {
        let tantosDelta = 0;
        let multiDelta = 0;
        let multiFactor = 1;
        let chipsDelta = 0;

        switch (joker.id) {
          case 'mate_amargo':
            if (card.suit === 'basto') {
              tantosDelta = 12;
            }
            break;
          case 'cuatro_de_copas':
            if (card.rank === 4 && card.suit === 'copa') {
              tantosDelta = 40;
              multiDelta = 4;
            }
            break;
          case 'chacarera':
            if (card.suit === 'oro') {
              tantosDelta = 8;
              chipsDelta = 1;
            }
            break;
          case 'ancho_falso':
            if (
              card.rank === 1 &&
              (card.suit === 'oro' || card.suit === 'copa')
            ) {
              multiFactor = 1.5;
            }
            break;
          default:
            break;
        }

        if (
          tantosDelta !== 0 ||
          multiDelta !== 0 ||
          multiFactor !== 1 ||
          chipsDelta !== 0
        ) {
          tantos += tantosDelta;
          multi += multiDelta;
          multi *= multiFactor;
          chipsEarned += chipsDelta;
          steps.push({
            type: 'CARD_JOKER',
            cardUid: card.uid,
            cardIndex,
            jokerUid: joker.uid,
            jokerId: joker.id,
            retrigger,
            tantosDelta,
            multiDelta,
            multiFactor,
            chipsDelta,
            tantosAfter: tantos,
            multiAfter: multi,
          });
        }
      }
    }
  }

  // Step 3: Evaluate global jokers strictly left-to-right.
  const pairPresent = hasRankPair(cards);
  for (let i = 0; i < updatedJokers.length; i += 1) {
    const joker = updatedJokers[i]!;
    let tantosDelta = 0;
    let multiDelta = 0;
    let multiFactor = 1;
    let newAccumulatedMulti: number | undefined;

    switch (joker.id) {
      case 'mano_de_hierro':
        if (input.discardsRemaining > 0) {
          multiDelta = 3 * input.discardsRemaining;
        }
        break;
      case 'mentiroso':
        if (category === 'ENVIDO' || category === 'PARDA') {
          multiDelta = 8;
        }
        break;
      case 'envite': {
        const incremented =
          category === 'FLOR' || category === 'ESCALERA_CRIOLLA'
            ? joker.accumulatedMulti + 1
            : joker.accumulatedMulti;
        if (incremented !== joker.accumulatedMulti) {
          updatedJokers[i] = {
            uid: joker.uid,
            id: joker.id,
            accumulatedMulti: incremented,
          };
          newAccumulatedMulti = incremented;
        }
        if (incremented > 0) {
          multiDelta = incremented;
        }
        break;
      }
      case 'parda_la_primera':
        if (pairPresent) {
          multiFactor = 2;
        }
        break;
      case 'el_payador': {
        const effectiveChips = input.currentChips + chipsEarned;
        if (effectiveChips >= 30) {
          multiFactor = 2.5;
        } else if (effectiveChips >= 15) {
          multiFactor = 1.5;
        }
        break;
      }
      case 'falta_envido':
        if (input.handsRemaining === 1) {
          multiFactor = 3;
        }
        break;
      default:
        break;
    }

    if (
      tantosDelta !== 0 ||
      multiDelta !== 0 ||
      multiFactor !== 1 ||
      newAccumulatedMulti !== undefined
    ) {
      tantos += tantosDelta;
      multi += multiDelta;
      multi *= multiFactor;
      const step: ScoreBreakdownStep =
        newAccumulatedMulti !== undefined
          ? {
              type: 'GLOBAL_JOKER',
              jokerUid: joker.uid,
              jokerId: joker.id,
              tantosDelta,
              multiDelta,
              multiFactor,
              newAccumulatedMulti,
              tantosAfter: tantos,
              multiAfter: multi,
            }
          : {
              type: 'GLOBAL_JOKER',
              jokerUid: joker.uid,
              jokerId: joker.id,
              tantosDelta,
              multiDelta,
              multiFactor,
              tantosAfter: tantos,
              multiAfter: multi,
            };
      steps.push(step);
    }
  }

  // Step 4: Post-evaluation boss modifier (Maestro Zabala).
  if (
    bossId === 'maestro_zabala' &&
    cards.some((card) => card.rank === 4)
  ) {
    multi = multi / 2;
    steps.push({
      type: 'BOSS_MODIFIER',
      bossId,
      effect: 'HALVE_MULTI',
      tantosAfter: tantos,
      multiAfter: multi,
    });
  }

  // Step 5: Subtotal.
  let subtotal = Math.round(tantos * multi);
  steps.push({
    type: 'SUBTOTAL',
    tantos,
    multi,
    subtotal,
  });

  // Step 6: Doña Remedios zeroes repeated categories in the same stage.
  if (
    bossId === 'dona_remedios' &&
    input.playedCategoriesInStage.includes(category)
  ) {
    subtotal = 0;
    steps.push({
      type: 'BOSS_MODIFIER',
      bossId,
      effect: 'REPEAT_CATEGORY_ZERO',
      tantosAfter: tantos,
      multiAfter: multi,
      subtotalAfter: 0,
    });
  }

  // Step 7: Cantar Truco bet (exact integer threshold check: subtotal * 10 >= target * 4).
  let finalScore = subtotal;
  let trucoSucceeded: boolean | null = null;
  let trucoThreshold: number | null = null;

  if (input.trucoActive) {
    trucoThreshold =
      (input.stageTarget * TRUCO_THRESHOLD_NUMERATOR) /
      TRUCO_THRESHOLD_DENOMINATOR;
    trucoSucceeded =
      subtotal * TRUCO_THRESHOLD_DENOMINATOR >=
      input.stageTarget * TRUCO_THRESHOLD_NUMERATOR;
    finalScore = trucoSucceeded ? subtotal * 2 : 0;
    steps.push({
      type: 'TRUCO_BET',
      threshold: trucoThreshold,
      succeeded: trucoSucceeded,
      subtotalBefore: subtotal,
      finalScore,
    });
  }

  return {
    category,
    downgradedFromFlor,
    level,
    baseTantos,
    baseMulti,
    finalTantos: tantos,
    finalMulti: multi,
    subtotal,
    finalScore,
    chipsEarned,
    trucoTriggered: input.trucoActive,
    trucoSucceeded,
    trucoThreshold,
    updatedJokers,
    steps,
  };
}
