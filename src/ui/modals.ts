import { PlayerObservation, Suit } from '../engine/index.js';
import { getDifficultySpec, getPersonalitySpec } from '../ai/index.js';
import { BotSpeed } from '../ai/types.js';
import { renderSuitIconSvg } from './card-svg.js';
import { renderScoreboardPanel } from './matchsticks-svg.js';
import { ActiveModal, EventLogEntry, UiSettings } from './types.js';

interface HierarchyRow {
  readonly tier: number;
  readonly label: string;
  readonly suits?: readonly Suit[];
}

const HIERARCHY_ROWS: readonly HierarchyRow[] = [
  { tier: 14, label: '1 de Espada (Ancho de Espada)', suits: ['espada'] },
  { tier: 13, label: '1 de Basto (Ancho de Basto)', suits: ['basto'] },
  { tier: 12, label: '7 de Espada', suits: ['espada'] },
  { tier: 11, label: '7 de Oro', suits: ['oro'] },
  { tier: 10, label: 'Todos los 3' },
  { tier: 9, label: 'Todos los 2' },
  { tier: 8, label: '1 de Copa y 1 de Oro (Anchos falsos)', suits: ['copa', 'oro'] },
  { tier: 7, label: 'Todos los 12 (Reyes)' },
  { tier: 6, label: 'Todos los 11 (Caballos)' },
  { tier: 5, label: 'Todos los 10 (Sotas)' },
  { tier: 4, label: '7 de Copa y 7 de Basto (Sietes falsos)', suits: ['copa', 'basto'] },
  { tier: 3, label: 'Todos los 6' },
  { tier: 2, label: 'Todos los 5' },
  { tier: 1, label: 'Todos los 4' },
];

export interface ModalCallbacks {
  readonly onClose: () => void;
  readonly onToggleHighContrast: () => void;
  readonly onChangeSpeed: (speed: BotSpeed) => void;
  readonly onRestartMatch: () => void;
  readonly onBackToMenu: () => void;
  readonly onConfirmMazo: () => void;
}

function renderHelpBody(): string {
  const rowsHtml = HIERARCHY_ROWS.map((row) => {
    const icons = row.suits
      ? row.suits.map((s) => renderSuitIconSvg(s, 15)).join('')
      : '<span class="tier-all-suits">4 palos</span>';
    return `
      <tr>
        <td class="tier-num">${row.tier}</td>
        <td class="tier-icons">${icons}</td>
        <td>${row.label}</td>
      </tr>
    `;
  }).join('');

  return `
    <div class="help-sections">
      <section class="help-block">
        <h3>Jerarquía de Truco (14 escalones)</h3>
        <div class="hierarchy-table-wrap">
          <table class="hierarchy-table">
            <thead>
              <tr><th>Fuerza</th><th>Palo</th><th>Naipe</th></tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </section>
      <section class="help-block">
        <h3>Cálculo de Envido y Flor</h3>
        <ul class="help-list">
          <li><strong>Valores:</strong> cartas del <code>1</code> al <code>7</code> valen su número; figuras (<code>10, 11, 12</code>) valen <code>0</code>.</li>
          <li><strong>Envido (2 del mismo palo):</strong> <code>20 + suma de las 2 mayores</code> (máx. 33). Con 3 palos distintos vale la carta más alta (<code>0..7</code>).</li>
          <li><strong>Empate:</strong> siempre gana el jugador que es <strong>Mano</strong>.</li>
          <li><strong>Flor (3 del mismo palo):</strong> <code>20 + suma de las 3 cartas</code> (máx. 38). Se canta antes de jugar en 1.ª baza y anula al Envido.</li>
        </ul>
      </section>
      <section class="help-block">
        <h3>Atajos de teclado (PC)</h3>
        <div class="shortcuts-grid">
          <div><kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> Jugar carta</div>
          <div><kbd>E</kbd> Envido</div>
          <div><kbd>R</kbd> Real Envido</div>
          <div><kbd>F</kbd> Falta / Al resto</div>
          <div><kbd>L</kbd> Flor</div>
          <div><kbd>C</kbd> Contraflor</div>
          <div><kbd>T</kbd> Truco / Retruco / Vale 4</div>
          <div><kbd>Q</kbd> Quiero</div>
          <div><kbd>N</kbd> No quiero / Me achico</div>
          <div><kbd>M</kbd> Irse al Mazo</div>
          <div><kbd>Enter</kbd> / <kbd>Espacio</kbd> Siguiente mano</div>
          <div><kbd>H</kbd> Ayuda · <kbd>Esc</kbd> Cerrar</div>
        </div>
      </section>
    </div>
  `;
}

function renderSettingsBody(settings: UiSettings, inMatch: boolean): string {
  const diffName = getDifficultySpec(settings.difficulty).name;
  const persName = getPersonalitySpec(settings.personality).name;
  const rivalSummary = `IA · ${diffName} (${persName})`;

  const matchActions = inMatch
    ? `
      <div class="settings-actions">
        <button type="button" class="btn btn-secondary" data-action="restart-match">Reiniciar partida</button>
        <button type="button" class="btn btn-danger" data-action="back-to-menu">Volver al menú</button>
      </div>
    `
    : '';

  return `
    <div class="settings-sections">
      <div class="setting-row">
        <div>
          <div class="setting-title">Rival activo</div>
          <div class="setting-desc" data-testid="settings-rival-label">${rivalSummary}</div>
        </div>
      </div>
      <div class="setting-row">
        <div>
          <div class="setting-title">Modo Alto Contraste</div>
          <div class="setting-desc">Refuerza bordes, textos y palos de las cartas.</div>
        </div>
        <button
          type="button"
          class="btn toggle-btn ${settings.highContrast ? 'is-on' : ''}"
          role="switch"
          aria-checked="${settings.highContrast ? 'true' : 'false'}"
          data-testid="toggle-high-contrast"
        >${settings.highContrast ? 'Activado' : 'Desactivado'}</button>
      </div>
      <div class="setting-row">
        <div>
          <div class="setting-title">Velocidad de la IA</div>
          <div class="setting-desc">Pausa antes de cada jugada rival.</div>
        </div>
        <div class="segmented" role="group" aria-label="Velocidad de la IA">
          <button
            type="button"
            class="seg-btn ${settings.speed === 'normal' ? 'is-selected' : ''}"
            data-speed="normal"
          >Normal</button>
          <button
            type="button"
            class="seg-btn ${settings.speed === 'fast' ? 'is-selected' : ''}"
            data-speed="fast"
          >Rápida</button>
        </div>
      </div>
      ${matchActions}
    </div>
  `;
}

function renderScoreboardBody(obs: PlayerObservation, logs: readonly EventLogEntry[]): string {
  const handLogs = logs.filter((entry) => entry.handNumber === obs.handNumber);
  const logHtml =
    handLogs.length > 0
      ? handLogs
          .slice(-10)
          .reverse()
          .map((e) => `<li class="log-item tone-${e.tone}">${e.text}</li>`)
          .join('')
      : '<li class="log-item tone-neutral">Sin eventos todavía en esta mano.</li>';

  return `
    <div class="scoreboard-modal-body">
      ${renderScoreboardPanel(obs.teams, obs.config.targetScore)}
      <div class="hand-log-block">
        <h3>Mano ${obs.handNumber}</h3>
        <ul class="hand-log-list">${logHtml}</ul>
      </div>
    </div>
  `;
}

function renderMazoConfirmBody(obs: PlayerObservation): string {
  const info =
    obs.trickIndex === 0 && obs.config.mazoPrimeraValeDos && obs.envido.status === 'OPEN'
      ? 'En 1.ª baza sin Envido cerrado el mazo entrega 2 puntos.'
      : 'Entregás la mano actual al rival.';

  return `
    <div class="mazo-confirm-body">
      <p>${info}</p>
      <div class="mazo-confirm-actions">
        <button type="button" class="btn btn-secondary" data-testid="cancel-mazo-btn">Cancelar</button>
        <button type="button" class="btn btn-danger" data-testid="confirm-mazo-btn">Sí, irme al mazo</button>
      </div>
    </div>
  `;
}

export function renderModal(
  container: HTMLElement,
  modal: ActiveModal,
  settings: UiSettings,
  obs: PlayerObservation | null,
  logs: readonly EventLogEntry[],
  callbacks: ModalCallbacks,
): void {
  if (modal === 'none') {
    container.innerHTML = '';
    return;
  }

  let title = '';
  let body = '';
  let sizeClass = 'modal-md';

  switch (modal) {
    case 'help':
      title = 'Ayuda rápida — Truco Argentino';
      body = renderHelpBody();
      sizeClass = 'modal-lg';
      break;
    case 'settings':
      title = 'Ajustes';
      body = renderSettingsBody(settings, obs !== null);
      break;
    case 'scoreboard':
      title = `Tanteador (${obs?.config.targetScore ?? 30} pts)`;
      body = obs ? renderScoreboardBody(obs, logs) : '';
      break;
    case 'mazo_confirm':
      title = '¿Irte al mazo?';
      body = obs ? renderMazoConfirmBody(obs) : '';
      sizeClass = 'modal-sm';
      break;
  }

  container.innerHTML = `
    <div class="modal-backdrop" data-testid="modal-backdrop">
      <div
        class="modal-dialog ${sizeClass}"
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
        data-testid="modal-${modal}"
      >
        <div class="modal-header">
          <h2 id="modal-title">${title}</h2>
          <button type="button" class="icon-btn modal-close-btn" aria-label="Cerrar ventana" data-testid="modal-close-btn">✕</button>
        </div>
        <div class="modal-content">
          ${body}
        </div>
      </div>
    </div>
  `;

  const backdrop = container.querySelector<HTMLElement>('[data-testid="modal-backdrop"]');
  const dialog = container.querySelector<HTMLElement>('[role="dialog"]');
  const closeBtn = container.querySelector<HTMLButtonElement>('[data-testid="modal-close-btn"]');

  backdrop?.addEventListener('click', (event) => {
    if (event.target === backdrop) {
      callbacks.onClose();
    }
  });
  closeBtn?.addEventListener('click', () => callbacks.onClose());

  container.querySelector('[data-testid="toggle-high-contrast"]')?.addEventListener('click', () => {
    callbacks.onToggleHighContrast();
  });

  container.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const speed = btn.dataset.speed === 'fast' ? 'fast' : 'normal';
      callbacks.onChangeSpeed(speed);
    });
  });

  container.querySelector('[data-action="restart-match"]')?.addEventListener('click', () => {
    callbacks.onRestartMatch();
  });

  container.querySelector('[data-action="back-to-menu"]')?.addEventListener('click', () => {
    callbacks.onBackToMenu();
  });

  container.querySelector('[data-testid="cancel-mazo-btn"]')?.addEventListener('click', () => {
    callbacks.onClose();
  });

  container.querySelector('[data-testid="confirm-mazo-btn"]')?.addEventListener('click', () => {
    callbacks.onConfirmMazo();
  });

  if (dialog) {
    dialog.addEventListener('keydown', (event) => {
      if (event.key !== 'Tab') {
        return;
      }
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusable.length === 0) {
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });

    const initialFocus =
      dialog.querySelector<HTMLElement>('[data-testid="cancel-mazo-btn"]') ?? closeBtn;
    initialFocus?.focus();
  }
}
