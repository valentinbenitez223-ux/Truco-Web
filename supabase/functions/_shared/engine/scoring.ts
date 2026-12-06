import { RulesConfig, SeatId, SeatState, TeamId, TeamState, TrucoResponderMode } from './types.ts';

export function isInBuenas(score: number, targetScore: 15 | 30): boolean {
  return targetScore === 30 && score >= 15;
}

/**
 * Computes Falta Envido points according to the configured rule variant.
 */
export function calculateFaltaEnvidoPoints(
  scores: readonly [number, number],
  config: RulesConfig,
): number {
  if (config.isPicaPicaDuel === true) {
    return 6;
  }
  const maxS = Math.max(scores[0], scores[1]);
  if (config.targetScore === 15) {
    return Math.max(0, 15 - maxS);
  }

  switch (config.faltaEnvidoMode) {
    case 'estandar_malas_partido':
      return maxS < 15 ? 30 : Math.max(0, 30 - maxS);
    case 'siempre_al_puntero':
      return Math.max(0, 30 - maxS);
    case 'dos_faltas_litoral':
      return maxS < 15 ? 15 - maxS : Math.max(0, 30 - maxS);
  }
}

export function awardPoints(
  teams: readonly [TeamState, TeamState],
  teamId: TeamId,
  points: number,
  targetScore: 15 | 30,
): {
  readonly teams: readonly [TeamState, TeamState];
  readonly newScore: number;
  readonly reachedTarget: boolean;
} {
  const team0 = teams[0];
  const team1 = teams[1];
  const targetTeam = teamId === 0 ? team0 : team1;
  const newScore = Math.min(targetScore, targetTeam.score + points);
  const updatedTeam: TeamState = { id: teamId, score: newScore };
  const updatedTeams: readonly [TeamState, TeamState] =
    teamId === 0 ? [updatedTeam, team1] : [team0, updatedTeam];

  return {
    teams: updatedTeams,
    newScore,
    reachedTarget: newScore >= targetScore,
  };
}

export function getNextSeat(seatId: SeatId, seatCount: number): SeatId {
  return (seatId + 1) % seatCount;
}

export function hasActiveSeatOnTeam(teamId: TeamId, seats: readonly SeatState[]): boolean {
  return seats.some((s) => s.teamId === teamId && !s.hasFolded);
}

export function getFirstActiveSeatFrom(startSeatId: SeatId, seats: readonly SeatState[]): SeatId {
  const count = seats.length;
  for (let offset = 0; offset < count; offset += 1) {
    const candidateId = (startSeatId + offset) % count;
    if (!seats[candidateId]?.hasFolded) {
      return candidateId;
    }
  }
  return startSeatId;
}

export function getNextActiveSeat(seatId: SeatId, seats: readonly SeatState[]): SeatId {
  return getFirstActiveSeatFrom(getNextSeat(seatId, seats.length), seats);
}

/**
 * Returns true if `seatId` is one of the two Pies (last player per team to act).
 * In 1v1 (`seatCount === 2`), both seats are Pie; in 2v2 (`seatCount === 4`),
 * offsets 2 and 3 from Mano are the two Pies.
 */
export function isTeamPie(seatId: SeatId, manoSeatId: SeatId, seatCount: number): boolean {
  const offset = (seatId - manoSeatId + seatCount) % seatCount;
  return offset >= seatCount - 2;
}

export function getOpposingTeamPieSeat(
  callerSeatId: SeatId,
  manoSeatId: SeatId,
  seats: readonly SeatState[],
): SeatId {
  const caller = getSeatById(seats, callerSeatId);
  for (let offset = seats.length - 1; offset >= 0; offset -= 1) {
    const candidateId = (manoSeatId + offset) % seats.length;
    const candidate = getSeatById(seats, candidateId);
    if (candidate.teamId !== caller.teamId && !candidate.hasFolded) {
      return candidateId;
    }
  }
  return getOpposingSeat(callerSeatId, seats);
}

/**
 * Resolves the Truco responder seat under ASART team rules:
 * - In `'captain_seat_0'` mode (default for local play vs bots), any rival team call
 *   in 2v2 / 3v3 routes to Seat 0 even if folded while teammates remain active.
 * - In `'team_pie'` mode (online multiplayer), routes to the active opposing Pie seat.
 */
export function getTrucoResponderSeat(
  callerSeatId: SeatId,
  seats: readonly SeatState[],
  manoSeatId: SeatId = 0,
  mode: TrucoResponderMode = 'captain_seat_0',
): SeatId {
  const caller = getSeatById(seats, callerSeatId);
  if (seats.length > 2) {
    if (mode === 'team_pie') {
      return getOpposingTeamPieSeat(callerSeatId, manoSeatId, seats);
    }
    if (caller.teamId === 1) {
      return 0;
    }
  }
  for (let offset = 1; offset < seats.length; offset += 1) {
    const candidateId = (callerSeatId + offset) % seats.length;
    const candidate = getSeatById(seats, candidateId);
    if (candidate.teamId !== caller.teamId && !candidate.hasFolded) {
      return candidateId;
    }
  }
  return getOpposingSeat(callerSeatId, seats);
}

export function getOpposingTeam(teamId: TeamId): TeamId {
  return teamId === 0 ? 1 : 0;
}

export function getOpposingSeat(seatId: SeatId, seats: readonly SeatState[]): SeatId {
  const caller = getSeatById(seats, seatId);
  for (let offset = 1; offset < seats.length; offset += 1) {
    const candidateId = (seatId + offset) % seats.length;
    const candidate = getSeatById(seats, candidateId);
    if (candidate.teamId !== caller.teamId) {
      return candidateId;
    }
  }
  throw new Error(`No opposing seat found for seat ${seatId}`);
}

export function getSeatById(seats: readonly SeatState[], seatId: SeatId): SeatState {
  const seat = seats[seatId];
  if (!seat) {
    throw new Error(`Invalid seatId: ${seatId}`);
  }
  return seat;
}
