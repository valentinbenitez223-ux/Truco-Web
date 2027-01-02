import { Action, Card, getTrucoStrength, PlayerObservation, SeatId, TeamId } from '../engine/index.ts';
import { BeliefDistribution } from './belief-tracker.ts';
import { buildEffectiveStrengthLookup, computeBlockerContext } from './blockers.ts';
import { shouldPreferTacticalPardaInTrick0 } from './evaluator.ts';
import {
  cloneFastSim,
  createFastSimFromObservation,
  engineActionToFastAction,
  FastAction,
  fastActionToKey,
  FastSimState,
  getFastLegalActions,
  stepFastSim,
} from './fast-sim.ts';
import { CARD_STRENGTH, cardIdToIndex } from './hand-table.ts';
import { OpponentModelStats } from './opponent-model.ts';
import { computeUtilityDelta, getMatchWinProbability, UtilityMode } from './score-utility.ts';
import { DifficultySpec, PersonalityProfile } from './types.ts';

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
  const perf = (globalThis as { readonly performance?: { readonly now?: () => number } }).performance;
  return perf && typeof perf.now === 'function' ? perf.now() : Date.now();
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function estimateFastHandPotential(
  sim: FastSimState,
  seatId: SeatId,
  effLookup?: Float64Array | null,
): number {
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
  const norm = (str: number): number =>
    effLookup ? 0.55 * effLookup[str]! + 0.45 * (str / 14) : str / 14;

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
    return effLookup
      ? Math.min(0.98, Math.max(0.03, effLookup[s0]!))
      : Math.min(0.96, Math.max(0.04, (s0 - 0.5) / 13.5));
  }

  if (sim.trickIndex === 1) {
    if (myWins === 1) {
      if (oppCurMax >= 0) {
        if (s0 >= oppCurMax) return 0.97;
        return 0.25 + 0.35 * norm(s0);
      }
      return Math.min(0.96, 0.45 + 0.4 * norm(s0) + 0.12 * norm(s1));
    }
    if (ties === 1) {
      if (oppCurMax >= 0) {
        return s0 > oppCurMax ? 0.98 : s0 === oppCurMax ? 0.3 + 0.5 * norm(s1) : 0.02;
      }
      return Math.min(0.95, 0.18 + 0.75 * norm(s0));
    }
    if (oppCurMax >= 0 && s0 <= oppCurMax) return 0.02;
    return Math.min(0.86, 0.58 * norm(s0) * norm(s1) + (oppCurMax >= 0 ? 0.2 : 0.1));
  }

  // Trick 0
  const base = 0.54 * norm(s0) + 0.35 * norm(s1) + 0.11 * norm(s2);
  const brava = (s0 >= 13 ? 0.09 : s0 >= 11 ? 0.05 : 0) + (s1 >= 11 ? 0.07 : 0);
  const mano = sim.manoSeatId === seatId ? 0.03 : 0;
  const oppAdj =
    oppCurMax >= 0 ? (s0 > oppCurMax ? 0.08 : s0 === oppCurMax ? 0.03 : -0.07) : 0;
  return Math.max(0.05, Math.min(0.97, base + brava + mano + oppAdj));
}

function chooseRolloutCard(sim: FastSimState, seatId: number, specLevel = 5): number {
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
    if (sim.trickIndex === 0) {
      if (tieIdx >= 0) {
        let bestOther = 0;
        for (let i = 0; i < hand.length; i += 1) {
          const c = hand[i]!;
          if (c !== tieIdx) {
            const s = CARD_STRENGTH[c]!;
            if (s > bestOther) bestOther = s;
          }
        }
        const minWinOrNull = minWinnerIdx >= 0 ? minWinnerStr : null;
        if (shouldPreferTacticalPardaInTrick0(oppCurMax, bestOther, minWinOrNull)) {
          return tieIdx;
        }
      }
      if (minWinnerIdx >= 0) {
        return minWinnerIdx;
      }
      if (tieIdx >= 0 && strongestStr >= 9) {
        return tieIdx;
      }
      return weakestIdx;
    }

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
    let midIdx = hand[0]!;
    for (let i = 0; i < hand.length; i += 1) {
      const c = hand[i]!;
      if (c !== weakestIdx && c !== strongestIdx) {
        midIdx = c;
        break;
      }
    }
    const midStr = CARD_STRENGTH[midIdx]!;
    // "Ir a segunda" with asymmetric hand: save brava hidden
    if (strongestStr >= 11 && midStr <= 5) {
      return midStr >= 4 ? midIdx : weakestIdx;
    }
    if (strongestStr >= 11 && midStr >= 9) return midIdx;
    if (strongestStr >= 9 && midStr >= 6) return strongestIdx;
    return midIdx;
  }

  const trick1TrapStrFloor = specLevel >= 7 ? 11 : 10;
  if (sim.trickIndex === 1 && sim.trickOutcomes[0] === team && strongestStr >= trick1TrapStrFloor && weakestStr <= 6) {
    return weakestIdx;
  }

  return strongestIdx;
}

function chooseRolloutAction(
  sim: FastSimState,
  legal: readonly FastAction[],
  oppModel: OpponentModelStats,
  useOppModel: boolean,
  useSituationalModel: boolean,
  specLevel: number,
  effLookup: Float64Array | null,
  myScore: number,
  oppScore: number,
  targetScore: 15 | 30,
  rng: () => number,
): FastAction {
  const seatId = sim.activeSeatId;
  const isOpp = sim.teamOfSeat[seatId] !== sim.myTeamId;
  const pot = estimateFastHandPotential(sim, seatId, isOpp ? null : effLookup);

  if (sim.phase === 'AWAITING_TRUCO_RESPONSE') {
    const pending = sim.pendingLevel ?? 1;
    const effFold = useSituationalModel
      ? pending === 1
        ? oppModel.simpleTrucoFoldRate
        : oppModel.escalatedTrucoFoldRate
      : oppModel.trucoFoldRate;
    const effBluff = useSituationalModel
      ? Math.max(
          sim.trickIndex === 0
            ? oppModel.earlyTrucoBluffRate
            : sim.trickIndex === 2
              ? oppModel.lateTrucoBluffRate
              : oppModel.observedTrucoBluffRate,
          oppModel.observedTrucoBluffRate * 0.95,
        )
      : oppModel.observedTrucoBluffRate;
    const foldBaseline = useSituationalModel && pending >= 2 ? 0.38 : 0.32;
    const foldBias = isOpp && useOppModel ? (effFold - foldBaseline) * 0.55 : 0;
    const bluffSticky = isOpp && useOppModel ? (effBluff - 0.16) * 0.18 : 0;
    const acceptReq = (pending === 1 ? 0.39 : pending === 2 ? 0.5 : 0.6) + foldBias - bluffSticky;
    const raiseReq = pending === 1 ? 0.72 : 0.84;
    const ownRaiseProb = !isOpp && specLevel >= 7 ? 0.88 : !isOpp && specLevel === 6 ? 0.55 : 0.45;

    if (pot >= raiseReq && rng() < ownRaiseProb) {
      for (const a of legal) {
        if (a.kind === 'CALL_TRUCO') return a;
      }
    }
    if (
      pot >= acceptReq ||
      (isOpp && useOppModel && rng() < effBluff * 0.25) ||
      (!isOpp && useOppModel && effBluff >= 0.3 && pot >= acceptReq - 0.1)
    ) {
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
  const oppMatchUrgency = !isOpp && oppScore >= targetScore - 1;
  for (const a of legal) {
    if (a.kind === 'CALL_TRUCO') {
      if (oppMatchUrgency && (sim.trickIndex >= 1 || pot >= 0.35) && rng() < 0.85) {
        return a;
      }
      const callTh = a.level === 1 ? 0.58 : a.level === 2 ? 0.68 : 0.76;
      const sitBluff = useSituationalModel
        ? Math.max(
            sim.trickIndex === 0
              ? oppModel.earlyTrucoBluffRate
              : sim.trickIndex === 2
                ? oppModel.lateTrucoBluffRate
                : oppModel.observedTrucoBluffRate,
            oppModel.observedTrucoBluffRate * 0.95,
          )
        : oppModel.observedTrucoBluffRate;
      const induceLift =
        isOpp && useSituationalModel && sim.trickIndex >= 1 && a.level === 1
          ? (oppModel.inducedTrucoRate - 0.34) * 0.45
          : 0;
      const ownLateCallProb =
        specLevel >= 7 && sim.trickIndex >= 1
          ? pot >= 0.85
            ? 0.95
            : 0.82
          : specLevel === 6 && sim.trickIndex >= 1
            ? 0.56
            : 0.38;
      const callProb =
        isOpp && useOppModel
          ? clamp(0.35 + (oppModel.trucoCallRate - 0.38) * 0.45 + sitBluff * 0.25 + induceLift, 0.18, 0.78)
          : ownLateCallProb;
      if (pot >= callTh && rng() < callProb) {
        return a;
      }
      const oppBluffP = useOppModel
        ? clamp(sitBluff * 0.45 + Math.max(0, oppModel.trucoCallRate - 0.5) * 0.35, 0.04, 0.55)
        : 0.06;
      if (isOpp && pot < 0.36 && rng() < oppBluffP) {
        return a;
      }
    }
  }

  void myScore;
  const cardIdx = chooseRolloutCard(sim, seatId, specLevel);
  for (const a of legal) {
    if (a.kind === 'PLAY' && a.cardIdx === cardIdx) return a;
  }
  return legal[0]!;
}

/**
 * Returns the tactically preferred card index for Trick 0 (Pie) economy / tactical parda
 * when two cards tie within Monte Carlo noise.
 */
function identifyTrick0TacticalCardIdx(obs: PlayerObservation): number | null {
  if (obs.trickIndex !== 0 || obs.phase !== 'PLAYING' || obs.myHand.length < 2) {
    return null;
  }
  const curTrick = obs.tricks[0];
  if (!curTrick) return null;
  const oppPlay = curTrick.plays.find((p) => obs.seats[p.seatId]?.teamId !== obs.viewerTeamId);
  if (!oppPlay) return null;

  const oppStr = getTrucoStrength(oppPlay.card);
  const cards = obs.myHand
    .map((c) => ({ idx: cardIdToIndex(c.id), str: getTrucoStrength(c) }))
    .sort((a, b) => a.str - b.str);

  const exactTies = cards.filter((c) => c.str === oppStr);
  const strictWinners = cards.filter((c) => c.str > oppStr);

  if (exactTies.length > 0) {
    const tie = exactTies[0]!;
    let bestOther = 0;
    for (const c of cards) {
      if (c.idx !== tie.idx && c.str > bestOther) bestOther = c.str;
    }
    const minWinnerStr = strictWinners.length > 0 ? strictWinners[0]!.str : null;
    if (shouldPreferTacticalPardaInTrick0(oppStr, bestOther, minWinnerStr)) {
      return tie.idx;
    }
  }

  if (strictWinners.length > 0) {
    return strictWinners[0]!.idx;
  }

  return cards[0]!.idx;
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
  extraDeadCards?: readonly Card[],
): Action {
  const rootLegalEngine = obs.legalActions;
  if (rootLegalEngine.length === 1) {
    return rootLegalEngine[0]!;
  }

  const deadlineMs =
    deadlineOverrideMs !== undefined ? deadlineOverrideMs : spec.budgetMs;
  const safeDeadlineMs =
    spec.level >= 6 && Number.isFinite(deadlineMs) ? Math.max(18, deadlineMs - 6) : deadlineMs;
  const startTime = Number.isFinite(safeDeadlineMs) ? nowMs() : 0;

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
  const utilMode: UtilityMode = spec.usesExactEndgame ? 'dp_exact' : 'malas_buenas';
  const oppSeatId = obs.seats.find((s) => s.teamId !== myTeam)!.seatId;
  const oppAtMatchPoint = oppScore >= targetScore - 1;
  const blockerCtx = spec.usesBlockers ? computeBlockerContext(obs, extraDeadCards) : null;
  const myEffLookup =
    spec.level >= 7 && blockerCtx
      ? buildEffectiveStrengthLookup(blockerCtx.mySeenLo, blockerCtx.mySeenHi)
      : null;

  const pBefore =
    utilMode === 'dp_exact' ? getMatchWinProbability(myScore, oppScore, targetScore) : 0.5;
  const maxWin4 =
    utilMode === 'dp_exact'
      ? Math.min(targetScore, myScore + 4) >= targetScore
        ? 1.0
        : getMatchWinProbability(myScore + 4, oppScore, targetScore)
      : 0.5;
  const maxLoss4 =
    utilMode === 'dp_exact'
      ? Math.min(targetScore, oppScore + 4) >= targetScore
        ? 0.0
        : getMatchWinProbability(myScore, oppScore + 4, targetScore)
      : 0.5;
  const maxDpSpan = Math.max(0.08, Math.abs(maxWin4 - pBefore), Math.abs(pBefore - maxLoss4));

  // Dynamic utility normalizer for malas_buenas (avoids clamping in close games)
  const maxMalasBuenasDelta = Math.max(
    0.32,
    Math.abs(computeUtilityDelta(myScore, oppScore, 4, 0, targetScore, 'malas_buenas')),
    Math.abs(computeUtilityDelta(myScore, oppScore, 0, 4, targetScore, 'malas_buenas')),
  );

  const root = createNode('ROOT', null, myTeam);
  const legalBuf: FastAction[] = [];
  const sampledMap = new Map<SeatId, readonly number[]>();
  const ucbC = spec.level >= 7 ? 0.44 : spec.level === 6 ? 0.48 : spec.usesExactEndgame ? 0.55 : 0.85;

  for (let simIdx = 0; simIdx < simTarget; simIdx += 1) {
    if (Number.isFinite(safeDeadlineMs) && (simIdx & 15) === 15 && simIdx >= 31) {
      if (nowMs() - startTime >= safeDeadlineMs) {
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

      // Condition opponent betting decisions on their determinized private hand
      if (actingTeam !== myTeam && sim.phase === 'AWAITING_TRUCO_RESPONSE') {
        const oppResp = chooseRolloutAction(
          sim,
          legal,
          oppModel,
          spec.usesOpponentModel,
          spec.usesSituationalModel,
          spec.level,
          myEffLookup,
          myScore,
          oppScore,
          targetScore,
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
        const trucoOpt = candidates.find((a) => a.kind === 'CALL_TRUCO');
        if (trucoOpt) {
          const oppPot = estimateFastHandPotential(sim, sim.activeSeatId);
          const oppCallTh = trucoOpt.level === 1 ? 0.56 : trucoOpt.level === 2 ? 0.66 : 0.75;
          const treeSitBluff = spec.usesSituationalModel
            ? Math.max(
                sim.trickIndex === 0
                  ? oppModel.earlyTrucoBluffRate
                  : sim.trickIndex === 2
                    ? oppModel.lateTrucoBluffRate
                    : oppModel.observedTrucoBluffRate,
                oppModel.observedTrucoBluffRate * 0.95,
              )
            : oppModel.observedTrucoBluffRate;
          const treeInduce =
            spec.usesEvTraps && sim.trickIndex >= 1 && trucoOpt.level === 1
              ? (oppModel.inducedTrucoRate - 0.34) * 0.45
              : 0;
          const callProb = spec.usesOpponentModel
            ? clamp(0.45 + (oppModel.trucoCallRate - 0.38) * 0.5 + treeInduce, 0.2, 0.85)
            : 0.5;
          const oppBluff = spec.usesOpponentModel
            ? clamp(treeSitBluff * 0.5 + Math.max(0, oppModel.trucoCallRate - 0.5) * 0.4, 0.04, 0.55)
            : 0.04;
          if ((oppPot >= oppCallTh && rng() < callProb) || (oppPot < 0.36 && rng() < oppBluff)) {
            stepFastSim(sim, trucoOpt);
            continue;
          }
          candidates = candidates.filter((a) => a.kind !== 'CALL_TRUCO');
        }
      }
      if (candidates.length === 0) candidates = legal;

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
        break;
      }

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

    // Fast tactical rollout
    let rolloutSteps = 0;
    const simCopy = sim;
    while (simCopy.phase !== 'HAND_OVER' && rolloutSteps < 14) {
      rolloutSteps += 1;
      const legal = getFastLegalActions(simCopy, legalBuf);
      if (legal.length === 0) break;
      const rAct = chooseRolloutAction(
        simCopy,
        legal,
        oppModel,
        spec.usesOpponentModel,
        spec.usesSituationalModel,
        spec.level,
        myEffLookup,
        myScore,
        oppScore,
        targetScore,
        rng,
      );
      stepFastSim(simCopy, rAct);
    }

    let reward: number;
    if (utilMode === 'dp_exact') {
      const afterMy = Math.min(targetScore, myScore + simCopy.deltaMy);
      const afterOpp = Math.min(targetScore, oppScore + simCopy.deltaOpp);
      const pAfter =
        afterMy >= targetScore && afterOpp >= targetScore
          ? 0.5
          : afterMy >= targetScore
            ? 1.0
            : afterOpp >= targetScore
              ? 0.0
              : getMatchWinProbability(afterMy, afterOpp, targetScore);
      reward = Math.max(0, Math.min(1, 0.5 + 0.5 * ((pAfter - pBefore) / maxDpSpan)));
    } else {
      const utilDelta = computeUtilityDelta(
        myScore,
        oppScore,
        simCopy.deltaMy,
        simCopy.deltaOpp,
        targetScore,
        'malas_buenas',
      );
      reward = Math.max(0, Math.min(1, 0.5 + 0.5 * (utilDelta / maxMalasBuenasDelta)));
    }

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

  interface ScoredRoot {
    readonly engineAction: Action;
    readonly ev: number;
    readonly visits: number;
  }

  const tacticalTrick0Idx = identifyTrick0TacticalCardIdx(obs);
  const myFirstWin = obs.tricks[0]?.winnerTeam === myTeam;
  const tiedFirstAsMano =
    obs.tricks[0]?.winnerTeam === 'TIE' && obs.manoSeatId === obs.viewerSeatId;

  // Determine probabilistic slow-play draw once per turn (L7 lets EV traps drive slow-play organically)
  const slowPlayProb =
    !spec.usesEvTraps &&
    obs.trickIndex === 0 &&
    obs.truco.level === 0 &&
    !oppAtMatchPoint &&
    handPotential >= 0.8
      ? clamp(
          profile.slowPlayBias *
            (spec.usesOpponentModel
              ? 0.35 + Math.max(0, oppModel.trucoCallRate - 0.35) * 1.4
              : 0.55),
          0.08,
          0.72,
        )
      : 0;
  const triggerSlowPlay = slowPlayProb > 0 && rng() < slowPlayProb;

  const rootFoldRate = spec.usesSituationalModel
    ? (obs.truco.pendingLevel ?? (obs.truco.level === 0 ? 1 : 2)) === 1
      ? oppModel.simpleTrucoFoldRate
      : oppModel.escalatedTrucoFoldRate
    : oppModel.trucoFoldRate;
  const rootBluffRate = spec.usesSituationalModel
    ? Math.max(
        obs.trickIndex === 0
          ? oppModel.earlyTrucoBluffRate
          : obs.trickIndex === 2
            ? oppModel.lateTrucoBluffRate
            : oppModel.observedTrucoBluffRate,
        oppModel.observedTrucoBluffRate * 0.95,
      )
    : oppModel.observedTrucoBluffRate;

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

    if (fastAct.kind === 'PLAY' && tacticalTrick0Idx !== null && fastAct.cardIdx === tacticalTrick0Idx) {
      // Clear Monte Carlo ties in favor of strict minimal winner / tactical parda (> softmax band)
      const tieBias = spec.level >= 7 ? 0.012 : spec.level === 6 ? 0.014 : 0.025;
      ev += tieBias;
    } else if (fastAct.kind === 'CALL_TRUCO') {
      ev += (profile.aggression - 1) * 0.05 - profile.callThresholdShift * 0.22;

      if (oppAtMatchPoint) {
        // Rival at match point: pressing Truco is mathematically dominant freeroll
        ev += 0.025;
      } else if (triggerSlowPlay) {
        const slowScale = spec.usesExactEndgame ? 0.026 : 0.022;
        ev -= slowScale;
      } else if (
        spec.usesEvTraps &&
        obs.trickIndex === 0 &&
        obs.truco.level === 0 &&
        handPotential >= 0.86
      ) {
        // Monster hands in Trick 0 gently prefer reaching L7's deep Trick-2 exact solver
        ev -= 0.012;
      }

      if (handPotential < 0.44 && !oppAtMatchPoint) {
        const hasLeverage =
          obs.trickIndex >= 1 && (myFirstWin || tiedFirstAsMano || handPotential >= 0.28);
        if (profile.bluffRate < 0.5) {
          ev -= 0.09;
        } else if (profile.bluffRate > 1.2) {
          const bluffFireProb = Math.min(
            0.4,
            spec.baseBluffRate * profile.bluffRate * (hasLeverage ? 1.25 : 0.75),
          );
          if (rng() < bluffFireProb) {
            ev += 0.09;
          }
        } else if (spec.id === 'dificil') {
          if (rng() < spec.baseBluffRate * (hasLeverage ? 0.42 : 0.3)) {
            ev += 0.035;
          }
        } else if (spec.usesBlockers && blockerCtx) {
          // L6/L7: blocker-calibrated semi-bluff (never overrides huge EV deficits on trash hands)
          const foldEdge = spec.usesOpponentModel
            ? rootFoldRate - (spec.usesSituationalModel && fastAct.level >= 2 ? 0.38 : 0.33)
            : 0;
          const blockerScore = blockerCtx.blockerPressureScore;
          if (foldEdge > 0 && hasLeverage && blockerScore >= 0.2) {
            ev += clamp(blockerScore * 0.01 + foldEdge * 0.045, 0, 0.014);
          } else if (blockerScore >= 0.34 && hasLeverage && rng() < 0.14) {
            ev += 0.012;
          } else if (blockerScore < 0.12 && foldEdge < 0) {
            ev -= 0.008;
          }
        } else {
          // L5: semi-bluff coherently when OpponentModel shows fold equity and we have leverage
          const foldEdge = spec.usesOpponentModel ? oppModel.trucoFoldRate - 0.33 : 0;
          if (foldEdge > 0 && hasLeverage && rng() < spec.baseBluffRate * (0.4 + foldEdge)) {
            ev += 0.025 + foldEdge * 0.08;
          }
        }
      }
    } else if (fastAct.kind === 'ACCEPT_TRUCO') {
      ev -= profile.callThresholdShift * 0.16;
      if (
        spec.usesOpponentModel &&
        (rootBluffRate >= 0.28 || oppModel.trucoCallRate >= 0.55)
      ) {
        const mdfBoost = clamp(
          Math.max(0, rootBluffRate - 0.24) * 0.1 +
            Math.max(0, oppModel.trucoCallRate - 0.5) * 0.06,
          0,
          0.06,
        );
        ev += mdfBoost;
      }
      if (spec.usesBlockers && blockerCtx && blockerCtx.blockerPressureScore >= 0.24) {
        ev += clamp((blockerCtx.blockerPressureScore - 0.2) * 0.012, 0, 0.006);
      }
    } else if (fastAct.kind === 'MAZO') {
      ev -= 0.015;
    }

    scored.push({ engineAction: engineAct, ev, visits });
  }

  if (scored.length === 0) {
    return rootLegalEngine[0]!;
  }

  scored.sort((a, b) => b.ev - a.ev || b.visits - a.visits);
  const bestEv = scored[0]!.ev;

  const band = spec.level >= 7 ? 0.002 : spec.level === 6 ? 0.003 : spec.usesExactEndgame ? 0.004 : 0.02;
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
