import {
  getOnlineBotById,
  ONLINE_BOT_CATALOG,
  ONLINE_LEAGUE_MAX_PARTICIPANTS_ELO,
  ONLINE_LEAGUE_MAX_PARTICIPANTS_RR,
  type OnlineBotDifficulty,
  type OnlineBotPersonality,
  type OnlineCompetitionMatch,
  type OnlineCompetitionParticipant,
  type OnlineCompetitionSnapshot,
  type OnlineCompetitionSummary,
  type OnlineLeagueBotSelection,
  type OnlineLeagueFormat,
  type OnlineTournamentSize,
} from '../transport/competition-protocol.js';
import { escapeHtml } from './html-escape.js';
import { sanitizeRoomCodeDraft } from './online-url.js';
import { bindFormatSelectorListeners, renderFormatSelectors } from './setup-components.js';

export type OnlineScreenSection = 'room' | 'tournament' | 'league';
export type OnlineLeagueBotsMode = 'none' | 'suggested' | 'custom';
export type OnlineLeagueViewTab = 'standings' | 'matches' | 'bots';

export interface OnlineTournamentDraft {
  readonly name: string;
  readonly size: OnlineTournamentSize;
  readonly targetScore: 15 | 30;
  readonly withFlor: boolean;
}

export interface OnlineLeagueDraft {
  readonly name: string;
  readonly format: OnlineLeagueFormat;
  readonly targetScore: 15 | 30;
  readonly withFlor: boolean;
  readonly botsMode: OnlineLeagueBotsMode;
  readonly selectedBots: readonly OnlineLeagueBotSelection[];
  readonly quickDifficulty: OnlineBotDifficulty;
  readonly searchQuery: string;
  readonly filterDifficulty: 'all' | OnlineBotDifficulty;
}

export interface OnlineCompetitionUiState {
  readonly section: 'tournament' | 'league';
  readonly subTab: 'create' | 'join';
  readonly playerName: string;
  readonly userId: string | null;
  readonly myCompetitions: readonly OnlineCompetitionSummary[];
  readonly activeSnapshot: OnlineCompetitionSnapshot | null;
  readonly tournamentDraft: OnlineTournamentDraft;
  readonly leagueDraft: OnlineLeagueDraft;
  readonly editingLeagueBots: boolean;
  readonly editBotsSelection: readonly OnlineLeagueBotSelection[];
  readonly joinCode: string;
  readonly selectedTournamentRound: number;
  readonly selectedLeagueTab: OnlineLeagueViewTab;
  readonly selectedLeagueRound: number;
  readonly leagueMyMatchesOnly: boolean;
  readonly isBusy: boolean;
  readonly busyLabel: string | null;
  readonly errorMessage: string | null;
  readonly copyFeedback: string | null;
}

export interface OnlineCompetitionCallbacks {
  readonly onSelectSubTab: (tab: 'create' | 'join') => void;
  readonly onChangePlayerName: (name: string) => void;
  readonly onChangeJoinCode: (code: string) => void;
  readonly onChangeTournamentDraft: (patch: Partial<OnlineTournamentDraft>) => void;
  readonly onChangeLeagueDraft: (patch: Partial<OnlineLeagueDraft>) => void;
  readonly onQuickAddBots: (count: number, forEdit: boolean) => void;
  readonly onToggleBotSelection: (botId: string, forEdit: boolean) => void;
  readonly onClearBotsSelection: (forEdit: boolean) => void;
  readonly onCreateTournament: () => void;
  readonly onCreateLeague: () => void;
  readonly onJoinCompetition: (code?: string) => void;
  readonly onOpenCompetitionSummary: (summary: OnlineCompetitionSummary) => void;
  readonly onCloseActiveCompetition: () => void;
  readonly onCopyShareLink: (snapshot: OnlineCompetitionSnapshot) => void;
  readonly onShareNative: (snapshot: OnlineCompetitionSnapshot) => void;
  readonly onStartCompetition: (competitionId: string) => void;
  readonly onLeaveCompetition: (competitionId: string) => void;
  readonly onSelectTournamentRound: (roundIndex: number) => void;
  readonly onOpenMatchRoom: (competitionId: string, matchId: string) => void;
  readonly onJoinExistingMatchRoom: (
    roomCode: string,
    snapshot: OnlineCompetitionSnapshot,
    matchId: string,
  ) => void;
  readonly onStartBotMatch: (
    competitionId: string,
    target: { readonly matchId?: string; readonly botParticipantId?: string },
  ) => void;
  readonly onSelectLeagueTab: (tab: OnlineLeagueViewTab) => void;
  readonly onSelectLeagueRound: (roundIndex: number) => void;
  readonly onToggleLeagueMyMatchesOnly: () => void;
  readonly onToggleEditingLeagueBots: (open: boolean) => void;
  readonly onSaveLeagueBots: (competitionId: string) => void;
  readonly onCreateChallenge: (competitionId: string, opponentParticipantId: string) => void;
  readonly onCancelChallenge: (competitionId: string, matchId: string) => void;
  readonly onSimulateBotRound: (competitionId: string) => void;
}

const DIFFICULTY_SHORT: Readonly<Record<OnlineBotDifficulty, string>> = {
  muy_facil: 'Muy fácil',
  facil: 'Fácil',
  normal: 'Normal',
  dificil: 'Difícil',
  experto: 'Experto',
  gran_maestro: 'Gran Maestro',
  leyenda: 'Leyenda',
};

const PERSONALITY_SHORT: Readonly<Record<OnlineBotPersonality, string>> = {
  equilibrado: 'Equilibrado',
  conservador: 'Conservador',
  agresivo: 'Agresivo',
  estratega: 'Estratega',
  bluffer: 'Farolero',
  impredecible: 'Impredecible',
};

const DIFFICULTY_ORDER: readonly OnlineBotDifficulty[] = [
  'muy_facil',
  'facil',
  'normal',
  'dificil',
  'experto',
  'gran_maestro',
  'leyenda',
];

function myParticipantId(userId: string | null): string | null {
  return userId ? `u:${userId.toLowerCase()}` : null;
}

function findParticipantById(
  participants: readonly OnlineCompetitionParticipant[],
  id: string | null,
): OnlineCompetitionParticipant | undefined {
  return id ? participants.find((p) => p.id === id) : undefined;
}

function renderDifficultyBadge(diff: OnlineBotDifficulty | null): string {
  if (!diff) return '';
  const cls = diff === 'leyenda' ? 'is-leyenda' : diff === 'gran_maestro' ? 'is-gm' : '';
  return `<span class="comp-diff-badge ${cls}">BOT · ${DIFFICULTY_SHORT[diff]}</span>`;
}

function sortStandingsLocal(
  participants: readonly OnlineCompetitionParticipant[],
  format: OnlineLeagueFormat,
): OnlineCompetitionParticipant[] {
  return participants.slice().sort((a, b) => {
    if (format === 'round_robin') {
      const ptsDiff = b.wins * 3 - a.wins * 3;
      if (ptsDiff !== 0) return ptsDiff;
      const diffA = a.pointsFor - a.pointsAgainst;
      const diffB = b.pointsFor - b.pointsAgainst;
      if (diffB !== diffA) return diffB - diffA;
      if (b.pointsFor !== a.pointsFor) return b.pointsFor - a.pointsFor;
    }
    if (b.elo !== a.elo) return b.elo - a.elo;
    if (b.wins !== a.wins) return b.wins - a.wins;
    const diffA = a.pointsFor - a.pointsAgainst;
    const diffB = b.pointsFor - b.pointsAgainst;
    if (diffB !== diffA) return diffB - diffA;
    return a.id.localeCompare(b.id);
  });
}

function filterBotCatalog(
  filterDifficulty: 'all' | OnlineBotDifficulty,
  searchQuery: string,
) {
  const q = searchQuery.trim().toLowerCase();
  return ONLINE_BOT_CATALOG.filter((bot) => {
    if (filterDifficulty !== 'all' && bot.difficulty !== filterDifficulty) {
      return false;
    }
    if (q && !bot.name.toLowerCase().includes(q)) {
      return false;
    }
    return true;
  });
}

function renderBotCatalogItems(
  selectedBots: readonly OnlineLeagueBotSelection[],
  lockedBotIds: ReadonlySet<string>,
  filterDifficulty: 'all' | OnlineBotDifficulty,
  searchQuery: string,
  maxBots: number,
  isBusy: boolean,
): string {
  const selectedIds = new Set(selectedBots.map((s) => s.botId));
  const list = filterBotCatalog(filterDifficulty, searchQuery);
  if (list.length === 0) {
    return '<p class="comp-empty-note">No hay bots que coincidan con tu búsqueda.</p>';
  }
  const atCap = selectedBots.length >= maxBots;
  return list
    .map((bot) => {
      const isSelected = selectedIds.has(bot.id);
      const isLocked = lockedBotIds.has(bot.id);
      const disabled = isBusy || isLocked || (!isSelected && atCap);
      return `
        <div class="comp-bot-catalog-row ${isSelected ? 'is-selected' : ''}" data-testid="comp-bot-row-${bot.id}">
          <div class="comp-bot-catalog-info">
            <strong class="comp-bot-catalog-name">${escapeHtml(bot.name)}</strong>
            <span class="comp-bot-catalog-meta">${DIFFICULTY_SHORT[bot.difficulty]} · ${PERSONALITY_SHORT[bot.personality]} · ${bot.baseElo} ELO</span>
          </div>
          <button
            type="button"
            class="btn ${isSelected ? 'btn-danger' : 'btn-secondary'} comp-bot-toggle-btn"
            data-toggle-bot="${bot.id}"
            ${disabled ? 'disabled' : ''}
          >
            ${isLocked ? 'Jugó' : isSelected ? 'Quitar' : 'Agregar'}
          </button>
        </div>
      `;
    })
    .join('');
}

function renderBotPickerPanel(opts: {
  readonly selectedBots: readonly OnlineLeagueBotSelection[];
  readonly lockedBotIds: ReadonlySet<string>;
  readonly quickDifficulty: OnlineBotDifficulty;
  readonly filterDifficulty: 'all' | OnlineBotDifficulty;
  readonly searchQuery: string;
  readonly maxBots: number;
  readonly isBusy: boolean;
}): string {
  const {
    selectedBots,
    lockedBotIds,
    quickDifficulty,
    filterDifficulty,
    searchQuery,
    maxBots,
    isBusy,
  } = opts;

  const chipsHtml =
    selectedBots.length === 0
      ? '<span class="comp-empty-note">Sin bots agregados todavía (jugarán sólo amigos o los bots que elijas).</span>'
      : selectedBots
          .map((sel) => {
            const preset = getOnlineBotById(sel.botId);
            if (!preset) return '';
            const diff = sel.difficulty ?? preset.difficulty;
            const locked = lockedBotIds.has(sel.botId);
            return `
              <span class="comp-bot-chip" data-testid="comp-bot-chip-${preset.id}">
                <span>${escapeHtml(preset.name)} · ${DIFFICULTY_SHORT[diff]}</span>
                ${
                  locked
                    ? '<span class="comp-chip-lock" title="Ya jugó partidos en la liga">★</span>'
                    : `<button type="button" class="comp-chip-remove" data-remove-bot="${preset.id}" aria-label="Quitar a ${escapeHtml(preset.name)}" ${isBusy ? 'disabled' : ''}>✕</button>`
                }
              </span>
            `;
          })
          .join('');

  const diffOptions = DIFFICULTY_ORDER.map(
    (d) => `<option value="${d}" ${quickDifficulty === d ? 'selected' : ''}>${DIFFICULTY_SHORT[d]}</option>`,
  ).join('');

  const filterPills = [
    `<button type="button" class="seg-btn comp-filter-pill ${filterDifficulty === 'all' ? 'is-selected' : ''}" data-bot-filter="all">Todos</button>`,
    ...DIFFICULTY_ORDER.map(
      (d) =>
        `<button type="button" class="seg-btn comp-filter-pill ${filterDifficulty === d ? 'is-selected' : ''}" data-bot-filter="${d}">${DIFFICULTY_SHORT[d]}</button>`,
    ),
  ].join('');

  return `
    <div class="comp-bot-picker" data-testid="comp-bot-picker">
      <div class="comp-picker-head">
        <span class="comp-picker-count" data-testid="comp-bot-count">
          Bots elegidos: <strong>${selectedBots.length}</strong> / ${maxBots}
        </span>
        ${
          selectedBots.length > 0 && lockedBotIds.size === 0
            ? `<button type="button" class="comp-link-btn" data-testid="comp-clear-bots" ${isBusy ? 'disabled' : ''}>Vaciar bots</button>`
            : ''
        }
      </div>

      <div class="comp-bot-chips" data-testid="comp-bot-chips">${chipsHtml}</div>

      <div class="comp-quick-add-bar">
        <label class="sr-only" for="comp-quick-diff">Nivel para agregar rápido</label>
        <select id="comp-quick-diff" class="comp-select-input" data-testid="comp-quick-diff" ${isBusy ? 'disabled' : ''}>
          ${diffOptions}
        </select>
        <button type="button" class="btn btn-secondary comp-quick-btn" data-testid="comp-add-1-bot" ${isBusy || selectedBots.length >= maxBots ? 'disabled' : ''}>+1 Bot</button>
        <button type="button" class="btn btn-secondary comp-quick-btn" data-testid="comp-add-3-bots" ${isBusy || selectedBots.length >= maxBots ? 'disabled' : ''}>+3 Bots</button>
        <button type="button" class="btn btn-secondary comp-quick-btn" data-testid="comp-add-5-bots" ${isBusy || selectedBots.length >= maxBots ? 'disabled' : ''}>+5 Bots</button>
      </div>

      <div class="comp-search-wrap">
        <input
          type="search"
          class="online-text-input comp-bot-search-input"
          data-testid="comp-bot-search"
          value="${escapeHtml(searchQuery)}"
          placeholder="Buscar entre los 63 bots…"
          aria-label="Buscar bot por nombre"
          ${isBusy ? 'disabled' : ''}
        />
      </div>

      <div class="comp-filter-row" role="group" aria-label="Filtrar bots por dificultad">
        ${filterPills}
      </div>

      <div class="comp-bot-catalog-list" data-testid="comp-bot-catalog-list">
        ${renderBotCatalogItems(selectedBots, lockedBotIds, filterDifficulty, searchQuery, maxBots, isBusy)}
      </div>
    </div>
  `;
}

function renderMyCompetitionsList(
  state: OnlineCompetitionUiState,
  kind: 'tournament' | 'league',
): string {
  const filtered = state.myCompetitions.filter((c) => c.kind === kind);
  if (filtered.length === 0) {
    return '';
  }
  const heading = kind === 'tournament' ? 'Tus torneos recientes' : 'Tus ligas recientes';
  const rows = filtered
    .map((c) => {
      const statusLabel =
        c.status === 'WAITING' ? 'En espera' : c.status === 'ACTIVE' ? 'En curso' : 'Finalizado';
      const meta =
        c.kind === 'tournament'
          ? `${c.humanCount}/${c.config.size ?? 8} amigos · ${c.config.targetScore} pts`
          : `${c.config.leagueFormat === 'round_robin' ? 'Fixture' : 'ELO abierta'} · ${c.participantCount} jug. (${c.botCount} bots)`;
      return `
        <button
          type="button"
          class="comp-saved-item"
          data-testid="comp-saved-${c.code}"
          data-comp-id="${c.id}"
          ${state.isBusy ? 'disabled' : ''}
        >
          <div class="comp-saved-main">
            <strong>${escapeHtml(c.name)}</strong>
            <span class="comp-saved-meta">${escapeHtml(meta)}</span>
          </div>
          <div class="comp-saved-right">
            <span class="comp-code-mini">${escapeHtml(c.code)}</span>
            <span class="comp-status-tag is-${c.status.toLowerCase()}">${statusLabel}</span>
          </div>
        </button>
      `;
    })
    .join('');

  return `
    <section class="online-panel-card art-deco-double comp-recent-card" data-testid="comp-recent-list">
      <h3 class="comp-card-subtitle">${heading}</h3>
      <div class="comp-saved-list">${rows}</div>
    </section>
  `;
}

// ---------------------------------------------------------------------------
// Tournament & League Hubs (Create / Join)
// ---------------------------------------------------------------------------

function renderTournamentHub(state: OnlineCompetitionUiState): string {
  const { tournamentDraft } = state;
  const joinCodeClean = sanitizeRoomCodeDraft(state.joinCode);
  const canJoin = joinCodeClean.length === 4 && !state.isBusy;

  const createBody = `
    <div class="online-tab-body" data-testid="comp-tournament-create-panel">
      <div class="setup-field">
        <label for="comp-name-input">Nombre del torneo</label>
        <input
          id="comp-name-input"
          type="text"
          maxlength="32"
          class="online-text-input"
          data-testid="comp-name-input"
          value="${escapeHtml(tournamentDraft.name)}"
          placeholder="Copa de Amigos"
          ${state.isBusy ? 'disabled' : ''}
        />
      </div>

      <fieldset class="setup-field quick-section">
        <legend>Cupo del torneo</legend>
        <div class="segmented quick-mode-row" role="group" aria-label="Tamaño del torneo online">
          ${([4, 8, 16] as const)
            .map(
              (sz) => `
            <button
              type="button"
              class="seg-btn ${tournamentDraft.size === sz ? 'is-selected' : ''}"
              data-testid="online-tourn-size-${sz}"
              aria-pressed="${tournamentDraft.size === sz ? 'true' : 'false'}"
              ${state.isBusy ? 'disabled' : ''}
            >${sz} jug.</button>
          `,
            )
            .join('')}
        </div>
      </fieldset>

      ${renderFormatSelectors(tournamentDraft.targetScore, tournamentDraft.withFlor, {
        target15: 'comp-target-15',
        target30: 'comp-target-30',
        florOff: 'comp-flor-off',
        florOn: 'comp-flor-on',
      })}

      <p class="online-rules-note" data-testid="online-tourn-leyenda-note">
        Al iniciar, cualquier lugar vacío se rellena automáticamente con bots en dificultad máxima <strong>Leyenda</strong>.
      </p>

      ${
        state.errorMessage
          ? `<p class="online-error-banner" data-testid="online-error-banner" role="alert">${escapeHtml(state.errorMessage)}</p>`
          : ''
      }

      <button
        type="button"
        class="btn btn-cta online-submit-cta"
        data-testid="comp-create-tournament-btn"
        ${state.isBusy ? 'disabled' : ''}
      >
        ${state.isBusy ? escapeHtml(state.busyLabel ?? 'Creando torneo…') : 'Crear torneo'}
      </button>
    </div>
  `;

  const joinBody = `
    <div class="online-tab-body" data-testid="comp-join-panel">
      <div class="setup-field">
        <label for="comp-join-code-input">Código del torneo (4 letras)</label>
        <input
          id="comp-join-code-input"
          type="text"
          inputmode="text"
          autocapitalize="characters"
          autocomplete="off"
          spellcheck="false"
          maxlength="4"
          class="online-code-input"
          data-testid="comp-join-code-input"
          placeholder="COPA"
          value="${escapeHtml(joinCodeClean)}"
          ${state.isBusy ? 'disabled' : ''}
        />
        <span class="field-hint">O abrí un link con ?torneo=XXXX.</span>
      </div>
      ${
        state.errorMessage
          ? `<p class="online-error-banner" data-testid="online-error-banner" role="alert">${escapeHtml(state.errorMessage)}</p>`
          : ''
      }
      <button
        type="button"
        class="btn btn-cta online-submit-cta"
        data-testid="comp-join-submit-btn"
        ${canJoin ? '' : 'disabled'}
      >
        ${state.isBusy ? escapeHtml(state.busyLabel ?? 'Uniéndose…') : 'Unirse al torneo'}
      </button>
    </div>
  `;

  return `
    <section class="online-panel-card art-deco-double" data-testid="comp-tournament-hub">
      <div class="setup-field">
        <label for="online-name-input">Tu apodo en el torneo</label>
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

      <div class="online-tabs" role="tablist" aria-label="Torneo online">
        <button
          type="button"
          role="tab"
          class="online-tab-btn ${state.subTab === 'create' ? 'is-selected' : ''}"
          data-testid="comp-tab-create"
          aria-selected="${state.subTab === 'create' ? 'true' : 'false'}"
          ${state.isBusy ? 'disabled' : ''}
        >Crear torneo</button>
        <button
          type="button"
          role="tab"
          class="online-tab-btn ${state.subTab === 'join' ? 'is-selected' : ''}"
          data-testid="comp-tab-join"
          aria-selected="${state.subTab === 'join' ? 'true' : 'false'}"
          ${state.isBusy ? 'disabled' : ''}
        >Unirse</button>
      </div>

      ${state.subTab === 'create' ? createBody : joinBody}
    </section>
    ${renderMyCompetitionsList(state, 'tournament')}
  `;
}

function renderLeagueHub(state: OnlineCompetitionUiState): string {
  const { leagueDraft } = state;
  const joinCodeClean = sanitizeRoomCodeDraft(state.joinCode);
  const canJoin = joinCodeClean.length === 4 && !state.isBusy;
  const maxTotal =
    leagueDraft.format === 'round_robin'
      ? ONLINE_LEAGUE_MAX_PARTICIPANTS_RR
      : ONLINE_LEAGUE_MAX_PARTICIPANTS_ELO;

  const formatNote =
    leagueDraft.format === 'elo'
      ? 'ELO abierta: jugás cuando quieras contra amigos o bots y sumás tabla en vivo.'
      : 'Fixture todos contra todos: se sortean las fechas hasta coronar campeón.';

  const createBody = `
    <div class="online-tab-body" data-testid="comp-league-create-panel">
      <div class="setup-field">
        <label for="comp-name-input">Nombre de la liga</label>
        <input
          id="comp-name-input"
          type="text"
          maxlength="32"
          class="online-text-input"
          data-testid="comp-name-input"
          value="${escapeHtml(leagueDraft.name)}"
          placeholder="Liga de Amigos"
          ${state.isBusy ? 'disabled' : ''}
        />
      </div>

      <fieldset class="setup-field quick-section">
        <legend>Formato de liga</legend>
        <div class="segmented quick-mode-row" role="group" aria-label="Formato de liga online">
          <button
            type="button"
            class="seg-btn ${leagueDraft.format === 'elo' ? 'is-selected' : ''}"
            data-testid="online-league-format-elo"
            aria-pressed="${leagueDraft.format === 'elo' ? 'true' : 'false'}"
            ${state.isBusy ? 'disabled' : ''}
          >ELO abierta</button>
          <button
            type="button"
            class="seg-btn ${leagueDraft.format === 'round_robin' ? 'is-selected' : ''}"
            data-testid="online-league-format-rr"
            aria-pressed="${leagueDraft.format === 'round_robin' ? 'true' : 'false'}"
            ${state.isBusy ? 'disabled' : ''}
          >Fixture</button>
        </div>
        <span class="field-hint">${formatNote}</span>
      </fieldset>

      ${renderFormatSelectors(leagueDraft.targetScore, leagueDraft.withFlor, {
        target15: 'comp-target-15',
        target30: 'comp-target-30',
        florOff: 'comp-flor-off',
        florOn: 'comp-flor-on',
      })}

      <fieldset class="setup-field quick-section">
        <legend>Bots en la liga</legend>
        <div class="segmented quick-mode-row" role="group" aria-label="Bots iniciales de la liga">
          <button
            type="button"
            class="seg-btn ${leagueDraft.botsMode === 'none' ? 'is-selected' : ''}"
            data-testid="league-bots-none"
            aria-pressed="${leagueDraft.botsMode === 'none' ? 'true' : 'false'}"
            ${state.isBusy ? 'disabled' : ''}
          >Sin bots (tal cual)</button>
          <button
            type="button"
            class="seg-btn ${leagueDraft.botsMode === 'suggested' ? 'is-selected' : ''}"
            data-testid="league-bots-suggested"
            aria-pressed="${leagueDraft.botsMode === 'suggested' ? 'true' : 'false'}"
            ${state.isBusy ? 'disabled' : ''}
          >Sugeridos (6)</button>
          <button
            type="button"
            class="seg-btn ${leagueDraft.botsMode === 'custom' ? 'is-selected' : ''}"
            data-testid="league-bots-custom"
            aria-pressed="${leagueDraft.botsMode === 'custom' ? 'true' : 'false'}"
            ${state.isBusy ? 'disabled' : ''}
          >Elegir bots</button>
        </div>
        <span class="field-hint">
          ${
            leagueDraft.botsMode === 'none'
              ? 'Dejás la liga sólo con amigos (y podés sumar bots más adelante si querés).'
              : leagueDraft.botsMode === 'suggested'
                ? 'Incluye 6 bots variados desde Fácil hasta Leyenda.'
                : 'Agregá cualquier bot por nombre o por cantidad/dificultad.'
          }
        </span>
      </fieldset>

      ${
        leagueDraft.botsMode === 'custom'
          ? renderBotPickerPanel({
              selectedBots: leagueDraft.selectedBots,
              lockedBotIds: new Set<string>(),
              quickDifficulty: leagueDraft.quickDifficulty,
              filterDifficulty: leagueDraft.filterDifficulty,
              searchQuery: leagueDraft.searchQuery,
              maxBots: Math.max(0, maxTotal - 1),
              isBusy: state.isBusy,
            })
          : ''
      }

      ${
        state.errorMessage
          ? `<p class="online-error-banner" data-testid="online-error-banner" role="alert">${escapeHtml(state.errorMessage)}</p>`
          : ''
      }

      <button
        type="button"
        class="btn btn-cta online-submit-cta"
        data-testid="comp-create-league-btn"
        ${state.isBusy ? 'disabled' : ''}
      >
        ${state.isBusy ? escapeHtml(state.busyLabel ?? 'Creando liga…') : 'Crear liga'}
      </button>
    </div>
  `;

  const joinBody = `
    <div class="online-tab-body" data-testid="comp-join-panel">
      <div class="setup-field">
        <label for="comp-join-code-input">Código de la liga (4 letras)</label>
        <input
          id="comp-join-code-input"
          type="text"
          inputmode="text"
          autocapitalize="characters"
          autocomplete="off"
          spellcheck="false"
          maxlength="4"
          class="online-code-input"
          data-testid="comp-join-code-input"
          placeholder="LIGA"
          value="${escapeHtml(joinCodeClean)}"
          ${state.isBusy ? 'disabled' : ''}
        />
        <span class="field-hint">O abrí un link con ?liga=XXXX.</span>
      </div>
      ${
        state.errorMessage
          ? `<p class="online-error-banner" data-testid="online-error-banner" role="alert">${escapeHtml(state.errorMessage)}</p>`
          : ''
      }
      <button
        type="button"
        class="btn btn-cta online-submit-cta"
        data-testid="comp-join-submit-btn"
        ${canJoin ? '' : 'disabled'}
      >
        ${state.isBusy ? escapeHtml(state.busyLabel ?? 'Uniéndose…') : 'Unirse a la liga'}
      </button>
    </div>
  `;

  return `
    <section class="online-panel-card art-deco-double" data-testid="comp-league-hub">
      <div class="setup-field">
        <label for="online-name-input">Tu apodo en la liga</label>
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

      <div class="online-tabs" role="tablist" aria-label="Liga online">
        <button
          type="button"
          role="tab"
          class="online-tab-btn ${state.subTab === 'create' ? 'is-selected' : ''}"
          data-testid="comp-tab-create"
          aria-selected="${state.subTab === 'create' ? 'true' : 'false'}"
          ${state.isBusy ? 'disabled' : ''}
        >Crear liga</button>
        <button
          type="button"
          role="tab"
          class="online-tab-btn ${state.subTab === 'join' ? 'is-selected' : ''}"
          data-testid="comp-tab-join"
          aria-selected="${state.subTab === 'join' ? 'true' : 'false'}"
          ${state.isBusy ? 'disabled' : ''}
        >Unirse</button>
      </div>

      ${state.subTab === 'create' ? createBody : joinBody}
    </section>
    ${renderMyCompetitionsList(state, 'league')}
  `;
}

// ---------------------------------------------------------------------------
// Active Competition Header Card
// ---------------------------------------------------------------------------

function renderCompetitionPlaque(
  snapshot: OnlineCompetitionSnapshot,
  state: OnlineCompetitionUiState,
): string {
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const rulesText =
    snapshot.kind === 'tournament'
      ? `Torneo ${snapshot.config.size ?? 8} jug. · ${snapshot.config.targetScore} pts · ${snapshot.config.withFlor ? 'Con Flor' : 'Sin Flor'}`
      : `Liga ${snapshot.config.leagueFormat === 'round_robin' ? 'Fixture' : 'ELO abierta'} · ${snapshot.config.targetScore} pts · ${snapshot.config.withFlor ? 'Con Flor' : 'Sin Flor'}`;

  return `
    <section class="online-panel-card art-deco-double comp-header-plaque" data-testid="comp-active-plaque">
      <div class="comp-plaque-top">
        <div>
          <span class="comp-plaque-kicker">${escapeHtml(rulesText)}</span>
          <h2 class="comp-plaque-title">${escapeHtml(snapshot.name)}</h2>
        </div>
        <div class="comp-plaque-code-wrap">
          <span class="online-code-kicker">Código</span>
          <strong class="comp-plaque-code" data-testid="comp-active-code">${escapeHtml(snapshot.code)}</strong>
        </div>
      </div>

      <div class="comp-plaque-actions">
        <button type="button" class="btn btn-cta comp-action-sm" data-testid="comp-copy-link-btn" ${state.isBusy ? 'disabled' : ''}>
          Copiar enlace
        </button>
        ${
          canShare
            ? `<button type="button" class="btn btn-secondary comp-action-sm" data-testid="comp-share-btn" ${state.isBusy ? 'disabled' : ''}>Compartir</button>`
            : ''
        }
        <button type="button" class="btn btn-secondary comp-action-sm" data-testid="comp-close-active-btn">
          Mis ${snapshot.kind === 'tournament' ? 'torneos' : 'ligas'}
        </button>
      </div>

      ${
        state.copyFeedback
          ? `<div class="online-copy-feedback" data-testid="online-copy-feedback" role="status">${escapeHtml(state.copyFeedback)}</div>`
          : ''
      }
      ${
        state.errorMessage
          ? `<p class="online-error-banner" data-testid="online-error-banner" role="alert">${escapeHtml(state.errorMessage)}</p>`
          : ''
      }
    </section>
  `;
}

// ---------------------------------------------------------------------------
// Active Tournament View (WAITING + Bracket ACTIVE/FINISHED)
// ---------------------------------------------------------------------------

function renderActiveTournamentView(
  snapshot: OnlineCompetitionSnapshot,
  state: OnlineCompetitionUiState,
): string {
  const meId = myParticipantId(state.userId);
  const isHost = Boolean(state.userId && snapshot.hostUserId.toLowerCase() === state.userId.toLowerCase());
  const size = snapshot.config.size ?? 8;
  const humans = snapshot.state.participants.filter((p) => !p.isBot);

  if (snapshot.status === 'WAITING') {
    const missing = Math.max(0, size - humans.length);
    const fillNote =
      missing === 0
        ? `¡Cuadro completo (${humans.length} de ${size})! Listo para comenzar.`
        : missing === 1
          ? `${humans.length} de ${size} amigos · Al iniciar se sumará 1 bot Leyenda`
          : `${humans.length} de ${size} amigos · Al iniciar se sumarán ${missing} bots Leyenda`;

    const seatsHtml = Array.from({ length: size }, (_, idx) => {
      const h = humans[idx];
      if (!h) {
        return `
          <div class="online-chair-card is-empty comp-leyenda-slot" data-testid="comp-tourn-slot-${idx}">
            <div class="online-chair-top">
              <span class="online-chair-team">Cupo #${idx + 1}</span>
              <span class="comp-diff-badge is-leyenda">LEYENDA</span>
            </div>
            <span class="online-chair-name is-waiting">Bot Leyenda (auto al iniciar)</span>
          </div>
        `;
      }
      const isSelf = h.id === meId;
      const isCreator = h.userId === snapshot.hostUserId;
      return `
        <div class="online-chair-card is-occupied ${isSelf ? 'is-self' : ''}" data-testid="comp-tourn-slot-${idx}">
          <div class="online-chair-top">
            <span class="online-chair-team">Jugador #${idx + 1}</span>
            <span class="online-chair-presence is-online"></span>
          </div>
          <strong class="online-chair-name">${escapeHtml(h.displayName)}</strong>
          <div class="online-chair-badges">
            ${isSelf ? '<span class="online-chair-badge is-self">Vos</span>' : ''}
            ${isCreator ? '<span class="online-chair-badge is-host">Anfitrión</span>' : ''}
          </div>
        </div>
      `;
    }).join('');

    const startLabel =
      missing > 0
        ? `Comenzar torneo (+${missing} ${missing === 1 ? 'bot Leyenda' : 'bots Leyenda'})`
        : 'Comenzar torneo';

    return `
      ${renderCompetitionPlaque(snapshot, state)}
      <section class="online-panel-card art-deco-double" data-testid="comp-tourn-waiting">
        <div class="online-waiting-counter" data-testid="comp-tourn-fill-counter" role="status">
          ${escapeHtml(fillNote)}
        </div>
        <div class="online-seats-grid is-count-6">${seatsHtml}</div>
        ${
          isHost
            ? `<button type="button" class="btn btn-cta online-submit-cta" data-testid="comp-start-btn" ${state.isBusy ? 'disabled' : ''}>${state.isBusy ? escapeHtml(state.busyLabel ?? 'Iniciando…') : startLabel}</button>`
            : '<p class="online-rules-note" role="status">Esperando a que el anfitrión comience el torneo…</p>'
        }
        <button type="button" class="btn btn-danger online-leave-btn" data-testid="comp-leave-btn" ${state.isBusy ? 'disabled' : ''}>
          Salir del torneo
        </button>
      </section>
    `;
  }

  // ACTIVE or FINISHED tournament
  let myNextMatch: { readonly match: OnlineCompetitionMatch; readonly roundLabel: string } | null = null;
  if (snapshot.status === 'ACTIVE' && meId) {
    for (const r of snapshot.state.rounds) {
      const m = r.matches.find(
        (slot) =>
          slot.status !== 'completed' && (slot.playerAId === meId || slot.playerBId === meId),
      );
      if (m) {
        myNextMatch = { match: m, roundLabel: r.label };
        break;
      }
    }
  }

  let heroHtml = '';
  if (snapshot.status === 'FINISHED') {
    const champ = findParticipantById(snapshot.state.participants, snapshot.state.championId);
    const iWon = Boolean(meId && snapshot.state.championId === meId);
    heroHtml = `
      <section class="tourn-hero-banner ${iWon ? 'is-champion' : 'is-finished'}" data-testid="comp-tourn-hero">
        <span class="tourn-kicker">${iWon ? '¡CAMPEÓN DEL TORNEO!' : 'TORNEO FINALIZADO'}</span>
        <strong class="tourn-hero-headline">Campeón: ${escapeHtml(snapshot.state.championName ?? '—')} ${champ?.isBot ? '· BOT Leyenda' : ''}</strong>
      </section>
    `;
  } else if (myNextMatch) {
    const m = myNextMatch.match;
    const oppId = m.playerAId === meId ? m.playerBId : m.playerAId;
    const opp = findParticipantById(snapshot.state.participants, oppId);
    let ctaHtml = '<span class="tourn-hero-headline">Esperando rival de la otra llave…</span>';
    if (opp && !opp.isBot) {
      if (m.status === 'in_progress' && m.roomCode) {
        ctaHtml = `
          <button
            type="button"
            class="btn btn-cta tourn-cta-btn"
            data-testid="comp-enter-room-btn"
            data-room-code="${escapeHtml(m.roomCode)}"
            data-match-id="${escapeHtml(m.id)}"
            ${state.isBusy ? 'disabled' : ''}
          >
            Entrar a la mesa (${escapeHtml(m.roomCode)})
          </button>
        `;
      } else if (m.status === 'ready') {
        ctaHtml = `
          <button
            type="button"
            class="btn btn-cta tourn-cta-btn"
            data-testid="comp-play-pvp-btn"
            data-match-id="${escapeHtml(m.id)}"
            ${state.isBusy ? 'disabled' : ''}
          >
            Jugar mi cruce vs ${escapeHtml(opp.displayName)}
          </button>
        `;
      }
    } else if (opp && opp.isBot && (m.status === 'ready' || m.status === 'in_progress')) {
      ctaHtml = `
        <button
          type="button"
          class="btn btn-cta tourn-cta-btn"
          data-testid="comp-play-bot-btn"
          data-match-id="${escapeHtml(m.id)}"
          ${state.isBusy ? 'disabled' : ''}
        >
          ${m.status === 'in_progress' ? 'Retomar' : 'Jugar'} vs ${escapeHtml(opp.displayName)} (Leyenda)
        </button>
      `;
    }

    heroHtml = `
      <section class="tourn-hero-banner is-active-round" data-testid="comp-tourn-hero">
        <div class="tourn-matchup-copy">
          <div class="tourn-hero-top-row">
            <span class="tourn-kicker">${escapeHtml(myNextMatch.roundLabel)}</span>
            ${opp?.isBot ? renderDifficultyBadge('leyenda') : ''}
          </div>
          <div class="tourn-featured-versus">
            <strong class="tourn-fighter-name">Vos</strong>
            <span class="tourn-vs-badge">VS</span>
            <strong class="tourn-fighter-name">${escapeHtml(opp?.displayName ?? 'Por definir')}</strong>
          </div>
        </div>
        ${ctaHtml}
      </section>
    `;
  } else {
    heroHtml = `
      <section class="tourn-hero-banner is-eliminated" data-testid="comp-tourn-hero">
        <span class="tourn-kicker">TU PARTICIPACIÓN TERMINÓ</span>
        <strong class="tourn-hero-headline">Seguí el cuadro en vivo hasta la Final.</strong>
      </section>
    `;
  }

  const rounds = snapshot.state.rounds;
  const activeRound = Math.max(0, Math.min(rounds.length - 1, state.selectedTournamentRound));
  const tabsHtml = rounds
    .map(
      (r) => `
      <button
        type="button"
        class="online-tab-btn ${r.roundIndex === activeRound ? 'is-selected' : ''}"
        data-tourn-round="${r.roundIndex}"
      >${escapeHtml(r.shortLabel)}</button>
    `,
    )
    .join('');

  const columnsHtml = rounds
    .map((round) => {
      const slotsHtml = round.matches
        .map((m) => {
          const pA = findParticipantById(snapshot.state.participants, m.playerAId);
          const pB = findParticipantById(snapshot.state.participants, m.playerBId);
          const isMine = Boolean(meId && (m.playerAId === meId || m.playerBId === meId));
          const aWon = m.status === 'completed' && m.winnerId === m.playerAId;
          const bWon = m.status === 'completed' && m.winnerId === m.playerBId;
          const liveTag =
            m.status === 'in_progress' && m.roomCode
              ? `<span class="comp-live-pill">Mesa ${escapeHtml(m.roomCode)}</span>`
              : '';
          return `
            <div class="bracket-match-card ${isMine ? 'is-human-match' : ''} is-${m.status}" data-testid="comp-bracket-match-${m.id}">
              <div class="bracket-row ${aWon ? 'is-winner' : ''} ${pA && !pA.isBot ? 'is-human' : ''}">
                <span class="bracket-seed">${pA?.seed ?? '·'}</span>
                <span class="bracket-name">${escapeHtml(pA?.displayName ?? 'Por definir')} ${pA?.isBot ? '<small class="comp-inline-bot">BOT</small>' : ''}</span>
                <span class="bracket-score">${m.scoreA !== null ? m.scoreA : '–'}</span>
              </div>
              <div class="bracket-row ${bWon ? 'is-winner' : ''} ${pB && !pB.isBot ? 'is-human' : ''}">
                <span class="bracket-seed">${pB?.seed ?? '·'}</span>
                <span class="bracket-name">${escapeHtml(pB?.displayName ?? 'Por definir')} ${pB?.isBot ? '<small class="comp-inline-bot">BOT</small>' : ''}</span>
                <span class="bracket-score">${m.scoreB !== null ? m.scoreB : '–'}</span>
              </div>
              ${liveTag}
            </div>
          `;
        })
        .join('');
      return `
        <section class="bracket-round-col ${round.roundIndex === activeRound ? 'is-mobile-active' : ''}">
          <div class="bracket-round-head">
            <h3 class="bracket-round-title">${escapeHtml(round.label)}</h3>
          </div>
          <div class="bracket-round-slots">${slotsHtml}</div>
        </section>
      `;
    })
    .join('');

  return `
    ${renderCompetitionPlaque(snapshot, state)}
    ${heroHtml}
    <div class="online-tabs comp-round-tabs" role="tablist" aria-label="Rondas del torneo">${tabsHtml}</div>
    <div class="bracket-rounds-grid comp-bracket-grid">${columnsHtml}</div>
  `;
}

// ---------------------------------------------------------------------------
// Active League View (WAITING round-robin + ACTIVE/FINISHED ELO or Fixture)
// ---------------------------------------------------------------------------

function renderActiveMatchActionButtons(
  match: OnlineCompetitionMatch,
  snapshot: OnlineCompetitionSnapshot,
  meId: string | null,
  isBusy: boolean,
): string {
  if (!meId || (match.playerAId !== meId && match.playerBId !== meId)) {
    return '';
  }
  const oppId = match.playerAId === meId ? match.playerBId : match.playerAId;
  const opp = findParticipantById(snapshot.state.participants, oppId);
  if (!opp) {
    return '';
  }
  if (opp.isBot) {
    return `
      <button
        type="button"
        class="btn btn-cta comp-match-action-btn"
        data-testid="comp-play-bot-btn"
        data-match-id="${escapeHtml(match.id)}"
        ${isBusy ? 'disabled' : ''}
      >
        ${match.status === 'in_progress' ? 'Retomar' : 'Jugar'} vs ${escapeHtml(opp.displayName)}
      </button>
    `;
  }
  if (match.status === 'in_progress' && match.roomCode) {
    const cancelBtn =
      snapshot.config.leagueFormat === 'elo'
        ? `<button type="button" class="btn btn-secondary comp-match-cancel-btn" data-cancel-challenge="${escapeHtml(match.id)}" ${isBusy ? 'disabled' : ''}>Cancelar</button>`
        : '';
    return `
      <button
        type="button"
        class="btn btn-cta comp-match-action-btn"
        data-testid="comp-enter-room-btn"
        data-room-code="${escapeHtml(match.roomCode)}"
        data-match-id="${escapeHtml(match.id)}"
        ${isBusy ? 'disabled' : ''}
      >
        Entrar (${escapeHtml(match.roomCode)})
      </button>
      ${cancelBtn}
    `;
  }
  if (match.status === 'ready') {
    return `
      <button
        type="button"
        class="btn btn-cta comp-match-action-btn"
        data-testid="comp-play-pvp-btn"
        data-match-id="${escapeHtml(match.id)}"
        ${isBusy ? 'disabled' : ''}
      >
        Jugar cruce
      </button>
    `;
  }
  return '';
}

function renderActiveLeagueView(
  snapshot: OnlineCompetitionSnapshot,
  state: OnlineCompetitionUiState,
): string {
  const meId = myParticipantId(state.userId);
  const isHost = Boolean(state.userId && snapshot.hostUserId.toLowerCase() === state.userId.toLowerCase());
  const format = snapshot.config.leagueFormat ?? 'elo';
  const maxTotal =
    format === 'round_robin' ? ONLINE_LEAGUE_MAX_PARTICIPANTS_RR : ONLINE_LEAGUE_MAX_PARTICIPANTS_ELO;
  const humans = snapshot.state.participants.filter((p) => !p.isBot);
  const bots = snapshot.state.participants.filter((p) => p.isBot);
  const lockedBotIds = new Set(
    bots
      .filter((b) => b.matchesPlayed > 0 && b.botId)
      .map((b) => b.botId!),
  );

  // WAITING state applies to round_robin leagues before host starts fixture
  if (snapshot.status === 'WAITING') {
    const participantsHtml = snapshot.state.participants
      .map(
        (p) => `
      <div class="online-chair-card is-occupied ${p.id === meId ? 'is-self' : ''}">
        <div class="online-chair-top">
          <span class="online-chair-team">${p.isBot ? 'Bot' : 'Amigo'}</span>
          ${p.isBot ? renderDifficultyBadge(p.difficulty) : '<span class="online-chair-presence is-online"></span>'}
        </div>
        <strong class="online-chair-name">${escapeHtml(p.displayName)}</strong>
      </div>
    `,
      )
      .join('');

    const editorHtml =
      isHost && state.editingLeagueBots
        ? `
          <div class="comp-inline-editor">
            ${renderBotPickerPanel({
              selectedBots: state.editBotsSelection,
              lockedBotIds,
              quickDifficulty: state.leagueDraft.quickDifficulty,
              filterDifficulty: state.leagueDraft.filterDifficulty,
              searchQuery: state.leagueDraft.searchQuery,
              maxBots: Math.max(0, maxTotal - humans.length),
              isBusy: state.isBusy,
            })}
            <div class="comp-editor-actions">
              <button type="button" class="btn btn-cta" data-testid="comp-save-bots-btn" ${state.isBusy ? 'disabled' : ''}>Guardar bots</button>
              <button type="button" class="btn btn-secondary" data-testid="comp-cancel-edit-bots-btn">Cerrar</button>
            </div>
          </div>
        `
        : '';

    return `
      ${renderCompetitionPlaque(snapshot, state)}
      <section class="online-panel-card art-deco-double" data-testid="comp-league-waiting">
        <div class="online-waiting-counter" role="status">
          ${humans.length} ${humans.length === 1 ? 'amigo' : 'amigos'} · ${bots.length} ${bots.length === 1 ? 'bot' : 'bots'} (${snapshot.state.participants.length}/${maxTotal})
        </div>
        <div class="online-seats-grid is-count-6">${participantsHtml}</div>
        ${
          isHost
            ? `
              <button type="button" class="btn btn-secondary online-leave-btn" data-testid="comp-toggle-edit-bots-btn" ${state.isBusy ? 'disabled' : ''}>
                ${state.editingLeagueBots ? 'Ocultar selector de bots' : 'Agregar / editar bots'}
              </button>
              ${editorHtml}
              <button type="button" class="btn btn-cta online-submit-cta" data-testid="comp-start-btn" ${state.isBusy || snapshot.state.participants.length < 2 ? 'disabled' : ''}>
                ${snapshot.state.participants.length < 2 ? 'Necesitás al menos 2 jugadores' : 'Comenzar fixture'}
              </button>
            `
            : '<p class="online-rules-note" role="status">Esperando a que el anfitrión inicie el fixture…</p>'
        }
        <button type="button" class="btn btn-danger online-leave-btn" data-testid="comp-leave-btn" ${state.isBusy ? 'disabled' : ''}>
          Salir de la liga
        </button>
      </section>
    `;
  }

  // ACTIVE / FINISHED League
  const standings = sortStandingsLocal(snapshot.state.participants, format);
  const myPendingMatches = [
    ...snapshot.state.activeMatches,
    ...snapshot.state.rounds.flatMap((r) => r.matches),
  ].filter(
    (m) =>
      m.status !== 'completed' &&
      meId !== null &&
      (m.playerAId === meId || m.playerBId === meId),
  );

  const urgentBannerHtml =
    myPendingMatches.length > 0 && snapshot.status === 'ACTIVE'
      ? `
        <section class="online-panel-card art-deco-double comp-challenge-banner" data-testid="comp-my-active-matches">
          ${myPendingMatches
            .slice(0, 3)
            .map((m) => {
              const oppId = m.playerAId === meId ? m.playerBId : m.playerAId;
              const opp = findParticipantById(snapshot.state.participants, oppId);
              const badge =
                m.status === 'in_progress' && m.roomCode
                  ? `Mesa abierta (${escapeHtml(m.roomCode)})`
                  : 'Tu próximo cruce';
              return `
                <div class="comp-challenge-row">
                  <div>
                    <span class="comp-challenge-kicker">${badge}</span>
                    <strong>vs ${escapeHtml(opp?.displayName ?? 'Rival')}</strong>
                  </div>
                  <div class="comp-challenge-btns">
                    ${renderActiveMatchActionButtons(m, snapshot, meId, state.isBusy)}
                  </div>
                </div>
              `;
            })
            .join('')}
        </section>
      `
      : '';

  const championBannerHtml =
    snapshot.status === 'FINISHED' && snapshot.state.championName
      ? `
        <section class="tourn-hero-banner is-champion" data-testid="comp-league-champion">
          <span class="tourn-kicker">LIGA FINALIZADA</span>
          <strong class="tourn-hero-headline">Campeón: ${escapeHtml(snapshot.state.championName)}</strong>
        </section>
      `
      : '';

  const standingsRowsHtml = standings
    .map((p, idx) => {
      const isMe = p.id === meId;
      const diff = p.pointsFor - p.pointsAgainst;
      const diffLabel = diff > 0 ? `+${diff}` : `${diff}`;
      const pts = p.wins * 3;
      const hasOpenMatchWithMe = snapshot.state.activeMatches.some(
        (m) =>
          (m.playerAId === meId && m.playerBId === p.id) ||
          (m.playerAId === p.id && m.playerBId === meId),
      );
      let rowAction = '';
      if (format === 'elo' && snapshot.status === 'ACTIVE' && !isMe) {
        if (p.isBot) {
          rowAction = `<button type="button" class="btn btn-secondary comp-row-btn" data-challenge-bot="${escapeHtml(p.id)}" ${state.isBusy ? 'disabled' : ''}>Jugar</button>`;
        } else if (hasOpenMatchWithMe) {
          const active = snapshot.state.activeMatches.find(
            (m) =>
              (m.playerAId === meId && m.playerBId === p.id) ||
              (m.playerAId === p.id && m.playerBId === meId),
          );
          rowAction =
            active && active.roomCode
              ? `<button type="button" class="btn btn-cta comp-row-btn" data-testid="comp-enter-room-btn" data-room-code="${escapeHtml(active.roomCode)}" data-match-id="${escapeHtml(active.id)}" ${state.isBusy ? 'disabled' : ''}>Entrar</button>`
              : '';
        } else {
          rowAction = `<button type="button" class="btn btn-secondary comp-row-btn" data-challenge-human="${escapeHtml(p.id)}" ${state.isBusy ? 'disabled' : ''}>Desafiar</button>`;
        }
      }

      return `
        <tr class="${isMe ? 'is-human-row' : ''}" data-testid="comp-standing-row-${p.id}">
          <td class="col-rank">${idx + 1}</td>
          <td class="col-name">
            <span class="comp-standing-name">${escapeHtml(p.displayName)}</span>
            ${isMe ? '<span class="online-chair-badge is-self">Vos</span>' : ''}
            ${p.isBot ? renderDifficultyBadge(p.difficulty) : ''}
          </td>
          ${format === 'round_robin' ? `<td class="col-pts"><strong>${pts}</strong></td>` : ''}
          <td class="col-elo">${p.elo}${p.lastEloDelta !== 0 ? `<small class="comp-delta ${p.lastEloDelta > 0 ? 'is-up' : 'is-down'}">${p.lastEloDelta > 0 ? `+${p.lastEloDelta}` : p.lastEloDelta}</small>` : ''}</td>
          <td class="col-wl">${p.wins}–${p.losses}</td>
          ${format === 'round_robin' ? `<td class="col-diff">${diffLabel}</td>` : ''}
          ${format === 'elo' ? `<td class="col-action">${rowAction}</td>` : ''}
        </tr>
      `;
    })
    .join('');

  const standingsHtml = `
    <div class="comp-table-wrap">
      <table class="league-table comp-standings-table" data-testid="comp-standings-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Jugador</th>
            ${format === 'round_robin' ? '<th>Pts</th>' : ''}
            <th>ELO</th>
            <th>G–P</th>
            ${format === 'round_robin' ? '<th>Dif</th>' : ''}
            ${format === 'elo' ? '<th></th>' : ''}
          </tr>
        </thead>
        <tbody>${standingsRowsHtml}</tbody>
      </table>
    </div>
  `;

  let matchesHtml = '';
  if (format === 'round_robin') {
    const rounds = snapshot.state.rounds;
    const roundIdx = Math.max(0, Math.min(rounds.length - 1, state.selectedLeagueRound));
    const roundTabs = rounds
      .map(
        (r) => `
        <button type="button" class="online-tab-btn ${r.roundIndex === roundIdx ? 'is-selected' : ''}" data-league-round="${r.roundIndex}">
          ${escapeHtml(r.shortLabel)}
        </button>
      `,
      )
      .join('');
    const currentRound = rounds[roundIdx];
    const visibleMatches = (currentRound?.matches ?? []).filter(
      (m) => !state.leagueMyMatchesOnly || (meId && (m.playerAId === meId || m.playerBId === meId)),
    );
    const cards = visibleMatches
      .map((m) => {
        const pA = findParticipantById(snapshot.state.participants, m.playerAId);
        const pB = findParticipantById(snapshot.state.participants, m.playerBId);
        const actions =
          m.status === 'completed'
            ? `<span class="comp-match-score">${m.scoreA} – ${m.scoreB}</span>`
            : renderActiveMatchActionButtons(m, snapshot, meId, state.isBusy) ||
              `<span class="comp-match-pending">${m.status === 'in_progress' ? 'En mesa' : 'Pendiente'}</span>`;
        return `
          <div class="comp-fixture-card ${m.status === 'completed' ? 'is-completed' : ''}" data-testid="comp-fixture-match-${m.id}">
            <div class="comp-fixture-players">
              <span class="${m.winnerId === m.playerAId ? 'is-winner' : ''}">${escapeHtml(pA?.displayName ?? '—')}</span>
              <span class="comp-fixture-vs">vs</span>
              <span class="${m.winnerId === m.playerBId ? 'is-winner' : ''}">${escapeHtml(pB?.displayName ?? '—')}</span>
            </div>
            <div class="comp-fixture-right">${actions}</div>
          </div>
        `;
      })
      .join('');

    matchesHtml = `
      <div class="comp-fixture-toolbar">
        <div class="online-tabs comp-round-tabs">${roundTabs}</div>
        <button type="button" class="seg-btn ${state.leagueMyMatchesOnly ? 'is-selected' : ''}" data-testid="comp-my-matches-filter">
          Mis cruces
        </button>
      </div>
      <div class="comp-fixture-list">${cards || '<p class="comp-empty-note">Sin cruces visibles en esta fecha.</p>'}</div>
    `;
  } else {
    const recentHtml =
      snapshot.state.recentMatches.length === 0
        ? '<p class="comp-empty-note">Todavía no hay resultados en esta liga ELO.</p>'
        : snapshot.state.recentMatches
            .map((m) => {
              const pA = findParticipantById(snapshot.state.participants, m.playerAId);
              const pB = findParticipantById(snapshot.state.participants, m.playerBId);
              return `
                <div class="comp-fixture-card is-completed">
                  <div class="comp-fixture-players">
                    <span class="${m.winnerId === m.playerAId ? 'is-winner' : ''}">${escapeHtml(pA?.displayName ?? '—')}</span>
                    <span class="comp-fixture-vs">vs</span>
                    <span class="${m.winnerId === m.playerBId ? 'is-winner' : ''}">${escapeHtml(pB?.displayName ?? '—')}</span>
                  </div>
                  <div class="comp-fixture-right">
                    <span class="comp-match-score">${m.scoreA} – ${m.scoreB}</span>
                  </div>
                </div>
              `;
            })
            .join('');

    matchesHtml = `
      ${
        isHost && bots.length >= 2 && snapshot.status === 'ACTIVE'
          ? `
            <div class="comp-sim-bar">
              <button type="button" class="btn btn-secondary comp-sim-btn" data-testid="comp-simulate-bots-btn" ${state.isBusy ? 'disabled' : ''}>
                Simular fecha de bots (${bots.length})
              </button>
            </div>
          `
          : ''
      }
      <div class="comp-fixture-list" data-testid="comp-recent-matches">${recentHtml}</div>
    `;
  }

  const botsTabHtml =
    format === 'elo' && isHost
      ? `
        <div class="comp-inline-editor">
          ${renderBotPickerPanel({
            selectedBots: state.editBotsSelection,
            lockedBotIds,
            quickDifficulty: state.leagueDraft.quickDifficulty,
            filterDifficulty: state.leagueDraft.filterDifficulty,
            searchQuery: state.leagueDraft.searchQuery,
            maxBots: Math.max(0, maxTotal - humans.length),
            isBusy: state.isBusy,
          })}
          <button type="button" class="btn btn-cta online-submit-cta" data-testid="comp-save-bots-btn" ${state.isBusy ? 'disabled' : ''}>
            Guardar bots de la liga
          </button>
        </div>
      `
      : '';

  const showBotsTab = format === 'elo' && isHost && snapshot.status === 'ACTIVE';
  const activeTab: OnlineLeagueViewTab =
    state.selectedLeagueTab === 'bots' && !showBotsTab ? 'standings' : state.selectedLeagueTab;

  return `
    ${renderCompetitionPlaque(snapshot, state)}
    ${championBannerHtml}
    ${urgentBannerHtml}
    <section class="online-panel-card art-deco-double" data-testid="comp-league-active">
      <div class="online-tabs" role="tablist">
        <button type="button" role="tab" class="online-tab-btn ${activeTab === 'standings' ? 'is-selected' : ''}" data-league-tab="standings">Tabla</button>
        <button type="button" role="tab" class="online-tab-btn ${activeTab === 'matches' ? 'is-selected' : ''}" data-league-tab="matches">
          ${format === 'round_robin' ? 'Fixture' : 'Historial'}
        </button>
        ${showBotsTab ? `<button type="button" role="tab" class="online-tab-btn ${activeTab === 'bots' ? 'is-selected' : ''}" data-league-tab="bots">Bots (${bots.length})</button>` : ''}
      </div>

      ${activeTab === 'standings' ? standingsHtml : activeTab === 'matches' ? matchesHtml : botsTabHtml}

      ${
        format === 'elo'
          ? `<button type="button" class="btn btn-danger online-leave-btn" data-testid="comp-leave-btn" ${state.isBusy ? 'disabled' : ''}>Salir de la liga</button>`
          : ''
      }
    </section>
  `;
}

// ---------------------------------------------------------------------------
// Public Render & Bind Entry Points
// ---------------------------------------------------------------------------

export function renderOnlineCompetitionHtml(state: OnlineCompetitionUiState): string {
  if (state.activeSnapshot) {
    return state.activeSnapshot.kind === 'tournament'
      ? renderActiveTournamentView(state.activeSnapshot, state)
      : renderActiveLeagueView(state.activeSnapshot, state);
  }
  return state.section === 'tournament'
    ? renderTournamentHub(state)
    : renderLeagueHub(state);
}

export function bindOnlineCompetitionListeners(
  container: HTMLElement,
  state: OnlineCompetitionUiState,
  callbacks: OnlineCompetitionCallbacks,
): void {
  const bindPickerListeners = (forEdit: boolean): void => {
    const maxTotal = state.activeSnapshot
      ? state.activeSnapshot.config.leagueFormat === 'round_robin'
        ? ONLINE_LEAGUE_MAX_PARTICIPANTS_RR
        : ONLINE_LEAGUE_MAX_PARTICIPANTS_ELO
      : state.leagueDraft.format === 'round_robin'
        ? ONLINE_LEAGUE_MAX_PARTICIPANTS_RR
        : ONLINE_LEAGUE_MAX_PARTICIPANTS_ELO;
    const humansCount = state.activeSnapshot
      ? state.activeSnapshot.state.participants.filter((p) => !p.isBot).length
      : 1;
    const maxBots = Math.max(0, maxTotal - humansCount);
    const lockedBotIds = state.activeSnapshot
      ? new Set(
          state.activeSnapshot.state.participants
            .filter((b) => b.isBot && b.matchesPlayed > 0 && b.botId)
            .map((b) => b.botId!),
        )
      : new Set<string>();

    container
      .querySelector<HTMLSelectElement>('[data-testid="comp-quick-diff"]')
      ?.addEventListener('change', (e) => {
        const val = (e.currentTarget as HTMLSelectElement).value as OnlineBotDifficulty;
        callbacks.onChangeLeagueDraft({ quickDifficulty: val });
      });

    container.querySelector('[data-testid="comp-add-1-bot"]')?.addEventListener('click', () => {
      callbacks.onQuickAddBots(1, forEdit);
    });
    container.querySelector('[data-testid="comp-add-3-bots"]')?.addEventListener('click', () => {
      callbacks.onQuickAddBots(3, forEdit);
    });
    container.querySelector('[data-testid="comp-add-5-bots"]')?.addEventListener('click', () => {
      callbacks.onQuickAddBots(5, forEdit);
    });
    container.querySelector('[data-testid="comp-clear-bots"]')?.addEventListener('click', () => {
      callbacks.onClearBotsSelection(forEdit);
    });

    container.querySelectorAll<HTMLButtonElement>('[data-remove-bot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const botId = btn.dataset.removeBot;
        if (botId) {
          callbacks.onToggleBotSelection(botId, forEdit);
        }
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-bot-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const f = btn.dataset.botFilter as 'all' | OnlineBotDifficulty | undefined;
        if (f) {
          callbacks.onChangeLeagueDraft({ filterDifficulty: f });
        }
      });
    });

    const wireCatalogRows = (): void => {
      container.querySelectorAll<HTMLButtonElement>('[data-toggle-bot]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const botId = btn.dataset.toggleBot;
          if (botId) {
            callbacks.onToggleBotSelection(botId, forEdit);
          }
        });
      });
    };
    wireCatalogRows();

    const searchInput = container.querySelector<HTMLInputElement>('[data-testid="comp-bot-search"]');
    searchInput?.addEventListener('input', () => {
      const q = searchInput.value;
      callbacks.onChangeLeagueDraft({ searchQuery: q });
      const listEl = container.querySelector<HTMLElement>('[data-testid="comp-bot-catalog-list"]');
      if (listEl) {
        const activeBots = forEdit ? state.editBotsSelection : state.leagueDraft.selectedBots;
        listEl.innerHTML = renderBotCatalogItems(
          activeBots,
          lockedBotIds,
          state.leagueDraft.filterDifficulty,
          q,
          maxBots,
          state.isBusy,
        );
        wireCatalogRows();
      }
    });
  };

  if (state.activeSnapshot) {
    const snap = state.activeSnapshot;
    container.querySelector('[data-testid="comp-copy-link-btn"]')?.addEventListener('click', () => {
      callbacks.onCopyShareLink(snap);
    });
    container.querySelector('[data-testid="comp-share-btn"]')?.addEventListener('click', () => {
      callbacks.onShareNative(snap);
    });
    container
      .querySelector('[data-testid="comp-close-active-btn"]')
      ?.addEventListener('click', () => {
        callbacks.onCloseActiveCompetition();
      });
    container.querySelector('[data-testid="comp-start-btn"]')?.addEventListener('click', () => {
      callbacks.onStartCompetition(snap.id);
    });
    container.querySelector('[data-testid="comp-leave-btn"]')?.addEventListener('click', () => {
      callbacks.onLeaveCompetition(snap.id);
    });

    container.querySelectorAll<HTMLButtonElement>('[data-tourn-round]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const r = Number(btn.dataset.tournRound);
        if (Number.isInteger(r)) {
          callbacks.onSelectTournamentRound(r);
        }
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-testid="comp-play-pvp-btn"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const matchId = btn.dataset.matchId;
        if (matchId) {
          callbacks.onOpenMatchRoom(snap.id, matchId);
        }
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-testid="comp-enter-room-btn"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const roomCode = btn.dataset.roomCode;
        const matchId = btn.dataset.matchId ?? '';
        if (roomCode) {
          callbacks.onJoinExistingMatchRoom(roomCode, snap, matchId);
        }
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-testid="comp-play-bot-btn"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const matchId = btn.dataset.matchId;
        if (matchId) {
          callbacks.onStartBotMatch(snap.id, { matchId });
        }
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-league-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const t = btn.dataset.leagueTab as OnlineLeagueViewTab | undefined;
        if (t) {
          callbacks.onSelectLeagueTab(t);
        }
      });
    });
    container.querySelectorAll<HTMLButtonElement>('[data-league-round]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const r = Number(btn.dataset.leagueRound);
        if (Number.isInteger(r)) {
          callbacks.onSelectLeagueRound(r);
        }
      });
    });
    container
      .querySelector('[data-testid="comp-my-matches-filter"]')
      ?.addEventListener('click', () => {
        callbacks.onToggleLeagueMyMatchesOnly();
      });

    container.querySelectorAll<HTMLButtonElement>('[data-challenge-human]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const oppId = btn.dataset.challengeHuman;
        if (oppId) {
          callbacks.onCreateChallenge(snap.id, oppId);
        }
      });
    });
    container.querySelectorAll<HTMLButtonElement>('[data-challenge-bot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const botPartId = btn.dataset.challengeBot;
        if (botPartId) {
          callbacks.onStartBotMatch(snap.id, { botParticipantId: botPartId });
        }
      });
    });
    container.querySelectorAll<HTMLButtonElement>('[data-cancel-challenge]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const matchId = btn.dataset.cancelChallenge;
        if (matchId) {
          callbacks.onCancelChallenge(snap.id, matchId);
        }
      });
    });
    container
      .querySelector('[data-testid="comp-simulate-bots-btn"]')
      ?.addEventListener('click', () => {
        callbacks.onSimulateBotRound(snap.id);
      });

    container
      .querySelector('[data-testid="comp-toggle-edit-bots-btn"]')
      ?.addEventListener('click', () => {
        callbacks.onToggleEditingLeagueBots(!state.editingLeagueBots);
      });
    container.querySelector('[data-testid="comp-save-bots-btn"]')?.addEventListener('click', () => {
      callbacks.onSaveLeagueBots(snap.id);
    });
    container
      .querySelector('[data-testid="comp-cancel-edit-bots-btn"]')
      ?.addEventListener('click', () => {
        callbacks.onToggleEditingLeagueBots(false);
      });

    if (
      (snap.status === 'WAITING' && state.editingLeagueBots) ||
      (snap.status === 'ACTIVE' && state.selectedLeagueTab === 'bots')
    ) {
      bindPickerListeners(true);
    }
    return;
  }

  // Hub listeners
  const nickInput = container.querySelector<HTMLInputElement>('[data-testid="online-name-input"]');
  nickInput?.addEventListener('input', () => {
    callbacks.onChangePlayerName(nickInput.value);
  });

  container.querySelector('[data-testid="comp-tab-create"]')?.addEventListener('click', () => {
    callbacks.onSelectSubTab('create');
  });
  container.querySelector('[data-testid="comp-tab-join"]')?.addEventListener('click', () => {
    callbacks.onSelectSubTab('join');
  });

  if (state.subTab === 'create') {
    const nameInput = container.querySelector<HTMLInputElement>('[data-testid="comp-name-input"]');
    nameInput?.addEventListener('input', () => {
      if (state.section === 'tournament') {
        callbacks.onChangeTournamentDraft({ name: nameInput.value });
      } else {
        callbacks.onChangeLeagueDraft({ name: nameInput.value });
      }
    });

    bindFormatSelectorListeners(
      container,
      (patch) => {
        if (state.section === 'tournament') {
          callbacks.onChangeTournamentDraft(patch);
        } else {
          callbacks.onChangeLeagueDraft(patch);
        }
      },
      {
        target15: 'comp-target-15',
        target30: 'comp-target-30',
        florOff: 'comp-flor-off',
        florOn: 'comp-flor-on',
      },
    );

    if (state.section === 'tournament') {
      ([4, 8, 16] as const).forEach((sz) => {
        container
          .querySelector(`[data-testid="online-tourn-size-${sz}"]`)
          ?.addEventListener('click', () => {
            callbacks.onChangeTournamentDraft({ size: sz });
          });
      });
      container
        .querySelector('[data-testid="comp-create-tournament-btn"]')
        ?.addEventListener('click', () => {
          callbacks.onCreateTournament();
        });
    } else {
      container
        .querySelector('[data-testid="online-league-format-elo"]')
        ?.addEventListener('click', () => {
          callbacks.onChangeLeagueDraft({ format: 'elo' });
        });
      container
        .querySelector('[data-testid="online-league-format-rr"]')
        ?.addEventListener('click', () => {
          callbacks.onChangeLeagueDraft({ format: 'round_robin' });
        });
      container.querySelector('[data-testid="league-bots-none"]')?.addEventListener('click', () => {
        callbacks.onChangeLeagueDraft({ botsMode: 'none' });
      });
      container
        .querySelector('[data-testid="league-bots-suggested"]')
        ?.addEventListener('click', () => {
          callbacks.onChangeLeagueDraft({ botsMode: 'suggested' });
        });
      container
        .querySelector('[data-testid="league-bots-custom"]')
        ?.addEventListener('click', () => {
          callbacks.onChangeLeagueDraft({ botsMode: 'custom' });
        });
      if (state.leagueDraft.botsMode === 'custom') {
        bindPickerListeners(false);
      }
      container
        .querySelector('[data-testid="comp-create-league-btn"]')
        ?.addEventListener('click', () => {
          callbacks.onCreateLeague();
        });
    }
  } else {
    const codeInput = container.querySelector<HTMLInputElement>('[data-testid="comp-join-code-input"]');
    const joinBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="comp-join-submit-btn"]',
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
          callbacks.onJoinCompetition(cleaned);
        }
      }
    });
    joinBtn?.addEventListener('click', () => {
      callbacks.onJoinCompetition();
    });
  }

  container.querySelectorAll<HTMLButtonElement>('[data-comp-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const compId = btn.dataset.compId;
      const summary = state.myCompetitions.find((c) => c.id === compId);
      if (summary) {
        callbacks.onOpenCompetitionSummary(summary);
      }
    });
  });
}
