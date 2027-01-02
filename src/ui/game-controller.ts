import {
  Action,
  DEFAULT_RULES_CONFIG,
  DomainEvent,
  getTrucoStrength,
  MatchState,
  PlayerObservation,
  RulesConfig,
  SeatId,
  TrickState,
} from '../engine/index.js';
import {
  BotSpeed,
  computePartnerInitialSignals,
  DifficultyId,
  getDifficultySpec,
  getPersonalitySpec,
  isDifficultyId,
  isPersonalityId,
  PERSONALITY_ORDER,
  PersonalityId,
  PublicAiEvent,
  TEAM_SIGNAL_SPECS,
  TeamSignalId,
  toPublicAiEvents,
} from '../ai/public-meta.js';
import { AiWorkerClient } from '../ai/worker-client.js';
import { SoundEngine } from '../audio/sound-engine.js';
import {
  ActiveMatchContext,
  applyFirstRoundSecondChance,
  CompetitivePostMatchReport,
  createInitialLeagueState,
  createTournament,
  getCurrentHumanTournamentMatch,
  getHumanParticipant,
  getParticipantById,
  LeagueState,
  pickRankedOpponent,
  recordPlayerTournamentMatch,
  recordRankedMatchResult,
  simulateRemainingTournament,
  TournamentSize,
  TournamentState,
  updateHumanDisplayName,
} from '../competition/index.js';
import type { AdUiStateSnapshot } from '../ads/types.js';
import type { AppEventBus, AppMatchMode } from '../events/app-events.js';
import { createNoopPwaController, PwaController } from '../pwa/register-sw.js';
import {
  ActiveMatchSnapshot,
  clearActiveMatchSnapshot,
  computePlayerPointsByCategory,
  createEmptyStats,
  exportBackupJson,
  importBackupJson,
  isValidActiveMatchSnapshot,
  loadActiveTournament,
  loadMatchHistory,
  loadOrCreateLeagueState,
  MatchHistoryEntry,
  recordFinishedMatch,
  saveActiveMatchSnapshot,
  saveActiveTournament,
  saveLeagueState,
  savePreferences,
  SnapshotTeamSignal,
  StatsSummary,
  STORAGE_SCHEMA_VERSION,
  triggerBackupDownload,
  TrucoStorageAdapter,
  UserPreferences,
} from '../storage/index.js';
import {
  ActionDispatchResult,
  LocalMatchTransport,
  MatchTransport,
  TransportUpdate,
} from '../transport/index.js';
import {
  TUTORIAL_RIVAL_NAME,
  TutorialController,
} from '../tutorial/index.js';
import {
  animateBubbleFadeOutElement,
  cancelActiveAnimations,
  capturePreRenderRects,
  runPostRenderAnimations,
} from './animations.js';
import {
  AmbientMoment,
  BanterSessionState,
  BotPacingResult,
  CallFlavorCategory,
  computeBotPacingDelay,
  createInitialBanterState,
  pickAmbientBanterLine,
  pickCallFlavorLine,
  pickCompetitiveClosingQuote,
  pickCompetitiveGreeting,
  pickThinkingMurmur,
  readBanterPreference,
  stepBanterCooldown,
  writeBanterPreference,
} from './banter.js';
import { renderSharedSvgDefs } from './card-svg.js';
import {
  formatDomainEvents,
  getSeatActorName,
  resolveRivalDisplayName,
} from './event-formatter.js';
import type { OnlineBotMatchLaunchInfo } from '../transport/competition-protocol.js';
import { OnlineMatchOverInfo, renderMatchOverView } from './match-over-view.js';
import { isCriticalMazo, renderModal } from './modals.js';
import {
  hasSupabaseEnvConfigured,
  readSavedOnlineCompetition,
  readSavedOnlineRoomSession,
} from './online-url.js';
import {
  getOpposingViewerTeamId,
  getSeatAtRelativeOffset,
  getTableSeatLayout,
  getViewerTeamId,
} from './perspective.js';
import { renderPwaOverlays } from './pwa-ui.js';
import type { ScorerState } from './scorer-view.js';
import {
  readQuickPersonalityPreference,
  writeQuickPersonalityPreference,
} from './setup-components.js';
import {
  renderMainMenuView,
  renderRankedView,
  renderSettingsView,
  renderTournamentsView,
  TournamentConfirmState,
} from './setup-view.js';
import {
  OnlineTableUiState,
  patchTableMazoButton,
  patchTableMuteButton,
  patchTableOfflineBadge,
  patchTableSignalsPopover,
  patchTableThinkingIndicator,
  renderTableView,
  SeatBubblesMap,
  TableCompetitiveInfo,
  TeamTableUiState,
} from './table-view.js';

type LearnViewModule = typeof import('./learn-view.js');
type TournamentViewModule = typeof import('./tournament-view.js');
type ScorerViewModule = typeof import('./scorer-view.js');
type StatsModalModule = typeof import('./stats-modal.js');
type OnlineSessionModule = typeof import('./online-session.js');
type OnlineSessionControllerInstance = InstanceType<OnlineSessionModule['OnlineSessionController']>;
type RoguelikeControllerModule = typeof import('./roguelike-controller.js');
type RoguelikeControllerInstance = InstanceType<RoguelikeControllerModule['RoguelikeController']>;

import {
  AcademyTab,
  ActiveModal,
  AnimationCue,
  BackupFeedback,
  CalloutCue,
  EventLogEntry,
  HandScoreBreakdown,
  MatchScoreBreakdown,
  OpponentThinkingState,
  QuickPersonalityMode,
  RulesSubTab,
  ScreenId,
  ShowdownBannerState,
  SpeechBubble,
  TableAnimationHints,
  UiSettings,
} from './types.js';

export interface UrlSetupOverrides {
  readonly initialSeed: number | null;
  readonly initialSpeed: BotSpeed | null;
  readonly initialDifficulty: DifficultyId | null;
  readonly initialPersonality: PersonalityId | null;
  readonly initialSalaCode?: string | null;
  readonly initialTorneoCode?: string | null;
  readonly initialLigaCode?: string | null;
}

export interface GameAdBridge {
  onMatchOverTransition(isQuickPve: boolean): void;
  getTournamentSecondChanceOffer(
    tournament: TournamentState,
  ): { readonly available: boolean; readonly isFreeRescue: boolean } | null;
  requestTournamentSecondChance(): Promise<boolean>;
  getCosmeticOffer(): {
    readonly available: boolean;
    readonly offerLabel: string;
    readonly activeLabel: string | null;
    readonly remainingMinutes: number;
  } | null;
  requestCosmeticUnlock(): Promise<boolean>;
  onOfferShown?(placement: string, format?: 'interstitial' | 'rewarded'): void;
}

export interface ControllerOptions {
  readonly storage: TrucoStorageAdapter;
  readonly sound: SoundEngine;
  readonly pwa?: PwaController;
  readonly eventBus?: AppEventBus;
  readonly adBridge?: GameAdBridge;
  readonly resolveQuickPveMatchAi?: (
    selectedDifficulty: DifficultyId,
    selectedPersonality: PersonalityId,
  ) => { readonly difficulty: DifficultyId; readonly personality: PersonalityId };
  readonly transport?: MatchTransport;
  readonly initialPreferences: UserPreferences;
  readonly initialStats: StatsSummary;
  readonly initialHistory: readonly MatchHistoryEntry[];
  readonly initialActiveMatch: ActiveMatchSnapshot | null;
  readonly initialLeague?: LeagueState;
  readonly initialTournament?: TournamentState | null;
  readonly urlOverrides: UrlSetupOverrides;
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
  return Math.floor(Math.random() * 0xffffffff) >>> 0 || 1;
}

function generateMatchId(seed: number): string {
  const ts = Date.now().toString(36);
  const rand = Math.floor(Math.random() * 0xffffff)
    .toString(36)
    .padStart(4, '0');
  return `m_${ts}_${(seed >>> 0).toString(36)}_${rand}`;
}

const ACTIVE_ONLINE_BOT_MATCH_STORAGE_KEY = 'truco_active_online_bot_match';
const ONLINE_BOT_MATCH_SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1000;

interface PersistedOnlineBotMatchSnapshot {
  readonly schemaVersion: typeof STORAGE_SCHEMA_VERSION;
  readonly launch: OnlineBotMatchLaunchInfo;
  readonly snapshot: ActiveMatchSnapshot;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidOnlineBotMatchLaunchInfo(raw: unknown): raw is OnlineBotMatchLaunchInfo {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return false;
  }
  const rec = raw as Record<string, unknown>;
  if (
    !isNonEmptyString(rec.matchId) ||
    !isNonEmptyString(rec.competitionId) ||
    (rec.competitionKind !== 'tournament' && rec.competitionKind !== 'league') ||
    !isNonEmptyString(rec.competitionName) ||
    !isNonEmptyString(rec.roundLabel) ||
    (rec.targetScore !== 15 && rec.targetScore !== 30) ||
    typeof rec.withFlor !== 'boolean'
  ) {
    return false;
  }
  if (typeof rec.bot !== 'object' || rec.bot === null || Array.isArray(rec.bot)) {
    return false;
  }
  const bot = rec.bot as Record<string, unknown>;
  return (
    isNonEmptyString(bot.participantId) &&
    isNonEmptyString(bot.botId) &&
    isNonEmptyString(bot.displayName) &&
    typeof bot.difficulty === 'string' &&
    isDifficultyId(bot.difficulty) &&
    typeof bot.personality === 'string' &&
    isPersonalityId(bot.personality) &&
    typeof bot.elo === 'number' &&
    Number.isFinite(bot.elo)
  );
}

function clearPersistedOnlineBotMatch(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(ACTIVE_ONLINE_BOT_MATCH_STORAGE_KEY);
    }
  } catch {
    // Tolerate Safari Private / storage access errors cleanly
  }
}

function writePersistedOnlineBotMatch(payload: PersistedOnlineBotMatchSnapshot): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(ACTIVE_ONLINE_BOT_MATCH_STORAGE_KEY, JSON.stringify(payload));
    }
  } catch {
    // Tolerate Safari Private / quota errors cleanly
  }
}

function readPersistedOnlineBotMatch(): PersistedOnlineBotMatchSnapshot | null {
  try {
    if (typeof localStorage === 'undefined') {
      return null;
    }
    const rawText = localStorage.getItem(ACTIVE_ONLINE_BOT_MATCH_STORAGE_KEY);
    if (!rawText) {
      return null;
    }
    const parsed = JSON.parse(rawText) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      clearPersistedOnlineBotMatch();
      return null;
    }
    const rec = parsed as Record<string, unknown>;
    if (
      rec.schemaVersion !== STORAGE_SCHEMA_VERSION ||
      !isValidOnlineBotMatchLaunchInfo(rec.launch) ||
      !isValidActiveMatchSnapshot(rec.snapshot) ||
      !rec.snapshot.wasInTable ||
      rec.snapshot.matchState.phase === 'MATCH_OVER' ||
      Date.now() - rec.snapshot.savedAt > ONLINE_BOT_MATCH_SNAPSHOT_TTL_MS
    ) {
      clearPersistedOnlineBotMatch();
      return null;
    }
    return {
      schemaVersion: STORAGE_SCHEMA_VERSION,
      launch: rec.launch,
      snapshot: rec.snapshot,
    };
  } catch {
    clearPersistedOnlineBotMatch();
    return null;
  }
}

interface ShowdownBeat {
  readonly oppBubble: SpeechBubble | null;
  readonly playerBubble: SpeechBubble | null;
  readonly seatBubbles?: SeatBubblesMap;
  readonly summaryBanner: ShowdownBannerState | null;
  readonly callout: CalloutCue | null;
  readonly showNewScore: boolean;
  readonly awardSoundPoints: number;
  readonly durationMs: number;
}

interface ActiveShowdownSequence {
  readonly beats: readonly ShowdownBeat[];
  beatIndex: number;
  readonly prevScores: readonly [number, number];
  awardSoundPlayed: boolean;
}

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}

export class GameController {
  private readonly root: HTMLElement;
  private readonly screenRoot: HTMLElement;
  private readonly modalRoot: HTMLElement;
  private readonly pwaRoot: HTMLElement;
  private readonly commsRoot: HTMLElement;
  private readonly liveAnnouncer: HTMLElement;

  private readonly storage: TrucoStorageAdapter;
  private readonly sound: SoundEngine;
  private readonly pwa: PwaController;
  private readonly eventBus: AppEventBus | null;
  private readonly adBridge: GameAdBridge | null;
  private adOfferBusy = false;
  private lastNotifiedAdOfferKey: string | null = null;
  private readonly resolveQuickPveMatchAi: ControllerOptions['resolveQuickPveMatchAi'];
  private lastEmittedMatchEndKey: string | null = null;
  private readonly defaultLocalTransport: LocalMatchTransport | null;
  private activeTransport: MatchTransport;
  private transportUnsubscribe: (() => void) | null = null;
  private actionDispatchInFlight = false;
  private isHandlingLocalDispatch = false;
  private lastObservedState: PlayerObservation | null = null;

  private pwaUnsubscribe: (() => void) | null = null;
  private offlineToastTimerId: number | null = null;
  private prevIsOffline = false;
  private prevCanPromptInstall = false;
  private readonly seedOverride: number | null;
  private lastUsedSeed: number | null = null;

  private config: RulesConfig;
  private settings: UiSettings;
  private screen: ScreenId = 'setup';
  private returnScreen: ScreenId = 'setup';
  private returnToQuickModal = false;
  private quickMatchTargetScore: 15 | 30;
  private quickMatchWithFlor: boolean;
  private quickMatchPlayerCount: 2 | 4 | 6 = 2;
  private activeModal: ActiveModal = 'none';
  private profileStack: string[] = [];
  private focusBeforeModal: HTMLElement | null = null;

  private stats: StatsSummary;
  private matchHistory: MatchHistoryEntry[];
  private backupFeedback: BackupFeedback = null;
  private pausedMatch: ActiveMatchSnapshot | null = null;

  // Competitive state (League + Tournament)
  private league: LeagueState;
  private activeTournament: TournamentState | null;
  private tournamentDraftSize: TournamentSize = 8;
  private tournamentConfirmState: TournamentConfirmState = 'none';
  private selectedBracketRound = 0;
  private selectedBracketMatchId: string | null = null;
  private activeMatchContext: ActiveMatchContext = { mode: 'quick' };
  private matchAiConfig: { readonly difficulty: DifficultyId; readonly personality: PersonalityId };
  private lastCompetitiveReport: CompetitivePostMatchReport | null = null;
  private competitionSaved = true;

  private currentMatchId: string | null = null;
  private matchStartedAt = 0;
  private readonly aiClient: AiWorkerClient;
  private aiTurnCounter = 0;
  private botRngState = 1;
  private publicMatchEvents: PublicAiEvent[] = [];
  private botTimerId: number | null = null;
  private bubbleTimerId: number | null = null;
  private bubbleExitTimerId: number | null = null;
  private exitingOppBubbleSeq: number | null = null;
  private exitingPlayerBubbleSeq: number | null = null;
  private turnGeneration = 0;

  private banterState: BanterSessionState = createInitialBanterState(1);
  private opponentThinking: OpponentThinkingState = { active: false, text: null };
  private pendingBotPacing: BotPacingResult | null = null;
  private hadRecentCallOrReveal = false;
  private nextCardWasDragged = false;
  private handOverEnteredAt = 0;
  private mazoConfirmArmed = false;
  private mazoArmedTimerId: number | null = null;

  // Showdown 3-beat readable sequence (Normal speed)
  private showdownTimerId: number | null = null;
  private activeShowdown: ActiveShowdownSequence | null = null;

  // Match-over climax pause on felt (1100ms, skippable after 400ms)
  private matchOverTimerId: number | null = null;
  private matchOverClimaxActive = false;
  private matchOverEnteredAt = 0;

  // Pica-Pica parallel duels batch resolution state
  private resolvingPicaPicaParallel = false;
  private cachedPicaDuel0Tricks: readonly TrickState[] | null = null;

  // Anotador / Scorer state + Wake Lock
  private scorerState: ScorerState | null = null;
  private scorerPrevScores: readonly [number, number] = [0, 0];
  private scorerConfirmReset = false;
  private wakeLockSentinel: WakeLockSentinelLike | null = null;
  private wakeLockActive = false;

  // Lazy-loaded secondary views & modal caches
  private learnViewMod: LearnViewModule | null = null;
  private learnViewPromise: Promise<LearnViewModule> | null = null;
  private tournamentViewMod: TournamentViewModule | null = null;
  private tournamentViewPromise: Promise<TournamentViewModule> | null = null;
  private scorerViewMod: ScorerViewModule | null = null;
  private scorerViewPromise: Promise<ScorerViewModule> | null = null;
  private statsModalMod: StatsModalModule | null = null;
  private statsModalPromise: Promise<StatsModalModule> | null = null;
  private onlineSession: OnlineSessionControllerInstance | null = null;
  private onlineSessionPromise: Promise<OnlineSessionControllerInstance> | null = null;
  private roguelikeController: RoguelikeControllerInstance | null = null;
  private roguelikeLoadPromise: Promise<void> | null = null;
  private onlineLoadError: string | null = null;
  private activeOnlineBotMatch: OnlineBotMatchLaunchInfo | null = null;
  private pendingOnlineEntry:
    | {
        readonly kind: 'lobby';
        readonly tab: 'create' | 'join';
        readonly code?: string;
        readonly section?: 'room' | 'tournament' | 'league';
        readonly competitionCode?: string;
        readonly restoreCompetitionId?: string;
      }
    | { readonly kind: 'reconnect'; readonly code: string }
    | null = null;
  private disposed = false;

  // Centro de Aprendizaje / Academia & Partida Guiada (isolated from persistence/stats/Elo)
  private academyTab: AcademyTab = 'tutorials';
  private rulesSubTab: RulesSubTab = 'hierarchy';
  private tutorialController: TutorialController | null = null;
  private tutorialCompleted = false;

  private eventSeq = { value: 0 };
  private eventLogs: EventLogEntry[] = [];
  private oppBubble: SpeechBubble | null = null;
  private playerBubble: SpeechBubble | null = null;
  private seatBubbles: Partial<Record<SeatId, SpeechBubble>> = {};
  private teamSignals: SnapshotTeamSignal[] = [];
  private signalsPopoverOpen = false;
  private botThinkingSeatId: SeatId | null = null;
  private handBreakdown: HandScoreBreakdown = createEmptyHandBreakdown();
  private matchBreakdown: MatchScoreBreakdown = createEmptyMatchBreakdown();

  private persistenceQueue: Promise<void> = Promise.resolve();
  private persistRevision = 0;
  private persistedSeq = 0;
  private persistDebounceTimerId: number | null = null;
  private pendingDebouncedPersist = false;

  private pendingAnimHints: TableAnimationHints = {
    lastPlayedCardKey: null,
    freshOppBubbleSeq: null,
    freshPlayerBubbleSeq: null,
    prevScores: [0, 0],
  };
  private pendingAnimationCue: AnimationCue = {
    dealTriggered: false,
    playedCard: null,
    resolvedTrick: null,
    callout: null,
  };
  private calloutSeq = 0;

  private get transport(): MatchTransport {
    return this.activeTransport;
  }

  private get localTransport(): LocalMatchTransport | null {
    return this.activeTransport instanceof LocalMatchTransport ? this.activeTransport : null;
  }

  private get matchState(): MatchState | null {
    return this.localTransport?.getState() ?? null;
  }

  private get viewerSeatId(): SeatId {
    return this.transport.getViewerSeatId();
  }

  private get viewerTeamId(): 0 | 1 {
    return getViewerTeamId(this.viewerSeatId);
  }

  private get seatNamesMap(): Record<number, string> | undefined {
    return this.transport.kind === 'remote' ? this.transport.getSeatNames() : undefined;
  }

  public constructor(root: HTMLElement, options: ControllerOptions) {
    this.root = root;
    this.storage = options.storage;
    this.sound = options.sound;
    this.pwa = options.pwa ?? createNoopPwaController();
    this.eventBus = options.eventBus ?? null;
    this.adBridge = options.adBridge ?? null;
    this.resolveQuickPveMatchAi = options.resolveQuickPveMatchAi;
    this.seedOverride = options.urlOverrides.initialSeed;
    this.aiClient = new AiWorkerClient();
    this.defaultLocalTransport =
      options.transport === undefined
        ? new LocalMatchTransport()
        : options.transport instanceof LocalMatchTransport
          ? options.transport
          : null;
    this.activeTransport = options.transport ?? this.defaultLocalTransport!;

    this.stats = options.initialStats ?? createEmptyStats();
    this.matchHistory = [...options.initialHistory];

    const prefs = options.initialPreferences;
    this.config = { ...DEFAULT_RULES_CONFIG, ...prefs.rules, playerCount: 2 };
    this.quickMatchPlayerCount = prefs.quickMatchPlayerCount;
    this.quickMatchTargetScore = this.config.targetScore;
    this.quickMatchWithFlor = this.config.withFlor;
    this.settings = {
      highContrast: prefs.highContrast,
      speed: prefs.speed,
      difficulty: prefs.difficulty,
      personality: prefs.personality,
      quickPersonality: readQuickPersonalityPreference(),
      soundEnabled: prefs.soundEnabled,
      soundVolume: prefs.soundVolume,
      rivalBanterEnabled: readBanterPreference(),
    };
    this.matchAiConfig = {
      difficulty: prefs.difficulty,
      personality: prefs.personality,
    };

    const fallbackSeed = this.seedOverride ?? randomSeed32();
    this.league =
      options.initialLeague ?? createInitialLeagueState(fallbackSeed, Date.now());
    this.activeTournament = options.initialTournament ?? null;
    if (this.activeTournament) {
      this.selectedBracketRound = Math.min(
        this.activeTournament.rounds.length - 1,
        this.activeTournament.currentRoundIndex,
      );
    }

    this.sound.setEnabled(this.settings.soundEnabled);
    this.sound.setVolume(this.settings.soundVolume);

    this.root.innerHTML = `
      <div class="app-shell">
        ${renderSharedSvgDefs()}
        <div id="screen-root" class="screen-root"></div>
        <div id="modal-root" class="modal-root"></div>
        <div id="pwa-root" class="pwa-root"></div>
        <div id="online-comms-root" class="online-comms-root" data-testid="online-comms-root"></div>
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
    this.pwaRoot = this.root.querySelector('#pwa-root')!;
    this.commsRoot = this.root.querySelector('#online-comms-root')!;
    this.liveAnnouncer = this.root.querySelector('#live-announcer')!;

    this.applyThemeAttribute();
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('pagehide', this.handlePageHide);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);

    this.transportUnsubscribe = this.transport.subscribe((update) => {
      this.handleTransportUpdate(update);
    });

    const initialPwa = this.pwa.getState();
    this.prevIsOffline = initialPwa.isOffline;
    this.prevCanPromptInstall = initialPwa.canPromptInstall;
    this.pwaUnsubscribe = this.pwa.subscribe((next) => {
      if (next.offlineReady && this.offlineToastTimerId === null) {
        this.offlineToastTimerId = window.setTimeout(() => {
          this.offlineToastTimerId = null;
          this.pwa.dismissOfflineReady();
        }, 4500);
      } else if (!next.offlineReady && this.offlineToastTimerId !== null) {
        window.clearTimeout(this.offlineToastTimerId);
        this.offlineToastTimerId = null;
      }

      const offlineChanged = next.isOffline !== this.prevIsOffline;
      const installChanged = next.canPromptInstall !== this.prevCanPromptInstall;
      this.prevIsOffline = next.isOffline;
      this.prevCanPromptInstall = next.canPromptInstall;

      if (offlineChanged && !installChanged && this.screen === 'table') {
        if (!patchTableOfflineBadge(this.screenRoot, next.isOffline)) {
          this.render();
        } else {
          this.renderPwaLayer();
        }
      } else if (offlineChanged || installChanged) {
        this.render();
      } else {
        this.renderPwaLayer();
      }
    });

    const activeSnapshot = options.initialActiveMatch;
    const initialSala = options.urlOverrides.initialSalaCode ?? null;
    const initialTorneo = options.urlOverrides.initialTorneoCode ?? null;
    const initialLiga = options.urlOverrides.initialLigaCode ?? null;
    const onlineAvailable =
      this.transport.kind === 'local' &&
      hasSupabaseEnvConfigured() &&
      !this.pwa.getState().isOffline;
    const savedOnline =
      initialSala === null && initialTorneo === null && initialLiga === null && onlineAvailable
        ? readSavedOnlineRoomSession()
        : null;
    const savedCompetition =
      initialSala === null &&
      initialTorneo === null &&
      initialLiga === null &&
      savedOnline === null &&
      onlineAvailable
        ? readSavedOnlineCompetition()
        : null;
    const persistedOnlineBot =
      initialSala === null &&
      initialTorneo === null &&
      initialLiga === null &&
      !savedOnline &&
      this.localTransport
        ? readPersistedOnlineBotMatch()
        : null;

    if (persistedOnlineBot) {
      this.restoreFromSnapshot(persistedOnlineBot.snapshot, true, persistedOnlineBot.launch);
      if (activeSnapshot && this.localTransport) {
        this.pausedMatch = activeSnapshot;
      }
      this.persistedSeq = 1;
      if (onlineAvailable) {
        void this.ensureOnlineSessionLoaded().catch(() => undefined);
      }
      this.prepareOpponentTurnThinking();
      this.render();
      this.scheduleBotIfNeeded();
      return;
    }

    if (
      activeSnapshot &&
      activeSnapshot.wasInTable &&
      this.localTransport &&
      initialSala === null &&
      initialTorneo === null &&
      initialLiga === null &&
      !savedOnline &&
      !savedCompetition
    ) {
      // Snapshot takes precedence over query params on reload
      this.restoreFromSnapshot(activeSnapshot, true);
      this.persistedSeq = 1;
      this.prepareOpponentTurnThinking();
      this.render();
      this.scheduleBotIfNeeded();
      return;
    }

    // Apply URL query overrides only when starting from Setup (not restoring an active table)
    if (options.urlOverrides.initialSpeed !== null) {
      this.settings = { ...this.settings, speed: options.urlOverrides.initialSpeed };
    }
    if (options.urlOverrides.initialDifficulty !== null) {
      this.settings = { ...this.settings, difficulty: options.urlOverrides.initialDifficulty };
    }
    if (options.urlOverrides.initialPersonality !== null) {
      this.settings = {
        ...this.settings,
        personality: options.urlOverrides.initialPersonality,
        quickPersonality: options.urlOverrides.initialPersonality,
      };
    }
    this.matchAiConfig = {
      difficulty: this.settings.difficulty,
      personality: this.settings.personality,
    };

    if (initialSala !== null && this.transport.kind === 'local') {
      if (activeSnapshot && this.localTransport) {
        this.pausedMatch = activeSnapshot;
      }
      this.openOnlineScreen('join', initialSala);
      return;
    }

    if (initialTorneo !== null && this.transport.kind === 'local') {
      if (activeSnapshot && this.localTransport) {
        this.pausedMatch = activeSnapshot;
      }
      this.openOnlineScreen('join', undefined, {
        section: 'tournament',
        competitionCode: initialTorneo,
      });
      return;
    }

    if (initialLiga !== null && this.transport.kind === 'local') {
      if (activeSnapshot && this.localTransport) {
        this.pausedMatch = activeSnapshot;
      }
      this.openOnlineScreen('join', undefined, {
        section: 'league',
        competitionCode: initialLiga,
      });
      return;
    }

    if (savedOnline !== null) {
      if (activeSnapshot && this.localTransport) {
        this.pausedMatch = activeSnapshot;
      }
      this.startAutoReconnectSavedOnlineRoom(savedOnline.roomCode);
      return;
    }

    if (savedCompetition !== null) {
      if (activeSnapshot && this.localTransport) {
        this.pausedMatch = activeSnapshot;
      }
      this.openOnlineScreen('create', undefined, {
        section: savedCompetition.kind,
        restoreCompetitionId: savedCompetition.id,
      });
      return;
    }

    if (activeSnapshot && !activeSnapshot.wasInTable && this.localTransport) {
      this.pausedMatch = activeSnapshot;
    } else if (this.transport.kind === 'remote') {
      const initialRemoteObs = this.transport.getObservation();
      if (initialRemoteObs) {
        this.lastObservedState = initialRemoteObs;
        this.screen = initialRemoteObs.phase === 'MATCH_OVER' ? 'match_over' : 'table';
      }
    }

    this.render();
  }

  private applyThemeAttribute(): void {
    document.documentElement.dataset.contrast = this.settings.highContrast ? 'high' : 'normal';
  }

  private buildCurrentPreferences(): UserPreferences {
    return {
      schemaVersion: STORAGE_SCHEMA_VERSION,
      rules: { ...this.config, playerCount: 2 },
      quickMatchPlayerCount: this.quickMatchPlayerCount,
      difficulty: this.settings.difficulty,
      personality: this.settings.personality,
      speed: this.settings.speed,
      soundEnabled: this.settings.soundEnabled,
      soundVolume: this.settings.soundVolume,
      highContrast: this.settings.highContrast,
    };
  }

  private persistPreferences(): void {
    const prefs = this.buildCurrentPreferences();
    this.persistenceQueue = this.persistenceQueue
      .then(() => savePreferences(this.storage, prefs))
      .catch(() => undefined);
  }

  private enqueuePersistLeague(): void {
    const leagueSnapshot = this.league;
    this.persistenceQueue = this.persistenceQueue
      .then(() => saveLeagueState(this.storage, leagueSnapshot))
      .catch(() => undefined);
  }

  private enqueuePersistTournament(): void {
    const tournSnapshot = this.activeTournament;
    this.persistenceQueue = this.persistenceQueue
      .then(() => saveActiveTournament(this.storage, tournSnapshot))
      .catch(() => undefined);
  }

  private buildSnapshot(wasInTable: boolean): ActiveMatchSnapshot | null {
    if (!this.matchState || this.matchState.phase === 'MATCH_OVER' || !this.currentMatchId) {
      return null;
    }
    return {
      schemaVersion: STORAGE_SCHEMA_VERSION,
      matchId: this.currentMatchId,
      savedAt: Date.now(),
      startedAt: this.matchStartedAt,
      wasInTable,
      matchState: this.matchState,
      publicAiEvents: this.publicMatchEvents.slice(),
      rival: {
        difficulty: this.matchAiConfig.difficulty,
        personality: this.matchAiConfig.personality,
        speed: this.settings.speed,
      },
      handScoreBreakdown: {
        flor: [...this.handBreakdown.flor],
        envido: [...this.handBreakdown.envido],
        truco: [...this.handBreakdown.truco],
        mazo: [...this.handBreakdown.mazo],
        hand: [...this.handBreakdown.hand],
        details: [...this.handBreakdown.details],
      },
      matchScoreBreakdown: {
        flor: [...this.matchBreakdown.flor],
        envido: [...this.matchBreakdown.envido],
        truco: [...this.matchBreakdown.truco],
        mazo: [...this.matchBreakdown.mazo],
        hand: [...this.matchBreakdown.hand],
        handsPlayed: this.matchBreakdown.handsPlayed,
      },
      eventLogs: this.eventLogs.slice(-80),
      eventSeq: this.eventSeq.value,
      botRngState: this.botRngState,
      aiTurnCounter: this.aiTurnCounter,
      matchSeed: this.lastUsedSeed ?? 1,
      matchContext: this.activeMatchContext,
      teamSignals: this.teamSignals.length > 0 ? this.teamSignals.slice() : undefined,
    };
  }

  private cancelPendingDebouncedPersist(): void {
    if (this.persistDebounceTimerId !== null) {
      window.clearTimeout(this.persistDebounceTimerId);
      this.persistDebounceTimerId = null;
    }
    this.pendingDebouncedPersist = false;
  }

  private persistOnlineBotMatchSnapshotNow(): void {
    if (!this.activeOnlineBotMatch) {
      return;
    }
    const snapshot = this.buildSnapshot(true);
    if (!snapshot) {
      return;
    }
    writePersistedOnlineBotMatch({
      schemaVersion: STORAGE_SCHEMA_VERSION,
      launch: this.activeOnlineBotMatch,
      snapshot,
    });
    if (this.screen === 'table') {
      this.persistedSeq += 1;
      const tableEl = this.screenRoot.querySelector('[data-testid="table-screen"]');
      if (tableEl) {
        tableEl.setAttribute('data-persisted-seq', String(this.persistedSeq));
      }
    }
  }

  private clearOnlineBotMatchPersistence(): void {
    this.cancelPendingDebouncedPersist();
    clearPersistedOnlineBotMatch();
  }

  private flushPendingPersistSnapshot(): void {
    if (!this.pendingDebouncedPersist) {
      return;
    }
    this.cancelPendingDebouncedPersist();
    if (this.activeOnlineBotMatch !== null) {
      this.persistOnlineBotMatchSnapshotNow();
      return;
    }
    const snapshot = this.buildSnapshot(true);
    if (snapshot) {
      this.commitPersistSnapshot(true, snapshot);
    }
  }

  private commitPersistSnapshot(wasInTable: boolean, snapshot: ActiveMatchSnapshot): void {
    this.persistRevision += 1;
    const rev = this.persistRevision;

    this.persistenceQueue = this.persistenceQueue
      .then(async () => {
        await saveActiveMatchSnapshot(this.storage, snapshot);
        if (rev !== this.persistRevision) {
          return;
        }
        if (wasInTable && this.screen === 'table') {
          this.persistedSeq += 1;
          const tableEl = this.screenRoot.querySelector('[data-testid="table-screen"]');
          if (tableEl) {
            tableEl.setAttribute('data-persisted-seq', String(this.persistedSeq));
          }
        } else if (!wasInTable && this.screen === 'setup') {
          const setupEl = this.screenRoot.querySelector('[data-testid="setup-screen"]');
          if (setupEl) {
            setupEl.setAttribute('data-paused-persisted', 'true');
          }
        }
      })
      .catch(() => undefined);
  }

  private enqueuePersistSnapshot(
    wasInTable: boolean,
    explicitSnapshot?: ActiveMatchSnapshot | null,
  ): void {
    if (this.activeOnlineBotMatch !== null) {
      if (
        !wasInTable ||
        !this.matchState ||
        this.matchState.phase === 'MATCH_OVER' ||
        !this.currentMatchId
      ) {
        return;
      }
      this.pendingDebouncedPersist = true;
      if (this.persistDebounceTimerId !== null) {
        window.clearTimeout(this.persistDebounceTimerId);
      }
      this.persistDebounceTimerId = window.setTimeout(() => {
        this.flushPendingPersistSnapshot();
      }, 80);
      return;
    }
    if (explicitSnapshot !== undefined || !wasInTable) {
      this.cancelPendingDebouncedPersist();
      const snapshot =
        explicitSnapshot !== undefined ? explicitSnapshot : this.buildSnapshot(wasInTable);
      if (!snapshot) {
        return;
      }
      this.commitPersistSnapshot(wasInTable, snapshot);
      return;
    }

    if (!this.matchState || this.matchState.phase === 'MATCH_OVER' || !this.currentMatchId) {
      return;
    }
    this.pendingDebouncedPersist = true;
    if (this.persistDebounceTimerId !== null) {
      window.clearTimeout(this.persistDebounceTimerId);
    }
    this.persistDebounceTimerId = window.setTimeout(() => {
      this.flushPendingPersistSnapshot();
    }, 80);
  }

  private enqueueClearSnapshot(): void {
    this.cancelPendingDebouncedPersist();
    this.persistRevision += 1;
    this.persistenceQueue = this.persistenceQueue
      .then(() => clearActiveMatchSnapshot(this.storage))
      .catch(() => undefined);
  }

  private markCompetitionSavedInDom(): void {
    this.competitionSaved = true;
    const matchOverEl = this.screenRoot.querySelector('[data-testid="match-over-screen"]');
    if (matchOverEl) {
      matchOverEl.setAttribute('data-competition-saved', 'true');
    }
  }

  private settleCompetitiveResult(
    matchId: string,
    playerScore: number,
    opponentScore: number,
    playerWon: boolean,
    targetScore: 15 | 30,
    handsPlayed: number,
  ): void {
    const mode = this.activeMatchContext.mode;
    const nowMs = Date.now();
    if (mode === 'ranked' && this.activeMatchContext.opponentId) {
      const res = recordRankedMatchResult(this.league, {
        matchId,
        opponentId: this.activeMatchContext.opponentId,
        playerScore,
        opponentScore,
        playerWon,
        targetScore,
        nowMs,
      });
      this.league = res.league;
      this.lastCompetitiveReport = res.report;
    } else if (
      mode === 'tournament' &&
      this.activeTournament &&
      (!this.activeMatchContext.tournamentId ||
        this.activeTournament.tournamentId === this.activeMatchContext.tournamentId)
    ) {
      const res = recordPlayerTournamentMatch(this.activeTournament, this.league, {
        matchId,
        playerScore,
        opponentScore,
        playerWon,
        handsPlayed,
        nowMs,
      });
      this.activeTournament = res.tournament;
      this.league = res.league;
      this.lastCompetitiveReport = res.report;
      this.selectedBracketRound = Math.min(
        res.tournament.rounds.length - 1,
        res.tournament.currentRoundIndex,
      );
    } else {
      this.lastCompetitiveReport = null;
    }
  }

  private enqueueRecordFinishedMatch(finalObs: PlayerObservation): void {
    if (!this.currentMatchId || finalObs.matchWinner === null) {
      return;
    }
    this.cancelPendingDebouncedPersist();
    this.persistRevision += 1;
    const mode = this.activeMatchContext.mode;
    const leagueToSave = mode === 'ranked' || mode === 'tournament' ? this.league : null;
    const tournamentToSave = mode === 'tournament' ? this.activeTournament : null;
    const myTeam = this.viewerTeamId;
    const oppTeam = getOpposingViewerTeamId(this.viewerSeatId);
    const didHumanWin = finalObs.matchWinner === myTeam;

    const opponentName =
      (mode === 'ranked' || mode === 'tournament'
        ? this.activeMatchContext.opponentName
        : this.activeOnlineBotMatch?.bot.displayName
      )?.trim() || undefined;

    const entry: MatchHistoryEntry = {
      id: this.currentMatchId,
      finishedAt: Date.now(),
      durationMs: Math.max(0, Date.now() - this.matchStartedAt),
      difficulty: this.matchAiConfig.difficulty,
      personality: this.matchAiConfig.personality,
      ...(opponentName ? { opponentName } : {}),
      playerScore: finalObs.teams[myTeam].score,
      aiScore: finalObs.teams[oppTeam].score,
      winner: didHumanWin ? 0 : 1,
      rules: { ...finalObs.config },
      handsPlayed: this.matchBreakdown.handsPlayed,
      pointsByCategory: computePlayerPointsByCategory(this.matchBreakdown),
    };

    this.persistenceQueue = this.persistenceQueue
      .then(async () => {
        if (leagueToSave) {
          await saveLeagueState(this.storage, leagueToSave);
        }
        if (tournamentToSave) {
          await saveActiveTournament(this.storage, tournamentToSave);
        }
        const res = await recordFinishedMatch(this.storage, entry);
        this.stats = res.stats;
        this.matchHistory = await loadMatchHistory(this.storage);
        this.markCompetitionSavedInDom();
        if (this.screen === 'match_over' || this.activeModal === 'stats') {
          this.render();
        }
      })
      .catch(() => {
        this.markCompetitionSavedInDom();
      });
  }

  private restoreFromSnapshot(
    snapshot: ActiveMatchSnapshot,
    intoTable: boolean,
    onlineBotMatch: OnlineBotMatchLaunchInfo | null = null,
  ): void {
    if (this.onlineSession !== null) {
      this.switchToLocalTransport(false);
    }
    this.cancelPendingDebouncedPersist();
    this.clearTimers();
    this.turnGeneration += 1;

    this.localTransport?.loadState(snapshot.matchState, { viewerSeatId: 0, silent: true });
    this.lastObservedState = this.transport.getObservation();
    this.currentMatchId = snapshot.matchId;
    this.matchStartedAt = snapshot.startedAt;
    this.lastEmittedMatchEndKey = null;
    this.lastUsedSeed = snapshot.matchSeed;
    this.aiTurnCounter = snapshot.aiTurnCounter;
    this.botRngState = snapshot.botRngState;
    this.publicMatchEvents = snapshot.publicAiEvents.slice();

    this.activeOnlineBotMatch = onlineBotMatch;
    this.activeMatchContext = snapshot.matchContext ?? { mode: 'quick' };
    this.matchAiConfig = {
      difficulty: snapshot.rival.difficulty,
      personality: snapshot.rival.personality,
    };
    this.teamSignals = snapshot.teamSignals ? snapshot.teamSignals.slice() : [];
    this.seatBubbles = {};
    this.signalsPopoverOpen = false;
    this.botThinkingSeatId = null;
    this.handOverEnteredAt =
      snapshot.matchState.phase === 'HAND_OVER' ? performance.now() : 0;

    if (this.activeMatchContext.mode === 'quick' && !onlineBotMatch) {
      this.config = { ...snapshot.matchState.config, playerCount: 2 };
      this.quickMatchPlayerCount =
        snapshot.matchState.config.playerCount === 6
          ? 6
          : snapshot.matchState.config.playerCount === 4
            ? 4
            : 2;
      this.quickMatchTargetScore = snapshot.matchState.config.targetScore;
      this.quickMatchWithFlor = snapshot.matchState.config.withFlor;
      this.settings = {
        ...this.settings,
        difficulty: snapshot.rival.difficulty,
        personality: snapshot.rival.personality,
        speed: snapshot.rival.speed,
      };
    } else {
      this.settings = {
        ...this.settings,
        speed: snapshot.rival.speed,
      };
    }

    this.handBreakdown = {
      flor: [...snapshot.handScoreBreakdown.flor],
      envido: [...snapshot.handScoreBreakdown.envido],
      truco: [...snapshot.handScoreBreakdown.truco],
      mazo: [...snapshot.handScoreBreakdown.mazo],
      hand: [...snapshot.handScoreBreakdown.hand],
      details: [...snapshot.handScoreBreakdown.details],
    };
    this.matchBreakdown = {
      flor: [...snapshot.matchScoreBreakdown.flor],
      envido: [...snapshot.matchScoreBreakdown.envido],
      truco: [...snapshot.matchScoreBreakdown.truco],
      mazo: [...snapshot.matchScoreBreakdown.mazo],
      hand: [...snapshot.matchScoreBreakdown.hand],
      handsPlayed: snapshot.matchScoreBreakdown.handsPlayed,
    };

    this.eventLogs = snapshot.eventLogs.slice();
    this.eventSeq = { value: snapshot.eventSeq };
    this.banterState = createInitialBanterState(snapshot.botRngState);
    this.opponentThinking = { active: false, text: null };
    this.pendingBotPacing = null;
    this.hadRecentCallOrReveal = false;
    this.oppBubble = null;
    this.playerBubble = null;
    this.pendingAnimHints = {
      lastPlayedCardKey: null,
      freshOppBubbleSeq: null,
      freshPlayerBubbleSeq: null,
      prevScores: [snapshot.matchState.teams[0].score, snapshot.matchState.teams[1].score],
    };

    if (intoTable) {
      if (!onlineBotMatch) {
        this.pausedMatch = null;
      }
      this.screen = 'table';
      this.activeModal = 'none';
    }
  }

  private cancelBubbleTimers(): void {
    if (this.bubbleTimerId !== null) {
      window.clearTimeout(this.bubbleTimerId);
      this.bubbleTimerId = null;
    }
    if (this.bubbleExitTimerId !== null) {
      window.clearTimeout(this.bubbleExitTimerId);
      this.bubbleExitTimerId = null;
    }
    this.exitingOppBubbleSeq = null;
    this.exitingPlayerBubbleSeq = null;
  }

  private syncMazoButtonInPlace(armed: boolean): void {
    if (this.screen === 'table') {
      if (patchTableMazoButton(this.screenRoot, armed)) {
        return;
      }
      this.render();
    }
  }

  private clearMazoArmed(syncDom = false): void {
    const wasArmed = this.mazoConfirmArmed;
    if (this.mazoArmedTimerId !== null) {
      window.clearTimeout(this.mazoArmedTimerId);
      this.mazoArmedTimerId = null;
    }
    this.mazoConfirmArmed = false;
    if (syncDom && wasArmed) {
      this.syncMazoButtonInPlace(false);
    }
  }

  private clearTimers(): void {
    this.aiClient.cancelPending();
    this.actionDispatchInFlight = false;
    this.onlineSession?.clearTableTimers();
    if (this.botTimerId !== null) {
      window.clearTimeout(this.botTimerId);
      this.botTimerId = null;
    }
    if (this.showdownTimerId !== null) {
      window.clearTimeout(this.showdownTimerId);
      this.showdownTimerId = null;
    }
    if (this.matchOverTimerId !== null) {
      window.clearTimeout(this.matchOverTimerId);
      this.matchOverTimerId = null;
    }
    this.matchOverClimaxActive = false;
    this.matchOverEnteredAt = 0;
    this.resolvingPicaPicaParallel = false;
    this.cachedPicaDuel0Tricks = null;
    this.activeShowdown = null;
    this.clearMazoArmed();
    this.cancelBubbleTimers();
    this.opponentThinking = { active: false, text: null };
    this.botThinkingSeatId = null;
    this.pendingBotPacing = null;
  }

  private handlePageHide = (): void => {
    this.flushPendingPersistSnapshot();
  };

  private handleVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') {
      this.flushPendingPersistSnapshot();
      void this.releaseScorerWakeLock();
    } else if (document.visibilityState === 'visible' && this.screen === 'scorer') {
      void this.acquireScorerWakeLock();
    }
  };

  private async acquireScorerWakeLock(): Promise<void> {
    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
      };
      if (!nav.wakeLock || typeof nav.wakeLock.request !== 'function' || this.wakeLockSentinel) {
        return;
      }
      this.wakeLockSentinel = await nav.wakeLock.request('screen');
      this.wakeLockActive = true;
      if (this.screen === 'scorer') {
        this.render();
      }
    } catch {
      this.wakeLockActive = false;
    }
  }

  private async releaseScorerWakeLock(): Promise<void> {
    const sentinel = this.wakeLockSentinel;
    this.wakeLockSentinel = null;
    this.wakeLockActive = false;
    if (sentinel) {
      try {
        await sentinel.release();
      } catch {
        // Ignore already released wake lock
      }
    }
  }

  private ensureLearnViewLoaded(): void {
    if (this.learnViewMod || this.learnViewPromise) {
      return;
    }
    this.learnViewPromise = import('./learn-view.js')
      .then((mod) => {
        this.learnViewMod = mod;
        if (!this.disposed && this.screen === 'learn') {
          this.render();
        }
        return mod;
      })
      .finally(() => {
        this.learnViewPromise = null;
      });
  }

  private ensureTournamentViewLoaded(): void {
    if (this.tournamentViewMod || this.tournamentViewPromise) {
      return;
    }
    this.tournamentViewPromise = import('./tournament-view.js')
      .then((mod) => {
        this.tournamentViewMod = mod;
        if (!this.disposed && this.screen === 'tournament') {
          this.render();
        }
        return mod;
      })
      .finally(() => {
        this.tournamentViewPromise = null;
      });
  }

  private ensureScorerViewLoaded(): void {
    if (this.scorerViewMod || this.scorerViewPromise) {
      return;
    }
    this.scorerViewPromise = import('./scorer-view.js')
      .then((mod) => {
        this.scorerViewMod = mod;
        if (this.scorerState === null) {
          this.scorerState = mod.readScorerState();
          this.scorerPrevScores = [this.scorerState.scoreA, this.scorerState.scoreB];
        }
        if (!this.disposed && this.screen === 'scorer') {
          this.render();
        }
        return mod;
      })
      .finally(() => {
        this.scorerViewPromise = null;
      });
  }

  private ensureStatsModalLoaded(): void {
    if (this.statsModalMod || this.statsModalPromise) {
      return;
    }
    this.statsModalPromise = import('./stats-modal.js')
      .then((mod) => {
        this.statsModalMod = mod;
        if (!this.disposed && this.activeModal === 'stats') {
          this.renderModalLayer();
        }
        return mod;
      })
      .finally(() => {
        this.statsModalPromise = null;
      });
  }

  private ensureOnlineSessionLoaded(): Promise<OnlineSessionControllerInstance> {
    if (this.onlineSession) {
      return Promise.resolve(this.onlineSession);
    }
    if (this.onlineSessionPromise) {
      return this.onlineSessionPromise;
    }
    this.onlineSessionPromise = import('./online-session.js')
      .then((mod) => {
        if (this.disposed) {
          throw new Error('Controller disposed');
        }
        if (!this.onlineSession) {
          this.onlineSession = new mod.OnlineSessionController({
            getScreenRoot: () => this.screenRoot,
            getCommsRoot: () => this.commsRoot,
            getScreen: () => this.screen,
            getPlayerName: () => this.league.humanDisplayName,
            getViewerSeatId: () => this.viewerSeatId,
            isOffline: () => this.pwa.getState().isOffline,
            isDisposed: () => this.disposed,
            onUpdatePlayerName: (rawName) => {
              const trimmed = rawName.trim();
              const nextLeague = updateHumanDisplayName(
                this.league,
                trimmed || 'Jugador',
                Date.now(),
              );
              if (nextLeague !== this.league) {
                this.league = nextLeague;
                this.enqueuePersistLeague();
              }
            },
            onRender: () => this.render(),
            onCloseToMenu: () => {
              this.onlineLoadError = null;
              this.pendingOnlineEntry = null;
              this.screen = 'setup';
              this.render();
            },
            onReturnToOnlineLobby: () => this.returnFromMatchToOnlineLobby(),
            onBackToMenu: () => this.backToMenu('setup'),
            onAttachTransport: (transport) => {
              this.transportUnsubscribe?.();
              this.activeTransport = transport;
              this.transportUnsubscribe = transport.subscribe((u) => this.handleTransportUpdate(u));
            },
            onDetachTransport: () => {
              if (this.defaultLocalTransport && this.activeTransport !== this.defaultLocalTransport) {
                this.transportUnsubscribe?.();
                this.activeTransport = this.defaultLocalTransport;
                this.transportUnsubscribe = this.activeTransport.subscribe((u) =>
                  this.handleTransportUpdate(u),
                );
              }
            },
            onStartCompetitionBotMatch: (launch) => this.startOnlineCompetitionBotMatch(launch),
          });
        }
        this.onlineLoadError = null;
        const pending = this.pendingOnlineEntry;
        this.pendingOnlineEntry = null;
        if (pending) {
          if (pending.kind === 'reconnect') {
            this.onlineSession.startAutoReconnect(pending.code);
          } else {
            this.onlineSession.openLobby(pending.tab, pending.code, {
              ...(pending.section !== undefined ? { section: pending.section } : {}),
              ...(pending.competitionCode !== undefined
                ? { competitionCode: pending.competitionCode }
                : {}),
              ...(pending.restoreCompetitionId !== undefined
                ? { restoreCompetitionId: pending.restoreCompetitionId }
                : {}),
            });
          }
        }
        if (!this.disposed && this.screen === 'online') {
          this.render();
        }
        return this.onlineSession;
      })
      .catch((err) => {
        if (!this.disposed) {
          this.onlineLoadError =
            'No se pudo cargar el módulo online. Revisá tu conexión e intentá de nuevo.';
          if (this.screen === 'online') {
            this.render();
          }
        }
        throw err;
      })
      .finally(() => {
        this.onlineSessionPromise = null;
      });
    return this.onlineSessionPromise;
  }

  private getMainMenuOnlineStatus(): {
    readonly enabled: boolean;
    readonly disabledReason?: string;
  } {
    const isOffline = this.pwa.getState().isOffline;
    const configured = hasSupabaseEnvConfigured();
    if (!configured) {
      return {
        enabled: false,
        disabledReason: 'Servidor online no configurado',
      };
    }
    if (isOffline) {
      return {
        enabled: false,
        disabledReason: 'Sin conexión · Requiere internet',
      };
    }
    return { enabled: true };
  }

  private openOnlineScreen(
    initialTab: 'create' | 'join' = 'create',
    prefillCode?: string,
    opts?: {
      readonly section?: 'room' | 'tournament' | 'league';
      readonly competitionCode?: string;
      readonly restoreCompetitionId?: string;
    },
  ): void {
    this.clearTimers();
    void this.releaseScorerWakeLock();
    this.activeModal = 'none';
    this.onlineLoadError = null;
    if (this.onlineSession) {
      this.onlineSession.openLobby(initialTab, prefillCode, opts);
    } else if (this.pendingOnlineEntry?.kind !== 'reconnect') {
      this.pendingOnlineEntry = {
        kind: 'lobby',
        tab: initialTab,
        ...(prefillCode !== undefined ? { code: prefillCode } : {}),
        ...(opts?.section !== undefined ? { section: opts.section } : {}),
        ...(opts?.competitionCode !== undefined ? { competitionCode: opts.competitionCode } : {}),
        ...(opts?.restoreCompetitionId !== undefined
          ? { restoreCompetitionId: opts.restoreCompetitionId }
          : {}),
      };
    }
    this.screen = 'online';
    void this.ensureOnlineSessionLoaded();
    this.render();
  }

  private startAutoReconnectSavedOnlineRoom(roomCode: string): void {
    this.clearTimers();
    void this.releaseScorerWakeLock();
    this.activeModal = 'none';
    this.onlineLoadError = null;
    if (this.onlineSession) {
      this.onlineSession.startAutoReconnect(roomCode);
    } else {
      this.pendingOnlineEntry = { kind: 'reconnect', code: roomCode };
    }
    this.screen = 'online';
    void this.ensureOnlineSessionLoaded();
    this.render();
  }

  private switchToLocalTransport(leaveRemote = false): void {
    this.onlineLoadError = null;
    this.pendingOnlineEntry = null;
    this.onlineSession?.leaveAndDetach(leaveRemote);
  }

  private returnFromMatchToOnlineLobby(): void {
    this.clearTimers();
    this.turnGeneration += 1;
    const botLaunch = this.activeOnlineBotMatch;
    const hasLinkedComp =
      botLaunch !== null ||
      Boolean(this.onlineSession?.getActiveRoomCompetition());
    if (botLaunch !== null) {
      this.clearOnlineBotMatchPersistence();
      this.activeOnlineBotMatch = null;
      this.localTransport?.loadState(null, { silent: true });
    } else {
      const shouldLeave =
        this.lastObservedState !== null &&
        this.lastObservedState.phase !== 'MATCH_OVER' &&
        !this.onlineSession?.isAbandoned();
      this.switchToLocalTransport(shouldLeave);
    }
    this.lastObservedState = null;
    this.currentMatchId = null;
    this.publicMatchEvents = [];
    this.activeModal = 'none';
    if (hasLinkedComp && this.onlineSession) {
      void this.releaseScorerWakeLock();
      this.screen = 'online';
      this.onlineSession.returnToCompetitionFromMatch();
      this.render();
      return;
    }
    if (botLaunch) {
      void this.releaseScorerWakeLock();
      this.openOnlineScreen('create', undefined, {
        section: botLaunch.competitionKind,
        restoreCompetitionId: botLaunch.competitionId,
      });
      return;
    }
    this.openOnlineScreen('create');
  }

  private buildOnlineTableUiState(): OnlineTableUiState | undefined {
    if (this.transport.kind !== 'remote') {
      return undefined;
    }
    return this.onlineSession
      ? this.onlineSession.buildTableUiState()
      : {
          roomCode: null,
          connectionStatus: 'connected',
          isSubmittingAction: false,
          actionError: null,
          abandoned: null,
          onBackToOnlineLobby: () => this.returnFromMatchToOnlineLobby(),
          onBackToMenu: () => this.backToMenu('setup'),
        };
  }

  private openScorerScreen(): void {
    this.clearTimers();
    if (this.scorerViewMod) {
      this.scorerState = this.scorerViewMod.readScorerState();
      this.scorerPrevScores = [this.scorerState.scoreA, this.scorerState.scoreB];
    } else {
      this.scorerState = null;
      this.ensureScorerViewLoaded();
    }
    this.scorerConfirmReset = false;
    this.returnScreen = 'setup';
    this.activeModal = 'none';
    this.screen = 'scorer';
    this.render();
    void this.acquireScorerWakeLock();
  }

  private openLearnScreen(initialTab: AcademyTab = 'tutorials'): void {
    this.clearTimers();
    this.tutorialCompleted = false;
    if (this.screen !== 'learn') {
      this.returnScreen = this.screen === 'table' ? 'setup' : this.screen;
    }
    this.academyTab = initialTab;
    this.activeModal = 'none';
    this.screen = 'learn';
    this.ensureLearnViewLoaded();
    void this.releaseScorerWakeLock();
    this.render();
  }

  private disposeRoguelikeController(): void {
    if (this.roguelikeController) {
      this.roguelikeController.dispose();
      this.roguelikeController = null;
    }
  }

  private ensureRoguelikeLoaded(): void {
    if (this.roguelikeController || this.roguelikeLoadPromise) {
      return;
    }
    this.roguelikeLoadPromise = import('./roguelike-controller.js')
      .then((mod) => {
        if (this.disposed || this.screen !== 'roguelike') {
          return;
        }
        const instance = new mod.RoguelikeController({
          container: this.screenRoot,
          sound: this.sound,
          onExitToMenu: () => {
            this.disposeRoguelikeController();
            this.screen = 'setup';
            this.render();
          },
        });
        this.roguelikeController = instance;
        instance.mount();
      })
      .finally(() => {
        this.roguelikeLoadPromise = null;
      });
  }

  private openRoguelikeScreen(): void {
    this.clearTimers();
    this.activeModal = 'none';
    this.returnScreen = 'setup';
    this.screen = 'roguelike';
    void this.releaseScorerWakeLock();
    this.render();
  }

  private openSettingsScreen(fromQuickModal = false): void {
    if (this.screen !== 'settings') {
      this.returnScreen = this.screen === 'table' ? 'setup' : this.screen;
    }
    this.returnToQuickModal = fromQuickModal;
    this.activeModal = 'none';
    this.screen = 'settings';
    this.render();
  }

  private goBackFromSettings(): void {
    const dest = this.returnScreen === 'settings' ? 'setup' : this.returnScreen;
    const reopenQuick = this.returnToQuickModal && dest === 'setup';
    this.returnToQuickModal = false;
    this.screen = dest;
    if (reopenQuick) {
      this.quickMatchTargetScore = this.config.targetScore;
      this.quickMatchWithFlor = this.config.withFlor;
      this.activeModal = 'quick_match';
    }
    this.render();
  }

  private openQuickMatchModal(): void {
    this.quickMatchTargetScore = this.config.targetScore;
    this.quickMatchWithFlor = this.config.withFlor;
    this.openModal('quick_match');
  }

  private startGuidedTutorial(): void {
    if (this.onlineSession !== null) {
      this.switchToLocalTransport(false);
    }
    this.clearTimers();
    void this.releaseScorerWakeLock();
    this.turnGeneration += 1;
    const tut = new TutorialController();
    const init = tut.start();
    this.tutorialController = tut;
    this.tutorialCompleted = false;
    this.localTransport?.loadState(init.state, { viewerSeatId: 0, silent: true });
    this.lastObservedState = this.transport.getObservation();
    this.activeMatchContext = { mode: 'quick' };
    this.matchAiConfig = { difficulty: 'normal', personality: 'equilibrado' };
    this.aiTurnCounter = 0;
    this.hadRecentCallOrReveal = false;
    this.opponentThinking = { active: false, text: null };
    this.pendingBotPacing = null;
    this.publicMatchEvents = [];
    this.eventLogs = [];
    this.oppBubble = null;
    this.playerBubble = null;
    this.handBreakdown = createEmptyHandBreakdown();
    this.matchBreakdown = createEmptyMatchBreakdown();
    this.pendingAnimHints = {
      lastPlayedCardKey: null,
      freshOppBubbleSeq: null,
      freshPlayerBubbleSeq: null,
      prevScores: [0, 0],
    };
    this.screen = 'table';
    this.activeModal = 'none';
    this.ingestEvents(init.events, init.state.handNumber);
    this.render();
    this.scheduleTutorialBotIfNeeded();
  }

  private exitTutorial(target: 'learn' | 'setup' = 'learn'): void {
    this.clearTimers();
    this.turnGeneration += 1;
    this.tutorialController = null;
    this.tutorialCompleted = false;
    this.localTransport?.loadState(null, { silent: true });
    this.lastObservedState = null;
    this.oppBubble = null;
    this.playerBubble = null;
    this.activeModal = 'none';
    this.screen = target;
    this.render();
  }

  private scheduleTutorialBotIfNeeded(): void {
    const tut = this.tutorialController;
    const obs = this.transport.getObservation();
    if (!tut || !obs || this.activeShowdown) {
      return;
    }
    if (
      obs.activeSeatId !== 1 ||
      obs.phase === 'HAND_OVER' ||
      obs.phase === 'MATCH_OVER'
    ) {
      return;
    }
    if (this.botTimerId !== null) {
      window.clearTimeout(this.botTimerId);
      this.botTimerId = null;
    }

    const gen = this.turnGeneration;
    const delayMs = this.settings.speed === 'fast' ? 120 : 680;
    this.opponentThinking = { active: true, text: null };
    this.patchTableThinkingInPlace();

    this.botTimerId = window.setTimeout(() => {
      this.botTimerId = null;
      const curObs = this.transport.getObservation();
      if (gen !== this.turnGeneration || this.tutorialController !== tut || !curObs) {
        return;
      }
      this.opponentThinking = { active: false, text: null };
      const prevScores: readonly [number, number] = [
        curObs.teams[0].score,
        curObs.teams[1].score,
      ];
      const prevHand = curObs.handNumber;
      const stepRes = tut.stepScriptedBot();
      if (!stepRes) {
        return;
      }
      this.localTransport?.loadState(stepRes.state, { viewerSeatId: 0, silent: true });
      const nextObs = this.transport.getObservation();
      this.lastObservedState = nextObs;
      if (stepRes.state.phase === 'HAND_OVER') {
        this.handOverEnteredAt = performance.now();
      }
      const startedShowdown = nextObs
        ? this.tryStartShowdownSequence(stepRes.events, nextObs, prevScores)
        : false;
      this.ingestEvents(stepRes.events, prevHand, prevScores, {
        suppressScoreSound: startedShowdown,
        suppressShowdownBubbles: startedShowdown,
      });
      if (startedShowdown) {
        this.applyCurrentShowdownBeat();
        this.scheduleNextShowdownBeat();
        return;
      }
      this.render();
      this.scheduleTutorialBotIfNeeded();
    }, delayMs);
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

  private emitInitialTeamSignalsForHand(state: MatchState): void {
    this.teamSignals = [];
    this.signalsPopoverOpen = false;
    if (
      !this.localTransport ||
      state.config.playerCount <= 2 ||
      state.handMode === 'PICA_PICA'
    ) {
      return;
    }
    const aiSeats = state.config.playerCount === 6 ? [1, 2, 3, 4, 5] : [1, 2, 3];
    const nextSignals: SnapshotTeamSignal[] = [];
    // Strictly Zero-Cheating: each AI seat inspects ONLY its own hand to signal teammates.
    for (const emitterSeat of aiSeats) {
      if (emitterSeat === this.viewerSeatId) {
        continue;
      }
      const obs = this.localTransport.getObservationForSeat(emitterSeat);
      if (!obs) {
        continue;
      }
      const teamId = (emitterSeat % 2) as 0 | 1;
      const seed =
        ((this.lastUsedSeed ?? 1) ^ Math.imul(state.handNumber, 0x9e3779b1) ^ Math.imul(emitterSeat, 0x85ebca6b)) >>> 0;
      const signals = computePartnerInitialSignals(obs.myHand, state.config, seed);
      for (const signal of signals) {
        this.eventSeq.value += 1;
        nextSignals.push({
          seatId: emitterSeat,
          teamId,
          signal,
          handNumber: state.handNumber,
          seq: this.eventSeq.value,
        });
      }
    }
    this.teamSignals = nextSignals;
  }

  private handleHumanTeamSignal(signal: TeamSignalId): void {
    const obs = this.transport.getObservation();
    if (
      !obs ||
      obs.phase === 'MATCH_OVER' ||
      this.matchOverClimaxActive ||
      this.resolvingPicaPicaParallel ||
      this.onlineSession?.isSubmittingAction() ||
      this.onlineSession?.isAbandoned() ||
      obs.config.playerCount <= 2 ||
      obs.handMode === 'PICA_PICA'
    ) {
      return;
    }
    void this.transport.sendTeamSignal?.(signal);
  }

  private applyIncomingTeamSignal(payload: {
    readonly seatId: SeatId;
    readonly teamId: 0 | 1;
    readonly signal: TeamSignalId;
    readonly handNumber: number;
  }): void {
    const isRemote = this.transport.kind === 'remote';
    if (
      isRemote &&
      this.teamSignals.some(
        (entry) =>
          entry.handNumber === payload.handNumber &&
          entry.seatId === payload.seatId &&
          entry.signal === payload.signal,
      )
    ) {
      return;
    }

    let kept: SnapshotTeamSignal[];
    if (isRemote) {
      const existingForSeatHand = this.teamSignals.filter(
        (entry) => entry.handNumber === payload.handNumber && entry.seatId === payload.seatId,
      );
      const oldestToDrop =
        existingForSeatHand.length >= 3 ? existingForSeatHand[0]?.seq ?? null : null;
      kept =
        oldestToDrop !== null
          ? this.teamSignals.filter((entry) => entry.seq !== oldestToDrop)
          : this.teamSignals.slice();
    } else {
      kept = this.teamSignals.filter(
        (entry) => !(entry.handNumber === payload.handNumber && entry.seatId === payload.seatId),
      );
    }

    this.eventSeq.value += 1;
    this.teamSignals = [
      ...kept,
      {
        seatId: payload.seatId,
        teamId: payload.teamId,
        signal: payload.signal,
        handNumber: payload.handNumber,
        seq: this.eventSeq.value,
      },
    ];

    const spec = TEAM_SIGNAL_SPECS[payload.signal];
    const playerCount = this.transport.getObservation()?.config.playerCount ?? 4;
    if (payload.seatId === this.viewerSeatId) {
      this.signalsPopoverOpen = false;
      this.eventSeq.value += 1;
      const targetText = playerCount === 6 ? 'tus compañeros' : 'Compañero';
      this.eventLogs = [
        ...this.eventLogs,
        {
          id: this.eventSeq.value,
          handNumber: payload.handNumber,
          text: `Enviaste seña a ${targetText}: ${spec.label} (${spec.gesture}).`,
          tone: 'neutral',
        },
      ];
    } else if (isRemote && payload.teamId === this.viewerTeamId) {
      const actor = getSeatActorName(
        payload.seatId,
        playerCount,
        this.viewerSeatId,
        this.seatNamesMap,
      );
      const receivedText = `${actor} te hizo seña: ${spec.label} (${spec.gesture}).`;
      this.eventSeq.value += 1;
      this.eventLogs = [
        ...this.eventLogs,
        {
          id: this.eventSeq.value,
          handNumber: payload.handNumber,
          text: receivedText,
          tone: 'neutral',
        },
      ];
      this.announce(receivedText);
    }

    if (this.screen === 'table') {
      this.render();
    }
    if (this.localTransport) {
      this.enqueuePersistSnapshot(true);
    }
  }

  private getCurrentHumanSentSignal(): TeamSignalId | null {
    const obs = this.transport.getObservation();
    if (!obs || obs.config.playerCount <= 2 || obs.handMode === 'PICA_PICA') {
      return null;
    }
    const currentHand = obs.handNumber;
    const mySeat = this.viewerSeatId;
    const humanSignals = this.teamSignals.filter(
      (entry) => entry.handNumber === currentHand && entry.seatId === mySeat,
    );
    return humanSignals[humanSignals.length - 1]?.signal ?? null;
  }

  private setSignalsPopoverOpenInPlace(open: boolean): void {
    const obs = this.transport.getObservation();
    if (
      open &&
      (!obs ||
        obs.phase === 'MATCH_OVER' ||
        this.matchOverClimaxActive ||
        this.resolvingPicaPicaParallel)
    ) {
      return;
    }
    this.signalsPopoverOpen = open;
    if (this.screen === 'table') {
      const patched = patchTableSignalsPopover(
        this.screenRoot,
        open,
        this.getCurrentHumanSentSignal(),
        {
          onSendTeamSignal: (sig) => this.handleHumanTeamSignal(sig),
          onClose: () => this.setSignalsPopoverOpenInPlace(false),
        },
      );
      if (patched) {
        return;
      }
    }
    this.render();
  }

  private patchTableThinkingInPlace(): void {
    const obs = this.transport.getObservation();
    if (this.screen !== 'table' || !obs) {
      return;
    }
    const patched = patchTableThinkingIndicator(
      this.screenRoot,
      obs,
      this.opponentThinking,
      this.oppBubble,
      this.buildTeamTableUiState(),
      this.viewerSeatId,
    );
    if (!patched) {
      this.render();
    }
  }

  private getPartnerSignalsForBot(seatId: SeatId): readonly TeamSignalId[] {
    if (
      !this.matchState ||
      this.matchState.config.playerCount <= 2 ||
      this.matchState.handMode === 'PICA_PICA'
    ) {
      return [];
    }
    const myTeam = (seatId % 2) as 0 | 1;
    const currentHand = this.matchState.handNumber;
    return this.teamSignals
      .filter(
        (entry) =>
          entry.handNumber === currentHand &&
          entry.teamId === myTeam &&
          entry.seatId !== seatId,
      )
      .map((entry) => entry.signal);
  }

  private buildTeamTableUiState(): TeamTableUiState | undefined {
    const obs = this.transport.getObservation();
    if (!obs || obs.config.playerCount <= 2) {
      return undefined;
    }
    const viewerSeat = this.viewerSeatId;
    const layout = getTableSeatLayout(obs.config.playerCount, viewerSeat);
    const currentHand = obs.handNumber;
    const signalsForSeat = (seatId: SeatId): readonly TeamSignalId[] =>
      this.teamSignals
        .filter((entry) => entry.handNumber === currentHand && entry.seatId === seatId)
        .map((entry) => entry.signal);

    let partnerSignals: readonly TeamSignalId[] = [];
    const partnerSignalsBySeat: Partial<Record<SeatId, readonly TeamSignalId[]>> = {};
    if (layout.playerCount === 6) {
      const nwSignals = signalsForSeat(layout.nw);
      const neSignals = signalsForSeat(layout.ne);
      partnerSignalsBySeat[layout.nw] = nwSignals;
      partnerSignalsBySeat[layout.ne] = neSignals;
      partnerSignals = [...nwSignals, ...neSignals];
    } else if (layout.playerCount === 4) {
      const northSignals = signalsForSeat(layout.north);
      partnerSignalsBySeat[layout.north] = northSignals;
      partnerSignals = northSignals;
    }
    const sentSignal = this.getCurrentHumanSentSignal();

    return {
      seatBubbles: this.seatBubbles,
      partnerSignals,
      partnerSignalsBySeat,
      sentSignal,
      thinkingSeatId: this.botThinkingSeatId,
      signalsPopoverOpen: this.signalsPopoverOpen,
      resolvingPicaPicaParallel: this.resolvingPicaPicaParallel,
    };
  }

  public getAdUiState(): AdUiStateSnapshot {
    const obs = this.transport.getObservation();
    if (this.screen === 'match_over') {
      return { isHandActive: false, moment: 'match_over' };
    }
    if (
      this.screen === 'tournament' &&
      this.activeTournament &&
      this.activeTournament.status === 'eliminated_pending'
    ) {
      return { isHandActive: false, moment: 'tournament_elimination' };
    }
    if (
      this.screen === 'setup' ||
      this.screen === 'ranked' ||
      this.screen === 'tournaments' ||
      this.screen === 'tournament'
    ) {
      return { isHandActive: false, moment: 'lobby' };
    }
    const isHandActive =
      this.screen === 'table' && obs !== null && obs.phase !== 'MATCH_OVER';
    if (isHandActive) {
      return { isHandActive: true, moment: 'active_hand' };
    }
    return { isHandActive: false, moment: 'other' };
  }

  private resolveAppMatchMode(): AppMatchMode {
    if (this.activeOnlineBotMatch !== null) {
      return this.activeOnlineBotMatch.competitionKind === 'tournament' ? 'tournament' : 'pve';
    }
    if (this.transport.kind === 'remote') {
      return this.onlineSession?.getActiveRoomCompetitionKind() === 'tournament'
        ? 'tournament'
        : 'pvp';
    }
    return this.activeMatchContext.mode === 'tournament' ? 'tournament' : 'pve';
  }

  private launchTableMatch(
    rules: RulesConfig,
    aiDifficulty: DifficultyId,
    aiPersonality: PersonalityId,
    context: ActiveMatchContext,
    onlineBotMatch: OnlineBotMatchLaunchInfo | null = null,
  ): void {
    if (this.onlineSession !== null) {
      this.switchToLocalTransport(false);
    }
    if (!this.localTransport) {
      return;
    }
    this.clearTimers();
    this.turnGeneration += 1;

    const effectiveRules: RulesConfig = {
      ...rules,
      playerCount: rules.playerCount === 6 ? 6 : rules.playerCount === 4 ? 4 : 2,
    };
    const seed = this.nextMatchSeed();
    const { state, events } = this.localTransport.startMatch(effectiveRules, seed, {
      silent: true,
    });
    this.lastObservedState = this.transport.getObservation();
    this.currentMatchId = generateMatchId(seed);
    this.matchStartedAt = Date.now();
    this.lastEmittedMatchEndKey = null;
    this.activeOnlineBotMatch = onlineBotMatch;
    if (!onlineBotMatch) {
      this.pausedMatch = null;
    }
    this.activeMatchContext = context;
    this.matchAiConfig = { difficulty: aiDifficulty, personality: aiPersonality };
    this.lastCompetitiveReport = null;
    this.competitionSaved = false;

    this.eventBus?.emit('match:start', {
      mode: this.resolveAppMatchMode(),
      botTier: aiDifficulty,
      matchId: this.currentMatchId,
      playerCount: effectiveRules.playerCount,
      targetScore: effectiveRules.targetScore,
      withFlor: effectiveRules.withFlor,
    });

    this.aiTurnCounter = 0;
    this.botRngState = (seed ^ 0x9e3779b9) >>> 0 || 1;
    this.banterState = createInitialBanterState(seed);
    this.hadRecentCallOrReveal = false;
    this.opponentThinking = { active: false, text: null };
    this.botThinkingSeatId = null;
    this.pendingBotPacing = null;
    this.publicMatchEvents = [];

    this.screen = 'table';
    this.activeModal = 'none';
    this.persistedSeq = 0;
    this.eventLogs = [];
    this.oppBubble = null;
    this.playerBubble = null;
    this.seatBubbles = {};
    this.emitInitialTeamSignalsForHand(state);
    this.handBreakdown = createEmptyHandBreakdown();
    this.matchBreakdown = createEmptyMatchBreakdown();
    this.pendingAnimHints = {
      lastPlayedCardKey: null,
      freshOppBubbleSeq: null,
      freshPlayerBubbleSeq: null,
      prevScores: [0, 0],
    };

    this.ingestEvents(events, state.handNumber);
    this.prepareOpponentTurnThinking();
    this.render();
    if (onlineBotMatch) {
      this.persistOnlineBotMatchSnapshotNow();
    } else {
      this.enqueuePersistSnapshot(true);
    }
    this.scheduleBotIfNeeded();
  }

  private startOnlineCompetitionBotMatch(launch: OnlineBotMatchLaunchInfo): void {
    const persisted = readPersistedOnlineBotMatch();
    if (
      persisted &&
      persisted.launch.competitionId === launch.competitionId &&
      persisted.launch.matchId === launch.matchId
    ) {
      this.restoreFromSnapshot(persisted.snapshot, true, persisted.launch);
      this.persistedSeq = 1;
      this.prepareOpponentTurnThinking();
      this.render();
      this.scheduleBotIfNeeded();
      return;
    }
    clearPersistedOnlineBotMatch();
    this.launchTableMatch(
      {
        ...this.config,
        targetScore: launch.targetScore,
        withFlor: launch.withFlor,
        playerCount: 2,
      },
      launch.bot.difficulty,
      launch.bot.personality,
      {
        mode: 'quick',
        opponentId: launch.bot.botId,
        opponentName: launch.bot.displayName,
        opponentEloAtStart: launch.bot.elo,
      },
      launch,
    );
  }

  private resolveQuickMatchPersonality(): PersonalityId {
    if (this.settings.quickPersonality !== 'aleatoria') {
      return this.settings.quickPersonality;
    }
    const idx = Math.floor(Math.random() * PERSONALITY_ORDER.length);
    return PERSONALITY_ORDER[idx] ?? 'equilibrado';
  }

  private startQuickMatch(useQuickModalTarget = true): void {
    const targetScore = useQuickModalTarget ? this.quickMatchTargetScore : this.config.targetScore;
    const withFlor = useQuickModalTarget ? this.quickMatchWithFlor : this.config.withFlor;
    const playerCount = useQuickModalTarget ? this.quickMatchPlayerCount : 2;
    const chosenPersonality = this.resolveQuickMatchPersonality();
    const effectiveAi = this.resolveQuickPveMatchAi
      ? this.resolveQuickPveMatchAi(this.settings.difficulty, chosenPersonality)
      : { difficulty: this.settings.difficulty, personality: chosenPersonality };
    this.launchTableMatch(
      { ...this.config, targetScore, withFlor, playerCount },
      effectiveAi.difficulty,
      effectiveAi.personality,
      { mode: 'quick' },
    );
  }

  private startRematch(): void {
    if (!this.matchState) {
      this.startQuickMatch(true);
      return;
    }
    const exactConfig: RulesConfig = { ...this.matchState.config };
    const chosenPersonality = this.resolveQuickMatchPersonality();
    const effectiveAi = this.resolveQuickPveMatchAi
      ? this.resolveQuickPveMatchAi(this.settings.difficulty, chosenPersonality)
      : { difficulty: this.settings.difficulty, personality: chosenPersonality };
    this.launchTableMatch(
      exactConfig,
      effectiveAi.difficulty,
      effectiveAi.personality,
      { mode: 'quick' },
    );
  }

  private startRankedMatch(): void {
    const human = getHumanParticipant(this.league);
    let opp = getParticipantById(this.league, this.league.nextOpponentId);
    if (!opp || opp.isHuman) {
      const picked = pickRankedOpponent(
        this.league.participants,
        human.elo,
        this.league.recentOpponentIds,
        this.league.rngState,
      );
      opp = getParticipantById(this.league, picked.opponentId);
      this.league = {
        ...this.league,
        nextOpponentId: picked.opponentId,
        rngState: picked.nextRngState,
      };
    }
    if (!opp || !opp.botConfig) {
      this.startQuickMatch();
      return;
    }

    this.launchTableMatch(
      { ...this.config, playerCount: 2 },
      opp.botConfig.difficulty,
      opp.botConfig.personality,
      {
        mode: 'ranked',
        opponentId: opp.playerId,
        opponentName: opp.displayName,
        opponentEloAtStart: opp.elo,
        playerEloAtStart: human.elo,
      },
    );
  }

  private startNewTournament(): void {
    if (this.pausedMatch?.matchContext?.mode === 'tournament') {
      this.pausedMatch = null;
      this.enqueueClearSnapshot();
    }
    this.tournamentConfirmState = 'none';
    const seed = this.nextMatchSeed();
    const res = createTournament(this.league, {
      size: this.tournamentDraftSize,
      targetScore: this.config.targetScore,
      withFlor: this.config.withFlor,
      seed,
      nowMs: Date.now(),
    });
    this.activeTournament = res.tournament;
    this.league = res.league;
    this.selectedBracketRound = 0;
    this.selectedBracketMatchId = null;
    this.screen = 'tournament';
    this.activeModal = 'none';
    this.ensureTournamentViewLoaded();
    this.enqueuePersistLeague();
    this.enqueuePersistTournament();
    this.render();
  }

  private openTournamentScreen(): void {
    if (!this.activeTournament) {
      return;
    }
    this.tournamentConfirmState = 'none';
    this.selectedBracketRound = Math.min(
      this.activeTournament.rounds.length - 1,
      this.activeTournament.currentRoundIndex,
    );
    this.screen = 'tournament';
    this.activeModal = 'none';
    this.ensureTournamentViewLoaded();
    this.render();
  }

  private discardActiveTournament(): void {
    if (this.pausedMatch?.matchContext?.mode === 'tournament') {
      this.pausedMatch = null;
      this.enqueueClearSnapshot();
    }
    this.tournamentConfirmState = 'none';
    this.activeTournament = null;
    this.selectedBracketMatchId = null;
    if (this.screen === 'tournament') {
      this.screen = 'tournaments';
    }
    this.enqueuePersistTournament();
    this.render();
  }

  private startCurrentTournamentMatch(): void {
    if (!this.activeTournament) {
      return;
    }
    const slot = getCurrentHumanTournamentMatch(this.activeTournament);
    if (!slot || !slot.playerAId || !slot.playerBId) {
      return;
    }
    const human = getHumanParticipant(this.league);
    const humanIsA = slot.playerAId === this.activeTournament.humanPlayerId;
    const oppId = humanIsA ? slot.playerBId : slot.playerAId;
    const opp = getParticipantById(this.league, oppId);
    if (!opp || !opp.botConfig) {
      return;
    }
    const roundLabel =
      this.activeTournament.rounds[this.activeTournament.currentRoundIndex]?.label ?? 'Llave';

    const tournRules: RulesConfig = {
      ...this.config,
      targetScore: this.activeTournament.targetScore,
      withFlor: this.activeTournament.withFlor,
      playerCount: 2,
    };

    this.launchTableMatch(tournRules, opp.botConfig.difficulty, opp.botConfig.personality, {
      mode: 'tournament',
      opponentId: opp.playerId,
      opponentName: opp.displayName,
      opponentEloAtStart: opp.elo,
      playerEloAtStart: human.elo,
      tournamentId: this.activeTournament.tournamentId,
      tournamentSize: this.activeTournament.size,
      roundIndex: slot.roundIndex,
      matchIndex: slot.matchIndex,
      roundLabel,
    });
  }

  private handleSimulateRemainingTournament(): void {
    if (!this.activeTournament || this.activeTournament.status === 'completed') {
      return;
    }
    const res = simulateRemainingTournament(this.activeTournament, this.league, Date.now());
    this.activeTournament = res.tournament;
    this.league = res.league;
    this.selectedBracketRound = this.activeTournament.rounds.length - 1;
    this.enqueuePersistLeague();
    this.enqueuePersistTournament();
    this.render();
  }

  private finishAndClearTournament(): void {
    this.activeTournament = null;
    this.selectedBracketMatchId = null;
    this.screen = 'tournaments';
    this.enqueuePersistTournament();
    this.render();
  }

  private resumePausedMatch(): void {
    if (!this.pausedMatch) {
      return;
    }
    const snapshot = this.pausedMatch;
    this.restoreFromSnapshot(snapshot, true);
    this.prepareOpponentTurnThinking();
    this.render();
    this.enqueuePersistSnapshot(true);
    this.scheduleBotIfNeeded();
  }

  private pauseToMenu(): void {
    if (this.activeOnlineBotMatch !== null) {
      return;
    }
    if (this.tutorialController) {
      this.exitTutorial('setup');
      return;
    }
    this.clearTimers();
    this.turnGeneration += 1;
    const snapshot = this.localTransport ? this.buildSnapshot(false) : null;
    this.pausedMatch = snapshot;
    const mode = this.activeMatchContext.mode;
    this.localTransport?.loadState(null, { silent: true });
    this.lastObservedState = null;
    this.currentMatchId = null;
    this.publicMatchEvents = [];
    this.activeModal = 'none';
    this.screen = mode === 'ranked' ? 'ranked' : mode === 'tournament' ? 'tournaments' : 'setup';
    this.render();
    if (snapshot) {
      this.enqueuePersistSnapshot(false, snapshot);
    }
  }

  private abandonToMenu(): void {
    if (this.tutorialController) {
      this.exitTutorial('setup');
      return;
    }
    this.clearTimers();
    this.turnGeneration += 1;

    if (this.transport.kind === 'remote') {
      const hasLinkedComp = Boolean(this.onlineSession?.getActiveRoomCompetition());
      this.switchToLocalTransport(true);
      this.lastObservedState = null;
      this.currentMatchId = null;
      this.publicMatchEvents = [];
      this.activeModal = 'none';
      if (hasLinkedComp && this.onlineSession) {
        void this.releaseScorerWakeLock();
        this.screen = 'online';
        this.onlineSession.returnToCompetitionFromMatch();
        this.render();
        return;
      }
      this.screen = 'setup';
      this.render();
      return;
    }

    if (this.activeOnlineBotMatch !== null) {
      const botLaunch = this.activeOnlineBotMatch;
      const abandonedState = this.matchState;
      const target = botLaunch.targetScore;
      const myScore = abandonedState ? Math.min(abandonedState.teams[0].score, target - 1) : 0;
      const handsPlayed = Math.max(1, this.matchBreakdown.handsPlayed);
      this.clearOnlineBotMatchPersistence();
      this.activeOnlineBotMatch = null;
      this.localTransport?.loadState(null, { silent: true });
      this.lastObservedState = null;
      this.currentMatchId = null;
      this.publicMatchEvents = [];
      this.activeModal = 'none';
      void this.releaseScorerWakeLock();
      this.screen = 'online';
      const reportPromise = this.onlineSession
        ? this.onlineSession
            .reportBotMatchResult(botLaunch, myScore, target, handsPlayed)
            .then(() => this.onlineSession)
        : this.ensureOnlineSessionLoaded().then(async (session) => {
            if (!this.disposed) {
              await session.reportBotMatchResult(botLaunch, myScore, target, handsPlayed);
            }
            return session;
          });
      void reportPromise
        .then((session) => {
          if (!this.disposed && this.screen === 'online') {
            session?.returnToCompetitionFromMatch();
            this.render();
          }
        })
        .catch(() => {
          if (!this.disposed && this.screen === 'online') {
            this.openOnlineScreen('create', undefined, {
              section: botLaunch.competitionKind,
              restoreCompetitionId: botLaunch.competitionId,
            });
          }
        });
      this.render();
      return;
    }

    const abandonedState = this.matchState;
    const abandonedMatchId = this.currentMatchId;
    const mode = this.activeMatchContext.mode;

    // Forfeit settlement in competitive modes to prevent Elo dodging
    if (
      abandonedState &&
      abandonedState.phase !== 'MATCH_OVER' &&
      abandonedMatchId &&
      (mode === 'ranked' || mode === 'tournament')
    ) {
      this.settleCompetitiveResult(
        abandonedMatchId,
        abandonedState.teams[0].score,
        abandonedState.config.targetScore,
        false,
        abandonedState.config.targetScore,
        this.matchBreakdown.handsPlayed,
      );
      this.enqueuePersistLeague();
      if (mode === 'tournament') {
        this.enqueuePersistTournament();
      }
    }

    this.localTransport?.loadState(null, { silent: true });
    this.lastObservedState = null;
    this.currentMatchId = null;
    this.pausedMatch = null;
    this.publicMatchEvents = [];
    this.activeModal = 'none';
    this.enqueueClearSnapshot();

    if (mode === 'tournament' && this.activeTournament) {
      this.screen = 'tournament';
    } else {
      this.screen = mode === 'ranked' ? 'ranked' : 'setup';
    }
    this.render();
  }

  private backToMenu(targetScreen?: 'setup' | 'ranked' | 'tournaments'): void {
    this.clearTimers();
    this.turnGeneration += 1;
    const wasRemote = this.transport.kind === 'remote';
    const wasOnlineBot = this.activeOnlineBotMatch !== null;
    if (wasOnlineBot) {
      this.clearOnlineBotMatchPersistence();
    }
    this.activeOnlineBotMatch = null;
    if (wasRemote) {
      const shouldLeave =
        this.lastObservedState !== null &&
        this.lastObservedState.phase !== 'MATCH_OVER' &&
        !this.onlineSession?.isAbandoned();
      this.switchToLocalTransport(shouldLeave);
    } else {
      this.localTransport?.loadState(null, { silent: true });
    }
    this.lastObservedState = null;
    this.currentMatchId = null;
    this.publicMatchEvents = [];
    this.activeModal = 'none';
    if (targetScreen) {
      this.screen = targetScreen;
    } else if (!wasRemote && !wasOnlineBot && this.activeMatchContext.mode === 'ranked') {
      this.screen = 'ranked';
    } else if (!wasRemote && !wasOnlineBot && this.activeMatchContext.mode === 'tournament') {
      this.screen = 'tournaments';
    } else {
      this.screen = 'setup';
    }
    this.render();
  }

  private beginMatchOverClimax(finalObs: PlayerObservation, playMatchSound = false): void {
    this.aiClient.cancelPending();
    if (this.botTimerId !== null) {
      window.clearTimeout(this.botTimerId);
      this.botTimerId = null;
    }
    if (this.showdownTimerId !== null) {
      window.clearTimeout(this.showdownTimerId);
      this.showdownTimerId = null;
    }
    if (this.matchOverTimerId !== null) {
      window.clearTimeout(this.matchOverTimerId);
      this.matchOverTimerId = null;
    }
    this.activeShowdown = null;
    this.clearMazoArmed();
    this.cancelBubbleTimers();
    this.resolvingPicaPicaParallel = false;
    this.cachedPicaDuel0Tricks = null;
    this.opponentThinking = { active: false, text: null };
    this.botThinkingSeatId = null;
    this.pendingBotPacing = null;
    this.signalsPopoverOpen = false;
    this.activeModal = 'none';

    this.turnGeneration += 1;
    const gen = this.turnGeneration;
    this.matchOverClimaxActive = true;
    this.matchOverEnteredAt = performance.now();

    const won = finalObs.matchWinner === this.viewerTeamId;
    this.calloutSeq += 1;
    this.pendingAnimationCue = {
      ...this.pendingAnimationCue,
      callout: {
        text: won ? '¡GANASTE EL PARTIDO!' : 'FIN DEL PARTIDO',
        tone: won ? 'accept' : 'reject',
        heavy: true,
        seq: this.calloutSeq,
      },
    };

    if (playMatchSound && finalObs.matchWinner !== null) {
      this.sound.play(won ? 'match_win' : 'match_loss');
    }

    this.screen = 'table';
    this.render();

    this.matchOverTimerId = window.setTimeout(() => {
      this.matchOverTimerId = null;
      const curObs = this.transport.getObservation();
      if (gen !== this.turnGeneration || !this.matchOverClimaxActive || !curObs) {
        return;
      }
      this.matchOverClimaxActive = false;
      this.finalizeMatchOver(curObs);
    }, 1100);
  }

  private handleSkipMatchOverClimax(): void {
    const curObs = this.transport.getObservation();
    if (
      !this.matchOverClimaxActive ||
      !curObs ||
      curObs.phase !== 'MATCH_OVER' ||
      performance.now() - this.matchOverEnteredAt < 400
    ) {
      return;
    }
    if (this.matchOverTimerId !== null) {
      window.clearTimeout(this.matchOverTimerId);
      this.matchOverTimerId = null;
    }
    this.matchOverClimaxActive = false;
    this.finalizeMatchOver(curObs);
  }

  private emitMatchEndEvent(finalObs: PlayerObservation): void {
    if (!this.eventBus || finalObs.matchWinner === null) {
      return;
    }
    const myTeam = this.viewerTeamId;
    const oppTeam = getOpposingViewerTeamId(this.viewerSeatId);
    const playerScore = finalObs.teams[myTeam].score;
    const opponentScore = finalObs.teams[oppTeam].score;
    const dedupKey =
      this.currentMatchId ??
      `remote_${finalObs.handNumber}_${playerScore}_${opponentScore}_${finalObs.matchWinner}`;
    if (this.lastEmittedMatchEndKey === dedupKey) {
      return;
    }
    this.lastEmittedMatchEndKey = dedupKey;

    const playerWon = finalObs.matchWinner === myTeam;
    const durationSec =
      this.matchStartedAt > 0 ? Math.max(0, Math.round((Date.now() - this.matchStartedAt) / 1000)) : 0;
    const currentStreak = playerWon ? this.stats.currentStreak + 1 : 0;

    this.eventBus.emit('match:end', {
      mode: this.resolveAppMatchMode(),
      botTier: this.transport.kind === 'remote' ? null : this.matchAiConfig.difficulty,
      matchId: this.currentMatchId,
      result: playerWon ? 'win' : 'loss',
      playerScore,
      opponentScore,
      scoreMargin: playerScore - opponentScore,
      durationSec,
      currentStreak,
    });
  }

  private finalizeMatchOver(finalObs: PlayerObservation, emitLifecycleEvent = true): void {
    this.clearTimers();
    this.turnGeneration += 1;
    this.activeModal = 'none';
    this.competitionSaved = false;

    const myTeam = this.viewerTeamId;
    const oppTeam = getOpposingViewerTeamId(this.viewerSeatId);
    if (this.activeOnlineBotMatch !== null) {
      const botLaunch = this.activeOnlineBotMatch;
      this.clearOnlineBotMatchPersistence();
      this.lastCompetitiveReport = null;
      if (finalObs.matchWinner !== null) {
        const myScore = finalObs.teams[myTeam].score;
        const oppScore = finalObs.teams[oppTeam].score;
        const handsPlayed = Math.max(1, this.matchBreakdown.handsPlayed);
        if (this.onlineSession) {
          void this.onlineSession.reportBotMatchResult(
            botLaunch,
            myScore,
            oppScore,
            handsPlayed,
          );
        } else {
          void this.ensureOnlineSessionLoaded()
            .then((session) => {
              if (!this.disposed) {
                return session.reportBotMatchResult(
                  botLaunch,
                  myScore,
                  oppScore,
                  handsPlayed,
                );
              }
              return undefined;
            })
            .catch(() => undefined);
        }
      }
      if (emitLifecycleEvent) {
        this.emitMatchEndEvent(finalObs);
      }
      this.screen = 'match_over';
      this.render();
      return;
    }

    if (this.localTransport !== null) {
      this.pausedMatch = null;
    }

    if (
      this.localTransport !== null &&
      this.currentMatchId &&
      finalObs.matchWinner !== null &&
      (this.activeMatchContext.mode === 'ranked' || this.activeMatchContext.mode === 'tournament')
    ) {
      this.settleCompetitiveResult(
        this.currentMatchId,
        finalObs.teams[myTeam].score,
        finalObs.teams[oppTeam].score,
        finalObs.matchWinner === myTeam,
        finalObs.config.targetScore,
        this.matchBreakdown.handsPlayed,
      );
    } else {
      this.lastCompetitiveReport = null;
    }

    if (emitLifecycleEvent) {
      this.emitMatchEndEvent(finalObs);
    }

    this.screen = 'match_over';
    if (this.localTransport !== null) {
      this.enqueueRecordFinishedMatch(finalObs);
      this.adBridge?.onMatchOverTransition(this.activeMatchContext.mode === 'quick');
    }
    this.render();
  }

  private tryStartShowdownSequence(
    events: readonly DomainEvent[],
    nextObs: PlayerObservation,
    prevScores: readonly [number, number],
  ): boolean {
    if (this.settings.speed !== 'normal') {
      return false;
    }

    const acceptEvent = events.find(
      (e): e is Extract<DomainEvent, { type: 'ENVIDO_ACCEPTED' | 'FLOR_ACCEPTED' }> =>
        e.type === 'ENVIDO_ACCEPTED' || e.type === 'FLOR_ACCEPTED',
    );
    if (!acceptEvent) {
      return false;
    }

    const isFlor = acceptEvent.type === 'FLOR_ACCEPTED';
    const tone: 'envido' | 'flor' = isFlor ? 'flor' : 'envido';

    const declEvents = events.filter(
      (
        e,
      ): e is Extract<
        DomainEvent,
        {
          type:
            | 'ENVIDO_SCORE_DECLARED'
            | 'ENVIDO_SON_BUENAS'
            | 'FLOR_SCORE_DECLARED'
            | 'FLOR_SON_BUENAS';
        }
      > =>
        e.type === 'ENVIDO_SCORE_DECLARED' ||
        e.type === 'ENVIDO_SON_BUENAS' ||
        e.type === 'FLOR_SCORE_DECLARED' ||
        e.type === 'FLOR_SON_BUENAS',
    );
    if (declEvents.length === 0) {
      return false;
    }

    if (
      nextObs.handMode === 'PICA_PICA' &&
      events.some((e) => e.type === 'HAND_ENDED') &&
      !declEvents.some((e) => e.seatId === this.viewerSeatId)
    ) {
      return false;
    }

    // Track the current best score's team so a teammate raising their own team's score
    // is never labeled "X son mejores".
    let bestTeam: 0 | 1 | null = null;
    const declBubbles: SpeechBubble[] = declEvents.map((ev) => {
      this.eventSeq.value += 1;
      let text: string;
      if (ev.type === 'ENVIDO_SON_BUENAS' || ev.type === 'FLOR_SON_BUENAS') {
        text = 'Son buenas';
      } else {
        const seatTeam = (ev.seatId % 2) as 0 | 1;
        if (bestTeam !== null && bestTeam !== seatTeam) {
          text = `${ev.score} son mejores`;
        } else {
          text = isFlor ? `Flor de ${ev.score}` : `Tengo ${ev.score}`;
        }
        bestTeam = seatTeam;
      }
      return {
        seatId: ev.seatId,
        text,
        tone,
        seq: this.eventSeq.value,
      };
    });

    const viewerSeat = this.viewerSeatId;
    const myTeam = this.viewerTeamId;
    const oppSeat = getSeatAtRelativeOffset(viewerSeat, 1, nextObs.config.playerCount);
    const isTeamMode = nextObs.config.playerCount > 2;
    const rivalShort = isTeamMode
      ? 'Ellos'
      : this.tutorialController
        ? 'Don Segundo'
        : this.transport.kind === 'remote'
          ? resolveRivalDisplayName(this.viewerSeatId, this.seatNamesMap, 'Rival')
          : (this.seatNamesMap?.[oppSeat] ?? this.activeMatchContext.opponentName ?? 'la IA');
    const summaryText =
      acceptEvent.winnerTeam === myTeam
        ? `${isTeamMode ? '¡Ganamos' : '¡Ganaste'} ${isFlor ? 'la Flor' : 'el Envido'} (+${acceptEvent.points})!`
        : `${isFlor ? 'Flor' : 'Envido'} para ${rivalShort} (+${acceptEvent.points})`;

    this.calloutSeq += 1;
    const summaryCallout: CalloutCue = {
      text: summaryText,
      tone,
      heavy: acceptEvent.points >= 3,
      seq: this.calloutSeq,
    };

    const beats: ShowdownBeat[] = [];
    if (declBubbles.length <= 2) {
      const manoBubble = declBubbles[0]!;
      const pieBubble = declBubbles[1] ?? null;

      const beat1Opp = manoBubble.seatId === oppSeat ? manoBubble : null;
      const beat1Player = manoBubble.seatId === viewerSeat ? manoBubble : null;
      const beat1Seats: Partial<Record<SeatId, SpeechBubble>> = { [manoBubble.seatId]: manoBubble };

      const beat2Opp =
        pieBubble && pieBubble.seatId === oppSeat ? pieBubble : beat1Opp;
      const beat2Player =
        pieBubble && pieBubble.seatId === viewerSeat ? pieBubble : beat1Player;
      const beat2Seats: Partial<Record<SeatId, SpeechBubble>> = {};
      for (const bubble of declBubbles) {
        beat2Seats[bubble.seatId] = bubble;
      }

      beats.push(
        {
          oppBubble: beat1Opp,
          playerBubble: beat1Player,
          seatBubbles: beat1Seats,
          summaryBanner: { summaryText: null, tone, canSkip: true },
          callout: null,
          showNewScore: false,
          awardSoundPoints: 0,
          durationMs: 950,
        },
        {
          oppBubble: beat2Opp,
          playerBubble: beat2Player,
          seatBubbles: beat2Seats,
          summaryBanner: { summaryText: null, tone, canSkip: true },
          callout: null,
          showNewScore: false,
          awardSoundPoints: 0,
          durationMs: 1100,
        },
        {
          oppBubble: beat2Opp,
          playerBubble: beat2Player,
          seatBubbles: beat2Seats,
          summaryBanner: { summaryText, tone, canSkip: true },
          callout: summaryCallout,
          showNewScore: true,
          awardSoundPoints: acceptEvent.points,
          durationMs: 1150,
        },
      );
    } else {
      // Progressive per-seat beats for 4-player and 6-player mesas
      const runningSeats: Partial<Record<SeatId, SpeechBubble>> = {};
      let runningOpp: SpeechBubble | null = null;
      let runningPlayer: SpeechBubble | null = null;

      for (let i = 0; i < declBubbles.length; i += 1) {
        const bubble = declBubbles[i]!;
        const ev = declEvents[i]!;
        runningSeats[bubble.seatId] = bubble;
        if (bubble.seatId === oppSeat) {
          runningOpp = bubble;
        } else if (bubble.seatId === viewerSeat) {
          runningPlayer = bubble;
        }
        const isSonBuenas = ev.type === 'ENVIDO_SON_BUENAS' || ev.type === 'FLOR_SON_BUENAS';
        const beatDuration = isSonBuenas
          ? 380
          : declBubbles.length >= 5
            ? 560
            : 640;
        beats.push({
          oppBubble: runningOpp,
          playerBubble: runningPlayer,
          seatBubbles: { ...runningSeats },
          summaryBanner: { summaryText: null, tone, canSkip: true },
          callout: null,
          showNewScore: false,
          awardSoundPoints: 0,
          durationMs: beatDuration,
        });
      }

      beats.push({
        oppBubble: runningOpp,
        playerBubble: runningPlayer,
        seatBubbles: { ...runningSeats },
        summaryBanner: { summaryText, tone, canSkip: true },
        callout: summaryCallout,
        showNewScore: true,
        awardSoundPoints: acceptEvent.points,
        durationMs: 1100,
      });
    }

    this.cancelBubbleTimers();
    if (this.showdownTimerId !== null) {
      window.clearTimeout(this.showdownTimerId);
      this.showdownTimerId = null;
    }

    this.activeShowdown = {
      beats,
      beatIndex: 0,
      prevScores,
      awardSoundPlayed: false,
    };
    return true;
  }

  private applyCurrentShowdownBeat(): void {
    const seq = this.activeShowdown;
    if (!seq) {
      return;
    }
    const beat = seq.beats[seq.beatIndex];
    if (!beat) {
      return;
    }
    this.oppBubble = beat.oppBubble;
    this.playerBubble = beat.playerBubble;
    if (beat.seatBubbles) {
      this.seatBubbles = { ...beat.seatBubbles };
    }
    this.pendingAnimHints = {
      ...this.pendingAnimHints,
      freshOppBubbleSeq: beat.oppBubble?.seq ?? null,
      freshPlayerBubbleSeq: beat.playerBubble?.seq ?? null,
      prevScores: seq.prevScores,
    };
    if (beat.callout) {
      this.pendingAnimationCue = {
        ...this.pendingAnimationCue,
        callout: beat.callout,
      };
    }
    if (beat.awardSoundPoints > 0 && !seq.awardSoundPlayed) {
      seq.awardSoundPlayed = true;
      this.sound.play('score_tick', Math.min(3, beat.awardSoundPoints));
    }
    this.render();
  }

  private scheduleNextShowdownBeat(): void {
    const seq = this.activeShowdown;
    if (!seq) {
      return;
    }
    const beat = seq.beats[seq.beatIndex];
    if (!beat) {
      this.finishShowdownSequence();
      return;
    }
    const gen = this.turnGeneration;
    this.showdownTimerId = window.setTimeout(() => {
      this.showdownTimerId = null;
      if (gen !== this.turnGeneration || this.activeShowdown !== seq) {
        return;
      }
      if (seq.beatIndex + 1 < seq.beats.length) {
        seq.beatIndex += 1;
        this.applyCurrentShowdownBeat();
        this.scheduleNextShowdownBeat();
      } else {
        this.finishShowdownSequence();
      }
    }, beat.durationMs);
  }

  private skipShowdownSequence(): void {
    const seq = this.activeShowdown;
    if (!seq) {
      return;
    }
    if (this.showdownTimerId !== null) {
      window.clearTimeout(this.showdownTimerId);
      this.showdownTimerId = null;
    }
    if (!seq.awardSoundPlayed) {
      const lastBeat = seq.beats[seq.beats.length - 1];
      if (lastBeat && lastBeat.awardSoundPoints > 0) {
        seq.awardSoundPlayed = true;
        this.sound.play('score_tick', Math.min(3, lastBeat.awardSoundPoints));
      }
    }
    this.finishShowdownSequence();
  }

  private finishShowdownSequence(): void {
    this.activeShowdown = null;
    const obs = this.transport.getObservation();
    if (!obs) {
      return;
    }
    if (obs.phase === 'MATCH_OVER') {
      if (this.tutorialController) {
        this.exitTutorial('learn');
        return;
      }
      this.beginMatchOverClimax(obs, true);
      return;
    }
    if (obs.phase === 'HAND_OVER') {
      this.handOverEnteredAt = performance.now();
    }
    this.scheduleBubbleAutoHide(false);
    if (this.tutorialController) {
      this.render();
      this.scheduleTutorialBotIfNeeded();
      return;
    }
    this.prepareOpponentTurnThinking();
    this.render();
    this.scheduleBotIfNeeded();
  }

  private handleRequestMazo(): void {
    const obs = this.transport.getObservation();
    if (
      !obs ||
      obs.phase === 'MATCH_OVER' ||
      this.matchOverClimaxActive ||
      this.resolvingPicaPicaParallel ||
      this.activeShowdown ||
      this.onlineSession?.isSubmittingAction() ||
      this.onlineSession?.isAbandoned()
    ) {
      return;
    }
    const mazoAction = obs.legalActions.find((a) => a.type === 'GO_TO_MAZO');
    if (!mazoAction) {
      return;
    }
    if (isCriticalMazo(obs, this.viewerSeatId)) {
      this.clearMazoArmed(true);
      this.openModal('mazo_confirm');
      return;
    }
    if (this.mazoConfirmArmed) {
      this.clearMazoArmed(true);
      this.dispatchAction(mazoAction);
      return;
    }
    this.mazoConfirmArmed = true;
    if (this.mazoArmedTimerId !== null) {
      window.clearTimeout(this.mazoArmedTimerId);
    }
    this.mazoArmedTimerId = window.setTimeout(() => {
      this.mazoArmedTimerId = null;
      this.clearMazoArmed(true);
    }, 2600);
    this.syncMazoButtonInPlace(true);
  }

  private handleAdvanceHandFromFelt(): void {
    const obs = this.transport.getObservation();
    if (
      !obs ||
      obs.phase !== 'HAND_OVER' ||
      this.activeShowdown ||
      this.matchOverClimaxActive ||
      this.resolvingPicaPicaParallel ||
      this.onlineSession?.isSubmittingAction() ||
      this.onlineSession?.isAbandoned() ||
      performance.now() - this.handOverEnteredAt < 400
    ) {
      return;
    }
    this.dispatchAction({ type: 'START_NEXT_HAND' });
  }

  private buildDuel0FrozenTricks(
    prevObs: PlayerObservation,
    stepEvents: readonly DomainEvent[],
  ): readonly TrickState[] {
    const tricks = prevObs.tricks.map((t) => ({
      plays: t.plays.slice(),
      winnerTeam: t.winnerTeam,
      winnerSeatId: t.winnerSeatId,
    }));
    for (const ev of stepEvents) {
      if (ev.type === 'CARD_PLAYED') {
        const slot = tricks[ev.trickIndex];
        if (slot && !slot.plays.some((p) => p.seatId === ev.seatId && p.card.id === ev.card.id)) {
          slot.plays = [...slot.plays, { seatId: ev.seatId, card: ev.card }];
        }
      } else if (ev.type === 'TRICK_RESOLVED') {
        const slot = tricks[ev.trickIndex];
        if (slot) {
          slot.winnerTeam = ev.winnerTeam;
          slot.winnerSeatId = ev.winnerSeatId;
        }
      }
    }
    return tricks;
  }

  private async resolvePicaPicaParallelDuels(
    scoresBeforePica: readonly [number, number],
  ): Promise<void> {
    if (!this.localTransport || !this.matchState || this.resolvingPicaPicaParallel) {
      return;
    }
    this.resolvingPicaPicaParallel = true;
    this.opponentThinking = { active: false, text: null };
    this.botThinkingSeatId = null;
    this.pendingBotPacing = null;
    const gen = this.turnGeneration;

    // Render explicit "Resolviendo mesas paralelas…" status on table before batch loop
    this.render();

    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 16);
    });

    const aiConfig = {
      difficulty: this.matchAiConfig.difficulty,
      personality: this.matchAiConfig.personality,
    };
    const finalSummaryEvents: DomainEvent[] = [];
    let guard = 0;

    while (
      gen === this.turnGeneration &&
      this.localTransport &&
      this.matchState &&
      this.matchState.handMode === 'PICA_PICA' &&
      this.matchState.phase !== 'HAND_OVER' &&
      this.matchState.phase !== 'MATCH_OVER' &&
      (this.matchState.picaPica?.activeDuelIndex ?? 0) > 0 &&
      guard < 160
    ) {
      guard += 1;
      const botSeat = this.matchState.activeSeatId;
      if (botSeat === null) {
        break;
      }
      this.aiTurnCounter += 1;
      const baseSeed = this.lastUsedSeed ?? 1;
      const turnSeed = (baseSeed ^ Math.imul(this.aiTurnCounter, 0x9e3779b9)) >>> 0;
      const botObservation = this.localTransport.getObservationForSeat(botSeat);
      if (!botObservation) {
        break;
      }
      const historySnapshot = this.publicMatchEvents.slice();

      const decision = await this.aiClient.decide(
        botObservation,
        aiConfig,
        historySnapshot,
        turnSeed,
        [],
      );
      if (
        !decision ||
        gen !== this.turnGeneration ||
        !this.localTransport ||
        !this.matchState ||
        this.matchState.activeSeatId !== botSeat
      ) {
        return;
      }

      const step = this.localTransport.applyActionInternal(decision.action, { silent: true });
      const nextState = this.localTransport.getState();
      if (!step.accepted || !step.observation || !nextState) {
        break;
      }
      this.lastObservedState = step.observation;
      const sanitized = toPublicAiEvents(step.events);
      if (sanitized.length > 0) {
        this.publicMatchEvents.push(...sanitized);
      }

      if (nextState.phase === 'HAND_OVER' || nextState.phase === 'MATCH_OVER') {
        for (const ev of step.events) {
          if (
            ev.type === 'POINTS_AWARDED' ||
            ev.type === 'HAND_ENDED' ||
            ev.type === 'MATCH_ENDED'
          ) {
            finalSummaryEvents.push(ev);
          }
        }
      }
    }

    if (gen !== this.turnGeneration || !this.matchState) {
      return;
    }

    this.resolvingPicaPicaParallel = false;
    this.cachedPicaDuel0Tricks = null;
    this.lastObservedState = this.transport.getObservation();

    // Credit category-preserving Pica-Pica points and log hand summary with card/call/point audio muted
    if (finalSummaryEvents.length > 0) {
      this.ingestEvents(finalSummaryEvents, this.matchState.handNumber, scoresBeforePica, {
        suppressAllAudio: true,
        suppressShowdownBubbles: true,
      });
    }

    const finalObs = this.transport.getObservation();
    if (finalObs?.phase === 'MATCH_OVER') {
      this.beginMatchOverClimax(finalObs, true);
      return;
    }

    this.handOverEnteredAt = performance.now();
    this.render();
    this.enqueuePersistSnapshot(true);
  }

  private handleTransportUpdate(update: TransportUpdate): void {
    if (this.disposed) {
      return;
    }
    if (update.type === 'TEAM_SIGNAL') {
      this.applyIncomingTeamSignal(update.payload);
      return;
    }
    if (update.type === 'CONNECTION_STATUS') {
      this.onlineSession?.handleConnectionStatus(update, this.transport.getObservation() !== null);
      return;
    }
    if (this.isHandlingLocalDispatch) {
      return;
    }
    if (!update.observation) {
      this.lastObservedState = null;
      return;
    }

    if (this.transport.kind === 'remote') {
      this.actionDispatchInFlight = false;
      this.onlineSession?.setSubmittingAction(false, false);

      const abandoned = this.onlineSession?.getAbandonedInfoFromTransport() ?? null;
      if (abandoned) {
        this.lastObservedState = update.observation;
        this.clearTimers();
        const firstReport = this.onlineSession
          ? this.onlineSession.markAbandoned(
              abandoned.byName,
              abandoned.winnerTeam === this.viewerTeamId,
            )
          : false;
        this.activeModal = 'none';
        this.signalsPopoverOpen = false;
        this.screen = 'table';
        if (firstReport) {
          this.eventSeq.value += 1;
          const abandonText = `${abandoned.byName} abandonó la partida.`;
          this.eventLogs = [
            ...this.eventLogs,
            {
              id: this.eventSeq.value,
              handNumber: update.observation.handNumber,
              text: abandonText,
              tone: 'neutral',
            },
          ];
          this.announce(abandonText);
        }
        this.render();
        return;
      }
    }

    const prevObs = this.lastObservedState;
    const enteringFromLobby =
      this.transport.kind === 'remote' && (prevObs === null || this.screen === 'online');
    this.lastObservedState = update.observation;

    if (enteringFromLobby) {
      this.eventLogs = [];
      this.handBreakdown = createEmptyHandBreakdown();
      this.matchBreakdown = {
        ...createEmptyMatchBreakdown(),
        handsPlayed: Math.max(1, update.observation.handNumber),
      };
      this.oppBubble = null;
      this.playerBubble = null;
      this.seatBubbles = {};
      this.teamSignals = [];
      this.signalsPopoverOpen = false;
      this.activeMatchContext = { mode: 'quick' };
      this.lastCompetitiveReport = null;
      this.onlineSession?.onEnteredTableFromLobby();
      if (update.observation.phase === 'HAND_OVER') {
        this.handOverEnteredAt = performance.now();
      }
      this.pendingAnimHints = {
        lastPlayedCardKey: null,
        freshOppBubbleSeq: null,
        freshPlayerBubbleSeq: null,
        prevScores: [update.observation.teams[0].score, update.observation.teams[1].score],
      };
      if (update.source === 'init') {
        this.pendingAnimationCue = {
          dealTriggered: true,
          playedCard: null,
          resolvedTrick: null,
          callout: null,
        };
      }
      if (update.observation.phase === 'MATCH_OVER') {
        if (update.source === 'restore') {
          this.finalizeMatchOver(update.observation, false);
        } else {
          this.screen = 'match_over';
          this.beginMatchOverClimax(update.observation, true);
        }
        return;
      }
      this.matchStartedAt = Date.now();
      this.lastEmittedMatchEndKey = null;
      this.eventBus?.emit('match:start', {
        mode: this.resolveAppMatchMode(),
        botTier: null,
        matchId: null,
        playerCount: update.observation.config.playerCount,
        targetScore: update.observation.config.targetScore,
        withFlor: update.observation.config.withFlor,
      });
      this.screen = 'table';
      if (update.events.length > 0) {
        this.ingestEvents(update.events, update.observation.handNumber);
      }
      this.prepareOpponentTurnThinking();
      this.render();
      return;
    }

    if (
      (update.source === 'remote' || update.source === 'init') &&
      this.screen !== 'table' &&
      this.screen !== 'match_over'
    ) {
      this.screen = update.observation.phase === 'MATCH_OVER' ? 'match_over' : 'table';
    }
    if (prevObs && update.events.length > 0) {
      const startedNextHand = update.observation.handNumber > prevObs.handNumber;
      this.handlePostActionTransition(
        update.observation,
        update.events,
        startedNextHand,
        [prevObs.teams[0].score, prevObs.teams[1].score],
        prevObs.handNumber,
        false,
        null,
      );
      if (update.observation.handNumber > this.matchBreakdown.handsPlayed) {
        this.matchBreakdown = {
          ...this.matchBreakdown,
          handsPlayed: Math.max(this.matchBreakdown.handsPlayed, update.observation.handNumber),
        };
      }
      return;
    }
    if (prevObs && update.observation.handNumber > prevObs.handNumber) {
      this.handBreakdown = createEmptyHandBreakdown();
      this.teamSignals = this.teamSignals.filter(
        (entry) => entry.handNumber === update.observation!.handNumber,
      );
    }
    if (update.observation.handNumber > this.matchBreakdown.handsPlayed) {
      this.matchBreakdown = {
        ...this.matchBreakdown,
        handsPlayed: Math.max(this.matchBreakdown.handsPlayed, update.observation.handNumber),
      };
    }
    if (update.observation.phase === 'HAND_OVER') {
      this.handOverEnteredAt = performance.now();
    }
    if (update.events.length > 0) {
      this.ingestEvents(update.events, update.observation.handNumber);
    }
    if (update.observation.phase === 'MATCH_OVER') {
      this.beginMatchOverClimax(update.observation);
      return;
    }
    this.prepareOpponentTurnThinking();
    this.render();
  }

  private handlePostActionTransition(
    nextObs: PlayerObservation,
    events: readonly DomainEvent[],
    startedNextHand: boolean,
    prevScores: readonly [number, number],
    prevHandNumber: number,
    isOffscreenPicaStep: boolean,
    prevObsForDuel0: PlayerObservation | null,
  ): void {
    this.lastObservedState = nextObs;
    if (nextObs.phase === 'HAND_OVER') {
      this.handOverEnteredAt = performance.now();
    }

    if (startedNextHand) {
      this.handBreakdown = createEmptyHandBreakdown();
      this.cancelBubbleTimers();
      this.oppBubble = null;
      this.playerBubble = null;
      this.seatBubbles = {};
      this.cachedPicaDuel0Tricks = null;
      if (this.matchState) {
        this.emitInitialTeamSignalsForHand(this.matchState);
      } else if (this.transport.kind === 'remote') {
        this.teamSignals = this.teamSignals.filter(
          (entry) => entry.handNumber === nextObs.handNumber,
        );
      }
      this.hadRecentCallOrReveal = false;
      this.matchBreakdown = {
        ...this.matchBreakdown,
        handsPlayed: Math.max(this.matchBreakdown.handsPlayed + 1, nextObs.handNumber),
      };
    }

    const handForEvents = startedNextHand ? nextObs.handNumber : prevHandNumber;
    const startedShowdown = isOffscreenPicaStep
      ? false
      : this.tryStartShowdownSequence(events, nextObs, prevScores);
    this.ingestEvents(events, handForEvents, prevScores, {
      suppressScoreSound: startedShowdown,
      suppressShowdownBubbles: startedShowdown || isOffscreenPicaStep,
      suppressAllAudio: isOffscreenPicaStep,
    });
    this.nextCardWasDragged = false;

    if (startedShowdown) {
      if (this.localTransport) {
        this.enqueuePersistSnapshot(true);
      }
      this.applyCurrentShowdownBeat();
      this.scheduleNextShowdownBeat();
      return;
    }

    if (nextObs.phase === 'MATCH_OVER') {
      this.beginMatchOverClimax(nextObs);
      return;
    }

    // Duel 0 (human) just ended in Pica-Pica -> resolve Duels 1 & 2 cleanly in muted batch
    if (
      this.localTransport &&
      nextObs.handMode === 'PICA_PICA' &&
      (nextObs.picaPica?.activeDuelIndex ?? 0) > 0 &&
      nextObs.phase !== 'HAND_OVER'
    ) {
      if (prevObsForDuel0) {
        this.cachedPicaDuel0Tricks = this.buildDuel0FrozenTricks(prevObsForDuel0, events);
      }
      void this.resolvePicaPicaParallelDuels(prevScores);
      return;
    }

    this.prepareOpponentTurnThinking();
    this.render();
    if (this.localTransport) {
      this.enqueuePersistSnapshot(true);
      this.scheduleBotIfNeeded();
    }
  }

  private dispatchAction(action: Action, options?: { readonly wasDragged?: boolean }): void {
    const currentObs = this.transport.getObservation();
    if (
      !currentObs ||
      currentObs.phase === 'MATCH_OVER' ||
      this.matchOverClimaxActive ||
      this.resolvingPicaPicaParallel ||
      this.activeShowdown ||
      this.actionDispatchInFlight ||
      this.onlineSession?.isSubmittingAction() ||
      this.onlineSession?.isAbandoned()
    ) {
      return;
    }

    this.clearMazoArmed(true);
    this.nextCardWasDragged = options?.wasDragged === true;
    this.opponentThinking = { active: false, text: null };
    this.botThinkingSeatId = null;
    this.signalsPopoverOpen = false;
    this.pendingBotPacing = null;

    if (this.tutorialController) {
      const prevScores: readonly [number, number] = [
        currentObs.teams[0].score,
        currentObs.teams[1].score,
      ];
      const prevHand = currentObs.handNumber;
      const tutRes = this.tutorialController.tryHumanAction(action);
      this.nextCardWasDragged = false;

      if (!tutRes.accepted) {
        this.render();
        return;
      }
      if (tutRes.completed) {
        this.clearTimers();
        this.turnGeneration += 1;
        this.tutorialController = null;
        this.tutorialCompleted = true;
        this.localTransport?.loadState(null, { silent: true });
        this.lastObservedState = null;
        this.oppBubble = null;
        this.playerBubble = null;
        this.screen = 'learn';
        this.render();
        return;
      }

      const tutState = this.tutorialController.getState();
      this.localTransport?.loadState(tutState, { viewerSeatId: 0, silent: true });
      const nextObs = this.transport.getObservation();
      if (!nextObs) {
        return;
      }
      this.lastObservedState = nextObs;
      if (nextObs.phase === 'HAND_OVER') {
        this.handOverEnteredAt = performance.now();
      }
      if (action.type === 'START_NEXT_HAND') {
        this.handBreakdown = createEmptyHandBreakdown();
        this.cancelBubbleTimers();
        this.oppBubble = null;
        this.playerBubble = null;
      }
      const handForEvents =
        action.type === 'START_NEXT_HAND' ? nextObs.handNumber : prevHand;
      const startedShowdown = this.tryStartShowdownSequence(
        tutRes.events,
        nextObs,
        prevScores,
      );
      this.ingestEvents(tutRes.events, handForEvents, prevScores, {
        suppressScoreSound: startedShowdown,
        suppressShowdownBubbles: startedShowdown,
      });
      if (startedShowdown) {
        this.applyCurrentShowdownBeat();
        this.scheduleNextShowdownBeat();
        return;
      }
      this.render();
      this.scheduleTutorialBotIfNeeded();
      return;
    }

    const prevObs = currentObs;
    const prevScores: readonly [number, number] = [
      prevObs.teams[0].score,
      prevObs.teams[1].score,
    ];
    const prevHandNumber = prevObs.handNumber;
    const prevDuelIndex = prevObs.picaPica?.activeDuelIndex ?? 0;
    const isOffscreenPicaStep =
      prevObs.handMode === 'PICA_PICA' && prevDuelIndex > 0;
    const prevObsForDuel0 =
      prevObs.handMode === 'PICA_PICA' && prevDuelIndex === 0
        ? prevObs
        : null;

    const isRemote = this.transport.kind === 'remote';
    const gen = this.turnGeneration;
    this.actionDispatchInFlight = true;
    this.isHandlingLocalDispatch = this.transport.kind === 'local';
    if (isRemote) {
      this.onlineSession?.setSubmittingAction(true, true);
    }

    let dispatchPromise: Promise<ActionDispatchResult>;
    try {
      dispatchPromise = this.transport.dispatchAction(action);
    } catch {
      this.isHandlingLocalDispatch = false;
      this.actionDispatchInFlight = false;
      this.nextCardWasDragged = false;
      if (isRemote && this.onlineSession) {
        this.onlineSession.setActionError('No se pudo enviar la jugada.');
      } else {
        this.render();
      }
      return;
    } finally {
      this.isHandlingLocalDispatch = false;
    }

    void dispatchPromise
      .then((result) => {
        if (this.disposed || gen !== this.turnGeneration) {
          this.actionDispatchInFlight = false;
          this.onlineSession?.setSubmittingAction(false, false);
          return;
        }
        this.actionDispatchInFlight = false;
        if (!result.accepted || !result.observation) {
          this.nextCardWasDragged = false;
          if (isRemote && this.onlineSession) {
            this.onlineSession.setActionError(result.error ?? 'No se pudo enviar la jugada.');
          } else {
            this.render();
          }
          return;
        }
        if (result.observation === this.lastObservedState) {
          this.nextCardWasDragged = false;
          if (isRemote) {
            this.onlineSession?.setSubmittingAction(false, true);
          }
          return;
        }
        if (isRemote) {
          this.onlineSession?.setSubmittingAction(false, false);
        }
        this.handlePostActionTransition(
          result.observation,
          result.events,
          action.type === 'START_NEXT_HAND',
          prevScores,
          prevHandNumber,
          isOffscreenPicaStep,
          prevObsForDuel0,
        );
      })
      .catch(() => {
        if (this.disposed || gen !== this.turnGeneration) {
          this.actionDispatchInFlight = false;
          this.onlineSession?.setSubmittingAction(false, false);
          return;
        }
        this.actionDispatchInFlight = false;
        this.nextCardWasDragged = false;
        if (isRemote && this.onlineSession) {
          this.onlineSession.setActionError('Error de conexión al enviar la jugada.');
        } else {
          this.render();
        }
      });
  }

  private playAudioForEvents(
    events: readonly DomainEvent[],
    suppressScoreSound = false,
  ): void {
    let pointsAwardedThisStep = 0;
    let matchWinner: 0 | 1 | null = null;
    let handStarted = false;
    let cardPlayed = false;
    let accentPlayed = false;
    let acceptPlayed = false;
    let rejectPlayed = false;

    for (const event of events) {
      switch (event.type) {
        case 'MATCH_ENDED':
          matchWinner = event.winnerTeam;
          break;
        case 'HAND_STARTED':
          handStarted = true;
          break;
        case 'CARD_PLAYED':
          cardPlayed = true;
          break;
        case 'ENVIDO_CALLED':
        case 'FLOR_DECLARED':
        case 'FLOR_ESCALATED':
        case 'TRUCO_CALLED':
          accentPlayed = true;
          break;
        case 'ENVIDO_ACCEPTED':
        case 'FLOR_ACCEPTED':
        case 'TRUCO_ACCEPTED':
          acceptPlayed = true;
          break;
        case 'ENVIDO_REJECTED':
        case 'FLOR_ACHICO':
        case 'TRUCO_REJECTED':
        case 'WENT_TO_MAZO':
          rejectPlayed = true;
          break;
        case 'POINTS_AWARDED':
          pointsAwardedThisStep += event.points;
          break;
        default:
          break;
      }
    }

    if (matchWinner !== null && !suppressScoreSound) {
      this.sound.play(matchWinner === this.viewerTeamId ? 'match_win' : 'match_loss');
      return;
    }
    if (handStarted) {
      this.sound.play('card_deal');
    }
    if (cardPlayed) {
      this.sound.play('card_play');
    }
    if (accentPlayed) {
      this.sound.play('call_accent');
    } else if (acceptPlayed) {
      this.sound.play('call_accept');
    } else if (rejectPlayed) {
      this.sound.play('call_reject');
    }
    if (pointsAwardedThisStep > 0 && !suppressScoreSound) {
      this.sound.play('score_tick', Math.min(3, pointsAwardedThisStep));
    }
  }

  private getRivalCallFlavorCategory(
    events: readonly DomainEvent[],
    oppSeatId: SeatId,
  ): CallFlavorCategory | null {
    for (const event of events) {
      if (event.type === 'TRUCO_CALLED' && event.seatId === oppSeatId) {
        return event.level === 1 ? 'truco' : event.level === 2 ? 'retruco' : 'vale4';
      }
      if (event.type === 'ENVIDO_CALLED' && event.seatId === oppSeatId) {
        return event.call === 'ENVIDO'
          ? 'envido'
          : event.call === 'REAL_ENVIDO'
            ? 'real_envido'
            : 'falta_envido';
      }
      if (event.type === 'FLOR_DECLARED' && event.seatId === oppSeatId) {
        return 'flor';
      }
      if (event.type === 'FLOR_ESCALATED' && event.seatId === oppSeatId) {
        return 'contraflor';
      }
      if (event.type === 'TRUCO_ACCEPTED' && event.seatId === oppSeatId) {
        return 'accept';
      }
      if (
        (event.type === 'TRUCO_REJECTED' ||
          event.type === 'ENVIDO_REJECTED' ||
          event.type === 'FLOR_ACHICO') &&
        event.seatId === oppSeatId
      ) {
        return 'reject';
      }
      if (event.type === 'WENT_TO_MAZO' && event.seatId === oppSeatId) {
        return 'mazo';
      }
    }
    return null;
  }

  private detectAmbientMoment(
    events: readonly DomainEvent[],
    obs: PlayerObservation | null,
  ): {
    readonly moment: AmbientMoment;
    readonly probOverride?: number;
  } | null {
    const viewerSeat = this.viewerSeatId;
    const myTeam = this.viewerTeamId;
    const oppTeam = getOpposingViewerTeamId(viewerSeat);
    const oppSeat = obs ? getSeatAtRelativeOffset(viewerSeat, 1, obs.config.playerCount) : 1;
    for (const event of events) {
      if (event.type === 'WENT_TO_MAZO' && event.seatId === viewerSeat) {
        return { moment: 'player_mazo', probOverride: 0.48 };
      }
      if (event.type === 'ENVIDO_ACCEPTED' && obs) {
        const sPlayer = obs.seats[viewerSeat]?.declaredEnvido;
        const sOpp = obs.seats[oppSeat]?.declaredEnvido;
        if (
          sPlayer !== null &&
          sPlayer !== undefined &&
          sOpp !== null &&
          sOpp !== undefined &&
          Math.abs(sPlayer - sOpp) <= 2
        ) {
          return {
            moment: event.winnerTeam === oppTeam ? 'close_envido_won' : 'close_envido_lost',
            probOverride: 0.55,
          };
        }
      }
      if (event.type === 'TRICK_RESOLVED' && event.winnerTeam !== 'TIE' && obs) {
        const trick = obs.tricks[event.trickIndex];
        const botPlay = trick?.plays.find((p) => p.seatId === oppSeat);
        const humanPlay = trick?.plays.find((p) => p.seatId === viewerSeat);
        const botStrong = botPlay !== undefined && getTrucoStrength(botPlay.card) >= 11;
        const humanStrong = humanPlay !== undefined && getTrucoStrength(humanPlay.card) >= 11;
        if (event.winnerTeam === oppTeam && (botStrong || humanStrong || event.trickIndex >= 1)) {
          return { moment: 'won_trick', probOverride: botStrong ? 0.45 : 0.32 };
        }
        if (event.winnerTeam === myTeam && (humanStrong || event.trickIndex >= 1)) {
          return { moment: 'lost_trick', probOverride: 0.32 };
        }
      }
      if (event.type === 'HAND_STARTED' && obs && event.handNumber > 1) {
        const target = obs.config.targetScore;
        if (obs.teams[0].score >= target - 4 || obs.teams[1].score >= target - 4) {
          return { moment: 'decisive_hand', probOverride: 0.52 };
        }
      }
    }
    return null;
  }

  private scheduleBubbleAutoHide(hasRichBubble: boolean): void {
    this.cancelBubbleTimers();
    const seatEntries = Object.entries(this.seatBubbles) as [string, SpeechBubble | undefined][];
    const hasSeatBubbles = seatEntries.some(([, b]) => b !== undefined);
    if (!this.oppBubble && !this.playerBubble && !hasSeatBubbles) {
      return;
    }
    const gen = this.turnGeneration;
    const hideDelayMs = hasRichBubble ? 2900 : 2400;

    this.bubbleTimerId = window.setTimeout(() => {
      this.bubbleTimerId = null;
      const obsNow = this.transport.getObservation();
      if (gen !== this.turnGeneration || !obsNow) {
        return;
      }
      const phase = obsNow.phase;
      if (phase !== 'PLAYING' && phase !== 'HAND_OVER') {
        return;
      }

      const targetOppSeq = this.oppBubble?.seq ?? null;
      const targetPlayerSeq = this.playerBubble?.seq ?? null;
      const targetSeatSeqs: Partial<Record<SeatId, number>> = {};
      for (const seat of [0, 1, 2, 3, 4, 5] as const) {
        const b = this.seatBubbles[seat];
        if (b) {
          targetSeatSeqs[seat] = b.seq;
        }
      }
      if (
        targetOppSeq === null &&
        targetPlayerSeq === null &&
        Object.keys(targetSeatSeqs).length === 0
      ) {
        return;
      }

      this.exitingOppBubbleSeq = targetOppSeq;
      this.exitingPlayerBubbleSeq = targetPlayerSeq;

      if (targetOppSeq !== null) {
        const oppEl = this.screenRoot.querySelector<HTMLElement>(
          `[data-testid="opponent-bubble"][data-bubble-seq="${targetOppSeq}"]`,
        );
        if (oppEl) {
          animateBubbleFadeOutElement(oppEl);
        }
      }
      if (targetPlayerSeq !== null) {
        const playerEl = this.screenRoot.querySelector<HTMLElement>(
          `[data-testid="player-bubble"][data-bubble-seq="${targetPlayerSeq}"]`,
        );
        if (playerEl) {
          animateBubbleFadeOutElement(playerEl);
        }
      }
      for (const seat of [0, 1, 2, 3, 4, 5] as const) {
        const seq = targetSeatSeqs[seat];
        if (seq !== undefined) {
          const seatEl = this.screenRoot.querySelector<HTMLElement>(
            `[data-testid="seat-bubble-${seat}"][data-bubble-seq="${seq}"]`,
          );
          if (seatEl) {
            animateBubbleFadeOutElement(seatEl);
          }
        }
      }

      this.bubbleExitTimerId = window.setTimeout(() => {
        this.bubbleExitTimerId = null;
        const obsInner = this.transport.getObservation();
        if (gen !== this.turnGeneration || !obsInner) {
          return;
        }
        if (
          targetOppSeq !== null &&
          this.oppBubble?.seq === targetOppSeq &&
          this.exitingOppBubbleSeq === targetOppSeq
        ) {
          this.oppBubble = null;
          this.exitingOppBubbleSeq = null;
          this.screenRoot
            .querySelector<HTMLElement>(
              `[data-testid="opponent-bubble"][data-bubble-seq="${targetOppSeq}"]`,
            )
            ?.remove();
        }
        if (
          targetPlayerSeq !== null &&
          this.playerBubble?.seq === targetPlayerSeq &&
          this.exitingPlayerBubbleSeq === targetPlayerSeq
        ) {
          this.playerBubble = null;
          this.exitingPlayerBubbleSeq = null;
          const el = this.screenRoot.querySelector<HTMLElement>(
            `[data-testid="player-bubble"][data-bubble-seq="${targetPlayerSeq}"]`,
          );
          if (el?.parentElement?.classList.contains('player-bubble-wrap')) {
            el.parentElement.remove();
          } else {
            el?.remove();
          }
        }
        for (const seat of [0, 1, 2, 3, 4, 5] as const) {
          const seq = targetSeatSeqs[seat];
          if (seq !== undefined && this.seatBubbles[seat]?.seq === seq) {
            const nextMap = { ...this.seatBubbles };
            delete nextMap[seat];
            this.seatBubbles = nextMap;
            const el = this.screenRoot.querySelector<HTMLElement>(
              `[data-testid="seat-bubble-${seat}"][data-bubble-seq="${seq}"]`,
            );
            if (el?.parentElement?.classList.contains('player-bubble-wrap')) {
              el.parentElement.remove();
            } else {
              el?.remove();
            }
          }
        }
      }, 220);
    }, hideDelayMs);
  }

  private ingestEvents(
    events: readonly DomainEvent[],
    handNumber: number,
    prevScores: readonly [number, number] = [0, 0],
    options?: {
      readonly suppressScoreSound?: boolean;
      readonly suppressShowdownBubbles?: boolean;
      readonly suppressAllAudio?: boolean;
    },
  ): void {
    const sanitized = toPublicAiEvents(events);
    if (sanitized.length > 0 && !this.tutorialController) {
      this.publicMatchEvents.push(...sanitized);
    }

    const obs = this.transport.getObservation();
    const playerCount = obs?.config.playerCount ?? 2;
    const isTeamMode = playerCount > 2;
    const viewerSeat = this.viewerSeatId;
    const myTeam = this.viewerTeamId;
    const oppSeat = getSeatAtRelativeOffset(viewerSeat, 1, playerCount);
    const seatNames = this.seatNamesMap;
    const formatted = formatDomainEvents(
      events,
      handNumber,
      this.eventSeq,
      playerCount,
      viewerSeat,
      seatNames,
    );
    if (formatted.logEntries.length > 0) {
      this.eventLogs = [...this.eventLogs, ...formatted.logEntries];
    }

    const banterEnabled = this.settings.rivalBanterEnabled && !this.tutorialController && !isTeamMode;
    const personality = this.matchAiConfig.personality;
    const callCategory = !isTeamMode ? this.getRivalCallFlavorCategory(events, oppSeat) : null;

    let freshOppSeq: number | null = null;
    let freshPlayerSeq: number | null = null;
    let hasSeatBubbleUpdate = false;
    let hasRichBubble = false;

    if (!options?.suppressShowdownBubbles) {
      for (const bubble of formatted.bubbles) {
        this.seatBubbles = { ...this.seatBubbles, [bubble.seatId]: bubble };
        hasSeatBubbleUpdate = true;
        if (bubble.seatId === oppSeat) {
          let enrichedBubble = bubble;
          if (callCategory !== null) {
            const picked = pickCallFlavorLine(this.banterState, personality, callCategory, banterEnabled);
            this.banterState = picked.nextState;
            if (picked.line) {
              enrichedBubble = { ...bubble, flavorText: picked.line };
              hasRichBubble = true;
            }
          }
          this.oppBubble = enrichedBubble;
          freshOppSeq = enrichedBubble.seq;
        } else if (bubble.seatId === viewerSeat) {
          this.playerBubble = bubble;
          freshPlayerSeq = bubble.seq;
        }
      }
    }

    // Competitive opening greeting on hand 1 or contextual ambient phrase when bot has no call bubble (1v1 only)
    const isMatchOpening = events.some(
      (e) => e.type === 'HAND_STARTED' && e.handNumber === 1,
    );
    if (
      !isTeamMode &&
      !options?.suppressShowdownBubbles &&
      !this.tutorialController &&
      freshOppSeq === null
    ) {
      if (
        isMatchOpening &&
        banterEnabled &&
        this.activeMatchContext.mode !== 'quick' &&
        this.activeMatchContext.opponentId
      ) {
        this.eventSeq.value += 1;
        const greetingText = pickCompetitiveGreeting(
          this.activeMatchContext.opponentId,
          personality,
        );
        this.oppBubble = {
          seatId: oppSeat,
          text: greetingText,
          tone: 'neutral',
          seq: this.eventSeq.value,
        };
        freshOppSeq = this.oppBubble.seq;
        hasRichBubble = true;
      } else {
        const ambient = this.detectAmbientMoment(events, obs);
        if (ambient) {
          const picked = pickAmbientBanterLine(
            this.banterState,
            personality,
            ambient.moment,
            banterEnabled,
            ambient.probOverride,
          );
          this.banterState = picked.nextState;
          if (picked.line) {
            this.eventSeq.value += 1;
            this.oppBubble = {
              seatId: oppSeat,
              text: picked.line,
              tone: 'neutral',
              seq: this.eventSeq.value,
            };
            freshOppSeq = this.oppBubble.seq;
            hasRichBubble = true;
          }
        } else if (events.some((e) => e.type === 'CARD_PLAYED')) {
          this.banterState = stepBanterCooldown(this.banterState);
        }
      }
    }

    for (const event of events) {
      if (
        event.type === 'ENVIDO_CALLED' ||
        event.type === 'ENVIDO_SCORE_DECLARED' ||
        event.type === 'ENVIDO_SON_BUENAS' ||
        event.type === 'ENVIDO_ACCEPTED' ||
        event.type === 'ENVIDO_REJECTED' ||
        event.type === 'FLOR_DECLARED' ||
        event.type === 'FLOR_ESCALATED' ||
        event.type === 'FLOR_SCORE_DECLARED' ||
        event.type === 'FLOR_SON_BUENAS' ||
        event.type === 'FLOR_ACCEPTED' ||
        event.type === 'FLOR_ACHICO' ||
        event.type === 'TRUCO_CALLED' ||
        event.type === 'TRUCO_ACCEPTED' ||
        event.type === 'TRUCO_REJECTED'
      ) {
        this.hadRecentCallOrReveal = true;
        break;
      }
    }

    let lastPlayedCardKey: string | null = null;
    let playedCard: AnimationCue['playedCard'] = null;
    let dealTriggered = false;
    let resolvedTrick: AnimationCue['resolvedTrick'] = null;
    let callout: CalloutCue | null = null;

    for (const event of events) {
      switch (event.type) {
        case 'HAND_STARTED':
          dealTriggered = true;
          break;
        case 'CARD_PLAYED':
          lastPlayedCardKey = `${event.trickIndex}:${event.seatId}:${event.card.id}`;
          playedCard = {
            key: lastPlayedCardKey,
            seatId: event.seatId,
            cardId: event.card.id,
            wasDragged: event.seatId === viewerSeat && this.nextCardWasDragged,
          };
          break;
        case 'TRICK_RESOLVED':
          resolvedTrick = {
            trickIndex: event.trickIndex,
            outcome:
              event.winnerTeam === 'TIE' ? 'parda' : event.winnerTeam === myTeam ? 'you' : 'ia',
          };
          break;
        case 'ENVIDO_CALLED': {
          this.calloutSeq += 1;
          const label =
            event.call === 'ENVIDO'
              ? '¡Envido!'
              : event.call === 'REAL_ENVIDO'
                ? '¡Real Envido!'
                : '¡Falta Envido!';
          callout = {
            text: label,
            tone: 'envido',
            heavy: event.call === 'FALTA_ENVIDO',
            seq: this.calloutSeq,
          };
          break;
        }
        case 'FLOR_DECLARED':
          this.calloutSeq += 1;
          callout = { text: '¡Flor!', tone: 'flor', heavy: false, seq: this.calloutSeq };
          break;
        case 'FLOR_ESCALATED':
          this.calloutSeq += 1;
          callout = {
            text: event.level === 'CONTRAFLOR_RESTO' ? '¡Contraflor al Resto!' : '¡Contraflor!',
            tone: 'flor',
            heavy: event.level === 'CONTRAFLOR_RESTO',
            seq: this.calloutSeq,
          };
          break;
        case 'TRUCO_CALLED':
          this.calloutSeq += 1;
          callout = {
            text:
              event.level === 1
                ? '¡Truco!'
                : event.level === 2
                  ? '¡Quiero Retruco!'
                  : '¡Quiero Vale Cuatro!',
            tone: 'truco',
            heavy: event.level === 3,
            seq: this.calloutSeq,
          };
          break;
        case 'TRUCO_ACCEPTED':
          this.calloutSeq += 1;
          callout = { text: '¡Quiero!', tone: 'accept', heavy: false, seq: this.calloutSeq };
          break;
        case 'ENVIDO_REJECTED':
        case 'TRUCO_REJECTED':
          this.calloutSeq += 1;
          callout = { text: 'No quiero', tone: 'reject', heavy: false, seq: this.calloutSeq };
          break;
        case 'ENVIDO_SON_BUENAS':
        case 'FLOR_SON_BUENAS':
          this.calloutSeq += 1;
          callout = { text: 'Son buenas', tone: 'neutral', heavy: false, seq: this.calloutSeq };
          break;
        case 'WENT_TO_MAZO':
          this.calloutSeq += 1;
          callout = { text: 'Al mazo', tone: 'reject', heavy: false, seq: this.calloutSeq };
          break;
        default:
          break;
      }
    }

    this.pendingAnimHints = {
      lastPlayedCardKey,
      freshOppBubbleSeq: freshOppSeq,
      freshPlayerBubbleSeq: freshPlayerSeq,
      prevScores,
    };
    this.pendingAnimationCue = {
      dealTriggered,
      playedCard,
      resolvedTrick,
      callout,
    };

    if (
      (freshOppSeq !== null || freshPlayerSeq !== null || hasSeatBubbleUpdate) &&
      !options?.suppressShowdownBubbles
    ) {
      this.scheduleBubbleAutoHide(hasRichBubble);
    }

    const humanLabel = this.tutorialController
      ? 'Vos'
      : isTeamMode
        ? 'Nosotros'
        : this.transport.kind === 'remote'
          ? 'Vos'
          : (seatNames?.[viewerSeat] ??
            (this.activeMatchContext.mode === 'quick' ? 'Vos' : this.league.humanDisplayName));
    const rivalShort = this.tutorialController
      ? 'Don Segundo'
      : isTeamMode
        ? 'Ellos'
        : this.transport.kind === 'remote'
          ? resolveRivalDisplayName(viewerSeat, seatNames, 'Rival')
          : (seatNames?.[oppSeat] ?? this.activeMatchContext.opponentName ?? 'IA');

    for (const event of events) {
      if (event.type === 'POINTS_AWARDED') {
        const teamIdx = event.teamId;
        const who = teamIdx === myTeam ? humanLabel : rivalShort;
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

    if (!options?.suppressAllAudio) {
      this.playAudioForEvents(events, options?.suppressScoreSound === true);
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

  private toggleBanter(nextValue?: boolean): void {
    const enabled = nextValue !== undefined ? nextValue : !this.settings.rivalBanterEnabled;
    this.settings = { ...this.settings, rivalBanterEnabled: enabled };
    writeBanterPreference(enabled);
    if (!enabled && this.opponentThinking.active) {
      this.opponentThinking = { active: true, text: null };
    }
    if (this.screen === 'table') {
      this.patchTableThinkingInPlace();
      this.renderModalLayer();
      return;
    }
    this.render();
  }

  private getRivalLabel(): string {
    if (this.tutorialController) {
      return TUTORIAL_RIVAL_NAME;
    }
    if (this.transport.kind === 'remote') {
      return resolveRivalDisplayName(this.viewerSeatId, this.seatNamesMap, 'Rival');
    }
    if (this.activeOnlineBotMatch) {
      return `${this.activeOnlineBotMatch.bot.displayName} · ${this.activeOnlineBotMatch.bot.elo} Elo`;
    }
    if (
      (this.activeMatchContext.mode === 'ranked' || this.activeMatchContext.mode === 'tournament') &&
      this.activeMatchContext.opponentName
    ) {
      const elo = this.activeMatchContext.opponentEloAtStart;
      return elo !== undefined
        ? `${this.activeMatchContext.opponentName} · ${elo} Elo`
        : this.activeMatchContext.opponentName;
    }
    const diffName = getDifficultySpec(this.matchAiConfig.difficulty).shortLabel;
    const persName = getPersonalitySpec(this.matchAiConfig.personality).name;
    return `IA · ${diffName} (${persName})`;
  }

  private getCompetitiveTableInfo(): TableCompetitiveInfo | null {
    if (this.transport.kind === 'remote') {
      return null;
    }
    if (this.activeOnlineBotMatch) {
      return {
        modeBadge:
          this.activeOnlineBotMatch.competitionKind === 'tournament'
            ? 'Torneo online'
            : 'Liga online',
        playerLabel: this.league.humanDisplayName,
      };
    }
    if (this.activeMatchContext.mode === 'ranked') {
      const myElo =
        this.activeMatchContext.playerEloAtStart ?? getHumanParticipant(this.league).elo;
      return {
        modeBadge: 'Ranking',
        playerLabel: `${this.league.humanDisplayName} · ${myElo} Elo`,
      };
    }
    if (this.activeMatchContext.mode === 'tournament') {
      const myElo =
        this.activeMatchContext.playerEloAtStart ?? getHumanParticipant(this.league).elo;
      const size = this.activeMatchContext.tournamentSize ?? 8;
      const rShort =
        this.activeTournament?.rounds[this.activeMatchContext.roundIndex ?? 0]?.shortLabel ??
        this.activeMatchContext.roundLabel ??
        'Copa';
      return {
        modeBadge: `${rShort} · Copa ${size}`,
        playerLabel: `${this.league.humanDisplayName} · ${myElo} Elo`,
      };
    }
    return null;
  }

  private prepareOpponentTurnThinking(): void {
    const obs = this.transport.getObservation();
    const activeSeat = obs?.activeSeatId ?? null;
    if (
      !obs ||
      activeSeat === null ||
      activeSeat === this.viewerSeatId ||
      obs.phase === 'HAND_OVER' ||
      obs.phase === 'MATCH_OVER'
    ) {
      this.opponentThinking = { active: false, text: null };
      this.botThinkingSeatId = null;
      this.pendingBotPacing = null;
      return;
    }

    const decisionKind = obs.phase === 'PLAYING' ? 'play_card' : 'respond_call';
    const effectivePlayerCount: 2 | 4 | 6 =
      obs.handMode === 'PICA_PICA' ? 2 : obs.config.playerCount;
    const pacing = computeBotPacingDelay({
      speed: this.settings.speed,
      decisionKind,
      hadRecentCallOrReveal: this.hadRecentCallOrReveal,
      personality: this.matchAiConfig.personality,
      rngState: this.botRngState,
      playerCount: effectivePlayerCount,
    });
    this.botRngState = pacing.nextRngState;
    this.pendingBotPacing = pacing;
    this.hadRecentCallOrReveal = false;

    let murmurText: string | null = null;
    if (
      this.localTransport !== null &&
      this.settings.speed === 'normal' &&
      obs.config.playerCount === 2
    ) {
      const murmur = pickThinkingMurmur(
        this.banterState,
        this.matchAiConfig.personality,
        this.settings.rivalBanterEnabled,
      );
      this.banterState = murmur.nextState;
      murmurText = murmur.text;
    }
    this.botThinkingSeatId = activeSeat;
    this.opponentThinking = { active: true, text: murmurText };
  }

  private scheduleBotIfNeeded(): void {
    if (this.tutorialController) {
      this.scheduleTutorialBotIfNeeded();
      return;
    }
    if (
      this.transport.kind !== 'local' ||
      !this.localTransport ||
      !this.matchState ||
      this.activeShowdown ||
      this.matchOverClimaxActive ||
      this.resolvingPicaPicaParallel
    ) {
      return;
    }
    const botSeat = this.matchState.activeSeatId;
    if (botSeat === null || botSeat === this.viewerSeatId) {
      return;
    }
    if (this.matchState.phase === 'HAND_OVER' || this.matchState.phase === 'MATCH_OVER') {
      return;
    }

    const isOffscreenPica =
      this.matchState.handMode === 'PICA_PICA' &&
      (this.matchState.picaPica?.activeDuelIndex ?? 0) > 0;
    if (isOffscreenPica) {
      void this.resolvePicaPicaParallelDuels([
        this.matchState.teams[0].score,
        this.matchState.teams[1].score,
      ]);
      return;
    }

    if (this.botTimerId !== null) {
      window.clearTimeout(this.botTimerId);
      this.botTimerId = null;
    }

    if (!this.pendingBotPacing) {
      this.prepareOpponentTurnThinking();
    }

    const gen = this.turnGeneration;
    this.aiTurnCounter += 1;
    const baseSeed = this.lastUsedSeed ?? 1;
    const turnSeed = (baseSeed ^ Math.imul(this.aiTurnCounter, 0x9e3779b9)) >>> 0;
    const targetDelayMs = this.pendingBotPacing?.totalDelayMs ?? 200;
    this.pendingBotPacing = null;
    const botObservation = this.localTransport.getObservationForSeat(botSeat);
    if (!botObservation) {
      return;
    }
    const aiConfig = {
      difficulty: this.matchAiConfig.difficulty,
      personality: this.matchAiConfig.personality,
    };
    const historySnapshot = this.publicMatchEvents.slice();
    const partnerSignals = this.getPartnerSignalsForBot(botSeat);

    void this.aiClient
      .decide(botObservation, aiConfig, historySnapshot, turnSeed, partnerSignals)
      .then((result) => {
        if (!result || gen !== this.turnGeneration || !this.matchState) {
          return;
        }
        if (this.matchState.activeSeatId !== botSeat) {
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
          if (this.matchState.activeSeatId !== botSeat) {
            return;
          }
          this.dispatchAction(result.action);
        }, remainingWait);
      });
  }

  private toggleSound(nextValue?: boolean): void {
    const enabled = nextValue !== undefined ? nextValue : !this.settings.soundEnabled;
    this.settings = { ...this.settings, soundEnabled: enabled };
    this.sound.setEnabled(enabled);
    this.persistPreferences();
    if (this.screen === 'table') {
      if (patchTableMuteButton(this.screenRoot, enabled)) {
        this.renderModalLayer();
        return;
      }
    }
    this.render();
  }

  private changeVolume(volume: number): void {
    const clamped = Math.max(0, Math.min(1, volume));
    this.settings = { ...this.settings, soundVolume: clamped };
    this.sound.setVolume(clamped);
    this.persistPreferences();
  }

  private handleExportBackup(): void {
    this.persistenceQueue = this.persistenceQueue
      .then(async () => {
        await saveLeagueState(this.storage, this.league);
        if (this.activeTournament) {
          await saveActiveTournament(this.storage, this.activeTournament);
        }
        const { filename, json } = await exportBackupJson(this.storage);
        triggerBackupDownload(filename, json);
        this.backupFeedback = {
          kind: 'success',
          message: `Respaldo exportado (${filename}).`,
        };
        if (this.activeModal === 'stats') {
          this.renderModalLayer();
        }
      })
      .catch(() => {
        this.backupFeedback = {
          kind: 'error',
          message: 'No se pudo exportar el respaldo.',
        };
        if (this.activeModal === 'stats') {
          this.renderModalLayer();
        }
      });
  }

  private handleImportBackupFile(file: File): void {
    void file
      .text()
      .then((rawText) => {
        this.persistenceQueue = this.persistenceQueue
          .then(async () => {
            const res = await importBackupJson(this.storage, rawText);
            if (!res.ok) {
              this.backupFeedback = { kind: 'error', message: res.error };
              if (this.activeModal === 'stats') {
                this.renderModalLayer();
              }
              return;
            }
            const { preferences, stats, matchHistory } = res.payload;
            this.stats = stats;
            this.matchHistory = [...matchHistory];
            this.league = await loadOrCreateLeagueState(
              this.storage,
              this.seedOverride ?? randomSeed32(),
            );
            this.activeTournament = await loadActiveTournament(this.storage);
            if (
              this.screen === 'setup' ||
              this.screen === 'ranked' ||
              this.screen === 'tournaments' ||
              this.screen === 'settings'
            ) {
              this.config = { ...preferences.rules, playerCount: 2 };
              this.quickMatchPlayerCount = preferences.quickMatchPlayerCount;
              this.quickMatchTargetScore = this.config.targetScore;
              this.quickMatchWithFlor = this.config.withFlor;
              this.settings = {
                highContrast: preferences.highContrast,
                speed: preferences.speed,
                difficulty: preferences.difficulty,
                personality: preferences.personality,
                quickPersonality: this.settings.quickPersonality,
                soundEnabled: preferences.soundEnabled,
                soundVolume: preferences.soundVolume,
                rivalBanterEnabled: this.settings.rivalBanterEnabled,
              };
            } else {
              this.settings = {
                ...this.settings,
                highContrast: preferences.highContrast,
                soundEnabled: preferences.soundEnabled,
                soundVolume: preferences.soundVolume,
              };
            }
            this.sound.setEnabled(this.settings.soundEnabled);
            this.sound.setVolume(this.settings.soundVolume);
            this.applyThemeAttribute();
            this.backupFeedback = {
              kind: 'success',
              message: `Respaldo importado (${stats.matchesPlayed} partidas restauradas).`,
            };
            this.render();
          })
          .catch(() => {
            this.backupFeedback = {
              kind: 'error',
              message: 'Error inesperado al importar el respaldo.',
            };
            if (this.activeModal === 'stats') {
              this.renderModalLayer();
            }
          });
      })
      .catch(() => {
        this.backupFeedback = {
          kind: 'error',
          message: 'No se pudo leer el archivo seleccionado.',
        };
        if (this.activeModal === 'stats') {
          this.renderModalLayer();
        }
      });
  }

  private openModal(modal: ActiveModal): void {
    this.clearMazoArmed(true);
    if (this.activeModal === 'none') {
      this.focusBeforeModal = document.activeElement as HTMLElement | null;
    }
    if (modal === 'stats') {
      this.backupFeedback = null;
      this.ensureStatsModalLoaded();
    }
    this.activeModal = modal;
    this.renderModalLayer();
  }

  private openPlayerProfile(playerId: string): void {
    this.profileStack = [playerId];
    this.openModal('player_profile');
  }

  private pushPlayerProfile(playerId: string): void {
    if (this.profileStack[this.profileStack.length - 1] === playerId) {
      return;
    }
    this.profileStack = [...this.profileStack, playerId];
    this.renderModalLayer();
  }

  private popPlayerProfile(): void {
    if (this.profileStack.length <= 1) {
      return;
    }
    this.profileStack = this.profileStack.slice(0, -1);
    this.renderModalLayer();
  }

  private closeModal(): void {
    if (this.activeModal === 'none') {
      return;
    }
    this.activeModal = 'none';
    this.profileStack = [];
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

    if (event.key === 'Escape') {
      if (this.signalsPopoverOpen) {
        event.preventDefault();
        this.setSignalsPopoverOpenInPlace(false);
        return;
      }
      if (this.onlineSession?.handleCommsEscapeKey()) {
        event.preventDefault();
        return;
      }
      if (this.mazoConfirmArmed) {
        event.preventDefault();
        this.clearMazoArmed(true);
        return;
      }
      if (
        (this.screen === 'tournaments' || this.screen === 'tournament') &&
        this.tournamentConfirmState !== 'none'
      ) {
        event.preventDefault();
        this.tournamentConfirmState = 'none';
        this.render();
        return;
      }
      if (this.screen === 'scorer' && this.scorerConfirmReset) {
        event.preventDefault();
        this.scorerConfirmReset = false;
        this.render();
        return;
      }
      if (this.screen === 'online') {
        if (this.onlineSession) {
          if (this.onlineSession.handleEscapeKey()) {
            event.preventDefault();
            return;
          }
        } else {
          event.preventDefault();
          this.onlineLoadError = null;
          this.pendingOnlineEntry = null;
          this.screen = 'setup';
          this.render();
          return;
        }
      }
      if (this.screen === 'roguelike') {
        return;
      }
    }

    if (isInputTarget || this.screen === 'roguelike') {
      return;
    }

    if (event.key === 'h' || event.key === 'H') {
      event.preventDefault();
      this.openModal('help');
      return;
    }

    if (event.key === 's' || event.key === 'S') {
      event.preventDefault();
      this.toggleSound();
      return;
    }

    const obs = this.transport.getObservation();
    if (this.screen !== 'table' || !obs) {
      return;
    }

    if (this.matchOverClimaxActive) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        this.handleSkipMatchOverClimax();
      }
      return;
    }

    if (
      this.resolvingPicaPicaParallel ||
      this.onlineSession?.isSubmittingAction() ||
      this.onlineSession?.isAbandoned()
    ) {
      return;
    }

    if (this.activeShowdown && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      this.skipShowdownSequence();
      return;
    }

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
        chosen = findByTypes(['CALL_FALTA_ENVIDO']);
        break;
      case 'a':
        chosen = findByTypes(['CONTRAFLOR_RESTO']);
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
          this.handleRequestMazo();
        }
        return;
      }
    }

    if (chosen) {
      event.preventDefault();
      this.dispatchAction(chosen);
    }
  };

  private renderPwaLayer(): void {
    const obs = this.transport.getObservation();
    const isMidHand =
      this.screen === 'table' &&
      obs !== null &&
      obs.phase !== 'HAND_OVER' &&
      obs.phase !== 'MATCH_OVER';
    renderPwaOverlays(this.pwaRoot, this.pwa.getState(), isMidHand, {
      onApplyUpdate: () => {
        void this.pwa.applyUpdate();
      },
      onDismissUpdate: () => this.pwa.dismissUpdate(),
      onDismissOfflineReady: () => this.pwa.dismissOfflineReady(),
    });
  }

  private renderModalLayer(): void {
    const obs = this.transport.getObservation();
    const roomCode = this.onlineSession?.getRoomCode() ?? null;
    const activeSettingsSummary =
      obs && this.transport.kind === 'remote'
        ? roomCode
          ? `Sala ${roomCode}`
          : 'Mesa online'
        : obs && this.activeOnlineBotMatch
          ? this.getRivalLabel()
          : obs && this.activeMatchContext.mode !== 'quick'
            ? this.getRivalLabel()
            : undefined;
    let statsBodyHtml: string | undefined;
    if (this.activeModal === 'stats') {
      if (this.statsModalMod) {
        statsBodyHtml = this.statsModalMod.renderStatsBody(
          this.stats,
          this.matchHistory,
          this.backupFeedback,
        );
      } else {
        this.ensureStatsModalLoaded();
      }
    }
    renderModal(
      this.modalRoot,
      this.activeModal,
      this.settings,
      obs,
      this.eventLogs,
      this.pwa.getState(),
      {
        onClose: () => this.closeModal(),
        onChangeDifficulty: (difficulty) => {
          this.settings = { ...this.settings, difficulty };
          this.persistPreferences();
          this.renderModalLayer();
        },
        onChangeQuickTarget: (targetScore) => {
          this.quickMatchTargetScore = targetScore;
          this.renderModalLayer();
        },
        onChangeQuickWithFlor: (withFlor) => {
          this.quickMatchWithFlor = withFlor;
          this.renderModalLayer();
        },
        onChangeQuickPlayerCount: (playerCount) => {
          this.quickMatchPlayerCount = playerCount;
          this.persistPreferences();
          this.renderModalLayer();
        },
        onChangeQuickPersonality: (mode) => {
          writeQuickPersonalityPreference(mode);
          this.settings = {
            ...this.settings,
            quickPersonality: mode,
            personality: mode === 'aleatoria' ? this.settings.personality : mode,
          };
          this.persistPreferences();
          this.renderModalLayer();
        },
        onStartQuickMatch: () => this.startQuickMatch(true),
        onOpenSettingsFromQuick: () => this.openSettingsScreen(true),
        onToggleHighContrast: () => {
          this.settings = { ...this.settings, highContrast: !this.settings.highContrast };
          this.applyThemeAttribute();
          this.persistPreferences();
          this.render();
        },
        onToggleSound: () => this.toggleSound(),
        onToggleBanter: () => this.toggleBanter(),
        onChangeVolume: (volume) => this.changeVolume(volume),
        onChangeSpeed: (speed) => {
          this.settings = { ...this.settings, speed };
          this.persistPreferences();
          if (this.screen === 'table') {
            this.enqueuePersistSnapshot(true);
            if (speed === 'fast' && this.opponentThinking.active) {
              this.opponentThinking = { active: true, text: null };
            }
            this.patchTableThinkingInPlace();
            this.renderModalLayer();
            return;
          }
          this.render();
        },
        onUpdateConfig: (patch) => {
          this.config = { ...this.config, ...patch, playerCount: 2 };
          this.quickMatchWithFlor = this.config.withFlor;
          this.persistPreferences();
          this.render();
        },
        onOpenStats: () => this.openModal('stats'),
        onPromptInstall: () => {
          void this.pwa.promptInstall();
        },
        onOpenIosInstall: () => this.openModal('ios_install'),
        onPauseToMenu: () => this.pauseToMenu(),
        onRestartMatch: () => {
          if (this.activeMatchContext.mode === 'quick' && this.activeOnlineBotMatch === null) {
            this.startRematch();
          }
        },
        onAbandonMatch: () => this.abandonToMenu(),
        onConfirmMazo: () => {
          this.activeModal = 'none';
          const obsNow = this.transport.getObservation();
          if (obsNow) {
            const mazoAction = obsNow.legalActions.find((a) => a.type === 'GO_TO_MAZO');
            if (mazoAction) {
              this.dispatchAction(mazoAction);
              return;
            }
          }
          this.renderModalLayer();
        },
        onExportBackup: () => this.handleExportBackup(),
        onImportBackupFile: (file) => this.handleImportBackupFile(file),
        onNavigateProfile: (playerId) => this.pushPlayerProfile(playerId),
        onBackProfile: () => this.popPlayerProfile(),
      },
      this.activeMatchContext.mode,
      activeSettingsSummary,
      this.config,
      this.quickMatchTargetScore,
      this.league,
      this.profileStack,
      this.quickMatchPlayerCount,
      this.quickMatchWithFlor,
      statsBodyHtml,
      this.viewerSeatId,
      this.transport.kind === 'remote' || this.activeOnlineBotMatch !== null,
      this.seatNamesMap,
    );
  }

  private render(): void {
    cancelActiveAnimations();
    const pwaState = this.pwa.getState();
    if (this.screen === 'setup') {
      const rawCosmetic = this.adBridge?.getCosmeticOffer() ?? null;
      if (rawCosmetic?.available && !rawCosmetic.activeLabel) {
        const key = 'lobby_cosmetic_preview_1h';
        if (this.lastNotifiedAdOfferKey !== key) {
          this.lastNotifiedAdOfferKey = key;
          this.adBridge?.onOfferShown?.(key, 'rewarded');
        }
      }
      renderMainMenuView(
        this.screenRoot,
        this.settings,
        this.pausedMatch,
        pwaState,
        this.league,
        this.activeTournament,
        {
          onOpenQuickMatch: () => this.openQuickMatchModal(),
          onOpenOnline: () => this.openOnlineScreen('create'),
          onOpenRoguelike: () => this.openRoguelikeScreen(),
          onOpenRanked: () => {
            this.screen = 'ranked';
            this.render();
          },
          onOpenTournaments: () => {
            this.tournamentConfirmState = 'none';
            this.screen = 'tournaments';
            this.render();
          },
          onOpenAcademia: () => this.openLearnScreen('tutorials'),
          onOpenRanks: () => this.openLearnScreen('ranks'),
          onOpenScorer: () => this.openScorerScreen(),
          onOpenSettings: () => this.openSettingsScreen(false),
          onOpenStats: () => this.openModal('stats'),
          onResumeMatch: () => this.resumePausedMatch(),
          onChangePlayerName: (rawName) => {
            const nextLeague = updateHumanDisplayName(this.league, rawName, Date.now());
            if (nextLeague !== this.league) {
              this.league = nextLeague;
              this.enqueuePersistLeague();
              this.render();
            }
          },
          ...(rawCosmetic
            ? {
                cosmeticOffer: {
                  ...rawCosmetic,
                  busy: this.adOfferBusy,
                  onUnlockCosmetic: () => {
                    if (this.adOfferBusy || !this.adBridge) {
                      return;
                    }
                    this.adOfferBusy = true;
                    this.render();
                    void this.adBridge
                      .requestCosmeticUnlock()
                      .catch(() => false)
                      .finally(() => {
                        this.adOfferBusy = false;
                        if (!this.disposed) {
                          this.render();
                        }
                      });
                  },
                },
              }
            : {}),
        },
        this.getMainMenuOnlineStatus(),
      );
    } else if (this.screen === 'online') {
      if (this.onlineSession) {
        this.onlineSession.renderLobby(this.screenRoot);
      } else if (this.onlineLoadError) {
        this.screenRoot.innerHTML = `
          <main class="subscreen-page" data-testid="online-screen">
            <div class="subscreen-body">
              <section class="online-panel-card art-deco-double">
                <p class="online-error-banner" role="alert">${this.onlineLoadError}</p>
                <button type="button" class="btn btn-cta" data-testid="online-back-btn">Volver al menú</button>
              </section>
            </div>
          </main>
        `;
        this.screenRoot
          .querySelector('[data-testid="online-back-btn"]')
          ?.addEventListener('click', () => {
            this.onlineLoadError = null;
            this.pendingOnlineEntry = null;
            this.screen = 'setup';
            this.render();
          });
      } else {
        this.screenRoot.innerHTML =
          '<main class="subscreen-page" data-testid="online-screen"><div class="lazy-view-loading" role="status">Cargando sala online…</div></main>';
        void this.ensureOnlineSessionLoaded();
      }
    } else if (this.screen === 'ranked') {
      renderRankedView(this.screenRoot, this.config, this.league, {
        onBack: () => {
          this.screen = 'setup';
          this.render();
        },
        onOpenSettings: () => this.openSettingsScreen(false),
        onStartRankedMatch: () => this.startRankedMatch(),
        onOpenPlayerProfile: (playerId) => this.openPlayerProfile(playerId),
      });
    } else if (this.screen === 'tournaments') {
      renderTournamentsView(
        this.screenRoot,
        this.config,
        this.activeTournament,
        this.tournamentDraftSize,
        {
          onBack: () => {
            this.tournamentConfirmState = 'none';
            this.screen = 'setup';
            this.render();
          },
          onOpenSettings: () => {
            this.tournamentConfirmState = 'none';
            this.openSettingsScreen(false);
          },
          onSelectSize: (size) => {
            this.tournamentConfirmState = 'none';
            this.tournamentDraftSize = size;
            this.render();
          },
          onStartTournament: () => {
            if (
              this.activeTournament &&
              this.activeTournament.status !== 'completed' &&
              this.tournamentConfirmState !== 'overwrite'
            ) {
              this.tournamentConfirmState = 'overwrite';
              this.render();
              return;
            }
            this.startNewTournament();
          },
          onContinueTournament: () => this.openTournamentScreen(),
          onDiscardTournament: () => {
            if (this.activeTournament && this.tournamentConfirmState !== 'discard') {
              this.tournamentConfirmState = 'discard';
              this.render();
              return;
            }
            this.discardActiveTournament();
          },
          onCancelConfirm: () => {
            this.tournamentConfirmState = 'none';
            this.render();
          },
        },
        this.tournamentConfirmState,
      );
    } else if (this.screen === 'settings') {
      renderSettingsView(this.screenRoot, this.config, this.settings, pwaState, {
        onBack: () => this.goBackFromSettings(),
        onUpdateConfig: (patch) => {
          this.config = { ...this.config, ...patch, playerCount: 2 };
          this.quickMatchTargetScore = this.config.targetScore;
          this.quickMatchWithFlor = this.config.withFlor;
          this.persistPreferences();
          this.render();
        },
        onChangeQuickPersonality: (mode: QuickPersonalityMode) => {
          writeQuickPersonalityPreference(mode);
          this.settings = {
            ...this.settings,
            quickPersonality: mode,
            personality: mode === 'aleatoria' ? this.settings.personality : mode,
          };
          this.persistPreferences();
          this.render();
        },
        onToggleHighContrast: () => {
          this.settings = { ...this.settings, highContrast: !this.settings.highContrast };
          this.applyThemeAttribute();
          this.persistPreferences();
          this.render();
        },
        onToggleSound: () => this.toggleSound(),
        onToggleBanter: () => this.toggleBanter(),
        onChangeVolume: (volume) => this.changeVolume(volume),
        onChangeSpeed: (speed) => {
          this.settings = { ...this.settings, speed };
          this.persistPreferences();
          this.render();
        },
        onOpenStats: () => this.openModal('stats'),
        onPromptInstall: () => {
          void this.pwa.promptInstall();
        },
        onOpenIosInstall: () => this.openModal('ios_install'),
      });
    } else if (this.screen === 'scorer') {
      const scorerMod = this.scorerViewMod;
      if (!scorerMod) {
        this.screenRoot.innerHTML = '<div class="lazy-view-loading" role="status">Cargando…</div>';
        this.ensureScorerViewLoaded();
      } else {
        const currentScorer = this.scorerState ?? scorerMod.readScorerState();
        this.scorerState = currentScorer;
        scorerMod.renderScorerView(
          this.screenRoot,
          currentScorer,
          this.scorerPrevScores,
          this.scorerConfirmReset,
          this.wakeLockActive,
          {
            onBack: () => {
              void this.releaseScorerWakeLock();
              this.scorerConfirmReset = false;
              this.screen = 'setup';
              this.render();
            },
            onChangeTarget: (targetScore) => {
              const cur = this.scorerState ?? currentScorer;
              this.scorerPrevScores = [cur.scoreA, cur.scoreB];
              this.scorerConfirmReset = false;
              this.scorerState = {
                ...cur,
                targetScore,
                scoreA: Math.min(targetScore, cur.scoreA),
                scoreB: Math.min(targetScore, cur.scoreB),
              };
              scorerMod.writeScorerState(this.scorerState);
              this.render();
            },
            onRequestReset: () => {
              const cur = this.scorerState ?? currentScorer;
              this.scorerPrevScores = [cur.scoreA, cur.scoreB];
              if (cur.scoreA <= 0 && cur.scoreB <= 0) {
                this.scorerConfirmReset = false;
                return;
              }
              this.scorerConfirmReset = !this.scorerConfirmReset;
              this.render();
            },
            onConfirmReset: () => {
              const cur = this.scorerState ?? currentScorer;
              this.scorerPrevScores = [0, 0];
              this.scorerConfirmReset = false;
              this.scorerState = {
                ...cur,
                scoreA: 0,
                scoreB: 0,
              };
              scorerMod.writeScorerState(this.scorerState);
              this.render();
            },
            onCancelReset: () => {
              const cur = this.scorerState ?? currentScorer;
              this.scorerPrevScores = [cur.scoreA, cur.scoreB];
              this.scorerConfirmReset = false;
              this.render();
            },
            onDeltaScore: (team, delta) => {
              const cur = this.scorerState ?? currentScorer;
              this.scorerPrevScores = [cur.scoreA, cur.scoreB];
              this.scorerConfirmReset = false;
              const max = cur.targetScore;
              const nextA =
                team === 'A'
                  ? Math.max(0, Math.min(max, cur.scoreA + delta))
                  : cur.scoreA;
              const nextB =
                team === 'B'
                  ? Math.max(0, Math.min(max, cur.scoreB + delta))
                  : cur.scoreB;
              this.scorerState = {
                ...cur,
                scoreA: nextA,
                scoreB: nextB,
              };
              scorerMod.writeScorerState(this.scorerState);
              if (delta > 0) {
                const reachedWin =
                  (team === 'A' && nextA >= max) || (team === 'B' && nextB >= max);
                this.sound.play(reachedWin ? 'match_win' : 'score_tick', 1);
              }
              this.render();
            },
            onRenameTeam: (team, rawName) => {
              const cur = this.scorerState ?? currentScorer;
              const cleaned = scorerMod.sanitizeScorerTeamName(
                rawName,
                team === 'A' ? 'Nosotros' : 'Ellos',
              );
              this.scorerState =
                team === 'A'
                  ? { ...cur, teamAName: cleaned }
                  : { ...cur, teamBName: cleaned };
              scorerMod.writeScorerState(this.scorerState);
              const input = this.screenRoot.querySelector<HTMLInputElement>(
                `[data-testid="scorer-name-${team === 'A' ? 'a' : 'b'}"]`,
              );
              if (input && input.value !== cleaned) {
                input.value = cleaned;
              }
              this.render();
            },
          },
        );
      }
    } else if (this.screen === 'learn') {
      const learnMod = this.learnViewMod;
      if (!learnMod) {
        this.screenRoot.innerHTML = '<div class="lazy-view-loading" role="status">Cargando…</div>';
        this.ensureLearnViewLoaded();
      } else {
        const human = getHumanParticipant(this.league);
        learnMod.renderLearnView(
          this.screenRoot,
          this.academyTab,
          this.rulesSubTab,
          human.elo,
          this.tutorialCompleted,
          {
            onBack: () => {
              this.tutorialCompleted = false;
              this.screen = this.returnScreen === 'learn' ? 'setup' : this.returnScreen;
              this.render();
            },
            onChangeAcademyTab: (tab) => {
              this.academyTab = tab;
              this.render();
            },
            onChangeRulesSubTab: (subTab) => {
              this.rulesSubTab = subTab;
              this.render();
            },
            onStartTutorial: () => this.startGuidedTutorial(),
            onPlayFirstMatch: () => {
              this.tutorialCompleted = false;
              this.startQuickMatch(false);
            },
          },
        );
      }
    } else if (this.screen === 'roguelike') {
      if (!this.roguelikeController) {
        this.screenRoot.innerHTML = '<div class="lazy-view-loading" role="status">Cargando…</div>';
        this.ensureRoguelikeLoaded();
      }
    } else if (this.screen === 'tournament' && this.activeTournament) {
      const tournamentMod = this.tournamentViewMod;
      if (!tournamentMod) {
        this.screenRoot.innerHTML = '<div class="lazy-view-loading" role="status">Cargando…</div>';
        this.ensureTournamentViewLoaded();
      } else {
        const currentTournament = this.activeTournament;
        const rawSecondChance =
          this.adBridge?.getTournamentSecondChanceOffer(currentTournament) ?? null;
        if (rawSecondChance?.available) {
          const key = `tournament_r1_second_chance:${currentTournament.tournamentId}`;
          if (this.lastNotifiedAdOfferKey !== key) {
            this.lastNotifiedAdOfferKey = key;
            this.adBridge?.onOfferShown?.('tournament_r1_second_chance', 'rewarded');
          }
        }
        tournamentMod.renderTournamentView(
          this.screenRoot,
          currentTournament,
          this.selectedBracketRound,
          this.selectedBracketMatchId,
          {
            onBackToMenu: () => {
              this.tournamentConfirmState = 'none';
              this.backToMenu('tournaments');
            },
            onSelectRound: (roundIdx) => {
              this.selectedBracketRound = roundIdx;
              this.render();
            },
            onSelectMatch: (matchId) => {
              this.selectedBracketMatchId = matchId;
              this.render();
            },
            onPlayMyMatch: () => {
              this.tournamentConfirmState = 'none';
              this.startCurrentTournamentMatch();
            },
            onSimulateRemaining: () => {
              this.tournamentConfirmState = 'none';
              this.handleSimulateRemainingTournament();
            },
            onFinishTournament: () => this.finishAndClearTournament(),
            onStartNewTournament: () => this.finishAndClearTournament(),
            onRequestAbandon: () => {
              this.tournamentConfirmState = 'discard';
              this.render();
            },
            onConfirmAbandon: () => this.discardActiveTournament(),
            onCancelAbandon: () => {
              this.tournamentConfirmState = 'none';
              this.render();
            },
            ...(rawSecondChance
              ? {
                  secondChanceOffer: {
                    ...rawSecondChance,
                    busy: this.adOfferBusy,
                    onAccept: () => {
                      if (this.adOfferBusy || !this.adBridge || !this.activeTournament) {
                        return;
                      }
                      this.adOfferBusy = true;
                      this.render();
                      void this.adBridge
                        .requestTournamentSecondChance()
                        .then((granted) => {
                          if (!granted || !this.activeTournament || this.disposed) {
                            return;
                          }
                          const revived = applyFirstRoundSecondChance(
                            this.activeTournament,
                            Date.now(),
                          );
                          if (revived) {
                            this.activeTournament = revived;
                            this.selectedBracketRound = 0;
                            this.enqueuePersistTournament();
                          }
                        })
                        .catch(() => undefined)
                        .finally(() => {
                          this.adOfferBusy = false;
                          if (!this.disposed) {
                            this.render();
                          }
                        });
                    },
                  },
                }
              : {}),
          },
          this.tournamentConfirmState === 'discard',
        );
      }
    } else if (this.screen === 'table' && this.transport.getObservation()) {
      const preRects = capturePreRenderRects(this.screenRoot, this.viewerSeatId);
      const cue = this.pendingAnimationCue;
      const rawObs = this.transport.getObservation()!;
      const showdownBeat = this.activeShowdown
        ? this.activeShowdown.beats[this.activeShowdown.beatIndex] ?? null
        : null;
      const obsWithShowdownScore: PlayerObservation =
        showdownBeat && !showdownBeat.showNewScore && this.activeShowdown
          ? {
              ...rawObs,
              teams: [
                { ...rawObs.teams[0], score: this.activeShowdown.prevScores[0] },
                { ...rawObs.teams[1], score: this.activeShowdown.prevScores[1] },
              ],
            }
          : rawObs;
      const displayObs: PlayerObservation =
        this.resolvingPicaPicaParallel && this.cachedPicaDuel0Tricks
          ? {
              ...obsWithShowdownScore,
              tricks: this.cachedPicaDuel0Tricks,
            }
          : obsWithShowdownScore;
      const tutorialCoach = this.tutorialController
        ? this.tutorialController.getCoachPrompt()
        : null;
      const showdownBanner = showdownBeat?.summaryBanner ?? null;

      renderTableView(
        this.screenRoot,
        displayObs,
        this.eventLogs,
        this.handBreakdown,
        this.oppBubble,
        this.playerBubble,
        this.getRivalLabel(),
        this.aiClient.getRuntimeMode(),
        this.settings.soundEnabled,
        pwaState.isOffline,
        this.persistedSeq,
        this.pendingAnimHints,
        {
          onAction: (action) => this.dispatchAction(action),
          onPlayCardDrag: (action) => this.dispatchAction(action, { wasDragged: true }),
          onOpenMazoConfirm: () => this.openModal('mazo_confirm'),
          onRequestMazo: () => this.handleRequestMazo(),
          onAdvanceHandFromFelt: () => this.handleAdvanceHandFromFelt(),
          onSkipMatchOver: () => this.handleSkipMatchOverClimax(),
          onToggleMute: () => this.toggleSound(),
          onOpenHelp: () => this.openModal('help'),
          onOpenSettings: () => this.openModal('settings'),
          onOpenScoreboard: () => this.openModal('scoreboard'),
          onSkipShowdown: () => this.skipShowdownSequence(),
          onExitTutorial: () => this.exitTutorial('learn'),
          onToggleSignalsPopover: () => {
            this.setSignalsPopoverOpenInPlace(!this.signalsPopoverOpen);
          },
          onSendTeamSignal: (signal) => this.handleHumanTeamSignal(signal),
        },
        this.tutorialController ? null : this.getCompetitiveTableInfo(),
        this.opponentThinking,
        tutorialCoach,
        showdownBanner,
        this.buildTeamTableUiState(),
        this.mazoConfirmArmed,
        this.viewerSeatId,
        this.seatNamesMap,
        this.buildOnlineTableUiState(),
      );
      runPostRenderAnimations(this.screenRoot, preRects, cue, this.viewerSeatId);
      this.pendingAnimHints = {
        lastPlayedCardKey: null,
        freshOppBubbleSeq: null,
        freshPlayerBubbleSeq: null,
        prevScores: [rawObs.teams[0].score, rawObs.teams[1].score],
      };
      this.pendingAnimationCue = {
        dealTriggered: false,
        playedCard: null,
        resolvedTrick: null,
        callout: null,
      };
    } else if (this.screen === 'match_over' && this.transport.getObservation()) {
      const obs = this.transport.getObservation()!;
      const isRemote = this.transport.kind === 'remote';
      const closingQuote =
        !isRemote &&
        !this.activeOnlineBotMatch &&
        this.settings.rivalBanterEnabled &&
        this.activeMatchContext.mode !== 'quick' &&
        this.activeMatchContext.opponentId
          ? pickCompetitiveClosingQuote(
              this.activeMatchContext.opponentId,
              this.matchAiConfig.personality,
              obs.matchWinner === getOpposingViewerTeamId(this.viewerSeatId),
            )
          : null;
      const onlineMatchInfo: OnlineMatchOverInfo | null =
        isRemote || this.activeOnlineBotMatch !== null
          ? this.onlineSession
            ? this.onlineSession.buildMatchOverInfo(
                obs.config.playerCount === 2 ? this.getRivalLabel() : null,
                () => this.returnFromMatchToOnlineLobby(),
                this.activeOnlineBotMatch,
              )
            : {
                roomCode: null,
                rivalLabel: obs.config.playerCount === 2 ? this.getRivalLabel() : null,
                onBackToOnlineLobby: () => this.returnFromMatchToOnlineLobby(),
                ...(this.activeOnlineBotMatch
                  ? {
                      competitionKind: this.activeOnlineBotMatch.competitionKind,
                      competitionName: this.activeOnlineBotMatch.competitionName,
                      syncStatus: 'saving' as const,
                    }
                  : {}),
              }
          : null;
      renderMatchOverView(
        this.screenRoot,
        obs,
        this.matchBreakdown,
        this.stats,
        {
          onRematch: () => {
            this.eventBus?.emit('rematch:click', {
              mode: this.resolveAppMatchMode(),
              source: 'match_over',
            });
            this.startRematch();
          },
          onOpenStats: () => this.openModal('stats'),
          onBackToMenu: () => this.backToMenu(),
          onNextRankedMatch: () => {
            this.eventBus?.emit('rematch:click', {
              mode: this.resolveAppMatchMode(),
              source: 'next_ranked',
            });
            this.startRankedMatch();
          },
          onViewStandings: () => this.backToMenu('ranked'),
          onReturnToBracket: () => this.openTournamentScreen(),
        },
        this.lastCompetitiveReport,
        this.competitionSaved,
        closingQuote,
        this.viewerSeatId,
        onlineMatchInfo,
      );
    }

    this.renderModalLayer();
    this.renderPwaLayer();
    this.onlineSession?.syncScreen(this.screen);
  }

  public dispose(): void {
    this.disposed = true;
    this.cancelPendingDebouncedPersist();
    cancelActiveAnimations();
    this.clearTimers();
    void this.releaseScorerWakeLock();
    if (this.offlineToastTimerId !== null) {
      window.clearTimeout(this.offlineToastTimerId);
      this.offlineToastTimerId = null;
    }
    this.pwaUnsubscribe?.();
    this.pwaUnsubscribe = null;
    this.transportUnsubscribe?.();
    this.transportUnsubscribe = null;
    this.onlineSession?.dispose();
    this.onlineSession = null;
    this.disposeRoguelikeController();
    if (this.defaultLocalTransport && this.defaultLocalTransport !== this.activeTransport) {
      this.defaultLocalTransport.dispose();
    }
    this.transport.dispose();
    this.turnGeneration += 1;
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('pagehide', this.handlePageHide);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.aiClient.dispose();
    this.sound.dispose();
    this.pwa.dispose();
    this.storage.close();
  }
}
