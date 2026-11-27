import { Card, FaltaEnvidoMode, RulesConfig } from '../engine/index.js';
import {
  DIFFICULTY_ORDER,
  DIFFICULTY_SPECS,
  PERSONALITY_ORDER,
  PERSONALITY_SPECS,
} from '../ai/index.js';
import { BotSpeed, DifficultyId, PersonalityId } from '../ai/types.js';
import { PwaUiState } from '../pwa/register-sw.js';
import { ActiveMatchSnapshot } from '../storage/index.js';
import { renderCardSvg } from './card-svg.js';
import { renderOfflineBadge } from './pwa-ui.js';
import { UiSettings } from './types.js';

export interface SetupCallbacks {
  readonly onUpdateConfig: (patch: Partial<RulesConfig>) => void;
  readonly onChangeSpeed: (speed: BotSpeed) => void;
  readonly onChangeDifficulty: (difficulty: DifficultyId) => void;
  readonly onChangePersonality: (personality: PersonalityId) => void;
  readonly onToggleHighContrast: () => void;
  readonly onToggleSound: (enabled: boolean) => void;
  readonly onOpenHelp: () => void;
  readonly onOpenStats: () => void;
  readonly onPromptInstall: () => void;
  readonly onOpenIosInstall: () => void;
  readonly onResumeMatch: () => void;
  readonly onStartMatch: () => void;
}

const HERO_CARDS: readonly Card[] = [
  { id: '1_basto', suit: 'basto', rank: 1 },
  { id: '1_espada', suit: 'espada', rank: 1 },
  { id: '7_espada', suit: 'espada', rank: 7 },
];

const FALTA_MODES: readonly { readonly value: FaltaEnvidoMode; readonly label: string }[] = [
  { value: 'estandar_malas_partido', label: 'Estándar (Malas = partido)' },
  { value: 'siempre_al_puntero', label: 'Siempre al puntero' },
  { value: 'dos_faltas_litoral', label: 'Dos faltas (Litoral)' },
];

export function renderSetupView(
  container: HTMLElement,
  config: RulesConfig,
  settings: UiSettings,
  pausedMatch: ActiveMatchSnapshot | null,
  pwaState: PwaUiState,
  callbacks: SetupCallbacks,
): void {
  const heroFanHtml = HERO_CARDS.map(
    (card, i) => `<div class="hero-card hero-card-${i}">${renderCardSvg(card)}</div>`,
  ).join('');

  const faltaOptions = FALTA_MODES.map(
    (m) =>
      `<option value="${m.value}" ${config.faltaEnvidoMode === m.value ? 'selected' : ''}>${m.label}</option>`,
  ).join('');

  const difficultyOptions = DIFFICULTY_ORDER.map((id) => {
    const spec = DIFFICULTY_SPECS[id];
    return `<option value="${id}" ${settings.difficulty === id ? 'selected' : ''}>${spec.name}</option>`;
  }).join('');
  const activeDiffDesc = DIFFICULTY_SPECS[settings.difficulty].description;

  const personalityOptions = PERSONALITY_ORDER.map((id) => {
    const spec = PERSONALITY_SPECS[id];
    return `<option value="${id}" ${settings.personality === id ? 'selected' : ''}>${spec.name}</option>`;
  }).join('');
  const activePersDesc = PERSONALITY_SPECS[settings.personality].description;

  const resumeBlock = pausedMatch
    ? `
      <div class="resume-banner" data-testid="resume-banner">
        <div class="resume-banner-meta">
          Partida pausada · Mano ${pausedMatch.matchState.handNumber} · ${DIFFICULTY_SPECS[pausedMatch.rival.difficulty].shortLabel}
        </div>
        <button type="button" class="btn btn-cta btn-resume" data-testid="resume-match-btn">
          Reanudar partida (Vos ${pausedMatch.matchState.teams[0].score} – IA ${pausedMatch.matchState.teams[1].score})
        </button>
      </div>
    `
    : '';

  const startButtonLabel = pausedMatch ? 'Nueva partida' : 'Jugar ahora';
  const startButtonClass = pausedMatch ? 'btn btn-secondary btn-new-match' : 'btn btn-cta';
  const offlineBadgeHtml = renderOfflineBadge(pwaState.isOffline);
  const installButtonHtml = pwaState.canPromptInstall
    ? `<button type="button" class="btn btn-secondary" data-testid="install-app-btn">Instalar app</button>`
    : pwaState.platform.canShowIosGuide
      ? `<button type="button" class="btn btn-secondary" data-testid="ios-install-btn">Instalar en iPhone / iPad</button>`
      : '';

  container.innerHTML = `
    <main class="setup-screen" data-testid="setup-screen">
      <div class="setup-card">
        <header class="setup-top-bar">
          <span class="setup-edition-tag">Edición Criolla · Sin Anuncios ${offlineBadgeHtml}</span>
          <div class="setup-header-actions">
            <button
              type="button"
              class="icon-btn ${settings.highContrast ? 'is-active' : ''}"
              aria-label="Alternar alto contraste"
              aria-pressed="${settings.highContrast ? 'true' : 'false'}"
              data-testid="setup-contrast-btn"
              title="Alto contraste"
            >◐</button>
            <button
              type="button"
              class="icon-btn"
              aria-label="Ayuda y reglamento"
              data-testid="help-btn"
              title="Ayuda (H)"
            >?</button>
          </div>
        </header>

        <section class="setup-hero" aria-label="Truco Argentino">
          <div class="setup-hero-fan" aria-hidden="true">${heroFanHtml}</div>
          <div class="setup-hero-titles">
            <h1>Truco Argentino</h1>
            <p class="setup-subtitle">Mano a mano · Reglamento ASART</p>
          </div>
        </section>

        ${resumeBlock}

        <form class="setup-form" data-testid="setup-form">
          <div class="setup-quick-grid">
            <fieldset class="setup-field">
              <legend>Puntaje objetivo</legend>
              <div class="segmented" role="group" aria-label="Puntaje objetivo">
                <button
                  type="button"
                  class="seg-btn ${config.targetScore === 15 ? 'is-selected' : ''}"
                  data-testid="target-15"
                  aria-pressed="${config.targetScore === 15 ? 'true' : 'false'}"
                >15 puntos</button>
                <button
                  type="button"
                  class="seg-btn ${config.targetScore === 30 ? 'is-selected' : ''}"
                  data-testid="target-30"
                  aria-pressed="${config.targetScore === 30 ? 'true' : 'false'}"
                >30 puntos</button>
              </div>
            </fieldset>

            <fieldset class="setup-field">
              <legend>Modalidad de Flor</legend>
              <div class="segmented" role="group" aria-label="Modalidad de Flor">
                <button
                  type="button"
                  class="seg-btn ${!config.withFlor ? 'is-selected' : ''}"
                  data-testid="flor-off"
                  aria-pressed="${!config.withFlor ? 'true' : 'false'}"
                >Sin Flor</button>
                <button
                  type="button"
                  class="seg-btn ${config.withFlor ? 'is-selected' : ''}"
                  data-testid="flor-on"
                  aria-pressed="${config.withFlor ? 'true' : 'false'}"
                >Con Flor</button>
              </div>
            </fieldset>
          </div>

          <div class="setup-ai-grid">
            <div class="setup-field">
              <label for="difficulty-select">Dificultad de la IA</label>
              <select
                id="difficulty-select"
                class="setup-select"
                data-testid="difficulty-select"
              >
                ${difficultyOptions}
              </select>
              <span class="field-hint" data-testid="difficulty-desc">${activeDiffDesc}</span>
            </div>

            <div class="setup-field">
              <label for="personality-select">Personalidad</label>
              <select
                id="personality-select"
                class="setup-select"
                data-testid="personality-select"
              >
                ${personalityOptions}
              </select>
              <span class="field-hint" data-testid="personality-desc">${activePersDesc}</span>
            </div>
          </div>

          <div class="setup-ai-grid">
            <fieldset class="setup-field">
              <legend>Velocidad de la IA</legend>
              <div class="segmented" role="group" aria-label="Velocidad de la IA">
                <button
                  type="button"
                  class="seg-btn ${settings.speed === 'normal' ? 'is-selected' : ''}"
                  data-testid="speed-normal"
                  aria-pressed="${settings.speed === 'normal' ? 'true' : 'false'}"
                >Normal</button>
                <button
                  type="button"
                  class="seg-btn ${settings.speed === 'fast' ? 'is-selected' : ''}"
                  data-testid="speed-fast"
                  aria-pressed="${settings.speed === 'fast' ? 'true' : 'false'}"
                >Rápida</button>
              </div>
            </fieldset>

            <fieldset class="setup-field">
              <legend>Sonido</legend>
              <div class="segmented" role="group" aria-label="Sonido del juego">
                <button
                  type="button"
                  class="seg-btn ${settings.soundEnabled ? 'is-selected' : ''}"
                  data-testid="setup-sound-on"
                  aria-pressed="${settings.soundEnabled ? 'true' : 'false'}"
                >Activado</button>
                <button
                  type="button"
                  class="seg-btn ${!settings.soundEnabled ? 'is-selected' : ''}"
                  data-testid="setup-sound-off"
                  aria-pressed="${!settings.soundEnabled ? 'true' : 'false'}"
                >Silenciado</button>
              </div>
            </fieldset>
          </div>

          <details class="rules-accordion">
            <summary>Reglas avanzadas de la mesa</summary>
            <div class="rules-accordion-body">
              <div class="setup-field">
                <label for="falta-envido-select">Falta Envido</label>
                <select
                  id="falta-envido-select"
                  class="setup-select"
                  data-testid="falta-mode-select"
                  ${config.targetScore === 15 ? 'disabled' : ''}
                >
                  ${faltaOptions}
                </select>
                ${
                  config.targetScore === 15
                    ? '<span class="field-hint">A 15 puntos la Falta siempre vale lo que le falta al puntero.</span>'
                    : ''
                }
              </div>

              <fieldset class="setup-field">
                <legend>Mazo en 1.ª vale 2</legend>
                <div class="segmented" role="group" aria-label="Mazo en primera vale 2">
                  <button
                    type="button"
                    class="seg-btn ${config.mazoPrimeraValeDos ? 'is-selected' : ''}"
                    data-testid="mazo2-on"
                    aria-pressed="${config.mazoPrimeraValeDos ? 'true' : 'false'}"
                  >Sí (2 pts)</button>
                  <button
                    type="button"
                    class="seg-btn ${!config.mazoPrimeraValeDos ? 'is-selected' : ''}"
                    data-testid="mazo2-off"
                    aria-pressed="${!config.mazoPrimeraValeDos ? 'true' : 'false'}"
                  >No (1 pt)</button>
                </div>
              </fieldset>
            </div>
          </details>

          <div class="setup-footer-actions">
            <button type="submit" class="${startButtonClass}" data-testid="start-match-btn">
              ${startButtonLabel}
            </button>
            <div class="setup-secondary-row">
              ${installButtonHtml}
              <button type="button" class="btn btn-secondary" data-testid="open-stats-btn">
                Estadísticas y respaldo
              </button>
            </div>
          </div>
        </form>
      </div>
    </main>
  `;

  container.querySelector('[data-testid="setup-contrast-btn"]')?.addEventListener('click', () => {
    callbacks.onToggleHighContrast();
  });
  container.querySelector('[data-testid="help-btn"]')?.addEventListener('click', () => {
    callbacks.onOpenHelp();
  });
  container.querySelector('[data-testid="resume-match-btn"]')?.addEventListener('click', () => {
    callbacks.onResumeMatch();
  });
  container.querySelector('[data-testid="install-app-btn"]')?.addEventListener('click', () => {
    callbacks.onPromptInstall();
  });
  container.querySelector('[data-testid="ios-install-btn"]')?.addEventListener('click', () => {
    callbacks.onOpenIosInstall();
  });
  container.querySelector('[data-testid="open-stats-btn"]')?.addEventListener('click', () => {
    callbacks.onOpenStats();
  });

  container.querySelector('[data-testid="target-15"]')?.addEventListener('click', () => {
    callbacks.onUpdateConfig({ targetScore: 15 });
  });
  container.querySelector('[data-testid="target-30"]')?.addEventListener('click', () => {
    callbacks.onUpdateConfig({ targetScore: 30 });
  });

  container.querySelector('[data-testid="flor-off"]')?.addEventListener('click', () => {
    callbacks.onUpdateConfig({ withFlor: false });
  });
  container.querySelector('[data-testid="flor-on"]')?.addEventListener('click', () => {
    callbacks.onUpdateConfig({ withFlor: true });
  });

  container
    .querySelector<HTMLSelectElement>('[data-testid="falta-mode-select"]')
    ?.addEventListener('change', (e) => {
      const val = (e.currentTarget as HTMLSelectElement).value as FaltaEnvidoMode;
      callbacks.onUpdateConfig({ faltaEnvidoMode: val });
    });

  container.querySelector('[data-testid="mazo2-on"]')?.addEventListener('click', () => {
    callbacks.onUpdateConfig({ mazoPrimeraValeDos: true });
  });
  container.querySelector('[data-testid="mazo2-off"]')?.addEventListener('click', () => {
    callbacks.onUpdateConfig({ mazoPrimeraValeDos: false });
  });

  container
    .querySelector<HTMLSelectElement>('[data-testid="difficulty-select"]')
    ?.addEventListener('change', (e) => {
      const val = (e.currentTarget as HTMLSelectElement).value as DifficultyId;
      callbacks.onChangeDifficulty(val);
    });

  container
    .querySelector<HTMLSelectElement>('[data-testid="personality-select"]')
    ?.addEventListener('change', (e) => {
      const val = (e.currentTarget as HTMLSelectElement).value as PersonalityId;
      callbacks.onChangePersonality(val);
    });

  container.querySelector('[data-testid="speed-normal"]')?.addEventListener('click', () => {
    callbacks.onChangeSpeed('normal');
  });
  container.querySelector('[data-testid="speed-fast"]')?.addEventListener('click', () => {
    callbacks.onChangeSpeed('fast');
  });

  container.querySelector('[data-testid="setup-sound-on"]')?.addEventListener('click', () => {
    callbacks.onToggleSound(true);
  });
  container.querySelector('[data-testid="setup-sound-off"]')?.addEventListener('click', () => {
    callbacks.onToggleSound(false);
  });

  container.querySelector('[data-testid="setup-form"]')?.addEventListener('submit', (e) => {
    e.preventDefault();
    callbacks.onStartMatch();
  });
}
