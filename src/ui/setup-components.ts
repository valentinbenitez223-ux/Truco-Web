import { DivisionSpec } from '../competition/index.js';
import { renderOfflineBadge } from './pwa-ui.js';
import { SetupTab } from './types.js';

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderStatsIconSvg(): string {
  return `
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M4 20h16"></path>
      <rect x="6" y="12" width="3" height="5" rx="0.8"></rect>
      <rect x="11" y="7" width="3" height="10" rx="0.8"></rect>
      <rect x="16" y="4" width="3" height="13" rx="0.8"></rect>
    </svg>
  `;
}

export function renderGearIconSvg(): string {
  return `
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3"></circle>
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.79 1.02 1.44 1.08H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
    </svg>
  `;
}

function renderPencilIconSvg(): string {
  return `
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M12 20h9"></path>
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"></path>
    </svg>
  `;
}

function renderScorerIconSvg(): string {
  return `
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <line x1="6" y1="5" x2="6" y2="19"></line>
      <line x1="12" y1="5" x2="12" y2="19"></line>
      <line x1="18" y1="5" x2="18" y2="19"></line>
      <line x1="3" y1="9" x2="21" y2="15"></line>
    </svg>
  `;
}

function renderLearnIconSvg(): string {
  return `
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"></path>
      <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"></path>
    </svg>
  `;
}

export interface SharedHeaderParams {
  readonly playerName: string;
  readonly humanElo: number;
  readonly humanDivision: DivisionSpec;
  readonly activeTab: SetupTab;
  readonly isOffline: boolean;
  readonly hasLiveTournament: boolean;
}

export function renderSetupSharedHeader(params: SharedHeaderParams): string {
  const { playerName, humanElo, humanDivision, activeTab, isOffline, hasLiveTournament } = params;
  const offlineBadgeHtml = renderOfflineBadge(isOffline);

  return `
    <header class="setup-sticky-header" data-testid="setup-shared-header">
      <div class="setup-header-inner">
        <div class="setup-header-top">
          <div class="header-profile-box" data-testid="setup-profile-pill">
            <div class="header-name-row">
              <label for="player-name-input" class="sr-only">Tu apodo</label>
              <input
                id="player-name-input"
                type="text"
                maxlength="24"
                class="player-name-input is-header-input"
                data-testid="player-name-input"
                value="${escapeHtml(playerName)}"
                aria-label="Nombre de jugador"
                placeholder="Tu apodo"
              />
              <button
                type="button"
                class="nick-edit-btn"
                data-testid="edit-player-name-btn"
                aria-label="Editar apodo"
                title="Editar apodo"
              >${renderPencilIconSvg()}</button>
            </div>
            <div class="header-profile-meta">
              <span class="header-elo-val" data-testid="ranked-player-elo">${humanElo} Elo</span>
              <span class="div-pill div-${humanDivision.id}" data-testid="ranked-player-division">${humanDivision.badgeSymbol} ${humanDivision.name}</span>
              ${offlineBadgeHtml}
            </div>
          </div>

          <div class="setup-header-actions">
            <button
              type="button"
              class="icon-btn"
              aria-label="Estadísticas y respaldo"
              data-testid="open-stats-btn"
              title="Estadísticas y respaldo"
            >${renderStatsIconSvg()}</button>
            <button
              type="button"
              class="icon-btn"
              aria-label="Configuración"
              data-testid="setup-settings-btn"
              title="Configuración"
            >${renderGearIconSvg()}</button>
          </div>
        </div>

        <div class="setup-secondary-bar">
          <div class="setup-brand-mark">
            <h1 class="setup-brand-title">Truco Argentino</h1>
          </div>
          <div class="setup-secondary-tools" aria-label="Herramientas y aprendizaje">
            <button type="button" class="secondary-tool-btn" data-testid="open-scorer-btn">
              ${renderScorerIconSvg()}
              <span>Anotador</span>
            </button>
            <button type="button" class="secondary-tool-btn" data-testid="open-learn-btn">
              ${renderLearnIconSvg()}
              <span>Aprender</span>
            </button>
          </div>
        </div>

        <nav class="setup-mode-tabs" role="tablist" aria-label="Modos de juego">
          <button
            type="button"
            role="tab"
            class="mode-tab-btn ${activeTab === 'quick' ? 'is-active' : ''}"
            data-testid="nav-mode-quick"
            aria-selected="${activeTab === 'quick' ? 'true' : 'false'}"
          >
            <span class="tab-text-full">Partida Rápida</span>
            <span class="tab-text-short">Rápida</span>
          </button>
          <button
            type="button"
            role="tab"
            class="mode-tab-btn ${activeTab === 'ranked' ? 'is-active' : ''}"
            data-testid="nav-mode-ranked"
            aria-selected="${activeTab === 'ranked' ? 'true' : 'false'}"
          >Ranking</button>
          <button
            type="button"
            role="tab"
            class="mode-tab-btn ${activeTab === 'tournaments' ? 'is-active' : ''}"
            data-testid="nav-mode-tournaments"
            aria-selected="${activeTab === 'tournaments' ? 'true' : 'false'}"
          >Torneos${hasLiveTournament ? ' <span class="tab-dot" aria-hidden="true"></span>' : ''}</button>
        </nav>
      </div>
    </header>
  `;
}

export function renderFormatSelectors(targetScore: 15 | 30, withFlor: boolean): string {
  return `
    <div class="format-selectors-grid">
      <fieldset class="setup-field">
        <legend>Puntaje</legend>
        <div class="segmented" role="group" aria-label="Puntaje objetivo">
          <button
            type="button"
            class="seg-btn ${targetScore === 15 ? 'is-selected' : ''}"
            data-testid="target-15"
            aria-label="15 puntos"
            aria-pressed="${targetScore === 15 ? 'true' : 'false'}"
          >15</button>
          <button
            type="button"
            class="seg-btn ${targetScore === 30 ? 'is-selected' : ''}"
            data-testid="target-30"
            aria-label="30 puntos"
            aria-pressed="${targetScore === 30 ? 'true' : 'false'}"
          >30</button>
        </div>
      </fieldset>

      <fieldset class="setup-field">
        <legend>Flor</legend>
        <div class="segmented" role="group" aria-label="Modalidad de Flor">
          <button
            type="button"
            class="seg-btn ${!withFlor ? 'is-selected' : ''}"
            data-testid="flor-off"
            aria-label="Sin Flor"
            aria-pressed="${!withFlor ? 'true' : 'false'}"
          >Sin</button>
          <button
            type="button"
            class="seg-btn ${withFlor ? 'is-selected' : ''}"
            data-testid="flor-on"
            aria-label="Con Flor"
            aria-pressed="${withFlor ? 'true' : 'false'}"
          >Con</button>
        </div>
      </fieldset>
    </div>
  `;
}

export function bindFormatSelectorListeners(
  container: HTMLElement,
  onUpdate: (patch: { targetScore?: 15 | 30; withFlor?: boolean }) => void,
): void {
  container.querySelector('[data-testid="target-15"]')?.addEventListener('click', () => {
    onUpdate({ targetScore: 15 });
  });
  container.querySelector('[data-testid="target-30"]')?.addEventListener('click', () => {
    onUpdate({ targetScore: 30 });
  });
  container.querySelector('[data-testid="flor-off"]')?.addEventListener('click', () => {
    onUpdate({ withFlor: false });
  });
  container.querySelector('[data-testid="flor-on"]')?.addEventListener('click', () => {
    onUpdate({ withFlor: true });
  });
}
