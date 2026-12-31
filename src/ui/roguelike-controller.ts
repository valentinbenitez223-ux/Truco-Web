import './styles/roguelike.css';

import type { SoundEngine } from '../audio/sound-engine.js';
import {
  HAND_CATEGORY_BY_ID,
  JOKER_BY_ID,
  MIN_DECK_SIZE,
  RoguelikeActionError,
  SUITS,
  buyDeckTrick,
  buyHandUpgrade,
  buyJoker,
  callTruco,
  createRun,
  deserializeRunState,
  discardCards,
  drawHand,
  leaveShop,
  playHand,
  reorderJokers,
  rerollShop,
  sellJoker,
  serializeRunState,
  type CardSeal,
  type DeckTrickParams,
  type HandEvaluation,
  type RoguelikeCard,
  type RunState,
  type Suit,
} from '../roguelike/index.js';
import {
  formatMultiValue,
  renderDeckDialogInner,
  renderIdleCenterHtml,
  renderNewRunDialogInner,
  renderRoguelikeMain,
  renderSelectionPreviewHtml,
  renderTrickDialogInner,
  type DisplayedScreen,
  type RoguelikeMeta,
  type ScoringTableSnapshot,
  type StageClearOverlayState,
  type TrickModalDraft,
  type VisualPhase,
} from './roguelike-view.js';
import {
  RoguelikeTutorialOverlay,
  createTutorialPracticeRun,
  shouldAutoStartTutorial,
  writeTutorialDone,
} from './roguelike-tutorial.js';
import {
  RoguelikeAudioEngine,
  type RoguelikeMusicMode,
} from './roguelike-audio.js';

export { type VisualPhase };

export const ROGUELIKE_MODE_TITLE = 'Trucolatro';

const RUN_STORAGE_KEY = 'truco_roguelike_run';
const META_STORAGE_KEY = 'truco_roguelike_meta';

const DEFAULT_META: RoguelikeMeta = {
  bestScore: 0,
  highestMesa: 1,
  runsWon: 0,
  runsPlayed: 0,
  activeRunBestHand: 0,
};

type PopupTone = 'tantos' | 'multi' | 'xmulti' | 'chips' | 'marked' | 'boss';

export interface RoguelikeControllerOptions {
  readonly container: HTMLElement;
  readonly sound: SoundEngine;
  readonly onExitToMenu: () => void;
}

function readLocalStorageItem(key: string): string | null {
  try {
    if (typeof localStorage === 'undefined') {
      return null;
    }
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLocalStorageItem(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
    }
  } catch {
    // Tolerate Safari Private Mode and QuotaExceededError cleanly.
  }
}

function removeLocalStorageItem(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage removal errors cleanly.
  }
}

function readMeta(): RoguelikeMeta {
  const raw = readLocalStorageItem(META_STORAGE_KEY);
  if (!raw) {
    return DEFAULT_META;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return DEFAULT_META;
    }
    const obj = parsed as Record<string, unknown>;
    return {
      bestScore:
        typeof obj.bestScore === 'number' && Number.isFinite(obj.bestScore)
          ? Math.max(0, Math.floor(obj.bestScore))
          : 0,
      highestMesa:
        typeof obj.highestMesa === 'number' && Number.isFinite(obj.highestMesa)
          ? Math.max(1, Math.min(6, Math.floor(obj.highestMesa)))
          : 1,
      runsWon:
        typeof obj.runsWon === 'number' && Number.isFinite(obj.runsWon)
          ? Math.max(0, Math.floor(obj.runsWon))
          : 0,
      runsPlayed:
        typeof obj.runsPlayed === 'number' && Number.isFinite(obj.runsPlayed)
          ? Math.max(0, Math.floor(obj.runsPlayed))
          : 0,
      activeRunBestHand:
        typeof obj.activeRunBestHand === 'number' &&
        Number.isFinite(obj.activeRunBestHand)
          ? Math.max(0, Math.floor(obj.activeRunBestHand))
          : 0,
    };
  } catch {
    return DEFAULT_META;
  }
}

function writeMeta(meta: RoguelikeMeta): void {
  writeLocalStorageItem(META_STORAGE_KEY, JSON.stringify(meta));
}

function readSavedRun(): RunState | null {
  const raw = readLocalStorageItem(RUN_STORAGE_KEY);
  if (!raw) {
    return null;
  }
  try {
    const parsed = deserializeRunState(raw);
    if (parsed.phase === 'RUN_WON' || parsed.phase === 'RUN_LOST') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function generateFreshSeed(): number {
  const now = Date.now() >>> 0;
  let rand = 0x9e3779b9;
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      rand = buf[0] ?? rand;
    }
  } catch {
    // Fallback to timestamp mix if crypto is unavailable.
  }
  return ((now ^ rand) >>> 0) || 1;
}

function isSuit(value: string): value is Suit {
  return (SUITS as readonly string[]).includes(value);
}

function prefersReducedMotion(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  } catch {
    return false;
  }
}

function screenForRunPhase(phase: RunState['phase']): DisplayedScreen {
  if (phase === 'SHOP') return 'shop';
  if (phase === 'RUN_WON' || phase === 'RUN_LOST') return 'run_over';
  return 'table';
}

function attachSafariLightDismiss(dialog: HTMLDialogElement): void {
  if ('closedBy' in HTMLDialogElement.prototype) {
    return;
  }
  const outside = (e: PointerEvent): boolean => {
    const r = dialog.getBoundingClientRect();
    return (
      e.clientX < r.left ||
      e.clientX > r.right ||
      e.clientY < r.top ||
      e.clientY > r.bottom
    );
  };
  let pressedOutside = false;
  dialog.addEventListener('pointerdown', (e) => {
    pressedOutside = outside(e);
  });
  dialog.addEventListener('pointerup', (e) => {
    if (pressedOutside && outside(e) && dialog.open) {
      dialog.close();
    }
  });
}

function buildSnapshot(
  prevRun: RunState,
  nextRun: RunState,
  playedCards: readonly [RoguelikeCard, RoguelikeCard, RoguelikeCard],
  evaluation: HandEvaluation,
): ScoringTableSnapshot {
  const catDef = HAND_CATEGORY_BY_ID[evaluation.category];
  const baseStep = evaluation.steps.find((s) => s.type === 'BASE_HAND');
  const initialTantos =
    baseStep && baseStep.type === 'BASE_HAND'
      ? baseStep.tantosAfter
      : evaluation.baseTantos;
  const initialMulti =
    baseStep && baseStep.type === 'BASE_HAND'
      ? baseStep.multiAfter
      : evaluation.baseMulti;

  void nextRun;
  return {
    playedCards,
    prevStageScore: prevRun.stage.score,
    prevChips: prevRun.chips,
    categoryName: catDef.name,
    categoryLevel: evaluation.level,
    initialTantos,
    initialMulti,
  };
}

export class RoguelikeController {
  private readonly container: HTMLElement;
  private readonly sound: SoundEngine;
  private readonly audio: RoguelikeAudioEngine;
  private readonly onExitToMenu: () => void;

  private mountRoot: HTMLElement | null = null;
  private tutLayer: HTMLElement | null = null;
  private tutorial: RoguelikeTutorialOverlay | null = null;
  private deckDialog: HTMLDialogElement | null = null;
  private trickDialog: HTMLDialogElement | null = null;
  private newRunDialog: HTMLDialogElement | null = null;

  private run: RunState;
  private meta: RoguelikeMeta;
  private runBestHandScore = 0;

  private savedRealSession: {
    readonly run: RunState;
    readonly displayedScreen: DisplayedScreen;
    readonly runBestHandScore: number;
    readonly selectedCardUids: readonly string[];
    readonly inspectedJokerUid: string | null;
  } | null = null;

  private displayedScreen: DisplayedScreen = 'table';
  private visualPhase: VisualPhase = 'idle';
  private selectedCardUids: readonly string[] = [];
  private newlyDealtUids: readonly string[] = [];
  private inspectedJokerUid: string | null = null;
  private justBoughtJokerUid: string | null = null;
  private trickDraft: TrickModalDraft | null = null;
  private scoringSnapshot: ScoringTableSnapshot | null = null;
  private stageClearOverlay: StageClearOverlayState | null = null;
  private errorMessage: string | null = null;

  private animToken = 0;
  private skipRequested = false;
  private skipWakeResolver: (() => void) | null = null;
  private readonly activeTimers = new Set<number>();
  private readonly activeRafs = new Set<number>();
  private readonly activeAnimations = new Set<Animation>();
  private errorTimer: number | null = null;
  private disposed = false;
  private readonly autoStartTutorialOnMount: boolean;

  public constructor(options: RoguelikeControllerOptions) {
    this.container = options.container;
    this.sound = options.sound;
    this.audio = new RoguelikeAudioEngine(this.sound);
    this.onExitToMenu = options.onExitToMenu;

    this.meta = readMeta();
    const saved = readSavedRun();
    this.autoStartTutorialOnMount = shouldAutoStartTutorial(saved);
    if (saved) {
      this.run = saved;
      this.runBestHandScore = this.meta.activeRunBestHand ?? 0;
      if (this.run.phase === 'AWAITING_DRAW' && this.run.stage.trucoUsedInStage) {
        this.run = drawHand(this.run);
        this.persistActiveRun();
      }
    } else {
      this.run = createRun(generateFreshSeed());
      this.runBestHandScore = 0;
      this.meta = {
        ...this.meta,
        highestMesa: Math.max(this.meta.highestMesa, 1),
        activeRunBestHand: 0,
      };
      this.persistActiveRun();
      writeMeta(this.meta);
    }

    this.displayedScreen = screenForRunPhase(this.run.phase);
    this.visualPhase =
      this.displayedScreen === 'run_over' ? 'run_end' : 'idle';
  }

  public mount(): void {
    this.container.innerHTML = `
      <div class="rl-mount-root"></div>
      <div class="rl-tut-layer" hidden></div>
      <dialog id="rl-deck-dialog" class="rl-dialog" closedby="any" aria-labelledby="rl-deck-dialog-title"></dialog>
      <dialog id="rl-trick-dialog" class="rl-dialog" closedby="any" aria-labelledby="rl-trick-dialog-title"></dialog>
      <dialog id="rl-new-run-dialog" class="rl-dialog" closedby="any" aria-labelledby="rl-new-run-dialog-title"></dialog>
    `;

    this.mountRoot = this.container.querySelector<HTMLElement>('.rl-mount-root');
    this.tutLayer = this.container.querySelector<HTMLElement>('.rl-tut-layer');
    if (this.tutLayer) {
      this.tutorial = new RoguelikeTutorialOverlay({ layerEl: this.tutLayer });
    }
    this.deckDialog = this.container.querySelector<HTMLDialogElement>('#rl-deck-dialog');
    this.trickDialog = this.container.querySelector<HTMLDialogElement>('#rl-trick-dialog');
    this.newRunDialog = this.container.querySelector<HTMLDialogElement>('#rl-new-run-dialog');

    for (const dialog of [this.deckDialog, this.trickDialog, this.newRunDialog]) {
      if (dialog) {
        attachSafariLightDismiss(dialog);
        dialog.addEventListener('close', () => {
          dialog.returnValue = '';
        });
      }
    }

    this.container.addEventListener('click', this.handleClick);
    if (this.autoStartTutorialOnMount) {
      this.beginTutorialSession();
    } else {
      this.render();
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.cancelAllMotion();
    this.audio.dispose();
    this.tutorial?.dispose();
    this.tutorial = null;
    if (this.errorTimer !== null) {
      window.clearTimeout(this.errorTimer);
      this.errorTimer = null;
    }
    for (const dialog of [this.deckDialog, this.trickDialog, this.newRunDialog]) {
      if (dialog?.open) {
        try {
          dialog.close();
        } catch {
          // Ignore closing errors on detached dialog.
        }
      }
    }
    this.container.removeEventListener('click', this.handleClick);
    this.container.innerHTML = '';
    this.mountRoot = null;
    this.tutLayer = null;
    this.deckDialog = null;
    this.trickDialog = null;
    this.newRunDialog = null;
  }

  private cancelAllMotion(): void {
    this.animToken += 1;
    this.skipRequested = false;
    if (this.skipWakeResolver) {
      const wake = this.skipWakeResolver;
      this.skipWakeResolver = null;
      wake();
    }
    for (const timerId of this.activeTimers) {
      window.clearTimeout(timerId);
    }
    this.activeTimers.clear();
    for (const rafId of this.activeRafs) {
      window.cancelAnimationFrame(rafId);
    }
    this.activeRafs.clear();
    for (const anim of this.activeAnimations) {
      try {
        anim.cancel();
      } catch {
        // Ignore already-finished animation cancel error.
      }
    }
    this.activeAnimations.clear();
    this.container
      .querySelectorAll('.rl-float-pop, .rl-score-fly')
      .forEach((node) => node.remove());
  }

  private isCurrent(token: number): boolean {
    return !this.disposed && token === this.animToken;
  }

  private waitMs(
    ms: number,
    token: number,
    skippable = false,
  ): Promise<void> {
    if (
      !this.isCurrent(token) ||
      ms <= 0 ||
      prefersReducedMotion() ||
      (skippable && this.skipRequested)
    ) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let settled = false;
      const done = (): void => {
        if (settled) return;
        settled = true;
        this.activeTimers.delete(timerId);
        if (skippable && this.skipWakeResolver === done) {
          this.skipWakeResolver = null;
        }
        resolve();
      };
      const timerId = window.setTimeout(done, Math.round(ms));
      this.activeTimers.add(timerId);
      if (skippable) {
        this.skipWakeResolver = done;
      }
    });
  }

  private runWaapi(
    el: Element | null,
    keyframes: Keyframe[],
    options: KeyframeAnimationOptions,
  ): Animation | null {
    if (!el || prefersReducedMotion() || typeof el.animate !== 'function') {
      return null;
    }
    try {
      const anim = el.animate(keyframes, options);
      this.activeAnimations.add(anim);
      anim.addEventListener('finish', () => {
        this.activeAnimations.delete(anim);
      });
      anim.addEventListener('cancel', () => {
        this.activeAnimations.delete(anim);
      });
      return anim;
    } catch {
      return null;
    }
  }

  private popElement(el: Element | null, peakScale = 1.22, duration = 180): void {
    this.runWaapi(
      el,
      [
        { transform: 'scale(1)' },
        { transform: `scale(${peakScale})`, offset: 0.45 },
        { transform: 'scale(1)' },
      ],
      { duration, easing: 'cubic-bezier(0.34, 1.56, 0.64, 1)' },
    );
  }

  private animateNumber(
    el: HTMLElement | null,
    from: number,
    to: number,
    durationMs: number,
    token: number,
    format: (n: number) => string,
    skippable = false,
  ): Promise<void> {
    if (!el) {
      return Promise.resolve();
    }
    if (
      !this.isCurrent(token) ||
      from === to ||
      durationMs <= 0 ||
      prefersReducedMotion() ||
      (skippable && this.skipRequested)
    ) {
      el.textContent = format(to);
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      const start = performance.now();
      const tick = (now: number): void => {
        if (!this.isCurrent(token)) {
          resolve();
          return;
        }
        if (skippable && this.skipRequested) {
          el.textContent = format(to);
          resolve();
          return;
        }
        const rawT = Math.min(1, (now - start) / durationMs);
        const eased = 1 - Math.pow(1 - rawT, 3);
        const current = from + (to - from) * eased;
        el.textContent = format(rawT >= 1 ? to : current);
        if (rawT < 1) {
          const rafId = window.requestAnimationFrame(tick);
          this.activeRafs.add(rafId);
        } else {
          resolve();
        }
      };
      const firstRaf = window.requestAnimationFrame(tick);
      this.activeRafs.add(firstRaf);
    });
  }

  private spawnFloatingPopup(
    host: HTMLElement | null,
    text: string,
    tone: PopupTone,
    yOffset = -28,
  ): void {
    if (!host || prefersReducedMotion()) {
      return;
    }
    const pop = document.createElement('span');
    pop.className = `rl-float-pop is-${tone}`;
    pop.textContent = text;
    pop.setAttribute('aria-hidden', 'true');
    host.appendChild(pop);

    const anim = this.runWaapi(
      pop,
      [
        { opacity: 0, transform: 'translate3d(-50%, 6px, 0) scale(0.75)' },
        { opacity: 1, transform: 'translate3d(-50%, -10px, 0) scale(1.06)', offset: 0.28 },
        { opacity: 1, transform: `translate3d(-50%, ${yOffset}px, 0) scale(1)`, offset: 0.72 },
        { opacity: 0, transform: `translate3d(-50%, ${yOffset - 16}px, 0) scale(0.92)` },
      ],
      { duration: 640, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );

    if (anim) {
      anim.addEventListener('finish', () => pop.remove());
      anim.addEventListener('cancel', () => pop.remove());
    } else {
      pop.remove();
    }
  }

  private spawnFlyingScore(
    fromEl: Element | null,
    toEl: Element | null,
    score: number,
    token: number,
  ): Promise<void> {
    if (
      !fromEl ||
      !toEl ||
      score <= 0 ||
      prefersReducedMotion() ||
      this.skipRequested ||
      !this.isCurrent(token)
    ) {
      return Promise.resolve();
    }
    const fromRect = fromEl.getBoundingClientRect();
    const toRect = toEl.getBoundingClientRect();
    const startX = fromRect.left + fromRect.width / 2;
    const startY = fromRect.top + fromRect.height / 2;
    const dx = toRect.left + toRect.width / 2 - startX;
    const dy = toRect.top + toRect.height / 2 - startY;

    const badge = document.createElement('span');
    badge.className = 'rl-score-fly';
    badge.textContent = `+${score.toLocaleString('es-AR')}`;
    badge.style.left = `${startX}px`;
    badge.style.top = `${startY}px`;
    badge.setAttribute('aria-hidden', 'true');
    this.container.appendChild(badge);

    const anim = this.runWaapi(
      badge,
      [
        { opacity: 1, transform: 'translate3d(-50%, -50%, 0) scale(1.12)' },
        { opacity: 1, transform: `translate3d(calc(-50% + ${dx * 0.55}px), calc(-50% + ${dy * 0.55 - 18}px), 0) scale(1.04)`, offset: 0.5 },
        { opacity: 0.1, transform: `translate3d(calc(-50% + ${dx}px), calc(-50% + ${dy}px), 0) scale(0.7)` },
      ],
      { duration: 360, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );

    return new Promise((resolve) => {
      if (!anim) {
        badge.remove();
        resolve();
        return;
      }
      const finish = (): void => {
        badge.remove();
        resolve();
      };
      anim.addEventListener('finish', finish);
      anim.addEventListener('cancel', finish);
    });
  }

  private persistActiveRun(): void {
    // Never overwrite the player's real saved run while practicing inside the tutorial.
    if (this.tutorial?.isActive()) {
      return;
    }
    if (this.run.phase === 'RUN_WON' || this.run.phase === 'RUN_LOST') {
      removeLocalStorageItem(RUN_STORAGE_KEY);
      return;
    }
    writeLocalStorageItem(RUN_STORAGE_KEY, serializeRunState(this.run));
  }

  private beginTutorialSession(): void {
    if (!this.tutorial || this.tutorial.isActive()) {
      return;
    }
    this.cancelAllMotion();
    this.savedRealSession = {
      run: this.run,
      displayedScreen: this.displayedScreen,
      runBestHandScore: this.runBestHandScore,
      selectedCardUids: this.selectedCardUids,
      inspectedJokerUid: this.inspectedJokerUid,
    };
    this.run = createTutorialPracticeRun();
    this.displayedScreen = 'table';
    this.visualPhase = 'idle';
    this.selectedCardUids = [];
    this.newlyDealtUids = [];
    this.inspectedJokerUid = null;
    this.justBoughtJokerUid = null;
    this.scoringSnapshot = null;
    this.stageClearOverlay = null;
    this.errorMessage = null;
    this.tutorial.start();
    this.render();
  }

  private endTutorialSession(markDone: boolean, skipTransition = false): void {
    if (!this.tutorial) {
      return;
    }
    this.cancelAllMotion();
    if (markDone) {
      writeTutorialDone(true);
    }
    this.tutorial.close();
    const restored = this.savedRealSession;
    this.savedRealSession = null;
    if (restored) {
      this.run = restored.run;
      this.runBestHandScore = restored.runBestHandScore;
      this.selectedCardUids = restored.selectedCardUids;
      this.inspectedJokerUid = restored.inspectedJokerUid;
    }
    this.newlyDealtUids = [];
    this.justBoughtJokerUid = null;
    this.scoringSnapshot = null;
    this.stageClearOverlay = null;
    this.errorMessage = null;
    const targetScreen = restored
      ? restored.displayedScreen
      : screenForRunPhase(this.run.phase);
    const targetPhase: VisualPhase =
      targetScreen === 'run_over' ? 'run_end' : 'idle';
    if (skipTransition) {
      this.displayedScreen = targetScreen;
      this.visualPhase = targetPhase;
      this.render();
    } else {
      void this.transitionToScreen(targetScreen, targetPhase);
    }
  }

  private showError(message: string): void {
    this.errorMessage = message;
    if (this.errorTimer !== null) {
      window.clearTimeout(this.errorTimer);
    }
    this.errorTimer = window.setTimeout(() => {
      this.errorTimer = null;
      if (!this.disposed) {
        this.errorMessage = null;
        this.render();
      }
    }, 2800);
    this.render();
  }

  private getEl<T extends HTMLElement = HTMLElement>(name: string): T | null {
    return this.mountRoot?.querySelector<T>(`[data-rl-el="${name}"]`) ?? null;
  }

  private renderTrickDialog(): void {
    if (!this.trickDialog || !this.trickDraft) {
      return;
    }
    this.trickDialog.innerHTML = renderTrickDialogInner(
      this.run,
      this.trickDraft,
    );
  }

  private resolveMusicMode(): RoguelikeMusicMode {
    if (this.displayedScreen === 'run_over') {
      return 'silent';
    }
    if (this.displayedScreen === 'shop') {
      return 'shop';
    }
    return this.run.stage.definition.bossId !== null ? 'boss' : 'table';
  }

  private syncMusicMode(): void {
    this.audio.setMusicMode(this.resolveMusicMode());
  }

  private patchBgmToggleInPlace(): void {
    const btn = this.mountRoot?.querySelector<HTMLButtonElement>(
      '[data-testid="rl-bgm-toggle-btn"]',
    );
    if (!btn) {
      return;
    }
    const muted = this.audio.isBgmMuted();
    btn.classList.toggle('is-muted', muted);
    btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
    const label = muted ? 'Activar música' : 'Silenciar música';
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
    btn.innerHTML = muted
      ? `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle><line x1="3" y1="3" x2="21" y2="21"></line></svg>`
      : `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle></svg>`;
  }

  private render(): void {
    if (!this.mountRoot || this.disposed) {
      return;
    }
    const tutState = this.tutorial?.getState();
    this.mountRoot.innerHTML = renderRoguelikeMain({
      title: ROGUELIKE_MODE_TITLE,
      run: this.run,
      meta: this.meta,
      runBestHandScore: this.runBestHandScore,
      displayedScreen: this.displayedScreen,
      visualPhase: this.visualPhase,
      selectedCardUids: this.selectedCardUids,
      newlyDealtUids: this.newlyDealtUids,
      inspectedJokerUid: this.inspectedJokerUid,
      justBoughtJokerUid: this.justBoughtJokerUid,
      scoringSnapshot: this.scoringSnapshot,
      stageClearOverlay: this.stageClearOverlay,
      errorMessage: this.errorMessage,
      tutorialStep: tutState?.active ? tutState.step : null,
      tutorialStep3Completed: tutState?.step3Completed ?? false,
      bgmMuted: this.audio.isBgmMuted(),
    });
    this.tutorial?.syncDom(this.mountRoot);
  }

  private patchSelectionInPlace(): void {
    if (!this.mountRoot) {
      this.render();
      return;
    }
    const buttons = this.mountRoot.querySelectorAll<HTMLButtonElement>('.rl-card-btn');
    for (const btn of buttons) {
      const uid = btn.dataset.cardUid ?? '';
      const orderIdx = this.selectedCardUids.indexOf(uid);
      const isSelected = orderIdx >= 0;
      btn.classList.toggle('is-selected', isSelected);
      btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
      const existingBadge = btn.querySelector('.rl-card-order');
      if (isSelected) {
        if (existingBadge) {
          existingBadge.textContent = String(orderIdx + 1);
        } else {
          const badge = document.createElement('span');
          badge.className = 'rl-card-order';
          badge.textContent = String(orderIdx + 1);
          btn.prepend(badge);
        }
      } else if (existingBadge) {
        existingBadge.remove();
      }
    }

    const centerEl = this.getEl('center-area');
    if (centerEl) {
      centerEl.innerHTML =
        this.selectedCardUids.length === 3
          ? renderSelectionPreviewHtml(this.run, this.selectedCardUids)
          : renderIdleCenterHtml(this.run);
    }

    const playBtn = this.mountRoot.querySelector<HTMLButtonElement>(
      '[data-testid="rl-play-hand-btn"]',
    );
    const discardBtn = this.mountRoot.querySelector<HTMLButtonElement>(
      '[data-testid="rl-discard-btn"]',
    );
    const count = this.selectedCardUids.length;
    if (playBtn) {
      playBtn.textContent = `Bajar (${count}/3)`;
      playBtn.disabled = count !== 3 || this.run.phase !== 'PLAYING';
    }
    if (discardBtn) {
      discardBtn.textContent = `Al Mazo (${count})`;
      discardBtn.disabled =
        count < 1 ||
        count > 3 ||
        this.run.stage.discardsRemaining <= 0 ||
        this.run.phase !== 'PLAYING';
    }
  }

  private async transitionToScreen(
    nextScreen: DisplayedScreen,
    nextPhase: VisualPhase,
    afterRender?: (token: number) => void | Promise<void>,
  ): Promise<void> {
    this.cancelAllMotion();
    const token = this.animToken;
    this.visualPhase = 'transitioning';

    const oldScreen = this.mountRoot?.querySelector<HTMLElement>('.rl-screen') ?? null;
    if (oldScreen && !prefersReducedMotion()) {
      const outAnim = this.runWaapi(
        oldScreen,
        [
          { opacity: 1, transform: 'translate3d(0, 0, 0)' },
          { opacity: 0, transform: 'translate3d(0, -10px, 0)' },
        ],
        { duration: 190, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' },
      );
      if (outAnim) {
        await outAnim.finished.catch(() => undefined);
      }
    }

    if (!this.isCurrent(token)) {
      return;
    }

    this.displayedScreen = nextScreen;
    this.syncMusicMode();
    this.stageClearOverlay = null;
    this.scoringSnapshot = null;
    this.justBoughtJokerUid = null;
    this.render();

    const newScreen = this.mountRoot?.querySelector<HTMLElement>('.rl-screen') ?? null;
    if (newScreen && !prefersReducedMotion()) {
      const inAnim = this.runWaapi(
        newScreen,
        [
          { opacity: 0, transform: 'translate3d(0, 12px, 0)' },
          { opacity: 1, transform: 'translate3d(0, 0, 0)' },
        ],
        { duration: 240, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      );
      if (inAnim) {
        await inAnim.finished.catch(() => undefined);
      }
    }

    if (!this.isCurrent(token)) {
      return;
    }
    this.visualPhase = nextPhase;
    if (afterRender) {
      await afterRender(token);
    }
  }

  private async playDealChoreography(
    newUids: readonly string[],
    token: number,
  ): Promise<void> {
    this.displayedScreen = 'table';
    this.visualPhase = 'dealing';
    this.newlyDealtUids = newUids;
    this.scoringSnapshot = null;
    this.stageClearOverlay = null;
    this.sound.play('card_deal');
    this.render();

    const totalMs =
      newUids.length > 0 && !prefersReducedMotion()
        ? 320 + Math.max(0, newUids.length - 1) * 55
        : 0;
    await this.waitMs(totalMs, token, false);
    if (!this.isCurrent(token)) {
      return;
    }
    this.newlyDealtUids = [];
    this.mountRoot
      ?.querySelectorAll('.rl-card-btn.is-dealing')
      .forEach((btn) => btn.classList.remove('is-dealing'));
    this.visualPhase = 'idle';
    // Re-enable hand buttons cleanly without rebuilding DOM.
    this.mountRoot
      ?.querySelectorAll<HTMLButtonElement>('.rl-card-btn')
      .forEach((btn) => {
        btn.disabled = false;
      });
  }

  private startFreshRun(): void {
    this.cancelAllMotion();
    this.selectedCardUids = [];
    this.newlyDealtUids = [];
    this.inspectedJokerUid = null;
    this.justBoughtJokerUid = null;
    this.trickDraft = null;
    this.scoringSnapshot = null;
    this.stageClearOverlay = null;
    this.errorMessage = null;
    this.run = createRun(generateFreshSeed());
    this.runBestHandScore = 0;
    this.meta = {
      ...this.meta,
      activeRunBestHand: 0,
    };
    this.persistActiveRun();
    writeMeta(this.meta);
    this.sound.play('card_deal');
    void this.transitionToScreen('table', 'idle');
  }

  private async handleDiscard(): Promise<void> {
    if (
      this.visualPhase !== 'idle' ||
      this.run.phase !== 'PLAYING' ||
      this.selectedCardUids.length === 0
    ) {
      return;
    }
    const uidsToDiscard = this.selectedCardUids.slice();
    const prevHandUids = new Set(this.run.stage.hand.map((c) => c.uid));

    this.cancelAllMotion();
    const token = this.animToken;
    this.visualPhase = 'discarding';
    this.sound.play('card_play');

    for (const uid of uidsToDiscard) {
      const btn = this.mountRoot?.querySelector<HTMLElement>(
        `[data-card-uid="${CSS.escape(uid)}"]`,
      );
      btn?.classList.remove('is-selected');
      btn?.classList.add('is-discarding');
    }

    await this.waitMs(220, token, false);
    if (!this.isCurrent(token)) {
      return;
    }

    this.run = discardCards(this.run, uidsToDiscard);
    this.selectedCardUids = [];
    this.persistActiveRun();

    const newlyDrawn = this.run.stage.hand
      .filter((c) => !prevHandUids.has(c.uid))
      .map((c) => c.uid);
    await this.playDealChoreography(newlyDrawn, token);
    if (this.isCurrent(token) && this.tutorial?.isActive()) {
      this.tutorial.dispatch({ type: 'DISCARD_COMPLETED' });
      this.render();
    }
  }

  private updateEnviteTagInPlace(jokerUid: string, accumulated: number): void {
    const slot = this.mountRoot?.querySelector<HTMLElement>(
      `[data-joker-uid="${CSS.escape(jokerUid)}"]`,
    );
    if (!slot || accumulated <= 0) {
      return;
    }
    let tag = slot.querySelector<HTMLElement>(`[data-rl-joker-tag="${CSS.escape(jokerUid)}"]`);
    if (!tag) {
      tag = document.createElement('span');
      tag.className = 'rl-joker-slot-tag';
      tag.dataset.rlJokerTag = jokerUid;
      slot.appendChild(tag);
    }
    tag.textContent = `+${accumulated}M`;
  }

  private bounceJokerSlot(jokerUid: string, text: string, tone: PopupTone): void {
    const slot = this.mountRoot?.querySelector<HTMLElement>(
      `.rl-joker-slot[data-joker-uid="${CSS.escape(jokerUid)}"]`,
    );
    if (!slot) {
      return;
    }
    slot.classList.add('rl-joker-trigger');
    this.popElement(slot, 1.12, 220);
    this.spawnFloatingPopup(slot, text, tone, -22);
    const timerId = window.setTimeout(() => {
      this.activeTimers.delete(timerId);
      slot.classList.remove('rl-joker-trigger');
    }, 240);
    this.activeTimers.add(timerId);
  }

  private async runScoringCascade(
    prevRun: RunState,
    playedCards: readonly [RoguelikeCard, RoguelikeCard, RoguelikeCard],
  ): Promise<void> {
    const evaluation = this.run.stage.lastEvaluation;
    if (!evaluation) {
      this.visualPhase = 'idle';
      this.displayedScreen = screenForRunPhase(this.run.phase);
      this.render();
      return;
    }

    this.cancelAllMotion();
    const token = this.animToken;
    this.skipRequested = false;
    this.displayedScreen = 'table';
    this.visualPhase = 'scoring';
    this.scoringSnapshot = buildSnapshot(prevRun, this.run, playedCards, evaluation);
    this.stageClearOverlay = null;
    this.sound.play('card_play');
    this.render();

    const panelEl = this.getEl('cascade-panel');
    const categoryEl = this.getEl('cascade-category');
    const tantosEl = this.getEl('cascade-tantos');
    const multiEl = this.getEl('cascade-multi');
    const subtotalWrapEl = this.getEl('cascade-subtotal-wrap');
    const subtotalEl = this.getEl('cascade-subtotal');
    const captionEl = this.getEl('cascade-caption');
    const finalEl = this.getEl('cascade-final');
    const trucoBannerEl = this.getEl('cascade-truco-banner');
    const chipsNoteEl = this.getEl('cascade-chips-note');
    const chipsNumEl = this.getEl('chips-num');
    const chipsBadgeEl = this.mountRoot?.querySelector<HTMLElement>(
      '[data-testid="rl-chips-badge"]',
    ) ?? null;
    const stageScoreWrapEl = this.getEl('stage-score-wrap');
    const stageScoreNumEl = this.getEl('stage-score-num');
    const progressFillEl = this.getEl('stage-progress-fill');
    const progressTrackEl = this.getEl('stage-progress-track');

    let runningTantos = this.scoringSnapshot.initialTantos;
    let runningMulti = this.scoringSnapshot.initialMulti;
    let runningChips = prevRun.chips;

    const getCardSlot = (idx: 0 | 1 | 2): HTMLElement | null =>
      this.mountRoot?.querySelector<HTMLElement>(`[data-rl-card-slot="${idx}"]`) ?? null;

    // Wait for elastic played-card entrance (240ms + stagger)
    await this.waitMs(280, token, true);
    if (!this.isCurrent(token)) return;

    // (a) Base hand pulse
    if (categoryEl) {
      this.popElement(categoryEl, 1.12, 200);
    }
    if (captionEl) {
      captionEl.textContent = `${this.scoringSnapshot.categoryName} · Base ${runningTantos} × ${formatMultiValue(runningMulti)}`;
    }
    this.popElement(tantosEl, 1.14, 160);
    this.popElement(multiEl, 1.14, 160);
    await this.waitMs(150, token, true);
    if (!this.isCurrent(token)) return;

    // (b & c) Walk ScoreBreakdownStep in-place (zero innerHTML rebuild!)
    let comboStep = 0;
    for (const step of evaluation.steps) {
      if (!this.isCurrent(token)) return;
      if (this.skipRequested) break;

      switch (step.type) {
        case 'CARD_STRENGTH': {
          const cardEl = getCardSlot(step.cardIndex);
          const card = playedCards[step.cardIndex];
          if (cardEl) {
            cardEl.classList.remove('is-entering');
            cardEl.classList.add('is-active');
            if (step.retrigger) {
              cardEl.classList.add('is-marked-glow');
            }
            this.runWaapi(
              cardEl,
              [
                { transform: 'scale(1) rotate(0deg)' },
                { transform: 'scale(1.09) rotate(-2deg) translate3d(0, -6px, 0)', offset: 0.4 },
                { transform: 'scale(1) rotate(0deg)' },
              ],
              { duration: 190, easing: 'cubic-bezier(0.34, 1.56, 0.64, 1)' },
            );
            this.spawnFloatingPopup(
              cardEl,
              step.nullifiedByBoss
                ? '0⚔ Jefe'
                : step.retrigger
                  ? `×2 +${step.strengthAdded}`
                  : `+${step.strengthAdded}`,
              step.nullifiedByBoss ? 'boss' : step.retrigger ? 'marked' : 'tantos',
            );
          }
          if (captionEl) {
            captionEl.textContent = step.nullifiedByBoss
              ? `${card.rank} de Espada anulado por Jefe`
              : step.retrigger
                ? `Marcada ×2 · ${card.rank} repite (+${step.strengthAdded})`
                : `+${step.strengthAdded} fuerza`;
          }
          if (step.nullifiedByBoss) {
            this.sound.play('call_reject');
          } else {
            this.audio.playTantosHit(comboStep);
            comboStep += 1;
          }
          const prevT = runningTantos;
          runningTantos = step.tantosAfter;
          runningMulti = step.multiAfter;
          await this.animateNumber(
            tantosEl,
            prevT,
            runningTantos,
            130,
            token,
            (n) => String(Math.round(n)),
            true,
          );
          this.popElement(tantosEl, 1.15, 140);
          await this.waitMs(55, token, true);
          cardEl?.classList.remove('is-active', 'is-marked-glow');
          break;
        }

        case 'CARD_SEAL': {
          const cardEl = getCardSlot(step.cardIndex);
          if (step.seal === 'GOLD' && step.chipsAdded > 0) {
            const prevC = runningChips;
            runningChips += step.chipsAdded;
            this.spawnFloatingPopup(cardEl, `+${step.chipsAdded} Fichas`, 'chips', -34);
            this.audio.playGoldSeal();
            await this.animateNumber(
              chipsNumEl,
              prevC,
              runningChips,
              150,
              token,
              (n) => String(Math.round(n)),
              true,
            );
            this.popElement(chipsBadgeEl, 1.18, 160);
            await this.waitMs(60, token, true);
          } else if (step.seal === 'MARKED') {
            cardEl?.classList.add('is-marked-glow');
            this.spawnFloatingPopup(cardEl, 'Marcada ×2', 'marked', -36);
            this.audio.playMarkedRetrigger();
            await this.waitMs(90, token, true);
          }
          break;
        }

        case 'CARD_JOKER': {
          const cardEl = getCardSlot(step.cardIndex);
          const jokerName = JOKER_BY_ID[step.jokerId].name;
          const label =
            step.multiFactor !== 1
              ? `×${formatMultiValue(step.multiFactor)} Multi`
              : step.multiDelta !== 0
                ? `+${formatMultiValue(step.multiDelta)} Multi`
                : step.tantosDelta !== 0
                  ? `+${step.tantosDelta} Tantos`
                  : `+${step.chipsDelta} Ficha`;
          const tone: PopupTone =
            step.multiFactor !== 1
              ? 'xmulti'
              : step.multiDelta !== 0
                ? 'multi'
                : step.chipsDelta > 0
                  ? 'chips'
                  : 'tantos';
          this.bounceJokerSlot(step.jokerUid, label, tone);
          if (cardEl && step.chipsDelta > 0) {
            this.spawnFloatingPopup(cardEl, `+${step.chipsDelta} Ficha`, 'chips', -34);
          }
          if (captionEl) {
            captionEl.textContent = `${jokerName}: ${label}`;
          }
          if (step.multiFactor !== 1) {
            this.audio.playXMultiHit(step.multiFactor, step.multiAfter, comboStep);
            comboStep += 1;
          } else if (step.multiDelta !== 0) {
            this.audio.playAddMultiHit(comboStep, step.multiAfter);
            comboStep += 1;
          } else if (step.tantosDelta !== 0) {
            this.audio.playTantosHit(comboStep);
            comboStep += 1;
          }
          if (step.chipsDelta > 0) {
            this.audio.playGoldSeal();
          }

          const prevT = runningTantos;
          const prevM = runningMulti;
          const prevC = runningChips;
          runningTantos = step.tantosAfter;
          runningMulti = step.multiAfter;
          runningChips += step.chipsDelta;

          const promises: Promise<void>[] = [];
          if (runningTantos !== prevT) {
            promises.push(
              this.animateNumber(
                tantosEl,
                prevT,
                runningTantos,
                140,
                token,
                (n) => String(Math.round(n)),
                true,
              ),
            );
            this.popElement(tantosEl, 1.16, 150);
          }
          if (runningMulti !== prevM) {
            promises.push(
              this.animateNumber(
                multiEl,
                prevM,
                runningMulti,
                140,
                token,
                (n) => formatMultiValue(n),
                true,
              ),
            );
            this.popElement(multiEl, 1.2, 160);
          }
          if (runningChips !== prevC) {
            promises.push(
              this.animateNumber(
                chipsNumEl,
                prevC,
                runningChips,
                140,
                token,
                (n) => String(Math.round(n)),
                true,
              ),
            );
            this.popElement(chipsBadgeEl, 1.16, 150);
          }
          await Promise.all(promises);
          await this.waitMs(65, token, true);
          break;
        }

        case 'GLOBAL_JOKER': {
          const jokerName = JOKER_BY_ID[step.jokerId].name;
          const label =
            step.multiFactor !== 1
              ? `×${formatMultiValue(step.multiFactor)} Multi`
              : `+${formatMultiValue(step.multiDelta)} Multi`;
          const tone: PopupTone = step.multiFactor !== 1 ? 'xmulti' : 'multi';
          this.bounceJokerSlot(step.jokerUid, label, tone);
          if (step.newAccumulatedMulti !== undefined) {
            this.updateEnviteTagInPlace(step.jokerUid, step.newAccumulatedMulti);
          }
          if (captionEl) {
            captionEl.textContent = `${jokerName}: ${label}`;
          }
          if (step.multiFactor !== 1) {
            this.audio.playXMultiHit(step.multiFactor, step.multiAfter, comboStep);
            comboStep += 1;
          } else {
            this.audio.playAddMultiHit(comboStep, step.multiAfter);
            comboStep += 1;
          }

          const prevM = runningMulti;
          runningTantos = step.tantosAfter;
          runningMulti = step.multiAfter;
          await this.animateNumber(
            multiEl,
            prevM,
            runningMulti,
            150,
            token,
            (n) => formatMultiValue(n),
            true,
          );
          this.popElement(multiEl, 1.24, 170);
          await this.waitMs(65, token, true);
          break;
        }

        case 'BOSS_MODIFIER': {
          if (captionEl) {
            captionEl.textContent =
              step.effect === 'HALVE_MULTI'
                ? 'Jefe: Multi ÷ 2'
                : step.effect === 'REPEAT_CATEGORY_ZERO'
                  ? 'Jefe: Categoría repetida → 0'
                  : 'Jefe: Flor cuenta como Envido';
          }
          this.sound.play('call_reject');
          const prevM = runningMulti;
          runningMulti = step.multiAfter;
          if (runningMulti !== prevM) {
            await this.animateNumber(
              multiEl,
              prevM,
              runningMulti,
              150,
              token,
              (n) => formatMultiValue(n),
              true,
            );
            this.popElement(multiEl, 1.18, 160);
          }
          await this.waitMs(90, token, true);
          break;
        }

        default:
          break;
      }
    }

    if (!this.isCurrent(token)) return;

    // Snap final tanti / multi / chips / Envite tags (handles skipped path too!)
    if (tantosEl) tantosEl.textContent = String(evaluation.finalTantos);
    if (multiEl) multiEl.textContent = formatMultiValue(evaluation.finalMulti);
    if (chipsNumEl) chipsNumEl.textContent = String(prevRun.chips + evaluation.chipsEarned);
    for (const j of evaluation.updatedJokers) {
      if (j.id === 'envite' && j.accumulatedMulti > 0) {
        this.updateEnviteTagInPlace(j.uid, j.accumulatedMulti);
      }
    }

    if (subtotalWrapEl && subtotalEl) {
      subtotalWrapEl.hidden = false;
      subtotalEl.textContent = evaluation.subtotal.toLocaleString('es-AR');
      this.popElement(subtotalEl, 1.18, 170);
    }

    // (d) Cantar Truco outcome
    if (evaluation.trucoTriggered && trucoBannerEl) {
      trucoBannerEl.hidden = false;
      if (evaluation.trucoSucceeded) {
        panelEl?.classList.add('is-truco-win');
        trucoBannerEl.className = 'rl-truco-banner is-win';
        trucoBannerEl.textContent = `¡Truco ganado! ${evaluation.subtotal.toLocaleString('es-AR')} × 2 = ${evaluation.finalScore.toLocaleString('es-AR')} pts`;
        if (captionEl) captionEl.textContent = '¡Querido y ganado!';
        if (!this.skipRequested) this.audio.playCantarTruco('success');
        this.popElement(panelEl, 1.05, 240);
      } else {
        trucoBannerEl.className = 'rl-truco-banner is-loss';
        trucoBannerEl.textContent = '0 pts — No llegó al 40%';
        if (captionEl) captionEl.textContent = 'No llegó al 40%';
        if (!this.skipRequested) this.audio.playCantarTruco('fail');
        this.runWaapi(
          panelEl,
          [
            { transform: 'translate3d(0, 0, 0)' },
            { transform: 'translate3d(-7px, 0, 0)', offset: 0.2 },
            { transform: 'translate3d(7px, 0, 0)', offset: 0.4 },
            { transform: 'translate3d(-5px, 0, 0)', offset: 0.6 },
            { transform: 'translate3d(4px, 0, 0)', offset: 0.8 },
            { transform: 'translate3d(0, 0, 0)' },
          ],
          { duration: 300, easing: 'ease-out' },
        );
      }
    } else if (captionEl) {
      captionEl.textContent = 'Puntaje final de la bajada';
    }

    if (finalEl) {
      finalEl.hidden = false;
      finalEl.textContent = `+${evaluation.finalScore.toLocaleString('es-AR')} pts`;
      this.popElement(finalEl, evaluation.trucoSucceeded ? 1.32 : 1.18, 220);
    }

    if (evaluation.chipsEarned > 0 && chipsNoteEl) {
      chipsNoteEl.hidden = false;
      chipsNoteEl.textContent = `+${evaluation.chipsEarned} ficha${evaluation.chipsEarned === 1 ? '' : 's'} ganada${evaluation.chipsEarned === 1 ? '' : 's'}`;
    }

    await this.waitMs(240, token, true);
    if (!this.isCurrent(token)) return;

    // (e) Fly score to scoreboard + smooth rolling total + GPU scaleX progress bar
    const finalStageScore = this.run.stage.score;
    const finalPct = Math.max(
      0,
      Math.min(1, finalStageScore / Math.max(1, this.run.stage.definition.targetScore)),
    );

    await this.spawnFlyingScore(finalEl, stageScoreWrapEl, evaluation.finalScore, token);
    if (!this.isCurrent(token)) return;
    if (!this.skipRequested) {
      this.audio.playScoreImpact(
        evaluation.finalScore,
        this.run.stage.definition.targetScore,
      );
    }

    if (progressFillEl) {
      progressFillEl.style.setProperty('--progress', finalPct.toFixed(4));
      if (finalPct >= 1) {
        progressFillEl.classList.add('is-complete');
      }
    }
    if (progressTrackEl) {
      progressTrackEl.setAttribute('aria-valuenow', String(Math.round(finalPct * 100)));
    }
    await this.animateNumber(
      stageScoreNumEl,
      prevRun.stage.score,
      finalStageScore,
      450,
      token,
      (n) => Math.round(n).toLocaleString('es-AR'),
      true,
    );
    if (evaluation.finalScore > 0) {
      this.popElement(stageScoreWrapEl, 1.12, 180);
    }

    if (!this.isCurrent(token)) return;

    // Post-scoring celebration / screen hold (NEVER jump in 1 ms!)
    this.scoringSnapshot = null;

    if (this.tutorial?.isActive()) {
      this.tutorial.dispatch({ type: 'HAND_CASCADE_FINISHED' });
      this.visualPhase = 'idle';
      this.render();
      return;
    }

    if (this.run.phase === 'SHOP' && this.run.lastStageReward) {
      await this.waitMs(350, token, false);
      if (!this.isCurrent(token)) return;

      this.visualPhase = 'stage_clear';
      const reward = this.run.lastStageReward;
      this.stageClearOverlay = { reward, canProceed: false };
      this.audio.playStageClear();
      this.render();

      const rewardTotalEl = this.getEl('reward-total');
      void this.animateNumber(
        rewardTotalEl,
        0,
        reward.total,
        420,
        token,
        (n) => `+${Math.round(n)} fichas`,
        false,
      );

      await this.waitMs(450, token, false);
      if (!this.isCurrent(token) || !this.stageClearOverlay) return;
      this.stageClearOverlay = { reward, canProceed: true };
      const goBtn = this.mountRoot?.querySelector<HTMLButtonElement>(
        '[data-testid="rl-go-shop-btn"]',
      );
      if (goBtn) {
        goBtn.disabled = false;
      }
      return;
    }

    if (this.run.phase === 'RUN_WON') {
      await this.waitMs(450, token, false);
      if (!this.isCurrent(token)) return;
      this.audio.setMusicMode('silent');
      this.audio.playRunVictory();
      await this.transitionToScreen('run_over', 'run_end', async (t) => {
        await Promise.all([
          this.animateNumber(
            this.getEl('end-best-hand'),
            0,
            this.runBestHandScore,
            520,
            t,
            (n) => Math.round(n).toLocaleString('es-AR'),
          ),
          this.animateNumber(
            this.getEl('end-record'),
            0,
            this.meta.bestScore,
            520,
            t,
            (n) => Math.round(n).toLocaleString('es-AR'),
          ),
        ]);
      });
      return;
    }

    if (this.run.phase === 'RUN_LOST') {
      // Sober 500ms hold so the player sees the shortfall on the table.
      await this.waitMs(500, token, false);
      if (!this.isCurrent(token)) return;
      this.audio.setMusicMode('silent');
      this.sound.play('match_loss');
      await this.transitionToScreen('run_over', 'run_end');
      return;
    }

    if (this.run.phase === 'AWAITING_DRAW' && this.run.stage.trucoUsedInStage) {
      const prevHandUids = new Set(this.run.stage.hand.map((c) => c.uid));
      this.run = drawHand(this.run);
      this.persistActiveRun();
      const newlyDrawn = this.run.stage.hand
        .filter((c) => !prevHandUids.has(c.uid))
        .map((c) => c.uid);
      await this.playDealChoreography(newlyDrawn, token);
      return;
    }

    this.visualPhase = 'idle';
    this.render();
  }

  private handlePlayHand(): void {
    if (
      this.visualPhase !== 'idle' ||
      this.run.phase !== 'PLAYING' ||
      this.selectedCardUids.length !== 3
    ) {
      return;
    }
    const [u0, u1, u2] = this.selectedCardUids;
    if (!u0 || !u1 || !u2) {
      return;
    }
    const handByUid = new Map(this.run.stage.hand.map((c) => [c.uid, c]));
    const c0 = handByUid.get(u0);
    const c1 = handByUid.get(u1);
    const c2 = handByUid.get(u2);
    if (!c0 || !c1 || !c2) {
      return;
    }

    const prevRun = this.run;
    const nextRun = playHand(prevRun, [u0, u1, u2]);
    this.run = nextRun;
    this.selectedCardUids = [];
    this.inspectedJokerUid = null;

    if (this.tutorial?.isActive()) {
      this.tutorial.dispatch({ type: 'HAND_CASCADE_STARTED' });
    } else {
      const handScore = nextRun.stage.lastEvaluation?.finalScore ?? 0;
      if (handScore > this.runBestHandScore) {
        this.runBestHandScore = handScore;
      }

      const isRunEnded =
        nextRun.phase === 'RUN_WON' || nextRun.phase === 'RUN_LOST';
      this.meta = {
        bestScore: Math.max(this.meta.bestScore, this.runBestHandScore),
        highestMesa: Math.max(this.meta.highestMesa, nextRun.stage.definition.mesa),
        runsWon: this.meta.runsWon + (nextRun.phase === 'RUN_WON' ? 1 : 0),
        runsPlayed: this.meta.runsPlayed + (isRunEnded ? 1 : 0),
        activeRunBestHand: isRunEnded ? 0 : this.runBestHandScore,
      };
      this.persistActiveRun();
      writeMeta(this.meta);
    }

    void this.runScoringCascade(prevRun, [c0, c1, c2]);
  }

  private rollShopChips(fromChips: number, toChips: number): void {
    const token = this.animToken;
    const chipsNumEl = this.getEl('chips-num');
    const chipsBadgeEl =
      this.mountRoot?.querySelector<HTMLElement>('[data-testid="rl-chips-badge"]') ?? null;
    if (chipsNumEl) {
      chipsNumEl.textContent = String(fromChips);
      void this.animateNumber(
        chipsNumEl,
        fromChips,
        toChips,
        240,
        token,
        (n) => String(Math.round(n)),
      );
      this.popElement(chipsBadgeEl, 1.15, 160);
    }
  }

  private handleClick = (event: MouseEvent): void => {
    // Synchronously unlock Web Audio on every explicit click gesture (Safari iOS).
    this.sound.unlock();

    const target = event.target as HTMLElement | null;
    const actionEl = target?.closest<HTMLElement>('[data-rl-action]');
    if (!actionEl || actionEl.hasAttribute('disabled')) {
      this.audio.unlockAndStart(this.resolveMusicMode());
      return;
    }
    const action = actionEl.dataset.rlAction;
    if (!action) {
      this.audio.unlockAndStart(this.resolveMusicMode());
      return;
    }

    // BGM toggle works anytime without interrupting cascades or animations.
    if (action === 'toggle-bgm') {
      const nextMuted = this.audio.toggleBgmMute();
      if (!nextMuted) {
        this.audio.unlockAndStart(this.resolveMusicMode());
      }
      this.patchBgmToggleInPlace();
      return;
    }

    this.audio.unlockAndStart(this.resolveMusicMode());

    // Safe skip during scoring: consume event so it never falls through to cards/buttons.
    if (action === 'skip-cascade' && this.visualPhase === 'scoring') {
      event.preventDefault();
      event.stopPropagation();
      this.skipRequested = true;
      if (this.skipWakeResolver) {
        const wake = this.skipWakeResolver;
        this.skipWakeResolver = null;
        wake();
      }
      return;
    }

    // Block mutating gameplay actions while choreography is running.
    const alwaysAllowed =
      action === 'back-menu' ||
      action === 'new-run-open' ||
      action === 'new-run-confirm' ||
      action === 'open-deck' ||
      action === 'tut-skip' ||
      action === 'toggle-bgm';
    const stageClearAllowed = action === 'go-to-shop' && this.visualPhase === 'stage_clear';
    const idleOrEnd = this.visualPhase === 'idle' || this.visualPhase === 'run_end';
    if (!alwaysAllowed && !stageClearAllowed && !idleOrEnd) {
      return;
    }

    try {
      switch (action) {
        case 'back-menu':
          if (this.tutorial?.isActive()) {
            this.endTutorialSession(false, true);
          } else {
            this.persistActiveRun();
          }
          this.onExitToMenu();
          break;

        case 'open-tutorial':
          this.beginTutorialSession();
          break;

        case 'tut-skip':
          this.tutorial?.dispatch({ type: 'SKIP_CLICKED' });
          this.endTutorialSession(true);
          break;

        case 'tut-finish':
          this.tutorial?.dispatch({ type: 'FINISH_CLICKED' });
          this.sound.play('call_accept');
          this.endTutorialSession(true);
          break;

        case 'tut-next': {
          if (!this.tutorial?.isActive()) {
            break;
          }
          const prevStep = this.tutorial.getState().step;
          this.tutorial.dispatch({ type: 'NEXT_CLICKED' });
          if (prevStep === 3 && this.tutorial.getState().step === 4) {
            const prevHandUids = new Set(this.run.stage.hand.map((c) => c.uid));
            if (this.run.phase === 'AWAITING_DRAW') {
              this.run = drawHand(this.run);
            }
            const newlyDrawn = this.run.stage.hand
              .filter((c) => !prevHandUids.has(c.uid))
              .map((c) => c.uid);
            const token = this.animToken;
            void this.playDealChoreography(newlyDrawn, token);
          } else {
            this.sound.play('score_tick', 1);
            this.render();
          }
          break;
        }

        case 'new-run-open':
          if (
            this.run.stage.stageIndex === 0 &&
            this.run.stage.handsPlayed === 0 &&
            this.run.stage.discardsRemaining === this.run.stage.maxDiscards &&
            this.run.phase !== 'SHOP'
          ) {
            this.startFreshRun();
          } else if (this.newRunDialog && !this.newRunDialog.open) {
            this.newRunDialog.innerHTML = renderNewRunDialogInner(this.run);
            this.newRunDialog.showModal();
          }
          break;

        case 'new-run-confirm':
          if (this.newRunDialog?.open) {
            this.newRunDialog.close();
          }
          this.startFreshRun();
          break;

        case 'open-deck':
          if (this.deckDialog && !this.deckDialog.open) {
            this.deckDialog.innerHTML = renderDeckDialogInner(this.run);
            this.deckDialog.showModal();
          }
          break;

        case 'go-to-shop':
          if (this.stageClearOverlay?.canProceed) {
            this.sound.play('card_deal');
            void this.transitionToScreen('shop', 'idle');
          }
          break;

        case 'call-truco': {
          this.run = drawHand(callTruco(this.run));
          this.selectedCardUids = [];
          this.persistActiveRun();
          this.audio.playCantarTruco('armed');
          const token = this.animToken;
          void this.playDealChoreography(
            this.run.stage.hand.map((c) => c.uid),
            token,
          );
          break;
        }

        case 'draw-hand': {
          const prevHandUids = new Set(this.run.stage.hand.map((c) => c.uid));
          this.run = drawHand(this.run);
          this.selectedCardUids = [];
          this.persistActiveRun();
          const newlyDrawn = this.run.stage.hand
            .filter((c) => !prevHandUids.has(c.uid))
            .map((c) => c.uid);
          const token = this.animToken;
          void this.playDealChoreography(newlyDrawn, token).then(() => {
            if (
              this.isCurrent(token) &&
              this.tutorial?.isActive() &&
              this.tutorial.getState().step === 1
            ) {
              this.tutorial.dispatch({ type: 'DREW_INITIAL_HAND' });
              this.render();
            }
          });
          break;
        }

        case 'toggle-card': {
          if (this.run.phase !== 'PLAYING') {
            break;
          }
          const uid = actionEl.dataset.cardUid;
          if (!uid) {
            break;
          }
          if (this.selectedCardUids.includes(uid)) {
            this.selectedCardUids = this.selectedCardUids.filter((id) => id !== uid);
          } else if (this.selectedCardUids.length < 3) {
            this.selectedCardUids = [...this.selectedCardUids, uid];
          }
          if (
            this.tutorial?.isActive() &&
            this.tutorial.getState().step === 2 &&
            this.selectedCardUids.length === 3
          ) {
            this.tutorial.dispatch({ type: 'SELECTED_COUNT_CHANGED', count: 3 });
            this.render();
          } else {
            this.patchSelectionInPlace();
          }
          break;
        }

        case 'discard':
          void this.handleDiscard();
          break;

        case 'play-hand':
          this.handlePlayHand();
          break;

        case 'inspect-joker': {
          const jokerUid = actionEl.dataset.jokerUid;
          if (!jokerUid) {
            break;
          }
          this.inspectedJokerUid =
            this.inspectedJokerUid === jokerUid ? null : jokerUid;
          this.render();
          break;
        }

        case 'close-joker-popover':
          this.inspectedJokerUid = null;
          this.render();
          break;

        case 'move-joker-left':
        case 'move-joker-right': {
          const jokerUid = actionEl.dataset.jokerUid;
          if (!jokerUid) {
            break;
          }
          const uids = this.run.jokers.map((j) => j.uid);
          const idx = uids.indexOf(jokerUid);
          const swapIdx = action === 'move-joker-left' ? idx - 1 : idx + 1;
          if (idx < 0 || swapIdx < 0 || swapIdx >= uids.length) {
            break;
          }
          const tmp = uids[swapIdx]!;
          uids[swapIdx] = uids[idx]!;
          uids[idx] = tmp;
          this.run = reorderJokers(this.run, uids);
          this.persistActiveRun();
          this.sound.play('score_tick', 1);
          this.render();
          break;
        }

        case 'sell-joker': {
          const jokerUid = actionEl.dataset.jokerUid;
          if (!jokerUid) {
            break;
          }
          const prevChips = this.run.chips;
          this.run = sellJoker(this.run, jokerUid);
          this.inspectedJokerUid = null;
          this.persistActiveRun();
          this.audio.playShopBuy();
          this.render();
          this.rollShopChips(prevChips, this.run.chips);
          break;
        }

        case 'buy-joker': {
          const idx = Number(actionEl.dataset.offerIndex);
          if (!Number.isInteger(idx)) {
            break;
          }
          const prevChips = this.run.chips;
          this.run = buyJoker(this.run, idx);
          this.justBoughtJokerUid =
            this.run.jokers[this.run.jokers.length - 1]?.uid ?? null;
          this.persistActiveRun();
          this.audio.playShopBuy();
          this.render();
          this.rollShopChips(prevChips, this.run.chips);
          break;
        }

        case 'buy-upgrade': {
          const prevChips = this.run.chips;
          this.run = buyHandUpgrade(this.run);
          this.justBoughtJokerUid = null;
          this.persistActiveRun();
          this.audio.playShopBuy();
          this.render();
          this.rollShopChips(prevChips, this.run.chips);
          break;
        }

        case 'open-trick': {
          const trickOffer = this.run.shop?.deckTrick;
          if (!trickOffer || trickOffer.purchased || !this.trickDialog) {
            break;
          }
          this.trickDraft = {
            trickId: trickOffer.trickId,
            selectedCardUids: [],
            targetSuit: 'espada',
            seal: 'GOLD',
          };
          this.renderTrickDialog();
          if (!this.trickDialog.open) {
            this.trickDialog.showModal();
          }
          break;
        }

        case 'trick-toggle-card': {
          if (!this.trickDraft) {
            break;
          }
          const uid = actionEl.dataset.cardUid;
          if (!uid) {
            break;
          }
          const maxSelectable =
            this.trickDraft.trickId === 'burn_two' ||
            this.trickDraft.trickId === 'change_suit_two'
              ? 2
              : 1;
          let nextSelected = this.trickDraft.selectedCardUids;
          if (nextSelected.includes(uid)) {
            nextSelected = nextSelected.filter((id) => id !== uid);
          } else if (maxSelectable === 1) {
            nextSelected = [uid];
          } else if (nextSelected.length < maxSelectable) {
            nextSelected = [...nextSelected, uid];
          }
          this.trickDraft = {
            ...this.trickDraft,
            selectedCardUids: nextSelected,
          };
          this.renderTrickDialog();
          break;
        }

        case 'trick-set-suit': {
          const suit = actionEl.dataset.suit;
          if (!this.trickDraft || !suit || !isSuit(suit)) {
            break;
          }
          this.trickDraft = { ...this.trickDraft, targetSuit: suit };
          this.renderTrickDialog();
          break;
        }

        case 'trick-set-seal': {
          const seal = actionEl.dataset.seal;
          if (!this.trickDraft || (seal !== 'GOLD' && seal !== 'MARKED')) {
            break;
          }
          this.trickDraft = {
            ...this.trickDraft,
            seal: seal as CardSeal,
          };
          this.renderTrickDialog();
          break;
        }

        case 'trick-confirm': {
          if (!this.trickDraft || this.trickDraft.selectedCardUids.length === 0) {
            break;
          }
          const draft = this.trickDraft;
          if (
            draft.trickId === 'burn_two' &&
            this.run.deck.length - draft.selectedCardUids.length < MIN_DECK_SIZE
          ) {
            break;
          }
          let params: DeckTrickParams;
          switch (draft.trickId) {
            case 'burn_two':
              params = {
                trickId: 'burn_two',
                targetCardUids: draft.selectedCardUids,
              };
              break;
            case 'change_suit_two':
              params = {
                trickId: 'change_suit_two',
                targetCardUids: draft.selectedCardUids,
                targetSuit: draft.targetSuit,
              };
              break;
            case 'apply_seal':
              params = {
                trickId: 'apply_seal',
                targetCardUid: draft.selectedCardUids[0]!,
                seal: draft.seal,
              };
              break;
            case 'duplicate_one':
              params = {
                trickId: 'duplicate_one',
                targetCardUid: draft.selectedCardUids[0]!,
              };
              break;
          }
          const prevChips = this.run.chips;
          this.run = buyDeckTrick(this.run, params);
          this.trickDraft = null;
          this.justBoughtJokerUid = null;
          if (this.trickDialog?.open) {
            this.trickDialog.close();
          }
          this.persistActiveRun();
          this.audio.playShopBuy();
          this.render();
          this.rollShopChips(prevChips, this.run.chips);
          break;
        }

        case 'reroll-shop': {
          const prevChips = this.run.chips;
          this.run = rerollShop(this.run);
          this.justBoughtJokerUid = null;
          this.persistActiveRun();
          this.audio.playShopReroll();
          this.render();
          this.rollShopChips(prevChips, this.run.chips);
          const offersWrap = this.getEl('shop-offers-wrap');
          this.runWaapi(
            offersWrap,
            [
              { opacity: 0.25, transform: 'translate3d(0, 6px, 0)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0)' },
            ],
            { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
          );
          break;
        }

        case 'leave-shop':
          this.run = leaveShop(this.run);
          this.selectedCardUids = [];
          this.inspectedJokerUid = null;
          this.justBoughtJokerUid = null;
          this.meta = {
            ...this.meta,
            highestMesa: Math.max(
              this.meta.highestMesa,
              this.run.stage.definition.mesa,
            ),
          };
          this.persistActiveRun();
          writeMeta(this.meta);
          this.sound.play('card_deal');
          void this.transitionToScreen('table', 'idle');
          break;

        case 'play-again':
          this.startFreshRun();
          break;

        default:
          break;
      }
    } catch (err) {
      if (err instanceof RoguelikeActionError) {
        this.showError(err.message);
      } else {
        this.showError('No se pudo completar la acción.');
      }
    }
  };
}
