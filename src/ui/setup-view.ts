import { Card, RulesConfig } from '../engine/index.js';
import {
  DIFFICULTY_SPECS,
  PERSONALITY_ORDER,
  PERSONALITY_SPECS,
} from '../ai/public-meta.js';
import { BotSpeed } from '../ai/types.js';
import {
  calculateMatchEloChange,
  getDivisionForElo,
  getDivisionProgress,
  getHumanParticipant,
  getParticipantById,
  getParticipantRank,
  getSortedStandings,
  getTournamentRewardPreview,
  hydrateParticipantDisplayName,
  LeagueState,
  TournamentSize,
  TournamentState,
} from '../competition/index.js';
import { PwaUiState } from '../pwa/register-sw.js';
import { ActiveMatchSnapshot } from '../storage/index.js';
import { renderCardSvg } from './card-svg.js';
import { escapeHtml } from './html-escape.js';
import { bindSettingsBodyListeners, renderSettingsBody } from './modals.js';
import { hasSupabaseEnvConfigured } from './online-url.js';
import {
  bindFormatSelectorListeners,
  readActiveRoguelikeMesa,
  renderFormatSelectors,
  renderMenuTopBar,
  renderReadOnlyRulesBadge,
  renderSubscreenHeader,
} from './setup-components.js';
import { QuickPersonalityMode, UiSettings } from './types.js';

export interface MainMenuOnlineStatus {
  readonly enabled: boolean;
  readonly disabledReason?: string;
}

export interface MainMenuCallbacks {
  readonly onOpenQuickMatch: () => void;
  readonly onOpenOnline?: () => void;
  readonly onOpenRoguelike?: () => void;
  readonly onOpenRanked: () => void;
  readonly onOpenTournaments: () => void;
  readonly onOpenAcademia: () => void;
  readonly onOpenRanks: () => void;
  readonly onOpenScorer: () => void;
  readonly onOpenSettings: () => void;
  readonly onOpenStats: () => void;
  readonly onResumeMatch: () => void;
  readonly onChangePlayerName: (name: string) => void;
  readonly cosmeticOffer?: {
    readonly available: boolean;
    readonly offerLabel: string;
    readonly activeLabel: string | null;
    readonly remainingMinutes: number;
    readonly busy?: boolean;
    readonly onUnlockCosmetic: () => void;
  };
}

export interface RankedViewCallbacks {
  readonly onBack: () => void;
  readonly onOpenSettings: () => void;
  readonly onStartRankedMatch: () => void;
  readonly onOpenPlayerProfile: (playerId: string) => void;
}

export type TournamentConfirmState = 'none' | 'discard' | 'overwrite';

export interface TournamentsViewCallbacks {
  readonly onBack: () => void;
  readonly onOpenSettings: () => void;
  readonly onSelectSize: (size: TournamentSize) => void;
  readonly onStartTournament: () => void;
  readonly onContinueTournament: () => void;
  readonly onDiscardTournament: () => void;
  readonly onCancelConfirm?: () => void;
}

export interface SettingsScreenCallbacks {
  readonly onBack: () => void;
  readonly onUpdateConfig: (patch: Partial<RulesConfig>) => void;
  readonly onChangeQuickPersonality: (mode: QuickPersonalityMode) => void;
  readonly onToggleHighContrast: () => void;
  readonly onToggleSound: () => void;
  readonly onToggleBanter: () => void;
  readonly onChangeVolume: (volume: number) => void;
  readonly onChangeSpeed: (speed: BotSpeed) => void;
  readonly onOpenStats: () => void;
  readonly onPromptInstall: () => void;
  readonly onOpenIosInstall: () => void;
}

const HERO_CARDS: readonly Card[] = [
  { id: '1_basto', suit: 'basto', rank: 1 },
  { id: '1_espada', suit: 'espada', rank: 1 },
  { id: '7_espada', suit: 'espada', rank: 7 },
];

function renderDecoCornerSvg(cornerClass: string): string {
  return `
    <svg class="menu-corner-orn ${cornerClass}" width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M2 22V6L6 2H22" stroke="currentColor" stroke-width="1.35"></path>
      <path d="M5.5 18V8.5L8.5 5.5H18" stroke="currentColor" stroke-width="0.9" stroke-opacity="0.72"></path>
      <polygon points="6,6 9.2,6 6,9.2" fill="currentColor" fill-opacity="0.78"></polygon>
    </svg>
  `;
}

function renderHeroCrestFrameSvg(): string {
  return `
    <svg class="menu-crest-svg" viewBox="0 0 200 108" fill="none" aria-hidden="true">
      <path d="M12 54H54M146 54H188" stroke="url(#decoCrestGold)" stroke-width="1" stroke-opacity="0.65"></path>
      <path d="M24 49H50M150 49H176" stroke="url(#decoCrestGold)" stroke-width="0.75" stroke-opacity="0.35"></path>
      <path d="M24 59H50M150 59H176" stroke="url(#decoCrestGold)" stroke-width="0.75" stroke-opacity="0.35"></path>
      <polygon points="100,6 150,54 100,102 50,54" stroke="url(#decoCrestGold)" stroke-width="1.3" fill="rgba(16, 69, 48, 0.22)"></polygon>
      <polygon points="100,14 142,54 100,94 58,54" stroke="url(#decoCrestGold)" stroke-width="0.85" stroke-opacity="0.68"></polygon>
      <polygon points="100,2 103.5,6 100,10 96.5,6" fill="#f6dc8d" fill-opacity="0.85"></polygon>
      <polygon points="100,98 103.5,102 100,106 96.5,102" fill="#f6dc8d" fill-opacity="0.85"></polygon>
      <defs>
        <linearGradient id="decoCrestGold" x1="12" y1="6" x2="188" y2="102" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#b8904a" stop-opacity="0.65"></stop>
          <stop offset="50%" stop-color="#f6dc8d"></stop>
          <stop offset="100%" stop-color="#b8904a" stop-opacity="0.65"></stop>
        </linearGradient>
      </defs>
    </svg>
  `;
}

function renderHeroDividerSvg(): string {
  return `
    <svg class="menu-hero-divider-svg" viewBox="0 0 220 14" fill="none" aria-hidden="true">
      <line x1="8" y1="7" x2="94" y2="7" stroke="url(#decoDivLeft)" stroke-width="1"></line>
      <line x1="126" y1="7" x2="212" y2="7" stroke="url(#decoDivRight)" stroke-width="1"></line>
      <polygon points="110,1.5 115.5,7 110,12.5 104.5,7" stroke="#f6dc8d" stroke-width="1.1" fill="#d6a43e" fill-opacity="0.35"></polygon>
      <polygon points="99,7 101.5,5 104,7 101.5,9" fill="#d6a43e" fill-opacity="0.72"></polygon>
      <polygon points="116,7 118.5,5 121,7 118.5,9" fill="#d6a43e" fill-opacity="0.72"></polygon>
      <defs>
        <linearGradient id="decoDivLeft" x1="8" y1="7" x2="94" y2="7" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#d6a43e" stop-opacity="0"></stop>
          <stop offset="100%" stop-color="#f6dc8d" stop-opacity="0.78"></stop>
        </linearGradient>
        <linearGradient id="decoDivRight" x1="126" y1="7" x2="212" y2="7" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#f6dc8d" stop-opacity="0.78"></stop>
          <stop offset="100%" stop-color="#d6a43e" stop-opacity="0"></stop>
        </linearGradient>
      </defs>
    </svg>
  `;
}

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

export function renderMainMenuView(
  container: HTMLElement,
  settings: UiSettings,
  pausedMatch: ActiveMatchSnapshot | null,
  pwaState: PwaUiState,
  league: LeagueState,
  activeTournament: TournamentState | null,
  callbacks: MainMenuCallbacks,
  onlineStatus?: MainMenuOnlineStatus,
): void {
  const human = getHumanParticipant(league);
  const humanDiv = getDivisionForElo(human.elo);
  const hasLiveTournament =
    activeTournament !== null && activeTournament.status !== 'completed';
  const resolvedOnlineStatus: MainMenuOnlineStatus = onlineStatus ?? {
    enabled: !pwaState.isOffline && hasSupabaseEnvConfigured(),
    disabledReason: pwaState.isOffline
      ? 'Sin conexión · Requiere internet'
      : 'Servidor online no configurado',
  };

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
      <div class="resume-banner is-menu-compact" data-testid="resume-banner">
        <button type="button" class="btn btn-cta btn-resume-compact" data-testid="resume-match-btn">
          Reanudar (${pausedMatch.matchState.teams[0].score}–${pausedMatch.matchState.teams[1].score} · M${pausedMatch.matchState.handNumber} · ${pausedTitle})
        </button>
      </div>
    `
    : '';

  const onlineBtnHtml = resolvedOnlineStatus.enabled
    ? `
      <button type="button" class="menu-btn is-competitive is-online-friends" data-testid="menu-online-btn">
        <span class="menu-btn-ornament" aria-hidden="true">◆</span>
        <span class="menu-btn-label">Jugar con amigos</span>
        <span class="menu-btn-ornament" aria-hidden="true">◆</span>
      </button>
    `
    : `
      <button
        type="button"
        class="menu-btn is-competitive is-online-friends is-disabled"
        data-testid="menu-online-btn"
        disabled
        aria-disabled="true"
        aria-describedby="menu-online-disabled-reason"
      >
        <span class="menu-btn-ornament" aria-hidden="true">◆</span>
        <span class="menu-btn-stack">
          <span class="menu-btn-label">Jugar con amigos</span>
          <span id="menu-online-disabled-reason" class="menu-btn-subhint" data-testid="menu-online-disabled-reason">${escapeHtml(resolvedOnlineStatus.disabledReason ?? 'No disponible')}</span>
        </span>
        <span class="menu-btn-ornament" aria-hidden="true">◆</span>
      </button>
    `;

  container.innerHTML = `
    <main class="menu-screen ${pausedMatch ? 'has-paused-match' : ''}" data-testid="setup-screen">
      <div class="menu-bg-pattern" aria-hidden="true"></div>
      <div class="menu-bg-halo" aria-hidden="true"></div>
      <div class="menu-ornament-frame" aria-hidden="true">
        ${renderDecoCornerSvg('is-tl')}
        ${renderDecoCornerSvg('is-tr')}
        ${renderDecoCornerSvg('is-bl')}
        ${renderDecoCornerSvg('is-br')}
      </div>

      <div class="menu-shell">
        ${renderMenuTopBar({
          playerName: league.humanDisplayName,
          humanElo: human.elo,
          humanDivision: humanDiv,
          isOffline: pwaState.isOffline,
        })}

        <header class="menu-hero">
          <div class="menu-hero-crest">
            ${renderHeroCrestFrameSvg()}
            <div class="menu-hero-fan" aria-hidden="true">${heroFanHtml}</div>
          </div>
          <div class="menu-hero-titles">
            <h1 class="menu-title">Truco Argentino</h1>
            <p class="menu-subtitle">1v1 · 2v2 · 3v3 · Reglamento ASART</p>
            <div class="menu-hero-divider" aria-hidden="true">${renderHeroDividerSvg()}</div>
          </div>
        </header>

        ${resumeBlock}

        <div class="menu-nav-panel">
          <nav class="menu-nav-stack" aria-label="Menú principal">
            <button type="button" class="menu-btn is-primary" data-testid="menu-quick-btn">
              <span class="menu-btn-ornament" aria-hidden="true">◆</span>
              <span class="menu-btn-label">Partida Rápida</span>
              <span class="menu-btn-ornament" aria-hidden="true">◆</span>
            </button>

            ${onlineBtnHtml}

            <button type="button" class="menu-btn is-roguelike" data-testid="menu-roguelike-btn">
              <span class="menu-btn-ornament" aria-hidden="true">◆</span>
              <span class="menu-btn-stack">
                <span class="menu-btn-label">Trucolatro</span>
                <span class="menu-btn-subhint">${(() => {
                  const activeMesa = readActiveRoguelikeMesa();
                  return activeMesa !== null
                    ? `Continuar Mesa ${activeMesa}`
                    : 'Score-Attack · 6 Mesas';
                })()}</span>
              </span>
              <span class="menu-btn-ornament" aria-hidden="true">◆</span>
            </button>

            <button type="button" class="menu-btn is-competitive" data-testid="nav-mode-ranked">
              <span class="menu-btn-ornament" aria-hidden="true">◆</span>
              <span class="menu-btn-label">Ranking</span>
              <span class="menu-btn-ornament" aria-hidden="true">◆</span>
            </button>

            <button type="button" class="menu-btn is-competitive" data-testid="nav-mode-tournaments">
              <span class="menu-btn-ornament" aria-hidden="true">◆</span>
              <span class="menu-btn-label">Torneo${hasLiveTournament ? ' <span class="tab-dot" aria-hidden="true"></span>' : ''}</span>
              <span class="menu-btn-ornament" aria-hidden="true">◆</span>
            </button>

            <div class="menu-utility-row">
              <button type="button" class="menu-btn is-utility" data-testid="open-learn-btn">
                <span class="menu-btn-ornament" aria-hidden="true">◆</span>
                <span class="menu-btn-label">Academia</span>
                <span class="menu-btn-ornament" aria-hidden="true">◆</span>
              </button>

              <button type="button" class="menu-btn is-utility" data-testid="open-scorer-btn">
                <span class="menu-btn-ornament" aria-hidden="true">◆</span>
                <span class="menu-btn-label">Anotador</span>
                <span class="menu-btn-ornament" aria-hidden="true">◆</span>
              </button>

              <button type="button" class="menu-btn is-utility" data-testid="setup-settings-btn">
                <span class="menu-btn-ornament" aria-hidden="true">◆</span>
                <span class="menu-btn-label">Ajustes</span>
                <span class="menu-btn-ornament" aria-hidden="true">◆</span>
              </button>
            </div>
          </nav>
          ${
            callbacks.cosmeticOffer &&
            (callbacks.cosmeticOffer.available || callbacks.cosmeticOffer.activeLabel)
              ? `
                <div class="reward-offer-strip" data-testid="cosmetic-unlock-strip">
                  <button
                    type="button"
                    class="reward-offer-btn ${callbacks.cosmeticOffer.activeLabel ? 'is-active' : ''}"
                    data-testid="cosmetic-unlock-offer-btn"
                    ${callbacks.cosmeticOffer.busy || (!callbacks.cosmeticOffer.available && Boolean(callbacks.cosmeticOffer.activeLabel)) ? 'disabled' : ''}
                  >
                    <span aria-hidden="true">◆</span>
                    <span>${
                      callbacks.cosmeticOffer.activeLabel
                        ? `${escapeHtml(callbacks.cosmeticOffer.activeLabel)} · ${callbacks.cosmeticOffer.remainingMinutes} min`
                        : escapeHtml(callbacks.cosmeticOffer.offerLabel)
                    }</span>
                  </button>
                </div>
              `
              : ''
          }
        </div>
      </div>
    </main>
  `;

  const menuScreen = container.querySelector<HTMLElement>('[data-testid="setup-screen"]');
  let pointerPending = false;
  if (menuScreen) {
    menuScreen.addEventListener('pointerdown', (e) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        target.closest('button, select, summary') &&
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
    menuScreen.addEventListener('pointerup', clearPointerPending);
    menuScreen.addEventListener('pointercancel', clearPointerPending);
  }

  const nameInput = container.querySelector<HTMLInputElement>('[data-testid="player-name-input"]');
  if (nameInput) {
    const syncNameCh = (): void => {
      const len = Math.max(4, Math.min(24, nameInput.value.length + 1));
      nameInput.style.setProperty('--name-ch', String(len));
    };
    const commitName = (): void => {
      callbacks.onChangePlayerName(nameInput.value);
    };
    nameInput.addEventListener('input', syncNameCh);
    nameInput.addEventListener('change', () => {
      if (pointerPending) {
        window.setTimeout(commitName, 50);
      } else {
        commitName();
      }
    });
    nameInput.addEventListener('keydown', (e) => {
      if (e.isComposing) {
        return;
      }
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
  container.querySelector('[data-testid="menu-rank-badge"]')?.addEventListener('click', () => {
    callbacks.onOpenRanks();
  });
  container.querySelector('[data-testid="open-stats-btn"]')?.addEventListener('click', () => {
    callbacks.onOpenStats();
  });
  container.querySelector('[data-testid="resume-match-btn"]')?.addEventListener('click', () => {
    callbacks.onResumeMatch();
  });

  container.querySelector('[data-testid="menu-quick-btn"]')?.addEventListener('click', () => {
    callbacks.onOpenQuickMatch();
  });
  container.querySelector('[data-testid="menu-online-btn"]')?.addEventListener('click', () => {
    if (resolvedOnlineStatus.enabled) {
      callbacks.onOpenOnline?.();
    }
  });
  container.querySelector('[data-testid="menu-roguelike-btn"]')?.addEventListener('click', () => {
    callbacks.onOpenRoguelike?.();
  });
  container.querySelector('[data-testid="nav-mode-ranked"]')?.addEventListener('click', () => {
    callbacks.onOpenRanked();
  });
  container.querySelector('[data-testid="nav-mode-tournaments"]')?.addEventListener('click', () => {
    callbacks.onOpenTournaments();
  });
  container.querySelector('[data-testid="open-learn-btn"]')?.addEventListener('click', () => {
    callbacks.onOpenAcademia();
  });
  container.querySelector('[data-testid="open-scorer-btn"]')?.addEventListener('click', () => {
    callbacks.onOpenScorer();
  });
  container.querySelector('[data-testid="setup-settings-btn"]')?.addEventListener('click', () => {
    callbacks.onOpenSettings();
  });
  container.querySelector('[data-testid="cosmetic-unlock-offer-btn"]')?.addEventListener('click', () => {
    if (callbacks.cosmeticOffer?.available) {
      callbacks.cosmeticOffer.onUnlockCosmetic();
    }
  });
}

export function renderRankedView(
  container: HTMLElement,
  config: RulesConfig,
  league: LeagueState,
  callbacks: RankedViewCallbacks,
): void {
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
      const displayName = hydrateParticipantDisplayName(p);
      const rowClass = p.isHuman ? 'is-human-row is-clickable-row' : 'is-clickable-row';
      const rowTestId = p.isHuman ? 'data-testid="standings-human-row"' : '';
      const cups =
        p.tournamentsWon > 0
          ? `<span class="cup-tag" title="Torneos ganados">🏆${p.tournamentsWon}</span>`
          : '';
      return `
        <tr
          class="${rowClass}"
          ${rowTestId}
          data-player-id="${escapeHtml(p.playerId)}"
          tabindex="0"
          role="button"
          aria-label="Ver perfil de ${escapeHtml(displayName)}"
        >
          <td class="col-pos">${idx + 1}</td>
          <td class="col-name">
            <span class="standings-name-wrap">
              <span class="standings-player-name">${escapeHtml(displayName)} ${cups}</span>
              <span class="standings-row-cue" aria-hidden="true">›</span>
            </span>
          </td>
          <td class="col-rec">${p.wins}–${p.losses}</td>
          <td class="col-elo"><strong>${p.elo}</strong></td>
          ${showTrendCol ? renderTrendCell(p.lastEloDelta) : ''}
        </tr>
      `;
    })
    .join('');

  container.innerHTML = `
    <main class="subscreen-page" data-testid="ranked-screen">
      ${renderSubscreenHeader('Ranking', 'ranked-back-btn')}
      <div class="subscreen-body">
        <section class="ranked-panel" data-testid="ranked-panel">
          <div class="ranked-stats-card">
            <div class="ranked-stats-grid">
              <div class="ranked-stat-item">
                <span class="stat-label">Puesto</span>
                <strong class="stat-value" data-testid="ranked-player-pos">#${rank} / ${league.participants.length}</strong>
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
              <button
                type="button"
                class="challenge-rival-btn"
                data-testid="ranked-next-rival-profile-btn"
                data-player-id="${escapeHtml(rival.playerId)}"
                aria-label="Ver perfil de ${escapeHtml(hydrateParticipantDisplayName(rival))}"
              >
                <span class="challenge-rival-info">
                  <span class="challenge-kicker">Fecha ${league.matchdayNumber} · Próximo rival</span>
                  <span class="challenge-match-elo">
                    ${escapeHtml(hydrateParticipantDisplayName(rival))} · ${rival.elo} Elo
                    <span class="challenge-profile-cue" aria-hidden="true">Ver perfil ›</span>
                  </span>
                  <span class="challenge-rival-style">${rivalDiff} · ${rivalPers}</span>
                </span>
              </button>
              <span class="div-pill div-${rivalDiv.id}">${rivalDiv.badgeSymbol} ${rivalDiv.name}</span>
            </div>

            <div class="rival-projection-line" data-testid="ranked-elo-projection">
              <span class="proj-win">Victoria <strong>${winSign}${winEloResult.deltaA}</strong></span>
              <span class="proj-sep" aria-hidden="true">·</span>
              <span class="proj-loss">Derrota <strong>${lossSign}${lossEloResult.deltaA}</strong></span>
            </div>

            ${renderReadOnlyRulesBadge(config.targetScore, config.withFlor, 'ranked-rules-badge')}

            <button type="button" class="btn btn-cta" data-testid="start-ranked-btn">
              Jugar partido de Ranking
            </button>
          </div>

          <div class="standings-card">
            <div class="standings-header">
              <h2>Tabla de la Liga</h2>
              <span class="standings-hint">${standings.length} jugadores</span>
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
      </div>
    </main>
  `;

  container.querySelector('[data-testid="ranked-back-btn"]')?.addEventListener('click', () => {
    callbacks.onBack();
  });
  container.querySelector('[data-testid="ranked-rules-badge"]')?.addEventListener('click', () => {
    callbacks.onOpenSettings();
  });
  container.querySelector('[data-testid="start-ranked-btn"]')?.addEventListener('click', () => {
    callbacks.onStartRankedMatch();
  });
  container
    .querySelector('[data-testid="ranked-next-rival-profile-btn"]')
    ?.addEventListener('click', () => {
      callbacks.onOpenPlayerProfile(rival.playerId);
    });

  const tbody = container.querySelector('[data-testid="standings-table"] tbody');
  tbody?.addEventListener('click', (event) => {
    const row = (event.target as HTMLElement | null)?.closest<HTMLTableRowElement>(
      'tr[data-player-id]',
    );
    const playerId = row?.dataset.playerId;
    if (playerId) {
      callbacks.onOpenPlayerProfile(playerId);
    }
  });
  tbody?.addEventListener('keydown', (event) => {
    const ke = event as KeyboardEvent;
    if (ke.key !== 'Enter' && ke.key !== ' ') {
      return;
    }
    const row = (ke.target as HTMLElement | null)?.closest<HTMLTableRowElement>(
      'tr[data-player-id]',
    );
    const playerId = row?.dataset.playerId;
    if (playerId) {
      ke.preventDefault();
      callbacks.onOpenPlayerProfile(playerId);
    }
  });
}

export function renderTournamentsView(
  container: HTMLElement,
  config: RulesConfig,
  activeTournament: TournamentState | null,
  draftSize: TournamentSize,
  callbacks: TournamentsViewCallbacks,
  pendingConfirm: TournamentConfirmState = 'none',
): void {
  const rewards = getTournamentRewardPreview(draftSize);

  const activeActionsHtml =
    activeTournament && pendingConfirm === 'discard'
      ? `
        <div class="tourn-inline-confirm" data-testid="tournament-discard-confirm" role="alert">
          <span class="tourn-confirm-text">¿Descartar este torneo y su progreso?</span>
          <div class="tourn-confirm-btns">
            <button type="button" class="btn btn-secondary" data-testid="cancel-tournament-confirm-btn">
              Cancelar
            </button>
            <button type="button" class="btn btn-danger" data-testid="confirm-discard-tournament-btn">
              Sí, descartar
            </button>
          </div>
        </div>
      `
      : activeTournament
        ? `
          <div class="active-tourn-actions">
            <button type="button" class="btn btn-cta" data-testid="continue-tournament-btn">
              ${activeTournament.status === 'completed' ? 'Ver cuadro final' : 'Continuar torneo'}
            </button>
            <button type="button" class="btn btn-secondary" data-testid="discard-tournament-btn">
              Descartar torneo
            </button>
          </div>
        `
        : '';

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
        ${activeActionsHtml}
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
          class="cup-card ${draftSize === opt.size ? 'is-selected' : ''}"
          data-testid="tournament-size-${opt.size}"
          aria-pressed="${draftSize === opt.size ? 'true' : 'false'}"
        >
          ${renderCupTrophySvg(opt.size)}
          <span class="cup-card-title">Copa ${opt.size}</span>
          <span class="cup-card-rounds">${opt.rounds} rondas · ~${opt.estMinutes} min</span>
          <span class="cup-card-elo" title="Premio al campeón">1.º +${opt.bonus} Elo</span>
        </button>
      `,
    )
    .join('');

  const startSectionHtml =
    activeTournament && activeTournament.status !== 'completed' && pendingConfirm === 'overwrite'
      ? `
        <div class="tourn-inline-confirm" data-testid="tournament-overwrite-confirm" role="alert">
          <span class="tourn-confirm-text">Tenés un torneo en curso. ¿Reemplazarlo por una nueva Copa ${draftSize}?</span>
          <div class="tourn-confirm-btns">
            <button type="button" class="btn btn-secondary" data-testid="cancel-tournament-confirm-btn">
              Cancelar
            </button>
            <button type="button" class="btn btn-danger" data-testid="confirm-overwrite-tournament-btn">
              Sí, reemplazar
            </button>
          </div>
        </div>
      `
      : `
        <button type="button" class="btn btn-cta tourn-start-cta" data-testid="start-tournament-btn">
          Jugar Copa ${draftSize}
        </button>
      `;

  container.innerHTML = `
    <main class="subscreen-page" data-testid="tournaments-screen">
      ${renderSubscreenHeader('Torneo', 'tournaments-back-btn')}
      <div class="subscreen-body">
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
              <span class="podium-rewards-label">Podio Copa ${draftSize}</span>
              <span class="podium-rewards-values">
                2.º +${rewards.runnerUp} Elo · Semis +${rewards.semifinal} Elo${rewards.quarterfinal > 0 ? ` · Cuartos +${rewards.quarterfinal} Elo` : ''}
              </span>
            </div>

            ${renderReadOnlyRulesBadge(config.targetScore, config.withFlor, 'tournament-rules-badge')}

            ${startSectionHtml}
          </div>
        </section>
      </div>
    </main>
  `;

  container.querySelector('[data-testid="tournaments-back-btn"]')?.addEventListener('click', () => {
    callbacks.onBack();
  });
  container.querySelector('[data-testid="tournament-rules-badge"]')?.addEventListener('click', () => {
    callbacks.onOpenSettings();
  });
  container.querySelector('[data-testid="continue-tournament-btn"]')?.addEventListener('click', () => {
    callbacks.onContinueTournament();
  });
  container.querySelector('[data-testid="discard-tournament-btn"]')?.addEventListener('click', () => {
    callbacks.onDiscardTournament();
  });
  container.querySelector('[data-testid="confirm-discard-tournament-btn"]')?.addEventListener('click', () => {
    callbacks.onDiscardTournament();
  });
  container.querySelector('[data-testid="tournament-size-8"]')?.addEventListener('click', () => {
    callbacks.onSelectSize(8);
  });
  container.querySelector('[data-testid="tournament-size-16"]')?.addEventListener('click', () => {
    callbacks.onSelectSize(16);
  });
  container.querySelector('[data-testid="tournament-size-32"]')?.addEventListener('click', () => {
    callbacks.onSelectSize(32);
  });
  container.querySelector('[data-testid="start-tournament-btn"]')?.addEventListener('click', () => {
    callbacks.onStartTournament();
  });
  container.querySelector('[data-testid="confirm-overwrite-tournament-btn"]')?.addEventListener('click', () => {
    callbacks.onStartTournament();
  });
  container.querySelectorAll('[data-testid="cancel-tournament-confirm-btn"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      callbacks.onCancelConfirm?.();
    });
  });
}

export function renderSettingsView(
  container: HTMLElement,
  config: RulesConfig,
  settings: UiSettings,
  pwaState: PwaUiState,
  callbacks: SettingsScreenCallbacks,
): void {
  const personalityOptions = [
    `<option value="aleatoria" ${settings.quickPersonality === 'aleatoria' ? 'selected' : ''}>Aleatoria (sortea en cada partida)</option>`,
    ...PERSONALITY_ORDER.map((id) => {
      const spec = PERSONALITY_SPECS[id];
      return `<option value="${id}" ${settings.quickPersonality === id ? 'selected' : ''}>${spec.name}</option>`;
    }),
  ].join('');

  const persHint =
    settings.quickPersonality === 'aleatoria'
      ? 'Cada Partida Rápida sortea un estilo criollo distinto.'
      : PERSONALITY_SPECS[settings.quickPersonality].description;

  const settingsBodyHtml = renderSettingsBody(settings, config, false, pwaState, 'quick');

  container.innerHTML = `
    <main class="subscreen-page" data-testid="settings-screen">
      ${renderSubscreenHeader('Ajustes', 'settings-back-btn')}
      <div class="subscreen-body">
        <div class="settings-sections">
          <section class="settings-group">
            <div class="settings-group-title">Reglas globales de partida</div>
            ${renderFormatSelectors(config.targetScore, config.withFlor, {
              target15: 'settings-target-15',
              target30: 'settings-target-30',
              florOff: 'settings-flor-off',
              florOn: 'settings-flor-on',
            })}
            <p class="field-hint">Se aplican por defecto a Partida Rápida y directamente a Ranking y Torneo.</p>

            <div class="setup-field">
              <label for="settings-personality-select">Personalidad en Partida Rápida</label>
              <select
                id="settings-personality-select"
                class="setup-select"
                data-testid="personality-select"
              >
                ${personalityOptions}
              </select>
              <span class="field-hint" data-testid="personality-desc">${persHint}</span>
            </div>
          </section>

          ${settingsBodyHtml}
        </div>
      </div>
    </main>
  `;

  container.querySelector('[data-testid="settings-back-btn"]')?.addEventListener('click', () => {
    callbacks.onBack();
  });

  bindFormatSelectorListeners(
    container,
    (patch) => callbacks.onUpdateConfig(patch),
    {
      target15: 'settings-target-15',
      target30: 'settings-target-30',
      florOff: 'settings-flor-off',
      florOn: 'settings-flor-on',
    },
  );

  container
    .querySelector<HTMLSelectElement>('[data-testid="personality-select"]')
    ?.addEventListener('change', (e) => {
      const val = (e.currentTarget as HTMLSelectElement).value as QuickPersonalityMode;
      callbacks.onChangeQuickPersonality(val);
    });

  bindSettingsBodyListeners(container, {
    onToggleHighContrast: callbacks.onToggleHighContrast,
    onToggleSound: callbacks.onToggleSound,
    onToggleBanter: callbacks.onToggleBanter,
    onChangeVolume: callbacks.onChangeVolume,
    onChangeSpeed: callbacks.onChangeSpeed,
    onUpdateConfig: callbacks.onUpdateConfig,
    onOpenStats: callbacks.onOpenStats,
    onPromptInstall: callbacks.onPromptInstall,
    onOpenIosInstall: callbacks.onOpenIosInstall,
    onPauseToMenu: () => undefined,
    onRestartMatch: () => undefined,
    onAbandonMatch: () => undefined,
  });
}
