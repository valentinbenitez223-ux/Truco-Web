import { Card, RulesConfig } from '../engine/index.js';
import {
  DIFFICULTY_ORDER,
  DIFFICULTY_SPECS,
  PERSONALITY_ORDER,
  PERSONALITY_SPECS,
} from '../ai/index.js';
import { DifficultyId, PersonalityId } from '../ai/types.js';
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
  readonly onChangeDifficulty: (difficulty: DifficultyId) => void;
  readonly onChangePersonality: (personality: PersonalityId) => void;
  readonly onOpenHelp: () => void;
  readonly onOpenSettings: () => void;
  readonly onOpenStats: () => void;
  readonly onOpenScorer: () => void;
  readonly onOpenLearn: () => void;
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

function renderStatsIconSvg(): string {
  return `
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M4 20h16"></path>
      <rect x="6" y="12" width="3" height="5" rx="0.8"></rect>
      <rect x="11" y="7" width="3" height="10" rx="0.8"></rect>
      <rect x="16" y="4" width="3" height="13" rx="0.8"></rect>
    </svg>
  `;
}

function renderGearIconSvg(): string {
  return `
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3"></circle>
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.79 1.02 1.44 1.08H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
    </svg>
  `;
}

function renderCupTrophySvg(tier: TournamentSize): string {
  const star = tier === 32 ? '★' : tier === 16 ? '✦' : '•';
  return `
    <span class="cup-badge-icon" aria-hidden="true">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M6 4h12v5a6 6 0 0 1-12 0V4z"></path>
        <path d="M6 6H3.5a1.5 1.5 0 0 0 0 3H6"></path>
        <path d="M18 6h2.5a1.5 1.5 0 0 1 0 3H18"></path>
        <path d="M12 15v4"></path>
        <path d="M8 21h8"></path>
      </svg>
      <span class="cup-badge-star">${star}</span>
    </span>
  `;
}

function renderQuickTabBody(
  config: RulesConfig,
  settings: UiSettings,
  pausedMatch: ActiveMatchSnapshot | null,
): string {
  const difficultyOptions = DIFFICULTY_ORDER.map((id) => {
    const spec = DIFFICULTY_SPECS[id];
    return `<option value="${id}" ${settings.difficulty === id ? 'selected' : ''}>${spec.name}</option>`;
  }).join('');
  const activeDiffSpec = DIFFICULTY_SPECS[settings.difficulty];

  const personalityOptions = PERSONALITY_ORDER.map((id) => {
    const spec = PERSONALITY_SPECS[id];
    return `<option value="${id}" ${settings.personality === id ? 'selected' : ''}>${spec.name}</option>`;
  }).join('');
  const activePersSpec = PERSONALITY_SPECS[settings.personality];

  const startButtonLabel = pausedMatch ? 'Nueva partida rápida' : 'Jugar ahora';
  const startButtonClass = pausedMatch ? 'btn btn-cta is-compact-cta' : 'btn btn-cta';

  return `
    <form class="setup-form" data-testid="setup-form">
      <div class="quick-rules-row">
        <fieldset class="setup-field">
          <legend>Puntaje</legend>
          <div class="segmented" role="group" aria-label="Puntaje objetivo">
            <button
              type="button"
              class="seg-btn ${config.targetScore === 15 ? 'is-selected' : ''}"
              data-testid="target-15"
              aria-pressed="${config.targetScore === 15 ? 'true' : 'false'}"
            >15 pts</button>
            <button
              type="button"
              class="seg-btn ${config.targetScore === 30 ? 'is-selected' : ''}"
              data-testid="target-30"
              aria-pressed="${config.targetScore === 30 ? 'true' : 'false'}"
            >30 pts</button>
          </div>
        </fieldset>

        <fieldset class="setup-field">
          <legend>Flor</legend>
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

      <div class="quick-rival-box">
        <div class="setup-ai-grid">
          <div class="setup-field">
            <label for="difficulty-select">Dificultad</label>
            <select
              id="difficulty-select"
              class="setup-select"
              data-testid="difficulty-select"
            >
              ${difficultyOptions}
            </select>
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
          </div>
        </div>

        <div class="rival-desc-card">
          <p class="rival-desc-line" data-testid="difficulty-desc">
            <strong>${activeDiffSpec.name}:</strong> ${activeDiffSpec.description}
          </p>
          <p class="rival-desc-sub" data-testid="personality-desc">
            <strong>Estilo ${activePersSpec.name}:</strong> ${activePersSpec.description}
          </p>
        </div>
      </div>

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
      const cups =
        p.tournamentsWon > 0
          ? `<span class="cup-tag" title="Torneos ganados">🏆${p.tournamentsWon}</span>`
          : '';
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
      <div class="player-profile-card is-compact">
        <div class="profile-top-row">
          <div class="profile-name-field is-inline">
            <label for="player-name-input" class="sr-only">Tu apodo</label>
            <input
              id="player-name-input"
              type="text"
              maxlength="24"
              class="player-name-input"
              data-testid="player-name-input"
              value="${escapeHtml(league.humanDisplayName)}"
              aria-label="Nombre de jugador"
              placeholder="Tu apodo"
            />
          </div>
          <div class="profile-elo-inline">
            <span class="div-pill div-${div.id}" data-testid="ranked-player-division">${div.badgeSymbol} ${div.name}</span>
            <span class="profile-elo-num" data-testid="ranked-player-elo">${human.elo} Elo</span>
          </div>
        </div>
        <div class="profile-metrics-row">
          <span>Puesto <strong data-testid="ranked-player-pos">#${rank} / 32</strong></span>
          <span>Máx <strong>${human.peakElo}</strong></span>
          <span><strong>${human.wins}G – ${human.losses}P</strong></span>
          <span>Copas <strong>${human.tournamentsWon}</strong></span>
        </div>
      </div>

      <div class="ranked-challenge-card is-compact">
        <div class="challenge-header">
          <div>
            <span class="challenge-kicker">Fecha ${league.matchdayNumber} · Próximo rival</span>
            <div class="challenge-match-elo">${escapeHtml(rival.displayName)} · ${rival.elo} Elo</div>
          </div>
          <span class="div-pill div-${rivalDiv.id}">${rivalDiv.badgeSymbol} ${rivalDiff} · ${rivalPers}</span>
        </div>

        <div class="format-chips-row">
          <button
            type="button"
            class="format-chip-btn"
            data-testid="ranked-toggle-target"
            aria-label="Cambiar puntaje objetivo de Ranking (actual: ${config.targetScore} puntos)"
          >
            <span>${config.targetScore} pts</span>
            <span class="chip-swap-icon" aria-hidden="true">⇄</span>
          </button>
          <button
            type="button"
            class="format-chip-btn"
            data-testid="ranked-toggle-flor"
            aria-label="Cambiar modalidad de Flor en Ranking (actual: ${config.withFlor ? 'Con Flor' : 'Sin Flor'})"
          >
            <span>${config.withFlor ? 'Con Flor' : 'Sin Flor'}</span>
            <span class="chip-swap-icon" aria-hidden="true">⇄</span>
          </button>
        </div>

        <button type="button" class="btn btn-cta" data-testid="start-ranked-btn">
          Jugar partido de Ranking
        </button>
      </div>

      <div class="standings-card">
        <div class="standings-header">
          <h2>Tabla de la Liga (32 jugadores)</h2>
          <span class="standings-hint">Top 32 local</span>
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
          ${activeTournament.size} jug. · ${activeTournament.targetScore} pts · ${activeTournament.withFlor ? 'Con Flor' : 'Sin Flor'}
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

  const cupOptions: readonly {
    readonly size: TournamentSize;
    readonly rounds: number;
    readonly bonus: number;
  }[] = [
    { size: 8, rounds: 3, bonus: getTournamentRewardPreview(8).champion },
    { size: 16, rounds: 4, bonus: getTournamentRewardPreview(16).champion },
    { size: 32, rounds: 5, bonus: getTournamentRewardPreview(32).champion },
  ];

  const cupCardsHtml = cupOptions
    .map(
      (opt) => `
        <button
          type="button"
          class="cup-card ${draft.size === opt.size ? 'is-selected' : ''}"
          data-testid="tournament-size-${opt.size}"
          aria-pressed="${draft.size === opt.size ? 'true' : 'false'}"
        >
          ${renderCupTrophySvg(opt.size)}
          <span class="cup-card-title">Copa ${opt.size}</span>
          <span class="cup-card-rounds">${opt.rounds} rondas</span>
          <span class="cup-card-elo">+${opt.bonus} Elo</span>
        </button>
      `,
    )
    .join('');

  return `
    <section class="tournaments-panel" data-testid="tournaments-panel">
      ${activeCard}

      <div class="tournament-builder-card">
        <h2 class="builder-title">Armar nueva Copa</h2>
        <div class="cup-size-grid" role="group" aria-label="Tamaño del torneo">
          ${cupCardsHtml}
        </div>

        <div class="reward-preview-line" data-testid="tournament-reward-preview">
          Podio Copa ${draft.size}: <strong>Subcampeón +${rewards.runnerUp}</strong> · Semis +${rewards.semifinal}${rewards.quarterfinal > 0 ? ` · Cuartos +${rewards.quarterfinal}` : ''}
        </div>

        <div class="format-chips-row">
          <button
            type="button"
            class="format-chip-btn"
            data-testid="tournament-toggle-target"
            aria-label="Cambiar puntaje del torneo (actual: ${draft.targetScore} puntos)"
          >
            <span>${draft.targetScore} pts</span>
            <span class="chip-swap-icon" aria-hidden="true">⇄</span>
          </button>
          <button
            type="button"
            class="format-chip-btn"
            data-testid="tournament-toggle-flor"
            aria-label="Cambiar modalidad de Flor del torneo (actual: ${draft.withFlor ? 'Con Flor' : 'Sin Flor'})"
          >
            <span>${draft.withFlor ? 'Con Flor' : 'Sin Flor'}</span>
            <span class="chip-swap-icon" aria-hidden="true">⇄</span>
          </button>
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

  const human = getHumanParticipant(league);
  const humanDiv = getDivisionForElo(human.elo);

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
  const hasLiveTournament =
    activeTournament !== null && activeTournament.status !== 'completed';

  const heroOrHeaderHtml =
    activeTab === 'quick'
      ? `
        <section class="setup-hero" aria-label="Truco Argentino">
          <div class="setup-hero-fan" aria-hidden="true">${heroFanHtml}</div>
          <div class="setup-hero-titles">
            <h1>Truco Argentino</h1>
            <p class="setup-subtitle">Mano a mano · Reglamento ASART ${offlineBadgeHtml}</p>
          </div>
        </section>
      `
      : `
        <header class="setup-header-compact" aria-label="Truco Argentino">
          <h1>Truco Argentino</h1>
          <span class="setup-compact-tag">
            ${activeTab === 'ranked' ? 'Liga · 32 jug.' : 'Copas · 8 / 16 / 32'} ${offlineBadgeHtml}
          </span>
        </header>
      `;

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
          <button
            type="button"
            class="setup-profile-pill"
            data-testid="setup-profile-pill"
            aria-label="Ir a Ranking: ${escapeHtml(league.humanDisplayName)}, ${human.elo} Elo, división ${humanDiv.name}"
          >
            <span class="profile-pill-name">${escapeHtml(league.humanDisplayName)}</span>
            <span class="profile-pill-meta">
              <span>${human.elo} Elo</span>
              <span class="profile-pill-div div-${humanDiv.id}">${humanDiv.badgeSymbol} ${humanDiv.name}</span>
            </span>
          </button>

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
              aria-label="Ayuda y reglamento"
              data-testid="help-btn"
              title="Ayuda (H)"
            >?</button>
            <button
              type="button"
              class="icon-btn"
              aria-label="Configuración"
              data-testid="setup-settings-btn"
              title="Configuración"
            >${renderGearIconSvg()}</button>
          </div>
        </header>

        ${heroOrHeaderHtml}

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

        <div class="setup-utility-bar" aria-label="Herramientas y aprendizaje">
          <button type="button" class="btn btn-secondary utility-btn" data-testid="open-scorer-btn">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <line x1="6" y1="5" x2="6" y2="19"></line>
              <line x1="12" y1="5" x2="12" y2="19"></line>
              <line x1="18" y1="5" x2="18" y2="19"></line>
              <line x1="3" y1="9" x2="21" y2="15"></line>
            </svg>
            <span>Anotador</span>
          </button>
          <button type="button" class="btn btn-secondary utility-btn" data-testid="open-learn-btn">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"></path>
              <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"></path>
            </svg>
            <span>Aprender</span>
          </button>
        </div>
      </div>
    </main>
  `;

  // Unified top bar & tab switching
  container.querySelector('[data-testid="setup-profile-pill"]')?.addEventListener('click', () => {
    callbacks.onChangeTab('ranked');
  });
  container.querySelector('[data-testid="open-stats-btn"]')?.addEventListener('click', () => {
    callbacks.onOpenStats();
  });
  container.querySelector('[data-testid="help-btn"]')?.addEventListener('click', () => {
    callbacks.onOpenLearn();
  });
  container.querySelector('[data-testid="setup-settings-btn"]')?.addEventListener('click', () => {
    callbacks.onOpenSettings();
  });
  container.querySelector('[data-testid="open-scorer-btn"]')?.addEventListener('click', () => {
    callbacks.onOpenScorer();
  });
  container.querySelector('[data-testid="open-learn-btn"]')?.addEventListener('click', () => {
    callbacks.onOpenLearn();
  });
  container.querySelector('[data-testid="resume-match-btn"]')?.addEventListener('click', () => {
    callbacks.onResumeMatch();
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
  container.querySelector('[data-testid="setup-form"]')?.addEventListener('submit', (e) => {
    e.preventDefault();
    callbacks.onStartMatch();
  });

  // Ranked tab listeners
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
  container.querySelector('[data-testid="ranked-toggle-target"]')?.addEventListener('click', () => {
    callbacks.onUpdateConfig({ targetScore: config.targetScore === 15 ? 30 : 15 });
  });
  container.querySelector('[data-testid="ranked-toggle-flor"]')?.addEventListener('click', () => {
    callbacks.onUpdateConfig({ withFlor: !config.withFlor });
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
  container.querySelector('[data-testid="tournament-toggle-target"]')?.addEventListener('click', () => {
    callbacks.onUpdateTournamentDraft({ targetScore: tournamentDraft.targetScore === 15 ? 30 : 15 });
  });
  container.querySelector('[data-testid="tournament-toggle-flor"]')?.addEventListener('click', () => {
    callbacks.onUpdateTournamentDraft({ withFlor: !tournamentDraft.withFlor });
  });
  container.querySelector('[data-testid="start-tournament-btn"]')?.addEventListener('click', () => {
    callbacks.onStartTournament();
  });
}
