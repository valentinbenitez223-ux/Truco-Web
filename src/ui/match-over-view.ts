import { PlayerObservation } from '../engine/index.js';
import { StatsSummary } from '../storage/index.js';
import { renderScoreboardPanel } from './matchsticks-svg.js';
import { MatchScoreBreakdown } from './types.js';

export interface MatchOverCallbacks {
  readonly onRematch: () => void;
  readonly onOpenStats: () => void;
  readonly onBackToMenu: () => void;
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

export function renderMatchOverView(
  container: HTMLElement,
  obs: PlayerObservation,
  breakdown: MatchScoreBreakdown,
  stats: StatsSummary,
  callbacks: MatchOverCallbacks,
): void {
  const playerWon = obs.matchWinner === 0;
  const headline = playerWon ? '¡Ganaste la partida!' : 'Ganó la IA';
  const youScore = obs.teams[0].score;
  const botScore = obs.teams[1].score;

  container.innerHTML = `
    <main class="match-over-screen" data-testid="match-over-screen">
      ${playerWon ? renderVictoryConfetti() : ''}
      <div class="match-over-card ${playerWon ? 'is-win' : 'is-loss'}">
        <header class="match-over-header">
          <div class="match-over-kicker">Partida a ${obs.config.targetScore} puntos · ${breakdown.handsPlayed} manos</div>
          <h1>${headline}</h1>
          <div class="match-over-score" data-testid="final-score">
            Vos <strong>${youScore}</strong> — <strong>${botScore}</strong> IA
          </div>
        </header>

        <div class="match-over-board">
          ${renderScoreboardPanel(obs.teams, obs.config.targetScore)}
        </div>

        <section class="match-breakdown" aria-label="Desglose de puntos">
          <h2>Desglose de puntos</h2>
          <table class="breakdown-table" data-testid="match-breakdown-table">
            <thead>
              <tr>
                <th>Rubro</th>
                <th>Vos</th>
                <th>IA</th>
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
          <span>Historial: <strong>${stats.wins}G – ${stats.losses}P</strong></span>
        </div>

        <div class="match-over-actions">
          <button type="button" class="btn btn-cta" data-testid="rematch-btn">
            Revancha inmediata
          </button>
          <button type="button" class="btn btn-secondary" data-testid="match-over-stats-btn">
            Ver estadísticas
          </button>
          <button type="button" class="btn btn-secondary" data-testid="back-to-menu-btn">
            Volver al menú
          </button>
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
}
