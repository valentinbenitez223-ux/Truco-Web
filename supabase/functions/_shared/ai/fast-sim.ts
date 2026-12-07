import {
  Action,
  PlayerObservation,
  SeatId,
  TeamId,
  TrickOutcome,
  TrucoLevel,
  TrucoResponderMode,
} from '../engine/index.ts';
import { CARD_STRENGTH, cardIdToIndex, indexToCard } from './hand-table.ts';

export type FastAction =
  | { readonly kind: 'PLAY'; readonly cardIdx: number }
  | { readonly kind: 'CALL_TRUCO'; readonly level: 1 | 2 | 3 }
  | { readonly kind: 'ACCEPT_TRUCO' }
  | { readonly kind: 'REJECT_TRUCO' }
  | { readonly kind: 'MAZO' };

export interface FastTrickPlay {
  readonly seatId: number;
  readonly cardIdx: number;
}

export interface FastSimState {
  readonly seatCount: number;
  readonly mySeatId: SeatId;
  readonly myTeamId: TeamId;
  readonly oppTeamId: TeamId;
  readonly targetScore: 15 | 30;
  readonly mazoPrimeraValeDos: boolean;
  readonly allowTrucoOnFourInThird: boolean;
  readonly trucoResponderMode: TrucoResponderMode;
  readonly hands: number[][];
  readonly folded: boolean[];
  readonly teamOfSeat: TeamId[];
  readonly manoSeatId: number;
  playTurnSeatId: number;
  activeSeatId: number;
  phase: 'PLAYING' | 'AWAITING_TRUCO_RESPONSE' | 'HAND_OVER';
  trickIndex: 0 | 1 | 2;
  trickPlays: FastTrickPlay[];
  trickOutcomes: TrickOutcome[];
  trucoLevel: TrucoLevel;
  pendingLevel: 1 | 2 | 3 | null;
  quieroOwner: TeamId | null;
  pendingCallerSeatId: number | null;
  envidoOpen: boolean;
  florResolved: boolean;
  handWinner: TeamId | null;
  deltaMy: number;
  deltaOpp: number;
}

function computePlayTurnSeatId(obs: PlayerObservation): number {
  if (obs.phase === 'PLAYING' && obs.activeSeatId !== null) {
    return obs.activeSeatId;
  }
  const seatCount = obs.seats.length;
  const firstActiveFrom = (start: number): number => {
    for (let off = 0; off < seatCount; off += 1) {
      const cand = (start + off) % seatCount;
      if (!obs.seats[cand]?.hasFolded) {
        return cand;
      }
    }
    return start;
  };
  const currentTrick = obs.tricks[obs.trickIndex];
  if (currentTrick && currentTrick.plays.length > 0) {
    const lastPlay = currentTrick.plays[currentTrick.plays.length - 1]!;
    return firstActiveFrom((lastPlay.seatId + 1) % seatCount);
  }
  if (obs.trickIndex === 0) {
    return firstActiveFrom(obs.manoSeatId);
  }
  const prevTrick = obs.tricks[obs.trickIndex - 1];
  return prevTrick?.winnerSeatId ?? firstActiveFrom(obs.manoSeatId);
}

/**
 * Constructs an ultra-light mutable simulator state strictly from PlayerObservation
 * and determinized opponent remaining card indices (Zero-Cheating).
 */
export function createFastSimFromObservation(
  obs: PlayerObservation,
  sampledRemainingBySeat: ReadonlyMap<SeatId, readonly number[]>,
): FastSimState {
  const seatCount = obs.seats.length;
  const hands: number[][] = new Array(seatCount);
  const folded: boolean[] = new Array(seatCount);
  const teamOfSeat: TeamId[] = new Array(seatCount);

  for (let s = 0; s < seatCount; s += 1) {
    const seat = obs.seats[s]!;
    teamOfSeat[s] = seat.teamId;
    folded[s] = Boolean(seat.hasFolded);
    if (seat.hasFolded) {
      hands[s] = [];
    } else if (s === obs.viewerSeatId) {
      hands[s] = obs.myHand.map((c) => cardIdToIndex(c.id));
    } else {
      const rem = sampledRemainingBySeat.get(s);
      hands[s] = rem ? rem.slice() : [];
    }
  }

  const trickOutcomes: TrickOutcome[] = [];
  for (let t = 0; t < obs.trickIndex; t += 1) {
    const wt = obs.tricks[t]?.winnerTeam;
    if (wt !== null && wt !== undefined) {
      trickOutcomes.push(wt);
    }
  }

  const curTrick = obs.tricks[obs.trickIndex];
  const trickPlays: FastTrickPlay[] = curTrick
    ? curTrick.plays.map((p) => ({ seatId: p.seatId, cardIdx: cardIdToIndex(p.card.id) }))
    : [];

  const playTurnSeatId = computePlayTurnSeatId(obs);
  const activeSeatId = obs.activeSeatId ?? playTurnSeatId;
  const phase: FastSimState['phase'] =
    obs.phase === 'AWAITING_TRUCO_RESPONSE'
      ? 'AWAITING_TRUCO_RESPONSE'
      : obs.phase === 'HAND_OVER' || obs.phase === 'MATCH_OVER'
        ? 'HAND_OVER'
        : 'PLAYING';

  return {
    seatCount,
    mySeatId: obs.viewerSeatId,
    myTeamId: obs.viewerTeamId,
    oppTeamId: obs.viewerTeamId === 0 ? 1 : 0,
    targetScore: obs.config.targetScore,
    mazoPrimeraValeDos: obs.config.mazoPrimeraValeDos,
    allowTrucoOnFourInThird: obs.config.allowTrucoOnFourInThird,
    trucoResponderMode: obs.config.trucoResponderMode ?? 'captain_seat_0',
    hands,
    folded,
    teamOfSeat,
    manoSeatId: obs.manoSeatId,
    playTurnSeatId,
    activeSeatId,
    phase,
    trickIndex: obs.trickIndex,
    trickPlays,
    trickOutcomes,
    trucoLevel: obs.truco.level,
    pendingLevel: obs.truco.pendingLevel,
    quieroOwner: obs.truco.quieroOwner,
    pendingCallerSeatId: obs.truco.pendingCallerSeatId,
    envidoOpen: obs.envido.status === 'OPEN',
    florResolved: obs.flor.status === 'RESOLVED',
    handWinner: obs.handWinner,
    deltaMy: 0,
    deltaOpp: 0,
  };
}

export function cloneFastSim(sim: FastSimState): FastSimState {
  return {
    ...sim,
    hands: sim.hands.map((h) => h.slice()),
    folded: sim.folded.slice(),
    teamOfSeat: sim.teamOfSeat.slice(),
    trickPlays: sim.trickPlays.slice(),
    trickOutcomes: sim.trickOutcomes.slice(),
  };
}

function getHandStakeFast(level: TrucoLevel): number {
  return level === 0 ? 1 : level + 1;
}

function isLockedByFourInThird(sim: FastSimState, seatId: number): boolean {
  if (sim.allowTrucoOnFourInThird || sim.trickIndex !== 2) {
    return false;
  }
  const hand = sim.hands[seatId]!;
  if (!sim.folded[seatId] && hand.length === 1 && CARD_STRENGTH[hand[0]!] === 1) {
    return true;
  }
  const myTeam = sim.teamOfSeat[seatId]!;
  for (let i = 0; i < sim.trickPlays.length; i += 1) {
    const play = sim.trickPlays[i]!;
    if (
      CARD_STRENGTH[play.cardIdx] === 1 &&
      (play.seatId === seatId || sim.teamOfSeat[play.seatId] !== myTeam)
    ) {
      return true;
    }
  }
  return false;
}

function determineHandWinnerFast(outcomes: readonly TrickOutcome[], manoTeam: TeamId): TeamId | null {
  if (outcomes.length < 2) return null;
  const r0 = outcomes[0]!;
  const r1 = outcomes[1]!;
  if (outcomes.length === 2) {
    if (r0 !== 'TIE' && (r1 === r0 || r1 === 'TIE')) return r0;
    if (r0 === 'TIE' && r1 !== 'TIE') return r1;
    return null;
  }
  const r2 = outcomes[2]!;
  if (r2 !== 'TIE') return r2;
  if (r0 !== 'TIE') return r0;
  return manoTeam;
}

function resolveTrickWinnerFast(
  plays: readonly FastTrickPlay[],
  teamOfSeat: readonly TeamId[],
): { readonly winnerTeam: TrickOutcome; readonly winnerSeatId: number | null } {
  let maxStr = -1;
  let winTeam: TeamId = 0;
  let winSeat = 0;
  let tieAcrossTeams = false;

  for (let i = 0; i < plays.length; i += 1) {
    const p = plays[i]!;
    const s = CARD_STRENGTH[p.cardIdx]!;
    const t = teamOfSeat[p.seatId]!;
    if (s > maxStr) {
      maxStr = s;
      winTeam = t;
      winSeat = p.seatId;
      tieAcrossTeams = false;
    } else if (s === maxStr && t !== winTeam) {
      tieAcrossTeams = true;
    }
  }

  if (tieAcrossTeams) {
    return { winnerTeam: 'TIE', winnerSeatId: null };
  }
  return { winnerTeam: winTeam, winnerSeatId: winSeat };
}

function getFirstActiveSeatFast(sim: FastSimState, startSeatId: number): number {
  for (let off = 0; off < sim.seatCount; off += 1) {
    const cand = (startSeatId + off) % sim.seatCount;
    if (!sim.folded[cand]) {
      return cand;
    }
  }
  return startSeatId;
}

function getNextActiveSeatFast(sim: FastSimState, seatId: number): number {
  return getFirstActiveSeatFast(sim, (seatId + 1) % sim.seatCount);
}

function isTrickCompleteFast(sim: FastSimState): boolean {
  if (sim.trickPlays.length === 0) {
    return false;
  }
  for (let s = 0; s < sim.seatCount; s += 1) {
    if (!sim.folded[s] && !sim.trickPlays.some((p) => p.seatId === s)) {
      return false;
    }
  }
  return true;
}

function completeTrickFast(sim: FastSimState): void {
  const res = resolveTrickWinnerFast(sim.trickPlays, sim.teamOfSeat);
  sim.trickOutcomes.push(res.winnerTeam);
  const manoTeam = sim.teamOfSeat[sim.manoSeatId]!;
  const winner = determineHandWinnerFast(sim.trickOutcomes, manoTeam);

  if (winner !== null) {
    const stake = getHandStakeFast(sim.trucoLevel);
    sim.handWinner = winner;
    sim.phase = 'HAND_OVER';
    if (winner === sim.myTeamId) {
      sim.deltaMy += stake;
    } else {
      sim.deltaOpp += stake;
    }
    return;
  }

  sim.trickIndex = (sim.trickIndex + 1) as 0 | 1 | 2;
  sim.trickPlays.length = 0;
  sim.envidoOpen = false;
  const nextLead = res.winnerSeatId ?? getFirstActiveSeatFast(sim, sim.manoSeatId);
  sim.playTurnSeatId = nextLead;
  sim.activeSeatId = nextLead;
}

function getOpposingSeatFast(sim: FastSimState, seatId: number): number {
  const myTeam = sim.teamOfSeat[seatId]!;
  if (sim.seatCount > 2) {
    if (sim.trucoResponderMode === 'team_pie') {
      for (let off = sim.seatCount - 1; off >= 0; off -= 1) {
        const cand = (sim.manoSeatId + off) % sim.seatCount;
        if (sim.teamOfSeat[cand] !== myTeam && !sim.folded[cand]) {
          return cand;
        }
      }
    } else if (myTeam === 1) {
      return 0;
    }
  }
  for (let off = 1; off < sim.seatCount; off += 1) {
    const cand = (seatId + off) % sim.seatCount;
    if (sim.teamOfSeat[cand] !== myTeam && !sim.folded[cand]) {
      return cand;
    }
  }
  for (let off = 1; off < sim.seatCount; off += 1) {
    const cand = (seatId + off) % sim.seatCount;
    if (sim.teamOfSeat[cand] !== myTeam) {
      return cand;
    }
  }
  return (seatId + 1) % sim.seatCount;
}

export function getFastLegalActions(sim: FastSimState, out?: FastAction[]): FastAction[] {
  const actions = out ?? [];
  actions.length = 0;
  if (sim.phase === 'HAND_OVER') {
    return actions;
  }

  const seatId = sim.activeSeatId;
  const team = sim.teamOfSeat[seatId]!;
  const lockedFour = isLockedByFourInThird(sim, seatId);

  if (sim.phase === 'AWAITING_TRUCO_RESPONSE') {
    actions.push({ kind: 'ACCEPT_TRUCO' });
    actions.push({ kind: 'REJECT_TRUCO' });
    if (!lockedFour) {
      if (sim.pendingLevel === 1) {
        actions.push({ kind: 'CALL_TRUCO', level: 2 });
      } else if (sim.pendingLevel === 2) {
        actions.push({ kind: 'CALL_TRUCO', level: 3 });
      }
    }
    return actions;
  }

  // PLAYING phase
  if (!lockedFour) {
    if (sim.trucoLevel === 0) {
      actions.push({ kind: 'CALL_TRUCO', level: 1 });
    } else if (sim.trucoLevel === 1 && sim.quieroOwner === team) {
      actions.push({ kind: 'CALL_TRUCO', level: 2 });
    } else if (sim.trucoLevel === 2 && sim.quieroOwner === team) {
      actions.push({ kind: 'CALL_TRUCO', level: 3 });
    }
  }

  const hand = sim.hands[seatId]!;
  for (let i = 0; i < hand.length; i += 1) {
    actions.push({ kind: 'PLAY', cardIdx: hand[i]! });
  }
  actions.push({ kind: 'MAZO' });
  return actions;
}

export function stepFastSim(sim: FastSimState, action: FastAction): void {
  if (sim.phase === 'HAND_OVER') {
    return;
  }

  const seatId = sim.activeSeatId;
  const seatTeam = sim.teamOfSeat[seatId]!;

  switch (action.kind) {
    case 'CALL_TRUCO': {
      const responder = getOpposingSeatFast(sim, seatId);
      if (sim.phase === 'AWAITING_TRUCO_RESPONSE' && sim.pendingLevel !== null) {
        sim.trucoLevel = sim.pendingLevel;
        sim.quieroOwner = seatTeam;
      }
      sim.phase = 'AWAITING_TRUCO_RESPONSE';
      sim.pendingLevel = action.level;
      sim.pendingCallerSeatId = seatId;
      sim.activeSeatId = responder;
      return;
    }

    case 'ACCEPT_TRUCO': {
      sim.trucoLevel = sim.pendingLevel!;
      sim.quieroOwner = seatTeam;
      sim.pendingLevel = null;
      sim.pendingCallerSeatId = null;
      sim.envidoOpen = false;
      sim.phase = 'PLAYING';
      sim.activeSeatId = sim.playTurnSeatId;
      return;
    }

    case 'REJECT_TRUCO': {
      const pts = sim.pendingLevel!;
      const winnerTeam: TeamId = seatTeam === 0 ? 1 : 0;
      sim.pendingLevel = null;
      sim.pendingCallerSeatId = null;
      sim.handWinner = winnerTeam;
      sim.phase = 'HAND_OVER';
      if (winnerTeam === sim.myTeamId) {
        sim.deltaMy += pts;
      } else {
        sim.deltaOpp += pts;
      }
      return;
    }

    case 'MAZO': {
      const winnerTeam: TeamId = seatTeam === 0 ? 1 : 0;
      if (sim.phase === 'AWAITING_TRUCO_RESPONSE' && sim.pendingLevel !== null) {
        const pts = sim.pendingLevel;
        sim.pendingLevel = null;
        sim.pendingCallerSeatId = null;
        sim.handWinner = winnerTeam;
        sim.phase = 'HAND_OVER';
        if (winnerTeam === sim.myTeamId) {
          sim.deltaMy += pts;
        } else {
          sim.deltaOpp += pts;
        }
        return;
      }

      sim.folded[seatId] = true;
      sim.hands[seatId]!.length = 0;

      let teamStillActive = false;
      for (let s = 0; s < sim.seatCount; s += 1) {
        if (sim.teamOfSeat[s] === seatTeam && !sim.folded[s]) {
          teamStillActive = true;
          break;
        }
      }

      if (teamStillActive) {
        if (isTrickCompleteFast(sim)) {
          completeTrickFast(sim);
        } else {
          const nextSeat = getNextActiveSeatFast(sim, seatId);
          sim.playTurnSeatId = nextSeat;
          sim.activeSeatId = nextSeat;
        }
        return;
      }

      const base = getHandStakeFast(sim.trucoLevel);
      const extra =
        sim.mazoPrimeraValeDos &&
        sim.trickIndex === 0 &&
        sim.envidoOpen &&
        !sim.florResolved
          ? 1
          : 0;
      const pts = base + extra;
      sim.handWinner = winnerTeam;
      sim.phase = 'HAND_OVER';
      if (winnerTeam === sim.myTeamId) {
        sim.deltaMy += pts;
      } else {
        sim.deltaOpp += pts;
      }
      return;
    }

    case 'PLAY': {
      const hand = sim.hands[seatId]!;
      const idx = hand.indexOf(action.cardIdx);
      if (idx >= 0) {
        hand.splice(idx, 1);
      }
      sim.trickPlays.push({ seatId, cardIdx: action.cardIdx });

      if (!isTrickCompleteFast(sim)) {
        const nextSeat = getNextActiveSeatFast(sim, seatId);
        sim.playTurnSeatId = nextSeat;
        sim.activeSeatId = nextSeat;
        return;
      }

      completeTrickFast(sim);
      return;
    }
  }
}

export function fastActionToKey(action: FastAction): string {
  switch (action.kind) {
    case 'PLAY':
      return `P:${action.cardIdx}`;
    case 'CALL_TRUCO':
      return `T:${action.level}`;
    case 'ACCEPT_TRUCO':
      return 'A';
    case 'REJECT_TRUCO':
      return 'R';
    case 'MAZO':
      return 'M';
  }
}

export function fastActionToEngineAction(action: FastAction, seatId: SeatId): Action {
  switch (action.kind) {
    case 'PLAY':
      return { type: 'PLAY_CARD', seatId, cardId: indexToCard(action.cardIdx).id };
    case 'CALL_TRUCO':
      if (action.level === 1) return { type: 'CALL_TRUCO', seatId };
      if (action.level === 2) return { type: 'CALL_RETRUCO', seatId };
      return { type: 'CALL_VALE_CUATRO', seatId };
    case 'ACCEPT_TRUCO':
      return { type: 'ACCEPT_TRUCO', seatId };
    case 'REJECT_TRUCO':
      return { type: 'REJECT_TRUCO', seatId };
    case 'MAZO':
      return { type: 'GO_TO_MAZO', seatId };
  }
}

export function engineActionToFastAction(action: Action): FastAction | null {
  switch (action.type) {
    case 'PLAY_CARD':
      return { kind: 'PLAY', cardIdx: cardIdToIndex(action.cardId) };
    case 'CALL_TRUCO':
      return { kind: 'CALL_TRUCO', level: 1 };
    case 'CALL_RETRUCO':
      return { kind: 'CALL_TRUCO', level: 2 };
    case 'CALL_VALE_CUATRO':
      return { kind: 'CALL_TRUCO', level: 3 };
    case 'ACCEPT_TRUCO':
      return { kind: 'ACCEPT_TRUCO' };
    case 'REJECT_TRUCO':
      return { kind: 'REJECT_TRUCO' };
    case 'GO_TO_MAZO':
      return { kind: 'MAZO' };
    default:
      return null;
  }
}
