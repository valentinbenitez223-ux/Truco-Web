import {
  Action,
  applyAction,
  createScriptedMatch,
  dealScriptedNextHand,
  DomainEvent,
  MatchState,
} from '../engine/index.js';
import { TutorialCoachPrompt } from '../ui/types.js';
import {
  getTutorialBotAction,
  getTutorialHumanGuidance,
  TUTORIAL_HAND_SETUPS,
  TUTORIAL_RULES_CONFIG,
  TUTORIAL_TOTAL_HANDS,
} from './tutorial-scenarios.js';

export interface TutorialStepResult {
  readonly accepted: boolean;
  readonly completed: boolean;
  readonly events: readonly DomainEvent[];
}

function actionsMatch(a: Action, b: Action): boolean {
  if (a.type !== b.type) return false;
  if (a.type === 'START_NEXT_HAND' && b.type === 'START_NEXT_HAND') return true;
  if (a.type === 'PLAY_CARD' && b.type === 'PLAY_CARD') {
    return a.seatId === b.seatId && a.cardId === b.cardId;
  }
  if ('seatId' in a && 'seatId' in b) {
    return a.seatId === b.seatId;
  }
  return false;
}

/**
 * Pure controller driving the 4-hand guided tutorial against the real engine.
 * Completely isolated from IndexedDB persistence, stats, Elo, and the AI Worker.
 */
export class TutorialController {
  private state: MatchState;
  private handIndex: 0 | 1 | 2 | 3 = 0;
  private completed = false;
  private nudgeText: string | null = null;

  public constructor() {
    const first = TUTORIAL_HAND_SETUPS[0];
    this.state = createScriptedMatch(first.hands, TUTORIAL_RULES_CONFIG, first.manoSeatId).state;
  }

  public start(): { readonly state: MatchState; readonly events: readonly DomainEvent[] } {
    this.handIndex = 0;
    this.completed = false;
    this.nudgeText = null;
    const first = TUTORIAL_HAND_SETUPS[0];
    const init = createScriptedMatch(first.hands, TUTORIAL_RULES_CONFIG, first.manoSeatId);
    this.state = init.state;
    return init;
  }

  public getState(): MatchState {
    return this.state;
  }

  public getHandIndex(): 0 | 1 | 2 | 3 {
    return this.handIndex;
  }

  public isCompleted(): boolean {
    return this.completed;
  }

  public getCoachPrompt(): TutorialCoachPrompt {
    const guidance = getTutorialHumanGuidance(this.handIndex, this.state);
    return {
      handNumber: this.handIndex + 1,
      totalHands: TUTORIAL_TOTAL_HANDS,
      topic: guidance.topic,
      message: guidance.message,
      nudge: this.nudgeText,
      highlightCardId: guidance.highlightCardId,
      highlightActionType: guidance.highlightActionType,
      isHandOverStep: this.state.phase === 'HAND_OVER',
      isFinalHand: this.handIndex === 3,
      allowedHumanActions: guidance.allowedHumanActions,
    };
  }

  public tryHumanAction(action: Action): TutorialStepResult {
    if (this.completed) {
      return { accepted: false, completed: true, events: [] };
    }

    if (this.state.phase === 'HAND_OVER' && action.type === 'START_NEXT_HAND') {
      if (this.handIndex === 3) {
        this.completed = true;
        this.nudgeText = null;
        return { accepted: true, completed: true, events: [] };
      }
      const nextIdx = (this.handIndex + 1) as 0 | 1 | 2 | 3;
      const nextSetup = TUTORIAL_HAND_SETUPS[nextIdx];
      const dealt = dealScriptedNextHand(this.state, nextSetup.hands, nextSetup.manoSeatId);
      this.handIndex = nextIdx;
      this.state = dealt.state;
      this.nudgeText = null;
      return { accepted: true, completed: false, events: dealt.events };
    }

    const guidance = getTutorialHumanGuidance(this.handIndex, this.state);
    const isAllowed = guidance.allowedHumanActions.some((candidate) =>
      actionsMatch(candidate, action),
    );
    if (!isAllowed) {
      this.nudgeText = guidance.nudgeMessage;
      return { accepted: false, completed: false, events: [] };
    }

    const res = applyAction(this.state, action);
    this.state = res.state;
    this.nudgeText = null;
    return { accepted: true, completed: false, events: res.events };
  }

  public stepScriptedBot(): { readonly state: MatchState; readonly events: readonly DomainEvent[] } | null {
    if (this.completed) {
      return null;
    }
    const botAction = getTutorialBotAction(this.handIndex, this.state);
    if (!botAction) {
      return null;
    }
    const res = applyAction(this.state, botAction);
    this.state = res.state;
    return res;
  }
}
