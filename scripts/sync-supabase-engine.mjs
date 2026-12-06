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
const PROTOCOL_SRC = join(ROOT, 'src', 'transport', 'protocol.ts');
const COMPETITION_PROTOCOL_SRC = join(ROOT, 'src', 'transport', 'competition-protocol.ts');
const TARGET_DIR = join(ROOT, 'supabase', 'functions', '_shared', 'engine');
const CHECK_MODE = process.argv.includes('--check');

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
  const outputs = new Map();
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
    outputs.set(rel, transform(source));
  }

  if (outputs.has('protocol.ts')) {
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
  outputs.set('protocol.ts', transform(protocolSource));

  if (outputs.has('competition-protocol.ts')) {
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
  outputs.set('competition-protocol.ts', transform(compProtocolSource));

  return { outputs, problems };
}

function listExisting(dir) {
  if (!existsSync(dir)) {
    return [];
  }
  return collectTsFiles(dir).map((f) => toPosix(relative(dir, f)));
}

const { outputs, problems } = buildExpectedOutputs();
if (problems.length > 0) {
  console.error('Supabase engine bridge rejected the sources:\n' + problems.map((p) => `  - ${p}`).join('\n'));
  process.exit(1);
}

const existing = new Set(listExisting(TARGET_DIR));
const expectedNames = [...outputs.keys()].sort();

if (CHECK_MODE) {
  const drift = [];
  for (const name of expectedNames) {
    const target = join(TARGET_DIR, name);
    if (!existsSync(target)) {
      drift.push(`missing   ${name}`);
    } else if (readFileSync(target, 'utf8') !== outputs.get(name)) {
      drift.push(`modified  ${name}`);
    }
  }
  for (const name of [...existing].sort()) {
    if (!outputs.has(name)) {
      drift.push(`stale     ${name}`);
    }
  }
  if (drift.length > 0) {
    console.error(
      'Supabase engine bridge drift detected in supabase/functions/_shared/engine/:\n' +
        drift.map((d) => `  - ${d}`).join('\n') +
        '\nRun `npm run sync:supabase-engine` and commit the result.',
    );
    process.exit(1);
  }
  console.log(`Supabase engine bridge is in sync (${expectedNames.length} files).`);
  process.exit(0);
}

mkdirSync(TARGET_DIR, { recursive: true });
let written = 0;
for (const name of expectedNames) {
  const target = join(TARGET_DIR, name);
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
    rmSync(join(TARGET_DIR, name));
    removed += 1;
  }
}
console.log(
  `Supabase engine bridge synced: ${expectedNames.length} files (${written} written, ${removed} removed) -> ${toPosix(relative(ROOT, TARGET_DIR))}/`,
);
