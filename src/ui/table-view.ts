import { Action, PlayerObservation, SeatId, TeamId, TrickState } from '../engine/index.js';
import {
  AiRuntimeMode,
  TEAM_SIGNAL_ORDER,
  TEAM_SIGNAL_SPECS,
  TeamSignalId,
} from '../ai/public-meta.js';
import { getCardLandingTilt } from './animations.js';
import { attachHandCardDrag } from './card-drag.js';
import { getCardAriaLabel, isBravoCard, renderCardBackSvg, renderCardSvg } from './card-svg.js';
import {
  formatPendingBanner,
  getSeatActorName,
  getVisibleActionButtons,
  resolveRivalDisplayName,
  resolveShortRivalLabel,
} from './event-formatter.js';
import { escapeHtml } from './html-escape.js';
import {
  formatCompactScoreText,
  formatUltraCompactScoreText,
  renderMiniMatchstickIconSvg,
  renderScoreboardPanel,
} from './matchsticks-svg.js';
import {
  getOpposingViewerTeamId,
  getRelativeScores,
  getRelativeSeatShortTag,
  getRelativeTeams,
  getSeatAtRelativeOffset,
  getTableSeatLayout,
  getViewerTeamId,
} from './perspective.js';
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

export * from './perspective.js';

export type SeatBubblesMap = Readonly<Partial<Record<SeatId, SpeechBubble>>>;

export interface TeamTableUiState {
  readonly seatBubbles: SeatBubblesMap;
  readonly partnerSignals: readonly TeamSignalId[];
  readonly partnerSignalsBySeat?: Readonly<Partial<Record<SeatId, readonly TeamSignalId[]>>>;
  readonly sentSignal: TeamSignalId | null;
  readonly thinkingSeatId: SeatId | null;
  readonly signalsPopoverOpen: boolean;
  readonly resolvingPicaPicaParallel?: boolean;
}

export interface TableCompetitiveInfo {
  readonly modeBadge: string;
  readonly playerLabel: string;
}

export interface OnlineTableUiState {
  readonly roomCode: string | null;
  readonly connectionStatus: 'connected' | 'reconnecting';
  readonly isSubmittingAction: boolean;
  readonly actionError?: string | null;
  readonly abandoned: {
    readonly byName: string;
    readonly playerWon: boolean;
  } | null;
  readonly chatUnreadCount?: number;
  readonly chatOpen?: boolean;
  readonly voiceActive?: boolean;
  readonly voiceIncoming?: boolean;
  readonly onToggleChat?: () => void;
  readonly onBackToOnlineLobby?: () => void;
  readonly onBackToMenu?: () => void;
}

export interface TableCallbacks {
  readonly onAction: (action: Action) => void;
  readonly onPlayCardDrag?: (action: Action) => void;
  readonly onOpenMazoConfirm: () => void;
  readonly onRequestMazo?: () => void;
  readonly onAdvanceHandFromFelt?: () => void;
  readonly onSkipMatchOver?: () => void;
  readonly onToggleMute: () => void;
  readonly onOpenHelp: () => void;
  readonly onOpenSettings: () => void;
  readonly onOpenScoreboard: () => void;
  readonly onSkipShowdown?: () => void;
  readonly onExitTutorial?: () => void;
  readonly onToggleSignalsPopover?: () => void;
  readonly onSendTeamSignal?: (signal: TeamSignalId) => void;
}

const signalsMediaCleanup = new WeakMap<HTMLElement, () => void>();
const signalsOutsideCleanup = new WeakMap<HTMLElement, () => void>();

function renderChatTopbarIconSvg(): string {
  return `
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"></path>
    </svg>
  `;
}

function renderSpeakerIconSvg(soundEnabled: boolean): string {
  if (soundEnabled) {
    return `
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
        <path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>
        <path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path>
      </svg>
    `;
  }
  return `
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
      <line x1="23" y1="9" x2="17" y2="15"></line>
      <line x1="17" y1="9" x2="23" y2="15"></line>
    </svg>
  `;
}

function renderScoreChevronSvg(): string {
  return `
    <svg class="score-pill-chevron" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <polyline points="6 9 12 15 18 9"></polyline>
    </svg>
  `;
}

function renderHelpIconSvg(): string {
  return `
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9.2"></circle>
      <path d="M9.4 9.3a2.7 2.7 0 0 1 5.1 1c0 1.8-2.5 2.2-2.5 3.7"></path>
      <circle cx="12" cy="17.2" r="0.8" fill="currentColor" stroke="none"></circle>
    </svg>
  `;
}

function renderSettingsIconSvg(): string {
  return `
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3.2"></circle>
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
    </svg>
  `;
}

function renderSignalsChipIconSvg(): string {
  return `
    <svg class="signals-trigger-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z"></path>
      <circle cx="12" cy="12" r="2.5"></circle>
    </svg>
  `;
}

export function getTrucoStakeBadge(
  obs: PlayerObservation,
  viewerSeatId: SeatId = obs.viewerSeatId,
  seatNames?: Readonly<Record<number, string>>,
  isOnline = false,
): string {
  const isTeamMode = obs.config.playerCount > 2;
  const myTeam = getViewerTeamId(viewerSeatId);
  const oppOwnerLabel =
    seatNames || isOnline
      ? resolveShortRivalLabel(resolveRivalDisplayName(viewerSeatId, seatNames, 'Rival'), 10)
      : 'IA';
  const ownerLabel =
    obs.truco.quieroOwner === myTeam
      ? isTeamMode
        ? 'Nos'
        : 'Vos'
      : obs.truco.quieroOwner !== null
        ? isTeamMode
          ? 'Ellos'
          : oppOwnerLabel
        : null;
  const ownerSuffix = ownerLabel ? ` · Quiero: ${ownerLabel}` : '';
  switch (obs.truco.level) {
    case 0:
      return 'Truco: 1 pt';
    case 1:
      return `Truco · 2 pts${ownerSuffix}`;
    case 2:
      return `Retruco · 3 pts${ownerSuffix}`;
    case 3:
      return `Vale 4 · 4 pts${ownerSuffix}`;
  }
}

function parseOpponentDisplayLabel(label: string): {
  readonly primary: string;
  readonly secondary: string | null;
} {
  const trimmed = label.trim();
  const parenMatch = /^(.+?)\s*\(([^()]+)\)$/.exec(trimmed);
  if (parenMatch) {
    return {
      primary: parenMatch[1]!.trim(),
      secondary: parenMatch[2]!.trim(),
    };
  }
  const eloMatch = /^(.+?)\s*·\s*(\d+\s*Elo)$/i.exec(trimmed);
  if (eloMatch) {
    return {
      primary: eloMatch[1]!.trim(),
      secondary: eloMatch[2]!.trim(),
    };
  }
  return { primary: trimmed, secondary: null };
}

function renderTrickColumn(
  trick: TrickState | undefined,
  index: 0 | 1 | 2,
  isCurrent: boolean,
  lastPlayedCardKey: string | null,
  viewerSeatId: SeatId = 0,
  seatNames?: Readonly<Record<number, string>>,
  isOnline = false,
): string {
  const oppSeatId = getSeatAtRelativeOffset(viewerSeatId, 1, 2);
  const myTeam = getViewerTeamId(viewerSeatId);
  const oppTeam = getOpposingViewerTeamId(viewerSeatId);
  const oppPlay = trick?.plays.find((p) => p.seatId === oppSeatId);
  const playerPlay = trick?.plays.find((p) => p.seatId === viewerSeatId);

  const isResolved = trick?.winnerTeam !== null && trick?.winnerTeam !== undefined;
  const oppWinner = trick?.winnerSeatId === oppSeatId && trick.winnerTeam !== 'TIE';
  const playerWinner = trick?.winnerSeatId === viewerSeatId && trick.winnerTeam !== 'TIE';
  const oppLoser = isResolved && trick?.winnerTeam === myTeam;
  const playerLoser = isResolved && trick?.winnerTeam === oppTeam;

  const oppPlayKey = oppPlay ? `${index}:${oppSeatId}:${oppPlay.card.id}` : '';
  const playerPlayKey = playerPlay ? `${index}:${viewerSeatId}:${playerPlay.card.id}` : '';
  const oppJustPlayed = oppPlay !== undefined && lastPlayedCardKey === oppPlayKey;
  const playerJustPlayed = playerPlay !== undefined && lastPlayedCardKey === playerPlayKey;

  const oppTilt = oppPlay ? getCardLandingTilt(oppPlay.card.id, index) : 0;
  const playerTilt = playerPlay ? getCardLandingTilt(playerPlay.card.id, index + 3) : 0;
  const oppActor = escapeHtml(
    seatNames || isOnline
      ? resolveRivalDisplayName(viewerSeatId, seatNames, 'Rival')
      : getSeatActorName(oppSeatId, 2, viewerSeatId, seatNames),
  );

  const oppSlot = oppPlay
    ? `<div class="trick-card opp-card ${oppWinner ? 'is-winner' : ''} ${oppLoser ? 'is-loser' : ''} ${isBravoCard(oppPlay.card.id) ? 'is-bravo' : ''} ${oppJustPlayed ? 'is-just-played' : ''}" data-card-id="${oppPlay.card.id}" data-card-play-key="${oppPlayKey}" style="--card-tilt:${oppTilt}deg" aria-label="${oppActor} jugó ${getCardAriaLabel(oppPlay.card)}">${renderCardSvg(oppPlay.card)}</div>`
    : '<div class="trick-slot-empty" aria-hidden="true"></div>';

  const playerSlot = playerPlay
    ? `<div class="trick-card player-card ${playerWinner ? 'is-winner' : ''} ${playerLoser ? 'is-loser' : ''} ${isBravoCard(playerPlay.card.id) ? 'is-bravo' : ''} ${playerJustPlayed ? 'is-just-played' : ''}" data-card-id="${playerPlay.card.id}" data-card-play-key="${playerPlayKey}" style="--card-tilt:${playerTilt}deg" aria-label="Jugaste ${getCardAriaLabel(playerPlay.card)}">${renderCardSvg(playerPlay.card)}</div>`
    : '<div class="trick-slot-empty" aria-hidden="true"></div>';

  let outcomeBadge = '';
  let colStateClass = isCurrent ? 'is-current-trick' : '';
  if (trick?.winnerTeam === 'TIE') {
    outcomeBadge = '<span class="trick-badge is-parda">Parda</span>';
    colStateClass += ' is-parda-col';
  } else if (trick?.winnerTeam === myTeam) {
    outcomeBadge = '<span class="trick-badge is-you">Vos</span>';
  } else if (trick?.winnerTeam === oppTeam) {
    const oppBadge =
      seatNames || isOnline
        ? resolveShortRivalLabel(resolveRivalDisplayName(viewerSeatId, seatNames, 'Rival'), 8)
        : 'IA';
    outcomeBadge = `<span class="trick-badge is-ia">${escapeHtml(oppBadge)}</span>`;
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

function computeCascadeIndex(
  trick: TrickState | undefined,
  seatId: SeatId,
): number {
  if (!trick || trick.plays.length === 0) {
    return 0;
  }
  const hasWinner = trick.winnerSeatId !== null && trick.winnerTeam !== 'TIE';
  if (!hasWinner) {
    const idx = trick.plays.findIndex((p) => p.seatId === seatId);
    return idx >= 0 ? idx : 0;
  }
  if (trick.winnerSeatId === seatId) {
    return trick.plays.length - 1;
  }
  let pos = 0;
  for (const p of trick.plays) {
    if (p.seatId === trick.winnerSeatId) {
      continue;
    }
    if (p.seatId === seatId) {
      return pos;
    }
    pos += 1;
  }
  return pos;
}

function renderTeamTrickSlot(
  trick: TrickState | undefined,
  index: 0 | 1 | 2,
  seatId: SeatId,
  shortTag: string,
  teamClass: 'is-team-us' | 'is-team-them',
  lastPlayedCardKey: string | null,
  playerCount: 4 | 6 = 4,
  viewerSeatId: SeatId = 0,
  seatNames?: Readonly<Record<number, string>>,
): string {
  const playIndex = trick ? trick.plays.findIndex((p) => p.seatId === seatId) : -1;
  const play = playIndex >= 0 ? trick?.plays[playIndex] : undefined;
  const isResolved = trick?.winnerTeam !== null && trick?.winnerTeam !== undefined;
  const seatTeam: TeamId = (seatId % 2) as TeamId;
  const isWinner = trick?.winnerSeatId === seatId && trick.winnerTeam !== 'TIE';
  const isLoser = isResolved && trick?.winnerTeam !== 'TIE' && trick?.winnerTeam !== seatTeam;
  const playKey = play ? `${index}:${seatId}:${play.card.id}` : '';
  const justPlayed = play !== undefined && lastPlayedCardKey === playKey;
  const tilt = play ? getCardLandingTilt(play.card.id, index + seatId) : 0;
  const cascadeIndex = play ? computeCascadeIndex(trick, seatId) : 0;
  const safeTag = escapeHtml(shortTag);

  if (!play) {
    return `
      <div class="trick-quad-slot is-empty ${teamClass}" data-seat-slot="${seatId}">
        <span class="trick-quad-tag">${safeTag}</span>
      </div>
    `;
  }

  const actorLabel = escapeHtml(getSeatActorName(seatId, playerCount, viewerSeatId, seatNames));

  return `
    <div
      class="trick-quad-slot is-played ${teamClass} ${isWinner ? 'is-winner-slot' : ''} ${isLoser ? 'is-loser-slot' : ''}"
      data-seat-slot="${seatId}"
      data-play-order="${playIndex}"
      style="--play-order:${playIndex};--cascade-index:${cascadeIndex}"
    >
      <div
        class="trick-card team-trick-card ${teamClass} ${isWinner ? 'is-winner' : ''} ${isLoser ? 'is-loser' : ''} ${isBravoCard(play.card.id) ? 'is-bravo' : ''} ${justPlayed ? 'is-just-played' : ''}"
        data-card-id="${play.card.id}"
        data-card-play-key="${playKey}"
        style="--card-tilt:${tilt}deg"
        aria-label="${actorLabel} jugó ${getCardAriaLabel(play.card)}"
      >${renderCardSvg(play.card)}</div>
      <span class="trick-quad-tag">${safeTag}</span>
    </div>
  `;
}

export function renderTeamTrickColumn(
  trick: TrickState | undefined,
  index: 0 | 1 | 2,
  isCurrent: boolean,
  lastPlayedCardKey: string | null,
  playerCount: 4 | 6 = 4,
  isPicaPica = false,
  viewerSeatId: SeatId = 0,
  seatNames?: Readonly<Record<number, string>>,
): string {
  const myTeam = getViewerTeamId(viewerSeatId);
  const oppTeam = getOpposingViewerTeamId(viewerSeatId);
  let outcomeBadge = '';
  let colStateClass = isCurrent ? 'is-current-trick' : '';
  if (trick?.winnerTeam === 'TIE') {
    outcomeBadge = '<span class="trick-badge is-parda">Parda</span>';
    colStateClass += ' is-parda-col';
  } else if (trick?.winnerTeam === myTeam) {
    outcomeBadge = '<span class="trick-badge is-you">Nos</span>';
  } else if (trick?.winnerTeam === oppTeam) {
    outcomeBadge = '<span class="trick-badge is-ia">Ellos</span>';
  }

  if (playerCount === 6 && isPicaPica) {
    const layout6 = getTableSeatLayout(6, viewerSeatId);
    if (layout6.playerCount === 6) {
      const northTag = getRelativeSeatShortTag(layout6.north, 6, viewerSeatId, seatNames);
      return `
        <div class="trick-col is-team-col is-pica-duel-col ${colStateClass.trim()}" data-testid="trick-col-${index}">
          <div class="trick-col-header">
            <span class="trick-title">Baza ${index + 1}</span>
            ${outcomeBadge}
          </div>
          <div class="trick-quad is-pica-pair">
            ${renderTeamTrickSlot(trick, index, layout6.north, northTag, 'is-team-them', lastPlayedCardKey, 6, viewerSeatId, seatNames)}
            ${renderTeamTrickSlot(trick, index, layout6.bottom, 'Vos', 'is-team-us', lastPlayedCardKey, 6, viewerSeatId, seatNames)}
          </div>
        </div>
      `;
    }
  }

  if (playerCount === 6) {
    const layout6 = getTableSeatLayout(6, viewerSeatId);
    if (layout6.playerCount === 6) {
      const playedCount = trick?.plays.length ?? 0;
      const nwTag = getRelativeSeatShortTag(layout6.nw, 6, viewerSeatId, seatNames);
      const neTag = getRelativeSeatShortTag(layout6.ne, 6, viewerSeatId, seatNames);
      const swTag = getRelativeSeatShortTag(layout6.sw, 6, viewerSeatId, seatNames);
      const seTag = getRelativeSeatShortTag(layout6.se, 6, viewerSeatId, seatNames);
      const northTag = getRelativeSeatShortTag(layout6.north, 6, viewerSeatId, seatNames);
      return `
        <div class="trick-col is-team-col is-hex-col ${colStateClass.trim()}" data-testid="trick-col-${index}">
          <div class="trick-col-header">
            <span class="trick-title">Baza ${index + 1}</span>
            ${outcomeBadge}
          </div>
          <div
            class="trick-hex ${playedCount === 0 ? 'is-empty-hex' : ''}"
            data-played-count="${playedCount}"
            style="--played-count:${playedCount}"
          >
            ${playedCount === 0 ? '<div class="trick-hex-mobile-empty" aria-hidden="true"></div>' : ''}
            ${renderTeamTrickSlot(trick, index, layout6.nw, nwTag, 'is-team-us', lastPlayedCardKey, 6, viewerSeatId, seatNames)}
            ${renderTeamTrickSlot(trick, index, layout6.ne, neTag, 'is-team-us', lastPlayedCardKey, 6, viewerSeatId, seatNames)}
            ${renderTeamTrickSlot(trick, index, layout6.sw, swTag, 'is-team-them', lastPlayedCardKey, 6, viewerSeatId, seatNames)}
            ${renderTeamTrickSlot(trick, index, layout6.se, seTag, 'is-team-them', lastPlayedCardKey, 6, viewerSeatId, seatNames)}
            ${renderTeamTrickSlot(trick, index, layout6.north, northTag, 'is-team-them', lastPlayedCardKey, 6, viewerSeatId, seatNames)}
            ${renderTeamTrickSlot(trick, index, layout6.bottom, 'Vos', 'is-team-us', lastPlayedCardKey, 6, viewerSeatId, seatNames)}
          </div>
        </div>
      `;
    }
  }

  const layout4 = getTableSeatLayout(4, viewerSeatId);
  const northId = layout4.playerCount === 4 ? layout4.north : 2;
  const westId = layout4.playerCount === 4 ? layout4.west : 1;
  const eastId = layout4.playerCount === 4 ? layout4.east : 3;
  const bottomId = layout4.bottom;

  return `
    <div class="trick-col is-team-col ${colStateClass.trim()}" data-testid="trick-col-${index}">
      <div class="trick-col-header">
        <span class="trick-title">Baza ${index + 1}</span>
        ${outcomeBadge}
      </div>
      <div class="trick-quad">
        ${renderTeamTrickSlot(trick, index, northId, getRelativeSeatShortTag(northId, 4, viewerSeatId, seatNames), 'is-team-us', lastPlayedCardKey, 4, viewerSeatId, seatNames)}
        ${renderTeamTrickSlot(trick, index, westId, getRelativeSeatShortTag(westId, 4, viewerSeatId, seatNames), 'is-team-them', lastPlayedCardKey, 4, viewerSeatId, seatNames)}
        ${renderTeamTrickSlot(trick, index, eastId, getRelativeSeatShortTag(eastId, 4, viewerSeatId, seatNames), 'is-team-them', lastPlayedCardKey, 4, viewerSeatId, seatNames)}
        ${renderTeamTrickSlot(trick, index, bottomId, 'Vos', 'is-team-us', lastPlayedCardKey, 4, viewerSeatId, seatNames)}
      </div>
    </div>
  `;
}

function formatPicaPicaDuelLine(
  labelA: string,
  labelB: string,
  ptsUs: number,
  ptsThem: number,
): string {
  if (ptsUs > 0 && ptsThem === 0) {
    return `${labelA} vs ${labelB}: +${ptsUs} Nos`;
  }
  if (ptsThem > 0 && ptsUs === 0) {
    return `${labelA} vs ${labelB}: +${ptsThem} Ellos`;
  }
  return `${labelA} vs ${labelB}: +${ptsUs} / +${ptsThem}`;
}

function renderHandOverCard(
  obs: PlayerObservation,
  breakdown: HandScoreBreakdown,
  tutorialCoach: TutorialCoachPrompt | null,
  viewerSeatId: SeatId = obs.viewerSeatId,
  seatNames?: Readonly<Record<number, string>>,
  isRemoteSubmitting = false,
  isOnline = false,
): string {
  const isTeamMode = obs.config.playerCount > 2;
  const myTeam = getViewerTeamId(viewerSeatId);
  let winnerLabel: string;
  if (obs.handWinner === myTeam) {
    winnerLabel = isTeamMode ? '¡Ganamos la mano!' : '¡Ganaste la mano!';
  } else if (isTeamMode) {
    winnerLabel = 'Ganó Ellos';
  } else if (seatNames || isOnline) {
    const oppName = resolveRivalDisplayName(viewerSeatId, seatNames, 'Rival');
    winnerLabel = oppName === 'Rival' ? 'Ganó el rival' : `Ganó ${escapeHtml(oppName)}`;
  } else {
    winnerLabel = 'Ganó la IA';
  }

  let detailsHtml: string;
  if (obs.handMode === 'PICA_PICA' && obs.picaPica) {
    const s = obs.picaPica.summaries;
    const totalUs = s.reduce(
      (acc, item) => acc + (myTeam === 0 ? item.pointsTeam0 : item.pointsTeam1),
      0,
    );
    const totalThem = s.reduce(
      (acc, item) => acc + (myTeam === 0 ? item.pointsTeam1 : item.pointsTeam0),
      0,
    );
    const netLabel =
      totalUs >= totalThem
        ? `Total Pica-Pica: +${totalUs} Nos · +${totalThem} Ellos`
        : `Total Pica-Pica: +${totalThem} Ellos · +${totalUs} Nos`;

    const orderedSummaries =
      viewerSeatId === 0
        ? s
        : [
            ...s.filter((item) => item.seatA === viewerSeatId || item.seatB === viewerSeatId),
            ...s.filter((item) => item.seatA !== viewerSeatId && item.seatB !== viewerSeatId),
          ];

    const picaLines = [
      ...orderedSummaries.map((item) => {
        const seatUs = myTeam === 0 ? item.seatA : item.seatB;
        const seatThem = myTeam === 0 ? item.seatB : item.seatA;
        const ptsUs = myTeam === 0 ? item.pointsTeam0 : item.pointsTeam1;
        const ptsThem = myTeam === 0 ? item.pointsTeam1 : item.pointsTeam0;
        return formatPicaPicaDuelLine(
          getSeatActorName(seatUs, 6, viewerSeatId, seatNames),
          getSeatActorName(seatThem, 6, viewerSeatId, seatNames),
          ptsUs,
          ptsThem,
        );
      }),
      netLabel,
    ];
    detailsHtml = `<ul class="hand-over-details pica-pica-summary" data-testid="pica-pica-summary">${picaLines
      .map((line) => `<li>${escapeHtml(line)}</li>`)
      .join('')}</ul>`;
  } else {
    const lines = breakdown.details.length > 0 ? breakdown.details : ['Mano finalizada.'];
    detailsHtml = `<ul class="hand-over-details">${lines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>`;
  }

  const nextLabel = tutorialCoach?.isFinalHand ? 'Finalizar tutorial' : 'Siguiente mano';
  const highlightClass = tutorialCoach?.isHandOverStep ? 'is-tutorial-highlight' : '';

  return `
    <section class="hand-over-card art-deco-double" data-testid="hand-over-card" aria-label="Resumen de la mano">
      <div class="hand-over-info">
        <div class="hand-over-title">${winnerLabel}</div>
        ${detailsHtml}
      </div>
      <button
        type="button"
        class="btn btn-cta hand-over-next-btn ${highlightClass}"
        data-testid="next-hand-btn"
        ${isRemoteSubmitting ? 'disabled aria-disabled="true" data-remote-locked="true"' : ''}
      >
        ${nextLabel}
      </button>
    </section>
  `;
}

function getActionToneClass(actionType: Action['type'], variant: string): string {
  if (actionType === 'CALL_REAL_ENVIDO' || actionType === 'CALL_FALTA_ENVIDO') {
    return 'variant-envido-high';
  }
  if (actionType === 'CALL_RETRUCO') {
    return 'variant-retruco';
  }
  if (actionType === 'CALL_VALE_CUATRO') {
    return 'variant-vale4';
  }
  return `variant-${variant}`;
}

function isMandatoryResponseAction(actionType: Action['type']): boolean {
  return (
    actionType === 'ACCEPT_ENVIDO' ||
    actionType === 'REJECT_ENVIDO' ||
    actionType === 'ACCEPT_TRUCO' ||
    actionType === 'REJECT_TRUCO' ||
    actionType === 'CON_FLOR_QUIERO' ||
    actionType === 'CON_FLOR_ME_ACHICO'
  );
}

function renderActionBar(
  obs: PlayerObservation,
  tutorialCoach: TutorialCoachPrompt | null,
  showdownBanner: ShowdownBannerState | null,
  mazoConfirmArmed = false,
  isResolvingPicaParallel = false,
  viewerSeatId: SeatId = obs.viewerSeatId,
  seatNames?: Readonly<Record<number, string>>,
  isRemoteSubmitting = false,
  isOnline = false,
): string {
  if (obs.phase === 'HAND_OVER') {
    return '';
  }

  if (obs.phase === 'MATCH_OVER') {
    return `
      <div class="action-bar is-waiting" data-testid="action-bar" aria-label="Fin del partido">
        <button type="button" class="showdown-skip-btn" data-testid="match-over-skip-hint">
          Tocá la mesa para ver el resumen →
        </button>
      </div>
    `;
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

  if (isResolvingPicaParallel) {
    return `
      <div class="action-bar is-waiting" data-testid="action-bar" aria-label="Resolviendo mesas paralelas">
        <span class="waiting-turn-pill" data-testid="pica-pica-waiting">Resolviendo mesas paralelas…</span>
      </div>
    `;
  }

  if (obs.activeSeatId !== viewerSeatId) {
    let waitingText: string;
    if (tutorialCoach) {
      waitingText = 'Turno del guía…';
    } else if (obs.config.playerCount > 2 && obs.activeSeatId !== null) {
      waitingText = `Turno de ${getSeatActorName(obs.activeSeatId, obs.config.playerCount, viewerSeatId, seatNames)}…`;
    } else if (seatNames || isOnline) {
      const oppName = resolveRivalDisplayName(viewerSeatId, seatNames, 'Rival');
      waitingText = oppName === 'Rival' ? 'Turno del rival…' : `Turno de ${oppName}…`;
    } else {
      waitingText = 'Turno de la IA…';
    }
    return `
      <div class="action-bar is-waiting" data-testid="action-bar" aria-label="Acciones disponibles">
        <span class="waiting-turn-pill">${escapeHtml(waitingText)}</span>
      </div>
    `;
  }

  const buttons = getVisibleActionButtons(obs.legalActions);
  if (buttons.length === 0) {
    return `<div class="action-bar" data-testid="action-bar"></div>`;
  }

  const tutorialAllowedActionTypes = tutorialCoach
    ? new Set(tutorialCoach.allowedHumanActions.map((a) => a.type))
    : null;

  const renderBtn = (btn: (typeof buttons)[number]): string => {
    const isHighlighted = tutorialCoach?.highlightActionType === btn.action.type;
    const isTutorialLocked =
      tutorialAllowedActionTypes !== null && !tutorialAllowedActionTypes.has(btn.action.type);
    const isDisabled = isTutorialLocked || isRemoteSubmitting;
    const isArmedMazo = btn.action.type === 'GO_TO_MAZO' && mazoConfirmArmed;
    const btnLabel = isArmedMazo ? '¿Mazo?' : btn.label;
    const btnAria = isArmedMazo ? 'Confirmar irse al Mazo (tocá otra vez)' : btn.ariaLabel;
    return `
      <button
        type="button"
        class="action-btn ${getActionToneClass(btn.action.type, btn.variant)} ${isArmedMazo ? 'is-armed' : ''} ${isHighlighted ? 'is-tutorial-highlight' : ''} ${isTutorialLocked ? 'is-tutorial-locked' : ''}"
        data-action-type="${btn.action.type}"
        data-testid="action-${btn.action.type}"
        aria-label="${btnAria}"
        ${isDisabled ? `disabled aria-disabled="true"${isRemoteSubmitting && !isTutorialLocked ? ' data-remote-locked="true"' : ''}` : ''}
      >
        <span class="action-btn-label">${btnLabel}</span>
        <kbd class="action-kbd" aria-hidden="true">${btn.shortcut}</kbd>
      </button>
    `;
  };

  const mandatoryButtons = buttons.filter((btn) => isMandatoryResponseAction(btn.action.type));
  const mazoButton = buttons.find((btn) => btn.action.type === 'GO_TO_MAZO') ?? null;
  const optionalButtons = buttons.filter(
    (btn) => !isMandatoryResponseAction(btn.action.type) && btn.action.type !== 'GO_TO_MAZO',
  );

  const responseTierHtml =
    mandatoryButtons.length > 0
      ? `
      <div class="action-tier-response" data-testid="action-tier-response">
        ${mandatoryButtons.map(renderBtn).join('')}
      </div>
    `
      : '';

  const optionalTierHtml =
    optionalButtons.length > 0 || mazoButton
      ? `
      <div class="action-tier-optional ${mazoButton ? 'has-mazo' : ''}" data-testid="action-tier-optional">
        ${
          optionalButtons.length > 0
            ? `<div class="action-optional-scroll" data-testid="action-optional-scroll">${optionalButtons.map(renderBtn).join('')}</div>`
            : ''
        }
        ${optionalButtons.length > 0 && mazoButton ? '<span class="action-mazo-divider" aria-hidden="true"></span>' : ''}
        ${mazoButton ? renderBtn(mazoButton) : ''}
      </div>
    `
      : '';

  return `
    <div
      class="action-bar ${mandatoryButtons.length > 0 ? 'has-response-tier' : ''}"
      data-testid="action-bar"
      role="group"
      aria-label="Cantos y acciones"
    >
      ${responseTierHtml}
      ${optionalTierHtml}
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

function renderSignalsPopover(sentSignal: TeamSignalId | null): string {
  const buttons = TEAM_SIGNAL_ORDER.map((id) => {
    const spec = TEAM_SIGNAL_SPECS[id];
    const selected = sentSignal === id;
    return `
      <button
        type="button"
        class="signal-option-btn ${selected ? 'is-selected' : ''}"
        data-testid="signal-${id}"
        data-signal-id="${id}"
        role="menuitem"
        title="${escapeHtml(spec.label)} — ${escapeHtml(spec.gesture)}"
      >
        <span class="signal-opt-short">${spec.icon}<span>${escapeHtml(spec.shortCard)}</span></span>
        <span class="signal-opt-desc">${escapeHtml(spec.label)} · ${escapeHtml(spec.gesture)}</span>
      </button>
    `;
  }).join('');

  return `
    <div class="signals-popover art-deco-double" data-testid="signals-popover" role="menu" aria-label="Señas al compañero">
      <div class="signals-popover-title">Seña a Compañero</div>
      <div class="signals-popover-grid">${buttons}</div>
    </div>
  `;
}

function renderSideSeatZone(
  obs: PlayerObservation,
  seatId: SeatId,
  testId: string,
  seatLabel: string,
  bubble: SpeechBubble | null,
  isThinking: boolean,
  options?: {
    readonly sidePos?: 'west' | 'east';
    readonly isTeammate?: boolean;
    readonly signals?: readonly TeamSignalId[];
    readonly isDimmed?: boolean;
    readonly shortLabel?: string;
  },
): string {
  const seat = obs.seats[seatId];
  const isFolded = Boolean(seat?.hasFolded);
  const cardsCount = seat?.cardsRemaining ?? 0;
  const backsHtml = Array.from({ length: cardsCount }, () =>
    `<div class="side-mini-card">${renderCardBackSvg()}</div>`,
  ).join('');
  const isTurn = obs.activeSeatId === seatId && obs.phase !== 'HAND_OVER' && obs.phase !== 'MATCH_OVER';
  const sidePos = options?.sidePos ?? (seatId === 1 ? 'west' : 'east');
  const isTeammate = options?.isTeammate ?? false;
  const isDimmed = options?.isDimmed ?? false;
  const signals = !isDimmed ? (options?.signals ?? []) : [];
  const shortLabel = options?.shortLabel ?? null;

  const signalChipsHtml = signals
    .map((sigId) => {
      const spec = TEAM_SIGNAL_SPECS[sigId];
      return `<span class="partner-signal-chip side-signal-chip" data-testid="partner-signal-chip" data-signal-id="${sigId}" title="${escapeHtml(spec.partnerPhrase)}">${spec.icon}<span>${escapeHtml(spec.shortCard)}</span></span>`;
    })
    .join('');

  const bubbleHtml = bubble
    ? `<div class="side-seat-bubble">${renderSpeechBubbleHtml(bubble, `seat-bubble-${seatId}`, isTeammate, false)}</div>`
    : '';
  const thinkingHtml =
    !bubble && isThinking
      ? '<div class="thinking-mini-pill side-thinking-pill" data-testid="opponent-thinking" aria-label="Pensando"><span class="thinking-dots" aria-hidden="true"><span></span><span></span><span></span></span></div>'
      : '';

  const safeLabel = escapeHtml(seatLabel);
  const safeShortLabel = shortLabel ? escapeHtml(shortLabel) : null;

  return `
    <aside
      class="team-side-seat ${sidePos === 'west' ? 'is-west' : 'is-east'} ${isTeammate ? 'is-teammate' : ''} ${isDimmed ? 'is-pica-dimmed' : ''} ${isFolded ? 'is-folded' : ''} ${isTurn ? 'is-active-turn' : ''}"
      data-testid="${testId}"
      data-seat-id="${seatId}"
      data-folded="${isFolded ? 'true' : 'false'}"
      aria-label="${safeLabel} (${isTeammate ? 'Compañero' : 'Rival'})${isFolded ? ' · Al mazo' : ''}"
    >
      <div class="side-seat-head">
        <span class="team-dot ${isTeammate ? 'is-us' : 'is-them'}" aria-hidden="true"></span>
        <span class="seat-name seat-name-full">${safeLabel}</span>
        ${safeShortLabel ? `<span class="seat-name seat-name-short" aria-hidden="true">${safeShortLabel}</span>` : ''}
        ${obs.manoSeatId === seatId && !isDimmed ? `<span class="mano-badge side-mano-badge" data-testid="mano-badge-${seatId}" title="Es mano">M</span>` : ''}
        ${isFolded && !isDimmed ? `<span class="folded-badge" data-testid="folded-badge-${seatId}" title="Se fue al mazo">Mazo</span>` : ''}
      </div>
      <div class="side-seat-rail-meta" aria-hidden="true">
        <span class="side-seat-count" title="${cardsCount} cartas">${cardsCount}</span>
        <span class="side-turn-dot"></span>
      </div>
      <div class="side-seat-cards" data-seat-cards="${seatId}" aria-label="Cartas de ${safeLabel}: ${cardsCount}">
        ${backsHtml}
      </div>
      ${signalChipsHtml}
      ${thinkingHtml}
      ${bubbleHtml}
    </aside>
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
  soundEnabled: boolean,
  isOffline: boolean,
  persistedSeq: number,
  animHints: TableAnimationHints,
  callbacks: TableCallbacks,
  competitiveInfo: TableCompetitiveInfo | null = null,
  opponentThinking: OpponentThinkingState = { active: false, text: null },
  tutorialCoach: TutorialCoachPrompt | null = null,
  showdownBanner: ShowdownBannerState | null = null,
  teamState?: TeamTableUiState,
  mazoConfirmArmed = false,
  viewerSeatId: SeatId = obs.viewerSeatId,
  seatNames?: Readonly<Record<number, string>>,
  onlineState?: OnlineTableUiState,
): void {
  const isOnline = Boolean(onlineState);
  const isRemoteSubmitting = Boolean(onlineState?.isSubmittingAction);
  const isOnlineAbandoned = Boolean(onlineState?.abandoned);
  const isTeamMode = obs.config.playerCount > 2;
  const isTeam3v3 = obs.config.playerCount === 6;
  const isPicaPica = isTeam3v3 && obs.handMode === 'PICA_PICA';
  const layout = getTableSeatLayout(obs.config.playerCount, viewerSeatId);
  const orientedTeams = getRelativeTeams(obs.teams, viewerSeatId);
  const orientedPrevScores = getRelativeScores(animHints.prevScores, viewerSeatId);
  const shortRivalName = isOnline
    ? resolveShortRivalLabel(resolveRivalDisplayName(viewerSeatId, seatNames, 'Rival'), 10)
    : 'IA';
  const teamNames: readonly [string, string] = isTeamMode
    ? ['Nosotros', 'Ellos']
    : ['Vos', shortRivalName];
  const oppSeatId = layout.playerCount === 2 ? layout.top : getSeatAtRelativeOffset(viewerSeatId, 1, obs.config.playerCount);
  const seatOpp = obs.seats[oppSeatId];
  const oppBacks = Array.from({ length: seatOpp?.cardsRemaining ?? 0 }, () =>
    `<div class="opp-mini-card">${renderCardBackSvg()}</div>`,
  ).join('');

  const bannerText = formatPendingBanner(obs, viewerSeatId, seatNames, isOnline);
  const stakeBadgeText = getTrucoStakeBadge(obs, viewerSeatId, seatNames, isOnline);
  const isAuctionAwaitingPlayer =
    obs.activeSeatId === viewerSeatId &&
    (obs.phase === 'AWAITING_ENVIDO_RESPONSE' ||
      obs.phase === 'AWAITING_FLOR_RESPONSE' ||
      obs.phase === 'AWAITING_TRUCO_RESPONSE');

  const playableCardIds =
    showdownBanner !== null || isOnlineAbandoned
      ? new Set<string>()
      : new Set(
          obs.legalActions
            .filter((a): a is Extract<Action, { type: 'PLAY_CARD' }> => a.type === 'PLAY_CARD')
            .map((a) => a.cardId),
        );
  const tutorialAllowedCardIds = tutorialCoach
    ? new Set<string>(
        tutorialCoach.allowedHumanActions
          .filter((a): a is Extract<Action, { type: 'PLAY_CARD' }> => a.type === 'PLAY_CARD')
          .map((a) => a.cardId),
      )
    : null;

  const totalHand = obs.myHand.length;
  const playerCardsHtml = obs.myHand
    .map((card, index) => {
      const isTutLocked = tutorialAllowedCardIds !== null && !tutorialAllowedCardIds.has(card.id);
      const canPlay = playableCardIds.has(card.id) && !isTutLocked && !isRemoteSubmitting;
      const isLockedByRemote = playableCardIds.has(card.id) && !isTutLocked && isRemoteSubmitting;
      const label = getCardAriaLabel(card);
      const bravo = isBravoCard(card.id);
      const isTutHighlight = tutorialCoach?.highlightCardId === card.id;
      const fanClass = `fan-count-${totalHand} fan-pos-${index}`;
      return `
        <button
          type="button"
          class="hand-card-btn ${fanClass} ${bravo ? 'is-bravo' : ''} ${isTutHighlight ? 'is-tutorial-highlight' : ''} ${isTutLocked ? 'is-tutorial-locked' : ''}"
          data-testid="hand-card"
          data-card-id="${card.id}"
          data-card-index="${index}"
          aria-label="Jugar ${label}"
          ${canPlay ? '' : `disabled aria-disabled="true"${isLockedByRemote ? ' data-remote-locked="true"' : ''}`}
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
          .map((e) => `<li class="log-item tone-${e.tone}">${escapeHtml(e.text)}</li>`)
          .join('')
      : '<li class="log-item tone-neutral">Mano iniciada.</li>';

  const compactScore = formatCompactScoreText(orientedTeams, obs.config.targetScore, teamNames);
  const ultraCompactScore = formatUltraCompactScoreText(
    orientedTeams,
    teamNames,
    obs.config.targetScore,
  );
  const isOppBubbleFresh =
    oppBubble !== null && oppBubble.seq === animHints.freshOppBubbleSeq;
  const isPlayerBubbleFresh =
    playerBubble !== null && playerBubble.seq === animHints.freshPlayerBubbleSeq;

  const modeBadgeHtml = competitiveInfo
    ? `<span class="comp-mode-badge" data-testid="match-mode-badge">${escapeHtml(competitiveInfo.modeBadge)}</span>`
    : '';
  const selfLabel = competitiveInfo
    ? escapeHtml(competitiveInfo.playerLabel)
    : escapeHtml(getSeatActorName(viewerSeatId, obs.config.playerCount, viewerSeatId, seatNames));

  const isMatchOverFelt = obs.phase === 'MATCH_OVER';
  const isResolvingPicaParallel =
    isPicaPica &&
    !isMatchOverFelt &&
    obs.phase !== 'HAND_OVER' &&
    (Boolean(teamState?.resolvingPicaPicaParallel) ||
      (viewerSeatId === 0 && (obs.picaPica?.activeDuelIndex ?? 0) > 0));

  const sentSignal = !isPicaPica ? (teamState?.sentSignal ?? null) : null;
  const partnerSignals = teamState?.partnerSignals ?? [];
  const canUseSignals = isTeamMode && !isPicaPica && !isMatchOverFelt && !isOnlineAbandoned;
  const signalsOpen = Boolean(canUseSignals && teamState?.signalsPopoverOpen);
  const signalsMediaQuery =
    canUseSignals && typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 539px)')
      : null;
  const isMobileSignals = Boolean(signalsMediaQuery?.matches);

  const signalsBtnHtml = canUseSignals
    ? `
      <div class="signals-control-wrap ${isMobileSignals ? 'is-hand-signals-wrap' : ''}">
        <button
          type="button"
          class="signals-trigger-btn ${sentSignal ? 'has-sent-signal' : ''} ${signalsOpen ? 'is-open' : ''}"
          data-testid="signals-btn"
          aria-label="Enviar seña al compañero"
          aria-expanded="${signalsOpen ? 'true' : 'false'}"
          aria-haspopup="true"
          ${isRemoteSubmitting ? 'disabled aria-disabled="true" data-remote-locked="true"' : ''}
        >${renderSignalsChipIconSvg()}<span>Señas</span></button>
        ${signalsOpen ? renderSignalsPopover(sentSignal) : ''}
      </div>
    `
    : '';

  const prevSignalsCleanup = signalsMediaCleanup.get(container);
  if (prevSignalsCleanup) {
    prevSignalsCleanup();
    signalsMediaCleanup.delete(container);
  }
  const prevOutsideCleanup = signalsOutsideCleanup.get(container);
  if (prevOutsideCleanup) {
    prevOutsideCleanup();
    signalsOutsideCleanup.delete(container);
  }

  let topZoneHtml: string;
  let feltStageHtml: string;
  let playerBubbleHtml: string;

  if (layout.playerCount === 6) {
    const northSeatId = layout.north;
    const nwSeatId = layout.nw;
    const swSeatId = layout.sw;
    const neSeatId = layout.ne;
    const seSeatId = layout.se;
    const northSeat = obs.seats[northSeatId];
    const isNorthFolded = Boolean(northSeat?.hasFolded);
    const northBacks = Array.from({ length: northSeat?.cardsRemaining ?? 0 }, () =>
      `<div class="opp-mini-card">${renderCardBackSvg()}</div>`,
    ).join('');
    const northLabel = getSeatActorName(northSeatId, 6, viewerSeatId, seatNames);
    const nwLabel = getSeatActorName(nwSeatId, 6, viewerSeatId, seatNames);
    const swLabel = getSeatActorName(swSeatId, 6, viewerSeatId, seatNames);
    const neLabel = getSeatActorName(neSeatId, 6, viewerSeatId, seatNames);
    const seLabel = getSeatActorName(seSeatId, 6, viewerSeatId, seatNames);
    const selfName = getSeatActorName(viewerSeatId, 6, viewerSeatId, seatNames);
    const northBubble = teamState?.seatBubbles[northSeatId] ?? null;
    const southBubble = teamState?.seatBubbles[viewerSeatId] ?? playerBubble;
    const thinkingSeatId = teamState?.thinkingSeatId ?? null;
    const bySeatSignals = teamState?.partnerSignalsBySeat ?? {};

    const northBubbleSlotHtml = `${
      northBubble
        ? renderSpeechBubbleHtml(northBubble, `seat-bubble-${northSeatId}`, false, false)
        : ''
    }${
      !northBubble && thinkingSeatId === northSeatId && !isResolvingPicaParallel
        ? renderThinkingHtml({ active: true, text: null }, false)
        : ''
    }`.trim();

    topZoneHtml = `
      <section
        class="opponent-zone team-north-zone ${isNorthFolded ? 'is-folded' : ''} ${obs.activeSeatId === northSeatId && !isMatchOverFelt && !isResolvingPicaParallel ? 'is-active-turn' : ''}"
        data-testid="seat-north"
        data-seat-id="${northSeatId}"
        data-folded="${isNorthFolded ? 'true' : 'false'}"
        aria-label="Zona de ${escapeHtml(northLabel)} (Norte)${isNorthFolded ? ' · Al mazo' : ''}"
      >
        <div class="player-tag">
          <span class="team-dot is-them" aria-hidden="true"></span>
          <span class="seat-name" data-testid="north-label">${escapeHtml(northLabel)}</span>
          ${obs.manoSeatId === northSeatId ? `<span class="mano-badge" data-testid="mano-badge-${northSeatId}">MANO</span>` : ''}
          ${isNorthFolded ? `<span class="folded-badge" data-testid="folded-badge-${northSeatId}">Al mazo</span>` : ''}
        </div>
        <div class="opp-cards" data-seat-cards="${northSeatId}" aria-label="Cartas de ${escapeHtml(northLabel)}: ${northSeat?.cardsRemaining ?? 0}">
          ${northBacks}
        </div>
        <div class="bubble-slot">${northBubbleSlotHtml}</div>
      </section>
    `;

    const picaBannerHtml =
      isPicaPica && obs.phase !== 'HAND_OVER' && !isMatchOverFelt && !showdownBanner
        ? isResolvingPicaParallel
          ? '<div class="pica-pica-banner is-resolving" data-testid="pica-pica-resolving">Resolviendo mesas paralelas…</div>'
          : `<div class="pica-pica-banner" data-testid="pica-pica-banner">Mano de Pica-Pica · ${escapeHtml(selfName)} vs ${escapeHtml(northLabel)}</div>`
        : '';

    feltStageHtml = `
      ${picaBannerHtml}
      <div class="team-felt-stage is-six-stage">
        <div class="team-side-col is-west-col">
          ${renderSideSeatZone(obs, nwSeatId, 'seat-nw', nwLabel, teamState?.seatBubbles[nwSeatId] ?? null, thinkingSeatId === nwSeatId && !isResolvingPicaParallel, {
            sidePos: 'west',
            isTeammate: true,
            signals: bySeatSignals[nwSeatId] ?? [],
            isDimmed: isPicaPica,
            shortLabel: getRelativeSeatShortTag(nwSeatId, 6, viewerSeatId, seatNames),
          })}
          ${renderSideSeatZone(obs, swSeatId, 'seat-sw', swLabel, teamState?.seatBubbles[swSeatId] ?? null, thinkingSeatId === swSeatId && !isResolvingPicaParallel, {
            sidePos: 'west',
            isTeammate: false,
            isDimmed: isPicaPica,
            shortLabel: getRelativeSeatShortTag(swSeatId, 6, viewerSeatId, seatNames),
          })}
        </div>
        <div class="team-center-tricks">
          <div class="tricks-grid is-team-tricks ${isPicaPica ? 'is-pica-tricks' : 'is-hex-tricks'}" data-testid="tricks-grid">
            ${renderTeamTrickColumn(obs.tricks[0], 0, obs.trickIndex === 0 && obs.phase !== 'HAND_OVER' && !isMatchOverFelt, animHints.lastPlayedCardKey, 6, isPicaPica, viewerSeatId, seatNames)}
            ${renderTeamTrickColumn(obs.tricks[1], 1, obs.trickIndex === 1 && obs.phase !== 'HAND_OVER' && !isMatchOverFelt, animHints.lastPlayedCardKey, 6, isPicaPica, viewerSeatId, seatNames)}
            ${renderTeamTrickColumn(obs.tricks[2], 2, obs.trickIndex === 2 && obs.phase !== 'HAND_OVER' && !isMatchOverFelt, animHints.lastPlayedCardKey, 6, isPicaPica, viewerSeatId, seatNames)}
          </div>
        </div>
        <div class="team-side-col is-east-col">
          ${renderSideSeatZone(obs, neSeatId, 'seat-ne', neLabel, teamState?.seatBubbles[neSeatId] ?? null, thinkingSeatId === neSeatId && !isResolvingPicaParallel, {
            sidePos: 'east',
            isTeammate: true,
            signals: bySeatSignals[neSeatId] ?? [],
            isDimmed: isPicaPica,
            shortLabel: getRelativeSeatShortTag(neSeatId, 6, viewerSeatId, seatNames),
          })}
          ${renderSideSeatZone(obs, seSeatId, 'seat-se', seLabel, teamState?.seatBubbles[seSeatId] ?? null, thinkingSeatId === seSeatId && !isResolvingPicaParallel, {
            sidePos: 'east',
            isTeammate: false,
            isDimmed: isPicaPica,
            shortLabel: getRelativeSeatShortTag(seSeatId, 6, viewerSeatId, seatNames),
          })}
        </div>
      </div>
    `;

    playerBubbleHtml = southBubble
      ? `<div class="player-bubble-wrap">${renderSpeechBubbleHtml(southBubble, `seat-bubble-${viewerSeatId}`, true, false)}</div>`
      : '';
  } else if (layout.playerCount === 4) {
    const northSeatId = layout.north;
    const westSeatId = layout.west;
    const eastSeatId = layout.east;
    const northSeat = obs.seats[northSeatId];
    const isNorthFolded = Boolean(northSeat?.hasFolded);
    const northBacks = Array.from({ length: northSeat?.cardsRemaining ?? 0 }, () =>
      `<div class="opp-mini-card">${renderCardBackSvg()}</div>`,
    ).join('');
    const northLabel = getSeatActorName(northSeatId, 4, viewerSeatId, seatNames);
    const westLabel = getSeatActorName(westSeatId, 4, viewerSeatId, seatNames);
    const eastLabel = getSeatActorName(eastSeatId, 4, viewerSeatId, seatNames);
    const northBubble = teamState?.seatBubbles[northSeatId] ?? null;
    const westBubble = teamState?.seatBubbles[westSeatId] ?? null;
    const eastBubble = teamState?.seatBubbles[eastSeatId] ?? null;
    const southBubble = teamState?.seatBubbles[viewerSeatId] ?? playerBubble;
    const thinkingSeatId = teamState?.thinkingSeatId ?? null;
    const partnerSignalsForNorth =
      teamState?.partnerSignalsBySeat?.[northSeatId] ?? partnerSignals;

    const partnerChipsHtml = partnerSignalsForNorth
      .map((sigId) => {
        const spec = TEAM_SIGNAL_SPECS[sigId];
        return `<span class="partner-signal-chip" data-testid="partner-signal-chip" data-signal-id="${sigId}" title="${escapeHtml(spec.partnerPhrase)}">${spec.icon}<span>${escapeHtml(spec.shortCard)}</span></span>`;
      })
      .join('');

    const northBubbleSlotHtml = `${
      northBubble
        ? renderSpeechBubbleHtml(northBubble, `seat-bubble-${northSeatId}`, true, false)
        : ''
    }${
      !northBubble && thinkingSeatId === northSeatId
        ? renderThinkingHtml({ active: true, text: null }, false)
        : ''
    }`.trim();

    topZoneHtml = `
      <section
        class="opponent-zone team-north-zone ${isNorthFolded ? 'is-folded' : ''} ${obs.activeSeatId === northSeatId && !isMatchOverFelt ? 'is-active-turn' : ''}"
        data-testid="seat-north"
        data-seat-id="${northSeatId}"
        data-folded="${isNorthFolded ? 'true' : 'false'}"
        aria-label="Zona de ${escapeHtml(northLabel)} (Norte)${isNorthFolded ? ' · Al mazo' : ''}"
      >
        <div class="player-tag">
          <span class="team-dot is-us" aria-hidden="true"></span>
          <span class="seat-name" data-testid="north-label">${escapeHtml(northLabel)}</span>
          ${obs.manoSeatId === northSeatId ? `<span class="mano-badge" data-testid="mano-badge-${northSeatId}">MANO</span>` : ''}
          ${isNorthFolded ? `<span class="folded-badge" data-testid="folded-badge-${northSeatId}">Al mazo</span>` : ''}
          ${partnerChipsHtml}
        </div>
        <div class="opp-cards" data-seat-cards="${northSeatId}" aria-label="Cartas de ${escapeHtml(northLabel)}: ${northSeat?.cardsRemaining ?? 0}">
          ${northBacks}
        </div>
        <div class="bubble-slot">${northBubbleSlotHtml}</div>
      </section>
    `;

    feltStageHtml = `
      <div class="team-felt-stage">
        ${renderSideSeatZone(obs, westSeatId, 'seat-west', westLabel, westBubble, thinkingSeatId === westSeatId, {
          sidePos: 'west',
          isTeammate: false,
        })}
        <div class="team-center-tricks">
          <div class="tricks-grid is-team-tricks" data-testid="tricks-grid">
            ${renderTeamTrickColumn(obs.tricks[0], 0, obs.trickIndex === 0 && obs.phase !== 'HAND_OVER' && !isMatchOverFelt, animHints.lastPlayedCardKey, 4, false, viewerSeatId, seatNames)}
            ${renderTeamTrickColumn(obs.tricks[1], 1, obs.trickIndex === 1 && obs.phase !== 'HAND_OVER' && !isMatchOverFelt, animHints.lastPlayedCardKey, 4, false, viewerSeatId, seatNames)}
            ${renderTeamTrickColumn(obs.tricks[2], 2, obs.trickIndex === 2 && obs.phase !== 'HAND_OVER' && !isMatchOverFelt, animHints.lastPlayedCardKey, 4, false, viewerSeatId, seatNames)}
          </div>
        </div>
        ${renderSideSeatZone(obs, eastSeatId, 'seat-east', eastLabel, eastBubble, thinkingSeatId === eastSeatId, {
          sidePos: 'east',
          isTeammate: false,
        })}
      </div>
    `;

    playerBubbleHtml = southBubble
      ? `<div class="player-bubble-wrap">${renderSpeechBubbleHtml(southBubble, `seat-bubble-${viewerSeatId}`, true, false)}</div>`
      : '';
  } else {
    const resolvedOppName =
      seatNames || isOnline
        ? resolveRivalDisplayName(viewerSeatId, seatNames, isOnline ? 'Rival' : rivalLabel)
        : rivalLabel;
    const oppDisplayLabel = resolvedOppName;
    const oppAriaActor =
      seatNames || isOnline
        ? resolvedOppName === 'Rival'
          ? 'el rival'
          : escapeHtml(resolvedOppName)
        : 'la IA';
    const oppBubbleResolved = teamState?.seatBubbles[oppSeatId] ?? oppBubble;
    const oppParts = parseOpponentDisplayLabel(oppDisplayLabel);
    const oppTagBadgesHtml =
      modeBadgeHtml || obs.manoSeatId === oppSeatId
        ? `<div class="opp-tag-badges">${modeBadgeHtml}${obs.manoSeatId === oppSeatId ? '<span class="mano-badge" data-testid="mano-badge-ia">MANO</span>' : ''}</div>`
        : '';
    const oppBubbleSlotHtml = `${
      oppBubbleResolved
        ? renderSpeechBubbleHtml(oppBubbleResolved, 'opponent-bubble', false, isOppBubbleFresh)
        : ''
    }${renderThinkingHtml(opponentThinking, oppBubbleResolved !== null)}`.trim();
    topZoneHtml = `
      <section
        class="opponent-zone is-duel-zone ${obs.activeSeatId === oppSeatId && !isMatchOverFelt ? 'is-active-turn' : ''}"
        data-testid="opponent-zone"
        data-seat-id="${oppSeatId}"
        aria-label="Zona del rival"
      >
        <div class="player-tag is-duel-tag">
          <div class="opp-identity-block">
            <span class="seat-name seat-name-stack" data-testid="opponent-label">
              <span class="seat-name-primary">${escapeHtml(oppParts.primary)}</span>
              ${oppParts.secondary ? `<span class="seat-name-secondary">${escapeHtml(oppParts.secondary)}</span>` : ''}
            </span>
            ${oppTagBadgesHtml}
          </div>
        </div>
        <div class="bubble-slot">${oppBubbleSlotHtml}</div>
        <div class="opp-cards" data-seat-cards="${oppSeatId}" aria-label="Cartas restantes de ${oppAriaActor}: ${seatOpp?.cardsRemaining ?? 0}">
          ${oppBacks}
        </div>
      </section>
    `;

    feltStageHtml = `
      <div class="tricks-grid" data-testid="tricks-grid">
        ${renderTrickColumn(obs.tricks[0], 0, obs.trickIndex === 0 && obs.phase !== 'HAND_OVER' && !isMatchOverFelt, animHints.lastPlayedCardKey, viewerSeatId, seatNames, isOnline)}
        ${renderTrickColumn(obs.tricks[1], 1, obs.trickIndex === 1 && obs.phase !== 'HAND_OVER' && !isMatchOverFelt, animHints.lastPlayedCardKey, viewerSeatId, seatNames, isOnline)}
        ${renderTrickColumn(obs.tricks[2], 2, obs.trickIndex === 2 && obs.phase !== 'HAND_OVER' && !isMatchOverFelt, animHints.lastPlayedCardKey, viewerSeatId, seatNames, isOnline)}
      </div>
    `;

    const resolvedPlayerBubble = teamState?.seatBubbles[viewerSeatId] ?? playerBubble;
    playerBubbleHtml = resolvedPlayerBubble
      ? `<div class="player-bubble-wrap">${renderSpeechBubbleHtml(resolvedPlayerBubble, 'player-bubble', true, isPlayerBubbleFresh)}</div>`
      : '';
  }

  const sentSignalChipHtml =
    canUseSignals && sentSignal
      ? `<span class="sent-signal-chip" data-testid="sent-signal-chip" title="Seña enviada: ${escapeHtml(TEAM_SIGNAL_SPECS[sentSignal].label)} (${escapeHtml(TEAM_SIGNAL_SPECS[sentSignal].gesture)})">${TEAM_SIGNAL_SPECS[sentSignal].icon}<span>${escapeHtml(TEAM_SIGNAL_SPECS[sentSignal].shortCard)}</span></span>`
      : '';

  const isHandOverFelt = obs.phase === 'HAND_OVER' && !showdownBanner;
  const isSelfFolded = isTeamMode && Boolean(obs.seats[viewerSeatId]?.hasFolded);
  const renderedHandHtml =
    isSelfFolded && obs.myHand.length === 0
      ? '<div class="folded-hand-note" data-testid="folded-hand-note">Te fuiste al mazo · sigue tu equipo</div>'
      : playerCardsHtml;

  const remoteSubmittingClass = isRemoteSubmitting ? ' is-remote-submitting' : '';
  const remoteSubmittingAttr = isRemoteSubmitting ? ' data-remote-submitting="true"' : '';
  const onlineConnPillHtml = onlineState
    ? `<span class="online-conn-pill is-${onlineState.connectionStatus}" data-testid="online-connection-pill" role="status" aria-label="${onlineState.connectionStatus === 'connected' ? 'Conectado a la sala online' : 'Reconectando a la sala online'}"><span class="online-conn-dot" aria-hidden="true"></span><span class="online-conn-text">${onlineState.connectionStatus === 'connected' ? 'En línea' : 'Reconectando…'}</span></span>`
    : '';
  const onlineRoomChipHtml = onlineState?.roomCode
    ? `<span class="meta-chip online-room-chip" data-testid="online-table-room-chip">Sala ${escapeHtml(onlineState.roomCode)}</span>`
    : '';
  const chatUnread = Math.max(0, onlineState?.chatUnreadCount ?? 0);
  const onlineChatBtnHtml = onlineState?.onToggleChat
    ? `<button
        type="button"
        class="icon-btn online-chat-topbar-btn ${onlineState.chatOpen ? 'is-chat-open' : ''} ${onlineState.voiceActive ? 'is-voice-active' : ''} ${onlineState.voiceIncoming ? 'is-voice-ringing' : ''}"
        data-testid="table-chat-btn"
        aria-label="${onlineState.chatOpen ? 'Cerrar chat en vivo' : `Abrir chat en vivo${chatUnread > 0 ? ` (${chatUnread} sin leer)` : ''}`}"
        aria-pressed="${onlineState.chatOpen ? 'true' : 'false'}"
        title="Chat y voz en vivo"
      >${renderChatTopbarIconSvg()}<span class="online-chat-topbar-badge ${chatUnread > 0 ? '' : 'is-hidden'}" data-testid="table-chat-badge">${chatUnread > 99 ? '99+' : chatUnread}</span><span class="online-chat-voice-dot" aria-hidden="true"></span></button>`
    : '';
  const onlineAbandonedControlsHtml = onlineState?.abandoned
    ? `
      <div class="online-abandoned-card art-deco-double" data-testid="online-abandoned-banner" role="alert">
        <div class="online-abandoned-copy">
          <strong>${escapeHtml(onlineState.abandoned.byName)} abandonó la partida</strong>
          <span>${onlineState.abandoned.playerWon ? 'Victoria por abandono de la mesa.' : 'La partida finalizó por abandono.'}</span>
        </div>
        <div class="online-abandoned-actions">
          <button type="button" class="btn btn-cta online-abandoned-btn" data-testid="online-abandoned-lobby-btn">
            Lobby online
          </button>
          <button type="button" class="btn btn-secondary online-abandoned-btn" data-testid="online-abandoned-menu-btn">
            Menú
          </button>
        </div>
      </div>
    `
    : '';
  const remoteFeedbackHtml = isRemoteSubmitting
    ? '<div class="remote-submitting-bar" data-testid="remote-submitting-indicator" role="status">Enviando jugada…</div>'
    : onlineState?.actionError
      ? `<div class="remote-action-error" data-testid="remote-action-error" role="status">${escapeHtml(onlineState.actionError)}</div>`
      : '';

  container.innerHTML = `
    <div
      class="table-layout ${isTeamMode ? 'is-team-table' : ''} ${isTeam3v3 ? 'is-team-6' : ''} ${isPicaPica ? 'is-pica-pica' : ''} ${isMatchOverFelt ? 'is-match-over-climax' : ''}${remoteSubmittingClass}"
      data-testid="table-screen"
      data-player-count="${obs.config.playerCount}"
      data-viewer-seat-id="${viewerSeatId}"
      data-hand-mode="${obs.handMode ?? 'REDONDO'}"
      data-ai-runtime="${aiRuntime}"
      data-persisted-seq="${persistedSeq}"${remoteSubmittingAttr}
    >
      <div class="table-main">
        <header class="top-bar" data-testid="top-bar">
          <button
            type="button"
            class="score-pill-btn art-deco-double"
            data-testid="compact-score-btn"
            aria-label="Abrir tanteador de fósforos. ${escapeHtml(compactScore)}"
          >
            ${renderMiniMatchstickIconSvg()}
            <span class="score-pill-text score-pill-full">${escapeHtml(compactScore)}</span>
            <span class="score-pill-text score-pill-short">${escapeHtml(ultraCompactScore)}</span>
            ${renderScoreChevronSvg()}
          </button>
          ${onlineConnPillHtml}
          <div class="top-bar-meta">
            ${onlineRoomChipHtml}
            <span class="meta-chip" data-testid="hand-number-chip">Mano ${obs.handNumber}</span>
            <span class="meta-chip stake-chip" data-testid="truco-stake-chip">${escapeHtml(stakeBadgeText)}</span>
          </div>
          <div class="top-bar-actions">
            ${!isMobileSignals ? signalsBtnHtml : ''}
            ${onlineChatBtnHtml}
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
            >${renderHelpIconSvg()}</button>
            <button
              type="button"
              class="icon-btn"
              data-testid="settings-btn"
              aria-label="Ajustes y menú"
              title="Ajustes"
            >${renderSettingsIconSvg()}</button>
          </div>
        </header>

        ${topZoneHtml}

        <main class="table-felt ${showdownBanner ? 'is-showdown-skippable' : ''} ${isHandOverFelt ? 'is-hand-over-skippable' : ''} ${isMatchOverFelt ? 'is-match-over-skippable' : ''}" data-testid="table-felt">
          <div class="felt-deco-corners" aria-hidden="true"><span></span><span></span><span></span><span></span></div>
          ${renderOfflineBadge(isOffline)}
          ${renderPhysicalDeck()}
          <div class="kinetic-callout-layer" data-testid="kinetic-callout-layer" aria-hidden="true"></div>
          <div class="mobile-felt-hud ${obs.truco.level > 0 ? 'is-raised' : ''}" data-testid="mobile-stake-chip">
            Mano ${obs.handNumber} · ${escapeHtml(stakeBadgeText)}
          </div>
          ${tutorialCoach ? renderTutorialCoachBanner(tutorialCoach) : ''}
          ${
            showdownBanner?.summaryText
              ? `<div class="showdown-summary-banner tone-${showdownBanner.tone}" data-testid="showdown-summary-banner">${escapeHtml(showdownBanner.summaryText)}</div>`
              : bannerText
                ? `<div class="auction-banner" data-testid="auction-banner">${escapeHtml(bannerText)}</div>`
                : ''
          }
          ${feltStageHtml}
          ${playerBubbleHtml}
        </main>

        <section class="controls-band" aria-label="Controles de juego">
          ${
            onlineAbandonedControlsHtml
              ? onlineAbandonedControlsHtml
              : isHandOverFelt
                ? renderHandOverCard(obs, handBreakdown, tutorialCoach, viewerSeatId, seatNames, isRemoteSubmitting, isOnline)
                : renderActionBar(obs, tutorialCoach, showdownBanner, mazoConfirmArmed, isResolvingPicaParallel, viewerSeatId, seatNames, isRemoteSubmitting, isOnline)
          }${remoteFeedbackHtml}
        </section>

        <section
          class="player-hand-zone ${isSelfFolded ? 'is-folded' : ''} ${obs.activeSeatId === viewerSeatId && obs.phase === 'PLAYING' ? 'is-active-turn' : ''}"
          data-testid="player-hand-zone"
          data-seat-id="${viewerSeatId}"
          data-folded="${isSelfFolded ? 'true' : 'false'}"
          aria-label="Tu mano"
        >
          <div class="self-tag-row ${canUseSignals ? 'has-signals-slot' : ''}">
            <div class="player-tag self-tag">
              ${isTeamMode ? '<span class="team-dot is-us" aria-hidden="true"></span>' : ''}
              <span class="seat-name">${selfLabel}</span>
              ${obs.manoSeatId === viewerSeatId ? '<span class="mano-badge" data-testid="mano-badge-you">MANO</span>' : ''}
              ${isSelfFolded ? `<span class="folded-badge" data-testid="folded-badge-${viewerSeatId}">Al mazo</span>` : ''}
              ${sentSignalChipHtml}
            </div>
            ${
              canUseSignals
                ? `<div class="self-tag-signals-slot" data-signals-slot="hand">${isMobileSignals ? signalsBtnHtml : ''}</div>`
                : ''
            }
          </div>
          <div
            class="player-hand ${isAuctionAwaitingPlayer ? 'is-cards-dimmed' : ''}"
            data-testid="player-hand"
            data-seat-cards="${viewerSeatId}"
          >
            ${renderedHandHtml}
          </div>
        </section>
      </div>

      <aside class="desktop-sidebar" data-testid="desktop-sidebar" aria-label="Tanteador e historial">
        <div class="sidebar-card">
          <h2 class="sidebar-title">Tanteador (${obs.config.targetScore} pts)</h2>
          ${renderScoreboardPanel(orientedTeams, obs.config.targetScore, orientedPrevScores, teamNames)}
        </div>
        <div class="sidebar-card sidebar-log-card">
          <h2 class="sidebar-title">Mano ${obs.handNumber}</h2>
          <ul class="hand-log-list">${logItemsHtml}</ul>
        </div>
      </aside>
    </div>
  `;

  if (signalsMediaQuery) {
    const syncSignalsPlacement = (matchesMobile: boolean): void => {
      const wrap = container.querySelector<HTMLElement>('.signals-control-wrap');
      const handSlot = container.querySelector<HTMLElement>('[data-signals-slot="hand"]');
      const topActions = container.querySelector<HTMLElement>('.top-bar-actions');
      if (!wrap || !handSlot || !topActions) {
        return;
      }
      if (matchesMobile) {
        wrap.classList.add('is-hand-signals-wrap');
        if (wrap.parentElement !== handSlot) {
          handSlot.appendChild(wrap);
        }
      } else {
        wrap.classList.remove('is-hand-signals-wrap');
        if (wrap.parentElement !== topActions) {
          topActions.insertBefore(wrap, topActions.firstChild);
        }
      }
    };
    const onMediaChange = (event: MediaQueryListEvent): void => {
      syncSignalsPlacement(event.matches);
    };
    if (typeof signalsMediaQuery.addEventListener === 'function') {
      signalsMediaQuery.addEventListener('change', onMediaChange);
      signalsMediaCleanup.set(container, () => {
        signalsMediaQuery.removeEventListener('change', onMediaChange);
      });
    } else if (typeof signalsMediaQuery.addListener === 'function') {
      signalsMediaQuery.addListener(onMediaChange);
      signalsMediaCleanup.set(container, () => {
        signalsMediaQuery.removeListener(onMediaChange);
      });
    }
  }

  if (signalsOpen) {
    const tableScreenEl = container.querySelector<HTMLElement>('[data-testid="table-screen"]');
    if (tableScreenEl) {
      const onOutsideClick = (e: Event): void => {
        const target = e.target as HTMLElement | null;
        if (target?.closest('.signals-control-wrap')) {
          return;
        }
        callbacks.onToggleSignalsPopover?.();
      };
      tableScreenEl.addEventListener('click', onOutsideClick);
      signalsOutsideCleanup.set(container, () => {
        tableScreenEl.removeEventListener('click', onOutsideClick);
      });
    }
  }

  container.querySelector('[data-testid="compact-score-btn"]')?.addEventListener('click', () => {
    callbacks.onOpenScoreboard();
  });
  container.querySelector('[data-testid="signals-btn"]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    callbacks.onToggleSignalsPopover?.();
  });
  container.querySelectorAll<HTMLButtonElement>('.signal-option-btn[data-signal-id]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const sig = btn.dataset.signalId as TeamSignalId | undefined;
      if (sig) {
        callbacks.onSendTeamSignal?.(sig);
      }
    });
  });
  container.querySelector('[data-testid="table-chat-btn"]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    onlineState?.onToggleChat?.();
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

  container.querySelector('[data-testid="online-abandoned-lobby-btn"]')?.addEventListener('click', () => {
    onlineState?.onBackToOnlineLobby?.();
  });
  container.querySelector('[data-testid="online-abandoned-menu-btn"]')?.addEventListener('click', () => {
    onlineState?.onBackToMenu?.();
  });

  container.querySelector('[data-testid="next-hand-btn"]')?.addEventListener('click', (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    if (btn.disabled) {
      return;
    }
    callbacks.onAction({ type: 'START_NEXT_HAND' });
  });
  container.querySelector('[data-testid="tutorial-exit-btn"]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    callbacks.onExitTutorial?.();
  });
  if (isMatchOverFelt) {
    container.querySelector('[data-testid="table-felt"]')?.addEventListener('click', () => {
      callbacks.onSkipMatchOver?.();
    });
    container.querySelector('[data-testid="match-over-skip-hint"]')?.addEventListener('click', () => {
      callbacks.onSkipMatchOver?.();
    });
  } else if (showdownBanner) {
    container.querySelector('[data-testid="table-felt"]')?.addEventListener('click', () => {
      callbacks.onSkipShowdown?.();
    });
    container.querySelector('[data-testid="showdown-skip-hint"]')?.addEventListener('click', () => {
      callbacks.onSkipShowdown?.();
    });
  } else if (isHandOverFelt && !isOnlineAbandoned) {
    container.querySelector('[data-testid="table-felt"]')?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, a, input, select')) {
        return;
      }
      const nextBtn = container.querySelector<HTMLButtonElement>('[data-testid="next-hand-btn"]');
      if (nextBtn?.disabled) {
        return;
      }
      callbacks.onAdvanceHandFromFelt?.();
    });
  }

  const visibleButtons = getVisibleActionButtons(obs.legalActions);
  container.querySelectorAll<HTMLButtonElement>('[data-action-type]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.disabled) {
        return;
      }
      const actionType = btn.dataset.actionType;
      if (actionType === 'GO_TO_MAZO') {
        if (callbacks.onRequestMazo) {
          callbacks.onRequestMazo();
        } else {
          callbacks.onOpenMazoConfirm();
        }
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
      if (btn.disabled) {
        return;
      }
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
    if (tutorialAllowedCardIds !== null && !tutorialAllowedCardIds.has(cardId)) {
      return;
    }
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

/**
 * Lightweight in-place DOM patch for the mute button (preserves running WAAPI animations).
 */
export function patchTableMuteButton(container: HTMLElement, soundEnabled: boolean): boolean {
  const btn = container.querySelector<HTMLButtonElement>('[data-testid="quick-mute-btn"]');
  if (!btn) {
    return false;
  }
  btn.classList.toggle('is-muted', !soundEnabled);
  btn.setAttribute('aria-label', soundEnabled ? 'Silenciar sonido' : 'Activar sonido');
  btn.setAttribute('aria-pressed', soundEnabled ? 'false' : 'true');
  btn.setAttribute('title', soundEnabled ? 'Silenciar (S)' : 'Activar sonido (S)');
  btn.innerHTML = renderSpeakerIconSvg(soundEnabled);
  return true;
}

/**
 * Lightweight in-place DOM patch for the Mazo confirmation button (preserves running WAAPI animations).
 */
export function patchTableMazoButton(container: HTMLElement, armed: boolean): boolean {
  const btn = container.querySelector<HTMLButtonElement>('[data-testid="action-GO_TO_MAZO"]');
  if (!btn) {
    return false;
  }
  const labelEl = btn.querySelector<HTMLElement>('.action-btn-label');
  if (!labelEl) {
    return false;
  }
  btn.classList.toggle('is-armed', armed);
  btn.setAttribute(
    'aria-label',
    armed ? 'Confirmar irse al Mazo (tocá otra vez)' : 'Irse al Mazo',
  );
  labelEl.textContent = armed ? '¿Mazo?' : 'Mazo';
  return true;
}

/**
 * Lightweight in-place DOM patch for the Signals popover (preserves running WAAPI animations).
 */
export function patchTableSignalsPopover(
  container: HTMLElement,
  open: boolean,
  sentSignal: TeamSignalId | null,
  callbacks: {
    readonly onSendTeamSignal: (signal: TeamSignalId) => void;
    readonly onClose: () => void;
  },
): boolean {
  const wrap = container.querySelector<HTMLElement>('.signals-control-wrap');
  const trigger = wrap?.querySelector<HTMLButtonElement>('[data-testid="signals-btn"]');
  const tableScreen = container.querySelector<HTMLElement>('[data-testid="table-screen"]');
  if (!wrap || !trigger || !tableScreen) {
    return false;
  }

  const prevOutsideCleanup = signalsOutsideCleanup.get(container);
  if (prevOutsideCleanup) {
    prevOutsideCleanup();
    signalsOutsideCleanup.delete(container);
  }

  trigger.classList.toggle('is-open', open);
  trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
  wrap.querySelector('[data-testid="signals-popover"]')?.remove();

  if (open) {
    wrap.insertAdjacentHTML('beforeend', renderSignalsPopover(sentSignal));
    wrap.querySelectorAll<HTMLButtonElement>('.signal-option-btn[data-signal-id]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const sig = btn.dataset.signalId as TeamSignalId | undefined;
        if (sig) {
          callbacks.onSendTeamSignal(sig);
        }
      });
    });

    const onOutsideClick = (e: Event): void => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('.signals-control-wrap')) {
        return;
      }
      callbacks.onClose();
    };
    tableScreen.addEventListener('click', onOutsideClick);
    signalsOutsideCleanup.set(container, () => {
      tableScreen.removeEventListener('click', onOutsideClick);
    });
  }

  return true;
}

/**
 * Lightweight in-place DOM patch for the Offline badge on the felt (preserves running WAAPI animations).
 */
export function patchTableOfflineBadge(container: HTMLElement, isOffline: boolean): boolean {
  const felt = container.querySelector<HTMLElement>('[data-testid="table-felt"]');
  if (!felt) {
    return false;
  }
  const existing = felt.querySelector<HTMLElement>('[data-testid="pwa-offline-badge"]');
  if (isOffline && !existing) {
    const decoCorners = felt.querySelector('.felt-deco-corners');
    if (decoCorners) {
      decoCorners.insertAdjacentHTML('afterend', renderOfflineBadge(true));
    } else {
      felt.insertAdjacentHTML('afterbegin', renderOfflineBadge(true));
    }
  } else if (!isOffline && existing) {
    existing.remove();
  }
  return true;
}

/**
 * Lightweight in-place DOM patch for the opponent/bot thinking indicator (preserves running WAAPI animations).
 */
export function patchTableThinkingIndicator(
  container: HTMLElement,
  obs: PlayerObservation,
  opponentThinking: OpponentThinkingState,
  oppBubble: SpeechBubble | null,
  teamState?: TeamTableUiState,
  viewerSeatId: SeatId = obs.viewerSeatId,
): boolean {
  const tableScreen = container.querySelector<HTMLElement>('[data-testid="table-screen"]');
  if (!tableScreen) {
    return false;
  }

  if (obs.config.playerCount === 2) {
    const slot = container.querySelector<HTMLElement>('[data-testid="opponent-zone"] .bubble-slot');
    if (!slot) {
      return false;
    }
    slot.querySelector('[data-testid="opponent-thinking"]')?.remove();
    const html = renderThinkingHtml(opponentThinking, oppBubble !== null);
    if (html) {
      slot.insertAdjacentHTML('beforeend', html);
    } else if (slot.children.length === 0) {
      slot.textContent = '';
    }
    return true;
  }

  const thinkingSeatId = teamState?.thinkingSeatId ?? null;
  const seatBubbles = teamState?.seatBubbles ?? {};
  const isResolvingPicaParallel = Boolean(teamState?.resolvingPicaPicaParallel);

  tableScreen.querySelectorAll('[data-testid="opponent-thinking"]').forEach((el) => el.remove());

  const northSlot = container.querySelector<HTMLElement>('[data-testid="seat-north"] .bubble-slot');
  if (northSlot && northSlot.children.length === 0) {
    northSlot.textContent = '';
  }

  if (thinkingSeatId === null || isResolvingPicaParallel) {
    return true;
  }

  const northSeatId =
    obs.config.playerCount === 6
      ? getSeatAtRelativeOffset(viewerSeatId, 3, 6)
      : getSeatAtRelativeOffset(viewerSeatId, 2, 4);
  if (thinkingSeatId === northSeatId) {
    if (!seatBubbles[northSeatId]) {
      northSlot?.insertAdjacentHTML('beforeend', renderThinkingHtml({ active: true, text: null }, false));
    }
    return true;
  }

  if (!seatBubbles[thinkingSeatId]) {
    const sideEl = container.querySelector<HTMLElement>(
      `.team-side-seat[data-seat-id="${thinkingSeatId}"]`,
    );
    if (sideEl) {
      const bubbleEl = sideEl.querySelector('.side-seat-bubble');
      const pillHtml =
        '<div class="thinking-mini-pill side-thinking-pill" data-testid="opponent-thinking" aria-label="Pensando"><span class="thinking-dots" aria-hidden="true"><span></span><span></span><span></span></span></div>';
      if (bubbleEl) {
        bubbleEl.insertAdjacentHTML('beforebegin', pillHtml);
      } else {
        sideEl.insertAdjacentHTML('beforeend', pillHtml);
      }
    }
  }
  return true;
}
