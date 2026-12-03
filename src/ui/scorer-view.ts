import { escapeHtml } from './html-escape.js';
import { renderMatchsticksColumnSvg } from './matchsticks-svg.js';
import { renderSubscreenHeader } from './setup-components.js';

export const SCORER_STORAGE_KEY = 'truco_scorer';

export interface ScorerState {
  readonly teamAName: string;
  readonly teamBName: string;
  readonly scoreA: number;
  readonly scoreB: number;
  readonly targetScore: 15 | 30;
}

export const DEFAULT_SCORER_STATE: ScorerState = {
  teamAName: 'Nosotros',
  teamBName: 'Ellos',
  scoreA: 0,
  scoreB: 0,
  targetScore: 30,
};

export interface ScorerCallbacks {
  readonly onBack: () => void;
  readonly onChangeTarget: (targetScore: 15 | 30) => void;
  readonly onRequestReset: () => void;
  readonly onConfirmReset: () => void;
  readonly onCancelReset: () => void;
  readonly onDeltaScore: (team: 'A' | 'B', delta: 1 | -1) => void;
  readonly onRenameTeam: (team: 'A' | 'B', name: string) => void;
}

export function sanitizeScorerTeamName(raw: string, fallback: string): string {
  const clean = raw
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .trim()
    .replace(/\s+/g, ' ');
  return clean.length > 0 ? clean.slice(0, 16) : fallback;
}

export function sanitizeScorerState(raw: unknown): ScorerState {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return DEFAULT_SCORER_STATE;
  }
  const rec = raw as Record<string, unknown>;
  const targetScore: 15 | 30 = rec.targetScore === 15 ? 15 : 30;
  const clampScore = (v: unknown): number =>
    typeof v === 'number' && Number.isFinite(v)
      ? Math.max(0, Math.min(targetScore, Math.floor(v)))
      : 0;
  return {
    teamAName:
      typeof rec.teamAName === 'string'
        ? sanitizeScorerTeamName(rec.teamAName, 'Nosotros')
        : 'Nosotros',
    teamBName:
      typeof rec.teamBName === 'string'
        ? sanitizeScorerTeamName(rec.teamBName, 'Ellos')
        : 'Ellos',
    scoreA: clampScore(rec.scoreA),
    scoreB: clampScore(rec.scoreB),
    targetScore,
  };
}

export function readScorerState(): ScorerState {
  try {
    if (typeof localStorage === 'undefined') {
      return DEFAULT_SCORER_STATE;
    }
    const raw = localStorage.getItem(SCORER_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_SCORER_STATE;
    }
    return sanitizeScorerState(JSON.parse(raw));
  } catch {
    return DEFAULT_SCORER_STATE;
  }
}

export function writeScorerState(state: ScorerState): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SCORER_STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // Tolerate Safari Private / quota errors cleanly
  }
}

function getZoneLabel(score: number, targetScore: 15 | 30): string {
  if (targetScore === 15) {
    return `${score} / 15`;
  }
  if (score >= 15) {
    return `${score - 15} buenas`;
  }
  return `${score} malas`;
}

export function renderScorerView(
  container: HTMLElement,
  state: ScorerState,
  prevScores: readonly [number, number],
  confirmResetOpen: boolean,
  wakeLockActive: boolean,
  callbacks: ScorerCallbacks,
): void {
  const hasAnyScore = state.scoreA > 0 || state.scoreB > 0;
  const resetArmed = confirmResetOpen && hasAnyScore;
  const winnerName =
    state.scoreA >= state.targetScore
      ? state.teamAName
      : state.scoreB >= state.targetScore
        ? state.teamBName
        : null;

  const targetToggleHtml = `
    <div class="segmented scorer-header-toggle" role="group" aria-label="Puntaje objetivo">
      <button
        type="button"
        class="seg-btn ${state.targetScore === 15 ? 'is-selected' : ''}"
        data-testid="scorer-target-15"
        aria-label="Anotador a 15 puntos"
        aria-pressed="${state.targetScore === 15 ? 'true' : 'false'}"
      >15</button>
      <button
        type="button"
        class="seg-btn ${state.targetScore === 30 ? 'is-selected' : ''}"
        data-testid="scorer-target-30"
        aria-label="Anotador a 30 puntos"
        aria-pressed="${state.targetScore === 30 ? 'true' : 'false'}"
      >30</button>
    </div>
  `;

  const victoryBanner = winnerName
    ? `
      <div class="scorer-victory-banner" data-testid="scorer-victory-banner" role="status">
        <span class="scorer-victory-copy">
          <strong>¡Ganó ${escapeHtml(winnerName)}!</strong> (${state.scoreA}–${state.scoreB})
        </span>
        <button type="button" class="btn btn-cta scorer-new-btn" data-testid="scorer-new-game-btn">
          Nueva partida
        </button>
      </div>
    `
    : '';

  const resetControlHtml = resetArmed
    ? `
      <div class="scorer-confirm-inline" data-testid="scorer-confirm-bar" role="status">
        <button type="button" class="btn btn-danger scorer-reset-confirm-btn" data-testid="scorer-reset-confirm-btn">
          Confirmar reinicio
        </button>
        <button type="button" class="btn btn-secondary scorer-reset-cancel-btn" data-testid="scorer-reset-cancel-btn">
          Cancelar
        </button>
      </div>
    `
    : `
      <button
        type="button"
        class="btn btn-secondary scorer-reset-btn"
        data-testid="scorer-reset-btn"
        ${!hasAnyScore ? 'disabled' : ''}
      >Reiniciar</button>
    `;

  container.innerHTML = `
    <main class="subscreen-page scorer-screen" data-testid="scorer-screen">
      ${renderSubscreenHeader('Anotador', 'scorer-back-btn', targetToggleHtml)}

      <div class="scorer-shell">
        ${victoryBanner}

        <section
          class="scorer-board ${state.targetScore === 15 ? 'is-target-15' : 'is-target-30'}"
          data-target-score="${state.targetScore}"
          aria-label="Anotador de fósforos"
        >
          <div class="scorer-col ${state.scoreA >= state.targetScore ? 'is-winner-col' : ''}">
            <label for="scorer-name-a" class="sr-only">Nombre equipo 1</label>
            <input
              id="scorer-name-a"
              type="text"
              maxlength="16"
              class="scorer-name-input"
              data-testid="scorer-name-a"
              value="${escapeHtml(state.teamAName)}"
              aria-label="Nombre primer equipo"
            />
            <div class="scorer-score-readout">
              <div class="scorer-num" data-testid="scorer-score-a">${state.scoreA}</div>
              <div class="scorer-zone-label">${getZoneLabel(state.scoreA, state.targetScore)}</div>
            </div>
            <div class="scorer-sticks-wrap">
              ${renderMatchsticksColumnSvg(state.scoreA, state.targetScore, prevScores[0])}
            </div>
            <div class="scorer-btn-row">
              <button
                type="button"
                class="btn btn-secondary scorer-step-btn"
                data-testid="scorer-dec-a"
                aria-label="Restar 1 punto a ${escapeHtml(state.teamAName)}"
                ${state.scoreA <= 0 ? 'disabled' : ''}
              >−1</button>
              <button
                type="button"
                class="btn scorer-inc-btn"
                data-testid="scorer-inc-a"
                aria-label="Sumar 1 punto a ${escapeHtml(state.teamAName)}"
                ${state.scoreA >= state.targetScore ? 'disabled' : ''}
              >+1</button>
            </div>
          </div>

          <div class="scorer-divider" aria-hidden="true"></div>

          <div class="scorer-col ${state.scoreB >= state.targetScore ? 'is-winner-col' : ''}">
            <label for="scorer-name-b" class="sr-only">Nombre equipo 2</label>
            <input
              id="scorer-name-b"
              type="text"
              maxlength="16"
              class="scorer-name-input"
              data-testid="scorer-name-b"
              value="${escapeHtml(state.teamBName)}"
              aria-label="Nombre segundo equipo"
            />
            <div class="scorer-score-readout">
              <div class="scorer-num" data-testid="scorer-score-b">${state.scoreB}</div>
              <div class="scorer-zone-label">${getZoneLabel(state.scoreB, state.targetScore)}</div>
            </div>
            <div class="scorer-sticks-wrap">
              ${renderMatchsticksColumnSvg(state.scoreB, state.targetScore, prevScores[1])}
            </div>
            <div class="scorer-btn-row">
              <button
                type="button"
                class="btn btn-secondary scorer-step-btn"
                data-testid="scorer-dec-b"
                aria-label="Restar 1 punto a ${escapeHtml(state.teamBName)}"
                ${state.scoreB <= 0 ? 'disabled' : ''}
              >−1</button>
              <button
                type="button"
                class="btn scorer-inc-btn"
                data-testid="scorer-inc-b"
                aria-label="Sumar 1 punto a ${escapeHtml(state.teamBName)}"
                ${state.scoreB >= state.targetScore ? 'disabled' : ''}
              >+1</button>
            </div>
          </div>
        </section>

        <footer class="scorer-footer">
          <div class="scorer-footer-meta">
            <span>Guardado local</span>
            ${wakeLockActive ? '<span class="wake-lock-badge">Pantalla activa</span>' : ''}
          </div>
          <div class="scorer-footer-reset">
            ${resetControlHtml}
          </div>
        </footer>
      </div>
    </main>
  `;

  container.querySelector('[data-testid="scorer-back-btn"]')?.addEventListener('click', () => {
    callbacks.onBack();
  });
  container.querySelector('[data-testid="scorer-target-15"]')?.addEventListener('click', () => {
    callbacks.onChangeTarget(15);
  });
  container.querySelector('[data-testid="scorer-target-30"]')?.addEventListener('click', () => {
    callbacks.onChangeTarget(30);
  });
  container.querySelector('[data-testid="scorer-reset-btn"]')?.addEventListener('click', () => {
    if (hasAnyScore) {
      callbacks.onRequestReset();
    }
  });
  container.querySelector('[data-testid="scorer-reset-confirm-btn"]')?.addEventListener('click', () => {
    callbacks.onConfirmReset();
  });
  container.querySelector('[data-testid="scorer-new-game-btn"]')?.addEventListener('click', () => {
    callbacks.onConfirmReset();
  });
  container.querySelector('[data-testid="scorer-reset-cancel-btn"]')?.addEventListener('click', () => {
    callbacks.onCancelReset();
  });

  container.querySelector('[data-testid="scorer-inc-a"]')?.addEventListener('click', () => {
    callbacks.onDeltaScore('A', 1);
  });
  container.querySelector('[data-testid="scorer-dec-a"]')?.addEventListener('click', () => {
    callbacks.onDeltaScore('A', -1);
  });
  container.querySelector('[data-testid="scorer-inc-b"]')?.addEventListener('click', () => {
    callbacks.onDeltaScore('B', 1);
  });
  container.querySelector('[data-testid="scorer-dec-b"]')?.addEventListener('click', () => {
    callbacks.onDeltaScore('B', -1);
  });

  const bindName = (testId: string, team: 'A' | 'B'): void => {
    const input = container.querySelector<HTMLInputElement>(`[data-testid="${testId}"]`);
    if (!input) return;
    input.addEventListener('change', () => {
      callbacks.onRenameTeam(team, input.value);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        input.blur();
      }
    });
  };
  bindName('scorer-name-a', 'A');
  bindName('scorer-name-b', 'B');
}
