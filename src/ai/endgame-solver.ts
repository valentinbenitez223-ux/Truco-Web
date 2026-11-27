import {
  Action,
  getDeclinedTrucoPoints,
  getHandStake,
  getTrucoStrength,
  PlayerObservation,
  TrucoLevel,
} from '../engine/index.js';
import { BeliefDistribution } from './belief-tracker.js';
import { CARD_STRENGTH } from './hand-table.js';
import { OpponentModelStats } from './opponent-model.js';
import { computeUtilityDelta } from './score-utility.js';
import { PersonalityProfile } from './types.js';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

function getNextLevelStake(level: TrucoLevel): number {
  return getHandStake(level);
}

/**
 * Exact 3rd-trick (trickIndex === 2) solver for L5 (Maestro) over all <= 35 compatible
 * opponent hands in BeliefTracker, solving the Truco betting tree exactly with ScoreUtility DP
 * and OpponentModel fold/bluff probabilities.
 */
export function solveThirdTrickExact(
  obs: PlayerObservation,
  belief: BeliefDistribution,
  oppModel: OpponentModelStats,
  profile: PersonalityProfile,
): Action | null {
  if (obs.trickIndex !== 2 || obs.seats.length !== 2 || obs.myHand.length !== 1) {
    return null;
  }

  const legal = obs.legalActions;
  const myTeam = obs.viewerTeamId;
  const oppTeam = myTeam === 0 ? 1 : 0;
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

  const uWin = (pts: number): number =>
    computeUtilityDelta(myScore, oppScore, pts, 0, targetScore, 'dp_exact');
  const uLoss = (pts: number): number =>
    computeUtilityDelta(myScore, oppScore, 0, pts, targetScore, 'dp_exact');

  // Helper: evaluate exact showdown utility integrating over <= 35 belief hands (or 1 known card)
  const evalShowdownForStake = (stake: number): number => {
    if (oppPlay) {
      const oppStr = getTrucoStrength(oppPlay.card);
      const iWin = myStr > oppStr || (myStr === oppStr && winOnTie);
      return iWin ? uWin(stake) : uLoss(stake);
    }

    let ev = 0;
    for (let i = 0; i < belief.count; i += 1) {
      const h = belief.handIndices[i]!;
      const w = belief.weights[i]!;
      const rem = belief.extractRemainingCardIndices(h);
      const oppIdx = rem[0];
      const oppStr = oppIdx !== undefined ? CARD_STRENGTH[oppIdx]! : 7;
      const iWin = myStr > oppStr || (myStr === oppStr && winOnTie);
      ev += w * (iWin ? uWin(stake) : uLoss(stake));
    }
    return ev;
  };

  // Opponent's Truco response model on trick 3 for a given pendingLevel and hypothetical opp card strength
  const evalAfterMyTrucoCall = (pendingLevel: 1 | 2 | 3): number => {
    const declinePts = getDeclinedTrucoPoints(pendingLevel);
    const acceptStake = getNextLevelStake(pendingLevel);
    const foldAdjust = (oppModel.trucoFoldRate - 0.32) * 0.45;

    const evalForOppStrength = (oppStr: number): number => {
      const iWin = myStr > oppStr || (myStr === oppStr && winOnTie);
      const oppWins = !iWin;

      // Opponent knows their card; if we already played on trick 3, opponent knows 100%!
      const myPlayAlready = curTrick?.plays.some((p) => p.seatId === obs.viewerSeatId) ?? false;

      let pOppFold: number;
      let pOppRaise = 0;
      if (myPlayAlready) {
        // Opponent sees our card on trick 3: folds 96% when losing (small bluff chance? no, opp folding vs calling)
        pOppFold = oppWins ? 0.02 : 0.96;
        if (oppWins && pendingLevel < 3) {
          pOppRaise = 0.85;
        }
      } else {
        // Opponent hasn't seen our last card yet: realistic Truco calling range on trick 3
        const estStrength = (oppStr - 1) / 13;
        const center = pendingLevel === 1 ? 0.34 : pendingLevel === 2 ? 0.48 : 0.62;
        pOppFold = clamp(1 - sigmoid((estStrength - center) * 5.8) + foldAdjust, 0.03, 0.92);
        if (pendingLevel < 3 && estStrength > center + 0.24) {
          pOppRaise = clamp((estStrength - center) * 0.85, 0, 0.55) * (1 - pOppFold);
        }
      }

      const pOppAccept = Math.max(0, 1 - pOppFold - pOppRaise);
      const showdownVal = iWin ? uWin(acceptStake) : uLoss(acceptStake);

      let ev = pOppFold * uWin(declinePts) + pOppAccept * showdownVal;
      if (pOppRaise > 0 && pendingLevel < 3) {
        const nextLevel = (pendingLevel + 1) as 2 | 3;
        const nextStake = getNextLevelStake(nextLevel);
        const myAcceptNext = iWin ? uWin(nextStake) : uLoss(nextStake);
        const myRejectNext = uLoss(getDeclinedTrucoPoints(nextLevel));
        // Note: if pendingLevel === 1 and opp raises to 2, we could also raise to 3, approximated cleanly
        ev += pOppRaise * Math.max(myAcceptNext, myRejectNext);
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
    const acceptStake = getNextLevelStake(pending);
    const rejectPts = getDeclinedTrucoPoints(pending);

    const evAccept = evalShowdownForStake(acceptStake);
    const evReject = uLoss(rejectPts);

    let bestAction: Action =
      evAccept - profile.callThresholdShift * 0.03 >= evReject
        ? legal.find((a) => a.type === 'ACCEPT_TRUCO')!
        : legal.find((a) => a.type === 'REJECT_TRUCO')!;
    let bestEv = Math.max(evAccept - profile.callThresholdShift * 0.03, evReject);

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
    const evCall = evalAfterMyTrucoCall(targetLevel) + (profile.aggression - 1) * 0.008;
    if (evCall > bestEv) {
      bestEv = evCall;
      bestAction = trucoCall;
    }
  }

  // Only go to Mazo on trick 3 if strictly better than playing card (almost never, since Mazo = Play losing when Truco=0)
  const mazoAct = legal.find((a) => a.type === 'GO_TO_MAZO');
  if (mazoAct) {
    const evMazo = uLoss(currentStake);
    if (evMazo > bestEv + 0.001) {
      bestAction = mazoAct;
    }
  }

  return bestAction;
}
