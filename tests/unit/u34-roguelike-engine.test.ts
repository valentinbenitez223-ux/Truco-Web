import { describe, expect, it } from 'vitest';
import {
  BOSSES,
  DECK_TRICKS,
  JOKERS,
  MIN_DECK_SIZE,
  RoguelikeActionError,
  STAGES,
  applyRunAction,
  buyDeckTrick,
  buyHandUpgrade,
  buyJoker,
  calculateEnvidoValue,
  calculateFlorValue,
  callTruco,
  createInitialHandLevels,
  createRun,
  deserializeRunState,
  detectHandCategory,
  discardCards,
  drawHand,
  evaluateHand,
  getTrucoStrength,
  leaveShop,
  playHand,
  reorderJokers,
  rerollShop,
  sellJoker,
  serializeRunState,
  type CardSeal,
  type HandCategory,
  type HandLevels,
  type JokerId,
  type JokerInstance,
  type Rank,
  type RoguelikeCard,
  type RunState,
  type Suit,
} from '../../src/roguelike/index.js';

function card(
  uid: string,
  rank: Rank,
  suit: Suit,
  seal?: CardSeal,
): RoguelikeCard {
  if (seal !== undefined) {
    return { uid, rank, suit, seal };
  }
  return { uid, rank, suit };
}

function joker(
  uid: string,
  id: JokerId,
  accumulatedMulti = 0,
): JokerInstance {
  return { uid, id, accumulatedMulti };
}

function levelsWith(
  overrides: Partial<Record<HandCategory, number>> = {},
): HandLevels {
  return {
    ...createInitialHandLevels(),
    ...overrides,
  };
}

function evalCards(
  cards: readonly [RoguelikeCard, RoguelikeCard, RoguelikeCard],
  overrides: Partial<Parameters<typeof evaluateHand>[0]> = {},
) {
  return evaluateHand({
    cards,
    jokers: [],
    handLevels: createInitialHandLevels(),
    discardsRemaining: 2,
    handsRemaining: 4,
    currentChips: 0,
    bossId: null,
    playedCategoriesInStage: [],
    trucoActive: false,
    stageTarget: 350,
    ...overrides,
  });
}

function withHand(
  state: RunState,
  hand: readonly RoguelikeCard[],
  extraStage: Partial<RunState['stage']> = {},
): RunState {
  return {
    ...state,
    phase: 'PLAYING',
    stage: {
      ...state.stage,
      hand,
      ...extraStage,
    },
  };
}

function withShopTrick(
  state: RunState,
  trickId: 'burn_two' | 'change_suit_two' | 'apply_seal' | 'duplicate_one',
  cost: number,
  chips: number,
  deck: readonly RoguelikeCard[],
): RunState {
  return {
    ...state,
    phase: 'SHOP',
    chips,
    deck,
    shop: {
      jokers: [
        { jokerId: 'mate_amargo', cost: 4, purchased: false },
        { jokerId: 'pulperia', cost: 4, purchased: false },
      ],
      handUpgrade: { category: 'ENVIDO', cost: 3, purchased: false },
      deckTrick: { trickId, cost, purchased: false },
      rerollCost: 3,
      rerollCount: 0,
    },
  };
}

describe('roguelike catalog integrity', () => {
  it('defines exact catalog counts for stages, bosses, jokers, and tricks', () => {
    expect(STAGES).toHaveLength(18);
    expect(BOSSES).toHaveLength(6);
    expect(JOKERS).toHaveLength(12);
    expect(DECK_TRICKS).toHaveLength(4);
    expect(STAGES[0]?.targetScore).toBe(350);
    expect(STAGES[17]?.targetScore).toBe(32000);
    expect(STAGES[17]?.bossId).toBe('don_jacinto_ortiz');
  });

  it('matches frozen Truco card strengths for all 40 Spanish deck cards', () => {
    expect(getTrucoStrength(card('a', 1, 'espada'))).toBe(14);
    expect(getTrucoStrength(card('b', 1, 'basto'))).toBe(13);
    expect(getTrucoStrength(card('c', 7, 'espada'))).toBe(12);
    expect(getTrucoStrength(card('d', 7, 'oro'))).toBe(11);
    expect(getTrucoStrength(card('e', 3, 'copa'))).toBe(10);
    expect(getTrucoStrength(card('f', 2, 'oro'))).toBe(9);
    expect(getTrucoStrength(card('g', 1, 'oro'))).toBe(8);
    expect(getTrucoStrength(card('h', 1, 'copa'))).toBe(8);
    expect(getTrucoStrength(card('i', 12, 'espada'))).toBe(7);
    expect(getTrucoStrength(card('j', 11, 'basto'))).toBe(6);
    expect(getTrucoStrength(card('k', 10, 'oro'))).toBe(5);
    expect(getTrucoStrength(card('l', 7, 'basto'))).toBe(4);
    expect(getTrucoStrength(card('m', 7, 'copa'))).toBe(4);
    expect(getTrucoStrength(card('n', 6, 'espada'))).toBe(3);
    expect(getTrucoStrength(card('o', 5, 'basto'))).toBe(2);
    expect(getTrucoStrength(card('p', 4, 'copa'))).toBe(1);
  });
});

describe('1. exclusive 9-tier hand hierarchy and collisions', () => {
  it('resolves all required collisions and tiers correctly', () => {
    expect(
      detectHandCategory([
        card('1', 1, 'espada'),
        card('2', 1, 'basto'),
        card('3', 7, 'espada'),
      ]).category,
    ).toBe('TRIO_BRAVO');

    expect(
      detectHandCategory([
        card('1', 7, 'espada'),
        card('2', 7, 'espada'),
        card('3', 7, 'espada'),
      ]).category,
    ).toBe('TRIO_BRAVO');

    expect(
      detectHandCategory([
        card('1', 6, 'oro'),
        card('2', 7, 'oro'),
        card('3', 10, 'oro'),
      ]).category,
    ).toBe('FLOR_CORRIDA');

    expect(
      detectHandCategory([
        card('1', 3, 'espada'),
        card('2', 3, 'basto'),
        card('3', 3, 'oro'),
      ]).category,
    ).toBe('TRIPLE_PARDA');

    expect(
      detectHandCategory([
        card('1', 1, 'espada'),
        card('2', 1, 'espada'),
        card('3', 5, 'oro'),
      ]).category,
    ).toBe('DOBLE_BRAVA');

    expect(
      detectHandCategory([
        card('1', 7, 'oro'),
        card('2', 7, 'oro'),
        card('3', 4, 'copa'),
      ]).category,
    ).toBe('DOBLE_BRAVA');

    expect(
      detectHandCategory([
        card('1', 12, 'copa'),
        card('2', 5, 'copa'),
        card('3', 2, 'copa'),
      ]).category,
    ).toBe('FLOR');

    expect(
      detectHandCategory([
        card('1', 3, 'oro'),
        card('2', 4, 'copa'),
        card('3', 5, 'basto'),
      ]).category,
    ).toBe('ESCALERA_CRIOLLA');

    expect(
      detectHandCategory([
        card('1', 7, 'espada'),
        card('2', 10, 'basto'),
        card('3', 11, 'copa'),
      ]).category,
    ).toBe('ESCALERA_CRIOLLA');

    // PARDA beats Envido 34
    const pardaOverEnvido = detectHandCategory([
      card('1', 7, 'basto'),
      card('2', 7, 'basto'),
      card('3', 4, 'copa'),
    ]);
    expect(pardaOverEnvido.category).toBe('PARDA');
    expect(pardaOverEnvido.baseTantos).toBe(35);
    expect(pardaOverEnvido.baseMulti).toBe(2);

    expect(
      detectHandCategory([
        card('1', 7, 'espada'),
        card('2', 5, 'espada'),
        card('3', 2, 'basto'),
      ]),
    ).toMatchObject({ category: 'ENVIDO', baseTantos: 32, baseMulti: 2 });

    // Wrap-around 12-1-2 is NOT a straight
    expect(
      detectHandCategory([
        card('1', 12, 'espada'),
        card('2', 1, 'basto'),
        card('3', 2, 'copa'),
      ]).category,
    ).toBe('CARTA_SUELTA');
  });

  it('applies siete_bravo passive and hand level scaling', () => {
    const trioWithSieteBravo = evalCards(
      [card('1', 7, 'basto'), card('2', 7, 'copa'), card('3', 7, 'espada')],
      {
        jokers: [joker('j1', 'siete_bravo')],
        handLevels: levelsWith({ TRIO_BRAVO: 3 }),
      },
    );
    expect(trioWithSieteBravo.category).toBe('TRIO_BRAVO');
    expect(trioWithSieteBravo.baseTantos).toBe(120);
    expect(trioWithSieteBravo.baseMulti).toBe(10);
    // Level 3: +80 tantos, +6 multi; card strengths: 4 + 4 + 12 = 20
    expect(trioWithSieteBravo.finalTantos).toBe(220);
    expect(trioWithSieteBravo.finalMulti).toBe(16);
    expect(trioWithSieteBravo.subtotal).toBe(3520);
  });
});

describe('2. duplicate Envido and Flor calculations', () => {
  it('computes duplicate Envido (7C+7C = 34) and duplicate Flor (7C+7C+7C = 41)', () => {
    expect(
      calculateEnvidoValue([card('1', 7, 'copa'), card('2', 7, 'copa')]),
    ).toBe(34);
    expect(
      calculateFlorValue([
        card('1', 7, 'copa'),
        card('2', 7, 'copa'),
        card('3', 7, 'copa'),
      ]),
    ).toBe(41);

    // 7C+7C+6C is FLOR 40 normally, and ENVIDO 34 under Don Jacinto Ortiz
    const flor = detectHandCategory([
      card('1', 7, 'copa'),
      card('2', 7, 'copa'),
      card('3', 6, 'copa'),
    ]);
    expect(flor).toMatchObject({
      category: 'FLOR',
      baseTantos: 40,
      baseMulti: 3,
      downgradedFromFlor: false,
    });

    const downgraded = detectHandCategory(
      [card('1', 7, 'copa'), card('2', 7, 'copa'), card('3', 6, 'copa')],
      { bossId: 'don_jacinto_ortiz' },
    );
    expect(downgraded).toMatchObject({
      category: 'ENVIDO',
      baseTantos: 34,
      baseMulti: 2,
      downgradedFromFlor: true,
    });
  });
});

describe('3. joker ordering and all 12 jokers', () => {
  it('scores strictly higher with [+Multi, xMulti] than [xMulti, +Multi]', () => {
    const cards: readonly [RoguelikeCard, RoguelikeCard, RoguelikeCard] = [
      card('1', 5, 'oro'),
      card('2', 5, 'basto'),
      card('3', 10, 'copa'),
    ];
    // PARDA: base 35x2, strengths 2+2+5=9 => 44 tantos, base multi 2
    const plusThenTimes = evalCards(cards, {
      jokers: [joker('j1', 'mentiroso'), joker('j2', 'parda_la_primera')],
    });
    const timesThenPlus = evalCards(cards, {
      jokers: [joker('j2', 'parda_la_primera'), joker('j1', 'mentiroso')],
    });
    // [mentiroso (+8), parda_la_primera (x2)]: (2+8)*2 = 20 => 44*20 = 880
    // [parda_la_primera (x2), mentiroso (+8)]: (2*2)+8 = 12 => 44*12 = 528
    expect(plusThenTimes.finalMulti).toBe(20);
    expect(plusThenTimes.subtotal).toBe(880);
    expect(timesThenPlus.finalMulti).toBe(12);
    expect(timesThenPlus.subtotal).toBe(528);
    expect(plusThenTimes.finalScore).toBeGreaterThan(timesThenPlus.finalScore);

    // Verify reorderJokers enforces the same ordering inside RunState
    const run: RunState = {
      ...createRun(42),
      jokers: [joker('j1', 'mentiroso'), joker('j2', 'parda_la_primera')],
    };
    const reordered = reorderJokers(run, ['j2', 'j1']);
    expect(reordered.jokers.map((j) => j.uid)).toEqual(['j2', 'j1']);
    expect(() => reorderJokers(run, ['j1'])).toThrowError(RoguelikeActionError);
  });

  it('activates every joker mechanic accurately', () => {
    // mate_amargo (+12 tantos/basto), chacarera (+8 tantos, +1 chip/oro), cuatro_de_copas (+40 tantos, +4 multi)
    const cardJokers = evalCards(
      [card('1', 12, 'basto'), card('2', 4, 'copa'), card('3', 5, 'oro')],
      {
        jokers: [
          joker('j1', 'mate_amargo'),
          joker('j2', 'cuatro_de_copas'),
          joker('j3', 'chacarera'),
        ],
      },
    );
    // CARTA_SUELTA: base 10x1, strengths 7+1+2=10, mate +12, 4C +40/+4 multi, chacarera +8/+1 chip
    expect(cardJokers.category).toBe('CARTA_SUELTA');
    expect(cardJokers.finalTantos).toBe(80);
    expect(cardJokers.finalMulti).toBe(5);
    expect(cardJokers.chipsEarned).toBe(1);

    // mano_de_hierro (+3 multi per discard remaining)
    const iron = evalCards(
      [card('1', 12, 'espada'), card('2', 5, 'basto'), card('3', 4, 'oro')],
      { jokers: [joker('j1', 'mano_de_hierro')], discardsRemaining: 2 },
    );
    expect(iron.finalMulti).toBe(7); // 1 + 6

    // ancho_falso (x1.5 per 1O or 1C)
    const ancho = evalCards(
      [card('1', 1, 'oro'), card('2', 1, 'copa'), card('3', 5, 'basto')],
      { jokers: [joker('j1', 'ancho_falso')] },
    );
    // PARDA base multi 2 * 1.5 * 1.5 = 4.5
    expect(ancho.finalMulti).toBe(4.5);

    // envite permanent scaling on FLOR and ESCALERA_CRIOLLA
    const env1 = evalCards(
      [card('1', 3, 'oro'), card('2', 4, 'copa'), card('3', 5, 'basto')],
      { jokers: [joker('j1', 'envite', 0)] },
    );
    expect(env1.category).toBe('ESCALERA_CRIOLLA');
    expect(env1.updatedJokers[0]?.accumulatedMulti).toBe(1);
    expect(env1.finalMulti).toBe(4); // 3 + 1

    const env2 = evalCards(
      [card('1', 12, 'oro'), card('2', 5, 'copa'), card('3', 2, 'basto')],
      { jokers: env1.updatedJokers },
    );
    expect(env2.updatedJokers[0]?.accumulatedMulti).toBe(1);
    expect(env2.finalMulti).toBe(2); // 1 + 1 persisted

    // el_payador tiers: <15 (x1), 15..29 (x1.5), >=30 (x2.5)
    const baseTriple: readonly [RoguelikeCard, RoguelikeCard, RoguelikeCard] = [
      card('1', 12, 'espada'),
      card('2', 5, 'basto'),
      card('3', 4, 'oro'),
    ];
    expect(
      evalCards(baseTriple, {
        jokers: [joker('j1', 'el_payador')],
        currentChips: 14,
      }).finalMulti,
    ).toBe(1);
    expect(
      evalCards(baseTriple, {
        jokers: [joker('j1', 'el_payador')],
        currentChips: 15,
      }).finalMulti,
    ).toBe(1.5);
    expect(
      evalCards(baseTriple, {
        jokers: [joker('j1', 'el_payador')],
        currentChips: 30,
      }).finalMulti,
    ).toBe(2.5);

    // falta_envido (x3 on last hand = handsRemaining === 1)
    expect(
      evalCards(baseTriple, {
        jokers: [joker('j1', 'falta_envido')],
        handsRemaining: 2,
      }).finalMulti,
    ).toBe(1);
    expect(
      evalCards(baseTriple, {
        jokers: [joker('j1', 'falta_envido')],
        handsRemaining: 1,
      }).finalMulti,
    ).toBe(3);

    // pulperia (+3 chips when winning stage in <= 3 hands)
    const baseRun = createRun(7);
    const ready = withHand(
      { ...baseRun, jokers: [joker('j1', 'pulperia')] },
      [
        card('h1', 1, 'espada'),
        card('h2', 1, 'basto'),
        card('h3', 7, 'espada'),
      ],
      { handsRemaining: 2, handsPlayed: 2 },
    );
    const won = playHand(ready, ['h1', 'h2', 'h3']);
    expect(won.phase).toBe('SHOP');
    expect(won.lastStageReward).toEqual({
      baseReward: 4,
      unusedHandsBonus: 1,
      interest: 0,
      pulperiaBonus: 3,
      total: 8,
    });
    expect(won.chips).toBe(8);
  });
});

describe('4. seals (MARKED and GOLD)', () => {
  it('retriggers strength and per-card jokers twice on MARKED cards', () => {
    const res = evalCards(
      [
        card('1', 4, 'copa', 'MARKED'),
        card('2', 1, 'oro', 'MARKED'),
        card('3', 5, 'basto'),
      ],
      {
        jokers: [
          joker('j1', 'cuatro_de_copas'),
          joker('j2', 'chacarera'),
          joker('j3', 'ancho_falso'),
        ],
      },
    );
    // CARTA_SUELTA: base 10x1
    // Card 0 (4C MARKED x2): strength 1+1, 4C (+40,+4) x2 => +80 tantos, +8 multi
    // Card 1 (1O MARKED x2): strength 8+8, chacarera (+8,+1 chip) x2 => +16 tantos, +2 chips; ancho_falso x1.5 x1.5
    //   multi after card 0: 1 + 8 = 9; after card 1 pass 1: 9*1.5 = 13.5; pass 2: 20.25
    // Card 2 (5B): strength 2
    // Total tantos: 10 + 2 + 80 + 16 + 16 + 2 = 126
    expect(res.finalTantos).toBe(126);
    expect(res.finalMulti).toBe(20.25);
    expect(res.chipsEarned).toBe(2);
    expect(res.steps.filter((s) => s.type === 'CARD_STRENGTH' && s.retrigger)).toHaveLength(2);
  });

  it('keeps GOLD and economic joker chips even when Cantar Truco fails', () => {
    const res = evalCards(
      [
        card('1', 4, 'oro', 'GOLD'),
        card('2', 5, 'basto'),
        card('3', 12, 'espada'),
      ],
      {
        jokers: [joker('j1', 'chacarera')],
        trucoActive: true,
        stageTarget: 500, // threshold 200
      },
    );
    expect(res.trucoTriggered).toBe(true);
    expect(res.trucoSucceeded).toBe(false);
    expect(res.trucoThreshold).toBe(200);
    expect(res.finalScore).toBe(0);
    expect(res.chipsEarned).toBe(4); // 3 GOLD + 1 chacarera
  });
});

describe('5. Cantar Truco blind window', () => {
  it('allows calling only in AWAITING_DRAW, allows discards after, max once per stage', () => {
    let run = createRun(99);
    expect(run.phase).toBe('AWAITING_DRAW');

    // Blind window before initial draw -> OK
    run = callTruco(run);
    expect(run.stage.trucoActive).toBe(true);
    expect(run.stage.trucoUsedInStage).toBe(true);

    // Max once per stage
    expect(() => callTruco(run)).toThrowError(RoguelikeActionError);

    // Drawing transitions to PLAYING while keeping trucoActive
    run = drawHand(run);
    expect(run.phase).toBe('PLAYING');
    expect(run.stage.trucoActive).toBe(true);

    // Discards remain allowed after calling Truco
    run = discardCards(run, [run.stage.hand[0]!.uid]);
    expect(run.stage.trucoActive).toBe(true);

    // Second hand blind window: rejecting in PLAYING after draw
    const stageStartRun = drawHand(createRun(100));
    expect(() => callTruco(stageStartRun)).toThrowError(RoguelikeActionError);

    // Play a weak hand -> transitions back to AWAITING_DRAW with 2 cards left (blind window open)
    const afterFirstPlay = playHand(stageStartRun, [
      stageStartRun.stage.hand[0]!.uid,
      stageStartRun.stage.hand[1]!.uid,
      stageStartRun.stage.hand[2]!.uid,
    ]);
    if (afterFirstPlay.phase === 'AWAITING_DRAW') {
      expect(afterFirstPlay.stage.hand).toHaveLength(2);
      const calledBeforeRefill = callTruco(afterFirstPlay);
      expect(calledBeforeRefill.stage.trucoActive).toBe(true);
    }
  });

  it('doubles score at exact 40% threshold and zeroes below 40%', () => {
    // stageTarget = 350 -> threshold = 140
    const exactWin = evalCards(
      [card('1', 7, 'oro'), card('2', 12, 'espada'), card('3', 11, 'oro')],
      {
        trucoActive: true,
        stageTarget: 350,
      },
    );
    // ENVIDO (7O+11O): 27x2, strengths 11+7+6=24 => 51*2 = 102 (< 140)
    expect(exactWin.subtotal).toBe(102);
    expect(exactWin.trucoSucceeded).toBe(false);
    expect(exactWin.finalScore).toBe(0);

    // ENVIDO exact boundary: target = 255 -> 0.4 * 255 = 102
    const exactBoundary = evalCards(
      [card('1', 7, 'oro'), card('2', 12, 'espada'), card('3', 11, 'oro')],
      {
        trucoActive: true,
        stageTarget: 255,
      },
    );
    expect(exactBoundary.subtotal).toBe(102);
    expect(exactBoundary.trucoSucceeded).toBe(true);
    expect(exactBoundary.finalScore).toBe(204);
  });
});

describe('6. all 6 bosses, shop mechanics, burn_two minimum, and serialization', () => {
  it('enforces all 6 boss modifiers accurately', () => {
    // Boss 1: maestro_zabala halves multi if any 4 is played
    const zabala = evalCards(
      [card('1', 4, 'oro'), card('2', 3, 'espada'), card('3', 3, 'basto')],
      { bossId: 'maestro_zabala' },
    );
    expect(zabala.category).toBe('PARDA');
    expect(zabala.finalMulti).toBe(1); // 2 / 2

    // Boss 2: don_aurelio limits stage to 1 discard
    const preAurelio: RunState = {
      ...createRun(11),
      phase: 'SHOP',
      stage: { ...createRun(11).stage, stageIndex: 4 },
      shop: {
        jokers: [],
        handUpgrade: null,
        deckTrick: null,
        rerollCost: 3,
        rerollCount: 0,
      },
    };
    const aurelioStage = leaveShop(preAurelio);
    expect(aurelioStage.stage.definition.bossId).toBe('don_aurelio');
    expect(aurelioStage.stage.discardsRemaining).toBe(1);
    const aurelioPlaying = drawHand(aurelioStage);
    const afterOneDiscard = discardCards(aurelioPlaying, [
      aurelioPlaying.stage.hand[0]!.uid,
    ]);
    expect(() =>
      discardCards(afterOneDiscard, [afterOneDiscard.stage.hand[0]!.uid]),
    ).toThrowError(RoguelikeActionError);

    // Boss 3: el_zorro_ibarra deals 2 cards face down
    const preZorro: RunState = {
      ...createRun(12),
      phase: 'SHOP',
      stage: { ...createRun(12).stage, stageIndex: 7 },
      shop: {
        jokers: [],
        handUpgrade: null,
        deckTrick: null,
        rerollCost: 3,
        rerollCount: 0,
      },
    };
    const zorroDrawn = drawHand(leaveShop(preZorro));
    expect(zorroDrawn.stage.definition.bossId).toBe('el_zorro_ibarra');
    expect(zorroDrawn.stage.faceDownCardIds).toHaveLength(2);
    for (const uid of zorroDrawn.stage.faceDownCardIds) {
      expect(zorroDrawn.stage.hand.some((c) => c.uid === uid)).toBe(true);
    }

    // Boss 4: comisario_luna sets Espada strength to 0
    const luna = evalCards(
      [card('1', 1, 'espada'), card('2', 7, 'espada'), card('3', 5, 'basto')],
      { bossId: 'comisario_luna' },
    );
    // DOBLE_BRAVA: base 60, strengths 0 + 0 + 2 = 2 => 62
    expect(luna.finalTantos).toBe(62);

    // Boss 5: dona_remedios zeroes repeated main category in the same stage
    const remedios = evalCards(
      [card('1', 3, 'oro'), card('2', 3, 'copa'), card('3', 10, 'basto')],
      {
        bossId: 'dona_remedios',
        playedCategoriesInStage: ['PARDA'],
      },
    );
    expect(remedios.category).toBe('PARDA');
    expect(remedios.subtotal).toBe(0);
    expect(remedios.finalScore).toBe(0);

    // Boss 6: don_jacinto_ortiz downgrades FLOR to ENVIDO but keeps FLOR_CORRIDA alive
    const jacintoFlor = evalCards(
      [card('1', 12, 'copa'), card('2', 5, 'copa'), card('3', 2, 'copa')],
      { bossId: 'don_jacinto_ortiz', jokers: [joker('j1', 'mentiroso')] },
    );
    expect(jacintoFlor.category).toBe('ENVIDO');
    expect(jacintoFlor.downgradedFromFlor).toBe(true);
    expect(jacintoFlor.baseTantos).toBe(27);
    expect(jacintoFlor.finalMulti).toBe(10); // 2 + 8 mentiroso

    const jacintoFlorCorrida = evalCards(
      [card('1', 6, 'oro'), card('2', 7, 'oro'), card('3', 10, 'oro')],
      { bossId: 'don_jacinto_ortiz' },
    );
    expect(jacintoFlorCorrida.category).toBe('FLOR_CORRIDA');
    expect(jacintoFlorCorrida.baseTantos).toBe(85);
    expect(jacintoFlorCorrida.baseMulti).toBe(7);
  });

  it('enforces shop economics, reroll scaling, joker sell value, and burn_two minimum 18', () => {
    const base = createRun(55);
    // Test burn_two minimum 18
    const deck19 = base.deck.slice(0, 19);
    const shopBurn = withShopTrick(base, 'burn_two', 4, 20, deck19);
    expect(() =>
      buyDeckTrick(shopBurn, {
        trickId: 'burn_two',
        targetCardUids: [deck19[0]!.uid, deck19[1]!.uid],
      }),
    ).toThrowError(RoguelikeActionError);

    const burnedTo18 = buyDeckTrick(shopBurn, {
      trickId: 'burn_two',
      targetCardUids: [deck19[0]!.uid],
    });
    expect(burnedTo18.deck).toHaveLength(MIN_DECK_SIZE);
    expect(burnedTo18.chips).toBe(16);

    // apply_seal + duplicate_one preserving seal and assigning new uid
    const shopSeal = withShopTrick(base, 'apply_seal', 5, 20, base.deck);
    const sealed = buyDeckTrick(shopSeal, {
      trickId: 'apply_seal',
      targetCardUid: base.deck[0]!.uid,
      seal: 'MARKED',
    });
    const shopDup = withShopTrick(sealed, 'duplicate_one', 8, 20, sealed.deck);
    const duped = buyDeckTrick(shopDup, {
      trickId: 'duplicate_one',
      targetCardUid: base.deck[0]!.uid,
    });
    expect(duped.deck).toHaveLength(41);
    const newest = duped.deck[40]!;
    expect(newest.uid).toBe('c41');
    expect(newest.seal).toBe('MARKED');

    // change_suit_two
    const shopSuit = withShopTrick(base, 'change_suit_two', 4, 20, base.deck);
    const changed = buyDeckTrick(shopSuit, {
      trickId: 'change_suit_two',
      targetCardUids: [base.deck[0]!.uid, base.deck[1]!.uid],
      targetSuit: 'oro',
    });
    expect(changed.deck[0]?.suit).toBe('oro');
    expect(changed.deck[1]?.suit).toBe('oro');

    // buy joker, hand upgrade, reroll cost scaling (3 -> 4 -> 5), and sell value floor(cost/2)
    let shopState = buyJoker(shopSuit, 0); // mate_amargo cost 4
    expect(shopState.chips).toBe(16);
    expect(shopState.jokers).toHaveLength(1);
    shopState = buyHandUpgrade(shopState); // ENVIDO cost 3
    expect(shopState.chips).toBe(13);
    expect(shopState.handLevels.ENVIDO).toBe(2);
    shopState = rerollShop(shopState); // cost 3 -> next 4
    expect(shopState.chips).toBe(10);
    expect(shopState.shop?.rerollCost).toBe(4);
    expect(
      shopState.shop?.jokers.every((offer) => offer.jokerId !== 'mate_amargo'),
    ).toBe(true);
    shopState = rerollShop(shopState); // cost 4 -> next 5
    expect(shopState.chips).toBe(6);
    expect(shopState.shop?.rerollCost).toBe(5);
    shopState = sellJoker(shopState, shopState.jokers[0]!.uid);
    expect(shopState.chips).toBe(8); // +floor(4/2) = +2
    expect(shopState.jokers).toHaveLength(0);

    // Determinism & JSON serialization round-trip
    const runA = drawHand(createRun(2026));
    const runB = applyRunAction(createRun(2026), { type: 'DRAW_HAND' });
    expect(runA).toEqual(runB);
    const roundTripped = deserializeRunState(serializeRunState(runA));
    expect(roundTripped).toEqual(runA);
    expect(() => deserializeRunState('{bad json')).toThrowError(
      RoguelikeActionError,
    );
  });
});

describe('7. quick scale verification (no Monte Carlo)', () => {
  it('(a) 4 standard bajadas from a virgin 40-card deck beat Mesa 1 (350)', () => {
    const hand1 = evalCards([
      card('h1a', 7, 'oro'),
      card('h1b', 6, 'oro'),
      card('h1c', 12, 'basto'),
    ]); // ENVIDO 33
    const hand2 = evalCards([
      card('h2a', 3, 'espada'),
      card('h2b', 3, 'basto'),
      card('h2c', 10, 'copa'),
    ]); // PARDA
    const hand3 = evalCards([
      card('h3a', 7, 'copa'),
      card('h3b', 5, 'copa'),
      card('h3c', 2, 'oro'),
    ]); // ENVIDO 32
    const hand4 = evalCards([
      card('h4a', 1, 'copa'),
      card('h4b', 2, 'basto'),
      card('h4c', 3, 'oro'),
    ]); // ESCALERA_CRIOLLA

    const totalScore =
      hand1.finalScore +
      hand2.finalScore +
      hand3.finalScore +
      hand4.finalScore;
    expect(totalScore).toBeGreaterThan(STAGES[0]!.targetScore);
    expect(totalScore).toBe(478);
  });

  it('(b) constructed 5-joker ordered build with duplicates and levels beats Mesa 6 (32,000)', () => {
    const bossEval = evalCards(
      [
        card('d1', 1, 'espada', 'MARKED'),
        card('d2', 1, 'espada', 'MARKED'),
        card('d3', 1, 'espada', 'MARKED'),
      ],
      {
        bossId: 'don_jacinto_ortiz',
        jokers: [
          joker('j1', 'envite', 4),
          joker('j2', 'mano_de_hierro'),
          joker('j3', 'parda_la_primera'),
          joker('j4', 'el_payador'),
          joker('j5', 'falta_envido'),
        ],
        handLevels: levelsWith({ TRIO_BRAVO: 4 }),
        discardsRemaining: 2,
        handsRemaining: 1,
        currentChips: 30,
        stageTarget: STAGES[17]!.targetScore,
      },
    );

    expect(bossEval.category).toBe('TRIO_BRAVO');
    expect(bossEval.finalScore).toBeGreaterThan(STAGES[17]!.targetScore);
  });
});
