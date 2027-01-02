import { getEnvidoCardValue } from './cards.js';
import { getNextSeat, getSeatById } from './scoring.js';
import { Card, DomainEvent, EnvidoCall, SeatId, SeatState, TeamId } from './types.js';

export interface EnvidoChainSpec {
  readonly wantPoints: number | 'FALTA';
  readonly declinePoints: number;
  readonly allowedRaises: readonly EnvidoCall[];
}

const CALL_TO_CODE: Record<EnvidoCall, string> = {
  ENVIDO: 'E',
  REAL_ENVIDO: 'RE',
  FALTA_ENVIDO: 'FE',
};

/**
 * Exact 11 canonical ASART Envido chains and their legal continuations.
 */
const ENVIDO_CHAIN_TABLE: Readonly<Record<string, EnvidoChainSpec>> = {
  E: { wantPoints: 2, declinePoints: 1, allowedRaises: ['ENVIDO', 'REAL_ENVIDO', 'FALTA_ENVIDO'] },
  RE: { wantPoints: 3, declinePoints: 1, allowedRaises: ['FALTA_ENVIDO'] },
  FE: { wantPoints: 'FALTA', declinePoints: 1, allowedRaises: [] },
  'E-E': { wantPoints: 4, declinePoints: 2, allowedRaises: ['REAL_ENVIDO', 'FALTA_ENVIDO'] },
  'E-RE': { wantPoints: 5, declinePoints: 2, allowedRaises: ['FALTA_ENVIDO'] },
  'E-FE': { wantPoints: 'FALTA', declinePoints: 2, allowedRaises: [] },
  'RE-FE': { wantPoints: 'FALTA', declinePoints: 3, allowedRaises: [] },
  'E-E-RE': { wantPoints: 7, declinePoints: 4, allowedRaises: ['FALTA_ENVIDO'] },
  'E-E-FE': { wantPoints: 'FALTA', declinePoints: 4, allowedRaises: [] },
  'E-RE-FE': { wantPoints: 'FALTA', declinePoints: 5, allowedRaises: [] },
  'E-E-RE-FE': { wantPoints: 'FALTA', declinePoints: 7, allowedRaises: [] },
};

export function encodeEnvidoChain(chain: readonly EnvidoCall[]): string {
  return chain.map((call) => CALL_TO_CODE[call]).join('-');
}

export function getEnvidoChainSpec(chain: readonly EnvidoCall[]): EnvidoChainSpec | null {
  const key = encodeEnvidoChain(chain);
  return ENVIDO_CHAIN_TABLE[key] ?? null;
}

export function isValidEnvidoChain(chain: readonly EnvidoCall[]): boolean {
  return getEnvidoChainSpec(chain) !== null;
}

export function getAllowedEnvidoRaises(chain: readonly EnvidoCall[]): readonly EnvidoCall[] {
  if (chain.length === 0) {
    return ['ENVIDO', 'REAL_ENVIDO', 'FALTA_ENVIDO'];
  }
  const spec = getEnvidoChainSpec(chain);
  return spec ? spec.allowedRaises : [];
}

/**
 * Computes Envido points strictly from a seat's 3-card initial hand.
 */
export function calculateEnvidoPoints(cards: readonly [Card, Card, Card]): number {
  const suits = new Map<Card['suit'], number[]>();
  let maxSingle = 0;

  for (const card of cards) {
    const val = getEnvidoCardValue(card);
    if (val > maxSingle) {
      maxSingle = val;
    }
    const list = suits.get(card.suit);
    if (list) {
      list.push(val);
    } else {
      suits.set(card.suit, [val]);
    }
  }

  let best = maxSingle;
  for (const values of suits.values()) {
    if (values.length >= 2) {
      const sorted = values.slice().sort((a, b) => b - a);
      const twoSum = 20 + (sorted[0] ?? 0) + (sorted[1] ?? 0);
      if (twoSum > best) {
        best = twoSum;
      }
    }
  }

  return best;
}

/**
 * Resolves Envido showdown in counterclockwise order starting from Mano.
 * Ties favor Mano (or the seat closest to Mano); non-beating seats say "Son buenas" without revealing their score.
 */
export function resolveEnvidoShowdown(
  seats: readonly SeatState[],
  manoSeatId: SeatId,
): {
  readonly winnerTeam: TeamId;
  readonly winnerSeatId: SeatId;
  readonly winningScore: number;
  readonly updatedSeats: readonly SeatState[];
  readonly events: readonly DomainEvent[];
} {
  const seatCount = seats.length;
  const updated = seats.slice();
  const events: DomainEvent[] = [];

  let bestScore = -1;
  let winnerSeatId = manoSeatId;
  let winnerTeam = getSeatById(seats, manoSeatId).teamId;
  let declaredFirst = false;

  let cursor = manoSeatId;
  for (let i = 0; i < seatCount; i += 1) {
    const seat = getSeatById(updated, cursor);
    if (!seat.hasFolded) {
      const score = calculateEnvidoPoints(seat.initialHand);

      if (!declaredFirst || score > bestScore) {
        declaredFirst = true;
        bestScore = score;
        winnerSeatId = cursor;
        winnerTeam = seat.teamId;
        updated[cursor] = { ...seat, declaredEnvido: score };
        events.push({ type: 'ENVIDO_SCORE_DECLARED', seatId: cursor, score });
      } else if (seatCount <= 2 || seat.teamId !== winnerTeam) {
        updated[cursor] = { ...seat, saidSonBuenas: true };
        events.push({ type: 'ENVIDO_SON_BUENAS', seatId: cursor });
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
