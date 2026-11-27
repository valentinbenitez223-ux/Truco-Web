import { Action, PlayerObservation, TrickState } from '../engine/index.js';
import { AiRuntimeMode } from '../ai/types.js';
import { getCardAriaLabel, renderCardBackSvg, renderCardSvg } from './card-svg.js';
import { formatPendingBanner, getVisibleActionButtons } from './event-formatter.js';
import { formatCompactScoreText, renderScoreboardPanel } from './matchsticks-svg.js';
import { EventLogEntry, HandScoreBreakdown, SpeechBubble } from './types.js';

export interface TableCallbacks {
  readonly onAction: (action: Action) => void;
  readonly onOpenMazoConfirm: () => void;
  readonly onOpenHelp: () => void;
  readonly onOpenSettings: () => void;
  readonly onOpenScoreboard: () => void;
}

function getTrucoStakeBadge(obs: PlayerObservation): string {
  switch (obs.truco.level) {
    case 0:
      return 'Truco: 1 pt';
    case 1:
      return 'Truco · 2 pts';
    case 2:
      return 'Retruco · 3 pts';
    case 3:
      return 'Vale 4 · 4 pts';
  }
}

function renderTrickColumn(trick: TrickState | undefined, index: 0 | 1 | 2, isCurrent: boolean): string {
  const oppPlay = trick?.plays.find((p) => p.seatId === 1);
  const playerPlay = trick?.plays.find((p) => p.seatId === 0);

  const oppWinner = trick?.winnerSeatId === 1 && trick.winnerTeam !== 'TIE';
  const playerWinner = trick?.winnerSeatId === 0 && trick.winnerTeam !== 'TIE';

  const oppSlot = oppPlay
    ? `<div class="trick-card opp-card ${oppWinner ? 'is-winner' : ''}" aria-label="IA jugó ${getCardAriaLabel(oppPlay.card)}">${renderCardSvg(oppPlay.card)}</div>`
    : '<div class="trick-slot-empty" aria-hidden="true"></div>';

  const playerSlot = playerPlay
    ? `<div class="trick-card player-card ${playerWinner ? 'is-winner' : ''}" aria-label="Jugaste ${getCardAriaLabel(playerPlay.card)}">${renderCardSvg(playerPlay.card)}</div>`
    : '<div class="trick-slot-empty" aria-hidden="true"></div>';

  let outcomeBadge = '';
  if (trick?.winnerTeam === 'TIE') {
    outcomeBadge = '<span class="trick-badge is-parda">Parda</span>';
  } else if (trick?.winnerTeam === 0) {
    outcomeBadge = '<span class="trick-badge is-you">Vos</span>';
  } else if (trick?.winnerTeam === 1) {
    outcomeBadge = '<span class="trick-badge is-ia">IA</span>';
  }

  return `
    <div class="trick-col ${isCurrent ? 'is-current-trick' : ''}" data-testid="trick-col-${index}">
      <div class="trick-col-header">
        <span class="trick-title">Baza ${index + 1}</span>
        ${outcomeBadge}
      </div>
      <div class="trick-pair">
        ${oppSlot}
        ${playerSlot}
      </div>
    </div>
  `;
}

function renderHandOverCard(obs: PlayerObservation, breakdown: HandScoreBreakdown): string {
  const winnerLabel = obs.handWinner === 0 ? '¡Ganaste la mano!' : 'Ganó la IA';
  const lines = breakdown.details.length > 0 ? breakdown.details : ['Mano finalizada.'];
  const detailsHtml = lines.map((line) => `<li>${line}</li>`).join('');

  return `
    <section class="hand-over-card" data-testid="hand-over-card" aria-label="Resumen de la mano">
      <div class="hand-over-info">
        <div class="hand-over-title">${winnerLabel}</div>
        <ul class="hand-over-details">${detailsHtml}</ul>
      </div>
      <button type="button" class="btn btn-cta hand-over-next-btn" data-testid="next-hand-btn">
        Siguiente mano
      </button>
    </section>
  `;
}

function renderActionBar(obs: PlayerObservation): string {
  if (obs.phase === 'HAND_OVER' || obs.phase === 'MATCH_OVER') {
    return '';
  }

  if (obs.activeSeatId !== 0) {
    return `
      <div class="action-bar is-waiting" data-testid="action-bar" aria-label="Acciones disponibles">
        <span class="waiting-turn-pill">Turno de la IA…</span>
      </div>
    `;
  }

  const buttons = getVisibleActionButtons(obs.legalActions);
  if (buttons.length === 0) {
    return `<div class="action-bar" data-testid="action-bar"></div>`;
  }

  const buttonsHtml = buttons
    .map(
      (btn) => `
        <button
          type="button"
          class="action-btn variant-${btn.variant}"
          data-action-type="${btn.action.type}"
          data-testid="action-${btn.action.type}"
          aria-label="${btn.ariaLabel}"
        >
          <span class="action-btn-label">${btn.label}</span>
          <kbd class="action-kbd" aria-hidden="true">${btn.shortcut}</kbd>
        </button>
      `,
    )
    .join('');

  return `
    <div class="action-bar" data-testid="action-bar" role="group" aria-label="Cantos y acciones">
      ${buttonsHtml}
    </div>
  `;
}

export function renderTableView(
  container: HTMLElement,
  obs: PlayerObservation,
  logs: readonly EventLogEntry[],
  handBreakdown: HandScoreBreakdown,
  oppBubble: SpeechBubble | null,
  playerBubble: SpeechBubble | null,
  rivalLabel: string,
  aiRuntime: AiRuntimeMode,
  callbacks: TableCallbacks,
): void {
  const seatOpp = obs.seats[1];
  const oppBacks = Array.from({ length: seatOpp?.cardsRemaining ?? 0 }, () =>
    `<div class="opp-mini-card">${renderCardBackSvg()}</div>`,
  ).join('');

  const bannerText = formatPendingBanner(obs);
  const isAuctionAwaitingPlayer =
    obs.activeSeatId === 0 &&
    (obs.phase === 'AWAITING_ENVIDO_RESPONSE' ||
      obs.phase === 'AWAITING_FLOR_RESPONSE' ||
      obs.phase === 'AWAITING_TRUCO_RESPONSE');

  const playableCardIds = new Set(
    obs.legalActions
      .filter((a): a is Extract<Action, { type: 'PLAY_CARD' }> => a.type === 'PLAY_CARD')
      .map((a) => a.cardId),
  );

  const playerCardsHtml = obs.myHand
    .map((card, index) => {
      const canPlay = playableCardIds.has(card.id);
      const label = getCardAriaLabel(card);
      return `
        <button
          type="button"
          class="hand-card-btn"
          data-testid="hand-card"
          data-card-id="${card.id}"
          data-card-index="${index}"
          aria-label="Jugar ${label}"
          ${canPlay ? '' : 'disabled aria-disabled="true"'}
        >
          ${renderCardSvg(card)}
          <kbd class="card-kbd" aria-hidden="true">${index + 1}</kbd>
        </button>
      `;
    })
    .join('');

  const handLogs = logs.filter((entry) => entry.handNumber === obs.handNumber);
  const logItemsHtml =
    handLogs.length > 0
      ? handLogs
          .slice(-14)
          .reverse()
          .map((e) => `<li class="log-item tone-${e.tone}">${e.text}</li>`)
          .join('')
      : '<li class="log-item tone-neutral">Mano iniciada.</li>';

  const compactScore = formatCompactScoreText(obs.teams, obs.config.targetScore);

  container.innerHTML = `
    <div class="table-layout" data-testid="table-screen" data-ai-runtime="${aiRuntime}">
      <div class="table-main">
        <header class="top-bar" data-testid="top-bar">
          <button
            type="button"
            class="score-pill-btn"
            data-testid="compact-score-btn"
            aria-label="Abrir tanteador de fósforos. ${compactScore}"
          >
            <span class="score-pill-text">${compactScore}</span>
          </button>
          <div class="top-bar-meta">
            <span class="meta-chip" data-testid="hand-number-chip">Mano ${obs.handNumber}</span>
            <span class="meta-chip stake-chip">${getTrucoStakeBadge(obs)}</span>
          </div>
          <div class="top-bar-actions">
            <button
              type="button"
              class="icon-btn"
              data-testid="help-btn"
              aria-label="Ayuda y reglamento"
              title="Ayuda (H)"
            >?</button>
            <button
              type="button"
              class="icon-btn"
              data-testid="settings-btn"
              aria-label="Ajustes y menú"
              title="Ajustes"
            >⚙</button>
          </div>
        </header>

        <section
          class="opponent-zone ${obs.activeSeatId === 1 ? 'is-active-turn' : ''}"
          data-testid="opponent-zone"
          aria-label="Zona del rival"
        >
          <div class="player-tag">
            <span class="seat-name" data-testid="opponent-label">${rivalLabel}</span>
            ${obs.manoSeatId === 1 ? '<span class="mano-badge" data-testid="mano-badge-ia">MANO</span>' : ''}
          </div>
          <div class="opp-cards" aria-label="Cartas restantes de la IA: ${seatOpp?.cardsRemaining ?? 0}">
            ${oppBacks}
          </div>
          <div class="bubble-slot">
            ${
              oppBubble
                ? `<div class="speech-bubble tone-${oppBubble.tone}" data-testid="opponent-bubble">${oppBubble.text}</div>`
                : ''
            }
          </div>
        </section>

        <main class="table-felt" data-testid="table-felt">
          ${
            bannerText
              ? `<div class="auction-banner" data-testid="auction-banner">${bannerText}</div>`
              : ''
          }
          <div class="tricks-grid" data-testid="tricks-grid">
            ${renderTrickColumn(obs.tricks[0], 0, obs.trickIndex === 0 && obs.phase !== 'HAND_OVER')}
            ${renderTrickColumn(obs.tricks[1], 1, obs.trickIndex === 1 && obs.phase !== 'HAND_OVER')}
            ${renderTrickColumn(obs.tricks[2], 2, obs.trickIndex === 2 && obs.phase !== 'HAND_OVER')}
          </div>
          ${
            playerBubble
              ? `<div class="player-bubble-wrap"><div class="speech-bubble is-self tone-${playerBubble.tone}" data-testid="player-bubble">${playerBubble.text}</div></div>`
              : ''
          }
        </main>

        <section class="controls-band" aria-label="Controles de juego">
          ${obs.phase === 'HAND_OVER' ? renderHandOverCard(obs, handBreakdown) : renderActionBar(obs)}
        </section>

        <section
          class="player-hand-zone ${obs.activeSeatId === 0 && obs.phase === 'PLAYING' ? 'is-active-turn' : ''}"
          data-testid="player-hand-zone"
          aria-label="Tu mano"
        >
          <div class="player-tag self-tag">
            <span class="seat-name">Vos</span>
            ${obs.manoSeatId === 0 ? '<span class="mano-badge" data-testid="mano-badge-you">MANO</span>' : ''}
          </div>
          <div
            class="player-hand ${isAuctionAwaitingPlayer ? 'is-cards-dimmed' : ''}"
            data-testid="player-hand"
          >
            ${playerCardsHtml}
          </div>
        </section>
      </div>

      <aside class="desktop-sidebar" data-testid="desktop-sidebar" aria-label="Tanteador e historial">
        <div class="sidebar-card">
          <h2 class="sidebar-title">Tanteador (${obs.config.targetScore} pts)</h2>
          ${renderScoreboardPanel(obs.teams, obs.config.targetScore)}
        </div>
        <div class="sidebar-card sidebar-log-card">
          <h2 class="sidebar-title">Mano ${obs.handNumber}</h2>
          <ul class="hand-log-list">${logItemsHtml}</ul>
        </div>
      </aside>
    </div>
  `;

  container.querySelector('[data-testid="compact-score-btn"]')?.addEventListener('click', () => {
    callbacks.onOpenScoreboard();
  });
  container.querySelector('[data-testid="help-btn"]')?.addEventListener('click', () => {
    callbacks.onOpenHelp();
  });
  container.querySelector('[data-testid="settings-btn"]')?.addEventListener('click', () => {
    callbacks.onOpenSettings();
  });

  container.querySelector('[data-testid="next-hand-btn"]')?.addEventListener('click', () => {
    callbacks.onAction({ type: 'START_NEXT_HAND' });
  });

  const visibleButtons = getVisibleActionButtons(obs.legalActions);
  container.querySelectorAll<HTMLButtonElement>('[data-action-type]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const actionType = btn.dataset.actionType;
      if (actionType === 'GO_TO_MAZO') {
        callbacks.onOpenMazoConfirm();
        return;
      }
      const match = visibleButtons.find((b) => b.action.type === actionType);
      if (match) {
        callbacks.onAction(match.action);
      }
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-testid="hand-card"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cardId = btn.dataset.cardId;
      const playAction = obs.legalActions.find(
        (a): a is Extract<Action, { type: 'PLAY_CARD' }> =>
          a.type === 'PLAY_CARD' && a.cardId === cardId,
      );
      if (playAction) {
        callbacks.onAction(playAction);
      }
    });
  });
}
