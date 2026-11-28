import os from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { DIFFICULTY_ORDER, DifficultyId, DIFFICULTY_SPECS } from '../src/ai/index.js';
import type { LadderTask, LadderTaskResult } from './ai-ladder-worker.js';

interface PairSpec {
  readonly label: string;
  readonly high: DifficultyId;
  readonly low: DifficultyId;
  readonly minWinRate: number;
  readonly defaultSeeds: number;
}

const PAIRS: readonly PairSpec[] = [
  { label: 'L2 vs L1', high: 'facil', low: 'muy_facil', minWinRate: 0.58, defaultSeeds: 1000 },
  { label: 'L3 vs L2', high: 'normal', low: 'facil', minWinRate: 0.58, defaultSeeds: 1000 },
  { label: 'L4 vs L3', high: 'dificil', low: 'normal', minWinRate: 0.58, defaultSeeds: 1000 },
  { label: 'L5 vs L4', high: 'experto', low: 'dificil', minWinRate: 0.58, defaultSeeds: 1000 },
  { label: 'L5 vs L1', high: 'experto', low: 'muy_facil', minWinRate: 0.85, defaultSeeds: 1000 },
  { label: 'L6 vs L5', high: 'gran_maestro', low: 'experto', minWinRate: 0.54, defaultSeeds: 500 },
  { label: 'L7 vs L6', high: 'leyenda', low: 'gran_maestro', minWinRate: 0.52, defaultSeeds: 500 },
  { label: 'L7 vs L5', high: 'leyenda', low: 'experto', minWinRate: 0.57, defaultSeeds: 500 },
];

function parseSeedsArg(): number | null {
  const arg = process.argv.find((a) => a.startsWith('--seeds='));
  if (!arg) return null;
  const val = Number.parseInt(arg.slice('--seeds='.length), 10);
  return Number.isFinite(val) && val > 0 ? val : null;
}

function parsePairFilter(): readonly string[] | null {
  const arg = process.argv.find((a) => a.startsWith('--pair='));
  if (!arg) return null;
  const tokens = arg
    .slice('--pair='.length)
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return tokens.length > 0 ? tokens : null;
}

function wilsonCi95(wins: number, total: number): readonly [number, number] {
  if (total <= 0) return [0, 1];
  const z = 1.959963984540054;
  const p = wins / total;
  const z2 = z * z;
  const denom = 1 + z2 / total;
  const center = (p + z2 / (2 * total)) / denom;
  const half = (z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total)) / denom;
  return [Math.max(0, center - half), Math.min(1, center + half)];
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
  const seedsOverride = parseSeedsArg();
  const pairFilter = parsePairFilter();
  const activePairs = pairFilter
    ? PAIRS.filter((p) => pairFilter.some((f) => p.label.toLowerCase().includes(f)))
    : PAIRS;

  const here = dirname(fileURLToPath(import.meta.url));
  const workerUrl = new URL('./ai-ladder-worker.mjs', `file://${join(here, 'x').replace(/\\/g, '/')}`);
  const threadCount = Math.max(1, Math.min(os.cpus().length, 8));

  const workers = Array.from({ length: threadCount }, () => new Worker(workerUrl));
  const levelTimings = new Map<DifficultyId, number[]>();

  console.log(
    `\nAI-03 Elo Ladder (${seedsOverride ? `${seedsOverride * 2} mirrored matches/pair` : '2000 mirrored matches L1..L5, 1000 mirrored matches L6/L7'}, ${threadCount} worker threads)\n`,
  );
  console.log(
    'Pair      | High vs Low                 | Wins / Total | WR %   | CI 95%         | Meta   | dElo  | Time   | Pass',
  );
  console.log(
    '----------+-----------------------------+--------------+--------+----------------+--------+-------+--------+-----',
  );

  let allPassed = true;

  try {
    for (const pair of activePairs) {
      const seedsForPair = seedsOverride ?? pair.defaultSeeds;
      const res = await runPairParallel(workerUrl, workers, pair, seedsForPair);
      const wr = res.highWins / res.totalMatches;
      const [ciLo, ciHi] = wilsonCi95(res.highWins, res.totalMatches);
      const ciStr = `${(ciLo * 100).toFixed(1)}–${(ciHi * 100).toFixed(1)}%`;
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
        `${pair.label.padEnd(9)} | ${names.padEnd(27)} | ${String(res.highWins).padStart(4)} / ${String(res.totalMatches).padStart(4)}  | ${(wr * 100).toFixed(2).padStart(5)}% | ${ciStr.padEnd(14)} | >=${(pair.minWinRate * 100).toFixed(0)}%  | ${estimateEloDiff(wr).padStart(5)} | ${(res.durationMs / 1000).toFixed(1).padStart(5)}s | ${passed ? 'PASS' : 'FAIL'}`,
      );
    }
  } finally {
    await Promise.all(workers.map((w) => w.terminate()));
  }

  console.log('\nLatency summary (ms per non-trivial decision):');
  console.log('Level        | p50     | p95     | p99     | Samples');
  console.log('-------------+---------+---------+---------+--------');
  for (const id of DIFFICULTY_ORDER) {
    const arr = (levelTimings.get(id) ?? []).slice().sort((a, b) => a - b);
    const p50 = percentile(arr, 0.5).toFixed(2).padStart(7);
    const p95 = percentile(arr, 0.95).toFixed(2).padStart(7);
    const p99 = percentile(arr, 0.99).toFixed(2).padStart(7);
    console.log(
      `${DIFFICULTY_SPECS[id].shortLabel.padEnd(12)} | ${p50} | ${p95} | ${p99} | ${arr.length}`,
    );
  }

  if (!allPassed) {
    console.error('\nAI-03 Elo Ladder FAILED: one or more pairs fell below win-rate threshold.');
    process.exit(1);
  }
  console.log('\nAI-03 Elo Ladder PASSED all thresholds.');
}

void main();
