import { Action, Card, createMulberry32, PlayerObservation, SeatId } from '../engine/index.js';
import { buildBeliefDistribution } from './belief-tracker.js';
import { getDifficultySpec } from './difficulties.js';
import {
  EndgameSolverOptions,
  solveSecondTrickExact,
  solveThirdTrickExact,
} from './endgame-solver.js';
import { solveEnvidoDecision, solveFlorDecision } from './envido-solver.js';
import { chooseHeuristicAction, evaluateObservation } from './evaluator.js';
import { runIsmcts } from './ismcts.js';
import { buildOpponentModel } from './opponent-model.js';
import { resolveEffectivePersonality } from './personalities.js';
import { decideTeamAction } from './team-ai.js';
import { AiAgent, AiAgentConfig, AiTurnContext, PublicAiEvent } from './types.js';

function nowMs(): number {
  const perf = (globalThis as { readonly performance?: { readonly now?: () => number } }).performance;
  return perf && typeof perf.now === 'function' ? perf.now() : Date.now();
}

function isLegalAction(obs: PlayerObservation, candidate: Action): boolean {
  return obs.legalActions.some((a) => {
    if (a.type !== candidate.type) return false;
    if (a.type === 'PLAY_CARD' && candidate.type === 'PLAY_CARD') {
      return a.seatId === candidate.seatId && a.cardId === candidate.cardId;
    }
    if ('seatId' in a && 'seatId' in candidate) {
      return a.seatId === candidate.seatId;
    }
    return true;
  });
}

function deriveHandRegimeSeed(contextSeed: number, handNumber: number): number {
  return ((contextSeed >>> 0) ^ Math.imul(Math.floor((handNumber - 1) / 4) + 1, 0x85ebca6b)) >>> 0;
}

function getEventActorSeat(ev: PublicAiEvent): SeatId | null {
  if ('seatId' in ev) {
    return ev.seatId;
  }
  if (ev.type === 'ENVIDO_CANCELLED_BY_FLOR') {
    return ev.bySeatId;
  }
  if (ev.type === 'TRUCO_RESUMED') {
    return ev.responderSeatId;
  }
  return null;
}

function mapDuelEventToLocal(
  ev: PublicAiEvent,
  toLocal: (s: SeatId) => 0 | 1,
  inPair: (s: SeatId) => boolean,
): PublicAiEvent | null {
  switch (ev.type) {
    case 'CARD_PLAYED':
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
      return inPair(ev.seatId) ? { ...ev, seatId: toLocal(ev.seatId) } : null;
    case 'ENVIDO_CANCELLED_BY_FLOR':
      return inPair(ev.bySeatId) ? { ...ev, bySeatId: toLocal(ev.bySeatId) } : null;
    case 'TRUCO_RESUMED':
      return inPair(ev.responderSeatId)
        ? { ...ev, responderSeatId: toLocal(ev.responderSeatId) }
        : null;
    case 'TRICK_RESOLVED':
      return {
        ...ev,
        winnerSeatId:
          ev.winnerSeatId !== null && inPair(ev.winnerSeatId)
            ? toLocal(ev.winnerSeatId)
            : null,
      };
    case 'TRUCO_SUSPENDED':
      return ev;
    default:
      return null;
  }
}

interface NormalizedPicaPicaDuel {
  readonly localObs: PlayerObservation;
  readonly localHistoryEvents: readonly PublicAiEvent[];
  readonly extraDeadCards: readonly Card[];
  readonly toGlobalAction: (localAction: Action) => Action;
}

/**
 * Projects a 6-player Pica-Pica duel observation strictly from public + own-seat information
 * into a 2-seat 1v1 PlayerObservation (`isPicaPicaDuel: true`) so ISMCTS, Exact Endgame,
 * BeliefTracker, and EnvidoSolver operate at full 1v1 strength without leaking hidden state.
 */
export function normalizePicaPicaDuelFor1v1(
  obs: PlayerObservation,
  matchHistoryEvents: readonly PublicAiEvent[],
): NormalizedPicaPicaDuel | null {
  if (
    obs.handMode !== 'PICA_PICA' ||
    !obs.picaPica ||
    obs.phase === 'HAND_OVER' ||
    obs.phase === 'MATCH_OVER'
  ) {
    return null;
  }

  const pair = obs.picaPica.duelPair;
  const inPair = (s: SeatId): boolean => s === pair[0] || s === pair[1];
  if (!inPair(obs.viewerSeatId)) {
    return null;
  }

  const seatA = obs.seats[pair[0]];
  const seatB = obs.seats[pair[1]];
  if (!seatA || !seatB) {
    return null;
  }

  const toLocal = (s: SeatId): 0 | 1 => (s === pair[0] ? 0 : 1);
  const toGlobal = (local: SeatId): SeatId => (local === 0 ? pair[0] : pair[1]);

  const extraDeadCards: Card[] = [];
  for (const seat of obs.seats) {
    if (!inPair(seat.seatId)) {
      for (const card of seat.cardsPlayed) {
        extraDeadCards.push(card);
      }
    }
  }

  let priorPts0 = 0;
  let priorPts1 = 0;
  for (const summary of obs.picaPica.summaries) {
    if (summary.completed) {
      priorPts0 += summary.pointsTeam0;
      priorPts1 += summary.pointsTeam1;
    }
  }
  const scoreCap = obs.config.targetScore - 1;
  const liveScore0 = Math.min(scoreCap, obs.teams[0].score + priorPts0);
  const liveScore1 = Math.min(scoreCap, obs.teams[1].score + priorPts1);
  const localMano = toLocal(obs.picaPica.duelManoSeatId);

  const localObs: PlayerObservation = {
    viewerSeatId: toLocal(obs.viewerSeatId),
    viewerTeamId: obs.viewerTeamId,
    config: {
      ...obs.config,
      playerCount: 2,
      isPicaPicaDuel: true,
    },
    phase: obs.phase,
    matchWinner: obs.matchWinner,
    handWinner: obs.handWinner,
    handNumber: obs.handNumber,
    handMode: 'PICA_PICA',
    teams: [
      { id: 0, score: liveScore0 },
      { id: 1, score: liveScore1 },
    ],
    manoSeatId: localMano,
    activeSeatId:
      obs.activeSeatId !== null && inPair(obs.activeSeatId) ? toLocal(obs.activeSeatId) : null,
    trickIndex: obs.trickIndex,
    myHand: obs.myHand,
    seats: [
      { ...seatA, seatId: 0, teamId: 0 },
      { ...seatB, seatId: 1, teamId: 1 },
    ],
    tricks: obs.tricks.map((t) => ({
      plays: t.plays
        .filter((p) => inPair(p.seatId))
        .map((p) => ({ seatId: toLocal(p.seatId), card: p.card })),
      winnerTeam: t.winnerTeam,
      winnerSeatId:
        t.winnerSeatId !== null && inPair(t.winnerSeatId) ? toLocal(t.winnerSeatId) : null,
    })),
    envido: {
      ...obs.envido,
      pendingCallerSeatId:
        obs.envido.pendingCallerSeatId !== null && inPair(obs.envido.pendingCallerSeatId)
          ? toLocal(obs.envido.pendingCallerSeatId)
          : null,
      pendingResponderSeatId:
        obs.envido.pendingResponderSeatId !== null && inPair(obs.envido.pendingResponderSeatId)
          ? toLocal(obs.envido.pendingResponderSeatId)
          : null,
    },
    flor: {
      ...obs.flor,
      declaredSeatIds: obs.flor.declaredSeatIds.filter(inPair).map(toLocal),
      pendingCallerSeatId:
        obs.flor.pendingCallerSeatId !== null && inPair(obs.flor.pendingCallerSeatId)
          ? toLocal(obs.flor.pendingCallerSeatId)
          : null,
      pendingResponderSeatId:
        obs.flor.pendingResponderSeatId !== null && inPair(obs.flor.pendingResponderSeatId)
          ? toLocal(obs.flor.pendingResponderSeatId)
          : null,
    },
    truco: {
      ...obs.truco,
      pendingCallerSeatId:
        obs.truco.pendingCallerSeatId !== null && inPair(obs.truco.pendingCallerSeatId)
          ? toLocal(obs.truco.pendingCallerSeatId)
          : null,
      pendingResponderSeatId:
        obs.truco.pendingResponderSeatId !== null && inPair(obs.truco.pendingResponderSeatId)
          ? toLocal(obs.truco.pendingResponderSeatId)
          : null,
    },
    legalActions: obs.legalActions.map((a) =>
      'seatId' in a && inPair(a.seatId) ? { ...a, seatId: toLocal(a.seatId) } : a,
    ),
  };

  let handStartIdx = -1;
  for (let i = matchHistoryEvents.length - 1; i >= 0; i -= 1) {
    const ev = matchHistoryEvents[i]!;
    if (ev.type === 'HAND_STARTED' && ev.handNumber === obs.handNumber) {
      handStartIdx = i;
      break;
    }
  }
  const currentHandSlice =
    handStartIdx >= 0 ? matchHistoryEvents.slice(handStartIdx + 1) : matchHistoryEvents;

  let firstDuelIdx = -1;
  for (let i = 0; i < currentHandSlice.length; i += 1) {
    const actor = getEventActorSeat(currentHandSlice[i]!);
    if (actor !== null && inPair(actor)) {
      firstDuelIdx = i;
      break;
    }
  }

  const localHistoryEvents: PublicAiEvent[] = [
    { type: 'HAND_STARTED', handNumber: obs.handNumber, manoSeatId: localMano },
  ];
  if (firstDuelIdx >= 0) {
    for (let i = firstDuelIdx; i < currentHandSlice.length; i += 1) {
      const mapped = mapDuelEventToLocal(currentHandSlice[i]!, toLocal, inPair);
      if (mapped) {
        localHistoryEvents.push(mapped);
      }
    }
  }

  return {
    localObs,
    localHistoryEvents,
    extraDeadCards,
    toGlobalAction: (localAction: Action): Action =>
      'seatId' in localAction
        ? { ...localAction, seatId: toGlobal(localAction.seatId) }
        : localAction,
  };
}

/**
 * Creates a pure, deterministic, Zero-Cheating AI agent operating exclusively on
 * PlayerObservation and whitelisted PublicAiEvents.
 */
export function createAiAgent(config: AiAgentConfig): AiAgent {
  const spec = getDifficultySpec(config.difficulty);

  return {
    config,

    decide(observation: PlayerObservation, context: AiTurnContext): Action {
      const legal = observation.legalActions;
      if (legal.length === 0) {
        throw new Error('AiAgent.decide called with empty legalActions');
      }
      if (legal.length === 1) {
        return legal[0]!;
      }

      const rng = createMulberry32(context.seed >>> 0);
      const regimeSeed = deriveHandRegimeSeed(context.seed, observation.handNumber);
      const profile = resolveEffectivePersonality(
        config.personality,
        observation.handNumber,
        regimeSeed,
      );

      let workingObs = observation;
      let workingEvents = context.matchHistoryEvents;
      let extraDeadCards: readonly Card[] | undefined;
      let mapResultBack: ((a: Action) => Action) | null = null;

      if (observation.config.playerCount > 2) {
        const normalizedPica = normalizePicaPicaDuelFor1v1(
          observation,
          context.matchHistoryEvents,
        );
        if (normalizedPica) {
          workingObs = normalizedPica.localObs;
          workingEvents = normalizedPica.localHistoryEvents;
          extraDeadCards = normalizedPica.extraDeadCards;
          mapResultBack = normalizedPica.toGlobalAction;
        } else {
          const teamChoice = decideTeamAction(observation, context, spec, profile);
          if (isLegalAction(observation, teamChoice)) {
            return teamChoice;
          }
          return legal[0]!;
        }
      }

      const workingLegal = workingObs.legalActions;
      const evalData = evaluateObservation(workingObs);
      let chosen: Action | null = null;

      if (!spec.usesBeliefTracker) {
        // Levels 1, 2, 3 (Novato, Aficionado, Parroquiano)
        chosen = chooseHeuristicAction(workingObs, evalData, spec.id, profile, rng);
      } else {
        // Levels 4..7 (Baqueano, Maestro, Gran Maestro, Leyenda)
        const tStart = spec.level >= 6 && context.deadlineMs === undefined ? nowMs() : 0;
        const oppSeat = workingObs.seats.find((s) => s.teamId !== workingObs.viewerTeamId);
        const oppSeatId = oppSeat?.seatId ?? (workingObs.viewerSeatId === 0 ? 1 : 0);

        const oppModel = buildOpponentModel(
          workingEvents,
          workingObs.viewerSeatId,
          workingObs.viewerTeamId,
          spec.usesOpponentModel ? profile.adaptationWeight : 0,
        );

        const belief = buildBeliefDistribution(workingObs, {
          oppSeatId,
          currentHandEvents: workingEvents,
          estimatedOppBluffRate: oppModel.observedBluffRate,
          estimatedOppTrucoBluffRate: oppModel.observedTrucoBluffRate,
          estimatedOppEnvidoBluffRate: oppModel.observedEnvidoBluffRate,
          estimatedOppTrucoCallRate: oppModel.trucoCallRate,
          estimatedOppEnvidoCallRate: oppModel.envidoCallRate,
          estimatedOppEnvidoCallMean: oppModel.observedEnvidoCallMean,
          estimatedOppEarlyTrucoBluffRate: spec.usesSituationalModel
            ? oppModel.earlyTrucoBluffRate
            : undefined,
          estimatedOppLateTrucoBluffRate: spec.usesSituationalModel
            ? oppModel.lateTrucoBluffRate
            : undefined,
          applySoftConstraints: true,
          deepInference: spec.usesDeepInference,
          extraDeadCards,
        });

        const florDecl = workingLegal.find((a) => a.type === 'DECLARE_FLOR');
        if (florDecl) {
          chosen = florDecl;
        } else if (workingObs.phase === 'AWAITING_FLOR_RESPONSE') {
          chosen = solveFlorDecision(workingObs, evalData.myFlorScore, belief, spec.id, profile);
        } else if (
          workingObs.phase === 'AWAITING_ENVIDO_RESPONSE' ||
          (workingObs.trickIndex === 0 &&
            workingLegal.some(
              (a) =>
                a.type === 'CALL_ENVIDO' ||
                a.type === 'CALL_REAL_ENVIDO' ||
                a.type === 'CALL_FALTA_ENVIDO',
            ))
        ) {
          chosen = solveEnvidoDecision(
            workingObs,
            evalData.myEnvidoScore,
            belief,
            oppModel,
            spec.id,
            profile,
            rng,
          );
        }

        if (!chosen) {
          const endgameOpts: EndgameSolverOptions | undefined =
            spec.level >= 6 || (extraDeadCards && extraDeadCards.length > 0)
              ? {
                  maxExactTrick2Hands: spec.level >= 6 ? spec.exactTrick2Cap : undefined,
                  representativeTrick2Hands: spec.level >= 6 ? spec.exactTrick2Sample : undefined,
                  useBlockers: spec.usesBlockers,
                  useEvTraps: spec.usesEvTraps,
                  useSituationalModel: spec.usesSituationalModel,
                  extraDeadCards,
                }
              : undefined;

          if (
            spec.usesExactEndgame &&
            workingObs.trickIndex === 2 &&
            belief.count <= 40
          ) {
            chosen = solveThirdTrickExact(workingObs, belief, oppModel, profile, endgameOpts);
          } else if (
            spec.usesExactEndgame &&
            workingObs.trickIndex === 1 &&
            workingObs.seats.length === 2
          ) {
            chosen = solveSecondTrickExact(workingObs, belief, oppModel, profile, endgameOpts);
          }

          if (!chosen) {
            const picaSimCap =
              observation.handMode === 'PICA_PICA' && observation.picaPica
                ? observation.picaPica.activeDuelIndex === 0
                  ? 950
                  : 380
                : null;
            const effectiveSpec =
              picaSimCap !== null
                ? {
                    ...spec,
                    nominalSims: Math.min(spec.nominalSims, picaSimCap),
                    minSims: Math.min(spec.minSims, picaSimCap),
                    maxSims: Math.min(spec.maxSims, picaSimCap),
                  }
                : spec;
            const ismctsDeadline =
              context.deadlineMs !== undefined
                ? context.deadlineMs
                : effectiveSpec.level >= 6 && picaSimCap === null
                  ? Math.max(20, effectiveSpec.budgetMs - (nowMs() - tStart))
                  : undefined;
            chosen = runIsmcts(
              workingObs,
              belief,
              oppModel,
              effectiveSpec,
              profile,
              evalData.twoTrickPotential,
              rng,
              ismctsDeadline,
              extraDeadCards,
            );
          }
        }
      }

      if (chosen) {
        const finalCandidate = mapResultBack ? mapResultBack(chosen) : chosen;
        if (isLegalAction(observation, finalCandidate)) {
          return finalCandidate;
        }
      }
      return legal[0]!;
    },
  };
}
