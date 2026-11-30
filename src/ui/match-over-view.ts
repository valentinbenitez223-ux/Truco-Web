import { PlayerObservation } from '../engine/index.js';
import {
  CompetitivePostMatchReport,
  TOTAL_LEAGUE_PARTICIPANTS,
} from '../competition/index.js';
import { StatsSummary } from '../storage/index.js';
import { renderScoreboardPanel } from './matchsticks-svg.js';
import { MatchScoreBreakdown } from './types.js';

export interface MatchOverCallbacks {
  readonly onRematch: () => void;
  readonly onOpenStats: () => void;
  readonly onBackToMenu: () => void;
  readonly onNextRankedMatch?: () => void;
  readonly onViewStandings?: () => void;
  readonly onReturnToBracket?: () => void;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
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

function renderCompetitiveBanner(report: CompetitivePostMatchReport): string {
  const sign = report.totalEloDelta >= 0 ? '+' : '';
  const deltaClass = report.totalEloDelta >= 0 ? 'is-up' : 'is-down';
  const bonusDetail =
    report.bonusEloDelta > 0 ? ` (incluye +${report.bonusEloDelta} bonus de copa)` : '';

  let subline = `Puesto en la Liga: <strong>#${report.rankAfter} / ${TOTAL_LEAGUE_PARTICIPANTS}</strong>`;
  if (report.mode === 'ranked' && report.backgroundSimulatedCount > 0) {
    subline += ` · ${report.backgroundSimulatedCount} cruces de fecha simulados`;
  } else if (report.mode === 'tournament') {
    if (report.tournamentOutcome === 'champion') {
      subline = '🏆 <strong>¡Saliste Campeón de la Copa!</strong>';
    } else if (report.tournamentOutcome === 'advanced') {
      subline = `Avanzaste a <strong>${escapeHtml(report.nextRoundLabel ?? 'la siguiente ronda')}</strong>`;
    } else {
      subline = `Eliminado de la Copa · Puesto Liga <strong>#${report.rankAfter} / ${TOTAL_LEAGUE_PARTICIPANTS}</strong>`;
    }
  }

  return `
    <section class="comp-result-banner" data-testid="elo-change-banner" aria-label="Resultado competitivo">
      <div class="comp-result-top">
        <span class="div-pill div-${report.divisionAfter.id}">${report.divisionAfter.badgeSymbol} ${report.divisionAfter.name}</span>
        <span class="comp-elo-transition ${deltaClass}" data-testid="match-over-elo-delta">
          ${report.eloBefore} → <strong>${report.eloAfter} Elo</strong> (${sign}${report.totalEloDelta})${bonusDetail}
        </span>
      </div>
      <div class="comp-result-sub">${subline}</div>
    </section>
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
): void {
  const playerWon = obs.matchWinner === 0;
  const isTeamMode = obs.config.playerCount > 2;
  const teamNames: readonly [string, string] = isTeamMode ? ['Nosotros', 'Ellos'] : ['Vos', 'IA'];
  const rivalTitle = competitionReport ? escapeHtml(competitionReport.opponentName) : isTeamMode ? 'el equipo rival' : 'la IA';
  const headline = playerWon
    ? isTeamMode
      ? '¡Ganamos la partida!'
      : '¡Ganaste la partida!'
    : `Ganó ${rivalTitle}`;
  const modeKickerTag =
    obs.config.playerCount === 6
      ? '3 vs 3 · '
      : obs.config.playerCount === 4
        ? '2 vs 2 · '
        : '';
  const youScore = obs.teams[0].score;
  const botScore = obs.teams[1].score;
  const rightScoreName = competitionReport ? escapeHtml(competitionReport.opponentName) : teamNames[1];

  const actionsHtml =
    competitionReport?.mode === 'tournament'
      ? `
        <button type="button" class="btn btn-cta" data-testid="return-to-bracket-btn">
          Ver llaves del torneo
        </button>
        <button type="button" class="btn btn-secondary" data-testid="back-to-menu-btn">
          Volver al menú
        </button>
      `
      : competitionReport?.mode === 'ranked'
        ? `
          <button type="button" class="btn btn-cta" data-testid="next-ranked-btn">
            Siguiente rival de Ranking
          </button>
          <button type="button" class="btn btn-secondary" data-testid="view-standings-btn">
            Ver tabla de Ranking
          </button>
          <button type="button" class="btn btn-secondary" data-testid="back-to-menu-btn">
            Volver al menú
          </button>
        `
        : `
          <button type="button" class="btn btn-cta" data-testid="rematch-btn">
            Revancha inmediata
          </button>
          <button type="button" class="btn btn-secondary" data-testid="match-over-stats-btn">
            Ver estadísticas
          </button>
          <button type="button" class="btn btn-secondary" data-testid="back-to-menu-btn">
            Volver al menú
          </button>
        `;

  container.innerHTML = `
    <main
      class="match-over-screen"
      data-testid="match-over-screen"
      data-competition-saved="${competitionSaved ? 'true' : 'false'}"
    >
      ${playerWon ? renderVictoryConfetti() : ''}
      <div class="match-over-card ${playerWon ? 'is-win' : 'is-loss'}">
        <header class="match-over-header">
          <div class="match-over-kicker">Partida a ${obs.config.targetScore} puntos · ${modeKickerTag}${breakdown.handsPlayed} manos</div>
          <h1>${headline}</h1>
          <div class="match-over-score" data-testid="final-score">
            ${teamNames[0]} <strong>${youScore}</strong> — <strong>${botScore}</strong> ${rightScoreName}
          </div>
          ${
            rivalClosingQuote
              ? `<blockquote class="rival-closing-quote" data-testid="rival-closing-quote">“${escapeHtml(rivalClosingQuote)}”</blockquote>`
              : ''
          }
        </header>

        ${competitionReport ? renderCompetitiveBanner(competitionReport) : ''}

        <div class="match-over-board">
          ${renderScoreboardPanel(obs.teams, obs.config.targetScore, undefined, teamNames)}
        </div>

        <section class="match-breakdown" aria-label="Desglose de puntos">
          <h2>Desglose de puntos</h2>
          <table class="breakdown-table" data-testid="match-breakdown-table">
            <thead>
              <tr>
                <th>Rubro</th>
                <th>${teamNames[0]}</th>
                <th>${teamNames[1]}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Truco / Manos</td>
                <td>${breakdown.hand[0] + breakdown.truco[0]}</td>
                <td>${breakdown.hand[1] + breakdown.truco[1]}</td>
              </tr>
              <tr>
                <td>Envido</td>
                <td>${breakdown.envido[0]}</td>
                <td>${breakdown.envido[1]}</td>
              </tr>
              <tr>
                <td>Flor</td>
                <td>${breakdown.flor[0]}</td>
                <td>${breakdown.flor[1]}</td>
              </tr>
              <tr>
                <td>Mazo rival</td>
                <td>${breakdown.mazo[0]}</td>
                <td>${breakdown.mazo[1]}</td>
              </tr>
            </tbody>
          </table>
        </section>

        <div class="match-over-stats-summary" data-testid="match-over-stats-summary">
          <span>Racha actual: <strong>${stats.currentStreak}</strong></span>
          <span>Mejor racha: <strong>${stats.bestStreak}</strong></span>
          <span>Récord G–P: <strong>${stats.wins}–${stats.losses}</strong></span>
        </div>

        <div class="match-over-actions">
          ${actionsHtml}
        </div>
      </div>
    </main>
  `;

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
