import { Card } from '../engine/index.js';
import { DIVISIONS, DivisionSpec, getDivisionForElo } from '../competition/index.js';
import { getCardAriaLabel, renderCardSvg } from './card-svg.js';
import { renderSubscreenHeader } from './setup-components.js';
import { AcademyTab, RulesSubTab } from './types.js';

export interface LearnCallbacks {
  readonly onBack: () => void;
  readonly onChangeAcademyTab: (tab: AcademyTab) => void;
  readonly onChangeRulesSubTab: (subTab: RulesSubTab) => void;
  readonly onStartTutorial: () => void;
  readonly onPlayFirstMatch: () => void;
}

interface HierarchyShowcaseRow {
  readonly tier: number;
  readonly title: string;
  readonly note: string;
  readonly cards: readonly Card[];
}

const HIERARCHY_CARDS: readonly HierarchyShowcaseRow[] = [
  {
    tier: 14,
    title: 'Ancho de Espada (1E)',
    note: 'La carta más fuerte de todo el mazo.',
    cards: [{ id: '1_espada', suit: 'espada', rank: 1 }],
  },
  {
    tier: 13,
    title: 'Ancho de Basto (1B)',
    note: 'Segunda brava.',
    cards: [{ id: '1_basto', suit: 'basto', rank: 1 }],
  },
  {
    tier: 12,
    title: 'Siete de Espada (7E)',
    note: 'Tercera brava.',
    cards: [{ id: '7_espada', suit: 'espada', rank: 7 }],
  },
  {
    tier: 11,
    title: 'Siete de Oro (7O)',
    note: 'Cuarta brava.',
    cards: [{ id: '7_oro', suit: 'oro', rank: 7 }],
  },
  {
    tier: 10,
    title: 'Todos los 3',
    note: 'Empatan entre sí (Parda).',
    cards: [{ id: '3_oro', suit: 'oro', rank: 3 }],
  },
  {
    tier: 9,
    title: 'Todos los 2',
    note: 'Más fuertes que los anchos falsos.',
    cards: [{ id: '2_basto', suit: 'basto', rank: 2 }],
  },
  {
    tier: 8,
    title: 'Anchos falsos (1O y 1C)',
    note: '1 de Oro y 1 de Copa.',
    cards: [
      { id: '1_oro', suit: 'oro', rank: 1 },
      { id: '1_copa', suit: 'copa', rank: 1 },
    ],
  },
  {
    tier: 7,
    title: 'Reyes (12)',
    note: 'Las figuras más altas.',
    cards: [{ id: '12_espada', suit: 'espada', rank: 12 }],
  },
  {
    tier: 6,
    title: 'Caballos (11)',
    note: 'Debajo de los 12.',
    cards: [{ id: '11_copa', suit: 'copa', rank: 11 }],
  },
  {
    tier: 5,
    title: 'Sotas (10)',
    note: 'Debajo de los 11.',
    cards: [{ id: '10_oro', suit: 'oro', rank: 10 }],
  },
  {
    tier: 4,
    title: 'Sietes falsos (7C y 7B)',
    note: '7 de Copa y 7 de Basto.',
    cards: [
      { id: '7_copa', suit: 'copa', rank: 7 },
      { id: '7_basto', suit: 'basto', rank: 7 },
    ],
  },
  {
    tier: 3,
    title: 'Todos los 6',
    note: 'Cartas bajas.',
    cards: [{ id: '6_oro', suit: 'oro', rank: 6 }],
  },
  {
    tier: 2,
    title: 'Todos los 5',
    note: 'Penúltimo escalón.',
    cards: [{ id: '5_basto', suit: 'basto', rank: 5 }],
  },
  {
    tier: 1,
    title: 'Todos los 4',
    note: 'Las más chicas (al 4 no se le canta en 3.ª).',
    cards: [{ id: '4_copa', suit: 'copa', rank: 4 }],
  },
];

interface EnvidoExample {
  readonly title: string;
  readonly total: string;
  readonly formula: string;
  readonly cards: readonly [Card, Card, Card];
}

const ENVIDO_EXAMPLES: readonly EnvidoExample[] = [
  {
    title: '2 cartas del mismo palo',
    total: '31 pts',
    formula: '7 + 4 + 20 = 31 (el 3 de Basto queda afuera)',
    cards: [
      { id: '7_oro', suit: 'oro', rank: 7 },
      { id: '4_oro', suit: 'oro', rank: 4 },
      { id: '3_basto', suit: 'basto', rank: 3 },
    ],
  },
  {
    title: '3 cartas del mismo palo (con Flor)',
    total: '33 pts',
    formula: 'Envido elige las 2 mayores: 7 + 6 + 20 = 33',
    cards: [
      { id: '7_espada', suit: 'espada', rank: 7 },
      { id: '6_espada', suit: 'espada', rank: 6 },
      { id: '2_espada', suit: 'espada', rank: 2 },
    ],
  },
  {
    title: 'Figuras (10, 11, 12) valen 0',
    total: '25 pts',
    formula: '12 vale 0 → 5 + 0 + 20 = 25 de Copa',
    cards: [
      { id: '12_copa', suit: 'copa', rank: 12 },
      { id: '5_copa', suit: 'copa', rank: 5 },
      { id: '1_espada', suit: 'espada', rank: 1 },
    ],
  },
  {
    title: '3 palos distintos (sin suma)',
    total: '7 pts',
    formula: 'Vale la carta más alta (7). Si empatan, gana quien es MANO.',
    cards: [
      { id: '7_basto', suit: 'basto', rank: 7 },
      { id: '12_oro', suit: 'oro', rank: 12 },
      { id: '1_copa', suit: 'copa', rank: 1 },
    ],
  },
];

function renderMiniCardGroup(cards: readonly Card[]): string {
  return cards
    .map(
      (c) =>
        `<div class="learn-mini-card" title="${getCardAriaLabel(c)}" aria-label="${getCardAriaLabel(c)}">${renderCardSvg(c)}</div>`,
    )
    .join('');
}

function renderHierarchyTab(): string {
  const rowsHtml = HIERARCHY_CARDS.map(
    (row) => `
      <div class="hierarchy-visual-row">
        <span class="hierarchy-tier-badge">${row.tier}</span>
        <div class="hierarchy-mini-pair">${renderMiniCardGroup(row.cards)}</div>
        <div class="hierarchy-copy">
          <strong>${row.title}</strong>
          <span>${row.note}</span>
        </div>
      </div>
    `,
  ).join('');

  return `
    <section class="learn-section" data-testid="learn-hierarchy-section">
      <p class="learn-lead">Se juega al mejor de 3 bazas. Si empatás la 1.ª («Parda»), define la 2.ª.</p>
      <div class="hierarchy-visual-grid">
        ${rowsHtml}
      </div>
    </section>
  `;
}

function renderEnvidoTab(): string {
  const cardsHtml = ENVIDO_EXAMPLES.map(
    (ex) => `
      <article class="envido-example-card">
        <div class="envido-example-head">
          <strong>${ex.title}</strong>
          <span class="envido-example-pts">${ex.total}</span>
        </div>
        <div class="envido-example-hand">${renderMiniCardGroup(ex.cards)}</div>
        <p class="envido-example-formula">${ex.formula}</p>
      </article>
    `,
  ).join('');

  return `
    <section class="learn-section" data-testid="learn-envido-section">
      <p class="learn-lead">El Envido se canta solo en la 1.ª baza antes de jugar tu carta (salvo contra un Truco inicial).</p>
      <div class="envido-examples-grid">
        ${cardsHtml}
      </div>
    </section>
  `;
}

function renderCallsTab(): string {
  return `
    <section class="learn-section" data-testid="learn-calls-section">
      <div class="calls-cards-list">
        <div class="calls-group-card">
          <h3>Truco (valor de la mano)</h3>
          <table class="learn-calls-table">
            <thead><tr><th>Canto</th><th>Si quiere</th><th>Si no quiere</th></tr></thead>
            <tbody>
              <tr><td><strong>Sin cantar</strong></td><td>1 pt</td><td>—</td></tr>
              <tr><td><strong>Truco</strong></td><td>2 pts</td><td>1 pt</td></tr>
              <tr><td><strong>Quiero Retruco</strong></td><td>3 pts</td><td>2 pts</td></tr>
              <tr><td><strong>Quiero Vale 4</strong></td><td>4 pts</td><td>3 pts</td></tr>
            </tbody>
          </table>
          <p class="calls-note">Solo quien aceptó el último canto («dueño del Quiero») puede subir al escalón siguiente. En 3.ª baza clásica, no se canta con un 4 ni a un 4.</p>
        </div>

        <div class="calls-group-card">
          <h3>Envido y Flor (tantos)</h3>
          <table class="learn-calls-table">
            <thead><tr><th>Canto</th><th>Si quiere</th><th>Si no quiere</th></tr></thead>
            <tbody>
              <tr><td><strong>Envido</strong></td><td>2 pts</td><td>1 pt</td></tr>
              <tr><td><strong>Real Envido</strong></td><td>3 pts</td><td>1 pt</td></tr>
              <tr><td><strong>Falta Envido</strong></td><td>Faltan al líder*</td><td>1 pt (o cadena)</td></tr>
              <tr><td><strong>Flor / Contraflor</strong></td><td>3 a 6 pts</td><td>3 a 4 pts</td></tr>
            </tbody>
          </table>
          <p class="calls-note">*En estándar a 30 pts, si ambos están en Malas (&lt;15), la Falta Envido gana el partido directo.</p>
        </div>
      </div>
    </section>
  `;
}

function formatRankRange(div: DivisionSpec): string {
  if (div.maxElo === null) {
    return `${div.minElo}+ Elo`;
  }
  return `${div.minElo} – ${div.maxElo} Elo`;
}

function renderTutorialsPanel(): string {
  return `
    <section class="learn-section" data-testid="academy-tutorials-section">
      <section class="learn-hero-banner">
        <div class="learn-hero-copy">
          <span class="tourn-kicker">Paso a paso sobre el paño</span>
          <h2>Partida guiada interactiva (4 manos)</h2>
          <p>Aprendé las cartas, el Envido, la Parda y el Retruco jugando 4 manos con ayuda en pantalla.</p>
        </div>
        <button type="button" class="btn btn-cta learn-start-btn" data-testid="start-tutorial-btn">
          Empezar partida guiada
        </button>
      </section>

      <div class="calls-group-card">
        <h3>Lo que vas a practicar</h3>
        <ul class="tutorial-summary-list">
          <li><strong>Mano 1 — Jerarquía:</strong> ganar bazas cuidando tus bravas.</li>
          <li><strong>Mano 2 — El Envido:</strong> sumar 20 + dos cartas del mismo palo en 1.ª.</li>
          <li><strong>Mano 3 — La Parda:</strong> desempatar tras empardar la primera baza.</li>
          <li><strong>Mano 4 — Truco y Retruco:</strong> subir la apuesta siendo dueño del Quiero.</li>
        </ul>
      </div>
    </section>
  `;
}

function renderRulesPanel(rulesSubTab: RulesSubTab): string {
  const innerHtml =
    rulesSubTab === 'envido'
      ? renderEnvidoTab()
      : rulesSubTab === 'calls'
        ? renderCallsTab()
        : renderHierarchyTab();

  return `
    <section class="learn-section" data-testid="academy-rules-section">
      <div class="rules-subchips" role="group" aria-label="Secciones del reglamento">
        <button
          type="button"
          class="rules-chip-btn ${rulesSubTab === 'hierarchy' ? 'is-selected' : ''}"
          data-testid="learn-tab-hierarchy"
          aria-pressed="${rulesSubTab === 'hierarchy' ? 'true' : 'false'}"
        >Jerarquía</button>
        <button
          type="button"
          class="rules-chip-btn ${rulesSubTab === 'envido' ? 'is-selected' : ''}"
          data-testid="learn-tab-envido"
          aria-pressed="${rulesSubTab === 'envido' ? 'true' : 'false'}"
        >Envido</button>
        <button
          type="button"
          class="rules-chip-btn ${rulesSubTab === 'calls' ? 'is-selected' : ''}"
          data-testid="learn-tab-calls"
          aria-pressed="${rulesSubTab === 'calls' ? 'true' : 'false'}"
        >Cantos y Puntos</button>
      </div>
      ${innerHtml}
    </section>
  `;
}

function renderRanksPanel(humanElo: number): string {
  const currentDiv = getDivisionForElo(humanElo);
  const rankCardsHtml = DIVISIONS.map((div) => {
    const isCurrent = div.id === currentDiv.id;
    return `
      <article
        class="rank-card ${isCurrent ? 'is-current' : ''}"
        data-testid="rank-card-${div.id}"
        aria-current="${isCurrent ? 'true' : 'false'}"
      >
        <div class="rank-card-left">
          <span class="div-pill div-${div.id}">${div.badgeSymbol} ${div.name}</span>
          <span class="rank-card-subtitle">${div.subtitle}</span>
        </div>
        <div class="rank-card-right">
          <span class="rank-card-range">${formatRankRange(div)}</span>
          ${isCurrent ? `<span class="rank-current-tag">Tu rango · ${humanElo} Elo</span>` : ''}
        </div>
      </article>
    `;
  }).join('');

  return `
    <section class="learn-section" data-testid="academy-ranks-section">
      <p class="learn-lead">Divisiones oficiales de la Liga local según tu Elo acumulado.</p>
      <div class="ranks-list">
        ${rankCardsHtml}
      </div>
    </section>
  `;
}

export function renderLearnView(
  container: HTMLElement,
  academyTab: AcademyTab,
  rulesSubTab: RulesSubTab,
  humanElo: number,
  tutorialCompleted: boolean,
  callbacks: LearnCallbacks,
): void {
  if (tutorialCompleted) {
    container.innerHTML = `
      <main class="learn-screen" data-testid="tutorial-complete-screen">
        <div class="tutorial-complete-card">
          <div class="tourn-kicker">Tutorial completado · 4 de 4 manos</div>
          <h1>¡Ya estás listo para la mesa!</h1>
          <p class="learn-lead">Practicaste los 4 pilares del Truco Argentino mano a mano sobre el paño real:</p>
          <ul class="tutorial-summary-list">
            <li><strong>Jerarquía y bazas:</strong> guardar las bravas para el cierre.</li>
            <li><strong>Envido y ser Mano:</strong> sumar tantos del mismo palo y desempatar.</li>
            <li><strong>La Parda:</strong> empate en primera que vuelve decisiva la segunda.</li>
            <li><strong>Truco y Retruco:</strong> aprovechar el derecho del dueño del Quiero.</li>
          </ul>
          <div class="tutorial-complete-actions">
            <button type="button" class="btn btn-cta" data-testid="tutorial-play-first-match-btn">
              Jugar mi primera partida
            </button>
            <button type="button" class="btn btn-secondary" data-testid="tutorial-replay-btn">
              Repetir partida guiada
            </button>
            <button type="button" class="btn btn-secondary" data-testid="tutorial-back-menu-btn">
              Volver a Academia
            </button>
          </div>
        </div>
      </main>
    `;

    container.querySelector('[data-testid="tutorial-play-first-match-btn"]')?.addEventListener('click', () => {
      callbacks.onPlayFirstMatch();
    });
    container.querySelector('[data-testid="tutorial-replay-btn"]')?.addEventListener('click', () => {
      callbacks.onStartTutorial();
    });
    container.querySelector('[data-testid="tutorial-back-menu-btn"]')?.addEventListener('click', () => {
      callbacks.onBack();
    });
    return;
  }

  const bodyHtml =
    academyTab === 'rules'
      ? renderRulesPanel(rulesSubTab)
      : academyTab === 'ranks'
        ? renderRanksPanel(humanElo)
        : renderTutorialsPanel();

  container.innerHTML = `
    <main class="learn-screen has-subscreen-header" data-testid="learn-screen">
      ${renderSubscreenHeader('Academia', 'learn-back-btn')}
      <div class="learn-shell">
        <nav class="academy-tabs" role="tablist" aria-label="Secciones de Academia">
          <button
            type="button"
            role="tab"
            class="mode-tab-btn ${academyTab === 'tutorials' ? 'is-active' : ''}"
            data-testid="academy-tab-tutorials"
            aria-selected="${academyTab === 'tutorials' ? 'true' : 'false'}"
          >Tutoriales</button>
          <button
            type="button"
            role="tab"
            class="mode-tab-btn ${academyTab === 'rules' ? 'is-active' : ''}"
            data-testid="academy-tab-rules"
            aria-selected="${academyTab === 'rules' ? 'true' : 'false'}"
          >Reglamento</button>
          <button
            type="button"
            role="tab"
            class="mode-tab-btn ${academyTab === 'ranks' ? 'is-active' : ''}"
            data-testid="academy-tab-ranks"
            aria-selected="${academyTab === 'ranks' ? 'true' : 'false'}"
          >Rangos</button>
        </nav>

        ${bodyHtml}
      </div>
    </main>
  `;

  container.querySelector('[data-testid="learn-back-btn"]')?.addEventListener('click', () => {
    callbacks.onBack();
  });
  container.querySelector('[data-testid="academy-tab-tutorials"]')?.addEventListener('click', () => {
    callbacks.onChangeAcademyTab('tutorials');
  });
  container.querySelector('[data-testid="academy-tab-rules"]')?.addEventListener('click', () => {
    callbacks.onChangeAcademyTab('rules');
  });
  container.querySelector('[data-testid="academy-tab-ranks"]')?.addEventListener('click', () => {
    callbacks.onChangeAcademyTab('ranks');
  });
  container.querySelector('[data-testid="start-tutorial-btn"]')?.addEventListener('click', () => {
    callbacks.onStartTutorial();
  });
  container.querySelector('[data-testid="learn-tab-hierarchy"]')?.addEventListener('click', () => {
    callbacks.onChangeRulesSubTab('hierarchy');
  });
  container.querySelector('[data-testid="learn-tab-envido"]')?.addEventListener('click', () => {
    callbacks.onChangeRulesSubTab('envido');
  });
  container.querySelector('[data-testid="learn-tab-calls"]')?.addEventListener('click', () => {
    callbacks.onChangeRulesSubTab('calls');
  });
}
