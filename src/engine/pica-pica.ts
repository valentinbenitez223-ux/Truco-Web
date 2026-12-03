import { awardPoints, getOpposingTeam } from './scoring.js';
import {
  Action,
  Card,
  DomainEvent,
  EnvidoState,
  FlorState,
  IllegalActionError,
  MatchState,
  PicaPicaDuelSummary,
  PicaPicaScoreEntry,
  PicaPicaState,
  PlayerObservation,
  PublicSeatView,
  ScoreReason,
  SeatId,
  SeatState,
  TeamId,
  TeamState,
  TransitionResult,
  TrickState,
  TrucoState,
} from './types.js';

export const PICA_PICA_PAIRS: readonly [
  readonly [SeatId, SeatId],
  readonly [SeatId, SeatId],
  readonly [SeatId, SeatId],
] = [
  [0, 3],
  [2, 5],
  [4, 1],
];

/**
 * ASART Pica-Pica rule:
 * Enabled in 6-player 30-pt matches when at least one team has >= 5 pts and both teams < 25 pts,
 * alternating strictly Redondo -> Pica-Pica -> Redondo.
 */
export function shouldUsePicaPica(
  teams: readonly [TeamState, TeamState],
  config: { readonly playerCount: 2 | 4 | 6; readonly targetScore: 15 | 30; readonly picaPicaEnabled?: boolean },
  prevHandMode: 'REDONDO' | 'PICA_PICA' = 'REDONDO',
): boolean {
  if (config.playerCount !== 6 || config.targetScore !== 30 || config.picaPicaEnabled === false) {
    return false;
  }
  if (prevHandMode === 'PICA_PICA') {
    return false;
  }
  const maxScore = Math.max(teams[0].score, teams[1].score);
  return maxScore >= 5 && teams[0].score < 25 && teams[1].score < 25;
}

export function getPicaPicaDuelMano(
  seatA: SeatId,
  seatB: SeatId,
  globalManoSeatId: SeatId,
): 0 | 1 {
  const offsetA = (seatA - globalManoSeatId + 6) % 6;
  const offsetB = (seatB - globalManoSeatId + 6) % 6;
  return offsetA < offsetB ? 0 : 1;
}

function toLocalSeat(globalSeatId: SeatId, pair: readonly [SeatId, SeatId]): 0 | 1 {
  if (globalSeatId === pair[0]) return 0;
  if (globalSeatId === pair[1]) return 1;
  throw new IllegalActionError(
    'INVALID_SEAT',
    `Seat ${globalSeatId} does not belong to active Pica-Pica pair [${pair[0]}, ${pair[1]}]`,
  );
}

function toGlobalSeat(localSeatId: SeatId, pair: readonly [SeatId, SeatId]): SeatId {
  return localSeatId === 0 ? pair[0] : pair[1];
}

export function mapDuelActionToGlobal(
  action: Action,
  pair: readonly [SeatId, SeatId],
): Action {
  if (!('seatId' in action)) {
    return action;
  }
  return { ...action, seatId: toGlobalSeat(action.seatId, pair) };
}

function mapActionToDuelLocal(action: Action, pair: readonly [SeatId, SeatId]): Action {
  if (!('seatId' in action)) {
    return action;
  }
  return { ...action, seatId: toLocalSeat(action.seatId, pair) };
}

function mapDuelTricksToGlobal(
  tricks: readonly TrickState[],
  pair: readonly [SeatId, SeatId],
): readonly TrickState[] {
  return tricks.map((t) => ({
    plays: t.plays.map((p) => ({
      seatId: toGlobalSeat(p.seatId, pair),
      card: { ...p.card },
    })),
    winnerTeam: t.winnerTeam,
    winnerSeatId: t.winnerSeatId !== null ? toGlobalSeat(t.winnerSeatId, pair) : null,
  }));
}

function mapDuelEnvidoToGlobal(
  envido: EnvidoState,
  pair: readonly [SeatId, SeatId],
): EnvidoState {
  return {
    ...envido,
    chain: envido.chain.slice(),
    pendingCallerSeatId:
      envido.pendingCallerSeatId !== null
        ? toGlobalSeat(envido.pendingCallerSeatId, pair)
        : null,
    pendingResponderSeatId:
      envido.pendingResponderSeatId !== null
        ? toGlobalSeat(envido.pendingResponderSeatId, pair)
        : null,
  };
}

function mapDuelFlorToGlobal(flor: FlorState, pair: readonly [SeatId, SeatId]): FlorState {
  return {
    ...flor,
    declaredSeatIds: flor.declaredSeatIds.map((id) => toGlobalSeat(id, pair)),
    pendingCallerSeatId:
      flor.pendingCallerSeatId !== null ? toGlobalSeat(flor.pendingCallerSeatId, pair) : null,
    pendingResponderSeatId:
      flor.pendingResponderSeatId !== null
        ? toGlobalSeat(flor.pendingResponderSeatId, pair)
        : null,
  };
}

function mapDuelTrucoToGlobal(truco: TrucoState, pair: readonly [SeatId, SeatId]): TrucoState {
  return {
    ...truco,
    pendingCallerSeatId:
      truco.pendingCallerSeatId !== null ? toGlobalSeat(truco.pendingCallerSeatId, pair) : null,
    pendingResponderSeatId:
      truco.pendingResponderSeatId !== null
        ? toGlobalSeat(truco.pendingResponderSeatId, pair)
        : null,
  };
}

function mapDuelEventToGlobal(
  event: DomainEvent,
  pair: readonly [SeatId, SeatId],
): DomainEvent | null {
  switch (event.type) {
    case 'POINTS_AWARDED':
    case 'HAND_ENDED':
    case 'MATCH_ENDED':
    case 'MATCH_STARTED':
    case 'HAND_STARTED':
      return null;
    case 'CARD_PLAYED':
      return { ...event, seatId: toGlobalSeat(event.seatId, pair) };
    case 'TRICK_RESOLVED':
      return {
        ...event,
        winnerSeatId: event.winnerSeatId !== null ? toGlobalSeat(event.winnerSeatId, pair) : null,
      };
    case 'ENVIDO_CALLED':
    case 'ENVIDO_ACCEPTED':
    case 'ENVIDO_REJECTED':
    case 'ENVIDO_SCORE_DECLARED':
    case 'ENVIDO_SON_BUENAS':
    case 'FLOR_DECLARED':
    case 'FLOR_ESCALATED':
    case 'FLOR_ACCEPTED':
    case 'FLOR_ACHICO':
    case 'FLOR_SCORE_DECLARED':
    case 'FLOR_SON_BUENAS':
    case 'TRUCO_CALLED':
    case 'TRUCO_ACCEPTED':
    case 'TRUCO_REJECTED':
    case 'WENT_TO_MAZO':
      return { ...event, seatId: toGlobalSeat(event.seatId, pair) };
    case 'ENVIDO_CANCELLED_BY_FLOR':
      return { ...event, bySeatId: toGlobalSeat(event.bySeatId, pair) };
    case 'TRUCO_RESUMED':
      return { ...event, responderSeatId: toGlobalSeat(event.responderSeatId, pair) };
    case 'TRUCO_SUSPENDED':
      return event;
  }
}

export function createPicaPicaHandState(
  prevState: MatchState,
  nextHandNumber: number,
  nextManoSeatId: SeatId,
  hands: readonly (readonly [Card, Card, Card])[],
  nextRngState: number,
  buildSeats: (h: readonly (readonly [Card, Card, Card])[]) => readonly SeatState[],
  createSubDuel: (
    pairHands: readonly [readonly [Card, Card, Card], readonly [Card, Card, Card]],
    manoLocalSeat: 0 | 1,
    handNumber: number,
  ) => MatchState,
): TransitionResult {
  const globalSeats = buildSeats(hands);
  const duelsList = PICA_PICA_PAIRS.map(([seatA, seatB]) => {
    const pairHands: readonly [readonly [Card, Card, Card], readonly [Card, Card, Card]] = [
      hands[seatA]!,
      hands[seatB]!,
    ];
    const duelMano = getPicaPicaDuelMano(seatA, seatB, nextManoSeatId);
    return createSubDuel(pairHands, duelMano, nextHandNumber);
  });

  const duels: readonly [MatchState, MatchState, MatchState] = [
    duelsList[0]!,
    duelsList[1]!,
    duelsList[2]!,
  ];
  const summaries: readonly [PicaPicaDuelSummary, PicaPicaDuelSummary, PicaPicaDuelSummary] = [
    {
      duelIndex: 0,
      seatA: PICA_PICA_PAIRS[0][0],
      seatB: PICA_PICA_PAIRS[0][1],
      pointsTeam0: 0,
      pointsTeam1: 0,
      completed: false,
      scoreBreakdown: [],
    },
    {
      duelIndex: 1,
      seatA: PICA_PICA_PAIRS[1][0],
      seatB: PICA_PICA_PAIRS[1][1],
      pointsTeam0: 0,
      pointsTeam1: 0,
      completed: false,
      scoreBreakdown: [],
    },
    {
      duelIndex: 2,
      seatA: PICA_PICA_PAIRS[2][0],
      seatB: PICA_PICA_PAIRS[2][1],
      pointsTeam0: 0,
      pointsTeam1: 0,
      completed: false,
      scoreBreakdown: [],
    },
  ];

  const duel0 = duels[0];
  const pair0 = PICA_PICA_PAIRS[0];
  const picaPica: PicaPicaState = {
    activeDuelIndex: 0,
    duels,
    summaries,
  };

  const nextState: MatchState = {
    ...prevState,
    rngState: nextRngState,
    phase: duel0.phase,
    matchWinner: null,
    handWinner: null,
    handNumber: nextHandNumber,
    handMode: 'PICA_PICA',
    picaPica,
    seats: globalSeats,
    manoSeatId: nextManoSeatId,
    playTurnSeatId: toGlobalSeat(duel0.playTurnSeatId, pair0),
    activeSeatId: duel0.activeSeatId !== null ? toGlobalSeat(duel0.activeSeatId, pair0) : null,
    trickIndex: duel0.trickIndex,
    tricks: mapDuelTricksToGlobal(duel0.tricks, pair0),
    envido: mapDuelEnvidoToGlobal(duel0.envido, pair0),
    flor: mapDuelFlorToGlobal(duel0.flor, pair0),
    truco: mapDuelTrucoToGlobal(duel0.truco, pair0),
  };

  return {
    state: nextState,
    events: [{ type: 'HAND_STARTED', handNumber: nextHandNumber, manoSeatId: nextManoSeatId }],
  };
}

export function getPicaPicaLegalActions(
  state: MatchState,
  getBaseLegal: (duelState: MatchState) => readonly Action[],
): readonly Action[] {
  const pp = state.picaPica;
  if (!pp) {
    return [];
  }
  const idx = pp.activeDuelIndex;
  const pair = PICA_PICA_PAIRS[idx];
  const duel = pp.duels[idx];
  return getBaseLegal(duel).map((action) => mapDuelActionToGlobal(action, pair));
}

function syncSeatsFromDuel(
  globalSeats: readonly SeatState[],
  duel: MatchState,
  pair: readonly [SeatId, SeatId],
): readonly SeatState[] {
  const updated = globalSeats.slice();
  const sA = duel.seats[0]!;
  const sB = duel.seats[1]!;
  updated[pair[0]] = { ...sA, seatId: pair[0], teamId: 0 };
  updated[pair[1]] = { ...sB, seatId: pair[1], teamId: 1 };
  return updated;
}

const PICA_PICA_REASON_ORDER: readonly ScoreReason[] = [
  'FLOR',
  'ENVIDO',
  'TRUCO',
  'MAZO',
  'HAND',
];

function collectPicaPicaTeamPointsByReason(
  summaries: readonly [PicaPicaDuelSummary, PicaPicaDuelSummary, PicaPicaDuelSummary],
  teamId: TeamId,
): Record<ScoreReason, number> {
  const totals: Record<ScoreReason, number> = {
    FLOR: 0,
    ENVIDO: 0,
    TRUCO: 0,
    MAZO: 0,
    HAND: 0,
  };

  for (const summary of summaries) {
    const breakdown = summary.scoreBreakdown;
    if (breakdown && breakdown.length > 0) {
      for (const entry of breakdown) {
        if (entry.teamId === teamId && entry.points > 0) {
          totals[entry.reason] += entry.points;
        }
      }
    } else {
      const legacyPts = teamId === 0 ? summary.pointsTeam0 : summary.pointsTeam1;
      if (legacyPts > 0) {
        totals.HAND += legacyPts;
      }
    }
  }

  return totals;
}

export function applyPicaPicaAction(
  state: MatchState,
  action: Action,
  applyBaseAction: (duelState: MatchState, localAction: Action) => TransitionResult,
): TransitionResult {
  const pp = state.picaPica!;
  const idx = pp.activeDuelIndex;
  const pair = PICA_PICA_PAIRS[idx];
  const localAction = mapActionToDuelLocal(action, pair);
  const res = applyBaseAction(pp.duels[idx], localAction);

  const nextDuelsList = [pp.duels[0], pp.duels[1], pp.duels[2]] as [
    MatchState,
    MatchState,
    MatchState,
  ];
  nextDuelsList[idx] = res.state;
  const updatedSeats = syncSeatsFromDuel(state.seats, res.state, pair);

  const stepAwards: PicaPicaScoreEntry[] = [];
  const events: DomainEvent[] = [];
  for (const ev of res.events) {
    if (ev.type === 'POINTS_AWARDED' && ev.points > 0) {
      stepAwards.push({
        teamId: ev.teamId,
        points: ev.points,
        reason: ev.reason,
      });
    }
    const mapped = mapDuelEventToGlobal(ev, pair);
    if (mapped) {
      events.push(mapped);
    }
  }

  const prevSummary = pp.summaries[idx];
  const prevBreakdown = prevSummary.scoreBreakdown ?? [];
  const updatedBreakdown =
    stepAwards.length > 0 ? [...prevBreakdown, ...stepAwards] : prevBreakdown;

  const duelFinished = res.state.phase === 'HAND_OVER' || res.state.phase === 'MATCH_OVER';
  if (!duelFinished) {
    const nextSummaries = [pp.summaries[0], pp.summaries[1], pp.summaries[2]] as [
      PicaPicaDuelSummary,
      PicaPicaDuelSummary,
      PicaPicaDuelSummary,
    ];
    if (stepAwards.length > 0) {
      nextSummaries[idx] = {
        ...prevSummary,
        pointsTeam0: res.state.teams[0].score,
        pointsTeam1: res.state.teams[1].score,
        scoreBreakdown: updatedBreakdown,
      };
    }
    const nextPP: PicaPicaState = {
      activeDuelIndex: idx,
      duels: nextDuelsList,
      summaries: nextSummaries,
    };
    return {
      state: {
        ...state,
        picaPica: nextPP,
        seats: updatedSeats,
        phase: res.state.phase,
        playTurnSeatId: toGlobalSeat(res.state.playTurnSeatId, pair),
        activeSeatId:
          res.state.activeSeatId !== null ? toGlobalSeat(res.state.activeSeatId, pair) : null,
        trickIndex: res.state.trickIndex,
        tricks: mapDuelTricksToGlobal(res.state.tricks, pair),
        envido: mapDuelEnvidoToGlobal(res.state.envido, pair),
        flor: mapDuelFlorToGlobal(res.state.flor, pair),
        truco: mapDuelTrucoToGlobal(res.state.truco, pair),
      },
      events,
    };
  }

  // Current duel completed -> update summary with exact category breakdown
  const nextSummaries = [pp.summaries[0], pp.summaries[1], pp.summaries[2]] as [
    PicaPicaDuelSummary,
    PicaPicaDuelSummary,
    PicaPicaDuelSummary,
  ];
  nextSummaries[idx] = {
    duelIndex: idx,
    seatA: pair[0],
    seatB: pair[1],
    pointsTeam0: res.state.teams[0].score,
    pointsTeam1: res.state.teams[1].score,
    completed: true,
    scoreBreakdown: updatedBreakdown,
  };

  if (idx < 2) {
    const nextIdx = (idx + 1) as 1 | 2;
    const nextPair = PICA_PICA_PAIRS[nextIdx];
    const nextDuel = nextDuelsList[nextIdx];
    const nextPP: PicaPicaState = {
      activeDuelIndex: nextIdx,
      duels: nextDuelsList,
      summaries: nextSummaries,
    };
    return {
      state: {
        ...state,
        picaPica: nextPP,
        seats: updatedSeats,
        phase: nextDuel.phase,
        playTurnSeatId: toGlobalSeat(nextDuel.playTurnSeatId, nextPair),
        activeSeatId:
          nextDuel.activeSeatId !== null ? toGlobalSeat(nextDuel.activeSeatId, nextPair) : null,
        trickIndex: nextDuel.trickIndex,
        tricks: mapDuelTricksToGlobal(nextDuel.tricks, nextPair),
        envido: mapDuelEnvidoToGlobal(nextDuel.envido, nextPair),
        flor: mapDuelFlorToGlobal(nextDuel.flor, nextPair),
        truco: mapDuelTrucoToGlobal(nextDuel.truco, nextPair),
      },
      events,
    };
  }

  // All 3 Pica-Pica duels finished -> credit points preserving real scoring categories (Mano team first)
  const total0 = nextSummaries[0].pointsTeam0 + nextSummaries[1].pointsTeam0 + nextSummaries[2].pointsTeam0;
  const total1 = nextSummaries[0].pointsTeam1 + nextSummaries[1].pointsTeam1 + nextSummaries[2].pointsTeam1;
  const manoTeam: TeamId = (state.manoSeatId % 2) as TeamId;
  const otherTeam: TeamId = getOpposingTeam(manoTeam);
  const handWinner: TeamId =
    total0 > total1 ? 0 : total1 > total0 ? 1 : manoTeam;

  let workingTeams = state.teams;
  let matchWinner: TeamId | null = null;

  const creditTeamByCategory = (teamId: TeamId): void => {
    const pointsByReason = collectPicaPicaTeamPointsByReason(nextSummaries, teamId);
    for (const reason of PICA_PICA_REASON_ORDER) {
      if (matchWinner !== null) {
        break;
      }
      const pts = pointsByReason[reason];
      if (pts <= 0) {
        continue;
      }
      const awarded = awardPoints(workingTeams, teamId, pts, state.config.targetScore);
      workingTeams = awarded.teams;
      events.push({
        type: 'POINTS_AWARDED',
        teamId,
        points: pts,
        reason,
        newScore: awarded.newScore,
      });
      if (awarded.reachedTarget) {
        matchWinner = teamId;
      }
    }
  };

  creditTeamByCategory(manoTeam);
  if (matchWinner === null) {
    creditTeamByCategory(otherTeam);
  }

  events.push({
    type: 'HAND_ENDED',
    handNumber: state.handNumber,
    winnerTeam: handWinner,
    points: handWinner === 0 ? total0 : total1,
  });

  if (matchWinner !== null) {
    events.push({
      type: 'MATCH_ENDED',
      winnerTeam: matchWinner,
      scores: [workingTeams[0].score, workingTeams[1].score],
    });
  }

  // Keep Duel 0 tricks visible to human on HAND_OVER / MATCH_OVER table
  const duel0 = nextDuelsList[0];
  const pair0 = PICA_PICA_PAIRS[0];
  const finalPP: PicaPicaState = {
    activeDuelIndex: 2,
    duels: nextDuelsList,
    summaries: nextSummaries,
  };

  return {
    state: {
      ...state,
      picaPica: finalPP,
      teams: workingTeams,
      seats: updatedSeats,
      handWinner,
      matchWinner,
      phase: matchWinner !== null ? 'MATCH_OVER' : 'HAND_OVER',
      activeSeatId: null,
      trickIndex: duel0.trickIndex,
      tricks: mapDuelTricksToGlobal(duel0.tricks, pair0),
      envido: mapDuelEnvidoToGlobal(duel0.envido, pair0),
      flor: mapDuelFlorToGlobal(duel0.flor, pair0),
      truco: mapDuelTrucoToGlobal(duel0.truco, pair0),
    },
    events,
  };
}

export function projectPicaPicaObservation(
  state: MatchState,
  seatId: SeatId,
  getBaseLegal: (duelState: MatchState) => readonly Action[],
  deepFreezeFn: <T>(v: T) => T,
): PlayerObservation {
  const viewer = state.seats[seatId]!;
  const pp = state.picaPica!;
  const activeIdx = pp.activeDuelIndex;
  const activePair = PICA_PICA_PAIRS[activeIdx];
  const activeDuel = pp.duels[activeIdx];
  const isFinished = state.phase === 'HAND_OVER' || state.phase === 'MATCH_OVER';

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

  const legalActions = isFinished
    ? state.phase === 'HAND_OVER'
      ? [{ type: 'START_NEXT_HAND' as const }]
      : []
    : state.activeSeatId === seatId
      ? getPicaPicaLegalActions(state, getBaseLegal)
      : [];

  const displayPair = isFinished ? PICA_PICA_PAIRS[0] : activePair;
  const displayDuel = isFinished ? pp.duels[0] : activeDuel;
  const duelManoGlobal = toGlobalSeat(displayDuel.manoSeatId, displayPair);

  const observation: PlayerObservation = {
    viewerSeatId: viewer.seatId,
    viewerTeamId: viewer.teamId,
    config: { ...state.config },
    phase: state.phase,
    matchWinner: state.matchWinner,
    handWinner: state.handWinner,
    handNumber: state.handNumber,
    handMode: 'PICA_PICA',
    picaPica: {
      activeDuelIndex: activeIdx,
      duelPair: displayPair,
      duelManoSeatId: duelManoGlobal,
      summaries: pp.summaries,
    },
    teams: [{ ...state.teams[0] }, { ...state.teams[1] }],
    manoSeatId: isFinished ? state.manoSeatId : duelManoGlobal,
    activeSeatId: state.activeSeatId,
    trickIndex: displayDuel.trickIndex,
    myHand: viewer.hand.map((c) => ({ ...c })),
    seats: publicSeats,
    tricks: mapDuelTricksToGlobal(displayDuel.tricks, displayPair),
    envido: mapDuelEnvidoToGlobal(displayDuel.envido, displayPair),
    flor: mapDuelFlorToGlobal(displayDuel.flor, displayPair),
    truco: mapDuelTrucoToGlobal(displayDuel.truco, displayPair),
    legalActions: legalActions.map((a) => ({ ...a })),
  };

  return deepFreezeFn(observation);
}
