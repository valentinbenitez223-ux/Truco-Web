import {
  createRun,
  createStandardDeck,
  type Rank,
  type RoguelikeCard,
  type RunState,
  type Suit,
} from '../roguelike/index.js';
import { escapeHtml } from './html-escape.js';

export const ROGUELIKE_TUTORIAL_DONE_KEY = 'truco_roguelike_tutorial_done';

export type TutorialStepNumber = 1 | 2 | 3 | 4 | 5;
export type TutorialDockPosition = 'top' | 'middle' | 'bottom';

export interface TutorialStepSpec {
  readonly step: TutorialStepNumber;
  readonly title: string;
  readonly body: string;
  readonly dock: TutorialDockPosition;
  readonly highlightSelectors: readonly string[];
  readonly showNextButton: boolean;
  readonly finishButtonLabel?: string;
}

export interface TutorialMachineState {
  readonly active: boolean;
  readonly step: TutorialStepNumber;
  readonly step3AwaitingCascade: boolean;
  readonly step3Completed: boolean;
  readonly completed: boolean;
  readonly skipped: boolean;
}

export type TutorialEvent =
  | { readonly type: 'DREW_INITIAL_HAND' }
  | { readonly type: 'SELECTED_COUNT_CHANGED'; readonly count: number }
  | { readonly type: 'HAND_CASCADE_STARTED' }
  | { readonly type: 'HAND_CASCADE_FINISHED' }
  | { readonly type: 'DISCARD_COMPLETED' }
  | { readonly type: 'NEXT_CLICKED' }
  | { readonly type: 'FINISH_CLICKED' }
  | { readonly type: 'SKIP_CLICKED' };

export const TUTORIAL_STEPS: Readonly<Record<TutorialStepNumber, TutorialStepSpec>> = {
  1: {
    step: 1,
    title: 'Ventana ciega',
    body: 'Antes de ver tus cartas podés arriesgar con Cantar Truco (×2 si llegás al 40% del objetivo, o 0 si fallás). Ahora robemos sin cantar.',
    dock: 'bottom',
    highlightSelectors: [
      '[data-testid="rl-truco-window"]',
      '[data-testid="rl-draw-hand-btn"]',
    ],
    showNextButton: false,
  },
  2: {
    step: 2,
    title: 'Elegí 3 cartas',
    body: 'Tenés 5 cartas y bajás 3 por turno. Tocá 3 cartas para ver qué jugada arman (Tantos × Multi).',
    dock: 'top',
    highlightSelectors: [
      '[data-testid="rl-hand-fan"]',
      '[data-testid="rl-hand-preview"]',
    ],
    showNextButton: false,
  },
  3: {
    step: 3,
    title: 'Bajar y ver la cascada',
    body: 'Cada carta suma su Fuerza del Truco y luego se activan tus Amuletos de izquierda a derecha.',
    dock: 'top',
    highlightSelectors: ['[data-testid="rl-play-hand-btn"]'],
    showNextButton: false,
  },
  4: {
    step: 4,
    title: 'Descartes (Al Mazo)',
    body: 'Si la mano viene floja, marcá 1 a 3 cartas y tiralas al mazo para buscar mejores combinaciones.',
    dock: 'middle',
    highlightSelectors: [
      '[data-testid="rl-discard-btn"]',
      '[data-testid="rl-discards-counter"]',
    ],
    showNextButton: true,
  },
  5: {
    step: 5,
    title: 'Amuletos y El Boliche',
    body: 'El orden importa: tocá un amuleto para mover los +Multi a la izquierda de los ×Multi. Al superar cada mesa entrás a El Boliche para comprar amuletos, mejorar cantos y editar tu mazo (incluso duplicar Anchos).',
    dock: 'bottom',
    highlightSelectors: ['[data-testid="rl-joker-bar"]'],
    showNextButton: false,
    finishButtonLabel: '¡A jugar!',
  },
};

function resolveDefaultStorage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') {
      return null;
    }
    return localStorage;
  } catch {
    return null;
  }
}

export function readTutorialDone(
  storage: Pick<Storage, 'getItem'> | null = resolveDefaultStorage(),
): boolean {
  if (!storage) {
    return false;
  }
  try {
    return storage.getItem(ROGUELIKE_TUTORIAL_DONE_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeTutorialDone(
  done = true,
  storage: Pick<Storage, 'setItem'> | null = resolveDefaultStorage(),
): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(ROGUELIKE_TUTORIAL_DONE_KEY, done ? '1' : '0');
  } catch {
    // Tolerate Safari Private Mode and QuotaExceededError cleanly.
  }
}

export function isAdvancedRun(run: RunState | null): boolean {
  if (!run) {
    return false;
  }
  return (
    run.stage.stageIndex > 0 ||
    run.stage.handsPlayed > 0 ||
    run.phase === 'SHOP'
  );
}

export function shouldAutoStartTutorial(
  savedRun: RunState | null,
  storage: Pick<Storage, 'getItem'> | null = resolveDefaultStorage(),
): boolean {
  return !readTutorialDone(storage) && !isAdvancedRun(savedRun);
}

export function createTutorialState(): TutorialMachineState {
  return {
    active: true,
    step: 1,
    step3AwaitingCascade: false,
    step3Completed: false,
    completed: false,
    skipped: false,
  };
}

export function advanceTutorialState(
  state: TutorialMachineState,
  event: TutorialEvent,
): TutorialMachineState {
  if (!state.active) {
    return state;
  }

  if (event.type === 'SKIP_CLICKED') {
    return {
      ...state,
      active: false,
      step3AwaitingCascade: false,
      skipped: true,
    };
  }

  switch (state.step) {
    case 1:
      if (event.type === 'DREW_INITIAL_HAND') {
        return { ...state, step: 2 };
      }
      return state;

    case 2:
      if (event.type === 'SELECTED_COUNT_CHANGED' && event.count === 3) {
        return { ...state, step: 3 };
      }
      return state;

    case 3:
      if (event.type === 'HAND_CASCADE_STARTED' && !state.step3Completed) {
        return { ...state, step3AwaitingCascade: true };
      }
      if (event.type === 'HAND_CASCADE_FINISHED' && state.step3AwaitingCascade) {
        return {
          ...state,
          step3AwaitingCascade: false,
          step3Completed: true,
        };
      }
      if (event.type === 'NEXT_CLICKED' && state.step3Completed) {
        return {
          ...state,
          step: 4,
          step3AwaitingCascade: false,
        };
      }
      return state;

    case 4:
      if (event.type === 'DISCARD_COMPLETED' || event.type === 'NEXT_CLICKED') {
        return { ...state, step: 5 };
      }
      return state;

    case 5:
      if (event.type === 'FINISH_CLICKED') {
        return {
          ...state,
          active: false,
          completed: true,
        };
      }
      return state;
  }
}

const PRACTICE_ORDER: readonly (readonly [Rank, Suit])[] = [
  // Top 5 cards dealt in Step 1 (guaranteed clean PARDA/ENVIDO under 1500 target)
  [6, 'copa'],
  [6, 'basto'],
  [5, 'copa'],
  [12, 'oro'],
  [4, 'espada'],
  // Next 6 cards for Step 4 refill & discard practice
  [1, 'espada'],
  [7, 'oro'],
  [3, 'basto'],
  [2, 'copa'],
  [10, 'oro'],
  [5, 'espada'],
];

/**
 * Deterministic in-memory practice state for the 5-step interactive tutorial.
 * Never persisted to localStorage. Equips mentiroso (+Multi) and parda_la_primera (×Multi).
 */
export function createTutorialPracticeRun(): RunState {
  const base = createRun(202601);
  const fullDeck = createStandardDeck();
  const byKey = new Map<string, RoguelikeCard>(
    fullDeck.map((card) => [`${card.rank}_${card.suit}`, card]),
  );

  const ordered: RoguelikeCard[] = [];
  const usedUids = new Set<string>();
  for (const [rank, suit] of PRACTICE_ORDER) {
    const card = byKey.get(`${rank}_${suit}`);
    if (card && !usedUids.has(card.uid)) {
      ordered.push(card);
      usedUids.add(card.uid);
    }
  }
  for (const card of fullDeck) {
    if (!usedUids.has(card.uid)) {
      ordered.push(card);
    }
  }

  return {
    ...base,
    chips: 8,
    deck: ordered,
    jokers: [
      { uid: 'tut_j1', id: 'mentiroso', accumulatedMulti: 0 },
      { uid: 'tut_j2', id: 'parda_la_primera', accumulatedMulti: 0 },
    ],
    stage: {
      ...base.stage,
      definition: {
        ...base.stage.definition,
        // High enough that any initial 3-card bajada (max 960 with both jokers) stays on Mesa 1 for Step 4.
        targetScore: 1500,
      },
      drawPile: ordered,
      hand: [],
      discardPile: [],
    },
  };
}

export interface RoguelikeTutorialOverlayOptions {
  readonly layerEl: HTMLElement;
}

export class RoguelikeTutorialOverlay {
  private readonly layerEl: HTMLElement;
  private state: TutorialMachineState = {
    active: false,
    step: 1,
    step3AwaitingCascade: false,
    step3Completed: false,
    completed: false,
    skipped: false,
  };
  private highlightedEls: HTMLElement[] = [];
  private lastRenderedKey: string | null = null;

  public constructor(options: RoguelikeTutorialOverlayOptions) {
    this.layerEl = options.layerEl;
  }

  public isActive(): boolean {
    return this.state.active;
  }

  public getState(): TutorialMachineState {
    return this.state;
  }

  public start(): TutorialMachineState {
    this.state = createTutorialState();
    this.lastRenderedKey = null;
    return this.state;
  }

  public dispatch(event: TutorialEvent): TutorialMachineState {
    this.state = advanceTutorialState(this.state, event);
    return this.state;
  }

  public close(): void {
    this.state = {
      ...this.state,
      active: false,
      step3AwaitingCascade: false,
    };
    this.clearHighlights();
    this.layerEl.innerHTML = '';
    this.layerEl.hidden = true;
    this.lastRenderedKey = null;
  }

  public dispose(): void {
    this.close();
  }

  private clearHighlights(): void {
    for (const el of this.highlightedEls) {
      el.classList.remove('rl-tut-highlight');
    }
    this.highlightedEls = [];
  }

  public syncDom(mountRoot: HTMLElement | null): void {
    this.clearHighlights();

    if (!this.state.active || this.state.step3AwaitingCascade) {
      this.layerEl.innerHTML = '';
      this.layerEl.hidden = true;
      this.lastRenderedKey = null;
      return;
    }

    const spec = TUTORIAL_STEPS[this.state.step];
    const isStep3Done = this.state.step === 3 && this.state.step3Completed;
    const dock: TutorialDockPosition = isStep3Done ? 'bottom' : spec.dock;
    const title = isStep3Done ? '¡Bajada sumada!' : spec.title;
    const body = isStep3Done
      ? 'Viste tus cartas y amuletos en acción. Probemos ahora los descartes.'
      : spec.body;
    const showNext = isStep3Done || spec.showNextButton;
    const renderKey = `${this.state.step}:${isStep3Done ? 1 : 0}`;
    const shouldAnimate = renderKey !== this.lastRenderedKey;
    this.lastRenderedKey = renderKey;

    if (mountRoot && !isStep3Done) {
      for (const selector of spec.highlightSelectors) {
        const el = mountRoot.querySelector<HTMLElement>(selector);
        if (el) {
          el.classList.add('rl-tut-highlight');
          this.highlightedEls.push(el);
        }
      }
    }

    const actionHtml = showNext
      ? `<button type="button" class="rl-btn rl-btn-primary rl-tut-cta" data-testid="rl-tut-next-btn" data-rl-action="tut-next">Siguiente →</button>`
      : spec.finishButtonLabel
        ? `<button type="button" class="rl-btn rl-btn-primary rl-tut-cta" data-testid="rl-tut-finish-btn" data-rl-action="tut-finish">${escapeHtml(spec.finishButtonLabel)}</button>`
        : '';

    this.layerEl.hidden = false;
    this.layerEl.innerHTML = `
      <aside
        class="rl-tut-card is-pos-${dock}${shouldAnimate ? ' is-entering' : ''}"
        data-testid="rl-tutorial-card"
        data-tut-step="${this.state.step}"
        aria-label="Tutorial paso ${this.state.step} de 5"
      >
        <div class="rl-tut-head">
          <div class="rl-tut-title-wrap">
            <span class="rl-tut-step-badge">Paso ${this.state.step}/5</span>
            <h2 class="rl-tut-title">${escapeHtml(title)}</h2>
          </div>
          <button
            type="button"
            class="rl-tut-skip"
            data-testid="rl-tut-skip-btn"
            data-rl-action="tut-skip"
          >Saltar</button>
        </div>
        <p class="rl-tut-body">${escapeHtml(body)}</p>
        ${actionHtml ? `<div class="rl-tut-actions">${actionHtml}</div>` : ''}
      </aside>
    `;
  }
}
