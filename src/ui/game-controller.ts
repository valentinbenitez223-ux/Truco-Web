import {
  Action,
  applyAction,
  createMatch,
  createMulberry32,
  DEFAULT_RULES_CONFIG,
  DomainEvent,
  MatchState,
  PlayerObservation,
  RulesConfig,
  toPlayerObservation,
} from '../engine/index.js';
import {
  AiWorkerClient,
  getDifficultySpec,
  getPersonalitySpec,
  toPublicAiEvents,
} from '../ai/index.js';
import {
  BotSpeed,
  DifficultyId,
  PersonalityId,
  PublicAiEvent,
} from '../ai/types.js';
import { formatDomainEvents } from './event-formatter.js';
import { renderMatchOverView } from './match-over-view.js';
import { renderModal } from './modals.js';
import { renderSetupView } from './setup-view.js';
import { renderTableView } from './table-view.js';
import {
  ActiveModal,
  EventLogEntry,
  HandScoreBreakdown,
  MatchScoreBreakdown,
  ScreenId,
  SpeechBubble,
  UiSettings,
} from './types.js';

export interface ControllerOptions {
  readonly initialSeed: number | null;
  readonly initialSpeed: BotSpeed;
  readonly initialDifficulty: DifficultyId;
  readonly initialPersonality: PersonalityId;
}

function createEmptyHandBreakdown(): HandScoreBreakdown {
  return {
    flor: [0, 0],
    envido: [0, 0],
    truco: [0, 0],
    mazo: [0, 0],
    hand: [0, 0],
    details: [],
  };
}

function createEmptyMatchBreakdown(): MatchScoreBreakdown {
  return {
    flor: [0, 0],
    envido: [0, 0],
    truco: [0, 0],
    mazo: [0, 0],
    hand: [0, 0],
    handsPlayed: 1,
  };
}

function randomSeed32(): number {
  return (Math.floor(Math.random() * 0xffffffff) >>> 0) || 1;
}

export class GameController {
  private readonly root: HTMLElement;
  private readonly screenRoot: HTMLElement;
  private readonly modalRoot: HTMLElement;
  private readonly liveAnnouncer: HTMLElement;

  private readonly seedOverride: number | null;
  private lastUsedSeed: number | null = null;

  private config: RulesConfig = { ...DEFAULT_RULES_CONFIG };
  private settings: UiSettings;
  private screen: ScreenId = 'setup';
  private activeModal: ActiveModal = 'none';
  private focusBeforeModal: HTMLElement | null = null;

  private matchState: MatchState | null = null;
  private readonly aiClient: AiWorkerClient;
  private aiTurnCounter = 0;
  private aiDelayRng: () => number = createMulberry32(1);
  private publicMatchEvents: PublicAiEvent[] = [];
  private botTimerId: number | null = null;
  private bubbleTimerId: number | null = null;
  private turnGeneration = 0;

  private eventSeq = { value: 0 };
  private eventLogs: EventLogEntry[] = [];
  private oppBubble: SpeechBubble | null = null;
  private playerBubble: SpeechBubble | null = null;
  private handBreakdown: HandScoreBreakdown = createEmptyHandBreakdown();
  private matchBreakdown: MatchScoreBreakdown = createEmptyMatchBreakdown();

  public constructor(root: HTMLElement, options: ControllerOptions) {
    this.root = root;
    this.seedOverride = options.initialSeed;
    this.aiClient = new AiWorkerClient();
    this.settings = {
      highContrast: false,
      speed: options.initialSpeed,
      difficulty: options.initialDifficulty,
      personality: options.initialPersonality,
    };

    this.root.innerHTML = `
      <div class="app-shell">
        <div id="screen-root" class="screen-root"></div>
        <div id="modal-root" class="modal-root"></div>
        <div
          id="live-announcer"
          data-testid="live-announcer"
          role="status"
          aria-live="polite"
          aria-atomic="true"
          class="sr-only"
        ></div>
      </div>
    `;

    this.screenRoot = this.root.querySelector('#screen-root')!;
    this.modalRoot = this.root.querySelector('#modal-root')!;
    this.liveAnnouncer = this.root.querySelector('#live-announcer')!;

    this.applyThemeAttribute();
    window.addEventListener('keydown', this.handleKeyDown);
    this.render();
  }

  private applyThemeAttribute(): void {
    document.documentElement.dataset.contrast = this.settings.highContrast ? 'high' : 'normal';
  }

  private clearTimers(): void {
    this.aiClient.cancelPending();
    if (this.botTimerId !== null) {
      window.clearTimeout(this.botTimerId);
      this.botTimerId = null;
    }
    if (this.bubbleTimerId !== null) {
      window.clearTimeout(this.bubbleTimerId);
      this.bubbleTimerId = null;
    }
  }

  private nextMatchSeed(): number {
    if (this.seedOverride !== null) {
      if (this.lastUsedSeed === null) {
        this.lastUsedSeed = this.seedOverride >>> 0;
      } else {
        this.lastUsedSeed = (this.lastUsedSeed + 1) >>> 0;
      }
      return this.lastUsedSeed;
    }
    const s = randomSeed32();
    this.lastUsedSeed = s;
    return s;
  }

  private startNewMatch(): void {
    this.clearTimers();
    this.turnGeneration += 1;

    const seed = this.nextMatchSeed();
    const { state, events } = createMatch({ ...this.config, playerCount: 2 }, seed);
    this.matchState = state;
    this.aiTurnCounter = 0;
    this.aiDelayRng = createMulberry32((seed ^ 0x9e3779b9) >>> 0);
    this.publicMatchEvents = [];

    this.screen = 'table';
    this.activeModal = 'none';
    this.eventLogs = [];
    this.oppBubble = null;
    this.playerBubble = null;
    this.handBreakdown = createEmptyHandBreakdown();
    this.matchBreakdown = createEmptyMatchBreakdown();

    this.ingestEvents(events, state.handNumber);
    this.render();
    this.scheduleBotIfNeeded();
  }

  private backToMenu(): void {
    this.clearTimers();
    this.turnGeneration += 1;
    this.matchState = null;
    this.publicMatchEvents = [];
    this.activeModal = 'none';
    this.screen = 'setup';
    this.render();
  }

  private dispatchAction(action: Action): void {
    if (!this.matchState || this.matchState.phase === 'MATCH_OVER') {
      return;
    }

    const prevHandNumber = this.matchState.handNumber;
    const result = applyAction(this.matchState, action);
    this.matchState = result.state;

    if (action.type === 'START_NEXT_HAND') {
      this.handBreakdown = createEmptyHandBreakdown();
      this.oppBubble = null;
      this.playerBubble = null;
      this.matchBreakdown = {
        ...this.matchBreakdown,
        handsPlayed: this.matchBreakdown.handsPlayed + 1,
      };
    }

    const handForEvents =
      action.type === 'START_NEXT_HAND' ? result.state.handNumber : prevHandNumber;
    this.ingestEvents(result.events, handForEvents);

    if (result.state.phase === 'MATCH_OVER') {
      this.clearTimers();
      this.turnGeneration += 1;
      this.activeModal = 'none';
      this.screen = 'match_over';
    }

    this.render();
    this.scheduleBotIfNeeded();
  }

  private ingestEvents(events: readonly DomainEvent[], handNumber: number): void {
    const sanitized = toPublicAiEvents(events);
    if (sanitized.length > 0) {
      this.publicMatchEvents.push(...sanitized);
    }

    const formatted = formatDomainEvents(events, handNumber, this.eventSeq);
    if (formatted.logEntries.length > 0) {
      this.eventLogs = [...this.eventLogs, ...formatted.logEntries];
    }

    for (const bubble of formatted.bubbles) {
      if (bubble.seatId === 1) {
        this.oppBubble = bubble;
      } else {
        this.playerBubble = bubble;
      }
    }

    if (formatted.bubbles.length > 0) {
      if (this.bubbleTimerId !== null) {
        window.clearTimeout(this.bubbleTimerId);
      }
      const gen = this.turnGeneration;
      this.bubbleTimerId = window.setTimeout(() => {
        if (gen !== this.turnGeneration || !this.matchState) {
          return;
        }
        const phase = this.matchState.phase;
        if (phase === 'PLAYING' || phase === 'HAND_OVER') {
          this.oppBubble = null;
          this.playerBubble = null;
          this.render();
        }
      }, 2400);
    }

    for (const event of events) {
      if (event.type === 'POINTS_AWARDED') {
        const teamIdx = event.teamId;
        const who = teamIdx === 0 ? 'Vos' : 'IA';
        const reasonLabel = this.getReasonLabel(event.reason);
        this.handBreakdown.details.push(`${reasonLabel}: +${event.points} para ${who}`);

        switch (event.reason) {
          case 'FLOR':
            this.handBreakdown.flor[teamIdx] += event.points;
            this.matchBreakdown.flor[teamIdx] += event.points;
            break;
          case 'ENVIDO':
            this.handBreakdown.envido[teamIdx] += event.points;
            this.matchBreakdown.envido[teamIdx] += event.points;
            break;
          case 'TRUCO':
            this.handBreakdown.truco[teamIdx] += event.points;
            this.matchBreakdown.truco[teamIdx] += event.points;
            break;
          case 'MAZO':
            this.handBreakdown.mazo[teamIdx] += event.points;
            this.matchBreakdown.mazo[teamIdx] += event.points;
            break;
          case 'HAND':
            this.handBreakdown.hand[teamIdx] += event.points;
            this.matchBreakdown.hand[teamIdx] += event.points;
            break;
        }
      }
    }

    if (formatted.liveAnnouncements.length > 0) {
      this.announce(formatted.liveAnnouncements.join(' '));
    }
  }

  private getReasonLabel(reason: 'FLOR' | 'ENVIDO' | 'TRUCO' | 'MAZO' | 'HAND'): string {
    switch (reason) {
      case 'FLOR':
        return 'Flor';
      case 'ENVIDO':
        return 'Envido';
      case 'TRUCO':
        return 'Truco rechazado';
      case 'MAZO':
        return 'Al mazo';
      case 'HAND':
        return 'Bazas';
    }
  }

  private announce(message: string): void {
    this.liveAnnouncer.textContent = '';
    window.requestAnimationFrame(() => {
      this.liveAnnouncer.textContent = message;
    });
  }

  private nextCosmeticDelayMs(): number {
    if (this.settings.speed === 'fast') {
      return 200;
    }
    return Math.round(550 + this.aiDelayRng() * 450);
  }

  private getRivalLabel(): string {
    const diffName = getDifficultySpec(this.settings.difficulty).shortLabel;
    const persName = getPersonalitySpec(this.settings.personality).name;
    return `IA · ${diffName} (${persName})`;
  }

  private scheduleBotIfNeeded(): void {
    if (!this.matchState) {
      return;
    }
    if (this.matchState.activeSeatId !== 1) {
      return;
    }
    if (this.matchState.phase === 'HAND_OVER' || this.matchState.phase === 'MATCH_OVER') {
      return;
    }

    if (this.botTimerId !== null) {
      window.clearTimeout(this.botTimerId);
      this.botTimerId = null;
    }

    const gen = this.turnGeneration;
    this.aiTurnCounter += 1;
    const baseSeed = this.lastUsedSeed ?? 1;
    const turnSeed = (baseSeed ^ Math.imul(this.aiTurnCounter, 0x9e3779b9)) >>> 0;
    const targetDelayMs = this.nextCosmeticDelayMs();
    const botObservation: PlayerObservation = toPlayerObservation(this.matchState, 1);
    const aiConfig = {
      difficulty: this.settings.difficulty,
      personality: this.settings.personality,
    };
    const historySnapshot = this.publicMatchEvents.slice();

    void this.aiClient
      .decide(botObservation, aiConfig, historySnapshot, turnSeed)
      .then((result) => {
        if (!result || gen !== this.turnGeneration || !this.matchState) {
          return;
        }
        if (this.matchState.activeSeatId !== 1) {
          return;
        }
        const remainingWait = Math.max(0, Math.round(targetDelayMs - result.elapsedMs));
        if (remainingWait === 0) {
          this.dispatchAction(result.action);
          return;
        }
        this.botTimerId = window.setTimeout(() => {
          this.botTimerId = null;
          if (gen !== this.turnGeneration || !this.matchState) {
            return;
          }
          if (this.matchState.activeSeatId !== 1) {
            return;
          }
          this.dispatchAction(result.action);
        }, remainingWait);
      });
  }

  private openModal(modal: ActiveModal): void {
    if (this.activeModal === 'none') {
      this.focusBeforeModal = document.activeElement as HTMLElement | null;
    }
    this.activeModal = modal;
    this.renderModalLayer();
  }

  private closeModal(): void {
    if (this.activeModal === 'none') {
      return;
    }
    this.activeModal = 'none';
    this.renderModalLayer();
    const target = this.focusBeforeModal;
    this.focusBeforeModal = null;
    if (target && target.isConnected && target !== document.body) {
      target.focus();
      return;
    }
    const fallback = this.screenRoot.querySelector<HTMLElement>('button:not([disabled])');
    fallback?.focus();
  }

  private handleKeyDown = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }

    const target = event.target as HTMLElement | null;
    const isInputTarget =
      target !== null &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'SELECT' ||
        target.tagName === 'TEXTAREA');

    if (this.activeModal !== 'none') {
      if (event.key === 'Escape') {
        event.preventDefault();
        this.closeModal();
      } else if ((event.key === 'h' || event.key === 'H') && this.activeModal === 'help') {
        event.preventDefault();
        this.closeModal();
      }
      return;
    }

    if (isInputTarget) {
      return;
    }

    if (event.key === 'h' || event.key === 'H') {
      event.preventDefault();
      this.openModal('help');
      return;
    }

    if (this.screen !== 'table' || !this.matchState) {
      return;
    }

    const obs = toPlayerObservation(this.matchState, 0);
    const legal = obs.legalActions;

    if (obs.phase === 'HAND_OVER' && (event.key === 'Enter' || event.key === ' ')) {
      const nextBtn = this.screenRoot.querySelector('[data-testid="next-hand-btn"]');
      if (document.activeElement === nextBtn) {
        return;
      }
      event.preventDefault();
      this.dispatchAction({ type: 'START_NEXT_HAND' });
      return;
    }

    const key = event.key.toLowerCase();

    if (key === '1' || key === '2' || key === '3') {
      const idx = Number.parseInt(key, 10) - 1;
      const card = obs.myHand[idx];
      if (!card) {
        return;
      }
      const playAction = legal.find(
        (a): a is Extract<Action, { type: 'PLAY_CARD' }> =>
          a.type === 'PLAY_CARD' && a.cardId === card.id,
      );
      if (playAction) {
        event.preventDefault();
        this.dispatchAction(playAction);
      }
      return;
    }

    const findByTypes = (types: readonly Action['type'][]): Action | undefined =>
      legal.find((a) => types.includes(a.type));

    let chosen: Action | undefined;
    switch (key) {
      case 'e':
        chosen = findByTypes(['CALL_ENVIDO']);
        break;
      case 'r':
        chosen = findByTypes(['CALL_REAL_ENVIDO']);
        break;
      case 'f':
        chosen = findByTypes(['CALL_FALTA_ENVIDO', 'CONTRAFLOR_RESTO']);
        break;
      case 'l':
        chosen = findByTypes(['DECLARE_FLOR']);
        break;
      case 'c':
        chosen = findByTypes(['CONTRAFLOR']);
        break;
      case 't':
        chosen = findByTypes(['CALL_TRUCO', 'CALL_RETRUCO', 'CALL_VALE_CUATRO']);
        break;
      case 'q':
        chosen = findByTypes(['ACCEPT_ENVIDO', 'ACCEPT_TRUCO', 'CON_FLOR_QUIERO']);
        break;
      case 'n':
        chosen = findByTypes(['REJECT_ENVIDO', 'REJECT_TRUCO', 'CON_FLOR_ME_ACHICO']);
        break;
      case 'm': {
        const hasRejectTruco = legal.some((a) => a.type === 'REJECT_TRUCO');
        const hasMazo = legal.some((a) => a.type === 'GO_TO_MAZO');
        if (hasMazo && !hasRejectTruco) {
          event.preventDefault();
          this.openModal('mazo_confirm');
        }
        return;
      }
    }

    if (chosen) {
      event.preventDefault();
      this.dispatchAction(chosen);
    }
  };

  private renderModalLayer(): void {
    const obs = this.matchState ? toPlayerObservation(this.matchState, 0) : null;
    renderModal(this.modalRoot, this.activeModal, this.settings, obs, this.eventLogs, {
      onClose: () => this.closeModal(),
      onToggleHighContrast: () => {
        this.settings = { ...this.settings, highContrast: !this.settings.highContrast };
        this.applyThemeAttribute();
        this.render();
      },
      onChangeSpeed: (speed) => {
        this.settings = { ...this.settings, speed };
        this.render();
      },
      onRestartMatch: () => {
        this.startNewMatch();
      },
      onBackToMenu: () => {
        this.backToMenu();
      },
      onConfirmMazo: () => {
        this.activeModal = 'none';
        if (this.matchState) {
          const obsNow = toPlayerObservation(this.matchState, 0);
          const mazoAction = obsNow.legalActions.find((a) => a.type === 'GO_TO_MAZO');
          if (mazoAction) {
            this.dispatchAction(mazoAction);
            return;
          }
        }
        this.renderModalLayer();
      },
    });
  }

  private render(): void {
    if (this.screen === 'setup') {
      renderSetupView(this.screenRoot, this.config, this.settings, {
        onUpdateConfig: (patch) => {
          this.config = { ...this.config, ...patch };
          this.render();
        },
        onChangeSpeed: (speed) => {
          this.settings = { ...this.settings, speed };
          this.render();
        },
        onChangeDifficulty: (difficulty) => {
          this.settings = { ...this.settings, difficulty };
          this.render();
        },
        onChangePersonality: (personality) => {
          this.settings = { ...this.settings, personality };
          this.render();
        },
        onToggleHighContrast: () => {
          this.settings = { ...this.settings, highContrast: !this.settings.highContrast };
          this.applyThemeAttribute();
          this.render();
        },
        onOpenHelp: () => this.openModal('help'),
        onStartMatch: () => this.startNewMatch(),
      });
    } else if (this.screen === 'table' && this.matchState) {
      const obs = toPlayerObservation(this.matchState, 0);
      renderTableView(
        this.screenRoot,
        obs,
        this.eventLogs,
        this.handBreakdown,
        this.oppBubble,
        this.playerBubble,
        this.getRivalLabel(),
        this.aiClient.getRuntimeMode(),
        {
          onAction: (action) => this.dispatchAction(action),
          onOpenMazoConfirm: () => this.openModal('mazo_confirm'),
          onOpenHelp: () => this.openModal('help'),
          onOpenSettings: () => this.openModal('settings'),
          onOpenScoreboard: () => this.openModal('scoreboard'),
        },
      );
    } else if (this.screen === 'match_over' && this.matchState) {
      const obs = toPlayerObservation(this.matchState, 0);
      renderMatchOverView(this.screenRoot, obs, this.matchBreakdown, {
        onRematch: () => this.startNewMatch(),
        onBackToMenu: () => this.backToMenu(),
      });
    }

    this.renderModalLayer();
  }
}
