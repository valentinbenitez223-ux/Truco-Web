import { compareCards, getTrucoStrength } from './cards.js';
import { getSeatById } from './scoring.js';
import {
  MatchState,
  SeatId,
  SeatState,
  TeamId,
  TrickOutcome,
  TrickPlay,
  TrucoLevel,
} from './types.js';

export function getAcceptedTrucoValue(level: TrucoLevel): number {
  switch (level) {
    case 0:
      return 0;
    case 1:
      return 2;
    case 2:
      return 3;
    case 3:
      return 4;
  }
}

export function getHandStake(level: TrucoLevel): number {
  return Math.max(1, getAcceptedTrucoValue(level));
}

export function getDeclinedTrucoPoints(pendingLevel: 1 | 2 | 3): number {
  return pendingLevel;
}

function isBlockedByFourInThird(state: MatchState, seat: SeatState): boolean {
  if (state.config.allowTrucoOnFourInThird || state.trickIndex !== 2) {
    return false;
  }
  const lastCard = seat.hand[0];
  if (!seat.hasFolded && seat.hand.length === 1 && lastCard && getTrucoStrength(lastCard) === 1) {
    return true;
  }
  const thirdTrick = state.tricks[2];
  if (thirdTrick) {
    for (const play of thirdTrick.plays) {
      if (
        getTrucoStrength(play.card) === 1 &&
        (play.seatId === seat.seatId || getSeatById(state.seats, play.seatId).teamId !== seat.teamId)
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Checks whether the active seat in PLAYING can call or raise Truco.
 */
export function getAvailableTrucoCallInPlaying(
  state: MatchState,
  seat: SeatState,
): 'CALL_TRUCO' | 'CALL_RETRUCO' | 'CALL_VALE_CUATRO' | null {
  if (isBlockedByFourInThird(state, seat)) {
    return null;
  }

  if (state.truco.level === 0) {
    return 'CALL_TRUCO';
  }
  if (state.truco.level === 1 && state.truco.quieroOwner === seat.teamId) {
    return 'CALL_RETRUCO';
  }
  if (state.truco.level === 2 && state.truco.quieroOwner === seat.teamId) {
    return 'CALL_VALE_CUATRO';
  }
  return null;
}

export function canRaiseTrucoWhileResponding(
  state: MatchState,
  seat: SeatState,
): 'CALL_RETRUCO' | 'CALL_VALE_CUATRO' | null {
  if (isBlockedByFourInThird(state, seat)) {
    return null;
  }
  if (state.truco.pendingLevel === 1) return 'CALL_RETRUCO';
  if (state.truco.pendingLevel === 2) return 'CALL_VALE_CUATRO';
  return null;
}

export function calculateMazoPoints(state: MatchState): number {
  if (state.phase === 'AWAITING_TRUCO_RESPONSE' && state.truco.pendingLevel !== null) {
    return getDeclinedTrucoPoints(state.truco.pendingLevel);
  }
  const base = getHandStake(state.truco.level);
  const primeraExtra =
    state.config.mazoPrimeraValeDos &&
    state.trickIndex === 0 &&
    state.envido.status === 'OPEN' &&
    state.flor.status !== 'RESOLVED'
      ? 1
      : 0;
  return base + primeraExtra;
}

/**
 * Resolves a single trick's winner across all played cards.
 * Opposing teams tying for highest strength yields a parda ('TIE').
 */
export function resolveTrickWinner(
  plays: readonly TrickPlay[],
  seats: readonly SeatState[],
): { readonly winnerTeam: TrickOutcome; readonly winnerSeatId: SeatId | null } {
  let maxStrength = -1;
  let winningPlays: TrickPlay[] = [];

  for (const play of plays) {
    const strength = getTrucoStrength(play.card);
    if (strength > maxStrength) {
      maxStrength = strength;
      winningPlays = [play];
    } else if (strength === maxStrength) {
      winningPlays.push(play);
    }
  }

  const firstWin = winningPlays[0];
  if (!firstWin) {
    throw new Error('Cannot resolve empty trick');
  }

  const firstTeam = getSeatById(seats, firstWin.seatId).teamId;
  for (let i = 1; i < winningPlays.length; i += 1) {
    const play = winningPlays[i]!;
    const team = getSeatById(seats, play.seatId).teamId;
    if (team !== firstTeam) {
      return { winnerTeam: 'TIE', winnerSeatId: null };
    }
  }

  // Within a winning team, pick the earliest played strongest card (already ordered in plays).
  // Use compareCards check to satisfy consistent comparison semantics.
  let bestPlay = firstWin;
  for (let i = 1; i < winningPlays.length; i += 1) {
    const play = winningPlays[i]!;
    if (compareCards(play.card, bestPlay.card) > 0) {
      bestPlay = play;
    }
  }

  return { winnerTeam: firstTeam, winnerSeatId: bestPlay.seatId };
}

/**
 * Evaluates the 15 canonical terminal trick trajectories (M, P, T).
 * Returns null if the hand must continue to the next trick.
 */
export function determineHandWinnerFromTricks(
  outcomes: readonly TrickOutcome[],
  manoTeamId: TeamId,
): TeamId | null {
  if (outcomes.length < 2) {
    return null;
  }

  const r0 = outcomes[0]!;
  const r1 = outcomes[1]!;

  if (outcomes.length === 2) {
    if (r0 !== 'TIE' && (r1 === r0 || r1 === 'TIE')) {
      return r0;
    }
    if (r0 === 'TIE' && r1 !== 'TIE') {
      return r1;
    }
    return null;
  }

  const r2 = outcomes[2]!;
  if (r2 !== 'TIE') {
    return r2;
  }
  if (r0 !== 'TIE') {
    return r0;
  }
  return manoTeamId;
}
