import { isInBuenas } from '../engine/index.ts';

export type UtilityMode = 'linear' | 'malas_buenas' | 'dp_exact';

interface TransitionOutcome {
  readonly dMy: number;
  readonly dOpp: number;
  readonly prob: number;
}

// Empirical symmetric per-hand Truco point swing distribution for DP match-win estimation.
const HAND_TRANSITIONS: readonly TransitionOutcome[] = [
  { dMy: 1, dOpp: 0, prob: 0.24 },
  { dMy: 0, dOpp: 1, prob: 0.24 },
  { dMy: 2, dOpp: 0, prob: 0.14 },
  { dMy: 0, dOpp: 2, prob: 0.14 },
  { dMy: 3, dOpp: 0, prob: 0.065 },
  { dMy: 0, dOpp: 3, prob: 0.065 },
  { dMy: 4, dOpp: 0, prob: 0.03 },
  { dMy: 0, dOpp: 4, prob: 0.03 },
  { dMy: 5, dOpp: 0, prob: 0.015 },
  { dMy: 0, dOpp: 5, prob: 0.015 },
  { dMy: 2, dOpp: 1, prob: 0.01 },
  { dMy: 1, dOpp: 2, prob: 0.01 },
];

function buildWinProbTable(target: 15 | 30): Float64Array {
  const dim = target + 1;
  let table = new Float64Array(dim * dim);
  let next = new Float64Array(dim * dim);

  // Initialize terminal & heuristic boundary conditions
  for (let my = 0; my <= target; my += 1) {
    for (let opp = 0; opp <= target; opp += 1) {
      const idx = my * dim + opp;
      if (my >= target) {
        table[idx] = 1.0;
      } else if (opp >= target) {
        table[idx] = 0.0;
      } else {
        const remMy = target - my;
        const remOpp = target - opp;
        table[idx] = remOpp / (remMy + remOpp);
      }
    }
  }

  for (let iter = 0; iter < 60; iter += 1) {
    for (let my = 0; my <= target; my += 1) {
      for (let opp = 0; opp <= target; opp += 1) {
        const idx = my * dim + opp;
        if (my >= target) {
          next[idx] = 1.0;
          continue;
        }
        if (opp >= target) {
          next[idx] = 0.0;
          continue;
        }
        let val = 0;
        for (const tr of HAND_TRANSITIONS) {
          const nMy = Math.min(target, my + tr.dMy);
          const nOpp = Math.min(target, opp + tr.dOpp);
          val += tr.prob * table[nMy * dim + nOpp]!;
        }
        next[idx] = val;
      }
    }
    const tmp = table;
    table = next;
    next = tmp;
  }

  return table;
}

const WIN_PROB_15 = buildWinProbTable(15);
const WIN_PROB_30 = buildWinProbTable(30);

export function getMatchWinProbability(myScore: number, oppScore: number, targetScore: 15 | 30): number {
  const my = Math.max(0, Math.min(targetScore, Math.round(myScore)));
  const opp = Math.max(0, Math.min(targetScore, Math.round(oppScore)));
  if (my >= targetScore) return 1.0;
  if (opp >= targetScore) return 0.0;
  const dim = targetScore + 1;
  const table = targetScore === 30 ? WIN_PROB_30 : WIN_PROB_15;
  return table[my * dim + opp]!;
}

/**
 * Evaluates the utility delta U(deltaMy, deltaOpp | myScore, oppScore, targetScore)
 * normalized roughly in [-1, +1] for both analytical solvers and ISMCTS leaves.
 */
export function computeUtilityDelta(
  myScore: number,
  oppScore: number,
  deltaMy: number,
  deltaOpp: number,
  targetScore: 15 | 30,
  mode: UtilityMode,
): number {
  const afterMy = Math.min(targetScore, myScore + deltaMy);
  const afterOpp = Math.min(targetScore, oppScore + deltaOpp);

  if (mode === 'dp_exact') {
    const pBefore = getMatchWinProbability(myScore, oppScore, targetScore);
    const pAfter =
      afterMy >= targetScore && afterOpp >= targetScore
        ? 0.5
        : afterMy >= targetScore
          ? 1.0
          : afterOpp >= targetScore
            ? 0.0
            : getMatchWinProbability(afterMy, afterOpp, targetScore);
    return pAfter - pBefore;
  }

  if (mode === 'malas_buenas') {
    // Nonlinear piecewise valuation distinguishing Malas vs Buenas and clinching closes.
    const myBuenas = isInBuenas(myScore, targetScore);
    const oppBuenas = isInBuenas(oppScore, targetScore);
    const myWeight = myBuenas ? 1.25 : 0.95;
    const oppWeight = oppBuenas ? 1.3 : 0.95;

    let score = (deltaMy * myWeight - deltaOpp * oppWeight) / targetScore;
    if (afterMy >= targetScore) {
      score += 0.55;
    }
    if (afterOpp >= targetScore) {
      score -= 0.55;
    }
    return score;
  }

  // Linear baseline (L1-L3)
  let score = (deltaMy - deltaOpp) / targetScore;
  if (afterMy >= targetScore) score += 0.25;
  if (afterOpp >= targetScore) score -= 0.25;
  return score;
}
