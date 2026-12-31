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
  renderDeckDialogInner,
  renderNewRunDialogInner,
  renderRoguelikeMain,
  renderTrickDialogInner,
  type CascadeFrame,
  type CascadeViewState,
  type RoguelikeMeta,
  type TrickModalDraft,
} from './roguelike-view.js';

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

function buildCascadeFrames(
  evaluation: HandEvaluation,
  playedCards: readonly [RoguelikeCard, RoguelikeCard, RoguelikeCard],
): readonly CascadeFrame[] {
  const frames: CascadeFrame[] = [];
  let runningTantos = evaluation.baseTantos;
  let runningMulti = evaluation.baseMulti;

  for (const step of evaluation.steps) {
    switch (step.type) {
      case 'BASE_HAND':
        runningTantos = step.tantosAfter;
        runningMulti = step.multiAfter;
        frames.push({
          caption: `${HAND_CATEGORY_BY_ID[step.category].name} Nv.${step.level}`,
          tantos: runningTantos,
          multi: runningMulti,
          subtotal: null,
          finalScore: null,
          activeCardIndex: null,
          trucoBanner: null,
          chipsNote: null,
        });
        break;
      case 'CARD_STRENGTH': {
        runningTantos = step.tantosAfter;
        runningMulti = step.multiAfter;
        const card = playedCards[step.cardIndex];
        const label = step.nullifiedByBoss
          ? `${card.rank} de Espada → 0 (Jefe)`
          : `${step.retrigger ? '×2 ' : ''}+${step.strengthAdded} fuerza`;
        frames.push({
          caption: label,
          tantos: runningTantos,
          multi: runningMulti,
          subtotal: null,
          finalScore: null,
          activeCardIndex: step.cardIndex,
          trucoBanner: null,
          chipsNote: null,
        });
        break;
      }
      case 'CARD_JOKER':
        runningTantos = step.tantosAfter;
        runningMulti = step.multiAfter;
        frames.push({
          caption: `${JOKER_BY_ID[step.jokerId].name}${
            step.multiFactor !== 1
              ? ` ×${step.multiFactor}`
              : step.multiDelta !== 0
                ? ` +${step.multiDelta}M`
                : ` +${step.tantosDelta}`
          }`,
          tantos: runningTantos,
          multi: runningMulti,
          subtotal: null,
          finalScore: null,
          activeCardIndex: step.cardIndex,
          trucoBanner: null,
          chipsNote: null,
        });
        break;
      case 'GLOBAL_JOKER':
        runningTantos = step.tantosAfter;
        runningMulti = step.multiAfter;
        frames.push({
          caption: `${JOKER_BY_ID[step.jokerId].name}${
            step.multiFactor !== 1 ? ` ×${step.multiFactor}` : ` +${step.multiDelta}M`
          }`,
          tantos: runningTantos,
          multi: runningMulti,
          subtotal: null,
          finalScore: null,
          activeCardIndex: null,
          trucoBanner: null,
          chipsNote: null,
        });
        break;
      case 'BOSS_MODIFIER':
        runningTantos = step.tantosAfter;
        runningMulti = step.multiAfter;
        frames.push({
          caption:
            step.effect === 'HALVE_MULTI'
              ? 'Jefe: Multi ÷ 2'
              : step.effect === 'REPEAT_CATEGORY_ZERO'
                ? 'Jefe: Categoría repetida → 0'
                : 'Jefe: Flor → Envido',
          tantos: runningTantos,
          multi: runningMulti,
          subtotal: step.subtotalAfter ?? null,
          finalScore: null,
          activeCardIndex: null,
          trucoBanner: null,
          chipsNote: null,
        });
        break;
      default:
        break;
    }
  }

  // Final result frame (always shown last)
  const trucoBanner = evaluation.trucoTriggered
    ? evaluation.trucoSucceeded
      ? {
          succeeded: true,
          text: `¡Truco ganado! ${evaluation.subtotal} × 2 = ${evaluation.finalScore} pts`,
        }
      : {
          succeeded: false,
          text: '0 pts — No llegó al 40%',
        }
    : null;

  const chipsNote =
    evaluation.chipsEarned > 0
      ? `+${evaluation.chipsEarned} ficha${evaluation.chipsEarned === 1 ? '' : 's'} ganada${evaluation.chipsEarned === 1 ? '' : 's'}`
      : null;

  frames.push({
    caption: trucoBanner
      ? trucoBanner.succeeded
        ? '¡Querido y ganado!'
        : 'Cantar Truco falló'
      : 'Puntaje final de la bajada',
    tantos: evaluation.finalTantos,
    multi: evaluation.finalMulti,
    subtotal: evaluation.subtotal,
    finalScore: evaluation.finalScore,
    activeCardIndex: null,
    trucoBanner,
    chipsNote,
  });

  // Cap intermediate frames so total cascade stays crisp (~650-900ms).
  if (frames.length <= 6) {
    return frames;
  }
  const head = frames.slice(0, 2);
  const middle = frames.slice(frames.length - 4, frames.length - 1);
  const tail = frames[frames.length - 1]!;
  return [...head, ...middle, tail];
}

export class RoguelikeController {
  private readonly container: HTMLElement;
  private readonly sound: SoundEngine;
  private readonly onExitToMenu: () => void;

  private mountRoot: HTMLElement | null = null;
  private deckDialog: HTMLDialogElement | null = null;
  private trickDialog: HTMLDialogElement | null = null;
  private newRunDialog: HTMLDialogElement | null = null;

  private run: RunState;
  private meta: RoguelikeMeta;
  private runBestHandScore = 0;
  private selectedCardUids: readonly string[] = [];
  private inspectedJokerUid: string | null = null;
  private trickDraft: TrickModalDraft | null = null;
  private cascade: CascadeViewState | null = null;
  private errorMessage: string | null = null;

  private cascadeTimers: number[] = [];
  private errorTimer: number | null = null;
  private disposed = false;

  public constructor(options: RoguelikeControllerOptions) {
    this.container = options.container;
    this.sound = options.sound;
    this.onExitToMenu = options.onExitToMenu;

    this.meta = readMeta();
    const saved = readSavedRun();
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
  }

  public mount(): void {
    this.container.innerHTML = `
      <div class="rl-mount-root"></div>
      <dialog id="rl-deck-dialog" class="rl-dialog" closedby="any" aria-labelledby="rl-deck-dialog-title"></dialog>
      <dialog id="rl-trick-dialog" class="rl-dialog" closedby="any" aria-labelledby="rl-trick-dialog-title"></dialog>
      <dialog id="rl-new-run-dialog" class="rl-dialog" closedby="any" aria-labelledby="rl-new-run-dialog-title"></dialog>
    `;

    this.mountRoot = this.container.querySelector<HTMLElement>('.rl-mount-root');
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
    this.render();
  }

  public dispose(): void {
    this.disposed = true;
    this.clearCascadeTimers();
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
    this.deckDialog = null;
    this.trickDialog = null;
    this.newRunDialog = null;
  }

  private persistActiveRun(): void {
    if (this.run.phase === 'RUN_WON' || this.run.phase === 'RUN_LOST') {
      removeLocalStorageItem(RUN_STORAGE_KEY);
      return;
    }
    writeLocalStorageItem(RUN_STORAGE_KEY, serializeRunState(this.run));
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

  private clearCascadeTimers(): void {
    for (const timerId of this.cascadeTimers) {
      window.clearTimeout(timerId);
    }
    this.cascadeTimers = [];
  }

  private startFreshRun(): void {
    this.clearCascadeTimers();
    this.cascade = null;
    this.selectedCardUids = [];
    this.inspectedJokerUid = null;
    this.trickDraft = null;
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
    this.render();
  }

  private finishCascade(): void {
    this.clearCascadeTimers();
    if (!this.cascade) {
      return;
    }
    this.cascade = null;

    if (this.run.phase === 'AWAITING_DRAW' && this.run.stage.trucoUsedInStage) {
      this.run = drawHand(this.run);
      this.persistActiveRun();
      this.sound.play('card_deal');
    } else if (this.run.phase === 'SHOP' || this.run.phase === 'RUN_WON') {
      this.sound.play('match_win');
    } else if (this.run.phase === 'RUN_LOST') {
      this.sound.play('match_loss');
    }

    this.render();
  }

  private startCascade(
    nextRun: RunState,
    playedCards: readonly [RoguelikeCard, RoguelikeCard, RoguelikeCard],
    prevStageScore: number,
  ): void {
    const evaluation = nextRun.stage.lastEvaluation;
    if (!evaluation) {
      this.render();
      return;
    }

    const frames = buildCascadeFrames(evaluation, playedCards);
    const totalMs = Math.min(880, Math.max(620, frames.length * 145));
    const stepDelay = frames.length > 1 ? totalMs / frames.length : totalMs;

    const firstFrame = frames[0]!;
    this.cascade = {
      evaluation,
      playedCards,
      frame: firstFrame,
      stageScoreDisplay: prevStageScore,
    };
    this.render();

    this.clearCascadeTimers();
    for (let i = 1; i < frames.length; i += 1) {
      const frame = frames[i]!;
      const isLast = i === frames.length - 1;
      const timerId = window.setTimeout(() => {
        if (this.disposed || !this.cascade) {
          return;
        }
        this.cascade = {
          evaluation,
          playedCards,
          frame,
          stageScoreDisplay: isLast
            ? nextRun.stage.score
            : prevStageScore,
        };
        if (isLast && evaluation.trucoTriggered) {
          this.sound.play(evaluation.trucoSucceeded ? 'call_accept' : 'call_reject');
        } else {
          this.sound.play('score_tick', 1);
        }
        this.render();
      }, Math.round(stepDelay * i));
      this.cascadeTimers.push(timerId);
    }

    const endTimerId = window.setTimeout(() => {
      if (!this.disposed) {
        this.finishCascade();
      }
    }, Math.round(totalMs + 260));
    this.cascadeTimers.push(endTimerId);
  }

  private handlePlayHand(): void {
    if (this.cascade || this.selectedCardUids.length !== 3) {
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

    const prevStageScore = this.run.stage.score;
    const nextRun = playHand(this.run, [u0, u1, u2]);
    this.run = nextRun;
    this.selectedCardUids = [];
    this.inspectedJokerUid = null;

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

    this.sound.play('card_play');
    this.startCascade(nextRun, [c0, c1, c2], prevStageScore);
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

  private render(): void {
    if (!this.mountRoot || this.disposed) {
      return;
    }
    this.mountRoot.innerHTML = renderRoguelikeMain({
      title: ROGUELIKE_MODE_TITLE,
      run: this.run,
      meta: this.meta,
      runBestHandScore: this.runBestHandScore,
      selectedCardUids: this.selectedCardUids,
      inspectedJokerUid: this.inspectedJokerUid,
      cascade: this.cascade,
      errorMessage: this.errorMessage,
    });
  }

  private handleClick = (event: MouseEvent): void => {
    // Synchronously unlock Web Audio on every explicit click gesture (Safari iOS).
    this.sound.unlock();

    const target = event.target as HTMLElement | null;
    const actionEl = target?.closest<HTMLElement>('[data-rl-action]');
    if (!actionEl || actionEl.hasAttribute('disabled')) {
      return;
    }
    const action = actionEl.dataset.rlAction;
    if (!action) {
      return;
    }

    try {
      switch (action) {
        case 'back-menu':
          this.persistActiveRun();
          this.onExitToMenu();
          break;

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

        case 'call-truco': {
          this.run = drawHand(callTruco(this.run));
          this.selectedCardUids = [];
          this.persistActiveRun();
          this.sound.play('call_accent');
          this.sound.play('card_deal');
          this.render();
          break;
        }

        case 'draw-hand': {
          this.run = drawHand(this.run);
          this.selectedCardUids = [];
          this.persistActiveRun();
          this.sound.play('card_deal');
          this.render();
          break;
        }

        case 'toggle-card': {
          if (this.cascade || this.run.phase !== 'PLAYING') {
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
          this.render();
          break;
        }

        case 'discard': {
          if (this.cascade || this.selectedCardUids.length === 0) {
            break;
          }
          this.run = discardCards(this.run, this.selectedCardUids);
          this.selectedCardUids = [];
          this.persistActiveRun();
          this.sound.play('card_deal');
          this.render();
          break;
        }

        case 'play-hand':
          this.handlePlayHand();
          break;

        case 'skip-cascade':
          this.finishCascade();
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
          this.run = sellJoker(this.run, jokerUid);
          this.inspectedJokerUid = null;
          this.persistActiveRun();
          this.sound.play('score_tick', 1);
          this.render();
          break;
        }

        case 'buy-joker': {
          const idx = Number(actionEl.dataset.offerIndex);
          if (!Number.isInteger(idx)) {
            break;
          }
          this.run = buyJoker(this.run, idx);
          this.persistActiveRun();
          this.sound.play('score_tick', 2);
          this.render();
          break;
        }

        case 'buy-upgrade':
          this.run = buyHandUpgrade(this.run);
          this.persistActiveRun();
          this.sound.play('call_accent');
          this.render();
          break;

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
          this.run = buyDeckTrick(this.run, params);
          this.trickDraft = null;
          if (this.trickDialog?.open) {
            this.trickDialog.close();
          }
          this.persistActiveRun();
          this.sound.play('call_accent');
          this.render();
          break;
        }

        case 'reroll-shop':
          this.run = rerollShop(this.run);
          this.persistActiveRun();
          this.sound.play('card_deal');
          this.render();
          break;

        case 'leave-shop':
          this.run = leaveShop(this.run);
          this.selectedCardUids = [];
          this.inspectedJokerUid = null;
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
          this.render();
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
