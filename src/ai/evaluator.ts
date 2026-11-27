import {
  Action,
  Card,
  CardId,
  getEnvidoCardValue,
  getTrucoStrength,
  PlayerObservation,
} from '../engine/index.js';
import { CARD_LO_BIT, CARD_HI_BIT, cardIdToIndex, getStaticEnvidoWinProbability } from './hand-table.js';
import { DifficultyId, PersonalityProfile } from './types.js';

export interface HandEvaluation {
  readonly myEnvidoScore: number;
  readonly myHasFlor: boolean;
  readonly myFlorScore: number;
  readonly strengths: readonly number[];
  readonly sortedStrengthsDesc: readonly number[];
  readonly maxStrength: number;
  readonly avgStrength: number;
  readonly bravasHeld: number;
  readonly highBravasSeen: number;
  readonly iAmMano: boolean;
  readonly twoTrickPotential: number;
  readonly oppCardInCurrentTrick: Card | null;
  readonly oppStrengthInCurrentTrick: number | null;
  readonly myCardInCurrentTrick: Card | null;
  readonly myTrickWins: number;
  readonly oppTrickWins: number;
  readonly tiesCount: number;
}

export function computeInitialEnvidoAndFlor(
  myHand: readonly Card[],
  myPlayed: readonly Card[],
): { readonly envido: number; readonly hasFlor: boolean; readonly flor: number } {
  const all = myHand.length + myPlayed.length === 3 ? [...myHand, ...myPlayed] : myHand;
  const bySuit = new Map<Card['suit'], number[]>();
  let maxSingle = 0;

  for (const c of all) {
    const v = getEnvidoCardValue(c);
    if (v > maxSingle) maxSingle = v;
    const arr = bySuit.get(c.suit);
    if (arr) {
      arr.push(v);
    } else {
      bySuit.set(c.suit, [v]);
    }
  }

  let bestEnvido = maxSingle;
  let hasFlor = false;
  let florScore = 0;
  for (const vals of bySuit.values()) {
    if (vals.length === 3) {
      hasFlor = true;
      florScore = 20 + vals[0]! + vals[1]! + vals[2]!;
    }
    if (vals.length >= 2) {
      const sorted = vals.slice().sort((a, b) => b - a);
      const sum = 20 + sorted[0]! + sorted[1]!;
      if (sum > bestEnvido) bestEnvido = sum;
    }
  }

  return { envido: bestEnvido, hasFlor, flor: florScore };
}

/**
 * Evaluates current hand tactical features strictly from PlayerObservation.
 */
export function evaluateObservation(obs: PlayerObservation): HandEvaluation {
  const viewerSeat = obs.seats[obs.viewerSeatId]!;
  const myTeam = obs.viewerTeamId;
  const oppTeam = myTeam === 0 ? 1 : 0;
  const iAmMano = obs.manoSeatId === obs.viewerSeatId;

  const { envido, hasFlor, flor } = computeInitialEnvidoAndFlor(obs.myHand, viewerSeat.cardsPlayed);

  const strengths = obs.myHand.map((c) => getTrucoStrength(c));
  const sortedStrengthsDesc = strengths.slice().sort((a, b) => b - a);
  const maxStrength = sortedStrengthsDesc[0] ?? 0;
  const avgStrength =
    strengths.length > 0
      ? strengths.reduce((acc, s) => acc + s, 0) / strengths.length
      : 0;

  let bravasHeld = 0;
  for (const s of strengths) {
    if (s >= 11) bravasHeld += 1;
  }

  let highBravasSeen = bravasHeld;
  for (const seat of obs.seats) {
    for (const c of seat.cardsPlayed) {
      if (getTrucoStrength(c) >= 11) {
        highBravasSeen += 1;
      }
    }
  }

  let myTrickWins = 0;
  let oppTrickWins = 0;
  let tiesCount = 0;
  for (let i = 0; i < obs.tricks.length; i += 1) {
    const wt = obs.tricks[i]!.winnerTeam;
    if (wt === myTeam) myTrickWins += 1;
    else if (wt === oppTeam) oppTrickWins += 1;
    else if (wt === 'TIE') tiesCount += 1;
  }

  const currentTrick = obs.tricks[obs.trickIndex];
  let oppCardInCurrentTrick: Card | null = null;
  let oppStrengthInCurrentTrick: number | null = null;
  let myCardInCurrentTrick: Card | null = null;

  if (currentTrick) {
    for (const play of currentTrick.plays) {
      if (obs.seats[play.seatId]?.teamId === myTeam) {
        myCardInCurrentTrick = play.card;
      } else {
        const s = getTrucoStrength(play.card);
        if (oppStrengthInCurrentTrick === null || s > oppStrengthInCurrentTrick) {
          oppStrengthInCurrentTrick = s;
          oppCardInCurrentTrick = play.card;
        }
      }
    }
  }

  // Estimate probability of winning the Truco hand (2-trick potential).
  const s0 = sortedStrengthsDesc[0] ?? 0;
  const s1 = sortedStrengthsDesc[1] ?? s0;
  const s2 = sortedStrengthsDesc[2] ?? s1;

  let twoTrickPotential: number;
  if (obs.trickIndex === 0) {
    const base = 0.55 * (s0 / 14) + 0.35 * (s1 / 14) + 0.1 * (s2 / 14);
    const bravaLift = (s0 >= 13 ? 0.1 : s0 >= 11 ? 0.05 : 0) + (s1 >= 11 ? 0.08 : 0);
    const manoBonus = iAmMano ? 0.035 : 0;
    const oppAdjust =
      oppStrengthInCurrentTrick !== null
        ? s0 > oppStrengthInCurrentTrick
          ? 0.08
          : s0 === oppStrengthInCurrentTrick
            ? 0.03
            : -0.07
        : 0;
    twoTrickPotential = Math.max(0.05, Math.min(0.98, base + bravaLift + manoBonus + oppAdjust));
  } else if (obs.trickIndex === 1) {
    if (myTrickWins === 1) {
      // Won trick 1: need at least a tie in trick 2 or win trick 3 (if opp wins trick 2, we still have trick 3).
      const canWinOrTieNow =
        oppStrengthInCurrentTrick !== null
          ? s0 > oppStrengthInCurrentTrick
            ? 0.96
            : s0 === oppStrengthInCurrentTrick
              ? 0.99
              : 0.35 * (s0 / 14) + 0.25 * (s1 / 14)
          : 0.42 + 0.42 * (s0 / 14) + 0.14 * (s1 / 14);
      twoTrickPotential = Math.min(0.99, canWinOrTieNow);
    } else if (tiesCount === 1) {
      // Trick 1 was TIE -> trick 2 decides immediately unless another tie.
      if (oppStrengthInCurrentTrick !== null) {
        twoTrickPotential =
          s0 > oppStrengthInCurrentTrick
            ? 0.99
            : s0 === oppStrengthInCurrentTrick
              ? 0.3 + 0.55 * (s1 / 14)
              : 0.01;
      } else {
        twoTrickPotential = Math.min(0.96, 0.15 + 0.78 * (s0 / 14));
      }
    } else {
      // Lost trick 1: must win trick 2 AND trick 3 (or win 2 and tie 3? Wait: if lost 1, tie 2 -> lose hand! Must win 2 and win 3, or win 2 and tie 3? Wait: 1=opp, 2=my, 3=TIE -> winner is r0=opp!).
      // Lost trick 1 means we MUST strictly win both remaining tricks!
      if (oppStrengthInCurrentTrick !== null && s0 <= oppStrengthInCurrentTrick) {
        twoTrickPotential = 0.01;
      } else {
        twoTrickPotential = Math.min(
          0.88,
          0.6 * (s0 / 14) * (s1 / 14) + (oppStrengthInCurrentTrick !== null ? 0.22 * (s1 / 14) : 0.12),
        );
      }
    }
  } else {
    // Trick 2 (3rd trick)
    if (oppStrengthInCurrentTrick !== null) {
      if (s0 > oppStrengthInCurrentTrick) {
        twoTrickPotential = 0.999;
      } else if (s0 === oppStrengthInCurrentTrick) {
        const r0 = obs.tricks[0]?.winnerTeam;
        const winOnTie = r0 === myTeam || (r0 === 'TIE' && iAmMano);
        twoTrickPotential = winOnTie ? 0.999 : 0.001;
      } else {
        twoTrickPotential = 0.001;
      }
    } else {
      const r0 = obs.tricks[0]?.winnerTeam;
      const winOnTie = r0 === myTeam || (r0 === 'TIE' && iAmMano);
      // Approximate probability of beating a random unseen card weighted toward higher remaining cards
      const tieBonus = winOnTie ? 0.06 : -0.02;
      twoTrickPotential = Math.max(0.03, Math.min(0.98, (s0 - 0.5) / 13.5 + tieBonus));
    }
  }

  return {
    myEnvidoScore: envido,
    myHasFlor: hasFlor,
    myFlorScore: flor,
    strengths,
    sortedStrengthsDesc,
    maxStrength,
    avgStrength,
    bravasHeld,
    highBravasSeen,
    iAmMano,
    twoTrickPotential,
    oppCardInCurrentTrick,
    oppStrengthInCurrentTrick,
    myCardInCurrentTrick,
    myTrickWins,
    oppTrickWins,
    tiesCount,
  };
}

/**
 * Counts how many unseen cards in the 40-card deck are strictly stronger than `strength`.
 */
export function countUnseenStrongerCards(
  obs: PlayerObservation,
  strength: number,
  extraExcludedLo = 0,
  extraExcludedHi = 0,
): number {
  let seenLo = extraExcludedLo >>> 0;
  let seenHi = extraExcludedHi;
  for (const c of obs.myHand) {
    const idx = cardIdToIndex(c.id);
    seenLo = (seenLo | CARD_LO_BIT[idx]!) >>> 0;
    seenHi |= CARD_HI_BIT[idx]!;
  }
  for (const s of obs.seats) {
    for (const c of s.cardsPlayed) {
      const idx = cardIdToIndex(c.id);
      seenLo = (seenLo | CARD_LO_BIT[idx]!) >>> 0;
      seenHi |= CARD_HI_BIT[idx]!;
    }
  }
  // Quick analytical table via rank strengths; we iterate 0..39 (tiny O(40) loop)
  let stronger = 0;
  for (let i = 0; i < 40; i += 1) {
    const lo = CARD_LO_BIT[i]!;
    const hi = CARD_HI_BIT[i]!;
    if (((seenLo & lo) >>> 0) !== 0 || (seenHi & hi) !== 0) continue;
    // Use strength check lazily without importing ALL_CARDS twice
    if (UNSEEN_STRENGTHS[i]! > strength) stronger += 1;
  }
  return stronger;
}

const UNSEEN_STRENGTHS = new Uint8Array(40);
import { ALL_CARDS } from '../engine/index.js';
for (let i = 0; i < ALL_CARDS.length; i += 1) {
  UNSEEN_STRENGTHS[i] = getTrucoStrength(ALL_CARDS[i]!);
}

/**
 * Selects which card to play using anti-oddball heuristics for L3/L4/L5 rollouts
 * or intentional human-like flaws for L1/L2.
 */
export function selectCardToPlay(
  obs: PlayerObservation,
  evalData: HandEvaluation,
  difficulty: DifficultyId,
  profile: PersonalityProfile,
  rng: () => number,
): CardId {
  const playActions = obs.legalActions.filter(
    (a): a is Extract<Action, { type: 'PLAY_CARD' }> => a.type === 'PLAY_CARD',
  );
  if (playActions.length === 1) {
    return playActions[0]!.cardId;
  }

  const cards = playActions.map((a) => {
    const card = obs.myHand.find((c) => c.id === a.cardId)!;
    return { card, strength: getTrucoStrength(card) };
  });
  cards.sort((a, b) => a.strength - b.strength); // ascending: [0]=weakest, [last]=strongest

  const weakest = cards[0]!;
  const strongest = cards[cards.length - 1]!;
  const oppStr = evalData.oppStrengthInCurrentTrick;

  // L1 (Novato): myopic & noisy — overvalues figures (10/11/12), often burns strongest immediately
  if (difficulty === 'muy_facil') {
    const perceived = cards.map((item) => {
      const figBoost = item.card.rank >= 10 ? 4.5 : 0;
      return { item, score: item.strength + figBoost + (rng() - 0.5) * 5 };
    });
    perceived.sort((a, b) => b.score - a.score);
    return perceived[0]!.item.card.id;
  }

  // L2 (Aficionado): knows real 1..14 strength, but over-kills in trick 1 and plays predictably
  if (difficulty === 'facil') {
    if (oppStr !== null) {
      const winners = cards.filter((c) => c.strength > oppStr);
      if (winners.length > 0) {
        // Flaw: frequently over-kills with strongest instead of minimal winner in trick 1
        if (obs.trickIndex === 0 && winners.length > 1 && rng() < 0.6) {
          return winners[winners.length - 1]!.card.id;
        }
        return winners[0]!.card.id;
      }
      return weakest.card.id;
    }
    // Leading: L2 tends to lead strong early without preserving tempo
    return rng() < 0.72 ? strongest.card.id : cards[Math.floor(cards.length / 2)]!.card.id;
  }

  // L3+ (Normal / Rollouts): sharp anti-oddball Truco card ordering
  if (oppStr !== null) {
    // Second to play in current trick
    const strictWinners = cards.filter((c) => c.strength > oppStr);
    const exactTies = cards.filter((c) => c.strength === oppStr);

    if (obs.trickIndex === 0) {
      // If we can win cheaply without burning a brava (unless all winners are bravas), take cheapest winner.
      if (strictWinners.length > 0) {
        const minWinner = strictWinners[0]!;
        // If opp played weak (<= 4) and our only winner is >= 12 while we also have a decent second card, consider tying or winning minimally.
        if (oppStr <= 4 && minWinner.strength >= 13 && cards.length >= 2 && cards[1]!.strength >= 9) {
          // Still win with minWinner only if it isn't wasting 1E/1B on a 4 when another winner exists; minWinner IS cheapest winner.
          return minWinner.card.id;
        }
        return minWinner.card.id;
      }
      if (exactTies.length > 0) {
        // Tie in trick 1 makes trick 2 decisive! Good if our remaining best card is strong (>= 9)
        if (strongest.strength >= 9) {
          return exactTies[0]!.card.id;
        }
      }
      return weakest.card.id;
    }

    if (obs.trickIndex === 1) {
      if (evalData.myTrickWins === 1) {
        // Already won trick 1: tying OR winning wins the hand!
        if (exactTies.length > 0) {
          return exactTies[0]!.card.id;
        }
        if (strictWinners.length > 0) {
          return strictWinners[0]!.card.id;
        }
        return weakest.card.id;
      }
      if (evalData.tiesCount === 1) {
        // Trick 1 tied: MUST win trick 2 (or tie again if stronger card left).
        if (strictWinners.length > 0) {
          return strictWinners[0]!.card.id;
        }
        if (exactTies.length > 0) {
          return exactTies[0]!.card.id;
        }
        return weakest.card.id;
      }
      // Lost trick 1: MUST win trick 2 with minimal winner so strongest stays for trick 3 if possible
      if (strictWinners.length > 0) {
        return strictWinners[0]!.card.id;
      }
      return weakest.card.id;
    }

    // Trick 2 (last card)
    return playActions[0]!.cardId;
  }

  // Leading the trick (first to play in current trick)
  if (obs.trickIndex === 0) {
    // Slow-play / trap if Estratega or holding brava + decent backup, else lead medium/strong strategically
    const mid = cards[Math.min(cards.length - 1, 1)]!;
    if (cards.length === 3) {
      // Classic Truco 1v1 Mano theory:
      // - If we have 2 very strong cards (s1 >= 10), lead mid/high to seize primera unless slow-playing
      // - If we have one brava (>= 12) and trash (<= 5, <= 6), often bait with weakest or lead brava depending on slowPlayBias
      if (strongest.strength >= 12 && mid.strength <= 6) {
        return rng() < profile.slowPlayBias ? weakest.card.id : strongest.card.id;
      }
      if (mid.strength >= 9) {
        // Two solid cards: lead mid to win/draw primera and keep strongest for 2nd/3rd!
        return rng() < 0.78 ? mid.card.id : strongest.card.id;
      }
      if (strongest.strength >= 9 && mid.strength >= 5) {
        return rng() < 0.65 ? strongest.card.id : mid.card.id;
      }
      // Weak hand: lead mid or weakest
      return rng() < 0.5 ? weakest.card.id : mid.card.id;
    }
    return strongest.card.id;
  }

  if (obs.trickIndex === 1) {
    if (evalData.myTrickWins === 1) {
      // Won 1st: if strong card >= 11, save it for 3rd if the other is weak? Actually throwing weak forces opp to waste high card in 2nd, leaving our 11+ in 3rd!
      if (strongest.strength >= 11 && weakest.strength <= 6 && rng() < 0.65 + profile.slowPlayBias * 0.25) {
        return weakest.card.id;
      }
      return strongest.card.id;
    }
    // Tied 1st or lost 1st: MUST lead strongest in 2nd!
    return strongest.card.id;
  }

  return playActions[0]!.cardId;
}

/**
 * Heuristic Envido & Truco decision for L1 (Novato), L2 (Aficionado), and L3 (Parroquiano).
 */
export function chooseHeuristicAction(
  obs: PlayerObservation,
  evalData: HandEvaluation,
  difficulty: DifficultyId,
  profile: PersonalityProfile,
  rng: () => number,
): Action {
  const legal = obs.legalActions;
  const find = (type: Action['type']): Action | undefined => legal.find((a) => a.type === type);

  // Mandatory Flor declaration in trick 0
  const florDecl = find('DECLARE_FLOR');
  if (florDecl) {
    return florDecl;
  }

  // Flor response for L1-L3
  if (obs.phase === 'AWAITING_FLOR_RESPONSE') {
    const score = evalData.myFlorScore;
    if (difficulty === 'muy_facil') {
      if (obs.flor.level === 'FLOR' && score >= 28 && find('CONTRAFLOR') && rng() < 0.35) {
        return find('CONTRAFLOR')!;
      }
      return find('CON_FLOR_QUIERO') ?? legal[0]!;
    }
    if (score >= 33 && find('CONTRAFLOR_RESTO') && rng() < 0.5 * profile.aggression) {
      return find('CONTRAFLOR_RESTO')!;
    }
    if (score >= 30 && find('CONTRAFLOR') && rng() < 0.65 * profile.aggression) {
      return find('CONTRAFLOR')!;
    }
    if (obs.flor.level === 'CONTRAFLOR_RESTO' && score < 29 + profile.callThresholdShift * 20) {
      return find('CON_FLOR_ME_ACHICO') ?? find('CON_FLOR_QUIERO')!;
    }
    if (obs.flor.level === 'CONTRAFLOR' && score < 25 + profile.callThresholdShift * 20) {
      return find('CON_FLOR_ME_ACHICO') ?? find('CON_FLOR_QUIERO')!;
    }
    return find('CON_FLOR_QUIERO') ?? legal[0]!;
  }

  // Envido response (L1-L3)
  if (obs.phase === 'AWAITING_ENVIDO_RESPONSE') {
    const myEnv = evalData.myEnvidoScore;
    const chainLen = obs.envido.chain.length;
    const hasFalta = obs.envido.chain.includes('FALTA_ENVIDO');

    if (difficulty === 'muy_facil') {
      // Novato pays Envidos down to 22-23 and ignores Mano
      if (hasFalta) {
        return myEnv >= 28 ? find('ACCEPT_ENVIDO')! : find('REJECT_ENVIDO')!;
      }
      if (myEnv >= 22) {
        if (myEnv >= 30 && find('CALL_REAL_ENVIDO') && rng() < 0.25) {
          return find('CALL_REAL_ENVIDO')!;
        }
        return find('ACCEPT_ENVIDO')!;
      }
      return find('REJECT_ENVIDO')!;
    }

    if (difficulty === 'facil') {
      // Aficionado uses static threshold without differentiating Mano/Pie
      const req = hasFalta ? 30 : chainLen >= 2 ? 28 : 25;
      if (myEnv >= req) {
        if (myEnv >= 31 && find('CALL_ENVIDO') && rng() < 0.3 * profile.aggression) {
          return find('CALL_ENVIDO')!;
        }
        return find('ACCEPT_ENVIDO')!;
      }
      return find('REJECT_ENVIDO')!;
    }

    // Normal (L3): exact static Mano vs Pie Envido distribution
    const winP = getStaticEnvidoWinProbability(myEnv, evalData.iAmMano);
    const shift = profile.callThresholdShift;
    if (hasFalta) {
      if (winP >= 0.72 + shift) return find('ACCEPT_ENVIDO')!;
      return find('REJECT_ENVIDO')!;
    }
    const acceptReq = (chainLen >= 2 ? 0.58 : 0.44) + shift;
    const raiseReq = (chainLen >= 2 ? 0.86 : 0.76) + shift;
    if (winP >= raiseReq) {
      if (winP >= 0.9 && find('CALL_FALTA_ENVIDO') && rng() < 0.35 * profile.aggression) {
        return find('CALL_FALTA_ENVIDO')!;
      }
      if (find('CALL_REAL_ENVIDO') && rng() < 0.45 * profile.aggression) {
        return find('CALL_REAL_ENVIDO')!;
      }
      if (find('CALL_ENVIDO') && rng() < 0.55 * profile.aggression) {
        return find('CALL_ENVIDO')!;
      }
    }
    if (winP >= acceptReq || (rng() < 0.06 * profile.bluffRate && myEnv >= 23)) {
      return find('ACCEPT_ENVIDO')!;
    }
    return find('REJECT_ENVIDO')!;
  }

  // Envido opening during PLAYING (trick 0) or interrupting Truco 1 in trick 0
  const canEnvido = find('CALL_ENVIDO') || find('CALL_REAL_ENVIDO') || find('CALL_FALTA_ENVIDO');
  if (canEnvido && obs.trickIndex === 0) {
    const myEnv = evalData.myEnvidoScore;
    if (difficulty === 'muy_facil') {
      // Novato opens Envido conservatively and ignores Mano/Pie advantage
      if (myEnv >= 27 && find('CALL_ENVIDO') && rng() < 0.45) {
        return find('CALL_ENVIDO')!;
      }
      if (myEnv <= 20 && find('CALL_ENVIDO') && rng() < 0.02) {
        return find('CALL_ENVIDO')!;
      }
    } else if (difficulty === 'facil') {
      if (myEnv >= 27 && find('CALL_ENVIDO') && rng() < 0.75 * profile.aggression) {
        return find('CALL_ENVIDO')!;
      }
      if (myEnv < 23 && find('CALL_ENVIDO') && rng() < 0.05 * profile.bluffRate) {
        return find('CALL_ENVIDO')!;
      }
    } else {
      // L3: Mano vs Pie exact marginal probability
      const winP = getStaticEnvidoWinProbability(myEnv, evalData.iAmMano);
      if (winP >= 0.82 && find('CALL_REAL_ENVIDO') && rng() < 0.4 * profile.aggression) {
        return find('CALL_REAL_ENVIDO')!;
      }
      if (winP >= 0.56 + profile.callThresholdShift && find('CALL_ENVIDO') && rng() < 0.85) {
        return find('CALL_ENVIDO')!;
      }
      if (myEnv <= 23 && find('CALL_ENVIDO') && rng() < 0.1 * profile.bluffRate) {
        return find('CALL_ENVIDO')!;
      }
    }
  }

  // AWAITING_TRUCO_RESPONSE (L1-L3)
  if (obs.phase === 'AWAITING_TRUCO_RESPONSE') {
    const pot = evalData.twoTrickPotential;
    const pending = obs.truco.pendingLevel ?? 1;

    if (difficulty === 'muy_facil') {
      // Novato evaluates Truco naively using figure-inflated card average, ignoring Mano/ties
      const naiveAvg =
        obs.myHand.reduce((acc, c) => {
          const s = getTrucoStrength(c);
          const inflated = c.rank >= 10 ? s + 4.0 : s;
          return acc + Math.min(14, inflated);
        }, 0) / Math.max(1, obs.myHand.length);
      const naivePot = naiveAvg / 14 + (rng() - 0.5) * 0.28;
      if (naivePot >= 0.44) {
        if (naivePot >= 0.72 && find('CALL_RETRUCO') && rng() < 0.35) {
          return find('CALL_RETRUCO')!;
        }
        return find('ACCEPT_TRUCO')!;
      }
      return find('REJECT_TRUCO') ?? find('GO_TO_MAZO') ?? legal[0]!;
    }

    if (difficulty === 'facil') {
      // Aficionado over-folds to Retruco/Vale4
      const req = pending === 1 ? 0.46 : pending === 2 ? 0.65 : 0.78;
      if (pot >= req + profile.callThresholdShift * 0.5) {
        if (pending === 1 && pot >= 0.78 && find('CALL_RETRUCO') && rng() < 0.35 * profile.aggression) {
          return find('CALL_RETRUCO')!;
        }
        return find('ACCEPT_TRUCO')!;
      }
      return find('REJECT_TRUCO') ?? find('GO_TO_MAZO') ?? legal[0]!;
    }

    // L3 (Normal)
    const req = (pending === 1 ? 0.39 : pending === 2 ? 0.5 : 0.6) + profile.callThresholdShift;
    const raiseReq = (pending === 1 ? 0.72 : 0.84) + profile.callThresholdShift;
    if (pot >= raiseReq && rng() < 0.55 * profile.aggression) {
      const raiseAct = find('CALL_RETRUCO') ?? find('CALL_VALE_CUATRO');
      if (raiseAct) return raiseAct;
    }
    if (pot >= req) {
      return find('ACCEPT_TRUCO')!;
    }
    // Occasional counter-bluff raise with weak hand if bluffer
    if (pending === 1 && pot < 0.32 && rng() < 0.06 * profile.bluffRate && find('CALL_RETRUCO')) {
      return find('CALL_RETRUCO')!;
    }
    return find('REJECT_TRUCO') ?? find('GO_TO_MAZO') ?? legal[0]!;
  }

  // PLAYING phase: Truco/Retruco/Vale4 call or Mazo or Play Card
  const trucoCall = find('CALL_TRUCO') ?? find('CALL_RETRUCO') ?? find('CALL_VALE_CUATRO');
  if (trucoCall) {
    const pot = evalData.twoTrickPotential;
    if (difficulty === 'muy_facil') {
      const naiveAvg =
        obs.myHand.reduce((acc, c) => {
          const s = getTrucoStrength(c);
          return acc + Math.min(14, c.rank >= 10 ? s + 4.0 : s);
        }, 0) / Math.max(1, obs.myHand.length);
      if (naiveAvg / 14 >= 0.56 && rng() < 0.5) return trucoCall;
      if (pot < 0.3 && rng() < 0.025) return trucoCall;
    } else if (difficulty === 'facil') {
      const th = trucoCall.type === 'CALL_TRUCO' ? 0.56 : 0.72;
      if (pot >= th && rng() < 0.55 * profile.aggression) return trucoCall;
      if (pot < 0.3 && rng() < 0.06 * profile.bluffRate) return trucoCall;
    } else {
      // L3 (Normal): value call or calibrated bluff, respecting slow-play on trick 0
      const baseTh = trucoCall.type === 'CALL_TRUCO' ? 0.56 : trucoCall.type === 'CALL_RETRUCO' ? 0.66 : 0.76;
      const slowPenalty = obs.trickIndex === 0 && pot >= 0.75 ? profile.slowPlayBias * 0.35 : 0;
      if (pot >= baseTh + profile.callThresholdShift && rng() < (0.72 - slowPenalty) * profile.aggression) {
        return trucoCall;
      }
      if (pot < 0.35 && obs.trickIndex >= 1 && rng() < 0.11 * profile.bluffRate) {
        return trucoCall;
      }
    }
  }

  // Mazo check for L3 in hopeless trick 1/2 (never mazo in trick 0 where it costs 2, unless no other choice)
  if (difficulty === 'normal' && obs.trickIndex >= 1 && evalData.twoTrickPotential <= 0.02 && find('GO_TO_MAZO')) {
    if (obs.truco.level >= 1 && rng() < 0.4) {
      return find('GO_TO_MAZO')!;
    }
  }

  const cardId = selectCardToPlay(obs, evalData, difficulty, profile, rng);
  const playAction = legal.find((a) => a.type === 'PLAY_CARD' && a.cardId === cardId);
  return playAction ?? legal[0]!;
}
