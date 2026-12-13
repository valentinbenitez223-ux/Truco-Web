import type { SeatId, TeamId } from '../engine/index.js';
import {
  getOnlineBotById,
  ONLINE_BOT_CATALOG,
} from '../transport/competition-protocol.js';
import {
  ROOM_BOT_DIFFICULTIES,
  type RoomBotDifficulty,
  type RoomBotPersonality,
  type RoomConfig,
  type RoomInitialBotSeat,
  type RoomLobbySnapshot,
  type RoomPlayerCount,
} from '../transport/protocol.js';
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

export const ROOM_BOT_DIFFICULTY_LABELS: Readonly<Record<RoomBotDifficulty, string>> = {
  muy_facil: 'Muy fácil',
  facil: 'Fácil',
  normal: 'Normal',
  dificil: 'Difícil',
  experto: 'Experto',
  gran_maestro: 'Gran Maestro',
  leyenda: 'Leyenda',
};

const ROOM_BOT_PERSONALITY_LABELS: Readonly<Record<RoomBotPersonality, string>> = {
  equilibrado: 'Equilibrado',
  conservador: 'Conservador',
  agresivo: 'Agresivo',
  estratega: 'Estratega',
  bluffer: 'Farolero',
  impredecible: 'Impredecible',
};

export interface OnlineRoomBotPickerUiState {
  readonly quickDifficulty: RoomBotDifficulty;
  readonly pickerSeatId: SeatId | null;
  readonly pickerDifficulty: RoomBotDifficulty | 'bot_default';
  readonly searchQuery: string;
  readonly filterDifficulty: 'all' | RoomBotDifficulty;
}

export interface OnlineLobbyUiState {
  readonly section?: OnlineScreenSection;
  readonly tab: OnlineLobbyTab;
  readonly playerName: string;
  readonly createConfig: RoomConfig;
  readonly createInitialBots?: readonly RoomInitialBotSeat[];
  readonly createQuickBotDifficulty?: RoomBotDifficulty;
  readonly joinCode: string;
  readonly preferredTeam: TeamId | null;
  readonly lobbySnapshot: RoomLobbySnapshot | null;
  readonly viewerSeatId: SeatId;
  readonly roomBotPicker?: OnlineRoomBotPickerUiState;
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
  readonly onChangeCreateQuickBotDifficulty?: (difficulty: RoomBotDifficulty) => void;
  readonly onSetInitialBotSeat?: (
    seatId: SeatId,
    selection: { readonly difficulty: RoomBotDifficulty; readonly botId?: string } | null,
  ) => void;
  readonly onFillInitialBots?: (scope: 'rivals' | 'all', difficulty: RoomBotDifficulty) => void;
  readonly onClearInitialBots?: () => void;
  readonly onCreateRoom: () => void;
  readonly onChangeJoinCode: (code: string) => void;
  readonly onSelectPreferredTeam: (team: TeamId | null) => void;
  readonly onJoinRoom: () => void;
  readonly onLeaveRoom: () => void;
  readonly onChangeWaitingQuickBotDifficulty?: (difficulty: RoomBotDifficulty) => void;
  readonly onFillWaitingBots?: (difficulty: RoomBotDifficulty) => void;
  readonly onClearWaitingBots?: () => void;
  readonly onOpenSeatBotPicker?: (seatId: SeatId | null) => void;
  readonly onChangeSeatPickerFilter?: (patch: {
    readonly pickerDifficulty?: RoomBotDifficulty | 'bot_default';
    readonly searchQuery?: string;
    readonly filterDifficulty?: 'all' | RoomBotDifficulty;
  }) => void;
  readonly onAssignSeatBot?: (
    seatId: SeatId,
    difficulty: RoomBotDifficulty,
    botId?: string,
  ) => void;
  readonly onRemoveSeatBot?: (seatId: SeatId) => void;
  readonly onStartRoomMatch?: () => void;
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

function renderRoomDifficultyBadge(diff: RoomBotDifficulty | null | undefined): string {
  if (!diff) {
    return '<span class="comp-diff-badge">BOT</span>';
  }
  const cls = diff === 'leyenda' ? 'is-leyenda' : diff === 'gran_maestro' ? 'is-gm' : '';
  return `<span class="comp-diff-badge ${cls}">BOT · ${escapeHtml(ROOM_BOT_DIFFICULTY_LABELS[diff])}</span>`;
}

function renderDifficultySelectOptions(selected: RoomBotDifficulty): string {
  return ROOM_BOT_DIFFICULTIES.map(
    (d) =>
      `<option value="${d}" ${d === selected ? 'selected' : ''}>${escapeHtml(ROOM_BOT_DIFFICULTY_LABELS[d])}</option>`,
  ).join('');
}

function renderPickerCatalogRows(opts: {
  readonly snapshot: RoomLobbySnapshot;
  readonly targetSeatId: SeatId;
  readonly pickerDifficulty: RoomBotDifficulty | 'bot_default';
  readonly filterDifficulty: 'all' | RoomBotDifficulty;
  readonly searchQuery: string;
  readonly isBusy: boolean;
}): string {
  const { snapshot, targetSeatId, pickerDifficulty, filterDifficulty, searchQuery, isBusy } = opts;
  const usedInOtherSeats = new Set<string>();
  let currentSeatBotId: string | null = null;
  for (const s of snapshot.seats) {
    if (s.seatId === targetSeatId) {
      currentSeatBotId = s.botId ?? null;
    } else if (s.isBot && s.botId) {
      usedInOtherSeats.add(s.botId);
    }
  }

  const q = searchQuery.trim().toLowerCase();
  const list = ONLINE_BOT_CATALOG.filter((bot) => {
    if (filterDifficulty !== 'all' && bot.difficulty !== filterDifficulty) {
      return false;
    }
    if (q && !bot.name.toLowerCase().includes(q)) {
      return false;
    }
    return true;
  });

  if (list.length === 0) {
    return '<p class="comp-empty-note">No hay bots que coincidan con tu búsqueda.</p>';
  }

  return list
    .map((bot) => {
      const isCurrent = currentSeatBotId === bot.id;
      const usedElsewhere = usedInOtherSeats.has(bot.id);
      const effectiveDiff: RoomBotDifficulty =
        pickerDifficulty === 'bot_default' ? bot.difficulty : pickerDifficulty;
      const diffLabel = ROOM_BOT_DIFFICULTY_LABELS[bot.difficulty];
      const persLabel = ROOM_BOT_PERSONALITY_LABELS[bot.personality];
      const overrideNote =
        pickerDifficulty !== 'bot_default' && pickerDifficulty !== bot.difficulty
          ? ` → jugará en ${ROOM_BOT_DIFFICULTY_LABELS[pickerDifficulty]}`
          : '';
      return `
        <div class="comp-bot-catalog-row ${isCurrent ? 'is-selected' : ''}" data-testid="online-picker-bot-row-${bot.id}">
          <div class="comp-bot-catalog-info">
            <strong class="comp-bot-catalog-name">${escapeHtml(bot.name)}</strong>
            <span class="comp-bot-catalog-meta">${escapeHtml(diffLabel)} · ${escapeHtml(persLabel)} · ${bot.baseElo} ELO${escapeHtml(overrideNote)}</span>
          </div>
          <button
            type="button"
            class="btn ${isCurrent ? 'btn-cta' : 'btn-secondary'} comp-bot-toggle-btn"
            data-pick-seat-bot="${bot.id}"
            data-pick-seat-id="${targetSeatId}"
            data-pick-bot-diff="${effectiveDiff}"
            ${isBusy || usedElsewhere ? 'disabled' : ''}
          >
            ${usedElsewhere ? 'En mesa' : isCurrent ? 'Aplicar' : 'Elegir'}
          </button>
        </div>
      `;
    })
    .join('');
}

function renderWaitingRoomBody(state: OnlineLobbyUiState, snapshot: RoomLobbySnapshot): string {
  const totalSeats = snapshot.config.playerCount;
  const occupiedCount = snapshot.seats.length;
  const remaining = Math.max(0, totalSeats - occupiedCount);
  const viewerTeam = (((state.viewerSeatId % 2) + 2) % 2) as TeamId;
  const isTeamMode = totalSeats > 2;
  const canManageBots = isTeamMode && !state.roomCompetitionContext;
  const hostSeat = snapshot.seats.find((s) => s.isHost && !s.isBot);
  const isViewerHost = hostSeat ? hostSeat.seatId === state.viewerSeatId : false;
  const botCount = snapshot.seats.filter((s) => Boolean(s.isBot)).length;
  const humanCount = occupiedCount - botCount;
  const canNativeShare = true;

  const pickerState: OnlineRoomBotPickerUiState = state.roomBotPicker ?? {
    quickDifficulty: 'dificil',
    pickerSeatId: null,
    pickerDifficulty: 'bot_default',
    searchQuery: '',
    filterDifficulty: 'all',
  };

  let counterText: string;
  if (remaining === 0) {
    if (botCount > 0) {
      const playersLabel = humanCount === 1 ? '1 jugador' : `${humanCount} jugadores`;
      const botsLabel = botCount === 1 ? '1 bot' : `${botCount} bots`;
      counterText = `¡Mesa lista! · ${playersLabel} y ${botsLabel}`;
    } else {
      counterText = '¡Mesa completa! Repartiendo cartas…';
    }
  } else if (remaining === 1) {
    counterText = `${occupiedCount} de ${totalSeats} en la mesa · Falta 1 jugador`;
  } else {
    counterText = `${occupiedCount} de ${totalSeats} en la mesa · Faltan ${remaining} jugadores`;
  }

  const chairsHtml = Array.from({ length: totalSeats }, (_, seatId) => {
    const seat = snapshot.seats.find((s) => s.seatId === seatId);
    const isSelf = seatId === state.viewerSeatId;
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
      const addBotBtnHtml =
        canManageBots && isViewerHost
          ? `
            <button
              type="button"
              class="btn btn-secondary online-chair-mini-btn"
              data-testid="online-seat-add-bot-${seatId}"
              data-open-bot-picker="${seatId}"
              ${state.isBusy ? 'disabled' : ''}
            >+ Elegir bot</button>
          `
          : '';
      return `
        <div class="online-chair-card is-empty ${teamClass}" data-testid="online-seat-${seatId}">
          <div class="online-chair-top">
            <span class="online-chair-team">${teamTag}</span>
            <span class="online-chair-num">#${seatId + 1}</span>
          </div>
          <span class="online-chair-name is-waiting">Esperando jugador…</span>
          ${addBotBtnHtml}
        </div>
      `;
    }

    if (seat.isBot) {
      const seatDiff: RoomBotDifficulty = seat.botDifficulty ?? 'normal';
      const hostBotControlsHtml =
        canManageBots && isViewerHost
          ? `
            <div class="online-chair-bot-controls">
              <select
                class="comp-select-input online-chair-select"
                data-testid="online-seat-bot-diff-${seatId}"
                data-seat-bot-diff="${seatId}"
                data-seat-bot-id="${escapeHtml(seat.botId ?? '')}"
                aria-label="Dificultad de ${escapeHtml(seat.displayName)}"
                ${state.isBusy ? 'disabled' : ''}
              >
                ${renderDifficultySelectOptions(seatDiff)}
              </select>
              <div class="online-chair-bot-actions">
                <button
                  type="button"
                  class="btn btn-secondary online-chair-mini-btn"
                  data-testid="online-seat-change-bot-${seatId}"
                  data-open-bot-picker="${seatId}"
                  ${state.isBusy ? 'disabled' : ''}
                >Cambiar bot</button>
                <button
                  type="button"
                  class="btn btn-danger online-chair-remove-btn"
                  data-testid="online-seat-remove-bot-${seatId}"
                  data-remove-seat-bot="${seatId}"
                  aria-label="Quitar bot de silla ${seatId + 1}"
                  ${state.isBusy ? 'disabled' : ''}
                >✕</button>
              </div>
            </div>
          `
          : '';
      return `
        <div class="online-chair-card is-occupied is-bot ${teamClass}" data-testid="online-seat-${seatId}">
          <div class="online-chair-top">
            <span class="online-chair-team">${teamTag}</span>
            <span class="online-chair-num">#${seatId + 1}</span>
          </div>
          <strong class="online-chair-name">${escapeHtml(seat.displayName)}</strong>
          <div class="online-chair-badges">${renderRoomDifficultyBadge(seatDiff)}</div>
          ${hostBotControlsHtml}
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

  const waitingBotsToolbarHtml =
    canManageBots && isViewerHost
      ? `
        <div class="online-bots-toolbar" data-testid="online-waiting-bots-toolbar">
          <label class="sr-only" for="online-waiting-quick-diff">Dificultad para bots</label>
          <select
            id="online-waiting-quick-diff"
            class="comp-select-input online-bots-quick-diff"
            data-testid="online-waiting-quick-diff"
            aria-label="Dificultad para completar con bots"
            ${state.isBusy ? 'disabled' : ''}
          >
            ${renderDifficultySelectOptions(pickerState.quickDifficulty)}
          </select>
          <button
            type="button"
            class="btn btn-secondary comp-quick-btn"
            data-testid="online-fill-bots-btn"
            ${state.isBusy || remaining === 0 ? 'disabled' : ''}
          >
            Completar libres (${remaining})
          </button>
          ${
            botCount > 0
              ? `<button type="button" class="btn btn-secondary comp-quick-btn" data-testid="online-clear-bots-btn" ${state.isBusy ? 'disabled' : ''}>Quitar bots</button>`
              : ''
          }
        </div>
      `
      : '';

  const pickerTargetSeat =
    pickerState.pickerSeatId !== null
      ? snapshot.seats.find((s) => s.seatId === pickerState.pickerSeatId) ?? null
      : null;
  const canShowPicker =
    canManageBots &&
    isViewerHost &&
    pickerState.pickerSeatId !== null &&
    pickerState.pickerSeatId >= 0 &&
    pickerState.pickerSeatId < totalSeats &&
    (!pickerTargetSeat || Boolean(pickerTargetSeat.isBot));

  let seatPickerHtml = '';
  if (canShowPicker && pickerState.pickerSeatId !== null) {
    const targetSeatId = pickerState.pickerSeatId;
    const targetTeam = (((targetSeatId % 2) + 2) % 2) as TeamId;
    const targetTeamTag = targetTeam === viewerTeam ? 'Nosotros' : 'Ellos';
    const filterPills = [
      `<button type="button" class="seg-btn comp-filter-pill ${pickerState.filterDifficulty === 'all' ? 'is-selected' : ''}" data-picker-filter="all">Todos</button>`,
      ...ROOM_BOT_DIFFICULTIES.map(
        (d) =>
          `<button type="button" class="seg-btn comp-filter-pill ${pickerState.filterDifficulty === d ? 'is-selected' : ''}" data-picker-filter="${d}">${escapeHtml(ROOM_BOT_DIFFICULTY_LABELS[d])}</button>`,
      ),
    ].join('');

    const pickerDiffOptions = [
      `<option value="bot_default" ${pickerState.pickerDifficulty === 'bot_default' ? 'selected' : ''}>Nivel propio del bot</option>`,
      ...ROOM_BOT_DIFFICULTIES.map(
        (d) =>
          `<option value="${d}" ${pickerState.pickerDifficulty === d ? 'selected' : ''}>Forzar: ${escapeHtml(ROOM_BOT_DIFFICULTY_LABELS[d])}</option>`,
      ),
    ].join('');

    seatPickerHtml = `
      <section class="comp-bot-picker online-seat-bot-picker" data-testid="online-seat-bot-picker">
        <div class="comp-picker-head">
          <strong class="comp-picker-count">
            Bot para ${targetTeamTag} · Silla #${targetSeatId + 1}
          </strong>
          <button type="button" class="comp-link-btn" data-testid="online-close-bot-picker-btn" ${state.isBusy ? 'disabled' : ''}>
            Cerrar
          </button>
        </div>

        <div class="online-picker-controls">
          <select
            class="comp-select-input"
            data-testid="online-picker-diff"
            aria-label="Dificultad al elegir bot"
            ${state.isBusy ? 'disabled' : ''}
          >
            ${pickerDiffOptions}
          </select>
          <button
            type="button"
            class="btn btn-secondary comp-quick-btn"
            data-testid="online-picker-random-bot-btn"
            data-pick-random-seat="${targetSeatId}"
            ${state.isBusy ? 'disabled' : ''}
          >
            Bot aleatorio
          </button>
        </div>

        <div class="comp-search-wrap">
          <input
            type="search"
            class="online-text-input comp-bot-search-input"
            data-testid="online-picker-search"
            value="${escapeHtml(pickerState.searchQuery)}"
            placeholder="Buscar entre los 63 bots…"
            aria-label="Buscar bot por nombre"
            ${state.isBusy ? 'disabled' : ''}
          />
        </div>

        <div class="comp-filter-row" role="group" aria-label="Filtrar bots por dificultad">
          ${filterPills}
        </div>

        <div class="comp-bot-catalog-list" data-testid="online-picker-catalog-list">
          ${renderPickerCatalogRows({
            snapshot,
            targetSeatId,
            pickerDifficulty: pickerState.pickerDifficulty,
            filterDifficulty: pickerState.filterDifficulty,
            searchQuery: pickerState.searchQuery,
            isBusy: state.isBusy,
          })}
        </div>
      </section>
    `;
  }

  const guestReadyNoticeHtml =
    canManageBots && !isViewerHost && remaining === 0 && botCount > 0
      ? `<p class="online-rules-note" data-testid="online-guest-waiting-host-note" role="status">Mesa lista · Esperando que el anfitrión inicie la partida…</p>`
      : '';

  const startMatchBtnHtml =
    canManageBots && isViewerHost && remaining === 0 && botCount > 0
      ? `
        <button
          type="button"
          class="btn btn-cta online-start-match-btn"
          data-testid="online-start-match-btn"
          ${state.isBusy ? 'disabled' : ''}
        >
          ${state.isBusy ? escapeHtml(state.busyLabel ?? 'Iniciando partida…') : 'Iniciar partida'}
        </button>
      `
      : '';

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

      ${waitingBotsToolbarHtml}

      <div class="online-seats-grid is-count-${totalSeats}" data-testid="online-seats-grid">
        ${chairsHtml}
      </div>

      ${seatPickerHtml}
      ${guestReadyNoticeHtml}

      ${
        state.errorMessage
          ? `<p class="online-error-banner" data-testid="online-error-banner" role="alert">${escapeHtml(state.errorMessage)}</p>`
          : ''
      }

      ${startMatchBtnHtml}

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

function renderCreateInitialBotsSection(state: OnlineLobbyUiState): string {
  const { playerCount } = state.createConfig;
  if (playerCount <= 2) {
    return '';
  }

  const initialBots = state.createInitialBots ?? [];
  const quickDiff = state.createQuickBotDifficulty ?? 'dificil';
  const assignedBySeat = new Map<number, RoomInitialBotSeat>();
  const usedBotIdsBySeat = new Map<number, string>();
  for (const b of initialBots) {
    assignedBySeat.set(b.seatId, b);
    if (b.botId) {
      usedBotIdsBySeat.set(b.seatId, b.botId);
    }
  }

  const seatRowsHtml = Array.from({ length: playerCount - 1 }, (_, idx) => {
    const seatId = (idx + 1) as SeatId;
    const isNosotros = seatId % 2 === 0;
    const teamTag = isNosotros ? 'Nosotros' : 'Ellos';
    const assigned = assignedBySeat.get(seatId);

    if (!assigned) {
      return `
        <div class="online-draft-seat-row is-free" data-testid="online-draft-seat-${seatId}">
          <div class="online-draft-seat-meta">
            <span class="online-chair-team">#${seatId + 1} · ${teamTag}</span>
            <span class="online-draft-free-label">Libre (amigo o elegir en sala)</span>
          </div>
          <button
            type="button"
            class="btn btn-secondary online-chair-mini-btn"
            data-testid="online-draft-add-bot-${seatId}"
            data-draft-add-bot="${seatId}"
            ${state.isBusy ? 'disabled' : ''}
          >+ Bot</button>
        </div>
      `;
    }

    const groupedBotOptionsHtml = ROOM_BOT_DIFFICULTIES.map((diff) => {
      const botsInDiff = ONLINE_BOT_CATALOG.filter((bot) => bot.difficulty === diff);
      if (botsInDiff.length === 0) {
        return '';
      }
      const optionsHtml = botsInDiff
        .map((bot) => {
          const usedByOther = Array.from(usedBotIdsBySeat.entries()).some(
            ([otherSeat, otherBotId]) => otherSeat !== seatId && otherBotId === bot.id,
          );
          return `<option value="${bot.id}" ${assigned.botId === bot.id ? 'selected' : ''} ${usedByOther ? 'disabled' : ''}>${escapeHtml(bot.name)} (${bot.baseElo} Elo)</option>`;
        })
        .join('');
      return `<optgroup label="${escapeHtml(ROOM_BOT_DIFFICULTY_LABELS[diff])}">${optionsHtml}</optgroup>`;
    }).join('');

    const botOptionsHtml = [
      `<option value="__auto__" ${!assigned.botId ? 'selected' : ''}>Bot aleatorio (${escapeHtml(ROOM_BOT_DIFFICULTY_LABELS[assigned.difficulty])})</option>`,
      groupedBotOptionsHtml,
    ].join('');

    return `
      <div class="online-draft-seat-row is-bot" data-testid="online-draft-seat-${seatId}">
        <div class="online-draft-seat-meta">
          <span class="online-chair-team">#${seatId + 1} · ${teamTag}</span>
          <button
            type="button"
            class="btn btn-danger online-chair-remove-btn"
            data-testid="online-draft-remove-bot-${seatId}"
            data-draft-remove-bot="${seatId}"
            aria-label="Liberar silla ${seatId + 1}"
            ${state.isBusy ? 'disabled' : ''}
          >✕</button>
        </div>
        <div class="online-draft-seat-controls">
          <select
            class="comp-select-input"
            data-testid="online-draft-bot-id-${seatId}"
            data-draft-bot-id="${seatId}"
            aria-label="Bot para silla ${seatId + 1}"
            ${state.isBusy ? 'disabled' : ''}
          >
            ${botOptionsHtml}
          </select>
          <select
            class="comp-select-input"
            data-testid="online-draft-bot-diff-${seatId}"
            data-draft-bot-diff="${seatId}"
            aria-label="Dificultad del bot en silla ${seatId + 1}"
            ${state.isBusy ? 'disabled' : ''}
          >
            ${renderDifficultySelectOptions(assigned.difficulty)}
          </select>
        </div>
      </div>
    `;
  }).join('');

  return `
    <fieldset class="setup-field quick-section online-create-bots-section" data-testid="online-create-bots-section">
      <legend>Bots en la mesa (opcional)</legend>
      <span class="field-hint">Dejá sillas libres para amigos o preasigná bots y su dificultad (también podés editarlos en la sala de espera).</span>
      <div class="online-bots-toolbar">
        <select
          id="online-create-quick-diff"
          class="comp-select-input online-bots-quick-diff"
          data-testid="online-create-quick-diff"
          aria-label="Dificultad rápida para bots"
          ${state.isBusy ? 'disabled' : ''}
        >
          ${renderDifficultySelectOptions(quickDiff)}
        </select>
        <button
          type="button"
          class="btn btn-secondary comp-quick-btn"
          data-testid="online-create-fill-rivals-btn"
          ${state.isBusy ? 'disabled' : ''}
        >
          Rellenar rivales (Ellos)
        </button>
        <button
          type="button"
          class="btn btn-secondary comp-quick-btn"
          data-testid="online-create-fill-all-btn"
          ${state.isBusy ? 'disabled' : ''}
        >
          Rellenar todas
        </button>
        ${
          initialBots.length > 0
            ? `<button type="button" class="comp-link-btn" data-testid="online-create-clear-bots-btn" ${state.isBusy ? 'disabled' : ''}>Limpiar</button>`
            : ''
        }
      </div>
      <div class="online-draft-bots-list">${seatRowsHtml}</div>
    </fieldset>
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

      ${renderCreateInitialBotsSection(state)}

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

    container.querySelector('[data-testid="online-waiting-quick-diff"]')?.addEventListener('change', (e) => {
      const sel = e.currentTarget as HTMLSelectElement;
      callbacks.onChangeWaitingQuickBotDifficulty?.(sel.value as RoomBotDifficulty);
    });

    container.querySelector('[data-testid="online-fill-bots-btn"]')?.addEventListener('click', () => {
      const sel = container.querySelector<HTMLSelectElement>('[data-testid="online-waiting-quick-diff"]');
      const diff = (sel?.value as RoomBotDifficulty | undefined) ?? state.roomBotPicker?.quickDifficulty ?? 'dificil';
      callbacks.onFillWaitingBots?.(diff);
    });

    container.querySelector('[data-testid="online-clear-bots-btn"]')?.addEventListener('click', () => {
      callbacks.onClearWaitingBots?.();
    });

    container.querySelectorAll<HTMLButtonElement>('[data-open-bot-picker]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const seatId = Number(btn.dataset.openBotPicker);
        if (Number.isInteger(seatId)) {
          callbacks.onOpenSeatBotPicker?.(seatId as SeatId);
        }
      });
    });

    container.querySelectorAll<HTMLSelectElement>('[data-seat-bot-diff]').forEach((sel) => {
      sel.addEventListener('change', () => {
        const seatId = Number(sel.dataset.seatBotDiff);
        const botId = sel.dataset.seatBotId?.trim() || undefined;
        if (Number.isInteger(seatId)) {
          callbacks.onAssignSeatBot?.(seatId as SeatId, sel.value as RoomBotDifficulty, botId);
        }
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-remove-seat-bot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const seatId = Number(btn.dataset.removeSeatBot);
        if (Number.isInteger(seatId)) {
          callbacks.onRemoveSeatBot?.(seatId as SeatId);
        }
      });
    });

    container.querySelector('[data-testid="online-close-bot-picker-btn"]')?.addEventListener('click', () => {
      callbacks.onOpenSeatBotPicker?.(null);
    });

    container.querySelector('[data-testid="online-picker-diff"]')?.addEventListener('change', (e) => {
      const sel = e.currentTarget as HTMLSelectElement;
      callbacks.onChangeSeatPickerFilter?.({
        pickerDifficulty: sel.value as RoomBotDifficulty | 'bot_default',
      });
    });

    container.querySelector('[data-testid="online-picker-random-bot-btn"]')?.addEventListener('click', (e) => {
      const btn = e.currentTarget as HTMLButtonElement;
      const seatId = Number(btn.dataset.pickRandomSeat);
      const pickerDiff = state.roomBotPicker?.pickerDifficulty ?? 'bot_default';
      const resolvedDiff: RoomBotDifficulty =
        pickerDiff === 'bot_default'
          ? state.roomBotPicker?.quickDifficulty ?? 'dificil'
          : pickerDiff;
      if (Number.isInteger(seatId)) {
        callbacks.onAssignSeatBot?.(seatId as SeatId, resolvedDiff);
      }
    });

    container.querySelectorAll<HTMLButtonElement>('[data-picker-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const f = btn.dataset.pickerFilter as 'all' | RoomBotDifficulty | undefined;
        if (f) {
          callbacks.onChangeSeatPickerFilter?.({ filterDifficulty: f });
        }
      });
    });

    const wirePickerRows = (): void => {
      container.querySelectorAll<HTMLButtonElement>('[data-pick-seat-bot]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const botId = btn.dataset.pickSeatBot;
          const seatId = Number(btn.dataset.pickSeatId);
          const diff = btn.dataset.pickBotDiff as RoomBotDifficulty | undefined;
          if (botId && Number.isInteger(seatId) && diff) {
            callbacks.onAssignSeatBot?.(seatId as SeatId, diff, botId);
          }
        });
      });
    };
    wirePickerRows();

    const pickerSearchInput = container.querySelector<HTMLInputElement>('[data-testid="online-picker-search"]');
    pickerSearchInput?.addEventListener('input', () => {
      const q = pickerSearchInput.value;
      callbacks.onChangeSeatPickerFilter?.({ searchQuery: q });
      const targetSeatId = state.roomBotPicker?.pickerSeatId;
      const listEl = container.querySelector<HTMLElement>('[data-testid="online-picker-catalog-list"]');
      if (listEl && targetSeatId !== null && targetSeatId !== undefined) {
        listEl.innerHTML = renderPickerCatalogRows({
          snapshot: waitingSnapshot,
          targetSeatId,
          pickerDifficulty: state.roomBotPicker?.pickerDifficulty ?? 'bot_default',
          filterDifficulty: state.roomBotPicker?.filterDifficulty ?? 'all',
          searchQuery: q,
          isBusy: state.isBusy,
        });
        wirePickerRows();
      }
    });

    container.querySelector('[data-testid="online-start-match-btn"]')?.addEventListener('click', () => {
      callbacks.onStartRoomMatch?.();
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

    const createQuickDiff = state.createQuickBotDifficulty ?? 'dificil';
    const currentInitialBots = state.createInitialBots ?? [];

    container.querySelector('[data-testid="online-create-quick-diff"]')?.addEventListener('change', (e) => {
      const sel = e.currentTarget as HTMLSelectElement;
      callbacks.onChangeCreateQuickBotDifficulty?.(sel.value as RoomBotDifficulty);
    });

    container.querySelector('[data-testid="online-create-fill-rivals-btn"]')?.addEventListener('click', () => {
      const sel = container.querySelector<HTMLSelectElement>('[data-testid="online-create-quick-diff"]');
      const diff = (sel?.value as RoomBotDifficulty | undefined) ?? createQuickDiff;
      callbacks.onFillInitialBots?.('rivals', diff);
    });

    container.querySelector('[data-testid="online-create-fill-all-btn"]')?.addEventListener('click', () => {
      const sel = container.querySelector<HTMLSelectElement>('[data-testid="online-create-quick-diff"]');
      const diff = (sel?.value as RoomBotDifficulty | undefined) ?? createQuickDiff;
      callbacks.onFillInitialBots?.('all', diff);
    });

    container.querySelector('[data-testid="online-create-clear-bots-btn"]')?.addEventListener('click', () => {
      callbacks.onClearInitialBots?.();
    });

    container.querySelectorAll<HTMLButtonElement>('[data-draft-add-bot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const seatId = Number(btn.dataset.draftAddBot);
        if (!Number.isInteger(seatId)) return;
        const usedIds = new Set(currentInitialBots.map((b) => b.botId).filter(Boolean));
        const candidate =
          ONLINE_BOT_CATALOG.find((b) => b.difficulty === createQuickDiff && !usedIds.has(b.id)) ??
          ONLINE_BOT_CATALOG.find((b) => !usedIds.has(b.id)) ??
          ONLINE_BOT_CATALOG[0];
        callbacks.onSetInitialBotSeat?.(seatId as SeatId, {
          difficulty: createQuickDiff,
          ...(candidate ? { botId: candidate.id } : {}),
        });
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-draft-remove-bot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const seatId = Number(btn.dataset.draftRemoveBot);
        if (Number.isInteger(seatId)) {
          callbacks.onSetInitialBotSeat?.(seatId as SeatId, null);
        }
      });
    });

    container.querySelectorAll<HTMLSelectElement>('[data-draft-bot-id]').forEach((sel) => {
      sel.addEventListener('change', () => {
        const seatId = Number(sel.dataset.draftBotId);
        if (!Number.isInteger(seatId)) return;
        const val = sel.value;
        const existing = currentInitialBots.find((b) => b.seatId === seatId);
        if (val === '__auto__') {
          callbacks.onSetInitialBotSeat?.(seatId as SeatId, {
            difficulty: existing?.difficulty ?? createQuickDiff,
          });
          return;
        }
        const preset = getOnlineBotById(val);
        callbacks.onSetInitialBotSeat?.(seatId as SeatId, {
          difficulty: preset?.difficulty ?? existing?.difficulty ?? createQuickDiff,
          botId: val,
        });
      });
    });

    container.querySelectorAll<HTMLSelectElement>('[data-draft-bot-diff]').forEach((sel) => {
      sel.addEventListener('change', () => {
        const seatId = Number(sel.dataset.draftBotDiff);
        if (!Number.isInteger(seatId)) return;
        const existing = currentInitialBots.find((b) => b.seatId === seatId);
        callbacks.onSetInitialBotSeat?.(seatId as SeatId, {
          difficulty: sel.value as RoomBotDifficulty,
          ...(existing?.botId ? { botId: existing.botId } : {}),
        });
      });
    });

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
