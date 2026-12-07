import {
  Action,
  Card,
  getDeclinedTrucoPoints,
  getHandStake,
  getTrucoStrength,
  PlayerObservation,
  TeamId,
  TrickOutcome,
  TrucoLevel,
} from '../engine/index.ts';
import { BeliefDistribution } from './belief-tracker.ts';
import {
  buildEffectiveStrengthLookup,
  computeBlockerContext,
} from './blockers.ts';
import { CARD_RANK, CARD_STRENGTH, cardIdToIndex } from './hand-table.ts';
import { OpponentModelStats } from './opponent-model.ts';
import { computeUtilityDelta } from './score-utility.ts';
import { PersonalityProfile } from './types.ts';

export interface EndgameSolverOptions {
  readonly maxExactTrick2Hands?: number;
  readonly representativeTrick2Hands?: number;
  readonly useBlockers?: boolean;
  readonly useEvTraps?: boolean;
  readonly useSituationalModel?: boolean;
  readonly extraDeadCards?: readonly Card[];
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

interface UtilityTables {
  readonly uWin: readonly [number, number, number, number, number];
  readonly uLoss: readonly [number, number, number, number, number];
}

function buildUtilityTables(
  myScore: number,
  oppScore: number,
  targetScore: 15 | 30,
): UtilityTables {
  const uWin: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  const uLoss: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  for (let pts = 1; pts <= 4; pts += 1) {
    uWin[pts] = computeUtilityDelta(myScore, oppScore, pts, 0, targetScore, 'dp_exact');
    uLoss[pts] = computeUtilityDelta(myScore, oppScore, 0, pts, targetScore, 'dp_exact');
  }
  return { uWin, uLoss };
}

function resolvePairOutcome(myStr: number, oppStr: number, myTeam: TeamId, oppTeam: TeamId): TrickOutcome {
  if (myStr > oppStr) return myTeam;
  if (oppStr > myStr) return oppTeam;
  return 'TIE';
}

/**
 * Exact 3rd-trick (trickIndex === 2) solver for L5 (Maestro) over all <= 40 compatible
 * opponent hands in BeliefTracker, solving the Truco betting tree with ScoreUtility DP
 * and non-clairvoyant OpponentModel fold/bluff probabilities.
 */
export function solveThirdTrickExact(
  obs: PlayerObservation,
  belief: BeliefDistribution,
  oppModel: OpponentModelStats,
  profile: PersonalityProfile,
  options?: EndgameSolverOptions,
): Action | null {
  if (obs.trickIndex !== 2 || obs.seats.length !== 2 || obs.myHand.length !== 1) {
    return null;
  }

  const useBlockers = options?.useBlockers === true;
  const useSituational = options?.useSituationalModel === true;
  const blockerCtx = useBlockers ? computeBlockerContext(obs, options?.extraDeadCards) : null;
  const pubEff = blockerCtx
    ? buildEffectiveStrengthLookup(blockerCtx.publicSeenLo, blockerCtx.publicSeenHi)
    : null;
  const myEff = blockerCtx
    ? buildEffectiveStrengthLookup(blockerCtx.mySeenLo, blockerCtx.mySeenHi)
    : null;
  const effectiveTrucoBluffRate = useSituational
    ? Math.max(oppModel.lateTrucoBluffRate, oppModel.observedTrucoBluffRate * 0.95)
    : oppModel.observedTrucoBluffRate;

  const legal = obs.legalActions;
  const myTeam = obs.viewerTeamId;
  const oppTeam: TeamId = myTeam === 0 ? 1 : 0;
  const myScore = obs.teams[myTeam].score;
  const oppScore = obs.teams[oppTeam].score;
  const targetScore = obs.config.targetScore;
  const iAmMano = obs.manoSeatId === obs.viewerSeatId;

  const myCard = obs.myHand[0]!;
  const myStr = getTrucoStrength(myCard);
  const r0 = obs.tricks[0]?.winnerTeam;
  const winOnTie = r0 === myTeam || (r0 === 'TIE' && iAmMano);

  const curTrick = obs.tricks[2];
  const oppPlay = curTrick?.plays.find((p) => p.seatId !== obs.viewerSeatId);
  const myPlayAlready = curTrick?.plays.some((p) => p.seatId === obs.viewerSeatId) ?? false;

  const { uWin, uLoss } = buildUtilityTables(myScore, oppScore, targetScore);

  const evalShowdownForStake = (stake: number): number => {
    if (oppPlay) {
      const oppStr = getTrucoStrength(oppPlay.card);
      const iWin = myStr > oppStr || (myStr === oppStr && winOnTie);
      return iWin ? uWin[stake]! : uLoss[stake]!;
    }

    let ev = 0;
    for (let i = 0; i < belief.count; i += 1) {
      const h = belief.handIndices[i]!;
      const w = belief.weights[i]!;
      const rem = belief.extractRemainingCardIndices(h);
      const oppIdx = rem[0];
      const oppStr = oppIdx !== undefined ? CARD_STRENGTH[oppIdx]! : 7;
      const iWin = myStr > oppStr || (myStr === oppStr && winOnTie);
      ev += w * (iWin ? uWin[stake]! : uLoss[stake]!);
    }
    return ev;
  };

  const evalAfterMyTrucoCall = (pendingLevel: 1 | 2 | 3): number => {
    const declinePts = getDeclinedTrucoPoints(pendingLevel);
    const acceptStake = getHandStake(pendingLevel);
    const effFoldRate = useSituational
      ? pendingLevel === 1
        ? oppModel.simpleTrucoFoldRate
        : oppModel.escalatedTrucoFoldRate
      : oppModel.trucoFoldRate;
    const foldAdjust = (effFoldRate - (useSituational && pendingLevel >= 2 ? 0.38 : 0.32)) * 0.95;
    const bluffSticky = (effectiveTrucoBluffRate - 0.16) * 0.25;
    const matchPointStick = myScore >= targetScore - 1 ? -0.14 : 0;
    // Rival who ALREADY initiated Truco on this trick is far less likely to fold to a counter-raise
    const aggressorStick =
      obs.phase === 'AWAITING_TRUCO_RESPONSE' && effectiveTrucoBluffRate < 0.35 ? -0.16 : 0;
    const myEffStr = myEff ? myEff[myStr]! : (myStr - 1) / 13;

    const evalForOppStrength = (oppStr: number): number => {
      const iWin = myStr > oppStr || (myStr === oppStr && winOnTie);
      const oppWins = !iWin;

      let pOppFold: number;
      let pOppRaise = 0;
      if (myPlayAlready) {
        // Publicly face-up on Trick 3: opponent sees our card
        pOppFold = oppWins ? 0.02 : 0.96;
        if (oppWins && pendingLevel < 3) {
          pOppRaise = 0.85;
        }
      } else {
        // Strict non-clairvoyance: depends ONLY on oppStr, public state, and oppModel
        const estStrength = pubEff
          ? 0.65 * pubEff[oppStr]! + 0.35 * ((oppStr - 1) / 13)
          : (oppStr - 1) / 13;
        const tiePenalty = winOnTie ? 0.04 : -0.04;
        const center = (pendingLevel === 1 ? 0.36 : pendingLevel === 2 ? 0.5 : 0.63) + tiePenalty;
        pOppFold = clamp(
          1 -
            sigmoid((estStrength - center) * 5.8) +
            foldAdjust -
            bluffSticky +
            matchPointStick +
            aggressorStick,
          0.02,
          0.95,
        );
        if (pendingLevel < 3 && estStrength > center + 0.22) {
          pOppRaise =
            clamp(
              (estStrength - center) * 0.85 + effectiveTrucoBluffRate * 0.15,
              0,
              0.58,
            ) *
            (1 - pOppFold);
        }
      }

      const pOppAccept = Math.max(0, 1 - pOppFold - pOppRaise);
      const showdownVal = iWin ? uWin[acceptStake]! : uLoss[acceptStake]!;

      let ev = pOppFold * uWin[declinePts]! + pOppAccept * showdownVal;
      if (pOppRaise > 0 && pendingLevel < 3) {
        const nextLevel = (pendingLevel + 1) as 2 | 3;
        const nextStake = getHandStake(nextLevel);
        const myAcceptNext = iWin ? uWin[nextStake]! : uLoss[nextStake]!;
        const myRejectNext = uLoss[getDeclinedTrucoPoints(nextLevel)]!;
        let myRespVal = Math.max(myAcceptNext, myRejectNext);
        if (useBlockers && nextLevel === 2 && myEffStr >= 0.9) {
          // Non-clairvoyant counter-raise to Vale 4 when holding effective monster
          const v4Stake = getHandStake(3);
          const oppFoldV4 = myPlayAlready ? (oppWins ? 0.04 : 0.9) : 0.26;
          const v4Val = oppFoldV4 * uWin[3]! + (1 - oppFoldV4) * (iWin ? uWin[v4Stake]! : uLoss[v4Stake]!);
          if (v4Val > myRespVal) {
            myRespVal = v4Val;
          }
        }
        ev += pOppRaise * myRespVal;
      }
      return ev;
    };

    if (oppPlay) {
      return evalForOppStrength(getTrucoStrength(oppPlay.card));
    }

    let totalEv = 0;
    for (let i = 0; i < belief.count; i += 1) {
      const h = belief.handIndices[i]!;
      const w = belief.weights[i]!;
      const rem = belief.extractRemainingCardIndices(h);
      const oppIdx = rem[0];
      const oppStr = oppIdx !== undefined ? CARD_STRENGTH[oppIdx]! : 7;
      totalEv += w * evalForOppStrength(oppStr);
    }
    return totalEv;
  };

  if (obs.phase === 'AWAITING_TRUCO_RESPONSE') {
    const pending = obs.truco.pendingLevel ?? 1;
    const acceptStake = getHandStake(pending);
    const rejectPts = getDeclinedTrucoPoints(pending);

    const evAccept = evalShowdownForStake(acceptStake);
    const evReject = uLoss[rejectPts]!;

    // MDF / Hero-Call defense against frequent bluffers, over-callers, and heavy blockers
    const bluffPressure = Math.max(0, effectiveTrucoBluffRate - 0.22);
    const freqPressure = Math.max(0, oppModel.trucoCallRate - 0.5);
    const blockerBoost =
      blockerCtx && (bluffPressure > 0 || freqPressure > 0)
        ? blockerCtx.blockerPressureScore * 0.008
        : 0;
    const heroCallBonus = clamp(
      bluffPressure * 0.075 + freqPressure * 0.045 + blockerBoost,
      0,
      useBlockers ? 0.05 : 0.045,
    );
    const acceptAdjusted = evAccept - profile.callThresholdShift * 0.03 + heroCallBonus;

    let bestAction: Action =
      acceptAdjusted >= evReject
        ? legal.find((a) => a.type === 'ACCEPT_TRUCO')!
        : legal.find((a) => a.type === 'REJECT_TRUCO')!;
    let bestEv = Math.max(acceptAdjusted, evReject);

    const raiseAct = legal.find(
      (a) => a.type === 'CALL_RETRUCO' || a.type === 'CALL_VALE_CUATRO',
    );
    if (raiseAct) {
      const nextLevel: 2 | 3 = raiseAct.type === 'CALL_RETRUCO' ? 2 : 3;
      const evRaise = evalAfterMyTrucoCall(nextLevel) + (profile.aggression - 1) * 0.008;
      if (evRaise > bestEv) {
        bestEv = evRaise;
        bestAction = raiseAct;
      }
    }

    return bestAction;
  }

  // PLAYING phase on trick 3
  const playAct = legal.find((a) => a.type === 'PLAY_CARD');
  if (!playAct) return null;

  const currentStake = getHandStake(obs.truco.level);
  let bestAction: Action = playAct;
  let bestEv = evalShowdownForStake(currentStake);

  const trucoCall = legal.find(
    (a) =>
      a.type === 'CALL_TRUCO' || a.type === 'CALL_RETRUCO' || a.type === 'CALL_VALE_CUATRO',
  );
  if (trucoCall) {
    const targetLevel: 1 | 2 | 3 =
      trucoCall.type === 'CALL_TRUCO' ? 1 : trucoCall.type === 'CALL_RETRUCO' ? 2 : 3;
    const matchPointUrgency = oppScore >= targetScore - 1 ? 0.01 : 0;
    const evCall =
      evalAfterMyTrucoCall(targetLevel) + (profile.aggression - 1) * 0.008 + matchPointUrgency;
    if (evCall > bestEv) {
      bestEv = evCall;
      bestAction = trucoCall;
    }
  }

  const mazoAct = legal.find((a) => a.type === 'GO_TO_MAZO');
  if (mazoAct) {
    const evMazo = uLoss[currentStake]!;
    if (evMazo > bestEv + 0.001) {
      bestAction = mazoAct;
    }
  }

  return bestAction;
}

/**
 * Exact 2nd-trick Expectimax solver for L5 (Maestro) over all <= 180 posterior hands
 * (or 120 deterministic quantile-stratified representative hands when belief.count > 180).
 * Models rational Trick 2 + Trick 3 card play and non-clairvoyant Truco betting.
 */
export function solveSecondTrickExact(
  obs: PlayerObservation,
  belief: BeliefDistribution,
  oppModel: OpponentModelStats,
  profile: PersonalityProfile,
  options?: EndgameSolverOptions,
): Action | null {
  if (obs.trickIndex !== 1 || obs.seats.length !== 2 || obs.myHand.length === 0) {
    return null;
  }

  const useBlockers = options?.useBlockers === true;
  const useEvTraps = options?.useEvTraps === true;
  const useSituational = options?.useSituationalModel === true;
  const exactCap = options?.maxExactTrick2Hands ?? 180;
  const repCap = options?.representativeTrick2Hands ?? 120;
  const blockerCtx = useBlockers ? computeBlockerContext(obs, options?.extraDeadCards) : null;
  const pubEff = blockerCtx
    ? buildEffectiveStrengthLookup(blockerCtx.publicSeenLo, blockerCtx.publicSeenHi)
    : null;
  const myEff = blockerCtx
    ? buildEffectiveStrengthLookup(blockerCtx.mySeenLo, blockerCtx.mySeenHi)
    : null;

  const legal = obs.legalActions;
  const myTeam = obs.viewerTeamId;
  const oppTeam: TeamId = myTeam === 0 ? 1 : 0;
  const myScore = obs.teams[myTeam].score;
  const oppScore = obs.teams[oppTeam].score;
  const targetScore = obs.config.targetScore;
  const iAmMano = obs.manoSeatId === obs.viewerSeatId;
  const r0: TrickOutcome = obs.tricks[0]?.winnerTeam ?? 'TIE';
  const winOnTieT3 = r0 === myTeam || (r0 === 'TIE' && iAmMano);
  const allowFourInThird = obs.config.allowTrucoOnFourInThird;

  const curTrick = obs.tricks[1];
  const oppPlayT2 = curTrick?.plays.find((p) => p.seatId !== obs.viewerSeatId) ?? null;
  const myPlayT2 = curTrick?.plays.find((p) => p.seatId === obs.viewerSeatId) ?? null;

  const myCardIndices = obs.myHand.map((c) => cardIdToIndex(c.id));
  const { uWin, uLoss } = buildUtilityTables(myScore, oppScore, targetScore);

  // Extract representative posterior slice deterministically (zero RNG, full exactness <= exactCap)
  const slice = belief.count <= exactCap ? belief : belief.getRepresentativeHands(repCap);
  const hCount = slice.count;
  const hWeights = new Float64Array(hCount);
  const oppC0Str = new Uint8Array(hCount);
  const oppC1Str = new Uint8Array(hCount);
  const oppC0IsFour = new Uint8Array(hCount);
  const oppC1IsFour = new Uint8Array(hCount);

  const oppPlayT2Str = oppPlayT2 ? getTrucoStrength(oppPlayT2.card) : 0;

  for (let i = 0; i < hCount; i += 1) {
    hWeights[i] = slice.weights[i]!;
    const rem = belief.extractRemainingCardIndices(slice.handIndices[i]!);
    if (oppPlayT2 !== null) {
      // Opponent already played Trick 2; rem has only the Trick 3 card (or fallback 0)
      const cLast = rem[0] ?? 0;
      oppC0Str[i] = CARD_STRENGTH[cLast]!;
      oppC0IsFour[i] = CARD_RANK[cLast] === 4 ? 1 : 0;
      oppC1Str[i] = 0;
      oppC1IsFour[i] = 0;
    } else {
      const a = rem[0] ?? 0;
      const b = rem[1] ?? a;
      // Normalize so oppC0Str >= oppC1Str
      if (CARD_STRENGTH[a]! >= CARD_STRENGTH[b]!) {
        oppC0Str[i] = CARD_STRENGTH[a]!;
        oppC1Str[i] = CARD_STRENGTH[b]!;
        oppC0IsFour[i] = CARD_RANK[a] === 4 ? 1 : 0;
        oppC1IsFour[i] = CARD_RANK[b] === 4 ? 1 : 0;
      } else {
        oppC0Str[i] = CARD_STRENGTH[b]!;
        oppC1Str[i] = CARD_STRENGTH[a]!;
        oppC0IsFour[i] = CARD_RANK[b] === 4 ? 1 : 0;
        oppC1IsFour[i] = CARD_RANK[a] === 4 ? 1 : 0;
      }
    }
  }

  const bluffSticky = (oppModel.observedTrucoBluffRate - 0.16) * 0.3;
  const myMatchPointStick = myScore >= targetScore - 1 ? -0.12 : 0;

  /**
   * Evaluates Trick 3 expected utility for a pair of last cards given Truco state.
   * Avoids clairvoyant per-hypothesis self-raising (strategy fusion): we only add Truco
   * leverage when our card itself is genuinely strong or rival has high fold equity.
   */
  const evalTrick3Pair = (
    myLastStr: number,
    myLastIsFour: boolean,
    oppLastStr: number,
    oppLastIsFour: boolean,
    trucoLevel: TrucoLevel,
    quieroOwner: TeamId | null,
    _myLeadsT3: boolean,
  ): number => {
    const iWinT3 = myLastStr > oppLastStr || (myLastStr === oppLastStr && winOnTieT3);
    const curStake = getHandStake(trucoLevel);
    let ev = iWinT3 ? uWin[curStake]! : uLoss[curStake]!;

    const iCanRaise =
      (allowFourInThird || !myLastIsFour) &&
      (trucoLevel === 0 || (trucoLevel < 3 && quieroOwner === myTeam));
    const oppCanRaise =
      (allowFourInThird || !oppLastIsFour) &&
      (trucoLevel === 0 || (trucoLevel < 3 && quieroOwner === oppTeam));

    // Decide non-clairvoyantly whether our Trick 3 card itself merits pressing Truco
    const myEff3 = myEff ? myEff[myLastStr]! : (myLastStr - 1) / 13;
    const myValueRaise = useBlockers
      ? myLastStr >= (trucoLevel === 0 ? 9 : trucoLevel === 1 ? 11 : 13) ||
        myEff3 >= (trucoLevel === 0 ? 0.72 : trucoLevel === 1 ? 0.86 : 0.96)
      : myLastStr >= (trucoLevel === 0 ? 9 : trucoLevel === 1 ? 11 : 13);
    const effFold3Rate = useSituational
      ? trucoLevel === 0
        ? oppModel.simpleTrucoFoldRate
        : oppModel.escalatedTrucoFoldRate
      : oppModel.trucoFoldRate;
    const fold3Adjust = (effFold3Rate - (useSituational && trucoLevel >= 1 ? 0.38 : 0.32)) * 0.95;

    if (iCanRaise && myValueRaise) {
      const nextLvl = (trucoLevel + 1) as 1 | 2 | 3;
      const declPts = getDeclinedTrucoPoints(nextLvl);
      const accStake = getHandStake(nextLvl);
      const estOppT3 = pubEff
        ? 0.65 * pubEff[oppLastStr]! + 0.35 * ((oppLastStr - 1) / 13)
        : (oppLastStr - 1) / 13;
      const t3Center = nextLvl === 1 ? 0.36 : nextLvl === 2 ? 0.5 : 0.63;
      const pFold3 = clamp(
        1 - sigmoid((estOppT3 - t3Center) * 5.6) + fold3Adjust - bluffSticky + myMatchPointStick,
        0.02,
        0.95,
      );
      const sdNext = iWinT3 ? uWin[accStake]! : uLoss[accStake]!;
      ev = pFold3 * uWin[declPts]! + (1 - pFold3) * sdNext;
    } else if (oppCanRaise && oppLastStr >= (trucoLevel === 0 ? 10 : 12)) {
      const nextLvl = (trucoLevel + 1) as 1 | 2 | 3;
      const pCallT3 = oppLastStr >= 13 ? 0.72 : 0.42;
      const nextWin = iWinT3 ? uWin[getHandStake(nextLvl)]! : uLoss[getHandStake(nextLvl)]!;
      let evVsCall = Math.max(nextWin, uLoss[getDeclinedTrucoPoints(nextLvl)]!);
      if (useBlockers && nextLvl < 3 && (allowFourInThird || !myLastIsFour) && myEff3 >= 0.9) {
        const counterLvl = (nextLvl + 1) as 2 | 3;
        const counterWin = iWinT3
          ? uWin[getHandStake(counterLvl)]!
          : uLoss[getHandStake(counterLvl)]!;
        const oppFoldCounter = 0.24;
        const evCounter = oppFoldCounter * uWin[getDeclinedTrucoPoints(counterLvl)]! + (1 - oppFoldCounter) * counterWin;
        if (evCounter > evVsCall) {
          evVsCall = evCounter;
        }
      }
      ev = (1 - pCallT3) * ev + pCallT3 * Math.min(ev, evVsCall);
    }

    return ev;
  };

  /**
   * Resolves Trick 2 play (either after opponent already played on Trick 2, or leading
   * Trick 2 and simulating opponent's rational response from [oHigh, oLow]).
   */
  const evalPlayContinuationForHyp = (
    hypIdx: number,
    myPlayIdx: number,
    myOtherIdx: number | null,
    trucoLevel: TrucoLevel,
    quieroOwner: TeamId | null,
  ): number => {
    const myPlayStr = CARD_STRENGTH[myPlayIdx]!;
    const curStake = getHandStake(trucoLevel);
    const myLastStr = myOtherIdx !== null ? CARD_STRENGTH[myOtherIdx]! : 0;
    const myLastIsFour = myOtherIdx !== null ? CARD_RANK[myOtherIdx] === 4 : false;

    if (oppPlayT2 !== null) {
      const r1 = resolvePairOutcome(myPlayStr, oppPlayT2Str, myTeam, oppTeam);
      if (r0 === myTeam && (r1 === myTeam || r1 === 'TIE')) return uWin[curStake]!;
      if (r0 === oppTeam && (r1 === oppTeam || r1 === 'TIE')) return uLoss[curStake]!;
      if (r0 === 'TIE' && r1 !== 'TIE') return r1 === myTeam ? uWin[curStake]! : uLoss[curStake]!;

      // Hand goes to Trick 3
      const oppLastStr = oppC0Str[hypIdx]!;
      const oppLastIsFour = oppC0IsFour[hypIdx] === 1;
      const myLeadsT3 = r1 === myTeam || (r1 === 'TIE' && iAmMano);
      return evalTrick3Pair(
        myLastStr,
        myLastIsFour,
        oppLastStr,
        oppLastIsFour,
        trucoLevel,
        quieroOwner,
        myLeadsT3,
      );
    }

    // We lead myPlayIdx in Trick 2; opponent chooses rationally between oHigh (C0) and oLow (C1)
    const oHi = oppC0Str[hypIdx]!;
    const oLo = oppC1Str[hypIdx]!;
    const oHiFour = oppC0IsFour[hypIdx] === 1;
    const oLoFour = oppC1IsFour[hypIdx] === 1;

    let oppUsedHi = false;
    if (r0 === oppTeam) {
      // Opponent won Trick 1: tie or win wins immediately!
      if (oLo >= myPlayStr) oppUsedHi = false;
      else if (oHi >= myPlayStr) oppUsedHi = true;
      else oppUsedHi = false; // losing both: throw weak oLo, keep oHi for Trick 3
    } else if (r0 === 'TIE') {
      // Trick 1 tied: minimal strict winner, else tie, else weak
      if (oLo > myPlayStr) oppUsedHi = false;
      else if (oHi > myPlayStr) oppUsedHi = true;
      else if (oLo === myPlayStr) oppUsedHi = false;
      else if (oHi === myPlayStr) oppUsedHi = true;
      else oppUsedHi = false;
    } else {
      // r0 === myTeam: Opponent lost Trick 1 -> MUST strictly win Trick 2
      if (oLo > myPlayStr) oppUsedHi = false;
      else if (oHi > myPlayStr) oppUsedHi = true;
      else oppUsedHi = false; // loses Trick 2 and hand either way
    }

    const oppCardStr = oppUsedHi ? oHi : oLo;
    const oppLastStr = oppUsedHi ? oLo : oHi;
    const oppLastIsFour = oppUsedHi ? oLoFour : oHiFour;

    const r1 = resolvePairOutcome(myPlayStr, oppCardStr, myTeam, oppTeam);
    if (r0 === myTeam && (r1 === myTeam || r1 === 'TIE')) return uWin[curStake]!;
    if (r0 === oppTeam && (r1 === oppTeam || r1 === 'TIE')) return uLoss[curStake]!;
    if (r0 === 'TIE' && r1 !== 'TIE') return r1 === myTeam ? uWin[curStake]! : uLoss[curStake]!;

    const myLeadsT3 = r1 === myTeam || (r1 === 'TIE' && iAmMano);
    return evalTrick3Pair(
      myLastStr,
      myLastIsFour,
      oppLastStr,
      oppLastIsFour,
      trucoLevel,
      quieroOwner,
      myLeadsT3,
    );
  };

  /**
   * Evaluates opponent's non-clairvoyant betting response probabilities on Trick 2
   * given ONLY hypothesis `hypIdx`, public table state, and `oppModel`.
   */
  const getOppTrick2BetResponse = (
    hypIdx: number,
    pendingLevel: 1 | 2 | 3,
    overrideMyPubStr?: number | null,
    isCounterRaiseAfterOppInit = false,
  ): { readonly pFold: number; readonly pAccept: number; readonly pRaise: number } => {
    const oHi = oppC0Str[hypIdx]!;
    const oLo = oppC1Str[hypIdx]!;
    const effectiveMyPlayStr =
      overrideMyPubStr !== undefined
        ? overrideMyPubStr
        : myPlayT2
          ? getTrucoStrength(myPlayT2.card)
          : null;

    let oppPerceived: number;
    if (effectiveMyPlayStr !== null) {
      // Our Trick 2 card IS already publicly face-up on the table (opp can see it, but NOT our 3rd card)
      const myPubStr = effectiveMyPlayStr;
      const canBeatOrTie = oHi > myPubStr || (oHi === myPubStr && r0 !== myTeam);
      if (r0 === oppTeam) {
        if (oHi > myPubStr || oHi === myPubStr) {
          oppPerceived = 0.94;
        } else {
          oppPerceived = 0.22 + 0.45 * (pubEff ? pubEff[oHi]! : oHi / 14);
        }
      } else if (r0 === 'TIE') {
        const lRef = pubEff ? pubEff[oLo]! : oLo / 14;
        oppPerceived = oHi > myPubStr ? 0.95 : oHi === myPubStr ? 0.35 + 0.45 * lRef : 0.04;
      } else {
        // We won 1st; opp MUST strictly beat myPubStr in 2nd AND hold a 3rd card
        const hRef = pubEff ? pubEff[oHi]! : oHi / 14;
        const lRef = pubEff ? pubEff[oLo]! : oLo / 14;
        oppPerceived =
          oLo > myPubStr
            ? 0.35 + 0.45 * hRef
            : oHi > myPubStr
              ? 0.25 + 0.42 * lRef
              : canBeatOrTie
                ? 0.06
                : 0.03;
      }
    } else if (oppPlayT2 !== null) {
      // Opponent already played Trick 2 (`oppPlayT2Str` is on table) and only holds `oHi` (`rem[0]`) for Trick 3
      const t2Lead = oppPlayT2Str / 14;
      const t3Rem = pubEff ? 0.65 * pubEff[oHi]! + 0.35 * (oHi / 14) : oHi / 14;
      if (r0 === oppTeam) {
        oppPerceived = 0.36 + 0.38 * Math.max(t2Lead, t3Rem) + 0.22 * Math.min(t2Lead, t3Rem);
      } else if (r0 === 'TIE') {
        oppPerceived = 0.16 + 0.72 * t2Lead + 0.1 * t3Rem;
      } else {
        oppPerceived = 0.56 * t2Lead * t3Rem + 0.14 * Math.min(t2Lead, t3Rem);
      }
    } else {
      // Both unplayed on Trick 2
      const hNorm = pubEff ? 0.65 * pubEff[oHi]! + 0.35 * (oHi / 14) : oHi / 14;
      const lNorm = pubEff ? 0.65 * pubEff[oLo]! + 0.35 * (oLo / 14) : oLo / 14;
      const bravaLift = oHi >= 13 ? 0.12 : oHi >= 11 ? 0.08 : 0;
      if (r0 === oppTeam) {
        oppPerceived = 0.42 + 0.45 * hNorm + 0.13 * lNorm;
      } else if (r0 === 'TIE') {
        oppPerceived = 0.18 + 0.72 * hNorm + 0.1 * lNorm;
      } else {
        // Rival lost Trick 1: still realistically defends with [3,2], brava+medium, or double figure+
        oppPerceived = 0.4 * hNorm + 0.32 * lNorm + bravaLift;
      }
    }

    const baseCenter = pendingLevel === 1 ? 0.4 : pendingLevel === 2 ? 0.54 : 0.66;
    const center =
      r0 === myTeam && oppPlayT2 === null && effectiveMyPlayStr === null
        ? pendingLevel === 1
          ? 0.27
          : pendingLevel === 2
            ? 0.38
            : 0.5
        : baseCenter;
    const levelFoldRate = useSituational
      ? pendingLevel === 1
        ? oppModel.simpleTrucoFoldRate
        : oppModel.escalatedTrucoFoldRate
      : oppModel.trucoFoldRate;
    const levelFoldAdj =
      (levelFoldRate - (useSituational && pendingLevel >= 2 ? 0.38 : 0.32)) * 0.95;
    const oppInitiatorStick = isCounterRaiseAfterOppInit ? -0.14 : 0;
    const pFold = clamp(
      1 -
        sigmoid((oppPerceived - center) * 6.0) +
        levelFoldAdj -
        bluffSticky +
        myMatchPointStick +
        oppInitiatorStick,
      0.02,
      0.94,
    );
    let pRaise = 0;
    if (pendingLevel < 3 && oppPerceived > center + 0.22) {
      pRaise =
        clamp(
          (oppPerceived - center) * 0.8 + oppModel.observedTrucoBluffRate * 0.18,
          0,
          0.55,
        ) *
        (1 - pFold);
    }
    const pAccept = Math.max(0, 1 - pFold - pRaise);
    return { pFold, pAccept, pRaise };
  };

  /**
   * Non-clairvoyant induced Trick-2 betting probability for EV-driven check-raise traps (L7).
   */
  const getOppInducedBetProbT2 = (
    hypIdx: number,
    myPublicCardStr: number,
    nextLvl: 1 | 2 | 3,
  ): number => {
    const oHi = oppC0Str[hypIdx]!;
    const oLo = oppC1Str[hypIdx]!;
    const baseInduce = (useSituational ? oppModel.inducedTrucoRate : 0.34) * 0.35;
    const scale = nextLvl === 1 ? 1.0 : nextLvl === 2 ? 0.72 : 0.5;
    if (r0 === oppTeam) {
      if (oHi >= myPublicCardStr) {
        return clamp(baseInduce * 1.45 * scale, 0.06, 0.34);
      }
      if (oHi >= 9) {
        return clamp(baseInduce * 0.55 * scale, 0.02, 0.2);
      }
      return clamp(oppModel.observedTrucoBluffRate * 0.16 * scale, 0.01, 0.1);
    }
    if (r0 === 'TIE') {
      if (oHi > myPublicCardStr) {
        return clamp(baseInduce * 1.35 * scale, 0.06, 0.32);
      }
      return clamp(oppModel.observedTrucoBluffRate * 0.14 * scale, 0.01, 0.08);
    }
    // We won 1st: low bait card tempts rival with beating card / strong closer to seize initiative
    if (oLo > myPublicCardStr || (oHi > myPublicCardStr && oHi >= 11)) {
      const hiRef = pubEff ? pubEff[oHi]! : oHi / 14;
      return clamp(baseInduce * (0.8 + Math.max(0, hiRef - 0.65)) * scale, 0.05, 0.3);
    }
    if (myPublicCardStr <= 5 && oHi >= 9) {
      return clamp(oppModel.observedTrucoBluffRate * 0.22 * scale, 0.02, 0.12);
    }
    return 0;
  };

  /**
   * Evaluates EV of playing a Trick-2 card (`myPlayIdx`, keeping `myOtherIdx` for Trick 3),
   * including EV-driven induced-bet / check-raise trap branches for L7 (`useEvTraps`).
   */
  const evalPlayOptionAcrossBelief = (
    myPlayIdx: number,
    myOtherIdx: number | null,
    trucoLevel: TrucoLevel,
    quieroOwner: TeamId | null,
  ): number => {
    const myOtherStr = myOtherIdx !== null ? CARD_STRENGTH[myOtherIdx]! : 0;
    const myOtherEff = myOtherIdx !== null && myEff ? myEff[myOtherStr]! : myOtherStr / 14;
    const myPubStr = CARD_STRENGTH[myPlayIdx]!;
    const hasRealTrapCloser =
      (myOtherStr >= 13 || myOtherEff >= 0.96) &&
      ((r0 === myTeam && myPubStr <= 5) || oppModel.inducedTrucoRate >= 0.42);
    const canBeInduced =
      useEvTraps &&
      hasRealTrapCloser &&
      myPlayT2 === null &&
      oppPlayT2 === null &&
      (trucoLevel === 0 || (trucoLevel < 3 && quieroOwner === oppTeam));

    if (!canBeInduced) {
      let sum = 0;
      for (let i = 0; i < hCount; i += 1) {
        sum += hWeights[i]! * evalPlayContinuationForHyp(i, myPlayIdx, myOtherIdx, trucoLevel, quieroOwner);
      }
      return sum;
    }

    const nextLvl = (trucoLevel + 1) as 1 | 2 | 3;
    const canCounterRaise = nextLvl < 3;
    const raiseLvl = (nextLvl + 1) as 2 | 3;

    let passiveEv = 0;
    let inducedMass = 0;
    let inducedAcceptEv = 0;
    let inducedCounterEv = 0;

    for (let i = 0; i < hCount; i += 1) {
      const w = hWeights[i]!;
      const pInd = getOppInducedBetProbT2(i, myPubStr, nextLvl);
      const wp = w * (1 - pInd);
      const wi = w * pInd;

      if (wp > 0) {
        passiveEv += wp * evalPlayContinuationForHyp(i, myPlayIdx, myOtherIdx, trucoLevel, quieroOwner);
      }
      if (wi > 0) {
        inducedMass += wi;
        inducedAcceptEv += wi * evalPlayContinuationForHyp(i, myPlayIdx, myOtherIdx, nextLvl, myTeam);
        if (canCounterRaise) {
          const resp = getOppTrick2BetResponse(i, raiseLvl, myPubStr, true);
          const declVal = uWin[getDeclinedTrucoPoints(raiseLvl)]!;
          const accVal = evalPlayContinuationForHyp(i, myPlayIdx, myOtherIdx, raiseLvl, oppTeam);
          let raiseEv = resp.pFold * declVal + resp.pAccept * accVal;
          if (resp.pRaise > 0 && raiseLvl === 2) {
            const v4Accept = evalPlayContinuationForHyp(i, myPlayIdx, myOtherIdx, 3, myTeam);
            const v4Reject = uLoss[3]!;
            raiseEv += resp.pRaise * Math.max(v4Accept, v4Reject);
          } else if (resp.pRaise > 0) {
            raiseEv += resp.pRaise * accVal;
          }
          inducedCounterEv += wi * raiseEv;
        }
      }
    }

    if (inducedMass <= 1e-9) {
      return passiveEv;
    }
    const inducedRejectEv = inducedMass * uLoss[getDeclinedTrucoPoints(nextLvl)]!;
    const bestInduced = canCounterRaise
      ? Math.max(inducedAcceptEv, inducedRejectEv, inducedCounterEv)
      : Math.max(inducedAcceptEv, inducedRejectEv);
    return passiveEv + bestInduced;
  };

  /**
   * Evaluates our best continuation EV in PLAYING on Trick 2 across all hypotheses
   * (either choosing best card if myPlayT2 === null, or evaluating our forced remaining card).
   */
  const evalBestPlayAcrossBelief = (
    trucoLevel: TrucoLevel,
    quieroOwner: TeamId | null,
    evaluateTraps = false,
  ): { readonly bestCardIdx: number; readonly bestEv: number; readonly perCardEv: number[] } => {
    if (myPlayT2 !== null || myCardIndices.length === 1) {
      const cIdx = myCardIndices[0]!;
      let sum = 0;
      for (let i = 0; i < hCount; i += 1) {
        sum += hWeights[i]! * evalPlayContinuationForHyp(i, cIdx, null, trucoLevel, quieroOwner);
      }
      return { bestCardIdx: cIdx, bestEv: sum, perCardEv: [sum] };
    }

    const c0 = myCardIndices[0]!;
    const c1 = myCardIndices[1]!;
    let ev0 = 0;
    let ev1 = 0;
    if (evaluateTraps && useEvTraps) {
      ev0 = evalPlayOptionAcrossBelief(c0, c1, trucoLevel, quieroOwner);
      ev1 = evalPlayOptionAcrossBelief(c1, c0, trucoLevel, quieroOwner);
    } else {
      for (let i = 0; i < hCount; i += 1) {
        const w = hWeights[i]!;
        ev0 += w * evalPlayContinuationForHyp(i, c0, c1, trucoLevel, quieroOwner);
        ev1 += w * evalPlayContinuationForHyp(i, c1, c0, trucoLevel, quieroOwner);
      }
    }

    // Tiny economy tie-breaker if two cards tie strictly in EV: conserve stronger card
    if (Math.abs(ev0 - ev1) <= 1e-6) {
      const s0 = CARD_STRENGTH[c0]!;
      const s1 = CARD_STRENGTH[c1]!;
      const pick0 = s0 <= s1;
      return {
        bestCardIdx: pick0 ? c0 : c1,
        bestEv: pick0 ? ev0 : ev1,
        perCardEv: [ev0, ev1],
      };
    }

    return ev0 >= ev1
      ? { bestCardIdx: c0, bestEv: ev0, perCardEv: [ev0, ev1] }
      : { bestCardIdx: c1, bestEv: ev1, perCardEv: [ev0, ev1] };
  };

  /**
   * Evaluates EV of calling pendingLevel (1=Truco, 2=Retruco, 3=Vale4) on Trick 2.
   */
  const evalAfterMyCallT2 = (pendingLevel: 1 | 2 | 3): number => {
    const declinePts = getDeclinedTrucoPoints(pendingLevel);
    const acceptStake = getHandStake(pendingLevel);

    // Note: in Expectimax, evaluate continuation under each hypothesis weighted by pAccept and pRaise
    // For opponent raise, our response commits to our best action at `nextLevel`.
    const c0 = myCardIndices[0]!;
    const c1 = myCardIndices.length > 1 ? myCardIndices[1]! : null;

    let evFoldTotal = 0;
    let acceptMass = 0;
    let acc0 = 0;
    let acc1 = 0;
    let raiseMass = 0;
    let raiseAccept0 = 0;
    let raiseAccept1 = 0;
    let vale4FoldEv = 0;
    let vale4Acc0 = 0;
    let vale4Acc1 = 0;

    const nextLevel = pendingLevel < 3 ? ((pendingLevel + 1) as 2 | 3) : null;
    const nextStake = nextLevel ? getHandStake(nextLevel) : acceptStake;

    for (let i = 0; i < hCount; i += 1) {
      const w = hWeights[i]!;
      const resp = getOppTrick2BetResponse(i, pendingLevel);

      evFoldTotal += w * resp.pFold * uWin[declinePts]!;

      if (resp.pAccept > 0) {
        const wa = w * resp.pAccept;
        acceptMass += wa;
        acc0 += wa * evalPlayContinuationForHyp(i, c0, c1, pendingLevel, oppTeam);
        if (c1 !== null) {
          acc1 += wa * evalPlayContinuationForHyp(i, c1, c0, pendingLevel, oppTeam);
        }
      }

      if (resp.pRaise > 0 && nextLevel !== null) {
        const wr = w * resp.pRaise;
        raiseMass += wr;
        raiseAccept0 += wr * evalPlayContinuationForHyp(i, c0, c1, nextLevel, myTeam);
        if (c1 !== null) {
          raiseAccept1 += wr * evalPlayContinuationForHyp(i, c1, c0, nextLevel, myTeam);
        }
        if (useBlockers && nextLevel === 2) {
          const v4Resp = getOppTrick2BetResponse(i, 3, undefined, true);
          vale4FoldEv += wr * v4Resp.pFold * uWin[3]!;
          const v4Stay = wr * (1 - v4Resp.pFold);
          vale4Acc0 += v4Stay * evalPlayContinuationForHyp(i, c0, c1, 3, oppTeam);
          if (c1 !== null) {
            vale4Acc1 += v4Stay * evalPlayContinuationForHyp(i, c1, c0, 3, oppTeam);
          }
        }
      }
    }

    let totalEv = evFoldTotal;
    if (acceptMass > 0) {
      const bestAccept = c1 !== null ? Math.max(acc0, acc1) : acc0;
      totalEv += bestAccept;
    }
    if (raiseMass > 0 && nextLevel !== null) {
      const rejectRaiseEv = raiseMass * uLoss[getDeclinedTrucoPoints(nextLevel)]!;
      const acceptRaiseEv = c1 !== null ? Math.max(raiseAccept0, raiseAccept1) : raiseAccept0;
      let bestOverRaise = Math.max(acceptRaiseEv, rejectRaiseEv);
      if (useBlockers && nextLevel === 2) {
        const vale4BestCont = c1 !== null ? Math.max(vale4Acc0, vale4Acc1) : vale4Acc0;
        const vale4Ev = vale4FoldEv + vale4BestCont;
        if (vale4Ev > bestOverRaise) {
          bestOverRaise = vale4Ev;
        }
      }
      totalEv += bestOverRaise;
    }

    void acceptStake;
    void nextStake;
    return totalEv;
  };

  // Root branch A: Responding to Truco / Retruco / Vale 4
  if (obs.phase === 'AWAITING_TRUCO_RESPONSE') {
    const pending = obs.truco.pendingLevel ?? 1;
    const rejectPts = getDeclinedTrucoPoints(pending);
    const { bestEv: evAccept } = evalBestPlayAcrossBelief(pending, myTeam);
    const evReject = uLoss[rejectPts]!;

    const bluffPressure = Math.max(0, oppModel.observedTrucoBluffRate - 0.22);
    const freqPressure = Math.max(0, oppModel.trucoCallRate - 0.5);
    const blockerBoost =
      blockerCtx && (bluffPressure > 0 || freqPressure > 0)
        ? blockerCtx.blockerPressureScore * 0.008
        : 0;
    const heroCallBonus = clamp(
      bluffPressure * 0.08 + freqPressure * 0.045 + blockerBoost,
      0,
      useBlockers ? 0.052 : 0.048,
    );
    const acceptAdjusted = evAccept - profile.callThresholdShift * 0.03 + heroCallBonus;

    let bestAction: Action =
      acceptAdjusted >= evReject
        ? legal.find((a) => a.type === 'ACCEPT_TRUCO')!
        : legal.find((a) => a.type === 'REJECT_TRUCO')!;
    let bestEv = Math.max(acceptAdjusted, evReject);

    const raiseAct = legal.find(
      (a) => a.type === 'CALL_RETRUCO' || a.type === 'CALL_VALE_CUATRO',
    );
    if (raiseAct) {
      const nextLevel: 2 | 3 = raiseAct.type === 'CALL_RETRUCO' ? 2 : 3;
      const evRaise = evalAfterMyCallT2(nextLevel) + (profile.aggression - 1) * 0.008;
      if (evRaise > bestEv) {
        bestEv = evRaise;
        bestAction = raiseAct;
      }
    }

    return bestAction;
  }

  // Root branch B: PLAYING phase on Trick 2
  const playRes = evalBestPlayAcrossBelief(obs.truco.level, obs.truco.quieroOwner, true);
  let bestAction: Action =
    legal.find((a) => a.type === 'PLAY_CARD' && cardIdToIndex(a.cardId) === playRes.bestCardIdx) ??
    legal.find((a) => a.type === 'PLAY_CARD')!;
  let bestEv = playRes.bestEv;

  const trucoCall = legal.find(
    (a) =>
      a.type === 'CALL_TRUCO' || a.type === 'CALL_RETRUCO' || a.type === 'CALL_VALE_CUATRO',
  );
  if (trucoCall) {
    const targetLevel: 1 | 2 | 3 =
      trucoCall.type === 'CALL_TRUCO' ? 1 : trucoCall.type === 'CALL_RETRUCO' ? 2 : 3;
    const matchPointUrgency = oppScore >= targetScore - 1 ? 0.01 : 0;
    const evCall =
      evalAfterMyCallT2(targetLevel) + (profile.aggression - 1) * 0.008 + matchPointUrgency;
    if (evCall > bestEv) {
      bestEv = evCall;
      bestAction = trucoCall;
    }
  }

  const mazoAct = legal.find((a) => a.type === 'GO_TO_MAZO');
  if (mazoAct) {
    const curStake = getHandStake(obs.truco.level);
    const evMazo = uLoss[curStake]!;
    if (evMazo > bestEv + 0.001) {
      bestAction = mazoAct;
    }
  }

  return bestAction;
}
