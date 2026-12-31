import { nextFloat } from '../engine/rng.js';
import {
  ALL_HAND_CATEGORIES,
  BASE_REROLL_COST,
  DECK_TRICKS,
  DECK_TRICK_BY_ID,
  DON_AURELIO_DISCARDS_LIMIT,
  HAND_SIZE,
  HAND_UPGRADE_COST,
  INTEREST_STEP_CHIPS,
  JOKERS,
  JOKER_BY_ID,
  MAX_DISCARD_COUNT,
  MAX_INTEREST_CHIPS,
  MAX_JOKER_SLOTS,
  MIN_DECK_SIZE,
  MIN_DISCARD_COUNT,
  PLAY_CARDS_COUNT,
  PULPERIA_BONUS_CHIPS,
  PULPERIA_MAX_HANDS,
  SHOP_JOKER_OFFER_COUNT,
  STAGES,
  STAGE_DISCARDS_LIMIT,
  STAGE_HANDS_LIMIT,
  SUITS,
  ZORRO_FACE_DOWN_COUNT,
  createInitialHandLevels,
  createStandardDeck,
  getJokerSellValue,
} from './catalog.js';
import { evaluateHand } from './evaluator.js';
import {
  RoguelikeActionError,
  type DeckTrickParams,
  type HandCategory,
  type JokerInstance,
  type RoguelikeCard,
  type RunAction,
  type RunState,
  type ShopJokerOffer,
  type ShopState,
  type StageRewardBreakdown,
  type StageState,
} from './types.js';

interface ShuffleResult<T> {
  readonly items: readonly T[];
  readonly rngState: number;
}

function shuffleDeterministic<T>(
  source: readonly T[],
  rngState: number,
): ShuffleResult<T> {
  const items = source.slice();
  let state = rngState >>> 0;
  for (let i = items.length - 1; i > 0; i -= 1) {
    const step = nextFloat(state);
    state = step.nextState;
    const j = Math.floor(step.value * (i + 1));
    const current = items[i]!;
    items[i] = items[j]!;
    items[j] = current;
  }
  return { items, rngState: state };
}

function pickDistinctDeterministic<T>(
  pool: readonly T[],
  count: number,
  rngState: number,
): ShuffleResult<T> {
  if (count <= 0 || pool.length === 0) {
    return { items: [], rngState: rngState >>> 0 };
  }
  const shuffled = shuffleDeterministic(pool, rngState);
  return {
    items: shuffled.items.slice(0, Math.min(count, shuffled.items.length)),
    rngState: shuffled.rngState,
  };
}

function applyZorroFaceDown(
  existingFaceDownIds: readonly string[],
  newlyDrawnCards: readonly RoguelikeCard[],
  newHandLength: number,
  rngState: number,
): ShuffleResult<string> {
  const targetTotal = Math.min(ZORRO_FACE_DOWN_COUNT, newHandLength);
  const needed = Math.max(0, targetTotal - existingFaceDownIds.length);
  if (needed === 0 || newlyDrawnCards.length === 0) {
    return { items: existingFaceDownIds, rngState };
  }
  const availableUids = newlyDrawnCards.map((card) => card.uid);
  const picked = pickDistinctDeterministic(availableUids, needed, rngState);
  return {
    items: [...existingFaceDownIds, ...picked.items],
    rngState: picked.rngState,
  };
}

function initializeStage(
  stageIndex: number,
  deck: readonly RoguelikeCard[],
  rngState: number,
): { readonly stage: StageState; readonly rngState: number } {
  const definition = STAGES[stageIndex];
  if (!definition) {
    throw new RoguelikeActionError(
      'INVALID_STAGE_INDEX',
      `Stage index ${stageIndex} is out of range.`,
    );
  }
  const shuffled = shuffleDeterministic(deck, rngState);
  const maxDiscards =
    definition.bossId === 'don_aurelio'
      ? DON_AURELIO_DISCARDS_LIMIT
      : STAGE_DISCARDS_LIMIT;

  return {
    stage: {
      stageIndex,
      definition,
      score: 0,
      handsRemaining: STAGE_HANDS_LIMIT,
      handsPlayed: 0,
      discardsRemaining: maxDiscards,
      maxDiscards,
      drawPile: shuffled.items,
      hand: [],
      discardPile: [],
      faceDownCardIds: [],
      playedCategoriesInStage: [],
      trucoUsedInStage: false,
      trucoActive: false,
      lastEvaluation: null,
    },
    rngState: shuffled.rngState,
  };
}

function generateShopOffers(
  equippedJokers: readonly JokerInstance[],
  rngState: number,
  rerollCount: number,
): { readonly shop: ShopState; readonly rngState: number } {
  const equippedIds = new Set(equippedJokers.map((joker) => joker.id));
  const availableJokers = JOKERS.filter((def) => !equippedIds.has(def.id));
  const pickedJokers = pickDistinctDeterministic(
    availableJokers,
    SHOP_JOKER_OFFER_COUNT,
    rngState,
  );
  let nextState = pickedJokers.rngState;

  const jokerOffers: readonly ShopJokerOffer[] = pickedJokers.items.map(
    (def) => ({
      jokerId: def.id,
      cost: def.cost,
      purchased: false,
    }),
  );

  const catStep = nextFloat(nextState);
  nextState = catStep.nextState;
  const catIndex = Math.floor(catStep.value * ALL_HAND_CATEGORIES.length);
  const category: HandCategory = ALL_HAND_CATEGORIES[catIndex] ?? 'CARTA_SUELTA';

  const trickStep = nextFloat(nextState);
  nextState = trickStep.nextState;
  const trickIndex = Math.floor(trickStep.value * DECK_TRICKS.length);
  const trickDef = DECK_TRICKS[trickIndex] ?? DECK_TRICKS[0]!;

  return {
    shop: {
      jokers: jokerOffers,
      handUpgrade: {
        category,
        cost: HAND_UPGRADE_COST,
        purchased: false,
      },
      deckTrick: {
        trickId: trickDef.id,
        cost: trickDef.cost,
        purchased: false,
      },
      rerollCost: BASE_REROLL_COST + rerollCount,
      rerollCount,
    },
    rngState: nextState,
  };
}

function cloneCardWithOptionalSeal(
  uid: string,
  suit: RoguelikeCard['suit'],
  rank: RoguelikeCard['rank'],
  seal: RoguelikeCard['seal'],
): RoguelikeCard {
  if (seal !== undefined) {
    return { uid, suit, rank, seal };
  }
  return { uid, suit, rank };
}

function assertUniqueStrings(
  values: readonly string[],
  code: string,
  label: string,
): void {
  const seen = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) {
      throw new RoguelikeActionError(
        code,
        `Duplicate ${label} identifier: ${value}.`,
      );
    }
    seen.add(value);
  }
}

/**
 * Starts a fresh deterministic Score-Attack run at Stage 1 in AWAITING_DRAW.
 */
export function createRun(seed: number): RunState {
  const normalizedSeed = seed >>> 0;
  const deck = createStandardDeck();
  const initialized = initializeStage(0, deck, normalizedSeed);

  return {
    schemaVersion: 1,
    seed: normalizedSeed,
    rngState: initialized.rngState,
    phase: 'AWAITING_DRAW',
    chips: 0,
    nextCardUid: deck.length + 1,
    nextJokerUid: 1,
    deck,
    jokers: [],
    handLevels: createInitialHandLevels(),
    stage: initialized.stage,
    shop: null,
    lastStageReward: null,
  };
}

/**
 * Activates Cantar Truco during the blind window (AWAITING_DRAW only, max once per stage).
 */
export function callTruco(state: RunState): RunState {
  if (state.stage.trucoUsedInStage) {
    throw new RoguelikeActionError(
      'TRUCO_ALREADY_USED',
      'Cantar Truco can only be used once per stage.',
    );
  }
  if (state.phase === 'PLAYING') {
    throw new RoguelikeActionError(
      'TRUCO_WINDOW_CLOSED',
      'Cantar Truco must be called before drawing cards for the turn.',
    );
  }
  if (state.phase !== 'AWAITING_DRAW') {
    throw new RoguelikeActionError(
      'INVALID_PHASE',
      `Cannot call Truco during phase ${state.phase}.`,
    );
  }

  return {
    ...state,
    stage: {
      ...state.stage,
      trucoUsedInStage: true,
      trucoActive: true,
    },
  };
}

/**
 * Refills the hand up to HAND_SIZE from drawPile (never reshuffling discardPile).
 */
export function drawHand(state: RunState): RunState {
  if (state.phase !== 'AWAITING_DRAW') {
    throw new RoguelikeActionError(
      'INVALID_PHASE',
      `Cannot draw hand during phase ${state.phase}.`,
    );
  }

  const missing = Math.max(0, HAND_SIZE - state.stage.hand.length);
  const drawCount = Math.min(missing, state.stage.drawPile.length);
  const newlyDrawn = state.stage.drawPile.slice(0, drawCount);
  const remainingDrawPile = state.stage.drawPile.slice(drawCount);
  const newHand = [...state.stage.hand, ...newlyDrawn];

  let rngState = state.rngState;
  let faceDownCardIds = state.stage.faceDownCardIds;

  if (state.stage.definition.bossId === 'el_zorro_ibarra') {
    const zorro = applyZorroFaceDown(
      faceDownCardIds,
      newlyDrawn,
      newHand.length,
      rngState,
    );
    faceDownCardIds = zorro.items;
    rngState = zorro.rngState;
  }

  return {
    ...state,
    rngState,
    phase: 'PLAYING',
    stage: {
      ...state.stage,
      drawPile: remainingDrawPile,
      hand: newHand,
      faceDownCardIds,
    },
  };
}

/**
 * Discards 1..3 cards from the visible hand and refills immediately from drawPile.
 * Discarding is allowed after Cantar Truco without clearing trucoActive.
 */
export function discardCards(
  state: RunState,
  cardUids: readonly string[],
): RunState {
  if (state.phase !== 'PLAYING') {
    throw new RoguelikeActionError(
      'INVALID_PHASE',
      `Cannot discard cards during phase ${state.phase}.`,
    );
  }
  if (state.stage.discardsRemaining <= 0) {
    throw new RoguelikeActionError(
      'NO_DISCARDS_REMAINING',
      'No discards remaining in this stage.',
    );
  }
  if (
    cardUids.length < MIN_DISCARD_COUNT ||
    cardUids.length > MAX_DISCARD_COUNT
  ) {
    throw new RoguelikeActionError(
      'INVALID_DISCARD_COUNT',
      `Must discard between ${MIN_DISCARD_COUNT} and ${MAX_DISCARD_COUNT} cards.`,
    );
  }
  assertUniqueStrings(cardUids, 'DUPLICATE_CARD_UID', 'card');

  const uidSet = new Set(cardUids);
  const handByUid = new Map(state.stage.hand.map((card) => [card.uid, card]));
  const discardedCards: RoguelikeCard[] = [];
  for (const uid of cardUids) {
    const card = handByUid.get(uid);
    if (!card) {
      throw new RoguelikeActionError(
        'CARD_NOT_IN_HAND',
        `Card ${uid} is not in the current hand.`,
      );
    }
    discardedCards.push(card);
  }

  const keptHand = state.stage.hand.filter((card) => !uidSet.has(card.uid));
  const keptFaceDown = state.stage.faceDownCardIds.filter(
    (uid) => !uidSet.has(uid),
  );
  const missing = Math.max(0, HAND_SIZE - keptHand.length);
  const drawCount = Math.min(missing, state.stage.drawPile.length);
  const newlyDrawn = state.stage.drawPile.slice(0, drawCount);
  const remainingDrawPile = state.stage.drawPile.slice(drawCount);
  const newHand = [...keptHand, ...newlyDrawn];

  let rngState = state.rngState;
  let faceDownCardIds: readonly string[] = keptFaceDown;
  if (state.stage.definition.bossId === 'el_zorro_ibarra') {
    const zorro = applyZorroFaceDown(
      faceDownCardIds,
      newlyDrawn,
      newHand.length,
      rngState,
    );
    faceDownCardIds = zorro.items;
    rngState = zorro.rngState;
  }

  return {
    ...state,
    rngState,
    stage: {
      ...state.stage,
      drawPile: remainingDrawPile,
      hand: newHand,
      discardPile: [...state.stage.discardPile, ...discardedCards],
      faceDownCardIds,
      discardsRemaining: state.stage.discardsRemaining - 1,
    },
  };
}

/**
 * Plays exactly 3 cards in the exact left-to-right order provided by cardUids.
 */
export function playHand(
  state: RunState,
  cardUids: readonly [string, string, string],
): RunState {
  if (state.phase !== 'PLAYING') {
    throw new RoguelikeActionError(
      'INVALID_PHASE',
      `Cannot play hand during phase ${state.phase}.`,
    );
  }
  if (state.stage.handsRemaining <= 0) {
    throw new RoguelikeActionError(
      'NO_HANDS_REMAINING',
      'No bajadas remaining in this stage.',
    );
  }
  if (cardUids.length !== PLAY_CARDS_COUNT) {
    throw new RoguelikeActionError(
      'INVALID_PLAY_COUNT',
      `Must play exactly ${PLAY_CARDS_COUNT} cards.`,
    );
  }
  assertUniqueStrings(cardUids, 'DUPLICATE_CARD_UID', 'card');

  const handByUid = new Map(state.stage.hand.map((card) => [card.uid, card]));
  const c0 = handByUid.get(cardUids[0]);
  const c1 = handByUid.get(cardUids[1]);
  const c2 = handByUid.get(cardUids[2]);
  if (!c0 || !c1 || !c2) {
    throw new RoguelikeActionError(
      'CARD_NOT_IN_HAND',
      'All played cards must be present in the current hand.',
    );
  }
  const playedCards: readonly [RoguelikeCard, RoguelikeCard, RoguelikeCard] = [
    c0,
    c1,
    c2,
  ];
  const uidSet = new Set<string>(cardUids);

  const evaluation = evaluateHand({
    cards: playedCards,
    jokers: state.jokers,
    handLevels: state.handLevels,
    discardsRemaining: state.stage.discardsRemaining,
    handsRemaining: state.stage.handsRemaining,
    currentChips: state.chips,
    bossId: state.stage.definition.bossId,
    playedCategoriesInStage: state.stage.playedCategoriesInStage,
    trucoActive: state.stage.trucoActive,
    stageTarget: state.stage.definition.targetScore,
  });

  const chipsAfterHand = state.chips + evaluation.chipsEarned;
  const newScore = state.stage.score + evaluation.finalScore;
  const newHandsRemaining = state.stage.handsRemaining - 1;
  const newHandsPlayed = state.stage.handsPlayed + 1;
  const playedCategoriesInStage = state.stage.playedCategoriesInStage.includes(
    evaluation.category,
  )
    ? state.stage.playedCategoriesInStage
    : [...state.stage.playedCategoriesInStage, evaluation.category];

  const remainingHand = state.stage.hand.filter(
    (card) => !uidSet.has(card.uid),
  );
  const remainingFaceDown = state.stage.faceDownCardIds.filter(
    (uid) => !uidSet.has(uid),
  );

  const updatedStage: StageState = {
    ...state.stage,
    score: newScore,
    handsRemaining: newHandsRemaining,
    handsPlayed: newHandsPlayed,
    hand: remainingHand,
    discardPile: [...state.stage.discardPile, ...playedCards],
    faceDownCardIds: remainingFaceDown,
    playedCategoriesInStage,
    trucoActive: false,
    lastEvaluation: evaluation,
  };

  if (newScore >= state.stage.definition.targetScore) {
    const baseReward = state.stage.definition.baseReward;
    const unusedHandsBonus = newHandsRemaining;
    const interest = Math.min(
      MAX_INTEREST_CHIPS,
      Math.floor(chipsAfterHand / INTEREST_STEP_CHIPS),
    );
    const pulperiaCount = evaluation.updatedJokers.filter(
      (joker) => joker.id === 'pulperia',
    ).length;
    const pulperiaBonus =
      newHandsPlayed <= PULPERIA_MAX_HANDS
        ? pulperiaCount * PULPERIA_BONUS_CHIPS
        : 0;
    const total = baseReward + unusedHandsBonus + interest + pulperiaBonus;

    const reward: StageRewardBreakdown = {
      baseReward,
      unusedHandsBonus,
      interest,
      pulperiaBonus,
      total,
    };

    const finalChips = chipsAfterHand + total;
    const isFinalStage = state.stage.stageIndex >= STAGES.length - 1;

    if (isFinalStage) {
      return {
        ...state,
        phase: 'RUN_WON',
        chips: finalChips,
        jokers: evaluation.updatedJokers,
        stage: updatedStage,
        shop: null,
        lastStageReward: reward,
      };
    }

    const generated = generateShopOffers(
      evaluation.updatedJokers,
      state.rngState,
      0,
    );

    return {
      ...state,
      rngState: generated.rngState,
      phase: 'SHOP',
      chips: finalChips,
      jokers: evaluation.updatedJokers,
      stage: updatedStage,
      shop: generated.shop,
      lastStageReward: reward,
    };
  }

  if (newHandsRemaining === 0) {
    return {
      ...state,
      phase: 'RUN_LOST',
      chips: chipsAfterHand,
      jokers: evaluation.updatedJokers,
      stage: updatedStage,
      shop: null,
    };
  }

  return {
    ...state,
    phase: 'AWAITING_DRAW',
    chips: chipsAfterHand,
    jokers: evaluation.updatedJokers,
    stage: updatedStage,
  };
}

function requireShop(state: RunState): ShopState {
  if (state.phase !== 'SHOP' || state.shop === null) {
    throw new RoguelikeActionError(
      'INVALID_PHASE',
      `Shop is not open during phase ${state.phase}.`,
    );
  }
  return state.shop;
}

export function buyJoker(state: RunState, offerIndex: number): RunState {
  const shop = requireShop(state);
  const offer = shop.jokers[offerIndex];
  if (!offer) {
    throw new RoguelikeActionError(
      'INVALID_SHOP_OFFER',
      `No joker offer at index ${offerIndex}.`,
    );
  }
  if (offer.purchased) {
    throw new RoguelikeActionError(
      'OFFER_ALREADY_PURCHASED',
      'This joker offer has already been purchased.',
    );
  }
  if (state.jokers.length >= MAX_JOKER_SLOTS) {
    throw new RoguelikeActionError(
      'JOKER_SLOTS_FULL',
      `Cannot equip more than ${MAX_JOKER_SLOTS} jokers.`,
    );
  }
  if (state.chips < offer.cost) {
    throw new RoguelikeActionError(
      'INSUFFICIENT_CHIPS',
      `Need ${offer.cost} chips to buy ${offer.jokerId}.`,
    );
  }

  const newJoker: JokerInstance = {
    uid: `j${state.nextJokerUid}`,
    id: offer.jokerId,
    accumulatedMulti: 0,
  };

  const updatedOffers = shop.jokers.map((entry, idx) =>
    idx === offerIndex ? { ...entry, purchased: true } : entry,
  );

  return {
    ...state,
    chips: state.chips - offer.cost,
    nextJokerUid: state.nextJokerUid + 1,
    jokers: [...state.jokers, newJoker],
    shop: {
      ...shop,
      jokers: updatedOffers,
    },
  };
}

export function buyHandUpgrade(state: RunState): RunState {
  const shop = requireShop(state);
  const offer = shop.handUpgrade;
  if (!offer) {
    throw new RoguelikeActionError(
      'INVALID_SHOP_OFFER',
      'No hand upgrade offer available.',
    );
  }
  if (offer.purchased) {
    throw new RoguelikeActionError(
      'OFFER_ALREADY_PURCHASED',
      'Hand upgrade offer has already been purchased.',
    );
  }
  if (state.chips < offer.cost) {
    throw new RoguelikeActionError(
      'INSUFFICIENT_CHIPS',
      `Need ${offer.cost} chips to upgrade ${offer.category}.`,
    );
  }

  return {
    ...state,
    chips: state.chips - offer.cost,
    handLevels: {
      ...state.handLevels,
      [offer.category]: state.handLevels[offer.category] + 1,
    },
    shop: {
      ...shop,
      handUpgrade: {
        ...offer,
        purchased: true,
      },
    },
  };
}

function applyDeckTrickToDeck(
  deck: readonly RoguelikeCard[],
  nextCardUid: number,
  params: DeckTrickParams,
): { readonly deck: readonly RoguelikeCard[]; readonly nextCardUid: number } {
  const deckByUid = new Map(deck.map((card) => [card.uid, card]));

  switch (params.trickId) {
    case 'burn_two': {
      if (
        params.targetCardUids.length < 1 ||
        params.targetCardUids.length > 2
      ) {
        throw new RoguelikeActionError(
          'INVALID_TRICK_TARGETS',
          'burn_two requires 1 or 2 target card uids.',
        );
      }
      assertUniqueStrings(params.targetCardUids, 'DUPLICATE_CARD_UID', 'card');
      for (const uid of params.targetCardUids) {
        if (!deckByUid.has(uid)) {
          throw new RoguelikeActionError(
            'CARD_NOT_IN_DECK',
            `Card ${uid} is not in the deck.`,
          );
        }
      }
      if (deck.length - params.targetCardUids.length < MIN_DECK_SIZE) {
        throw new RoguelikeActionError(
          'DECK_MIN_SIZE_VIOLATION',
          `Cannot burn cards below the minimum deck size of ${MIN_DECK_SIZE}.`,
        );
      }
      const burnSet = new Set(params.targetCardUids);
      return {
        deck: deck.filter((card) => !burnSet.has(card.uid)),
        nextCardUid,
      };
    }

    case 'change_suit_two': {
      if (
        params.targetCardUids.length < 1 ||
        params.targetCardUids.length > 2
      ) {
        throw new RoguelikeActionError(
          'INVALID_TRICK_TARGETS',
          'change_suit_two requires 1 or 2 target card uids.',
        );
      }
      if (!SUITS.includes(params.targetSuit)) {
        throw new RoguelikeActionError(
          'INVALID_SUIT',
          `Invalid suit: ${params.targetSuit}.`,
        );
      }
      assertUniqueStrings(params.targetCardUids, 'DUPLICATE_CARD_UID', 'card');
      for (const uid of params.targetCardUids) {
        if (!deckByUid.has(uid)) {
          throw new RoguelikeActionError(
            'CARD_NOT_IN_DECK',
            `Card ${uid} is not in the deck.`,
          );
        }
      }
      const targetSet = new Set(params.targetCardUids);
      return {
        deck: deck.map((card) =>
          targetSet.has(card.uid)
            ? cloneCardWithOptionalSeal(
                card.uid,
                params.targetSuit,
                card.rank,
                card.seal,
              )
            : card,
        ),
        nextCardUid,
      };
    }

    case 'apply_seal': {
      const target = deckByUid.get(params.targetCardUid);
      if (!target) {
        throw new RoguelikeActionError(
          'CARD_NOT_IN_DECK',
          `Card ${params.targetCardUid} is not in the deck.`,
        );
      }
      return {
        deck: deck.map((card) =>
          card.uid === params.targetCardUid
            ? {
                uid: card.uid,
                suit: card.suit,
                rank: card.rank,
                seal: params.seal,
              }
            : card,
        ),
        nextCardUid,
      };
    }

    case 'duplicate_one': {
      const target = deckByUid.get(params.targetCardUid);
      if (!target) {
        throw new RoguelikeActionError(
          'CARD_NOT_IN_DECK',
          `Card ${params.targetCardUid} is not in the deck.`,
        );
      }
      const copy = cloneCardWithOptionalSeal(
        `c${nextCardUid}`,
        target.suit,
        target.rank,
        target.seal,
      );
      return {
        deck: [...deck, copy],
        nextCardUid: nextCardUid + 1,
      };
    }
  }
}

export function buyDeckTrick(
  state: RunState,
  params: DeckTrickParams,
): RunState {
  const shop = requireShop(state);
  const offer = shop.deckTrick;
  if (!offer) {
    throw new RoguelikeActionError(
      'INVALID_SHOP_OFFER',
      'No deck trick offer available.',
    );
  }
  if (offer.purchased) {
    throw new RoguelikeActionError(
      'OFFER_ALREADY_PURCHASED',
      'Deck trick offer has already been purchased.',
    );
  }
  if (offer.trickId !== params.trickId) {
    throw new RoguelikeActionError(
      'TRICK_MISMATCH',
      `Offered deck trick is ${offer.trickId}, received ${params.trickId}.`,
    );
  }
  const trickCost = DECK_TRICK_BY_ID[offer.trickId].cost;
  if (state.chips < trickCost) {
    throw new RoguelikeActionError(
      'INSUFFICIENT_CHIPS',
      `Need ${trickCost} chips to buy ${offer.trickId}.`,
    );
  }

  const updated = applyDeckTrickToDeck(state.deck, state.nextCardUid, params);

  return {
    ...state,
    chips: state.chips - trickCost,
    deck: updated.deck,
    nextCardUid: updated.nextCardUid,
    shop: {
      ...shop,
      deckTrick: {
        ...offer,
        purchased: true,
      },
    },
  };
}

export function rerollShop(state: RunState): RunState {
  const shop = requireShop(state);
  if (state.chips < shop.rerollCost) {
    throw new RoguelikeActionError(
      'INSUFFICIENT_CHIPS',
      `Need ${shop.rerollCost} chips to reroll shop.`,
    );
  }
  const generated = generateShopOffers(
    state.jokers,
    state.rngState,
    shop.rerollCount + 1,
  );
  return {
    ...state,
    rngState: generated.rngState,
    chips: state.chips - shop.rerollCost,
    shop: generated.shop,
  };
}

export function leaveShop(state: RunState): RunState {
  requireShop(state);
  const nextStageIndex = state.stage.stageIndex + 1;
  const initialized = initializeStage(
    nextStageIndex,
    state.deck,
    state.rngState,
  );

  return {
    ...state,
    rngState: initialized.rngState,
    phase: 'AWAITING_DRAW',
    stage: initialized.stage,
    shop: null,
  };
}

export function reorderJokers(
  state: RunState,
  orderedJokerUids: readonly string[],
): RunState {
  if (
    state.phase !== 'AWAITING_DRAW' &&
    state.phase !== 'PLAYING' &&
    state.phase !== 'SHOP'
  ) {
    throw new RoguelikeActionError(
      'INVALID_PHASE',
      `Cannot reorder jokers during phase ${state.phase}.`,
    );
  }
  if (orderedJokerUids.length !== state.jokers.length) {
    throw new RoguelikeActionError(
      'INVALID_JOKER_ORDER',
      'Ordered joker list must contain every equipped joker exactly once.',
    );
  }
  assertUniqueStrings(orderedJokerUids, 'DUPLICATE_JOKER_UID', 'joker');

  const jokerByUid = new Map(state.jokers.map((joker) => [joker.uid, joker]));
  const reordered: JokerInstance[] = [];
  for (const uid of orderedJokerUids) {
    const joker = jokerByUid.get(uid);
    if (!joker) {
      throw new RoguelikeActionError(
        'JOKER_NOT_EQUIPPED',
        `Joker ${uid} is not equipped.`,
      );
    }
    reordered.push(joker);
  }

  return {
    ...state,
    jokers: reordered,
  };
}

export function sellJoker(state: RunState, jokerUid: string): RunState {
  if (
    state.phase !== 'AWAITING_DRAW' &&
    state.phase !== 'PLAYING' &&
    state.phase !== 'SHOP'
  ) {
    throw new RoguelikeActionError(
      'INVALID_PHASE',
      `Cannot sell joker during phase ${state.phase}.`,
    );
  }
  const target = state.jokers.find((joker) => joker.uid === jokerUid);
  if (!target) {
    throw new RoguelikeActionError(
      'JOKER_NOT_EQUIPPED',
      `Joker ${jokerUid} is not equipped.`,
    );
  }
  const sellValue = getJokerSellValue(target.id);

  return {
    ...state,
    chips: state.chips + sellValue,
    jokers: state.jokers.filter((joker) => joker.uid !== jokerUid),
  };
}

/**
 * Pure dispatcher for all roguelike RunAction transitions.
 */
export function applyRunAction(state: RunState, action: RunAction): RunState {
  switch (action.type) {
    case 'CALL_TRUCO':
      return callTruco(state);
    case 'DRAW_HAND':
      return drawHand(state);
    case 'PLAY_HAND':
      return playHand(state, action.cardUids);
    case 'DISCARD_CARDS':
      return discardCards(state, action.cardUids);
    case 'BUY_JOKER':
      return buyJoker(state, action.offerIndex);
    case 'BUY_HAND_UPGRADE':
      return buyHandUpgrade(state);
    case 'BUY_DECK_TRICK':
      return buyDeckTrick(state, action.params);
    case 'REROLL_SHOP':
      return rerollShop(state);
    case 'LEAVE_SHOP':
      return leaveShop(state);
    case 'REORDER_JOKERS':
      return reorderJokers(state, action.orderedJokerUids);
    case 'SELL_JOKER':
      return sellJoker(state, action.jokerUid);
  }
}

export function serializeRunState(state: RunState): string {
  return JSON.stringify(state);
}

const VALID_PHASES = new Set<string>([
  'AWAITING_DRAW',
  'PLAYING',
  'SHOP',
  'RUN_WON',
  'RUN_LOST',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function deserializeRunState(json: string): RunState {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid JSON';
    throw new RoguelikeActionError(
      'INVALID_SERIALIZED_STATE',
      `Failed to parse RunState JSON: ${message}`,
    );
  }

  if (!isPlainObject(parsed)) {
    throw new RoguelikeActionError(
      'INVALID_SERIALIZED_STATE',
      'Serialized RunState must be a JSON object.',
    );
  }
  if (parsed.schemaVersion !== 1) {
    throw new RoguelikeActionError(
      'INVALID_SERIALIZED_STATE',
      'Unsupported RunState schemaVersion.',
    );
  }
  if (
    typeof parsed.seed !== 'number' ||
    typeof parsed.rngState !== 'number' ||
    typeof parsed.chips !== 'number' ||
    typeof parsed.nextCardUid !== 'number' ||
    typeof parsed.nextJokerUid !== 'number'
  ) {
    throw new RoguelikeActionError(
      'INVALID_SERIALIZED_STATE',
      'RunState numeric fields are missing or invalid.',
    );
  }
  if (typeof parsed.phase !== 'string' || !VALID_PHASES.has(parsed.phase)) {
    throw new RoguelikeActionError(
      'INVALID_SERIALIZED_STATE',
      'RunState phase is invalid.',
    );
  }
  if (
    !Array.isArray(parsed.deck) ||
    !Array.isArray(parsed.jokers) ||
    !isPlainObject(parsed.handLevels) ||
    !isPlainObject(parsed.stage)
  ) {
    throw new RoguelikeActionError(
      'INVALID_SERIALIZED_STATE',
      'RunState collection or stage fields are invalid.',
    );
  }

  for (const joker of parsed.jokers) {
    if (
      !isPlainObject(joker) ||
      typeof joker.id !== 'string' ||
      !(joker.id in JOKER_BY_ID)
    ) {
      throw new RoguelikeActionError(
        'INVALID_SERIALIZED_STATE',
        'RunState contains an unknown joker id.',
      );
    }
  }

  return parsed as unknown as RunState;
}
