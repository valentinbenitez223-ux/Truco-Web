import {
  Action,
  calculateFaltaEnvidoPoints,
  EnvidoCall,
  getAllowedEnvidoRaises,
  getEnvidoChainSpec,
  getFlorAcceptPoints,
  getFlorAchicoPoints,
  PlayerObservation,
} from '../engine/index.js';
import { BeliefDistribution } from './belief-tracker.js';
import { getHandTable } from './hand-table.js';
import { OpponentModelStats } from './opponent-model.js';
import { computeUtilityDelta, UtilityMode } from './score-utility.js';
import { DifficultyId, PersonalityProfile } from './types.js';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

function buildEnvidoDistribution(belief: BeliefDistribution): Float64Array {
  const table = getHandTable();
  const dist = new Float64Array(34);
  for (let i = 0; i < belief.count; i += 1) {
    const env = table.envidoScore[belief.handIndices[i]!]!;
    dist[env] = dist[env]! + belief.weights[i]!;
  }
  return dist;
}

function envidoCallAction(call: EnvidoCall, seatId: number): Action {
  switch (call) {
    case 'ENVIDO':
      return { type: 'CALL_ENVIDO', seatId };
    case 'REAL_ENVIDO':
      return { type: 'CALL_REAL_ENVIDO', seatId };
    case 'FALTA_ENVIDO':
      return { type: 'CALL_FALTA_ENVIDO', seatId };
  }
}

interface OppEnvidoPolicy {
  readonly pFold: number;
  readonly pAccept: number;
  readonly raiseProbs: readonly { readonly call: EnvidoCall; readonly prob: number }[];
}

/**
 * Estimates opponent's response probabilities given their hypothetical Envido score `s`
 * and the current chain, calibrated by OpponentModel.
 */
function getOpponentEnvidoResponsePolicy(
  oppScore: number,
  chain: readonly EnvidoCall[],
  oppIsMano: boolean,
  oppModel: OpponentModelStats,
  oppTrailing: boolean,
  faltaPts: number,
): OppEnvidoPolicy {
  const spec = getEnvidoChainSpec(chain)!;
  const raises = getAllowedEnvidoRaises(chain);

  const manoBonus = oppIsMano ? 1.0 : 0.0;
  const effectiveScore = oppScore + manoBonus;

  const isFalta = spec.wantPoints === 'FALTA';
  const stakeCenter = isFalta
    ? faltaPts >= 15
      ? 28.2
      : faltaPts >= 6
        ? 27.5
        : 26.5
    : spec.wantPoints >= 5
      ? 27.2
      : spec.wantPoints >= 3
        ? 25.8
        : 24.4;

  // Fold adjustment from opponent's observed fold rate around neutral 0.36
  const foldShift = isFalta
    ? clamp((oppModel.envidoFoldRate - 0.36) * 2.0, -1.0, 0.8)
    : clamp((oppModel.envidoFoldRate - 0.36) * 3.5, -1.6, 1.4);
  const trailingAgg = oppTrailing ? oppModel.trailingAggression : 1.0;

  let pFold = 1 - sigmoid((effectiveScore - (stakeCenter + foldShift)) * 1.35);
  // Sticky or bluffy opponents fold slightly less
  pFold = clamp(pFold * (1 - oppModel.observedBluffRate * 0.2), 0.02, 0.97);

  const stayProb = 1 - pFold;
  const raiseWeights: { call: EnvidoCall; prob: number }[] = [];
  let totalRaise = 0;

  for (const r of raises) {
    const raiseCenter = r === 'FALTA_ENVIDO' ? 31.2 : r === 'REAL_ENVIDO' ? 29.2 : 27.5;
    const baseRaise = sigmoid((effectiveScore - raiseCenter) * 1.1) * 0.6 * trailingAgg;
    const bluffRaise =
      oppScore <= 22 ? oppModel.observedBluffRate * 0.12 * (r === 'ENVIDO' ? 1 : 0.35) : 0;
    const pR = clamp(baseRaise + bluffRaise, 0.0, 0.7);
    raiseWeights.push({ call: r, prob: pR });
    totalRaise += pR;
  }

  let pAccept = stayProb;
  if (totalRaise > 0) {
    const cap = Math.min(0.75, totalRaise);
    const scale = cap / totalRaise;
    let usedRaise = 0;
    for (let i = 0; i < raiseWeights.length; i += 1) {
      const scaled = stayProb * raiseWeights[i]!.prob * scale;
      raiseWeights[i] = { call: raiseWeights[i]!.call, prob: scaled };
      usedRaise += scaled;
    }
    pAccept = Math.max(0, stayProb - usedRaise);
  }

  return { pFold, pAccept, raiseProbs: raiseWeights };
}

/**
 * Exact Expectimax solver over all 11 canonical ASART Envido chains for L5 (Maestro),
 * and clean 1-step analytical solver for L4 (Baqueano).
 */
export function solveEnvidoDecision(
  obs: PlayerObservation,
  myEnvScore: number,
  belief: BeliefDistribution,
  oppModel: OpponentModelStats,
  difficulty: DifficultyId,
  profile: PersonalityProfile,
  rng: () => number,
): Action | null {
  const legal = obs.legalActions;
  const myTeam = obs.viewerTeamId;
  const oppTeam = myTeam === 0 ? 1 : 0;
  const myScore = obs.teams[myTeam].score;
  const oppScore = obs.teams[oppTeam].score;
  const targetScore = obs.config.targetScore;
  const iAmMano = obs.manoSeatId === obs.viewerSeatId;
  const utilMode: UtilityMode = difficulty === 'experto' ? 'dp_exact' : 'malas_buenas';
  const envDist = buildEnvidoDistribution(belief);
  const scoresTuple: readonly [number, number] = [obs.teams[0].score, obs.teams[1].score];
  const faltaPts = calculateFaltaEnvidoPoints(scoresTuple, obs.config);
  const oppTrailing = oppScore + 3 <= myScore;

  // L4 (dificil): 1-step analytical EV over BeliefTracker + malas_buenas (no multi-step Expectimax)
  if (difficulty !== 'experto') {
    const winProb = belief.getEnvidoWinProb(myEnvScore, iAmMano);
    const shift = profile.callThresholdShift;
    const find = (type: Action['type']): Action | undefined => legal.find((a) => a.type === type);

    if (obs.phase === 'AWAITING_ENVIDO_RESPONSE') {
      const spec = getEnvidoChainSpec(obs.envido.chain)!;
      const wantPts = spec.wantPoints === 'FALTA' ? faltaPts : spec.wantPoints;
      const evAccept =
        winProb * computeUtilityDelta(myScore, oppScore, wantPts, 0, targetScore, 'malas_buenas') +
        (1 - winProb) * computeUtilityDelta(myScore, oppScore, 0, wantPts, targetScore, 'malas_buenas');
      const evReject = computeUtilityDelta(
        myScore,
        oppScore,
        0,
        spec.declinePoints,
        targetScore,
        'malas_buenas',
      );
      const callBias = -shift * 0.05;

      if (winProb >= 0.92 + shift && find('CALL_FALTA_ENVIDO') && rng() < 0.45 * profile.aggression) {
        return find('CALL_FALTA_ENVIDO')!;
      }
      if (winProb >= 0.8 + shift && find('CALL_REAL_ENVIDO') && rng() < 0.55 * profile.aggression) {
        return find('CALL_REAL_ENVIDO')!;
      }
      if (winProb >= 0.74 + shift && find('CALL_ENVIDO') && rng() < 0.6 * profile.aggression) {
        return find('CALL_ENVIDO')!;
      }
      if (
        myEnvScore <= 22 &&
        profile.bluffRate > 1.25 &&
        find('CALL_ENVIDO') &&
        rng() < 0.16 * profile.bluffRate
      ) {
        return find('CALL_ENVIDO')!;
      }
      return evAccept + callBias >= evReject
        ? find('ACCEPT_ENVIDO') ?? legal[0]!
        : find('REJECT_ENVIDO') ?? legal[0]!;
    }

    // L4 opening Envido
    if (winProb >= 0.92 && find('CALL_FALTA_ENVIDO') && myScore < oppScore - 4 && rng() < 0.4) {
      return find('CALL_FALTA_ENVIDO')!;
    }
    if (winProb >= 0.8 + shift && find('CALL_REAL_ENVIDO') && rng() < 0.45 * profile.aggression) {
      return find('CALL_REAL_ENVIDO')!;
    }
    if (winProb >= 0.54 + shift && find('CALL_ENVIDO') && rng() < 0.82 * Math.min(1.2, profile.aggression)) {
      return find('CALL_ENVIDO')!;
    }
    if (
      myEnvScore <= 22 &&
      find('CALL_ENVIDO') &&
      profile.bluffRate >= 0.85 &&
      rng() < (profile.bluffRate > 1.25 ? 0.16 * profile.bluffRate : 0.06 * profile.bluffRate)
    ) {
      return find('CALL_ENVIDO')!;
    }
    return null;
  }

  const evalShowdown = (points: number, dist: Float64Array): number => {
    let ev = 0;
    let totalW = 0;
    for (let s = 0; s <= 33; s += 1) {
      const w = dist[s]!;
      if (w <= 0) continue;
      totalW += w;
      const win = myEnvScore > s || (myEnvScore === s && iAmMano);
      ev +=
        w *
        (win
          ? computeUtilityDelta(myScore, oppScore, points, 0, targetScore, utilMode)
          : computeUtilityDelta(myScore, oppScore, 0, points, targetScore, utilMode));
    }
    return totalW > 0 ? ev / totalW : 0;
  };

  // Recursive Expectimax on opponent's turn after we bid `chain`
  const evalAfterMyCall = (
    chain: readonly EnvidoCall[],
    dist: Float64Array,
    depth: number,
  ): number => {
    const spec = getEnvidoChainSpec(chain)!;
    const wantPts = spec.wantPoints === 'FALTA' ? faltaPts : spec.wantPoints;
    const declinePts = spec.declinePoints;

    let totalW = 0;
    let foldMass = 0;
    let acceptMass = 0;
    const acceptDist = new Float64Array(34);
    const raiseMassMap = new Map<EnvidoCall, number>();
    const raiseDists = new Map<EnvidoCall, Float64Array>();

    for (let s = 0; s <= 33; s += 1) {
      const w = dist[s]!;
      if (w <= 1e-9) continue;
      totalW += w;

      const pol = getOpponentEnvidoResponsePolicy(
        s,
        chain,
        !iAmMano,
        oppModel,
        oppTrailing,
        faltaPts,
      );
      foldMass += w * pol.pFold;
      acceptMass += w * pol.pAccept;
      acceptDist[s] = w * pol.pAccept;

      for (const rp of pol.raiseProbs) {
        if (rp.prob <= 1e-9) continue;
        const m = w * rp.prob;
        raiseMassMap.set(rp.call, (raiseMassMap.get(rp.call) ?? 0) + m);
        let rd = raiseDists.get(rp.call);
        if (!rd) {
          rd = new Float64Array(34);
          raiseDists.set(rp.call, rd);
        }
        rd[s] = m;
      }
    }

    if (totalW <= 1e-9) {
      return evalShowdown(wantPts, dist);
    }

    let ev = (foldMass / totalW) * computeUtilityDelta(myScore, oppScore, declinePts, 0, targetScore, utilMode);
    if (acceptMass > 1e-9) {
      ev += (acceptMass / totalW) * evalShowdown(wantPts, acceptDist);
    }

    for (const [raiseCall, rMass] of raiseMassMap.entries()) {
      if (rMass <= 1e-9) continue;
      const rDist = raiseDists.get(raiseCall)!;
      const nextChain = [...chain, raiseCall];
      const respVal =
        difficulty === 'experto' && depth < 4
          ? evalMyDecisionNode(nextChain, rDist, depth + 1)
          : evalMyAcceptOrRejectOnly(nextChain, rDist);
      ev += (rMass / totalW) * respVal;
    }

    return ev;
  };

  const evalMyAcceptOrRejectOnly = (chain: readonly EnvidoCall[], dist: Float64Array): number => {
    const spec = getEnvidoChainSpec(chain)!;
    const wantPts = spec.wantPoints === 'FALTA' ? faltaPts : spec.wantPoints;
    const evAccept = evalShowdown(wantPts, dist);
    const evReject = computeUtilityDelta(myScore, oppScore, 0, spec.declinePoints, targetScore, utilMode);
    return Math.max(evAccept, evReject);
  };

  const evalMyDecisionNode = (
    chain: readonly EnvidoCall[],
    dist: Float64Array,
    depth: number,
  ): number => {
    const spec = getEnvidoChainSpec(chain)!;
    const wantPts = spec.wantPoints === 'FALTA' ? faltaPts : spec.wantPoints;
    let best = Math.max(
      evalShowdown(wantPts, dist),
      computeUtilityDelta(myScore, oppScore, 0, spec.declinePoints, targetScore, utilMode),
    );
    const raises = getAllowedEnvidoRaises(chain);
    for (const r of raises) {
      const nextChain = [...chain, r];
      const raiseEv = evalAfterMyCall(nextChain, dist, depth + 1);
      if (raiseEv > best) {
        best = raiseEv;
      }
    }
    return best;
  };

  // Variance discount on huge Falta pots when not trailing badly so L5 avoids 30-pt coin flips with <32
  const faltaVariancePenalty =
    faltaPts >= 10 && myScore >= oppScore - 5 && oppScore < targetScore - 4 && myEnvScore < 32
      ? 0.035
      : 0;

  // Phase 1: Responding to opponent's Envido call (L5 Expectimax)
  if (obs.phase === 'AWAITING_ENVIDO_RESPONSE') {
    const chain = obs.envido.chain;
    const spec = getEnvidoChainSpec(chain)!;
    const wantPts = spec.wantPoints === 'FALTA' ? faltaPts : spec.wantPoints;

    const evAccept = evalShowdown(wantPts, envDist);
    const evReject = computeUtilityDelta(myScore, oppScore, 0, spec.declinePoints, targetScore, utilMode);

    // Apply personality callThresholdShift properly scaled to dp_exact utility
    const callShiftBias = -profile.callThresholdShift * 0.025;
    let bestAction: Action =
      evAccept + callShiftBias >= evReject
        ? legal.find((a) => a.type === 'ACCEPT_ENVIDO')!
        : legal.find((a) => a.type === 'REJECT_ENVIDO')!;
    let bestValue = Math.max(evAccept + callShiftBias, evReject);

    const raises = getAllowedEnvidoRaises(chain);
    for (const r of raises) {
      const act = legal.find((a) => a.type === envidoCallAction(r, obs.viewerSeatId).type);
      if (!act) continue;
      // Never escalate to Real/Falta Envido with garbage unless opponent is at match point
      if (r === 'FALTA_ENVIDO' && myEnvScore < 28 && oppScore < targetScore - 4) continue;
      if (r === 'REAL_ENVIDO' && myEnvScore < 26) continue;
      if (r === 'ENVIDO' && myEnvScore < 24 && profile.bluffRate <= 1.25) continue;

      const nextChain = [...chain, r];
      let evRaise = evalAfterMyCall(nextChain, envDist, 1);

      if (r === 'FALTA_ENVIDO') {
        evRaise -= faltaVariancePenalty;
      }

      const aggBonus = (profile.aggression - 1) * 0.008;
      if (myEnvScore <= 22 && r === 'ENVIDO' && profile.bluffRate > 1.25 && rng() < 0.09 * profile.bluffRate) {
        evRaise += 0.018;
      } else {
        evRaise += aggBonus;
      }

      if (evRaise > bestValue) {
        bestValue = evRaise;
        bestAction = act;
      }
    }

    return bestAction;
  }

  // Phase 2: Opening Envido in PLAYING (trick 0) or interrupting Truco 1 in AWAITING_TRUCO_RESPONSE (L5 Expectimax)
  const callActions = legal.filter(
    (a) =>
      a.type === 'CALL_ENVIDO' ||
      a.type === 'CALL_REAL_ENVIDO' ||
      a.type === 'CALL_FALTA_ENVIDO',
  );
  if (callActions.length === 0) {
    return null;
  }

  let bestCall: Action | null = null;
  let bestCallEv = 0;

  // Mixed/polarized bluff frequency for weak Envido (< 24 Mano, < 25 Pie) to avoid exploitable 100% bluffing
  const valueFloor = iAmMano ? 24 : 25;
  const isWeakEnvido = myEnvScore < valueFloor;
  const allowWeakBluff =
    isWeakEnvido &&
    oppModel.envidoFoldRate >= 0.36 &&
    rng() <
      (profile.bluffRate > 1.25
        ? 0.16 * profile.bluffRate
        : profile.bluffRate >= 0.85
          ? (iAmMano && myEnvScore >= 20 ? 0.08 : 0.02) * profile.bluffRate
          : 0.01);

  for (const act of callActions) {
    const call: EnvidoCall =
      act.type === 'CALL_ENVIDO'
        ? 'ENVIDO'
        : act.type === 'CALL_REAL_ENVIDO'
          ? 'REAL_ENVIDO'
          : 'FALTA_ENVIDO';

    if (call === 'FALTA_ENVIDO' && myEnvScore < 29 && oppScore < targetScore - 4) continue;
    if (call === 'REAL_ENVIDO' && myEnvScore < 27) continue;
    if (call === 'ENVIDO' && isWeakEnvido && !allowWeakBluff) continue;

    let ev = evalAfterMyCall([call], envDist, 1);

    if (call === 'FALTA_ENVIDO') {
      ev -= faltaVariancePenalty;
    }

    if (isWeakEnvido && allowWeakBluff && call === 'ENVIDO') {
      ev = Math.max(ev, 0.012);
    }

    // Personality aggression adjustment scaled to dp_exact
    ev += (profile.aggression - 1) * 0.006 - profile.callThresholdShift * 0.02;

    if (ev > bestCallEv) {
      bestCallEv = ev;
      bestCall = act;
    }
  }

  // Require positive utility threshold to initiate Envido (especially when interrupting Truco)
  const minThreshold = obs.phase === 'AWAITING_TRUCO_RESPONSE' ? 0.005 : 0.002;
  if (bestCall && bestCallEv > minThreshold) {
    return bestCall;
  }

  return null;
}

/**
 * Exact analytical Flor / Contraflor / Contraflor al Resto decision for L4 & L5.
 */
export function solveFlorDecision(
  obs: PlayerObservation,
  myFlorScore: number,
  belief: BeliefDistribution,
  difficulty: DifficultyId,
  profile: PersonalityProfile,
): Action {
  const legal = obs.legalActions;
  const find = (type: Action['type']): Action | undefined => legal.find((a) => a.type === type);

  const florDecl = find('DECLARE_FLOR');
  if (florDecl) return florDecl;

  const myTeam = obs.viewerTeamId;
  const oppTeam = myTeam === 0 ? 1 : 0;
  const myScore = obs.teams[myTeam].score;
  const oppScore = obs.teams[oppTeam].score;
  const targetScore = obs.config.targetScore;
  const iAmMano = obs.manoSeatId === obs.viewerSeatId;
  const utilMode: UtilityMode = difficulty === 'experto' ? 'dp_exact' : 'malas_buenas';

  const winProb = belief.getFlorWinProb(myFlorScore, iAmMano);
  const level = obs.flor.level === 'NONE' ? 'FLOR' : obs.flor.level;
  const scoresTuple: readonly [number, number] = [obs.teams[0].score, obs.teams[1].score];
  const acceptPts = getFlorAcceptPoints(level, Math.max(2, obs.flor.declaredSeatIds.length + 1), scoresTuple, obs.config);
  const achicoPts = getFlorAchicoPoints(level, obs.flor.cameFromContraflor);

  const evAccept =
    winProb * computeUtilityDelta(myScore, oppScore, acceptPts, 0, targetScore, utilMode) +
    (1 - winProb) * computeUtilityDelta(myScore, oppScore, 0, acceptPts, targetScore, utilMode);
  const evAchico = computeUtilityDelta(myScore, oppScore, 0, achicoPts, targetScore, utilMode);

  let bestAction =
    evAccept - profile.callThresholdShift * 0.06 >= evAchico
      ? find('CON_FLOR_QUIERO') ?? legal[0]!
      : find('CON_FLOR_ME_ACHICO') ?? find('CON_FLOR_QUIERO') ?? legal[0]!;
  let bestEv = Math.max(evAccept - profile.callThresholdShift * 0.06, evAchico);

  const contra = find('CONTRAFLOR');
  if (contra) {
    const cfPts = 6;
    const pOppFold = clamp(0.32 * (1 - (winProb - 0.5)), 0.1, 0.55);
    const evCf =
      pOppFold * computeUtilityDelta(myScore, oppScore, 4, 0, targetScore, utilMode) +
      (1 - pOppFold) *
        (winProb * computeUtilityDelta(myScore, oppScore, cfPts, 0, targetScore, utilMode) +
          (1 - winProb) * computeUtilityDelta(myScore, oppScore, 0, cfPts, targetScore, utilMode));
    if (evCf + (profile.aggression - 1) * 0.015 > bestEv) {
      bestEv = evCf;
      bestAction = contra;
    }
  }

  const resto = find('CONTRAFLOR_RESTO');
  if (resto) {
    const restoPts = calculateFaltaEnvidoPoints(scoresTuple, obs.config);
    const pOppFold = 0.42;
    const achicoR = getFlorAchicoPoints('CONTRAFLOR_RESTO', obs.flor.level === 'CONTRAFLOR');
    const evResto =
      pOppFold * computeUtilityDelta(myScore, oppScore, achicoR, 0, targetScore, utilMode) +
      (1 - pOppFold) *
        (winProb * computeUtilityDelta(myScore, oppScore, restoPts, 0, targetScore, utilMode) +
          (1 - winProb) * computeUtilityDelta(myScore, oppScore, 0, restoPts, targetScore, utilMode));
    if (evResto + (profile.aggression - 1) * 0.01 > bestEv) {
      bestAction = resto;
    }
  }

  return bestAction;
}
