import type { SeatId, TeamId } from '../engine/index.js';
import type { RoomConfig, RoomLobbySnapshot, RoomPlayerCount } from '../transport/protocol.js';
import { escapeHtml } from './html-escape.js';
import {
  bindOnlineCompetitionListeners,
  type OnlineCompetitionCallbacks,
  type OnlineCompetitionUiState,
  type OnlineScreenSection,
  renderOnlineCompetitionHtml,
} from './online-competition-view.js';
import {
  buildRoomShareUrl,
  sanitizeRoomCodeDraft,
} from './online-url.js';
import {
  renderFormatSelectors,
  renderSubscreenHeader,
  bindFormatSelectorListeners,
} from './setup-components.js';

export type OnlineLobbyTab = 'create' | 'join';
export type OnlineConnectionBadgeState = 'idle' | 'connected' | 'reconnecting';

export interface OnlineLobbyUiState {
  readonly section?: OnlineScreenSection;
  readonly tab: OnlineLobbyTab;
  readonly playerName: string;
  readonly createConfig: RoomConfig;
  readonly joinCode: string;
  readonly preferredTeam: TeamId | null;
  readonly lobbySnapshot: RoomLobbySnapshot | null;
  readonly viewerSeatId: SeatId;
  readonly isBusy: boolean;
  readonly busyLabel: string | null;
  readonly errorMessage: string | null;
  readonly copyFeedback: string | null;
  readonly isOffline: boolean;
  readonly isConfigured: boolean;
  readonly connectionStatus: OnlineConnectionBadgeState;
  readonly competitionState?: OnlineCompetitionUiState;
  readonly roomCompetitionContext?: {
    readonly kind: 'tournament' | 'league';
    readonly name: string;
  } | null;
}

export interface OnlineLobbyCallbacks {
  readonly onBack: () => void;
  readonly onSelectSection?: (section: OnlineScreenSection) => void;
  readonly onSelectTab: (tab: OnlineLobbyTab) => void;
  readonly onChangePlayerName: (name: string) => void;
  readonly onChangeCreateConfig: (patch: Partial<RoomConfig>) => void;
  readonly onCreateRoom: () => void;
  readonly onChangeJoinCode: (code: string) => void;
  readonly onSelectPreferredTeam: (team: TeamId | null) => void;
  readonly onJoinRoom: () => void;
  readonly onLeaveRoom: () => void;
  readonly onCopyFeedback: (message: string) => void;
  readonly competitionCallbacks?: OnlineCompetitionCallbacks;
}

function formatRoomModeLabel(playerCount: RoomPlayerCount): string {
  return playerCount === 6 ? '3 vs 3' : playerCount === 4 ? '2 vs 2' : '1 vs 1';
}

export function buildInviteMessage(label: string, code: string, url: string): string {
  return `¡Sumate a ${label} de Truco Argentino!\nCódigo: ${code}\nEntrá acá: ${url}`;
}

/**
 * Comparte la invitación (código + enlace en el mismo texto). Si el share nativo
 * no existe o falla (no por cancelación), copia el mensaje completo al portapapeles.
 * Devuelve el texto de feedback a mostrar ('' si el usuario canceló).
 */
export async function shareInviteWithFallback(
  title: string,
  message: string,
  code: string,
): Promise<string> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text: message });
      return '¡Invitación compartida!';
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        return '';
      }
    }
  }
  const ok = await copyTextWithFallback(message);
  return ok
    ? '¡Invitación copiada con código y enlace! Pegala en WhatsApp o donde quieras.'
    : `Compartí este código: ${code}`;
}

export async function copyTextWithFallback(text: string): Promise<boolean> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback to legacy execCommand below
    }
  }

  if (typeof document === 'undefined' || !document.body || typeof document.execCommand !== 'function') {
    return false;
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '0';
  textarea.style.left = '0';
  textarea.style.width = '1px';
  textarea.style.height = '1px';
  textarea.style.fontSize = '16px';
  textarea.style.opacity = '0';
  textarea.style.pointerEvents = 'none';
  document.body.appendChild(textarea);

  let ok = false;
  try {
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  } finally {
    textarea.remove();
  }
  return ok;
}

function renderConnectionHeaderBadge(status: OnlineConnectionBadgeState, isOffline: boolean): string {
  if (isOffline) {
    return '<span class="online-conn-pill is-reconnecting" data-testid="online-lobby-conn-pill">Sin red</span>';
  }
  if (status === 'connected') {
    return '<span class="online-conn-pill is-connected" data-testid="online-lobby-conn-pill">Conectado</span>';
  }
  if (status === 'reconnecting') {
    return '<span class="online-conn-pill is-reconnecting" data-testid="online-lobby-conn-pill">Reconectando…</span>';
  }
  return '';
}

function renderUnavailableBody(state: OnlineLobbyUiState): string {
  const title = !state.isConfigured
    ? 'Servidor online no configurado'
    : 'Sin conexión a internet';
  const copy = !state.isConfigured
    ? 'Definí VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY para habilitar salas multijugador con amigos.'
    : 'Necesitás conexión a internet para crear o unirte a una mesa online. El modo offline contra la IA sigue disponible al 100%.';

  return `
    <section class="online-panel-card art-deco-double" data-testid="online-unavailable-card">
      <h2 class="online-section-title">${title}</h2>
      <p class="online-empty-copy">${copy}</p>
      <button type="button" class="btn btn-cta" data-testid="online-unavailable-back-btn">
        Volver al menú
      </button>
    </section>
  `;
}

function renderWaitingRoomBody(state: OnlineLobbyUiState, snapshot: RoomLobbySnapshot): string {
  const totalSeats = snapshot.config.playerCount;
  const occupiedCount = snapshot.seats.length;
  const remaining = Math.max(0, totalSeats - occupiedCount);
  const viewerTeam = (((state.viewerSeatId % 2) + 2) % 2) as TeamId;
  const canNativeShare = true;

  const counterText =
    remaining === 0
      ? '¡Mesa completa! Repartiendo cartas…'
      : remaining === 1
        ? `${occupiedCount} de ${totalSeats} en la mesa · Falta 1 jugador`
        : `${occupiedCount} de ${totalSeats} en la mesa · Faltan ${remaining} jugadores`;

  const chairsHtml = Array.from({ length: totalSeats }, (_, seatId) => {
    const seat = snapshot.seats.find((s) => s.seatId === seatId);
    const isSelf = seatId === state.viewerSeatId;
    const isTeamMode = totalSeats > 2;
    const seatTeam = (seatId % 2) as TeamId;
    const teamTag = isTeamMode
      ? seatTeam === viewerTeam
        ? 'Nosotros'
        : 'Ellos'
      : `Asiento ${seatId + 1}`;
    const teamClass = isTeamMode
      ? seatTeam === viewerTeam
        ? 'is-team-us'
        : 'is-team-them'
      : '';

    if (!seat) {
      return `
        <div class="online-chair-card is-empty ${teamClass}" data-testid="online-seat-${seatId}">
          <div class="online-chair-top">
            <span class="online-chair-team">${teamTag}</span>
            <span class="online-chair-num">#${seatId + 1}</span>
          </div>
          <span class="online-chair-name is-waiting">Esperando jugador…</span>
        </div>
      `;
    }

    const badges = [
      isSelf ? '<span class="online-chair-badge is-self">Vos</span>' : '',
      seat.isHost ? '<span class="online-chair-badge is-host">Anfitrión</span>' : '',
    ]
      .filter(Boolean)
      .join('');

    return `
      <div class="online-chair-card is-occupied ${isSelf ? 'is-self' : ''} ${teamClass}" data-testid="online-seat-${seatId}">
        <div class="online-chair-top">
          <span class="online-chair-team">${teamTag}</span>
          <span class="online-chair-presence ${seat.connected ? 'is-online' : 'is-offline'}" title="${seat.connected ? 'En línea' : 'Desconectado'}"></span>
        </div>
        <strong class="online-chair-name">${escapeHtml(seat.displayName)}</strong>
        ${badges ? `<div class="online-chair-badges">${badges}</div>` : ''}
      </div>
    `;
  }).join('');

  const compBadgeHtml = state.roomCompetitionContext
    ? `<div class="comp-room-context-badge" data-testid="online-room-competition-badge">${state.roomCompetitionContext.kind === 'tournament' ? 'Torneo' : 'Liga'} · ${escapeHtml(state.roomCompetitionContext.name)}</div>`
    : '';

  return `
    <section class="online-panel-card online-waiting-card art-deco-double" data-testid="online-waiting-room">
      ${compBadgeHtml}
      <div class="online-code-plaque">
        <span class="online-code-kicker">Código de sala</span>
        <strong class="online-room-code" data-testid="online-room-code">${escapeHtml(snapshot.code)}</strong>
        <span class="online-room-rules" data-testid="online-room-rules">
          ${formatRoomModeLabel(snapshot.config.playerCount)} · ${snapshot.config.targetScore} pts · ${snapshot.config.withFlor ? 'Con Flor' : 'Sin Flor'}
        </span>
      </div>

      <div class="online-share-actions">
        <button
          type="button"
          class="btn btn-cta online-copy-btn"
          data-testid="online-copy-link-btn"
          ${state.isBusy ? 'disabled' : ''}
        >
          Copiar enlace
        </button>
        ${
          canNativeShare
            ? `<button type="button" class="btn btn-secondary online-share-btn" data-testid="online-share-btn" ${state.isBusy ? 'disabled' : ''}>Compartir</button>`
            : ''
        }
      </div>

      ${
        state.copyFeedback
          ? `<div class="online-copy-feedback" data-testid="online-copy-feedback" role="status">${escapeHtml(state.copyFeedback)}</div>`
          : ''
      }

      <div class="online-waiting-counter" data-testid="online-waiting-counter" role="status">
        ${escapeHtml(counterText)}
      </div>

      <div class="online-seats-grid is-count-${totalSeats}" data-testid="online-seats-grid">
        ${chairsHtml}
      </div>

      ${
        state.errorMessage
          ? `<p class="online-error-banner" data-testid="online-error-banner" role="alert">${escapeHtml(state.errorMessage)}</p>`
          : ''
      }

      <button
        type="button"
        class="btn btn-danger online-leave-btn"
        data-testid="online-leave-lobby-btn"
        ${state.isBusy ? 'disabled' : ''}
      >
        ${state.isBusy ? escapeHtml(state.busyLabel ?? 'Saliendo…') : 'Salir de la sala'}
      </button>
    </section>
  `;
}

function renderCreateTabBody(state: OnlineLobbyUiState): string {
  const { playerCount, targetScore, withFlor } = state.createConfig;

  return `
    <div class="online-tab-body" data-testid="online-create-panel">
      <fieldset class="setup-field quick-section">
        <legend>Modo de mesa</legend>
        <div class="segmented quick-mode-row" role="group" aria-label="Cantidad de jugadores">
          <button
            type="button"
            class="seg-btn ${playerCount === 2 ? 'is-selected' : ''}"
            data-testid="online-mode-2"
            aria-pressed="${playerCount === 2 ? 'true' : 'false'}"
            ${state.isBusy ? 'disabled' : ''}
          >1 vs 1</button>
          <button
            type="button"
            class="seg-btn ${playerCount === 4 ? 'is-selected' : ''}"
            data-testid="online-mode-4"
            aria-pressed="${playerCount === 4 ? 'true' : 'false'}"
            ${state.isBusy ? 'disabled' : ''}
          >2 vs 2</button>
          <button
            type="button"
            class="seg-btn ${playerCount === 6 ? 'is-selected' : ''}"
            data-testid="online-mode-6"
            aria-pressed="${playerCount === 6 ? 'true' : 'false'}"
            ${state.isBusy ? 'disabled' : ''}
          >3 vs 3</button>
        </div>
      </fieldset>

      ${renderFormatSelectors(targetScore, withFlor, {
        target15: 'online-target-15',
        target30: 'online-target-30',
        florOff: 'online-flor-off',
        florOn: 'online-flor-on',
      })}

      <p class="online-rules-note">
        En salas online de equipos, responde siempre el Pie activo de cada mano.
      </p>

      ${
        state.errorMessage
          ? `<p class="online-error-banner" data-testid="online-error-banner" role="alert">${escapeHtml(state.errorMessage)}</p>`
          : ''
      }

      <button
        type="button"
        class="btn btn-cta online-submit-cta"
        data-testid="online-create-submit-btn"
        ${state.isBusy ? 'disabled' : ''}
      >
        ${state.isBusy ? escapeHtml(state.busyLabel ?? 'Creando sala…') : 'Crear sala'}
      </button>
    </div>
  `;
}

function renderJoinTabBody(state: OnlineLobbyUiState): string {
  const sanitized = sanitizeRoomCodeDraft(state.joinCode);
  const canSubmit = sanitized.length === 4 && !state.isBusy;

  return `
    <div class="online-tab-body" data-testid="online-join-panel">
      <div class="setup-field">
        <label for="online-code-input">Código de sala (4 letras)</label>
        <input
          id="online-code-input"
          type="text"
          inputmode="text"
          autocapitalize="characters"
          autocomplete="off"
          spellcheck="false"
          maxlength="4"
          class="online-code-input"
          data-testid="online-code-input"
          placeholder="TRK4"
          value="${escapeHtml(sanitized)}"
          ${state.isBusy ? 'disabled' : ''}
        />
        <span class="field-hint">Sin O, I, 0 ni 1. También podés abrir un enlace con ?sala=XXXX.</span>
      </div>

      <fieldset class="setup-field quick-section">
        <legend>Equipo preferido (opcional)</legend>
        <div class="segmented online-team-row" role="group" aria-label="Equipo preferido en 2v2 o 3v3">
          <button
            type="button"
            class="seg-btn ${state.preferredTeam === null ? 'is-selected' : ''}"
            data-testid="online-team-auto"
            aria-pressed="${state.preferredTeam === null ? 'true' : 'false'}"
            ${state.isBusy ? 'disabled' : ''}
          >Automático</button>
          <button
            type="button"
            class="seg-btn ${state.preferredTeam === 0 ? 'is-selected' : ''}"
            data-testid="online-team-0"
            aria-pressed="${state.preferredTeam === 0 ? 'true' : 'false'}"
            ${state.isBusy ? 'disabled' : ''}
          >Nosotros</button>
          <button
            type="button"
            class="seg-btn ${state.preferredTeam === 1 ? 'is-selected' : ''}"
            data-testid="online-team-1"
            aria-pressed="${state.preferredTeam === 1 ? 'true' : 'false'}"
            ${state.isBusy ? 'disabled' : ''}
          >Ellos</button>
        </div>
        <span class="field-hint">Aplica en mesas 2 vs 2 y 3 vs 3 si hay silla libre en ese bando.</span>
      </fieldset>

      ${
        state.errorMessage
          ? `<p class="online-error-banner" data-testid="online-error-banner" role="alert">${escapeHtml(state.errorMessage)}</p>`
          : ''
      }

      <button
        type="button"
        class="btn btn-cta online-submit-cta"
        data-testid="online-join-submit-btn"
        ${canSubmit ? '' : 'disabled'}
      >
        ${state.isBusy ? escapeHtml(state.busyLabel ?? 'Uniéndose…') : 'Unirse a la mesa'}
      </button>
    </div>
  `;
}

function renderModeSwitcher(section: OnlineScreenSection, isBusy: boolean): string {
  return `
    <div class="online-tabs online-mode-switcher" role="tablist" aria-label="Tipo de partida online">
      <button
        type="button"
        role="tab"
        class="online-tab-btn ${section === 'room' ? 'is-selected' : ''}"
        data-testid="online-section-room"
        data-online-section="room"
        aria-selected="${section === 'room' ? 'true' : 'false'}"
        ${isBusy ? 'disabled' : ''}
      >Mesa</button>
      <button
        type="button"
        role="tab"
        class="online-tab-btn ${section === 'tournament' ? 'is-selected' : ''}"
        data-testid="online-section-tournament"
        data-online-section="tournament"
        aria-selected="${section === 'tournament' ? 'true' : 'false'}"
        ${isBusy ? 'disabled' : ''}
      >Torneo</button>
      <button
        type="button"
        role="tab"
        class="online-tab-btn ${section === 'league' ? 'is-selected' : ''}"
        data-testid="online-section-league"
        data-online-section="league"
        aria-selected="${section === 'league' ? 'true' : 'false'}"
        ${isBusy ? 'disabled' : ''}
      >Liga</button>
    </div>
  `;
}

export function renderOnlineLobbyView(
  container: HTMLElement,
  state: OnlineLobbyUiState,
  callbacks: OnlineLobbyCallbacks,
): void {
  const activeSection: OnlineScreenSection = state.section ?? 'room';
  const headerBadge = renderConnectionHeaderBadge(state.connectionStatus, state.isOffline);
  const waitingSnapshot =
    state.lobbySnapshot && state.lobbySnapshot.status === 'WAITING'
      ? state.lobbySnapshot
      : null;

  const isUnavailable = !state.isConfigured || (state.isOffline && !waitingSnapshot);
  const showSectionSwitcher =
    !isUnavailable &&
    !waitingSnapshot &&
    !(activeSection !== 'room' && state.competitionState?.activeSnapshot);

  const switcherHtml = showSectionSwitcher
    ? renderModeSwitcher(activeSection, state.isBusy)
    : '';

  let mainContentHtml: string;
  if (isUnavailable) {
    mainContentHtml = renderUnavailableBody(state);
  } else if (waitingSnapshot) {
    mainContentHtml = renderWaitingRoomBody(state, waitingSnapshot);
  } else if (activeSection !== 'room' && state.competitionState) {
    mainContentHtml = renderOnlineCompetitionHtml(state.competitionState);
  } else {
    mainContentHtml = `
      <section class="online-panel-card art-deco-double" data-testid="online-lobby-card">
        <div class="setup-field">
          <label for="online-name-input">Tu apodo en la mesa</label>
          <input
            id="online-name-input"
            type="text"
            maxlength="24"
            class="online-text-input"
            data-testid="online-name-input"
            value="${escapeHtml(state.playerName)}"
            placeholder="Tu apodo"
            ${state.isBusy ? 'disabled' : ''}
          />
        </div>

        <div class="online-tabs" role="tablist" aria-label="Modo de sala online">
          <button
            type="button"
            role="tab"
            class="online-tab-btn ${state.tab === 'create' ? 'is-selected' : ''}"
            data-testid="online-tab-create"
            aria-selected="${state.tab === 'create' ? 'true' : 'false'}"
            ${state.isBusy ? 'disabled' : ''}
          >Crear sala</button>
          <button
            type="button"
            role="tab"
            class="online-tab-btn ${state.tab === 'join' ? 'is-selected' : ''}"
            data-testid="online-tab-join"
            aria-selected="${state.tab === 'join' ? 'true' : 'false'}"
            ${state.isBusy ? 'disabled' : ''}
          >Unirse</button>
        </div>

        ${state.tab === 'create' ? renderCreateTabBody(state) : renderJoinTabBody(state)}
      </section>
    `;
  }

  container.innerHTML = `
    <main class="subscreen-page" data-testid="online-screen">
      ${renderSubscreenHeader('Jugar con amigos', 'online-back-btn', headerBadge)}
      <div class="subscreen-body">
        ${switcherHtml}
        ${mainContentHtml}
      </div>
    </main>
  `;

  container.querySelector('[data-testid="online-back-btn"]')?.addEventListener('click', () => {
    callbacks.onBack();
  });
  container
    .querySelector('[data-testid="online-unavailable-back-btn"]')
    ?.addEventListener('click', () => {
      callbacks.onBack();
    });

  if (showSectionSwitcher) {
    container.querySelectorAll<HTMLButtonElement>('[data-online-section]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.onlineSection as OnlineScreenSection | undefined;
        if (next) {
          callbacks.onSelectSection?.(next);
        }
      });
    });
  }

  if (isUnavailable) {
    return;
  }

  if (waitingSnapshot) {
    const shareUrl = buildRoomShareUrl(waitingSnapshot.code);
    container
      .querySelector('[data-testid="online-copy-link-btn"]')
      ?.addEventListener('click', () => {
        void copyTextWithFallback(shareUrl).then((ok) => {
          callbacks.onCopyFeedback(
            ok
              ? `¡Enlace copiado! (${waitingSnapshot.code})`
              : `Compartí este código: ${waitingSnapshot.code}`,
          );
        });
      });

    container.querySelector('[data-testid="online-share-btn"]')?.addEventListener('click', () => {
      void shareInviteWithFallback(
        `Truco Argentino — Sala ${waitingSnapshot.code}`,
        buildInviteMessage('mi mesa', waitingSnapshot.code, shareUrl),
        waitingSnapshot.code,
      ).then((msg) => {
        if (msg) callbacks.onCopyFeedback(msg);
      });
    });

    container
      .querySelector('[data-testid="online-leave-lobby-btn"]')
      ?.addEventListener('click', () => {
        callbacks.onLeaveRoom();
      });
    return;
  }

  if (activeSection !== 'room' && state.competitionState && callbacks.competitionCallbacks) {
    bindOnlineCompetitionListeners(
      container,
      state.competitionState,
      callbacks.competitionCallbacks,
    );
    return;
  }

  const nameInput = container.querySelector<HTMLInputElement>('[data-testid="online-name-input"]');
  nameInput?.addEventListener('input', () => {
    callbacks.onChangePlayerName(nameInput.value);
  });

  container.querySelector('[data-testid="online-tab-create"]')?.addEventListener('click', () => {
    callbacks.onSelectTab('create');
  });
  container.querySelector('[data-testid="online-tab-join"]')?.addEventListener('click', () => {
    callbacks.onSelectTab('join');
  });

  if (state.tab === 'create') {
    container.querySelector('[data-testid="online-mode-2"]')?.addEventListener('click', () => {
      callbacks.onChangeCreateConfig({ playerCount: 2 });
    });
    container.querySelector('[data-testid="online-mode-4"]')?.addEventListener('click', () => {
      callbacks.onChangeCreateConfig({ playerCount: 4 });
    });
    container.querySelector('[data-testid="online-mode-6"]')?.addEventListener('click', () => {
      callbacks.onChangeCreateConfig({ playerCount: 6 });
    });

    bindFormatSelectorListeners(
      container,
      (patch) => callbacks.onChangeCreateConfig(patch),
      {
        target15: 'online-target-15',
        target30: 'online-target-30',
        florOff: 'online-flor-off',
        florOn: 'online-flor-on',
      },
    );

    container
      .querySelector('[data-testid="online-create-submit-btn"]')
      ?.addEventListener('click', () => {
        callbacks.onCreateRoom();
      });
  } else {
    const codeInput = container.querySelector<HTMLInputElement>('[data-testid="online-code-input"]');
    const joinBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="online-join-submit-btn"]',
    );

    codeInput?.addEventListener('input', () => {
      const cleaned = sanitizeRoomCodeDraft(codeInput.value);
      if (codeInput.value !== cleaned) {
        codeInput.value = cleaned;
      }
      if (joinBtn) {
        joinBtn.disabled = cleaned.length !== 4 || state.isBusy;
      }
      callbacks.onChangeJoinCode(cleaned);
    });

    codeInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const cleaned = sanitizeRoomCodeDraft(codeInput.value);
        if (cleaned.length === 4 && !state.isBusy) {
          callbacks.onJoinRoom();
        }
      }
    });

    container.querySelector('[data-testid="online-team-auto"]')?.addEventListener('click', () => {
      callbacks.onSelectPreferredTeam(null);
    });
    container.querySelector('[data-testid="online-team-0"]')?.addEventListener('click', () => {
      callbacks.onSelectPreferredTeam(0);
    });
    container.querySelector('[data-testid="online-team-1"]')?.addEventListener('click', () => {
      callbacks.onSelectPreferredTeam(1);
    });

    joinBtn?.addEventListener('click', () => {
      callbacks.onJoinRoom();
    });
  }
}
