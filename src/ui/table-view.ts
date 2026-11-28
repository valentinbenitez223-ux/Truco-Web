import { Action, PlayerObservation, TrickState } from '../engine/index.js';
import { AiRuntimeMode } from '../ai/types.js';
import { getCardLandingTilt } from './animations.js';
import { attachHandCardDrag } from './card-drag.js';
import { getCardAriaLabel, isBravoCard, renderCardBackSvg, renderCardSvg } from './card-svg.js';
import { formatPendingBanner, getVisibleActionButtons } from './event-formatter.js';
import {
  formatCompactScoreText,
  formatUltraCompactScoreText,
  renderScoreboardPanel,
} from './matchsticks-svg.js';
import { renderOfflineBadge } from './pwa-ui.js';
import {
  EventLogEntry,
  HandScoreBreakdown,
  OpponentThinkingState,
  ShowdownBannerState,
  SpeechBubble,
  TableAnimationHints,
  TutorialCoachPrompt,
} from './types.js';

export interface TableCompetitiveInfo {
  readonly modeBadge: string;
  readonly playerLabel: string;
}

export interface TableCallbacks {
  readonly onAction: (action: Action) => void;
  readonly onPlayCardDrag?: (action: Action) => void;
  readonly onOpenMazoConfirm: () => void;
  readonly onToggleMute: () => void;
  readonly onOpenHelp: () => void;
  readonly onOpenSettings: () => void;
  readonly onOpenScoreboard: () => void;
  readonly onSkipShowdown?: () => void;
  readonly onExitTutorial?: () => void;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderSpeakerIconSvg(soundEnabled: boolean): string {
  if (soundEnabled) {
    return `
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
        <path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>
        <path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path>
      </svg>
    `;
  }
  return `
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
      <line x1="23" y1="9" x2="17" y2="15"></line>
      <line x1="17" y1="9" x2="23" y2="15"></line>
    </svg>
  `;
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

function renderTrickColumn(
  trick: TrickState | undefined,
  index: 0 | 1 | 2,
  isCurrent: boolean,
  lastPlayedCardKey: string | null,
): string {
  const oppPlay = trick?.plays.find((p) => p.seatId === 1);
  const playerPlay = trick?.plays.find((p) => p.seatId === 0);

  const isResolved = trick?.winnerTeam !== null && trick?.winnerTeam !== undefined;
  const oppWinner = trick?.winnerSeatId === 1 && trick.winnerTeam !== 'TIE';
  const playerWinner = trick?.winnerSeatId === 0 && trick.winnerTeam !== 'TIE';
  const oppLoser = isResolved && trick?.winnerTeam === 0;
  const playerLoser = isResolved && trick?.winnerTeam === 1;

  const oppPlayKey = oppPlay ? `${index}:1:${oppPlay.card.id}` : '';
  const playerPlayKey = playerPlay ? `${index}:0:${playerPlay.card.id}` : '';
  const oppJustPlayed = oppPlay !== undefined && lastPlayedCardKey === oppPlayKey;
  const playerJustPlayed = playerPlay !== undefined && lastPlayedCardKey === playerPlayKey;

  const oppTilt = oppPlay ? getCardLandingTilt(oppPlay.card.id, index) : 0;
  const playerTilt = playerPlay ? getCardLandingTilt(playerPlay.card.id, index + 3) : 0;

  const oppSlot = oppPlay
    ? `<div class="trick-card opp-card ${oppWinner ? 'is-winner' : ''} ${oppLoser ? 'is-loser' : ''} ${isBravoCard(oppPlay.card.id) ? 'is-bravo' : ''} ${oppJustPlayed ? 'is-just-played' : ''}" data-card-id="${oppPlay.card.id}" data-card-play-key="${oppPlayKey}" style="--card-tilt:${oppTilt}deg" aria-label="IA jugó ${getCardAriaLabel(oppPlay.card)}">${renderCardSvg(oppPlay.card)}</div>`
    : '<div class="trick-slot-empty" aria-hidden="true"></div>';

  const playerSlot = playerPlay
    ? `<div class="trick-card player-card ${playerWinner ? 'is-winner' : ''} ${playerLoser ? 'is-loser' : ''} ${isBravoCard(playerPlay.card.id) ? 'is-bravo' : ''} ${playerJustPlayed ? 'is-just-played' : ''}" data-card-id="${playerPlay.card.id}" data-card-play-key="${playerPlayKey}" style="--card-tilt:${playerTilt}deg" aria-label="Jugaste ${getCardAriaLabel(playerPlay.card)}">${renderCardSvg(playerPlay.card)}</div>`
    : '<div class="trick-slot-empty" aria-hidden="true"></div>';

  let outcomeBadge = '';
  let colStateClass = isCurrent ? 'is-current-trick' : '';
  if (trick?.winnerTeam === 'TIE') {
    outcomeBadge = '<span class="trick-badge is-parda">Parda</span>';
    colStateClass += ' is-parda-col';
  } else if (trick?.winnerTeam === 0) {
    outcomeBadge = '<span class="trick-badge is-you">Vos</span>';
  } else if (trick?.winnerTeam === 1) {
    outcomeBadge = '<span class="trick-badge is-ia">IA</span>';
  }

  return `
    <div class="trick-col ${colStateClass.trim()}" data-testid="trick-col-${index}">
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

function renderHandOverCard(
  obs: PlayerObservation,
  breakdown: HandScoreBreakdown,
  tutorialCoach: TutorialCoachPrompt | null,
): string {
  const winnerLabel = obs.handWinner === 0 ? '¡Ganaste la mano!' : 'Ganó la IA';
  const lines = breakdown.details.length > 0 ? breakdown.details : ['Mano finalizada.'];
  const detailsHtml = lines.map((line) => `<li>${line}</li>`).join('');
  const nextLabel = tutorialCoach?.isFinalHand ? 'Finalizar tutorial' : 'Siguiente mano';
  const highlightClass = tutorialCoach?.isHandOverStep ? 'is-tutorial-highlight' : '';

  return `
    <section class="hand-over-card" data-testid="hand-over-card" aria-label="Resumen de la mano">
      <div class="hand-over-info">
        <div class="hand-over-title">${winnerLabel}</div>
        <ul class="hand-over-details">${detailsHtml}</ul>
      </div>
      <button type="button" class="btn btn-cta hand-over-next-btn ${highlightClass}" data-testid="next-hand-btn">
        ${nextLabel}
      </button>
    </section>
  `;
}

function getActionToneClass(actionType: Action['type'], variant: string): string {
  if (actionType === 'CALL_RETRUCO') {
    return 'variant-retruco';
  }
  if (actionType === 'CALL_VALE_CUATRO') {
    return 'variant-vale4';
  }
  return `variant-${variant}`;
}

function renderActionBar(
  obs: PlayerObservation,
  tutorialCoach: TutorialCoachPrompt | null,
  showdownBanner: ShowdownBannerState | null,
): string {
  if (obs.phase === 'HAND_OVER' || obs.phase === 'MATCH_OVER') {
    return '';
  }

  if (showdownBanner) {
    return `
      <div class="action-bar is-waiting" data-testid="action-bar" aria-label="Resolución de tantos">
        <button type="button" class="showdown-skip-btn" data-testid="showdown-skip-hint">
          Tocá la mesa para continuar →
        </button>
      </div>
    `;
  }

  if (obs.activeSeatId !== 0) {
    return `
      <div class="action-bar is-waiting" data-testid="action-bar" aria-label="Acciones disponibles">
        <span class="waiting-turn-pill">${tutorialCoach ? 'Turno del guía…' : 'Turno de la IA…'}</span>
      </div>
    `;
  }

  const buttons = getVisibleActionButtons(obs.legalActions);
  if (buttons.length === 0) {
    return `<div class="action-bar" data-testid="action-bar"></div>`;
  }

  const buttonsHtml = buttons
    .map((btn) => {
      const isHighlighted = tutorialCoach?.highlightActionType === btn.action.type;
      return `
        <button
          type="button"
          class="action-btn ${getActionToneClass(btn.action.type, btn.variant)} ${isHighlighted ? 'is-tutorial-highlight' : ''}"
          data-action-type="${btn.action.type}"
          data-testid="action-${btn.action.type}"
          aria-label="${btn.ariaLabel}"
        >
          <span class="action-btn-label">${btn.label}</span>
          <kbd class="action-kbd" aria-hidden="true">${btn.shortcut}</kbd>
        </button>
      `;
    })
    .join('');

  return `
    <div class="action-bar" data-testid="action-bar" role="group" aria-label="Cantos y acciones">
      ${buttonsHtml}
    </div>
  `;
}

function renderTutorialCoachBanner(coach: TutorialCoachPrompt): string {
  const nudgeHtml = coach.nudge
    ? `<div class="tutorial-nudge" data-testid="tutorial-nudge">${escapeHtml(coach.nudge)}</div>`
    : '';
  return `
    <aside class="tutorial-coach-banner" data-testid="tutorial-coach-banner" aria-label="Guía del tutorial">
      <div class="tutorial-coach-top">
        <span class="tutorial-coach-step">Mano ${coach.handNumber} de ${coach.totalHands} · ${escapeHtml(coach.topic)}</span>
        <button type="button" class="tutorial-exit-btn" data-testid="tutorial-exit-btn">
          Salir
        </button>
      </div>
      <p class="tutorial-coach-msg">${escapeHtml(coach.message)}</p>
      ${nudgeHtml}
    </aside>
  `;
}

function renderPhysicalDeck(): string {
  const back = renderCardBackSvg();
  return `
    <div class="table-deck" data-testid="table-deck" aria-hidden="true">
      <div class="deck-layer deck-layer-3">${back}</div>
      <div class="deck-layer deck-layer-2">${back}</div>
      <div class="deck-layer deck-layer-1">${back}</div>
    </div>
  `;
}

function renderSpeechBubbleHtml(
  bubble: SpeechBubble,
  testId: string,
  isSelf: boolean,
  isFresh: boolean,
): string {
  const subline = bubble.flavorText
    ? `<span class="bubble-subline">${escapeHtml(bubble.flavorText)}</span>`
    : '';
  return `
    <div
      class="speech-bubble ${isSelf ? 'is-self' : ''} tone-${bubble.tone} ${isFresh ? 'is-fresh-bubble' : ''}"
      data-testid="${testId}"
      data-bubble-seq="${bubble.seq}"
    >
      <span class="bubble-call">${escapeHtml(bubble.text)}</span>
      ${subline}
    </div>
  `;
}

function renderThinkingHtml(thinking: OpponentThinkingState, hasBubble: boolean): string {
  if (!thinking.active) {
    return '';
  }
  const dots =
    '<span class="thinking-dots" aria-hidden="true"><span></span><span></span><span></span></span>';
  if (hasBubble) {
    return `<div class="thinking-mini-pill" data-testid="opponent-thinking" aria-label="El rival está pensando">${dots}</div>`;
  }
  const textHtml = thinking.text
    ? `<span class="thinking-text">${escapeHtml(thinking.text)}</span>`
    : '';
  return `<div class="thinking-pill" data-testid="opponent-thinking" aria-label="El rival está pensando">${textHtml}${dots}</div>`;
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
  soundEnabled: boolean,
  isOffline: boolean,
  persistedSeq: number,
  animHints: TableAnimationHints,
  callbacks: TableCallbacks,
  competitiveInfo: TableCompetitiveInfo | null = null,
  opponentThinking: OpponentThinkingState = { active: false, text: null },
  tutorialCoach: TutorialCoachPrompt | null = null,
  showdownBanner: ShowdownBannerState | null = null,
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

  const playableCardIds =
    showdownBanner !== null
      ? new Set<string>()
      : new Set(
          obs.legalActions
            .filter((a): a is Extract<Action, { type: 'PLAY_CARD' }> => a.type === 'PLAY_CARD')
            .map((a) => a.cardId),
        );

  const totalHand = obs.myHand.length;
  const playerCardsHtml = obs.myHand
    .map((card, index) => {
      const canPlay = playableCardIds.has(card.id);
      const label = getCardAriaLabel(card);
      const bravo = isBravoCard(card.id);
      const isTutHighlight = tutorialCoach?.highlightCardId === card.id;
      const fanClass = `fan-count-${totalHand} fan-pos-${index}`;
      return `
        <button
          type="button"
          class="hand-card-btn ${fanClass} ${bravo ? 'is-bravo' : ''} ${isTutHighlight ? 'is-tutorial-highlight' : ''}"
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
  const ultraCompactScore = formatUltraCompactScoreText(obs.teams);
  const isOppBubbleFresh =
    oppBubble !== null && oppBubble.seq === animHints.freshOppBubbleSeq;
  const isPlayerBubbleFresh =
    playerBubble !== null && playerBubble.seq === animHints.freshPlayerBubbleSeq;

  const modeBadgeHtml = competitiveInfo
    ? `<span class="comp-mode-badge" data-testid="match-mode-badge">${escapeHtml(competitiveInfo.modeBadge)}</span>`
    : '';
  const selfLabel = competitiveInfo ? escapeHtml(competitiveInfo.playerLabel) : 'Vos';

  container.innerHTML = `
    <div
      class="table-layout"
      data-testid="table-screen"
      data-ai-runtime="${aiRuntime}"
      data-persisted-seq="${persistedSeq}"
    >
      <div class="table-main">
        <header class="top-bar" data-testid="top-bar">
          <button
            type="button"
            class="score-pill-btn"
            data-testid="compact-score-btn"
            aria-label="Abrir tanteador de fósforos. ${compactScore}"
          >
            <span class="score-pill-text score-pill-full">${compactScore}</span>
            <span class="score-pill-text score-pill-short">${ultraCompactScore}</span>
          </button>
          <div class="top-bar-meta">
            <span class="meta-chip" data-testid="hand-number-chip">Mano ${obs.handNumber}</span>
            <span class="meta-chip stake-chip" data-testid="truco-stake-chip">${getTrucoStakeBadge(obs)}</span>
          </div>
          <div class="top-bar-actions">
            <button
              type="button"
              class="icon-btn ${soundEnabled ? '' : 'is-muted'}"
              data-testid="quick-mute-btn"
              aria-label="${soundEnabled ? 'Silenciar sonido' : 'Activar sonido'}"
              aria-pressed="${soundEnabled ? 'false' : 'true'}"
              title="${soundEnabled ? 'Silenciar (S)' : 'Activar sonido (S)'}"
            >${renderSpeakerIconSvg(soundEnabled)}</button>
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
            ${modeBadgeHtml}
            <span class="seat-name" data-testid="opponent-label">${escapeHtml(rivalLabel)}</span>
            ${obs.manoSeatId === 1 ? '<span class="mano-badge" data-testid="mano-badge-ia">MANO</span>' : ''}
          </div>
          <div class="opp-cards" aria-label="Cartas restantes de la IA: ${seatOpp?.cardsRemaining ?? 0}">
            ${oppBacks}
          </div>
          <div class="bubble-slot">
            ${
              oppBubble
                ? renderSpeechBubbleHtml(oppBubble, 'opponent-bubble', false, isOppBubbleFresh)
                : ''
            }
            ${renderThinkingHtml(opponentThinking, oppBubble !== null)}
          </div>
        </section>

        <main class="table-felt ${showdownBanner ? 'is-showdown-skippable' : ''}" data-testid="table-felt">
          ${renderOfflineBadge(isOffline)}
          ${renderPhysicalDeck()}
          <div class="kinetic-callout-layer" data-testid="kinetic-callout-layer" aria-hidden="true"></div>
          ${tutorialCoach ? renderTutorialCoachBanner(tutorialCoach) : ''}
          ${
            showdownBanner?.summaryText
              ? `<div class="showdown-summary-banner tone-${showdownBanner.tone}" data-testid="showdown-summary-banner">${escapeHtml(showdownBanner.summaryText)}</div>`
              : bannerText
                ? `<div class="auction-banner" data-testid="auction-banner">${bannerText}</div>`
                : ''
          }
          <div class="tricks-grid" data-testid="tricks-grid">
            ${renderTrickColumn(obs.tricks[0], 0, obs.trickIndex === 0 && obs.phase !== 'HAND_OVER', animHints.lastPlayedCardKey)}
            ${renderTrickColumn(obs.tricks[1], 1, obs.trickIndex === 1 && obs.phase !== 'HAND_OVER', animHints.lastPlayedCardKey)}
            ${renderTrickColumn(obs.tricks[2], 2, obs.trickIndex === 2 && obs.phase !== 'HAND_OVER', animHints.lastPlayedCardKey)}
          </div>
          ${
            playerBubble
              ? `<div class="player-bubble-wrap">${renderSpeechBubbleHtml(playerBubble, 'player-bubble', true, isPlayerBubbleFresh)}</div>`
              : ''
          }
        </main>

        <section class="controls-band" aria-label="Controles de juego">
          ${
            obs.phase === 'HAND_OVER' && !showdownBanner
              ? renderHandOverCard(obs, handBreakdown, tutorialCoach)
              : renderActionBar(obs, tutorialCoach, showdownBanner)
          }
        </section>

        <section
          class="player-hand-zone ${obs.activeSeatId === 0 && obs.phase === 'PLAYING' ? 'is-active-turn' : ''}"
          data-testid="player-hand-zone"
          aria-label="Tu mano"
        >
          <div class="player-tag self-tag">
            <span class="seat-name">${selfLabel}</span>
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
          ${renderScoreboardPanel(obs.teams, obs.config.targetScore, animHints.prevScores)}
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
  container.querySelector('[data-testid="quick-mute-btn"]')?.addEventListener('click', () => {
    callbacks.onToggleMute();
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
  container.querySelector('[data-testid="tutorial-exit-btn"]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    callbacks.onExitTutorial?.();
  });
  if (showdownBanner) {
    container.querySelector('[data-testid="table-felt"]')?.addEventListener('click', () => {
      callbacks.onSkipShowdown?.();
    });
    container.querySelector('[data-testid="showdown-skip-hint"]')?.addEventListener('click', () => {
      callbacks.onSkipShowdown?.();
    });
  }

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

  attachHandCardDrag(container, (cardId) => {
    const playAction = obs.legalActions.find(
      (a): a is Extract<Action, { type: 'PLAY_CARD' }> =>
        a.type === 'PLAY_CARD' && a.cardId === cardId,
    );
    if (!playAction) {
      return;
    }
    if (callbacks.onPlayCardDrag) {
      callbacks.onPlayCardDrag(playAction);
    } else {
      callbacks.onAction(playAction);
    }
  });
}
