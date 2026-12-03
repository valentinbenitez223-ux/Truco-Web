import {
  Action,
  calculateEnvidoPoints,
  calculateFaltaEnvidoPoints,
  calculateFlorPoints,
  Card,
  createMulberry32,
  getTrucoStrength,
  PlayerObservation,
  RulesConfig,
} from '../engine/index.js';
import {
  AiTurnContext,
  DifficultySpec,
  PersonalityProfile,
  TeamSignalId,
  TeamSignalSpec,
} from './types.js';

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

export function getPartnerSignalBonus(signals: readonly TeamSignalId[]): {
  readonly trucoBonus: number;
  readonly partnerEnvidoEstimate: number;
  readonly partnerHasTopBravo: boolean;
  readonly partnerIsBlind: boolean;
} {
  let trucoBonus = 0;
  let buenEnvidoSignals = 0;
  let partnerHasTopBravo = false;
  let strongCardSignals = 0;
  let ciegoCount = 0;

  for (const sig of signals) {
    switch (sig) {
      case 'ancho_espada':
        trucoBonus = Math.max(trucoBonus, 0.34);
        partnerHasTopBravo = true;
        strongCardSignals += 1;
        break;
      case 'ancho_basto':
        trucoBonus = Math.max(trucoBonus, 0.28);
        partnerHasTopBravo = true;
        strongCardSignals += 1;
        break;
      case 'siete_espada':
        trucoBonus = Math.max(trucoBonus, 0.22);
        partnerHasTopBravo = true;
        strongCardSignals += 1;
        break;
      case 'siete_oro':
        trucoBonus = Math.max(trucoBonus, 0.18);
        strongCardSignals += 1;
        break;
      case 'tres':
        trucoBonus = Math.max(trucoBonus, 0.12);
        strongCardSignals += 1;
        break;
      case 'dos':
        trucoBonus = Math.max(trucoBonus, 0.08);
        strongCardSignals += 1;
        break;
      case 'ciego':
        ciegoCount += 1;
        break;
      case 'buen_envido':
        buenEnvidoSignals += 1;
        break;
    }
  }

  if (strongCardSignals >= 2) {
    trucoBonus = Math.min(0.38, trucoBonus + 0.04);
  }
  const partnerIsBlind = signals.length > 0 && ciegoCount === signals.length;
  if (partnerIsBlind && trucoBonus === 0) {
    trucoBonus = -0.1;
  }

  const partnerEnvidoEstimate =
    buenEnvidoSignals >= 2 ? 29.5 : buenEnvidoSignals === 1 ? 28.5 : 0;

  return { trucoBonus, partnerEnvidoEstimate, partnerHasTopBravo, partnerIsBlind };
}

function getOwnInitialCards(obs: PlayerObservation): readonly Card[] {
  const viewerSeat = obs.seats[obs.viewerSeatId];
  const played = viewerSeat?.cardsPlayed ?? [];
  return [...obs.myHand, ...played];
}

function evaluateTeamHandStrength(obs: PlayerObservation): number {
  const strengths = obs.myHand.map((c) => getTrucoStrength(c)).sort((a, b) => b - a);
  if (strengths.length === 0) {
    return 0.4;
  }
  const s0 = strengths[0] ?? 1;
  const s1 = strengths[1] ?? s0;
  const s2 = strengths[2] ?? s1;
  const norm = (v: number): number => Math.min(1, Math.max(0, (v - 1) / 13));
  return 0.56 * norm(s0) + 0.31 * norm(s1) + 0.13 * norm(s2);
}

function decideTeamFlor(
  obs: PlayerObservation,
  legal: readonly Action[],
  profile: PersonalityProfile,
): Action | null {
  const declare = legal.find((a) => a.type === 'DECLARE_FLOR');
  if (declare) {
    return declare;
  }
  if (obs.phase !== 'AWAITING_FLOR_RESPONSE') {
    return null;
  }
  const cards = getOwnInitialCards(obs);
  const florPts =
    cards.length === 3 && cards[0]!.suit === cards[1]!.suit && cards[1]!.suit === cards[2]!.suit
      ? calculateFlorPoints([cards[0]!, cards[1]!, cards[2]!])
      : 28;
  const contraflorResto = legal.find((a) => a.type === 'CONTRAFLOR_RESTO');
  const contraflor = legal.find((a) => a.type === 'CONTRAFLOR');
  const quiero = legal.find((a) => a.type === 'CON_FLOR_QUIERO');
  const achico = legal.find((a) => a.type === 'CON_FLOR_ME_ACHICO');

  const thresholdShift = profile.callThresholdShift;
  if (contraflorResto && florPts >= 34 - thresholdShift * 0.5) {
    return contraflorResto;
  }
  if (contraflor && florPts >= 31 - thresholdShift * 0.5) {
    return contraflor;
  }
  if (quiero && florPts >= 26 - thresholdShift) {
    return quiero;
  }
  return achico ?? quiero ?? legal[0] ?? null;
}

export function decideTeamEnvido(
  obs: PlayerObservation,
  legal: readonly Action[],
  spec: DifficultySpec,
  profile: PersonalityProfile,
  signalInfo: ReturnType<typeof getPartnerSignalBonus>,
  rng: () => number,
): Action | null {
  const cards = getOwnInitialCards(obs);
  if (cards.length !== 3) {
    return null;
  }
  const myEnvido = calculateEnvidoPoints([cards[0]!, cards[1]!, cards[2]!]);
  const partnerEst =
    spec.level >= 2 && signalInfo.partnerEnvidoEstimate > 0
      ? signalInfo.partnerEnvidoEstimate - (spec.level >= 4 ? 0 : 1)
      : 0;
  const teamBestEnvido = Math.max(myEnvido, partnerEst);
  const blindPenalty =
    spec.level >= 3 && signalInfo.partnerIsBlind && myEnvido < 26 ? 1.0 : 0;
  const noise = (rng() - 0.5) * spec.temperature * 14;
  const effectiveEnvido = teamBestEnvido - blindPenalty + profile.callThresholdShift + noise;

  const scores: readonly [number, number] = [obs.teams[0].score, obs.teams[1].score];
  const myScore = obs.teams[obs.viewerTeamId].score;
  const oppScore = obs.teams[obs.viewerTeamId === 0 ? 1 : 0].score;
  const isPicaPica = obs.handMode === 'PICA_PICA';
  const faltaPts = isPicaPica ? 6 : calculateFaltaEnvidoPoints(scores, obs.config);

  if (obs.phase === 'AWAITING_ENVIDO_RESPONSE') {
    const accept = legal.find((a) => a.type === 'ACCEPT_ENVIDO');
    const reject = legal.find((a) => a.type === 'REJECT_ENVIDO');
    const callFalta = legal.find((a) => a.type === 'CALL_FALTA_ENVIDO');
    const callReal = legal.find((a) => a.type === 'CALL_REAL_ENVIDO');
    const callEnv = legal.find((a) => a.type === 'CALL_ENVIDO');

    if (callFalta && (effectiveEnvido >= 31 || (oppScore >= obs.config.targetScore - 4 && effectiveEnvido >= 27))) {
      return callFalta;
    }
    if (callReal && effectiveEnvido >= 29.5) {
      return callReal;
    }
    if (callEnv && effectiveEnvido >= 28 && obs.envido.chain.length === 1) {
      return callEnv;
    }

    const isFaltaPending = obs.envido.chain[obs.envido.chain.length - 1] === 'FALTA_ENVIDO';
    const acceptThreshold = isFaltaPending
      ? faltaPts <= 3
        ? 24
        : 29
      : 24.5 + Math.min(2.5, obs.envido.chain.length * 1.1);

    if (accept && effectiveEnvido >= acceptThreshold) {
      return accept;
    }
    return reject ?? accept ?? legal[0] ?? null;
  }

  // Opening Envido in PLAYING / AWAITING_TRUCO_RESPONSE (when engine says Pie is legal)
  const callFalta = legal.find((a) => a.type === 'CALL_FALTA_ENVIDO');
  const callReal = legal.find((a) => a.type === 'CALL_REAL_ENVIDO');
  const callEnv = legal.find((a) => a.type === 'CALL_ENVIDO');
  if (!callEnv && !callReal && !callFalta) {
    return null;
  }

  const bluffEnvido =
    rng() < spec.baseBluffRate * profile.bluffRate * 0.6 && myScore <= oppScore;
  if (callFalta && effectiveEnvido >= 31.5 && myScore < obs.config.targetScore - 6) {
    return callFalta;
  }
  if (callReal && effectiveEnvido >= 29.5) {
    return callReal;
  }
  if (callEnv && (effectiveEnvido >= 26.5 || bluffEnvido)) {
    return callEnv;
  }
  return null;
}

function evaluateCooperativeTrucoScore(
  obs: PlayerObservation,
  spec: DifficultySpec,
  profile: PersonalityProfile,
  signalInfo: ReturnType<typeof getPartnerSignalBonus>,
): number {
  const handStrength = evaluateTeamHandStrength(obs);
  const myTeam = obs.viewerTeamId;
  let teamWonTricks = 0;
  let oppWonTricks = 0;
  let tiedTricks = 0;

  for (const t of obs.tricks) {
    if (t.winnerTeam === myTeam) teamWonTricks += 1;
    else if (t.winnerTeam === 'TIE') tiedTricks += 1;
    else if (t.winnerTeam !== null) oppWonTricks += 1;
  }

  const signalWeight = spec.level >= 2 ? 1 : 0.45;
  const trickBalance = (teamWonTricks - oppWonTricks) * 0.16 + tiedTricks * 0.04;
  const curTrick = obs.tricks[obs.trickIndex];
  let currentTrickEdge = 0;
  if (curTrick && curTrick.plays.length > 0) {
    const seats = obs.seats;
    let maxStr = -1;
    let leadTeam: 0 | 1 | 'TIE' = 0;
    for (const p of curTrick.plays) {
      const s = getTrucoStrength(p.card);
      const t = seats[p.seatId]?.teamId ?? 0;
      if (s > maxStr) {
        maxStr = s;
        leadTeam = t;
      } else if (s === maxStr && t !== leadTeam) {
        leadTeam = 'TIE';
      }
    }
    if (leadTeam === myTeam && maxStr >= 9) {
      currentTrickEdge = 0.09;
    } else if (leadTeam !== myTeam && leadTeam !== 'TIE' && maxStr >= 12) {
      currentTrickEdge = -0.08;
    }
  }

  const styleAdj = (profile.aggression - 1) * 0.08 + profile.riskTolerance * 0.04;
  return (
    handStrength +
    signalInfo.trucoBonus * signalWeight +
    trickBalance +
    currentTrickEdge +
    styleAdj
  );
}

function decideTeamCardPlay(
  obs: PlayerObservation,
  legal: readonly Action[],
  spec: DifficultySpec,
  signalInfo: ReturnType<typeof getPartnerSignalBonus>,
  rng: () => number,
): Action {
  const playActions = legal.filter(
    (a): a is Extract<Action, { type: 'PLAY_CARD' }> => a.type === 'PLAY_CARD',
  );
  if (playActions.length <= 1) {
    return playActions[0] ?? legal[0]!;
  }

  const cardById = new Map(obs.myHand.map((c) => [c.id, c]));
  const sortedActions = playActions
    .map((action) => ({
      action,
      card: cardById.get(action.cardId)!,
      strength: getTrucoStrength(cardById.get(action.cardId)!),
    }))
    .sort((a, b) => a.strength - b.strength);

  const lowest = sortedActions[0]!;
  const highest = sortedActions[sortedActions.length - 1]!;

  // Occasional sub-optimal noise on low difficulty (Novato/Aficionado)
  if (spec.temperature > 0.12 && rng() < spec.temperature * 0.65) {
    const idx = Math.floor(rng() * sortedActions.length);
    return sortedActions[idx]!.action;
  }

  const curTrick = obs.tricks[obs.trickIndex];
  const plays = curTrick?.plays ?? [];
  const myTeam = obs.viewerTeamId;

  if (plays.length === 0) {
    // Leading a trick
    if (obs.trickIndex === 0) {
      // Save a top brava if partner already holds one or play a solid medium probe
      if (signalInfo.partnerHasTopBravo && sortedActions.length >= 3 && highest.strength >= 11) {
        return sortedActions[1]!.action;
      }
      if (sortedActions.length >= 2 && highest.strength >= 13 && sortedActions[1]!.strength >= 9) {
        return sortedActions[1]!.action;
      }
    }
    // On trick 1 or 2, lead strongest card when trying to close
    return highest.action;
  }

  let maxStrength = -1;
  let leadTeam: 0 | 1 | 'TIE' = myTeam;
  let oppPlayedCount = 0;

  for (const p of plays) {
    const pTeam = obs.seats[p.seatId]?.teamId ?? 0;
    if (pTeam !== myTeam) {
      oppPlayedCount += 1;
    }
    const str = getTrucoStrength(p.card);
    if (str > maxStrength) {
      maxStrength = str;
      leadTeam = pTeam;
    } else if (str === maxStrength && pTeam !== leadTeam) {
      leadTeam = 'TIE';
    }
  }

  const totalOpponentsInTrick =
    obs.handMode === 'PICA_PICA'
      ? 1
      : Math.max(1, Math.floor(obs.config.playerCount / 2));
  const remainingOpponents = Math.max(0, totalOpponentsInTrick - oppPlayedCount);

  // Cooperative rule #1: Teammate already leads safely -> dump lowest card & preserve bravas
  if (leadTeam === myTeam) {
    const isPartnerLeadSafe =
      remainingOpponents === 0 ||
      maxStrength >= 10 ||
      (obs.trickIndex === 2 && maxStrength >= 8);
    if (isPartnerLeadSafe) {
      return lowest.action;
    }
    // Partner leads with a fragile card while opponent still acts: step up modestly if needed
    const safeUpgrade = sortedActions.find(
      (entry) => entry.strength > maxStrength && entry.strength >= 9 && entry.strength <= 11,
    );
    return safeUpgrade ? safeUpgrade.action : lowest.action;
  }

  // Cooperative rule #2: Opponent leads or trick is tied -> beat with the cheapest winning card
  const beating = sortedActions.filter((entry) => entry.strength > maxStrength);
  if (beating.length > 0) {
    return beating[0]!.action;
  }

  // Tactical tie (parda) on trick 0 or 1 if holding a stronger follow-up card
  if (leadTeam !== 'TIE' && obs.trickIndex < 2) {
    const tying = sortedActions.find((entry) => entry.strength === maxStrength);
    if (tying && highest.strength >= 10) {
      return tying.action;
    }
  }

  return lowest.action;
}

/**
 * Pure, deterministic, Zero-Cheating 2 vs 2 Cooperative Team AI.
 * Strictly inspects only PlayerObservation and teammate signals (`partnerSignals`).
 */
export function decideTeamAction(
  observation: PlayerObservation,
  context: AiTurnContext,
  spec: DifficultySpec,
  profile: PersonalityProfile,
): Action {
  const legal = observation.legalActions;
  if (legal.length <= 1) {
    return legal[0]!;
  }

  const rng = createMulberry32((context.seed >>> 0) ^ (observation.viewerSeatId * 0x9e3779b9));
  const signalInfo =
    observation.handMode === 'PICA_PICA'
      ? getPartnerSignalBonus([])
      : getPartnerSignalBonus(context.partnerSignals ?? []);

  // 1. Flor takes top ASART precedence
  const florChoice = decideTeamFlor(observation, legal, profile);
  if (florChoice) {
    return florChoice;
  }

  // 2. Envido (strictly offered in legalActions only for team Pies)
  if (
    observation.phase === 'AWAITING_ENVIDO_RESPONSE' ||
    (observation.trickIndex === 0 &&
      legal.some(
        (a) =>
          a.type === 'CALL_ENVIDO' ||
          a.type === 'CALL_REAL_ENVIDO' ||
          a.type === 'CALL_FALTA_ENVIDO',
      ))
  ) {
    const envidoChoice = decideTeamEnvido(
      observation,
      legal,
      spec,
      profile,
      signalInfo,
      rng,
    );
    if (envidoChoice) {
      return envidoChoice;
    }
  }

  // 3. Truco / Retruco / Vale Cuatro team evaluation
  const trucoScore = evaluateCooperativeTrucoScore(observation, spec, profile, signalInfo);
  if (observation.phase === 'AWAITING_TRUCO_RESPONSE') {
    const accept = legal.find((a) => a.type === 'ACCEPT_TRUCO');
    const reject = legal.find((a) => a.type === 'REJECT_TRUCO');
    const raise = legal.find(
      (a) => a.type === 'CALL_RETRUCO' || a.type === 'CALL_VALE_CUATRO',
    );
    const pendingLevel = observation.truco.pendingLevel ?? 1;
    const raiseThreshold = pendingLevel === 1 ? 0.72 : 0.84;
    const acceptThreshold = pendingLevel === 1 ? 0.44 : pendingLevel === 2 ? 0.56 : 0.66;

    if (raise && trucoScore >= raiseThreshold) {
      return raise;
    }
    if (accept && (trucoScore >= acceptThreshold || rng() < spec.baseBluffRate * 0.25)) {
      return accept;
    }
    return reject ?? accept ?? legal[0]!;
  }

  const trucoCall = legal.find(
    (a) =>
      a.type === 'CALL_TRUCO' ||
      a.type === 'CALL_RETRUCO' ||
      a.type === 'CALL_VALE_CUATRO',
  );
  if (trucoCall) {
    const level =
      trucoCall.type === 'CALL_TRUCO' ? 1 : trucoCall.type === 'CALL_RETRUCO' ? 2 : 3;
    const callThreshold = level === 1 ? 0.61 : level === 2 ? 0.75 : 0.86;
    const bluffTruco = rng() < spec.baseBluffRate * profile.bluffRate * 0.55;
    if (trucoScore >= callThreshold || (level === 1 && bluffTruco)) {
      return trucoCall;
    }
  }

  // 4. Cooperative card play
  return decideTeamCardPlay(observation, legal, spec, signalInfo, rng);
}
