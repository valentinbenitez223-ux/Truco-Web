import type { SeatId, TeamId } from '../engine/index.js';
import type { RoomConfig, RoomLobbySnapshot } from '../transport/protocol.js';
import {
  type RoomAbandonedInfo,
  SupabaseMatchTransport,
} from '../transport/supabase-transport.js';
import type { TransportUpdate } from '../transport/types.js';
import { escapeHtml } from './html-escape.js';
import {
  type OnlineLobbyTab,
  type OnlineLobbyUiState,
  renderOnlineLobbyView,
} from './online-lobby-view.js';
import {
  hasSupabaseEnvConfigured,
  sanitizeRoomCodeDraft,
  stripSalaQueryParamFromUrl,
} from './online-url.js';
import type { OnlineTableUiState } from './table-view.js';

export interface OnlineSessionHost {
  getScreenRoot(): HTMLElement;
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

  private tab: OnlineLobbyTab = 'create';
  private createConfig: RoomConfig = {
    playerCount: 2,
    targetScore: 30,
    withFlor: false,
  };
  private joinCode = '';
  private preferredTeam: TeamId | null = null;
  private lobbySnapshot: RoomLobbySnapshot | null = null;
  private roomCode: string | null = null;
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

  public openLobby(initialTab: OnlineLobbyTab = 'create', prefillCode?: string): void {
    this.errorMessage = null;
    this.copyFeedback = null;
    this.abandoned = null;
    if (!this.lobbySnapshot && !this.autoJoinPendingCode) {
      this.tab = initialTab;
      if (prefillCode !== undefined) {
        this.joinCode = sanitizeRoomCodeDraft(prefillCode);
      }
    }
  }

  public startAutoReconnect(roomCode: string): void {
    const cleaned = sanitizeRoomCodeDraft(roomCode);
    this.tab = 'join';
    this.joinCode = cleaned;
    this.autoJoinPendingCode = cleaned;
    this.busy = true;
    this.busyLabel = 'Reconectando a tu mesa…';
    this.errorMessage = null;
    this.host.onRender();
    void this.handleJoinRoom(cleaned, true);
  }

  public renderLobby(container: HTMLElement): void {
    const state: OnlineLobbyUiState = {
      tab: this.tab,
      playerName: this.host.getPlayerName(),
      createConfig: this.createConfig,
      joinCode: this.joinCode,
      preferredTeam: this.preferredTeam,
      lobbySnapshot: this.lobbySnapshot,
      viewerSeatId: this.host.getViewerSeatId(),
      isBusy: this.busy,
      busyLabel: this.busyLabel,
      errorMessage: this.errorMessage,
      copyFeedback: this.copyFeedback,
      isOffline: this.host.isOffline(),
      isConfigured: hasSupabaseEnvConfigured(),
      connectionStatus: this.connectionStatus,
    };

    renderOnlineLobbyView(container, state, {
      onBack: () => {
        if (this.lobbySnapshot && this.lobbySnapshot.status === 'WAITING') {
          this.handleLeaveLobby();
          return;
        }
        this.leaveAndDetach(false);
        this.host.onCloseToMenu();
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
        this.createConfig = { ...this.createConfig, ...patch };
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
      onCopyFeedback: (message) => {
        this.setCopyFeedback(message);
      },
    });
  }

  public handleEscapeKey(): boolean {
    if (this.busy || this.lobbySnapshot) {
      return false;
    }
    this.leaveAndDetach(false);
    this.host.onCloseToMenu();
    return true;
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
    stripSalaQueryParamFromUrl();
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
    return {
      roomCode: this.getRoomCode(),
      connectionStatus: this.connectionStatus === 'reconnecting' ? 'reconnecting' : 'connected',
      isSubmittingAction: this.submittingAction,
      actionError: this.actionError,
      abandoned: this.abandoned,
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
    stripSalaQueryParamFromUrl();
  }

  public dispose(): void {
    if (this.copyTimerId !== null) {
      window.clearTimeout(this.copyTimerId);
      this.copyTimerId = null;
    }
    this.clearActionError();
    this.lobbyUnsubscribe?.();
    this.lobbyUnsubscribe = null;
    if (this.transport) {
      this.transport.dispose();
      this.transport = null;
    }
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

  private detachTransportOnly(leaveRemote: boolean): void {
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
    this.connectionStatus = 'idle';
    this.abandoned = null;
    this.submittingAction = false;
    this.clearActionError();
    this.autoJoinPendingCode = null;
  }

  private async handleCreateRoom(): Promise<void> {
    if (this.busy) {
      return;
    }
    this.busy = true;
    this.busyLabel = 'Creando sala…';
    this.errorMessage = null;
    this.host.onRender();

    try {
      const transport = this.ensureTransport();
      const res = await transport.createRoom({
        config: this.createConfig,
        displayName: this.host.getPlayerName(),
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
      stripSalaQueryParamFromUrl();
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
        this.tab = 'join';
        this.joinCode = isAutoReconnect ? '' : code;
        return;
      }
      stripSalaQueryParamFromUrl();
      this.lobbySnapshot = res.data.room;
      this.roomCode = res.data.room.code;
      this.errorMessage = null;
    } catch {
      if (!this.host.isDisposed()) {
        this.detachTransportOnly(false);
        this.errorMessage = isAutoReconnect
          ? 'No se pudo reconectar a la mesa anterior.'
          : 'No se pudo unir a la sala. Revisá tu conexión.';
        this.tab = 'join';
        this.joinCode = isAutoReconnect ? '' : code;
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
    this.leaveAndDetach(true);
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
