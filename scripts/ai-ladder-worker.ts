import { parentPort } from 'node:worker_threads';
import {
  applyAction,
  createMatch,
  toPlayerObservation,
} from '../src/engine/index.js';
import {
  createAiAgent,
  DifficultyId,
  getHandTable,
  PublicAiEvent,
  toPublicAiEvents,
} from '../src/ai/index.js';

export interface LadderTask {
  readonly taskId: number;
  readonly high: DifficultyId;
  readonly low: DifficultyId;
  readonly seedStart: number;
  readonly seedCount: number;
}

export interface LadderTaskResult {
  readonly taskId: number;
  readonly highWins: number;
  readonly lowWins: number;
  readonly totalMatches: number;
  readonly timingsHigh: number[];
  readonly timingsLow: number[];
}

// Warm up hand table once per worker thread.
getHandTable();

function runMirroredPair(
  high: DifficultyId,
  low: DifficultyId,
  seed: number,
  timingsHigh: number[],
  timingsLow: number[],
): { highWins: number; lowWins: number } {
  let highWins = 0;
  let lowWins = 0;

  for (let swap = 0; swap < 2; swap += 1) {
    const highSeat = swap;
    const agent0 = createAiAgent({
      difficulty: highSeat === 0 ? high : low,
      personality: 'equilibrado',
    });
    const agent1 = createAiAgent({
      difficulty: highSeat === 1 ? high : low,
      personality: 'equilibrado',
    });

    const init = createMatch({ targetScore: 30, withFlor: false, playerCount: 2 }, seed);
    let state = init.state;
    const history: PublicAiEvent[] = [...toPublicAiEvents(init.events)];

    let steps = 0;
    while (state.phase !== 'MATCH_OVER' && steps < 450) {
      steps += 1;
      if (state.phase === 'HAND_OVER') {
        const res = applyAction(state, { type: 'START_NEXT_HAND' });
        state = res.state;
        history.push(...toPublicAiEvents(res.events));
        continue;
      }

      const seatId = state.activeSeatId!;
      const obs = toPlayerObservation(state, seatId);
      const agent = seatId === 0 ? agent0 : agent1;
      const turnSeed = (seed ^ Math.imul(steps + 1, 0x9e3779b9)) >>> 0;

      const t0 = performance.now();
      const action = agent.decide(obs, { seed: turnSeed, matchHistoryEvents: history });
      const dt = performance.now() - t0;

      if (obs.legalActions.length > 1 && (steps & 3) === 0) {
        if (seatId === highSeat) {
          timingsHigh.push(dt);
        } else {
          timingsLow.push(dt);
        }
      }

      const res = applyAction(state, action);
      state = res.state;
      history.push(...toPublicAiEvents(res.events));
    }

    if (state.matchWinner === highSeat) {
      highWins += 1;
    } else {
      lowWins += 1;
    }
  }

  return { highWins, lowWins };
}

parentPort?.on('message', (task: LadderTask) => {
  let highWins = 0;
  let lowWins = 0;
  const timingsHigh: number[] = [];
  const timingsLow: number[] = [];

  for (let i = 0; i < task.seedCount; i += 1) {
    const seed = ((task.seedStart + i) * 2654435761 + 17) >>> 0;
    const res = runMirroredPair(task.high, task.low, seed, timingsHigh, timingsLow);
    highWins += res.highWins;
    lowWins += res.lowWins;
  }

  const out: LadderTaskResult = {
    taskId: task.taskId,
    highWins,
    lowWins,
    totalMatches: task.seedCount * 2,
    timingsHigh,
    timingsLow,
  };
  parentPort?.postMessage(out);
});
