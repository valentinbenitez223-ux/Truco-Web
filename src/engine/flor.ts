import { getEnvidoCardValue } from './cards.js';
import { calculateFaltaEnvidoPoints, getNextSeat, getSeatById } from './scoring.js';
import { Card, DomainEvent, FlorLevel, RulesConfig, SeatId, SeatState, TeamId } from './types.js';

/**
 * Checks whether a seat's 3-card initial hand forms a Flor (all same suit).
 */
export function hasFlor(cards: readonly [Card, Card, Card]): boolean {
  return cards[0].suit === cards[1].suit && cards[1].suit === cards[2].suit;
}

/**
 * Computes Flor points (20..38) strictly from a seat's 3-card initial hand.
 */
export function calculateFlorPoints(cards: readonly [Card, Card, Card]): number {
  if (!hasFlor(cards)) {
    throw new Error('Cannot calculate Flor points on a hand without Flor');
  }
  return (
    20 +
    getEnvidoCardValue(cards[0]) +
    getEnvidoCardValue(cards[1]) +
    getEnvidoCardValue(cards[2])
  );
}

export function hasUndeclaredFlor(seat: SeatState, config: RulesConfig): boolean {
  return config.withFlor && !seat.hasDeclaredFlor && hasFlor(seat.initialHand);
}

export function getFlorAcceptPoints(
  level: Exclude<FlorLevel, 'NONE'>,
  florParticipantCount: number,
  scores: readonly [number, number],
  config: RulesConfig,
): number {
  if (level === 'CONTRAFLOR_RESTO') {
    return calculateFaltaEnvidoPoints(scores, config);
  }
  if (level === 'CONTRAFLOR') {
    return 6;
  }
  if (config.florScoringMode === 'acumulativa_casi') {
    return 3 * florParticipantCount;
  }
  return 4;
}

export function getFlorAchicoPoints(
  level: Exclude<FlorLevel, 'NONE'>,
  cameFromContraflor: boolean,
): number {
  if (level === 'FLOR') return 3;
  if (level === 'CONTRAFLOR') return 4;
  return cameFromContraflor ? 6 : 4;
}

/**
 * Resolves Flor showdown among participating seats in counterclockwise order from Mano.
 */
export function resolveFlorShowdown(
  seats: readonly SeatState[],
  participatingSeatIds: readonly SeatId[],
  manoSeatId: SeatId,
): {
  readonly winnerTeam: TeamId;
  readonly winnerSeatId: SeatId;
  readonly winningScore: number;
  readonly updatedSeats: readonly SeatState[];
  readonly events: readonly DomainEvent[];
} {
  const seatCount = seats.length;
  const participantSet = new Set(participatingSeatIds);
  const updated = seats.slice();
  const events: DomainEvent[] = [];

  let bestScore = -1;
  let winnerSeatId = participatingSeatIds[0] ?? manoSeatId;
  let winnerTeam = getSeatById(seats, winnerSeatId).teamId;
  let declaredFirst = false;

  let cursor = manoSeatId;
  for (let i = 0; i < seatCount; i += 1) {
    if (participantSet.has(cursor)) {
      const seat = getSeatById(updated, cursor);
      const score = calculateFlorPoints(seat.initialHand);
      if (!declaredFirst || score > bestScore) {
        declaredFirst = true;
        bestScore = score;
        winnerSeatId = cursor;
        winnerTeam = seat.teamId;
        updated[cursor] = { ...seat, declaredFlor: score };
        events.push({ type: 'FLOR_SCORE_DECLARED', seatId: cursor, score });
      } else {
        updated[cursor] = { ...seat, saidSonBuenas: true };
        events.push({ type: 'FLOR_SON_BUENAS', seatId: cursor });
      }
    }
    cursor = getNextSeat(cursor, seatCount);
  }

  return {
    winnerTeam,
    winnerSeatId,
    winningScore: bestScore,
    updatedSeats: updated,
    events,
  };
}
