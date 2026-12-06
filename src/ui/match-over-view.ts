import { PlayerObservation, SeatId } from '../engine/index.js';
import {
  CompetitivePostMatchReport,
  TOTAL_LEAGUE_PARTICIPANTS,
} from '../competition/index.js';
import { StatsSummary } from '../storage/index.js';
import { formatCriolloTeamScore } from './matchsticks-svg.js';
import { escapeHtml } from './html-escape.js';
import { getOpposingViewerTeamId, getViewerTeamId } from './perspective.js';
import { MatchScoreBreakdown } from './types.js';

export interface OnlineMatchOverInfo {
  readonly roomCode: string | null;
  readonly rivalLabel: string | null;
  readonly onBackToOnlineLobby: () => void;
  readonly competitionKind?: 'tournament' | 'league' | null;
  readonly competitionName?: string | null;
  readonly syncStatus?: 'saving' | 'saved' | 'error' | null;
  readonly syncErrorMessage?: string | null;
  readonly onRetrySync?: () => void;
}

export interface MatchOverCallbacks {
  readonly onRematch: () => void;
  readonly onOpenStats: () => void;
  readonly onBackToMenu: () => void;
  readonly onNextRankedMatch?: () => void;
  readonly onViewStandings?: () => void;
  readonly onReturnToBracket?: () => void;
}

function renderVictoryConfetti(): string {
  const pieces = Array.from({ length: 24 }, (_, idx) => {
    const left = 4 + ((idx * 17) % 92);
    const delay = ((idx % 6) * 0.08).toFixed(2);
    const drift = ((idx % 5) - 2) * 14;
    const hue = idx % 3 === 0 ? 'is-gold' : idx % 3 === 1 ? 'is-emerald' : 'is-cream';
    return `<span class="confetti-piece ${hue}" style="--left:${left}%;--delay:${delay}s;--drift:${drift}px"></span>`;
  }).join('');
  return `<div class="victory-confetti" aria-hidden="true">${pieces}</div>`;
}

/**
 * Monochrome gold Art Deco Criollo laurel wreath & emblem SVG.
 */
function renderLaurelCrestSvg(playerWon: boolean): string {
  const innerEmblem = playerWon
    ? '<polygon points="44,19 46.8,26.2 54.5,26.2 48.3,30.8 50.6,38.2 44,33.7 37.4,38.2 39.7,30.8 33.5,26.2 41.2,26.2" fill="currentColor" />'
    : '<polygon points="44,21 52,29 44,37 36,29" fill="none" stroke="currentColor" stroke-width="1.8" /><polygon points="44,25 48,29 44,33 40,29" fill="currentColor" fill-opacity="0.75" />';

  return `
    <svg class="match-over-laurel-svg ${playerWon ? 'is-win' : 'is-loss'}" width="88" height="58" viewBox="0 0 88 58" fill="none" aria-hidden="true">
      <!-- Outer Art Deco geometric laurel branches (left & right) -->
      <path d="M29 47 C18 42 13 31 15 19 C16 14 19 10 23 7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
      <path d="M59 47 C70 42 75 31 73 19 C72 14 69 10 65 7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
      <!-- Left stylized Art Deco laurel leaves -->
      <path d="M16 20 L10 15 L15 13 Z" fill="currentColor" />
      <path d="M15 27 L8 23 L13 20 Z" fill="currentColor" />
      <path d="M16 34 L10 32 L14 28 Z" fill="currentColor" />
      <path d="M20 40 L14 40 L17 35 Z" fill="currentColor" />
      <path d="M25 45 L20 47 L22 41 Z" fill="currentColor" />
      <path d="M19 14 L21 7 L24 12 Z" fill="currentColor" />
      <!-- Right stylized Art Deco laurel leaves -->
      <path d="M72 20 L78 15 L73 13 Z" fill="currentColor" />
      <path d="M73 27 L80 23 L75 20 Z" fill="currentColor" />
      <path d="M72 34 L78 32 L74 28 Z" fill="currentColor" />
      <path d="M68 40 L74 40 L71 35 Z" fill="currentColor" />
      <path d="M63 45 L68 47 L66 41 Z" fill="currentColor" />
      <path d="M69 14 L67 7 L64 12 Z" fill="currentColor" />
      <!-- Bottom tie chevron -->
      <path d="M35 49 L44 53 L53 49" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
      <circle cx="44" cy="49" r="2.1" fill="currentColor" />
      <!-- Central Art Deco shield / diamond frame -->
      <polygon points="44,10 60,20 57,38 44,46 31,38 28,20" fill="currentColor" fill-opacity="0.1" stroke="currentColor" stroke-width="1.5" />
      <polygon points="44,14 56,22 53.5,36 44,42 34.5,36 32,22" fill="none" stroke="currentColor" stroke-opacity="0.52" stroke-width="0.9" />
      ${innerEmblem}
    </svg>
  `;
}

function renderContextPill(
  playerWon: boolean,
  obs: PlayerObservation,
  breakdown: MatchScoreBreakdown,
  report: CompetitivePostMatchReport | null,
  onlineMatchInfo: OnlineMatchOverInfo | null = null,
): string {
  const toneClass = playerWon ? 'is-win' : 'is-loss';

  if (report) {
    const sign = report.totalEloDelta >= 0 ? '+' : '';
    const bonusDetail = report.bonusEloDelta > 0 ? ` (+${report.bonusEloDelta} copa)` : '';

    let subline = `Liga #${report.rankAfter} / ${TOTAL_LEAGUE_PARTICIPANTS}`;
    if (report.mode === 'ranked' && report.backgroundSimulatedCount > 0) {
      subline += ` · ${report.backgroundSimulatedCount} cruces simulados`;
    } else if (report.mode === 'tournament') {
      if (report.tournamentOutcome === 'champion') {
        subline = '¡Campeón de la Copa!';
      } else if (report.tournamentOutcome === 'advanced') {
        subline = `Avanzaste a ${escapeHtml(report.nextRoundLabel ?? 'la siguiente ronda')}`;
      } else {
        subline = `Eliminado · Liga #${report.rankAfter} / ${TOTAL_LEAGUE_PARTICIPANTS}`;
      }
    }

    return `
      <section class="match-over-context-wrap" data-testid="elo-change-banner" aria-label="Resultado competitivo">
        <div class="match-over-context-pill ${toneClass}">
          <span class="match-over-div-tag">${report.divisionAfter.badgeSymbol} ${report.divisionAfter.name}</span>
          <span class="match-over-elo-sep" aria-hidden="true">·</span>
          <span class="match-over-elo-delta" data-testid="match-over-elo-delta">
            ${report.eloBefore} → <strong>${report.eloAfter} Elo</strong> (${sign}${report.totalEloDelta})${bonusDetail}
          </span>
        </div>
        <div class="match-over-context-sub">${subline}</div>
      </section>
    `;
  }

  const modeTag =
    obs.config.playerCount === 6
      ? '3 vs 3'
      : obs.config.playerCount === 4
        ? '2 vs 2'
        : onlineMatchInfo
          ? '1 vs 1'
          : 'Partida rápida';
  const florTag = obs.config.withFlor ? 'Con Flor' : 'Sin Flor';
  const roomPrefix = onlineMatchInfo
    ? onlineMatchInfo.competitionName
      ? `${escapeHtml(onlineMatchInfo.competitionName)} · `
      : onlineMatchInfo.roomCode
        ? `Sala ${escapeHtml(onlineMatchInfo.roomCode)} · `
        : 'Online · '
    : '';

  return `
    <div class="match-over-context-wrap">
      <div class="match-over-context-pill ${toneClass}">
        <span>${roomPrefix}${modeTag} · ${obs.config.targetScore} pts · ${florTag} · ${breakdown.handsPlayed} manos</span>
      </div>
    </div>
  `;
}

export function renderMatchOverView(
  container: HTMLElement,
  obs: PlayerObservation,
  breakdown: MatchScoreBreakdown,
  stats: StatsSummary,
  callbacks: MatchOverCallbacks,
  competitionReport: CompetitivePostMatchReport | null = null,
  competitionSaved = true,
  rivalClosingQuote: string | null = null,
  viewerSeatId: SeatId = obs.viewerSeatId,
  onlineMatchInfo: OnlineMatchOverInfo | null = null,
): void {
  const isOnline = onlineMatchInfo !== null;
  const myTeam = getViewerTeamId(viewerSeatId);
  const oppTeam = getOpposingViewerTeamId(viewerSeatId);
  const playerWon = obs.matchWinner === myTeam;
  const isTeamMode = obs.config.playerCount > 2;
  const teamNames: readonly [string, string] = isTeamMode
    ? ['Nosotros', 'Ellos']
    : ['Vos', isOnline ? 'Rival' : 'IA'];
  const leftName = teamNames[0];
  const rawOnlineRival =
    onlineMatchInfo && !isTeamMode ? onlineMatchInfo.rivalLabel?.trim() ?? '' : '';
  const rightName = competitionReport
    ? competitionReport.opponentName
    : isOnline && !isTeamMode
      ? rawOnlineRival && rawOnlineRival.toLowerCase() !== 'vos'
        ? rawOnlineRival
        : 'Rival'
      : teamNames[1];
  const headline = playerWon ? '¡VICTORIA!' : 'DERROTA';

  const youScore = obs.teams[myTeam].score;
  const botScore = obs.teams[oppTeam].score;
  const targetScore = obs.config.targetScore;

  const leftSub =
    targetScore === 30 ? formatCriolloTeamScore(youScore, 30) : `${youScore} / 15`;
  const rightSub =
    targetScore === 30 ? formatCriolloTeamScore(botScore, 30) : `${botScore} / 15`;

  const isTournament = competitionReport?.mode === 'tournament';
  const isRanked = competitionReport?.mode === 'ranked';

  const onlineCtaLabel =
    onlineMatchInfo?.competitionKind === 'tournament'
      ? 'Volver al torneo'
      : onlineMatchInfo?.competitionKind === 'league'
        ? 'Volver a la liga'
        : 'Volver al lobby online';
  const onlineCtaDisabled = onlineMatchInfo?.syncStatus === 'saving';

  const primaryCtaHtml = isOnline
    ? `
      <button type="button" class="btn btn-cta match-over-primary-cta" data-testid="back-to-online-lobby-btn" ${onlineCtaDisabled ? 'disabled' : ''}>
        ${onlineCtaLabel}
      </button>
    `
    : isTournament
      ? `
        <button type="button" class="btn btn-cta match-over-primary-cta" data-testid="return-to-bracket-btn">
          Volver a la copa
        </button>
      `
      : isRanked
        ? `
          <button type="button" class="btn btn-cta match-over-primary-cta" data-testid="next-ranked-btn">
            Revancha
          </button>
        `
        : `
          <button type="button" class="btn btn-cta match-over-primary-cta" data-testid="rematch-btn">
            Revancha
          </button>
        `;

  const statsSummaryHtml = isOnline
    ? ''
    : `
      <div class="match-over-stats-summary" data-testid="match-over-stats-summary">
        <div class="match-over-mini-stat">
          <span class="mini-stat-label">Racha actual</span>
          <strong class="mini-stat-val">${stats.currentStreak}</strong>
        </div>
        <div class="match-over-mini-stat">
          <span class="mini-stat-label">Mejor racha</span>
          <strong class="mini-stat-val">${stats.bestStreak}</strong>
        </div>
        <div class="match-over-mini-stat">
          <span class="mini-stat-label">Récord G–P</span>
          <strong class="mini-stat-val">${stats.wins}–${stats.losses}</strong>
        </div>
      </div>
    `;

  const secondaryDockHtml = isOnline
    ? `
      <div class="match-over-dock-secondary is-single-col">
        <button type="button" class="btn btn-secondary match-over-sec-btn" data-testid="back-to-menu-btn">
          Volver al menú
        </button>
      </div>
    `
    : `
      <div class="match-over-dock-secondary">
        <button type="button" class="btn btn-secondary match-over-sec-btn" data-testid="match-over-stats-btn">
          Ver historial
        </button>
        <button type="button" class="btn btn-secondary match-over-sec-btn" data-testid="back-to-menu-btn">
          Volver al menú
        </button>
      </div>
    `;

  container.innerHTML = `
    <main
      class="match-over-screen"
      data-testid="match-over-screen"
      data-competition-saved="${competitionSaved ? 'true' : 'false'}"
    >
      ${playerWon ? renderVictoryConfetti() : ''}
      <article class="match-over-card match-over-plaque ${playerWon ? 'is-win' : 'is-loss'}">
        <header class="match-over-header">
          ${renderLaurelCrestSvg(playerWon)}
          <h1 class="match-over-title">${headline}</h1>
          ${renderContextPill(playerWon, obs, breakdown, competitionReport, onlineMatchInfo)}
          ${
            rivalClosingQuote
              ? `<blockquote class="rival-closing-quote" data-testid="rival-closing-quote">“${escapeHtml(rivalClosingQuote)}”</blockquote>`
              : ''
          }
        </header>

        <section class="match-over-felt-card" data-testid="final-score" aria-label="Resultado final">
          <div class="match-over-felt-side ${playerWon ? 'is-winner' : ''}">
            <span class="match-over-felt-name" title="${escapeHtml(leftName)}">${escapeHtml(leftName)}</span>
            <strong class="match-over-felt-num">${youScore}</strong>
            <span class="match-over-felt-sub">${leftSub}</span>
          </div>
          <div class="match-over-felt-divider" aria-hidden="true">
            <span class="match-over-felt-dash">–</span>
            <span class="match-over-felt-meta">${breakdown.handsPlayed}m</span>
          </div>
          <div class="match-over-felt-side ${!playerWon ? 'is-winner' : ''}">
            <span class="match-over-felt-name" title="${escapeHtml(rightName)}">${escapeHtml(rightName)}</span>
            <strong class="match-over-felt-num">${botScore}</strong>
            <span class="match-over-felt-sub">${rightSub}</span>
          </div>
        </section>

        <section class="match-breakdown" aria-label="Desglose de puntos">
          <h2>Desglose de puntos</h2>
          <table class="breakdown-table" data-testid="match-breakdown-table">
            <thead>
              <tr>
                <th>Categoría</th>
                <th>${escapeHtml(leftName)}</th>
                <th>${escapeHtml(rightName)}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Truco / Manos</td>
                <td>${breakdown.hand[myTeam] + breakdown.truco[myTeam]}</td>
                <td>${breakdown.hand[oppTeam] + breakdown.truco[oppTeam]}</td>
              </tr>
              <tr>
                <td>Envido</td>
                <td>${breakdown.envido[myTeam]}</td>
                <td>${breakdown.envido[oppTeam]}</td>
              </tr>
              <tr>
                <td>Flor</td>
                <td>${breakdown.flor[myTeam]}</td>
                <td>${breakdown.flor[oppTeam]}</td>
              </tr>
              <tr>
                <td>Mazo rival</td>
                <td>${breakdown.mazo[myTeam]}</td>
                <td>${breakdown.mazo[oppTeam]}</td>
              </tr>
            </tbody>
          </table>
        </section>

        ${statsSummaryHtml}

        ${
          onlineMatchInfo?.syncStatus === 'error'
            ? `<div class="online-error-banner match-over-sync-error" data-testid="comp-sync-error" role="alert">${escapeHtml(onlineMatchInfo.syncErrorMessage ?? 'No se pudo guardar el resultado.')} <button type="button" class="btn btn-secondary comp-retry-sync-btn" data-testid="retry-comp-sync-btn">Reintentar</button></div>`
            : onlineMatchInfo?.syncStatus === 'saving'
              ? '<p class="online-rules-note match-over-sync-saving" data-testid="comp-sync-saving" role="status">Guardando resultado en el servidor…</p>'
              : ''
        }

        <footer class="match-over-dock">
          ${primaryCtaHtml}
          ${secondaryDockHtml}
        </footer>
      </article>
    </main>
  `;

  container.querySelector('[data-testid="retry-comp-sync-btn"]')?.addEventListener('click', () => {
    onlineMatchInfo?.onRetrySync?.();
  });
  container.querySelector('[data-testid="back-to-online-lobby-btn"]')?.addEventListener('click', () => {
    onlineMatchInfo?.onBackToOnlineLobby();
  });
  container.querySelector('[data-testid="rematch-btn"]')?.addEventListener('click', () => {
    callbacks.onRematch();
  });
  container.querySelector('[data-testid="match-over-stats-btn"]')?.addEventListener('click', () => {
    callbacks.onOpenStats();
  });
  container.querySelector('[data-testid="back-to-menu-btn"]')?.addEventListener('click', () => {
    callbacks.onBackToMenu();
  });
  container.querySelector('[data-testid="next-ranked-btn"]')?.addEventListener('click', () => {
    callbacks.onNextRankedMatch?.();
  });
  container.querySelector('[data-testid="view-standings-btn"]')?.addEventListener('click', () => {
    callbacks.onViewStandings?.();
  });
  container.querySelector('[data-testid="return-to-bracket-btn"]')?.addEventListener('click', () => {
    callbacks.onReturnToBracket?.();
  });
}
