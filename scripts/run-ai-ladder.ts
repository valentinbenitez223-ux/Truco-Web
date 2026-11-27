import os from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { DifficultyId, DIFFICULTY_SPECS } from '../src/ai/index.js';
import type { LadderTask, LadderTaskResult } from './ai-ladder-worker.js';

interface PairSpec {
  readonly label: string;
  readonly high: DifficultyId;
  readonly low: DifficultyId;
  readonly minWinRate: number;
}

const PAIRS: readonly PairSpec[] = [
  { label: 'L2 vs L1', high: 'facil', low: 'muy_facil', minWinRate: 0.58 },
  { label: 'L3 vs L2', high: 'normal', low: 'facil', minWinRate: 0.58 },
  { label: 'L4 vs L3', high: 'dificil', low: 'normal', minWinRate: 0.58 },
  { label: 'L5 vs L4', high: 'experto', low: 'dificil', minWinRate: 0.58 },
  { label: 'L5 vs L1', high: 'experto', low: 'muy_facil', minWinRate: 0.85 },
];

function parseSeedsArg(): number {
  const arg = process.argv.find((a) => a.startsWith('--seeds='));
  if (!arg) return 1000;
  const val = Number.parseInt(arg.slice('--seeds='.length), 10);
  return Number.isFinite(val) && val > 0 ? val : 1000;
}

function estimateEloDiff(wr: number): string {
  const clamped = Math.max(0.001, Math.min(0.999, wr));
  const elo = -400 * Math.log10(1 / clamped - 1);
  const sign = elo >= 0 ? '+' : '';
  return `${sign}${elo.toFixed(0)}`;
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return sorted[idx]!;
}

async function runPairParallel(
  workerUrl: URL,
  workers: Worker[],
  pair: PairSpec,
  seedsPerPair: number,
): Promise<{
  readonly highWins: number;
  readonly totalMatches: number;
  readonly durationMs: number;
  readonly timingsHigh: number[];
  readonly timingsLow: number[];
}> {
  const t0 = performance.now();
  const chunkCount = workers.length;
  const baseSize = Math.floor(seedsPerPair / chunkCount);
  const rem = seedsPerPair % chunkCount;

  const promises: Promise<LadderTaskResult>[] = [];
  let cursor = 1;

  for (let i = 0; i < chunkCount; i += 1) {
    const count = baseSize + (i < rem ? 1 : 0);
    if (count === 0) continue;

    const worker = workers[i]!;
    const task: LadderTask = {
      taskId: i,
      high: pair.high,
      low: pair.low,
      seedStart: cursor,
      seedCount: count,
    };
    cursor += count;

    promises.push(
      new Promise<LadderTaskResult>((resolve, reject) => {
        const onMsg = (msg: LadderTaskResult): void => {
          if (msg.taskId === task.taskId) {
            cleanup();
            resolve(msg);
          }
        };
        const onErr = (err: Error): void => {
          cleanup();
          reject(err);
        };
        const cleanup = (): void => {
          worker.off('message', onMsg);
          worker.off('error', onErr);
        };
        worker.on('message', onMsg);
        worker.on('error', onErr);
        worker.postMessage(task);
      }),
    );
  }

  const results = await Promise.all(promises);
  let highWins = 0;
  let totalMatches = 0;
  const timingsHigh: number[] = [];
  const timingsLow: number[] = [];

  for (const r of results) {
    highWins += r.highWins;
    totalMatches += r.totalMatches;
    for (const v of r.timingsHigh) timingsHigh.push(v);
    for (const v of r.timingsLow) timingsLow.push(v);
  }

  return {
    highWins,
    totalMatches,
    durationMs: performance.now() - t0,
    timingsHigh,
    timingsLow,
  };
}

async function main(): Promise<void> {
  const seedsPerPair = parseSeedsArg();
  const here = dirname(fileURLToPath(import.meta.url));
  const workerUrl = new URL('./ai-ladder-worker.mjs', `file://${join(here, 'x').replace(/\\/g, '/')}`);
  const threadCount = Math.max(1, Math.min(os.cpus().length, 8));

  const workers = Array.from({ length: threadCount }, () => new Worker(workerUrl));
  const levelTimings = new Map<DifficultyId, number[]>();

  console.log(
    `\nAI-03 Elo Ladder (${seedsPerPair * 2} mirrored matches/pair, ${threadCount} worker threads)\n`,
  );
  console.log(
    'Pair      | High vs Low             | Wins / Total | WR %   | Meta   | dElo  | Time   | Pass',
  );
  console.log(
    '----------+-------------------------+--------------+--------+--------+-------+--------+-----',
  );

  let allPassed = true;

  try {
    for (const pair of PAIRS) {
      const res = await runPairParallel(workerUrl, workers, pair, seedsPerPair);
      const wr = res.highWins / res.totalMatches;
      const passed = wr >= pair.minWinRate;
      if (!passed) allPassed = false;

      const highList = levelTimings.get(pair.high) ?? [];
      for (const v of res.timingsHigh) highList.push(v);
      levelTimings.set(pair.high, highList);

      const lowList = levelTimings.get(pair.low) ?? [];
      for (const v of res.timingsLow) lowList.push(v);
      levelTimings.set(pair.low, lowList);

      const names = `${DIFFICULTY_SPECS[pair.high].shortLabel} vs ${DIFFICULTY_SPECS[pair.low].shortLabel}`;
      console.log(
        `${pair.label.padEnd(9)} | ${names.padEnd(23)} | ${String(res.highWins).padStart(4)} / ${String(res.totalMatches).padStart(4)}  | ${(wr * 100).toFixed(2).padStart(5)}% | >=${(pair.minWinRate * 100).toFixed(0)}%  | ${estimateEloDiff(wr).padStart(5)} | ${(res.durationMs / 1000).toFixed(1).padStart(5)}s | ${passed ? 'PASS' : 'FAIL'}`,
      );
    }
  } finally {
    await Promise.all(workers.map((w) => w.terminate()));
  }

  console.log('\nLatency summary (ms per non-trivial decision):');
  console.log('Level       | p50     | p95     | p99     | Samples');
  console.log('------------+---------+---------+---------+--------');
  for (const id of ['muy_facil', 'facil', 'normal', 'dificil', 'experto'] as const) {
    const arr = (levelTimings.get(id) ?? []).slice().sort((a, b) => a - b);
    const p50 = percentile(arr, 0.5).toFixed(2).padStart(7);
    const p95 = percentile(arr, 0.95).toFixed(2).padStart(7);
    const p99 = percentile(arr, 0.99).toFixed(2).padStart(7);
    console.log(
      `${DIFFICULTY_SPECS[id].shortLabel.padEnd(11)} | ${p50} | ${p95} | ${p99} | ${arr.length}`,
    );
  }

  if (!allPassed) {
    console.error('\nAI-03 Elo Ladder FAILED: one or more pairs fell below win-rate threshold.');
    process.exit(1);
  }
  console.log('\nAI-03 Elo Ladder PASSED all thresholds.');
}

void main();
