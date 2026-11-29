import { Card, RulesConfig } from '../engine/index.js';
import {
  DIFFICULTY_ORDER,
  DIFFICULTY_SPECS,
  PERSONALITY_ORDER,
  PERSONALITY_SPECS,
} from '../ai/index.js';
import { DifficultyId, PersonalityId } from '../ai/types.js';
import {
  calculateMatchEloChange,
  getDivisionForElo,
  getDivisionProgress,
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
import {
  bindFormatSelectorListeners,
  escapeHtml,
  renderFormatSelectors,
  renderSetupSharedHeader,
} from './setup-components.js';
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

function renderTrendCell(delta: number): string {
  if (delta > 0) {
    return `<td class="col-trend"><span class="elo-delta is-up">▲+${delta}</span></td>`;
  }
  if (delta < 0) {
    return `<td class="col-trend"><span class="elo-delta is-down">▼${delta}</span></td>`;
  }
  return '<td class="col-trend" aria-label="Sin cambio"></td>';
}

function renderCupTrophySvg(tier: TournamentSize): string {
  const star = tier === 32 ? '★' : tier === 16 ? '✦' : '•';
  return `
    <span class="cup-badge-icon" aria-hidden="true">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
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
  const heroFanHtml = HERO_CARDS.map(
    (card, i) => `<div class="hero-card hero-card-${i}">${renderCardSvg(card)}</div>`,
  ).join('');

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
  const startButtonClass = pausedMatch
    ? 'btn btn-cta quick-main-cta is-compact-cta'
    : 'btn btn-cta quick-main-cta';

  return `
    <form class="setup-form" data-testid="setup-form">
      <div class="quick-card-banner" aria-hidden="true">
        <div class="setup-hero-fan">${heroFanHtml}</div>
        <div class="quick-banner-copy">
          <span class="quick-banner-title">Mano a mano</span>
          <span class="quick-banner-sub">Reglamento oficial ASART</span>
        </div>
      </div>

      <div class="setup-panel-card quick-config-card">
        ${renderFormatSelectors(config.targetScore, config.withFlor)}

        <hr class="config-divider" aria-hidden="true" />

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

        <details class="rival-info-disclosure">
          <summary class="rival-summary-line">
            <span class="rival-summary-text">
              <strong>${activeDiffSpec.name} · ${activePersSpec.name}:</strong> ${activeDiffSpec.description}
            </span>
            <span class="rival-summary-toggle" aria-hidden="true">Detalle ▾</span>
          </summary>
          <div class="rival-disclosure-body">
            <p class="rival-desc-line" data-testid="difficulty-desc">
              <strong>${activeDiffSpec.name}:</strong> ${activeDiffSpec.description}
            </p>
            <p class="rival-desc-sub" data-testid="personality-desc">
              <strong>Estilo ${activePersSpec.name}:</strong> ${activePersSpec.description}
            </p>
          </div>
        </details>
      </div>

      <div class="setup-footer-actions">
        <button type="submit" class="${startButtonClass}" data-testid="start-match-btn">
          ${startButtonLabel}
        </button>
        <p class="quick-cta-summary" data-testid="quick-cta-summary">
          ${activeDiffSpec.name} · ${activePersSpec.name} · ${config.targetScore} · ${config.withFlor ? 'Con flor' : 'Sin flor'}
        </p>
      </div>
    </form>
  `;
}

function renderRankedTabBody(league: LeagueState, config: RulesConfig): string {
  const human = getHumanParticipant(league);
  const rank = getParticipantRank(league, human.playerId);
  const divProgress = getDivisionProgress(human.elo);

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

  const winEloResult = calculateMatchEloChange(
    human.elo,
    human.matchesPlayed,
    rival.elo,
    rival.matchesPlayed,
    'A',
  );
  const lossEloResult = calculateMatchEloChange(
    human.elo,
    human.matchesPlayed,
    rival.elo,
    rival.matchesPlayed,
    'B',
  );
  const winSign = winEloResult.deltaA >= 0 ? '+' : '';
  const lossSign = lossEloResult.deltaA <= 0 ? '' : '-';

  const progressCopy = divProgress.next
    ? `Faltan <strong>${divProgress.pointsToNext} Elo</strong> para ${divProgress.next.name}`
    : `Categoría máxima · ${divProgress.current.name}`;

  const standings = getSortedStandings(league);
  const showTrendCol = standings.some((p) => p.lastEloDelta !== 0);

  const rowsHtml = standings
    .map((p, idx) => {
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
          <td class="col-rec">${p.wins}–${p.losses}</td>
          <td class="col-elo"><strong>${p.elo}</strong></td>
          ${showTrendCol ? renderTrendCell(p.lastEloDelta) : ''}
        </tr>
      `;
    })
    .join('');

  return `
    <section class="ranked-panel" data-testid="ranked-panel">
      <div class="ranked-stats-card">
        <div class="ranked-stats-grid">
          <div class="ranked-stat-item">
            <span class="stat-label">Puesto</span>
            <strong class="stat-value" data-testid="ranked-player-pos">#${rank} / 32</strong>
          </div>
          <div class="ranked-stat-item">
            <span class="stat-label">Elo máx.</span>
            <strong class="stat-value">${human.peakElo}</strong>
          </div>
          <div class="ranked-stat-item">
            <span class="stat-label">Récord G–P</span>
            <strong class="stat-value">${human.wins}–${human.losses}</strong>
          </div>
          <div class="ranked-stat-item">
            <span class="stat-label">Copas</span>
            <strong class="stat-value">${human.tournamentsWon}</strong>
          </div>
        </div>

        <div class="elo-progress-block" data-testid="elo-progress-bar">
          <div class="elo-progress-head">
            <span class="elo-progress-current">${divProgress.current.badgeSymbol} ${divProgress.current.name}</span>
            <span class="elo-progress-copy">${progressCopy}</span>
            ${
              divProgress.next
                ? `<span class="elo-progress-next">${divProgress.next.badgeSymbol} ${divProgress.next.name}</span>`
                : ''
            }
          </div>
          <div
            class="elo-progress-track"
            role="progressbar"
            aria-label="Progreso hacia la siguiente categoría"
            aria-valuenow="${divProgress.progressPercent}"
            aria-valuemin="0"
            aria-valuemax="100"
          >
            <div class="elo-progress-fill" style="width:${divProgress.progressPercent}%"></div>
          </div>
        </div>
      </div>

      <div class="ranked-challenge-card">
        <div class="challenge-header">
          <div class="challenge-rival-info">
            <span class="challenge-kicker">Fecha ${league.matchdayNumber} · Próximo rival</span>
            <div class="challenge-match-elo">${escapeHtml(rival.displayName)} · ${rival.elo} Elo</div>
            <div class="challenge-rival-style">${rivalDiff} · ${rivalPers}</div>
          </div>
          <span class="div-pill div-${rivalDiv.id}">${rivalDiv.badgeSymbol} ${rivalDiv.name}</span>
        </div>

        <div class="rival-projection-line" data-testid="ranked-elo-projection">
          <span class="proj-win">Victoria <strong>${winSign}${winEloResult.deltaA}</strong></span>
          <span class="proj-sep" aria-hidden="true">·</span>
          <span class="proj-loss">Derrota <strong>${lossSign}${lossEloResult.deltaA}</strong></span>
        </div>

        ${renderFormatSelectors(config.targetScore, config.withFlor)}

        <button type="button" class="btn btn-cta" data-testid="start-ranked-btn">
          Jugar partido de Ranking
        </button>
      </div>

      <div class="standings-card">
        <div class="standings-header">
          <h2>Tabla de la Liga</h2>
          <span class="standings-hint">32 jugadores</span>
        </div>
        <div class="standings-scroll-wrap">
          <table class="standings-table" data-testid="standings-table">
            <thead>
              <tr>
                <th class="col-pos">#</th>
                <th class="col-name">Jugador</th>
                <th class="col-rec">G–P</th>
                <th class="col-elo">Elo</th>
                ${showTrendCol ? '<th class="col-trend" aria-label="Último cambio">Δ</th>' : ''}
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
    readonly estMinutes: number;
    readonly bonus: number;
  }[] = [
    { size: 8, rounds: 3, estMinutes: 15, bonus: getTournamentRewardPreview(8).champion },
    { size: 16, rounds: 4, estMinutes: 20, bonus: getTournamentRewardPreview(16).champion },
    { size: 32, rounds: 5, estMinutes: 25, bonus: getTournamentRewardPreview(32).champion },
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
          <span class="cup-card-rounds">${opt.rounds} rondas · ~${opt.estMinutes} min</span>
          <span class="cup-card-elo" title="Premio al campeón">1.º +${opt.bonus} Elo</span>
        </button>
      `,
    )
    .join('');

  return `
    <section class="tournaments-panel" data-testid="tournaments-panel">
      ${activeCard}

      <div class="tournament-builder-card">
        <div class="builder-head-row">
          <h2 class="builder-title">Armar nueva Copa</h2>
          <span class="builder-est-badge">Duración estimada</span>
        </div>

        <div class="cup-size-grid" role="group" aria-label="Tamaño del torneo">
          ${cupCardsHtml}
        </div>

        <div class="podium-rewards-box" data-testid="tournament-reward-preview">
          <span class="podium-rewards-label">Podio Copa ${draft.size}</span>
          <span class="podium-rewards-values">
            2.º +${rewards.runnerUp} Elo · Semis +${rewards.semifinal} Elo${rewards.quarterfinal > 0 ? ` · Cuartos +${rewards.quarterfinal} Elo` : ''}
          </span>
        </div>

        ${renderFormatSelectors(draft.targetScore, draft.withFlor)}

        <button type="button" class="btn btn-cta tourn-start-cta" data-testid="start-tournament-btn">
          Jugar Copa ${draft.size}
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

  const hasLiveTournament =
    activeTournament !== null && activeTournament.status !== 'completed';

  const headerHtml = renderSetupSharedHeader({
    playerName: league.humanDisplayName,
    humanElo: human.elo,
    humanDivision: humanDiv,
    activeTab,
    isOffline: pwaState.isOffline,
    hasLiveTournament,
  });

  const tabBodyHtml =
    activeTab === 'ranked'
      ? renderRankedTabBody(league, config)
      : activeTab === 'tournaments'
        ? renderTournamentsTabBody(activeTournament, tournamentDraft)
        : renderQuickTabBody(config, settings, pausedMatch);

  container.innerHTML = `
    <main class="setup-screen" data-testid="setup-screen">
      ${headerHtml}
      <div class="setup-main-body">
        ${resumeBlock}
        ${tabBodyHtml}
      </div>
    </main>
  `;

  // Defer name commit if pointerdown targeted another interactive element so click is not lost
  let pointerPending = false;
  container.addEventListener('pointerdown', (e) => {
    const target = e.target as HTMLElement | null;
    if (
      target &&
      target.closest('button, select, summary, [role="tab"]') &&
      !target.closest('[data-testid="edit-player-name-btn"]')
    ) {
      pointerPending = true;
    }
  });
  const clearPointerPending = (): void => {
    window.setTimeout(() => {
      pointerPending = false;
    }, 60);
  };
  container.addEventListener('pointerup', clearPointerPending);
  container.addEventListener('pointercancel', clearPointerPending);

  const nameInput = container.querySelector<HTMLInputElement>('[data-testid="player-name-input"]');
  if (nameInput) {
    const commitName = (): void => {
      callbacks.onChangePlayerName(nameInput.value);
    };
    nameInput.addEventListener('change', () => {
      if (pointerPending) {
        window.setTimeout(commitName, 50);
      } else {
        commitName();
      }
    });
    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitName();
        if (nameInput.isConnected) {
          nameInput.blur();
        }
      }
    });
  }

  container.querySelector('[data-testid="edit-player-name-btn"]')?.addEventListener('click', () => {
    if (nameInput) {
      nameInput.focus();
      nameInput.select();
    }
  });

  container.querySelector('[data-testid="open-stats-btn"]')?.addEventListener('click', () => {
    callbacks.onOpenStats();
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

  if (activeTab === 'quick') {
    bindFormatSelectorListeners(container, (patch) => callbacks.onUpdateConfig(patch));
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
  } else if (activeTab === 'ranked') {
    bindFormatSelectorListeners(container, (patch) => callbacks.onUpdateConfig(patch));
    container.querySelector('[data-testid="start-ranked-btn"]')?.addEventListener('click', () => {
      callbacks.onStartRankedMatch();
    });
  } else {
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
    bindFormatSelectorListeners(container, (patch) => callbacks.onUpdateTournamentDraft(patch));
    container.querySelector('[data-testid="start-tournament-btn"]')?.addEventListener('click', () => {
      callbacks.onStartTournament();
    });
  }
}
