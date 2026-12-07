import {
  calculateEnvidoPoints,
  Card,
  createMulberry32,
  getTrucoStrength,
  RulesConfig,
} from '../engine/index.ts';
import { PublicAiEvent, TeamSignalId, TeamSignalSpec } from './types.ts';

export * from './types.ts';
export * from './difficulties.ts';
export * from './personalities.ts';

export const TEAM_SIGNAL_ORDER: readonly TeamSignalId[] = [
  'ancho_espada',
  'ancho_basto',
  'siete_espada',
  'siete_oro',
  'tres',
  'dos',
  'ciego',
  'buen_envido',
];

const SIGNAL_SVG_OPEN =
  '<svg class="signal-icon-svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';

const SIGNAL_ICON_EYEBROWS =
  `${SIGNAL_SVG_OPEN}<path d="M3.5 9.2c2-2.2 4.5-2.2 6.5 0"/><path d="M14 9.2c2-2.2 4.5-2.2 6.5 0"/><circle cx="6.8" cy="14.2" r="1.5" fill="currentColor" stroke="none"/><circle cx="17.2" cy="14.2" r="1.5" fill="currentColor" stroke="none"/><path d="M9.5 18.2h5"/></svg>`;

const SIGNAL_ICON_WINK =
  `${SIGNAL_SVG_OPEN}<circle cx="7.5" cy="11.5" r="2.2"/><path d="M14 11.5c1.6-1.8 4.4-1.8 6 0"/><path d="M8.5 17c2.1 1.6 4.9 1.6 7 0"/></svg>`;

const SIGNAL_ICON_SMIRK_RIGHT =
  `${SIGNAL_SVG_OPEN}<circle cx="7.5" cy="10" r="1.4" fill="currentColor" stroke="none"/><circle cx="16.5" cy="10" r="1.4" fill="currentColor" stroke="none"/><path d="M7 16.5c3.2.4 7.5-.4 10.5-3.2"/><path d="M16.2 12.2l1.8 1"/></svg>`;

const SIGNAL_ICON_SMIRK_LEFT =
  `${SIGNAL_SVG_OPEN}<circle cx="7.5" cy="10" r="1.4" fill="currentColor" stroke="none"/><circle cx="16.5" cy="10" r="1.4" fill="currentColor" stroke="none"/><path d="M17 16.5c-3.2.4-7.5-.4-10.5-3.2"/><path d="M7.8 12.2l-1.8 1"/></svg>`;

const SIGNAL_ICON_BITE_LIP =
  `${SIGNAL_SVG_OPEN}<path d="M4.5 12c2.2-2.8 5.2-2.8 7.5-1.2 2.3-1.6 5.3-1.6 7.5 1.2"/><path d="M4.5 12c2.4 4.2 12.6 4.2 15 0"/><path d="M9 12.2v2.4m3-2.2v2.6m3-2.4v2.2"/></svg>`;

const SIGNAL_ICON_KISS =
  `${SIGNAL_SVG_OPEN}<path d="M6.5 8.5c2.2 0 3.8 1.2 3.8 2.6 0 1.1-1 1.7-2 1.9 1 .2 2 .8 2 1.9 0 1.4-1.6 2.6-3.8 2.6"/><path d="M15.5 9.5l1.8 2.5-1.8 2.5-1.8-2.5z"/></svg>`;

const SIGNAL_ICON_CLOSED_EYES =
  `${SIGNAL_SVG_OPEN}<path d="M3.5 11.5c1.8 2.6 5.2 2.6 7 0"/><path d="M13.5 11.5c1.8 2.6 5.2 2.6 7 0"/><path d="M5.5 13.8l-.8 1.6M8.5 14l.8 1.6M15.5 13.8l-.8 1.6M18.5 14l.8 1.6"/></svg>`;

const SIGNAL_ICON_ENVIDO =
  `${SIGNAL_SVG_OPEN}<polygon points="12,3.5 19.5,12 12,20.5 4.5,12"/><circle cx="12" cy="12" r="2.2"/><path d="M12 6.8v1.4M12 15.8v1.4"/></svg>`;

export const TEAM_SIGNAL_SPECS: Readonly<Record<TeamSignalId, TeamSignalSpec>> = {
  ancho_espada: {
    id: 'ancho_espada',
    label: '1 de Espada',
    shortCard: '1E',
    gesture: 'Levantar cejas',
    partnerPhrase: 'Te levantó las cejas · 1E',
    icon: SIGNAL_ICON_EYEBROWS,
  },
  ancho_basto: {
    id: 'ancho_basto',
    label: '1 de Basto',
    shortCard: '1B',
    gesture: 'Guiñar un ojo',
    partnerPhrase: 'Te guiñó el ojo · 1B',
    icon: SIGNAL_ICON_WINK,
  },
  siete_espada: {
    id: 'siete_espada',
    label: '7 de Espada',
    shortCard: '7E',
    gesture: 'Mueca derecha',
    partnerPhrase: 'Mueca a la derecha · 7E',
    icon: SIGNAL_ICON_SMIRK_RIGHT,
  },
  siete_oro: {
    id: 'siete_oro',
    label: '7 de Oro',
    shortCard: '7O',
    gesture: 'Mueca izquierda',
    partnerPhrase: 'Mueca a la izquierda · 7O',
    icon: SIGNAL_ICON_SMIRK_LEFT,
  },
  tres: {
    id: 'tres',
    label: 'Tres',
    shortCard: '3',
    gesture: 'Morder labio',
    partnerPhrase: 'Se mordió el labio · 3',
    icon: SIGNAL_ICON_BITE_LIP,
  },
  dos: {
    id: 'dos',
    label: 'Dos',
    shortCard: '2',
    gesture: 'Tirar un beso',
    partnerPhrase: 'Tiró un beso · 2',
    icon: SIGNAL_ICON_KISS,
  },
  ciego: {
    id: 'ciego',
    label: 'Ciego / Malas',
    shortCard: 'Ciego',
    gesture: 'Cerrar los ojos',
    partnerPhrase: 'Cerró los ojos · Ciego',
    icon: SIGNAL_ICON_CLOSED_EYES,
  },
  buen_envido: {
    id: 'buen_envido',
    label: 'Buen Envido',
    shortCard: 'Env.',
    gesture: 'Asentir',
    partnerPhrase: 'Asintió · Buen Envido',
    icon: SIGNAL_ICON_ENVIDO,
  },
};

export function isTeamSignalId(value: string): value is TeamSignalId {
  return Object.prototype.hasOwnProperty.call(TEAM_SIGNAL_SPECS, value);
}

/**
 * Generates 1-2 honest signals strictly from the partner AI's own 3-card hand.
 * Zero-Cheating: receives zero information about rival or human cards.
 */
export function computePartnerInitialSignals(
  hand: readonly Card[],
  config: RulesConfig,
  seed: number,
): readonly TeamSignalId[] {
  if (hand.length !== 3) {
    return ['ciego'];
  }
  const rng = createMulberry32((seed >>> 0) ^ 0x2c1b3c6d);
  const sorted = hand.slice().sort((a, b) => getTrucoStrength(b) - getTrucoStrength(a));
  const best = sorted[0]!;
  const bestStrength = getTrucoStrength(best);

  let cardSignal: TeamSignalId;
  if (bestStrength === 14) {
    cardSignal = 'ancho_espada';
  } else if (bestStrength === 13) {
    cardSignal = 'ancho_basto';
  } else if (bestStrength === 12) {
    cardSignal = 'siete_espada';
  } else if (bestStrength === 11) {
    cardSignal = 'siete_oro';
  } else if (bestStrength === 10) {
    cardSignal = 'tres';
  } else if (bestStrength === 9) {
    cardSignal = 'dos';
  } else {
    cardSignal = 'ciego';
  }

  const out: TeamSignalId[] = [cardSignal];
  const threeCards = [hand[0]!, hand[1]!, hand[2]!] as const;
  const envidoPts = calculateEnvidoPoints(threeCards);
  const hasFlor =
    config.withFlor &&
    threeCards[0].suit === threeCards[1].suit &&
    threeCards[1].suit === threeCards[2].suit;

  if (!hasFlor && envidoPts >= 27 && rng() < 0.92) {
    out.push('buen_envido');
  }

  return out;
}

export const MAX_WORKER_HISTORY_HANDS = 10;

/**
 * Trims public match history events sent to the AI Worker to the most recent `maxHands` hands
 * while preserving the latest team scores (`POINTS_AWARDED`) prior to the cutoff so
 * `buildOpponentModel` maintains accurate trailing/leading context in long matches.
 */
export function trimPublicAiEvents(
  events: readonly PublicAiEvent[],
  maxHands: number = MAX_WORKER_HISTORY_HANDS,
): readonly PublicAiEvent[] {
  if (events.length === 0 || maxHands <= 0) {
    return [];
  }
  const handStartIndices: number[] = [];
  for (let i = 0; i < events.length; i += 1) {
    if (events[i]?.type === 'HAND_STARTED') {
      handStartIndices.push(i);
    }
  }
  if (handStartIndices.length <= maxHands) {
    return events.slice();
  }

  const cutoffIdx = handStartIndices[handStartIndices.length - maxHands]!;
  let lastScoreTeam0: Extract<PublicAiEvent, { type: 'POINTS_AWARDED' }> | null = null;
  let lastScoreTeam1: Extract<PublicAiEvent, { type: 'POINTS_AWARDED' }> | null = null;

  for (let i = 0; i < cutoffIdx; i += 1) {
    const ev = events[i]!;
    if (ev.type === 'POINTS_AWARDED') {
      if (ev.teamId === 0) {
        lastScoreTeam0 = ev;
      } else {
        lastScoreTeam1 = ev;
      }
    }
  }

  const prefix: PublicAiEvent[] = [];
  if (lastScoreTeam0) {
    prefix.push(lastScoreTeam0);
  }
  if (lastScoreTeam1) {
    prefix.push(lastScoreTeam1);
  }
  return [...prefix, ...events.slice(cutoffIdx)];
}
