import { SeatId, TeamId, TeamState } from '../engine/index.js';

export type TableSeatLayout =
  | {
      readonly playerCount: 2;
      readonly myTeam: TeamId;
      readonly oppTeam: TeamId;
      readonly bottom: SeatId;
      readonly top: SeatId;
    }
  | {
      readonly playerCount: 4;
      readonly myTeam: TeamId;
      readonly oppTeam: TeamId;
      readonly bottom: SeatId;
      readonly west: SeatId;
      readonly north: SeatId;
      readonly east: SeatId;
    }
  | {
      readonly playerCount: 6;
      readonly myTeam: TeamId;
      readonly oppTeam: TeamId;
      readonly bottom: SeatId;
      readonly sw: SeatId;
      readonly nw: SeatId;
      readonly north: SeatId;
      readonly ne: SeatId;
      readonly se: SeatId;
    };

export function getViewerTeamId(viewerSeatId: SeatId = 0): TeamId {
  return ((((viewerSeatId % 2) + 2) % 2) as TeamId);
}

export function getOpposingViewerTeamId(viewerSeatId: SeatId = 0): TeamId {
  return getViewerTeamId(viewerSeatId) === 0 ? 1 : 0;
}

export function getRelativeOffset(
  seatId: SeatId,
  viewerSeatId: SeatId,
  playerCount: 2 | 4 | 6,
): number {
  return (((seatId - viewerSeatId) % playerCount) + playerCount) % playerCount;
}

export function getSeatAtRelativeOffset(
  viewerSeatId: SeatId,
  offset: number,
  playerCount: 2 | 4 | 6,
): SeatId {
  return (((viewerSeatId + offset) % playerCount) + playerCount) % playerCount;
}

export function getRelativeTeams(
  teams: readonly [TeamState, TeamState],
  viewerSeatId: SeatId = 0,
): readonly [TeamState, TeamState] {
  return getViewerTeamId(viewerSeatId) === 0 ? teams : [teams[1], teams[0]];
}

export function getRelativeScores(
  scores: readonly [number, number],
  viewerSeatId: SeatId = 0,
): readonly [number, number] {
  return getViewerTeamId(viewerSeatId) === 0 ? scores : [scores[1], scores[0]];
}

export function getTableSeatLayout(
  playerCount: 2 | 4 | 6,
  viewerSeatId: SeatId = 0,
): TableSeatLayout {
  const myTeam = getViewerTeamId(viewerSeatId);
  const oppTeam: TeamId = myTeam === 0 ? 1 : 0;
  if (playerCount === 2) {
    return {
      playerCount: 2,
      myTeam,
      oppTeam,
      bottom: getSeatAtRelativeOffset(viewerSeatId, 0, 2),
      top: getSeatAtRelativeOffset(viewerSeatId, 1, 2),
    };
  }
  if (playerCount === 4) {
    return {
      playerCount: 4,
      myTeam,
      oppTeam,
      bottom: getSeatAtRelativeOffset(viewerSeatId, 0, 4),
      west: getSeatAtRelativeOffset(viewerSeatId, 1, 4),
      north: getSeatAtRelativeOffset(viewerSeatId, 2, 4),
      east: getSeatAtRelativeOffset(viewerSeatId, 3, 4),
    };
  }
  return {
    playerCount: 6,
    myTeam,
    oppTeam,
    bottom: getSeatAtRelativeOffset(viewerSeatId, 0, 6),
    sw: getSeatAtRelativeOffset(viewerSeatId, 1, 6),
    nw: getSeatAtRelativeOffset(viewerSeatId, 2, 6),
    north: getSeatAtRelativeOffset(viewerSeatId, 3, 6),
    ne: getSeatAtRelativeOffset(viewerSeatId, 4, 6),
    se: getSeatAtRelativeOffset(viewerSeatId, 5, 6),
  };
}

export function getDefaultSeatShortTag(
  seatId: SeatId,
  playerCount: 4 | 6,
  viewerSeatId: SeatId = 0,
): string {
  const offset = getRelativeOffset(seatId, viewerSeatId, playerCount);
  if (offset === 0) {
    return 'Vos';
  }
  if (playerCount === 4) {
    switch (offset) {
      case 1:
        return 'Oeste';
      case 2:
        return 'Comp';
      case 3:
        return 'Este';
      default:
        return `J${seatId + 1}`;
    }
  }
  switch (offset) {
    case 1:
      return 'R1';
    case 2:
      return 'C2';
    case 3:
      return 'R3';
    case 4:
      return 'C4';
    case 5:
      return 'R5';
    default:
      return `J${seatId + 1}`;
  }
}

export function getRelativeSeatShortTag(
  seatId: SeatId,
  playerCount: 4 | 6,
  viewerSeatId: SeatId = 0,
  seatNames?: Readonly<Record<number, string>>,
): string {
  const offset = getRelativeOffset(seatId, viewerSeatId, playerCount);
  if (offset === 0) {
    return 'Vos';
  }
  const customName = seatNames?.[seatId]?.trim();
  const defaultTag = getDefaultSeatShortTag(seatId, playerCount, viewerSeatId);
  if (customName && customName.length > 0) {
    // Preserve exact default short tags when seatNames matches default actor names
    if (
      customName === defaultTag ||
      (offset === 2 && playerCount === 4 && customName === 'Compañero') ||
      (playerCount === 6 &&
        ((offset === 1 && customName === 'Rival 1') ||
          (offset === 2 && customName === 'Comp. 2') ||
          (offset === 3 && customName === 'Rival 3') ||
          (offset === 4 && customName === 'Comp. 4') ||
          (offset === 5 && customName === 'Rival 5')))
    ) {
      return defaultTag;
    }
    return customName.slice(0, 5);
  }
  return defaultTag;
}
