import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { build } from 'esbuild';

const tempDir = mkdtempSync(join(tmpdir(), 'truco-ai-ladder-'));

try {
  await build({
    entryPoints: ['scripts/run-ai-ladder.ts', 'scripts/ai-ladder-worker.ts'],
    outdir: tempDir,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    outExtension: { '.js': '.mjs' },
    logLevel: 'silent',
  });

  const extraArgs = process.argv.slice(2);
  const run = spawnSync(
    process.execPath,
    [join(tempDir, 'run-ai-ladder.mjs'), ...extraArgs],
    { stdio: 'inherit' },
  );
  process.exitCode = run.status ?? 1;
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
