import { Action, PlayerObservation, SeatId, TeamId } from '../engine/index.js';
import { BeliefDistribution } from './belief-tracker.js';
import {
  cloneFastSim,
  createFastSimFromObservation,
  engineActionToFastAction,
  FastAction,
  fastActionToKey,
  FastSimState,
  getFastLegalActions,
  stepFastSim,
} from './fast-sim.js';
import { CARD_STRENGTH } from './hand-table.js';
import { OpponentModelStats } from './opponent-model.js';
import { computeUtilityDelta, UtilityMode } from './score-utility.js';
import { DifficultySpec, PersonalityProfile } from './types.js';

interface IsmctsNode {
  readonly key: string;
  readonly action: FastAction | null;
  readonly actingTeam: TeamId;
  visits: number;
  availVisits: number;
  totalReward: number;
  readonly children: Map<string, IsmctsNode>;
}

function createNode(key: string, action: FastAction | null, actingTeam: TeamId): IsmctsNode {
  return {
    key,
    action,
    actingTeam,
    visits: 0,
    availVisits: 0,
    totalReward: 0,
    children: new Map(),
  };
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function estimateFastHandPotential(sim: FastSimState, seatId: SeatId): number {
  const hand = sim.hands[seatId]!;
  if (hand.length === 0) return 0.5;
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < hand.length; i += 1) {
    const s = CARD_STRENGTH[hand[i]!]!;
    if (s >= s0) {
      s2 = s1;
      s1 = s0;
      s0 = s;
    } else if (s >= s1) {
      s2 = s1;
      s1 = s;
    } else if (s > s2) {
      s2 = s;
    }
  }
  const team = sim.teamOfSeat[seatId]!;
  const oppTeam: TeamId = team === 0 ? 1 : 0;

  let myWins = 0;
  let oppWins = 0;
  let ties = 0;
  for (let i = 0; i < sim.trickOutcomes.length; i += 1) {
    const wt = sim.trickOutcomes[i]!;
    if (wt === team) myWins += 1;
    else if (wt === oppTeam) oppWins += 1;
    else ties += 1;
  }

  let oppCurMax = -1;
  for (let i = 0; i < sim.trickPlays.length; i += 1) {
    const p = sim.trickPlays[i]!;
    if (sim.teamOfSeat[p.seatId] !== team) {
      const s = CARD_STRENGTH[p.cardIdx]!;
      if (s > oppCurMax) oppCurMax = s;
    }
  }

  if (sim.trickIndex === 2) {
    if (oppCurMax >= 0) {
      const r0 = sim.trickOutcomes[0];
      const winTie = r0 === team || (r0 === 'TIE' && sim.teamOfSeat[sim.manoSeatId] === team);
      if (s0 > oppCurMax) return 0.99;
      if (s0 === oppCurMax) return winTie ? 0.99 : 0.01;
      return 0.01;
    }
    return Math.min(0.96, Math.max(0.04, (s0 - 0.5) / 13.5));
  }

  if (sim.trickIndex === 1) {
    if (myWins === 1) {
      if (oppCurMax >= 0) {
        if (s0 >= oppCurMax) return 0.97;
        return 0.25 + 0.35 * (s0 / 14);
      }
      return Math.min(0.96, 0.45 + 0.4 * (s0 / 14) + 0.12 * (s1 / 14));
    }
    if (ties === 1) {
      if (oppCurMax >= 0) {
        return s0 > oppCurMax ? 0.98 : s0 === oppCurMax ? 0.3 + 0.5 * (s1 / 14) : 0.02;
      }
      return Math.min(0.95, 0.18 + 0.75 * (s0 / 14));
    }
    // Lost 1st
    if (oppCurMax >= 0 && s0 <= oppCurMax) return 0.02;
    return Math.min(0.86, 0.58 * (s0 / 14) * (s1 / 14) + (oppCurMax >= 0 ? 0.2 : 0.1));
  }

  // Trick 0
  const base = 0.54 * (s0 / 14) + 0.35 * (s1 / 14) + 0.11 * (s2 / 14);
  const brava = (s0 >= 13 ? 0.09 : s0 >= 11 ? 0.05 : 0) + (s1 >= 11 ? 0.07 : 0);
  const mano = sim.manoSeatId === seatId ? 0.03 : 0;
  const oppAdj =
    oppCurMax >= 0 ? (s0 > oppCurMax ? 0.08 : s0 === oppCurMax ? 0.03 : -0.07) : 0;
  return Math.max(0.05, Math.min(0.97, base + brava + mano + oppAdj));
}

function chooseRolloutCard(sim: FastSimState, seatId: number): number {
  const hand = sim.hands[seatId]!;
  if (hand.length <= 1) return hand[0]!;

  const team = sim.teamOfSeat[seatId]!;
  let oppCurMax = -1;
  for (let i = 0; i < sim.trickPlays.length; i += 1) {
    const p = sim.trickPlays[i]!;
    if (sim.teamOfSeat[p.seatId] !== team) {
      const s = CARD_STRENGTH[p.cardIdx]!;
      if (s > oppCurMax) oppCurMax = s;
    }
  }

  let weakestIdx = hand[0]!;
  let weakestStr = CARD_STRENGTH[weakestIdx]!;
  let strongestIdx = weakestIdx;
  let strongestStr = weakestStr;
  let minWinnerIdx = -1;
  let minWinnerStr = 99;
  let tieIdx = -1;

  for (let i = 0; i < hand.length; i += 1) {
    const c = hand[i]!;
    const s = CARD_STRENGTH[c]!;
    if (s < weakestStr) {
      weakestStr = s;
      weakestIdx = c;
    }
    if (s > strongestStr) {
      strongestStr = s;
      strongestIdx = c;
    }
    if (oppCurMax >= 0) {
      if (s > oppCurMax && s < minWinnerStr) {
        minWinnerStr = s;
        minWinnerIdx = c;
      } else if (s === oppCurMax && tieIdx < 0) {
        tieIdx = c;
      }
    }
  }

  if (oppCurMax >= 0) {
    if (sim.trickIndex === 1 && sim.trickOutcomes[0] === team && tieIdx >= 0) {
      return tieIdx;
    }
    if (minWinnerIdx >= 0) {
      return minWinnerIdx;
    }
    if (tieIdx >= 0 && strongestStr >= 9) {
      return tieIdx;
    }
    return weakestIdx;
  }

  // Leading
  if (sim.trickIndex === 0 && hand.length === 3) {
    // Pick median card if solid, else strongest or weakest
    let midIdx = hand[0]!;
    for (let i = 0; i < hand.length; i += 1) {
      const c = hand[i]!;
      if (c !== weakestIdx && c !== strongestIdx) {
        midIdx = c;
        break;
      }
    }
    if (CARD_STRENGTH[midIdx]! >= 9) return midIdx;
    if (strongestStr >= 12 && CARD_STRENGTH[midIdx]! <= 6) return weakestIdx;
    return strongestIdx;
  }

  if (sim.trickIndex === 1 && sim.trickOutcomes[0] === team && strongestStr >= 11 && weakestStr <= 6) {
    return weakestIdx;
  }

  return strongestIdx;
}

function chooseRolloutAction(
  sim: FastSimState,
  legal: readonly FastAction[],
  oppModel: OpponentModelStats,
  useOppModel: boolean,
  rng: () => number,
): FastAction {
  const seatId = sim.activeSeatId;
  const isOpp = sim.teamOfSeat[seatId] !== sim.myTeamId;
  const pot = estimateFastHandPotential(sim, seatId);

  if (sim.phase === 'AWAITING_TRUCO_RESPONSE') {
    const pending = sim.pendingLevel ?? 1;
    const foldBias = isOpp && useOppModel ? (oppModel.trucoFoldRate - 0.32) * 0.25 : 0;
    const acceptReq = (pending === 1 ? 0.39 : pending === 2 ? 0.5 : 0.6) + foldBias;
    const raiseReq = pending === 1 ? 0.72 : 0.84;

    if (pot >= raiseReq && rng() < 0.45) {
      for (const a of legal) {
        if (a.kind === 'CALL_TRUCO') return a;
      }
    }
    if (pot >= acceptReq || (isOpp && useOppModel && rng() < oppModel.observedBluffRate * 0.2)) {
      for (const a of legal) {
        if (a.kind === 'ACCEPT_TRUCO') return a;
      }
    }
    for (const a of legal) {
      if (a.kind === 'REJECT_TRUCO') return a;
    }
    return legal[0]!;
  }

  // PLAYING phase
  for (const a of legal) {
    if (a.kind === 'CALL_TRUCO') {
      const callTh = a.level === 1 ? 0.58 : a.level === 2 ? 0.68 : 0.76;
      const callProb = isOpp && useOppModel ? 0.35 + oppModel.observedBluffRate * 0.25 : 0.35;
      if (pot >= callTh && rng() < callProb) {
        return a;
      }
      if (isOpp && useOppModel && pot < 0.34 && rng() < oppModel.observedBluffRate * 0.25) {
        return a;
      }
    }
  }

  const cardIdx = chooseRolloutCard(sim, seatId);
  for (const a of legal) {
    if (a.kind === 'PLAY' && a.cardIdx === cardIdx) return a;
  }
  return legal[0]!;
}

/**
 * Runs Single-Observer ISMCTS for tricks and Truco betting (Levels 4 & 5).
 */
export function runIsmcts(
  obs: PlayerObservation,
  belief: BeliefDistribution,
  oppModel: OpponentModelStats,
  spec: DifficultySpec,
  profile: PersonalityProfile,
  handPotential: number,
  rng: () => number,
  deadlineOverrideMs?: number,
): Action {
  const rootLegalEngine = obs.legalActions;
  if (rootLegalEngine.length === 1) {
    return rootLegalEngine[0]!;
  }

  const deadlineMs =
    deadlineOverrideMs !== undefined ? deadlineOverrideMs : spec.budgetMs;
  const startTime = Number.isFinite(deadlineMs) ? nowMs() : 0;

  // Adaptive simulation budget within [minSims, maxSims]
  const trickBoost = obs.trickIndex === 0 ? 1.1 : obs.trickIndex === 1 ? 1.0 : 0.75;
  const branchFactor = Math.min(1.25, 0.75 + rootLegalEngine.length * 0.1);
  const simTarget = Math.max(
    spec.minSims,
    Math.min(spec.maxSims, Math.round(spec.nominalSims * trickBoost * branchFactor)),
  );

  const myTeam = obs.viewerTeamId;
  const oppTeam: TeamId = myTeam === 0 ? 1 : 0;
  const myScore = obs.teams[myTeam].score;
  const oppScore = obs.teams[oppTeam].score;
  const targetScore = obs.config.targetScore;
  const utilMode: UtilityMode = spec.id === 'experto' ? 'dp_exact' : 'malas_buenas';
  const utilScale = spec.id === 'experto' ? 0.12 : 0.28;
  const oppSeatId = obs.seats.find((s) => s.teamId !== myTeam)!.seatId;

  const root = createNode('ROOT', null, myTeam);
  const legalBuf: FastAction[] = [];
  const sampledMap = new Map<SeatId, readonly number[]>();
  const ucbC = spec.id === 'experto' ? 0.55 : 0.85;

  for (let simIdx = 0; simIdx < simTarget; simIdx += 1) {
    if (Number.isFinite(deadlineMs) && (simIdx & 15) === 15) {
      if (nowMs() - startTime >= deadlineMs) {
        break;
      }
    }

    const sampledHandIdx = belief.sampleHandIndex(rng);
    const oppRemaining = belief.extractRemainingCardIndices(sampledHandIdx);
    sampledMap.set(oppSeatId, oppRemaining);

    const sim = createFastSimFromObservation(obs, sampledMap);
    const path: IsmctsNode[] = [root];
    const siblingLists: IsmctsNode[][] = [];

    let depth = 0;
    while (sim.phase !== 'HAND_OVER' && depth < 14) {
      depth += 1;
      const curNode = path[path.length - 1]!;
      const legal = getFastLegalActions(sim, legalBuf);
      if (legal.length === 0) break;

      const actingTeam = sim.teamOfSeat[sim.activeSeatId]!;

      // In Single-Observer ISMCTS, opponent betting decisions (CALL_TRUCO / AWAITING_TRUCO_RESPONSE)
      // depend on opponent's private hand in this determinization and must be conditioned on it,
      // rather than collapsed into an unconditioned UCB1 node across all hands.
      if (actingTeam !== myTeam && sim.phase === 'AWAITING_TRUCO_RESPONSE') {
        const oppResp = chooseRolloutAction(
          sim,
          legal,
          oppModel,
          spec.usesOpponentModel,
          rng,
        );
        stepFastSim(sim, oppResp);
        continue;
      }

      let candidates =
        sim.trickIndex === 0 && sim.phase === 'PLAYING' && legal.length > 1
          ? legal.filter((a) => a.kind !== 'MAZO')
          : legal;
      if (actingTeam !== myTeam && sim.phase === 'PLAYING') {
        // Condition opponent Truco initiation on their sampled hand before expanding card plays
        const trucoOpt = candidates.find((a) => a.kind === 'CALL_TRUCO');
        if (trucoOpt) {
          const oppPot = estimateFastHandPotential(sim, sim.activeSeatId);
          const oppCallTh = trucoOpt.level === 1 ? 0.56 : trucoOpt.level === 2 ? 0.66 : 0.75;
          const oppBluff = spec.usesOpponentModel ? oppModel.observedBluffRate * 0.25 : 0.04;
          if ((oppPot >= oppCallTh && rng() < 0.55) || (oppPot < 0.35 && rng() < oppBluff)) {
            stepFastSim(sim, trucoOpt);
            continue;
          }
          candidates = candidates.filter((a) => a.kind !== 'CALL_TRUCO');
        }
      }
      if (candidates.length === 0) candidates = legal;

      // Ensure child nodes exist and find untried ones
      const availNodes: IsmctsNode[] = [];
      const untried: IsmctsNode[] = [];

      for (let i = 0; i < candidates.length; i += 1) {
        const act = candidates[i]!;
        const key = fastActionToKey(act);
        let child = curNode.children.get(key);
        if (!child) {
          child = createNode(key, act, actingTeam);
          curNode.children.set(key, child);
        }
        availNodes.push(child);
        if (child.visits === 0) {
          untried.push(child);
        }
      }

      siblingLists.push(availNodes);

      let chosen: IsmctsNode;
      if (untried.length > 0) {
        const uIdx = Math.floor(rng() * untried.length);
        chosen = untried[uIdx]!;
        path.push(chosen);
        stepFastSim(sim, chosen.action!);
        break; // Expansion complete -> rollout
      }

      // Selection via UCB1 with availability (availVisits)
      const isMyTurn = actingTeam === myTeam;
      let bestScore = -Infinity;
      let bestChild = availNodes[0]!;
      for (let i = 0; i < availNodes.length; i += 1) {
        const ch = availNodes[i]!;
        const mean = ch.totalReward / ch.visits;
        const val = isMyTurn ? mean : 1 - mean;
        const logAvail = Math.log(Math.max(2, ch.availVisits + 1));
        const ucb = val + ucbC * Math.sqrt(logAvail / ch.visits);
        if (ucb > bestScore) {
          bestScore = ucb;
          bestChild = ch;
        }
      }

      path.push(bestChild);
      stepFastSim(sim, bestChild.action!);
    }

    // Fast rollout from expanded state
    let rolloutSteps = 0;
    const simCopy = sim;
    while (simCopy.phase !== 'HAND_OVER' && rolloutSteps < 14) {
      rolloutSteps += 1;
      const legal = getFastLegalActions(simCopy, legalBuf);
      if (legal.length === 0) break;
      const rAct = chooseRolloutAction(simCopy, legal, oppModel, spec.usesOpponentModel, rng);
      stepFastSim(simCopy, rAct);
    }

    const utilDelta = computeUtilityDelta(
      myScore,
      oppScore,
      simCopy.deltaMy,
      simCopy.deltaOpp,
      targetScore,
      utilMode,
    );
    const reward = Math.max(0, Math.min(1, 0.5 + 0.5 * (utilDelta / utilScale)));

    for (let i = 0; i < siblingLists.length; i += 1) {
      const sibs = siblingLists[i]!;
      for (let j = 0; j < sibs.length; j += 1) {
        sibs[j]!.availVisits += 1;
      }
    }
    for (let i = 0; i < path.length; i += 1) {
      const n = path[i]!;
      n.visits += 1;
      n.totalReward += reward;
    }
  }

  // Evaluate root candidates combining MCTS mean EV + personality bias
  interface ScoredRoot {
    readonly engineAction: Action;
    readonly ev: number;
    readonly visits: number;
  }

  const scored: ScoredRoot[] = [];
  for (const engineAct of rootLegalEngine) {
    const fastAct = engineActionToFastAction(engineAct);
    if (!fastAct) continue;
    if (obs.trickIndex === 0 && obs.phase === 'PLAYING' && fastAct.kind === 'MAZO' && rootLegalEngine.length > 1) {
      continue;
    }
    const key = fastActionToKey(fastAct);
    const node = root.children.get(key);
    let ev = node && node.visits > 0 ? node.totalReward / node.visits : 0;
    const visits = node ? node.visits : 0;

    // Personality modulation on Truco calls & bluffs
    if (fastAct.kind === 'CALL_TRUCO') {
      // Shift EV smoothly by aggression & callThresholdShift
      ev += (profile.aggression - 1) * 0.055 - profile.callThresholdShift * 0.24;
      if (obs.trickIndex === 0 && handPotential >= 0.72) {
        const slowScale = spec.id === 'experto' ? 0.045 : 0.025;
        ev -= profile.slowPlayBias * slowScale;
      }
      // Calibrated Truco bluff boost when weak: suppress for conservador, express for bluffer/agresivo
      if (handPotential < 0.44) {
        if (profile.bluffRate < 0.5) {
          ev -= 0.09;
        } else if (profile.bluffRate > 1.2) {
          const bluffFireProb = Math.min(
            0.4,
            spec.baseBluffRate * profile.bluffRate * (obs.trickIndex >= 1 ? 1.25 : 0.75),
          );
          if (rng() < bluffFireProb) {
            ev += 0.09;
          }
        } else if (spec.id === 'dificil') {
          // L4 coherent balanced bluff (15-22% total across Envido+Truco)
          if (rng() < spec.baseBluffRate * 0.35) {
            ev += 0.035;
          }
        } else {
          // L5: only semi-bluff when OpponentModel confirms high fold equity
          const foldEdge = spec.usesOpponentModel ? oppModel.trucoFoldRate - 0.34 : 0;
          if (foldEdge > 0 && rng() < spec.baseBluffRate * 0.35) {
            ev += 0.025 + foldEdge * 0.08;
          }
        }
      }
    } else if (fastAct.kind === 'ACCEPT_TRUCO') {
      ev -= profile.callThresholdShift * 0.16;
    } else if (fastAct.kind === 'MAZO') {
      // Slight penalty to avoid spurious MAZO ties
      ev -= 0.015;
    }

    scored.push({ engineAction: engineAct, ev, visits });
  }

  if (scored.length === 0) {
    return rootLegalEngine[0]!;
  }

  scored.sort((a, b) => b.ev - a.ev || b.visits - a.visits);
  const bestEv = scored[0]!.ev;

  // Low-temperature softmax strictly among near-tied top actions
  const band = spec.id === 'experto' ? 0.004 : 0.024;
  const nearBest = scored.filter((item) => bestEv - item.ev <= band);
  if (nearBest.length <= 1 || spec.temperature <= 0) {
    return scored[0]!.engineAction;
  }

  const invTemp = 1 / spec.temperature;
  let weightSum = 0;
  const probs = nearBest.map((item) => {
    const w = Math.exp((item.ev - bestEv) * invTemp);
    weightSum += w;
    return w;
  });

  const roll = rng() * weightSum;
  let acc = 0;
  for (let i = 0; i < nearBest.length; i += 1) {
    acc += probs[i]!;
    if (roll < acc) {
      return nearBest[i]!.engineAction;
    }
  }
  return nearBest[0]!.engineAction;
}

export function cloneSimDebug(obs: PlayerObservation, rem: ReadonlyMap<SeatId, readonly number[]>): FastSimState {
  return cloneFastSim(createFastSimFromObservation(obs, rem));
}
