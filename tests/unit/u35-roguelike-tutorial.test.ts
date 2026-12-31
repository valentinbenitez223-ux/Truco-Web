import { describe, expect, it } from 'vitest';
import {
  createRun,
  deserializeRunState,
  discardCards,
  drawHand,
  playHand,
  serializeRunState,
} from '../../src/roguelike/index.js';
import {
  ROGUELIKE_TUTORIAL_DONE_KEY,
  TUTORIAL_STEPS,
  advanceTutorialState,
  createTutorialPracticeRun,
  createTutorialState,
  readTutorialDone,
  shouldAutoStartTutorial,
  writeTutorialDone,
} from '../../src/ui/roguelike-tutorial.js';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    dump: () => new Map(map),
  };
}

function createThrowingStorage() {
  return {
    getItem: () => {
      throw new Error('SecurityError');
    },
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };
}

describe('Trucolatro interactive tutorial state machine', () => {
  it('advances cleanly from step 1 through step 5 and completes', () => {
    let state = createTutorialState();
    expect(state).toMatchObject({ active: true, step: 1, completed: false, skipped: false });

    // Ignore out-of-order events
    expect(advanceTutorialState(state, { type: 'NEXT_CLICKED' }).step).toBe(1);

    // Step 1 -> Step 2 on initial draw
    state = advanceTutorialState(state, { type: 'DREW_INITIAL_HAND' });
    expect(state.step).toBe(2);

    // Step 2 stays until 3 cards are selected
    expect(
      advanceTutorialState(state, { type: 'SELECTED_COUNT_CHANGED', count: 2 }).step,
    ).toBe(2);
    state = advanceTutorialState(state, { type: 'SELECTED_COUNT_CHANGED', count: 3 });
    expect(state.step).toBe(3);

    // Step 3 hides card during cascade, shows wrap-up after, advances on NEXT_CLICKED
    state = advanceTutorialState(state, { type: 'HAND_CASCADE_STARTED' });
    expect(state.step3AwaitingCascade).toBe(true);
    expect(state.step3Completed).toBe(false);
    state = advanceTutorialState(state, { type: 'HAND_CASCADE_FINISHED' });
    expect(state.step3AwaitingCascade).toBe(false);
    expect(state.step3Completed).toBe(true);
    state = advanceTutorialState(state, { type: 'NEXT_CLICKED' });
    expect(state.step).toBe(4);

    // Step 4 -> Step 5 on either discard or NEXT_CLICKED
    const viaNext = advanceTutorialState(state, { type: 'NEXT_CLICKED' });
    expect(viaNext.step).toBe(5);
    state = advanceTutorialState(state, { type: 'DISCARD_COMPLETED' });
    expect(state.step).toBe(5);

    // Step 5 -> completed on FINISH_CLICKED
    state = advanceTutorialState(state, { type: 'FINISH_CLICKED' });
    expect(state).toMatchObject({ active: false, completed: true, skipped: false });
    expect(Object.keys(TUTORIAL_STEPS)).toHaveLength(5);
  });

  it('allows skipping from any step 1..5', () => {
    const statesAtSteps = [
      createTutorialState(),
      advanceTutorialState(createTutorialState(), { type: 'DREW_INITIAL_HAND' }),
      advanceTutorialState(
        advanceTutorialState(createTutorialState(), { type: 'DREW_INITIAL_HAND' }),
        { type: 'SELECTED_COUNT_CHANGED', count: 3 },
      ),
      advanceTutorialState(
        advanceTutorialState(
          advanceTutorialState(
            advanceTutorialState(
              advanceTutorialState(
                advanceTutorialState(createTutorialState(), { type: 'DREW_INITIAL_HAND' }),
                { type: 'SELECTED_COUNT_CHANGED', count: 3 },
              ),
              { type: 'HAND_CASCADE_STARTED' },
            ),
            { type: 'HAND_CASCADE_FINISHED' },
          ),
          { type: 'NEXT_CLICKED' },
        ),
        { type: 'NEXT_CLICKED' },
      ),
    ];

    for (const st of statesAtSteps) {
      const skipped = advanceTutorialState(st, { type: 'SKIP_CLICKED' });
      expect(skipped.active).toBe(false);
      expect(skipped.skipped).toBe(true);
    }
  });

  it('controls auto-start and tolerates private mode / quota errors', () => {
    const storage = createMemoryStorage();
    const freshRun = createRun(10);

    expect(shouldAutoStartTutorial(null, storage)).toBe(true);
    expect(shouldAutoStartTutorial(freshRun, storage)).toBe(true);

    const advancedStage = {
      ...freshRun,
      stage: { ...freshRun.stage, stageIndex: 1 },
    };
    expect(shouldAutoStartTutorial(advancedStage, storage)).toBe(false);

    const playedHand = {
      ...freshRun,
      stage: { ...freshRun.stage, handsPlayed: 1 },
    };
    expect(shouldAutoStartTutorial(playedHand, storage)).toBe(false);

    const inShop = { ...freshRun, phase: 'SHOP' as const };
    expect(shouldAutoStartTutorial(inShop, storage)).toBe(false);

    writeTutorialDone(true, storage);
    expect(readTutorialDone(storage)).toBe(true);
    expect(shouldAutoStartTutorial(freshRun, storage)).toBe(false);

    // Safari Private Mode / QuotaExceededError safety
    const broken = createThrowingStorage();
    expect(() => writeTutorialDone(true, broken)).not.toThrow();
    expect(readTutorialDone(broken)).toBe(false);
    expect(shouldAutoStartTutorial(freshRun, broken)).toBe(true);
  });

  it('uses a deterministic 40-card practice run that triggers both example jokers without finishing Mesa 1', () => {
    const practice = createTutorialPracticeRun();
    expect(practice.deck).toHaveLength(40);
    expect(new Set(practice.deck.map((c) => c.uid)).size).toBe(40);
    expect(practice.jokers.map((j) => j.id)).toEqual([
      'mentiroso',
      'parda_la_primera',
    ]);

    const drawn = drawHand(practice);
    expect(drawn.stage.hand).toHaveLength(5);
    const afterPlay = playHand(drawn, [
      drawn.stage.hand[0]!.uid, // 6 copa
      drawn.stage.hand[1]!.uid, // 6 basto
      drawn.stage.hand[2]!.uid, // 5 copa
    ]);
    expect(afterPlay.stage.lastEvaluation?.category).toBe('PARDA');
    expect(afterPlay.stage.lastEvaluation?.finalScore).toBe(860);
    expect(afterPlay.phase).toBe('AWAITING_DRAW');

    // Refill for Step 4 and verify discard works
    const refilled = drawHand(afterPlay);
    expect(refilled.stage.hand).toHaveLength(5);
    const discarded = discardCards(refilled, [refilled.stage.hand[0]!.uid]);
    expect(discarded.stage.discardsRemaining).toBe(1);
    expect(discarded.stage.hand).toHaveLength(5);
  });

  it('preserves the real saved run in localStorage untouched when completing the tutorial', () => {
    const storage = createMemoryStorage();
    const realRunKey = 'truco_roguelike_run';
    const realRun = {
      ...createRun(777),
      chips: 14,
      stage: {
        ...createRun(777).stage,
        stageIndex: 2,
        score: 210,
        handsPlayed: 1,
      },
    };
    const serializedReal = serializeRunState(realRun);
    storage.setItem(realRunKey, serializedReal);

    // Practice session runs purely in memory; only the tutorial-done flag is persisted
    const practice = drawHand(createTutorialPracticeRun());
    expect(practice.chips).not.toBe(realRun.chips);
    writeTutorialDone(true, storage);

    expect(storage.getItem(ROGUELIKE_TUTORIAL_DONE_KEY)).toBe('1');
    expect(storage.getItem(realRunKey)).toBe(serializedReal);
    expect(deserializeRunState(storage.getItem(realRunKey)!)).toEqual(realRun);
  });
});
