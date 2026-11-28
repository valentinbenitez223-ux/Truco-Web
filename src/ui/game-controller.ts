import {
  Action,
  applyAction,
  createMatch,
  DEFAULT_RULES_CONFIG,
  DomainEvent,
  MatchState,
  nextFloat,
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
import { SoundEngine } from '../audio/sound-engine.js';
import {
  ActiveMatchContext,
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
  TournamentState,
  updateHumanDisplayName,
} from '../competition/index.js';
import { createNoopPwaController, PwaController } from '../pwa/register-sw.js';
import {
  ActiveMatchSnapshot,
  clearActiveMatchSnapshot,
  computePlayerPointsByCategory,
  createEmptyStats,
  exportBackupJson,
  importBackupJson,
  loadActiveTournament,
  loadMatchHistory,
  loadOrCreateLeagueState,
  MatchHistoryEntry,
  recordFinishedMatch,
  saveActiveMatchSnapshot,
  saveActiveTournament,
  saveLeagueState,
  savePreferences,
  StatsSummary,
  STORAGE_SCHEMA_VERSION,
  triggerBackupDownload,
  TrucoStorageAdapter,
  UserPreferences,
} from '../storage/index.js';
import {
  cancelActiveAnimations,
  capturePreRenderRects,
  runPostRenderAnimations,
} from './animations.js';
import { renderSharedSvgDefs } from './card-svg.js';
import { formatDomainEvents } from './event-formatter.js';
import { renderMatchOverView } from './match-over-view.js';
import { renderModal } from './modals.js';
import { renderPwaOverlays } from './pwa-ui.js';
import { renderSetupView, TournamentDraftConfig } from './setup-view.js';
import { renderTableView, TableCompetitiveInfo } from './table-view.js';
import { renderTournamentView } from './tournament-view.js';
import {
  ActiveModal,
  AnimationCue,
  BackupFeedback,
  CalloutCue,
  EventLogEntry,
  HandScoreBreakdown,
  MatchScoreBreakdown,
  ScreenId,
  SetupTab,
  SpeechBubble,
  TableAnimationHints,
  UiSettings,
} from './types.js';

export interface UrlSetupOverrides {
  readonly initialSeed: number | null;
  readonly initialSpeed: BotSpeed | null;
  readonly initialDifficulty: DifficultyId | null;
  readonly initialPersonality: PersonalityId | null;
}

export interface ControllerOptions {
  readonly storage: TrucoStorageAdapter;
  readonly sound: SoundEngine;
  readonly pwa?: PwaController;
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

export class GameController {
  private readonly root: HTMLElement;
  private readonly screenRoot: HTMLElement;
  private readonly modalRoot: HTMLElement;
  private readonly pwaRoot: HTMLElement;
  private readonly liveAnnouncer: HTMLElement;

  private readonly storage: TrucoStorageAdapter;
  private readonly sound: SoundEngine;
  private readonly pwa: PwaController;
  private pwaUnsubscribe: (() => void) | null = null;
  private offlineToastTimerId: number | null = null;
  private prevIsOffline = false;
  private prevCanPromptInstall = false;
  private readonly seedOverride: number | null;
  private lastUsedSeed: number | null = null;

  private config: RulesConfig;
  private settings: UiSettings;
  private setupTab: SetupTab = 'quick';
  private screen: ScreenId = 'setup';
  private activeModal: ActiveModal = 'none';
  private focusBeforeModal: HTMLElement | null = null;

  private stats: StatsSummary;
  private matchHistory: MatchHistoryEntry[];
  private backupFeedback: BackupFeedback = null;
  private pausedMatch: ActiveMatchSnapshot | null = null;

  // Competitive state (League + Tournament)
  private league: LeagueState;
  private activeTournament: TournamentState | null;
  private tournamentDraft: TournamentDraftConfig;
  private selectedBracketRound = 0;
  private selectedBracketMatchId: string | null = null;
  private activeMatchContext: ActiveMatchContext = { mode: 'quick' };
  private matchAiConfig: { readonly difficulty: DifficultyId; readonly personality: PersonalityId };
  private lastCompetitiveReport: CompetitivePostMatchReport | null = null;
  private competitionSaved = true;

  private matchState: MatchState | null = null;
  private currentMatchId: string | null = null;
  private matchStartedAt = 0;
  private readonly aiClient: AiWorkerClient;
  private aiTurnCounter = 0;
  private botRngState = 1;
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

  private persistenceQueue: Promise<void> = Promise.resolve();
  private persistRevision = 0;
  private persistedSeq = 0;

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

  public constructor(root: HTMLElement, options: ControllerOptions) {
    this.root = root;
    this.storage = options.storage;
    this.sound = options.sound;
    this.pwa = options.pwa ?? createNoopPwaController();
    this.seedOverride = options.urlOverrides.initialSeed;
    this.aiClient = new AiWorkerClient();

    this.stats = options.initialStats ?? createEmptyStats();
    this.matchHistory = [...options.initialHistory];

    const prefs = options.initialPreferences;
    this.config = { ...DEFAULT_RULES_CONFIG, ...prefs.rules, playerCount: 2 };
    this.settings = {
      highContrast: prefs.highContrast,
      speed: prefs.speed,
      difficulty: prefs.difficulty,
      personality: prefs.personality,
      soundEnabled: prefs.soundEnabled,
      soundVolume: prefs.soundVolume,
    };
    this.matchAiConfig = {
      difficulty: prefs.difficulty,
      personality: prefs.personality,
    };

    const fallbackSeed = this.seedOverride ?? randomSeed32();
    this.league =
      options.initialLeague ?? createInitialLeagueState(fallbackSeed, Date.now());
    this.activeTournament = options.initialTournament ?? null;
    this.tournamentDraft = {
      size: 8,
      targetScore: this.config.targetScore,
      withFlor: this.config.withFlor,
    };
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
    this.liveAnnouncer = this.root.querySelector('#live-announcer')!;

    this.applyThemeAttribute();
    window.addEventListener('keydown', this.handleKeyDown);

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

      const needsScreenRefresh =
        next.isOffline !== this.prevIsOffline ||
        next.canPromptInstall !== this.prevCanPromptInstall;
      this.prevIsOffline = next.isOffline;
      this.prevCanPromptInstall = next.canPromptInstall;

      if (needsScreenRefresh) {
        this.render();
      } else {
        this.renderPwaLayer();
      }
    });

    const activeSnapshot = options.initialActiveMatch;
    if (activeSnapshot && activeSnapshot.wasInTable) {
      // Snapshot takes precedence over query params on reload
      this.restoreFromSnapshot(activeSnapshot, true);
      this.persistedSeq = 1;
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
      this.settings = { ...this.settings, personality: options.urlOverrides.initialPersonality };
    }
    this.matchAiConfig = {
      difficulty: this.settings.difficulty,
      personality: this.settings.personality,
    };

    if (activeSnapshot && !activeSnapshot.wasInTable) {
      this.pausedMatch = activeSnapshot;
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
    };
  }

  private enqueuePersistSnapshot(
    wasInTable: boolean,
    explicitSnapshot?: ActiveMatchSnapshot | null,
  ): void {
    const snapshot = explicitSnapshot !== undefined ? explicitSnapshot : this.buildSnapshot(wasInTable);
    if (!snapshot) {
      return;
    }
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

  private enqueueClearSnapshot(): void {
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
    } else if (mode === 'tournament' && this.activeTournament) {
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

  private enqueueRecordFinishedMatch(finalState: MatchState): void {
    if (!this.currentMatchId || finalState.matchWinner === null) {
      return;
    }
    this.persistRevision += 1;
    const mode = this.activeMatchContext.mode;
    const leagueToSave = mode === 'ranked' || mode === 'tournament' ? this.league : null;
    const tournamentToSave = mode === 'tournament' ? this.activeTournament : null;

    const entry: MatchHistoryEntry = {
      id: this.currentMatchId,
      finishedAt: Date.now(),
      durationMs: Math.max(0, Date.now() - this.matchStartedAt),
      difficulty: this.matchAiConfig.difficulty,
      personality: this.matchAiConfig.personality,
      playerScore: finalState.teams[0].score,
      aiScore: finalState.teams[1].score,
      winner: finalState.matchWinner,
      rules: { ...finalState.config, playerCount: 2 },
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

  private restoreFromSnapshot(snapshot: ActiveMatchSnapshot, intoTable: boolean): void {
    this.clearTimers();
    this.turnGeneration += 1;

    this.matchState = snapshot.matchState;
    this.currentMatchId = snapshot.matchId;
    this.matchStartedAt = snapshot.startedAt;
    this.lastUsedSeed = snapshot.matchSeed;
    this.aiTurnCounter = snapshot.aiTurnCounter;
    this.botRngState = snapshot.botRngState;
    this.publicMatchEvents = snapshot.publicAiEvents.slice();

    this.activeMatchContext = snapshot.matchContext ?? { mode: 'quick' };
    this.matchAiConfig = {
      difficulty: snapshot.rival.difficulty,
      personality: snapshot.rival.personality,
    };

    if (this.activeMatchContext.mode === 'quick') {
      this.config = { ...snapshot.matchState.config, playerCount: 2 };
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
    this.oppBubble = null;
    this.playerBubble = null;
    this.pendingAnimHints = {
      lastPlayedCardKey: null,
      freshOppBubbleSeq: null,
      freshPlayerBubbleSeq: null,
      prevScores: [snapshot.matchState.teams[0].score, snapshot.matchState.teams[1].score],
    };

    if (intoTable) {
      this.pausedMatch = null;
      this.screen = 'table';
      this.activeModal = 'none';
    }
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

  private launchTableMatch(
    rules: RulesConfig,
    aiDifficulty: DifficultyId,
    aiPersonality: PersonalityId,
    context: ActiveMatchContext,
  ): void {
    this.clearTimers();
    this.turnGeneration += 1;

    const seed = this.nextMatchSeed();
    const { state, events } = createMatch({ ...rules, playerCount: 2 }, seed);
    this.matchState = state;
    this.currentMatchId = generateMatchId(seed);
    this.matchStartedAt = Date.now();
    this.pausedMatch = null;
    this.activeMatchContext = context;
    this.matchAiConfig = { difficulty: aiDifficulty, personality: aiPersonality };
    this.lastCompetitiveReport = null;
    this.competitionSaved = false;

    this.aiTurnCounter = 0;
    this.botRngState = (seed ^ 0x9e3779b9) >>> 0 || 1;
    this.publicMatchEvents = [];

    this.screen = 'table';
    this.activeModal = 'none';
    this.persistedSeq = 0;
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

    this.ingestEvents(events, state.handNumber);
    this.render();
    this.enqueuePersistSnapshot(true);
    this.scheduleBotIfNeeded();
  }

  private startQuickMatch(): void {
    this.launchTableMatch(
      { ...this.config, playerCount: 2 },
      this.settings.difficulty,
      this.settings.personality,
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
    const seed = this.nextMatchSeed();
    const res = createTournament(this.league, {
      size: this.tournamentDraft.size,
      targetScore: this.tournamentDraft.targetScore,
      withFlor: this.tournamentDraft.withFlor,
      seed,
      nowMs: Date.now(),
    });
    this.activeTournament = res.tournament;
    this.league = res.league;
    this.selectedBracketRound = 0;
    this.selectedBracketMatchId = null;
    this.screen = 'tournament';
    this.activeModal = 'none';
    this.enqueuePersistLeague();
    this.enqueuePersistTournament();
    this.render();
  }

  private openTournamentScreen(): void {
    if (!this.activeTournament) {
      return;
    }
    this.selectedBracketRound = Math.min(
      this.activeTournament.rounds.length - 1,
      this.activeTournament.currentRoundIndex,
    );
    this.screen = 'tournament';
    this.activeModal = 'none';
    this.render();
  }

  private discardActiveTournament(): void {
    if (this.pausedMatch?.matchContext?.mode === 'tournament') {
      this.pausedMatch = null;
      this.enqueueClearSnapshot();
    }
    this.activeTournament = null;
    this.selectedBracketMatchId = null;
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
    this.setupTab = 'tournaments';
    this.screen = 'setup';
    this.enqueuePersistTournament();
    this.render();
  }

  private resumePausedMatch(): void {
    if (!this.pausedMatch) {
      return;
    }
    const snapshot = this.pausedMatch;
    this.restoreFromSnapshot(snapshot, true);
    this.render();
    this.enqueuePersistSnapshot(true);
    this.scheduleBotIfNeeded();
  }

  private pauseToMenu(): void {
    this.clearTimers();
    this.turnGeneration += 1;
    const snapshot = this.buildSnapshot(false);
    this.pausedMatch = snapshot;
    const mode = this.activeMatchContext.mode;
    this.setupTab = mode === 'ranked' ? 'ranked' : mode === 'tournament' ? 'tournaments' : 'quick';
    this.matchState = null;
    this.currentMatchId = null;
    this.publicMatchEvents = [];
    this.activeModal = 'none';
    this.screen = 'setup';
    this.render();
    if (snapshot) {
      this.enqueuePersistSnapshot(false, snapshot);
    }
  }

  private abandonToMenu(): void {
    this.clearTimers();
    this.turnGeneration += 1;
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

    this.matchState = null;
    this.currentMatchId = null;
    this.pausedMatch = null;
    this.publicMatchEvents = [];
    this.activeModal = 'none';
    this.enqueueClearSnapshot();

    if (mode === 'tournament' && this.activeTournament) {
      this.screen = 'tournament';
    } else {
      this.setupTab = mode === 'ranked' ? 'ranked' : 'quick';
      this.screen = 'setup';
    }
    this.render();
  }

  private backToMenu(targetTab?: SetupTab): void {
    this.clearTimers();
    this.turnGeneration += 1;
    this.matchState = null;
    this.currentMatchId = null;
    this.publicMatchEvents = [];
    this.activeModal = 'none';
    if (targetTab) {
      this.setupTab = targetTab;
    } else if (this.activeMatchContext.mode === 'ranked') {
      this.setupTab = 'ranked';
    } else if (this.activeMatchContext.mode === 'tournament') {
      this.setupTab = 'tournaments';
    }
    this.screen = 'setup';
    this.render();
  }

  private dispatchAction(action: Action): void {
    if (!this.matchState || this.matchState.phase === 'MATCH_OVER') {
      return;
    }

    const prevScores: readonly [number, number] = [
      this.matchState.teams[0].score,
      this.matchState.teams[1].score,
    ];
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
    this.ingestEvents(result.events, handForEvents, prevScores);

    if (result.state.phase === 'MATCH_OVER') {
      this.clearTimers();
      this.turnGeneration += 1;
      this.pausedMatch = null;
      this.activeModal = 'none';
      this.competitionSaved = false;

      if (
        this.currentMatchId &&
        result.state.matchWinner !== null &&
        (this.activeMatchContext.mode === 'ranked' || this.activeMatchContext.mode === 'tournament')
      ) {
        this.settleCompetitiveResult(
          this.currentMatchId,
          result.state.teams[0].score,
          result.state.teams[1].score,
          result.state.matchWinner === 0,
          result.state.config.targetScore,
          this.matchBreakdown.handsPlayed,
        );
      } else {
        this.lastCompetitiveReport = null;
      }

      this.screen = 'match_over';
      this.enqueueRecordFinishedMatch(result.state);
      this.render();
      return;
    }

    this.render();
    this.enqueuePersistSnapshot(true);
    this.scheduleBotIfNeeded();
  }

  private playAudioForEvents(events: readonly DomainEvent[]): void {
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

    if (matchWinner !== null) {
      this.sound.play(matchWinner === 0 ? 'match_win' : 'match_loss');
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
    if (pointsAwardedThisStep > 0) {
      this.sound.play('score_tick', Math.min(3, pointsAwardedThisStep));
    }
  }

  private ingestEvents(
    events: readonly DomainEvent[],
    handNumber: number,
    prevScores: readonly [number, number] = [0, 0],
  ): void {
    const sanitized = toPublicAiEvents(events);
    if (sanitized.length > 0) {
      this.publicMatchEvents.push(...sanitized);
    }

    const formatted = formatDomainEvents(events, handNumber, this.eventSeq);
    if (formatted.logEntries.length > 0) {
      this.eventLogs = [...this.eventLogs, ...formatted.logEntries];
    }

    let freshOppSeq: number | null = null;
    let freshPlayerSeq: number | null = null;
    for (const bubble of formatted.bubbles) {
      if (bubble.seatId === 1) {
        this.oppBubble = bubble;
        freshOppSeq = bubble.seq;
      } else {
        this.playerBubble = bubble;
        freshPlayerSeq = bubble.seq;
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
          };
          break;
        case 'TRICK_RESOLVED':
          resolvedTrick = {
            trickIndex: event.trickIndex,
            outcome:
              event.winnerTeam === 'TIE' ? 'parda' : event.winnerTeam === 0 ? 'you' : 'ia',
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

    const humanLabel =
      this.activeMatchContext.mode === 'quick' ? 'Vos' : this.league.humanDisplayName;
    const rivalShort = this.activeMatchContext.opponentName ?? 'IA';

    for (const event of events) {
      if (event.type === 'POINTS_AWARDED') {
        const teamIdx = event.teamId;
        const who = teamIdx === 0 ? humanLabel : rivalShort;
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

    this.playAudioForEvents(events);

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
    const step = nextFloat(this.botRngState);
    this.botRngState = step.nextState;
    return Math.round(550 + step.value * 450);
  }

  private getRivalLabel(): string {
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
      difficulty: this.matchAiConfig.difficulty,
      personality: this.matchAiConfig.personality,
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

  private toggleSound(nextValue?: boolean): void {
    const enabled = nextValue !== undefined ? nextValue : !this.settings.soundEnabled;
    this.settings = { ...this.settings, soundEnabled: enabled };
    this.sound.setEnabled(enabled);
    this.persistPreferences();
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
            if (this.screen === 'setup') {
              this.config = { ...preferences.rules, playerCount: 2 };
              this.settings = {
                highContrast: preferences.highContrast,
                speed: preferences.speed,
                difficulty: preferences.difficulty,
                personality: preferences.personality,
                soundEnabled: preferences.soundEnabled,
                soundVolume: preferences.soundVolume,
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
    if (this.activeModal === 'none') {
      this.focusBeforeModal = document.activeElement as HTMLElement | null;
    }
    if (modal === 'stats') {
      this.backupFeedback = null;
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

    if (event.key === 's' || event.key === 'S') {
      event.preventDefault();
      this.toggleSound();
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

  private renderPwaLayer(): void {
    const isMidHand =
      this.screen === 'table' &&
      this.matchState !== null &&
      this.matchState.phase !== 'HAND_OVER' &&
      this.matchState.phase !== 'MATCH_OVER';
    renderPwaOverlays(this.pwaRoot, this.pwa.getState(), isMidHand, {
      onApplyUpdate: () => {
        void this.pwa.applyUpdate();
      },
      onDismissUpdate: () => this.pwa.dismissUpdate(),
      onDismissOfflineReady: () => this.pwa.dismissOfflineReady(),
    });
  }

  private renderModalLayer(): void {
    const obs = this.matchState ? toPlayerObservation(this.matchState, 0) : null;
    const activeSettingsSummary =
      obs && this.activeMatchContext.mode !== 'quick' ? this.getRivalLabel() : undefined;
    renderModal(
      this.modalRoot,
      this.activeModal,
      this.settings,
      obs,
      this.eventLogs,
      this.stats,
      this.matchHistory,
      this.backupFeedback,
      this.pwa.getState(),
      {
        onClose: () => this.closeModal(),
        onToggleHighContrast: () => {
          this.settings = { ...this.settings, highContrast: !this.settings.highContrast };
          this.applyThemeAttribute();
          this.persistPreferences();
          this.render();
        },
        onToggleSound: () => this.toggleSound(),
        onChangeVolume: (volume) => this.changeVolume(volume),
        onChangeSpeed: (speed) => {
          this.settings = { ...this.settings, speed };
          this.persistPreferences();
          if (this.screen === 'table') {
            this.enqueuePersistSnapshot(true);
          }
          this.render();
        },
        onOpenStats: () => this.openModal('stats'),
        onPromptInstall: () => {
          void this.pwa.promptInstall();
        },
        onOpenIosInstall: () => this.openModal('ios_install'),
        onPauseToMenu: () => this.pauseToMenu(),
        onRestartMatch: () => {
          if (this.activeMatchContext.mode === 'quick') {
            this.startQuickMatch();
          }
        },
        onAbandonMatch: () => this.abandonToMenu(),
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
        onExportBackup: () => this.handleExportBackup(),
        onImportBackupFile: (file) => this.handleImportBackupFile(file),
      },
      this.activeMatchContext.mode,
      activeSettingsSummary,
    );
  }

  private render(): void {
    cancelActiveAnimations();
    const pwaState = this.pwa.getState();
    if (this.screen === 'setup') {
      renderSetupView(
        this.screenRoot,
        this.config,
        this.settings,
        this.pausedMatch,
        pwaState,
        this.setupTab,
        this.league,
        this.activeTournament,
        this.tournamentDraft,
        {
          onChangeTab: (tab) => {
            this.setupTab = tab;
            this.render();
          },
          onUpdateConfig: (patch) => {
            this.config = { ...this.config, ...patch, playerCount: 2 };
            this.persistPreferences();
            this.render();
          },
          onChangeSpeed: (speed) => {
            this.settings = { ...this.settings, speed };
            this.persistPreferences();
            this.render();
          },
          onChangeDifficulty: (difficulty) => {
            this.settings = { ...this.settings, difficulty };
            this.persistPreferences();
            this.render();
          },
          onChangePersonality: (personality) => {
            this.settings = { ...this.settings, personality };
            this.persistPreferences();
            this.render();
          },
          onToggleHighContrast: () => {
            this.settings = { ...this.settings, highContrast: !this.settings.highContrast };
            this.applyThemeAttribute();
            this.persistPreferences();
            this.render();
          },
          onToggleSound: (enabled) => this.toggleSound(enabled),
          onOpenHelp: () => this.openModal('help'),
          onOpenStats: () => this.openModal('stats'),
          onPromptInstall: () => {
            void this.pwa.promptInstall();
          },
          onOpenIosInstall: () => this.openModal('ios_install'),
          onResumeMatch: () => this.resumePausedMatch(),
          onStartMatch: () => this.startQuickMatch(),
          onChangePlayerName: (rawName) => {
            const nextLeague = updateHumanDisplayName(this.league, rawName, Date.now());
            if (nextLeague !== this.league) {
              this.league = nextLeague;
              this.enqueuePersistLeague();
              this.render();
            }
          },
          onStartRankedMatch: () => this.startRankedMatch(),
          onUpdateTournamentDraft: (patch) => {
            this.tournamentDraft = { ...this.tournamentDraft, ...patch };
            this.render();
          },
          onStartTournament: () => this.startNewTournament(),
          onContinueTournament: () => this.openTournamentScreen(),
          onDiscardTournament: () => this.discardActiveTournament(),
        },
      );
    } else if (this.screen === 'tournament' && this.activeTournament) {
      renderTournamentView(
        this.screenRoot,
        this.activeTournament,
        this.selectedBracketRound,
        this.selectedBracketMatchId,
        {
          onBackToMenu: () => this.backToMenu('tournaments'),
          onSelectRound: (roundIdx) => {
            this.selectedBracketRound = roundIdx;
            this.render();
          },
          onSelectMatch: (matchId) => {
            this.selectedBracketMatchId = matchId;
            this.render();
          },
          onPlayMyMatch: () => this.startCurrentTournamentMatch(),
          onSimulateRemaining: () => this.handleSimulateRemainingTournament(),
          onFinishTournament: () => this.finishAndClearTournament(),
          onStartNewTournament: () => this.finishAndClearTournament(),
        },
      );
    } else if (this.screen === 'table' && this.matchState) {
      const preRects = capturePreRenderRects(this.screenRoot);
      const cue = this.pendingAnimationCue;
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
        this.settings.soundEnabled,
        pwaState.isOffline,
        this.persistedSeq,
        this.pendingAnimHints,
        {
          onAction: (action) => this.dispatchAction(action),
          onOpenMazoConfirm: () => this.openModal('mazo_confirm'),
          onToggleMute: () => this.toggleSound(),
          onOpenHelp: () => this.openModal('help'),
          onOpenSettings: () => this.openModal('settings'),
          onOpenScoreboard: () => this.openModal('scoreboard'),
        },
        this.getCompetitiveTableInfo(),
      );
      runPostRenderAnimations(this.screenRoot, preRects, cue);
      this.pendingAnimHints = {
        lastPlayedCardKey: null,
        freshOppBubbleSeq: null,
        freshPlayerBubbleSeq: null,
        prevScores: [this.matchState.teams[0].score, this.matchState.teams[1].score],
      };
      this.pendingAnimationCue = {
        dealTriggered: false,
        playedCard: null,
        resolvedTrick: null,
        callout: null,
      };
    } else if (this.screen === 'match_over' && this.matchState) {
      const obs = toPlayerObservation(this.matchState, 0);
      renderMatchOverView(
        this.screenRoot,
        obs,
        this.matchBreakdown,
        this.stats,
        {
          onRematch: () => this.startQuickMatch(),
          onOpenStats: () => this.openModal('stats'),
          onBackToMenu: () => this.backToMenu(),
          onNextRankedMatch: () => this.startRankedMatch(),
          onViewStandings: () => this.backToMenu('ranked'),
          onReturnToBracket: () => this.openTournamentScreen(),
        },
        this.lastCompetitiveReport,
        this.competitionSaved,
      );
    }

    this.renderModalLayer();
    this.renderPwaLayer();
  }

  public dispose(): void {
    cancelActiveAnimations();
    this.clearTimers();
    if (this.offlineToastTimerId !== null) {
      window.clearTimeout(this.offlineToastTimerId);
      this.offlineToastTimerId = null;
    }
    this.pwaUnsubscribe?.();
    this.pwaUnsubscribe = null;
    this.turnGeneration += 1;
    window.removeEventListener('keydown', this.handleKeyDown);
    this.aiClient.dispose();
    this.sound.dispose();
    this.pwa.dispose();
    this.storage.close();
  }
}
