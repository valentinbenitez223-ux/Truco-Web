import { dealHands } from './deck.js';
import {
  getAllowedEnvidoRaises,
  getEnvidoChainSpec,
  resolveEnvidoShowdown,
} from './envido.js';
import {
  getFlorAcceptPoints,
  getFlorAchicoPoints,
  getUnopposedFlorPoints,
  hasFlor,
  hasUndeclaredFlor,
  resolveFlorShowdown,
} from './flor.js';
import {
  awardPoints,
  calculateFaltaEnvidoPoints,
  getFirstActiveSeatFrom,
  getNextActiveSeat,
  getNextSeat,
  getOpposingTeam,
  getOpposingTeamPieSeat,
  getSeatById,
  getTrucoResponderSeat,
  hasActiveSeatOnTeam,
  isTeamPie,
} from './scoring.js';
import {
  applyPicaPicaAction,
  createPicaPicaHandState,
  getPicaPicaLegalActions,
  projectPicaPicaObservation,
  shouldUsePicaPica,
} from './pica-pica.js';
import {
  calculateMazoPoints,
  canRaiseTrucoWhileResponding,
  determineHandWinnerFromTricks,
  getAvailableTrucoCallInPlaying,
  getDeclinedTrucoPoints,
  getHandStake,
  resolveTrickWinner,
} from './truco.js';
import {
  Action,
  Card,
  DEFAULT_RULES_CONFIG,
  DomainEvent,
  EnvidoCall,
  EnvidoState,
  FlorState,
  IllegalActionError,
  MatchState,
  PlayerObservation,
  PublicSeatView,
  RulesConfig,
  SeatId,
  SeatState,
  TeamId,
  TransitionResult,
  TrickOutcome,
  TrickPlay,
  TrickState,
  TrucoState,
} from './types.js';

const DEFAULT_SEED = 0x1a2b3c4d;

function createEmptyEnvidoState(): EnvidoState {
  return {
    status: 'OPEN',
    chain: [],
    pendingCallerSeatId: null,
    pendingResponderSeatId: null,
    winnerTeam: null,
    pointsAwarded: 0,
  };
}

function createEmptyFlorState(): FlorState {
  return {
    status: 'OPEN',
    level: 'NONE',
    cameFromContraflor: false,
    declaredSeatIds: [],
    pendingCallerSeatId: null,
    pendingResponderSeatId: null,
    winnerTeam: null,
    pointsAwarded: 0,
  };
}

function createEmptyTrucoState(): TrucoState {
  return {
    level: 0,
    pendingLevel: null,
    quieroOwner: null,
    pendingCallerSeatId: null,
    pendingResponderSeatId: null,
    suspendedByEnvidoOrFlor: false,
  };
}

function createEmptyTrick(): TrickState {
  return {
    plays: [],
    winnerTeam: null,
    winnerSeatId: null,
  };
}

function buildHandSeats(
  hands: readonly (readonly [SeatState['initialHand'][0], SeatState['initialHand'][1], SeatState['initialHand'][2]])[],
): readonly SeatState[] {
  return hands.map((cards, seatId) => ({
    seatId,
    teamId: (seatId % 2) as TeamId,
    initialHand: cards,
    hand: cards.slice(),
    cardsPlayed: [],
    hasDeclaredFlor: false,
    declaredEnvido: null,
    declaredFlor: null,
    saidSonBuenas: false,
    hasFolded: false,
  }));
}

/**
 * Creates a deterministic new match from a RulesConfig and numeric seed.
 */
export function createMatch(
  configOverrides: Partial<RulesConfig> = {},
  seed: number = DEFAULT_SEED,
): TransitionResult {
  const config: RulesConfig = { ...DEFAULT_RULES_CONFIG, ...configOverrides };
  const initialRng = seed >>> 0;
  const { hands, nextRngState } = dealHands(config.playerCount, initialRng);
  const seats = buildHandSeats(hands);
  const manoSeatId = 0;

  const state: MatchState = {
    config,
    rngState: nextRngState,
    phase: 'PLAYING',
    matchWinner: null,
    handWinner: null,
    handNumber: 1,
    handMode: 'REDONDO',
    picaPica: null,
    teams: [
      { id: 0, score: 0 },
      { id: 1, score: 0 },
    ],
    seats,
    manoSeatId,
    playTurnSeatId: manoSeatId,
    activeSeatId: manoSeatId,
    trickIndex: 0,
    tricks: [createEmptyTrick()],
    envido: createEmptyEnvidoState(),
    flor: createEmptyFlorState(),
    truco: createEmptyTrucoState(),
  };

  const events: DomainEvent[] = [
    { type: 'MATCH_STARTED', config, manoSeatId },
    { type: 'HAND_STARTED', handNumber: 1, manoSeatId },
  ];

  return { state, events };
}

function validateScriptedHands(
  hands: readonly (readonly [Card, Card, Card])[],
  playerCount: 2 | 4 | 6,
): void {
  if (hands.length !== playerCount) {
    throw new IllegalActionError(
      'INVALID_SCRIPTED_HANDS',
      `Expected ${playerCount} hands, received ${hands.length}`,
    );
  }
  const seen = new Set<string>();
  for (const hand of hands) {
    if (hand.length !== 3) {
      throw new IllegalActionError('INVALID_SCRIPTED_HANDS', 'Each scripted hand must have 3 cards');
    }
    for (const card of hand) {
      if (seen.has(card.id)) {
        throw new IllegalActionError('INVALID_SCRIPTED_HANDS', `Duplicate scripted card: ${card.id}`);
      }
      seen.add(card.id);
    }
  }
}

/**
 * Pure helper to create a deterministic match with exact predefined hands (e.g. guided tutorial).
 */
export function createScriptedMatch(
  hands: readonly (readonly [Card, Card, Card])[],
  configOverrides: Partial<RulesConfig> = {},
  manoSeatId: SeatId = 0,
): TransitionResult {
  const config: RulesConfig = { ...DEFAULT_RULES_CONFIG, ...configOverrides };
  validateScriptedHands(hands, config.playerCount);
  if (manoSeatId < 0 || manoSeatId >= config.playerCount) {
    throw new IllegalActionError('INVALID_SEAT', `Invalid manoSeatId: ${manoSeatId}`);
  }
  const seats = buildHandSeats(hands);
  const state: MatchState = {
    config,
    rngState: DEFAULT_SEED,
    phase: 'PLAYING',
    matchWinner: null,
    handWinner: null,
    handNumber: 1,
    handMode: 'REDONDO',
    picaPica: null,
    teams: [
      { id: 0, score: 0 },
      { id: 1, score: 0 },
    ],
    seats,
    manoSeatId,
    playTurnSeatId: manoSeatId,
    activeSeatId: manoSeatId,
    trickIndex: 0,
    tricks: [createEmptyTrick()],
    envido: createEmptyEnvidoState(),
    flor: createEmptyFlorState(),
    truco: createEmptyTrucoState(),
  };
  return {
    state,
    events: [
      { type: 'MATCH_STARTED', config, manoSeatId },
      { type: 'HAND_STARTED', handNumber: 1, manoSeatId },
    ],
  };
}

/**
 * Pure helper to deal exact predefined hands for the next hand from HAND_OVER.
 */
export function dealScriptedNextHand(
  state: MatchState,
  hands: readonly (readonly [Card, Card, Card])[],
  nextManoSeatId?: SeatId,
): TransitionResult {
  if (state.phase !== 'HAND_OVER') {
    throw new IllegalActionError('INVALID_PHASE', `Cannot deal next scripted hand in phase ${state.phase}`);
  }
  validateScriptedHands(hands, state.config.playerCount);
  const mano = nextManoSeatId ?? getNextSeat(state.manoSeatId, state.seats.length);
  if (mano < 0 || mano >= state.seats.length) {
    throw new IllegalActionError('INVALID_SEAT', `Invalid nextManoSeatId: ${mano}`);
  }
  const nextHandNumber = state.handNumber + 1;
  const seats = buildHandSeats(hands);

  const nextState: MatchState = {
    ...state,
    phase: 'PLAYING',
    handWinner: null,
    handNumber: nextHandNumber,
    handMode: 'REDONDO',
    picaPica: null,
    seats,
    manoSeatId: mano,
    playTurnSeatId: mano,
    activeSeatId: mano,
    trickIndex: 0,
    tricks: [createEmptyTrick()],
    envido: createEmptyEnvidoState(),
    flor: createEmptyFlorState(),
    truco: createEmptyTrucoState(),
  };

  return {
    state: nextState,
    events: [{ type: 'HAND_STARTED', handNumber: nextHandNumber, manoSeatId: mano }],
  };
}

function canOpenEnvidoInPlaying(state: MatchState, seat: SeatState): boolean {
  return (
    state.trickIndex === 0 &&
    !seat.hasFolded &&
    seat.cardsPlayed.length === 0 &&
    state.envido.status === 'OPEN' &&
    state.flor.status === 'OPEN' &&
    state.truco.level === 0 &&
    isTeamPie(seat.seatId, state.manoSeatId, state.seats.length) &&
    !hasUndeclaredFlor(seat, state.config)
  );
}

/**
 * Adjustment 1: During AWAITING_TRUCO_RESPONSE, allow Envido interruption if
 * pendingLevel === 1 && trickIndex === 0 && envido.status === 'OPEN' && flor.status === 'OPEN'
 * (and responder is team Pie with no undeclared Flor), WITHOUT requiring responder.cardsPlayed.length === 0.
 */
function canInterruptTrucoWithEnvido(state: MatchState, responder: SeatState): boolean {
  return (
    state.truco.pendingLevel === 1 &&
    state.trickIndex === 0 &&
    !responder.hasFolded &&
    state.envido.status === 'OPEN' &&
    state.flor.status === 'OPEN' &&
    isTeamPie(responder.seatId, state.manoSeatId, state.seats.length) &&
    !hasUndeclaredFlor(responder, state.config)
  );
}

function mustDeclareFlorInTrick0(state: MatchState, seat: SeatState): boolean {
  if (state.trickIndex !== 0 || !hasUndeclaredFlor(seat, state.config)) {
    return false;
  }
  if (state.flor.status !== 'RESOLVED') {
    return true;
  }
  return state.flor.declaredSeatIds.every(
    (id) => getSeatById(state.seats, id).teamId === seat.teamId,
  );
}

function envidoCallToAction(call: EnvidoCall, seatId: SeatId): Action {
  switch (call) {
    case 'ENVIDO':
      return { type: 'CALL_ENVIDO', seatId };
    case 'REAL_ENVIDO':
      return { type: 'CALL_REAL_ENVIDO', seatId };
    case 'FALTA_ENVIDO':
      return { type: 'CALL_FALTA_ENVIDO', seatId };
  }
}

function actionToEnvidoCall(
  type: 'CALL_ENVIDO' | 'CALL_REAL_ENVIDO' | 'CALL_FALTA_ENVIDO',
): EnvidoCall {
  switch (type) {
    case 'CALL_ENVIDO':
      return 'ENVIDO';
    case 'CALL_REAL_ENVIDO':
      return 'REAL_ENVIDO';
    case 'CALL_FALTA_ENVIDO':
      return 'FALTA_ENVIDO';
  }
}

function trucoActionToLevel(
  type: 'CALL_TRUCO' | 'CALL_RETRUCO' | 'CALL_VALE_CUATRO',
): 1 | 2 | 3 {
  switch (type) {
    case 'CALL_TRUCO':
      return 1;
    case 'CALL_RETRUCO':
      return 2;
    case 'CALL_VALE_CUATRO':
      return 3;
  }
}

/**
 * Computes the exact list of legal actions in the current state.
 */
export function getLegalActions(state: MatchState): readonly Action[] {
  if (state.phase === 'MATCH_OVER') {
    return [];
  }
  if (state.phase === 'HAND_OVER') {
    return [{ type: 'START_NEXT_HAND' }];
  }
  if (state.handMode === 'PICA_PICA' && state.picaPica) {
    return getPicaPicaLegalActions(state, getLegalActions);
  }
  if (state.activeSeatId === null) {
    return [];
  }

  const seatId = state.activeSeatId;
  const seat = getSeatById(state.seats, seatId);
  const actions: Action[] = [];

  switch (state.phase) {
    case 'PLAYING': {
      // Adjustment 2: Undeclared Flor in trick 0 locks PLAY_CARD, Envido, AND CALL_TRUCO while Flor is not yet resolved.
      if (mustDeclareFlorInTrick0(state, seat)) {
        actions.push({ type: 'DECLARE_FLOR', seatId });
        actions.push({ type: 'GO_TO_MAZO', seatId });
        return actions;
      }

      if (canOpenEnvidoInPlaying(state, seat)) {
        actions.push({ type: 'CALL_ENVIDO', seatId });
        actions.push({ type: 'CALL_REAL_ENVIDO', seatId });
        actions.push({ type: 'CALL_FALTA_ENVIDO', seatId });
      }

      const trucoCall = getAvailableTrucoCallInPlaying(state, seat);
      if (trucoCall !== null) {
        actions.push({ type: trucoCall, seatId });
      }

      for (const card of seat.hand) {
        actions.push({ type: 'PLAY_CARD', seatId, cardId: card.id });
      }
      actions.push({ type: 'GO_TO_MAZO', seatId });
      return actions;
    }

    case 'AWAITING_ENVIDO_RESPONSE': {
      if (hasUndeclaredFlor(seat, state.config)) {
        actions.push({ type: 'DECLARE_FLOR', seatId });
        return actions;
      }
      actions.push({ type: 'ACCEPT_ENVIDO', seatId });
      actions.push({ type: 'REJECT_ENVIDO', seatId });
      for (const raise of getAllowedEnvidoRaises(state.envido.chain)) {
        actions.push(envidoCallToAction(raise, seatId));
      }
      return actions;
    }

    case 'AWAITING_FLOR_RESPONSE': {
      actions.push({ type: 'CON_FLOR_QUIERO', seatId });
      actions.push({ type: 'CON_FLOR_ME_ACHICO', seatId });
      if (state.flor.level === 'FLOR') {
        actions.push({ type: 'CONTRAFLOR', seatId });
        actions.push({ type: 'CONTRAFLOR_RESTO', seatId });
      } else if (state.flor.level === 'CONTRAFLOR') {
        actions.push({ type: 'CONTRAFLOR_RESTO', seatId });
      }
      return actions;
    }

    case 'AWAITING_TRUCO_RESPONSE': {
      // Adjustment 2: If responder has undeclared Flor in trick 0 while Flor is not yet resolved, must declare Flor (or fold).
      if (mustDeclareFlorInTrick0(state, seat)) {
        actions.push({ type: 'DECLARE_FLOR', seatId });
        actions.push({ type: 'REJECT_TRUCO', seatId });
        actions.push({ type: 'GO_TO_MAZO', seatId });
        return actions;
      }

      actions.push({ type: 'ACCEPT_TRUCO', seatId });
      actions.push({ type: 'REJECT_TRUCO', seatId });

      const raiseAction = canRaiseTrucoWhileResponding(state, seat);
      if (raiseAction !== null) {
        actions.push({ type: raiseAction, seatId });
      }

      // Adjustment 1: Envido interruption allowed even if Mano already played 1st card.
      if (canInterruptTrucoWithEnvido(state, seat)) {
        actions.push({ type: 'CALL_ENVIDO', seatId });
        actions.push({ type: 'CALL_REAL_ENVIDO', seatId });
        actions.push({ type: 'CALL_FALTA_ENVIDO', seatId });
      }

      actions.push({ type: 'GO_TO_MAZO', seatId });
      return actions;
    }
  }
}

function actionsEqual(a: Action, b: Action): boolean {
  if (a.type !== b.type) return false;
  if (a.type === 'START_NEXT_HAND' && b.type === 'START_NEXT_HAND') return true;
  if (a.type === 'PLAY_CARD' && b.type === 'PLAY_CARD') {
    return a.seatId === b.seatId && a.cardId === b.cardId;
  }
  if ('seatId' in a && 'seatId' in b) {
    return a.seatId === b.seatId;
  }
  return false;
}

function finalizePointsAward(
  state: MatchState,
  teamId: TeamId,
  points: number,
  reason: 'FLOR' | 'ENVIDO' | 'TRUCO' | 'MAZO' | 'HAND',
  events: DomainEvent[],
): { readonly state: MatchState; readonly matchEnded: boolean } {
  const awarded = awardPoints(state.teams, teamId, points, state.config.targetScore);
  events.push({
    type: 'POINTS_AWARDED',
    teamId,
    points,
    reason,
    newScore: awarded.newScore,
  });

  if (awarded.reachedTarget) {
    const scores: readonly [number, number] = [awarded.teams[0].score, awarded.teams[1].score];
    events.push({ type: 'MATCH_ENDED', winnerTeam: teamId, scores });
    return {
      matchEnded: true,
      state: {
        ...state,
        teams: awarded.teams,
        phase: 'MATCH_OVER',
        matchWinner: teamId,
        activeSeatId: null,
      },
    };
  }

  return {
    matchEnded: false,
    state: {
      ...state,
      teams: awarded.teams,
    },
  };
}

function resumeAfterSubgame(state: MatchState, events: DomainEvent[]): MatchState {
  if (state.truco.suspendedByEnvidoOrFlor && state.truco.pendingLevel !== null && state.truco.pendingResponderSeatId !== null) {
    events.push({
      type: 'TRUCO_RESUMED',
      pendingLevel: state.truco.pendingLevel,
      responderSeatId: state.truco.pendingResponderSeatId,
    });
    return {
      ...state,
      phase: 'AWAITING_TRUCO_RESPONSE',
      activeSeatId: state.truco.pendingResponderSeatId,
      truco: {
        ...state.truco,
        suspendedByEnvidoOrFlor: false,
      },
    };
  }

  return {
    ...state,
    phase: 'PLAYING',
    activeSeatId: state.playTurnSeatId,
  };
}

function isTrickComplete(plays: readonly TrickPlay[], seats: readonly SeatState[]): boolean {
  if (plays.length === 0) {
    return false;
  }
  const played = new Set(plays.map((p) => p.seatId));
  return seats.every((s) => s.hasFolded || played.has(s.seatId));
}

function completeCurrentTrick(
  state: MatchState,
  updatedSeats: readonly SeatState[],
  trickPlays: readonly TrickPlay[],
  events: DomainEvent[],
): TransitionResult {
  const trickResult = resolveTrickWinner(trickPlays, updatedSeats);
  const resolvedTricks = state.tricks.map((t, idx) =>
    idx === state.trickIndex
      ? {
          plays: trickPlays,
          winnerTeam: trickResult.winnerTeam,
          winnerSeatId: trickResult.winnerSeatId,
        }
      : t,
  );
  events.push({
    type: 'TRICK_RESOLVED',
    trickIndex: state.trickIndex,
    winnerTeam: trickResult.winnerTeam,
    winnerSeatId: trickResult.winnerSeatId,
  });

  const outcomes: TrickOutcome[] = resolvedTricks.map((t) => t.winnerTeam!);
  const manoTeamId = getSeatById(updatedSeats, state.manoSeatId).teamId;
  const handWinner = determineHandWinnerFromTricks(outcomes, manoTeamId);

  if (handWinner !== null) {
    const stake = getHandStake(state.truco.level);
    events.push({
      type: 'HAND_ENDED',
      handNumber: state.handNumber,
      winnerTeam: handWinner,
      points: stake,
    });
    const baseAfterTrick: MatchState = {
      ...state,
      seats: updatedSeats,
      tricks: resolvedTricks,
      handWinner,
    };
    const awarded = finalizePointsAward(baseAfterTrick, handWinner, stake, 'HAND', events);
    if (awarded.matchEnded) {
      return { state: awarded.state, events };
    }
    return {
      state: {
        ...awarded.state,
        phase: 'HAND_OVER',
        activeSeatId: null,
      },
      events,
    };
  }

  // Advance to next trick
  const nextTrickIndex = (state.trickIndex + 1) as 0 | 1 | 2;
  const nextLeadSeatId =
    trickResult.winnerSeatId ?? getFirstActiveSeatFrom(state.manoSeatId, updatedSeats);
  const nextEnvido: EnvidoState =
    state.envido.status === 'OPEN' ? { ...state.envido, status: 'CLOSED' } : state.envido;
  const nextFlor: FlorState =
    state.flor.status === 'OPEN' ? { ...state.flor, status: 'CLOSED' } : state.flor;

  return {
    state: {
      ...state,
      seats: updatedSeats,
      trickIndex: nextTrickIndex,
      tricks: [...resolvedTricks, createEmptyTrick()],
      playTurnSeatId: nextLeadSeatId,
      activeSeatId: nextLeadSeatId,
      envido: nextEnvido,
      flor: nextFlor,
    },
    events,
  };
}

function handlePlayCard(
  state: MatchState,
  seatId: SeatId,
  cardId: Action & { type: 'PLAY_CARD' } extends { cardId: infer C } ? C : never,
): TransitionResult {
  const events: DomainEvent[] = [];
  const seat = getSeatById(state.seats, seatId);
  const cardIndex = seat.hand.findIndex((c) => c.id === cardId);
  const card = seat.hand[cardIndex]!;

  const newHand = seat.hand.filter((_, idx) => idx !== cardIndex);
  const updatedSeats = state.seats.map((s) =>
    s.seatId === seatId
      ? { ...s, hand: newHand, cardsPlayed: [...s.cardsPlayed, card] }
      : s,
  );

  events.push({ type: 'CARD_PLAYED', seatId, card, trickIndex: state.trickIndex });

  const currentTrick = state.tricks[state.trickIndex]!;
  const updatedPlays = [...currentTrick.plays, { seatId, card }];

  if (!isTrickComplete(updatedPlays, updatedSeats)) {
    const updatedTricks = state.tricks.map((t, idx) =>
      idx === state.trickIndex ? { ...t, plays: updatedPlays } : t,
    );
    const nextSeatId = getNextActiveSeat(seatId, updatedSeats);
    return {
      state: {
        ...state,
        seats: updatedSeats,
        tricks: updatedTricks,
        playTurnSeatId: nextSeatId,
        activeSeatId: nextSeatId,
      },
      events,
    };
  }

  return completeCurrentTrick(state, updatedSeats, updatedPlays, events);
}

function handleCallEnvido(state: MatchState, seatId: SeatId, call: EnvidoCall): TransitionResult {
  const events: DomainEvent[] = [];
  let nextTruco = state.truco;

  if (state.phase === 'AWAITING_TRUCO_RESPONSE') {
    nextTruco = { ...state.truco, suspendedByEnvidoOrFlor: true };
    events.push({ type: 'TRUCO_SUSPENDED', by: 'ENVIDO' });
  }

  const nextChain = [...state.envido.chain, call];
  if (!getEnvidoChainSpec(nextChain)) {
    throw new IllegalActionError('INVALID_ENVIDO_CHAIN', `Invalid Envido chain: ${nextChain.join('-')}`);
  }

  const responderSeatId = getOpposingTeamPieSeat(seatId, state.manoSeatId, state.seats);
  events.push({ type: 'ENVIDO_CALLED', seatId, call, chain: nextChain });

  return {
    state: {
      ...state,
      phase: 'AWAITING_ENVIDO_RESPONSE',
      activeSeatId: responderSeatId,
      truco: nextTruco,
      envido: {
        ...state.envido,
        status: 'PENDING',
        chain: nextChain,
        pendingCallerSeatId: seatId,
        pendingResponderSeatId: responderSeatId,
      },
    },
    events,
  };
}

function handleResolveEnvido(
  state: MatchState,
  seatId: SeatId,
  accepted: boolean,
): TransitionResult {
  const events: DomainEvent[] = [];
  const spec = getEnvidoChainSpec(state.envido.chain)!;

  let winnerTeam: TeamId;
  let points: number;
  let updatedSeats = state.seats;

  if (accepted) {
    const showdown = resolveEnvidoShowdown(state.seats, state.manoSeatId);
    updatedSeats = showdown.updatedSeats;
    events.push(...showdown.events);
    winnerTeam = showdown.winnerTeam;
    const scores: readonly [number, number] = [state.teams[0].score, state.teams[1].score];
    points =
      spec.wantPoints === 'FALTA'
        ? calculateFaltaEnvidoPoints(scores, state.config)
        : spec.wantPoints;
    events.push({ type: 'ENVIDO_ACCEPTED', seatId, points, winnerTeam });
  } else {
    const callerSeat = getSeatById(state.seats, state.envido.pendingCallerSeatId!);
    winnerTeam = callerSeat.teamId;
    points = spec.declinePoints;
    events.push({ type: 'ENVIDO_REJECTED', seatId, points, winnerTeam });
  }

  const nextState: MatchState = {
    ...state,
    seats: updatedSeats,
    envido: {
      ...state.envido,
      status: 'RESOLVED',
      pendingCallerSeatId: null,
      pendingResponderSeatId: null,
      winnerTeam,
      pointsAwarded: points,
    },
  };

  const awarded = finalizePointsAward(nextState, winnerTeam, points, 'ENVIDO', events);
  if (awarded.matchEnded) {
    return { state: awarded.state, events };
  }

  return { state: resumeAfterSubgame(awarded.state, events), events };
}

function findOpposingSeatWithUndeclaredFlor(
  state: MatchState,
  callerSeatId: SeatId,
): SeatId | null {
  const caller = getSeatById(state.seats, callerSeatId);
  for (let offset = 1; offset < state.seats.length; offset += 1) {
    const candidateId = (callerSeatId + offset) % state.seats.length;
    const candidate = getSeatById(state.seats, candidateId);
    if (
      candidate.teamId !== caller.teamId &&
      !candidate.hasFolded &&
      !candidate.hasDeclaredFlor &&
      hasFlor(candidate.initialHand)
    ) {
      return candidateId;
    }
  }
  return null;
}

function handleDeclareFlor(state: MatchState, seatId: SeatId): TransitionResult {
  const events: DomainEvent[] = [];
  let nextTruco = state.truco;
  let nextEnvido = state.envido;

  if (state.phase === 'AWAITING_TRUCO_RESPONSE') {
    nextTruco = { ...state.truco, suspendedByEnvidoOrFlor: true };
    events.push({ type: 'TRUCO_SUSPENDED', by: 'FLOR' });
  }

  if (nextEnvido.status === 'PENDING') {
    nextEnvido = {
      ...nextEnvido,
      status: 'CANCELLED_BY_FLOR',
      pendingCallerSeatId: null,
      pendingResponderSeatId: null,
    };
    events.push({ type: 'ENVIDO_CANCELLED_BY_FLOR', bySeatId: seatId });
  } else if (nextEnvido.status === 'OPEN') {
    nextEnvido = { ...nextEnvido, status: 'CLOSED' };
  }

  const declarerTeam = getSeatById(state.seats, seatId).teamId;
  const updatedSeats = state.seats.map((s) =>
    s.seatId === seatId ? { ...s, hasDeclaredFlor: true } : s,
  );
  const declaredSeatIds = state.flor.declaredSeatIds.includes(seatId)
    ? state.flor.declaredSeatIds.slice()
    : [...state.flor.declaredSeatIds, seatId];
  events.push({ type: 'FLOR_DECLARED', seatId });

  const opposingFlorSeatId = findOpposingSeatWithUndeclaredFlor(
    { ...state, seats: updatedSeats },
    seatId,
  );

  if (opposingFlorSeatId !== null) {
    return {
      state: {
        ...state,
        seats: updatedSeats,
        phase: 'AWAITING_FLOR_RESPONSE',
        activeSeatId: opposingFlorSeatId,
        truco: nextTruco,
        envido: nextEnvido,
        flor: {
          ...state.flor,
          status: 'PENDING',
          level: 'FLOR',
          cameFromContraflor: false,
          declaredSeatIds,
          pendingCallerSeatId: seatId,
          pendingResponderSeatId: opposingFlorSeatId,
        },
      },
      events,
    };
  }

  // Flor sin oposición rival: cada asiento acredita sus 3 puntos al declarar en su turno real (1->3, 2->6, 3->9)
  const points = getUnopposedFlorPoints(1);
  const nextState: MatchState = {
    ...state,
    seats: updatedSeats,
    truco: nextTruco,
    envido: nextEnvido,
    flor: {
      ...state.flor,
      status: 'RESOLVED',
      level: 'FLOR',
      declaredSeatIds,
      pendingCallerSeatId: null,
      pendingResponderSeatId: null,
      winnerTeam: declarerTeam,
      pointsAwarded: state.flor.pointsAwarded + points,
    },
  };

  const awarded = finalizePointsAward(nextState, declarerTeam, points, 'FLOR', events);
  if (awarded.matchEnded) {
    return { state: awarded.state, events };
  }
  return { state: resumeAfterSubgame(awarded.state, events), events };
}

function handleFlorEscalation(
  state: MatchState,
  seatId: SeatId,
  newLevel: 'CONTRAFLOR' | 'CONTRAFLOR_RESTO',
): TransitionResult {
  const events: DomainEvent[] = [];
  const updatedSeats = state.seats.map((s) =>
    s.seatId === seatId ? { ...s, hasDeclaredFlor: true } : s,
  );
  const declaredSeatIds = state.flor.declaredSeatIds.includes(seatId)
    ? state.flor.declaredSeatIds
    : [...state.flor.declaredSeatIds, seatId];

  if (!state.seats[seatId]?.hasDeclaredFlor) {
    events.push({ type: 'FLOR_DECLARED', seatId });
  }
  events.push({ type: 'FLOR_ESCALATED', seatId, level: newLevel });

  const responderSeatId = state.flor.pendingCallerSeatId!;
  const cameFromContraflor = state.flor.level === 'CONTRAFLOR';

  return {
    state: {
      ...state,
      seats: updatedSeats,
      activeSeatId: responderSeatId,
      flor: {
        ...state.flor,
        level: newLevel,
        cameFromContraflor,
        declaredSeatIds,
        pendingCallerSeatId: seatId,
        pendingResponderSeatId: responderSeatId,
      },
    },
    events,
  };
}

function handleResolveFlor(
  state: MatchState,
  seatId: SeatId,
  accepted: boolean,
): TransitionResult {
  const events: DomainEvent[] = [];
  const baseDeclared = state.flor.declaredSeatIds.includes(seatId)
    ? state.flor.declaredSeatIds.slice()
    : [...state.flor.declaredSeatIds, seatId];

  if (!state.seats[seatId]?.hasDeclaredFlor) {
    events.push({ type: 'FLOR_DECLARED', seatId });
  }

  if (state.config.withFlor) {
    for (const s of state.seats) {
      if (!s.hasFolded && !baseDeclared.includes(s.seatId) && hasFlor(s.initialHand)) {
        baseDeclared.push(s.seatId);
        if (!s.hasDeclaredFlor) {
          events.push({ type: 'FLOR_DECLARED', seatId: s.seatId });
        }
      }
    }
  }

  const allDeclaredSet = new Set(baseDeclared);
  const updatedSeatsBase = state.seats.map((s) =>
    allDeclaredSet.has(s.seatId) ? { ...s, hasDeclaredFlor: true } : s,
  );
  const declaredSeatIds = baseDeclared;

  const level = state.flor.level as Exclude<FlorState['level'], 'NONE'>;
  let winnerTeam: TeamId;
  let points: number;
  let finalSeats: readonly SeatState[] = updatedSeatsBase;

  if (accepted) {
    const showdown = resolveFlorShowdown(updatedSeatsBase, declaredSeatIds, state.manoSeatId);
    finalSeats = showdown.updatedSeats;
    events.push(...showdown.events);
    winnerTeam = showdown.winnerTeam;
    const scores: readonly [number, number] = [state.teams[0].score, state.teams[1].score];
    points = getFlorAcceptPoints(level, declaredSeatIds.length, scores, state.config);
    events.push({ type: 'FLOR_ACCEPTED', seatId, points, winnerTeam });
  } else {
    const callerSeat = getSeatById(updatedSeatsBase, state.flor.pendingCallerSeatId!);
    winnerTeam = callerSeat.teamId;
    points = getFlorAchicoPoints(level, state.flor.cameFromContraflor, declaredSeatIds.length);
    events.push({ type: 'FLOR_ACHICO', seatId, points, winnerTeam });
  }

  const nextState: MatchState = {
    ...state,
    seats: finalSeats,
    flor: {
      ...state.flor,
      status: 'RESOLVED',
      declaredSeatIds,
      pendingCallerSeatId: null,
      pendingResponderSeatId: null,
      winnerTeam,
      pointsAwarded: points,
    },
  };

  const awarded = finalizePointsAward(nextState, winnerTeam, points, 'FLOR', events);
  if (awarded.matchEnded) {
    return { state: awarded.state, events };
  }
  return { state: resumeAfterSubgame(awarded.state, events), events };
}

function handleCallTruco(
  state: MatchState,
  seatId: SeatId,
  level: 1 | 2 | 3,
): TransitionResult {
  const events: DomainEvent[] = [];
  const caller = getSeatById(state.seats, seatId);
  const responderSeatId = getTrucoResponderSeat(
    seatId,
    state.seats,
    state.manoSeatId,
    state.config.trucoResponderMode ?? 'captain_seat_0',
  );

  // If escalating while responding to an existing pending Truco, the previous level is implicitly accepted.
  const acceptedLevel =
    state.phase === 'AWAITING_TRUCO_RESPONSE' && state.truco.pendingLevel !== null
      ? state.truco.pendingLevel
      : state.truco.level;
  const nextQuieroOwner =
    state.phase === 'AWAITING_TRUCO_RESPONSE' ? caller.teamId : state.truco.quieroOwner;

  events.push({ type: 'TRUCO_CALLED', seatId, level });

  return {
    state: {
      ...state,
      phase: 'AWAITING_TRUCO_RESPONSE',
      activeSeatId: responderSeatId,
      truco: {
        level: acceptedLevel,
        pendingLevel: level,
        quieroOwner: nextQuieroOwner,
        pendingCallerSeatId: seatId,
        pendingResponderSeatId: responderSeatId,
        suspendedByEnvidoOrFlor: false,
      },
    },
    events,
  };
}

function handleAcceptTruco(state: MatchState, seatId: SeatId): TransitionResult {
  const events: DomainEvent[] = [];
  const responder = getSeatById(state.seats, seatId);
  const acceptedLevel = state.truco.pendingLevel!;
  const quieroOwner = responder.teamId;

  events.push({ type: 'TRUCO_ACCEPTED', seatId, level: acceptedLevel, quieroOwner });

  const nextEnvido: EnvidoState =
    state.envido.status === 'OPEN' ? { ...state.envido, status: 'CLOSED' } : state.envido;

  return {
    state: {
      ...state,
      phase: 'PLAYING',
      activeSeatId: state.playTurnSeatId,
      envido: nextEnvido,
      truco: {
        level: acceptedLevel,
        pendingLevel: null,
        quieroOwner,
        pendingCallerSeatId: null,
        pendingResponderSeatId: null,
        suspendedByEnvidoOrFlor: false,
      },
    },
    events,
  };
}

function handleRejectTruco(
  state: MatchState,
  seatId: SeatId,
  viaMazo: boolean,
): TransitionResult {
  const events: DomainEvent[] = [];
  const responder = getSeatById(state.seats, seatId);
  const winnerTeam = getOpposingTeam(responder.teamId);
  const points = getDeclinedTrucoPoints(state.truco.pendingLevel!);

  if (viaMazo) {
    events.push({ type: 'WENT_TO_MAZO', seatId, points, winnerTeam });
  } else {
    events.push({ type: 'TRUCO_REJECTED', seatId, points, winnerTeam });
  }
  events.push({
    type: 'HAND_ENDED',
    handNumber: state.handNumber,
    winnerTeam,
    points,
  });

  const nextState: MatchState = {
    ...state,
    handWinner: winnerTeam,
    truco: {
      ...state.truco,
      pendingLevel: null,
      pendingCallerSeatId: null,
      pendingResponderSeatId: null,
      suspendedByEnvidoOrFlor: false,
    },
  };

  const awarded = finalizePointsAward(
    nextState,
    winnerTeam,
    points,
    viaMazo ? 'MAZO' : 'TRUCO',
    events,
  );
  if (awarded.matchEnded) {
    return { state: awarded.state, events };
  }

  return {
    state: {
      ...awarded.state,
      phase: 'HAND_OVER',
      activeSeatId: null,
    },
    events,
  };
}

function handleGoToMazo(state: MatchState, seatId: SeatId): TransitionResult {
  if (state.phase === 'AWAITING_TRUCO_RESPONSE') {
    return handleRejectTruco(state, seatId, true);
  }

  const events: DomainEvent[] = [];
  const seat = getSeatById(state.seats, seatId);
  const winnerTeam = getOpposingTeam(seat.teamId);
  const updatedSeats = state.seats.map((s) =>
    s.seatId === seatId ? { ...s, hasFolded: true, hand: [] } : s,
  );

  if (hasActiveSeatOnTeam(seat.teamId, updatedSeats)) {
    events.push({ type: 'WENT_TO_MAZO', seatId, points: 0, winnerTeam });
    const currentTrick = state.tricks[state.trickIndex]!;
    if (isTrickComplete(currentTrick.plays, updatedSeats)) {
      return completeCurrentTrick(state, updatedSeats, currentTrick.plays, events);
    }
    const nextSeatId = getNextActiveSeat(seatId, updatedSeats);
    return {
      state: {
        ...state,
        seats: updatedSeats,
        playTurnSeatId: nextSeatId,
        activeSeatId: nextSeatId,
      },
      events,
    };
  }

  const points = calculateMazoPoints(state);

  events.push({ type: 'WENT_TO_MAZO', seatId, points, winnerTeam });
  events.push({
    type: 'HAND_ENDED',
    handNumber: state.handNumber,
    winnerTeam,
    points,
  });

  const awarded = finalizePointsAward(
    { ...state, seats: updatedSeats, handWinner: winnerTeam },
    winnerTeam,
    points,
    'MAZO',
    events,
  );
  if (awarded.matchEnded) {
    return { state: awarded.state, events };
  }

  return {
    state: {
      ...awarded.state,
      phase: 'HAND_OVER',
      activeSeatId: null,
    },
    events,
  };
}

function handleStartNextHand(state: MatchState): TransitionResult {
  const nextManoSeatId = getNextSeat(state.manoSeatId, state.seats.length);
  const nextHandNumber = state.handNumber + 1;
  const { hands, nextRngState } = dealHands(state.config.playerCount, state.rngState);

  if (shouldUsePicaPica(state.teams, state.config, state.handMode ?? 'REDONDO')) {
    return createPicaPicaHandState(
      state,
      nextHandNumber,
      nextManoSeatId,
      hands,
      nextRngState,
      buildHandSeats,
      (pairHands, manoLocalSeat) =>
        createScriptedMatch(
          pairHands,
          {
            ...state.config,
            playerCount: 2,
            targetScore: 30,
            isPicaPicaDuel: true,
          },
          manoLocalSeat,
        ).state,
    );
  }

  const seats = buildHandSeats(hands);

  const nextState: MatchState = {
    ...state,
    rngState: nextRngState,
    phase: 'PLAYING',
    handWinner: null,
    handNumber: nextHandNumber,
    handMode: 'REDONDO',
    picaPica: null,
    seats,
    manoSeatId: nextManoSeatId,
    playTurnSeatId: nextManoSeatId,
    activeSeatId: nextManoSeatId,
    trickIndex: 0,
    tricks: [createEmptyTrick()],
    envido: createEmptyEnvidoState(),
    flor: createEmptyFlorState(),
    truco: createEmptyTrucoState(),
  };

  return {
    state: nextState,
    events: [{ type: 'HAND_STARTED', handNumber: nextHandNumber, manoSeatId: nextManoSeatId }],
  };
}

/**
 * Pure state transition function. Throws IllegalActionError if action is invalid.
 */
export function applyAction(state: MatchState, action: Action): TransitionResult {
  if (state.phase === 'MATCH_OVER') {
    throw new IllegalActionError('MATCH_ALREADY_OVER', 'Cannot apply actions after MATCH_OVER');
  }

  const legal = getLegalActions(state);
  const isLegal = legal.some((candidate) => actionsEqual(candidate, action));
  if (!isLegal) {
    throw new IllegalActionError(
      'ILLEGAL_ACTION',
      `Action ${action.type} is not legal in phase ${state.phase}`,
    );
  }

  if (
    state.handMode === 'PICA_PICA' &&
    state.picaPica &&
    state.phase !== 'HAND_OVER' &&
    action.type !== 'START_NEXT_HAND'
  ) {
    return applyPicaPicaAction(state, action, applyAction);
  }

  switch (action.type) {
    case 'PLAY_CARD':
      return handlePlayCard(state, action.seatId, action.cardId);
    case 'CALL_ENVIDO':
    case 'CALL_REAL_ENVIDO':
    case 'CALL_FALTA_ENVIDO':
      return handleCallEnvido(state, action.seatId, actionToEnvidoCall(action.type));
    case 'ACCEPT_ENVIDO':
      return handleResolveEnvido(state, action.seatId, true);
    case 'REJECT_ENVIDO':
      return handleResolveEnvido(state, action.seatId, false);
    case 'DECLARE_FLOR':
      return handleDeclareFlor(state, action.seatId);
    case 'CON_FLOR_QUIERO':
      return handleResolveFlor(state, action.seatId, true);
    case 'CON_FLOR_ME_ACHICO':
      return handleResolveFlor(state, action.seatId, false);
    case 'CONTRAFLOR':
      return handleFlorEscalation(state, action.seatId, 'CONTRAFLOR');
    case 'CONTRAFLOR_RESTO':
      return handleFlorEscalation(state, action.seatId, 'CONTRAFLOR_RESTO');
    case 'CALL_TRUCO':
    case 'CALL_RETRUCO':
    case 'CALL_VALE_CUATRO':
      return handleCallTruco(state, action.seatId, trucoActionToLevel(action.type));
    case 'ACCEPT_TRUCO':
      return handleAcceptTruco(state, action.seatId);
    case 'REJECT_TRUCO':
      return handleRejectTruco(state, action.seatId, false);
    case 'GO_TO_MAZO':
      return handleGoToMazo(state, action.seatId);
    case 'START_NEXT_HAND':
      return handleStartNextHand(state);
  }
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      const prop = (value as Record<string, unknown>)[key];
      deepFreeze(prop);
    }
  }
  return value;
}

/**
 * Zero-cheating projection: returns a deeply frozen, JSON-serializable observation
 * containing only public state and the viewer's own remaining hand.
 */
export function toPlayerObservation(state: MatchState, seatId: SeatId): PlayerObservation {
  const viewer = state.seats[seatId];
  if (!viewer) {
    throw new IllegalActionError('INVALID_SEAT', `Unknown seatId: ${seatId}`);
  }

  if (state.handMode === 'PICA_PICA' && state.picaPica) {
    return projectPicaPicaObservation(state, seatId, getLegalActions, deepFreeze);
  }

  const publicSeats: PublicSeatView[] = state.seats.map((seat) => ({
    seatId: seat.seatId,
    teamId: seat.teamId,
    cardsRemaining: seat.hand.length,
    cardsPlayed: seat.cardsPlayed.map((c) => ({ ...c })),
    hasDeclaredFlor: seat.hasDeclaredFlor,
    declaredEnvido: seat.declaredEnvido,
    declaredFlor: seat.declaredFlor,
    saidSonBuenas: seat.saidSonBuenas,
    hasFolded: Boolean(seat.hasFolded),
  }));

  const viewerLegalActions =
    state.phase === 'HAND_OVER'
      ? getLegalActions(state)
      : state.activeSeatId === seatId
        ? getLegalActions(state)
        : [];

  const observation: PlayerObservation = {
    viewerSeatId: viewer.seatId,
    viewerTeamId: viewer.teamId,
    config: { ...state.config },
    phase: state.phase,
    matchWinner: state.matchWinner,
    handWinner: state.handWinner,
    handNumber: state.handNumber,
    handMode: state.handMode ?? 'REDONDO',
    picaPica: null,
    teams: [{ ...state.teams[0] }, { ...state.teams[1] }],
    manoSeatId: state.manoSeatId,
    activeSeatId: state.activeSeatId,
    trickIndex: state.trickIndex,
    myHand: viewer.hand.map((c) => ({ ...c })),
    seats: publicSeats,
    tricks: state.tricks.map((t) => ({
      plays: t.plays.map((p) => ({ seatId: p.seatId, card: { ...p.card } })),
      winnerTeam: t.winnerTeam,
      winnerSeatId: t.winnerSeatId,
    })),
    envido: {
      ...state.envido,
      chain: state.envido.chain.slice(),
    },
    flor: {
      ...state.flor,
      declaredSeatIds: state.flor.declaredSeatIds.slice(),
    },
    truco: { ...state.truco },
    legalActions: viewerLegalActions.map((a) => ({ ...a })),
  };

  return deepFreeze(observation);
}
