import { escapeHtml } from './html-escape.js';
import { patchScorerMatchsticksSvg, renderMatchsticksColumnSvg } from './matchsticks-svg.js';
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

interface ScorerMountContext {
  state: ScorerState;
  renderedScores: readonly [number, number];
  renderedWinner: string | null;
  renderedResetArmed: boolean;
  renderedHasAnyScore: boolean;
  renderedWakeLock: boolean;
  callbacks: ScorerCallbacks;
}

const MOUNTED_SCORER_CONTEXTS = new WeakMap<Element, ScorerMountContext>();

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

export function isBuenasZone(score: number, targetScore: 15 | 30): boolean {
  return targetScore === 30 && score >= 15;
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

function getWinnerName(state: ScorerState): string | null {
  if (state.scoreA >= state.targetScore) return state.teamAName;
  if (state.scoreB >= state.targetScore) return state.teamBName;
  return null;
}

function buildVictoryBannerHtml(winnerName: string | null, state: ScorerState): string {
  if (!winnerName) return '';
  return `
    <div class="scorer-victory-banner" data-testid="scorer-victory-banner" role="status">
      <span class="scorer-victory-copy">
        <strong>¡Ganó ${escapeHtml(winnerName)}!</strong> (${state.scoreA}–${state.scoreB})
      </span>
      <button type="button" class="btn btn-cta scorer-new-btn" data-testid="scorer-new-game-btn">
        Nueva partida
      </button>
    </div>
  `;
}

function buildResetControlHtml(resetArmed: boolean, hasAnyScore: boolean): string {
  if (resetArmed) {
    return `
      <div class="scorer-confirm-inline" data-testid="scorer-confirm-bar" role="status">
        <button type="button" class="btn btn-danger scorer-reset-confirm-btn" data-testid="scorer-reset-confirm-btn">
          Confirmar reinicio
        </button>
        <button type="button" class="btn btn-secondary scorer-reset-cancel-btn" data-testid="scorer-reset-cancel-btn">
          Cancelar
        </button>
      </div>
    `;
  }
  return `
    <button
      type="button"
      class="btn btn-secondary scorer-reset-btn"
      data-testid="scorer-reset-btn"
      ${!hasAnyScore ? 'disabled' : ''}
    >Reiniciar</button>
  `;
}

function buildWakeLockHtml(wakeLockActive: boolean): string {
  return wakeLockActive ? '<span class="wake-lock-badge">Pantalla activa</span>' : '';
}

function patchColumn(
  screenEl: Element,
  team: 'A' | 'B',
  score: number,
  prevScore: number,
  teamName: string,
  targetScore: 15 | 30,
): void {
  const lower = team === 'A' ? 'a' : 'b';
  const colEl = screenEl.querySelector(`[data-scorer-col="${team}"]`);
  if (colEl) {
    if (score >= targetScore) {
      colEl.classList.add('is-winner-col');
    } else {
      colEl.classList.remove('is-winner-col');
    }
  }

  const nameInput = screenEl.querySelector<HTMLInputElement>(`[data-testid="scorer-name-${lower}"]`);
  if (
    nameInput &&
    (typeof document === 'undefined' || document.activeElement !== nameInput) &&
    nameInput.value !== teamName
  ) {
    nameInput.value = teamName;
  }

  const numEl = screenEl.querySelector(`[data-testid="scorer-score-${lower}"]`);
  if (numEl && score !== prevScore) {
    numEl.textContent = String(score);
    numEl.classList.remove('is-bumped', 'is-decrement');
    void numEl.getBoundingClientRect?.();
    numEl.classList.add(score > prevScore ? 'is-bumped' : 'is-decrement');
  }

  const zoneEl = screenEl.querySelector(`[data-scorer-zone="${team}"]`);
  if (zoneEl) {
    zoneEl.textContent = getZoneLabel(score, targetScore);
    if (isBuenasZone(score, targetScore)) {
      zoneEl.classList.add('is-buenas');
    } else {
      zoneEl.classList.remove('is-buenas');
    }
  }

  const svgEl = screenEl.querySelector(`[data-scorer-sticks="${team}"] svg`);
  if (svgEl && score !== prevScore) {
    patchScorerMatchsticksSvg(svgEl, score, prevScore, targetScore);
  }

  const decBtn = screenEl.querySelector<HTMLButtonElement>(`[data-testid="scorer-dec-${lower}"]`);
  if (decBtn) {
    decBtn.disabled = score <= 0;
    decBtn.setAttribute('aria-label', `Restar 1 punto a ${teamName}`);
  }

  const incBtn = screenEl.querySelector<HTMLButtonElement>(`[data-testid="scorer-inc-${lower}"]`);
  if (incBtn) {
    incBtn.disabled = score >= targetScore;
    incBtn.setAttribute('aria-label', `Sumar 1 punto a ${teamName}`);
  }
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
  const winnerName = getWinnerName(state);

  const existingScreen = container.querySelector?.('[data-testid="scorer-screen"]') ?? null;
  const existingCtx = existingScreen ? MOUNTED_SCORER_CONTEXTS.get(existingScreen) : undefined;
  const existingTarget = existingScreen
    ?.querySelector?.('.scorer-board')
    ?.getAttribute?.('data-target-score');

  if (existingScreen && existingCtx && existingTarget === String(state.targetScore)) {
    const [prevScoreA, prevScoreB] = existingCtx.renderedScores;
    existingCtx.callbacks = callbacks;
    existingCtx.state = state;

    patchColumn(existingScreen, 'A', state.scoreA, prevScoreA, state.teamAName, state.targetScore);
    patchColumn(existingScreen, 'B', state.scoreB, prevScoreB, state.teamBName, state.targetScore);

    const scoreChanged = prevScoreA !== state.scoreA || prevScoreB !== state.scoreB;
    if (
      winnerName !== existingCtx.renderedWinner ||
      (winnerName !== null && scoreChanged)
    ) {
      const victorySlot = existingScreen.querySelector('[data-scorer-victory-slot]');
      if (victorySlot) {
        victorySlot.innerHTML = buildVictoryBannerHtml(winnerName, state);
      }
    }

    if (wakeLockActive !== existingCtx.renderedWakeLock) {
      const wakeSlot = existingScreen.querySelector('[data-scorer-wakelock-slot]');
      if (wakeSlot) {
        wakeSlot.innerHTML = buildWakeLockHtml(wakeLockActive);
      }
    }

    const resetSlot = existingScreen.querySelector('[data-scorer-reset-slot]');
    if (resetSlot) {
      if (resetArmed !== existingCtx.renderedResetArmed) {
        resetSlot.innerHTML = buildResetControlHtml(resetArmed, hasAnyScore);
      } else if (!resetArmed && hasAnyScore !== existingCtx.renderedHasAnyScore) {
        const resetBtn = resetSlot.querySelector<HTMLButtonElement>('[data-testid="scorer-reset-btn"]');
        if (resetBtn) {
          resetBtn.disabled = !hasAnyScore;
        } else {
          resetSlot.innerHTML = buildResetControlHtml(resetArmed, hasAnyScore);
        }
      }
    }

    existingCtx.renderedScores = [state.scoreA, state.scoreB];
    existingCtx.renderedWinner = winnerName;
    existingCtx.renderedResetArmed = resetArmed;
    existingCtx.renderedHasAnyScore = hasAnyScore;
    existingCtx.renderedWakeLock = wakeLockActive;
    return;
  }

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

  const victoryBanner = buildVictoryBannerHtml(winnerName, state);
  const resetControlHtml = buildResetControlHtml(resetArmed, hasAnyScore);
  const buenasA = isBuenasZone(state.scoreA, state.targetScore);
  const buenasB = isBuenasZone(state.scoreB, state.targetScore);

  container.innerHTML = `
    <main class="subscreen-page scorer-screen" data-testid="scorer-screen">
      ${renderSubscreenHeader('Anotador', 'scorer-back-btn', targetToggleHtml)}

      <div class="scorer-shell">
        <div class="scorer-victory-slot" data-scorer-victory-slot>${victoryBanner}</div>

        <section
          class="scorer-board ${state.targetScore === 15 ? 'is-target-15' : 'is-target-30'}"
          data-target-score="${state.targetScore}"
          aria-label="Anotador de fósforos"
        >
          <div class="scorer-col ${state.scoreA >= state.targetScore ? 'is-winner-col' : ''}" data-scorer-col="A">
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
              <div class="scorer-zone-label ${buenasA ? 'is-buenas' : ''}" data-scorer-zone="A">${getZoneLabel(state.scoreA, state.targetScore)}</div>
            </div>
            <div class="scorer-sticks-wrap" data-scorer-sticks="A">
              ${renderMatchsticksColumnSvg(state.scoreA, state.targetScore, prevScores[0], {
                variant: 'scorer',
                renderAllSlots: true,
              })}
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

          <div class="scorer-col ${state.scoreB >= state.targetScore ? 'is-winner-col' : ''}" data-scorer-col="B">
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
              <div class="scorer-zone-label ${buenasB ? 'is-buenas' : ''}" data-scorer-zone="B">${getZoneLabel(state.scoreB, state.targetScore)}</div>
            </div>
            <div class="scorer-sticks-wrap" data-scorer-sticks="B">
              ${renderMatchsticksColumnSvg(state.scoreB, state.targetScore, prevScores[1], {
                variant: 'scorer',
                renderAllSlots: true,
              })}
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
            <span data-scorer-wakelock-slot>${buildWakeLockHtml(wakeLockActive)}</span>
          </div>
          <div class="scorer-footer-reset" data-scorer-reset-slot>
            ${resetControlHtml}
          </div>
        </footer>
      </div>
    </main>
  `;

  const mountedScreen = container.querySelector?.('[data-testid="scorer-screen"]') ?? null;
  if (!mountedScreen) return;

  MOUNTED_SCORER_CONTEXTS.set(mountedScreen, {
    state,
    renderedScores: [state.scoreA, state.scoreB],
    renderedWinner: winnerName,
    renderedResetArmed: resetArmed,
    renderedHasAnyScore: hasAnyScore,
    renderedWakeLock: wakeLockActive,
    callbacks,
  });

  mountedScreen.addEventListener('click', (event) => {
    const target = event.target as Element | null;
    const actionEl = target?.closest?.('[data-testid]');
    if (!actionEl) return;
    const currentCtx = MOUNTED_SCORER_CONTEXTS.get(mountedScreen);
    if (!currentCtx) return;

    switch (actionEl.getAttribute('data-testid')) {
      case 'scorer-back-btn':
        currentCtx.callbacks.onBack();
        break;
      case 'scorer-target-15':
        currentCtx.callbacks.onChangeTarget(15);
        break;
      case 'scorer-target-30':
        currentCtx.callbacks.onChangeTarget(30);
        break;
      case 'scorer-reset-btn':
        if (currentCtx.state.scoreA > 0 || currentCtx.state.scoreB > 0) {
          currentCtx.callbacks.onRequestReset();
        }
        break;
      case 'scorer-reset-confirm-btn':
      case 'scorer-new-game-btn':
        currentCtx.callbacks.onConfirmReset();
        break;
      case 'scorer-reset-cancel-btn':
        currentCtx.callbacks.onCancelReset();
        break;
      case 'scorer-inc-a':
        currentCtx.callbacks.onDeltaScore('A', 1);
        break;
      case 'scorer-dec-a':
        currentCtx.callbacks.onDeltaScore('A', -1);
        break;
      case 'scorer-inc-b':
        currentCtx.callbacks.onDeltaScore('B', 1);
        break;
      case 'scorer-dec-b':
        currentCtx.callbacks.onDeltaScore('B', -1);
        break;
    }
  });

  const bindName = (testId: string, team: 'A' | 'B'): void => {
    const input = mountedScreen.querySelector<HTMLInputElement>(`[data-testid="${testId}"]`);
    if (!input) return;
    input.addEventListener('change', () => {
      const currentCtx = MOUNTED_SCORER_CONTEXTS.get(mountedScreen);
      const cleaned = sanitizeScorerTeamName(
        input.value,
        team === 'A' ? 'Nosotros' : 'Ellos',
      );
      if (input.value !== cleaned) {
        input.value = cleaned;
      }
      currentCtx?.callbacks.onRenameTeam(team, cleaned);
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
