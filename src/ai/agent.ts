import { Action, createMulberry32, PlayerObservation } from '../engine/index.js';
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
import { AiAgent, AiAgentConfig, AiTurnContext } from './types.js';

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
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
      const evalData = evaluateObservation(observation);

      if (observation.config.playerCount > 2) {
        const teamChoice = decideTeamAction(observation, context, spec, profile);
        if (isLegalAction(observation, teamChoice)) {
          return teamChoice;
        }
        return legal[0]!;
      }

      let chosen: Action | null = null;

      if (!spec.usesBeliefTracker) {
        // Levels 1, 2, 3 (Novato, Aficionado, Parroquiano)
        chosen = chooseHeuristicAction(observation, evalData, spec.id, profile, rng);
      } else {
        // Levels 4..7 (Baqueano, Maestro, Gran Maestro, Leyenda)
        const tStart = spec.level >= 6 && context.deadlineMs === undefined ? nowMs() : 0;
        const oppSeat = observation.seats.find((s) => s.teamId !== observation.viewerTeamId);
        const oppSeatId = oppSeat?.seatId ?? (observation.viewerSeatId === 0 ? 1 : 0);

        const oppModel = buildOpponentModel(
          context.matchHistoryEvents,
          observation.viewerSeatId,
          observation.viewerTeamId,
          spec.usesOpponentModel ? profile.adaptationWeight : 0,
        );

        const belief = buildBeliefDistribution(observation, {
          oppSeatId,
          currentHandEvents: context.matchHistoryEvents,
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
        });

        const florDecl = legal.find((a) => a.type === 'DECLARE_FLOR');
        if (florDecl) {
          chosen = florDecl;
        } else if (observation.phase === 'AWAITING_FLOR_RESPONSE') {
          chosen = solveFlorDecision(observation, evalData.myFlorScore, belief, spec.id, profile);
        } else if (
          observation.phase === 'AWAITING_ENVIDO_RESPONSE' ||
          (observation.trickIndex === 0 &&
            legal.some(
              (a) =>
                a.type === 'CALL_ENVIDO' ||
                a.type === 'CALL_REAL_ENVIDO' ||
                a.type === 'CALL_FALTA_ENVIDO',
            ))
        ) {
          chosen = solveEnvidoDecision(
            observation,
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
            spec.level >= 6
              ? {
                  maxExactTrick2Hands: spec.exactTrick2Cap,
                  representativeTrick2Hands: spec.exactTrick2Sample,
                  useBlockers: spec.usesBlockers,
                  useEvTraps: spec.usesEvTraps,
                  useSituationalModel: spec.usesSituationalModel,
                }
              : undefined;

          if (
            spec.usesExactEndgame &&
            observation.trickIndex === 2 &&
            belief.count <= 40
          ) {
            chosen = solveThirdTrickExact(observation, belief, oppModel, profile, endgameOpts);
          } else if (
            spec.usesExactEndgame &&
            observation.trickIndex === 1 &&
            observation.seats.length === 2
          ) {
            chosen = solveSecondTrickExact(observation, belief, oppModel, profile, endgameOpts);
          }

          if (!chosen) {
            const ismctsDeadline =
              context.deadlineMs !== undefined
                ? context.deadlineMs
                : spec.level >= 6
                  ? Math.max(20, spec.budgetMs - (nowMs() - tStart))
                  : undefined;
            chosen = runIsmcts(
              observation,
              belief,
              oppModel,
              spec,
              profile,
              evalData.twoTrickPotential,
              rng,
              ismctsDeadline,
            );
          }
        }
      }

      if (chosen && isLegalAction(observation, chosen)) {
        return chosen;
      }
      return legal[0]!;
    },
  };
}
