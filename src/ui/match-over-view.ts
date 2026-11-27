import { PlayerObservation } from '../engine/index.js';
import { renderScoreboardPanel } from './matchsticks-svg.js';
import { MatchScoreBreakdown } from './types.js';

export interface MatchOverCallbacks {
  readonly onRematch: () => void;
  readonly onBackToMenu: () => void;
}

export function renderMatchOverView(
  container: HTMLElement,
  obs: PlayerObservation,
  breakdown: MatchScoreBreakdown,
  callbacks: MatchOverCallbacks,
): void {
  const playerWon = obs.matchWinner === 0;
  const headline = playerWon ? '¡Ganaste la partida!' : 'Ganó la IA';
  const youScore = obs.teams[0].score;
  const botScore = obs.teams[1].score;

  container.innerHTML = `
    <main class="match-over-screen" data-testid="match-over-screen">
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

        <div class="match-over-actions">
          <button type="button" class="btn btn-cta" data-testid="rematch-btn">
            Revancha inmediata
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
  container.querySelector('[data-testid="back-to-menu-btn"]')?.addEventListener('click', () => {
    callbacks.onBackToMenu();
  });
}
