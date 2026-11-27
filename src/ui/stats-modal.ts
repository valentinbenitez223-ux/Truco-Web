import { DIFFICULTY_ORDER, DIFFICULTY_SPECS, getPersonalitySpec } from '../ai/index.js';
import { MatchHistoryEntry, StatsSummary } from '../storage/index.js';
import { BackupFeedback } from './types.js';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatWinRate(wins: number, played: number): string {
  if (played <= 0) {
    return '0%';
  }
  return `${Math.round((wins / played) * 100)}%`;
}

function formatHistoryDate(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleDateString('es-AR', {
      day: '2-digit',
      month: '2-digit',
      year: '2-digit',
    });
  } catch {
    return '';
  }
}

export function renderStatsBody(
  stats: StatsSummary,
  history: readonly MatchHistoryEntry[],
  feedback: BackupFeedback,
): string {
  const winRate = formatWinRate(stats.wins, stats.matchesPlayed);

  const difficultyRows = DIFFICULTY_ORDER.map((id) => {
    const spec = DIFFICULTY_SPECS[id];
    const row = stats.byDifficulty[id];
    return `
      <tr>
        <td>${spec.name}</td>
        <td>${row.played}</td>
        <td>${row.wins}</td>
        <td>${row.losses}</td>
        <td>${formatWinRate(row.wins, row.played)}</td>
      </tr>
    `;
  }).join('');

  const recentEntries = history.slice(0, 5);
  const historyHtml =
    recentEntries.length > 0
      ? `<ul class="stats-history-list" data-testid="stats-history-list">${recentEntries
          .map((item) => {
            const diffName = DIFFICULTY_SPECS[item.difficulty].shortLabel;
            const persName = getPersonalitySpec(item.personality).name;
            const badge =
              item.winner === 0
                ? '<span class="history-badge is-win">Victoria</span>'
                : '<span class="history-badge is-loss">Derrota</span>';
            return `
              <li class="stats-history-item">
                <div class="history-main">
                  ${badge}
                  <span>Vos ${item.playerScore} – ${item.aiScore} IA</span>
                </div>
                <div class="history-meta">${formatHistoryDate(item.finishedAt)} · ${diffName} (${persName})</div>
              </li>
            `;
          })
          .join('')}</ul>`
      : '<p class="stats-empty" data-testid="stats-history-empty">Todavía no completaste partidas registradas.</p>';

  const feedbackHtml = feedback
    ? `<div class="backup-feedback is-${feedback.kind}" data-testid="backup-feedback" role="status">${escapeHtml(feedback.message)}</div>`
    : '<div class="backup-feedback is-empty" data-testid="backup-feedback" role="status" aria-live="polite"></div>';

  return `
    <div class="stats-sections">
      <div class="stats-kpi-grid" data-testid="stats-kpi-grid">
        <div class="kpi-card">
          <div class="kpi-value" data-testid="stats-matches-played">${stats.matchesPlayed}</div>
          <div class="kpi-label">Partidas</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-value" data-testid="stats-wins">${stats.wins}</div>
          <div class="kpi-label">Victorias</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-value" data-testid="stats-losses">${stats.losses}</div>
          <div class="kpi-label">Derrotas</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-value" data-testid="stats-winrate">${winRate}</div>
          <div class="kpi-label">% Victoria</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-value" data-testid="stats-current-streak">${stats.currentStreak}</div>
          <div class="kpi-label">Racha actual</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-value" data-testid="stats-best-streak">${stats.bestStreak}</div>
          <div class="kpi-label">Mejor racha</div>
        </div>
      </div>

      <section class="stats-block">
        <h3>Tus puntos por categoría</h3>
        <div class="stats-categories-grid" data-testid="stats-points-categories">
          <div class="cat-chip"><span>Envido</span><strong>${stats.pointsByCategory.envido}</strong></div>
          <div class="cat-chip"><span>Flor</span><strong>${stats.pointsByCategory.flor}</strong></div>
          <div class="cat-chip"><span>Truco / Manos</span><strong>${stats.pointsByCategory.truco}</strong></div>
        </div>
      </section>

      <section class="stats-block">
        <h3>Rendimiento por dificultad</h3>
        <table class="stats-table" data-testid="stats-difficulty-table">
          <thead>
            <tr>
              <th>Nivel</th>
              <th>PJ</th>
              <th>G</th>
              <th>P</th>
              <th>%</th>
            </tr>
          </thead>
          <tbody>${difficultyRows}</tbody>
        </table>
      </section>

      <section class="stats-block">
        <h3>Últimas partidas</h3>
        ${historyHtml}
      </section>

      <section class="stats-block backup-block">
        <h3>Respaldo local (.json)</h3>
        <p class="setting-desc">Exportá tus preferencias, estadísticas e historial (últimas 50 partidas) o restaurá un respaldo previo.</p>
        <div class="backup-actions">
          <button type="button" class="btn btn-secondary" data-testid="export-backup-btn">
            Exportar respaldo (.json)
          </button>
          <button type="button" class="btn btn-secondary" data-testid="import-backup-btn">
            Importar respaldo (.json)
          </button>
          <input
            type="file"
            accept=".json,application/json"
            class="sr-only"
            data-testid="import-backup-input"
            aria-label="Seleccionar archivo de respaldo JSON"
          />
        </div>
        ${feedbackHtml}
      </section>
    </div>
  `;
}
