import { DivisionSpec, TournamentPlacement, TournamentSize } from './types.js';

export const MIN_ELO = 600;
export const INITIAL_HUMAN_ELO = 1100;

export const DIVISIONS: readonly DivisionSpec[] = [
  {
    id: 'bronce',
    name: 'Bronce',
    subtitle: 'Novato',
    minElo: 0,
    maxElo: 1049,
    badgeSymbol: '◈',
  },
  {
    id: 'plata',
    name: 'Plata',
    subtitle: 'Aficionado',
    minElo: 1050,
    maxElo: 1224,
    badgeSymbol: '◆',
  },
  {
    id: 'oro',
    name: 'Oro',
    subtitle: 'Parroquiano',
    minElo: 1225,
    maxElo: 1399,
    badgeSymbol: '★',
  },
  {
    id: 'platino',
    name: 'Platino',
    subtitle: 'Baqueano',
    minElo: 1400,
    maxElo: 1574,
    badgeSymbol: '✦',
  },
  {
    id: 'diamante',
    name: 'Diamante',
    subtitle: 'Maestro',
    minElo: 1575,
    maxElo: 1724,
    badgeSymbol: '❖',
  },
  {
    id: 'leyenda',
    name: 'Leyenda',
    subtitle: 'Gran Maestro',
    minElo: 1725,
    maxElo: null,
    badgeSymbol: '♛',
  },
];

export function getDivisionForElo(elo: number): DivisionSpec {
  for (let i = DIVISIONS.length - 1; i >= 0; i -= 1) {
    const div = DIVISIONS[i]!;
    if (elo >= div.minElo) {
      return div;
    }
  }
  return DIVISIONS[0]!;
}

export interface DivisionProgress {
  readonly current: DivisionSpec;
  readonly next: DivisionSpec | null;
  readonly pointsToNext: number;
  readonly progressPercent: number;
}

export function getDivisionProgress(elo: number): DivisionProgress {
  const current = getDivisionForElo(elo);
  const currentIdx = DIVISIONS.findIndex((d) => d.id === current.id);
  const next =
    currentIdx >= 0 && currentIdx + 1 < DIVISIONS.length ? DIVISIONS[currentIdx + 1]! : null;
  if (!next) {
    return { current, next: null, pointsToNext: 0, progressPercent: 100 };
  }
  const pointsToNext = Math.max(0, next.minElo - elo);
  const span = Math.max(1, next.minElo - current.minElo);
  const rawPct = ((elo - current.minElo) / span) * 100;
  const progressPercent = Math.max(0, Math.min(100, Math.round(rawPct)));
  return { current, next, pointsToNext, progressPercent };
}

export function expectedScore(eloA: number, eloB: number): number {
  return 1 / (1 + Math.pow(10, (eloB - eloA) / 400));
}

export function getKFactor(elo: number, matchesPlayed: number): number {
  if (matchesPlayed < 15) {
    return 32;
  }
  if (elo >= 1650) {
    return 16;
  }
  return 24;
}

export interface MatchEloResult {
  readonly newEloA: number;
  readonly newEloB: number;
  readonly deltaA: number;
  readonly deltaB: number;
}

export function calculateMatchEloChange(
  eloA: number,
  matchesA: number,
  eloB: number,
  matchesB: number,
  winner: 'A' | 'B',
): MatchEloResult {
  const scoreA = winner === 'A' ? 1 : 0;
  const scoreB = 1 - scoreA;
  const expA = expectedScore(eloA, eloB);
  const expB = 1 - expA;

  const kA = getKFactor(eloA, matchesA);
  const kB = getKFactor(eloB, matchesB);

  let rawDeltaA = Math.round(kA * (scoreA - expA));
  let rawDeltaB = Math.round(kB * (scoreB - expB));

  if (winner === 'A') {
    if (rawDeltaA < 1) rawDeltaA = 1;
    if (rawDeltaB > -1) rawDeltaB = -1;
  } else {
    if (rawDeltaB < 1) rawDeltaB = 1;
    if (rawDeltaA > -1) rawDeltaA = -1;
  }

  const newEloA = Math.max(MIN_ELO, eloA + rawDeltaA);
  const newEloB = Math.max(MIN_ELO, eloB + rawDeltaB);

  return {
    newEloA,
    newEloB,
    deltaA: newEloA - eloA,
    deltaB: newEloB - eloB,
  };
}

const TOURNAMENT_BONUSES: Readonly<
  Record<TournamentSize, Readonly<Record<TournamentPlacement, number>>>
> = {
  8: {
    champion: 35,
    runner_up: 15,
    semifinal: 5,
    quarterfinal: 0,
    participant: 0,
  },
  16: {
    champion: 55,
    runner_up: 25,
    semifinal: 10,
    quarterfinal: 0,
    participant: 0,
  },
  32: {
    champion: 80,
    runner_up: 35,
    semifinal: 15,
    quarterfinal: 5,
    participant: 0,
  },
};

export function getTournamentPlacementBonus(
  size: TournamentSize,
  placement: TournamentPlacement,
): number {
  return TOURNAMENT_BONUSES[size][placement];
}

export interface TournamentRewardPreview {
  readonly champion: number;
  readonly runnerUp: number;
  readonly semifinal: number;
  readonly quarterfinal: number;
}

export function getTournamentRewardPreview(size: TournamentSize): TournamentRewardPreview {
  const b = TOURNAMENT_BONUSES[size];
  return {
    champion: b.champion,
    runnerUp: b.runner_up,
    semifinal: b.semifinal,
    quarterfinal: b.quarterfinal,
  };
}
