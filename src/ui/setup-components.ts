import { isPersonalityId } from '../ai/public-meta.js';
import { DivisionSpec } from '../competition/index.js';
import { escapeHtml } from './html-escape.js';
import { renderOfflineBadge } from './pwa-ui.js';
import { QuickPersonalityMode } from './types.js';

export const QUICK_PERSONALITY_STORAGE_KEY = 'truco_quick_personality';

export function readQuickPersonalityPreference(): QuickPersonalityMode {
  try {
    if (typeof localStorage === 'undefined') {
      return 'aleatoria';
    }
    const raw = localStorage.getItem(QUICK_PERSONALITY_STORAGE_KEY);
    if (!raw || raw === 'aleatoria') {
      return 'aleatoria';
    }
    return isPersonalityId(raw) ? raw : 'aleatoria';
  } catch {
    return 'aleatoria';
  }
}

export function writeQuickPersonalityPreference(mode: QuickPersonalityMode): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(QUICK_PERSONALITY_STORAGE_KEY, mode);
    }
  } catch {
    // Ignore storage quota or private mode errors cleanly
  }
}

export const ROGUELIKE_RUN_STORAGE_KEY = 'truco_roguelike_run';

export function readActiveRoguelikeMesa(): number | null {
  try {
    if (typeof localStorage === 'undefined') {
      return null;
    }
    const raw = localStorage.getItem(ROGUELIKE_RUN_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    const obj = parsed as Record<string, unknown>;
    const phase = obj.phase;
    if (phase === 'RUN_WON' || phase === 'RUN_LOST') {
      return null;
    }
    const stage = obj.stage;
    if (typeof stage !== 'object' || stage === null || Array.isArray(stage)) {
      return null;
    }
    const def = (stage as Record<string, unknown>).definition;
    if (typeof def !== 'object' || def === null || Array.isArray(def)) {
      return null;
    }
    const mesa = (def as Record<string, unknown>).mesa;
    if (typeof mesa === 'number' && Number.isInteger(mesa) && mesa >= 1 && mesa <= 6) {
      return mesa;
    }
    return null;
  } catch {
    return null;
  }
}

export function renderStatsIconSvg(): string {
  return `
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M4 20h16"></path>
      <rect x="6" y="12" width="3" height="5" rx="0.8"></rect>
      <rect x="11" y="7" width="3" height="10" rx="0.8"></rect>
      <rect x="16" y="4" width="3" height="13" rx="0.8"></rect>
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

export interface MenuTopBarParams {
  readonly playerName: string;
  readonly humanElo: number;
  readonly humanDivision: DivisionSpec;
  readonly isOffline: boolean;
}

export function renderMenuTopBar(params: MenuTopBarParams): string {
  const { playerName, humanElo, humanDivision, isOffline } = params;
  const offlineBadgeHtml = renderOfflineBadge(isOffline);
  const nameCh = Math.max(4, Math.min(24, playerName.trim().length + 1));

  return `
    <header class="menu-top-bar" data-testid="setup-shared-header">
      <div class="header-profile-box menu-profile-pill" data-testid="setup-profile-pill">
        <div class="header-name-row">
          <label for="player-name-input" class="sr-only">Tu apodo</label>
          <input
            id="player-name-input"
            type="text"
            maxlength="24"
            class="player-name-input is-header-input"
            data-testid="player-name-input"
            style="--name-ch:${nameCh}"
            value="${escapeHtml(playerName)}"
            aria-label="Nombre de jugador"
            placeholder="Tu apodo"
            autocomplete="nickname"
            enterkeyhint="done"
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
          <button
            type="button"
            class="div-pill div-${humanDivision.id} menu-rank-pill-btn"
            data-testid="menu-rank-badge"
            aria-label="Ver rango ${humanDivision.name} en Academia"
            title="Ver rangos en Academia"
          >${humanDivision.badgeSymbol} ${humanDivision.name}</button>
          ${offlineBadgeHtml}
        </div>
      </div>

      <button
        type="button"
        class="icon-btn menu-stats-btn"
        aria-label="Estadísticas y respaldo"
        data-testid="open-stats-btn"
        title="Estadísticas y respaldo"
      >${renderStatsIconSvg()}</button>
    </header>
  `;
}

export function renderSubscreenHeader(
  title: string,
  backTestId: string,
  rightHtml = '',
): string {
  return `
    <header class="subscreen-header" data-testid="subscreen-header">
      <div class="subscreen-header-inner">
        <button type="button" class="btn btn-secondary subscreen-back-btn" data-testid="${backTestId}">
          ← Volver
        </button>
        <h1 class="subscreen-title">${escapeHtml(title)}</h1>
        <div class="subscreen-header-right">${rightHtml}</div>
      </div>
    </header>
  `;
}

export function renderReadOnlyRulesBadge(
  targetScore: 15 | 30,
  withFlor: boolean,
  testId: string,
): string {
  const florLabel = withFlor ? 'Con Flor' : 'Sin Flor';
  return `
    <button
      type="button"
      class="rules-readonly-badge"
      data-testid="${testId}"
      aria-label="Reglas activas: ${targetScore} puntos, ${florLabel}. Tocar para cambiar en Ajustes"
    >
      <span>${targetScore} pts · ${florLabel}</span>
      <span class="rules-badge-action">Ajustes ⚙</span>
    </button>
  `;
}

export function renderFormatSelectors(
  targetScore: 15 | 30,
  withFlor: boolean,
  testIds: {
    readonly target15?: string;
    readonly target30?: string;
    readonly florOff?: string;
    readonly florOn?: string;
  } = {},
): string {
  const t15 = testIds.target15 ?? 'target-15';
  const t30 = testIds.target30 ?? 'target-30';
  const fOff = testIds.florOff ?? 'flor-off';
  const fOn = testIds.florOn ?? 'flor-on';

  return `
    <div class="format-selectors-grid">
      <fieldset class="setup-field">
        <legend>Puntaje</legend>
        <div class="segmented" role="group" aria-label="Puntaje objetivo">
          <button
            type="button"
            class="seg-btn ${targetScore === 15 ? 'is-selected' : ''}"
            data-testid="${t15}"
            aria-label="15 puntos"
            aria-pressed="${targetScore === 15 ? 'true' : 'false'}"
          >15</button>
          <button
            type="button"
            class="seg-btn ${targetScore === 30 ? 'is-selected' : ''}"
            data-testid="${t30}"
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
            data-testid="${fOff}"
            aria-label="Sin Flor"
            aria-pressed="${!withFlor ? 'true' : 'false'}"
          >Sin</button>
          <button
            type="button"
            class="seg-btn ${withFlor ? 'is-selected' : ''}"
            data-testid="${fOn}"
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
  testIds: {
    readonly target15?: string;
    readonly target30?: string;
    readonly florOff?: string;
    readonly florOn?: string;
  } = {},
): void {
  const t15 = testIds.target15 ?? 'target-15';
  const t30 = testIds.target30 ?? 'target-30';
  const fOff = testIds.florOff ?? 'flor-off';
  const fOn = testIds.florOn ?? 'flor-on';

  container.querySelector(`[data-testid="${t15}"]`)?.addEventListener('click', () => {
    onUpdate({ targetScore: 15 });
  });
  container.querySelector(`[data-testid="${t30}"]`)?.addEventListener('click', () => {
    onUpdate({ targetScore: 30 });
  });
  container.querySelector(`[data-testid="${fOff}"]`)?.addEventListener('click', () => {
    onUpdate({ withFlor: false });
  });
  container.querySelector(`[data-testid="${fOn}"]`)?.addEventListener('click', () => {
    onUpdate({ withFlor: true });
  });
}
