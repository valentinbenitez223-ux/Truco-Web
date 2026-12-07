#!/usr/bin/env node
/**
 * Deterministic bridge between the pure rules engine and Supabase Edge Functions (Deno).
 *
 *   node scripts/sync-supabase-engine.mjs           -> writes supabase/functions/_shared/engine/
 *   node scripts/sync-supabase-engine.mjs --check   -> exits 1 if the copy drifted
 *
 * Sources: every `src/engine/**\/*.ts` + `src/transport/protocol.ts`.
 * The ONLY transformation applied is rewriting relative import/export specifiers
 * from `.js` to `.ts` (Deno resolves real file extensions). Line endings are
 * normalised to LF so the output is byte-identical across platforms.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';

const ROOT = process.cwd();
const ENGINE_SRC = join(ROOT, 'src', 'engine');
const AI_SRC = join(ROOT, 'src', 'ai');
const PROTOCOL_SRC = join(ROOT, 'src', 'transport', 'protocol.ts');
const COMPETITION_PROTOCOL_SRC = join(ROOT, 'src', 'transport', 'competition-protocol.ts');
const TARGET_DIR = join(ROOT, 'supabase', 'functions', '_shared', 'engine');
const AI_TARGET_DIR = join(ROOT, 'supabase', 'functions', '_shared', 'ai');
const CHECK_MODE = process.argv.includes('--check');

const AI_EXCLUDED_FILES = new Set(['ai.worker.ts', 'worker-client.ts', 'stub-bot.ts', 'index.ts']);

const SPECIFIER_REGEX = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"]+?)\.js\2/g;
const ANY_SPECIFIER_REGEX = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g;

function toPosix(p) {
  return p.split(sep).join('/');
}

function collectTsFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir).sort()) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...collectTsFiles(full));
    } else if (entry.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out;
}

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

function assertAllowedImports(relSource, source, isAllowed, rule) {
  const code = stripComments(source);
  const problems = [];
  let match;
  ANY_SPECIFIER_REGEX.lastIndex = 0;
  while ((match = ANY_SPECIFIER_REGEX.exec(code)) !== null) {
    const specifier = match[1];
    if (!isAllowed(specifier)) {
      problems.push(`${relSource}: import "${specifier}" is not allowed (${rule})`);
    }
  }
  return problems;
}

function transform(source) {
  return source.replace(/\r\n/g, '\n').replace(SPECIFIER_REGEX, '$1$2$3.ts$2');
}

function buildExpectedOutputs() {
  const engineOutputs = new Map();
  const aiOutputs = new Map();
  const problems = [];

  for (const file of collectTsFiles(ENGINE_SRC)) {
    const rel = toPosix(relative(ENGINE_SRC, file));
    const source = readFileSync(file, 'utf8');
    problems.push(
      ...assertAllowedImports(
        toPosix(relative(ROOT, file)),
        source,
        (s) => s.startsWith('./') && !s.includes('..') && s.endsWith('.js'),
        'engine files may only import ./<module>.js',
      ),
    );
    engineOutputs.set(rel, transform(source));
  }

  if (engineOutputs.has('protocol.ts')) {
    problems.push('src/engine/protocol.ts collides with src/transport/protocol.ts in the Deno bridge');
  }
  const protocolSource = readFileSync(PROTOCOL_SRC, 'utf8');
  problems.push(
    ...assertAllowedImports(
      'src/transport/protocol.ts',
      protocolSource,
      (s) => /^\.\.\/engine\/[\w.-]+\.js$/.test(s),
      'protocol.ts may only import ../engine/<module>.js',
    ),
  );
  // protocol.ts lands inside _shared/engine/, so `../engine/x.ts` still resolves to the synced engine.
  engineOutputs.set('protocol.ts', transform(protocolSource));

  if (engineOutputs.has('competition-protocol.ts')) {
    problems.push(
      'src/engine/competition-protocol.ts collides with src/transport/competition-protocol.ts in the Deno bridge',
    );
  }
  const compProtocolSource = readFileSync(COMPETITION_PROTOCOL_SRC, 'utf8');
  problems.push(
    ...assertAllowedImports(
      'src/transport/competition-protocol.ts',
      compProtocolSource,
      (s) => s === './protocol.js' || /^\.\.\/engine\/[\w.-]+\.js$/.test(s),
      'competition-protocol.ts may only import ./protocol.js or ../engine/<module>.js',
    ),
  );
  engineOutputs.set('competition-protocol.ts', transform(compProtocolSource));

  for (const file of collectTsFiles(AI_SRC)) {
    const rel = toPosix(relative(AI_SRC, file));
    if (AI_EXCLUDED_FILES.has(rel)) {
      continue;
    }
    const source = readFileSync(file, 'utf8');
    problems.push(
      ...assertAllowedImports(
        toPosix(relative(ROOT, file)),
        source,
        (s) => /^\.\/[\w.-]+\.js$/.test(s) || /^\.\.\/engine\/[\w.-]+\.js$/.test(s),
        'pure AI files may only import ./<module>.js or ../engine/<module>.js',
      ),
    );
    aiOutputs.set(rel, transform(source));
  }

  return { engineOutputs, aiOutputs, problems };
}

function listExisting(dir) {
  if (!existsSync(dir)) {
    return [];
  }
  return collectTsFiles(dir).map((f) => toPosix(relative(dir, f)));
}

function collectDrift(targetDir, outputs, label) {
  const existing = new Set(listExisting(targetDir));
  const expectedNames = [...outputs.keys()].sort();
  const drift = [];
  for (const name of expectedNames) {
    const target = join(targetDir, name);
    if (!existsSync(target)) {
      drift.push(`missing   ${label}/${name}`);
    } else if (readFileSync(target, 'utf8') !== outputs.get(name)) {
      drift.push(`modified  ${label}/${name}`);
    }
  }
  for (const name of [...existing].sort()) {
    if (!outputs.has(name)) {
      drift.push(`stale     ${label}/${name}`);
    }
  }
  return drift;
}

function syncDirectory(targetDir, outputs) {
  const existing = new Set(listExisting(targetDir));
  const expectedNames = [...outputs.keys()].sort();
  mkdirSync(targetDir, { recursive: true });
  let written = 0;
  for (const name of expectedNames) {
    const target = join(targetDir, name);
    const content = outputs.get(name);
    if (!existsSync(target) || readFileSync(target, 'utf8') !== content) {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, 'utf8');
      written += 1;
    }
  }
  let removed = 0;
  for (const name of existing) {
    if (!outputs.has(name)) {
      rmSync(join(targetDir, name));
      removed += 1;
    }
  }
  return { total: expectedNames.length, written, removed };
}

const { engineOutputs, aiOutputs, problems } = buildExpectedOutputs();
if (problems.length > 0) {
  console.error('Supabase engine bridge rejected the sources:\n' + problems.map((p) => `  - ${p}`).join('\n'));
  process.exit(1);
}

if (CHECK_MODE) {
  const drift = [
    ...collectDrift(TARGET_DIR, engineOutputs, 'engine'),
    ...collectDrift(AI_TARGET_DIR, aiOutputs, 'ai'),
  ];
  if (drift.length > 0) {
    console.error(
      'Supabase bridge drift detected in supabase/functions/_shared/:\n' +
        drift.map((d) => `  - ${d}`).join('\n') +
        '\nRun `npm run sync:supabase-engine` and commit the result.',
    );
    process.exit(1);
  }
  console.log(
    `Supabase bridge is in sync (${engineOutputs.size} engine files, ${aiOutputs.size} ai files).`,
  );
  process.exit(0);
}

const engineStats = syncDirectory(TARGET_DIR, engineOutputs);
const aiStats = syncDirectory(AI_TARGET_DIR, aiOutputs);
console.log(
  `Supabase bridge synced: ${engineStats.total} engine (${engineStats.written} written, ${engineStats.removed} removed) -> ${toPosix(relative(ROOT, TARGET_DIR))}/; ${aiStats.total} ai (${aiStats.written} written, ${aiStats.removed} removed) -> ${toPosix(relative(ROOT, AI_TARGET_DIR))}/`,
);
