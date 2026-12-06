import {
  Action,
  DomainEvent,
  EnvidoCall,
  FlorLevel,
  PlayerObservation,
  SeatId,
  TeamId,
} from '../engine/index.js';
import {
  getRelativeOffset,
  getRelativeScores,
  getSeatAtRelativeOffset,
  getViewerTeamId,
} from './perspective.js';
import { EventLogEntry, LogTone, SpeechBubble } from './types.js';

export type ActionButtonVariant = 'primary' | 'danger' | 'envido' | 'flor' | 'truco' | 'mazo';

export interface ActionButtonMeta {
  readonly action: Action;
  readonly label: string;
  readonly ariaLabel: string;
  readonly shortcut: string;
  readonly variant: ActionButtonVariant;
  readonly order: number;
}

export function resolveRivalDisplayName(
  viewerSeatId: SeatId = 0,
  seatNames?: Readonly<Record<number, string>>,
  fallback = 'IA',
): string {
  const oppSeatId = getSeatAtRelativeOffset(viewerSeatId, 1, 2);
  const raw = seatNames?.[oppSeatId]?.trim();
  if (!raw) {
    return fallback;
  }
  if (raw.toLowerCase() === 'vos') {
    return 'Rival';
  }
  return raw;
}

export function resolveShortRivalLabel(name: string, maxChars = 8): string {
  const trimmed = name.trim();
  if (trimmed.length <= maxChars) {
    return trimmed;
  }
  return `${trimmed.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

export function getSeatActorName(
  seatId: SeatId,
  playerCount: 2 | 4 | 6 = 2,
  viewerSeatId: SeatId = 0,
  seatNames?: Readonly<Record<number, string>>,
): string {
  const offset = getRelativeOffset(seatId, viewerSeatId, playerCount);
  const customName = seatNames?.[seatId]?.trim();
  if (customName && customName.length > 0) {
    if (playerCount === 2 && offset === 1 && customName.toLowerCase() === 'vos') {
      return 'Rival';
    }
    return customName;
  }
  if (playerCount === 2) {
    return offset === 0 ? 'Vos' : 'IA';
  }
  if (playerCount === 4) {
    switch (offset) {
      case 0:
        return 'Vos';
      case 1:
        return 'Oeste';
      case 2:
        return 'Compañero';
      case 3:
        return 'Este';
      default:
        return `Asiento ${seatId + 1}`;
    }
  }
  if (playerCount === 6) {
    switch (offset) {
      case 0:
        return 'Vos';
      case 1:
        return 'Rival 1';
      case 2:
        return 'Comp. 2';
      case 3:
        return 'Rival 3';
      case 4:
        return 'Comp. 4';
      case 5:
        return 'Rival 5';
      default:
        return `Asiento ${seatId + 1}`;
    }
  }
  return offset === 0 ? 'Vos' : `Asiento ${seatId + 1}`;
}

export function getTeamActorName(
  teamId: TeamId,
  playerCount: 2 | 4 | 6 = 2,
  viewerSeatId: SeatId = 0,
  seatNames?: Readonly<Record<number, string>>,
): string {
  const myTeam = getViewerTeamId(viewerSeatId);
  if (playerCount === 2) {
    return teamId === myTeam ? 'Vos' : resolveRivalDisplayName(viewerSeatId, seatNames, 'IA');
  }
  return teamId === myTeam ? 'Nosotros' : 'Ellos';
}

function formatEnvidoCallName(call: EnvidoCall): string {
  switch (call) {
    case 'ENVIDO':
      return 'Envido';
    case 'REAL_ENVIDO':
      return 'Real Envido';
    case 'FALTA_ENVIDO':
      return 'Falta Envido';
  }
}

function formatTrucoLevelName(level: 1 | 2 | 3): string {
  switch (level) {
    case 1:
      return 'Truco';
    case 2:
      return 'Quiero retruco';
    case 3:
      return 'Quiero vale cuatro';
  }
}

function formatFlorLevelName(level: FlorLevel): string {
  switch (level) {
    case 'NONE':
    case 'FLOR':
      return 'Flor';
    case 'CONTRAFLOR':
      return 'Contraflor';
    case 'CONTRAFLOR_RESTO':
      return 'Contraflor al resto';
  }
}

/**
 * Maps legal engine actions into visible contextual buttons.
 * Enforces zero rules logic in UI and suppresses redundant GO_TO_MAZO when REJECT_TRUCO is legal.
 */
export function getVisibleActionButtons(legalActions: readonly Action[]): ActionButtonMeta[] {
  const hasRejectTruco = legalActions.some((action) => action.type === 'REJECT_TRUCO');
  const buttons: ActionButtonMeta[] = [];

  for (const action of legalActions) {
    if (action.type === 'PLAY_CARD' || action.type === 'START_NEXT_HAND') {
      continue;
    }
    if (action.type === 'GO_TO_MAZO' && hasRejectTruco) {
      continue;
    }

    switch (action.type) {
      case 'ACCEPT_ENVIDO':
        buttons.push({
          action,
          label: 'Quiero',
          ariaLabel: 'Quiero el Envido',
          shortcut: 'Q',
          variant: 'primary',
          order: 10,
        });
        break;
      case 'REJECT_ENVIDO':
        buttons.push({
          action,
          label: 'No quiero',
          ariaLabel: 'No quiero el Envido',
          shortcut: 'N',
          variant: 'danger',
          order: 11,
        });
        break;
      case 'ACCEPT_TRUCO':
        buttons.push({
          action,
          label: 'Quiero',
          ariaLabel: 'Quiero el Truco',
          shortcut: 'Q',
          variant: 'primary',
          order: 10,
        });
        break;
      case 'REJECT_TRUCO':
        buttons.push({
          action,
          label: 'No quiero',
          ariaLabel: 'No quiero el Truco',
          shortcut: 'N',
          variant: 'danger',
          order: 11,
        });
        break;
      case 'CON_FLOR_QUIERO':
        buttons.push({
          action,
          label: 'Con flor quiero',
          ariaLabel: 'Con flor quiero',
          shortcut: 'Q',
          variant: 'primary',
          order: 10,
        });
        break;
      case 'CON_FLOR_ME_ACHICO':
        buttons.push({
          action,
          label: 'Me achico',
          ariaLabel: 'Con flor me achico',
          shortcut: 'N',
          variant: 'danger',
          order: 11,
        });
        break;
      case 'DECLARE_FLOR':
        buttons.push({
          action,
          label: '¡Flor!',
          ariaLabel: 'Cantar Flor',
          shortcut: 'L',
          variant: 'flor',
          order: 20,
        });
        break;
      case 'CONTRAFLOR':
        buttons.push({
          action,
          label: 'Contraflor',
          ariaLabel: 'Cantar Contraflor',
          shortcut: 'C',
          variant: 'flor',
          order: 21,
        });
        break;
      case 'CONTRAFLOR_RESTO':
        buttons.push({
          action,
          label: 'Al resto',
          ariaLabel: 'Cantar Contraflor al resto',
          shortcut: 'A',
          variant: 'flor',
          order: 22,
        });
        break;
      case 'CALL_ENVIDO':
        buttons.push({
          action,
          label: 'Envido',
          ariaLabel: 'Cantar Envido',
          shortcut: 'E',
          variant: 'envido',
          order: 30,
        });
        break;
      case 'CALL_REAL_ENVIDO':
        buttons.push({
          action,
          label: 'Real',
          ariaLabel: 'Cantar Real Envido',
          shortcut: 'R',
          variant: 'envido',
          order: 31,
        });
        break;
      case 'CALL_FALTA_ENVIDO':
        buttons.push({
          action,
          label: 'Falta',
          ariaLabel: 'Cantar Falta Envido',
          shortcut: 'F',
          variant: 'envido',
          order: 32,
        });
        break;
      case 'CALL_TRUCO':
        buttons.push({
          action,
          label: 'Truco',
          ariaLabel: 'Cantar Truco',
          shortcut: 'T',
          variant: 'truco',
          order: 40,
        });
        break;
      case 'CALL_RETRUCO':
        buttons.push({
          action,
          label: 'Retruco',
          ariaLabel: 'Cantar Quiero Retruco',
          shortcut: 'T',
          variant: 'truco',
          order: 40,
        });
        break;
      case 'CALL_VALE_CUATRO':
        buttons.push({
          action,
          label: 'Vale 4',
          ariaLabel: 'Cantar Quiero Vale Cuatro',
          shortcut: 'T',
          variant: 'truco',
          order: 40,
        });
        break;
      case 'GO_TO_MAZO':
        buttons.push({
          action,
          label: 'Mazo',
          ariaLabel: 'Irse al Mazo',
          shortcut: 'M',
          variant: 'mazo',
          order: 50,
        });
        break;
    }
  }

  return buttons.sort((a, b) => a.order - b.order);
}

/**
 * Formats a concise banner explaining pending responses or suspended Truco state.
 */
export function formatPendingBanner(
  obs: PlayerObservation,
  viewerSeatId: SeatId = obs.viewerSeatId,
  seatNames?: Readonly<Record<number, string>>,
  isOnline = false,
): string | null {
  const playerCount = obs.config.playerCount;
  const target =
    obs.activeSeatId === viewerSeatId
      ? 'Tu respuesta'
      : obs.activeSeatId === null
        ? 'Esperando…'
        : playerCount === 2
          ? seatNames || isOnline
            ? (() => {
                const opp = resolveRivalDisplayName(viewerSeatId, seatNames, 'Rival');
                return opp === 'Rival' ? 'Responde el rival' : `Responde ${opp}`;
              })()
            : 'Responde la IA'
          : `Responde ${getSeatActorName(obs.activeSeatId, playerCount, viewerSeatId, seatNames)}`;

  switch (obs.phase) {
    case 'AWAITING_ENVIDO_RESPONSE': {
      const chainText = obs.envido.chain.map(formatEnvidoCallName).join(' · ');
      const suspended = obs.truco.suspendedByEnvidoOrFlor ? ' (Truco suspendido)' : '';
      return `${chainText} — ${target}${suspended}`;
    }
    case 'AWAITING_FLOR_RESPONSE': {
      const levelText = formatFlorLevelName(obs.flor.level);
      const suspended = obs.truco.suspendedByEnvidoOrFlor ? ' (Truco suspendido)' : '';
      return `${levelText} — ${target}${suspended}`;
    }
    case 'AWAITING_TRUCO_RESPONSE': {
      const level = obs.truco.pendingLevel ?? 1;
      const levelText = formatTrucoLevelName(level);
      return `${levelText} — ${target}`;
    }
    default:
      return null;
  }
}

export interface FormattedDomainEvents {
  readonly logEntries: EventLogEntry[];
  readonly bubbles: SpeechBubble[];
  readonly liveAnnouncements: string[];
}

export function formatDomainEvents(
  events: readonly DomainEvent[],
  handNumber: number,
  nextIdRef: { value: number },
  playerCount: 2 | 4 | 6 = 2,
  viewerSeatId: SeatId = 0,
  seatNames?: Readonly<Record<number, string>>,
): FormattedDomainEvents {
  const logEntries: EventLogEntry[] = [];
  const bubbles: SpeechBubble[] = [];
  const liveAnnouncements: string[] = [];

  const pushLog = (text: string, tone: LogTone, currentHand = handNumber): void => {
    nextIdRef.value += 1;
    logEntries.push({
      id: nextIdRef.value,
      handNumber: currentHand,
      text,
      tone,
    });
  };

  const pushBubble = (
    seatId: SeatId,
    text: string,
    tone: SpeechBubble['tone'],
  ): void => {
    nextIdRef.value += 1;
    bubbles.push({
      seatId,
      text,
      tone,
      seq: nextIdRef.value,
    });
  };

  for (const event of events) {
    switch (event.type) {
      case 'HAND_STARTED': {
        const manoName = getSeatActorName(event.manoSeatId, playerCount, viewerSeatId, seatNames);
        const msg = `Mano ${event.handNumber}: es mano ${manoName}.`;
        pushLog(msg, 'neutral', event.handNumber);
        liveAnnouncements.push(msg);
        break;
      }
      case 'CARD_PLAYED': {
        const actor = getSeatActorName(event.seatId, playerCount, viewerSeatId, seatNames);
        const msg = `${actor} jugó ${event.card.rank} de ${event.card.suit}.`;
        pushLog(msg, 'neutral');
        liveAnnouncements.push(msg);
        break;
      }
      case 'TRICK_RESOLVED': {
        const num = event.trickIndex + 1;
        const msg =
          event.winnerTeam === 'TIE'
            ? `Baza ${num}: Parda.`
            : `Baza ${num}: ganó ${getTeamActorName(event.winnerTeam, playerCount, viewerSeatId, seatNames)}.`;
        pushLog(msg, 'winner');
        liveAnnouncements.push(msg);
        break;
      }
      case 'ENVIDO_CALLED': {
        const actor = getSeatActorName(event.seatId, playerCount, viewerSeatId, seatNames);
        const callName = formatEnvidoCallName(event.call);
        pushBubble(event.seatId, `¡${callName}!`, 'envido');
        const msg = `${actor} cantó ${callName}.`;
        pushLog(msg, 'envido');
        liveAnnouncements.push(msg);
        break;
      }
      case 'ENVIDO_SCORE_DECLARED': {
        const actor = getSeatActorName(event.seatId, playerCount, viewerSeatId, seatNames);
        pushBubble(event.seatId, `${event.score}`, 'envido');
        const msg = `${actor} cantó ${event.score} de Envido.`;
        pushLog(msg, 'envido');
        liveAnnouncements.push(msg);
        break;
      }
      case 'ENVIDO_SON_BUENAS': {
        const actor = getSeatActorName(event.seatId, playerCount, viewerSeatId, seatNames);
        pushBubble(event.seatId, 'Son buenas', 'envido');
        const msg = `${actor}: "Son buenas".`;
        pushLog(msg, 'envido');
        liveAnnouncements.push(msg);
        break;
      }
      case 'ENVIDO_ACCEPTED': {
        const msg = `Envido querido: +${event.points} para ${getTeamActorName(event.winnerTeam, playerCount, viewerSeatId, seatNames)}.`;
        pushLog(msg, 'score');
        liveAnnouncements.push(msg);
        break;
      }
      case 'ENVIDO_REJECTED': {
        const actor = getSeatActorName(event.seatId, playerCount, viewerSeatId, seatNames);
        pushBubble(event.seatId, 'No quiero', 'envido');
        const msg = `${actor} dijo No quiero al Envido (+${event.points} para ${getTeamActorName(event.winnerTeam, playerCount, viewerSeatId, seatNames)}).`;
        pushLog(msg, 'envido');
        liveAnnouncements.push(msg);
        break;
      }
      case 'ENVIDO_CANCELLED_BY_FLOR': {
        const actor = getSeatActorName(event.bySeatId, playerCount, viewerSeatId, seatNames);
        const msg = `Envido anulado por Flor de ${actor}.`;
        pushLog(msg, 'flor');
        liveAnnouncements.push(msg);
        break;
      }
      case 'FLOR_DECLARED': {
        const actor = getSeatActorName(event.seatId, playerCount, viewerSeatId, seatNames);
        pushBubble(event.seatId, '¡Flor!', 'flor');
        const msg = `${actor} cantó ¡Flor!`;
        pushLog(msg, 'flor');
        liveAnnouncements.push(msg);
        break;
      }
      case 'FLOR_ESCALATED': {
        const actor = getSeatActorName(event.seatId, playerCount, viewerSeatId, seatNames);
        const label = formatFlorLevelName(event.level);
        pushBubble(event.seatId, `¡${label}!`, 'flor');
        const msg = `${actor} cantó ${label}.`;
        pushLog(msg, 'flor');
        liveAnnouncements.push(msg);
        break;
      }
      case 'FLOR_SCORE_DECLARED': {
        const actor = getSeatActorName(event.seatId, playerCount, viewerSeatId, seatNames);
        pushBubble(event.seatId, `${event.score}`, 'flor');
        const msg = `${actor} tiene ${event.score} de Flor.`;
        pushLog(msg, 'flor');
        liveAnnouncements.push(msg);
        break;
      }
      case 'FLOR_SON_BUENAS': {
        const actor = getSeatActorName(event.seatId, playerCount, viewerSeatId, seatNames);
        pushBubble(event.seatId, 'Son buenas', 'flor');
        const msg = `${actor} en Flor: "Son buenas".`;
        pushLog(msg, 'flor');
        liveAnnouncements.push(msg);
        break;
      }
      case 'FLOR_ACCEPTED': {
        const msg = `Flor querida: +${event.points} para ${getTeamActorName(event.winnerTeam, playerCount, viewerSeatId, seatNames)}.`;
        pushLog(msg, 'score');
        liveAnnouncements.push(msg);
        break;
      }
      case 'FLOR_ACHICO': {
        const actor = getSeatActorName(event.seatId, playerCount, viewerSeatId, seatNames);
        pushBubble(event.seatId, 'Me achico', 'flor');
        const msg = `${actor} se achicó (+${event.points} para ${getTeamActorName(event.winnerTeam, playerCount, viewerSeatId, seatNames)}).`;
        pushLog(msg, 'flor');
        liveAnnouncements.push(msg);
        break;
      }
      case 'TRUCO_CALLED': {
        const actor = getSeatActorName(event.seatId, playerCount, viewerSeatId, seatNames);
        const label = formatTrucoLevelName(event.level);
        pushBubble(event.seatId, `¡${label}!`, 'truco');
        const msg = `${actor} cantó ${label}.`;
        pushLog(msg, 'truco');
        liveAnnouncements.push(msg);
        break;
      }
      case 'TRUCO_SUSPENDED': {
        const msg = `Truco suspendido por ${event.by === 'FLOR' ? 'Flor' : 'Envido'}.`;
        pushLog(msg, 'truco');
        break;
      }
      case 'TRUCO_RESUMED': {
        const label = formatTrucoLevelName(event.pendingLevel);
        const msg = `Se retoma ${label} (responde ${getSeatActorName(event.responderSeatId, playerCount, viewerSeatId, seatNames)}).`;
        pushLog(msg, 'truco');
        liveAnnouncements.push(msg);
        break;
      }
      case 'TRUCO_ACCEPTED': {
        const actor = getSeatActorName(event.seatId, playerCount, viewerSeatId, seatNames);
        pushBubble(event.seatId, '¡Quiero!', 'truco');
        const msg = `${actor} dijo ¡Quiero! (${formatTrucoLevelName(event.level)}).`;
        pushLog(msg, 'truco');
        liveAnnouncements.push(msg);
        break;
      }
      case 'TRUCO_REJECTED': {
        const actor = getSeatActorName(event.seatId, playerCount, viewerSeatId, seatNames);
        pushBubble(event.seatId, 'No quiero', 'truco');
        const msg = `${actor} rechazó el Truco (+${event.points} para ${getTeamActorName(event.winnerTeam, playerCount, viewerSeatId, seatNames)}).`;
        pushLog(msg, 'truco');
        liveAnnouncements.push(msg);
        break;
      }
      case 'WENT_TO_MAZO': {
        const actor = getSeatActorName(event.seatId, playerCount, viewerSeatId, seatNames);
        pushBubble(event.seatId, 'Al mazo', 'mazo');
        const msg =
          event.points > 0
            ? `${actor} se fue al mazo (+${event.points} para ${getTeamActorName(event.winnerTeam, playerCount, viewerSeatId, seatNames)}).`
            : `${actor} se fue al mazo.`;
        pushLog(msg, 'neutral');
        liveAnnouncements.push(msg);
        break;
      }
      case 'HAND_ENDED': {
        const msg = `Fin de mano ${event.handNumber}: ganó ${getTeamActorName(event.winnerTeam, playerCount, viewerSeatId, seatNames)} (+${event.points}).`;
        pushLog(msg, 'winner', event.handNumber);
        liveAnnouncements.push(msg);
        break;
      }
      case 'MATCH_ENDED': {
        const orientedScores = getRelativeScores(event.scores, viewerSeatId);
        const msg = `Partida finalizada: ganó ${getTeamActorName(event.winnerTeam, playerCount, viewerSeatId, seatNames)} (${orientedScores[0]} a ${orientedScores[1]}).`;
        pushLog(msg, 'winner');
        liveAnnouncements.push(msg);
        break;
      }
      case 'MATCH_STARTED':
      case 'POINTS_AWARDED':
        break;
    }
  }

  return { logEntries, bubbles, liveAnnouncements };
}
