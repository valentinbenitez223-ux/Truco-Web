import type { SeatId, TeamId } from '../engine/index.js';
import {
  type CompetitionKind,
  ONLINE_BOT_CATALOG,
  type OnlineBotMatchLaunchInfo,
  type OnlineCompetitionSnapshot,
  type OnlineCompetitionSummary,
  type OnlineLeagueBotSelection,
  pickAdditionalBotsForDifficulty,
  pickDefaultLeaguePresetBots,
} from '../transport/competition-protocol.js';
import type {
  RoomBotDifficulty,
  RoomBotsRequest,
  RoomConfig,
  RoomInitialBotSeat,
  RoomLobbySnapshot,
} from '../transport/protocol.js';
import { SupabaseCompetitionClient } from '../transport/supabase-competition-client.js';
import {
  type RoomAbandonedInfo,
  SupabaseMatchTransport,
} from '../transport/supabase-transport.js';
import type { TransportUpdate } from '../transport/types.js';
import { escapeHtml } from './html-escape.js';
import { type CommsSummaryState, OnlineCommsController } from './online-comms.js';
import {
  type OnlineCompetitionUiState,
  type OnlineLeagueDraft,
  type OnlineLeagueViewTab,
  type OnlineScreenSection,
  type OnlineTournamentDraft,
} from './online-competition-view.js';
import {
  buildInviteMessage,
  copyTextWithFallback,
  shareInviteWithFallback,
  type OnlineLobbyTab,
  type OnlineLobbyUiState,
  renderOnlineLobbyView,
} from './online-lobby-view.js';
import type { OnlineMatchOverInfo } from './match-over-view.js';
import {
  buildCompetitionShareUrl,
  clearSavedOnlineCompetition,
  hasSupabaseEnvConfigured,
  sanitizeRoomCodeDraft,
  stripOnlineQueryParamsFromUrl,
  writeSavedOnlineCompetition,
} from './online-url.js';
import type { OnlineTableUiState } from './table-view.js';

export interface OnlineSessionHost {
  getScreenRoot(): HTMLElement;
  getCommsRoot?(): HTMLElement | null;
  getScreen(): string;
  getPlayerName(): string;
  getViewerSeatId(): SeatId;
  isOffline(): boolean;
  isDisposed(): boolean;
  onUpdatePlayerName(rawName: string): void;
  onRender(): void;
  onCloseToMenu(): void;
  onReturnToOnlineLobby(): void;
  onBackToMenu(): void;
  onAttachTransport(transport: SupabaseMatchTransport): void;
  onDetachTransport(): void;
  onStartCompetitionBotMatch?(launch: OnlineBotMatchLaunchInfo): void;
}

interface PendingBotMatchReport {
  readonly launch: OnlineBotMatchLaunchInfo;
  readonly playerScore: number;
  readonly botScore: number;
  readonly handsPlayed: number;
}

/**
 * Lightweight in-place DOM patch for online connection status pill (preserves running WAAPI animations).
 */
export function patchTableOnlineConnection(
  container: HTMLElement,
  onlineState: Pick<OnlineTableUiState, 'connectionStatus'>,
): boolean {
  const pill = container.querySelector<HTMLElement>('[data-testid="online-connection-pill"]');
  if (!pill) {
    return false;
  }
  const connected = onlineState.connectionStatus === 'connected';
  pill.classList.toggle('is-connected', connected);
  pill.classList.toggle('is-reconnecting', !connected);
  pill.setAttribute(
    'aria-label',
    connected ? 'Conectado a la sala online' : 'Reconectando a la sala online',
  );
  const textEl = pill.querySelector<HTMLElement>('.online-conn-text');
  if (textEl) {
    textEl.textContent = connected ? 'En línea' : 'Reconectando…';
  }
  return true;
}

/**
 * Lightweight in-place DOM patch for table top-bar chat & voice indicator button.
 */
export function patchTableChatButton(
  container: HTMLElement,
  summary: CommsSummaryState,
): boolean {
  const btn = container.querySelector<HTMLButtonElement>('[data-testid="table-chat-btn"]');
  if (!btn) {
    return false;
  }
  btn.classList.toggle('is-chat-open', summary.chatOpen);
  btn.classList.toggle('is-voice-active', summary.voiceActive);
  btn.classList.toggle('is-voice-ringing', summary.voiceIncoming);
  btn.setAttribute('aria-pressed', summary.chatOpen ? 'true' : 'false');
  btn.setAttribute(
    'aria-label',
    summary.chatOpen
      ? 'Cerrar chat en vivo'
      : `Abrir chat en vivo${summary.unreadCount > 0 ? ` (${summary.unreadCount} sin leer)` : ''}`,
  );
  const badge = btn.querySelector<HTMLElement>('[data-testid="table-chat-badge"]');
  if (badge) {
    badge.textContent = summary.unreadCount > 99 ? '99+' : String(summary.unreadCount);
    badge.classList.toggle('is-hidden', summary.unreadCount <= 0);
  }
  return true;
}

/**
 * Lightweight in-place DOM patch for remote HTTP action lock & feedback (preserves running WAAPI animations).
 */
export function patchTableRemoteSubmittingState(
  container: HTMLElement,
  isSubmitting: boolean,
  actionError?: string | null,
): boolean {
  const tableScreen = container.querySelector<HTMLElement>('[data-testid="table-screen"]');
  if (!tableScreen) {
    return false;
  }

  tableScreen.classList.toggle('is-remote-submitting', isSubmitting);
  if (isSubmitting) {
    tableScreen.setAttribute('data-remote-submitting', 'true');
  } else {
    tableScreen.removeAttribute('data-remote-submitting');
  }

  const interactiveButtons = tableScreen.querySelectorAll<HTMLButtonElement>(
    '[data-testid="hand-card"], [data-testid="action-bar"] button, [data-testid="next-hand-btn"], [data-testid="signals-btn"]',
  );
  interactiveButtons.forEach((btn) => {
    if (isSubmitting) {
      if (!btn.disabled) {
        btn.setAttribute('data-remote-locked', 'true');
        btn.disabled = true;
        btn.setAttribute('aria-disabled', 'true');
      }
    } else if (btn.hasAttribute('data-remote-locked')) {
      btn.removeAttribute('data-remote-locked');
      btn.disabled = false;
      btn.removeAttribute('aria-disabled');
    }
  });

  const controlsBand = tableScreen.querySelector<HTMLElement>('.controls-band');
  if (controlsBand) {
    controlsBand.querySelector('[data-testid="remote-submitting-indicator"]')?.remove();
    controlsBand.querySelector('[data-testid="remote-action-error"]')?.remove();
    if (isSubmitting) {
      controlsBand.insertAdjacentHTML(
        'beforeend',
        '<div class="remote-submitting-bar" data-testid="remote-submitting-indicator" role="status">Enviando jugada…</div>',
      );
    } else if (actionError) {
      controlsBand.insertAdjacentHTML(
        'beforeend',
        `<div class="remote-action-error" data-testid="remote-action-error" role="status">${escapeHtml(actionError)}</div>`,
      );
    }
  }

  return true;
}

export class OnlineSessionController {
  private readonly host: OnlineSessionHost;
  private transport: SupabaseMatchTransport | null = null;
  private lobbyUnsubscribe: (() => void) | null = null;
  private competitionClient: SupabaseCompetitionClient | null = null;
  private comms: OnlineCommsController | null = null;

  private section: OnlineScreenSection = 'room';
  private tab: OnlineLobbyTab = 'create';
  private createConfig: RoomConfig = {
    playerCount: 2,
    targetScore: 30,
    withFlor: false,
  };
  private createInitialBots: RoomInitialBotSeat[] = [];
  private createQuickBotDifficulty: RoomBotDifficulty = 'dificil';
  private joinCode = '';
  private preferredTeam: TeamId | null = null;
  private lobbySnapshot: RoomLobbySnapshot | null = null;
  private roomCode: string | null = null;
  private waitingQuickBotDifficulty: RoomBotDifficulty = 'dificil';
  private pickerSeatId: SeatId | null = null;
  private pickerDifficulty: RoomBotDifficulty | 'bot_default' = 'bot_default';
  private pickerSearchQuery = '';
  private pickerFilterDifficulty: 'all' | RoomBotDifficulty = 'all';
  private busy = false;
  private busyLabel: string | null = null;
  private errorMessage: string | null = null;
  private copyFeedback: string | null = null;
  private copyTimerId: number | null = null;
  private connectionStatus: 'idle' | 'connected' | 'reconnecting' = 'idle';
  private abandoned: { readonly byName: string; readonly playerWon: boolean } | null = null;
  private autoJoinPendingCode: string | null = null;
  private submittingAction = false;
  private actionError: string | null = null;
  private actionErrorTimerId: number | null = null;

  // Online Tournaments & Leagues state
  private compSubTab: 'create' | 'join' = 'create';
  private compJoinCode = '';
  private myCompetitions: readonly OnlineCompetitionSummary[] = [];
  private activeCompetition: OnlineCompetitionSnapshot | null = null;
  private tournamentDraft: OnlineTournamentDraft = {
    name: '',
    size: 8,
    targetScore: 30,
    withFlor: false,
  };
  private leagueDraft: OnlineLeagueDraft = {
    name: '',
    format: 'elo',
    targetScore: 30,
    withFlor: false,
    botsMode: 'none',
    selectedBots: [],
    quickDifficulty: 'leyenda',
    searchQuery: '',
    filterDifficulty: 'all',
  };
  private editingLeagueBots = false;
  private editBotsSelection: OnlineLeagueBotSelection[] = [];
  private selectedTournamentRound = 0;
  private selectedLeagueTab: OnlineLeagueViewTab = 'standings';
  private selectedLeagueRound = 0;
  private leagueMyMatchesOnly = false;
  private activeRoomCompetition: {
    readonly kind: CompetitionKind;
    readonly id: string;
    readonly name: string;
    readonly matchId: string;
  } | null = null;
  private activeBotLaunch: OnlineBotMatchLaunchInfo | null = null;
  private pendingBotReport: PendingBotMatchReport | null = null;
  private botSyncStatus: 'idle' | 'saving' | 'saved' | 'error' = 'idle';
  private botSyncError: string | null = null;

  public constructor(host: OnlineSessionHost) {
    this.host = host;
  }

  public isSubmittingAction(): boolean {
    return this.submittingAction;
  }

  public isAbandoned(): boolean {
    return this.abandoned !== null;
  }

  public isBusy(): boolean {
    return this.busy;
  }

  public hasWaitingLobby(): boolean {
    return this.lobbySnapshot !== null;
  }

  public getRoomCode(): string | null {
    return this.roomCode ?? this.transport?.getRoomCode() ?? null;
  }

  public getAbandonedInfoFromTransport(): RoomAbandonedInfo | null {
    return this.transport?.getAbandonedInfo() ?? null;
  }

  public getActiveRoomCompetition(): {
    readonly kind: CompetitionKind;
    readonly id: string;
    readonly name: string;
    readonly matchId: string;
  } | null {
    return this.activeRoomCompetition;
  }

  public openLobby(
    initialTab: OnlineLobbyTab = 'create',
    prefillCode?: string,
    opts?: {
      readonly section?: OnlineScreenSection;
      readonly competitionCode?: string;
      readonly restoreCompetitionId?: string;
    },
  ): void {
    this.errorMessage = null;
    this.copyFeedback = null;
    this.abandoned = null;
    if (opts?.section) {
      this.section = opts.section;
    } else if (!this.lobbySnapshot && !this.autoJoinPendingCode && !this.activeCompetition) {
      this.section = 'room';
    }

    if (opts?.competitionCode && opts.section && opts.section !== 'room') {
      const cleaned = sanitizeRoomCodeDraft(opts.competitionCode);
      this.compSubTab = 'join';
      this.compJoinCode = cleaned;
      this.activeCompetition = null;
      void this.handleJoinCompetition(cleaned);
      return;
    }

    if (opts?.restoreCompetitionId && opts.section && opts.section !== 'room') {
      void this.openCompetitionById(opts.restoreCompetitionId);
      return;
    }

    if (this.section !== 'room') {
      void this.refreshMyCompetitionsAndWatch();
      return;
    }

    if (!this.lobbySnapshot && !this.autoJoinPendingCode) {
      this.tab = initialTab;
      if (prefillCode !== undefined) {
        this.joinCode = sanitizeRoomCodeDraft(prefillCode);
      }
    }
  }

  public startAutoReconnect(roomCode: string): void {
    const cleaned = sanitizeRoomCodeDraft(roomCode);
    this.section = 'room';
    this.tab = 'join';
    this.joinCode = cleaned;
    this.autoJoinPendingCode = cleaned;
    this.busy = true;
    this.busyLabel = 'Reconectando a tu mesa…';
    this.errorMessage = null;
    this.host.onRender();
    void this.handleJoinRoom(cleaned, true);
  }

  public returnToCompetitionFromMatch(): void {
    const targetComp = this.activeRoomCompetition ?? (this.activeBotLaunch
      ? {
          kind: this.activeBotLaunch.competitionKind,
          id: this.activeBotLaunch.competitionId,
          name: this.activeBotLaunch.competitionName,
          matchId: this.activeBotLaunch.matchId,
        }
      : null);

    this.activeRoomCompetition = null;
    this.activeBotLaunch = null;
    this.pendingBotReport = null;
    this.botSyncStatus = 'idle';
    this.botSyncError = null;
    this.abandoned = null;
    this.busy = false;
    this.busyLabel = null;
    this.errorMessage = null;

    if (targetComp) {
      this.section = targetComp.kind;
      void this.openCompetitionById(targetComp.id);
      return;
    }
    this.section = 'room';
  }

  public getActiveRoomCompetitionKind(): CompetitionKind | null {
    return this.activeRoomCompetition?.kind ?? null;
  }

  public buildMatchOverInfo(
    rivalLabel: string | null,
    onBackToOnlineLobby: () => void,
    botLaunch: OnlineBotMatchLaunchInfo | null = null,
  ): OnlineMatchOverInfo {
    const linked = this.activeRoomCompetition;
    if (botLaunch) {
      return {
        roomCode: null,
        rivalLabel,
        onBackToOnlineLobby,
        competitionKind: botLaunch.competitionKind,
        competitionName: botLaunch.competitionName,
        syncStatus: this.botSyncStatus === 'idle' ? null : this.botSyncStatus,
        syncErrorMessage: this.botSyncError,
        onRetrySync: () => {
          void this.retryPendingBotReport();
        },
      };
    }
    return {
      roomCode: this.getRoomCode(),
      rivalLabel,
      onBackToOnlineLobby,
      competitionKind: linked?.kind ?? null,
      competitionName: linked?.name ?? null,
    };
  }

  public async reportBotMatchResult(
    launch: OnlineBotMatchLaunchInfo,
    playerScore: number,
    botScore: number,
    handsPlayed: number,
  ): Promise<void> {
    this.activeBotLaunch = launch;
    this.pendingBotReport = { launch, playerScore, botScore, handsPlayed };
    this.botSyncStatus = 'saving';
    this.botSyncError = null;
    if (this.host.getScreen() === 'match_over') {
      this.host.onRender();
    }
    await this.executePendingBotReport();
  }

  public async retryPendingBotReport(): Promise<void> {
    if (!this.pendingBotReport || this.botSyncStatus === 'saving') {
      return;
    }
    this.botSyncStatus = 'saving';
    this.botSyncError = null;
    this.host.onRender();
    await this.executePendingBotReport();
  }

  private async executePendingBotReport(): Promise<void> {
    const pending = this.pendingBotReport;
    if (!pending || this.host.isDisposed()) {
      return;
    }
    try {
      const client = this.ensureCompetitionClient();
      const res = await client.reportBotMatch(
        pending.launch.competitionId,
        pending.launch.matchId,
        pending.playerScore,
        pending.botScore,
        Math.max(1, pending.handsPlayed),
      );
      if (this.host.isDisposed()) {
        return;
      }
      if (!res.ok) {
        this.botSyncStatus = 'error';
        this.botSyncError = res.error.message;
      } else {
        this.applyCompetitionSnapshot(res.data.competition);
        this.pendingBotReport = null;
        this.botSyncStatus = 'saved';
        this.botSyncError = null;
      }
    } catch {
      if (!this.host.isDisposed()) {
        this.botSyncStatus = 'error';
        this.botSyncError = 'Error de red al guardar el resultado.';
      }
    }
    if (!this.host.isDisposed() && this.host.getScreen() === 'match_over') {
      this.host.onRender();
    }
  }

  public renderLobby(container: HTMLElement): void {
    const competitionState: OnlineCompetitionUiState | undefined =
      this.section === 'tournament' || this.section === 'league'
        ? {
            section: this.section,
            subTab: this.compSubTab,
            playerName: this.host.getPlayerName(),
            userId: this.competitionClient?.getUserId() ?? null,
            myCompetitions: this.myCompetitions,
            activeSnapshot: this.activeCompetition,
            tournamentDraft: this.tournamentDraft,
            leagueDraft: this.leagueDraft,
            editingLeagueBots: this.editingLeagueBots,
            editBotsSelection: this.editBotsSelection,
            joinCode: this.compJoinCode,
            selectedTournamentRound: this.selectedTournamentRound,
            selectedLeagueTab: this.selectedLeagueTab,
            selectedLeagueRound: this.selectedLeagueRound,
            leagueMyMatchesOnly: this.leagueMyMatchesOnly,
            isBusy: this.busy,
            busyLabel: this.busyLabel,
            errorMessage: this.errorMessage,
            copyFeedback: this.copyFeedback,
          }
        : undefined;

    const state: OnlineLobbyUiState = {
      section: this.section,
      tab: this.tab,
      playerName: this.host.getPlayerName(),
      createConfig: this.createConfig,
      createInitialBots: this.createInitialBots,
      createQuickBotDifficulty: this.createQuickBotDifficulty,
      joinCode: this.joinCode,
      preferredTeam: this.preferredTeam,
      lobbySnapshot: this.lobbySnapshot,
      viewerSeatId: this.host.getViewerSeatId(),
      roomBotPicker: {
        quickDifficulty: this.waitingQuickBotDifficulty,
        pickerSeatId: this.pickerSeatId,
        pickerDifficulty: this.pickerDifficulty,
        searchQuery: this.pickerSearchQuery,
        filterDifficulty: this.pickerFilterDifficulty,
      },
      isBusy: this.busy,
      busyLabel: this.busyLabel,
      errorMessage: this.errorMessage,
      copyFeedback: this.copyFeedback,
      isOffline: this.host.isOffline(),
      isConfigured: hasSupabaseEnvConfigured(),
      connectionStatus: this.connectionStatus,
      competitionState,
      roomCompetitionContext: this.activeRoomCompetition
        ? { kind: this.activeRoomCompetition.kind, name: this.activeRoomCompetition.name }
        : null,
    };

    renderOnlineLobbyView(container, state, {
      onBack: () => {
        if (this.lobbySnapshot && this.lobbySnapshot.status === 'WAITING') {
          this.handleLeaveLobby();
          return;
        }
        if (this.section !== 'room' && this.activeCompetition) {
          this.closeActiveCompetition();
          return;
        }
        this.leaveAndDetach(false);
        this.host.onCloseToMenu();
      },
      onSelectSection: (section) => {
        if (this.busy || this.section === section) {
          return;
        }
        this.section = section;
        this.errorMessage = null;
        this.copyFeedback = null;
        if (section === 'tournament' || section === 'league') {
          if (this.activeCompetition && this.activeCompetition.kind !== section) {
            this.closeActiveCompetition(false);
          }
          void this.refreshMyCompetitionsAndWatch();
        }
        this.host.onRender();
      },
      onSelectTab: (tab) => {
        if (this.tab === tab && this.errorMessage === null) {
          return;
        }
        this.tab = tab;
        this.errorMessage = null;
        this.host.onRender();
      },
      onChangePlayerName: (rawName) => {
        this.host.onUpdatePlayerName(rawName);
      },
      onChangeCreateConfig: (patch) => {
        const nextConfig = { ...this.createConfig, ...patch };
        this.createConfig = nextConfig;
        if (nextConfig.playerCount <= 2) {
          this.createInitialBots = [];
        } else {
          this.createInitialBots = this.createInitialBots.filter(
            (b) => b.seatId >= 1 && b.seatId < nextConfig.playerCount,
          );
        }
        this.errorMessage = null;
        this.host.onRender();
      },
      onChangeCreateQuickBotDifficulty: (difficulty) => {
        this.createQuickBotDifficulty = difficulty;
        this.errorMessage = null;
        this.host.onRender();
      },
      onSetInitialBotSeat: (seatId, selection) => {
        this.handleSetInitialBotSeat(seatId, selection);
      },
      onFillInitialBots: (scope, difficulty) => {
        this.createQuickBotDifficulty = difficulty;
        this.handleFillInitialBots(scope, difficulty);
      },
      onClearInitialBots: () => {
        this.createInitialBots = [];
        this.errorMessage = null;
        this.host.onRender();
      },
      onCreateRoom: () => {
        void this.handleCreateRoom();
      },
      onChangeJoinCode: (code) => {
        this.joinCode = sanitizeRoomCodeDraft(code);
        if (this.errorMessage !== null) {
          this.errorMessage = null;
          this.host.getScreenRoot().querySelector('[data-testid="online-error-banner"]')?.remove();
        }
      },
      onSelectPreferredTeam: (team) => {
        this.preferredTeam = team;
        this.errorMessage = null;
        this.host.onRender();
      },
      onJoinRoom: () => {
        void this.handleJoinRoom();
      },
      onLeaveRoom: () => {
        this.handleLeaveLobby();
      },
      onChangeWaitingQuickBotDifficulty: (difficulty) => {
        this.waitingQuickBotDifficulty = difficulty;
        this.host.onRender();
      },
      onFillWaitingBots: (difficulty) => {
        this.waitingQuickBotDifficulty = difficulty;
        const roomId = this.lobbySnapshot?.roomId ?? this.transport?.getRoomId();
        if (!roomId) return;
        void this.handleManageRoomBots(
          { op: 'fill_bots', roomId, difficulty },
          'Agregando bots…',
        );
      },
      onClearWaitingBots: () => {
        const roomId = this.lobbySnapshot?.roomId ?? this.transport?.getRoomId();
        if (!roomId) return;
        this.pickerSeatId = null;
        void this.handleManageRoomBots(
          { op: 'clear_bots', roomId },
          'Quitando bots…',
        );
      },
      onOpenSeatBotPicker: (seatId) => {
        this.pickerSeatId = seatId;
        this.pickerSearchQuery = '';
        this.pickerFilterDifficulty = 'all';
        if (seatId !== null) {
          const existing = this.lobbySnapshot?.seats.find((s) => s.seatId === seatId);
          this.pickerDifficulty = existing?.isBot && existing.botDifficulty ? existing.botDifficulty : 'bot_default';
        }
        this.errorMessage = null;
        this.host.onRender();
      },
      onChangeSeatPickerFilter: (patch) => {
        const onlySearch = Object.keys(patch).length === 1 && 'searchQuery' in patch;
        if (patch.pickerDifficulty !== undefined) {
          this.pickerDifficulty = patch.pickerDifficulty;
        }
        if (patch.searchQuery !== undefined) {
          this.pickerSearchQuery = patch.searchQuery;
        }
        if (patch.filterDifficulty !== undefined) {
          this.pickerFilterDifficulty = patch.filterDifficulty;
        }
        if (!onlySearch) {
          this.host.onRender();
        }
      },
      onAssignSeatBot: (seatId, difficulty, botId) => {
        const roomId = this.lobbySnapshot?.roomId ?? this.transport?.getRoomId();
        if (!roomId) return;
        this.pickerSeatId = null;
        void this.handleManageRoomBots(
          { op: 'set_bot', roomId, seatId, difficulty, ...(botId ? { botId } : {}) },
          'Configurando bot…',
        );
      },
      onRemoveSeatBot: (seatId) => {
        const roomId = this.lobbySnapshot?.roomId ?? this.transport?.getRoomId();
        if (!roomId) return;
        if (this.pickerSeatId === seatId) {
          this.pickerSeatId = null;
        }
        void this.handleManageRoomBots(
          { op: 'remove_bot', roomId, seatId },
          'Quitando bot…',
        );
      },
      onStartRoomMatch: () => {
        const roomId = this.lobbySnapshot?.roomId ?? this.transport?.getRoomId();
        if (!roomId) return;
        this.pickerSeatId = null;
        void this.handleManageRoomBots(
          { op: 'start_match', roomId },
          'Iniciando partida…',
        );
      },
      onCopyFeedback: (message) => {
        this.setCopyFeedback(message);
      },
      competitionCallbacks: {
        onSelectSubTab: (tab) => {
          this.compSubTab = tab;
          this.errorMessage = null;
          this.host.onRender();
        },
        onChangePlayerName: (rawName) => {
          this.host.onUpdatePlayerName(rawName);
        },
        onChangeJoinCode: (code) => {
          this.compJoinCode = sanitizeRoomCodeDraft(code);
          if (this.errorMessage !== null) {
            this.errorMessage = null;
            this.host.getScreenRoot().querySelector('[data-testid="online-error-banner"]')?.remove();
          }
        },
        onChangeTournamentDraft: (patch) => {
          const onlyName = Object.keys(patch).length === 1 && 'name' in patch;
          this.tournamentDraft = { ...this.tournamentDraft, ...patch };
          this.errorMessage = null;
          if (!onlyName) {
            this.host.onRender();
          }
        },
        onChangeLeagueDraft: (patch) => {
          const keys = Object.keys(patch);
          const inlineOnly =
            keys.length === 1 && (keys[0] === 'name' || keys[0] === 'searchQuery');
          this.leagueDraft = { ...this.leagueDraft, ...patch };
          this.errorMessage = null;
          if (!inlineOnly) {
            this.host.onRender();
          }
        },
        onQuickAddBots: (count, forEdit) => {
          this.handleQuickAddBots(count, forEdit);
        },
        onToggleBotSelection: (botId, forEdit) => {
          this.handleToggleBotSelection(botId, forEdit);
        },
        onClearBotsSelection: (forEdit) => {
          this.handleClearBotsSelection(forEdit);
        },
        onCreateTournament: () => {
          void this.handleCreateTournament();
        },
        onCreateLeague: () => {
          void this.handleCreateLeague();
        },
        onJoinCompetition: (override) => {
          void this.handleJoinCompetition(override);
        },
        onOpenCompetitionSummary: (summary) => {
          void this.openCompetitionById(summary.id);
        },
        onCloseActiveCompetition: () => {
          this.closeActiveCompetition();
        },
        onCopyShareLink: (snap) => {
          void this.handleCopyCompetitionLink(snap);
        },
        onShareNative: (snap) => {
          void this.handleShareCompetitionNative(snap);
        },
        onStartCompetition: (compId) => {
          void this.handleStartCompetition(compId);
        },
        onLeaveCompetition: (compId) => {
          void this.handleLeaveCompetition(compId);
        },
        onSelectTournamentRound: (roundIdx) => {
          this.selectedTournamentRound = roundIdx;
          this.host.onRender();
        },
        onOpenMatchRoom: (compId, matchId) => {
          void this.handleOpenCompetitionRoom(compId, matchId);
        },
        onJoinExistingMatchRoom: (roomCode, snap, matchId) => {
          this.activeRoomCompetition = {
            kind: snap.kind,
            id: snap.id,
            name: snap.name,
            matchId,
          };
          void this.handleJoinRoom(roomCode, false);
        },
        onStartBotMatch: (compId, target) => {
          void this.handleStartCompetitionBotMatch(compId, target);
        },
        onSelectLeagueTab: (tab) => {
          this.selectedLeagueTab = tab;
          if (tab === 'bots' && this.activeCompetition) {
            this.editBotsSelection = this.extractCurrentBotSelections(this.activeCompetition);
          }
          this.host.onRender();
        },
        onSelectLeagueRound: (roundIdx) => {
          this.selectedLeagueRound = roundIdx;
          this.host.onRender();
        },
        onToggleLeagueMyMatchesOnly: () => {
          this.leagueMyMatchesOnly = !this.leagueMyMatchesOnly;
          this.host.onRender();
        },
        onToggleEditingLeagueBots: (open) => {
          this.editingLeagueBots = open;
          if (open && this.activeCompetition) {
            this.editBotsSelection = this.extractCurrentBotSelections(this.activeCompetition);
          }
          this.host.onRender();
        },
        onSaveLeagueBots: (compId) => {
          void this.handleSaveLeagueBots(compId);
        },
        onCreateChallenge: (compId, oppId) => {
          void this.handleCreateLeagueChallenge(compId, oppId);
        },
        onCancelChallenge: (compId, matchId) => {
          void this.handleCancelChallenge(compId, matchId);
        },
        onSimulateBotRound: (compId) => {
          void this.handleSimulateBotRound(compId);
        },
      },
    });
  }

  public handleEscapeKey(): boolean {
    if (this.comms?.handleEscapeKey()) {
      return true;
    }
    if (this.busy || this.lobbySnapshot) {
      return false;
    }
    if (this.section !== 'room' && this.activeCompetition) {
      this.closeActiveCompetition();
      return true;
    }
    this.leaveAndDetach(false);
    this.host.onCloseToMenu();
    return true;
  }

  public handleCommsEscapeKey(): boolean {
    return this.comms?.handleEscapeKey() ?? false;
  }

  public syncScreen(screen: string): void {
    this.comms?.setScreen(screen);
  }

  public handleConnectionStatus(
    update: Extract<TransportUpdate, { type: 'CONNECTION_STATUS' }>,
    hasObservation: boolean,
  ): void {
    this.connectionStatus = update.reconnecting
      ? 'reconnecting'
      : update.connected
        ? 'connected'
        : this.lobbySnapshot || hasObservation
          ? 'reconnecting'
          : 'idle';

    if (update.connected) {
      void this.comms?.resyncHistory();
    }

    if (this.host.getScreen() === 'table') {
      patchTableOnlineConnection(this.host.getScreenRoot(), {
        connectionStatus: this.connectionStatus === 'reconnecting' ? 'reconnecting' : 'connected',
      });
    } else if (this.host.getScreen() === 'online') {
      this.host.onRender();
    }
  }

  public markAbandoned(byName: string, playerWon: boolean): boolean {
    const firstReport = this.abandoned === null;
    this.abandoned = { byName, playerWon };
    this.busy = false;
    this.busyLabel = null;
    this.clearTableTimers();
    return firstReport;
  }

  public onEnteredTableFromLobby(): void {
    this.abandoned = null;
    this.busy = false;
    this.busyLabel = null;
    this.errorMessage = null;
    this.submittingAction = false;
    this.clearActionError();
    stripOnlineQueryParamsFromUrl();
    this.syncCommsAttachment();
  }

  public setSubmittingAction(submitting: boolean, patchDom = true): void {
    this.submittingAction = submitting;
    if (submitting) {
      this.clearActionError();
    }
    if (patchDom) {
      patchTableRemoteSubmittingState(
        this.host.getScreenRoot(),
        submitting,
        submitting ? null : this.actionError,
      );
    }
  }

  public setActionError(message: string): void {
    this.submittingAction = false;
    this.clearActionError();
    this.actionError = message;
    this.actionErrorTimerId = window.setTimeout(() => {
      this.actionErrorTimerId = null;
      this.actionError = null;
      if (!this.host.isDisposed() && this.host.getScreen() === 'table') {
        patchTableRemoteSubmittingState(this.host.getScreenRoot(), this.submittingAction, null);
      }
    }, 3600);
    if (!patchTableRemoteSubmittingState(this.host.getScreenRoot(), false, message)) {
      this.host.onRender();
    }
  }

  public clearActionError(): void {
    if (this.actionErrorTimerId !== null) {
      window.clearTimeout(this.actionErrorTimerId);
      this.actionErrorTimerId = null;
    }
    this.actionError = null;
  }

  public clearTableTimers(): void {
    this.submittingAction = false;
    this.clearActionError();
  }

  public buildTableUiState(): OnlineTableUiState {
    const commsSummary = this.comms?.getSummary();
    const hasRoom = Boolean(this.transport?.getRoomId());
    return {
      roomCode: this.getRoomCode(),
      connectionStatus: this.connectionStatus === 'reconnecting' ? 'reconnecting' : 'connected',
      isSubmittingAction: this.submittingAction,
      actionError: this.actionError,
      abandoned: this.abandoned,
      chatUnreadCount: commsSummary?.unreadCount ?? 0,
      chatOpen: commsSummary?.chatOpen ?? false,
      voiceActive: commsSummary?.voiceActive ?? false,
      voiceIncoming: commsSummary?.voiceIncoming ?? false,
      onToggleChat: hasRoom
        ? () => {
            this.syncCommsAttachment();
            this.comms?.toggleChat();
          }
        : undefined,
      onBackToOnlineLobby: () => this.host.onReturnToOnlineLobby(),
      onBackToMenu: () => this.host.onBackToMenu(),
    };
  }

  public leaveAndDetach(leaveRemote: boolean): void {
    if (this.copyTimerId !== null) {
      window.clearTimeout(this.copyTimerId);
      this.copyTimerId = null;
    }
    this.busy = false;
    this.busyLabel = null;
    this.errorMessage = null;
    this.copyFeedback = null;
    this.detachTransportOnly(leaveRemote);
    this.competitionClient?.unwatch();
    stripOnlineQueryParamsFromUrl();
  }

  public dispose(): void {
    if (this.copyTimerId !== null) {
      window.clearTimeout(this.copyTimerId);
      this.copyTimerId = null;
    }
    this.clearActionError();
    this.comms?.dispose();
    this.comms = null;
    this.lobbyUnsubscribe?.();
    this.lobbyUnsubscribe = null;
    if (this.transport) {
      this.transport.dispose();
      this.transport = null;
    }
    this.competitionClient?.dispose();
    this.competitionClient = null;
  }

  private ensureCommsController(): OnlineCommsController {
    if (!this.comms) {
      this.comms = new OnlineCommsController({
        getRoot: () => this.host.getCommsRoot?.() ?? null,
        onSummaryChange: (summary) => {
          if (!this.host.isDisposed() && this.host.getScreen() === 'table') {
            patchTableChatButton(this.host.getScreenRoot(), summary);
          }
        },
      });
    }
    return this.comms;
  }

  private syncCommsAttachment(): void {
    const transport = this.transport;
    const roomId = transport?.getRoomId() ?? null;
    const userId = transport?.getUserId() ?? null;
    const client = transport?.getClient() ?? null;
    if (!transport || !roomId || !userId || !client) {
      this.comms?.detach();
      return;
    }
    const snapshot = this.lobbySnapshot ?? transport.getLobbySnapshot();
    const code = snapshot?.code ?? this.roomCode ?? transport.getRoomCode() ?? '';
    this.ensureCommsController().attachRoom({
      client,
      roomId,
      roomCode: code,
      userId,
      seatId: this.host.getViewerSeatId(),
      displayName: this.host.getPlayerName(),
      seats: snapshot?.seats ?? [],
      screen: this.host.getScreen(),
    });
  }

  private ensureTransport(): SupabaseMatchTransport {
    if (this.transport) {
      return this.transport;
    }
    const instance = new SupabaseMatchTransport();
    this.transport = instance;
    this.host.onAttachTransport(instance);
    this.lobbyUnsubscribe = instance.subscribeLobby((snapshot) => {
      this.lobbySnapshot = snapshot;
      this.roomCode = snapshot?.code ?? instance.getRoomCode();
      if (this.pickerSeatId !== null && snapshot) {
        const occupiedByHuman = snapshot.seats.some(
          (s) => s.seatId === this.pickerSeatId && !s.isBot,
        );
        if (occupiedByHuman) {
          this.pickerSeatId = null;
        }
      }
      this.syncCommsAttachment();
      if (!this.host.isDisposed() && this.host.getScreen() === 'online') {
        this.host.onRender();
      }
    });
    const conn = instance.getConnectionState();
    this.connectionStatus = conn.reconnecting
      ? 'reconnecting'
      : conn.connected
        ? 'connected'
        : 'idle';
    return instance;
  }

  private ensureCompetitionClient(): SupabaseCompetitionClient {
    if (!this.competitionClient) {
      this.competitionClient = new SupabaseCompetitionClient();
    }
    return this.competitionClient;
  }

  private detachTransportOnly(leaveRemote: boolean): void {
    this.comms?.detach();
    this.lobbyUnsubscribe?.();
    this.lobbyUnsubscribe = null;
    const prev = this.transport;
    this.transport = null;
    this.host.onDetachTransport();
    if (prev) {
      if (leaveRemote) {
        void prev.leaveRoom().finally(() => prev.dispose());
      } else {
        prev.dispose();
      }
    }
    this.lobbySnapshot = null;
    this.roomCode = null;
    this.pickerSeatId = null;
    this.pickerSearchQuery = '';
    this.pickerFilterDifficulty = 'all';
    this.connectionStatus = 'idle';
    this.abandoned = null;
    this.submittingAction = false;
    this.clearActionError();
    this.autoJoinPendingCode = null;
  }

  // -------------------------------------------------------------------------
  // Competition Management Methods
  // -------------------------------------------------------------------------

  private maxBotsForActiveOrDraft(): number {
    if (this.activeCompetition) {
      const cap = this.activeCompetition.config.leagueFormat === 'round_robin' ? 16 : 32;
      const humans = this.activeCompetition.state.participants.filter((p) => !p.isBot).length;
      return Math.max(0, cap - humans);
    }
    const cap = this.leagueDraft.format === 'round_robin' ? 16 : 32;
    return Math.max(0, cap - 1);
  }

  private extractCurrentBotSelections(snap: OnlineCompetitionSnapshot): OnlineLeagueBotSelection[] {
    return snap.state.participants
      .filter((p) => p.isBot && p.botId)
      .map((p) => ({
        botId: p.botId!,
        ...(p.difficulty ? { difficulty: p.difficulty } : {}),
      }));
  }

  private lockedBotIdsInActive(): Set<string> {
    if (!this.activeCompetition) {
      return new Set<string>();
    }
    return new Set(
      this.activeCompetition.state.participants
        .filter((p) => p.isBot && p.matchesPlayed > 0 && p.botId)
        .map((p) => p.botId!),
    );
  }

  private handleQuickAddBots(count: number, forEdit: boolean): void {
    const maxBots = this.maxBotsForActiveOrDraft();
    const current = forEdit ? this.editBotsSelection : this.leagueDraft.selectedBots;
    const roomLeft = Math.max(0, maxBots - current.length);
    if (roomLeft <= 0) {
      return;
    }
    const existingIds = new Set(current.map((s) => s.botId));
    const added = pickAdditionalBotsForDifficulty(
      this.leagueDraft.quickDifficulty,
      Math.min(count, roomLeft),
      existingIds,
    );
    if (forEdit) {
      this.editBotsSelection = [...this.editBotsSelection, ...added];
    } else {
      this.leagueDraft = {
        ...this.leagueDraft,
        selectedBots: [...this.leagueDraft.selectedBots, ...added],
      };
    }
    this.host.onRender();
  }

  private handleToggleBotSelection(botId: string, forEdit: boolean): void {
    if (forEdit && this.lockedBotIdsInActive().has(botId)) {
      return;
    }
    const current = forEdit ? this.editBotsSelection : this.leagueDraft.selectedBots;
    const exists = current.some((s) => s.botId === botId);
    let next: OnlineLeagueBotSelection[];
    if (exists) {
      next = current.filter((s) => s.botId !== botId);
    } else {
      if (current.length >= this.maxBotsForActiveOrDraft()) {
        return;
      }
      next = [...current, { botId }];
    }
    if (forEdit) {
      this.editBotsSelection = next;
    } else {
      this.leagueDraft = { ...this.leagueDraft, selectedBots: next };
    }
    this.host.onRender();
  }

  private handleClearBotsSelection(forEdit: boolean): void {
    if (forEdit) {
      const locked = this.lockedBotIdsInActive();
      this.editBotsSelection = this.editBotsSelection.filter((s) => locked.has(s.botId));
    } else {
      this.leagueDraft = { ...this.leagueDraft, selectedBots: [] };
    }
    this.host.onRender();
  }

  private applyCompetitionSnapshot(snapshot: OnlineCompetitionSnapshot): void {
    const client = this.ensureCompetitionClient();
    client.applyIncomingSnapshot(snapshot);
    this.activeCompetition = snapshot;
    this.section = snapshot.kind;
    writeSavedOnlineCompetition({
      kind: snapshot.kind,
      id: snapshot.id,
      code: snapshot.code,
    });
    if (snapshot.kind === 'tournament' && snapshot.state.rounds.length > 0) {
      const firstOpenRound = snapshot.state.rounds.findIndex((r) =>
        r.matches.some((m) => m.status !== 'completed'),
      );
      if (firstOpenRound >= 0) {
        this.selectedTournamentRound = firstOpenRound;
      } else {
        this.selectedTournamentRound = snapshot.state.rounds.length - 1;
      }
    }
    client.watchCompetition(snapshot.id, snapshot.version, {
      onUpdate: (updated) => {
        this.applyCompetitionSnapshot(updated);
        if (!this.host.isDisposed() && this.host.getScreen() === 'online') {
          this.host.onRender();
        }
      },
      onConnectionStatus: (conn) => {
        this.connectionStatus = conn.reconnecting ? 'reconnecting' : conn.connected ? 'connected' : 'idle';
        if (!this.host.isDisposed() && this.host.getScreen() === 'online') {
          this.host.onRender();
        }
      },
    });
  }

  private closeActiveCompetition(renderAfter = true): void {
    this.competitionClient?.unwatch();
    this.activeCompetition = null;
    this.editingLeagueBots = false;
    this.errorMessage = null;
    this.connectionStatus = 'idle';
    clearSavedOnlineCompetition();
    if (renderAfter) {
      void this.refreshMyCompetitionsAndWatch();
      this.host.onRender();
    }
  }

  private async refreshMyCompetitionsAndWatch(): Promise<void> {
    if (!hasSupabaseEnvConfigured() || this.host.isOffline()) {
      return;
    }
    const client = this.ensureCompetitionClient();
    await client.ensureUserId();
    const res = await client.listMyCompetitions();
    if (this.host.isDisposed()) {
      return;
    }
    if (res.ok) {
      this.myCompetitions = res.data.competitions;
      if (this.host.getScreen() === 'online') {
        this.host.onRender();
      }
    }
  }

  private async openCompetitionById(competitionId: string): Promise<void> {
    if (this.busy) {
      return;
    }
    this.busy = true;
    this.busyLabel = 'Cargando…';
    this.errorMessage = null;
    this.host.onRender();

    try {
      const client = this.ensureCompetitionClient();
      await client.ensureUserId();
      const res = await client.getCompetition({ competitionId });
      if (this.host.isDisposed()) return;
      if (!res.ok) {
        clearSavedOnlineCompetition();
        this.errorMessage = res.error.message;
        return;
      }
      this.applyCompetitionSnapshot(res.data.competition);
      stripOnlineQueryParamsFromUrl();
    } catch {
      if (!this.host.isDisposed()) {
        this.errorMessage = 'No se pudo cargar la competencia.';
      }
    } finally {
      if (!this.host.isDisposed()) {
        this.busy = false;
        this.busyLabel = null;
        if (this.host.getScreen() === 'online') {
          this.host.onRender();
        }
      }
    }
  }

  private async handleCreateTournament(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.busyLabel = 'Creando torneo…';
    this.errorMessage = null;
    this.host.onRender();

    try {
      const client = this.ensureCompetitionClient();
      await client.ensureUserId();
      const res = await client.createCompetition({
        kind: 'tournament',
        name: this.tournamentDraft.name.trim() || 'Copa de Amigos',
        displayName: this.host.getPlayerName(),
        config: {
          size: this.tournamentDraft.size,
          targetScore: this.tournamentDraft.targetScore,
          withFlor: this.tournamentDraft.withFlor,
        },
      });
      if (this.host.isDisposed()) return;
      if (!res.ok) {
        this.errorMessage = res.error.message;
        return;
      }
      this.applyCompetitionSnapshot(res.data.competition);
      stripOnlineQueryParamsFromUrl();
    } catch {
      if (!this.host.isDisposed()) {
        this.errorMessage = 'No se pudo crear el torneo.';
      }
    } finally {
      if (!this.host.isDisposed()) {
        this.busy = false;
        this.busyLabel = null;
        this.host.onRender();
      }
    }
  }

  private async handleCreateLeague(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.busyLabel = 'Creando liga…';
    this.errorMessage = null;
    this.host.onRender();

    const bots =
      this.leagueDraft.botsMode === 'none'
        ? []
        : this.leagueDraft.botsMode === 'suggested'
          ? pickDefaultLeaguePresetBots()
          : this.leagueDraft.selectedBots;

    try {
      const client = this.ensureCompetitionClient();
      await client.ensureUserId();
      const res = await client.createCompetition({
        kind: 'league',
        name: this.leagueDraft.name.trim() || 'Liga de Amigos',
        displayName: this.host.getPlayerName(),
        config: {
          leagueFormat: this.leagueDraft.format,
          targetScore: this.leagueDraft.targetScore,
          withFlor: this.leagueDraft.withFlor,
        },
        bots,
      });
      if (this.host.isDisposed()) return;
      if (!res.ok) {
        this.errorMessage = res.error.message;
        return;
      }
      this.applyCompetitionSnapshot(res.data.competition);
      stripOnlineQueryParamsFromUrl();
    } catch {
      if (!this.host.isDisposed()) {
        this.errorMessage = 'No se pudo crear la liga.';
      }
    } finally {
      if (!this.host.isDisposed()) {
        this.busy = false;
        this.busyLabel = null;
        this.host.onRender();
      }
    }
  }

  private async handleJoinCompetition(overrideCode?: string): Promise<void> {
    const code = sanitizeRoomCodeDraft(overrideCode ?? this.compJoinCode);
    if (code.length !== 4) {
      this.errorMessage = 'Ingresá un código válido de 4 letras.';
      this.host.onRender();
      return;
    }
    if (this.busy) return;
    this.busy = true;
    this.busyLabel = 'Uniéndose…';
    this.errorMessage = null;
    this.host.onRender();

    try {
      const client = this.ensureCompetitionClient();
      await client.ensureUserId();
      const res = await client.joinCompetition(code, this.host.getPlayerName());
      if (this.host.isDisposed()) return;
      if (!res.ok) {
        this.errorMessage = res.error.message;
        return;
      }
      this.applyCompetitionSnapshot(res.data.competition);
      stripOnlineQueryParamsFromUrl();
    } catch {
      if (!this.host.isDisposed()) {
        this.errorMessage = 'No se pudo unir con ese código.';
      }
    } finally {
      if (!this.host.isDisposed()) {
        this.busy = false;
        this.busyLabel = null;
        this.host.onRender();
      }
    }
  }

  private async handleStartCompetition(compId: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.busyLabel = 'Armando cruces…';
    this.errorMessage = null;
    this.host.onRender();

    try {
      const client = this.ensureCompetitionClient();
      const res = await client.startCompetition(compId);
      if (this.host.isDisposed()) return;
      if (!res.ok) {
        this.errorMessage = res.error.message;
        return;
      }
      this.editingLeagueBots = false;
      this.applyCompetitionSnapshot(res.data.competition);
    } catch {
      if (!this.host.isDisposed()) {
        this.errorMessage = 'No se pudo iniciar la competencia.';
      }
    } finally {
      if (!this.host.isDisposed()) {
        this.busy = false;
        this.busyLabel = null;
        this.host.onRender();
      }
    }
  }

  private async handleSaveLeagueBots(compId: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.busyLabel = 'Guardando bots…';
    this.errorMessage = null;
    this.host.onRender();

    try {
      const client = this.ensureCompetitionClient();
      const res = await client.updateLeagueBots(compId, this.editBotsSelection);
      if (this.host.isDisposed()) return;
      if (!res.ok) {
        this.errorMessage = res.error.message;
        return;
      }
      this.editingLeagueBots = false;
      this.applyCompetitionSnapshot(res.data.competition);
      this.setCopyFeedback('Lista de bots actualizada.');
    } catch {
      if (!this.host.isDisposed()) {
        this.errorMessage = 'No se pudo actualizar los bots.';
      }
    } finally {
      if (!this.host.isDisposed()) {
        this.busy = false;
        this.busyLabel = null;
        this.host.onRender();
      }
    }
  }

  private async handleLeaveCompetition(compId: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.busyLabel = 'Saliendo…';
    this.errorMessage = null;
    this.host.onRender();

    try {
      const client = this.ensureCompetitionClient();
      const res = await client.leaveCompetition(compId);
      if (this.host.isDisposed()) return;
      if (!res.ok) {
        this.errorMessage = res.error.message;
        return;
      }
      this.closeActiveCompetition();
    } catch {
      if (!this.host.isDisposed()) {
        this.errorMessage = 'No se pudo salir de la competencia.';
      }
    } finally {
      if (!this.host.isDisposed()) {
        this.busy = false;
        this.busyLabel = null;
        this.host.onRender();
      }
    }
  }

  private async handleOpenCompetitionRoom(compId: string, matchId: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.busyLabel = 'Abriendo mesa…';
    this.errorMessage = null;
    this.host.onRender();

    try {
      const client = this.ensureCompetitionClient();
      const res = await client.openMatchRoom(compId, matchId);
      if (this.host.isDisposed()) return;
      if (!res.ok) {
        this.errorMessage = res.error.message;
        return;
      }
      this.applyCompetitionSnapshot(res.data.competition);
      this.activeRoomCompetition = {
        kind: res.data.competition.kind,
        id: res.data.competition.id,
        name: res.data.competition.name,
        matchId: res.data.match.id,
      };
      this.busy = false;
      this.busyLabel = null;
      await this.handleJoinRoom(res.data.roomCode, false);
    } catch {
      if (!this.host.isDisposed()) {
        this.errorMessage = 'No se pudo abrir la mesa del cruce.';
        this.busy = false;
        this.busyLabel = null;
        this.host.onRender();
      }
    }
  }

  private async handleCreateLeagueChallenge(compId: string, opponentParticipantId: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.busyLabel = 'Creando desafío…';
    this.errorMessage = null;
    this.host.onRender();

    try {
      const client = this.ensureCompetitionClient();
      const res = await client.createChallenge(compId, opponentParticipantId);
      if (this.host.isDisposed()) return;
      if (!res.ok) {
        this.errorMessage = res.error.message;
        return;
      }
      this.applyCompetitionSnapshot(res.data.competition);
      this.activeRoomCompetition = {
        kind: res.data.competition.kind,
        id: res.data.competition.id,
        name: res.data.competition.name,
        matchId: res.data.match.id,
      };
      this.busy = false;
      this.busyLabel = null;
      await this.handleJoinRoom(res.data.roomCode, false);
    } catch {
      if (!this.host.isDisposed()) {
        this.errorMessage = 'No se pudo crear el desafío.';
        this.busy = false;
        this.busyLabel = null;
        this.host.onRender();
      }
    }
  }

  private async handleCancelChallenge(compId: string, matchId: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.busyLabel = 'Cancelando…';
    this.errorMessage = null;
    this.host.onRender();

    try {
      const client = this.ensureCompetitionClient();
      const res = await client.cancelChallenge(compId, matchId);
      if (this.host.isDisposed()) return;
      if (!res.ok) {
        this.errorMessage = res.error.message;
        return;
      }
      this.applyCompetitionSnapshot(res.data.competition);
    } catch {
      if (!this.host.isDisposed()) {
        this.errorMessage = 'No se pudo cancelar el desafío.';
      }
    } finally {
      if (!this.host.isDisposed()) {
        this.busy = false;
        this.busyLabel = null;
        this.host.onRender();
      }
    }
  }

  private async handleStartCompetitionBotMatch(
    compId: string,
    target: { readonly matchId?: string; readonly botParticipantId?: string },
  ): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.busyLabel = 'Preparando partida…';
    this.errorMessage = null;
    this.host.onRender();

    try {
      const client = this.ensureCompetitionClient();
      const res = await client.startBotMatch(compId, target);
      if (this.host.isDisposed()) return;
      if (!res.ok) {
        this.errorMessage = res.error.message;
        return;
      }
      this.applyCompetitionSnapshot(res.data.competition);
      this.activeBotLaunch = res.data.launch;
      this.pendingBotReport = null;
      this.botSyncStatus = 'idle';
      this.botSyncError = null;
      this.competitionClient?.unwatch();
      this.host.onStartCompetitionBotMatch?.(res.data.launch);
    } catch {
      if (!this.host.isDisposed()) {
        this.errorMessage = 'No se pudo iniciar el duelo contra el bot.';
      }
    } finally {
      if (!this.host.isDisposed()) {
        this.busy = false;
        this.busyLabel = null;
        if (this.host.getScreen() === 'online') {
          this.host.onRender();
        }
      }
    }
  }

  private async handleSimulateBotRound(compId: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.busyLabel = 'Simulando bots…';
    this.errorMessage = null;
    this.host.onRender();

    try {
      const client = this.ensureCompetitionClient();
      const res = await client.simulateBotRound(compId);
      if (this.host.isDisposed()) return;
      if (!res.ok) {
        this.errorMessage = res.error.message;
        return;
      }
      this.applyCompetitionSnapshot(res.data.competition);
      this.setCopyFeedback(`Se simularon ${res.data.simulatedCount} cruces entre bots.`);
    } catch {
      if (!this.host.isDisposed()) {
        this.errorMessage = 'No se pudo simular la fecha de bots.';
      }
    } finally {
      if (!this.host.isDisposed()) {
        this.busy = false;
        this.busyLabel = null;
        this.host.onRender();
      }
    }
  }

  private async handleCopyCompetitionLink(snapshot: OnlineCompetitionSnapshot): Promise<void> {
    const shareUrl = buildCompetitionShareUrl(snapshot.kind, snapshot.code);
    const ok = await copyTextWithFallback(shareUrl);
    this.setCopyFeedback(
      ok ? `¡Enlace copiado! (${snapshot.code})` : `Compartí este código: ${snapshot.code}`,
    );
  }

  private async handleShareCompetitionNative(snapshot: OnlineCompetitionSnapshot): Promise<void> {
    const shareUrl = buildCompetitionShareUrl(snapshot.kind, snapshot.code);
    const msg = await shareInviteWithFallback(
      `Truco Argentino — ${snapshot.name}`,
      buildInviteMessage(`"${snapshot.name}"`, snapshot.code, shareUrl),
      snapshot.code,
    );
    if (msg) this.setCopyFeedback(msg);
  }

  // -------------------------------------------------------------------------
  // Classic Room Methods (Mesa)
  // -------------------------------------------------------------------------

  private handleSetInitialBotSeat(
    seatId: SeatId,
    selection: { readonly difficulty: RoomBotDifficulty; readonly botId?: string } | null,
  ): void {
    if (this.createConfig.playerCount <= 2 || seatId < 1 || seatId >= this.createConfig.playerCount) {
      return;
    }
    const filtered = this.createInitialBots.filter((b) => b.seatId !== seatId);
    if (!selection) {
      this.createInitialBots = filtered;
    } else {
      const sanitizedFiltered = selection.botId
        ? filtered.filter((b) => b.botId !== selection.botId)
        : filtered;
      this.createInitialBots = [
        ...sanitizedFiltered,
        {
          seatId,
          difficulty: selection.difficulty,
          ...(selection.botId ? { botId: selection.botId } : {}),
        },
      ].sort((a, b) => a.seatId - b.seatId);
    }
    this.errorMessage = null;
    this.host.onRender();
  }

  private handleFillInitialBots(scope: 'rivals' | 'all', difficulty: RoomBotDifficulty): void {
    const count = this.createConfig.playerCount;
    if (count <= 2) {
      return;
    }
    const next = this.createInitialBots.filter((b) => b.seatId >= 1 && b.seatId < count);
    const bySeat = new Map<number, RoomInitialBotSeat>(next.map((b) => [b.seatId, b]));
    const usedIds = new Set<string>(next.map((b) => b.botId).filter((id): id is string => Boolean(id)));

    for (let seatId = 1; seatId < count; seatId += 1) {
      if (scope === 'rivals' && seatId % 2 === 0) {
        continue;
      }
      if (bySeat.has(seatId)) {
        continue;
      }
      const pick =
        ONLINE_BOT_CATALOG.find((b) => b.difficulty === difficulty && !usedIds.has(b.id)) ??
        ONLINE_BOT_CATALOG.find((b) => !usedIds.has(b.id)) ??
        ONLINE_BOT_CATALOG[0];
      if (pick) {
        usedIds.add(pick.id);
      }
      bySeat.set(seatId, {
        seatId: seatId as SeatId,
        difficulty,
        ...(pick ? { botId: pick.id } : {}),
      });
    }
    this.createInitialBots = Array.from(bySeat.values()).sort((a, b) => a.seatId - b.seatId);
    this.errorMessage = null;
    this.host.onRender();
  }

  private async handleManageRoomBots(
    req: RoomBotsRequest,
    busyLabel: string,
  ): Promise<void> {
    if (this.busy || !this.transport) {
      return;
    }
    this.busy = true;
    this.busyLabel = busyLabel;
    this.errorMessage = null;
    this.host.onRender();

    try {
      const res = await this.transport.manageBots(req);
      if (this.host.isDisposed()) {
        return;
      }
      if (!res.ok) {
        this.errorMessage = res.error.message;
        return;
      }
      this.lobbySnapshot = res.data.room;
      this.roomCode = res.data.room.code;
      this.errorMessage = null;
    } catch {
      if (!this.host.isDisposed()) {
        this.errorMessage = 'No se pudo actualizar los bots de la mesa.';
      }
    } finally {
      if (!this.host.isDisposed()) {
        this.busy = false;
        this.busyLabel = null;
        if (this.host.getScreen() === 'online') {
          this.host.onRender();
        }
      }
    }
  }

  private async handleCreateRoom(): Promise<void> {
    if (this.busy) {
      return;
    }
    this.activeRoomCompetition = null;
    this.pickerSeatId = null;
    this.busy = true;
    this.busyLabel = 'Creando sala…';
    this.errorMessage = null;
    this.host.onRender();

    try {
      const transport = this.ensureTransport();
      const initialBots =
        this.createConfig.playerCount > 2 && this.createInitialBots.length > 0
          ? this.createInitialBots
          : undefined;
      const res = await transport.createRoom({
        config: this.createConfig,
        displayName: this.host.getPlayerName(),
        ...(initialBots ? { initialBots } : {}),
      });
      if (this.host.isDisposed()) {
        return;
      }
      if (!res.ok) {
        const msg = res.error.message;
        if (!transport.getRoomId()) {
          this.detachTransportOnly(false);
        }
        this.errorMessage = msg;
        return;
      }
      this.lobbySnapshot = res.data.room;
      this.roomCode = res.data.room.code;
      this.errorMessage = null;
      stripOnlineQueryParamsFromUrl();
      this.syncCommsAttachment();
    } catch {
      if (!this.host.isDisposed()) {
        if (!this.transport?.getRoomId()) {
          this.detachTransportOnly(false);
        }
        this.errorMessage = 'No se pudo crear la sala. Intentá nuevamente.';
      }
    } finally {
      if (!this.host.isDisposed()) {
        this.busy = false;
        this.busyLabel = null;
        if (this.host.getScreen() === 'online') {
          this.host.onRender();
        }
      }
    }
  }

  private async handleJoinRoom(
    overrideCode?: string,
    isAutoReconnect = false,
  ): Promise<void> {
    const rawTarget = isAutoReconnect
      ? this.autoJoinPendingCode ?? overrideCode ?? this.joinCode
      : overrideCode ?? this.joinCode;
    const code = sanitizeRoomCodeDraft(rawTarget);
    if (code.length !== 4) {
      this.errorMessage = 'Ingresá un código válido de 4 letras.';
      this.host.onRender();
      return;
    }
    if (this.busy && !isAutoReconnect) {
      return;
    }
    if (!overrideCode) {
      this.activeRoomCompetition = null;
    }
    this.busy = true;
    this.busyLabel = isAutoReconnect ? 'Reconectando a tu mesa…' : 'Uniéndose a la mesa…';
    this.errorMessage = null;
    this.host.onRender();

    try {
      const transport = this.ensureTransport();
      const res = await transport.joinRoom({
        code,
        displayName: this.host.getPlayerName(),
        ...(this.preferredTeam !== null && !isAutoReconnect
          ? { preferredTeam: this.preferredTeam }
          : {}),
      });
      if (this.host.isDisposed()) {
        return;
      }
      if (!res.ok) {
        const errMsg = res.error.message;
        this.detachTransportOnly(false);
        this.errorMessage = isAutoReconnect
          ? 'La sala anterior ya no está activa.'
          : errMsg;
        if (!overrideCode) {
          this.section = 'room';
          this.tab = 'join';
          this.joinCode = isAutoReconnect ? '' : code;
        }
        return;
      }
      stripOnlineQueryParamsFromUrl();
      this.section = 'room';
      this.lobbySnapshot = res.data.room;
      this.roomCode = res.data.room.code;
      this.errorMessage = null;
      this.syncCommsAttachment();
    } catch {
      if (!this.host.isDisposed()) {
        this.detachTransportOnly(false);
        this.errorMessage = isAutoReconnect
          ? 'No se pudo reconectar a la mesa anterior.'
          : 'No se pudo unir a la sala. Revisá tu conexión.';
        if (!overrideCode) {
          this.section = 'room';
          this.tab = 'join';
          this.joinCode = isAutoReconnect ? '' : code;
        }
      }
    } finally {
      if (!this.host.isDisposed()) {
        this.autoJoinPendingCode = null;
        this.busy = false;
        this.busyLabel = null;
        if (this.host.getScreen() === 'online') {
          this.host.onRender();
        }
      }
    }
  }

  private handleLeaveLobby(): void {
    if (this.busy) {
      return;
    }
    const returnComp = this.activeRoomCompetition;
    this.activeRoomCompetition = null;
    this.leaveAndDetach(true);
    if (returnComp) {
      this.section = returnComp.kind;
      void this.openCompetitionById(returnComp.id);
      return;
    }
    this.host.onRender();
  }

  private setCopyFeedback(message: string): void {
    if (this.copyTimerId !== null) {
      window.clearTimeout(this.copyTimerId);
      this.copyTimerId = null;
    }
    this.copyFeedback = message;
    this.copyTimerId = window.setTimeout(() => {
      this.copyTimerId = null;
      this.copyFeedback = null;
      if (!this.host.isDisposed() && this.host.getScreen() === 'online') {
        this.host.onRender();
      }
    }, 2800);
    if (this.host.getScreen() === 'online') {
      this.host.onRender();
    }
  }
}
