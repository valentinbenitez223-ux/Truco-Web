import { Card, FaltaEnvidoMode, RulesConfig } from '../engine/index.js';
import {
  DIFFICULTY_ORDER,
  DIFFICULTY_SPECS,
  PERSONALITY_ORDER,
  PERSONALITY_SPECS,
} from '../ai/index.js';
import { BotSpeed, DifficultyId, PersonalityId } from '../ai/types.js';
import {
  getDivisionForElo,
  getHumanParticipant,
  getParticipantById,
  getParticipantRank,
  getSortedStandings,
  getTournamentRewardPreview,
  LeagueState,
  TournamentSize,
  TournamentState,
} from '../competition/index.js';
import { PwaUiState } from '../pwa/register-sw.js';
import { ActiveMatchSnapshot } from '../storage/index.js';
import { renderCardSvg } from './card-svg.js';
import { renderOfflineBadge } from './pwa-ui.js';
import { SetupTab, UiSettings } from './types.js';

export interface TournamentDraftConfig {
  readonly size: TournamentSize;
  readonly targetScore: 15 | 30;
  readonly withFlor: boolean;
}

export interface SetupCallbacks {
  readonly onChangeTab: (tab: SetupTab) => void;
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
  readonly onChangePlayerName: (name: string) => void;
  readonly onStartRankedMatch: () => void;
  readonly onUpdateTournamentDraft: (patch: Partial<TournamentDraftConfig>) => void;
  readonly onStartTournament: () => void;
  readonly onContinueTournament: () => void;
  readonly onDiscardTournament: () => void;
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

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderDeltaChip(delta: number): string {
  if (delta > 0) {
    return `<span class="elo-delta is-up">▲ +${delta}</span>`;
  }
  if (delta < 0) {
    return `<span class="elo-delta is-down">▼ ${delta}</span>`;
  }
  return '<span class="elo-delta is-flat">–</span>';
}

function renderQuickTabBody(
  config: RulesConfig,
  settings: UiSettings,
  pausedMatch: ActiveMatchSnapshot | null,
): string {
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

  const startButtonLabel = pausedMatch ? 'Nueva partida rápida' : 'Jugar ahora';
  const startButtonClass = pausedMatch ? 'btn btn-secondary btn-new-match' : 'btn btn-cta';

  return `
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

          <fieldset class="setup-field">
            <legend>Permitir cantar sobre un 4 en 3.ª</legend>
            <div class="segmented" role="group" aria-label="Permitir cantar sobre un 4 en tercera">
              <button
                type="button"
                class="seg-btn ${!config.allowTrucoOnFourInThird ? 'is-selected' : ''}"
                data-testid="four3-off"
                aria-pressed="${!config.allowTrucoOnFourInThird ? 'true' : 'false'}"
              >No (clásico)</button>
              <button
                type="button"
                class="seg-btn ${config.allowTrucoOnFourInThird ? 'is-selected' : ''}"
                data-testid="four3-on"
                aria-pressed="${config.allowTrucoOnFourInThird ? 'true' : 'false'}"
              >Sí (libre)</button>
            </div>
          </fieldset>
        </div>
      </details>

      <div class="setup-footer-actions">
        <button type="submit" class="${startButtonClass}" data-testid="start-match-btn">
          ${startButtonLabel}
        </button>
      </div>
    </form>
  `;
}

function renderRankedTabBody(league: LeagueState, config: RulesConfig): string {
  const human = getHumanParticipant(league);
  const div = getDivisionForElo(human.elo);
  const rank = getParticipantRank(league, human.playerId);
  const rival =
    getParticipantById(league, league.nextOpponentId) ??
    league.participants.find((p) => !p.isHuman)!;
  const rivalDiv = getDivisionForElo(rival.elo);
  const rivalDiff = rival.botConfig
    ? DIFFICULTY_SPECS[rival.botConfig.difficulty].shortLabel
    : 'IA';
  const rivalPers = rival.botConfig
    ? PERSONALITY_SPECS[rival.botConfig.personality].name
    : 'Equilibrado';

  const standings = getSortedStandings(league);
  const rowsHtml = standings
    .map((p, idx) => {
      const pDiv = getDivisionForElo(p.elo);
      const rowClass = p.isHuman ? 'is-human-row' : '';
      const rowTestId = p.isHuman ? 'data-testid="standings-human-row"' : '';
      const cups = p.tournamentsWon > 0 ? `<span class="cup-tag" title="Torneos ganados">🏆${p.tournamentsWon}</span>` : '';
      return `
        <tr class="${rowClass}" ${rowTestId}>
          <td class="col-pos">${idx + 1}</td>
          <td class="col-name">${escapeHtml(p.displayName)} ${cups}</td>
          <td class="col-div"><span class="div-pill div-${pDiv.id}">${pDiv.badgeSymbol} ${pDiv.name}</span></td>
          <td class="col-rec">${p.wins}–${p.losses}</td>
          <td class="col-elo"><strong>${p.elo}</strong> ${renderDeltaChip(p.lastEloDelta)}</td>
        </tr>
      `;
    })
    .join('');

  return `
    <section class="ranked-panel" data-testid="ranked-panel">
      <div class="player-profile-card">
        <div class="profile-top-row">
          <div class="profile-name-field">
            <label for="player-name-input" class="profile-field-label">Tu apodo</label>
            <input
              id="player-name-input"
              type="text"
              maxlength="24"
              class="player-name-input"
              data-testid="player-name-input"
              value="${escapeHtml(league.humanDisplayName)}"
              aria-label="Nombre de jugador"
            />
          </div>
          <div class="profile-elo-box">
            <span class="div-pill is-lg div-${div.id}" data-testid="ranked-player-division">${div.badgeSymbol} ${div.name}</span>
            <div class="profile-elo-num" data-testid="ranked-player-elo">${human.elo} Elo</div>
          </div>
        </div>
        <div class="profile-metrics-row">
          <span>Puesto: <strong data-testid="ranked-player-pos">#${rank} / 32</strong></span>
          <span>Máx: <strong>${human.peakElo}</strong></span>
          <span>Récord: <strong>${human.wins}G – ${human.losses}P</strong></span>
          <span>Copas: <strong>${human.tournamentsWon}</strong></span>
        </div>
      </div>

      <div class="ranked-challenge-card">
        <div class="challenge-header">
          <span class="challenge-kicker">Fecha ${league.matchdayNumber} · Matchmaking Elo</span>
          <span class="challenge-match-elo">${escapeHtml(rival.displayName)} · ${rival.elo} Elo</span>
        </div>
        <div class="challenge-meta">
          <span class="div-pill div-${rivalDiv.id}">${rivalDiv.badgeSymbol} ${rivalDiv.name}</span>
          <span>Nivel ${rivalDiff} · Estilo ${rivalPers}</span>
        </div>

        <div class="setup-quick-grid is-compact">
          <fieldset class="setup-field">
            <legend>Puntaje Ranking</legend>
            <div class="segmented" role="group" aria-label="Puntaje en Ranking">
              <button
                type="button"
                class="seg-btn ${config.targetScore === 15 ? 'is-selected' : ''}"
                data-testid="ranked-target-15"
                aria-pressed="${config.targetScore === 15 ? 'true' : 'false'}"
              >15 pts</button>
              <button
                type="button"
                class="seg-btn ${config.targetScore === 30 ? 'is-selected' : ''}"
                data-testid="ranked-target-30"
                aria-pressed="${config.targetScore === 30 ? 'true' : 'false'}"
              >30 pts</button>
            </div>
          </fieldset>

          <fieldset class="setup-field">
            <legend>Flor</legend>
            <div class="segmented" role="group" aria-label="Flor en Ranking">
              <button
                type="button"
                class="seg-btn ${!config.withFlor ? 'is-selected' : ''}"
                data-testid="ranked-flor-off"
                aria-pressed="${!config.withFlor ? 'true' : 'false'}"
              >Sin Flor</button>
              <button
                type="button"
                class="seg-btn ${config.withFlor ? 'is-selected' : ''}"
                data-testid="ranked-flor-on"
                aria-pressed="${config.withFlor ? 'true' : 'false'}"
              >Con Flor</button>
            </div>
          </fieldset>
        </div>

        <button type="button" class="btn btn-cta" data-testid="start-ranked-btn">
          Jugar partido de Ranking
        </button>
      </div>

      <div class="standings-card">
        <div class="standings-header">
          <h2>Tabla de la Liga (32 jugadores)</h2>
          <span class="standings-hint">Actualiza tras cada fecha</span>
        </div>
        <div class="standings-scroll-wrap">
          <table class="standings-table" data-testid="standings-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Jugador</th>
                <th>División</th>
                <th>V–D</th>
                <th>Elo</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </div>
    </section>
  `;
}

function renderTournamentsTabBody(
  activeTournament: TournamentState | null,
  draft: TournamentDraftConfig,
): string {
  const rewards = getTournamentRewardPreview(draft.size);

  const activeCard = activeTournament
    ? `
      <div class="active-tournament-card" data-testid="active-tournament-card">
        <div class="active-tourn-head">
          <strong>${escapeHtml(activeTournament.name)}</strong>
          <span class="tourn-status-badge is-${activeTournament.status}">
            ${
              activeTournament.status === 'completed'
                ? 'Finalizado'
                : activeTournament.status === 'eliminated_pending'
                  ? 'Eliminado'
                  : 'En curso'
            }
          </span>
        </div>
        <div class="active-tourn-meta">
          ${activeTournament.size} jugadores · ${activeTournament.targetScore} pts · ${activeTournament.withFlor ? 'Con Flor' : 'Sin Flor'}
          ${
            activeTournament.championName
              ? ` · Campeón: <strong>${escapeHtml(activeTournament.championName)}</strong>`
              : ` · ${activeTournament.rounds[activeTournament.currentRoundIndex]?.label ?? 'Llave'}`
          }
        </div>
        <div class="active-tourn-actions">
          <button type="button" class="btn btn-cta" data-testid="continue-tournament-btn">
            ${activeTournament.status === 'completed' ? 'Ver cuadro final' : 'Continuar torneo'}
          </button>
          <button type="button" class="btn btn-secondary" data-testid="discard-tournament-btn">
            Descartar torneo
          </button>
        </div>
      </div>
    `
    : '';

  return `
    <section class="tournaments-panel" data-testid="tournaments-panel">
      ${activeCard}

      <div class="tournament-builder-card">
        <h2 class="builder-title">Armar nueva Copa</h2>
        <fieldset class="setup-field">
          <legend>Cantidad de participantes</legend>
          <div class="segmented-3" role="group" aria-label="Tamaño del torneo">
            <button
              type="button"
              class="seg-btn ${draft.size === 8 ? 'is-selected' : ''}"
              data-testid="tournament-size-8"
              aria-pressed="${draft.size === 8 ? 'true' : 'false'}"
            >8 jug.</button>
            <button
              type="button"
              class="seg-btn ${draft.size === 16 ? 'is-selected' : ''}"
              data-testid="tournament-size-16"
              aria-pressed="${draft.size === 16 ? 'true' : 'false'}"
            >16 jug.</button>
            <button
              type="button"
              class="seg-btn ${draft.size === 32 ? 'is-selected' : ''}"
              data-testid="tournament-size-32"
              aria-pressed="${draft.size === 32 ? 'true' : 'false'}"
            >32 jug.</button>
          </div>
        </fieldset>

        <div class="setup-quick-grid is-compact">
          <fieldset class="setup-field">
            <legend>Puntaje de llaves</legend>
            <div class="segmented" role="group" aria-label="Puntaje del torneo">
              <button
                type="button"
                class="seg-btn ${draft.targetScore === 15 ? 'is-selected' : ''}"
                data-testid="tournament-target-15"
                aria-pressed="${draft.targetScore === 15 ? 'true' : 'false'}"
              >15 puntos</button>
              <button
                type="button"
                class="seg-btn ${draft.targetScore === 30 ? 'is-selected' : ''}"
                data-testid="tournament-target-30"
                aria-pressed="${draft.targetScore === 30 ? 'true' : 'false'}"
              >30 puntos</button>
            </div>
          </fieldset>

          <fieldset class="setup-field">
            <legend>Modalidad de Flor</legend>
            <div class="segmented" role="group" aria-label="Flor en torneo">
              <button
                type="button"
                class="seg-btn ${!draft.withFlor ? 'is-selected' : ''}"
                data-testid="tournament-flor-off"
                aria-pressed="${!draft.withFlor ? 'true' : 'false'}"
              >Sin Flor</button>
              <button
                type="button"
                class="seg-btn ${draft.withFlor ? 'is-selected' : ''}"
                data-testid="tournament-flor-on"
                aria-pressed="${draft.withFlor ? 'true' : 'false'}"
              >Con Flor</button>
            </div>
          </fieldset>
        </div>

        <div class="reward-preview-box" data-testid="tournament-reward-preview">
          <div class="reward-preview-title">Premios extra de Elo (Copa de ${draft.size}):</div>
          <div class="reward-chips">
            <span class="reward-chip is-gold">Campeón +${rewards.champion}</span>
            <span class="reward-chip">Subcampeón +${rewards.runnerUp}</span>
            <span class="reward-chip">Semis +${rewards.semifinal}</span>
            ${rewards.quarterfinal > 0 ? `<span class="reward-chip">Cuartos +${rewards.quarterfinal}</span>` : ''}
          </div>
        </div>

        <button type="button" class="btn btn-cta" data-testid="start-tournament-btn">
          Comenzar torneo (${draft.size} jugadores)
        </button>
      </div>
    </section>
  `;
}

export function renderSetupView(
  container: HTMLElement,
  config: RulesConfig,
  settings: UiSettings,
  pausedMatch: ActiveMatchSnapshot | null,
  pwaState: PwaUiState,
  activeTab: SetupTab,
  league: LeagueState,
  activeTournament: TournamentState | null,
  tournamentDraft: TournamentDraftConfig,
  callbacks: SetupCallbacks,
): void {
  const heroFanHtml = HERO_CARDS.map(
    (card, i) => `<div class="hero-card hero-card-${i}">${renderCardSvg(card)}</div>`,
  ).join('');

  const pausedMode = pausedMatch?.matchContext?.mode ?? 'quick';
  const pausedTitle =
    pausedMode === 'ranked'
      ? `Ranking · vs ${escapeHtml(pausedMatch?.matchContext?.opponentName ?? 'Rival')}`
      : pausedMode === 'tournament'
        ? `${escapeHtml(pausedMatch?.matchContext?.roundLabel ?? 'Torneo')} · vs ${escapeHtml(pausedMatch?.matchContext?.opponentName ?? 'Rival')}`
        : DIFFICULTY_SPECS[pausedMatch?.rival.difficulty ?? settings.difficulty].shortLabel;

  const resumeBlock = pausedMatch
    ? `
      <div class="resume-banner" data-testid="resume-banner">
        <div class="resume-banner-meta">
          Partida pausada · Mano ${pausedMatch.matchState.handNumber} · ${pausedTitle}
        </div>
        <button type="button" class="btn btn-cta btn-resume" data-testid="resume-match-btn">
          Reanudar partida (Vos ${pausedMatch.matchState.teams[0].score} – IA ${pausedMatch.matchState.teams[1].score})
        </button>
      </div>
    `
    : '';

  const offlineBadgeHtml = renderOfflineBadge(pwaState.isOffline);
  const installButtonHtml = pwaState.canPromptInstall
    ? `<button type="button" class="btn btn-secondary" data-testid="install-app-btn">Instalar app</button>`
    : pwaState.platform.canShowIosGuide
      ? `<button type="button" class="btn btn-secondary" data-testid="ios-install-btn">Instalar en iPhone / iPad</button>`
      : '';

  const hasLiveTournament =
    activeTournament !== null && activeTournament.status !== 'completed';

  const tabBodyHtml =
    activeTab === 'ranked'
      ? renderRankedTabBody(league, config)
      : activeTab === 'tournaments'
        ? renderTournamentsTabBody(activeTournament, tournamentDraft)
        : renderQuickTabBody(config, settings, pausedMatch);

  container.innerHTML = `
    <main class="setup-screen" data-testid="setup-screen">
      <div class="setup-card ${activeTab !== 'quick' ? 'is-wide' : ''}">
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

        <section class="setup-hero ${activeTab !== 'quick' ? 'is-compact' : ''}" aria-label="Truco Argentino">
          <div class="setup-hero-fan" aria-hidden="true">${heroFanHtml}</div>
          <div class="setup-hero-titles">
            <h1>Truco Argentino</h1>
            <p class="setup-subtitle">Mano a mano · Reglamento ASART</p>
          </div>
        </section>

        <nav class="setup-mode-tabs" role="tablist" aria-label="Modos de juego">
          <button
            type="button"
            role="tab"
            class="mode-tab-btn ${activeTab === 'quick' ? 'is-active' : ''}"
            data-testid="nav-mode-quick"
            aria-selected="${activeTab === 'quick' ? 'true' : 'false'}"
          >Partida Rápida</button>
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

        ${resumeBlock}

        ${tabBodyHtml}

        <div class="setup-secondary-row setup-global-footer">
          ${installButtonHtml}
          <button type="button" class="btn btn-secondary" data-testid="open-stats-btn">
            Estadísticas y respaldo
          </button>
        </div>
      </div>
    </main>
  `;

  // Top bar & tab switching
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

  container.querySelector('[data-testid="nav-mode-quick"]')?.addEventListener('click', () => {
    callbacks.onChangeTab('quick');
  });
  container.querySelector('[data-testid="nav-mode-ranked"]')?.addEventListener('click', () => {
    callbacks.onChangeTab('ranked');
  });
  container.querySelector('[data-testid="nav-mode-tournaments"]')?.addEventListener('click', () => {
    callbacks.onChangeTab('tournaments');
  });

  // Quick Match listeners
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
  container.querySelector('[data-testid="four3-off"]')?.addEventListener('click', () => {
    callbacks.onUpdateConfig({ allowTrucoOnFourInThird: false });
  });
  container.querySelector('[data-testid="four3-on"]')?.addEventListener('click', () => {
    callbacks.onUpdateConfig({ allowTrucoOnFourInThird: true });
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

  // Ranked tab listeners (fluid name commit only on change/blur/Enter, zero keystroke re-render)
  const nameInput = container.querySelector<HTMLInputElement>('[data-testid="player-name-input"]');
  if (nameInput) {
    const commitName = (): void => {
      callbacks.onChangePlayerName(nameInput.value);
    };
    nameInput.addEventListener('change', commitName);
    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        nameInput.blur();
      }
    });
  }
  container.querySelector('[data-testid="ranked-target-15"]')?.addEventListener('click', () => {
    callbacks.onUpdateConfig({ targetScore: 15 });
  });
  container.querySelector('[data-testid="ranked-target-30"]')?.addEventListener('click', () => {
    callbacks.onUpdateConfig({ targetScore: 30 });
  });
  container.querySelector('[data-testid="ranked-flor-off"]')?.addEventListener('click', () => {
    callbacks.onUpdateConfig({ withFlor: false });
  });
  container.querySelector('[data-testid="ranked-flor-on"]')?.addEventListener('click', () => {
    callbacks.onUpdateConfig({ withFlor: true });
  });
  container.querySelector('[data-testid="start-ranked-btn"]')?.addEventListener('click', () => {
    callbacks.onStartRankedMatch();
  });

  // Tournaments tab listeners
  container.querySelector('[data-testid="continue-tournament-btn"]')?.addEventListener('click', () => {
    callbacks.onContinueTournament();
  });
  container.querySelector('[data-testid="discard-tournament-btn"]')?.addEventListener('click', () => {
    callbacks.onDiscardTournament();
  });
  container.querySelector('[data-testid="tournament-size-8"]')?.addEventListener('click', () => {
    callbacks.onUpdateTournamentDraft({ size: 8 });
  });
  container.querySelector('[data-testid="tournament-size-16"]')?.addEventListener('click', () => {
    callbacks.onUpdateTournamentDraft({ size: 16 });
  });
  container.querySelector('[data-testid="tournament-size-32"]')?.addEventListener('click', () => {
    callbacks.onUpdateTournamentDraft({ size: 32 });
  });
  container.querySelector('[data-testid="tournament-target-15"]')?.addEventListener('click', () => {
    callbacks.onUpdateTournamentDraft({ targetScore: 15 });
  });
  container.querySelector('[data-testid="tournament-target-30"]')?.addEventListener('click', () => {
    callbacks.onUpdateTournamentDraft({ targetScore: 30 });
  });
  container.querySelector('[data-testid="tournament-flor-off"]')?.addEventListener('click', () => {
    callbacks.onUpdateTournamentDraft({ withFlor: false });
  });
  container.querySelector('[data-testid="tournament-flor-on"]')?.addEventListener('click', () => {
    callbacks.onUpdateTournamentDraft({ withFlor: true });
  });
  container.querySelector('[data-testid="start-tournament-btn"]')?.addEventListener('click', () => {
    callbacks.onStartTournament();
  });
}
